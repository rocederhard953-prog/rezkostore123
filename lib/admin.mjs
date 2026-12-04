import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { chatReference, inviteUrl, isMember } from './access.mjs';
import { button } from './panel.mjs';
import { funpayUrl, parseLot, validId } from './catalog.mjs';
import { createJournalPanel } from './journal-panel.mjs';
import { inspectLoader, loaderMaxBytes } from './loader.mjs';

const action = (text, data, icon) => button(text, 'admin:' + data, icon);
const back = [[action('Админ-панель', 'home', '◀️')]];
const channelBack = [[action('Канал и подписки', 'channels', '◀️')]];
const fields = [
  ['id', 'Введите код товара. Например, order-alert.'],
  ['title', 'Введите название плагина.'],
  ['price', 'Введите отображаемую цену. Например, 490 ₽.'],
  ['description', 'Введите описание плагина.'],
  ['url', 'Отправьте ссылку на публичный лот FunPay.']
];
const limits = { title: 70, price: 30, description: 420 };
const short = (value, length = 45) => value.length > length ? value.slice(0, length - 1) + '…' : value;

export function createAdmin({ catalog, audience, display, api, botUserId }) {
  const { access } = catalog;
  const journalPanel = createJournalPanel({ journal: catalog.journal, display });
  const drafts = new Map();

  function home(chat, notice) {
    drafts.delete(chat);
    const main = access.list().find(channel => channel.slot === 'main');
    return display(chat, [notice, '⚙️ Админ-панель · rezko store',
      'Товаров: ' + catalog.all().length + '  ·  Подписчиков рассылки: ' + audience.count(),
      main ? 'Основной канал: ' + short(main.title, 100) : 'Настройте основной канал, чтобы открыть магазин.'].filter(Boolean).join('\n\n'), [
      [action('Новый товар', 'new', '➕'), action('Каталог', 'lots:0', '📋')],
      [action('Канал и подписки', 'channels', '🔐'), action('Рассылка', 'broadcast', '📣')],
      [action('Обновить загрузчик', 'loader', '↻')],
      [action('Журнал сообщений', 'journal:list:0', '💬'), action('Аватар бота', 'avatar', '🖼️')],
      [button('Меню магазина', 'home', '🏠')]
    ], 'admin');
  }

  function channels(chat, notice) {
    drafts.delete(chat);
    const main = access.list().find(channel => channel.slot === 'main');
    return display(chat, [notice, '🔐 Обязательная подписка',
      main ? 'Основной канал: ' + short(main.title, 100) : 'Основной канал ещё не настроен.',
      'Для доступа покупатель должен состоять в основном и во всех дополнительных каналах.'].filter(Boolean).join('\n\n'), [
      [action(main ? 'Заменить основной канал' : 'Настроить основной канал', 'set:main', '📌')],
      ...(main ? [[action('Добавить канал', 'set:extra', '➕'), action('Управлять каналами', 'channel-list:0', '📋')]] : []),
      ...back
    ], 'link');
  }

  function chooseChannel(chat, slot) {
    drafts.set(chat, { type: 'reference', slot });
    return display(chat, '📌 Подключение канала\n\nСделайте бота администратором канала. Выберите канал в списке, пришлите @username или числовой ID (-100…). Можно также переслать публикацию из канала.', [
      ...access.known().map(channel => [action(short(channel.title), 'pick:' + channel.chat, '📢')]), ...channelBack
    ], 'link');
  }

  async function resolveChannel(chat, draft, reference) {
    let info, botStatus;
    try {
      info = await api('getChat', { chat_id: reference });
      if (info.type === 'channel') {
        botStatus = await api('getChatMember', { chat_id: info.id, user_id: botUserId });
      }
    } catch {
      return display(chat, 'Не удалось открыть канал. Проверьте ID и добавьте бота в администраторы.', channelBack, 'link');
    }
    if (info.type !== 'channel' || !isMember(botStatus) || !['administrator', 'creator'].includes(botStatus.status)) {
      return display(chat, 'Нужен Telegram-канал, в котором бот назначен администратором. После изменения прав отправьте ID ещё раз.', channelBack, 'link');
    }
    const channel = { chat: String(info.id), title: info.title || String(info.id), username: info.username };
    const slot = draft.slot === 'main' ? 'main' : channel.chat;
    const existing = access.list().find(item => item.chat === channel.chat);
    if (existing && existing.slot !== slot) {
      return channels(chat, 'Этот канал уже подключён. Чтобы сделать дополнительный канал основным, сначала уберите его из дополнительных.');
    }
    drafts.set(chat, { type: 'invite', slot, channel });
    return display(chat, '🔗 ' + short(channel.title, 100) + '\n\n' +
      (channel.username ? 'Отправьте ссылку-приглашение или нажмите «Публичная ссылка».' :
        'Отправьте действующую ссылку-приглашение вида https://t.me/+код или https://t.me/joinchat/код.'),
    [...(channel.username ? [[action('Публичная ссылка', 'public-link', '🔗')]] : []), ...channelBack], 'link');
  }

  async function saveInvite(chat, draft, text) {
    let url;
    try {
      url = inviteUrl(text, draft.channel.username);
    } catch (error) {
      return display(chat, error.message, channelBack, 'link');
    }
    if (draft.type === 'change-invite') {
      const current = access.list().find(item => item.slot === draft.slot);
      if (current?.chat !== draft.channel.chat) return channels(chat, 'Настройки канала изменились. Выберите канал снова.');
      access.updateLink(draft.slot, url);
    } else {
      if (access.list().some(item => item.chat === draft.channel.chat && item.slot !== draft.slot)) {
        return channels(chat, 'Канал уже подключён в другой роли. Обновите список каналов.');
      }
      access.save(draft.slot, { ...draft.channel, url });
    }
    return channels(chat, 'Канал сохранён. Доступ проверяется по текущему списку каналов.');
  }

  function listPage(chat, items, page, kind, label) {
    const last = Math.max(0, Math.ceil(items.length / 6) - 1);
    page = Math.min(page, last);
    const nav = [
      ...(page ? [action('Назад', kind + ':' + (page - 1), '◀️')] : []),
      ...(page < last ? [action('Дальше', kind + ':' + (page + 1), '▶️')] : [])
    ];
    return display(chat, label + (items.length ? '\n' + (page + 1) + ' из ' + (last + 1) : '\nСписок пуст.'), [
      ...items.slice(page * 6, (page + 1) * 6).map(item => [item]),
      ...(nav.length ? [nav] : []), ...(kind === 'channel-list' ? channelBack : back)
    ], kind === 'channel-list' ? 'link' : 'admin');
  }

  function list(chat, page = 0) {
    return listPage(chat, catalog.all().map(item => action(short(item.title) + (item.visible ? '' : ' · скрыт'),
      'lot:' + item.id, '📦')), page, 'lots', '📋 Товары');
  }

  function lotCard(chat, id, notice) {
    const item = catalog.all().find(value => value.id === id);
    if (!item) return list(chat);
    return display(chat, [notice, item.title, 'Код: ' + id + ' · ' + item.price,
      item.visible ? 'В каталоге' : 'Скрыт', item.url || 'Ссылка на покупку пока не добавлена.'].filter(Boolean).join('\n\n'), [
      [action(item.url ? 'Изменить ссылку' : 'Добавить ссылку', 'link:' + id, '🔗')],
      [action(item.visible ? 'Скрыть' : 'Вернуть в каталог', (item.visible ? 'hide:' : 'show:') + id, item.visible ? '◼️' : '👁️')],
      [action('К списку товаров', 'lots:0', '◀️')]
    ], item.platform);
  }

  function channelCard(chat, slot, confirm = false) {
    const channel = access.list().find(item => item.slot === slot);
    if (!channel) return channels(chat);
    return display(chat, [confirm ? 'Убрать требование подписки?' : '🔐 ' + short(channel.title, 100),
      slot === 'main' ? 'Основной канал' : 'Дополнительный канал', 'ID: ' + channel.chat, channel.url].join('\n\n'), [
      ...(confirm ? [[action('Убрать требование', 'remove:' + slot, '✖️')]] : [
        [action('Изменить ссылку', 'invite:' + slot, '🔗')],
        ...(slot === 'main' ? [] : [[action('Убрать из обязательных', 'confirm-remove:' + slot, '✖️')]])
      ]), ...channelBack
    ], 'link');
  }

  function broadcastPreview(chat, draft, page = 0) {
    page = Math.min(page, draft.pages.length - 1);
    return display(chat, '📣 Предпросмотр ' + (page + 1) + '/' + draft.pages.length + '\n' +
      'Активных подписчиков сейчас: ' + audience.count() + '\n\n' + draft.pages[page], [
      ...(draft.pages.length > 1 ? [[
        ...(page ? [action('Назад', 'preview:' + (page - 1), '◀️')] : []),
        ...(page + 1 < draft.pages.length ? [action('Дальше', 'preview:' + (page + 1), '▶️')] : [])
      ]] : []), [action('Отправить всем', 'send:' + draft.id, '📣')], ...back
    ], 'broadcast');
  }

  function broadcast(chat, notice) {
    drafts.set(chat, { type: 'broadcast' });
    const result = audience.latest(chat);
    return display(chat, [notice, '📣 Рассылка',
      result && ('Последняя: доставлено ' + result.sent + ', пропущено ' + result.skipped + ', в очереди ' + result.pending + '.'),
      'Отправьте текст до 3500 символов. Публикация начнётся после подтверждения.'].filter(Boolean).join('\n\n'),
    [[action('Обновить статус', 'broadcast', '🔄')], ...back], 'broadcast');
  }

  async function callback(chat, data) {
    const [name, param] = data.split(':', 2);
    const draft = drafts.get(chat);
    if (name === 'journal') {
      drafts.delete(chat);
      return journalPanel(chat, data.slice('journal:'.length));
    }
    if (name === 'home') return home(chat);
    if (name === 'loader') {
      drafts.set(chat, { type: 'loader-input' });
      return display(chat, 'Загрузчик Rezko · ' + catalog.loader.current().version +
        '\n\nПришлите новый .py как файл. После проверки появится кнопка публикации.', back, 'admin');
    }
    if (name === 'loader-publish' && draft?.type === 'loader-confirm' && draft.id === param) {
      if (catalog.loader.current().version !== draft.previous) {
        return home(chat, 'Версию загрузчика уже изменили. Загрузите файл снова.');
      }
      const version = catalog.loader.publish(draft.release.content);
      return home(chat, 'Загрузчик ' + version + ' опубликован. Кнопка в магазине уже выдаёт этот файл.');
    }
    if (name === 'avatar') {
      drafts.delete(chat);
      return display(chat, '🖼️ Аватар rezko store\n\nУстановить это изображение в профиль бота?',
        [[action('Установить аватар', 'set-avatar', '✅')], ...back], 'avatar');
    }
    if (name === 'set-avatar') {
      const form = new FormData();
      form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }));
      form.append('avatar', await openAsBlob(new URL('../public/art/avatar.jpg', import.meta.url), { type: 'image/jpeg' }), 'rezko-store.jpg');
      try {
        await api('setMyProfilePhoto', form);
      } catch {
        return home(chat, 'Не удалось установить аватар. Попробуйте ещё раз или загрузите изображение через BotFather.');
      }
      return home(chat, 'Аватар установлен.');
    }
    if (name === 'channels') return channels(chat);
    if (name === 'set' && ['main', 'extra'].includes(param)) return chooseChannel(chat, param);
    if (name === 'pick' && draft?.type === 'reference') return resolveChannel(chat, draft, param);
    if (name === 'public-link' && ['invite', 'change-invite'].includes(draft?.type)) return saveInvite(chat, draft, '-');
    if (name === 'channel-list' && /^\d+$/.test(param)) {
      drafts.delete(chat);
      return listPage(chat, access.list().map(item => action(short(item.title) + (item.slot === 'main' ? ' · основной' : ''),
        'channel:' + item.slot, '📢')), Number(param), 'channel-list', '📋 Обязательные каналы');
    }
    if (name === 'channel' || name === 'confirm-remove') return channelCard(chat, param, name === 'confirm-remove');
    if (name === 'remove') {
      access.remove(param);
      return channels(chat, 'Список обязательных каналов обновлён.');
    }
    if (name === 'invite') {
      const item = access.list().find(value => value.slot === param);
      if (!item) return channels(chat);
      let username;
      try {
        username = (await api('getChat', { chat_id: item.chat })).username;
      } catch {
        return channels(chat, 'Не удалось открыть канал. Проверьте права бота.');
      }
      drafts.set(chat, { type: 'change-invite', slot: item.slot, channel: { chat: item.chat, username } });
      return display(chat, 'Отправьте новую ссылку для канала «' + short(item.title, 100) + '».',
        [...(username ? [[action('Публичная ссылка', 'public-link', '🔗')]] : []), ...channelBack], 'link');
    }
    if (name === 'new') {
      drafts.set(chat, { type: 'platform' });
      return display(chat, '📦 Новый товар\n\nДля какой площадки предназначен плагин?', [
        [action('FunPay', 'funpay', '🧩'), action('Playerok', 'playerok', '📦')], ...back
      ]);
    }
    if (['funpay', 'playerok'].includes(name) && draft?.type === 'platform') {
      drafts.set(chat, { type: 'lot-input', step: 0, values: { platform: name } });
      return display(chat, 'Новый товар · 1/5\n\n' + fields[0][1], back, name);
    }
    if (name === 'lots' && /^\d+$/.test(param)) {
      drafts.delete(chat);
      return list(chat, Number(param));
    }
    if (name === 'lot') return lotCard(chat, param);
    if (name === 'link' && catalog.all().some(item => item.id === param)) {
      drafts.set(chat, { type: 'lot-link', id: param });
      return display(chat, '🔗 Отправьте адрес лота FunPay, ссылку на его редактирование или номер лота для товара ' + param + '.', back, 'link');
    }
    if ((name === 'hide' || name === 'show') && validId(param ?? '')) {
      catalog.show(param, name === 'show');
      return lotCard(chat, param);
    }
    if (name === 'broadcast') return broadcast(chat);
    if (name === 'preview' && draft?.type === 'confirm' && /^\d+$/.test(param)) return broadcastPreview(chat, draft, Number(param));
    if (name === 'send' && draft?.type === 'confirm' && param === draft.id) {
      audience.start(draft.id, chat, draft.body);
      return broadcast(chat, 'Рассылка поставлена в очередь.');
    }
  }

  async function input(chat, message) {
    const draft = drafts.get(chat);
    if (!draft) return;
    const value = message.text?.trim() ?? '';
    if (draft.type === 'loader-input') {
      const file = message.document;
      if (!file?.file_name?.toLowerCase().endsWith('.py') || !file.file_id || file.file_size > loaderMaxBytes) {
        return display(chat, 'Пришлите загрузчик Rezko как файл .py до 512 КБ.', back, 'admin');
      }
      let release;
      try {
        release = inspectLoader(await api.downloadFile(file.file_id, loaderMaxBytes));
      } catch (error) {
        return display(chat, error.message, back, 'admin');
      }
      if (drafts.get(chat) !== draft) return;
      const previous = catalog.loader.current().version;
      if (release.version === previous) return display(chat, 'Укажите новый номер VERSION в файле загрузчика.', back, 'admin');
      const ready = { type: 'loader-confirm', release, previous, id: randomUUID() };
      drafts.set(chat, ready);
      return display(chat, 'Новый загрузчик\n\nСейчас: ' + previous + '\nПосле публикации: ' + release.version, [
        [action('Опубликовать ' + release.version, 'loader-publish:' + ready.id)], ...back
      ], 'admin');
    }
    if (draft.type === 'reference') {
      const origin = message.forward_origin;
      let reference;
      try {
        reference = origin?.type === 'channel' ? origin.chat.id : chatReference(value);
      } catch (error) {
        return display(chat, error.message, channelBack, 'link');
      }
      return resolveChannel(chat, draft, reference);
    }
    if (['invite', 'change-invite'].includes(draft.type)) return saveInvite(chat, draft, value);
    if (draft.type === 'lot-input') {
      const [field, prompt] = fields[draft.step];
      if (!value || value.includes('|') || value.length > (limits[field] ?? 1024) ||
          (field === 'id' && !validId(value))) return display(chat, 'Проверьте значение. ' + prompt, back, draft.values.platform);
      try {
        draft.values[field] = field === 'url' ? funpayUrl(value) : value;
      } catch (error) {
        return display(chat, error.message, back, draft.values.platform);
      }
      draft.step += 1;
      if (draft.step < fields.length) {
        return display(chat, 'Новый товар · ' + (draft.step + 1) + '/5\n\n' + fields[draft.step][1], back, draft.values.platform);
      }
      const { id, platform, title, price, url, description } = draft.values;
      catalog.save(parseLot([id, platform, title, price, url, description].join('|')));
      drafts.delete(chat);
      return lotCard(chat, id, 'Карточка сохранена.');
    }
    if (draft.type === 'lot-link') {
      try {
        if (!catalog.link(draft.id, message.text ?? message.caption ?? '')) return list(chat);
      } catch (error) {
        return display(chat, error.message, back, 'link');
      }
      drafts.delete(chat);
      return lotCard(chat, draft.id, 'Ссылка обновлена.');
    }
    if (draft.type === 'broadcast') {
      if (!value || value.length > 3500) return broadcast(chat, 'Введите текст до 3500 символов.');
      if (!audience.count()) return broadcast(chat, 'Сейчас нет подписчиков для рассылки.');
      const characters = Array.from(value);
      const pages = [];
      for (let index = 0; index < characters.length; index += 440) pages.push(characters.slice(index, index + 440).join(''));
      const confirmation = { type: 'confirm', body: value, id: randomUUID(), pages };
      drafts.set(chat, confirmation);
      return broadcastPreview(chat, confirmation);
    }
  }

  return { home, callback, input, list, clear: chat => drafts.delete(chat) };
}
