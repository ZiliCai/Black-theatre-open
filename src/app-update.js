// Newer releases: where to look, what to download, how to install. Plain Node; main.js supplies fetch.
//
// Every release publishes two files: the installer and latest.json (scripts/update-manifest.js), on GitHub and on
// each mirror in package.json "updateMirrors" (a base URL holding both files, for users who cannot reach GitHub).
// Mirrors are asked first, then GitHub. A release without latest.json is still announced, but only as a link.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO = 'ZiliCai/Black-theatre-open';
const RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const PAGE = `https://github.com/${REPO}/releases/`;
const MANIFEST = 'latest.json';
const INSTALLER = /^BlackBox-Theater-Setup-\d+\.\d+\.\d+-x64\.exe$/;
// What electron-updater passes to an electron-builder NSIS installer: update in place, silently, then start the app.
const INSTALL_ARGS = ['--updated', '/S', '--force-run'];

// "v2.1.5" or "2.1.5" -> [2, 1, 5]; anything else (models-v1, 2.2.0-beta) is not an app release.
function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

const isNewer = (version, current) => {
  const a = parseVersion(version);
  const b = parseVersion(current);
  return !!(a && b && compare(a, b) > 0);
};

// The newest published app release above `current`, or null. Drafts, pre-releases and model releases are skipped.
function pickLatest(releases, current) {
  if (!parseVersion(current) || !Array.isArray(releases)) return null;
  let best = null;
  for (const r of releases) {
    const version = r && !r.draft && !r.prerelease ? parseVersion(r.tag_name) : null;
    if (!version || !isNewer(version.join('.'), current)) continue;
    if (best && compare(version, best.parts) <= 0) continue;
    // Only ever open this repository's own release page.
    const url = typeof r.html_url === 'string' && r.html_url.startsWith(PAGE) ? r.html_url : PAGE + 'latest';
    const manifest = (r.assets || []).find((a) => a && a.name === MANIFEST && typeof a.browser_download_url === 'string');
    best = { parts: version, version: version.join('.'), name: String(r.name || '').slice(0, 120), url,
      manifestUrl: manifest ? manifest.browser_download_url : '' };
  }
  if (!best) return null;
  const { parts, ...latest } = best;
  return latest;
}

// latest.json as published, or null when it is not one this app can install from.
function readManifest(raw) {
  if (!raw || typeof raw !== 'object' || !parseVersion(raw.version)) return null;
  const f = raw.installer;
  if (!f || !INSTALLER.test(f.name) || !Number.isSafeInteger(f.size) || f.size <= 0 || !/^[0-9a-f]{64}$/.test(f.sha256)) return null;
  if (!f.name.includes(`-${raw.version}-`)) return null;
  return { version: raw.version, name: String(raw.name || '').slice(0, 120), notes: String(raw.notes || '').slice(0, 2000),
    installer: { name: f.name, size: f.size, sha256: f.sha256 } };
}

const githubInstaller = (version, name) => `https://github.com/${REPO}/releases/download/v${version}/${name}`;
const trimBase = (base) => String(base || '').replace(/\/+$/, '') + '/';

// Mirrors from package.json, plus a test override. Only https (or http on this computer, for tests).
function mirrorList(pkgMirrors, env = process.env) {
  const raw = env.BBT_UPDATE_BASE ? [{ label: '测试源', base: env.BBT_UPDATE_BASE }] : (Array.isArray(pkgMirrors) ? pkgMirrors : []);
  return raw.filter((m) => m && typeof m.base === 'string' && /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(m.base))
    .map((m) => ({ label: String(m.label || '镜像'), base: trimBase(m.base) }));
}

