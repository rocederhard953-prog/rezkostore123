import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openAudience } from './audience.mjs';

export const platforms = { funpay: 'FunPay', playerok: 'Playerok' };
export const validId = id => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);

export function funpayUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Вставьте полную HTTPS-ссылку на лот FunPay.');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'funpay.com' ||
      url.port || url.username || url.password ||
      !/^\/(?:[a-z]{2}\/)?lots\/offer\/?$/.test(url.pathname) ||
      url.searchParams.getAll('id').length !== 1 ||
      !/^[1-9]\d*$/.test(url.searchParams.get('id') ?? '')) {
    throw new Error('Скопируйте ссылку со страницы продажи лота: https://funpay.com/lots/offer?id=123456');
  }
  return 'https://funpay.com/lots/offer?id=' + url.searchParams.get('id');
}

export function parseLot(input) {
  const [id, platform, title, price, url, description, ...extra] = input.split('|').map(value => value.trim());
  if (extra.length || !validId(id ?? '') || !Object.hasOwn(platforms, platform) ||
      !title || title.length > 70 || !price || price.length > 30 ||
      !description || description.length > 420) {
    throw new Error('Формат: /lot код | funpay или playerok | название | цена | ссылка | описание\nКод — до 40 латинских букв, цифр и дефисов. Название — до 70 символов, цена — до 30, описание — до 420.');
  }
  return { id, platform, title, price, url: funpayUrl(url), description };
}

const examples = [
  ['funpay-notify', 'funpay', 'Уведомления о заказах', '490 ₽', 'Собирает уведомления о новых заказах FunPay в одном месте.'],
  ['playerok-stats', 'playerok', 'Статистика продаж', '690 ₽', 'Сводка по продажам Playerok за выбранный период.'],
  ['funpay-templates', 'funpay', 'Шаблоны ответов', '390 ₽', 'Помогает быстро отвечать на частые вопросы покупателей.'],
  ['playerok-export', 'playerok', 'Экспорт заказов', '590 ₽', 'Выгружает историю заказов Playerok в таблицу.']
].map(([id, platform, title, price, description]) => ({ id, platform, title, price, description, url: null }));

export function openCatalog(path, demo = false) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS lots (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL CHECK(platform IN ('funpay', 'playerok')),
      title TEXT NOT NULL,
      price TEXT NOT NULL,
      url TEXT NOT NULL,
      description TEXT NOT NULL,
      visible INTEGER NOT NULL DEFAULT 1
    )
  `);
  const fields = 'id, platform, title, price, url, description';
  const visible = db.prepare('SELECT ' + fields + ' FROM lots WHERE visible = 1 ORDER BY rowid DESC');
  const all = db.prepare('SELECT ' + fields + ', visible FROM lots ORDER BY rowid DESC');
  const find = db.prepare('SELECT ' + fields + ' FROM lots WHERE id = ? AND visible = 1');
  const write = db.prepare(`
    INSERT INTO lots (id, platform, title, price, url, description)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET platform = excluded.platform,
      title = excluded.title, price = excluded.price, url = excluded.url,
      description = excluded.description
  `);
  const changeLink = db.prepare('UPDATE lots SET url = ? WHERE id = ?');
  const changeVisibility = db.prepare('UPDATE lots SET visible = ? WHERE id = ?');
  return {
    audience: openAudience(db),
    all: () => all.all(),
    list: () => demo ? examples : visible.all(),
    get: id => find.get(id),
    save: ({ id, platform, title, price, url, description }) => {
      write.run(id, platform, title, price, url, description);
    },
    link: (id, url) => changeLink.run(funpayUrl(url), id).changes > 0,
    show: (id, enabled) => changeVisibility.run(enabled ? 1 : 0, id).changes > 0,
    close: () => db.close()
  };
}
