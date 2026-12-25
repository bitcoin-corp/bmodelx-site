/** The store's rules in memory, for tests and the local preview. migrations/001_bmx3d_shop.sql is the real one. */
export function memoryStore() {
  const copies = [], orders = [], challenges = new Map(), hits = new Map(), downloads = [];
  const clone = (x) => (x ? structuredClone(x) : null);
  const free = (c, at) => c.state === 'free' || (c.state === 'held' && c.until < at);
  return {
    _: { copies, orders, downloads },
    async addCopies(rows) {
      if (rows.some((r) => copies.some((c) => c.outpoint === r.outpoint || (c.slug === r.slug && c.k === r.k)))) throw new Error('already on the shelf');
      for (const r of rows) copies.push({ ...r, id: copies.length + 1, state: 'free', until: 0, orderId: null });
    },
    async stock(slug, at) {
      const c = copies.filter((x) => x.slug === slug);
      return { total: c.length, left: c.filter((x) => x.state === 'free' || x.state === 'held').length, held: c.filter((x) => x.state === 'held' && x.until >= at).length };
    },
    async reserve(o) {
      if (orders.filter((x) => x.who === o.who && x.state === 'reserved' && x.until >= o.at).length >= 3) return 'TOO_MANY';
      const c = copies.filter((x) => x.slug === o.slug && free(x, o.at)).sort((a, b) => a.k - b.k)[0];
      if (!c) return null;
      const order = { ...o, copyId: c.id, state: 'reserved' };
      orders.push(order); Object.assign(c, { state: 'held', until: o.until, orderId: o.id });
      return { order: clone(order), copy: clone(c) };
    },
    async order(id) { return clone(orders.find((x) => x.id === id)); },
    async copy(id) { return clone(copies.find((x) => x.id === id)); },
    async copyByOrigin(slug, outpoint) { return clone(copies.find((x) => x.slug === slug && x.outpoint === outpoint)); },
    async copyBySale(slug, txid) { const o = orders.find((x) => x.slug === slug && x.state === 'sold' && x.txid === txid); return clone(o && copies.find((x) => x.id === o.copyId)); },
    async signedOrders(copyId) { return orders.filter((x) => x.copyId === copyId && x.state === 'signed').map(clone); },
    async markSigned({ orderId, copyId, at, until }) {
      const o = orders.find((x) => x.id === orderId), c = copies.find((x) => x.id === copyId);
      if (c.state !== 'held' || c.orderId !== orderId || c.until < at) return false;
      o.state = 'signed'; o.signedAt = at; c.until = until;
      return true;
    },
    async markSold({ orderId, copyId, txid, at }) {
      const c = copies.find((x) => x.id === copyId);
      if (c.state === 'sold') return;
      Object.assign(c, { state: 'sold', orderId });
      for (const o of orders) if (o.copyId === copyId) { if (o.id === orderId) Object.assign(o, { state: 'sold', txid, soldAt: at }); else if (o.state !== 'sold') o.state = 'lost'; }
    },
    async markGone(id) { const c = copies.find((x) => x.id === id); if (c.state !== 'sold') c.state = 'gone'; },
    async dropOrder(id) { const o = orders.find((x) => x.id === id); if (o?.state !== 'reserved') return; o.state = 'lost'; const c = copies.find((x) => x.id === o.copyId); if (c.state === 'held' && c.orderId === id) Object.assign(c, { state: 'free', until: 0, orderId: null }); },
    async addChallenge(c) { challenges.set(c.hash, c); },
    async useChallenge({ hash, slug, at }) { const c = challenges.get(hash); challenges.delete(hash); return !!c && c.slug === slug && c.until >= at; },
    async hit(key, max, seconds, at) {
      const h = (hits.get(key) ?? []).filter((t) => t > at - seconds * 1000);
      if (h.length >= max) return false;
      hits.set(key, [...h, at]);
      return true;
    },
    async logDownload(d) { downloads.push(d); },
    async totals() {
      const t = {};
      for (const o of orders) if (o.state === 'sold') { const r = (t[o.slug] ??= { slug: o.slug, sold: 0, gbp: 0, sats: 0 }); r.sold++; r.gbp = Math.round((r.gbp + o.priceGbp) * 100) / 100; r.sats += o.sats; }
      return Object.values(t);
    },
  };
}
