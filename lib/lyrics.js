// 從 LRCLIB（免費、免金鑰）抓同步歌詞 (.lrc)
const UA = 'DynamicIsland/1.0 (desktop lyrics widget)';
const cache = new Map();

function cleanTitle(s = '') {
  return s
    .replace(/\s*[\(\[【（](?:[^\)\]】）]*?(?:official|music video|m\/?v|lyrics?|audio|visualizer|官方|歌詞|動態|完整版|高音質|HD|4K)[^\)\]】）]*)[\)\]】）]/gi, '')
    .replace(/\s*-\s*(?:official.*|lyrics?.*)$/i, '')
    .trim();
}
function cleanArtist(s = '') {
  return s.replace(/\s*-\s*Topic$/i, '').split(/\s*(?:,|、|&| x | feat\.?| ft\.?)\s*/i)[0].trim();
}

function parseLRC(lrc) {
  const lines = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!tags.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const t of tags) {
      const ms = (parseInt(t[1], 10) * 60 + parseFloat(t[2].replace(':', '.'))) * 1000;
      lines.push({ t: Math.round(ms), text });
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Lrclib-Client': UA } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('LRCLIB HTTP ' + res.status);
  return res.json();
}

function toResult(rec) {
  if (!rec) return null;
  if (rec.syncedLyrics) return { status: 'synced', lines: parseLRC(rec.syncedLyrics) };
  if (rec.plainLyrics) return { status: 'plain', lines: [], plain: rec.plainLyrics };
  if (rec.instrumental) return { status: 'instrumental', lines: [] };
  return null;
}

async function find({ title, artist, album, durationMs }) {
  const t = cleanTitle(title);
  const a = cleanArtist(artist);
  const key = `${t}|${a}`.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  let result = null;
  try {
    const p = new URLSearchParams({ track_name: t, artist_name: a });
    if (album) p.set('album_name', album);
    if (durationMs > 0) p.set('duration', String(Math.round(durationMs / 1000)));
    result = toResult(await getJSON('https://lrclib.net/api/get?' + p));

    if (!result || result.status !== 'synced') {
      const list = (await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: t, artist_name: a }))) || [];
      let more = list;
      if (!list.some((r) => r.syncedLyrics)) {
        more = list.concat((await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ q: `${t} ${a}` }))) || []);
      }
      const dur = durationMs / 1000;
      const ranked = more
        .filter((r) => r.syncedLyrics || r.plainLyrics)
        .sort((x, y) => {
          const sx = (x.syncedLyrics ? 0 : 1000) + (dur ? Math.abs((x.duration || 0) - dur) : 0);
          const sy = (y.syncedLyrics ? 0 : 1000) + (dur ? Math.abs((y.duration || 0) - dur) : 0);
          return sx - sy;
        });
      const best = toResult(ranked[0]);
      if (best && (!result || best.status === 'synced')) result = best;
    }

    // 歌手名稱是在地化譯名時（例如 Queen →「皇后合唱團」），用歌名（+專輯）搜尋，
    // 再用歌曲長度（±3 秒）或專輯名稱確認是同一首。
    if (!result || result.status !== 'synced') {
      const dur = durationMs / 1000;
      const normA = (x) => String(x || '').toLowerCase().replace(/[\s\p{P}]/gu, '');
      const pool = [];
      if (album) pool.push(...((await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: t, album_name: album }))) || []));
      pool.push(...((await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: t }))) || []));
      const ok = pool.filter((r) => {
        if (!r.syncedLyrics && !r.plainLyrics) return false;
        const durOk = dur > 0 && r.duration && Math.abs(r.duration - dur) <= 3;
        const albumOk = album && normA(r.albumName) && normA(r.albumName) === normA(album);
        return dur > 0 ? durOk : albumOk;
      }).sort((x, y) => {
        const score = (r) => (r.syncedLyrics ? 0 : 100) + (album && normA(r.albumName) === normA(album) ? 0 : 10) + (dur ? Math.abs((r.duration || 0) - dur) : 0);
        return score(x) - score(y);
      });
      const best = toResult(ok[0]);
      if (best && (!result || best.status === 'synced')) result = best;
    }
  } catch (e) {
    console.warn('[lyrics]', e.message);
    return { status: 'error', lines: [] }; // 不快取，下次再試
  }

  result = result || { status: 'none', lines: [] };
  cache.set(key, result);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return result;
}

module.exports = { find, parseLRC, cleanTitle, cleanArtist };
