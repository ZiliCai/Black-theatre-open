const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const u = require('../src/app-update');

const { PAGE } = u;
const rel = (tag, extra = {}) => ({ tag_name: tag, name: '黑箱剧场 ' + tag, html_url: PAGE + 'tag/' + tag, draft: false, prerelease: false, assets: [], ...extra });
const bytes = Buffer.from('fake installer '.repeat(5000));
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const manifest = (version, extra = {}) => ({ version, name: '黑箱剧场 ' + version, notes: '说明',
  installer: { name: `BlackBox-Theater-Setup-${version}-x64.exe`, size: bytes.length, sha256: sha }, ...extra });

// fetch over a table of URL -> JSON / Buffer / status, recording what was asked.
function fakeFetch(table) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const v = table[url];
    if (v === undefined || typeof v === 'number') return { ok: false, status: v || 404, body: null };
    if (v instanceof Error) throw v;
    if (Buffer.isBuffer(v)) return { ok: true, status: 200, body: (async function* () { for (let i = 0; i < v.length; i += 4096) yield v.subarray(i, i + 4096); })() };
    return { ok: true, status: 200, json: async () => v };
  };
  return { fetch, asked };
}

test('only plain x.y.z tags are app versions', () => {
  assert.deepEqual(u.parseVersion('v2.1.5'), [2, 1, 5]);
  assert.deepEqual(u.parseVersion('2.10.0'), [2, 10, 0]);
  for (const tag of ['models-v1', 'v2.2.0-beta', '', null, 'v2.1']) assert.equal(u.parseVersion(tag), null);
  assert.ok(u.isNewer('2.10.0', '2.9.9'));
  assert.ok(!u.isNewer('2.1.5', '2.1.5'));
});

test('picks the highest newer release, skipping drafts, pre-releases and model releases', () => {
  const list = [rel('models-v2'), rel('v2.3.0', { draft: true }), rel('v2.2.1', { prerelease: true }), rel('v2.1.10'), rel('v2.2.0'), rel('v2.1.5')];
  assert.deepEqual(u.pickLatest(list, '2.1.5'), { version: '2.2.0', name: '黑箱剧场 v2.2.0', url: PAGE + 'tag/v2.2.0', manifestUrl: '' });
  assert.equal(u.pickLatest([rel('v2.1.5'), rel('v2.0.9')], '2.1.5'), null);
  assert.equal(u.pickLatest(list, 'dev'), null);
  assert.equal(u.pickLatest({ message: 'rate limited' }, '2.1.5'), null);
  assert.equal(u.pickLatest([rel('v9.0.0', { html_url: 'https://evil.example/v9' })], '2.1.5').url, PAGE + 'latest', 'only this repository is ever opened');
});

test('latest.json must name an installer of its own version with size and SHA-256', () => {
  assert.deepEqual(u.readManifest(manifest('2.2.0')).installer, manifest('2.2.0').installer);
  assert.equal(u.readManifest({ ...manifest('2.2.0'), version: '2.2' }), null);
  assert.equal(u.readManifest({ ...manifest('2.2.0'), installer: { ...manifest('2.2.0').installer, name: '../evil.exe' } }), null);
  assert.equal(u.readManifest({ ...manifest('2.2.0'), installer: { ...manifest('2.2.1').installer } }), null, 'version and file must agree');
  assert.equal(u.readManifest({ ...manifest('2.2.0'), installer: { ...manifest('2.2.0').installer, sha256: 'x' } }), null);
});

test('mirrors come from package.json or a test override, https only', () => {
  assert.deepEqual(u.mirrorList([{ label: '国内', base: 'https://m.example/bbt' }, { base: 'http://plain.example/' }, null], {}),
    [{ label: '国内', base: 'https://m.example/bbt/' }]);
  assert.deepEqual(u.mirrorList([], { BBT_UPDATE_BASE: 'http://127.0.0.1:9/u' }), [{ label: '测试源', base: 'http://127.0.0.1:9/u/' }]);
});

test('a mirror and GitHub offering the same file both become downloads, mirror first', async () => {
  const ghManifest = 'https://github.com/ZiliCai/Black-theatre-open/releases/download/v2.2.0/latest.json';
  const { fetch, asked } = fakeFetch({
    'https://m.example/latest.json': manifest('2.2.0'),
    'https://api.github.com/repos/ZiliCai/Black-theatre-open/releases?per_page=30': [rel('v2.2.0', { assets: [{ name: 'latest.json', browser_download_url: ghManifest }] })],
    [ghManifest]: manifest('2.2.0'),
  });
  const r = await u.checkForUpdate({ current: '2.1.5', fetch, mirrors: [{ label: '国内镜像', base: 'https://m.example/' }] });
  assert.equal(asked[0], 'https://m.example/latest.json');
  assert.equal(r.error, '');
  assert.equal(r.latest.installable, true);
  assert.equal(r.latest.url, PAGE + 'tag/v2.2.0');
  assert.deepEqual(r.latest.downloads, [
    { source: '国内镜像', url: 'https://m.example/BlackBox-Theater-Setup-2.2.0-x64.exe' },
    { source: 'GitHub', url: 'https://github.com/ZiliCai/Black-theatre-open/releases/download/v2.2.0/BlackBox-Theater-Setup-2.2.0-x64.exe' },
  ]);
});

