const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, globalShortcut } = require('electron');
const path = require('path');
const crypto = require('crypto');
const store = require('./lib/store');
const media = require('./lib/media');
const lyrics = require('./lib/lyrics');
const weather = require('./lib/weather');
const { watcher: mail, testAccount } = require('./lib/mail');
const reminders = require('./lib/reminders');
const updater = require('./lib/updater');
const fullscreen = require('./lib/fullscreen');
const battery = require('./lib/battery');

// 已經有一個在執行時，第二個要「立刻」結束，不能先建立視窗再關掉
// （舊版只呼叫 app.quit()，程式還是會繼續跑、短暫出現靈動島後又消失）
if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
app.setAppUserModelId('local.dynamic.island');

// ---------- 診斷記錄：%APPDATA%\DynamicIsland\main.log ----------
const fs = require('fs');
function mlog(msg) {
  try {
    const f = path.join(app.getPath('userData'), 'main.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.unlinkSync(f);
    fs.appendFileSync(f, `[${new Date().toISOString()}] ${msg}\n`);
  } catch { /* ignore */ }
}
const isAutostart = process.argv.includes('--autostart');
mlog(`start v${app.getVersion()} pid=${process.pid} autostart=${isAutostart}`);
process.on('uncaughtException', (e) => mlog('uncaughtException: ' + (e && e.stack || e)));
process.on('unhandledRejection', (e) => mlog('unhandledRejection: ' + (e && e.stack || e)));
app.on('child-process-gone', (_e, d) => mlog(`child-process-gone type=${d.type} reason=${d.reason} code=${d.exitCode}`));
app.on('render-process-gone', (_e, _wc, d) => mlog(`render-process-gone reason=${d.reason} code=${d.exitCode}`));
app.on('before-quit', () => mlog('before-quit'));

const W = 600, H = 380;
let island = null, settingsWin = null, tray = null, weatherTimer = null;
const snapshot = { media: null, lyrics: null, weather: null, mail: [], reminders: null, battery: [] };
let lyricsKey = '', thumb = null;
let batteryDelayDone = false;

const send = (ch, data) => { if (island && !island.isDestroyed()) island.webContents.send(ch, data); };

function placeIsland() {
  if (!island) return;
  // 用工作區域（扣掉工作列）計算，工作列在上/下、自動隱藏都能正確貼齊
  const wa = screen.getPrimaryDisplay().workArea;
  const ui = store.get().ui;
  const off = ui.topOffset || 0;
  const y = ui.position === 'bottom' ? wa.y + wa.height - H - off : wa.y + off;
  island.setBounds({ x: Math.round(wa.x + (wa.width - W) / 2), y, width: W, height: H });
}

function createIsland() {
  island = new BrowserWindow({
    width: W, height: H, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false,
    hasShadow: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  placeIsland();
  island.setAlwaysOnTop(true, 'screen-saver');
  ignoring = null; hovering = false;
  setIgnore(true);
  island.loadFile(path.join(__dirname, 'src', 'island.html'));
  island.once('ready-to-show', () => applyVisibility());
  island.on('closed', () => { island = null; });
  // 介面程序意外結束時自動重建，不讓靈動島消失
  island.webContents.on('render-process-gone', () => {
    setTimeout(() => { if (island && !island.isDestroyed()) island.destroy(); island = null; createIsland(); }, 1000);
  });
}

// ---------- 滑鼠：由主程式每 50ms 讀游標位置判斷是否在島上 ----------
// 不依賴 setIgnoreMouseEvents 的 forward 轉送事件：視窗隱藏/重新顯示、全螢幕切換或介面重建後，
// Windows 上轉送有時會停掉，靈動島就會一直「穿透」、按鈕按不到。
let hoverRect = { w: 180, h: 38, bottom: false };
let hovering = false, ignoring = null, hoverTick = 0;
function setIgnore(ignore, force) {
  if (!island || island.isDestroyed()) return;
  if (!force && ignoring === ignore) return;
  ignoring = ignore;
  island.setIgnoreMouseEvents(ignore, { forward: true });
}
function pollHover() {
  if (!island || island.isDestroyed() || !island.isVisible()) {
    if (hovering) { hovering = false; send('hover', false); }
    return;
  }
  const b = island.getBounds();
  const p = screen.getCursorScreenPoint();
  const x = b.x + (b.width - hoverRect.w) / 2;
  const y = hoverRect.bottom ? b.y + b.height - 4 - hoverRect.h : b.y + 2;
  const pad = 2;
  const inside = p.x >= x - pad && p.x <= x + hoverRect.w + pad && p.y >= y - pad && p.y <= y + hoverRect.h + pad;
  // 每秒重新套用一次，萬一 Windows 那邊的狀態跑掉也能自己恢復
  const force = ++hoverTick % 20 === 0;
  setIgnore(!inside, force);
  if (inside && !hovering) { hoverSince = Date.now(); coverLogged = false; raise(); }
  if (inside !== hovering || force) { hovering = inside; send('hover', inside); }
  if (inside) checkCovered();
}

// 把靈動島拉回最上層。離開全螢幕遊戲/影片後，有時別的視窗（透明的覆蓋層等）會停在靈動島上面：
// 畫面看得到靈動島，點擊卻被那個視窗吃掉。
let lastRaise = 0;
function raise() {
  if (!island || island.isDestroyed()) return;
  lastRaise = Date.now();
  island.setAlwaysOnTop(true, 'screen-saver');
  island.moveTop();
}

// 游標在島上時，檢查游標底下最上層的視窗是不是靈動島自己；不是的話記錄是誰擋住，並重新拉到最上層
let hoverSince = 0, coverLogged = false;
function checkCovered() {
  const u = fullscreen.under;
  if (!u || Date.now() - hoverSince < 400) return; // 等 PowerShell 回報新的位置
  const covered = u.under && u.under !== process.pid;
  const captured = u.capture && u.capture !== process.pid;
  if (!covered && !captured) return;
  if (!coverLogged) {
    coverLogged = true;
    mlog(`點擊被擋住：游標下是 ${u.underName || '?'}（${u.underClass}）` + (captured ? `，滑鼠被 ${u.captureName || '?'} 抓住` : ''));
  }
  if (Date.now() - lastRaise > 1000) raise();
}
setInterval(pollHover, 50);

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 620, height: 820, title: '靈動島設定', autoHideMenuBar: true, backgroundColor: '#111',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  settingsWin.loadFile(path.join(__dirname, 'src', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

// 顯示狀態 = 使用者沒有手動隱藏，而且（沒開全螢幕隱藏 或 目前沒有全螢幕程式）
let userHidden = false;
let fsActive = false;
function applyVisibility() {
  if (!island) return;
  const suppressed = fsActive && store.get().ui.hideOnFullscreen !== false;
  const show = !userHidden && !suppressed;
  if (show && !island.isVisible()) { placeIsland(); island.showInactive(); raise(); setIgnore(true, true); }
  if (!show && island.isVisible()) island.hide();
  send('suppress', !show);
}

function toggleIsland() {
  if (!island) return;
  userHidden = island.isVisible();
  applyVisibility();
  buildTray();
}

function buildTray() {
  const s = store.get();
  const menu = Menu.buildFromTemplate([
    { label: userHidden ? '顯示靈動島' : '隱藏靈動島', click: toggleIsland },
    { label: '設定…', click: openSettings },
    { type: 'separator' },
    { label: '立即更新天氣', click: refreshWeather },
    { label: '立即檢查信件', click: () => mail.poll() },
    { label: `檢查更新（目前 v${app.getVersion()}）`, click: () => updater.check(true) },
    { label: '開機自動啟動', type: 'checkbox', checked: !!s.ui.autoStart, click: (i) => { s.ui.autoStart = i.checked; store.save(s); applyAutoStart(); } },
    { type: 'separator' },
    { label: '結束', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
}

function applyAutoStart() {
  if (process.platform === 'win32' || process.platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin: !!store.get().ui.autoStart, args: ['--autostart'] });
  }
}

// ---------- 音樂 ----------
let keySince = 0;
let sysThumb = false; // 封面是否來自系統（優先於網路搜尋結果）
let artTriedFor = ''; // 這次切到這個來源後是否已經找過備援封面
const thumbCache = new Map(); // 記住每首歌/每個直播的封面，切回來時立刻顯示
const art = require('./lib/art');

function remember(key, url, sys) {
  if (!key || !url) return;
  thumbCache.delete(key);
  thumbCache.set(key, { url, sys });
  if (thumbCache.size > 60) thumbCache.delete(thumbCache.keys().next().value);
}

async function onMediaState(st) {
  if (st.type !== 'state') return;
  const key = st.has ? `${st.title}|${st.artist}` : '';
  const src = st.has ? art.detect(st) : { site: null, kind: 'music' };
  const live = st.has && src.kind === 'live';
  const video = st.has && src.kind === 'video';
  if (key !== lyricsKey) {
    lyricsKey = key; keySince = Date.now(); artTriedFor = '';
    const cached = thumbCache.get(key); thumb = cached ? cached.url : null; sysThumb = cached ? cached.sys : false;
    snapshot.lyrics = null;
    send('lyrics', { key, status: !key ? 'none' : (live || video) ? 'skip' : 'loading', lines: [] });
    if (key && st.title && !live && !video) {
      const res = await lyrics.find(st);
      if (lyricsKey === key) { snapshot.lyrics = { key, ...res }; send('lyrics', snapshot.lyrics); }
    } else if (key) {
      snapshot.lyrics = { key, status: 'skip', lines: [] };
    }
  }
  // Twitch：不用系統給的直播預覽圖，改用主播頭像
  if (st.thumb && src.site !== 'twitch') { thumb = st.thumb; sysThumb = true; remember(key, thumb, true); }
  const wait = src.site === 'twitch' ? 0 : 2500;
  if (key && !thumb && artTriedFor !== key && Date.now() - keySince >= wait) {
    artTriedFor = key;
    art.fallback(st).then((url) => {
      if (url && lyricsKey === key && !sysThumb) { thumb = url; remember(key, url, false); send('media', { ...snapshot.media, thumb }); }
    });
  }
  snapshot.media = { ...st, thumb: thumb || null, key, live, video, site: src.site };
  send('media', snapshot.media);
}

// ---------- 天氣 ----------
async function refreshWeather() {
  const cfg = store.get().weather;
  if (!cfg.enabled) { snapshot.weather = null; send('weather', null); return; }
  try { snapshot.weather = await weather.fetchWeather(cfg); }
  catch (e) { snapshot.weather = { error: e.message }; }
  send('weather', snapshot.weather);
}

// ---------- 啟動各模組 ----------
function startModules() {
  const s = store.get();
  fullscreen.start(); // 一律執行：除了全螢幕偵測，也回報游標底下的視窗（給點擊檢查用）；要不要隱藏看 applyVisibility
  applyVisibility();
  media.stop();
  if (s.music.enabled) media.start(s.music.sourceFilter);
  else { snapshot.media = null; send('media', null); }

  mail.start(s.mail, (acc) => store.decrypt(acc.password));

  // 開機自動啟動時，USB 裝置可能還沒準備好，電量偵測延後 20 秒再開始
  if (isAutostart && !batteryDelayDone) {
    batteryDelayDone = true;
    setTimeout(() => { mlog('battery start (delayed)'); battery.start(store.get().battery); }, 20000);
  } else battery.start(s.battery);

  reminders.start(s.reminders, s.stats, (stats) => { const cur = store.get(); cur.stats = stats; store.save(cur); });

  weather.resetLocation();
  refreshWeather();
  if (weatherTimer) clearInterval(weatherTimer);
  weatherTimer = setInterval(refreshWeather, 15 * 60 * 1000);

  send('config', publicConfig());
  placeIsland();
  applyAutoStart();
}

function publicConfig() {
  const s = store.get();
  return {
    ...s,
    mail: { ...s.mail, accounts: s.mail.accounts.map(({ password, ...a }) => ({ ...a, hasPassword: !!password })) }
  };
}

media.on('state', onMediaState);
mail.on('update', (list) => { snapshot.mail = list; send('mail', list); });
mail.on('new', (n) => send('alert', { type: 'mail', ...n }));
reminders.on('status', (st) => { snapshot.reminders = st; send('reminders', st); });
reminders.on('alert', (a) => send('alert', a));
reminders.on('dismiss', (t) => send('alert-dismiss', t));
battery.on('update', (list) => { snapshot.battery = list; send('battery', list); });
battery.on('alert', (a) => send('alert', a));

// ---------- IPC ----------
ipcMain.on('island:rect', (_e, r) => { if (r && r.w > 0 && r.h > 0) hoverRect = { w: +r.w, h: +r.h, bottom: !!r.bottom }; });
ipcMain.on('media:cmd', (_e, c, arg) => media.command(c, arg));
ipcMain.on('mail:open', (_e, id) => { mail.clearNew(id); const url = mail.webUrl(id); if (url) shell.openExternal(url); });
ipcMain.on('reminder:action', (_e, type, act) => reminders.action(type, act));
ipcMain.on('settings:open', openSettings);
ipcMain.on('update:install', () => updater.install());
ipcMain.handle('state:get', () => ({ ...snapshot, config: publicConfig() }));
ipcMain.handle('settings:get', () => publicConfig());

ipcMain.handle('settings:save', (_e, incoming) => {
  const cur = store.get();
  const accounts = (incoming.mail.accounts || []).map((a) => {
    const old = cur.mail.accounts.find((o) => o.id === a.id);
    const out = { id: a.id || crypto.randomUUID(), provider: a.provider, email: (a.email || '').trim(), host: a.host || '', port: a.port || '' };
    out.password = a.newPassword ? store.encrypt(a.newPassword.replace(/\s+/g, '')) : (old ? old.password : '');
    return out;
  });
  store.save({ ...incoming, mail: { ...incoming.mail, accounts }, stats: cur.stats });
  startModules();
  buildTray();
  return publicConfig();
});

ipcMain.handle('mail:test', async (_e, a) => {
  const cur = store.get();
  const old = cur.mail.accounts.find((o) => o.id === a.id);
  const pw = a.newPassword ? a.newPassword.replace(/\s+/g, '') : (old ? store.decrypt(old.password) : '');
  if (!pw) return { ok: false, error: '請先輸入應用程式密碼' };
  try { return await testAccount(a, pw); }
  catch (e) { return { ok: false, error: e.authenticationFailed ? '登入失敗：帳號或應用程式密碼錯誤' : (e.responseText || e.message) }; }
});

ipcMain.handle('weather:test', async (_e, city) => {
  try { const g = await weather.geocode(city); return { ok: true, ...g }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.on('open-external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// ---------- App ----------
app.whenReady().then(() => {
  const firstRun = !require('fs').existsSync(path.join(app.getPath('userData'), 'settings.json'));
  store.load();
  if (firstRun) store.save(store.get());
  createIsland();
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('靈動島');
  tray.on('click', toggleIsland);
  buildTray();
  globalShortcut.register('Control+Alt+I', toggleIsland);
  screen.on('display-metrics-changed', placeIsland);
  screen.on('display-added', placeIsland);
  screen.on('display-removed', placeIsland);
  startModules();
  if (firstRun) openSettings(); // 第一次啟動時打開設定
  updater.start((a) => send('alert', a));
});

app.on('second-instance', openSettings);
app.on('window-all-closed', (e) => e.preventDefault());
fullscreen.on('change', (active, exe) => {
  fsActive = active;
  mlog(active ? `全螢幕程式：${exe || '?'}，隱藏靈動島` : '全螢幕結束，顯示靈動島');
  if (tray) tray.setToolTip(active ? `靈動島（${exe || '全螢幕程式'} 執行中，暫時隱藏）` : '靈動島');
  applyVisibility();
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); media.stop(); mail.stop(); fullscreen.stop(); battery.stop(); });
