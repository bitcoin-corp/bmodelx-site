/**
 * A pretend chain, wallet, file store and price for tests and the local preview. No network, no real key, no money:
 * every key is random and dies with the process. Scripts are really checked and a coin can really only be spent once.
 */
import { createHash, randomBytes } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';
import { Beef, Hash, MerklePath, P2PKH, PrivateKey, Script, Transaction, UnlockingScript, Utils } from '@bsv/sdk';
import { createShop } from '../lib/shop/core.js';
import { memoryStore } from '../lib/shop/store-memory.js';
import { mintRun } from '../lib/shop/run.js';
import { facts } from '../scripts/file-facts.mjs';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
export const HOST = 'bmodelx.com';
export const png = (w = 8, h = 8) => {
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0xd2)]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]));
};

export function fakeChain() {
  const txs = new Map(), spent = new Map();
  let height = 900_000;
  const chain = {
    down: false, spent, txs,
    async send(tx) {
      const id = tx.id('hex');
      for (const i of tx.inputs) {
        const o = `${i.sourceTXID ?? i.sourceTransaction.id('hex')}_${i.sourceOutputIndex}`;
        if (spent.has(o) && spent.get(o) !== id) throw new Error(`double spend of ${o}`);
      }
      if (tx.inputs.length && !(await tx.verify('scripts only'))) throw new Error('bad script');
      for (const i of tx.inputs) spent.set(`${i.sourceTXID ?? i.sourceTransaction.id('hex')}_${i.sourceOutputIndex}`, id);
      tx.merklePath = new MerklePath(height++, [[{ offset: 0, hash: id, txid: true }, { offset: 1, duplicate: true }]]);
      txs.set(id, tx);
      return id;
    },
    async spendOf(o) { if (chain.down) throw new Error('down'); if (!txs.has(o.split('_')[0])) throw new Error('unknown'); return spent.get(o) ?? null; },
    async tx(id) { if (chain.down || !txs.has(id)) throw new Error('down'); return Transaction.fromHex(txs.get(id).toHex()); },
    async beef(id) { if (chain.down || !txs.has(id)) throw new Error('down'); return Uint8Array.from(txs.get(id).toAtomicBEEF()); },
    async originOf(o) {
      if (chain.down) throw new Error('down');
      // First satoshi in, first satoshi out: enough for one-sat copies moved as input 0 → output 0.
      let [id, v] = o.split('_');
      for (;;) {
        const t = txs.get(id);
        if (v !== '0' || !t.inputs.length || t.outputs[0].lockingScript.toHex().length !== 50) return `${id}_${v}`;
        const i = t.inputs[0], src = txs.get(i.sourceTXID ?? i.sourceTransaction.id('hex'));
        if (src.outputs[i.sourceOutputIndex].satoshis !== 1) return `${id}_${v}`;
        [id, v] = [src.id('hex'), String(i.sourceOutputIndex)];
      }
    },
  };
  return chain;
}

/** A BRC-100 wallet with one funded key, plus bWalletX's receive key and holding proof. */
export function fakeWallet(chain, sats = 5e9) {
  const key = PrivateKey.fromRandom(), items = new Map(), open = new Map(), given = new Map();
  let coin = null, n = 0;
  const lock = new P2PKH().lock(key.toAddress());
  const ready = (async () => {
    const t = new Transaction(); t.addOutput({ lockingScript: lock, satoshis: sats }); t.lockTime = Math.floor(Math.random() * 1e9);
    await chain.send(t); coin = { tx: t, vout: 0, sats };
  })();
  const finish = async (tx, args) => {
    const change = tx.outputs.length - 1;
    await chain.send(tx);
    coin = { tx, vout: change, sats: tx.outputs[change].satoshis };
    args.outputs.forEach((o, i) => { if (o.basket === '1sat') items.set(`${tx.id('hex')}_${i}`, given.get(o.lockingScript)); });
    return { txid: tx.id('hex'), tx: tx.toAtomicBEEF() };
  };
  const w = {
    key, items, approve: true, asked: [],
    async getPublicKey(a) {
      if (a.identityKey) return { publicKey: key.toPublicKey().toString() };
      const k = PrivateKey.fromRandom(), keyID = `ordinal-${++n}`;
      given.set(new P2PKH().lock(k.toAddress()).toHex(), k);
      return { publicKey: k.toPublicKey().toString(), keyID };
    },
    async createAction(args) {
      await ready; w.asked.push(args);
      if (!w.approve) throw Object.assign(new Error('Permission denied.'), { code: 'ERR_PERMISSION_DENIED' });
      const tx = new Transaction(), beef = args.inputBEEF && Beef.fromBinary(Array.from(args.inputBEEF));
      for (const i of args.inputs ?? []) { const [id, v] = i.outpoint.split('.'); tx.addInput({ sourceTransaction: beef.findAtomicTransaction(id), sourceOutputIndex: +v, sequence: 0xffffffff }); }
      tx.addInput({ sourceTransaction: coin.tx, sourceOutputIndex: coin.vout, unlockingScriptTemplate: new P2PKH().unlock(key), sequence: 0xffffffff });
      let total = coin.sats + (args.inputs?.length ?? 0);
      for (const o of args.outputs) { tx.addOutput({ lockingScript: Script.fromHex(o.lockingScript), satoshis: o.satoshis }); total -= o.satoshis; }
      tx.addOutput({ lockingScript: lock, satoshis: total - 100 });
      if (args.options?.signAndProcess === false) {
        for (const i of tx.inputs) i.unlockingScript = new UnlockingScript([]); // unsigned, as the real wallet hands it over
        const reference = randomBytes(8).toString('hex'); open.set(reference, { tx, args });
        return { signableTransaction: { reference, tx: tx.toAtomicBEEF(true) } };
      }
      await tx.sign(); return finish(tx, args);
    },
    async signAction({ reference, spends }) {
      const { tx, args } = open.get(reference); open.delete(reference);
      for (const [i, s] of Object.entries(spends)) tx.inputs[i].unlockingScript = UnlockingScript.fromHex(s.unlockingScript);
      await tx.sign(); return finish(tx, args);
    },
    async abortAction({ reference }) { return { aborted: open.delete(reference) }; },
    async proveCollectible({ outpoint, challenge }) {
      const k = items.get(outpoint);
      if (!k) throw Object.assign(new Error('Not in this account'), { code: 'NOT_HELD' });
      const text = `bwalletx collectible proof v1|${HOST}|${outpoint}|${challenge}`;
      return { outpoint, site: HOST, publicKey: k.toPublicKey().toString(), signature: k.sign(Utils.toArray(text, 'utf8')).toDER('hex') };
    },
    /** Send a held copy to another pretend wallet. */
    async give(outpoint, to) {
      const k = items.get(outpoint), [id, v] = outpoint.split('_'), { publicKey } = await to.getPublicKey({});
      const tx = new Transaction();
      tx.addInput({ sourceTransaction: chain.txs.get(id), sourceOutputIndex: +v, unlockingScriptTemplate: new P2PKH().unlock(k), sequence: 0xffffffff });
      tx.addInput({ sourceTransaction: coin.tx, sourceOutputIndex: coin.vout, unlockingScriptTemplate: new P2PKH().unlock(key), sequence: 0xffffffff });
      tx.addOutput({ lockingScript: new P2PKH().lock(Hash.hash160(publicKey, 'hex')), satoshis: 1 });
      tx.addOutput({ lockingScript: lock, satoshis: coin.sats - 100 });
      await tx.sign(); await chain.send(tx); coin = { tx, vout: 1, sats: coin.sats - 100 };
      items.delete(outpoint); const at = `${tx.id('hex')}_0`; to.take(at, publicKey); return at;
    },
    take(at, publicKey) { items.set(at, [...given.values()].find((k) => k.toPublicKey().toString() === publicKey)); },
  };
  return w;
}

