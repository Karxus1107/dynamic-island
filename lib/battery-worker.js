// 在獨立的子程序裡讀取 HID 電量。node-hid 是原生模組，長時間反覆開關裝置偶爾會讓程序直接崩潰（不會丟出 JS 錯誤），
// 放在子程序裡，就算崩潰也只會重啟這個子程序，靈動島本身不會被關掉。
const battery = require('./battery');
const port = process.parentPort;
battery.on('update', (list) => port.postMessage({ t: 'update', list }));
battery.on('alert', (a) => port.postMessage({ t: 'alert', a }));
port.on('message', (e) => {
  const m = e.data || {};
  if (m.t === 'start') battery.start(m.cfg);
  if (m.t === 'stop') battery.stop();
});
