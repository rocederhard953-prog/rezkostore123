export const blue = (text, action, icon) => ({ text: (icon ? icon + ' ' : '') + text, style: 'primary', ...action });
export const button = (text, data, icon) => blue(text, { callback_data: data }, icon);

export function createPanel(api, access, journal, webappUrl) {
  return async function display(chat, text, rows = [], art = 'store', fallbackMessage, replace = false) {
    let panel = access.panel(chat);
    if (!panel && fallbackMessage) {
      panel = { message: fallbackMessage.message_id, art: fallbackMessage.photo ? 'unknown' : null };
    }
    const keyboard = { inline_keyboard: rows };
    const photo = typeof art === 'string' ? new URL('/art/' + art + '.jpg', webappUrl).href : art.fileId;
    const artKey = typeof art === 'string' ? art : 'file:' + art.fileId;
    if (panel && !replace) {
      const common = { chat_id: chat, message_id: panel.message, reply_markup: keyboard };
      try {
        if (panel.art === artKey) {
          await api('editMessageCaption', { ...common, caption: text });
        } else {
          try {
            await api('editMessageMedia', { ...common, media: { type: 'photo', media: photo, caption: text } });
            access.panelSave(chat, panel.message, artKey);
          } catch (error) {
            if (error.status !== 400) throw error;
            if (panel.art) {
              await api('editMessageCaption', { ...common, caption: text });
            } else {
              await api('editMessageText', { ...common, text, link_preview_options: { is_disabled: true } });
            }
          }
        }
        return;
      } catch (error) {
        if (error.status !== 400) throw error;
      }
    }

    let message;
    let sentAsPhoto = true;
    try {
      message = await api('sendPhoto', { chat_id: chat, caption: text, photo, reply_markup: keyboard });
    } catch (error) {
      if (error.status !== 400) throw error;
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
