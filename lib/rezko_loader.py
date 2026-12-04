"""Buyer-side Cardinal plugin and Telegram menu."""

import base64
import hashlib
import io
import json
import logging
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path

from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class APIError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def call(route, body, token, *, base=None):
    base = (base or os.environ.get("REZKO_URL", "")).rstrip("/")
    url = urlsplit(base)
    if (url.username or url.password or url.query or url.fragment or not url.hostname
            or not (url.scheme == "https" or (
                url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")))):
        raise APIError("Укажите адрес магазина REZKO_URL с HTTPS.")
    if not token:
        raise APIError("Не задан ключ подключения к магазину.")
    request = Request(base + "/v1/" + route, json.dumps(body).encode(), {
        "Authorization": "Bearer " + token, "Content-Type": "application/json",
    })
    try:
        with build_opener(NoRedirect()).open(request, timeout=25) as response:
            data = response.read(25 * 1024 * 1024 + 1)
            if len(data) > 25 * 1024 * 1024:
                raise ValueError
            return json.loads(data)
    except HTTPError as error:
        with error:
            try:
                explanation = json.loads(error.read(8192))["error"]
            except (ValueError, KeyError, TypeError):
                explanation = f"Ошибка магазина ({error.code})."
        raise APIError(explanation) from None
    except (OSError, ValueError):
        raise APIError("Не удалось получить ответ от магазина Rezko.") from None

NAME = "Rezko"
VERSION = "1.0.4"
DESCRIPTION = "Активация и установка купленных плагинов."
CREDITS = "Rezko"
UUID = "6ec676fd-2b90-4da0-9321-9f0bb1093d1b"
SETTINGS_PAGE = False
BIND_TO_DELETE = None
DATA = Path("storage/rezko")
MAX_EXPANDED = 24 * 1024 * 1024
LOCK = threading.RLock()
SLUG = re.compile(r"[a-z][a-z0-9_-]{0,39}")
VERSION_ID = re.compile(r"[0-9][A-Za-z0-9.+_-]{0,31}")
KEY = re.compile(r"RZ-[A-Za-z0-9_-]{32}")
LOG = logging.getLogger("rezko.loader")


def installation_token():
    with LOCK:
        DATA.mkdir(parents=True, exist_ok=True)
        path = DATA / "installation"
        if path.exists():
            return path.read_text(encoding="ascii").strip()
        # Preserve the identity of installations that used the earlier prototype.
        previous = Path("storage/plugin_shop/installation")
        token = previous.read_text(encoding="ascii").strip() if previous.is_file() else secrets.token_urlsafe(32)
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="ascii") as file:
            file.write(token)
        return token


STORE_URL = 'https://bot-1796309303-5788-n1kky.bothost.tech'
STORE_PUBLIC_KEY = 'AQaXRz8EDlLg+Zoq3sPGpmt5hmrSnU6QwiX5yL41fCE='


def public_setting(_name, variable):
    if variable == "REZKO_URL":
        return STORE_URL or os.environ.get(variable, "")
    return STORE_PUBLIC_KEY or os.environ.get(variable, "")


def buyer_api(route, **body):
    return call(route, body, installation_token(), base=public_setting("url", "REZKO_URL"))


def trusted_public_key():
    configured = public_setting("public_key", "REZKO_PUBLIC_KEY")
    if configured:
        return configured
    url = public_setting("url", "REZKO_URL")
    if not url.startswith("https://"):
        raise APIError("Для получения ключа подписи нужен HTTPS.")
    # The first key comes from the fixed shop origin. Keep it across updates.
    with LOCK:
        DATA.mkdir(parents=True, exist_ok=True)
        path = DATA / "shop_public_key"
        if path.is_file():
            return path.read_text(encoding="ascii").strip()
        key = buyer_api("shop").get("public_key", "")
        try:
            if len(base64.b64decode(key, validate=True)) != 32:
                raise ValueError
        except (ValueError, TypeError):
            raise APIError("Магазин не предоставил публичный ключ подписи.") from None
        try:
            with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="ascii") as file:
                file.write(key)
        except FileExistsError:
            return path.read_text(encoding="ascii").strip()
        return key


def entry_file(slug):
    if not SLUG.fullmatch(slug):
        raise APIError("Сервер прислал неверный код плагина.")
    return Path("plugins") / f"rezko_managed_{slug}.py"


def verify_signature(public_key, signature, payload):
    if len(public_key) != 32 or len(signature) != 64:
        raise APIError("Сервер прислал неверный ключ или подпись пакета.")
    try:
        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    except ImportError:
        executable = shutil.which("openssl")
        if not executable:
            raise APIError("Для проверки подписи установите cryptography в окружение Cardinal или добавьте OpenSSL.") from None
        with tempfile.TemporaryDirectory(prefix="rezko-signature-") as directory:
            root = Path(directory)
            # RFC 8410 SubjectPublicKeyInfo header for a raw Ed25519 public key.
            (root / "key.der").write_bytes(bytes.fromhex("302a300506032b6570032100") + public_key)
            (root / "signature").write_bytes(signature)
            (root / "payload").write_bytes(payload)
            try:
                result = subprocess.run(
                    [executable, "pkeyutl", "-verify", "-rawin", "-pubin", "-keyform", "DER",
                     "-inkey", str(root / "key.der"), "-sigfile", str(root / "signature"),
                     "-in", str(root / "payload")],
                    capture_output=True, timeout=10, check=False,
                )
            except (OSError, subprocess.TimeoutExpired):
                raise APIError("Не удалось запустить OpenSSL. Установите cryptography в окружение Cardinal.") from None
        if result.returncode:
            if b"unknown option" in result.stderr.lower() or b"invalid option" in result.stderr.lower():
                raise APIError("Для проверки подписи нужен OpenSSL 3 или библиотека cryptography.")
            raise APIError("Подпись пакета не прошла проверку.")
        return
    try:
        Ed25519PublicKey.from_public_bytes(public_key).verify(signature, payload)
    except (ValueError, InvalidSignature):
        raise APIError("Подпись пакета не прошла проверку.") from None


def install(slug, release):
    target = entry_file(slug)
    version = release["version"]
    if not VERSION_ID.fullmatch(version):
        raise APIError("Неверная версия пакета.")
    try:
        package = base64.b64decode(release["package"], validate=True)
        signature = base64.b64decode(release["signature"], validate=True)
        public_key = base64.b64decode(trusted_public_key(), validate=True)
        digest = hashlib.sha256(package).hexdigest()
        payload = f"rezko-v1\n{slug}\n{version}\n{digest}".encode("ascii")
        verify_signature(public_key, signature, payload)
    except (ValueError, TypeError, KeyError):
        raise APIError("Сервер прислал пакет в неверном формате.") from None

    with LOCK, zipfile.ZipFile(io.BytesIO(package)) as archive:
        members = archive.infolist()
        if not members or len(members) > 160 or sum(m.file_size for m in members) > MAX_EXPANDED:
            raise APIError("Размер распакованного плагина превышает лимит.")
        root = DATA / "releases" / slug
        root.mkdir(parents=True, exist_ok=True)
        # Keep release directories immutable while a running Cardinal may still use them.
        stage = Path(tempfile.mkdtemp(prefix="release-", dir=root))
        staged_shim = None
        try:
            entries = []
            seen = set()
            for member in members:
                name = member.filename.rstrip("/")
                parts = name.split("/")
                if (not name or name.casefold() in seen or (member.external_attr >> 16) & 0o170000 == 0o120000
                        or any(not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", part)
                               or part.endswith(".") or re.fullmatch(
                                   r"(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", part, re.I)
                               for part in parts)):
                    raise APIError("В архиве недопустимое имя файла.")
                seen.add(name.casefold())
                path = stage.joinpath(*parts)
                if member.is_dir():
                    path.mkdir(parents=True, exist_ok=True)
                    continue
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(archive.read(member))
                if len(parts) == 1 and path.suffix == ".py":
                    entries.append(path)
            if len(entries) != 1:
                raise APIError("В корне ZIP должен быть один входной .py.")
            source = entries[0]
            compile(source.read_bytes(), str(source), "exec")
            marker = f"# rezko-managed {version}"
            if target.exists() and not target.read_text(encoding="utf-8").startswith("# rezko-managed "):
                raise APIError("Имя файла уже занято другим плагином.")
            shim = (
                f"{marker}\n"
                "from pathlib import Path as _RezkoPath\n"
                "import sys as _rezko_sys\n"
                f"_rezko_source = _RezkoPath({source.as_posix()!r}).resolve()\n"
                "__file__ = str(_rezko_source)\n"
                "_rezko_sys.path.append(str(_rezko_source.parent))\n"
                "exec(compile(_rezko_source.read_bytes(), __file__, 'exec'))\n"
                f"__rezko_release__ = {version!r}\n"
            )
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent,
                                             suffix=".tmp", delete=False) as file:
                staged_shim = Path(file.name)
                file.write(shim)
            os.replace(staged_shim, target)
        except Exception:
            if staged_shim is not None:
                staged_shim.unlink(missing_ok=True)
            shutil.rmtree(stage, ignore_errors=True)
            raise
    return version


