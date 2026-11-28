import { setTimeout as pause } from 'node:timers/promises';

export function openAudience(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS subscribers (id INTEGER PRIMARY KEY, active INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, owner INTEGER NOT NULL, body TEXT NOT NULL, reported INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS deliveries (
      campaign TEXT NOT NULL, recipient INTEGER NOT NULL, status INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (campaign, recipient)
    );
    CREATE INDEX IF NOT EXISTS deliveries_pending ON deliveries(status, campaign, recipient);
  `);
  const preference = db.prepare('INSERT INTO subscribers VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET active = excluded.active');
  const count = db.prepare('SELECT COUNT(*) AS total FROM subscribers WHERE active = 1');
  const add = db.prepare('INSERT OR IGNORE INTO campaigns (id, owner, body) VALUES (?, ?, ?)');
  const enqueue = db.prepare('INSERT INTO deliveries (campaign, recipient) SELECT ?, id FROM subscribers WHERE active = 1');
  const pending = db.prepare(`
    SELECT d.campaign, d.recipient, c.body, s.active
    FROM deliveries d JOIN campaigns c ON c.id = d.campaign JOIN subscribers s ON s.id = d.recipient
    WHERE d.status = 0 ORDER BY d.campaign, d.recipient LIMIT 1
  `);
  const complete = db.prepare('UPDATE deliveries SET status = ? WHERE campaign = ? AND recipient = ?');
  const report = db.prepare(`
    SELECT c.id, c.owner, COUNT(CASE WHEN d.status = 1 THEN 1 END) AS sent,
      COUNT(CASE WHEN d.status = 2 THEN 1 END) AS skipped
    FROM campaigns c LEFT JOIN deliveries d ON d.campaign = c.id
    WHERE c.reported = 0 AND NOT EXISTS (SELECT 1 FROM deliveries p WHERE p.campaign = c.id AND p.status = 0)
    GROUP BY c.id, c.owner LIMIT 1
  `);
  const markReported = db.prepare('UPDATE campaigns SET reported = 1 WHERE id = ?');
  return {
    subscribe: (id, active) => preference.run(id, active ? 1 : 0),
    count: () => count.get().total,
    start(id, owner, body) {
      db.exec('BEGIN');
      try {
        if (add.run(id, owner, body).changes) enqueue.run(id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    next: () => pending.get(),
    complete: (item, delivered) => complete.run(delivered ? 1 : 2, item.campaign, item.recipient),
    report: () => report.get(),
    reported: id => markReported.run(id)
  };
}

export function deliverBroadcast(api, chat, body) {
  return api('sendMessage', {
    chat_id: chat,
    text: body,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: '🔕 Отписаться от рассылки', style: 'primary', callback_data: 'unsubscribe' }]] }
  });
}

export async function runBroadcasts({ api, audience, signal }) {
  const wait = ms => pause(ms, undefined, { signal }).catch(() => {});
  while (!signal.aborted) {
    let delay = 750;
    try {
      const report = audience.report();
      if (report) {
        try {
          await api('sendMessage', { chat_id: report.owner,
            text: 'Рассылка завершена. Доставлено: ' + report.sent + '. Пропущено: ' + report.skipped + '.' });
        } catch (error) {
          if (![400, 403].includes(error.status)) throw error;
        }
        audience.reported(report.id);
      }
      const item = audience.next();
      if (item) {
        let delivered = false;
        try {
          if (item.active) {
            await deliverBroadcast(api, item.recipient, item.body);
            delivered = true;
          }
        } catch (error) {
          if (![400, 403].includes(error.status)) throw error;
          if (error.status === 403) audience.subscribe(item.recipient, false);
        }
        audience.complete(item, delivered);
        delay = 100;
      }
    } catch (error) {
      if (!signal.aborted) console.error(error.message);
      delay = (error.retryAfter ?? 3) * 1000;
    }
    await wait(delay);
  }
}
