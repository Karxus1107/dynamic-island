const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => ipcRenderer.on(ch, (_e, d) => cb(d));

contextBridge.exposeInMainWorld('island', {
  getState: () => ipcRenderer.invoke('state:get'),
  setRect: (r) => ipcRenderer.send('island:rect', r),
  setBarPanel: (r) => ipcRenderer.send('bar:panel', r),
  pointer: () => ipcRenderer.send('island:pointer'),
  onHover: on('hover'),
  media: (c, arg) => ipcRenderer.send('media:cmd', c, arg),
  openMail: (id) => ipcRenderer.send('mail:open', id),
  reminder: (type, act) => ipcRenderer.send('reminder:action', type, act),
  openSettings: () => ipcRenderer.send('settings:open'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onMedia: on('media'),
  onLyrics: on('lyrics'),
  onWeather: on('weather'),
  onMail: on('mail'),
  onReminders: on('reminders'),
  onBattery: on('battery'),
  onClaude: on('claude'),
  openClaude: () => ipcRenderer.send('claude:open'),
  onAlert: on('alert'),
  onAlertDismiss: on('alert-dismiss'),
  onConfig: on('config'),
  onSuppress: on('suppress')
});

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (s) => ipcRenderer.invoke('settings:save', s),
  testMail: (a) => ipcRenderer.invoke('mail:test', a),
  testCity: (c) => ipcRenderer.invoke('weather:test', c),
  testClaude: () => ipcRenderer.invoke('claude:test'),
  loginClaude: () => ipcRenderer.send('claude:login'),
  logoutClaude: () => ipcRenderer.invoke('claude:logout'),
  onClaude: on('claude'),
  open: (url) => ipcRenderer.send('open-external', url)
});
