import { button } from './panel.mjs';

const pageSize = 6;
const buttonFor = (label, data, icon) => button(label, 'admin:journal:' + data, icon);
const adminHome = [button('Админ-панель', 'admin:home', '◀️')];
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' });
const status = { pending: 'ожидает удаления', deleted: 'удалено из чата', unavailable: 'Telegram не удалил сообщение' };
const preview = (text, max) => Array.from(text.replace(/\s+/g, ' ')).slice(0, max).join('');

export function createJournalPanel({ journal, display }) {
  function page(chat, index) {
    const records = journal.page(pageSize + 1, index * pageSize);
    const nav = [
      ...(index > 0 ? [buttonFor('Назад', 'list:' + (index - 1), '◀️')] : []),
      ...(records.length > pageSize ? [buttonFor('Дальше', 'list:' + (index + 1), '▶️')] : [])
    ];
    return display(chat, '💬 Входящие сообщения\n\nЖурнал хранится 30 дней.' +
      (records.length ? '' : '\nНа этой странице нет сообщений.'), [
      ...records.slice(0, pageSize).map(item => [
        buttonFor(item.chat + ' · ' + preview(item.body || 'Вложение', 31), 'read:' + item.id + ':0', '💬')
      ]),
      ...(nav.length ? [nav] : []), adminHome
    ], 'admin');
  }

  function item(chat, id, index, showPhoto) {
    const record = journal.get(id);
    if (!record) return page(chat, 0);
    const details = JSON.parse(record.details);
    const body = Array.from(record.body);
    const last = Math.max(0, Math.ceil(body.length / 400) - 1);
    index = Math.min(last, index);
    const text = [
      '💬 Пользователь ' + record.chat,
      date.format(record.sent * 1000) + ' МСК · ' + status[record.deletion],
      body.slice(index * 400, (index + 1) * 400).join('') || 'Сообщение без текста.',
      Object.keys(details).length ? 'Вложения: ' + Object.keys(details).join(', ') : ''
    ].filter(Boolean).join('\n\n');
    const nav = [
      ...(index ? [buttonFor('Назад', 'read:' + id + ':' + (index - 1), '◀️')] : []),
      ...(index < last ? [buttonFor('Следующая часть', 'read:' + id + ':' + (index + 1), '▶️')] : [])
    ];
    const photo = details.photo?.file_id;
    return display(chat, text, [
      ...(nav.length ? [nav] : []),
      ...(photo && !showPhoto ? [[buttonFor('Показать фото', 'photo:' + id + ':' + index, '🖼️')]] : []),
      [buttonFor('К журналу', 'list:0', '📋')], adminHome
    ], showPhoto && photo ? { fileId: photo } : 'admin');
  }

  return (chat, data) => {
    const [view, id, index] = data.split(':');
    if (view === 'list' && /^\d{1,8}$/.test(id)) return page(chat, Number(id));
    if (['read', 'photo'].includes(view) && /^[1-9]\d{0,14}$/.test(id) && /^\d{1,4}$/.test(index)) {
      return item(chat, Number(id), Number(index), view === 'photo');
    }
  };
}
