/** The real shop, built from environment settings. Null (every call answers 404) until all of them are there. */
import { readFileSync } from 'node:fs';
import { PrivateKey } from '@bsv/sdk';
import { createShop } from './core.js';
import { chainFrom, filesFrom, ratesFrom } from './outside.js';
import { pgStore, restRpc } from './store-pg.js';

const read = (p) => readFileSync(new URL(`../../shop/${p}`, import.meta.url), 'utf8');
export const catalogue = JSON.parse(read('catalogue.json'));
export const licences = Object.fromEntries([...new Set(catalogue.models.map((m) => m.licence.id))].map((id) => [id, read(`licences/${id}.txt`)]));
export const NEEDED = ['BMODELX_SHOP_KEY', 'BMODELX_PAY_ADDRESS', 'BMODELX_FILES_BUCKET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];

export function liveShop(env) {
  if (env.BMODELX_SHOP !== '1' || NEEDED.some((k) => !env[k])) return null;
  return createShop({
    catalogue, licences, host: 'bmodelx.com', chain: chainFrom(), rates: ratesFrom(), payAddress: env.BMODELX_PAY_ADDRESS,
    store: pgStore(restRpc(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)),
    files: filesFrom(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, env.BMODELX_FILES_BUCKET),
    shopKey: () => PrivateKey.fromWif(env.BMODELX_SHOP_KEY),
  });
}