async function getJson(fetch, url, timeoutMs) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'BlackBox-Theater' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// { current, latest, checkedAt, error }. latest.installable says whether the app can download and install it;
// latest.downloads lists every URL known to serve that exact installer (all checked against the same SHA-256).
async function checkForUpdate({ current, fetch, mirrors = [], timeoutMs = 10000 }) {
  const errors = [];
  const found = [];
  for (const m of mirrors) {
    try {
      const manifest = readManifest(await getJson(fetch, m.base + MANIFEST, timeoutMs));
      if (!manifest) throw new Error('latest.json 格式不对');
      found.push({ source: m.label, manifest, url: m.base + manifest.installer.name });
    } catch (e) { errors.push(`${m.label}：${e.message}`); }
  }
  let release = null;
  try {
    release = pickLatest(await getJson(fetch, RELEASES, timeoutMs), current);
    if (release && release.manifestUrl) {
      const manifest = readManifest(await getJson(fetch, release.manifestUrl, timeoutMs));
      if (manifest && manifest.version === release.version) found.push({ source: 'GitHub', manifest, url: githubInstaller(manifest.version, manifest.installer.name) });
    }
  } catch (e) { errors.push(`GitHub：${e.message}`); }

  // The newest version any source offers; every source offering that same file becomes a download.
  const newest = found.filter((f) => isNewer(f.manifest.version, current))
    .sort((a, b) => compare(parseVersion(b.manifest.version), parseVersion(a.manifest.version)))[0];
  let latest = null;
  if (newest) {
    const same = found.filter((f) => f.manifest.version === newest.manifest.version && f.manifest.installer.sha256 === newest.manifest.installer.sha256);
    const m = newest.manifest;
    latest = { version: m.version, name: m.name || release?.name || '', notes: m.notes, url: release?.version === m.version ? release.url : PAGE + 'tag/v' + m.version,
      installable: true, installer: m.installer, downloads: same.map((f) => ({ source: f.source, url: f.url })) };
  } else if (release) {
    latest = { version: release.version, name: release.name, notes: '', url: release.url, installable: false, installer: null, downloads: [] };
  }
  const reached = found.length > 0 || release !== null || errors.length < mirrors.length + 1;
  return { current, latest, checkedAt: Date.now(), error: reached ? '' : errors.join('；') };
}

const sha256File = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});

// Downloads the installer into dir from the first source that serves the right bytes. Resolves to its path.
async function downloadInstaller({ latest, fetch, dir, onProgress = () => {}, timeoutMs = 60000 }) {
  if (!latest || !latest.installable) throw new Error('这个版本只能到发布页手动下载');
  const { name, size, sha256 } = latest.installer;
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, name);
  if (fs.existsSync(dest) && fs.statSync(dest).size === size && await sha256File(dest) === sha256) return dest;
  const errors = [];
  for (const { source, url } of latest.downloads) {
    const part = `${dest}.${process.pid}.part`;
    const ctrl = new AbortController();
    let timer = null;
    const idle = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), timeoutMs); }; // no bytes: next source
    try {
      idle();
      const res = await fetch(url, { headers: { 'User-Agent': 'BlackBox-Theater' }, signal: ctrl.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(part);
      let received = 0;
      try {
        for await (const chunk of res.body) {
          idle();
          received += chunk.length;
          if (received > size) throw new Error('文件比发布记录的大');
          hash.update(chunk);
          if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
          onProgress({ received, total: size, source });
        }
      } finally {
        await new Promise((r) => out.end(r));
      }
      if (received !== size || hash.digest('hex') !== sha256) throw new Error('下载的文件校验不通过');
      fs.renameSync(part, dest);
      return dest;
    } catch (e) {
      fs.rmSync(part, { force: true });
      if (!ctrl.signal.aborted) ctrl.abort(); // drop whatever the source was still sending
      errors.push(`${source}：${e.name === 'AbortError' ? '长时间没有数据' : e.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('下载失败（' + errors.join('；') + '）');
}

// Leftover installers of versions at or below the running one.
function cleanDownloads(dir, current) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    const v = /-(\d+\.\d+\.\d+)-x64\.exe(\.\d+\.part)?$/.exec(n);
    if (v && !isNewer(v[1], current)) fs.rmSync(path.join(dir, n), { force: true });
  }
}

module.exports = { parseVersion, isNewer, pickLatest, readManifest, mirrorList, checkForUpdate, downloadInstaller, cleanDownloads,
  sha256File, PAGE, MANIFEST, INSTALL_ARGS };
