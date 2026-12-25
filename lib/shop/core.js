/**
 * The shop for our own models. Pure over its deps, so tests run it with a memory store, a fake chain and a fake wallet.
 *
 * HOW A SALE WORKS: one transaction does both halves, so nobody can pay and not receive.
 *   1. reserve: the server holds one numbered copy for 10 minutes and fixes the price in sats.
 *   2. The page asks the buyer's bWalletX for a transaction: copy in, copy out to the buyer, price out to the company.
 *      The buyer approves it in their wallet, but it can't go out yet: the copy needs the shop's signature.
 *   3. sign: the server reads the whole transaction. Only if the copy goes to that buyer and the full price goes to the
 *      company does it sign its one input. The signature covers every output, so nothing can be changed afterwards.
 *   4. The wallet signs its side and sends it. The server believes the chain, never the page, about whether it's sold.
 * The chain allows a copy to be spent once, so two people can never both buy number 7, whatever our records say.
 */
import { Hash, P2PKH, PublicKey, Script, Signature, Transaction, Utils } from '@bsv/sdk';
import { randomBytes, createHash } from 'node:crypto';
import { verifyCopy, verifyMaster } from './copies.js';

export const HOLD_MS = 10 * 60_000;
/** After we sign, the copy stays held this long. If it is offered again later, the chain is asked first. */
export const SIGNED_HOLD_MS = 2 * 60 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const LINK_SECONDS = 60;
const MAX_TX_BYTES = 3_000_000;

export class ShopError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const no = (status, code, message) => { throw new ShopError(status, code, message); };
const hash160 = (hex) => Utils.toHex(Hash.hash160(Utils.toArray(hex, 'hex')));
const p2pkh = (h) => `76a914${h}88ac`;
const OUTPOINT = /^[0-9a-f]{64}_\d{1,6}$/;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const pubKey = (k) => {
  if (typeof k !== 'string' || !/^0[23][0-9a-f]{64}$/.test(k)) return null;
  try { PublicKey.fromString(k); return k; } catch { return null; }
};

