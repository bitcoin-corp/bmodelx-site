import { handle } from '../../lib/shop/http.js';
import { liveShop } from '../../lib/shop/live.js';

export const config = { maxDuration: 30 };
let shop;
export default async function handler(req, res) {
  shop ??= liveShop(process.env);
  res.setHeader('Cache-Control', 'no-store');
  if (!shop) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  const { action, ...query } = req.query;
  const ip = String(req.headers['x-vercel-forwarded-for'] ?? req.headers['x-real-ip'] ?? '').split(',')[0].trim();
  const out = await handle(shop, { method: req.method, action, query, body: req.body, ip, origin: req.headers.origin, auth: req.headers.authorization }, { origins: ['https://bmodelx.com'], adminToken: process.env.BMODELX_ADMIN_TOKEN });
  return res.status(out.status).json(out.body);
}
