import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { botHandler, createTelegramApi } from '../lib/bot.mjs';
import { openCatalog } from '../lib/catalog.mjs';
import { deliverBroadcast } from '../lib/audience.mjs';
import { createPanel } from '../lib/panel.mjs';
import { createPurchase } from '../lib/purchase.mjs';

const user = id => ({ id, is_bot: false });
const incoming = (id, fields) => ({ chat: { id, type: 'private' }, message_id: 8, date: 1, from: user(id), ...fields });
const channel = { chat: '-1001', title: 'Канал', url: 'https://t.me/rezko_news' };
const panelKeyboard = payload => payload instanceof FormData ? JSON.parse(payload.get('reply_markup')) : payload.reply_markup;
const panelCaption = payload => payload instanceof FormData
  ? payload.get('caption') ?? JSON.parse(payload.get('media')).caption
  : payload.caption ?? payload.media?.caption ?? payload.text;

test('only an admin publishes the buyer loader and the replacement survives restart', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'rezko-')), 'store.sqlite');
  let catalog = openCatalog(path);
  try {
    catalog.access.save('main', channel);
    const bundled = catalog.loader.current();
    const version = '9.9.9';
    const newFile = Buffer.from(Buffer.from(bundled.content).toString('utf8').replace(/^VERSION\s*=.*$/m, 'VERSION = "' + version + '"'));
    const calls = [];
    let downloaded = newFile;
    const api = async (method, payload) => {
      calls.push([method, payload]);
      if (method === 'getChatMember') return { status: 'member' };
      if (method === 'sendPhoto') return { message_id: 12 };
    };
    api.downloadFile = async () => downloaded;
    const make = () => botHandler({ api, catalog, webappUrl: 'https://rezko.example/', adminIds: new Set(['7']), botUserId: 99 });
    let bot = make();
    const click = (id, data) => bot({ callback_query: { id: 'test', from: user(id), data, message: incoming(id, { message_id: 12 }) } });
    const file = id => bot({ message: incoming(id, { document: { file_name: 'loader.py', file_id: 'test', file_size: newFile.length } }) });
    await click(8, 'admin:loader');
    await file(8);
    assert.equal(catalog.loader.current().version, bundled.version);
    await click(7, 'admin:loader');
    downloaded = Buffer.from('VERSION = "9.9.9"');
    await file(7);
    assert.equal(catalog.loader.current().version, bundled.version);
    downloaded = newFile;
    await file(7);
    const confirmation = calls.flatMap(([, p]) => panelKeyboard(p)?.inline_keyboard?.flat() ?? [])
      .find(button => button.callback_data?.startsWith('admin:loader-publish:'));
    assert(confirmation);
    assert.equal(catalog.loader.current().version, bundled.version);
    await click(7, confirmation.callback_data);
    catalog.close();
    catalog = openCatalog(path);
    bot = make();
    assert.equal(catalog.loader.current().version, version);
    await click(8, 'download-loader');
    const sent = calls.filter(([method]) => method === 'sendDocument').at(-1)[1];
    assert.deepEqual(Buffer.from(await sent.get('document').arrayBuffer()), newFile);
    assert.equal(sent.get('document').name, 'rezko_loader.py');
  } finally {
    catalog.close();
    unlinkSync(path);
    rmdirSync(dirname(path));
  }
});

test('first start joins announcements and later starts respect opt-out', async () => {
  const catalog = openCatalog(':memory:');
  try {
    const api = async method => method === 'sendPhoto' ? { message_id: 12 } : { status: 'member' };
    catalog.access.save('main', channel);
    const bot = botHandler({ api, catalog, webappUrl: 'https://rezko.example/', adminIds: new Set(), botUserId: 99 });
    const send = (id, text) => bot({ message: incoming(id, { text }) });
    await send(8, '/menu');
    assert.equal(catalog.audience.count(), 0);
    await send(8, '/start');
    await send(8, '/start');
    assert.equal(catalog.audience.count(), 1);
    await send(8, '/stop');
    await send(8, '/start');
    assert.equal(catalog.audience.count(), 0);
    const body = await deliverBroadcast(async (_, payload) => payload, 8, 'Новость');
    assert.equal(body.reply_markup, undefined);
  } finally { catalog.close(); }
});

test('migration updates the standard card without changing its link, price, or visibility', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'rezko-migration-')), 'store.sqlite');
  const before = new DatabaseSync(path);
  before.exec('CREATE TABLE lots (id TEXT PRIMARY KEY,platform TEXT,title TEXT,price TEXT,url TEXT,description TEXT,visible INTEGER)');
  before.prepare('INSERT INTO lots VALUES (?,?,?,?,?,?,?)')
    .run('autosmm-4', 'funpay', 'Old', '450 ₽', 'https://funpay.com/lots/offer?id=123', 'Old description', 0);
  before.close();
  const catalog = openCatalog(path);
  try {
    const row = catalog.all().find(item => item.id === 'autosmm-4');
    assert.equal(row.title, 'AutoSMM · 1.0');
    assert.equal(row.url, 'https://funpay.com/lots/offer?id=123');
    assert.equal(row.price, '450 ₽');
    assert.equal(row.visible, 0);
  } finally {
    catalog.close();
    unlinkSync(path);
    rmdirSync(dirname(path));
  }
});

