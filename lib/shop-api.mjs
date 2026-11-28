import { checkAccess, validateInitData } from './access.mjs';

export function createShopApi({ catalog, api, token, demo, purchase }) {
  return async function request(path, authorization) {
    const lot = /^\/api\/offer\/([a-z0-9][a-z0-9-]{0,39})$/.exec(path);
    if (path !== '/api/catalog' && !lot) return [404, { status: 'not-found' }];
    if (demo) return lot ? [404, { status: 'not-found' }] : [200, { demo, products: catalog.list() }];
    const user = validateInitData(token, authorization?.startsWith('tma ') ? authorization.slice(4) : '');
    if (!user) return [401, { status: 'telegram' }];
    const result = await checkAccess(catalog.access, api, user);
    if (result.status !== 'allowed') return [result.status === 'subscribe' ? 403 : 503, result];
    if (lot) {
      const product = catalog.get(lot[1]);
      return product?.url ? [200, { url: product.url }] : [404, { status: product ? 'no-offer' : 'not-found' }];
    }
    return [200, { demo, products: catalog.list().map(({ url, ...product }) => ({
      ...product, hasOffer: Boolean(url), buyPath: url && purchase ? purchase.link(user, product.id) : null
    })) }];
  };
}
