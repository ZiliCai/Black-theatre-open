import { useEffect, useRef, useState } from 'react';
import { api, type Cue, type SubFont, type SubStyle } from '../../api';
import { SubtitleStylePanel } from './FilmTools';
import { Button, Icon, TextArea, TextInput, useToast } from '../../components';
import { useDialog } from '../../components/dialog';

const r1 = (n: number) => Math.round(n * 10) / 10;
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

// The subtitle lines of one shot: what they say, when inside the shot they show, and optionally their own
// position or size. Times are seconds from the start of this shot.
export function SubtitleEditor({ shotId, cues, style, fonts, styleOpen, onStyleOpen, onStyle, duration, getTime, seek, selected, onSelect, onChange }: {
  shotId: string; cues: Cue[]; style: SubStyle; duration: number;
  fonts: SubFont[]; styleOpen: boolean; onStyleOpen: (open: boolean) => void; onStyle: (patch: Partial<SubStyle>) => void;
  getTime: () => number; seek: (t: number) => void;
  selected: string; onSelect: (id: string) => void;
  onChange: (cues: Cue[]) => void;
}) {
  const toast = useToast();
  const { confirm } = useDialog();
  const [busy, setBusy] = useState(false);
  // the timeline's 字幕样式 button opens the style and brings it into view
  const section = useRef<HTMLElement>(null);
  useEffect(() => { if (styleOpen) section.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [styleOpen]);
  const set = (id: string, patch: Partial<Cue>) => onChange(cues.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const fromDialogue = async () => {
    if (cues.length && !(await confirm({ title: '从台词生成字幕', message: '用提示词里的台词重新生成这一镜的字幕？', detail: '现有的字幕会被替换。', okLabel: '替换' }))) return;
    setBusy(true);
    const r = await api.subsDialogue({ shotId, duration });
    setBusy(false);
    if (!r.ok) { toast(r.message || '没有找到台词', { tone: 'bad' }); return; }
    onChange(r.cues as Cue[]);
    toast(`已生成 ${(r.cues as Cue[]).length} 句字幕，时间是估的，播放对照后微调`);
  };
  const add = () => {
    const start = r1(Math.min(Math.max(0, getTime()), Math.max(0, duration - 0.5)));
    const cue: Cue = { id: newId(), text: '', start, end: r1(Math.min(duration, start + 2)) };
    onChange([...cues, cue].sort((a, b) => a.start - b.start));
    onSelect(cue.id);
  };
  const num = (v: string, fallback: number) => (v.trim() === '' || !Number.isFinite(Number(v)) ? fallback : Math.max(0, Number(v)));

  return (
    <section className="sec subs-editor" id="subs-editor" ref={section}>
      <div className="c-section-title"><span>字幕</span><span className="hint num">{cues.length ? `${cues.length} 句 · 时间从本镜开头算（秒）` : '这一镜还没有字幕'}</span></div>
      <SubtitleStylePanel style={style} fonts={fonts} open={styleOpen} onToggle={onStyleOpen} onChange={onStyle} />
      <div className="subs-actions">
        <Button size="sm" id="btn-subs-dialogue" disabled={busy} onClick={fromDialogue} title="把提示词里 <d>…</d> 的台词做成字幕，按位置和字数估时间">
          <Icon name="sparkle" />从台词生成</Button>
        <Button size="sm" variant="ghost" id="btn-subs-add" onClick={add}><Icon name="plus" />加一句</Button>
      </div>
      {cues.map((c, i) => (
        <div key={c.id} className={`sub-row ${selected === c.id ? 'on' : ''}`} data-cue={c.id}
          onFocus={() => onSelect(c.id)} onClick={() => onSelect(c.id)}>
          <div className="sub-head">
            <span className="num">{i + 1}</span>
            <button type="button" className="sub-jump" title="跳到这句开始" onClick={() => seek(c.start)}><Icon name="play" size={12} /></button>
            <label>从 <TextInput small type="number" step={0.1} min={0} value={c.start} onChange={(e) => set(c.id, { start: r1(num(e.target.value, c.start)) })} /></label>
            <button type="button" className="sub-now" title="用播放器现在的位置做开始" onClick={() => set(c.id, { start: r1(getTime()) })}>当前</button>
            <label>到 <TextInput small type="number" step={0.1} min={0} value={c.end} onChange={(e) => set(c.id, { end: r1(num(e.target.value, c.end)) })} /></label>
            <button type="button" className="sub-now" title="用播放器现在的位置做结束" onClick={() => set(c.id, { end: r1(getTime()) })}>当前</button>
            <button type="button" className="sub-del" title="删除这句" onClick={() => onChange(cues.filter((x) => x.id !== c.id))}><Icon name="trash" size={13} /></button>
          </div>
          <TextArea rows={2} value={c.text} placeholder="字幕内容" maxLength={200} onChange={(e) => set(c.id, { text: e.target.value })} />
          <div className="sub-own">
            <label className="check" title="勾上后拖动只移动这一句；不勾时所有字幕一起移动">
              <input type="checkbox" checked={!!c.pos} onChange={(e) => set(c.id, { pos: e.target.checked ? { x: style.x, y: style.y } : undefined })} /> 单独位置</label>
            <label title="留空跟整体字号一样">字号 <TextInput small type="number" step={0.5} min={2} max={15} placeholder={String(style.size)} value={c.size ?? ''}
              onChange={(e) => set(c.id, { size: e.target.value === '' ? undefined : Math.min(15, Math.max(2, Number(e.target.value) || style.size)) })} /></label>
            {c.end > duration + 0.05 ? <span className="sub-warn">超出本镜长度（{duration.toFixed(1)} 秒），超出部分不显示</span> : null}
            {c.end <= c.start ? <span className="sub-warn">结束要晚于开始</span> : null}
          </div>
        </div>
      ))}
    </section>
  );
}
