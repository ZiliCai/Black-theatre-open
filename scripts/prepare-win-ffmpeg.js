// Stage ffmpeg.exe for the installer: 「导出成片」 joins the shots and lays the subtitles over them with it.
// A pinned gyan.dev "essentials" build (GPL-3.0, like this app), checked against its published SHA-256.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const release = '9.1';
const digest = 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd';
const name = `ffmpeg-${release}-essentials_build`;
const url = `https://www.gyan.dev/ffmpeg/builds/packages/${name}.zip`;
const files = ['bin/ffmpeg.exe', 'LICENSE', 'README.txt'];
const cache = path.join(__dirname, '..', '.pack-cache');
const archive = path.join(cache, `${name}.zip`);
const out = path.join(cache, 'ffmpeg');
const hashFile = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  require('node:fs').createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

async function prepare() {
  await fs.mkdir(cache, { recursive: true });
  const saved = await fs.stat(archive).then(() => hashFile(archive), (e) => { if (e.code !== 'ENOENT') throw e; return ''; });
  if (saved !== digest) {
    const response = await fetch(url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok) throw new Error('ffmpeg 下载失败，HTTP ' + response.status);
    await fs.writeFile(archive, Buffer.from(await response.arrayBuffer()));
    if (await hashFile(archive) !== digest) throw new Error('ffmpeg 压缩包 SHA-256 校验失败');
  }
  await fs.rm(out, { recursive: true, force: true });
  const entries = files.map((f) => `${name}/${f}`);
  if (process.platform === 'linux') execFileSync('unzip', ['-o', archive, ...entries, '-d', cache], { stdio: 'inherit' });
  else execFileSync('tar', ['-xf', archive, '-C', cache, ...entries], { stdio: 'inherit' });
  await fs.mkdir(out, { recursive: true });
  for (const f of files) await fs.rename(path.join(cache, name, f), path.join(out, path.basename(f)));
  await fs.rm(path.join(cache, name), { recursive: true, force: true });
}

prepare().catch((error) => { console.error(error.message); process.exitCode = 1; });
