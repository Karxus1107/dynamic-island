// 偵測全螢幕遊戲/程式：狀態改變時發出 'change' (true/false, exe)
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');

class Fullscreen extends EventEmitter {
  constructor() { super(); this.under = null; this.ps = null; this.stopped = true; this.active = false; }

  start() {
    if (process.platform !== 'win32' || !this.stopped) return;
    this.stopped = false;
    this.spawn();
  }

  spawn() {
    if (this.stopped) return;
    const script = path.join(__dirname, '..', 'media', 'fullscreen.ps1').replace('app.asar', 'app.asar.unpacked');
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
    this.ps = ps;
    let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^﻿/, '').trim();
        buf = buf.slice(i + 1);
        try {
          const o = JSON.parse(line);
          if (o.click) { this.emit('click', o); continue; }
          if ('under' in o) { this.under = o; this.emit('under', o); continue; }
          this.active = !!o.fullscreen;
          this.emit('change', this.active, o.exe || '');
        } catch { /* ignore */ }
      }
    });
    ps.on('exit', () => {
      if (this.ps === ps) this.ps = null;
      if (this.active) { this.active = false; this.emit('change', false, ''); }
      if (!this.stopped) setTimeout(() => this.spawn(), 5000);
    });
  }

  stop() {
    this.stopped = true;
    if (this.ps) { try { this.ps.kill(); } catch { /* ignore */ } this.ps = null; }
    if (this.active) { this.active = false; this.emit('change', false, ''); }
  }
}

module.exports = new Fullscreen();
