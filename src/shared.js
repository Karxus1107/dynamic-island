// 兩種外觀（靈動島 island.js、置頂工作列 bar.js）共用的圖示、文字格式與通知內容。
// 比 island.js / bar.js 先載入；S（狀態）與 api 由各外觀自己宣告。
const ICON_PLAY = '<path d="M8 5v14l11-7z"/>';
const ICON_PAUSE = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => { ms = Math.max(0, ms | 0); const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function findIdx(lines, pos) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

const svg = (body, fill) => `<svg viewBox="0 0 24 24" class="ico" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'}>${body}</svg>`;
const GLYPH = {
  mouse: svg('<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>'),
  headset: svg('<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.8"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.8"/>'),
  gamepad: svg('<path d="M7 7h10a4 4 0 0 1 4 4l.6 5.2a2.4 2.4 0 0 1-4.3 1.8L15.5 16h-7l-1.8 2a2.4 2.4 0 0 1-4.3-1.8L3 11a4 4 0 0 1 4-4z"/><path d="M8.5 10v3M7 11.5h3M15.5 10.5h.01M17.5 12.5h.01"/>')
};
const MOON = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', true);
const BOLT = svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', true);

const CASE = svg('<path d="M9 5h6a5 5 0 0 1 5 5v.2H4V10a5 5 0 0 1 5-5z"/><path d="M4 11.6h16V14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/>', true); // 實心充電盒：上蓋 + 盒身

const SPARK = svg('<path d="M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6M5.3 5.3l4.2 4.2M14.5 14.5l4.2 4.2M18.7 5.3l-4.2 4.2M9.5 14.5l-4.2 4.2"/>');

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

// 通知的圖示、文字與按鈕；done = 按下按鈕後要做的事（關閉這則、換下一則）
function alertContent(a, done) {
  let icon, title, text, actions;
  if (a.type === 'mail') {
    icon = '✉️';
    const n = a.messages.length;
    title = `${a.provider} · ${n > 1 ? n + ' 封新郵件' : esc(a.messages[0].from)}`;
    text = n > 1 ? a.messages.slice(0, 3).map((m) => esc(m.from) + '：' + esc(m.subject)).join('<br>') : esc(a.messages[0].subject);
    actions = [['開啟', 'primary', () => { api.openMail(a.id); done(); }], ['關閉', '', done]];
  } else if (a.type === 'update') {
    icon = '⬆️'; title = a.title; text = esc(a.text);
    actions = a.ready
      ? [['重新啟動更新', 'primary', () => { api.installUpdate(); done(); }], ['稍後', '', done]]
      : [['好', 'primary', done]];
  } else if (a.type === 'battery') {
    icon = '🪫'; title = `${esc(a.name)} 電量低`;
    text = `剩下 ${a.approx ? '約 ' : ''}${a.pct}%，記得充電` + (a.kind === 'headset' && a.detail ? `<br>${esc(a.detail)}` : '');
    actions = [['好', 'primary', done]];
  } else if (a.type === 'claude') {
    icon = '✳'; title = a.limit ? '已達 Claude 5 小時用量上限' : `Claude 5 小時用量已達 ${a.pct}%`;
    text = a.resetsAt ? `${esc(resetText(a.resetsAt, true))}（${esc(absTime(a.resetsAt))}）` : '';
    actions = [['查看用量', 'primary', () => { api.openClaude(); done(); }], ['好', '', done]];
  } else if (a.type === 'water') {
    icon = '💧'; title = '該喝水囉！';
    text = `今天已經喝了 ${a.cups} / ${a.goal} 杯`;
    actions = [['喝了 +1', 'primary', () => { api.reminder('water', 'done'); done(); }], ['10 分鐘後', '', () => { api.reminder('water', 'snooze'); done(); }]];
  } else if (a.type === 'sit') {
    icon = '🧍'; title = '坐太久了，起來動一動';
    text = `已經連續坐了 ${a.minutes} 分鐘，伸展一下、走一走吧`;
    actions = [['我起來了', 'primary', () => { api.reminder('sit', 'done'); done(); }], ['10 分鐘後', '', () => { api.reminder('sit', 'snooze'); done(); }]];
  }
  return { icon, title, text, actions };
}

const alertDuration = (a) => (a.type === 'mail' ? 8000 : a.type === 'battery' || a.type === 'claude' ? 15000 : a.type === 'update' && !a.ready ? 5000 : 60000);
