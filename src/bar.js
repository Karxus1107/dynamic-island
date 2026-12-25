// 「置頂工作列」外觀：橫跨螢幕頂端的一條工作列，歌詞在正中央，點各區塊會往下拉出面板。
// 資料來源、通知和靈動島（island.js）共用同一套主程式，只有畫面不同。
const $ = (id) => document.getElementById(id);
const api = window.island;

const S = {
  config: null, media: null, lyrics: null, weather: null, mail: [], reminders: null, battery: [], claude: null,
  base: { pos: 0, at: 0, playing: false }, lyricIdx: -2, hover: false, panel: null, anchor: null,
  alert: null, alertQueue: [], alertTimer: null, suppressed: false,
  recentMail: {} // 帳號 id → 最近收到的新信（寄件者、主旨），開啟信箱後清掉
};

const DROP = svg('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>');
const CHAIR = svg('<path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3"/><path d="M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0zM5 18v2M19 18v2"/>');
const MAIL = svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>');
const BATT = svg('<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>');
const GEAR = svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>');
$('gear').innerHTML = GEAR;

const hasMedia = () => !!(S.media && S.media.has && S.media.title);
const isPlaying = () => hasMedia() && S.media.status === 'playing';
const offset = () => (S.config && S.config.music.lyricsOffsetMs) || 0;
const position = () => S.base.pos + (S.base.playing ? performance.now() - S.base.at : 0);
const setText = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const setHTML = (id, h) => { const e = $(id); if (e._h !== h) { e._h = h; e.innerHTML = h; } };
// 目前這首歌的歌詞（換歌時舊歌詞可能還在，不能拿來用）
const lyr = () => (S.lyrics && hasMedia() && (!S.lyrics.key || S.lyrics.key === S.media.key) && !S.media.live && !S.media.video ? S.lyrics : null);

// ---------- 面板 ----------
const PANEL_W = { media: 520, weather: 280, care: 300, claude: 300, battery: 320, mail: 340, alert: 360 };
const RENDER = { weather: renderWeatherPanel, care: renderCarePanel, claude: renderClaudePanel, battery: renderBatteryPanel, mail: renderMailPanel };
const GAP = 8;
let closeTimer = null;

function openPanel(name, anchor) {
  clearTimeout(closeTimer);
  S.panel = name; S.anchor = anchor;
  document.querySelectorAll('#panel section').forEach((s) => s.classList.toggle('on', s.dataset.p === name));
  document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('open', c === anchor));
  if (RENDER[name]) RENDER[name]();
  $('panel').style.width = PANEL_W[name] + 'px';
  $('panel').classList.add('open');
  placePanel();
}
// 面板對齊被點的區塊，並限制在螢幕內；大小回報給主程式，用來放大視窗與計算可點擊範圍
function placePanel() {
  if (!S.panel) return;
  const p = $('panel');
  const r = S.anchor && S.anchor.offsetWidth ? S.anchor.getBoundingClientRect() : { left: innerWidth / 2, width: 0 };
  const w = PANEL_W[S.panel];
  const x = Math.round(Math.min(innerWidth - w - GAP, Math.max(GAP, r.left + r.width / 2 - w / 2)));
  p.style.left = x + 'px';
  api.setBarPanel({ x, y: p.offsetTop, w, h: p.offsetHeight });
}
function closePanel() {
  clearTimeout(closeTimer);
  if (!S.panel) return;
  S.panel = null;
  $('panel').classList.remove('open');
  document.querySelectorAll('.chip').forEach((c) => c.classList.remove('open'));
  api.setBarPanel(null);
}
function refreshPanel(...names) {
  if (!names.includes(S.panel)) return;
  if (RENDER[S.panel]) RENDER[S.panel]();
  placePanel();
}

document.querySelectorAll('[data-panel]').forEach((b) => {
  b.onclick = () => {
    const name = b.dataset.panel;
    if (name === 'media' && !hasMedia()) return;
    const anchor = name === 'media' ? $('stage') : b;
    if (S.alert) dropAlert();
    if (S.panel === name && S.anchor === anchor) closePanel(); else openPanel(name, anchor);
  };
});

