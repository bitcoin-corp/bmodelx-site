/** The shop's links to the outside: the chain, the private file store and the BSV price. All throw when unsure. */
import { Beef, Transaction } from '@bsv/sdk';

const SAT = 'https://api.1sat.app/1sat', GP = 'https://ordinals.gorillapool.io/api';
const TXID = /^[0-9a-f]{64}$/;
const us = (o) => String(o).replace('.', '_');

export function chainFrom(f = fetch) {
  const json = async (url) => {
    const r = await f(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
    return r.json();
  };
  const beef = async (txid) => {
    const r = await f(`${SAT}/beef/${txid}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`no proof for ${txid}`);
    const b = new Uint8Array(await r.arrayBuffer());
    const found = Beef.fromBinary(Array.from(b)).findTxid(txid);
    if (!found?.tx && !found?.rawTx) throw new Error('the proof is for something else');
    return b;
  };
  return {
    /** The txid that spent it, or null. The first indexer must answer; the second can only add "spent", never remove it. */
    async spendOf(outpoint) {
      const [a, b] = await Promise.all([json(`${SAT}/txo/${outpoint}`), json(`${GP}/txos/${outpoint}?script=false`).catch(() => null)]);
      if (us(a?.outpoint) !== outpoint) throw new Error('the indexer doesn’t know this copy');
      const s = a.spend || b?.spend || '';
      if (s && !TXID.test(s)) throw new Error('unreadable spend');
      return s || null;
    },
    /** A transaction whose bytes really hash to that txid. */
    async tx(txid) {
      const b = Beef.fromBinary(Array.from(await beef(txid))).findTxid(txid);
      const tx = b.tx ?? Transaction.fromBinary(b.rawTx);
      if (tx.id('hex') !== txid) throw new Error('wrong transaction');
      return tx;
    },
    beef,
    /** Where the collectible was first made. Both indexers must agree. */
    async originOf(outpoint) {
      const [a, b] = await Promise.all([json(`${SAT}/ordfs/metadata/${outpoint}:-2`), json(`${GP}/txos/${outpoint}?script=false`)]);
      const o = us(a?.origin), p = us(b?.origin?.outpoint);
      if (o !== p || !/^[0-9a-f]{64}_\d+$/.test(o)) throw new Error('the indexers don’t agree on where this came from');
      return o;
    },
  };
}

/** A private bucket: links are made one at a time and die after `seconds`. */
export const filesFrom = (url, key, bucket, f = fetch) => ({
  async link(path, name, seconds) {
    const r = await f(`${url}/storage/v1/object/sign/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: seconds }), signal: AbortSignal.timeout(8000),
    });
    const j = r.ok ? await r.json() : null;
    if (!j?.signedURL?.startsWith('/object/sign/')) throw new Error('no link');
    return `${url}/storage/v1${j.signedURL}&download=${encodeURIComponent(name)}`;
  },
});

export function ratesFrom(f = fetch, now = Date.now) {
  let last = null;
  return async () => {
    if (last && now() - last.at < 60_000) return last.r;
    const r = await f('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin-cash-sv&vs_currencies=gbp,usd', { signal: AbortSignal.timeout(6000) });
    const j = (await r.json())['bitcoin-cash-sv'];
    if (!r.ok || !(j?.gbp > 0) || !(j?.usd > 0)) throw new Error('no price');
    last = { at: now(), r: { gbp: j.gbp, usd: j.usd } };
    return last.r;
  };
}
