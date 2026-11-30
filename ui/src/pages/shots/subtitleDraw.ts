import type { Cue, SubStyle } from '../../api';

// One drawing of a subtitle line, used for the preview over the player and for the PNGs the export lays over the
// film, so what was seen is what the file shows. Sizes are fractions of the picture: any display size, any
// export size, the same look.

export type Box = { x: number; y: number; w: number; h: number };
const MAX_WIDTH = 0.9; // of the picture's width
const LINE = 1.28; // line height, times the font size

export const fontOf = (style: SubStyle, px: number) =>
  `${style.bold ? 700 : 400} ${px}px "${style.font}", "Microsoft YaHei", "Noto Sans SC", sans-serif`;

// Where a line goes and how big it is: its own settings where it has them, else the project's.
export function effective(cue: Cue, style: SubStyle) {
  return {
    size: cue.size ?? style.size,
    color: cue.color ?? style.color,
    x: cue.pos ? cue.pos.x : style.x,
    y: cue.pos ? cue.pos.y : style.y,
  };
}

// Breaks text to fit: Chinese may break between any two characters, a Latin word stays whole. Hand-typed
// line breaks are kept.
export function wrap(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, width: number) {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const tokens = para.match(/[A-Za-z0-9'’.,!?\-]+\s*|\s+|./gu) || [];
    let line = '';
    for (const t of tokens) {
      if (line && ctx.measureText(line + t).width > width) {
        out.push(line.trimEnd());
        line = t.trimStart();
      } else {
        line += t;
      }
    }
    out.push(line.trimEnd());
  }
  return out.filter((l, _i, all) => l || all.length === 1);
}

// Lays a line out on a picture W×H: its lines, font size, stroke and the box it covers (kept inside the picture).
export function layout(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, cue: Cue, style: SubStyle, W: number, H: number) {
  const e = effective(cue, style);
  const px = Math.max(8, (e.size / 100) * Math.min(W, H));
  const stroke = (style.outline / 100) * px;
  ctx.font = fontOf(style, px);
  const lines = wrap(ctx, cue.text.trim(), W * MAX_WIDTH);
  const lineH = px * LINE;
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width), 1);
  const pad = stroke + px * 0.15;
  const w = textW + pad * 2;
  const h = lines.length * lineH + pad * 2;
  const x = Math.min(Math.max((e.x / 100) * W - w / 2, 0), Math.max(0, W - w));
  const y = Math.min(Math.max((e.y / 100) * H - h / 2, 0), Math.max(0, H - h));
  return { lines, px, stroke, lineH, pad, color: e.color, box: { x, y, w, h } as Box };
}

// Draws a laid-out line with its top-left corner at (ox, oy) of the box.
export function paint(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, l: ReturnType<typeof layout>, style: SubStyle, ox: number, oy: number) {
  ctx.font = fontOf(style, l.px);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  const cx = ox + l.box.w / 2;
  l.lines.forEach((line, i) => {
    const cy = oy + l.pad + l.lineH * (i + 0.5);
    if (l.stroke > 0) {
      ctx.strokeStyle = style.outlineColor;
      ctx.lineWidth = l.stroke * 2; // half of the stroke falls under the fill
      ctx.strokeText(line, cx, cy);
    }
    ctx.fillStyle = l.color;
    ctx.fillText(line, cx, cy);
  });
}

// The lines showing at time t (seconds into the shot).
export const showingAt = (cues: Cue[], t: number) => cues.filter((c) => c.text.trim() && t >= c.start && t < c.end);

// A line as a transparent PNG for a W×H film, cropped to its box: what the export lays over the picture.
export async function renderCue(cue: Cue, style: SubStyle, W: number, H: number) {
  await document.fonts.load(fontOf(style, 40), cue.text).catch(() => {});
  const probe = document.createElement('canvas').getContext('2d')!;
  const l = layout(probe, cue, style, W, H);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(l.box.w);
  canvas.height = Math.ceil(l.box.h);
  paint(canvas.getContext('2d')!, l, style, 0, 0);
  const data = canvas.toDataURL('image/png').split(',')[1];
  return { data, x: Math.round(l.box.x), y: Math.round(l.box.y) };
}

// The picture's rectangle inside a box when shown "contain" (letterboxed), in the box's coordinates.
export function containRect(boxW: number, boxH: number, videoW: number, videoH: number): Box {
  if (!videoW || !videoH || !boxW || !boxH) return { x: 0, y: 0, w: boxW, h: boxH };
  const s = Math.min(boxW / videoW, boxH / videoH);
  const w = videoW * s;
  const h = videoH * s;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}
