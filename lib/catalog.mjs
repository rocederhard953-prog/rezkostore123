import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openAudience } from './audience.mjs';
import { openAccess } from './access.mjs';
import { featuredProducts, productGallery } from './products.mjs';
import { openJournal } from './journal.mjs';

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

function withGallery(item) {
  const gallery = productGallery.get(item.id) ?? [[item.platform, 'Иллюстрация плагина']];
  return { ...item, gallery };
}

export function openCatalog(path) {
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
  const seed = db.prepare('INSERT OR IGNORE INTO lots (id, platform, title, price, url, description) VALUES (?, ?, ?, ?, ?, ?)');
  for (const product of featuredProducts) {
    seed.run(product.id, 'funpay', product.title, product.price, '', product.description);
  }
  const fields = 'id, platform, title, price, url, description';
  const order = " ORDER BY CASE id WHEN 'funpay-cardinal-hosting' THEN 0 WHEN 'autosmm-4' THEN 1 WHEN 'autosteam-rent' THEN 2 ELSE 3 END, rowid DESC";
  const visible = db.prepare('SELECT ' + fields + ' FROM lots WHERE visible = 1' + order);
  const all = db.prepare('SELECT ' + fields + ', visible FROM lots' + order);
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
    access: openAccess(db),
    audience: openAudience(db),
    journal: openJournal(db),
    all: () => all.all(),
    list: () => visible.all().map(withGallery),
    get: id => {
      const item = find.get(id);
      return item && withGallery(item);
    },
    save: ({ id, platform, title, price, url, description }) => {
      write.run(id, platform, title, price, url, description);
    },
    link: (id, url) => changeLink.run(funpayUrl(url), id).changes > 0,
    show: (id, enabled) => changeVisibility.run(enabled ? 1 : 0, id).changes > 0,
    close: () => db.close()
  };
}
