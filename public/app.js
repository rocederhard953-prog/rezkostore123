const telegram = globalThis.Telegram?.WebApp;
if (telegram?.platform && telegram.platform !== 'unknown') {
  telegram.ready();
  telegram.expand();
  telegram.setHeaderColor?.('#090f20');
  telegram.setBackgroundColor?.('#090f20');
}

const cards = document.querySelector('#cards');
const summary = document.querySelector('#summary');
const filters = [...document.querySelectorAll('[data-filter]')];
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const shop = document.querySelector('#shop');
const gate = document.querySelector('#gate');
const gateTitle = document.querySelector('#gate-title');
const gateMessage = document.querySelector('#gate-message');
const gateActions = document.querySelector('#gate-actions');
const help = document.querySelector('[data-help]');
const art = { funpay: '/art/funpay.jpg', playerok: '/art/playerok.jpg' };
const platforms = { funpay: 'FunPay', playerok: 'Playerok' };
let products = [];
let demo = false;
let filter = 'all';
let loaded = false;
let requestId = 0;
let initialLot = new URLSearchParams(location.search).get('lot');

function headers() {
  return telegram?.initData ? { Authorization: 'tma ' + telegram.initData } : {};
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function picture(className, src, alt = '') {
  const image = element('img', className);
  image.alt = alt;
  image.src = src;
  return image;
}

function gallery(item) {
  const entries = item.gallery ?? [[item.platform, 'Иллюстрация плагина']];
  const figure = element('figure', 'product-gallery');
  const image = picture('dialog-art product-art', '/art/' + entries[0][0] + '.jpg', entries[0][1]);
  figure.append(image);
  if (entries.length === 1) return figure;
  const caption = element('figcaption', 'gallery-caption');
  caption.setAttribute('aria-live', 'polite');
  const controls = element('div', 'gallery-controls');
  const previous = element('button', 'secondary', 'Назад');
  const next = element('button', 'secondary', 'Далее');
  let index = 0;
  function sync() {
    const [asset, label] = entries[index];
    image.src = '/art/' + asset + '.jpg';
    image.alt = label;
    caption.textContent = (index + 1) + '/' + entries.length + ' · ' + label;
    previous.disabled = index === 0;
    next.disabled = index === entries.length - 1;
  }
  previous.addEventListener('click', () => { if (index > 0) { index--; sync(); } });
  next.addEventListener('click', () => { if (index < entries.length - 1) { index++; sync(); } });
  controls.append(previous, caption, next);
  figure.append(controls);
  sync();
  return figure;
}

function showDetail(item) {
  const title = element('h2', '', item.title);
  title.id = 'dialog-title';
  dialogContent.replaceChildren(title, gallery(item), element('p', '', item.description),
    element('p', 'product-price', platforms[item.platform] + ' · ' + item.price));
  if (item.hasOffer && !demo) {
    const buy = element('button', 'primary', 'Открыть лот на FunPay');
    const status = element('p');
    status.setAttribute('role', 'status');
    buy.type = 'button';
    buy.addEventListener('click', async () => {
      buy.disabled = true;
      try {
        const response = await fetch('/api/offer/' + encodeURIComponent(item.id), { headers: headers() });
        const result = await response.json();
        if ([401, 403, 503].includes(response.status)) return showGate(result);
        if (response.status === 404) {
          status.textContent = result.status === 'no-offer' ? 'Ссылка на покупку пока не добавлена.' : 'Товар больше не доступен.';
          return;
        }
        if (!response.ok || !result.url) throw new Error('offer');
        try {
          telegram.openLink(result.url);
        } catch {
          const link = element('a', 'primary', 'Перейти на FunPay');
          link.href = result.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          buy.replaceWith(link);
        }
      } catch {
        status.textContent = 'Не удалось открыть лот. Попробуйте ещё раз.';
      } finally {
        buy.disabled = false;
      }
    });
    dialogContent.append(element('p', '', 'Оформите и подтвердите заказ на FunPay. Цена и наличие указаны в лоте.'), buy, status);
  } else {
    dialogContent.append(element('p', '', 'Ссылка на покупку пока не добавлена.'));
  }
  dialog.showModal();
}

function render() {
  if (!loaded) return;
  const items = products.filter(item => filter === 'all' || item.platform === filter);
  summary.textContent = demo ? 'Демонстрационный каталог' : 'Товаров в разделе: ' + items.length;
  if (!items.length) {
    cards.replaceChildren(element('p', 'empty', 'В этом разделе пока нет товаров.'));
    return;
  }
  cards.replaceChildren(...items.map(item => {
    const card = element('article', 'card');
    const body = element('div', 'card-body');
    const footer = element('div', 'card-footer');
    const action = element('button', 'secondary', 'Подробнее');
    action.type = 'button';
    action.setAttribute('aria-label', 'Подробнее: ' + item.title);
    action.addEventListener('click', () => showDetail(item));
    footer.append(element('span', 'price', item.price), action);
    body.append(element('span', 'platform', platforms[item.platform]), element('h3', '', item.title),
      element('p', '', item.description), footer);
    const thumbnail = item.gallery?.[0]?.[0];
    const image = picture('card-art', thumbnail ? '/art/' + thumbnail + '.jpg' : art[item.platform]);
    image.loading = 'lazy';
    card.append(image, body);
    return card;
  }));
}

for (const button of filters) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const option of filters) option.setAttribute('aria-pressed', String(option === button));
    render();
  });
}

