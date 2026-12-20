// Claude 用量：用假的檔案與回應測試，不連網路
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const c = require('../lib/claude');

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) });
const USAGE = {
  five_hour: { utilization: 42.4, resets_at: '2026-12-20T08:00:00.000Z' },
  seven_day: { utilization: 18, resets_at: '2026-12-24T07:00:00+00:00' },
  seven_day_opus: null,
  seven_day_sonnet: { utilization: 3, resets_at: null }
};

(async () => {
  // normalize
  const n = c.normalize(USAGE, 'code', 'max');
  assert.strictEqual(n.five.pct, 42);
  assert.strictEqual(n.five.resetsAt, Date.parse('2026-12-20T08:00:00Z'));
  assert.strictEqual(n.week.pct, 18);
  assert.strictEqual(n.weekOpus, null);
  assert.deepStrictEqual(n.weekSonnet, { pct: 3, resetsAt: null });
  assert.strictEqual(c.normalize({ five_hour: { utilization: 130 } }, 'web').five.pct, 100);
  assert.throws(() => c.normalize({ five_hour: null, seven_day: null }, 'web'), /沒有用量資料/);

  // readCodeToken
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-'));
  const file = path.join(dir, '.credentials.json');
  assert.strictEqual(c.readCodeToken(file), null);
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'tok', expiresAt: Date.now() + 3600e3, subscriptionType: 'max' } }));
  assert.deepStrictEqual(c.readCodeToken(file), { token: 'tok', expired: false, plan: 'max' });
  assert.strictEqual(c.readCodeToken(file, Date.now() + 7200e3).expired, true);

  // code 來源：帶 Bearer token 與 beta header
  let seen = null;
  const codeFetch = async (url, opts) => { seen = { url, opts }; return json(200, USAGE); };
  const r1 = await c.fetchUsage('auto', null, { credentialsFile: file, fetch: codeFetch });
  assert.strictEqual(r1.source, 'code');
  assert.strictEqual(seen.url, 'https://api.anthropic.com/api/oauth/usage');
  assert.strictEqual(seen.opts.headers.Authorization, 'Bearer tok');
  assert.strictEqual(seen.opts.headers['anthropic-beta'], 'oauth-2025-04-20');

  // web 來源：先找組織再讀用量
  const urls = [];
  const webFetch = async (url) => {
    urls.push(url);
    if (url.endsWith('/api/organizations')) return json(200, [{ uuid: 'api-org', capabilities: ['api'] }, { uuid: 'o-1', capabilities: ['chat', 'claude_max'] }]);
    if (url.endsWith('/api/organizations/o-1/usage')) return json(200, USAGE);
    return json(404, {});
  };
  const r2 = await c.fetchUsage('web', webFetch, { credentialsFile: file });
  assert.strictEqual(r2.source, 'web');
  assert.strictEqual(r2.plan, 'max');
  assert.deepStrictEqual(urls, ['https://claude.ai/api/organizations', 'https://claude.ai/api/organizations/o-1/usage']);

  // auto：Claude Code token 過期 → 改用網頁登入；網頁也沒登入 → 提示兩種方式
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'old', expiresAt: Date.now() - 1000 } }));
  const r3 = await c.fetchUsage('auto', webFetch, { credentialsFile: file, fetch: () => assert.fail('不該用過期的 token') });
  assert.strictEqual(r3.source, 'web');
  const noLogin = async () => json(403, { error: 'x' });
  await assert.rejects(c.fetchUsage('auto', noLogin, { credentialsFile: file }), /開一下 Claude Code，或到設定登入/);
  await assert.rejects(c.fetchUsage('code', noLogin, { credentialsFile: path.join(dir, 'none.json') }), /找不到 Claude Code/);
  await assert.rejects(c.fetchUsage('auto', noLogin, { credentialsFile: path.join(dir, 'none.json') }), /尚未登入 claude\.ai/);

  console.log('claude ok');
})().catch((e) => { console.error(e); process.exit(1); });
