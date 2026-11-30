// Exporting an episode as one video: the shots in timeline order, each brought to one size, frame rate and
// loudness, with its subtitle lines laid over it, then joined without a second encode. Subtitles arrive as
// transparent PNGs drawn by the page with the same code as its preview, so the file matches what was seen, and
// any ffmpeg build works (no libass, no fonts to find). Plain Node, no Electron.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// the player levels every shot the same way (ui/src/pages/shots/Viewer.tsx): keep the file sounding like it
const TARGET_DB = -30;
const MAX_GAIN_DB = 12;
const FADE = 0.12;
const RATE = 48000;

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const secs = (n) => (Math.round(n * 1000) / 1000).toFixed(3);

// The ffmpeg this copy can use: the one shipped beside the app, an override, or one on PATH.
function ffmpegCandidates({ resourcesPath, packaged, env = process.env, platform = process.platform }) {
  const list = [];
  if (env.BBT_FFMPEG) list.push(env.BBT_FFMPEG);
  if (packaged && resourcesPath) list.push(path.join(resourcesPath, 'ffmpeg', platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  list.push(platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  return list;
}

function run(bin, args, { signal, onLine } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: e.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let buffer = '';
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    if (signal) {
      if (signal.aborted) kill();
      signal.addEventListener('abort', kill, { once: true });
    }
    child.stdout.on('data', (d) => {
      const text = d.toString();
      stdout += text.length < 65536 ? text : '';
      if (!onLine) return;
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      lines.forEach(onLine);
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-20000); });
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: e.message }));
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', kill);
      resolve({ code, stdout, stderr });
    });
  });
}

async function findFfmpeg(options) {
  for (const bin of ffmpegCandidates(options)) {
    if (path.isAbsolute(bin) && !fs.existsSync(bin)) continue;
    const r = await run(bin, ['-hide_banner', '-version']);
    if (r.code === 0 && /ffmpeg version/.test(r.stdout)) return bin;
  }
  return null;
}

// What `ffmpeg -i` says about a file: picture size, frame rate, length, and whether it has sound.
function parseProbe(text) {
  const video = /Stream #\S+.*?: Video: .*?(\d{2,5})x(\d{2,5})(?:[ ,\[]).*?(?:, ([\d.]+) fps|, ([\d.]+) tbr)/.exec(text);
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  return {
    width: video ? Number(video[1]) : 0,
    height: video ? Number(video[2]) : 0,
    fps: video ? Number(video[3] || video[4]) || 0 : 0,
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    audio: /Stream #\S+.*?: Audio:/.test(text),
  };
}

async function probe(ffmpeg, file) {
  const r = await run(ffmpeg, ['-hide_banner', '-i', file]);
  return parseProbe(r.stderr);
}

async function meanVolume(ffmpeg, file, signal) {
  const r = await run(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { signal });
  const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(r.stderr);
  return m ? Number(m[1]) : null;
}
const gainDb = (mean) => (mean === null || mean <= -90 ? 0 : Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, TARGET_DB - mean)));

// The size and frame rate of the film: the largest picture among the shots (upscaled ones win), its frame rate.
function chooseTarget(metas) {
  const shown = metas.filter((m) => m && m.width && m.height);
  if (!shown.length) return { width: 1280, height: 720, fps: 24 };
  const big = shown.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
  const fps = shown.find((m) => m.fps)?.fps || 24;
  return { width: even(big.width), height: even(big.height), fps: Math.min(60, Math.max(12, Math.round(fps * 1000) / 1000)) };
}

