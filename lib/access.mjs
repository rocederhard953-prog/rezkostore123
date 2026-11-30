import { createHmac, timingSafeEqual } from 'node:crypto';

export function openAccess(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS required_channels (
      slot TEXT PRIMARY KEY,
      chat TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      url TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS known_channels (chat TEXT PRIMARY KEY, title TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS panels (chat INTEGER PRIMARY KEY, message INTEGER NOT NULL, art TEXT);
    CREATE TABLE IF NOT EXISTS bot_users (id INTEGER PRIMARY KEY);
    INSERT OR IGNORE INTO bot_users SELECT chat FROM panels WHERE chat > 0;
  `);
  const list = db.prepare("SELECT * FROM required_channels ORDER BY slot <> 'main', title, slot");
  const save = db.prepare(`
    INSERT INTO required_channels VALUES (?, ?, ?, ?)
    ON CONFLICT(slot) DO UPDATE SET chat = excluded.chat, title = excluded.title, url = excluded.url
  `);
  const remove = db.prepare("DELETE FROM required_channels WHERE slot = ? AND slot <> 'main'");
  const updateLink = db.prepare('UPDATE required_channels SET url = ? WHERE slot = ?');
  const remember = db.prepare('INSERT INTO known_channels VALUES (?, ?) ON CONFLICT(chat) DO UPDATE SET title = excluded.title');
  const known = db.prepare('SELECT * FROM known_channels ORDER BY rowid DESC LIMIT 7');
  const panel = db.prepare('SELECT message, art FROM panels WHERE chat = ?');
  const panelSave = db.prepare('INSERT INTO panels VALUES (?, ?, ?) ON CONFLICT(chat) DO UPDATE SET message = excluded.message, art = excluded.art');
  const recordUser = db.prepare('INSERT OR IGNORE INTO bot_users VALUES (?)');
  const countUsers = db.prepare('SELECT COUNT(*) AS total FROM bot_users WHERE CAST(id AS TEXT) NOT IN (SELECT value FROM json_each(?))');
  return {
    list: () => list.all(),
    save: (slot, channel) => save.run(slot, channel.chat, channel.title, channel.url),
    remove: slot => remove.run(slot),
    updateLink: (slot, url) => updateLink.run(url, slot),
    remember: (id, title) => remember.run(String(id), title),
    known: () => known.all(),
    recordUser: id => recordUser.run(id),
    countUsers: adminIds => countUsers.get(JSON.stringify([...adminIds])).total,
    panel: chat => panel.get(chat),
    panelSave: (chat, message, art) => panelSave.run(chat, message, art ?? null)
  };
}

export function inviteUrl(input, username) {
  const value = input.trim();
  if (value === '-' && username) return 'https://t.me/' + username;
  const url = URL.parse(value);
  if (url?.origin !== 'https://t.me' || url.username || url.password || url.search || url.hash) {
    throw new Error('Пришлите ссылку вида https://t.me/имя_канала или https://t.me/+код.');
  }
  if (/^\/(?:\+|joinchat\/)[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) return url.href;
  if (username && url.pathname.replace(/\/$/, '').toLowerCase() === '/' + username.toLowerCase()) {
    return 'https://t.me/' + username;
  }
  throw new Error('Публичная ссылка должна вести на указанный канал. Для приватного канала используйте ссылку-приглашение.');
}

export function chatReference(input) {
  const value = input.trim();
  if (/^-100[1-9]\d+$/.test(value) && Number.isSafeInteger(Number(value))) return value;
  const username = /^(?:@|https:\/\/t\.me\/)([a-zA-Z][a-zA-Z0-9_]{3,31})\/?$/.exec(value)?.[1];
  if (username) return '@' + username;
  throw new Error('Укажите @username или числовой ID канала (-100…). Для приватного канала можно выбрать его из списка или переслать публикацию.');
}

export function isMember(info) {
  return ['creator', 'administrator', 'member'].includes(info.status) ||
    (info.status === 'restricted' && info.is_member === true);
}

export async function checkAccess(access, api, userId) {
  const channels = access.list();
  if (!channels.some(channel => channel.slot === 'main')) {
    return { status: 'setup', missing: [] };
  }
  const checks = await Promise.all(channels.map(async channel => {
    try {
      const membership = await api('getChatMember', { chat_id: channel.chat, user_id: userId });
      return { channel, joined: isMember(membership) };
    } catch {
      return { channel, joined: false, error: true };
    }
  }));
  if (JSON.stringify(channels) !== JSON.stringify(access.list())) {
    return { status: 'retry', missing: [] };
  }
  if (checks.some(check => check.error)) return { status: 'unavailable', missing: [] };
  const missing = checks.filter(check => !check.joined).map(({ channel }) => ({ title: channel.title, url: channel.url }));
  return { status: missing.length ? 'subscribe' : 'allowed', missing };
}

export function validateInitData(token, input, now = Math.floor(Date.now() / 1000)) {
  if (typeof input !== 'string' || !input || input.length > 12_000) return null;
  const params = new URLSearchParams(input);
  if (new Set(params.keys()).size !== params.size) return null;
  const hash = params.get('hash');
  if (!hash || !/^[a-f\d]{64}$/i.test(hash)) return null;
  params.delete('hash');
  params.sort();
  const data = [...params].map(([key, value]) => key + '=' + value).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const signature = createHmac('sha256', secret).update(data).digest();
  if (!timingSafeEqual(signature, Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDate) || authDate > now + 60 || now - authDate > 3600) return null;
  try {
    const { id } = JSON.parse(params.get('user'));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}
