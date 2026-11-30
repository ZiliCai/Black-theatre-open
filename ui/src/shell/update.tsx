import { useEffect, useState } from 'react';
import { api, type UpdateInfo } from '../api';
import { Button, useToast } from '../components';

// The update state the main process keeps: what is newer, and how far its installer download got.
export function useUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    void api.updateGet().then(setInfo);
    return api.onUpdate(setInfo);
  }, []);
  return [info, setInfo] as const;
}

const mb = (bytes: number) => (bytes / 2 ** 20).toFixed(0);

// Download → install in place for installed copies; a link to the release page for everything else.
export function UpdateActions({ info, size = 'sm' }: { info: UpdateInfo; size?: 'sm' }) {
  const toast = useToast();
  const latest = info.latest;
  if (!latest) return null;
  const d = info.download;
  if (!latest.installable || !info.canInstall) {
    return <Button size={size} variant="primary" id="btn-update-open" onClick={() => api.updateOpen()}>下载新版</Button>;
  }
  if (d.state === 'downloading') {
    const percent = d.total ? Math.floor((100 * d.received) / d.total) : 0;
    return <span className="update-progress" role="status">
      <progress max={100} value={percent} aria-label="新版本下载进度" />
      正在下载 {percent}%（{mb(d.received)} / {mb(d.total)} MB{d.source ? ' · ' + d.source : ''}）
    </span>;
  }
  if (d.state === 'ready') {
    return <Button size={size} variant="primary" id="btn-update-install" onClick={async () => {
      const r = await api.updateInstall();
      if (!r.ok) toast(r.message || '', { tone: 'bad' });
      else toast('正在关闭并安装新版本，装好后会自动重新打开…', { tone: 'ok' });
    }}>重启并安装</Button>;
  }
  return <>
    {d.state === 'failed' ? <span className="update-error" role="alert">{d.error}</span> : null}
    <Button size={size} variant="primary" id="btn-update-download" onClick={async () => {
      const r = await api.updateDownload();
      if (!r.ok) toast(r.message || '', { tone: 'bad' });
    }}>{d.state === 'failed' ? '重新下载' : '下载并安装'}</Button>
  </>;
}