// 滑鼠離開工作列和面板一小段時間後收起。用主程式的游標位置，不用 DOM 事件（視窗不取得焦點時不可靠）
api.onHover((v) => {
  if (v === S.hover) return;
  S.hover = v;
  clearTimeout(closeTimer);
  if (S.alert) { clearTimeout(S.alertTimer); if (!v) scheduleAlertClose(S.alert.type === 'mail' ? 3000 : 20000); return; }
  if (!v && S.panel) closeTimer = setTimeout(closePanel, 600);
});
document.addEventListener('pointerdown', () => api.pointer(), true);
window.addEventListener('resize', () => { fit(); placePanel(); });

// ---------- 兩側：放不下時依序省略 ----------
// 螢幕較窄或開了很多功能時，先藏次要的文字，再藏整個區塊，不讓內容被切一半
const OKDEV = '#cBatt .dev:not(.low):not(.all)'; // 電量正常的裝置：放不下時只留一個電池圖示
const HIDE = {
  left: ['#cWeather .sub', '#cSit', '#cWater'],
  right: ['#clkDate', '#cBatt .case', OKDEV, '#cBatt', '#cClaude']
};
function fit() {
  for (const side of ['left', 'right']) {
    const box = $(side);
    const all = HIDE[side].flatMap((q) => [...document.querySelectorAll(q)]);
    all.forEach((e) => { e.style.display = ''; });
    if (side === 'right') $('cBatt').classList.remove('few');
    // 靠右對齊時，溢出在左邊，scrollWidth 量不到，所以直接加總子元素
    const over = () => [...box.children].reduce((n, c) => n + (c.offsetWidth ? c.offsetWidth + 2 : 0), 14) > box.clientWidth;
    for (const q of HIDE[side]) {
      if (!over()) break;
      document.querySelectorAll(q).forEach((e) => { e.style.display = 'none'; });
      if (q === OKDEV && !document.querySelector('#cBatt .dev.low')) $('cBatt').classList.add('few');
    }
  }
}

// ---------- 正中央 ----------
function setCover(wrap, img, ph, m) {
  $(ph).textContent = m.live || m.video ? '📺' : '♪';
  if (m.thumb) { if ($(img).src !== m.thumb) { $(wrap).classList.remove('has'); $(img).src = m.thumb; } }
  else { $(img).removeAttribute('src'); $(wrap).classList.remove('has'); }
}
for (const [img, wrap] of [['coverImg', 'cover'], ['bigImg', 'bigCover']]) {
  $(img).onload = () => $(wrap).classList.add('has');
  $(img).onerror = () => { $(wrap).classList.remove('has'); if (img === 'coverImg') $('tint').classList.remove('has'); };
}

function renderMedia() {
  const m = S.media;
  $('center').classList.toggle('idle', !hasMedia());
  $('clock').classList.toggle('hide', !hasMedia()); // 沒有音樂時，時間改在正中央，右邊不重複顯示
  if (!hasMedia()) {
    $('tint').classList.remove('has');
    if (S.panel === 'media') closePanel();
    renderStage(); renderClock();
    return;
  }
  const by = [m.artist, m.youtube && m.video ? 'YouTube' : ''].filter(Boolean).join(' · ');
  setCover('cover', 'coverImg', 'coverPh', m);
  setCover('bigCover', 'bigImg', 'bigPh', m);
  $('bigCover').classList.toggle('wide', !!(m.wide && m.thumb));
  if (m.thumb) { const bg = `url("${m.thumb}")`; if ($('tint')._bg !== bg) { $('tint')._bg = bg; $('tint').style.backgroundImage = bg; } }
  $('tint').classList.toggle('has', !!m.thumb);
  setText('nowTitle', m.title); setText('nowArtist', by);
  $('now').title = [m.title, m.artist, m.album].filter(Boolean).join('\n');
  setText('mTitle', m.title); setText('mArtist', [by, m.album].filter(Boolean).join(' · '));
  setHTML('playIcon', isPlaying() ? ICON_PAUSE : ICON_PLAY);
  $('cycle').classList.toggle('show', (m.sessions || 0) > 1);
  setText('dur', fmt(m.durationMs));
  document.querySelector('[data-p=media]').classList.toggle('live-on', !!m.live);
  renderStage(); fit(); refreshPanel('media');
}

