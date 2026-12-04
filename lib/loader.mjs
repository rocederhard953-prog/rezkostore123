import { readFileSync } from 'node:fs';

const filename = 'rezko_loader.py';
export const loaderMaxBytes = 512 * 1024;
const loaderUuid = '6ec676fd-2b90-4da0-9321-9f0bb1093d1b';

export function inspectLoader(bytes) {
  if (!bytes?.byteLength || bytes.byteLength > loaderMaxBytes) {
    throw new Error('Нужен файл .py размером до 512 КБ.');
  }
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Файл должен быть Python-скриптом в кодировке UTF-8.');
  }
  const version = /^VERSION\s*=\s*["']([0-9][A-Za-z0-9.+_-]{0,31})["']\s*$/m.exec(source)?.[1];
  const uuid = /^UUID\s*=\s*["']([a-f0-9-]+)["']\s*$/m.exec(source)?.[1];
  if (source.includes('\0') || !version || uuid !== loaderUuid || !/^BIND_TO_PRE_INIT\s*=/m.test(source)) {
    throw new Error('Ожидается загрузчик Rezko для покупателя с VERSION, UUID и обработчиком запуска.');
  }
  return { version, filename, content: Buffer.from(bytes) };
}

export function openLoader(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS buyer_loader (
    id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL, content BLOB NOT NULL
  )`);
  const bundled = inspectLoader(readFileSync(new URL('./rezko_loader.py', import.meta.url)));
  const get = db.prepare('SELECT version,content FROM buyer_loader WHERE id=1');
  const write = db.prepare(`INSERT INTO buyer_loader VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET version=excluded.version, content=excluded.content`);
  return {
    current() {
      const row = get.get();
      return row ? { ...row, filename } : bundled;
    },
    publish(bytes) {
      const release = inspectLoader(bytes);
      write.run(release.version, release.content);
      return release.version;
    }
  };
}