// One shot as an intermediate file: scaled into the frame (black bars when the shape differs), at the film's frame
// rate, its lines laid over it while they show, sound levelled and faded at both ends. A gap is black and silent.
function segmentArgs({ file, audio, duration, target, overlays = [], gain = 0, out }) {
  const { width: W, height: H, fps } = target;
  const D = secs(duration);
  const args = ['-hide_banner', '-nostats', '-y', '-progress', 'pipe:1'];
  let next = 0;
  let videoIn;
  let audioIn;
  if (file) {
    args.push('-i', file);
    videoIn = next;
    if (audio) audioIn = next;
    next++;
  } else {
    args.push('-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${fps}:d=${D}`);
    videoIn = next++;
  }
  if (audioIn === undefined) {
    args.push('-f', 'lavfi', '-t', D, '-i', `anullsrc=r=${RATE}:cl=stereo`);
    audioIn = next++;
  }
  const first = next;
  for (const o of overlays) { args.push('-i', o.file); next++; }
  const graph = [`[${videoIn}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[v0]`];
  overlays.forEach((o, i) => {
    graph.push(`[v${i}][${first + i}:v]overlay=x=${Math.round(o.x)}:y=${Math.round(o.y)}:enable='between(t,${secs(o.start)},${secs(o.end)})'[v${i + 1}]`);
  });
  const fadeOut = Math.max(0, duration - FADE);
  graph.push(`[${audioIn}:a]aresample=${RATE},aformat=sample_fmts=s16:channel_layouts=stereo,volume=${gain.toFixed(2)}dB,`
    + `afade=t=in:d=${FADE},afade=t=out:st=${secs(fadeOut)}:d=${FADE},apad[a]`);
  args.push('-filter_complex', graph.join(';'), '-map', `[v${overlays.length}]`, '-map', '[a]', '-t', D,
    '-c:v', 'libx264', '-preset', 'faster', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps),
    '-c:a', 'pcm_s16le', '-ar', String(RATE), '-ac', '2', out);
  return args;
}

// Joins the intermediates without touching the picture; the sound becomes AAC once, at the end.
function joinArgs(listFile, out) {
  return ['-hide_banner', '-nostats', '-y', '-progress', 'pipe:1', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];
}
const concatList = (files) => files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';

// items: [{ shotId, file (absolute, or null for black), duration }]; overlays: { [shotId]: [{ file, x, y, start, end }] }
async function exportFilm({ ffmpeg, items, target, overlays = {}, workDir, out, onProgress = () => {}, signal }) {
  fs.mkdirSync(workDir, { recursive: true });
  const total = items.reduce((n, it) => n + it.duration, 0) || 1;
  let doneSeconds = 0;
  const parts = [];
  const report = (seconds, message) => onProgress({ percent: Math.min(99, Math.floor((100 * seconds) / total * 0.97)), message });
  for (let i = 0; i < items.length; i++) {
    if (signal?.aborted) throw new Error('已取消');
    const it = items[i];
    const part = path.join(workDir, `part-${String(i).padStart(4, '0')}.mkv`);
    const meta = it.file ? it.meta || await probe(ffmpeg, it.file) : null;
    const gain = it.file && meta.audio ? gainDb(await meanVolume(ffmpeg, it.file, signal)) : 0;
    report(doneSeconds, `第 ${i + 1} / ${items.length} 个镜头`);
    const args = segmentArgs({ file: it.file, audio: !!(meta && meta.audio), duration: it.duration, target, overlays: overlays[it.shotId] || [], gain, out: part });
    const r = await run(ffmpeg, args, { signal, onLine: (line) => {
      const m = /^out_time_us=(\d+)/.exec(line);
      if (m) report(doneSeconds + Math.min(it.duration, Number(m[1]) / 1e6), `第 ${i + 1} / ${items.length} 个镜头`);
    } });
    if (signal?.aborted) throw new Error('已取消');
    if (r.code !== 0) throw new Error(`第 ${i + 1} 个镜头（${it.shotId}）处理失败：${lastError(r.stderr)}`);
    parts.push(part);
    doneSeconds += it.duration;
  }
  const list = path.join(workDir, 'parts.txt');
  fs.writeFileSync(list, concatList(parts));
  onProgress({ percent: 97, message: '正在拼接成片' });
  const tmpOut = `${out}.part.mp4`;
  const r = await run(ffmpeg, joinArgs(list, tmpOut), { signal });
  if (signal?.aborted) { fs.rmSync(tmpOut, { force: true }); throw new Error('已取消'); }
  if (r.code !== 0) { fs.rmSync(tmpOut, { force: true }); throw new Error('拼接失败：' + lastError(r.stderr)); }
  fs.renameSync(tmpOut, out);
  onProgress({ percent: 100, message: '完成' });
  return out;
}

const lastError = (stderr) => String(stderr || '').trim().split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ').slice(0, 300) || '未知错误';

module.exports = { ffmpegCandidates, findFfmpeg, parseProbe, probe, meanVolume, gainDb, chooseTarget, segmentArgs, joinArgs, concatList, exportFilm, run };