// 有同步歌詞 → 目前這句＋下一句；沒有 → 歌名＋歌手；沒有音樂 → 時間
function renderStage() {
  const L = lyr();
  const inBar = !S.config || S.config.ui.showLyricsInPill;
  const on = !!(L && inBar && L.status === 'synced' && L.lines.length && S.lyricIdx >= 0);
  $('center').classList.toggle('has-lyr', on);
  if (on) renderLines(L.lines, S.lyricIdx);
  else if (hasMedia()) {
    const m = S.media;
    setHTML('soloMain', (m.live ? '<span class="live">LIVE</span>' : '') + esc(m.title));
    setText('soloSub', m.artist || '');
  }
}
// 只保留上一句、目前、下一句三個節點；同一句沿用同一個節點，換句才會有往上滑的動畫
let lineKey = '';
function renderLines(lines, idx) {
  const box = $('lines');
  const key = S.media.key;
  if (key !== lineKey) { box.innerHTML = ''; lineKey = key; }
  const want = [idx - 1, idx, idx + 1].filter((i) => i >= 0 && i < lines.length);
  for (const n of [...box.children]) if (!want.includes(+n.dataset.i)) n.remove();
  let added = false;
  for (const i of want) {
    if (box.querySelector(`[data-i="${i}"]`)) continue;
    const n = document.createElement('span');
    n.dataset.i = i; n.textContent = lines[i].text || '♪';
    box.appendChild(n); added = true;
  }
  if (added) void box.offsetWidth; // 先套用起始位置，新的下一句才會從下面滑進來
  for (const n of box.children) n.className = +n.dataset.i < idx ? 'past' : +n.dataset.i === idx ? 'cur' : 'next';
}

function renderLyrics() {
  const L = lyr(), inner = $('lyricsInner'), box = $('lyrics');
  S.lyricIdx = -2; lineKey = '';
  inner.style.transform = '';
  const msg = (t) => { box.className = t ? 'lyrics msg' : 'lyrics none'; inner.innerHTML = `<div class="lyric">${esc(t)}</div>`; };
  const list = (arr, seek) => { box.className = 'lyrics'; inner.innerHTML = arr.map((t, i) => `<div class="lyric"${seek ? ` data-i="${i}"` : ''}>${esc(t) || '♪'}</div>`).join(''); };
  if (!L) msg('');
  else if (L.status === 'synced') list(L.lines.map((l) => l.text), true);
  else if (L.status === 'plain') { L.plainLines = L.plain.split(/\r?\n/).filter((x) => x.trim()); list(L.plainLines, false); }
  else msg({ loading: '搜尋歌詞中…', none: '找不到這首歌的歌詞', instrumental: '♪ 純音樂 ♪', error: '歌詞載入失敗（網路問題）' }[L.status] || '');
  renderStage(); refreshPanel('media');
}

function seekTo(t) {
  api.media('seek', Math.max(0, t));
  S.base = { pos: Math.max(0, t), at: performance.now(), playing: S.base.playing };
}
$('lyricsInner').onclick = (e) => {
  const d = e.target.closest('.lyric[data-i]'), L = lyr();
  if (d && L && L.status === 'synced') seekTo(L.lines[+d.dataset.i].t - offset());
};
$('seek').onclick = (e) => {
  if (!hasMedia() || !S.media.durationMs) return;
  const r = $('seek').getBoundingClientRect();
  seekTo(((e.clientX - r.left) / r.width) * S.media.durationMs);
};

