import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { openCatalog } from './lib/catalog.mjs';
import { createTelegramApi, runBot } from './lib/bot.mjs';
import { createShopApi } from './lib/shop-api.mjs';
import { createPurchase } from './lib/purchase.mjs';
import { productArt } from './lib/products.mjs';

const demo = process.argv.includes('--demo');
const { BOT_TOKEN: token, WEBAPP_URL: webappUrl, DOMAIN, ADMIN_IDS = '', HOST = '127.0.0.1', PORT = '3000' } = process.env;
const adminIds = new Set(ADMIN_IDS.split(',').map(id => id.trim()).filter(Boolean));
const domain = DOMAIN?.trim();
const defaultUrl = domain && (domain.includes('://') ? domain : 'https://' + domain);
const siteUrl = URL.parse(webappUrl?.trim() || defaultUrl || '');
if (!demo && (!token || siteUrl?.protocol !== 'https:' || siteUrl.pathname !== '/' ||
    siteUrl.search || siteUrl.hash || siteUrl.username || siteUrl.password ||
    [...adminIds].some(id => !/^[1-9]\d*$/.test(id)))) {
  console.error('Задайте BOT_TOKEN и публичный HTTPS-адрес в WEBAPP_URL или настройте DOMAIN на хостинге. В ADMIN_IDS укажите числовые ID через запятую.');
  process.exit(1);
}

const assets = new Map(Object.entries({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/store-help.js': ['store-help.js', 'text/javascript; charset=utf-8'],
  ...Object.fromEntries(['store', 'funpay', 'playerok', 'admin', 'broadcast', 'link', 'avatar', ...productArt].map(name =>
    ['/art/' + name + '.jpg', ['art/' + name + '.jpg', 'image/jpeg']]))
}).map(([path, [name, type]]) => [path, { type, data: readFileSync(new URL('./public/' + name, import.meta.url)) }]));
const catalog = openCatalog(demo ? ':memory:' : process.env.DB_PATH || './data/catalog.sqlite');
const controller = new AbortController();
const journalCleanup = demo ? undefined : setInterval(() => catalog.journal.purge(), 60 * 60 * 1000).unref();
const api = demo ? null : createTelegramApi(token, controller.signal);
const purchase = demo ? null : createPurchase({ catalog, api, token });
const shopRequest = createShopApi({ catalog, api, token, demo, purchase });
const buyErrors = {
  403: ['Нужна подписка', 'Вернитесь в Telegram, подпишитесь на обязательные каналы и снова нажмите «Купить».'],
  404: ['Лот недоступен', 'Откройте каталог в Telegram и проверьте, доступен ли товар.'],
  410: ['Ссылка устарела', 'Вернитесь в Telegram и откройте карточку товара заново.'],
  503: ['Проверка недоступна', 'Попробуйте открыть лот ещё раз через несколько секунд.']
};
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'");
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = request.url?.split('?')[0];
  if (pathname?.startsWith('/buy/')) {
    let code = 404;
    let redirect;
    try {
      if (purchase) [code, redirect] = await purchase.resolve(pathname);
    } catch {
      code = 503;
    }
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (code === 302) return response.writeHead(code, { Location: redirect.location }).end();
    const [title, note] = buyErrors[code] ?? buyErrors[503];
    return response.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + title + ' — rezko store</title><link rel="stylesheet" href="/style.css">' +
      '<main class="shell"><section class="gate"><h1>' + title + '</h1><p>' + note + '</p></section></main></html>');
  }
  if (pathname?.startsWith('/api/')) {
    try {
      const [code, body] = await shopRequest(pathname, request.headers.authorization);
      response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    } catch (error) {
      console.error(error.message);
      response.writeHead(500).end();
    }
    return;
  }
  const asset = assets.get(pathname);
  if (!asset) return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Type': asset.type }).end(asset.data);
});

let botTask;
server.listen(Number(PORT), HOST, () => {
  console.log('Витрина: http://' + HOST + ':' + PORT);
  if (!demo) {
    if (!adminIds.size) console.log('Отправьте боту /id, затем укажите свой ID в ADMIN_IDS и перезапустите сервер.');
    botTask = runBot({ api, catalog, webappUrl: siteUrl.href, adminIds, purchase, signal: controller.signal });
    botTask.catch(error => {
      if (!controller.signal.aborted) {
        console.error(error.message);
        process.exitCode = 1;
        stop();
      }
    });
  }
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(journalCleanup);
  controller.abort();
  await Promise.all([new Promise(resolve => server.close(resolve)), botTask?.catch(() => {})]);
  catalog.close();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
