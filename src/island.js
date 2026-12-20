const $ = (id) => document.getElementById(id);
const api = window.island;
const el = $('island');

const S = {
  config: null, media: null, lyrics: null, weather: null, mail: [], reminders: null, battery: [], claude: null,
  base: { pos: 0, at: 0, playing: false }, lyricIdx: -2, mode: 'compact', hover: false,
  alert: null, alertQueue: [], alertTimer: null
};

const ICON_PLAY = '<path d="M8 5v14l11-7z"/>';
const ICON_PAUSE = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => { ms = Math.max(0, ms | 0); const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const hasMedia = () => S.media && S.media.has && S.media.title;
const isLive = () => hasMedia() && S.media.live;
const isVideo = () => hasMedia() && S.media.video;
const isPlaying = () => hasMedia() && S.media.status === 'playing';
const offset = () => (S.config && S.config.music.lyricsOffsetMs) || 0;
const position = () => S.base.pos + (S.base.playing ? performance.now() - S.base.at : 0);

// ---------- 版面尺寸 ----------
const ctx = document.createElement('canvas').getContext('2d');
ctx.font = '600 13px "Segoe UI", "Microsoft JhengHei UI", sans-serif';

function setMode(mode) {
  S.mode = mode;
  el.className = 'mode-' + mode;
  layout();
}

function layout() {
  let w, h;
  if (S.mode === 'alert') { w = 440; h = 92; }
  else if (S.mode === 'expanded') { w = 540; h = (!hasMedia() ? 172 : isLive() ? 176 : isVideo() ? 204 : 288) + (battShown().length ? 32 : 0) + (claudeShown() ? 32 : 0); }
  else {
    const text = $('pillText').textContent;
    const side = $('pillLeft').offsetWidth + $('pillRight').offsetWidth;
    w = Math.min(460, Math.max(170, ctx.measureText(text).width + side + 54));
    h = 38;
  }
  el.style.width = w + 'px';
  el.style.height = h + 'px';
  S.target = { w, h }; // 動畫結束後的最終大小，用來判斷滑鼠是否在島上
  sendRect();
  $('expanded').classList.toggle('no-media', !hasMedia());
  $('expanded').classList.toggle('live', !!isLive());
  $('expanded').classList.toggle('video', !!isVideo());
}

function bump() { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

// ---------- 滑鼠：游標在島上才接收點擊，其餘穿透到桌面 ----------
// 主程式依「島動畫結束後的最終範圍」和游標位置判斷是否在島上，透過 onHover 通知這裡。
// 不用 DOM 的 mouseenter/mousemove：視窗設成穿透時要靠系統轉送滑鼠事件，轉送停掉就會按不到按鈕。
let leaveTimer = null;
function sendRect() {
  const t = S.target || { w: el.offsetWidth, h: el.offsetHeight };
  api.setRect({ w: t.w, h: t.h, bottom: document.body.classList.contains('pos-bottom') });
}
// 游標要在島上停留一下（約 0.25 秒）才展開，避免只是從旁邊經過、或在底下視窗操作時誤觸展開
let enterTimer = null;
function enter() {
  clearTimeout(leaveTimer);
  if (S.hover) return;
  S.hover = true;
  if (S.alert) clearTimeout(S.alertTimer);
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => { if (S.hover && S.mode === 'compact') setMode('expanded'); }, 250);
}
function leave() {
  clearTimeout(enterTimer);
  if (!S.hover) return;
  S.hover = false;
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    if (S.hover) return;
    if (S.mode === 'expanded') setMode('compact');
    if (S.alert) scheduleAlertClose(S.alert.type === 'mail' ? 3000 : 20000);
  }, 350);
}
api.onHover((v) => (v ? enter() : leave()));
// 告訴主程式「點擊有收到」，主程式用來偵測點擊是否被吃掉
document.addEventListener('pointerdown', () => api.pointer(), true);

// ---------- 收合內容 ----------
function currentLyricText() {
  const L = S.lyrics;
  if (!L || isLive() || isVideo() || (S.media && L.key && L.key !== S.media.key) || L.status !== 'synced' || !L.lines.length) return '';
  const i = S.lyricIdx;
  return i >= 0 && L.lines[i] ? L.lines[i].text : '';
}

