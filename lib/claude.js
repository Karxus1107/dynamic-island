// Claude 方案用量（5 小時與每週額度，跟 claude.ai「設定 → 用量」同一份資料）。
// 兩種來源，「自動」時依序嘗試：
//   1. Claude Code 的登入：讀 %USERPROFILE%\.claude\.credentials.json 的 OAuth token，
//      呼叫 api.anthropic.com/api/oauth/usage（Claude Code 的 /usage 用的就是這個）。
//      token 過期時不自己更新（更新會讓 Claude Code 存的 token 失效），開一下 Claude Code 就會更新。
//   2. claude.ai 網頁登入：設定裡按「登入 claude.ai」，在靈動島自己的瀏覽器分頁登入，
//      之後用那個登入狀態讀 claude.ai/api/organizations/{id}/usage。
// 這兩個都不是公開文件的 API，格式可能改變；讀不到時靈動島會顯示原因，不影響其他功能。
const fs = require('fs');
const os = require('os');
const path = require('path');

const CODE_URL = 'https://api.anthropic.com/api/oauth/usage';
const WEB = 'https://claude.ai';

class UsageError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function credentialsPath() {
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(dir, '.credentials.json');
}

// 回傳 { token, expired, plan } 或 null（沒有 Claude Code 登入）
function readCodeToken(file = credentialsPath(), now = Date.now()) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const o = j && j.claudeAiOauth;
  if (!o || !o.accessToken) return null;
  const exp = Number(o.expiresAt) || 0;
  return { token: o.accessToken, expired: exp > 0 && exp < now + 60 * 1000, plan: o.subscriptionType || '' };
}

const pct = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};
function win(w) {
  if (!w || typeof w !== 'object') return null;
  const p = pct(w.utilization);
  if (p == null) return null;
  const t = w.resets_at ? Date.parse(w.resets_at) : NaN;
  return { pct: p, resetsAt: Number.isFinite(t) ? t : null };
}

// 兩個來源的回應格式相同：{ five_hour, seven_day, seven_day_opus, seven_day_sonnet, ... }
function normalize(d, source, plan) {
  if (!d || typeof d !== 'object') throw new UsageError('用量資料格式不對', 'format');
  const five = win(d.five_hour), week = win(d.seven_day);
  if (!five && !week) throw new UsageError('這個帳號沒有用量資料（可能不是 Pro / Max 方案）', 'format');
  return {
    source, plan: plan || '',
    five, week,
    weekOpus: win(d.seven_day_opus),
    weekSonnet: win(d.seven_day_sonnet),
    updated: Date.now()
  };
}

async function readJSON(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { throw new UsageError('回應不是 JSON（HTTP ' + res.status + '）', 'format'); }
}

async function fetchCode(cred, fetchFn = fetch) {
  const res = await fetchFn(CODE_URL, {
    headers: {
      Authorization: 'Bearer ' + cred.token,
      'anthropic-beta': 'oauth-2025-04-20',
      'Content-Type': 'application/json',
      'User-Agent': 'DynamicIsland'
    }
  });
  if (res.status === 401 || res.status === 403) throw new UsageError('Claude Code 登入已失效，開一下 Claude Code 就會更新', 'auth');
  if (!res.ok) throw new UsageError('Claude 用量讀取失敗（HTTP ' + res.status + '）', 'http');
  return normalize(await readJSON(res), 'code', cred.plan);
}

// fetchFn 用登入分頁的 session.fetch（帶 claude.ai 的 cookie）
async function fetchWeb(fetchFn) {
  const get = async (url) => {
    const res = await fetchFn(url, { headers: { Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) throw new UsageError('尚未登入 claude.ai（到設定按「登入 claude.ai」）', 'auth');
    if (!res.ok) throw new UsageError('claude.ai 讀取失敗（HTTP ' + res.status + '）', 'http');
    return readJSON(res);
  };
  const orgs = await get(WEB + '/api/organizations');
  if (!Array.isArray(orgs) || !orgs.length) throw new UsageError('尚未登入 claude.ai（到設定按「登入 claude.ai」）', 'auth');
  // 個人方案的組織會有 chat 能力；API 主控台的組織沒有用量額度
  const org = orgs.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) || orgs[0];
  const plan = (org.capabilities || []).includes('claude_max') ? 'max' : (org.capabilities || []).includes('claude_pro') ? 'pro' : '';
  return normalize(await get(`${WEB}/api/organizations/${encodeURIComponent(org.uuid)}/usage`), 'web', plan);
}

// source：auto | code | web。webFetch 是 claude.ai 登入分頁的 fetch。
async function fetchUsage(source, webFetch, opts = {}) {
  const cred = source === 'web' ? null : readCodeToken(opts.credentialsFile);
  let codeErr = null;
  if (cred && !cred.expired) {
    try { return await fetchCode(cred, opts.fetch); }
    catch (e) { if (source === 'code') throw e; codeErr = e; }
  }
  if (source === 'code') {
    throw cred ? new UsageError('Claude Code 登入已過期，開一下 Claude Code 就會更新', 'auth')
      : new UsageError('找不到 Claude Code 的登入資料（' + credentialsPath() + '）', 'auth');
  }
  try { return await fetchWeb(webFetch); }
  catch (e) {
    if (e.code === 'auth' && cred && cred.expired) throw new UsageError('Claude Code 登入已過期，開一下 Claude Code，或到設定登入 claude.ai', 'auth');
    if (e.code === 'auth' && codeErr) throw codeErr;
    throw e;
  }
}

module.exports = { fetchUsage, fetchCode, fetchWeb, normalize, readCodeToken, credentialsPath, UsageError, WEB };
