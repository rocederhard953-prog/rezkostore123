import { setTimeout as pause } from 'node:timers/promises';
import { checkAccess } from './access.mjs';
import { createAdmin } from './admin.mjs';
import { runBroadcasts } from './audience.mjs';
import { parseLot, platforms, validId } from './catalog.mjs';
import { journalNotice, runJournalCleanup } from './journal.mjs';
import { blue, button, createPanel } from './panel.mjs';
import { installationSteps, supportDetails, supportHandle, supportUrl } from '../public/store-help.js';

const pageSize = 6;
const steps = '1. Откройте лот на FunPay.\n2. Оплатите заказ и получите плагин на площадке.\n3. После получения подтвердите сделку на FunPay.';
const homeButton = button('Главное меню', 'home', '🏠');
const loaderButton = button('Скачать загрузчик', 'download-loader', '📥');
const installButton = button('Как установить', 'install', '🧩');
const supportButton = button('Проблема с заказом', 'order-support', '💬');
const adminButton = button('Админ-панель', 'admin:home', '⚙️');
const filterButtons = [
  button('Все', 'list:all:0', '📋'),
  button('FunPay', 'list:funpay:0', '🧩'),
  button('Playerok', 'list:playerok:0', '📦')
];
const short = (value, length = 45) => value.length > length ? value.slice(0, length - 1) + '…' : value;

