const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../src/subtitles');

test('style and lines are cleaned up: ranges, colours, unknown fields', () => {
  const style = S.normalizeStyle({ size: 99, color: 'red', outline: -3, x: 140, font: '  KaiTi ', bold: 'yes', extra: 1 });
  assert.deepEqual(style, { ...S.DEFAULT_STYLE, size: 15, outline: 0, x: 100, font: 'KaiTi' });
  const cue = S.normalizeCue({ text: 'a\r\nb', start: 2, end: 1, pos: { x: 'x', y: 30 }, size: '', color: '#00ff00' });
  assert.equal(cue.text, 'a\nb');
  assert.ok(cue.end > cue.start, 'an end before the start is pushed after it');
  assert.deepEqual(cue.pos, { x: 50, y: 30 });
  assert.equal(cue.size, undefined, 'an empty size means "same as the style"');
  assert.equal(cue.color, '#00FF00');
  assert.match(cue.id, /^[a-z0-9]{4,16}$/);
});

test('the store keeps the style and each shot\'s lines, in time order', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-subs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = S.createSubtitleStore(dir);
  assert.deepEqual(store.load(), { style: S.DEFAULT_STYLE, shots: {} });
  store.setStyle({ size: 8 });
  store.setCues('MOTION-E01-02', [{ id: 'bbbbbb', text: '二', start: 3, end: 4 }, { id: 'aaaaaa', text: '一', start: 1, end: 2 }]);
  const again = S.createSubtitleStore(dir).load();
  assert.equal(again.style.size, 8);
  assert.equal(again.style.font, S.DEFAULT_STYLE.font, 'a partial change keeps the rest');
  assert.deepEqual(again.shots['MOTION-E01-02'].map((c) => c.text), ['一', '二']);
  store.setCues('MOTION-E01-02', []);
  assert.deepEqual(S.createSubtitleStore(dir).load().shots, {}, 'a shot without lines is dropped');
  fs.writeFileSync(path.join(dir, '.blackbox', 'subtitles.json'), '{broken');
  assert.deepEqual(S.createSubtitleStore(dir).load().shots, {}, 'a damaged file reads as empty');
});

const PROMPT = '[Shot 1] She looks up, and says quietly, <d>[Chinese] 舟舟。</d> A long pause, the fog drifting, her hand rising slowly to the lamp and pressing it off. Then she turns and answers, <d>[Chinese] 你听我说——我们得马上离开这里。</d> She stays there.';

test('spoken lines come out of the prompt in order, without the language tag', () => {
  const lines = S.dialogueOf(PROMPT);
  assert.deepEqual(lines.map((l) => l.text), ['舟舟。', '你听我说——我们得马上离开这里。']);
  assert.ok(lines[0].at < lines[1].at);
  assert.deepEqual(S.dialogueOf('No dialogue at all.'), []);
});

test('first timing guess: in order, not overlapping, inside the shot, longer lines shown longer', () => {
  for (const duration of [3, 6, 10]) {
    const cues = S.cuesFromDialogue(PROMPT, duration);
    assert.equal(cues.length, 2);
    for (const c of cues) {
      assert.ok(c.start >= 0 && c.end <= duration + 1e-9 && c.end > c.start, JSON.stringify({ duration, c }));
    }
    assert.ok(cues[1].start >= cues[0].end - 1e-9, 'the second line starts after the first ends');
  }
  const roomy = S.cuesFromDialogue(PROMPT, 10);
  assert.ok(roomy[1].end - roomy[1].start > roomy[0].end - roomy[0].start, 'more characters, longer on screen');
  assert.ok(roomy[1].start > 3, 'a line late in the prompt starts late in the shot');
});

test('episode clock and .srt: lines move with their shot and stop at its end; skipped shots drop theirs', () => {
  const segments = [{ shotId: 'A', start: 0, duration: 4 }, { shotId: 'C', start: 4, duration: 5 }];
  const shots = {
    A: [S.normalizeCue({ id: 'aaaaaa', text: '第一句', start: 1, end: 6 })],
    B: [S.normalizeCue({ id: 'bbbbbb', text: '被跳过的镜头', start: 0, end: 1 })],
    C: [S.normalizeCue({ id: 'cccccc', text: '  ', start: 0, end: 1 }), S.normalizeCue({ id: 'dddddd', text: '第二句', start: 0.5, end: 2.25 })],
  };
  const cues = S.episodeCues(segments, shots);
  assert.deepEqual(cues.map((c) => [c.text, c.start, c.end]), [['第一句', 1, 4], ['第二句', 4.5, 6.25]]);
  assert.equal(S.toSrt(cues), '1\n00:00:01,000 --> 00:00:04,000\n第一句\n\n2\n00:00:04,500 --> 00:00:06,250\n第二句\n');
});