test('GitHub unreachable: the mirror alone is enough', async () => {
  const { fetch } = fakeFetch({ 'https://m.example/latest.json': manifest('2.2.0') });
  const r = await u.checkForUpdate({ current: '2.1.5', fetch, mirrors: [{ label: '国内镜像', base: 'https://m.example/' }] });
  assert.equal(r.latest.version, '2.2.0');
  assert.equal(r.latest.downloads.length, 1);
  assert.equal(r.error, '');
});

test('a release without latest.json is announced as a link only; nothing reachable says so', async () => {
  const api = 'https://api.github.com/repos/ZiliCai/Black-theatre-open/releases?per_page=30';
  const linkOnly = await u.checkForUpdate({ current: '2.1.5', fetch: fakeFetch({ [api]: [rel('v2.2.0')] }).fetch });
  assert.equal(linkOnly.latest.installable, false);
  assert.equal(linkOnly.latest.version, '2.2.0');
  const upToDate = await u.checkForUpdate({ current: '2.2.0', fetch: fakeFetch({ [api]: [rel('v2.2.0')] }).fetch });
  assert.equal(upToDate.latest, null);
  assert.equal(upToDate.error, '');
  const offline = await u.checkForUpdate({ current: '2.1.5', fetch: fakeFetch({ [api]: new Error('fetch failed') }).fetch,
    mirrors: [{ label: '国内镜像', base: 'https://m.example/' }] });
  assert.equal(offline.latest, null);
  assert.match(offline.error, /国内镜像：HTTP 404；GitHub：fetch failed/);
});

test('the installer download falls through bad sources and keeps only verified bytes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const latest = { installable: true, installer: manifest('2.2.0').installer, downloads: [
    { source: '坏镜像', url: 'https://bad.example/a.exe' },
    { source: '缺文件', url: 'https://missing.example/a.exe' },
    { source: 'GitHub', url: 'https://good.example/a.exe' },
  ] };
  const tampered = Buffer.from(bytes);
  tampered[10] ^= 1;
  const seen = [];
  const file = await u.downloadInstaller({ latest, dir, onProgress: (p) => seen.push(p.source),
    fetch: fakeFetch({ 'https://bad.example/a.exe': tampered, 'https://good.example/a.exe': bytes }).fetch });
  assert.equal(path.basename(file), 'BlackBox-Theater-Setup-2.2.0-x64.exe');
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.deepEqual(fs.readdirSync(dir), ['BlackBox-Theater-Setup-2.2.0-x64.exe'], 'no partial files left behind');
  assert.ok(seen.includes('GitHub'));
  // Already there and intact: no second download.
  assert.equal(await u.downloadInstaller({ latest, dir, fetch: () => { throw new Error('downloaded again'); } }), file);
  await assert.rejects(u.downloadInstaller({ latest: { ...latest, downloads: latest.downloads.slice(0, 2) }, dir: path.join(dir, 'x'),
    fetch: fakeFetch({ 'https://bad.example/a.exe': tampered }).fetch }), /坏镜像：下载的文件校验不通过；缺文件：HTTP 404/);
});

test('the download works against a real HTTP server', async (t) => {
  const server = http.createServer((req, res) => { res.setHeader('Connection', 'close'); res.end(bytes); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const url = `http://127.0.0.1:${server.address().port}/a.exe`;
  const file = await u.downloadInstaller({ latest: { installable: true, installer: manifest('2.2.0').installer, downloads: [{ source: '测试源', url }] }, dir, fetch });
  assert.equal(await u.sha256File(file), sha);
});

test('old installers are cleaned up, newer ones kept', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const n of ['BlackBox-Theater-Setup-2.1.5-x64.exe', 'BlackBox-Theater-Setup-2.2.0-x64.exe', 'BlackBox-Theater-Setup-2.1.9-x64.exe.77.part', 'notes.txt']) fs.writeFileSync(path.join(dir, n), 'x');
  u.cleanDownloads(dir, '2.1.9');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['BlackBox-Theater-Setup-2.2.0-x64.exe', 'notes.txt']);
});