export function botHandler({ api, catalog, webappUrl, adminIds, botUserId, purchase }) {
  const { audience, access, journal } = catalog;
  const display = createPanel(api, access, journal, webappUrl);
  const admin = createAdmin({ catalog, audience, display, api, botUserId });
  const appButton = blue('Открыть витрину', { web_app: { url: webappUrl } }, '🛍️');

  function locked(chat, result, isAdmin, message, replace = false, notice = '') {
    const statuses = {
      subscribe: '🔒 Подписка на каналы\n\nВступите в каналы ниже и нажмите «Проверить подписку».',
      setup: '🛠 Магазин готовится к открытию.',
      retry: '🔄 Список каналов обновился. Нажмите «Проверить подписку».',
      unavailable: '⌛ Сейчас не удалось проверить подписку. Попробуйте ещё раз.'
    };
    const extra = result.missing.length > 8 ? '\nПоказаны первые 8 каналов из ' + result.missing.length + '.' : '';
    return display(chat, [statuses[result.status] + extra, notice].filter(Boolean).join('\n\n'), [
      ...result.missing.slice(0, 8).map(channel => [blue(short(channel.title), { url: channel.url }, '📢')]),
      [button('Проверить подписку', 'home', '✅')],
      ...(isAdmin ? [[adminButton]] : [])
    ], 'link', message, replace);
  }

  function home(chat, isAdmin, message, notice = '', replace = false) {
    return display(chat, ['Плагины для продавцов FunPay и Playerok.', notice].filter(Boolean).join('\n\n'), [
      [appButton], [button('Каталог в чате', 'list:all:0', '📦')],
      [loaderButton, installButton], [supportButton], ...(isAdmin ? [[adminButton]] : [])
    ], 'store-menu', message, replace);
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

  function showProduct(chat, user, id, filter, message, slide = 0) {
    const item = catalog.get(id);
    if (!item) return display(chat, 'Этот товар сейчас недоступен.', [[button('В каталог', 'list:' + filter + ':0', '◀️')]], 'store', message);
    slide = Math.min(slide, item.gallery.length - 1);
    const [art, caption] = item.gallery[slide];
    const gallery = item.gallery.length > 1 ? [
      ...(slide > 0 ? [button('Назад', 'gallery:' + filter + ':' + id + ':' + (slide - 1), '◀️')] : []),
      ...(slide + 1 < item.gallery.length ? [button('Следующее фото', 'gallery:' + filter + ':' + id + ':' + (slide + 1), '▶️')] : [])
    ] : [];
    return display(chat, [item.title, platforms[item.platform] + ' · ' + item.price, item.description,
      item.gallery.length > 1 ? 'Фото ' + (slide + 1) + '/' + item.gallery.length + ' · ' + caption : '',
      item.url ? 'Оплата и получение — на FunPay.' : 'Ссылка на покупку пока не добавлена.'].filter(Boolean).join('\n\n'), [
      ...(gallery.length ? [gallery] : []),
      [item.url ? blue('Купить', { url: new URL(purchase.link(user, item.id), webappUrl).href }, '🛍️') :
        button('Обновить карточку', 'gallery:' + filter + ':' + id + ':' + slide, '🔄')],
      [button('Как купить', 'purchase-help:' + id, 'ℹ️'), installButton],
      [supportButton],
      [button('В каталог', 'list:' + filter + ':0', '◀️'), homeButton]
    ], art, message);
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
    if (!(callback?.from ?? message.from).is_bot) access.recordUser(sender);
    const showPrivacy = () => display(chat, '🔐 Сообщения в чате\n\n' + journalNotice +
      '\n\n/start подключает новости магазина. Чтобы отключить их, используйте /stop.\n\nНе отправляйте пароли, коды входа и платёжные данные. Вопросы по оплаченным заказам можно задать в чате заказа на FunPay.',
    [[homeButton]], 'link');
    if (callback) {
      await api('answerCallbackQuery', { callback_query_id: callback.id });
      const data = callback.data ?? '';
      if (data === 'privacy') return showPrivacy();
      if (data === 'order-support') {
        return display(chat, 'Поддержка · ' + supportHandle + '\n\n' + supportDetails,
          [[{ text: 'Написать ' + supportHandle, url: supportUrl }], [homeButton]], 'link', message);
      }
      if (data.startsWith('admin:')) {
        if (isAdmin) return admin.callback(chat, data.slice(6));
        return;
      }
      if (data === 'unsubscribe') {
        audience.subscribe(sender, false);
        return display(chat, '🔕 Вы отписались от рассылки.', [[homeButton]], 'broadcast');
      }
      if (/^(?:home|help|catalog|install|download-loader|purchase-help:[a-z0-9-]{1,40}|page:\d+|list:(?:all|funpay|playerok):\d{1,8}|item:[a-z0-9:-]{1,50}|gallery:(?:all|funpay|playerok):[a-z0-9-]{1,40}:\d)$/.test(data)) {
        if (isAdmin) admin.clear(chat);
        const result = await checkAccess(access, api, sender);
        if (result.status !== 'allowed') return locked(chat, result, isAdmin, message);
        if (data === 'install') {
          const instructions = installationSteps.map((step, index) => (index + 1) + '. ' + step).join('\n\n');
          return display(chat, 'Как установить плагин\n\n' + instructions,
            [[loaderButton], [supportButton], [homeButton]], 'link', message);
        }
        if (data === 'download-loader') {
          const payload = new FormData();
          payload.set('chat_id', String(chat));
          const release = catalog.loader.current();
          payload.set('document', new Blob([release.content], { type: 'application/octet-stream' }), release.filename);
          payload.set('caption', 'Rezko ' + release.version + '\n\nПоложите файл в папку plugins, перезапустите Cardinal и откройте /rezko для активации ключа.');
          try {
            return await api('sendDocument', payload);
          } catch {
            return home(chat, isAdmin, message, 'Не удалось отправить загрузчик. Нажмите кнопку ещё раз.');
          }
        }
        if (data === 'home') return home(chat, isAdmin, message);
        if (data === 'help') return display(chat, 'ℹ️ Как купить\n\n' + steps, [[homeButton]], 'link', message);
        if (data.startsWith('purchase-help:')) {
          const item = catalog.get(data.slice('purchase-help:'.length));
          if (!item) return showPage(chat, 'all', 0, message);
          return display(chat, 'ℹ️ Как купить ' + item.title + '\n\n' + steps,
            [[button('Назад к товару', 'item:' + item.id, '◀️')]], item.gallery[0][0], message);
        }
        if (data.startsWith('item:')) {
          const [, first, second] = data.split(':');
          const [filter, id] = second ? [first, second] : ['all', first];
          if (['all', 'funpay', 'playerok'].includes(filter) && validId(id)) return showProduct(chat, sender, id, filter, message);
          return;
        }
        if (data.startsWith('gallery:')) {
          const [, filter, id, slide] = data.split(':');
          return showProduct(chat, sender, id, filter, message, Number(slide));
        }
        const [, filter, page] = data.split(':');
        return showPage(chat, page ? filter : 'all', Number(page ?? (data.startsWith('page:') ? filter : 0)), message);
      }
      return;
    }

    const result = await handleInput(message, chat, sender, isAdmin, showPrivacy);
    if (!message.from.is_bot) {
      const archived = !isAdmin && journal.capture(message);
      if (!archived) journal.removeMessage(chat, message.message_id, message.date, Boolean(message.dice));
    }
    return result;
  };

  async function handleInput(message, chat, sender, isAdmin, showPrivacy) {
    const command = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(message.text?.trim() ?? '');
    const [, name, argument = ''] = command ?? [];
    if (name === 'privacy') return showPrivacy();
    if (name === 'login' && isAdmin) {
      return display(chat, '👥 Уникальных пользователей бота: ' + access.countUsers(adminIds),
        [[adminButton], [homeButton]], 'admin');
    }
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
          const match = /^(\S+)\s+([\s\S]+)$/.exec(argument);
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
    if (['start', 'menu', 'catalog', 'help'].includes(name)) {
      if (isAdmin) admin.clear(chat);
      const firstPanel = name === 'start' && !access.panel(chat);
      const news = name === 'start' && !message.from.is_bot && audience.join(sender);
      const result = await checkAccess(access, api, sender);
      const replace = name === 'start' || name === 'menu';
      const notice = [
        firstPanel && news ? 'Новости подключены. Отключить: /stop.' : '',
        firstPanel ? 'О хранении сообщений: /privacy.' : ''
      ].filter(Boolean).join('\n');
      if (result.status !== 'allowed') return locked(chat, result, isAdmin, undefined, replace, notice);
      if (name === 'catalog') return showPage(chat, 'all', 0);
      if (name === 'help') return display(chat, 'ℹ️ Как купить\n\n' + steps, [[homeButton]], 'link');
      return home(chat, isAdmin, undefined, notice, replace);
    }
    if (isAdmin) return admin.input(chat, message);
    if (!message.from.is_bot && !access.panel(chat)) {
      return display(chat, 'Откройте меню магазина.', [[homeButton]], 'store-menu');
    }
  }
}

export function createTelegramApi(token, signal) {
  async function api(method, payload) {
    let response;
    const deadline = AbortSignal.timeout(method === 'getUpdates' ? 38_000 : 10_000);
    try {
      const multipart = payload instanceof FormData;
      response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: multipart ? undefined : { 'content-type': 'application/json' },
        body: multipart ? payload : JSON.stringify(payload),
        signal: AbortSignal.any([signal, deadline])
      });
    } catch (error) {
      if (signal.aborted) throw error;
      const code = error.cause?.code;
      const safeCode = typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? code : null;
      const timeout = deadline.aborted || error.name === 'TimeoutError' ||
        ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'].includes(safeCode);
      const detail = timeout ? 'истекло время ожидания Telegram' : 'ошибка соединения с Telegram';
      const failure = new Error(method + ': ' + detail + (safeCode ? ' (' + safeCode + ')' : ''));
      failure.networkError = true;
      failure.timeout = timeout;
      throw failure;
    }
    const result = await response.json();
    if (!result.ok) {
      const description = result.description ?? '';
      if (method.startsWith('editMessage') && description.includes('message is not modified')) return;
      if (method === 'answerCallbackQuery' && description.includes('query is too old')) return;
      const error = new Error(method + ': Telegram Bot API ' + result.error_code +
        (result.error_code === 409 ? ' (проверьте webhook и другие экземпляры бота)' : ''));
      error.status = result.error_code;
      error.description = description;
      error.retryAfter = result.parameters?.retry_after;
      throw error;
    }
    return result.result;
  }
  api.downloadFile = async (id, maxBytes) => {
    try {
      const file = await api('getFile', { file_id: id });
      if (file.file_size > maxBytes || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(file.file_path ?? '') ||
          file.file_path.split('/').some(part => part === '.' || part === '..')) throw new Error();
      const response = await fetch('https://api.telegram.org/file/bot' + token + '/' + file.file_path, {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      });
      if (!response.ok || !response.body) throw new Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw new Error();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, size);
    } catch {
      throw new Error('Не удалось скачать файл из Telegram. Повторите отправку файла до 512 КБ.');
    }
  };
  return api;
}

