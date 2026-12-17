// 封面圖來源：
// - Twitch 直播：主播頭像 → 抓不到就用 Twitch 網站 logo
// - 音樂：系統提供的封面 → 抓不到就用 iTunes 搜尋專輯封面
const lyrics = require('./lyrics');

const TWITCH_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko'; // Twitch 網頁版公開使用的 Client-Id

// 影音網站：標題或來源常常就是網站名稱（例如 Netflix 只會給「Netflix」）
const VIDEO_SITES = [
  [/netflix/i, 'netflix.com'],
  [/disney\s*\+|disney plus/i, 'disneyplus.com'],
  [/prime video|primevideo/i, 'primevideo.com'],
  [/bilibili|嗶哩嗶哩/i, 'bilibili.com'],
  [/crunchyroll/i, 'crunchyroll.com'],
  [/max\.com|hbo/i, 'max.com'],
  [/kktv/i, 'kktv.me'],
  [/friday影音|myvideo|linetv|line tv|愛奇藝|iqiyi/i, null]
];

// 回傳 { site, login, kind }，kind：music（音樂）/ video（影片，不找歌詞）/ live（直播）
function detect(st) {
  // Twitch 在 Windows 媒體資訊中，歌手欄位長這樣：「顯示名稱 (帳號)」，且沒有專輯
  const m = /\(([A-Za-z0-9_]{3,25})\)\s*$/.exec(st.artist || '');
  if (m && !st.album) return { site: 'twitch', domain: 'twitch.tv', login: m[1].toLowerCase(), kind: 'live' };
  if (/twitch/i.test(st.app || '') || /twitch/i.test(st.album || '')) return { site: 'twitch', domain: 'twitch.tv', login: null, kind: 'live' };
  const hay = `${st.app || ''} ${st.title || ''} ${st.artist || ''} ${st.album || ''}`;
  for (const [re, domain] of VIDEO_SITES) {
    if (re.test(hay)) return { site: domain || 'video', domain, kind: 'video' };
  }
  if (!(st.durationMs > 0)) {
    // 直播主的顯示名稱和帳號相同時（多半是英文名），Twitch 只給「帳號」，沒有括號。
    // 這種情況也試著當成 Twitch 帳號去找頭像。
    const a = String(st.artist || '').trim();
    if (/^[A-Za-z0-9_]{3,25}$/.test(a) && !st.album) return { site: 'twitch', domain: 'twitch.tv', login: a.toLowerCase(), kind: 'live', guess: true };
    return { site: null, kind: 'live' };
  }
  // 沒有歌手、或超過 20 分鐘 → 當成影片
  if (!String(st.artist || '').trim() || st.durationMs > 20 * 60 * 1000) return { site: null, kind: 'video' };
  return { site: null, kind: 'music' };
}

async function toDataUrl(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 DynamicIsland/1.0' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = res.headers.get('content-type') || 'image/png';
  if (!/^image\//.test(type)) throw new Error('not image');
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${type};base64,${buf.toString('base64')}`;
}

async function twitchAvatar(login) {
  try {
    const res = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-Id': TWITCH_CLIENT_ID, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `query{user(login:${JSON.stringify(login)}){profileImageURL(width:300)}}` })
    });
    const d = await res.json();
    const url = d && d.data && d.data.user && d.data.user.profileImageURL;
    if (url) return await toDataUrl(url);
  } catch { /* 改用備援 */ }
  try {
    const url = (await (await fetch(`https://decapi.me/twitch/avatar/${encodeURIComponent(login)}`)).text()).trim();
    if (/^https:\/\//.test(url)) return await toDataUrl(url);
  } catch { /* ignore */ }
  return null;
}

async function siteLogo(domain) {
  try { return await toDataUrl(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`); } catch { /* ignore */ }
  try { return await toDataUrl(`https://${domain}/favicon.ico`); } catch { /* ignore */ }
  return null;
}

async function itunesArt({ title, artist }) {
  const t = lyrics.cleanTitle(title), a = lyrics.cleanArtist(artist);
  const norm = (x) => String(x || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const nt = norm(t), na = norm(a);
  const titleOk = (r) => { const n = norm(r.trackName); return n && (n.includes(nt) || nt.includes(n)); };
  const artistOk = (r) => { const n = norm(r.artistName); return n && (n.includes(na) || na.includes(n)); };
  // 依序嘗試：台灣區「歌名+歌手」→ 台灣區只搜歌名 → 日本、美國區
  const tries = [['TW', `${t} ${a}`], ['TW', t], ['JP', `${t} ${a}`], ['US', `${t} ${a}`]];
  for (const [country, term] of tries) {
    try {
      const q = new URLSearchParams({ term, media: 'music', entity: 'song', limit: '10', country });
      const d = await (await fetch('https://itunes.apple.com/search?' + q)).json();
      const list = d.results || [];
      const hit = list.find((r) => titleOk(r) && artistOk(r)) || (term !== t ? list.find(titleOk) : null);
      if (hit && hit.artworkUrl100) return await toDataUrl(hit.artworkUrl100.replace('100x100bb', '300x300bb'));
    } catch { /* 換下一個 */ }
  }
  return null;
}

const cache = new Map();

// 找不到系統封面（或是 Twitch）時呼叫
async function fallback(st) {
  const src = detect(st);
  const key = src.site === 'twitch' ? 'tw:' + src.login : src.kind !== 'music' ? 'site:' + src.domain : 'it:' + st.title + '|' + st.artist;
  if (cache.has(key)) return cache.get(key);
  let url = null;
  if (src.site === 'twitch') {
    if (src.login) url = await twitchAvatar(src.login);
    if (!url && src.guess) return null; // 猜的帳號查不到 → 可能不是 Twitch，不要亂放 logo
    if (!url) url = await siteLogo('twitch.tv');
  } else if (src.kind === 'music') {
    url = await itunesArt(st); // 只有音樂才去 iTunes 找封面
  } else if (src.domain) {
    url = await siteLogo(src.domain); // 影片網站：用網站 logo
  }
  if (url) { cache.set(key, url); if (cache.size > 100) cache.delete(cache.keys().next().value); }
  return url;
}

module.exports = { detect, fallback };
