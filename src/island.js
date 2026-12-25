const $ = (id) => document.getElementById(id);
const api = window.island;
const el = $('island');

const S = {
  config: null, media: null, lyrics: null, weather: null, mail: [], reminders: null, battery: [], claude: null,
  base: { pos: 0, at: 0, playing: false }, lyricIdx: -2, mode: 'compact', hover: false,
  alert: null, alertQueue: [], alertTimer: null
};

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
const claudeCfg = () => (S.config && S.config.claude) || { enabled: true, alertPct: 80, pill: 'high' };
const claudeShown = () => claudeCfg().enabled !== false && !!S.claude;
const claudeLv = (p) => (p >= 100 ? 'full' : p >= (claudeCfg().alertPct || 80) ? 'high' : 'ok');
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
  const { icon, title, text, actions } = alertContent(a, nextAlert);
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
  if (!S.hover) scheduleAlertClose(alertDuration(a));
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
