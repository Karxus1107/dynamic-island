// 喝水與久坐提醒。久坐計時會在電腦閒置超過 N 分鐘或鎖定螢幕時自動歸零（代表你起身了）。
const { EventEmitter } = require('events');
const { powerMonitor } = require('electron');

const MIN = 60 * 1000;

function inActiveHours(cfg, d = new Date()) {
  const toMin = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const now = d.getHours() * 60 + d.getMinutes();
  const a = toMin(cfg.activeStart), b = toMin(cfg.activeEnd);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

class Reminders extends EventEmitter {
  constructor() {
    super();
    this.cfg = null; this.timer = null;
    this.nextWater = 0; this.sitStart = Date.now(); this.sitAlerted = false;
    this.stats = { date: '', cups: 0 };
    this.onStats = null;
  }

  start(cfg, stats, onStats) {
    this.cfg = cfg;
    this.onStats = onStats;
    this.stats = { ...stats };
    this.rollDate();
    this.nextWater = Date.now() + cfg.water.intervalMin * MIN;
    this.sitStart = Date.now(); this.sitAlerted = false;
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), 15 * 1000);
      powerMonitor.on('lock-screen', () => this.resetSit());
      powerMonitor.on('suspend', () => this.resetSit());
      powerMonitor.on('resume', () => this.resetSit());
    }
    this.emitStatus();
  }

  rollDate() {
    const today = new Date().toLocaleDateString('sv');
    if (this.stats.date !== today) { this.stats = { date: today, cups: 0 }; this.onStats && this.onStats(this.stats); }
  }

  resetSit() { this.sitStart = Date.now(); this.sitAlerted = false; this.emit('dismiss', 'sit'); this.emitStatus(); }

  tick() {
    const c = this.cfg; if (!c) return;
    this.rollDate();
    const now = Date.now();
    const active = inActiveHours(c);

    const idleSec = powerMonitor.getSystemIdleTime();
    if (idleSec >= c.sit.idleResetMin * 60) { if (now - this.sitStart > MIN) this.resetSit(); }

    if (c.water.enabled && active && now >= this.nextWater) {
      this.nextWater = now + c.water.intervalMin * MIN;
      this.emit('alert', { type: 'water', cups: this.stats.cups, goal: c.water.goal });
    }
    if (!active) this.nextWater = Math.max(this.nextWater, now + MIN);

    if (c.sit.enabled && active && !this.sitAlerted && now - this.sitStart >= c.sit.intervalMin * MIN) {
      this.sitAlerted = true;
      this.emit('alert', { type: 'sit', minutes: Math.round((now - this.sitStart) / MIN) });
    }
    this.emitStatus();
  }

  action(type, act) {
    const now = Date.now();
    if (type === 'water') {
      if (act === 'done') { this.stats.cups++; this.onStats && this.onStats(this.stats); this.nextWater = now + this.cfg.water.intervalMin * MIN; }
      if (act === 'snooze') this.nextWater = now + 10 * MIN;
      if (act === 'undo' && this.stats.cups > 0) { this.stats.cups--; this.onStats && this.onStats(this.stats); }
    }
    if (type === 'sit') {
      if (act === 'done') this.resetSit();
      if (act === 'snooze') { this.sitAlerted = false; this.sitStart = now - (this.cfg.sit.intervalMin - 10) * MIN; }
    }
    this.emitStatus();
  }

  emitStatus() {
    const c = this.cfg; if (!c) return;
    const now = Date.now();
    this.emit('status', {
      water: { enabled: c.water.enabled, cups: this.stats.cups, goal: c.water.goal, nextMin: Math.max(0, Math.ceil((this.nextWater - now) / MIN)) },
      sit: { enabled: c.sit.enabled, sittingMin: Math.floor((now - this.sitStart) / MIN), intervalMin: c.sit.intervalMin },
      active: inActiveHours(c)
    });
  }
}

module.exports = new Reminders();