// 每 100ms 更新一次就夠換歌詞用；進度線每移動 0.1% 才重畫（視窗用軟體繪製，整條一直重畫會吃 CPU）
let lastLine = -1;
function tick() {
  if (!hasMedia()) return;
  const pos = position(), dur = S.media.durationMs || 0;
  const k = dur && !S.media.live ? Math.min(1000, Math.max(0, Math.round((pos / dur) * 1000))) : 0;
  if (k !== lastLine) { lastLine = k; $('lineFill').style.transform = `scaleX(${k / 1000})`; $('fill').style.width = k / 10 + '%'; }
  if (S.panel === 'media') setText('cur', fmt(pos));
  const L = lyr();
  let idx = -1, n = 0;
  if (L && L.status === 'synced') { n = L.lines.length; idx = findIdx(L.lines, pos + offset()); }
  else if (L && L.status === 'plain' && L.plainLines && dur) { n = L.plainLines.length; idx = Math.min(n - 1, Math.floor((pos / dur) * n)); }
  if (!n || idx === S.lyricIdx) return;
  S.lyricIdx = idx;
  const inner = $('lyricsInner');
  const old = inner.querySelector('.active'); if (old) old.classList.remove('active');
  if (inner.children[idx]) inner.children[idx].classList.add('active');
  inner.style.transform = `translateY(${(3 - Math.max(idx, 0)) * 32}px)`; // 目前這句放在面板中間
  renderStage();
}

$('play').onclick = () => api.media('toggle');
$('prev').onclick = () => api.media('prev');
$('next').onclick = () => api.media('next');
$('cycle').onclick = () => api.media('cycle');
$('gear').onclick = () => { closePanel(); api.openSettings(); };

// ---------- 天氣 ----------
const chip = (id, show, html) => { $(id).classList.toggle('hide', !show); if (show) setHTML(id, html); };
function renderWeather() {
  const w = S.weather, on = !S.config || S.config.weather.enabled;
  chip('cWeather', on, !w || w.error ? `<span class="wi">🌡️</span><span class="sub">${w ? '天氣讀取失敗' : '載入天氣中'}</span>`
    : `<span class="wi">${w.icon}</span><b>${w.temp}°</b><span class="sub">${esc(w.city)} ${esc(w.desc)}</span>`);
  fit(); refreshPanel('weather');
}
function renderWeatherPanel() {
  const w = S.weather;
  setHTML('pWeather', !w ? '<div class="h">載入天氣中…</div>' : w.error ? `<div class="warn-t">${esc(w.error)}</div>`
    : `<div class="w-top"><span class="wi">${w.icon}</span><div><b>${w.temp}°</b><i>${esc(w.city)} ${esc(w.desc)}</i></div></div>
      <div class="facts"><div><span>最高</span>${w.max}°</div><div><span>最低</span>${w.min}°</div><div><span>體感</span>${w.feels}°</div><div><span>降雨</span>${w.rain ?? 0}%</div>
      <div><span>濕度</span>${w.humidity}%</div><div><span>風速</span>${w.wind} km/h</div></div>`);
}

// ---------- 喝水、久坐 ----------
const sitLong = (r) => r.sit.sittingMin >= r.sit.intervalMin;
function renderCare() {
  const r = S.reminders;
  chip('cWater', !!(r && r.water.enabled), r && `${DROP}<span>${r.water.cups}/${r.water.goal} 杯</span>`);
  chip('cSit', !!(r && r.sit.enabled), r && `${CHAIR}<span>${r.sit.sittingMin} 分</span>`);
  if (r) $('cSit').classList.toggle('warn', sitLong(r));
  $('cWater').title = '喝水'; $('cSit').title = '久坐';
  fit(); refreshPanel('care');
}
function renderCarePanel() {
  const r = S.reminders;
  if (!r) return;
  const pct = (a, b) => Math.min(100, Math.round((a / Math.max(1, b)) * 100));
  setHTML('pCare', (r.water.enabled ? `<div class="row water"><div class="row-h"><b>今天喝了 ${r.water.cups} / ${r.water.goal} 杯</b><span>${r.active ? `${r.water.nextMin} 分後提醒` : '休息時段'}</span></div>
      <span class="meter"><i style="width:${pct(r.water.cups, r.water.goal)}%"></i></span>
      <div class="acts"><button class="btn primary" data-r="water:done">喝了一杯</button><button class="btn" data-r="water:undo">少算一杯</button></div></div>` : '')
    + (r.sit.enabled ? `<div class="row sit ${sitLong(r) ? 'warn' : ''}"><div class="row-h"><b>已經坐了 ${r.sit.sittingMin} 分鐘</b><span>${sitLong(r) ? '該起來動一動了' : `每 ${r.sit.intervalMin} 分提醒`}</span></div>
      <span class="meter"><i style="width:${pct(r.sit.sittingMin, r.sit.intervalMin)}%"></i></span>
      <div class="acts"><button class="btn" data-r="sit:done">我起來了</button></div></div>` : ''));
}
$('pCare').onclick = (e) => { const b = e.target.closest('[data-r]'); if (b) api.reminder(...b.dataset.r.split(':')); };

