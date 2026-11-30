import { useEffect, useState } from 'react';
import { api, type Cue, type FilmState, type SubFont, type SubStyle } from '../../api';
import { Button, Field, Icon, Modal, Segmented, Select, useToast } from '../../components';
import { renderCue } from './subtitleDraw';

const PLACES: { value: string; label: string; y: number }[] = [
  { value: 'bottom', label: '底部', y: 86 }, { value: 'middle', label: '中间', y: 50 }, { value: 'top', label: '顶部', y: 12 },
];

// The look of every subtitle in the project, folded out in the shot's subtitle section so the player stays in
// full view: each change shows on the picture at once.
export function SubtitleStylePanel({ style, fonts, open, onToggle, onChange }: {
  style: SubStyle; fonts: SubFont[]; open: boolean; onToggle: (open: boolean) => void; onChange: (patch: Partial<SubStyle>) => void;
}) {
  const place = PLACES.find((p) => Math.abs(p.y - style.y) < 0.5 && Math.abs(style.x - 50) < 0.5)?.value || '';
  const range = (label: string, key: 'size' | 'outline', min: number, max: number, step: number, unit: string) => (
    <Field label={label} hint={`${style[key]}${unit}`}>
      <input type="range" id={`sub-${key}`} min={min} max={max} step={step} value={style[key]} onChange={(e) => onChange({ [key]: Number(e.target.value) })} />
    </Field>
  );
  return (
    <details className="sub-style" id="sub-style" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>字幕样式 <span className="hint">整个项目通用 · {fonts.find((f) => f.id === style.font)?.label || style.font} · {style.size}%</span></summary>
      <label className="check"><input type="checkbox" id="sub-visible" checked={style.visible} onChange={(e) => onChange({ visible: e.target.checked })} /> 播放时显示字幕</label>
      <Field label="字体">
        <Select id="sub-font" value={style.font} onChange={(e) => onChange({ font: e.target.value })}>
          {fonts.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          {!fonts.some((f) => f.id === style.font) ? <option value={style.font}>{style.font}（这台电脑没有）</option> : null}
        </Select>
      </Field>
      {range('字号', 'size', 2, 15, 0.5, '%')}
      <label className="check"><input type="checkbox" checked={style.bold} onChange={(e) => onChange({ bold: e.target.checked })} /> 粗体</label>
      <div className="sub-colors">
        <label>文字 <input type="color" id="sub-color" value={style.color} onChange={(e) => onChange({ color: e.target.value.toUpperCase() })} /></label>
        <label>描边 <input type="color" value={style.outlineColor} onChange={(e) => onChange({ outlineColor: e.target.value.toUpperCase() })} /></label>
      </div>
      {range('描边粗细', 'outline', 0, 40, 1, '%')}
      <Field label="位置" hint="也可以直接在画面上拖动字幕">
        <Segmented id="sub-place" value={place} onChange={(v) => onChange({ x: 50, y: PLACES.find((p) => p.value === v)!.y })}
          options={PLACES.map((p) => ({ value: p.value, label: p.label }))} />
      </Field>
      <p className="hint">字号按画面短边的百分比算，竖屏、横屏和超分后的成片看起来一样大。单句可以在下面单独改字号和位置。</p>
    </details>
  );
}

// Exports the episode as one MP4 with the subtitles in the picture. The page draws each line as an image with the
// same code as the preview; the app lays them over the shots and joins everything.
export function ExportFilmDialog({ episode, gapMode, hasUpscaled, onClose }: {
  episode: string; gapMode: string; hasUpscaled: boolean; onClose: () => void;
}) {
  const toast = useToast();
  const [upscaled, setUpscaled] = useState(hasUpscaled);
  const [srt, setSrt] = useState(false);
  const [state, setState] = useState<FilmState | null>(null);
  const [preparing, setPreparing] = useState('');
  useEffect(() => api.onFilm(setState), []);
  const running = !!preparing || state?.status === 'running';

  const start = async () => {
    setPreparing('正在检查镜头…');
    setState(null);
    try {
      const plan = await api.filmPrepare({ episode, gapMode, upscaled });
      if (!plan.ok) { toast(plan.message, { tone: 'bad' }); return; }
      const all = Object.values(plan.cues).flat() as Cue[];
      setPreparing(`正在绘制 ${all.length} 句字幕…`);
      const images: Record<string, { data: string; x: number; y: number }> = {};
      for (const cue of all) images[cue.id] = await renderCue(cue, plan.style, plan.target.width, plan.target.height);
      const r = await api.filmExport({ id: plan.id, images, srt });
      if (!r.ok) toast(r.message || '没能开始导出', { tone: 'bad' });
    } finally {
      setPreparing('');
    }
  };

  const gapText = gapMode === 'skip' ? '跳过没选中的镜头' : gapMode === 'cand' ? '没选中的镜头用候选顶上' : '没选中的镜头用黑屏占位';
  return (
    <Modal title={`导出成片 · ${episode}`} id="export-film" onClose={() => { if (!running) onClose(); }}
      actions={state?.status === 'done' ? <>
        <Button onClick={() => api.filmReveal()}><Icon name="folder" />打开所在文件夹</Button>
        <Button variant="primary" onClick={onClose}>完成</Button>
      </> : running ? <Button variant="danger" id="btn-film-cancel" disabled={!!preparing} onClick={() => api.filmCancel()}>取消导出</Button> : <>
        <Button variant="ghost" onClick={onClose}>关闭</Button>
        <Button variant="primary" id="btn-film-start" onClick={start}><Icon name="film" />开始导出</Button>
      </>}>
      <p className="lead">按时间轴顺序把这一集选中的镜头拼成一个 MP4，字幕压进画面，每个镜头的音量像播放时一样拉平。</p>
      <Field label="清晰度">
        <Segmented id="film-quality" value={upscaled ? 'up' : 'orig'} onChange={(v) => setUpscaled(v === 'up')}
          options={[{ value: 'orig', label: '原片' }, { value: 'up', label: hasUpscaled ? '超分版（没超分的镜头放大补齐）' : '超分版（本集还没有超分）' }]} />
      </Field>
      <p className="hint">{gapText}（跟时间轴上的设置一样）。成片保存在项目文件夹的「成片」里。</p>
      <label className="check"><input type="checkbox" id="film-srt" checked={srt} onChange={(e) => setSrt(e.target.checked)} /> 另存一份 .srt 字幕文件（给支持外挂字幕的平台）</label>
      {preparing ? <div className="film-progress" role="status">{preparing}<progress /></div> : null}
      {state && !preparing ? (
        <div className="film-progress" role="status" id="film-progress">
          {state.status === 'running' ? <><span>{state.message || '导出中'} · {state.percent}%</span><progress max={100} value={state.percent} /></>
            : state.status === 'done' ? <span className="ok">导出完成：{state.file}</span>
              : state.status === 'cancelled' ? <span>已取消</span>
                : state.status === 'failed' ? <span className="bad">导出失败：{state.message}</span> : null}
        </div>
      ) : null}
    </Modal>
  );
}
