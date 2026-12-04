import { installationSteps, supportDetails, supportHandle, supportUrl } from './store-help.js';

const telegram = globalThis.Telegram?.WebApp;
if (telegram?.platform && telegram.platform !== 'unknown') {
  telegram.ready();
  telegram.expand();
  try {
    telegram.setHeaderColor?.('#080808');
    telegram.setBackgroundColor?.('#080808');
  } catch {}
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
const refresh = document.querySelector('[data-refresh]');
const slides = new Map();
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
  const frame = element('div', 'gallery-image');
  let index = Math.min(slides.get(item.id) ?? 0, entries.length - 1);
  const photos = entries.map(([asset, label], position) => {
    const image = picture('product-art', '/art/' + asset + '.jpg', label);
    image.loading = position === index ? 'eager' : 'lazy';
    image.decoding = 'async';
    frame.append(image);
    return image;
  });
  figure.append(frame);
  if (entries.length === 1) {
    photos[0].classList.add('active');
    return figure;
  }
  const caption = element('span', 'gallery-caption');
  caption.setAttribute('aria-live', 'polite');
  const controls = element('div', 'gallery-controls');
  const previous = element('button', 'secondary', '←');
  const next = element('button', 'secondary', '→');
  previous.type = next.type = 'button';
  previous.setAttribute('aria-label', 'Предыдущее фото');
  next.setAttribute('aria-label', 'Следующее фото');
  function sync() {
    photos.forEach((photo, position) => {
      if (position === index) photo.loading = 'eager';
      photo.classList.toggle('active', position === index);
      photo.setAttribute('aria-hidden', String(position !== index));
    });
    caption.textContent = (index + 1) + ' / ' + entries.length + ' · ' + entries[index][1];
    slides.set(item.id, index);
    previous.disabled = index === 0;
    next.disabled = index === entries.length - 1;
  }
  function move(delta) {
    const position = index + delta;
    if (position < 0 || position >= entries.length) return;
    index = position;
    sync();
  }
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  let touchStart;
  frame.addEventListener('touchstart', event => {
    touchStart = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  frame.addEventListener('touchend', event => {
    if (!touchStart) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - touchStart.clientX;
    const dy = end.clientY - touchStart.clientY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) move(dx < 0 ? 1 : -1);
    touchStart = null;
  }, { passive: true });
  frame.addEventListener('touchcancel', () => { touchStart = null; });
  controls.append(previous, caption, next);
  figure.append(controls);
  sync();
  return figure;
}

function buyButton(item) {
  if (!item.buyPath) {
    const unavailable = element('button', 'primary', 'Купить');
    unavailable.type = 'button';
    unavailable.disabled = true;
    return unavailable;
  }
  const link = element('a', 'primary', 'Купить');
  link.href = item.buyPath;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', 'Купить ' + item.title + ' на FunPay');
  if (telegram?.platform && telegram.platform !== 'unknown' && telegram.openLink) {
    link.addEventListener('click', event => {
      try {
        telegram.openLink(link.href);
        event.preventDefault();
      } catch {}
    });
  }
  return link;
}

function productActions(item, details = false) {
  const footer = element('div', 'card-footer');
  footer.append(element('span', 'price', item.price));
  if (details) {
    const button = element('button', 'secondary', 'Подробнее');
    button.type = 'button';
    button.setAttribute('aria-label', 'Подробнее о ' + item.title);
    button.addEventListener('click', () => productDetails(item));
    footer.append(button);
  }
  footer.append(buyButton(item));
  if (!item.buyPath) footer.append(element('small', 'purchase-note', 'Лот пока недоступен'));
  return footer;
}

function productDetails(item) {
  const title = element('h2', '', item.title);
  title.id = 'dialog-title';
  const art = gallery(item);
  art.classList.add('detail-gallery');
  const links = element('div', 'help-actions');
  if (['autosmm-4', 'autosteam-rent'].includes(item.id)) {
    links.append(panelButton('Как установить', showInstallation));
  }
  links.append(panelButton('Проблема с заказом', showOrderSupport));
  showDialog(title, art, element('p', 'detail-description', item.description), productActions(item), links);
}

function render(animate = false) {
  if (!loaded) return;
  const items = products.filter(item => filter === 'all' || item.platform === filter);
  summary.textContent = demo ? 'Демонстрационный режим' : 'Товаров: ' + items.length;
  cards.classList.toggle('enter', animate);
  if (!items.length) {
    cards.replaceChildren(element('p', 'empty', 'В этом разделе пока нет товаров.'));
    return;
  }
  cards.replaceChildren(...items.map(item => {
    const card = element('article', 'card');
    card.id = 'lot-' + item.id;
    const body = element('div', 'card-body');
    body.append(element('span', 'platform', platforms[item.platform]), element('h3', '', item.title),
      element('p', 'card-description', item.description), productActions(item, true));
    card.append(gallery(item), body);
    return card;
  }));
}

for (const button of filters) {
  button.addEventListener('click', () => {
    if (filter === button.dataset.filter) return;
    filter = button.dataset.filter;
    for (const option of filters) option.setAttribute('aria-pressed', String(option === button));
    render();
  });
}

function panelButton(text, callback) {
  const button = element('button', 'secondary', text);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function showDialog(title, ...children) {
  title.id = 'dialog-title';
  if (dialog.open) {
    dialogContent.replaceChildren(title, ...children);
    title.tabIndex = -1;
    title.focus();
  } else {
    dialogContent.replaceChildren(title, ...children);
    dialog.showModal();
  }
}

function showInstallation() {
  const list = element('ol', 'installation-steps');
  for (const step of installationSteps) list.append(element('li', '', step));
  const actions = element('div', 'help-actions');
  if (telegram?.platform && telegram.platform !== 'unknown' && telegram.close) {
    actions.append(panelButton('Вернуться в бот', () => telegram.close()));
  }
  actions.append(panelButton('Проблема с заказом', showOrderSupport));
  showDialog(element('h2', '', 'Как установить плагин'), list, actions);
}

function showOrderSupport() {
  const link = element('a', 'primary', 'Написать ' + supportHandle);
  link.href = supportUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (telegram?.openTelegramLink) {
    link.addEventListener('click', event => {
      try {
        telegram.openTelegramLink(link.href);
        event.preventDefault();
      } catch {}
    });
  }
  showDialog(element('h2', '', 'Проблема с заказом'), element('p', 'detail-description', supportDetails), link);
}

document.querySelector('[data-order-support]').addEventListener('click', showOrderSupport);
help.addEventListener('click', () => {
  const title = element('h2', '', 'Как проходит покупка');
  const steps = document.querySelector('.steps').cloneNode(true);
  steps.classList.add('dialog-steps');
  const actions = element('div', 'help-actions');
  actions.append(panelButton('Как установить', showInstallation), panelButton('Проблема с заказом', showOrderSupport));
  showDialog(title, picture('dialog-art', '/art/link.jpg'), steps, actions);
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
      const targetCard = document.getElementById('lot-' + initialLot);
      initialLot = null;
      targetCard?.scrollIntoView({ block: 'center' });
    }
  } catch {
    if (current === requestId) showGate({ status: 'unavailable' });
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
telegram?.onEvent?.('activated', () => load());
refresh.addEventListener('click', async () => {
  refresh.disabled = true;
  try { await load(); } finally { refresh.disabled = false; }
});
load();
