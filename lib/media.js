// 啟動 PowerShell 背景程式讀取 SMTC 播放資訊，並轉送播放控制指令。
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');
const fs = require('fs');

// 診斷記錄：%APPDATA%\DynamicIsland\media.log
let lastLogged = '';
function log(msg) {
  try {
    if (msg === lastLogged) return;
    lastLogged = msg;
    const { app } = require('electron');
    const f = path.join(app.getPath('userData'), 'media.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.unlinkSync(f);
    fs.appendFileSync(f, `[${new Date().toISOString()}] ${msg}\n`);
  } catch { /* ignore */ }
}

class Media extends EventEmitter {
  constructor() { super(); this.ps = null; this.stopped = true; this.filter = ''; }

  scriptPath() {
    return path.join(__dirname, '..', 'media', 'smtc.ps1').replace('app.asar', 'app.asar.unpacked');
  }

  start(filter = '') {
    if (process.platform !== 'win32') { console.warn('[media] SMTC 只支援 Windows'); return; }
    this.filter = filter;
    this.stopped = false;
    this.spawn();
  }

  spawn() {
    if (this.stopped) return;
    const ps = spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath()],
      { windowsHide: true, env: { ...process.env, DI_SOURCE_FILTER: this.filter } });
    this.ps = ps;
    let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^﻿/, '').trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.type !== 'state' || obj.error) log(line.slice(0, 300));
          else if (obj.has) log(`playing source=${obj.app} status=${obj.status} posModel=${obj.posModel}`);
          this.emit('state', obj);
        } catch { log('bad line: ' + line.slice(0, 200)); }
      }
    });
    log('spawn ' + this.scriptPath());
    ps.on('error', (e) => log('spawn error: ' + e.message));
    ps.stderr.on('data', (d) => { console.warn('[media]', String(d).trim()); log('stderr: ' + String(d).trim().slice(0, 500)); });
    ps.on('exit', (code) => {
      log('exit code ' + code);
      if (this.ps === ps) this.ps = null;
      if (!this.stopped) setTimeout(() => this.spawn(), 3000);
    });
  }

  command(c, arg) {
    if (this.ps && this.ps.stdin.writable) this.ps.stdin.write(JSON.stringify({ c, arg }) + '\n');
  }

  stop() {
    this.stopped = true;
    if (this.ps) { try { this.ps.kill(); } catch { /* ignore */ } this.ps = null; }
  }

  restart(filter) { this.stop(); this.start(filter); }
}

module.exports = new Media();
