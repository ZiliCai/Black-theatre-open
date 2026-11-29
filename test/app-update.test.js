const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVersion, pickLatest, checkForUpdate, PAGE } = require('../src/app-update');

const rel = (tag, extra = {}) => ({ tag_name: tag, name: '黑箱剧场 ' + tag, html_url: PAGE + 'tag/' + tag, draft: false, prerelease: false, ...extra });

test('only plain x.y.z tags are app versions', () => {
  assert.deepEqual(parseVersion('v2.1.5'), [2, 1, 5]);
  assert.deepEqual(parseVersion('2.10.0'), [2, 10, 0]);
  for (const tag of ['models-v1', 'v2.2.0-beta', '', null, 'v2.1']) assert.equal(parseVersion(tag), null);
});

test('picks the highest newer release, skipping drafts, pre-releases and model releases', () => {
  const list = [rel('models-v2'), rel('v2.3.0', { draft: true }), rel('v2.2.1', { prerelease: true }), rel('v2.1.10'), rel('v2.2.0'), rel('v2.1.5')];
  assert.deepEqual(pickLatest(list, '2.1.5'), { version: '2.2.0', name: '黑箱剧场 v2.2.0', url: PAGE + 'tag/v2.2.0' });
  assert.equal(pickLatest([rel('v2.1.5'), rel('v2.0.9')], '2.1.5'), null);
  assert.equal(pickLatest(list, 'dev'), null);
  assert.equal(pickLatest({ message: 'rate limited' }, '2.1.5'), null);
});

test('never hands out a link outside the repository release pages', () => {
  const latest = pickLatest([rel('v9.0.0', { html_url: 'https://evil.example/v9' })], '2.1.5');
  assert.equal(latest.url, PAGE + 'latest');
});

test('checkForUpdate reads GitHub and reports HTTP failures', async () => {
  let asked;
  const ok = await checkForUpdate({ current: '2.1.5', fetch: async (url, opts) => { asked = { url, opts }; return { ok: true, json: async () => [rel('v2.2.0')] }; } });
  assert.match(asked.url, /api\.github\.com\/repos\/ZiliCai\/Black-theatre-open\/releases/);
  assert.equal(asked.opts.headers['User-Agent'], 'BlackBox-Theater');
  assert.equal(ok.latest.version, '2.2.0');
  assert.equal(ok.current, '2.1.5');
  await assert.rejects(checkForUpdate({ current: '2.1.5', fetch: async () => ({ ok: false, status: 403 }) }), /403/);
});
