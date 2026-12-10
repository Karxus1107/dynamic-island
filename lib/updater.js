// 自動更新：從 GitHub Releases 下載新版（背景下載完成後，靈動島會詢問要不要重新啟動套用）
const { app } = require('electron');

let autoUpdater = null;
let notify = () => {};
let manual = false;
let downloaded = null;

function start(onAlert) {
  notify = onAlert;
  if (!app.isPackaged) return; // 開發模式（npm start）不檢查
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => { if (manual) notify({ type: 'update', title: `發現新版 v${i.version}`, text: '正在背景下載…' }); });
  autoUpdater.on('update-not-available', () => { if (manual) notify({ type: 'update', title: '已經是最新版', text: `目前版本 v${app.getVersion()}` }); manual = false; });
  autoUpdater.on('update-downloaded', (i) => {
    downloaded = i.version;
    notify({ type: 'update', ready: true, title: `新版 v${i.version} 已下載`, text: '重新啟動就會套用；不理它的話，下次關閉程式時也會自動更新。' });
    manual = false;
  });
  autoUpdater.on('error', (e) => { if (manual) notify({ type: 'update', title: '檢查更新失敗', text: String(e && e.message || e).slice(0, 120) }); manual = false; });
  setTimeout(() => check(false), 10 * 1000);
  setInterval(() => check(false), 30 * 60 * 1000); // 每 30 分鐘檢查一次
}

function check(isManual) {
  if (!autoUpdater) {
    if (isManual) notify({ type: 'update', title: '無法檢查更新', text: '開發模式（npm start）不支援自動更新' });
    return;
  }
  if (downloaded) { notify({ type: 'update', ready: true, title: `新版 v${downloaded} 已下載`, text: '重新啟動就會套用。' }); return; }
  manual = isManual;
  autoUpdater.checkForUpdates().catch(() => {});
}

function install() { if (autoUpdater && downloaded) autoUpdater.quitAndInstall(true, true); }

module.exports = { start, check, install };
