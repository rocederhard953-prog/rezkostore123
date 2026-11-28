import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { openCatalog } from './lib/catalog.mjs';
import { runBot } from './lib/bot.mjs';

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
  ...Object.fromEntries(['store', 'funpay', 'playerok', 'admin', 'broadcast', 'link'].map(name =>
    ['/art/' + name + '.jpg', ['art/' + name + '.jpg', 'image/jpeg']]))
}).map(([path, [name, type]]) => [path, { type, data: readFileSync(new URL('./public/' + name, import.meta.url)) }]));
const catalog = openCatalog(demo ? ':memory:' : process.env.DB_PATH || './data/catalog.sqlite', demo);
const server = createServer((request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'");
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = request.url?.split('?')[0];
  if (pathname === '/api/catalog') {
    try {
      const data = JSON.stringify({ demo, products: catalog.list() });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(data);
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

const controller = new AbortController();
let botTask;
server.listen(Number(PORT), HOST, () => {
  console.log('Витрина: http://' + HOST + ':' + PORT);
  if (!demo) {
    if (!adminIds.size) console.log('Отправьте боту /id, затем укажите свой ID в ADMIN_IDS и перезапустите сервер.');
    botTask = runBot({ token, catalog, webappUrl: siteUrl.href, adminIds, signal: controller.signal });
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
  controller.abort();
  server.close();
  await botTask?.catch(() => {});
  catalog.close();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