test('installation links to the loader and order support works before channel access', async () => {
  const catalog = openCatalog(':memory:');
  try {
    const calls = [];
    const api = async (method, payload) => {
      calls.push([method, payload]);
      if (method === 'sendPhoto') return { message_id: 12 };
      if (method === 'getChatMember') return { status: 'member' };
    };
    const bot = botHandler({ api, catalog, webappUrl: 'https://rezko.example/', adminIds: new Set(), botUserId: 99 });
    const click = data => bot({ callback_query: { id: 'help', from: user(8), data, message: incoming(8, { message_id: 12 }) } });
    await click('order-support');
    let panel = calls.at(-1)[1];
    assert.match(panelCaption(panel), /@xtozi/);
    assert.equal(panelKeyboard(panel).inline_keyboard[0][0].url, 'https://t.me/xtozi');
    assert(!calls.some(([method]) => method === 'getChatMember'));
    catalog.access.save('main', channel);
    await click('install');
    panel = calls.at(-1)[1];
    assert.match(panelCaption(panel), /\/rezko/);
    assert(panelKeyboard(panel).inline_keyboard.flat().some(button => button.callback_data === 'download-loader'));
  } finally { catalog.close(); }
});

test('Telegram network diagnostics show the failure code without the request URL', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('request URL may contain a token', { cause: { code: 'ENETUNREACH' } });
  });
  const api = createTelegramApi('fake-token', new AbortController().signal);
  await assert.rejects(api('getUpdates', {}), error =>
    error.networkError && error.message.includes('ENETUNREACH') && !error.message.includes('token'));
  mocked.mock.mockImplementation(async () => { throw new DOMException('timeout', 'TimeoutError'); });
  await assert.rejects(api('getUpdates', {}), error => error.timeout && /истекло время/.test(error.message));
});

test('a stale Telegram cover is replaced even if editing the old photo is rejected', async () => {
  const catalog = openCatalog(':memory:');
  try {
    catalog.access.panelSave(7, 10, 'store');
    const calls = [];
    const api = async (method, body) => {
      calls.push([method, body]);
      if (method === 'editMessageMedia') throw Object.assign(new Error('photo edit rejected'), { status: 400 });
      if (method === 'sendPhoto') return { message_id: 11 };
      if (method === 'getChatMember') return { status: 'member' };
    };
    const bot = botHandler({ api, catalog, webappUrl: 'https://rezko.example/', adminIds: new Set(['7']), botUserId: 99 });
    const display = createPanel(api, catalog.access, catalog.journal);
    await display(7, 'Test', [], 'store-menu');
    assert.deepEqual(calls.map(([method]) => method), ['editMessageMedia', 'sendPhoto', 'editMessageReplyMarkup']);
    const edit = calls[0][1];
    assert.equal(JSON.parse(edit.get('media')).media, 'attach://photo');
    assert.equal(edit.get('photo').name, 'store-menu.jpg');
    const photo = calls[1][1].get('photo');
    assert.equal(photo.name, 'store-menu.jpg');
    assert.deepEqual(new Uint8Array(await photo.slice(0, 3).arrayBuffer()), new Uint8Array([255, 216, 255]));
    assert.equal(catalog.access.panel(7).art, 'image:store-menu');
    calls.length = 0;
    catalog.access.save('main', channel);
    await bot({ callback_query: { id: 'h', from: user(7), data: 'home', message: incoming(7, { message_id: 11 }) } });
    const keyboard = calls.find(([method]) => method === 'editMessageCaption')[1];
    assert(!/хостинг|хранятся сообщения/i.test(keyboard.caption));
    assert(!keyboard.reply_markup.inline_keyboard.flat().some(button => ['privacy', 'help'].includes(button.callback_data)));
  } finally { catalog.close(); }
});

test('a legacy listing is absent from both catalogs and old purchase links while data is retained', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'rezko-retired-')), 'store.sqlite');
  const id = 'funpay-cardinal-hosting';
  const initial = openCatalog(path);
  initial.close();
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO lots VALUES (?,?,?,?,?,?,?)')
    .run(id, 'funpay', 'Old listing', '75 ₽', 'https://funpay.com/lots/offer?id=123', 'Previous description', 1);
  db.close();
  const catalog = openCatalog(path);
  try {
    catalog.access.save('main', channel);
    assert.equal(catalog.get(id), undefined);
    assert(!catalog.list().some(item => item.id === id));
    assert(!catalog.all().some(item => item.id === id));
    assert.equal(catalog.show(id, true), false);
    const purchase = createPurchase({ token: 'test', catalog, api: async () => ({ status: 'member' }) });
    const [status] = await purchase.resolve(purchase.link(7, id));
    assert.equal(status, 404);
    const raw = new DatabaseSync(path);
    assert.equal(raw.prepare('SELECT url FROM lots WHERE id=?').get(id).url, 'https://funpay.com/lots/offer?id=123');
    raw.close();
  } finally {
    catalog.close();
    unlinkSync(path);
    rmdirSync(dirname(path));
  }
});
