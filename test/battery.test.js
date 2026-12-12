const assert = require('assert');
const b = require('../lib/battery');
const hex = (h) => Array.from(Buffer.from(h, 'hex'));
assert.strictEqual(b.parseInzone(hex('021204ff0f0096c3140410020000640063ff3982')).pct, 99);
assert.ok(b.parseInzone(hex('021204ff0f0096c3140410010000ff0064ff6145')).detail.startsWith('左 -- / 右 100%'));
assert.strictEqual(b.parseInzone(hex('021204ff0f0096c3140410010000ff0064ff6146')), null);
const usb = [0x01, ...new Array(63).fill(0)]; usb[53] = 0x1a;
assert.deepStrictEqual(b.parseDualsense(usb), { pct: 100, charging: true, approx: true, detail: '約 100%（充電中）' });
const bt = [0x31, ...new Array(77).fill(0)]; bt[54] = 0x03;
assert.strictEqual(b.parseDualsense(bt).pct, 35);
// low alert logic
const alerts = []; b.on('alert', (a) => alerts.push(a));
b.cfg = { enabled: true, lowAlert: true, lowPct: 15 };
const set = (pct, charging = false) => { b.results.x = { id: 'x', name: 'X', kind: 'mouse', pct, charging, asleep: false }; b.checkLow('x'); };
set(50); set(15); set(12); set(10); assert.strictEqual(alerts.length, 1);
set(10, true); set(14); assert.strictEqual(alerts.length, 2);
set(18); set(14); assert.strictEqual(alerts.length, 2); // 18 沒超過門檻+5，不重新提醒
set(25); set(14); assert.strictEqual(alerts.length, 3);
console.log('hid loads:', typeof require('node-hid').devicesAsync);
console.log('selftest ok');
