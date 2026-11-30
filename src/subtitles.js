// Subtitles of a script project: one style for the whole project, and each shot's lines timed inside that shot.
// Tied to the shot, not to the episode clock, so a new pick, a reordered or a longer shot never shifts them.
// Kept in <project>/.blackbox/subtitles.json. Plain Node, no Electron.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = (projectDir) => path.join(projectDir, '.blackbox', 'subtitles.json');
const MAX_TEXT = 200;
const MAX_CUES = 50; // per shot
// spoken Chinese, as the script breakdown counts it (src/script-breakdown.js): about four characters a second
const CHARS_PER_SECOND = 4;
const MIN_CUE = 1.2;

const FONTS = ['Microsoft YaHei', 'SimHei', 'SimSun', 'KaiTi', 'FangSong', 'DengXian'];
const DEFAULT_STYLE = Object.freeze({
  font: 'Microsoft YaHei',
  size: 6, // percent of the picture's shorter side, so portrait, landscape and upscaled copies look alike
  bold: true,
  color: '#FFFFFF',
  outlineColor: '#000000',
  outline: 14, // stroke width as a percent of the font size
  x: 50, // centre of the text block, percent of the picture's width
  y: 86, // and of its height
  visible: true, // shown over the player (the export always includes them)
});

const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const color = (v, fallback) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : fallback);
const round = (n) => Math.round(n * 100) / 100;

function normalizeStyle(raw = {}, base = DEFAULT_STYLE) {
  return {
    font: typeof raw.font === 'string' && raw.font.trim() && raw.font.length <= 60 ? raw.font.trim() : base.font,
    size: clamp(raw.size, 2, 15, base.size),
    bold: typeof raw.bold === 'boolean' ? raw.bold : base.bold,
    color: color(raw.color, base.color),
    outlineColor: color(raw.outlineColor, base.outlineColor),
    outline: clamp(raw.outline, 0, 40, base.outline),
    x: clamp(raw.x, 0, 100, base.x),
    y: clamp(raw.y, 0, 100, base.y),
    visible: typeof raw.visible === 'boolean' ? raw.visible : base.visible,
  };
}

// One line: its text and when it shows inside its shot. A line may keep its own position, size or colour.
function normalizeCue(raw = {}) {
  const start = round(clamp(raw.start, 0, 600, 0));
  const end = round(Math.max(start + 0.1, clamp(raw.end, 0, 600, start + 2)));
  const cue = {
    id: typeof raw.id === 'string' && /^[a-z0-9]{4,16}$/.test(raw.id) ? raw.id : crypto.randomBytes(5).toString('hex'),
    text: String(raw.text || '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT),
    start,
    end,
  };
  if (raw.pos && typeof raw.pos === 'object') cue.pos = { x: clamp(raw.pos.x, 0, 100, 50), y: clamp(raw.pos.y, 0, 100, 86) };
  if (raw.size !== undefined && raw.size !== null && raw.size !== '') cue.size = clamp(raw.size, 2, 15, DEFAULT_STYLE.size);
  if (raw.color) cue.color = color(raw.color, DEFAULT_STYLE.color);
  return cue;
}

const normalizeCues = (cues) => (Array.isArray(cues) ? cues : []).slice(0, MAX_CUES).map(normalizeCue)
  .sort((a, b) => a.start - b.start);

function readFile(projectDir) {
  try {
    const data = JSON.parse(fs.readFileSync(FILE(projectDir), 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}

function createSubtitleStore(projectDir) {
  const file = FILE(projectDir);
  const load = () => {
    const raw = readFile(projectDir);
    const shots = {};
    for (const [id, cues] of Object.entries(raw.shots || {})) if (Array.isArray(cues) && cues.length) shots[id] = normalizeCues(cues);
    return { style: normalizeStyle(raw.style || {}), shots };
  };
  const save = (data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...data }, null, 2));
    fs.renameSync(tmp, file);
  };
  return {
    load,
    setStyle(style) {
      const data = load();
      data.style = normalizeStyle(style, data.style);
      save(data);
      return data.style;
    },
    setCues(shotId, cues) {
      const data = load();
      const clean = normalizeCues(cues);
      if (clean.length) data.shots[shotId] = clean; else delete data.shots[shotId];
      save(data);
      return clean;
    },
  };
}

// The lines a prompt has someone say: <d>[Chinese] 台词</d>, in order, with where in the prompt each one sits.
function dialogueOf(prompt) {
  const text = String(prompt || '');
  return [...text.matchAll(/<d>([\s\S]*?)<\/d>/g)]
    .map((m) => ({ text: m[1].replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim(), at: text.length ? m.index / text.length : 0 }))
    .filter((d) => d.text);
}

// First guess at when each line is spoken: where it sits in the prompt (the prompt tells the shot in order), as
// long as its characters take to say, one after another, all inside the shot. The user fine-tunes from there.
function cuesFromDialogue(prompt, duration) {
  const lines = dialogueOf(prompt);
  const total = Number(duration) > 0 ? Number(duration) : 5;
  const cues = [];
  let free = 0;
  lines.forEach((line, i) => {
    const spoken = Math.max(MIN_CUE, line.text.replace(/[\s，。！？、；：,.!?…—“”「」]/g, '').length / CHARS_PER_SECOND + 0.4);
    const left = lines.slice(i).length;
    // leave room for the lines still to come
    const latest = Math.max(free, total - left * MIN_CUE);
    let start = Math.min(Math.max(free, line.at * total - 0.3), latest);
    start = Math.max(0, start);
    const end = Math.min(total, Math.max(start + 0.5, start + spoken), total - (left - 1) * MIN_CUE);
    cues.push(normalizeCue({ text: line.text, start, end: Math.max(end, start + 0.3) }));
    free = cues[cues.length - 1].end;
  });
  return cues;
}

// The lines of an episode on its own clock, for an .srt: each shot's lines moved to where the shot starts, cut at
// its end. Shots left out of the episode (skipped gaps) take their lines with them.
function episodeCues(segments, shots) {
  const out = [];
  for (const seg of segments) {
    for (const cue of shots[seg.shotId] || []) {
      if (!cue.text.trim() || cue.start >= seg.duration) continue;
      out.push({ ...cue, start: round(seg.start + cue.start), end: round(seg.start + Math.min(cue.end, seg.duration)) });
    }
  }
  return out;
}

const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};
const toSrt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text.trim()}\n`).join('\n');

module.exports = { createSubtitleStore, normalizeStyle, normalizeCue, normalizeCues, dialogueOf, cuesFromDialogue, episodeCues, toSrt,
  DEFAULT_STYLE, FONTS };
