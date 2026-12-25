const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, globalShortcut, session } = require('electron');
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
const appbar = require('./lib/appbar');
const battery = require('./lib/battery-host');
const claude = require('./lib/claude');

// 已經有一個在執行時，第二個要「立刻」結束，不能先建立視窗再關掉
// （舊版只呼叫 app.quit()，程式還是會繼續跑、短暫出現靈動島後又消失）
if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
app.setAppUserModelId('local.dynamic.island');
// 關閉 GPU 硬體加速：透明視窗由 GPU 合成時，玩完全螢幕遊戲（DirectX 獨佔）或顯示卡重置後，
// Windows 判斷點擊的那層有時會變成全透明，靈動島看得到卻點不到。改用軟體繪製，小視窗的效能影響很小。
app.disableHardwareAcceleration();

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
app.on('child-process-gone', (_e, d) => {
  mlog(`child-process-gone type=${d.type} reason=${d.reason} code=${d.exitCode}`);
  if (d.type === 'GPU' && island) setTimeout(() => recreateIsland('GPU 程序重啟'), 1500);
});
app.on('render-process-gone', (_e, _wc, d) => mlog(`render-process-gone reason=${d.reason} code=${d.exitCode}`));
app.on('before-quit', () => mlog('before-quit'));
battery.log = mlog;
// 本機崩潰記錄（不上傳）：%APPDATA%\DynamicIsland\Crashpad
try { require('electron').crashReporter.start({ uploadToServer: false }); } catch { /* ignore */ }
// 每 30 分鐘記錄一次記憶體用量，用來判斷長時間執行後是否越吃越多
setInterval(() => {
  const m = process.memoryUsage();
  let total = 0;
  try { total = app.getAppMetrics().reduce((n, p) => n + (p.memory ? p.memory.workingSetSize : 0), 0); } catch { /* ignore */ }
  mlog(`記憶體：主程式 ${Math.round(m.rss / 1048576)} MB、全部 ${Math.round(total / 1024)} MB`);
}, 30 * 60 * 1000);

let island = null, settingsWin = null, tray = null, weatherTimer = null, claudeTimer = null;
const snapshot = { media: null, lyrics: null, weather: null, mail: [], reminders: null, battery: [], claude: null };
let lyricsKey = '', thumb = null;
let batteryDelayDone = false;

const send = (ch, data) => { if (island && !island.isDestroyed()) island.webContents.send(ch, data); };