// ---------- Claude 用量 ----------
const claudeCfg = () => (S.config && S.config.claude) || { enabled: true, alertPct: 80, pill: 'high' };
const claudeLv = (p) => (p >= 100 ? 'full' : p >= (claudeCfg().alertPct || 80) ? 'high' : 'ok');
// 「收合時顯示」在工作列的意思：一律＝顯示數字；用量高時＝平常只有圖示；不顯示＝整個不出現
function renderClaude() {
  const u = S.claude, c = claudeCfg();
  const show = c.enabled !== false && !!u && c.pill !== 'never';
  const lv = u && u.five ? claudeLv(u.five.pct) : 'ok';
  const num = show && !u.error && u.five && (c.pill === 'always' || lv !== 'ok');
  chip('cClaude', show, SPARK + (num ? `<span>${u.five.pct}%</span>` : ''));
  for (const k of ['high', 'full']) $('cClaude').classList.toggle(k, lv === k);
  $('cClaude').classList.toggle('err', !!(u && u.error));
  $('cClaude').title = 'Claude 用量';
  fit(); refreshPanel('claude');
}
function renderClaudePanel() {
  const u = S.claude;
  if (!u) return;
  const row = (label, w) => (w ? `<div class="row cl ${claudeLv(w.pct)}"><div class="row-h"><b>${label}</b><span>已用 ${w.pct}%</span></div>
    <span class="meter"><i style="width:${Math.min(100, w.pct)}%"></i></span><div class="cl-r">${esc(resetText(w.resetsAt, true))}</div></div>` : '');
  setHTML('pClaude', u.error ? `<div class="warn-t">${esc(u.error)}</div><div class="acts"><button class="btn" data-a="set">開啟設定</button></div>`
    : row('5 小時額度', u.five) + row('每週額度', u.week) + row('Opus 每週', u.weekOpus) + row('Sonnet 每週', u.weekSonnet)
      + (u.stale ? `<div class="cl-r warn-t">最新一次讀取失敗，這是之前的數字</div>` : '')
      + `<div class="acts"><button class="btn" data-a="open">開啟用量頁面</button></div>`);
}
$('pClaude').onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; closePanel(); if (b.dataset.a === 'open') api.openClaude(); else api.openSettings(); };

