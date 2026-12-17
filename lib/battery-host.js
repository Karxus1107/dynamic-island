// 主程式端：啟動 battery-worker 子程序，轉發事件；子程序掛掉時自動重啟。
const { utilityProcess } = require('electron');
const { EventEmitter } = require('events');
const path = require('path');

class BatteryHost extends EventEmitter {
  constructor() { super(); this.child = null; this.cfg = null; this.wanted = false; this.restarts = 0; this.log = () => {}; }

  spawn() {
    const script = path.join(__dirname, 'battery-worker.js');
    const child = utilityProcess.fork(script, [], { serviceName: 'DynamicIsland Battery' });
    this.child = child;
    child.on('message', (m) => {
      if (m.t === 'update') this.emit('update', m.list);
      if (m.t === 'alert') this.emit('alert', m.a);
    });
    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      if (!this.wanted) return;
      this.restarts++;
      this.log(`電量子程序結束（code ${code}），${this.restarts <= 20 ? '5 秒後重啟' : '重啟太多次，停止'}`);
      if (this.restarts <= 20) setTimeout(() => { if (this.wanted && !this.child) { this.spawn(); this.child.postMessage({ t: 'start', cfg: this.cfg }); } }, 5000);
    });
    return child;
  }

  start(cfg) {
    this.cfg = cfg;
    this.wanted = !!(cfg && cfg.enabled !== false);
    if (!this.wanted) { this.stop(); return; }
    if (!this.child) this.spawn();
    this.child.postMessage({ t: 'start', cfg });
  }

  stop() {
    this.wanted = false;
    if (this.child) { const c = this.child; this.child = null; try { c.postMessage({ t: 'stop' }); } catch { /* ignore */ } setTimeout(() => { try { c.kill(); } catch { /* ignore */ } }, 500); }
    this.emit('update', []);
  }
}

module.exports = new BatteryHost();
