// 信箱：用 IMAP + 應用程式密碼定時檢查 Gmail / Yahoo 收件匣（唯讀，不會改變已讀狀態）。
const { ImapFlow } = require('imapflow');
const { EventEmitter } = require('events');

const PROVIDERS = {
  gmail: { host: 'imap.gmail.com', port: 993, web: 'https://mail.google.com/mail/u/0/#inbox', name: 'Gmail' },
  yahoo: { host: 'imap.mail.yahoo.com', port: 993, web: 'https://mail.yahoo.com/', name: 'Yahoo' },
  custom: { host: '', port: 993, web: '', name: 'IMAP' }
};

function serverOf(acc) {
  const p = PROVIDERS[acc.provider] || PROVIDERS.custom;
  return { host: acc.host || p.host, port: Number(acc.port) || p.port };
}

async function checkOnce(acc, password, sinceUid) {
  const { host, port } = serverOf(acc);
  const client = new ImapFlow({
    host, port, secure: true, logger: false,
    auth: { user: acc.email, pass: password },
    socketTimeout: 30000
  });
  client.on('error', () => { /* 避免未處理的錯誤讓程式崩潰 */ });
  await client.connect();
  try {
    const st = await client.status('INBOX', { unseen: true, uidNext: true });
    const fresh = [];
    if (sinceUid && st.uidNext > sinceUid) {
      await client.mailboxOpen('INBOX', { readOnly: true });
      const msgs = await client.fetchAll(`${sinceUid}:*`, { envelope: true, flags: true }, { uid: true });
      for (const m of msgs) {
        if (m.uid < sinceUid || (m.flags && m.flags.has('\\Seen'))) continue;
        const f = (m.envelope.from && m.envelope.from[0]) || {};
        fresh.push({ uid: m.uid, from: f.name || f.address || '未知寄件者', subject: m.envelope.subject || '（無主旨）' });
      }
    }
    return { unseen: st.unseen || 0, uidNext: st.uidNext, fresh };
  } finally {
    try { await client.logout(); } catch { client.close(); }
  }
}

class MailWatcher extends EventEmitter {
  constructor() { super(); this.timer = null; this.state = {}; this.accounts = []; this.getPassword = null; }

  start(cfg, getPassword) {
    this.stop();
    this.getPassword = getPassword;
    this.accounts = cfg.enabled ? cfg.accounts.filter((a) => a.email) : [];
    const keep = {};
    for (const a of this.accounts) keep[a.id] = this.state[a.id] || { id: a.id, email: a.email, provider: a.provider, unseen: 0, newCount: 0, uidNext: 0, error: null };
    this.state = keep;
    this.emitUpdate();
    if (!this.accounts.length) return;
    this.poll();
    this.timer = setInterval(() => this.poll(), Math.max(1, cfg.intervalMin) * 60 * 1000);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async poll() {
    await Promise.all(this.accounts.map(async (acc) => {
      const s = this.state[acc.id];
      if (!s) return;
      const pw = this.getPassword(acc);
      if (!pw) { s.error = '尚未設定應用程式密碼'; return; }
      try {
        const r = await checkOnce(acc, pw, s.uidNext);
        s.unseen = r.unseen; s.error = null;
        const first = !s.uidNext;
        s.uidNext = r.uidNext;
        if (!first && r.fresh.length) {
          s.newCount = (s.newCount || 0) + r.fresh.length;
          const p = PROVIDERS[acc.provider] || PROVIDERS.custom;
          this.emit('new', { id: acc.id, email: acc.email, provider: p.name, messages: r.fresh });
        }
      } catch (e) {
        s.error = e.authenticationFailed || /auth/i.test(e.message) ? '登入失敗，請檢查應用程式密碼' : (e.message || '連線失敗');
      }
    }));
    this.emitUpdate();
  }

  emitUpdate() { this.emit('update', Object.values(this.state).map(({ uidNext, ...rest }) => rest)); }

  // 「新信」= 程式啟動後才收到、而且還沒點開信箱的信；點開信箱後歸零
  clearNew(id) {
    if (this.state[id]) { this.state[id].newCount = 0; this.emitUpdate(); }
  }

  webUrl(id) {
    const acc = this.accounts.find((a) => a.id === id);
    return acc ? (PROVIDERS[acc.provider] || PROVIDERS.custom).web : '';
  }
}

async function testAccount(acc, password) {
  const r = await checkOnce(acc, password, 0);
  return { ok: true, unseen: r.unseen };
}

module.exports = { watcher: new MailWatcher(), testAccount, PROVIDERS };
