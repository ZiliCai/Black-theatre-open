import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Cue, SubStyle } from '../../api';
import { containRect, effective, layout, paint, showingAt, type Box } from './subtitleDraw';

type Handle = { id: string; box: Box };

// The subtitles over the player: drawn each frame for where the video is, with a handle over each line showing
// so it can be dragged. Dropping a line that has its own position moves only it; otherwise all lines move.
export function SubtitleOverlay({ cues, style, getTime, getVideo, selected, onSelect, onMove }: {
  cues: Cue[]; style: SubStyle;
  getTime: () => number; // seconds into the shot
  getVideo: () => HTMLVideoElement | null; // for the picture's shape
  selected?: string; onSelect?: (id: string) => void;
  onMove?: (cueId: string, pos: { x: number; y: number }) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [handles, setHandles] = useState<Handle[]>([]);
  const handlesKey = useRef('');
  const drag = useRef<{ id: string; startX: number; startY: number; from: { x: number; y: number }; rect: Box; now: { x: number; y: number } } | null>(null);
  const live = useRef({ cues, style, getTime, getVideo });
  live.current = { cues, style, getTime, getVideo };

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const el = canvas.current;
      const box = host.current;
      const ctx = el?.getContext('2d');
      if (!el || !box || !ctx) return;
      const { cues: all, style: s } = live.current;
      const W = box.clientWidth;
      const H = box.clientHeight;
      const dpr = devicePixelRatio || 1;
      if (el.width !== Math.round(W * dpr) || el.height !== Math.round(H * dpr)) {
        el.width = Math.round(W * dpr);
        el.height = Math.round(H * dpr);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.width, el.height);
      const v = live.current.getVideo();
      const rect = containRect(W, H, v?.videoWidth || 0, v?.videoHeight || 0);
      // while dragging: the line itself, and when it follows the shared position, every line that does too
      const d = drag.current;
      const dragged = d ? all.find((x) => x.id === d.id) : undefined;
      const showing = showingAt(all, live.current.getTime())
        .map((c) => (d && (c.id === d.id || (dragged && !dragged.pos && !c.pos)) ? { ...c, pos: d.now } : c));
      const next: Handle[] = [];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const cue of showing) {
        const l = layout(ctx, cue, s, rect.w, rect.h);
        paint(ctx, l, s, rect.x + l.box.x, rect.y + l.box.y);
        next.push({ id: cue.id, box: { x: rect.x + l.box.x, y: rect.y + l.box.y, w: l.box.w, h: l.box.h } });
      }
      const key = next.map((h) => `${h.id}:${Math.round(h.box.x)},${Math.round(h.box.y)},${Math.round(h.box.w)},${Math.round(h.box.h)}`).join('|');
      if (key !== handlesKey.current) {
        handlesKey.current = key;
        setHandles(next);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const down = (e: ReactPointerEvent<HTMLDivElement>, id: string) => {
    if (!onMove) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect?.(id);
    const box = host.current!;
    const v = getVideo();
    const rect = containRect(box.clientWidth, box.clientHeight, v?.videoWidth || 0, v?.videoHeight || 0);
    const cue = cues.find((c) => c.id === id)!;
    const e0 = effective(cue, style);
    drag.current = { id, startX: e.clientX, startY: e.clientY, from: { x: e0.x, y: e0.y }, rect, now: { x: e0.x, y: e0.y } };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer: moves still arrive on the handle */ }
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const x = Math.min(100, Math.max(0, d.from.x + ((e.clientX - d.startX) / d.rect.w) * 100));
    const y = Math.min(100, Math.max(0, d.from.y + ((e.clientY - d.startY) / d.rect.h) * 100));
    d.now = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && (d.now.x !== d.from.x || d.now.y !== d.from.y)) onMove?.(d.id, d.now);
  };

  return (
    <div className="sub-layer" ref={host}>
      <canvas ref={canvas} />
      {onMove ? handles.map((h) => (
        <div key={h.id} className={`sub-handle ${selected === h.id ? 'on' : ''}`} title="拖动调整字幕位置"
          style={{ left: h.box.x, top: h.box.y, width: h.box.w, height: h.box.h }}
          onPointerDown={(e) => down(e, h.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      )) : null}
    </div>
  );
}