export async function runBot({ api, catalog, webappUrl, adminIds, purchase, signal }) {
  const bot = await api('getMe', {});
  await api('setMyCommands', { commands: [
    { command: 'start', description: 'Открыть магазин' },
    { command: 'menu', description: 'Отправить новое меню' },
    { command: 'catalog', description: 'Посмотреть каталог' },
    { command: 'help', description: 'Как купить на FunPay' },
    { command: 'id', description: 'Узнать свой Telegram ID' },
    { command: 'stop', description: 'Отписаться от рассылки' },
    { command: 'privacy', description: 'Как хранятся сообщения' }
  ] });
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Витрина', web_app: { url: webappUrl } } });
  console.log('Telegram-бот запущен.');
  const handle = botHandler({ api, catalog, webappUrl, adminIds, botUserId: bot.id, purchase });
  const background = [
    runBroadcasts({ api, audience: catalog.audience, signal }),
    runJournalCleanup({ api, journal: catalog.journal, signal })
  ];
  let offset = 0;
  let failures = 0;
  let shortPollUntil = 0;
  while (!signal.aborted) {
    try {
      const updates = await api('getUpdates', { offset, timeout: Date.now() < shortPollUntil ? 10 : 25,
        allowed_updates: ['message', 'callback_query', 'my_chat_member'] });
      failures = 0;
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
      if (error.timeout && error.message.startsWith('getUpdates:')) shortPollUntil = Date.now() + 300_000;
      failures++;
      console.error(error.message);
      const seconds = error.retryAfter ?? (error.networkError ? Math.min(3 * 2 ** (failures - 1), 30) : 3);
      await pause(seconds * 1000, undefined, { signal }).catch(() => {});
    }
  }
  await Promise.all(background);
}
