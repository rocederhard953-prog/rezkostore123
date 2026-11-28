import { setTimeout as pause } from 'node:timers/promises';
import { checkAccess } from './access.mjs';
import { createAdmin } from './admin.mjs';
import { runBroadcasts } from './audience.mjs';
import { parseLot, platforms, validId } from './catalog.mjs';
import { blue, button, createPanel } from './panel.mjs';

const pageSize = 6;
const steps = '1. Откройте лот на FunPay.\n2. Оплатите заказ и получите плагин на площадке.\n3. После получения подтвердите сделку на FunPay.';
const homeButton = button('Главное меню', 'home', '🏠');
const subscribeButton = button('Подписаться на новости', 'subscribe', '🔔');
const adminButton = button('Админ-панель', 'admin:home', '⚙️');
const filterButtons = [
  button('Все', 'list:all:0', '📋'),
  button('FunPay', 'list:funpay:0', '🧩'),
  button('Playerok', 'list:playerok:0', '📦')
];
const short = (value, length = 45) => value.length > length ? value.slice(0, length - 1) + '…' : value;

export function botHandler({ api, catalog, webappUrl, adminIds, botUserId }) {
  const { audience, access } = catalog;
  const display = createPanel(api, access, webappUrl);
  const admin = createAdmin({ catalog, audience, display, api, botUserId });
  const appButton = blue('Открыть витрину', { web_app: { url: webappUrl } }, '🛍️');

  function locked(chat, result, isAdmin, message) {
    const statuses = {
      subscribe: '🔒 Подписка на каналы\n\nВступите в каналы ниже и нажмите «Проверить подписку».',
      setup: '🛠 Магазин готовится к открытию.',
      retry: '🔄 Список каналов обновился. Нажмите «Проверить подписку».',
      unavailable: '⌛ Сейчас не удалось проверить подписку. Попробуйте ещё раз.'
    };
    const extra = result.missing.length > 8 ? '\nПоказаны первые 8 каналов из ' + result.missing.length + '.' : '';
    return display(chat, statuses[result.status] + extra, [
      ...result.missing.slice(0, 8).map(channel => [blue(short(channel.title), { url: channel.url }, '📢')]),
      [button('Проверить подписку', 'home', '✅')],
      ...(isAdmin ? [[adminButton]] : [])
    ], 'link', message);
  }

  function home(chat, isAdmin, message, notice = '') {
    return display(chat, '💠 rezko store\n\nПлагины для FunPay и Playerok. Откройте каталог, чтобы выбрать плагин.' +
      (notice ? '\n\n' + notice : ''), [
      [appButton], [button('Каталог в чате', 'list:all:0', '📋'), button('Как купить', 'help', 'ℹ️')],
      [subscribeButton], ...(isAdmin ? [[adminButton]] : [])
    ], 'store', message);
  }

  function showPage(chat, filter, page, message) {
    const products = catalog.list().filter(product => filter === 'all' || product.platform === filter);
    const pages = Math.max(1, Math.ceil(products.length / pageSize));
    page = Math.min(page, pages - 1);
    const rows = products.slice(page * pageSize, (page + 1) * pageSize).map(product =>
      [button(short(product.title) + ' · ' + product.price, 'item:' + filter + ':' + product.id, product.platform === 'funpay' ? '🧩' : '📦')]);
    const nav = [];
    if (page > 0) nav.push(button('Назад', 'list:' + filter + ':' + (page - 1), '◀️'));
    if (page + 1 < pages) nav.push(button('Дальше', 'list:' + filter + ':' + (page + 1), '▶️'));
    const category = platforms[filter] ?? 'Все площадки';
    const text = '📋 Каталог · ' + category +
      (products.length ? '\nСтраница ' + (page + 1) + ' из ' + pages : '\nВ этом разделе пока нет плагинов.');
    return display(chat, text, [filterButtons, ...rows, ...(nav.length ? [nav] : []), [homeButton]],
      filter === 'all' ? 'store' : filter, message);
  }

  function showProduct(chat, id, filter, message) {
    const item = catalog.get(id);
    if (!item) return display(chat, 'Этот плагин сейчас недоступен.', [[button('В каталог', 'list:' + filter + ':0', '◀️')]], 'store', message);
    const itemUrl = new URL(webappUrl);
    itemUrl.searchParams.set('lot', item.id);
    return display(chat, [item.title, platforms[item.platform] + ' · ' + item.price, item.description,
      'Оплата и получение — на FunPay.'].join('\n\n'), [
      [blue('Перейти к покупке', { web_app: { url: itemUrl.href } }, '🔗')],
      [button('В каталог', 'list:' + filter + ':0', '◀️'), homeButton]
    ], item.platform, message);
  }

  return async function handle(update) {
    const membership = update.my_chat_member;
    if (membership) {
      if (membership.chat.type === 'channel' && ['administrator', 'creator'].includes(membership.new_chat_member.status)) {
        access.remember(membership.chat.id, membership.chat.title);
      }
      return;
    }
    const callback = update.callback_query;
    const message = callback?.message ?? update.message;
    if (message?.chat.type !== 'private') return;
    const chat = message.chat.id;
    const sender = (callback?.from ?? message.from)?.id;
    if (!sender) return;
    const isAdmin = adminIds.has(String(sender));
    if (callback) {
      await api('answerCallbackQuery', { callback_query_id: callback.id });
      const data = callback.data ?? '';
      if (data.startsWith('admin:')) {
        if (isAdmin) return admin.callback(chat, data.slice(6));
        return;
      }
      if (data === 'unsubscribe') {
        audience.subscribe(sender, false);
        return display(chat, '🔕 Вы отписались от рассылки.', [[homeButton]], 'broadcast');
      }
      if (/^(?:home|help|subscribe|catalog|page:\d+|list:(?:all|funpay|playerok):\d{1,8}|item:[a-z0-9:-]{1,50})$/.test(data)) {
        if (isAdmin) admin.clear(chat);
        const result = await checkAccess(access, api, sender);
        if (result.status !== 'allowed') return locked(chat, result, isAdmin, message);
        if (data === 'home') return home(chat, isAdmin, message);
        if (data === 'help') return display(chat, 'ℹ️ Как купить\n\n' + steps, [[homeButton]], 'link', message);
        if (data === 'subscribe') {
          audience.subscribe(sender, true);
          return home(chat, isAdmin, message, 'Вы подписались на новости. Чтобы отписаться, отправьте /stop.');
        }
        if (data.startsWith('item:')) {
          const [, first, second] = data.split(':');
          const [filter, id] = second ? [first, second] : ['all', first];
          if (['all', 'funpay', 'playerok'].includes(filter) && validId(id)) return showProduct(chat, id, filter, message);
          return;
        }
        const [, filter, page] = data.split(':');
        return showPage(chat, page ? filter : 'all', Number(page ?? (data.startsWith('page:') ? filter : 0)), message);
      }
      return;
    }

    const command = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(message.text?.trim() ?? '');
    const [, name, argument = ''] = command ?? [];
    if (name === 'id') return display(chat, 'Ваш Telegram ID: ' + sender, [[homeButton], ...(isAdmin ? [[adminButton]] : [])], 'admin');
    if (name === 'stop') {
      audience.subscribe(sender, false);
      return display(chat, '🔕 Вы отписались от рассылки.', [[homeButton]], 'broadcast');
    }
    if (isAdmin && ['admin', 'cancel', 'lots', 'lot', 'link', 'hide', 'show'].includes(name)) {
      if (name === 'admin' || name === 'cancel') return admin.home(chat);
      if (name === 'lots') {
        admin.clear(chat);
        return admin.list(chat);
      }
      let notice;
      try {
        if (name === 'lot') {
          const lot = parseLot(argument);
          catalog.save(lot);
          notice = 'Сохранён товар ' + lot.id + '.';
        } else if (name === 'link') {
          const match = /^(\S+)\s+(\S+)$/.exec(argument);
          if (!match || !validId(match[1])) throw new Error('Формат: /link код ссылка');
          notice = catalog.link(match[1], match[2]) ? 'Ссылка обновлена.' : 'Карточка не найдена.';
        } else {
          if (!validId(argument)) throw new Error('Формат: /' + name + ' код');
          notice = catalog.show(argument, name === 'show') ? 'Видимость товара обновлена.' : 'Карточка не найдена.';
        }
      } catch (error) {
        notice = error.code?.startsWith('ERR_SQLITE') ? 'Не удалось сохранить изменение.' : error.message;
      }
      return admin.home(chat, notice);
    }
    if (['start', 'catalog', 'help'].includes(name)) {
      if (isAdmin) admin.clear(chat);
      const result = await checkAccess(access, api, sender);
      if (result.status !== 'allowed') return locked(chat, result, isAdmin);
      if (name === 'catalog') return showPage(chat, 'all', 0);
      if (name === 'help') return display(chat, 'ℹ️ Как купить\n\n' + steps, [[homeButton]], 'link');
      return home(chat, isAdmin);
    }
    if (isAdmin) return admin.input(chat, message);
  };
}

