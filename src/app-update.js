// Asks GitHub whether a newer release of the app exists. Only tells the user; installing stays a manual step.
const REPO = 'ZiliCai/Black-theatre-open';
const RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const PAGE = `https://github.com/${REPO}/releases/`;

// "v2.1.5" or "2.1.5" -> [2, 1, 5]; anything else (models-v1, 2.2.0-beta) is not an app release.
function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// The newest published app release above `current`, or null. Drafts, pre-releases and model releases are skipped.
function pickLatest(releases, current) {
  const mine = parseVersion(current);
  if (!mine || !Array.isArray(releases)) return null;
  let best = null;
  for (const r of releases) {
    const version = r && !r.draft && !r.prerelease ? parseVersion(r.tag_name) : null;
    if (!version || compare(version, mine) <= 0) continue;
    if (best && compare(version, best.parts) <= 0) continue;
    // Only ever open this repository's own release page.
    const url = typeof r.html_url === 'string' && r.html_url.startsWith(PAGE) ? r.html_url : PAGE + 'latest';
    best = { parts: version, version: version.join('.'), name: String(r.name || '').slice(0, 120), url };
  }
  if (!best) return null;
  const { parts, ...latest } = best;
  return latest;
}

async function checkForUpdate({ current, fetch, timeoutMs = 10000 }) {
  const res = await fetch(RELEASES, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BlackBox-Theater' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub 返回 ${res.status}`);
  return { current, latest: pickLatest(await res.json(), current), checkedAt: Date.now() };
}

module.exports = { parseVersion, pickLatest, checkForUpdate, PAGE };
