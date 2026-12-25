const $ = (id) => document.getElementById(id);
const api = window.settings;
let cfg = null;
let accounts = [];
let tested = null;

const PROVIDER_NAME = { gmail: 'Gmail', yahoo: 'Yahoo', custom: '其他 IMAP' };

document.querySelectorAll('a[data-href]').forEach((a) => { a.onclick = () => api.open(a.dataset.href); });

// 左側分類切換
document.querySelectorAll('#nav button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('#nav button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-panel]').forEach((p) => p.classList.toggle('active', p.dataset.panel === b.dataset.tab));
    document.querySelector('.content').scrollTop = 0;
  };
});

// 有改動但還沒儲存時，在底部提示
function markDirty() { $('bar').classList.add('dirty'); }
document.addEventListener('input', (e) => { if (e.target.closest('section')) markDirty(); });
document.addEventListener('change', (e) => { if (e.target.closest('section')) markDirty(); });

function renderAccounts() {
  const box = $('accounts');
  box.innerHTML = '';
  accounts.forEach((a, idx) => {
    const div = document.createElement('div');
    div.className = 'account' + (a.provider === 'custom' ? ' custom' : '');
    div.innerHTML = `
      <div class="acc-head"><span class="prov ${a.provider}">${a.provider === 'gmail' ? 'G' : a.provider === 'yahoo' ? 'Y' : '@'}</span><b>${PROVIDER_NAME[a.provider]}</b><button class="del" data-act="del">移除</button></div>
      <div class="item"><div class="t">電子郵件</div><input type="email" data-k="email" placeholder="you@${a.provider === 'yahoo' ? 'yahoo.com' : 'gmail.com'}"></div>
      <div class="item"><div class="t">應用程式密碼</div><input type="password" data-k="newPassword" autocomplete="off" placeholder="${a.hasPassword ? '已儲存（留空 = 不變更）' : '16 碼應用程式密碼'}"></div>
      <div class="item custom-only"><div class="t">IMAP 主機</div><input type="text" data-k="host" placeholder="imap.example.com"></div>
      <div class="item custom-only"><div class="t">連接埠 (SSL)</div><input type="number" data-k="port" placeholder="993"></div>
      <div class="acc-foot"><button data-act="test">測試連線</button><span class="status"></span></div>`;
    div.querySelectorAll('input[data-k]').forEach((inp) => {
      inp.value = a[inp.dataset.k] || '';
      inp.oninput = () => { a[inp.dataset.k] = inp.value; markDirty(); };
    });
    div.querySelector('[data-act=del]').onclick = () => { accounts.splice(idx, 1); renderAccounts(); markDirty(); };
    const st = div.querySelector('.status');
    div.querySelector('[data-act=test]').onclick = async () => {
      st.className = 'status'; st.textContent = '連線中…';
      const r = await api.testMail(a);
      st.className = 'status ' + (r.ok ? 'ok' : 'err');
      st.textContent = r.ok ? `✓ 成功，收件匣有 ${r.unseen} 封未讀` : '✗ ' + r.error;
    };
    box.appendChild(div);
  });
}

function add(provider) {
  accounts.push({ id: crypto.randomUUID(), provider, email: '', newPassword: '', host: '', port: '' });
  renderAccounts();
  markDirty();
}
$('addGmail').onclick = () => add('gmail');
$('addYahoo').onclick = () => add('yahoo');
$('addCustom').onclick = () => add('custom');

$('weatherMode').onchange = () => { $('cityRow').style.display = $('weatherMode').value === 'city' ? 'flex' : 'none'; };
$('testCity').onclick = async () => {
  $('cityStatus').textContent = '查詢中…';
  const r = await api.testCity($('city').value.trim());
  $('cityStatus').className = 'd status ' + (r.ok ? 'ok' : 'err');
  $('cityStatus').textContent = r.ok ? `✓ 找到：${r.label}（${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}）` : '✗ ' + r.error;
  tested = r.ok ? { city: $('city').value.trim(), label: r.label } : null;
};

// 外觀：只顯示選中那種外觀的選項
const styleValue = () => document.querySelector('input[name=style]:checked').value;
function showStyleOpts() {
  const bar = styleValue() === 'bar';
  $('barOpts').style.display = bar ? '' : 'none';
  $('islandOpts').style.display = bar ? 'none' : '';
}
document.querySelectorAll('input[name=style]').forEach((r) => { r.onchange = showStyleOpts; });

