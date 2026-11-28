import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { checkAccess } from './access.mjs';
import { funpayUrl, validId } from './catalog.mjs';

const lifetime = 24 * 60 * 60;
const nope = status => [status, {}];
const clock = () => Math.floor(Date.now() / 1000);

export function createPurchase({ token, catalog, api, now = clock }) {
  const key = createHmac('sha256', token).update('rezko-store:purchase:v1').digest();

  function link(user, id) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify([user, id, now() + lifetime])), cipher.final()]);
    return '/buy/' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
  }

  async function resolve(path) {
    const sealed = /^\/buy\/([\w-]{39,190})$/.exec(path)?.[1];
    if (!sealed) return nope(404);
    let user, id, expires;
    try {
      const bytes = Buffer.from(sealed, 'base64url');
      if (bytes.toString('base64url') !== sealed) return nope(404);
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      [user, id, expires] = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]));
    } catch {
      return nope(404);
    }
    if (!Number.isSafeInteger(user) || user < 1 || typeof id !== 'string' || !validId(id) ||
        !Number.isSafeInteger(expires)) return nope(404);
    if (expires <= now()) return nope(410);

    const result = await checkAccess(catalog.access, api, user);
    if (result.status === 'subscribe') return nope(403);
    if (result.status !== 'allowed') return nope(503);
    const product = catalog.get(id);
    if (!product?.url) return nope(404);
    return [302, { location: funpayUrl(product.url) }];
  }

  return { link, resolve };
}
