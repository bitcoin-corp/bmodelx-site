/** One small HTTP layer for the shop, shared by the live function and the local preview. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { ShopError } from './core.js';

const eq = (a, b) => { const h = (s) => createHash('sha256').update(String(s)).digest(); return timingSafeEqual(h(a), h(b)); };
const GET = { model: (s, q) => s.view(q.slug), order: (s, q) => s.order(q.id), totals: (s) => s.totals() };
const POST = { reserve: (s, b) => s.reserve(b), sign: (s, b) => s.sign(b), cancel: (s, b) => s.cancel(b), challenge: (s, b) => s.challenge(b), file: (s, b) => s.file(b) };

/** → { status, body }. `ip` comes from the host, never from the body. */
export async function handle(shop, { method, action, query = {}, body, ip, origin, auth }, { origins, adminToken }) {
  const say = (status, code, error) => ({ status, body: { error, code } });
  try {
    const fn = method === 'GET' ? GET[action] : method === 'POST' ? POST[action] : null;
    if (!fn || !Object.hasOwn(method === 'GET' ? GET : POST, action)) return say(404, 'NOT_FOUND', 'Not found');
    if (action === 'totals' && !(adminToken && auth && eq(auth, `Bearer ${adminToken}`))) return say(404, 'NOT_FOUND', 'Not found');
    if (method === 'POST') {
      if (!origins.includes(origin)) return say(403, 'ORIGIN', 'Open this page on bmodelx.com.');
      if (!body || typeof body !== 'object' || Array.isArray(body)) return say(400, 'BAD_REQUEST', 'That request can’t be read.');
    }
    return { status: 200, body: await fn(shop, method === 'GET' ? query : { ...body, ip }) };
  } catch (e) {
    if (e instanceof ShopError) return say(e.status, e.code, e.message);
    console.error('[shop]', action, e instanceof Error ? e.message : e);
    return say(503, 'TRY_AGAIN', 'Something on our side didn’t answer. Try again in a minute.');
  }
}