// ---------- 裝置電量 ----------
const lowPct = () => (S.config && S.config.battery && S.config.battery.lowPct) || 15;
const pctText = (d) => (d.pct == null ? '--' : `${d.approx ? '≈' : ''}${d.pct}%`);
function level(d) {
  if (d.asleep) return 'asleep';
  if (d.pct == null) return 'none';
  if (d.charging) return 'chg';
  return d.pct > 30 ? 'ok' : d.pct > lowPct() ? 'mid' : 'low';
}
function renderBattery() {
  const cfg = (S.config && S.config.battery) || {};
  const list = cfg.enabled === false ? [] : S.battery;
  const pill = cfg.pill || 'low';
  const shown = list.filter((d) => pill === 'always' || level(d) === 'low');
  chip('cBatt', list.length > 0 && pill !== 'never', shown.length ? shown.map((d) => `<span class="dev ${level(d)}">${GLYPH[d.kind] || BATT}${pctText(d)}${
    d.parts && d.parts.case != null ? `<span class="case">${CASE}${d.parts.case}%</span>` : ''}</span>`).join('') + `<span class="dev all">${BATT}</span>` : `<span class="dev">${BATT}</span>`);
  $('cBatt').title = '裝置電量';
  fit(); refreshPanel('battery');
}
function renderBatteryPanel() {
  setHTML('pBattery', S.battery.map((d) => `<div class="bt ${level(d)}">${GLYPH[d.kind] || BATT}<div class="bt-m">
    <div class="row-h"><b>${esc(d.name)}</b><span>${pctText(d)}</span></div><span class="meter"><i style="width:${d.pct == null ? 0 : Math.max(d.pct, 3)}%"></i></span>
    ${d.detail && (d.parts || d.asleep || d.charging) ? `<div class="bt-d">${esc(d.detail)}</div>` : ''}</div></div>`).join('') || '<div class="h">沒有連線中的裝置</div>');
}

// ---------- 信箱 ----------
function renderMail() {
  const n = S.mail.reduce((t, a) => t + (a.newCount || 0), 0);
  for (const a of S.mail) if (!a.newCount) delete S.recentMail[a.id];
  chip('cMail', !S.config || S.config.mail.enabled, MAIL + (n ? `<span class="count">${n > 99 ? '99+' : n}</span>` : ''));
  $('cMail').classList.toggle('has', n > 0);
  $('cMail').title = n ? `${n} 封新信` : '信箱';
  fit(); refreshPanel('mail');
}
function renderMailPanel() {
  setHTML('pMail', !S.mail.length ? '<div class="h">還沒有設定信箱</div><button class="btn" data-set>設定信箱</button>'
    : S.mail.map((a) => `<button class="acc" data-id="${esc(a.id)}"><div class="acc-h"><b>${esc(a.email)}</b>${a.newCount ? `<span class="count">${a.newCount}</span>` : ''}</div>
      ${(S.recentMail[a.id] || []).map((m) => `<div class="acc-d"><em>${esc(m.from)}</em>　${esc(m.subject)}</div>`).join('')}
      <div class="acc-d ${a.error ? 'warn-t' : ''}">${a.error ? esc(a.error) : `${a.newCount ? '' : '沒有新信，'}收件匣未讀 ${a.unseen.toLocaleString()} 封`}</div></button>`).join(''));
}
$('pMail').onclick = (e) => {
  const b = e.target.closest('.acc');
  if (b) { closePanel(); api.openMail(b.dataset.id); }
  else if (e.target.closest('[data-set]')) { closePanel(); api.openSettings(); }
};

