// 設定檔：存在 %APPDATA%/DynamicIsland/settings.json
// 信箱密碼用 Electron safeStorage（Windows DPAPI）加密，只有這台電腦的這個使用者能解開。
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const defaults = {
  // style：bar = 置頂工作列、island = 靈動島。barSize：standard | compact。barReserve：預留空間，最大化視窗不會被蓋住
  ui: { style: 'bar', barSize: 'standard', barReserve: true, position: 'top', topOffset: 6, hideOnFullscreen: true, autoStart: false, showLyricsInPill: true },
  music: { enabled: true, sourceFilter: '', lyricsOffsetMs: 0 },
  mail: { enabled: true, intervalMin: 2, accounts: [] },
  weather: { enabled: true, mode: 'auto', city: '', lat: null, lon: null, label: '' },
  reminders: {
    activeStart: '09:00',
    activeEnd: '22:00',
    sound: true,
    water: { enabled: true, intervalMin: 60, goal: 8 },
    sit: { enabled: true, intervalMin: 50, idleResetMin: 5 }
  },
  battery: { enabled: true, pill: 'low', lowAlert: true, lowPct: 15 },
  claude: { enabled: true, source: 'auto', intervalMin: 5, alert: true, alertPct: 80, pill: 'high' },
  stats: { date: '', cups: 0 }
};

let data = null;
const file = () => path.join(app.getPath('userData'), 'settings.json');

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function merge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObj(over)) return out;
  for (const k of Object.keys(over)) {
    out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

function load() {
  try { data = merge(defaults, JSON.parse(fs.readFileSync(file(), 'utf8'))); }
  catch { data = merge(defaults, {}); }
  return data;
}
function get() { return data || load(); }
function save(next) {
  data = merge(defaults, next);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

function encrypt(plain) {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(plain).toString('base64');
  return 'b64:' + Buffer.from(plain, 'utf8').toString('base64');
}
function decrypt(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('b64:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  } catch { /* ignore */ }
  return '';
}

module.exports = { get, save, load, encrypt, decrypt, defaults };