/** The shop with the valet stand on the shelf. The "detailed file" is the stand-in with noise added, in memory only. */
export async function world({ store = memoryStore(), copies = 5, price = 12, live = false, models = [] } = {}) {
  const catalogue = JSON.parse(readFileSync(new URL('shop/catalogue.json', root))), licences = { 'draft-buyer': readFileSync(new URL('shop/licences/draft-buyer.txt', root), 'utf8') };
  const detailed = readFileSync(new URL('models/valet-stand.glb', root));
  const m = catalogue.models[0];
  Object.assign(m, { copies, priceGbp: price, status: live ? 'live' : 'draft', file: { ...m.file, ...facts(detailed, 'valet-stand.glb') } });
  if (live) delete m.licence.placeholder;
  catalogue.models.push(...models);
  const chain = fakeChain(), shopKey = PrivateKey.fromRandom(), pay = PrivateKey.fromRandom(), t = { now: Date.UTC(2027, 0, 5) }, links = [];
  const deps = { catalogue, licences, store, chain, host: HOST, payAddress: pay.toAddress(), shopKey: () => shopKey, now: () => t.now, allowTest: !live,
    rates: async () => ({ gbp: 14, usd: 18.5 }), files: { async link(path, name, seconds) { links.push({ path, name, seconds }); return `https://files.test/${randomBytes(8).toString('hex')}/${name}`; } } };
  const shop = createShop(deps), maker = fakeWallet(chain);
  const licenceSha256 = createHash('sha256').update(licences['draft-buyer']).digest('hex');
  const run = await mintRun({ wallet: maker, model: m, licenceSha256, licenceUrl: m.licence.url, picture: png(), shopAddress: shopKey.toAddress() });
  m.masterId = run.masterId;
  await shop.addRun({ slug: m.slug, ...run });
  return { shop, deps, chain, store, shopKey, pay, t, links, run, model: m, licenceSha256, detailed, wallet: () => fakeWallet(chain) };
}

/** What the page does, start to finish, in the page's own order (shop.js). */
export async function buy(w, wallet, over = {}) {
  const { publicKey, keyID } = await wallet.getPublicKey({ protocolID: [1, 'bwalletx ordinal receive'], keyID: 'ordinal', counterparty: 'self' });
  const r = await w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip: '10.0.0.1', ...over });
  const args = { ...r.action, inputBEEF: Array.from(Buffer.from(r.action.inputBEEF, 'base64')) };
  args.outputs[0].customInstructions = JSON.stringify({ keyID, name: r.copyName });
  const { signableTransaction: s } = await wallet.createAction(args);
  const { unlockingScript } = await w.shop.sign({ order: r.order, tx: Buffer.from(s.tx).toString('base64') });
  const done = await wallet.signAction({ reference: s.reference, spends: { 0: { unlockingScript } } });
  return { ...r, txid: done.txid, receipt: await w.shop.order(r.order) };
}
export async function download(w, wallet, outpoint, over = {}) {
  const { challenge } = await w.shop.challenge({ slug: 'valet-stand', ip: '10.0.0.1' });
  const p = await wallet.proveCollectible({ outpoint, challenge });
  return w.shop.file({ slug: 'valet-stand', outpoint, challenge, publicKey: p.publicKey, signature: p.signature, ip: '10.0.0.1', ...over });
}