// ---------- 時間 ----------
function renderClock() {
  const d = new Date();
  const t = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  setText('clkTime', t);
  setText('clkDate', d.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric', weekday: 'short' }));
  fit();
  if (!hasMedia()) { setHTML('soloMain', t); setText('soloSub', d.toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' })); }
}

// ---------- 通知：從對應的區塊下方拉出來 ----------
const ALERT_AT = { mail: 'cMail', water: 'cWater', sit: 'cSit', battery: 'cBatt', claude: 'cClaude', update: 'gear' };
function pushAlert(a) {
  if (a.type === 'mail') S.recentMail[a.id] = [...a.messages, ...(S.recentMail[a.id] || [])].slice(0, 3);
  const same = (x) => x.type === a.type && (a.type !== 'battery' || x.id === a.id);
  if (a.type !== 'mail') S.alertQueue = S.alertQueue.filter((x) => !same(x));
  if (S.alert && same(S.alert) && a.type !== 'mail') { showAlert(a); return; }
  S.alertQueue.push(a);
  const mails = S.alertQueue.filter((x) => x.type === 'mail'); // 全螢幕期間累積太多時只留最新 3 則
  if (mails.length > 3) S.alertQueue = S.alertQueue.filter((x) => x.type !== 'mail' || mails.slice(-3).includes(x));
  if (!S.alert && !S.suppressed) nextAlert();
}
function nextAlert() {
  clearTimeout(S.alertTimer);
  S.alert = S.suppressed ? null : S.alertQueue.shift() || null;
  if (S.alert) showAlert(S.alert); else if (S.panel === 'alert') closePanel();
}
// 使用者點開別的面板：這則通知視為看過
function dropAlert() { clearTimeout(S.alertTimer); S.alert = null; }
function showAlert(a) {
  S.alert = a;
  const { icon, title, text, actions } = alertContent(a, nextAlert);
  $('aIcon').className = 'a-icon ' + a.type; $('aIcon').textContent = icon;
  $('aTitle').innerHTML = title; $('aText').innerHTML = text;
  $('aActs').replaceChildren(...actions.map(([label, cls, fn]) => {
    const b = document.createElement('button');
    b.textContent = label; b.className = 'btn ' + cls; b.onclick = fn;
    return b;
  }));
  openPanel('alert', $(ALERT_AT[a.type]));
  chime(a.type);
  if (!S.hover) scheduleAlertClose(alertDuration(a));
}
function scheduleAlertClose(ms) { clearTimeout(S.alertTimer); S.alertTimer = setTimeout(nextAlert, ms); }

// 全螢幕隱藏期間：通知先排隊，等工作列回來再依序跳出
api.onSuppress((v) => {
  S.suppressed = v;
  if (v) {
    if (S.alert) { S.alertQueue.unshift(S.alert); dropAlert(); }
    closePanel();
  } else if (!S.alert && S.alertQueue.length) setTimeout(nextAlert, 600);
});

// ---------- 事件 ----------
function applyConfig(c) {
  S.config = c;
  const compact = c.ui.barSize === 'compact';
  document.body.classList.toggle('compact', compact);
  document.documentElement.style.setProperty('--h', c.barHeight + 'px');
}
function renderAll() { renderMedia(); renderWeather(); renderCare(); renderClaude(); renderBattery(); renderMail(); renderClock(); }

api.onConfig((c) => { applyConfig(c); renderAll(); });
api.onMedia((m) => {
  const prevKey = S.media && S.media.key;
  const wasLyr = !!lyr();
  S.media = m;
  if (m && m.has) {
    const playing = m.status === 'playing';
    // 只有在差距明顯時才校正，避免進度抖動
    if (!S.base.at || prevKey !== m.key || Math.abs(position() - m.positionMs) > 1200 || playing !== S.base.playing) S.base = { pos: m.positionMs, at: performance.now(), playing };
  }
  if (prevKey !== (m && m.key) || wasLyr !== !!lyr()) renderLyrics();
  renderMedia();
});
api.onLyrics((l) => { S.lyrics = l; renderLyrics(); });
api.onWeather((w) => { S.weather = w; renderWeather(); });
api.onMail((list) => { S.mail = list || []; renderMail(); });
api.onReminders((r) => { S.reminders = r; renderCare(); });
api.onBattery((list) => { S.battery = list || []; renderBattery(); });
api.onClaude((u) => { S.claude = u; renderClaude(); });
api.onAlert(pushAlert);
api.onAlertDismiss((type) => {
  S.alertQueue = S.alertQueue.filter((x) => x.type !== type);
  if (S.alert && S.alert.type === type) nextAlert();
});

(async () => {
  const st = await api.getState();
  applyConfig(st.config);
  S.weather = st.weather; S.mail = st.mail || []; S.reminders = st.reminders; S.battery = st.battery || []; S.claude = st.claude; S.lyrics = st.lyrics;
  if (st.media) { S.media = st.media; S.base = { pos: st.media.positionMs || 0, at: performance.now(), playing: st.media.status === 'playing' }; }
  renderLyrics(); renderAll();
  setInterval(tick, 100);
  setInterval(() => { renderClock(); if (S.claude) renderClaude(); }, 10 * 1000);
})();
