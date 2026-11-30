// Writes release/latest.json next to the installer that `npm run dist:win` just built. Publish both files on the
// GitHub release and on every mirror in package.json "blackbox.updateMirrors" (see docs/发布与自动更新.md).
// Usage: node scripts/update-manifest.js ["发布标题"] ["更新说明"]
const fs = require('node:fs');
const path = require('node:path');
const { sha256File, readManifest } = require('../src/app-update');
const pkg = require('../package.json');

(async () => {
  const name = `BlackBox-Theater-Setup-${pkg.version}-x64.exe`;
  const file = path.join(__dirname, '..', 'release', name);
  if (!fs.existsSync(file)) throw new Error('找不到安装包：' + file);
  const manifest = {
    version: pkg.version,
    name: process.argv[2] || `黑箱剧场 ${pkg.version}`,
    notes: process.argv[3] || '',
    installer: { name, size: fs.statSync(file).size, sha256: await sha256File(file) },
  };
  if (!readManifest(manifest)) throw new Error('生成的 latest.json 不合格');
  const out = path.join(path.dirname(file), 'latest.json');
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`${out}\n${manifest.installer.size} 字节 · SHA-256 ${manifest.installer.sha256}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
