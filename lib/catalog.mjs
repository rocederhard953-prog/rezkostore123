import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openAudience } from './audience.mjs';
import { openAccess } from './access.mjs';
import { featuredProducts, productGallery } from './products.mjs';
import { openJournal } from './journal.mjs';
import { openLoader } from './loader.mjs';

export const platforms = { funpay: 'FunPay', playerok: 'Playerok' };
export const validId = id => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
const retiredProduct = 'funpay-cardinal-hosting';

export function funpayUrl(value) {
  const input = value?.trim() ?? '';
  let id = input;
  if (!/^[1-9]\d*$/.test(input)) {
    const url = URL.parse(/^(?:www\.)?funpay\.com\//i.test(input) ? 'https://' + input : input);
    const path = url && /^\/(?:[a-z]{2}\/)?lots\/(offer|offerEdit)\/?$/.exec(url.pathname);
    if (path && ['https:', 'http:'].includes(url.protocol) && ['funpay.com', 'www.funpay.com'].includes(url.hostname) &&
        !url.port && !url.username && !url.password) {
      const ids = url.searchParams.getAll(path[1] === 'offerEdit' ? 'offer' : 'id');
      id = ids.length === 1 ? ids[0] : '';
    }
  }
  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error('Отправьте адрес конкретного лота FunPay, ссылку на его редактирование или номер лота. Пример: https://funpay.com/lots/offer?id=123456');
  }
  return 'https://funpay.com/lots/offer?id=' + id;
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
  db.exec('CREATE TABLE IF NOT EXISTS store_migrations (id TEXT PRIMARY KEY)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const migration = db.prepare('INSERT OR IGNORE INTO store_migrations VALUES (?)');
    if (migration.run('featured-cards-1.0').changes) {
      const copy = db.prepare('UPDATE lots SET title=?,description=? WHERE id=?');
      for (const product of featuredProducts) copy.run(product.title, product.description, product.id);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const fields = 'id, platform, title, price, url, description';
  const order = " ORDER BY CASE id WHEN 'autosmm-4' THEN 0 WHEN 'autosteam-rent' THEN 1 ELSE 2 END, rowid DESC";
  const visible = db.prepare('SELECT ' + fields + ' FROM lots WHERE visible = 1 AND id <> ?' + order);
  const all = db.prepare('SELECT ' + fields + ', visible FROM lots WHERE id <> ?' + order);
  const find = db.prepare('SELECT ' + fields + ' FROM lots WHERE id = ? AND visible = 1 AND id <> ?');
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
    loader: openLoader(db),
    all: () => all.all(retiredProduct),
    list: () => visible.all(retiredProduct).map(withGallery),
    get: id => {
      const item = find.get(id, retiredProduct);
      return item && withGallery(item);
    },
    save: ({ id, platform, title, price, url, description }) => {
      if (id === retiredProduct) throw new Error('Этот товар снят с витрины.');
      write.run(id, platform, title, price, url, description);
    },
    link: (id, url) => id !== retiredProduct && changeLink.run(funpayUrl(url), id).changes > 0,
    show: (id, enabled) => id !== retiredProduct && changeVisibility.run(enabled ? 1 : 0, id).changes > 0,
    close: () => db.close()
  };
}
