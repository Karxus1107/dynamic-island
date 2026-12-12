// 無線裝置電量（從 BatteryTray 移植）：Logitech PRO 2 LIGHTSPEED、Sony INZONE Buds、Sony DualSense。
// 每個裝置各自輪詢（INZONE 兩耳都在盒內時會逾時，不拖慢其他裝置），有變化時發出 'update'，
// 電量低於門檻時發出 'alert'。
const { EventEmitter } = require('events');

const POLL_MS = 2000;
const ASLEEP = 'asleep'; // 接收器在但裝置沒回應（滑鼠休眠/關機）

let HID = null;
function hid() {
  if (!HID) HID = require('node-hid');
  return HID;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arr = (b) => (b ? Array.from(b) : []);

async function withDevice(info, fn) {
  const h = await hid().HIDAsync.open(info.path);
  try { return await fn(h); }
  finally { try { await h.close(); } catch { /* ignore */ } }
}

// ---------- Logitech PRO 2 LIGHTSPEED（HID++ 2.0, Unified Battery 0x1004）----------
async function readLogitech() {
  const d = (await hid().devicesAsync(0x46d, 0xc543)).find((x) => x.usagePage === 0xff00 && x.usage === 2);
  if (!d) return null;
  return withDevice(d, async (h) => {
    async function req(featIdx, fn, ...params) {
      const pkt = [0x11, 1, featIdx, (fn << 4) | 0x0a, ...params];
      await h.write([...pkt, ...new Array(20 - pkt.length).fill(0)]);
      for (let i = 0; i < 20; i++) { // G HUB 也在講 HID++，用 software id 0x0A 過濾自己的回覆
        const r = arr(await h.read(300));
        if (!r.length) return null;
        if (r[1] === 1 && r[2] === 0xff) return null; // 錯誤（滑鼠睡眠/關機）
        if (r[1] === 1 && r[2] === featIdx && r[3] === pkt[3]) return r;
      }
      return null;
    }
    let r = await req(0, 0, 0x10, 0x04); // IRoot.getFeature(0x1004)
    if (!r || !r[4]) return ASLEEP; // 接收器分不出關機和休眠，都當休眠
    r = await req(r[4], 1); // get_status
    return r ? { pct: r[4], charging: r[6] === 1 || r[6] === 2, detail: `${r[4]}%` } : ASLEEP;
  });
}

// ---------- Sony INZONE Buds WF-G700N（USB 發射器 vendor HID 0xFF04）----------
function parseInzone(r) {
  // 回應：02 12 04 ff 0f 00 96 c3 14 04 10 <tid 2B> <stA pctA stB pctB stCase pctCase> <sum>
  if (r.length < 20 || r[1] !== 0x12 || r[2] !== 0x04 || r[9] !== 0x04) return null;
  let sum = 0; for (let i = 6; i < 19; i++) sum += r[i];
  if ((sum & 0xff) !== r[19]) return null;
  const [left, right, cse] = [r[14], r[16], r[18]].map((p) => (p === 0xff ? null : p)); // A = 左、B = 右
  const buds = [left, right].filter((p) => p !== null);
  if (!buds.length) return null;
  const f = (p) => (p === null ? '--' : `${p}%`);
  return { pct: Math.min(...buds), charging: false, detail: `左 ${f(left)} / 右 ${f(right)} / 充電盒 ${f(cse)}`, parts: { left, right, case: cse } };
}

async function readInzone() {
  const d = (await hid().devicesAsync(0x54c, 0xec2)).find((x) => x.usagePage === 0xff04);
  if (!d) return null;
  return withDevice(d, async (h) => {
    const body = [0x96, 0xc3, 0x41, 0x04, 0x01, 0x02, 0x00]; // PC→耳機, battery GET, tid=2
    const pkt = [0x02, 12, 0x01, 0x00, 0xfc, 8, ...body, body.reduce((a, b) => a + b, 0) & 0xff];
    await h.write([...pkt, ...new Array(64 - pkt.length).fill(0)]);
    const end = Date.now() + 2000; // 兩耳都在盒內時發射器不回應 → 逾時當離線
    while (Date.now() < end) {
      const r = arr(await h.read(500));
      const res = r.length && parseInzone(r);
      if (res) return res;
    }
    return null;
  });
}

// ---------- Sony DualSense（USB 或藍牙）----------
function parseDualsense(r) {
  let b;
  if (r[0] === 0x31 && r.length >= 55) b = r[54]; // 藍牙完整報告
  else if (r[0] === 0x01 && r.length >= 54) b = r[53]; // USB
  else return null;
  const pct = Math.min((b & 0x0f) * 10 + 5, 100), status = b >> 4; // 只有 0~10 級，+5 取區間中值
  return { pct, charging: status === 1 || status === 2, approx: true,
    detail: `約 ${pct}%` + (status === 1 ? '（充電中）' : status === 2 ? '（已充飽）' : '') };
}

async function readDualsense() {
  const d = (await hid().devicesAsync(0x54c, 0x0ce6))[0];
  if (!d) return null;
  return withDevice(d, async (h) => {
    for (let i = 0; i < 30; i++) {
      const r = arr(await h.read(200));
      const res = r.length && parseDualsense(r);
      if (res) return res;
      if (r[0] === 0x01 && i === 0) await h.getFeatureReport(0x05, 41); // 藍牙簡易模式 → 讀校正資料切到 0x31 完整報告
    }
    return null;
  });
}

// kind 決定圖示：mouse / headset / gamepad
const DEVICES = [
  { id: 'logitech', name: 'PRO 2 LIGHTSPEED', kind: 'mouse', read: readLogitech },
  { id: 'inzone', name: 'INZONE Buds', kind: 'headset', read: readInzone },
  { id: 'dualsense', name: 'DualSense', kind: 'gamepad', read: readDualsense }
];

class Battery extends EventEmitter {
  constructor() {
    super();
    this.results = {}; // id -> 狀態，未連線就沒有
    this.cfg = { enabled: true, lowAlert: true, lowPct: 15 };
    this.running = false;
    this.gen = 0;
    this.warned = {}; // 已經發過低電量通知的裝置，充電或回升後才會再提醒
    this.last = '';
  }

  start(cfg) {
    this.cfg = { ...this.cfg, ...cfg };
    if (!this.cfg.enabled) { this.stop(); return; }
    if (this.running) return;
    try { hid(); } catch (e) { console.error('node-hid 載入失敗', e); return; }
    this.running = true;
    const gen = ++this.gen;
    for (const dev of DEVICES) this.loop(dev, gen);
  }

  stop() {
    this.running = false;
    this.gen++;
    this.results = {};
    this.warned = {};
    this.publish();
  }

  async loop(dev, gen) {
    while (this.running && gen === this.gen) {
      let res;
      try { res = await dev.read(); } catch { res = null; } // 裝置被拔或斷線
      if (gen !== this.gen) return;
      if (res === ASLEEP) { // 保留最後讀值
        const last = this.results[dev.id];
        const pct = last ? last.pct : null;
        res = { pct, charging: false, asleep: true, detail: '休眠中' + (pct != null ? `（最後讀值 ${pct}%）` : '') };
      }
      if (res) this.results[dev.id] = { id: dev.id, name: dev.name, kind: dev.kind, asleep: false, approx: false, ...res };
      else delete this.results[dev.id];
      this.checkLow(dev.id);
      this.publish();
      await sleep(POLL_MS);
    }
  }

  checkLow(id) {
    const d = this.results[id];
    const lim = this.cfg.lowPct;
    if (!d || d.pct == null) return;
    if (d.charging || d.pct > lim + 5) { delete this.warned[id]; return; }
    if (d.asleep || d.pct > lim || this.warned[id]) return;
    this.warned[id] = true;
    if (this.cfg.lowAlert) this.emit('alert', { type: 'battery', id, name: d.name, kind: d.kind, pct: d.pct, approx: d.approx, detail: d.detail });
  }

  list() {
    return DEVICES.map((d) => this.results[d.id]).filter(Boolean);
  }

  publish() {
    const list = this.list();
    const sig = JSON.stringify(list);
    if (sig === this.last) return;
    this.last = sig;
    this.emit('update', list);
  }
}

module.exports = new Battery();
module.exports.parseInzone = parseInzone;
module.exports.parseDualsense = parseDualsense;