def plugin_status(cardinal, item):
    target = entry_file(item["slug"])
    if not target.is_file():
        return "⚪ Активирован ключ, нужна установка"
    with target.open(encoding="utf-8") as file:
        installed = file.readline().strip().removeprefix("# rezko-managed ")
    running = next((plugin for plugin in cardinal.plugins.values()
                    if str(plugin.path).replace("\\", "/") == target.as_posix()), None)
    if running and getattr(running.plugin, "__rezko_release__", None) == installed:
        status = "🟢 Активирован" if running.enabled else "⚪ Отключён в Cardinal"
    else:
        status = "🔄 Нужен перезапуск" if running or target.stat().st_mtime >= STARTED else "⚠️ Cardinal не загрузил плагин"
    if installed != item["latest"]:
        status += f" · ⬆️ {item['latest']}"
    return f"{status} · {installed}"


STARTED = time.time()


def register(cardinal, *_):
    tg = cardinal.telegram
    if tg is None:
        return
    from telebot.types import InlineKeyboardButton, InlineKeyboardMarkup

    bot = tg.bot
    sessions = {}
    busy = set()
    restart_pending = set()
    panel_messages = {}

    def allowed(message, user):
        return message.chat.type == "private" and user.id in tg.authorized_users

    def button(label, action):
        return InlineKeyboardButton(label, callback_data="rz:" + action)

    def panel(chat, message_id, text, rows, cover=None):
        keys = InlineKeyboardMarkup()
        for row in rows:
            keys.row(*row)
        from telebot.apihelper import ApiTelegramException

        message_id = message_id or panel_messages.get(chat)
        if message_id and not cover:
            try:
                bot.edit_message_text(text, chat, message_id, reply_markup=keys, parse_mode=None)
                panel_messages[chat] = message_id
                return message_id
            except ApiTelegramException as error:
                if "message is not modified" in str(error).lower():
                    return message_id
                if error.error_code != 400:
                    raise
        message = None
        if cover:
            try:
                media = io.BytesIO(base64.b64decode(cover, validate=True))
                media.name = "cover.jpg"
                message = bot.send_photo(chat, media, caption=text, reply_markup=keys, parse_mode=None)
            except ValueError:
                pass
            except ApiTelegramException as error:
                if error.error_code != 400:
                    raise
        if message is None:
            message = bot.send_message(chat, text, reply_markup=keys, parse_mode=None)
        new_id = getattr(message, "message_id", None)
        if new_id:
            panel_messages[chat] = new_id
            if message_id and message_id != new_id:
                try:
                    bot.delete_message(chat, message_id)
                except ApiTelegramException:
                    pass
        return new_id

    def cover_for(slug):
        try:
            return buyer_api("cover", slug=slug).get("cover")
        except APIError:
            return None

    def details(chat, msg, item, note=""):
        slug = item["slug"]
        status = plugin_status(cardinal, item)
        rows = []
        if "Нужен перезапуск" in status:
            with LOCK:
                restart_pending.add(slug)
            rows.append([button("Перезапустить Cardinal", "restart:" + slug)])
        else:
            label = "Обновить" if "⬆️" in status else "Установить актуальную версию"
            if "⚪ Активирован ключ" in status or "⬆️" in status or "⚠️" in status:
                rows.append([button(label, "i:" + slug)])
        rows.append([button("Назад", "home")])
        text = f"{item['name']} · {item['latest']}\n{status}"
        if note:
            text += "\n\n" + note
        panel(chat, msg, text, rows, cover_for(slug))

    def home(chat, message_id=None, note="", page=0):
        rows = [[button("Активировать ключ", "key")],
                [button("Мои плагины", "home"), button("Помощь", "help")]]
        lines = ["Rezko · Мои плагины", f"Версия загрузчика {VERSION}"]
        try:
            items = buyer_api("plugins")["plugins"]
            lines += ["🟢 Магазин на связи", ""]
            if not items:
                lines.append("У этой установки пока нет плагинов.")
            page = min(page, max((len(items) - 1) // 6, 0))
            for item in items[page * 6:page * 6 + 6]:
                lines.append(item["name"] + "\n" + plugin_status(cardinal, item))
                rows.append([button("Открыть " + item["name"][:35], "p:" + item["slug"])])
            navigation = []
            if page:
                navigation.append(button("‹ Назад", f"page:{page - 1}"))
            if len(items) > (page + 1) * 6:
                navigation.append(button("Далее ›", f"page:{page + 1}"))
            if navigation:
                rows.append(navigation)
        except APIError as error:
            lines += ["🔴 Магазин недоступен", str(error)]
        session = sessions.get(chat)
        if session and session.get("item") and session["expires"] > time.monotonic():
            lines.append(f"🟡 {session['item']['name']} · ждёт активации")
            rows.append([button("Продолжить активацию", "confirm")])
        if note:
            lines += ["", note]
        panel(chat, message_id, "\n".join(lines), rows)

    def command(message):
        if allowed(message, message.from_user):
            home(message.chat.id)

    def wants_key(message):
        session = sessions.get(message.chat.id)
        return (allowed(message, message.from_user) and session and session.get("waiting")
                and session["expires"] > time.monotonic() and not message.text.startswith("/"))

    def accept_key(message):
        chat = message.chat.id
        session = sessions[chat]
        key = message.text.strip()
        if not KEY.fullmatch(key):
            bot.send_message(chat, "Вставьте ключ из сообщения FunPay целиком.")
            return
        try:
            item = buyer_api("preview", key=key)
        except APIError as error:
            bot.send_message(chat, str(error), parse_mode=None)
            return
        if sessions.get(chat) is not session:
            return
        sessions[chat] = {"key": key, "item": item, "expires": time.monotonic() + 900}
        panel(chat, session["message"], f"🟡 {item['name']} · {item['latest']}\nЖдёт активации",
              [[button("Активировать и установить", "confirm")], [button("Назад", "home")]], item.get("cover"))
        from telebot.apihelper import ApiTelegramException
        try:
            bot.delete_message(chat, message.message_id)
        except ApiTelegramException:
            pass

    def callbacks(query):
        chat = query.message.chat.id
        msg = query.message.message_id
        bot.answer_callback_query(query.id)
        action = query.data[3:]
        if action == "home":
            home(chat, msg)
        elif action.startswith("page:"):
            home(chat, msg, page=int(action.split(":")[1]))
        elif action == "key":
            prompt = panel(chat, msg, "Отправьте ключ, который получили в чате заказа FunPay.",
                           [[button("Отмена", "cancel")]])
            sessions[chat] = {"waiting": True, "message": prompt or msg, "expires": time.monotonic() + 900}
        elif action == "cancel":
            sessions.pop(chat, None)
            home(chat, msg)
        elif action == "help":
            panel(chat, msg, "Купите плагин на FunPay и вставьте полученный ключ через меню Rezko. "
                  "После установки перезапустите Cardinal.", [[button("Назад", "home")]])
        elif action.startswith("p:"):
            slug = action[2:]
            try:
                item = next((p for p in buyer_api("plugins")["plugins"] if p["slug"] == slug), None)
                if item is None:
                    raise APIError("Плагин недоступен.")
                details(chat, msg, item)
            except APIError as error:
                home(chat, msg, str(error))
        elif action.startswith("restart:"):
            slug = action.split(":", 1)[1]
            restart = getattr(tg, "restart_cardinal", None)
            if not callable(restart):
                panel(chat, msg, "Для перезапуска отправьте /restart своим сообщением.",
                      [[button("Назад", "home")]])
                return
            with LOCK:
                if slug not in restart_pending or busy:
                    return
                pending = restart_pending.copy()
                restart_pending.clear()
            try:
                bot.send_message(chat, "/restart", parse_mode=None)
                # Telegram does not deliver a bot's own outgoing command as an update.
                restart(query.message)
            except Exception:
                with LOCK:
                    restart_pending.update(pending)
                raise
        elif action == "confirm" or action.startswith("i:"):
            with LOCK:
                if chat in busy:
                    return
                busy.add(chat)
            try:
                if action == "confirm":
                    session = sessions.get(chat)
                    if not session or not session.get("item") or session["expires"] <= time.monotonic():
                        raise APIError("Снова введите ключ через меню.")
                    item = buyer_api("activate", key=session["key"])
                    slug = item["slug"]
                    sessions.pop(chat, None)
                else:
                    slug = action[2:]
                version = install(slug, buyer_api("download", slug=slug))
                with LOCK:
                    restart_pending.add(slug)
                name = item["name"] if action == "confirm" else next(
                    (plugin["name"] for plugin in buyer_api("plugins")["plugins"] if plugin["slug"] == slug), slug)
                panel(chat, msg, f"{name} · {version}\n\n✅ Плагин установлен. Перезапустите Cardinal.",
                      [[button("Перезапустить Cardinal", "restart:" + slug)], [button("Назад", "home")]],
                      cover_for(slug))
            except APIError as error:
                home(chat, msg, str(error))
            except (ImportError, OSError, ValueError, SyntaxError, zipfile.BadZipFile) as error:
                LOG.exception("Rezko could not install a release")
                detail = error.strerror if isinstance(error, OSError) else None
                reason = type(error).__name__ + (f": {detail}" if detail else "")
                home(chat, msg, f"Не удалось установить пакет ({reason}).")
            finally:
                with LOCK:
                    busy.discard(chat)

    tg.msg_handler(command, commands=["rezko"])
    # Put the narrow input handler ahead of generic Cardinal text handlers.
    tg.msg_handler(accept_key, func=wants_key, content_types=["text"])
    bot.message_handlers.insert(0, bot.message_handlers.pop())
    tg.cbq_handler(callbacks, lambda q: q.message is not None and (q.data or "").startswith("rz:")
                   and allowed(q.message, q.from_user))
    cardinal.add_telegram_commands(UUID, [("rezko", "Меню плагинов Rezko", True)])


BIND_TO_PRE_INIT = [register]
