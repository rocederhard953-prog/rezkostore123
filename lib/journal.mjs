import { setTimeout as pause } from 'node:timers/promises';

const retention = 30 * 24 * 60 * 60;
const deletionLimit = 48 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);
export const journalNotice = 'Бот удаляет входящие сообщения из чата. Сообщения покупателей сохраняются в журнале на 30 дней. Журнал доступен администратору.';
const attachments = ['photo', 'video', 'video_note', 'animation', 'audio', 'voice', 'document', 'sticker',
  'contact', 'location', 'venue', 'poll', 'dice', 'story', 'paid_media'];

export function openJournal(db) {
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS buyer_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat INTEGER NOT NULL, message INTEGER NOT NULL,
      sent INTEGER NOT NULL, body TEXT NOT NULL, details TEXT NOT NULL,
      deletion TEXT NOT NULL DEFAULT 'pending', next_attempt INTEGER NOT NULL,
      UNIQUE (chat, message)
    );
    CREATE INDEX IF NOT EXISTS buyer_messages_retry ON buyer_messages(deletion, next_attempt);
    CREATE INDEX IF NOT EXISTS buyer_messages_age ON buyer_messages(sent);
    CREATE TABLE IF NOT EXISTS chat_cleanup (
      id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, message INTEGER NOT NULL,
      sent INTEGER NOT NULL, next_attempt INTEGER NOT NULL, UNIQUE (chat, message)
    );
    CREATE INDEX IF NOT EXISTS chat_cleanup_retry ON chat_cleanup(next_attempt);
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO buyer_messages (chat, message, sent, body, details, next_attempt) VALUES (?, ?, ?, ?, ?, ?)');
  const forget = db.prepare('DELETE FROM buyer_messages WHERE sent < ?');
  const get = db.prepare('SELECT * FROM buyer_messages WHERE id = ?');
  const page = db.prepare('SELECT id, chat, sent, body, details, deletion FROM buyer_messages ORDER BY id DESC LIMIT ? OFFSET ?');
  const pending = db.prepare(`
    SELECT id, chat, message, sent, next_attempt, 1 AS archived
    FROM buyer_messages WHERE deletion = 'pending' AND next_attempt <= ?
    UNION ALL
    SELECT id, chat, message, sent, next_attempt, 0 AS archived
    FROM chat_cleanup WHERE next_attempt <= ?
    ORDER BY next_attempt, archived, id LIMIT 1
  `);
  const mark = db.prepare('UPDATE buyer_messages SET deletion = ?, next_attempt = ? WHERE id = ?');
  const queue = db.prepare('INSERT OR IGNORE INTO chat_cleanup (chat, message, sent, next_attempt) VALUES (?, ?, ?, ?)');
  const retry = db.prepare('UPDATE chat_cleanup SET next_attempt = ? WHERE id = ?');
  const done = db.prepare('DELETE FROM chat_cleanup WHERE id = ?');
  const purge = () => forget.run(nowSeconds() - retention);
  purge();

  return {
    capture(message) {
      if (!Number.isSafeInteger(message.message_id) || message.message_id < 1) return false;
      const body = message.text ?? message.caption ?? '';
      const details = {};
      for (const name of attachments) {
        const value = message[name];
        if (!value) continue;
        const source = Array.isArray(value) ? value.at(-1) : value;
        details[name] = source?.file_id ? { file_id: source.file_id, file_name: source.file_name } : value;
      }
      if (!body && !Object.keys(details).length) return false;
      const now = nowSeconds();
      const sent = Number.isSafeInteger(message.date) && message.date > 0 ? message.date : now;
      if (sent < now - retention) return false;
      insert.run(message.chat.id, message.message_id, sent, body, JSON.stringify(details),
        details.dice ? Math.max(now, sent + 24 * 60 * 60 + 1) : now);
      return true;
    },
    removeMessage(chat, message, date, dice = false) {
      if (!Number.isSafeInteger(message) || message < 1) return;
      const now = nowSeconds();
      const sent = Number.isSafeInteger(date) && date > 0 ? date : now;
      queue.run(chat, message, sent, dice ? Math.max(now, sent + 24 * 60 * 60 + 1) : now);
    },
    get: id => get.get(id),
    page: (limit, offset) => page.all(limit, offset),
    next() {
      const now = nowSeconds();
      return pending.get(now, now);
    },
    mark(record, status, delay = 0) {
      const next = nowSeconds() + delay;
      if (record.archived) mark.run(status, next, record.id);
      else if (status === 'pending') retry.run(next, record.id);
      else done.run(record.id);
    },
    purge
  };
}

export async function runJournalCleanup({ api, journal, signal }) {
  while (!signal.aborted) {
    const record = journal.next();
    if (record) {
      if (nowSeconds() - record.sent >= deletionLimit) {
        journal.mark(record, 'unavailable');
      } else {
        try {
          await api('deleteMessage', { chat_id: record.chat, message_id: record.message });
          journal.mark(record, 'deleted');
        } catch (error) {
          if (signal.aborted) break;
          if (error.status === 400 && error.description?.includes('message to delete not found')) {
            journal.mark(record, 'deleted');
          } else if ([400, 403].includes(error.status)) {
            journal.mark(record, 'unavailable');
          } else {
            journal.mark(record, 'pending', error.retryAfter ?? 15);
          }
        }
      }
    }
    await pause(record ? 80 : 500, undefined, { signal }).catch(() => {});
  }
}