export function createShop({ catalogue, licences, store, chain, files, rates, shopKey, payAddress, host, now = Date.now, allowTest = false }) {
  const model = (slug) => {
    const m = catalogue.models.find((x) => x.slug === slug);
    if (!m || (m.status !== 'live' && !allowTest)) no(404, 'NOT_FOUND', 'That model isn’t here.');
    return m;
  };
  const licenceOf = (m) => {
    const text = licences[m.licence.id];
    if (!text) no(503, 'NO_LICENCE', 'This model has no licence yet, so it can’t be bought.');
    return { ...m.licence, text, sha256: sha(text) };
  };
  const limit = async (key, max, seconds) => {
    if (!(await store.hit(key, max, seconds, now()))) no(429, 'SLOW_DOWN', 'Too many tries. Wait a while, then try again.');
  };
  const who = (ip) => sha(`${new Date(now()).toISOString().slice(0, 10)}|${ip || 'unknown'}`).slice(0, 24);
  const sats = (gbp, r) => Math.ceil((gbp / r.gbp) * 1e8);
  const goodRates = async () => {
    const r = await rates().catch(() => null);
    if (!r || !(r.gbp > 0.1 && r.gbp < 10_000) || !(r.usd > 0.1 && r.usd < 10_000)) return null;
    return r;
  };

  async function view(slug) {
    const m = model(slug), licence = licenceOf(m), r = m.priceGbp ? await goodRates() : null;
    const stock = await store.stock(slug, now());
    return {
      slug: m.slug, title: m.title, blurb: m.blurb, preview: m.preview, poster: m.poster ?? null, test: m.status !== 'live',
      copies: m.copies, left: stock.left, held: stock.held, minted: stock.total > 0, masterId: m.masterId ?? null,
      price: m.priceGbp ? { gbp: m.priceGbp, usd: r ? (m.priceGbp * r.usd) / r.gbp : null, sats: r ? sats(m.priceGbp, r) : null } : null,
      file: { name: m.file.name, type: m.file.type, bytes: m.file.bytes, polygons: m.file.polygons, sha256: m.file.sha256, needs: m.file.needs },
      licence: { name: licence.name, text: licence.text, sha256: licence.sha256, placeholder: !!licence.placeholder },
      seller: catalogue.seller,
    };
  }

  /** What an order's transaction must look like. Returns the index of the output that pays us, or throws. */
  function checkSale(tx, order, copy) {
    const [txid, vout] = copy.outpoint.split('_');
    const i = tx.inputs[0], o = tx.outputs[0];
    if (!i || (i.sourceTXID ?? i.sourceTransaction?.id('hex')) !== txid || i.sourceOutputIndex !== Number(vout)) no(400, 'BAD_TX', 'The copy has to be the first input.');
    // The first satoshi in goes to the first output, so this is what puts the copy in the buyer's wallet.
    if (!o || o.satoshis !== 1 || o.lockingScript.toHex() !== p2pkh(order.buyerHash)) no(400, 'BAD_TX', 'The copy has to go to the wallet that ordered it.');
    if ((tx.lockTime ?? 0) !== 0) no(400, 'BAD_TX', 'The payment must be able to go out straight away.');
    const pay = new P2PKH().lock(payAddress).toHex();
    if (!tx.outputs.some((x, n) => n > 0 && x.lockingScript.toHex() === pay && x.satoshis >= order.sats)) no(400, 'BAD_TX', 'The full price isn’t in that payment.');
  }

  /** Ask the chain about a copy. Marks it sold to whichever signed order really spent it. Returns true when spent. */
  async function settleCopy(copy) {
    const spend = await chain.spendOf(copy.outpoint);
    if (!spend) return false;
    const tx = await chain.tx(spend);
    for (const o of await store.signedOrders(copy.id)) {
      try { checkSale(tx, o, copy); } catch (e) { if (e instanceof ShopError) continue; throw e; }
      await store.markSold({ orderId: o.id, copyId: copy.id, txid: spend, at: now() });
      return true;
    }
    // Spent by something we never signed for a sale (we moved it ourselves): never offer it again.
    await store.markGone(copy.id);
    return true;
  }

  async function reserve({ slug, receiveKey, licenceSha256, waiver, ip }) {
    const m = model(slug), licence = licenceOf(m);
    if (!pubKey(receiveKey)) no(400, 'BAD_KEY', 'Your wallet didn’t give an address for the copy. Try again.');
    if (licence.placeholder && !allowTest) no(503, 'NO_LICENCE', 'This model has no final licence yet, so it can’t be bought.');
    if (licenceSha256 !== licence.sha256) no(409, 'LICENCE_CHANGED', 'The licence changed while you were here. Reload the page and read it again.');
    if (waiver !== true) no(400, 'WAIVER', 'Tick the box about the file unlocking at once first.');
    if (!m.priceGbp) no(409, 'NO_PRICE', 'This model isn’t priced yet.');
    await limit(`reserve:${who(ip)}`, 12, 3600);
    const r = await goodRates();
    if (!r) no(503, 'NO_RATE', 'We can’t get the BSV price right now, so nothing was started. Try again in a minute.');
    for (let i = 0; i < 6; i++) {
      const got = await store.reserve({
        id: randomBytes(16).toString('hex'), slug, buyerHash: hash160(receiveKey), who: who(ip), sats: sats(m.priceGbp, r),
        priceGbp: m.priceGbp, priceUsd: Math.round((m.priceGbp * r.usd * 100) / r.gbp) / 100, licenceSha256, at: now(), until: now() + HOLD_MS,
      });
      if (got === 'TOO_MANY') no(429, 'TOO_MANY', 'You already have copies on hold. Finish or wait 10 minutes.');
      if (!got) no(409, 'NONE_LEFT', 'No copies are free right now. One may come back in a few minutes.');
      const { order, copy } = got;
      // Its last holder may have paid after our hold ran out: the chain knows.
      const [txid, vout] = copy.outpoint.split('_');
      let beef;
      try {
        if (await settleCopy(copy)) { await store.dropOrder(order.id); continue; }
        beef = await chain.beef(txid);
      } catch {
        await store.dropOrder(order.id);
        no(503, 'CHAIN_DOWN', 'We can’t reach the chain right now, so nothing was started. Try again in a minute.');
      }
      return {
        order: order.id, k: copy.k, n: copy.n, sats: order.sats, priceGbp: order.priceGbp, expires: order.until,
        action: {
          description: `${m.title}, copy ${copy.k} of ${copy.n}`.slice(0, 50),
          inputBEEF: Buffer.from(beef).toString('base64'),
          inputs: [{ outpoint: `${txid}.${vout}`, unlockingScriptLength: 108, inputDescription: `Copy ${copy.k} of ${copy.n}` }],
          outputs: [
            { lockingScript: p2pkh(order.buyerHash), satoshis: 1, outputDescription: `Your copy, ${copy.k} of ${copy.n}`, basket: '1sat' },
            { lockingScript: new P2PKH().lock(payAddress).toHex(), satoshis: order.sats, outputDescription: 'The Bitcoin Corporation Ltd' },
          ],
          options: { randomizeOutputs: false, signAndProcess: false },
        },
        copyName: `${m.title} #${copy.k} of ${copy.n}`,
      };
    }
    return no(409, 'NONE_LEFT', 'No copies are free right now. Try again in a few minutes.');
  }

  async function sign({ order: id, tx: b64 }) {
    const o = await store.order(String(id));
    if (!o) no(404, 'NO_ORDER', 'We don’t have that order.');
    if (o.state === 'sold') no(409, 'SOLD', 'This order is already finished.');
    if (now() > o.until && o.state === 'reserved') no(410, 'EXPIRED', 'The 10 minutes ran out, so nothing was paid. Start again.');
    if (o.state !== 'reserved' && o.state !== 'signed') no(409, 'CLOSED', 'This order is closed. Nothing was paid.');
    if (typeof b64 !== 'string' || !b64 || b64.length > MAX_TX_BYTES) no(400, 'BAD_TX', 'That payment can’t be read.');
    let tx;
    try { tx = Transaction.fromAtomicBEEF(Array.from(Buffer.from(b64, 'base64'))); } catch { no(400, 'BAD_TX', 'That payment can’t be read.'); }
    const copy = await store.copy(o.copyId);
    checkSale(tx, o, copy);
    if (await settleCopy(copy)) no(409, 'JUST_SOLD', 'That copy has just been sold. Nothing was paid.');
    // Held first, signed second: if this write fails, no signature leaves the server.
    if (!(await store.markSigned({ orderId: o.id, copyId: copy.id, at: now(), until: now() + SIGNED_HOLD_MS }))) no(410, 'EXPIRED', 'The hold ran out, so nothing was paid. Start again.');
    const unlock = await new P2PKH().unlock(shopKey(), 'all', false, 1, Script.fromHex(copy.script)).sign(tx, 0);
    return { unlockingScript: unlock.toHex() };
  }

  /** The buyer said no: let the copy go now. Only before we've signed; after that the payment may be on its way. */
  async function cancel({ order: id }) { await store.dropOrder(String(id)); return { ok: true }; }

  async function order(id) {
    let o = await store.order(String(id ?? ''));
    if (!o) no(404, 'NO_ORDER', 'We don’t have that order.');
    const copy = await store.copy(o.copyId);
    if (o.state === 'signed') { await settleCopy(copy); o = await store.order(o.id); }
    const m = catalogue.models.find((x) => x.slug === o.slug);
    const base = { order: o.id, state: o.state, slug: o.slug, title: m?.title ?? o.slug, k: copy.k, n: copy.n };
    if (o.state !== 'sold') return base;
    return {
      ...base, txid: o.txid, copyOutpoint: `${o.txid}_0`, soldAt: o.soldAt, sats: o.sats, priceGbp: o.priceGbp, priceUsd: o.priceUsd,
      licence: { name: m?.licence.name, sha256: o.licenceSha256 }, file: m && { name: m.file.name, type: m.file.type, bytes: m.file.bytes, sha256: m.file.sha256 },
      seller: catalogue.seller, waiver: 'The file unlocked at once, and you agreed that this ends the 14-day right to cancel.',
    };
  }

  // ── The private file ─────────────────────────────────────────────────────────────────────────────────────
  async function challenge({ slug, ip }) {
    model(slug);
    await limit(`challenge:${who(ip)}`, 30, 3600);
    const c = randomBytes(24).toString('base64url');
    await store.addChallenge({ hash: sha(c), slug, until: now() + CHALLENGE_MS });
    return { challenge: c, host };
  }

  /** A 60-second link, only for whoever holds a genuine copy right now (bwalletX docs/COLLECTIBLE-PROOF.md). */
  async function file({ slug, outpoint, challenge: c, publicKey, signature, ip }) {
    const m = model(slug);
    await limit(`file:${who(ip)}`, 30, 3600);
    if (typeof outpoint !== 'string' || !OUTPOINT.test(outpoint) || typeof c !== 'string' || !pubKey(publicKey) || typeof signature !== 'string') no(400, 'BAD_PROOF', 'That proof can’t be read.');
    if (!(await store.useChallenge({ hash: sha(c), slug, at: now() }))) no(403, 'OLD_CHALLENGE', 'That check ran out. Press Download again.');
    let ok = false;
    try {
      ok = PublicKey.fromString(publicKey).verify(
        Utils.toArray(`bwalletx collectible proof v1|${host}|${outpoint}|${c}`, 'utf8'), Signature.fromDER(signature, 'hex'));
    } catch { /* not a signature */ }
    if (!ok) no(403, 'BAD_PROOF', 'Your wallet’s proof didn’t check out.');
    const [txid, vout] = outpoint.split('_');
    // A copy straight from us needs no indexer to say where it came from: we recorded the sale.
    let copy = vout === '0' ? await store.copyBySale(slug, txid) : null;
    let spent, tx;
    try {
      [spent, tx] = await Promise.all([chain.spendOf(outpoint), chain.tx(txid)]);
      if (!copy) copy = await store.copyByOrigin(slug, await chain.originOf(outpoint));
    } catch { no(503, 'CHAIN_DOWN', 'We can’t reach the chain right now, so we can’t check your copy. Try again in a minute.'); }
    if (spent) no(403, 'MOVED', 'That copy has moved on. Its new holder can download the file.');
    const out = tx.outputs[Number(vout)];
    if (!out || out.satoshis !== 1 || out.lockingScript.toHex() !== p2pkh(hash160(publicKey))) no(403, 'NOT_YOURS', 'That copy isn’t under the key your wallet signed with.');
    const master = copy && verifyMaster(copy.masterScript, { copies: m.copies, fileSha256: m.file.sha256, licenceSha256: copy.licenceSha256 });
    const real = master && verifyCopy(copy.script, copy.masterId, master);
    if (!real || real.k !== copy.k) no(403, 'NOT_A_COPY', 'That isn’t a genuine copy of this model.');
    await limit(`copy:${copy.id}`, 20, 86_400);
    const url = await files.link(m.file.storageKey, m.file.name, LINK_SECONDS).catch(() => null);
    if (!url) no(503, 'NO_FILE', 'Your copy is good, but the file store didn’t answer. Try again in a minute.');
    await store.logDownload({ copyId: copy.id, at: now() });
    return { url, name: m.file.name, bytes: m.file.bytes, sha256: m.file.sha256, k: copy.k, n: copy.n, seconds: LINK_SECONDS };
  }

  // ── Ours ─────────────────────────────────────────────────────────────────────────────────────────────────
  /** Put a minted run on the shelf. Every copy is checked against the master and must be locked to the shop's key. */
  async function addRun({ slug, masterId, masterScript, copies }) {
    const m = catalogue.models.find((x) => x.slug === slug) ?? no(404, 'NOT_FOUND', 'No such model');
    const licence = licenceOf(m);
    const master = verifyMaster(masterScript, { copies: m.copies, fileSha256: m.file.sha256, licenceSha256: licence.sha256 });
    if (!master) no(400, 'BAD_MASTER', 'The master doesn’t match this model, its file and its licence.');
    const mine = p2pkh(hash160(shopKey().toPublicKey().toString())), seen = new Set();
    const rows = copies.map(({ outpoint, script }) => {
      const v = verifyCopy(script, masterId, master);
      if (!v || seen.has(v.k) || !OUTPOINT.test(outpoint) || !script.includes(`68${mine}6a`)) no(400, 'BAD_COPY', `Not a sellable copy: ${outpoint}`);
      seen.add(v.k);
      return { slug, k: v.k, n: v.n, outpoint, script, masterId, masterScript, licenceSha256: licence.sha256 };
    });
    if (rows.length !== m.copies) no(400, 'BAD_RUN', `Expected ${m.copies} copies, got ${rows.length}.`);
    await store.addCopies(rows);
    return { added: rows.length };
  }

  async function totals() {
    const rows = await store.totals();
    const models = catalogue.models.map((m) => {
      const r = rows.find((x) => x.slug === m.slug) ?? { sold: 0, gbp: 0, sats: 0 };
      return { slug: m.slug, title: m.title, characters: m.characters, sold: r.sold, gbp: r.gbp, sats: r.sats };
    });
    const characters = {};
    // A model with two characters counts in full for each: these are sales, not shares.
    for (const m of models) for (const c of m.characters) {
      const t = (characters[c.id] ??= { name: c.name, sold: 0, gbp: 0, sats: 0, models: [] });
      t.sold += m.sold; t.gbp = Math.round((t.gbp + m.gbp) * 100) / 100; t.sats += m.sats; t.models.push(m.slug);
    }
    return { models, characters };
  }

  return { view, reserve, sign, cancel, order, challenge, file, addRun, totals };
}
