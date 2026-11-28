import { randomUUID } from 'node:crypto';
import { deliverBroadcast } from './audience.mjs';
import { funpayUrl, parseLot, validId } from './catalog.mjs';

export const blue = (text, action, icon) => ({ text: (icon ?? '▪️') + ' ' + text, style: 'primary', ...action });
const button = (text, name, icon) => blue(text, { callback_data: 'admin:' + name }, icon);
const cancel = [[button('Отмена', 'home', '✖️')]];
const fields = [
  ['id', 'Введите код товара латинскими буквами, цифрами и дефисами. Например, order-alert.'],
  ['title', 'Введите название плагина.'],
  ['price', 'Введите отображаемую цену. Например, 490 ₽.'],
  ['description', 'Введите описание плагина.'],
  ['url', 'Отправьте ссылку на публичный лот FunPay.']
];
const limits = { title: 70, price: 30, description: 420 };

export function createAdmin({ catalog, audience, send, api }) {
  const drafts = new Map();

  function home(chat) {
    drafts.delete(chat);
    return send(chat, 'Админ-панель rezko store\nПодписчиков: ' + audience.count(), [
      [button('Создать товар', 'new', '➕')], [button('Изменить ссылку', 'link', '🔗')],
      [button('Товары и видимость', 'list', '📋')], [button('Рассылка', 'broadcast', '📣')]
    ], 'admin');
  }

  async function callback(chat, action) {
    if (action === 'home') return home(chat);
    if (action === 'new') {
      drafts.set(chat, { type: 'platform' });
      return send(chat, 'Для какой площадки предназначен плагин?', [
        [button('FunPay', 'funpay', '🧩'), button('Playerok', 'playerok', '📦')], ...cancel
      ], 'store');
    }
    if (['funpay', 'playerok'].includes(action) && drafts.get(chat)?.type === 'platform') {
      drafts.set(chat, { type: 'lot', step: 0, values: { platform: action } });
      return send(chat, fields[0][1], cancel, action);
    }
    if (action === 'link') {
      drafts.set(chat, { type: 'link-code' });
      return send(chat, 'Введите код карточки. Посмотреть коды можно через /lots.', cancel, 'link');
    }
    if (action === 'list') {
      drafts.delete(chat);
      return list(chat);
    }
    if (action === 'broadcast') {
      drafts.set(chat, { type: 'broadcast' });
      return send(chat, 'Отправьте текст рассылки одним сообщением. Перед отправкой вы увидите предпросмотр и число получателей.',
        cancel, 'broadcast');
    }
    const draft = drafts.get(chat);
    if (draft?.type === 'confirm' && action === 'send:' + draft.id) {
      audience.start(draft.id, chat, draft.body);
      drafts.delete(chat);
      return send(chat, 'Рассылка поставлена в очередь. После отправки бот покажет результат.', undefined, 'broadcast');
    }
  }

  async function list(chat) {
    const items = catalog.all();
    if (!items.length) return send(chat, 'Карточек пока нет.', [[button('Создать товар', 'new', '➕')], ...cancel], 'store');
    for (let index = 0; index < items.length; index += 20) {
      const lines = items.slice(index, index + 20).map(item =>
        item.id + ' · ' + (item.visible ? 'виден' : 'скрыт') + ' · ' + item.title);
      await send(chat, lines.join('\n'));
    }
    return send(chat, 'Скрыть карточку: /hide код\nПоказать снова: /show код\nРедактировать карточку: /lot код | площадка | название | цена | ссылка | описание',
      [[button('Изменить ссылку', 'link', '🔗')], [button('Панель', 'home', '⚙️')]], 'admin');
  }

  async function input(chat, text) {
    const draft = drafts.get(chat);
    if (!draft) return;
    const value = text.trim();
    if (draft.type === 'lot') {
      const [field, prompt] = fields[draft.step];
      if (!value || value.includes('|') || value.length > (limits[field] ?? 1024) ||
          (field === 'id' && !validId(value))) return send(chat, 'Проверьте значение и попробуйте ещё раз. ' + prompt, cancel);
      try {
        draft.values[field] = field === 'url' ? funpayUrl(value) : value;
      } catch (error) {
        return send(chat, error.message, cancel);
      }
      draft.step += 1;
      if (draft.step < fields.length) return send(chat, fields[draft.step][1], cancel);
      const { id, platform, title, price, url, description } = draft.values;
      catalog.save(parseLot([id, platform, title, price, url, description].join('|')));
      drafts.delete(chat);
      return send(chat, 'Карточка сохранена: ' + id + '. ' + (catalog.get(id) ? 'Она доступна в боте и Mini App.' :
        'Карточка скрыта. Чтобы вернуть её в каталог, используйте /show ' + id + '.'),
        [[button('Панель', 'home', '⚙️')]], platform);
    }
    if (draft.type === 'link-code') {
      if (!catalog.all().some(item => item.id === value)) return send(chat, 'Код не найден. Попробуйте ещё раз.', cancel);
      drafts.set(chat, { type: 'link-url', id: value });
      return send(chat, 'Отправьте новую ссылку на лот FunPay.', cancel);
    }
    if (draft.type === 'link-url') {
      try {
        if (!catalog.link(draft.id, value)) return send(chat, 'Карточка не найдена.', cancel);
      } catch (error) {
        return send(chat, error.message, cancel);
      }
      drafts.delete(chat);
      return send(chat, 'Ссылка обновлена в боте и Mini App.', [[button('Панель', 'home', '⚙️')]], 'link');
    }
    if (draft.type === 'broadcast') {
      if (!value || value.length > 3500) return send(chat, 'Введите текст до 3500 символов.', cancel);
      const count = audience.count();
      if (!count) return send(chat, 'Сейчас нет подписчиков для рассылки.', cancel);
      const id = randomUUID();
      await send(chat, 'Предпросмотр рассылки. Подписчиков сейчас: ' + count + '.', undefined, 'broadcast');
      await deliverBroadcast(api, chat, value);
      drafts.set(chat, { type: 'confirm', body: value, id });
      return send(chat, 'Отправить этот текст всем активным подписчикам?', [[button('Отправить всем', 'send:' + id, '📣')], ...cancel]);
    }
  }

  return { home, callback, input, list, clear: chat => drafts.delete(chat) };
}