// 視窗大小 = 島的大小 + 一點陰影邊距，不再用一個大的「點擊穿透」透明視窗。
// 原因：Windows 上 setIgnoreMouseEvents 的穿透狀態有時會卡住，造成島看得到、會展開，但所有按鈕都按不到。
// 現在視窗只蓋住島本身，永遠可以點；展開時先放大視窗再播動畫，收合時播完動畫再縮小視窗。
const MX = 14, MY = 12; // 左右、上下的陰影邊距
let winSize = { w: 180 + MX * 2, h: 38 + MY * 2 };
let shrinkTimer = null;
function placeIsland() {
  if (!island || island.isDestroyed()) return;
  if (barMode()) { placeBar(); return; }
  const wa = screen.getPrimaryDisplay().workArea;
  const ui = store.get().ui;
  const off = ui.topOffset || 0;
  const { w, h } = winSize;
  const y = ui.position === 'bottom' ? wa.y + wa.height - h - off + MY - 4 : wa.y + off - MY + 2;
  island.setBounds({ x: Math.round(wa.x + (wa.width - w) / 2), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
  applyShape();
}
// 視窗的「可點擊形狀」只限島本身（setShape）：透明的陰影邊距和島周圍的空白不擋滑鼠，
// 點擊會直接傳給底下的視窗。底部模式時島緊貼其他視窗的按鈕、捲軸，這點特別重要。
let shapeRect = { w: 180, h: 38 };
function applyShape() {
  if (!island || island.isDestroyed() || process.platform !== 'win32') return;
  const { w, h } = winSize;
  const bottom = store.get().ui.position === 'bottom';
  const rw = Math.min(shapeRect.w, w), rh = Math.min(shapeRect.h, h);
  const x = Math.round((w - rw) / 2);
  const y = Math.round(bottom ? h - MY - rh : MY);
  try { island.setShape([{ x, y, width: Math.round(rw), height: Math.round(rh) }]); } catch { /* ignore */ }
}
// 介面每 0.5 秒就會因為播放進度等更新重送一次大小。舊版每次都把「延後縮小」的計時器重設，
// 結果計時器永遠跑不完：展開過一次之後，視窗（和可點擊範圍）就一直維持展開時的大小，擋住底下的按鈕。
// 現在只有目標大小真的改變時才重設計時器。
let pending = null; // 正在等待縮小到的大小
function fitWindow(r) {
  const want = { w: r.w + MX * 2, h: r.h + MY * 2 };
  const same = (a, b) => a && b && a.w === b.w && a.h === b.h;
  if (want.w >= winSize.w && want.h >= winSize.h) {
    // 變大（或一樣）：立刻套用，取消等待中的縮小
    clearTimeout(shrinkTimer); pending = null;
    if (!same(want, winSize)) { winSize = want; placeIsland(); }
    if (!same(r, shapeRect)) { shapeRect = { w: r.w, h: r.h }; applyShape(); }
    return;
  }
  // 某一邊需要變大：先放大那一邊
  const grow = { w: Math.max(want.w, winSize.w), h: Math.max(want.h, winSize.h) };
  if (!same(grow, winSize)) { winSize = grow; placeIsland(); }
  const shapeGrow = { w: Math.max(r.w, shapeRect.w), h: Math.max(r.h, shapeRect.h) };
  if (!same(shapeGrow, shapeRect)) { shapeRect = shapeGrow; applyShape(); }
  // 縮小：等收合動畫（0.5 秒）跑完；同一個目標已經在等就不要重設
  if (same(pending, want)) return;
  clearTimeout(shrinkTimer);
  pending = want;
  shrinkTimer = setTimeout(() => { pending = null; winSize = want; shapeRect = { w: r.w, h: r.h }; placeIsland(); }, 600);
}

// ---------- 置頂工作列外觀 ----------
// 視窗平常只有工作列那麼高；開面板時往下加高，並用 setShape 把可點擊範圍限制在「工作列＋面板」，
// 面板左右的透明區域不會擋住底下的視窗。
const BAR_H = { standard: 44, compact: 34 };
const barMode = () => store.get().ui.style !== 'island';
const barHeight = () => BAR_H[store.get().ui.barSize] || BAR_H.standard;
let barPanel = null;      // 面板範圍（視窗內座標），null = 沒開
let barPanelTimer = null;

// 工作列的位置：有預留空間時以 Windows 回報的為準，否則貼齊主螢幕頂端
function barRect() {
  const h = barHeight();
  if (appbar.rect) {
    const r = screen.screenToDipRect(null, appbar.rect);
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h };
  }
  const b = screen.getPrimaryDisplay().bounds;
  return { x: b.x, y: b.y, w: b.width, h };
}
function placeBar() {
  const { x, y, w, h } = barRect();
  const p = barPanel;
  const height = p ? Math.ceil(p.y + p.h) + 2 : h;
  island.setBounds({ x, y, width: w, height });
  if (process.platform !== 'win32') return;
  const shape = [{ x: 0, y: 0, width: w, height: h }];
  if (p) shape.push({ x: Math.floor(p.x), y: h, width: Math.ceil(p.w), height: height - h });
  try { island.setShape(shape); } catch { /* ignore */ }
}
// 要不要預留空間：手動隱藏工作列時把空間還給桌面；全螢幕程式只是暫時蓋過去，空間保留，避免視窗跟著跳動
function updateReserve() {
  const ui = store.get().ui;
  const on = barMode() && ui.barReserve !== false && !userHidden;
  appbar.set(on ? Math.round(barHeight() * screen.getPrimaryDisplay().scaleFactor) : 0);
}
ipcMain.on('bar:panel', (_e, r) => {
  if (!barMode() || !island || island.isDestroyed()) return;
  clearTimeout(barPanelTimer);
  if (r && r.w > 0 && r.h > 0) { barPanel = { x: +r.x, y: +r.y, w: +r.w, h: +r.h }; placeBar(); }
  else barPanelTimer = setTimeout(() => { barPanel = null; placeIsland(); }, 220); // 等收起動畫播完
});
appbar.on('log', mlog);
appbar.on('rect', (r) => {
  mlog(`工作列預留空間 ${JSON.stringify(r)}`);
  placeIsland();
  setTimeout(() => {
    const d = screen.getPrimaryDisplay();
    mlog(`螢幕 ${JSON.stringify(d.bounds)} 可用範圍 ${JSON.stringify(d.workArea)} 縮放 ${d.scaleFactor}`);
  }, 1500);
});

function createIsland() {
  clearTimeout(barPanelTimer); barPanel = null;
  clearTimeout(shrinkTimer); pending = null;
  island = new BrowserWindow({
    width: winSize.w, height: winSize.h, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false,
    hasShadow: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  placeIsland();
  island.setAlwaysOnTop(true, 'screen-saver');
  hovering = false;
  island.setIgnoreMouseEvents(false); // 視窗只蓋住島，不需要點擊穿透
  island.loadFile(path.join(__dirname, 'src', barMode() ? 'bar.html' : 'island.html'));
  island.once('ready-to-show', () => applyVisibility());
  const win = island;
  win.on('closed', () => { if (island === win) island = null; });
  // 介面程序意外結束時自動重建，不讓靈動島消失
  win.webContents.on('render-process-gone', () => {
    setTimeout(() => { if (island === win) recreateIsland('介面程序結束'); }, 1000);
  });
}

// ---------- 滑鼠：由主程式每 50ms 讀游標位置判斷是否在島上 ----------
// 不依賴 setIgnoreMouseEvents 的 forward 轉送事件：視窗隱藏/重新顯示、全螢幕切換或介面重建後，
// Windows 上轉送有時會停掉，靈動島就會一直「穿透」、按鈕按不到。
let hoverRect = { w: 180, h: 38, bottom: false };
let hovering = false, ignoring = null, hoverTick = 0;
function cursorInside() {
  const b = island.getBounds();
  const p = screen.getCursorScreenPoint();
  if (barMode()) {
    const x = p.x - b.x, y = p.y - b.y, h = barHeight(), r = barPanel;
    if (x < 0 || x >= b.width || y < 0) return false;
    return y < h || !!(r && x >= r.x && x < r.x + r.w && y < r.y + r.h);
  }
  const x = b.x + (b.width - hoverRect.w) / 2;
  const y = hoverRect.bottom ? b.y + b.height - MY - hoverRect.h : b.y + MY;
  const pad = 2;
  return p.x >= x - pad && p.x <= x + hoverRect.w + pad && p.y >= y - pad && p.y <= y + hoverRect.h + pad;
}
function pollHover() {
  if (!island || island.isDestroyed() || !island.isVisible()) {
    if (hovering) { hovering = false; send('hover', false); }
    return;
  }
  const inside = cursorInside();
  const force = ++hoverTick % 20 === 0;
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
  // 只在剛移上去時拉一次，不重複呼叫（反覆調整視窗層級可能干擾點擊）
}
setInterval(pollHover, 50);

// ---------- 點擊遺失偵測與自動修復 ----------
// fullscreen.ps1 每 50ms 讀左鍵狀態。游標在島上按下左鍵，介面卻沒收到 pointerdown，
// 就表示點擊被吃掉了：記錄當下狀態，並重建靈動島視窗（不論是被擋住還是視窗本身壞掉都能恢復）。
let lastPointer = 0, lastHeal = 0;
ipcMain.on('island:pointer', () => { lastPointer = Date.now(); });
fullscreen.on('click', (c) => {
  if (!island || island.isDestroyed() || !island.isVisible() || !hovering) return;
  const t = Date.now();
  setTimeout(() => {
    if (lastPointer >= t - 600) return; // 介面有收到，正常
    const b = island.getBounds();
    mlog(`點擊遺失：游標下是 ${c.underName || '?'}（${c.underClass}，pid ${c.under}${c.under === process.pid ? '＝靈動島' : ''}）` +
      ` 視窗=${JSON.stringify(b)} 島=${JSON.stringify(hoverRect)} 置頂=${island.isAlwaysOnTop()} 全螢幕=${fsActive}`);
    if (Date.now() - lastHeal > 10000) { lastHeal = Date.now(); recreateIsland('點擊遺失'); }
  }, 500);
});

function recreateIsland(reason) {
  mlog('重建靈動島視窗：' + reason);
  const old = island;
  island = null;
  if (old && !old.isDestroyed()) old.destroy();
  createIsland();
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 900, height: 660, minWidth: 760, minHeight: 520, title: '靈動島設定', autoHideMenuBar: true, backgroundColor: '#0e0e10',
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
  if (show && !island.isVisible()) { placeIsland(); island.showInactive(); raise(); }
  if (!show && island.isVisible()) island.hide();
  send('suppress', !show);
}

// 切換外觀：兩種外觀是不同的頁面，重建視窗
function applyStyle() {
  recreateIsland(barMode() ? '切換成置頂工作列' : '切換成靈動島');
  updateReserve();
  buildTray();
}
function setStyle(style) {
  const s = store.get();
  if (s.ui.style === style) return;
  s.ui.style = style;
  store.save(s);
  applyStyle();
}

function toggleIsland() {
  if (!island) return;
  userHidden = island.isVisible();
  applyVisibility();
  updateReserve();
  buildTray();
}

function buildTray() {
  const s = store.get();
  const menu = Menu.buildFromTemplate([
    { label: (userHidden ? '顯示' : '隱藏') + (barMode() ? '工作列' : '靈動島'), click: toggleIsland },
    { label: '外觀', submenu: [
      { label: '置頂工作列', type: 'radio', checked: barMode(), click: () => setStyle('bar') },
      { label: '靈動島', type: 'radio', checked: !barMode(), click: () => setStyle('island') }
    ] },
    { label: '設定…', click: openSettings },
    { type: 'separator' },
    { label: '立即更新天氣', click: refreshWeather },
    { label: '立即檢查信件', click: () => mail.poll() },
    { label: '立即更新 Claude 用量', click: refreshClaude },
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
let artTries = 0, artRetryAt = 0, artBusy = false; // 備援封面的嘗試次數與下次重試時間
const thumbCache = new Map(); // 記住每首歌/每個直播的封面，切回來時立刻顯示
const art = require('./lib/art');

function remember(key, url, sys) {
  if (!key || !url) return;
  thumbCache.delete(key);
  thumbCache.set(key, { url, sys });
  if (thumbCache.size > 60) thumbCache.delete(thumbCache.keys().next().value);
}

// YouTube（瀏覽器）播放時：系統常常不給封面，而且一般影片也會被當成歌曲去找歌詞。
// 這種沒有專輯的媒體，到 YouTube 找出是哪支影片，拿縮圖，並用影片分類判斷是不是音樂。
const youtube = require('./lib/youtube');
const ytInfo = new Map(); // key → lookup 結果（null = 找不到）
function ytCandidate(st, src) {
  return st.has && st.title && !st.album && !src.site && src.kind !== 'live' && st.durationMs > 0;
}
function ytLookup(st) {
  const key = `${st.title}|${st.artist}`;
  if (ytInfo.has(key)) return Promise.resolve(ytInfo.get(key));
  return Promise.race([
    youtube.lookup(st),
    new Promise((r) => setTimeout(() => r(undefined), 12000))
  ]).then((res) => {
    if (res === undefined) mlog('youtube lookup timeout');
    else if (res) mlog(`youtube ${res.videoId} category=${res.category} thumb=${!!res.thumb}`);
    return res || null;
  }, (e) => { mlog('youtube lookup failed: ' + e.message); return null; }).then((res) => {
    ytInfo.set(key, res); // 失敗也記下來，避免每 0.5 秒重查
    if (ytInfo.size > 100) ytInfo.delete(ytInfo.keys().next().value);
    return res;
  });
}

async function onMediaState(st) {
  if (st.type !== 'state') return;
  const key = st.has ? `${st.title}|${st.artist}` : '';
  const src = st.has ? art.detect(st) : { site: null, kind: 'music' };
  const yt = ytCandidate(st, src);
  const ytRes = yt ? ytInfo.get(key) : undefined;
  // 判定為一般 YouTube 影片 → 當成影片（不顯示歌詞區）
  if (ytRes && ytRes.asVideo) src.kind = 'video';
  const live = st.has && src.kind === 'live';
  const video = st.has && src.kind === 'video';
  if (key !== lyricsKey) {
    lyricsKey = key; keySince = Date.now(); artTries = 0; artRetryAt = 0;
    const cached = thumbCache.get(key); thumb = cached ? cached.url : null; sysThumb = cached ? cached.sys : false;
    snapshot.lyrics = null;
    send('lyrics', { key, status: !key ? 'none' : (live || video) ? 'skip' : 'loading', lines: [] });
    if (key && st.title && !live && !video) {
      const [res, info] = await Promise.all([lyrics.find(st), yt && ytInfo.get(key) === undefined ? ytLookup(st) : Promise.resolve(ytInfo.get(key))]);
      if (lyricsKey !== key) return;
      // 沒專輯、找不到歌詞，而且 YouTube 分類不是「音樂」（或查不到這支影片）→ 這是一般影片，
      // 改用影片版面，不顯示「找不到這首歌的歌詞」。有找到歌詞的話照樣顯示。
      const asVideo = yt && res.status === 'none' && !(info && info.isMusic === true);
      const lyr = asVideo ? { key, status: 'skip', lines: [] } : { key, ...res };
      snapshot.lyrics = lyr;
      send('lyrics', lyr);
      if (asVideo) ytInfo.set(key, { ...(info || {}), asVideo: true });
      if (info && info.thumb && !sysThumb) { thumb = info.thumb; remember(key, thumb, false); }
      return onMediaState(st); // 用新的分類與封面重送一次畫面
    } else if (key) {
      snapshot.lyrics = { key, status: 'skip', lines: [] };
      if (yt && ytInfo.get(key) === undefined) {
        ytLookup(st).then((info) => {
          if (lyricsKey === key && info && info.thumb && !sysThumb) { thumb = info.thumb; remember(key, thumb, false); send('media', { ...snapshot.media, thumb }); }
        });
      }
    }
  }
  // Twitch：不用系統給的直播預覽圖，改用主播頭像
  // Twitch 不用系統給的直播預覽圖（改用頭像）；但「猜測是 Twitch」卻查不到頭像時，就用系統的圖
  const useSys = src.site !== 'twitch' || (src.guess && artTries >= 1 && !artBusy && !thumb);
  if (st.thumb && useSys) { thumb = st.thumb; sysThumb = true; remember(key, thumb, true); }
  const wait = src.site === 'twitch' ? 0 : 2500;
  // 找不到時 30 秒後再試（網路暫時失敗、Twitch 查詢逾時等），每首歌/每個直播最多試 4 次
  // 還在查 YouTube、已拿到 YouTube 縮圖、或確定不是音樂 → 不去 iTunes 找（避免找到不相干的專輯封面）
  const yi = ytInfo.get(key);
  const skipArt = yt && (!ytInfo.has(key) || (yi && (yi.thumb || yi.asVideo)));
  if (key && !thumb && !skipArt && Date.now() - keySince >= wait && !artBusy && artTries < 4 && Date.now() >= artRetryAt) {
    artBusy = true; artTries++;
    art.fallback(st).then((url) => {
      artBusy = false;
      if (lyricsKey !== key) return;
      if (url && !sysThumb) { thumb = url; remember(key, url, false); send('media', { ...snapshot.media, thumb }); }
      else if (!url) artRetryAt = Date.now() + 30000;
    }, () => { artBusy = false; artRetryAt = Date.now() + 30000; });
  }
  const ytNow = yt ? ytInfo.get(key) : null;
  snapshot.media = { ...st, thumb: thumb || null, key, live, video, site: src.site, youtube: !!(ytNow && ytNow.videoId), wide: !!(thumb && !sysThumb && ytNow && thumb === ytNow.thumb) };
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

// ---------- Claude 用量 ----------
// claude.ai 登入用獨立的瀏覽器分頁（cookie 存在 %APPDATA%\DynamicIsland\Partitions\claude），只拿來讀用量。
let claudeSes = null;
function claudeSession() {
  if (claudeSes) return claudeSes;
  claudeSes = session.fromPartition('persist:claude');
  // 用一般 Chrome 的 User-Agent：帶 Electron 字樣時，Google 登入和 Cloudflare 可能會擋
  claudeSes.setUserAgent(claudeSes.getUserAgent().replace(/\s(Electron|DynamicIsland|dynamic-island)\/\S+/g, ''));
  return claudeSes;
}
const claudeFetch = (url, opts) => claudeSession().fetch(url, { ...opts, credentials: 'include' });

let claudeAlerted = '', claudeSeen = false; // 這個 5 小時區間已經通知過的門檻，避免重複跳出
async function refreshClaude() {
  const cfg = store.get().claude;
  if (!cfg.enabled) { snapshot.claude = null; send('claude', null); return snapshot.claude; }
  try { snapshot.claude = await claude.fetchUsage(cfg.source, claudeFetch); }
  catch (e) {
    mlog('claude usage: ' + e.message);
    // 網路暫時失敗時保留上一次的數字，只標記錯誤
    const prev = snapshot.claude && !snapshot.claude.error ? snapshot.claude : null;
    snapshot.claude = e.code === 'auth' || !prev ? { error: e.message, code: e.code || 'net' } : { ...prev, stale: e.message };
  }
  send('claude', snapshot.claude);
  checkClaudeAlert(cfg);
  return snapshot.claude;
}

function checkClaudeAlert(cfg) {
  const u = snapshot.claude;
  if (!cfg.alert || !u || u.error || u.stale || !u.five) return;
  const f = u.five;
  const level = f.pct >= 100 ? 100 : f.pct >= cfg.alertPct ? cfg.alertPct : 0;
  // 啟動後第一次讀到時已超過門檻：記下來但不通知（避免每次開機都跳）
  const first = !claudeSeen;
  claudeSeen = true;
  if (!level) return;
  const key = `${Math.round((f.resetsAt || 0) / 600000)}|${level}`; // 重置時間每次讀可能差幾秒，以 10 分鐘為單位比較
  if (claudeAlerted === key) return;
  claudeAlerted = key;
  if (first && level < 100) return;
  send('alert', { type: 'claude', pct: f.pct, resetsAt: f.resetsAt, limit: level >= 100 });
}

let claudeLoginWin = null;
function openClaudeLogin() {
  if (claudeLoginWin && !claudeLoginWin.isDestroyed()) { claudeLoginWin.show(); claudeLoginWin.focus(); return; }
  const w = new BrowserWindow({
    width: 480, height: 720, title: '登入 claude.ai', autoHideMenuBar: true, backgroundColor: '#ffffff',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { session: claudeSession(), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  claudeLoginWin = w;
  w.webContents.setWindowOpenHandler(({ url }) => {
    // Google 登入等彈出視窗留在同一個分頁裡開；其他連結交給系統瀏覽器
    if (/^https:\/\/(accounts\.google\.com|claude\.ai|[^/]*\.claude\.ai|appleid\.apple\.com)\//.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { session: claudeSession() } } };
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 登入完成會跳到 /new 或 /chats 等頁面：讀一次用量，成功就自動關閉視窗
  w.webContents.on('did-navigate', async (_e, url) => {
    if (!/^https:\/\/claude\.ai\/(new|chats?|recents|project)/.test(url)) return;
    const u = await refreshClaude();
    if (u && !u.error && !w.isDestroyed()) w.close();
  });
  w.on('closed', () => {
    if (claudeLoginWin === w) claudeLoginWin = null;
    refreshClaude().then((u) => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('claude', u); });
  });
  w.loadURL(claude.WEB + '/login');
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

  refreshClaude();
  if (claudeTimer) clearInterval(claudeTimer);
  claudeTimer = setInterval(refreshClaude, Math.max(2, s.claude.intervalMin || 5) * 60 * 1000);

  send('config', publicConfig());
  updateReserve();
  placeIsland();
  applyAutoStart();
}

function publicConfig() {
  const s = store.get();
  return {
    ...s,
    barHeight: barHeight(),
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
ipcMain.on('island:rect', (_e, r) => {
  if (!(r && r.w > 0 && r.h > 0)) return;
  hoverRect = { w: +r.w, h: +r.h, bottom: !!r.bottom };
  fitWindow(hoverRect);
});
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
  const wasBar = barMode();
  store.save({ ...incoming, mail: { ...incoming.mail, accounts }, stats: cur.stats });
  if (barMode() !== wasBar) applyStyle();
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

ipcMain.handle('claude:test', () => refreshClaude());
ipcMain.on('claude:login', openClaudeLogin);
ipcMain.handle('claude:logout', async () => {
  await claudeSession().clearStorageData();
  return refreshClaude();
});
ipcMain.on('claude:open', () => shell.openExternal(claude.WEB + '/settings/usage'));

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
  const onDisplay = () => { updateReserve(); placeIsland(); };
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, onDisplay);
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

app.on('will-quit', () => { globalShortcut.unregisterAll(); media.stop(); mail.stop(); fullscreen.stop(); battery.stop(); appbar.stop(); });
