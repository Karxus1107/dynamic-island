// 在 YouTube 上找出目前播放的影片（用標題 + 頻道名稱 + 長度比對），
// 拿到影片縮圖，並看影片分類判斷是不是音樂（不是音樂就不找歌詞）。
// 不需要 API 金鑰：直接讀搜尋結果頁與影片頁裡的 JSON。
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  Cookie: 'SOCS=CAI; CONSENT=YES+' // 略過歐盟的 cookie 同意頁
};

const norm = (x) => String(x || '').toLowerCase().normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
const text = (t) => (t ? t.simpleText || (t.runs || []).map((r) => r.text).join('') : '');

function parseLength(s) {
  const p = String(s || '').split(':').map(Number);
  if (!p.length || p.some((n) => !Number.isFinite(n))) return 0;
  return p.reduce((a, n) => a * 60 + n, 0) * 1000;
}

// 從頁面 HTML 取出 var ytInitialData = {...};
function extractJSON(html, name) {
  const i = html.indexOf(name);
  if (i < 0) return null;
  const start = html.indexOf('{', i);
  if (start < 0) return null;
  // 找出對應的右大括號（略過字串內容）
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(start, j + 1)); } catch { return null; }
    }
  }
  return null;
}

// 搜尋結果裡所有影片（不管巢狀在哪一層）
function collectVideos(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const x of node) collectVideos(x, out); return out; }
  const v = node.videoRenderer;
  if (v && v.videoId) {
    out.push({
      videoId: v.videoId,
      title: text(v.title),
      channel: text(v.ownerText) || text(v.longBylineText) || text(v.shortBylineText),
      durationMs: parseLength(text(v.lengthText))
    });
  }
  for (const k in node) if (k !== 'videoRenderer') collectVideos(node[k], out);
  return out;
}

// 挑出最像的那支影片：標題相同/包含 + 頻道相符 + 長度差 3 秒內
function pickBest(list, { title, artist, durationMs }) {
  const nt = norm(title), na = norm(artist);
  const score = (v) => {
    const vt = norm(v.title), vc = norm(v.channel);
    let s = 0;
    if (vt === nt) s += 4; else if (vt && nt && (vt.includes(nt) || nt.includes(vt))) s += 2; else return -1;
    if (na && vc && (vc === na || vc.includes(na) || na.includes(vc))) s += 3;
    if (durationMs > 0 && v.durationMs > 0) {
      const d = Math.abs(v.durationMs - durationMs);
      if (d <= 3000) s += 3; else if (d > 15000) s -= 3;
    }
    return s;
  };
  let best = null, bestScore = 2; // 至少要標題相符再加一項
  for (const v of list) {
    const s = score(v);
    if (s > bestScore) { best = v; bestScore = s; }
  }
  return best;
}

function parseCategory(html) {
  const m = /"category"\s*:\s*"([^"]+)"/.exec(html);
  return m ? m[1] : null;
}

async function getText(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error('YouTube HTTP ' + res.status);
  return res.text();
}

async function toDataUrl(url) {
  const res = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = res.headers.get('content-type') || 'image/jpeg';
  if (!/^image\//.test(type)) throw new Error('not image');
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
}

const cache = new Map();

// 回傳 { videoId, title, channel, category, isMusic, thumb } 或 null（找不到）
async function lookup(st) {
  const key = `${st.title}|${st.artist}`;
  if (cache.has(key)) return cache.get(key);
  const q = [st.title, st.artist].filter(Boolean).join(' ');
  const html = await getText('https://www.youtube.com/results?hl=zh-TW&gl=TW&search_query=' + encodeURIComponent(q));
  const hit = pickBest(collectVideos(extractJSON(html, 'ytInitialData')), st);
  let result = null;
  if (hit) {
    let category = null;
    try { category = parseCategory(await getText(`https://www.youtube.com/watch?hl=zh-TW&v=${hit.videoId}`)); } catch { /* 只是少了分類 */ }
    let thumb = null;
    for (const size of ['mqdefault', 'hqdefault']) { // mqdefault 是 16:9、沒有黑邊
      try { thumb = await toDataUrl(`https://i.ytimg.com/vi/${hit.videoId}/${size}.jpg`); break; } catch { /* 換下一個尺寸 */ }
    }
    result = { ...hit, category, isMusic: category ? category === 'Music' : null, thumb };
  }
  cache.set(key, result);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return result;
}

module.exports = { lookup, extractJSON, collectVideos, pickBest, parseCategory, parseLength };
