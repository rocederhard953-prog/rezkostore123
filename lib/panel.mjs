import { openAsBlob } from 'node:fs';

export const blue = (text, action, icon) => ({ text: (icon ? icon + ' ' : '') + text, ...action });
export const button = (text, data, icon) => blue(text, { callback_data: data }, icon);
const sectionArt = new Set(['store', 'admin', 'link', 'broadcast', 'funpay', 'playerok']);

async function photoRequest(asset, fields, edit) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  const file = await openAsBlob(new URL('../public/art/' + asset + '.jpg', import.meta.url), { type: 'image/jpeg' });
  form.set('photo', file, asset + '.jpg');
  if (edit) form.set('media', JSON.stringify({ type: 'photo', media: 'attach://photo', caption: form.get('caption') }));
  if (edit) form.delete('caption');
  return form;
}

export function createPanel(api, access, journal) {
  return async function display(chat, text, rows = [], art = 'store', fallbackMessage, replace = false) {
    let panel = access.panel(chat);
    if (!panel && fallbackMessage) {
      panel = { message: fallbackMessage.message_id, art: fallbackMessage.photo ? 'unknown' : null };
    }
    const keyboard = { inline_keyboard: rows };
    const asset = typeof art === 'string' ? (sectionArt.has(art) ? 'store-panels' : art) : null;
    const artKey = asset ? 'image:' + asset : 'file:' + art.fileId;
    if (panel && !replace) {
      const common = { chat_id: chat, message_id: panel.message, reply_markup: keyboard };
      try {
        if (panel.art === artKey) {
          await api('editMessageCaption', { ...common, caption: text });
        } else {
          const payload = asset ? await photoRequest(asset, { ...common, caption: text }, true) :
            { ...common, media: { type: 'photo', media: art.fileId, caption: text } };
          await api('editMessageMedia', payload);
          access.panelSave(chat, panel.message, artKey);
        }
        return;
      } catch (error) {
        if (error.status !== 400) throw error;
      }
    }

    let message;
    let sentAsPhoto = true;
    try {
      const fields = { chat_id: chat, caption: text, reply_markup: keyboard };
      message = await api('sendPhoto', asset ? await photoRequest(asset, fields, false) : { ...fields, photo: art.fileId });
    } catch (error) {
      if (error.status !== 400) throw error;
      if (asset) console.warn('Telegram отклонил обложку ' + asset + ': ' + (error.description ?? error.message));
      message = await api('sendMessage', { chat_id: chat, text, reply_markup: keyboard, link_preview_options: { is_disabled: true } });
      sentAsPhoto = false;
    }
    access.panelSave(chat, message.message_id, sentAsPhoto ? artKey : null);
    if (panel && panel.message !== message.message_id) {
      journal.removeMessage(chat, panel.message);
      await api('editMessageReplyMarkup', { chat_id: chat, message_id: panel.message,
        reply_markup: { inline_keyboard: [] } }).catch(() => {});
    }
  };
}
