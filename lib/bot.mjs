import { setTimeout as pause } from 'node:timers/promises';
import { parseLot, platforms, validId } from './catalog.mjs';
import { blue, createAdmin } from './admin.mjs';
import { runBroadcasts } from './audience.mjs';

const pageSize = 7;
const steps = 'Оплатите покупку в карточке лота FunPay. Получите плагин через заказ на площадке. После получения подтвердите сделку там же.';
export function botHandler({ api, catalog, webappUrl, adminIds }) {
  const { audience } = catalog;
  const appButton = blue('Открыть витрину', { web_app: { url: webappUrl } }, '🛍️');
  const subscribeButton = blue('Подписаться на новости', { callback_data: 'subscribe' }, '🔔');
  async function send(chatId, text, rows, art) {
    const common = { chat_id: chatId, ...(rows && { reply_markup: { inline_keyboard: rows } }) };
    if (art) {
      try {
        return await api('sendPhoto', { ...common, caption: text, photo: new URL('/art/' + art + '.jpg', webappUrl).href });
      } catch (error) {
        if (error.status !== 400) throw error;
      }
    }
    return api('sendMessage', { ...common, text, link_preview_options: { is_disabled: true } });
  }
  const admin = createAdmin({ catalog, audience, send, api });

  async function showPage(chatId, page, message) {
    const products = catalog.list();
    const last = Math.max(0, Math.ceil(products.length / pageSize) - 1);
    page = Math.min(page, last);
    const rows = products.slice(page * pageSize, (page + 1) * pageSize).map(product =>
      [blue(product.title + ' · ' + product.price, { callback_data: 'item:' + product.id }, product.platform === 'funpay' ? '🧩' : '📦')]);
    const navigation = [];
    if (page > 0) navigation.push(blue('Назад', { callback_data: 'page:' + (page - 1) }, '◀️'));
    if (page < last) navigation.push(blue('Дальше', { callback_data: 'page:' + (page + 1) }, '▶️'));
    if (navigation.length) rows.push(navigation);
    rows.push([appButton]);
    const text = products.length ? 'Каталог плагинов · ' + (page + 1) + '/' + (last + 1) : 'В каталоге пока нет плагинов.';
    if (!message) return send(chatId, text, rows, 'store');
    return api(message.photo ? 'editMessageCaption' : 'editMessageText', {
      chat_id: chatId, message_id: message.message_id, [message.photo ? 'caption' : 'text']: text,
      reply_markup: { inline_keyboard: rows }
    });
  }

  return async function handle(update) {
    const callback = update.callback_query;
    if (callback) {
      await api('answerCallbackQuery', { callback_query_id: callback.id });
      if (callback.message?.chat.type !== 'private') return;
      const chat = callback.message.chat.id;
      const sender = callback.from?.id;
      const data = callback.data ?? '';
      if (data.startsWith('admin:')) {
        if (adminIds.has(String(sender))) return admin.callback(chat, data.slice(6));
        return;
      }
      if (data === 'catalog') return showPage(chat, 0);
      if (data === 'help') return send(chat, steps, [[appButton]], 'link');
      if (data === 'subscribe' || data === 'unsubscribe') {
        if (!sender) return;
        const active = data === 'subscribe';
        audience.subscribe(sender, active);
        return send(chat, active ? 'Вы подписались на новости rezko store. Для отписки используйте /stop.' :
          'Вы отписались от рассылки.', active ? undefined : [[subscribeButton]], 'broadcast');
      }
      if (/^page:\d{1,8}$/.test(data)) {
        return showPage(chat, Number(data.slice(5)), callback.message);
      }
      const id = data.slice(5);
      if (!data.startsWith('item:') || !validId(id)) return;
      const item = catalog.get(id);
      if (!item) return send(chat, 'Этот плагин сейчас недоступен. Откройте /catalog, чтобы обновить список.');
      return send(chat, [item.title, platforms[item.platform] + ' · ' + item.price, item.description, steps].join('\n\n'),
        [[blue('Открыть лот на FunPay', { url: item.url }, '🔗')]], item.platform);
    }

    const message = update.message;
    if (message?.chat.type !== 'private' || typeof message.text !== 'string') return;
    const chat = message.chat.id;
    const sender = message.from?.id;
    const isAdmin = adminIds.has(String(sender));
    const command = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(message.text.trim());
    if (!command) {
      if (isAdmin) return admin.input(chat, message.text);
      return;
    }
    const [, name, argument = ''] = command;
    if (name === 'start') {
      const rows = [[appButton], [blue('Каталог в чате', { callback_data: 'catalog' }, '📋')],
        [blue('Как купить', { callback_data: 'help' }, 'ℹ️')], [subscribeButton]];
      if (isAdmin) rows.push([blue('Админ-панель', { callback_data: 'admin:home' }, '⚙️')]);
      return send(chat, 'rezko store — плагины для FunPay и Playerok. Выберите плагин в каталоге и откройте его лот на FunPay.', rows, 'store');
    }
    if (name === 'catalog') return showPage(chat, 0);
    if (name === 'help') return send(chat, steps + ' Вопросы по заказу можно задать продавцу в чате заказа на FunPay.', [[appButton]], 'link');
    if (name === 'stop' && sender) {
      audience.subscribe(sender, false);
      return send(chat, 'Вы отписались от рассылки.', [[subscribeButton]], 'broadcast');
    }
    if (name === 'id' && message.from) return send(chat, 'Ваш Telegram ID: ' + message.from.id);
    if (!isAdmin) return;
    if (name === 'admin' || name === 'cancel') return admin.home(chat);
    if (name === 'lots') return admin.list(chat);
    if (!['lot', 'link', 'show', 'hide'].includes(name)) return admin.input(chat, message.text);
    let response;
    try {
      if (name === 'lot') {
        const lot = parseLot(argument);
        catalog.save(lot);
        response = 'Карточка сохранена: ' + lot.id;
      } else if (name === 'link') {
        const parts = /^(\S+)\s+(\S+)$/.exec(argument);
        if (!parts || !validId(parts[1])) throw new Error('Формат: /link код ссылка');
        response = catalog.link(parts[1], parts[2]) ? 'Ссылка обновлена.' : 'Карточка с таким кодом не найдена.';
      } else {
        if (!validId(argument)) throw new Error('Формат: /' + name + ' код');
        response = catalog.show(argument, name === 'show') ?
          (name === 'show' ? 'Карточка опубликована.' : 'Карточка скрыта.') : 'Карточка с таким кодом не найдена.';
      }
    } catch (error) {
      response = error.code?.startsWith('ERR_SQLITE') ? 'Не удалось сохранить изменение. Проверьте журнал сервера.' : error.message;
    }
    return send(chat, response);
  };
}

