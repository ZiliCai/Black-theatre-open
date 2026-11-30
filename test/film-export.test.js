const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../src/film-export');

test('reads size, frame rate, length and sound from ffmpeg -i', () => {
  const text = `  Duration: 00:00:05.04, start: 0.000000, bitrate: 1100 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1056x608 [SAR 1:1 DAR 33:19], 1003 kb/s, 24 fps, 24 tbr, 12288 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)`;
  assert.deepEqual(F.parseProbe(text), { width: 1056, height: 608, fps: 24, duration: 5.04, audio: true });
  assert.deepEqual(F.parseProbe('Stream #0:0: Video: hevc, yuv420p, 1920x1080, 25 tbr').audio, false);
});

test('the film takes the largest picture among its shots and the first frame rate', () => {
  assert.deepEqual(F.chooseTarget([{ width: 1056, height: 608, fps: 24 }, { width: 1876, height: 1081, fps: 24 }, null]), { width: 1876, height: 1082, fps: 24 });
  assert.deepEqual(F.chooseTarget([null]), { width: 1280, height: 720, fps: 24 });
});

test('loudness follows the player: toward -30 dB, at most 12 dB either way, silence untouched', () => {
  assert.equal(F.gainDb(-40), 10);
  assert.equal(F.gainDb(-10), -12);
  assert.equal(F.gainDb(-91), 0);
  assert.equal(F.gainDb(null), 0);
});

test('a shot becomes one encode: scaled into the frame, lines laid over while they show; a gap is black and silent', () => {
  const target = { width: 640, height: 360, fps: 24 };
  const args = F.segmentArgs({ file: 'C:\\clips\\a b.mp4', audio: true, duration: 5, target, gain: 3.5,
    overlays: [{ file: 's1.png', x: 10.4, y: 300, start: 0.5, end: 2 }, { file: 's2.png', x: 20, y: 280, start: 2.5, end: 4 }], out: 'p.mkv' });
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.ok(args.includes('C:\\clips\\a b.mp4'), 'paths are passed as arguments, never inside the filter graph');
  assert.match(graph, /scale=640:360:force_original_aspect_ratio=decrease,pad=640:360/);
  assert.match(graph, /\[v0\]\[1:v\]overlay=x=10:y=300:enable='between\(t,0\.500,2\.000\)'\[v1\]/);
  assert.match(graph, /\[v1\]\[2:v\]overlay=x=20:y=280:enable='between\(t,2\.500,4\.000\)'\[v2\]/);
  assert.match(graph, /\[0:a\].*volume=3\.50dB,afade=t=in:d=0\.12,afade=t=out:st=4\.880:d=0\.12/);
  assert.deepEqual(args.slice(args.indexOf('-map'), args.indexOf('-map') + 4), ['-map', '[v2]', '-map', '[a]']);
  const gap = F.segmentArgs({ file: null, duration: 2, target, out: 'g.mkv' });
  assert.ok(gap.includes('color=c=black:s=640x360:r=24:d=2.000'));
  assert.ok(gap.some((a) => a.startsWith('anullsrc')));
  const mute = F.segmentArgs({ file: 'x.mp4', audio: false, duration: 1, target, out: 'm.mkv' });
  assert.match(mute[mute.indexOf('-filter_complex') + 1], /\[1:a\]aresample/, 'a clip without sound gets silence');
});

test('the join list quotes paths safely', () => {
  assert.equal(F.concatList(['C:\\a\\it\'s.mkv', '/b/c.mkv']), "file 'C:/a/it'\\''s.mkv'\nfile '/b/c.mkv'\n");
});

// The real thing, wherever ffmpeg is installed: two clips of different sizes, a gap, a subtitle image.
test('exports a playable film with the subtitle in the picture exactly while its line is on', async (t) => {
  const ffmpeg = await F.findFfmpeg({});
  if (!ffmpeg) { t.skip('ffmpeg not installed'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-film-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (args) => F.run(ffmpeg, ['-hide_banner', '-y', ...args]);
  const a = path.join(dir, 'a.mp4');
  const b = path.join(dir, 'b b.mp4');
  const sub = path.join(dir, 'sub.png');
  await make(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=1.5', '-f', 'lavfi', '-i', 'sine=f=440:d=1.5', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', a]);
  await make(['-f', 'lavfi', '-i', 'color=c=green:s=160x120:r=24:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', b]);
  await make(['-f', 'lavfi', '-i', 'color=c=red:s=40x20', '-frames:v', '1', sub]);
  const metas = [await F.probe(ffmpeg, a), await F.probe(ffmpeg, b)];
  assert.deepEqual([metas[0].audio, metas[1].audio], [true, false]);
  const target = F.chooseTarget(metas);
  assert.deepEqual(target, { width: 320, height: 180, fps: 24 });
  const seen = [];
  const out = await F.exportFilm({
    ffmpeg, target, workDir: path.join(dir, 'work'), out: path.join(dir, 'E01.mp4'), onProgress: (p) => seen.push(p.percent),
    items: [{ shotId: 'A', file: a, duration: 1.5, meta: metas[0] }, { shotId: 'G', file: null, duration: 0.5 }, { shotId: 'B', file: b, duration: 1, meta: metas[1] }],
    overlays: { A: [{ file: sub, x: 100, y: 120, start: 0.5, end: 1.0 }] },
  });
  const info = await F.probe(ffmpeg, out);
  assert.equal(info.width, 320);
  assert.equal(info.height, 180);
  assert.ok(info.audio, 'the film has a sound track all the way');
  assert.ok(Math.abs(info.duration - 3) < 0.15, `about 3 s long, got ${info.duration}`);
  assert.equal(seen[seen.length - 1], 100);
  assert.ok(!fs.existsSync(`${out}.part.mp4`));
  // one pixel inside the subtitle box, before, during and after the line
  const pixel = async (at) => {
    const r = await new Promise((resolve) => {
      const chunks = [];
      const p = require('node:child_process').spawn(ffmpeg, ['-v', 'error', '-ss', String(at), '-i', out, '-frames:v', '1', '-vf', 'format=rgb24,crop=1:1:120:130', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      p.stdout.on('data', (d) => chunks.push(d));
      p.on('close', () => resolve(Buffer.concat(chunks)));
    });
    return [...r];
  };
  const isRed = ([r, g, b]) => r > 180 && g < 80 && b < 80;
  const isBlue = ([r, g, b]) => b > 180 && r < 80 && g < 80;
  assert.ok(isBlue(await pixel(0.2)), 'before the line: the shot itself');
  assert.ok(isRed(await pixel(0.75)), 'during the line: the subtitle');
  assert.ok(isBlue(await pixel(1.3)), 'after the line: the shot again');
  const [r, g, bl] = await pixel(1.75);
  assert.ok(r < 30 && g < 30 && bl < 30, 'the gap is black');
  const green = await pixel(2.5);
  assert.ok(green[1] > 100 && green[0] < 80, 'the smaller clip is scaled into the frame');
});
