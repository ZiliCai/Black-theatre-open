import { useEffect, useState } from 'react';
import { api, type Alert, type CloudStale, type UpdateInfo } from '../api';
import { Button, Icon, useToast } from '../components';
import { useApp } from './context';

// The project (or a folder setting) changed while ComfyUI runs: it still writes to the old folders until a restart,
// and the shot page will not start new takes until then.
export function PendingBanner() {
  const { status, project } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const dirs = status?.dirs;
  if (status?.state !== 'running' || !dirs || !(dirs.output?.pending || dirs.input?.pending)) return null;
  return (
    <div className="banner info" id="pending-banner">
      <Icon name="refresh" />
      <span className="t">{project ? `已切换到《${project.name}》` : '目录已更改'}</span>
      <span className="s">ComfyUI 还在使用原来的输出/输入文件夹，重启后才会改用新的。</span>
      <Button size="sm" variant="primary" disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await api.restart();
        setBusy(false);
        toast(r.message || '', { tone: r.ok ? 'ok' : 'bad' });
      }}>重启 ComfyUI</Button>
    </div>
  );
}

// ComfyUI wrote an error to its log: say so, and let the user copy a ready-made report.
export function AlertBanner() {
  const [alert, setAlert] = useState<Alert>(null);
  const toast = useToast();
  useEffect(() => api.onAlert(setAlert), []);
  if (!alert) return null;
  return (
    <div className="banner" id="alert-banner" role="alert">
      <Icon name="warn" />
      <span className="t">{alert.title}</span>
      <span className="s ellipsis">{alert.sub}</span>
      <Button size="sm" id="btn-alert-copy" onClick={async () => {
        const r = await api.copyReport();
        toast(r.message || '', { tone: r.ok ? 'ok' : 'bad' });
      }}><Icon name="copy" />复制报错</Button>
      <Button size="sm" variant="ghost" id="btn-alert-dismiss" onClick={() => api.dismissAlert()}>关闭</Button>
    </div>
  );
}

// The selected AutoDL instance was set up by an older version of the app: rerunning the setup brings it up to date.
export function CloudStaleBanner() {
  const { go } = useApp();
  const [stale, setStale] = useState<CloudStale>(null);
  useEffect(() => {
    void api.cloudStale().then(setStale);
    return api.onCloudStale(setStale);
  }, []);
  if (!stale) return null;
  return (
    <div className="banner info" id="cloud-stale-banner" role="status">
      <Icon name="refresh" />
      <span className="t">云端配置需要更新</span>
      <span className="s">软件升级了，这台实例上的出片环境还是旧版。到「远程 GPU」点「重新配置…」再点「重新配置并验收」，已下载的模型会复用。</span>
      <Button size="sm" variant="primary" id="btn-cloud-stale" onClick={() => go('settings', 'remote')}>去更新</Button>
    </div>
  );
}

const SKIP_KEY = 'blackbox.update.skip';
const readSkip = () => { try { return localStorage.getItem(SKIP_KEY) || ''; } catch { return ''; } };

// A newer release is on GitHub. Installing it over this one keeps settings and projects.
export function UpdateBanner() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    void api.updateGet().then(setInfo);
    return api.onUpdate(setInfo);
  }, []);
  const latest = info?.latest;
  if (!latest || latest.version === hidden || latest.version === readSkip()) return null;
  return (
    <div className="banner info" id="update-banner" role="status">
      <Icon name="sparkle" />
      <span className="t">新版本 {latest.version}</span>
      <span className="s ellipsis">{latest.name ? latest.name + ' · ' : ''}下载安装包后先关掉软件再运行，直接覆盖安装，设置和剧本项目都会保留。</span>
      <Button size="sm" variant="primary" id="btn-update-open" onClick={() => api.updateOpen()}>下载新版</Button>
      <Button size="sm" variant="ghost" id="btn-update-later" onClick={() => setHidden(latest.version)}>以后再说</Button>
      <Button size="sm" variant="ghost" id="btn-update-skip" onClick={() => {
        try { localStorage.setItem(SKIP_KEY, latest.version); } catch { /* only hidden for this launch */ }
        setHidden(latest.version);
      }}>跳过这个版本</Button>
    </div>
  );
}