export async function runBot({ token, catalog, webappUrl, adminIds, signal }) {
  async function api(method, payload) {
    let response;
    try {
      response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([signal, AbortSignal.timeout(38_000)])
      });
    } catch {
      throw new Error(method + ': не удалось связаться с Telegram.');
    }
    const result = await response.json();
    if (!result.ok) {
      const error = new Error(method + ': Telegram Bot API ' + result.error_code +
        (result.error_code === 409 ? ' (проверьте webhook и другие экземпляры бота)' : ''));
      error.status = result.error_code;
      error.retryAfter = result.parameters?.retry_after;
      if (['editMessageText', 'editMessageCaption'].includes(method) && result.description?.includes('message is not modified')) return;
      throw error;
    }
    return result.result;
  }

  await api('setMyCommands', { commands: [
    { command: 'start', description: 'Открыть магазин' },
    { command: 'catalog', description: 'Посмотреть каталог' },
    { command: 'help', description: 'Как купить на FunPay' },
    { command: 'id', description: 'Узнать свой Telegram ID' },
    { command: 'stop', description: 'Отписаться от рассылки' }
  ] });
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Витрина', web_app: { url: webappUrl } } });
  console.log('Telegram-бот запущен.');
  const handle = botHandler({ api, catalog, webappUrl, adminIds });
  const broadcasts = runBroadcasts({ api, audience: catalog.audience, signal });
  let offset = 0;
  while (!signal.aborted) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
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