function fill() {
  $('musicEnabled').checked = cfg.music.enabled;
  $('lyricsInPill').checked = cfg.ui.showLyricsInPill;
  $('lyricsOffset').value = cfg.music.lyricsOffsetMs;
  $('sourceFilter').value = cfg.music.sourceFilter;
  $('mailEnabled').checked = cfg.mail.enabled;
  $('mailInterval').value = cfg.mail.intervalMin;
  accounts = cfg.mail.accounts.map((a) => ({ ...a, newPassword: '' }));
  renderAccounts();
  $('weatherEnabled').checked = cfg.weather.enabled;
  $('weatherMode').value = cfg.weather.mode;
  $('city').value = cfg.weather.city;
  $('weatherMode').onchange();
  const r = cfg.reminders;
  $('activeStart').value = r.activeStart; $('activeEnd').value = r.activeEnd; $('sound').checked = r.sound;
  $('waterEnabled').checked = r.water.enabled; $('waterInterval').value = r.water.intervalMin; $('waterGoal').value = r.water.goal;
  $('sitEnabled').checked = r.sit.enabled; $('sitInterval').value = r.sit.intervalMin; $('sitIdle').value = r.sit.idleResetMin;
  document.querySelector(`input[name=style][value=${cfg.ui.style === 'island' ? 'island' : 'bar'}]`).checked = true;
  $('barSize').value = cfg.ui.barSize; $('barReserve').checked = cfg.ui.barReserve !== false;
  showStyleOpts();
  $('topOffset').value = cfg.ui.topOffset;
  $('position').value = cfg.ui.position || 'top';
  $('hideOnFullscreen').checked = cfg.ui.hideOnFullscreen !== false;
  $('autoStart').checked = cfg.ui.autoStart;
  const c = cfg.claude;
  $('claudeEnabled').checked = c.enabled; $('claudeSource').value = c.source || 'auto'; $('claudeInterval').value = c.intervalMin;
  $('claudePill').value = c.pill || 'high'; $('claudeAlert').checked = c.alert; $('claudeAlertPct').value = c.alertPct;
  const b = cfg.battery;
  $('battEnabled').checked = b.enabled; $('battPill').value = b.pill || 'low'; $('battAlert').checked = b.lowAlert; $('battLow').value = b.lowPct;
}

const num = (id, def) => { const v = Number($(id).value); return Number.isFinite(v) && $(id).value !== '' ? v : def; };

$('save').onclick = async () => {
  const city = $('city').value.trim();
  const next = {
    ui: { style: styleValue(), barSize: $('barSize').value, barReserve: $('barReserve').checked, position: $('position').value, hideOnFullscreen: $('hideOnFullscreen').checked, topOffset: num('topOffset', 6), autoStart: $('autoStart').checked, showLyricsInPill: $('lyricsInPill').checked },
    music: { enabled: $('musicEnabled').checked, sourceFilter: $('sourceFilter').value.trim(), lyricsOffsetMs: num('lyricsOffset', 0) },
    mail: { enabled: $('mailEnabled').checked, intervalMin: Math.max(1, num('mailInterval', 2)), accounts: accounts.filter((a) => a.email.trim()) },
    weather: { enabled: $('weatherEnabled').checked, mode: $('weatherMode').value, city, label: tested && tested.city === city ? tested.label : (city === cfg.weather.city ? cfg.weather.label : '') },
    claude: { enabled: $('claudeEnabled').checked, source: $('claudeSource').value, intervalMin: Math.min(60, Math.max(2, num('claudeInterval', 5))),
      pill: $('claudePill').value, alert: $('claudeAlert').checked, alertPct: Math.min(99, Math.max(10, num('claudeAlertPct', 80))) },
    battery: { enabled: $('battEnabled').checked, pill: $('battPill').value, lowAlert: $('battAlert').checked, lowPct: Math.min(50, Math.max(5, num('battLow', 15))) },
    reminders: {
      activeStart: $('activeStart').value || '09:00', activeEnd: $('activeEnd').value || '22:00', sound: $('sound').checked,
      water: { enabled: $('waterEnabled').checked, intervalMin: Math.max(10, num('waterInterval', 60)), goal: Math.max(1, num('waterGoal', 8)) },
      sit: { enabled: $('sitEnabled').checked, intervalMin: Math.max(10, num('sitInterval', 50)), idleResetMin: Math.max(1, num('sitIdle', 5)) }
    }
  };
  $('saveStatus').textContent = '儲存中…';
  cfg = await api.save(next);
  fill();
  $('bar').classList.remove('dirty');
  $('saveStatus').className = 'status ok';
  $('saveStatus').textContent = '✓ 已儲存並套用';
  setTimeout(() => { $('saveStatus').textContent = ''; }, 3000);
};

// ---------- Claude 用量 ----------
function showClaude(u) {
  const st = $('claudeStatus');
  if (!u) { st.className = 'd status'; st.textContent = '已關閉'; return; }
  if (u.error) { st.className = 'd status err'; st.textContent = '✗ ' + u.error; return; }
  st.className = 'd status ok';
  st.textContent = `✓ 讀取成功（${u.source === 'code' ? 'Claude Code 登入' : 'claude.ai 登入'}）：` +
    [u.five && `5 小時 ${u.five.pct}%`, u.week && `每週 ${u.week.pct}%`].filter(Boolean).join('、');
}
$('claudeLogin').onclick = () => api.loginClaude();
$('claudeLogout').onclick = async () => { $('claudeStatus').textContent = '登出中…'; showClaude(await api.logoutClaude()); };
$('claudeTest').onclick = async () => { $('claudeStatus').className = 'd status'; $('claudeStatus').textContent = '讀取中…'; showClaude(await api.testClaude()); };
api.onClaude(showClaude);

(async () => { cfg = await api.get(); fill(); showClaude(await api.testClaude()); })();