let lastPill = '';
function renderPill() {
  let left = '', text = '', right = '';
  const totalUnseen = S.mail.reduce((n, a) => n + (a.newCount || 0), 0);
  if (hasMedia()) {
    const m = S.media;
    left = m.thumb ? `<img src="${m.thumb}">` : ((m.live || m.video) ? '📺' : '♪');
    const lyric = S.config && S.config.ui.showLyricsInPill ? currentLyricText() : '';
    text = lyric || `${m.title}${m.artist ? ' — ' + m.artist : ''}`;
    right = `<div class="eq ${isPlaying() ? '' : 'paused'}"><i></i><i></i><i></i><i></i></div>`;
    if (m.live) right = `<span class="live-tag">LIVE</span>` + right;
  } else {
    const w = S.weather && !S.weather.error ? S.weather : null;
    left = w ? `<span>${w.icon}</span><span>${w.temp}°</span>` : '';
    const d = new Date();
    text = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  right += pillClaude() + pillBattery();
  if (totalUnseen) right += `<span class="badge">✉ ${totalUnseen > 99 ? '99+' : totalUnseen}</span>`;

  const sig = left + '|' + text + '|' + right;
  if (sig === lastPill) return;
  const textChanged = $('pillText').textContent !== text;
  lastPill = sig;
  $('pillLeft').innerHTML = left;
  const pimg = $('pillLeft').querySelector('img');
  if (pimg) pimg.onerror = () => pimg.replaceWith(document.createTextNode((isLive() || isVideo()) ? '📺' : '♪'));
  $('pillRight').innerHTML = right;
  if (textChanged && hasMedia()) {
    $('pillText').classList.add('fade');
    setTimeout(() => { $('pillText').textContent = text; $('pillText').classList.remove('fade'); if (S.mode === 'compact') layout(); }, 180);
  } else {
    $('pillText').textContent = text;
    if (S.mode === 'compact') layout();
  }
}

// ---------- 音樂 ----------
function renderMedia() {
  const m = S.media;
  if (!hasMedia()) { $('artBg').classList.remove('has'); layout(); renderPill(); return; }
  $('title').textContent = m.title;
  $('artist').textContent = [m.artist, m.album, m.youtube && m.video ? 'YouTube' : ''].filter(Boolean).join(' · ');
  $('artWrap').classList.toggle('wide', !!(m.wide && m.thumb)); // YouTube 影片縮圖是 16:9
  $('art').dataset.ph = (m.live || m.video) ? '📺' : '♪';
  if (m.thumb) {
    if ($('art').src !== m.thumb) { $('art').style.visibility = ''; $('artWrap').classList.remove('has-img'); $('art').src = m.thumb; }
    $('artBg').style.backgroundImage = `url("${m.thumb}")`;
    $('artBg').classList.add('has');
  } else { $('art').removeAttribute('src'); $('art').style.visibility = 'hidden'; $('artWrap').classList.remove('has-img'); $('artBg').classList.remove('has'); }
  $('artWrap').dataset.ph = (m.live || m.video) ? '📺' : '♪';
  $('playIcon').innerHTML = isPlaying() ? ICON_PAUSE : ICON_PLAY;
  $('cycle').classList.toggle('show', (m.sessions || 0) > 1);
  $('dur').textContent = fmt(m.durationMs);
  layout();
  renderPill();
}

function renderLyrics() {
  const L = S.lyrics;
  const inner = $('lyricsInner');
  S.lyricIdx = -2;
  const msg = (t) => { inner.innerHTML = `<div class="lyric"></div><div class="lyric msg">${esc(t)}</div>`; inner.style.transform = 'translateY(0)'; };
  if (!L || !hasMedia()) return msg('');
  switch (L.status) {
    case 'loading': return msg('搜尋歌詞中…');
    case 'skip': return msg('');
    case 'none': return msg('找不到這首歌的歌詞');
    case 'instrumental': return msg('♪ 純音樂 ♪');
    case 'error': return msg('歌詞載入失敗（網路問題）');
    case 'plain': {
      L.plainLines = L.plain.split(/\r?\n/).filter((x) => x.trim());
      inner.innerHTML = L.plainLines.map((t) => `<div class="lyric">${esc(t)}</div>`).join('');
      return;
    }
    case 'synced':
      inner.innerHTML = L.lines.map((l, i) => `<div class="lyric" data-i="${i}">${esc(l.text) || '♪'}</div>`).join('');
      return;
  }
}

$('lyricsInner').addEventListener('click', (e) => {
  const d = e.target.closest('.lyric[data-i]');
  if (!d || !S.lyrics || S.lyrics.status !== 'synced') return;
  const t = S.lyrics.lines[+d.dataset.i].t - offset();
  api.media('seek', Math.max(0, t));
  S.base = { pos: t, at: performance.now(), playing: S.base.playing };
});

function findIdx(lines, pos) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

function tick() {
  if (hasMedia()) {
    const pos = position();
    const dur = S.media.durationMs || 0;
    $('cur').textContent = fmt(pos);
    $('fill').style.width = dur ? Math.min(100, (pos / dur) * 100) + '%' : '0';
    const L = S.lyrics;
    let idx = -1, list = null;
    if (L && L.status === 'synced' && L.lines.length) { idx = findIdx(L.lines, pos + offset()); list = L.lines; }
    else if (L && L.status === 'plain' && L.plainLines && dur) { idx = Math.floor((pos / dur) * L.plainLines.length); list = L.plainLines; }
    if (list && idx !== S.lyricIdx) {
      S.lyricIdx = idx;
      const nodes = $('lyricsInner').children;
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('active', i === idx);
      $('lyricsInner').style.transform = `translateY(${(1 - Math.max(idx, 0)) * 28}px)`;
      renderPill();
    }
  }
  requestAnimationFrame(tick);
}

$('bar').addEventListener('click', (e) => {
  if (!hasMedia() || !S.media.durationMs) return;
  const r = $('bar').getBoundingClientRect();
  const t = ((e.clientX - r.left) / r.width) * S.media.durationMs;
  api.media('seek', t);
  S.base = { pos: t, at: performance.now(), playing: S.base.playing };
});
$('art').onload = () => $('artWrap').classList.add('has-img'); // 圖片載入後隱藏底下的預設圖示，避免透明圖（例如 logo）透出兩層
$('art').onerror = () => { $('artWrap').classList.remove('has-img'); $('art').style.visibility = 'hidden'; $('artBg').classList.remove('has'); };
$('play').onclick = () => api.media('toggle');
$('prev').onclick = () => api.media('prev');
$('next').onclick = () => api.media('next');
$('cycle').onclick = () => api.media('cycle');
$('gear').onclick = () => api.openSettings();

// ---------- 裝置電量 ----------
const svg = (body, fill) => `<svg viewBox="0 0 24 24" class="ico" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'}>${body}</svg>`;
const GLYPH = {
  mouse: svg('<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>'),
  headset: svg('<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.8"/>'),
  gamepad: svg('<path d="M7 7h10a4 4 0 0 1 4 4l.6 5.2a2.4 2.4 0 0 1-4.3 1.8L15.5 16h-7l-1.8 2a2.4 2.4 0 0 1-4.3-1.8L3 11a4 4 0 0 1 4-4z"/><path d="M8.5 10v3M7 11.5h3M15.5 10.5h.01M17.5 12.5h.01"/>')
};
const MOON = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', true);
const BOLT = svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', true);
const battOn = () => !S.config || !S.config.battery || S.config.battery.enabled !== false;
const lowPct = () => (S.config && S.config.battery && S.config.battery.lowPct) || 15;
const battShown = () => (battOn() ? S.battery : []);
// 綠 > 30%、黃 > 門檻、紅、藍 = 充電中
function level(d) {
  if (d.asleep) return 'asleep';
  if (d.pct == null) return 'none';
  if (d.charging) return 'chg';
  return d.pct > 30 ? 'ok' : d.pct > lowPct() ? 'mid' : 'low';
}
const pctText = (d) => (d.pct == null ? '--' : `${d.approx ? '≈' : ''}${d.pct}%`);
// 有充電盒的耳機：在耳機電量後面加上充電盒電量
const CASE = svg('<path d="M9 5h6a5 5 0 0 1 5 5v.2H4V10a5 5 0 0 1 5-5z"/><path d="M4 11.6h16V14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/>', true); // 實心充電盒：上蓋 + 盒身
const caseText = (d) => (d.parts && d.parts.case != null ? `<span class="case" title="充電盒 ${d.parts.case}%">${CASE}${d.parts.case}%</span>` : '');
const SHORT = { logitech: '滑鼠', inzone: '耳機', dualsense: '手把' };

function renderBattery() {
  const list = battShown();
  const row = $('battRow');
  row.classList.toggle('has', list.length > 0);
  row.innerHTML = list.map((d) => {
    const lv = level(d);
    const fill = d.pct == null ? 0 : Math.max(d.pct, 8); // 0~7% 也留一點紅色看得到
    return `<div class="batt ${d.asleep ? 'asleep' : ''} ${lv === 'low' ? 'low-warn' : ''}" title="${esc(d.name)}：${esc(d.detail)}">
      <span class="gl">${GLYPH[d.kind] || ''}${d.asleep ? `<span class="moon">${MOON}</span>` : ''}</span>
      ${caseText(d) ? '<span class="spacer"></span>' : `<span class="name">${esc(SHORT[d.id] || d.name)}</span>`}
      <span class="cell ${lv}"><i style="width:${fill}%"></i>${d.charging && !d.asleep ? `<span class="bolt">${BOLT}</span>` : ''}</span>
      <span class="pct">${pctText(d)}${caseText(d)}</span></div>`;
  }).join('');
  layout();
  renderPill();
}

function pillBattery() {
  const mode = (S.config && S.config.battery && S.config.battery.pill) || 'low';
  if (mode === 'never') return '';
  const list = battShown().filter((d) => mode === 'always' || level(d) === 'low');
  return list.map((d) => `<span class="pbatt ${level(d)}" title="${esc(d.name)}"><span class="gl">${GLYPH[d.kind] || ''}</span>${pctText(d)}${caseText(d)}</span>`).join('');
}

// ---------- Claude 用量 ----------
const SPARK = svg('<path d="M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6M5.3 5.3l4.2 4.2M14.5 14.5l4.2 4.2M18.7 5.3l-4.2 4.2M9.5 14.5l-4.2 4.2"/>');
const claudeCfg = () => (S.config && S.config.claude) || { enabled: true, alertPct: 80, pill: 'high' };
const claudeShown = () => claudeCfg().enabled !== false && !!S.claude;
const claudeLv = (p) => (p >= 100 ? 'full' : p >= (claudeCfg().alertPct || 80) ? 'high' : 'ok');
// 重置時間：一天內顯示「2 時 13 分後」，更久顯示「週四 15:00」
function resetText(t, long) {
  if (!t) return '';
  const ms = t - Date.now();
  if (ms <= 0) return '即將重置';
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `${m} 分後重置`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} 時 ${m % 60} 分後重置`;
  const d = new Date(t);
  const wd = d.toLocaleDateString('zh-TW', { weekday: 'short' });
  const hm = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  return long ? `${wd} ${hm} 重置` : `${wd}重置`;
}
const absTime = (t) => (t ? new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');

function claudeMeter(label, w, long) {
  if (!w) return '';
  return `<div class="cu ${claudeLv(w.pct)}"><span class="lab">${label}</span>
    <span class="meter"><i style="width:${Math.max(w.pct, 2)}%"></i></span>
    <span class="cpct">${w.pct}%</span><span class="reset">${esc(resetText(w.resetsAt, long))}</span></div>`;
}

function renderClaude() {
  const row = $('claudeRow');
  const u = S.claude;
  row.classList.toggle('has', claudeShown());
  if (!claudeShown()) { row.innerHTML = ''; layout(); renderPill(); return; }
  if (u.error) {
    row.className = 'claude-row has err';
    row.innerHTML = `<span class="gl spark">${SPARK}</span><span class="cmsg">Claude 用量：${esc(u.error)}</span>`;
    row.title = '點一下開啟設定';
  } else {
    row.className = 'claude-row has' + (u.stale ? ' stale' : '');
    row.innerHTML = `<span class="gl spark">${SPARK}</span>${claudeMeter('5 小時', u.five, true)}${claudeMeter('每週', u.week, false)}`;
    const extra = [u.weekOpus && `Opus 每週 ${u.weekOpus.pct}%`, u.weekSonnet && `Sonnet 每週 ${u.weekSonnet.pct}%`].filter(Boolean);
    row.title = [
      u.five && `5 小時額度：已用 ${u.five.pct}%，${absTime(u.five.resetsAt)} 重置`,
      u.week && `每週額度：已用 ${u.week.pct}%，${absTime(u.week.resetsAt)} 重置`,
      ...extra,
      `來源：${u.source === 'code' ? 'Claude Code 登入' : 'claude.ai 登入'}${u.plan ? '（' + u.plan + '）' : ''}`,
      u.stale ? '⚠ 最新一次讀取失敗：' + u.stale : `更新於 ${new Date(u.updated).toLocaleTimeString('zh-TW', { hour12: false })}`,
      '點一下開啟 claude.ai 用量頁面'
    ].filter(Boolean).join('\n');
  }
  layout();
  renderPill();
}
$('claudeRow').onclick = () => { if (S.claude && !S.claude.error) api.openClaude(); else api.openSettings(); };

function pillClaude() {
  const c = claudeCfg(), u = S.claude;
  if (!claudeShown() || u.error || !u.five || c.pill === 'never') return '';
  if (c.pill !== 'always' && claudeLv(u.five.pct) === 'ok') return '';
  return `<span class="pclaude ${claudeLv(u.five.pct)}" title="Claude 5 小時用量"><span class="gl">${SPARK}</span>${u.five.pct}%</span>`;
}

// ---------- 小卡片 ----------
function renderTiles() {
  const w = S.weather;
  $('tWeather').style.display = S.config && !S.config.weather.enabled ? 'none' : '';
  $('tWeather').innerHTML = !w ? `<div class="big">🌡️ --</div><div class="small">載入天氣中…</div>`
    : w.error ? `<div class="big">🌡️ --</div><div class="small warn">${esc(w.error)}</div>`
    : `<div class="big">${w.icon} ${w.temp}°</div><div class="small">${esc(w.city)} ${esc(w.desc)} ${w.min}°/${w.max}° ☔${w.rain ?? 0}%</div>`;
  $('tWeather').title = w && !w.error ? `體感 ${w.feels}° · 濕度 ${w.humidity}% · 風速 ${w.wind} km/h` : '';

  const accs = S.mail;
  const totalNew = accs.reduce((n, a) => n + (a.newCount || 0), 0);
  const err = accs.find((a) => a.error);
  const pname = (p) => (p === 'gmail' ? 'Gmail' : p === 'yahoo' ? 'Yahoo' : 'IMAP');
  const short = (n) => (n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n);
  $('tMail').style.display = S.config && !S.config.mail.enabled ? 'none' : '';
  $('tMail').innerHTML = !accs.length ? `<div class="big">✉️ –</div><div class="small">點此設定信箱</div>`
    : `<div class="big">✉️ ${totalNew ? totalNew + ' 封新信' : '沒有新信'}</div><div class="small ${err ? 'warn' : ''}">${err ? '⚠ ' + esc(err.error)
      : '未讀 ' + accs.map((a) => `${pname(a.provider)} ${short(a.unseen)}`).join(' · ')}</div>`;
  $('tMail').title = accs.map((a) => `${a.email}：${a.error || `新信 ${a.newCount || 0} 封、收件匣未讀 ${a.unseen} 封`}`).join('\n');

  const r = S.reminders;
  if (r) {
    $('tWater').style.display = r.water.enabled ? '' : 'none';
    $('tWater').innerHTML = `<div class="big">💧 ${r.water.cups}/${r.water.goal}<span class="minus" id="undoCup" title="少算一杯">−</span></div>
      <div class="small">${r.active ? `${r.water.nextMin} 分後提醒` : '休息時段'}</div>`;
    $('tSit').style.display = r.sit.enabled ? '' : 'none';
    const long = r.sit.sittingMin >= r.sit.intervalMin;
    $('tSit').innerHTML = `<div class="big">${long ? '🧍' : '🪑'} ${r.sit.sittingMin} 分</div>
      <div class="small ${long ? 'warn' : ''}">${long ? '該起來動一動了' : `每 ${r.sit.intervalMin} 分提醒`}</div>`;
  }
}

$('tMail').onclick = () => {
  const acc = S.mail.find((a) => a.newCount > 0) || S.mail.find((a) => a.unseen > 0) || S.mail[0];
  if (acc) api.openMail(acc.id); else api.openSettings();
};
$('tWater').title = '點一下記錄喝了一杯';
$('tWater').onclick = (e) => {
  if (e.target.id === 'undoCup') { api.reminder('water', 'undo'); return; }
  api.reminder('water', 'done');
};
$('tSit').onclick = () => api.reminder('sit', 'done');

function renderClock() {
  const d = new Date();
  $('bigClock').textContent = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  $('bigDate').textContent = d.toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' });
  if (!hasMedia()) renderPill();
  if (S.claude && !S.claude.error && S.mode === 'expanded') renderClaude();
}

// ---------- 通知 ----------
function chime(type) {
  if (!S.config || !S.config.reminders.sound) return;
  try {
    const ac = new AudioContext();
    if (type === 'update') return;
    const notes = type === 'mail' ? [880, 1320] : type === 'battery' || type === 'claude' ? [784, 523] : type === 'water' ? [660, 880, 1100] : [523, 659, 784];
    notes.forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const t = ac.currentTime + i * 0.13;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.55);
    });
    setTimeout(() => ac.close(), 1500);
  } catch { /* ignore */ }
}

// 全螢幕隱藏期間：通知先排隊，不顯示也不出聲，等靈動島回來再依序跳出
S.suppressed = false;
api.onSuppress((v) => {
  S.suppressed = v;
  if (v) {
    if (S.alert) { clearTimeout(S.alertTimer); S.alertQueue.unshift(S.alert); S.alert = null; }
    setMode('compact');
  } else if (!S.alert && S.alertQueue.length) setTimeout(nextAlert, 600);
});

function pushAlert(a) {
  const same = (x) => x.type === a.type && (a.type !== 'battery' || x.id === a.id);
  if (a.type !== 'mail') S.alertQueue = S.alertQueue.filter((x) => !same(x));
  if (S.alert && same(S.alert) && a.type !== 'mail') { S.alert = a; showAlert(a); return; }
  S.alertQueue.push(a);
  // 打遊戲期間累積太多封新信時，只留最新 3 則
  const mails = S.alertQueue.filter((x) => x.type === 'mail');
  if (mails.length > 3) S.alertQueue = S.alertQueue.filter((x) => x.type !== 'mail' || mails.slice(-3).includes(x));
  if (!S.alert && !S.suppressed) nextAlert();
}

function nextAlert() {
  clearTimeout(S.alertTimer);
  if (S.suppressed) { S.alert = null; return; }
  S.alert = S.alertQueue.shift() || null;
  if (!S.alert) { setMode(S.hover ? 'expanded' : 'compact'); return; }
  showAlert(S.alert);
}

function showAlert(a) {
  let icon, title, text, actions;
  if (a.type === 'mail') {
    icon = '✉️';
    const n = a.messages.length;
    title = `${a.provider} · ${n > 1 ? n + ' 封新郵件' : esc(a.messages[0].from)}`;
    text = n > 1 ? a.messages.slice(0, 3).map((m) => esc(m.from) + '：' + esc(m.subject)).join('<br>') : esc(a.messages[0].subject);
    actions = [['開啟', 'primary', () => { api.openMail(a.id); nextAlert(); }], ['關閉', '', nextAlert]];
  } else if (a.type === 'update') {
    icon = '⬆️'; title = a.title; text = esc(a.text);
    actions = a.ready
      ? [['重新啟動更新', 'primary', () => { api.installUpdate(); nextAlert(); }], ['稍後', '', nextAlert]]
      : [['好', 'primary', nextAlert]];
  } else if (a.type === 'battery') {
    icon = '🪫'; title = `${esc(a.name)} 電量低`;
    text = `剩下 ${a.approx ? '約 ' : ''}${a.pct}%，記得充電` + (a.kind === 'headset' && a.detail ? `<br>${esc(a.detail)}` : '');
    actions = [['好', 'primary', nextAlert]];
  } else if (a.type === 'claude') {
    icon = '✳'; title = a.limit ? '已達 Claude 5 小時用量上限' : `Claude 5 小時用量已達 ${a.pct}%`;
    text = a.resetsAt ? `${esc(resetText(a.resetsAt, true))}（${esc(absTime(a.resetsAt))}）` : '';
    actions = [['查看用量', 'primary', () => { api.openClaude(); nextAlert(); }], ['好', '', nextAlert]];
  } else if (a.type === 'water') {
    icon = '💧'; title = '該喝水囉！';
    text = `今天已經喝了 ${a.cups} / ${a.goal} 杯`;
    actions = [['喝了 +1', 'primary', () => { api.reminder('water', 'done'); nextAlert(); }], ['10 分鐘後', '', () => { api.reminder('water', 'snooze'); nextAlert(); }]];
  } else if (a.type === 'sit') {
    icon = '🧍'; title = '坐太久了，起來動一動';
    text = `已經連續坐了 ${a.minutes} 分鐘，伸展一下、走一走吧`;
    actions = [['我起來了', 'primary', () => { api.reminder('sit', 'done'); nextAlert(); }], ['10 分鐘後', '', () => { api.reminder('sit', 'snooze'); nextAlert(); }]];
  }
  $('alertIcon').className = 'alert-icon ' + a.type;
  $('alertIcon').textContent = icon;
  $('alertTitle').innerHTML = title;
  $('alertText').innerHTML = text;
  const box = $('alertActions');
  box.innerHTML = '';
  for (const [label, cls, fn] of actions) {
    const b = document.createElement('button');
    b.textContent = label; b.className = cls; b.onclick = (e) => { e.stopPropagation(); fn(); };
    box.appendChild(b);
  }
  setMode('alert');
  bump();
  chime(a.type);
  if (!S.hover) scheduleAlertClose(a.type === 'mail' ? 8000 : a.type === 'battery' || a.type === 'claude' ? 15000 : a.type === 'update' && !a.ready ? 5000 : 60000);
}

function scheduleAlertClose(ms) {
  clearTimeout(S.alertTimer);
  S.alertTimer = setTimeout(nextAlert, ms);
}

// ---------- 事件 ----------
function applyPosition() { document.body.classList.toggle('pos-bottom', !!(S.config && S.config.ui.position === 'bottom')); sendRect(); }
api.onConfig((c) => { S.config = c; applyPosition(); renderTiles(); renderBattery(); renderClaude(); });
api.onMedia((m) => {
  const prevKey = S.media && S.media.key;
  S.media = m;
  if (m && m.has) {
    const playing = m.status === 'playing';
    const predicted = position();
    // 只有在差距明顯時才校正，避免進度條抖動
    if (!S.base.at || prevKey !== m.key || Math.abs(predicted - m.positionMs) > 1200 || playing !== S.base.playing) {
      S.base = { pos: m.positionMs, at: performance.now(), playing };
    }
  }
  if (prevKey !== (m && m.key)) S.lyricIdx = -2;
  renderMedia();
});
api.onLyrics((l) => { S.lyrics = l; renderLyrics(); renderPill(); });
api.onWeather((w) => { S.weather = w; renderTiles(); renderPill(); });
api.onMail((list) => { S.mail = list || []; renderTiles(); renderPill(); });
api.onReminders((r) => { S.reminders = r; renderTiles(); });
api.onBattery((list) => { S.battery = list || []; renderBattery(); });
api.onClaude((u) => { S.claude = u; renderClaude(); });
api.onAlert(pushAlert);
api.onAlertDismiss((type) => {
  S.alertQueue = S.alertQueue.filter((x) => x.type !== type);
  if (S.alert && S.alert.type === type) nextAlert();
});

(async () => {
  const st = await api.getState();
  S.config = st.config; applyPosition(); S.weather = st.weather; S.mail = st.mail || []; S.reminders = st.reminders; S.battery = st.battery || []; S.claude = st.claude;
  if (st.media) { S.media = st.media; S.base = { pos: st.media.positionMs || 0, at: performance.now(), playing: st.media.status === 'playing' }; }
  S.lyrics = st.lyrics;
  renderMedia(); renderLyrics(); renderTiles(); renderBattery(); renderClaude(); renderClock();
  setMode('compact');
  setInterval(renderClock, 10 * 1000);
  requestAnimationFrame(tick);
})();