help.addEventListener('click', () => {
  const title = element('h2', '', 'Как проходит покупка');
  title.id = 'dialog-title';
  const steps = document.querySelector('.steps').cloneNode(true);
  steps.classList.add('dialog-steps');
  dialogContent.replaceChildren(picture('dialog-art', '/art/link.jpg'), title, steps);
  dialog.showModal();
});
dialog.querySelector('.close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});

function showGate({ status, missing = [] }) {
  const copy = {
    subscribe: ['Подпишитесь на каналы', 'Вступите в каналы ниже, затем проверьте подписку.'],
    setup: ['Скоро открытие', 'Магазин пока готовится к запуску.'],
    telegram: ['Откройте в Telegram', 'Запустите Mini App из меню бота. Если витрина уже открыта, закройте её и откройте снова.'],
    retry: ['Список обновился', 'Проверьте подписку ещё раз.'],
    unavailable: ['Проверка недоступна', 'Попробуйте ещё раз через несколько секунд.']
  };
  const [title, message] = copy[status] ?? copy.unavailable;
  shop.hidden = true;
  help.hidden = true;
  gate.hidden = false;
  loaded = false;
  products = [];
  cards.replaceChildren();
  if (dialog.open) dialog.close();
  gateTitle.textContent = title;
  gateMessage.textContent = message;
  gateActions.replaceChildren();
  for (const channel of missing) {
    const link = element('a', 'secondary', channel.title);
    link.href = channel.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (telegram?.openTelegramLink) {
      link.addEventListener('click', event => {
        try {
          telegram.openTelegramLink(channel.url);
          event.preventDefault();
        } catch {}
      });
    }
    gateActions.append(link);
  }
  if (status !== 'telegram' && status !== 'setup') {
    const retry = element('button', 'primary', status === 'subscribe' ? 'Проверить подписку' : 'Проверить снова');
    retry.addEventListener('click', () => {
      retry.disabled = true;
      load().finally(() => { retry.disabled = false; });
    });
    gateActions.append(retry);
  }
}

async function load() {
  const current = ++requestId;
  try {
    const response = await fetch('/api/catalog', { headers: headers() });
    const result = await response.json();
    if (current !== requestId) return;
    if ([401, 403, 503].includes(response.status)) return showGate(result);
    if (!response.ok) throw new Error('catalog');
    ({ products, demo } = result);
    shop.hidden = false;
    help.hidden = false;
    gate.hidden = true;
    loaded = true;
    render();
    if (initialLot) {
      const item = products.find(product => product.id === initialLot);
      initialLot = null;
      if (item && !dialog.open) showDetail(item);
    }
  } catch {
    if (current === requestId) showGate({ status: 'unavailable' });
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
load();
