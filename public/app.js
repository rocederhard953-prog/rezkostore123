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
const art = { funpay: '/art/funpay.jpg', playerok: '/art/playerok.jpg' };
const platforms = { funpay: 'FunPay', playerok: 'Playerok' };
let products = [];
let demo = false;
let filter = 'all';
let loaded = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function picture(className, src) {
  const image = element('img', className);
  image.alt = '';
  image.src = src;
  return image;
}

function showDetail(item) {
  const title = element('h2', '', item.title);
  title.id = 'dialog-title';
  dialogContent.replaceChildren(picture('dialog-art', art[item.platform]),
    title, element('p', '', item.description), element('p', '', platforms[item.platform] + ' · ' + item.price));
  if (item.url) {
    const link = element('a', 'primary', 'Открыть лот на FunPay');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (telegram?.platform && telegram.platform !== 'unknown') {
      link.addEventListener('click', event => {
        event.preventDefault();
        try { telegram.openLink(link.href); } catch { window.open(link.href, '_blank', 'noopener,noreferrer'); }
      });
    }
    dialogContent.append(element('p', '', 'Оформите и подтвердите заказ на FunPay. Цена и наличие указаны в лоте.'), link);
  } else {
    dialogContent.append(element('p', '', 'Демонстрационная карточка без ссылки на продажу.'));
  }
  dialog.showModal();
}

function render() {
  if (!loaded) return;
  const items = products.filter(item => filter === 'all' || item.platform === filter);
  summary.textContent = demo ? 'Демонстрационный каталог' : 'Плагинов в разделе: ' + items.length;
  if (!items.length) {
    cards.replaceChildren(element('p', 'empty', 'В этом разделе пока нет плагинов.'));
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
    card.append(picture('card-art', art[item.platform]), body);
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

document.querySelector('[data-help]').addEventListener('click', () => {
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

async function load() {
  try {
    const response = await fetch('/api/catalog');
    if (!response.ok) throw new Error('catalog');
    ({ products, demo } = await response.json());
    loaded = true;
    render();
  } catch {
    if (!loaded) {
      summary.textContent = 'Каталог сейчас недоступен';
      const retry = element('button', 'secondary', 'Повторить');
      retry.addEventListener('click', load, { once: true });
      cards.replaceChildren(retry);
    }
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
load();
