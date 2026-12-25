/** The store in Postgres, through the functions of migrations/001_bmx3d_shop.sql. `rpc(name, args)` throws on any error. */
const num = (x) => (x == null ? x : Number(x));
const copyRow = (r) => r && { id: num(r.id), slug: r.slug, k: r.k, n: r.n, outpoint: r.outpoint, script: r.script, masterId: r.master_id, masterScript: r.master_script, licenceSha256: r.licence_sha256, state: r.state, until: num(r.hold_until), orderId: r.order_id };
const orderRow = (r) => r && { id: r.id, copyId: num(r.copy_id), slug: r.slug, buyerHash: r.buyer_hash, who: r.who, sats: num(r.sats), priceGbp: num(r.price_gbp), priceUsd: num(r.price_usd), licenceSha256: r.licence_sha256, state: r.state, until: num(r.hold_until), signedAt: num(r.signed_at), soldAt: num(r.sold_at), txid: r.txid };

export const pgStore = (rpc) => ({
  addCopies: (rows) => rpc('bmx3d_add_copies', { p_rows: rows }),
  stock: (slug, at) => rpc('bmx3d_stock', { p_slug: slug, p_at: at }),
  async reserve(o) {
    const r = await rpc('bmx3d_reserve', { p: o });
    return r && r !== 'TOO_MANY' ? { order: orderRow(r.order), copy: copyRow(r.copy) } : r;
  },
  order: async (id) => orderRow(await rpc('bmx3d_order', { p_id: id })),
  copy: async (id) => copyRow(await rpc('bmx3d_copy', { p_id: id })),
  copyByOrigin: async (slug, outpoint) => copyRow(await rpc('bmx3d_copy_by_origin', { p_slug: slug, p_outpoint: outpoint })),
  copyBySale: async (slug, txid) => copyRow(await rpc('bmx3d_copy_by_sale', { p_slug: slug, p_txid: txid })),
  signedOrders: async (id) => (await rpc('bmx3d_signed_orders', { p_copy: id })).map(orderRow),
  markSigned: ({ orderId, copyId, at, until }) => rpc('bmx3d_mark_signed', { p_order: orderId, p_copy: copyId, p_at: at, p_until: until }),
  markSold: ({ orderId, copyId, txid, at }) => rpc('bmx3d_mark_sold', { p_order: orderId, p_copy: copyId, p_txid: txid, p_at: at }),
  markGone: (id) => rpc('bmx3d_mark_gone', { p_copy: id }),
  dropOrder: (id) => rpc('bmx3d_drop_order', { p_order: id }),
  addChallenge: ({ hash, slug, until }) => rpc('bmx3d_add_challenge', { p_hash: hash, p_slug: slug, p_until: until }),
  useChallenge: ({ hash, slug, at }) => rpc('bmx3d_use_challenge', { p_hash: hash, p_slug: slug, p_at: at }),
  hit: (key, max, seconds, at) => rpc('bmx3d_hit', { p_key: key, p_max: max, p_seconds: seconds, p_at: at }),
  logDownload: ({ copyId, at }) => rpc('bmx3d_log_download', { p_copy: copyId, p_at: at }),
  totals: async () => (await rpc('bmx3d_totals', {})).map((r) => ({ slug: r.slug, sold: r.sold, gbp: num(r.gbp), sats: num(r.sats) })),
});

/** rpc over the database's REST door, with the server's own key. */
export const restRpc = (url, key, f = fetch) => async (name, args) => {
  const r = await f(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
