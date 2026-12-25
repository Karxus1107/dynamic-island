// 向 Windows 登記「應用程式工作列」（AppBar），在主螢幕頂端預留一條空間，最大化的視窗就不會被置頂工作列蓋住。
// 真正的登記在 media/appbar.ps1 裡做；stdin 關閉時它會取消登記，所以主程式不管怎麼結束，空間都會還給桌面。
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');

class AppBar extends EventEmitter {
  constructor() { super(); this.ps = null; this.height = 0; this.rect = null; this.retry = null; }

  // height：實體像素。0 = 不預留
  set(height) {
    if (process.platform !== 'win32' || height === this.height) return;
    this.height = height;
    if (!height) { this.stop(); return; }
    if (this.ps) this.ps.stdin.write(height + '\n'); else this.spawn();
  }

  spawn() {
    clearTimeout(this.retry);
    const script = path.join(__dirname, '..', 'media', 'appbar.ps1').replace('app.asar', 'app.asar.unpacked');
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Height', String(this.height)], { windowsHide: true });
    this.ps = ps;
    let buf = '';
    ps.stdin.on('error', () => { /* 子程序已結束 */ });
    ps.on('error', (e) => this.emit('log', 'appbar: ' + e.message));
    ps.stderr.on('data', (d) => this.emit('log', 'appbar: ' + String(d).trim().slice(0, 300)));
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (this.ps !== ps) continue; // 已經停用的舊程序
        try { this.rect = JSON.parse(line); this.emit('rect', this.rect); } catch { /* ignore */ }
      }
    });
    ps.on('exit', (code) => {
      if (this.ps !== ps) return; // 正常停用
      this.ps = null; this.rect = null;
      this.emit('log', `appbar 結束 code=${code}，10 秒後重試`);
      this.retry = setTimeout(() => { if (this.height && !this.ps) this.spawn(); }, 10000);
    });
  }

  stop() {
    clearTimeout(this.retry);
    const ps = this.ps;
    this.ps = null; this.rect = null; this.height = 0;
    if (ps) ps.stdin.end(); // 不能直接 kill：要讓它先取消登記
  }
}

module.exports = new AppBar();