export function createTelegramApi(token, signal) {
  return async function api(method, payload) {
    let response;
    try {
      const multipart = payload instanceof FormData;
      response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: multipart ? undefined : { 'content-type': 'application/json' },
        body: multipart ? payload : JSON.stringify(payload),
        signal: AbortSignal.any([signal, AbortSignal.timeout(method === 'getUpdates' ? 38_000 : 10_000)])
      });
    } catch {
      throw new Error(method + ': не удалось связаться с Telegram.');
    }
    const result = await response.json();
    if (!result.ok) {
      const description = result.description ?? '';
      if (method.startsWith('editMessage') && description.includes('message is not modified')) return;
      if (method === 'answerCallbackQuery' && description.includes('query is too old')) return;
      const error = new Error(method + ': Telegram Bot API ' + result.error_code +
        (result.error_code === 409 ? ' (проверьте webhook и другие экземпляры бота)' : ''));
      error.status = result.error_code;
      error.retryAfter = result.parameters?.retry_after;
      throw error;
    }
    return result.result;
  };
}

export async function runBot({ api, catalog, webappUrl, adminIds, signal }) {
  const bot = await api('getMe', {});
  await api('setMyCommands', { commands: [
    { command: 'start', description: 'Открыть магазин' },
    { command: 'catalog', description: 'Посмотреть каталог' },
    { command: 'help', description: 'Как купить на FunPay' },
    { command: 'id', description: 'Узнать свой Telegram ID' },
    { command: 'stop', description: 'Отписаться от рассылки' }
  ] });
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Витрина', web_app: { url: webappUrl } } });
  console.log('Telegram-бот запущен.');
  const handle = botHandler({ api, catalog, webappUrl, adminIds, botUserId: bot.id });
  const broadcasts = runBroadcasts({ api, audience: catalog.audience, signal });
  let offset = 0;
  while (!signal.aborted) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query', 'my_chat_member'] });
      for (const update of updates) {
        try {
          await handle(update);
        } catch (error) {
          if (![400, 403].includes(error.status)) throw error;
          console.error(error.message);
        }
        offset = update.update_id + 1;
      }
    } catch (error) {
      if (signal.aborted) break;
      console.error(error.message);
      await pause((error.retryAfter ?? 3) * 1000, undefined, { signal }).catch(() => {});
    }
  }
  await broadcasts;
}
