import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrivateKey, Transaction } from '@bsv/sdk';
import { HOST, buy, download, world } from './world.mjs';
import { memoryStore } from '../lib/shop/store-memory.js';
import { pgStore } from '../lib/shop/store-pg.js';
import { SIGNED_HOLD_MS } from '../lib/shop/core.js';

const code = (c) => (e) => { assert.equal(e.code, c, `${e.code}: ${e.message}`); return true; };
/** The real database file, in an in-memory Postgres. */
async function pg() {
  const db = await PGlite.create();
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(readFileSync(new URL('../migrations/001_bmx3d_shop.sql', import.meta.url), 'utf8'));
  const store = pgStore(async (name, args) => {
    const keys = Object.keys(args);
    const q = await db.query(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => (typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
    return q.rows[0].r;
  });
  return Object.assign(store, { db });
}

for (const [name, make] of [['memory', async () => memoryStore()], ['database', pg]]) describe(`the shop, ${name} store`, () => {
  test('buy: one transaction pays us and delivers the copy; then the file opens', async () => {
    const w = await world({ store: await make() }), a = w.wallet();
    assert.deepEqual(await w.store.stock('valet-stand', w.t.now), { total: 5, left: 5, held: 0 });
    const b = await buy(w, a);
    assert.equal(b.receipt.state, 'sold'); assert.equal(b.k, 1); assert.equal(b.receipt.txid, b.txid);
    const tx = await w.chain.tx(b.txid);
    assert.equal(tx.outputs[1].satoshis, Math.ceil((12 / 14) * 1e8));
    assert.equal(b.receipt.priceGbp, 12); assert.equal(b.receipt.licence.sha256, w.licenceSha256);
    const f = await download(w, a, b.receipt.copyOutpoint);
    assert.match(f.url, /^https:\/\/files\.test\//); assert.equal(f.sha256, w.model.file.sha256); assert.equal(w.links[0].seconds, 60);
    assert.equal((await w.shop.view('valet-stand')).left, 4);
  });

  test('copies run out, each number is sold once, and totals add up', async () => {
    const w = await world({ store: await make(), copies: 3 }), ks = [];
    for (let i = 0; i < 3; i++) ks.push((await buy(w, w.wallet(), { ip: `10.0.1.${i}` })).k);
    assert.deepEqual(ks, [1, 2, 3]);
    await assert.rejects(buy(w, w.wallet()), code('NONE_LEFT'));
    const t = await w.shop.totals();
    assert.deepEqual(t.models[0], { slug: 'valet-stand', title: 'Valet stand', characters: [], sold: 3, gbp: 36, sats: 3 * Math.ceil((12 / 14) * 1e8) });
  });

  test('two at once get two different copies; one person can hold three', async () => {
    const w = await world({ store: await make() }), key = () => PrivateKey.fromRandom().toPublicKey().toString();
    const r = (ip) => w.shop.reserve({ slug: 'valet-stand', receiveKey: key(), licenceSha256: w.licenceSha256, waiver: true, ip });
    const [x, y] = await Promise.all([r('1.1.1.1'), r('2.2.2.2')]);
    assert.notEqual(x.k, y.k);
    await r('1.1.1.1'); await r('1.1.1.1');
    await assert.rejects(r('1.1.1.1'), code('TOO_MANY'));
    await assert.rejects(async () => { await r('3.3.3.3'); await r('3.3.3.3'); }, code('NONE_LEFT'));
    w.t.now += 11 * 60_000;
    assert.equal((await r('4.4.4.4')).k, 1); // holds ran out
  });

  test('paid after our record of the hold ran out: the copy is never sold twice', async () => {
    const w = await world({ store: await make(), copies: 2 }), a = w.wallet();
    const { publicKey, keyID } = await a.getPublicKey({});
    const r = await w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip: '1' });
    const args = { ...r.action, inputBEEF: Array.from(Buffer.from(r.action.inputBEEF, 'base64')) }; args.outputs[0].customInstructions = JSON.stringify({ keyID });
    const s = (await a.createAction(args)).signableTransaction;
    const { unlockingScript } = await w.shop.sign({ order: r.order, tx: Buffer.from(s.tx).toString('base64') });
    w.t.now += SIGNED_HOLD_MS + 1;
    await a.signAction({ reference: s.reference, spends: { 0: { unlockingScript } } }); // the slow buyer pays now
    const b = await buy(w, w.wallet(), { ip: '2' });
    assert.equal(b.k, 2);
    const slow = await w.shop.order(r.order);
    assert.equal(slow.state, 'sold'); assert.equal(slow.k, 1);
  });

  test('both signed for one copy: the chain lets one through and the other pays nothing', async () => {
    const w = await world({ store: await make(), copies: 2 }), [a, b] = [w.wallet(), w.wallet()];
    const start = async (x, ip) => {
      const { publicKey } = await x.getPublicKey({});
      const r = await w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip });
      const s = (await x.createAction({ ...r.action, inputBEEF: Array.from(Buffer.from(r.action.inputBEEF, 'base64')) })).signableTransaction;
      return { r, s, ...(await w.shop.sign({ order: r.order, tx: Buffer.from(s.tx).toString('base64') })) };
    };
    const first = await start(a, '1'); w.t.now += SIGNED_HOLD_MS + 1;
    const second = await start(b, '2');
    assert.equal(first.r.k, second.r.k);
    await b.signAction({ reference: second.s.reference, spends: { 0: { unlockingScript: second.unlockingScript } } });
    await assert.rejects(a.signAction({ reference: first.s.reference, spends: { 0: { unlockingScript: first.unlockingScript } } }), /double spend/);
    assert.equal((await w.shop.order(second.r.order)).state, 'sold');
    assert.equal((await w.shop.order(first.r.order)).state, 'lost');
  });

  test('the server signs nothing but the agreed sale', async () => {
    const w = await world({ store: await make() }), a = w.wallet();
    const { publicKey } = await a.getPublicKey({});
    const attempt = async (change) => {
      const r = await w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip: String(Math.random()) });
      const args = { ...r.action, inputBEEF: Array.from(Buffer.from(r.action.inputBEEF, 'base64')) }; change(args);
      const s = (await a.createAction(args)).signableTransaction;
      return w.shop.sign({ order: r.order, tx: Buffer.from(s.tx).toString('base64') });
    };
    const thief = '76a914' + '11'.repeat(20) + '88ac';
    for (const change of [
      (x) => { x.outputs[1].satoshis -= 1; }, (x) => { x.outputs[1].lockingScript = thief; }, (x) => { x.outputs.pop(); },
      (x) => { x.outputs[0].lockingScript = thief; }, (x) => { x.outputs.reverse(); }, (x) => { x.inputs = []; },
    ]) await assert.rejects(attempt(change), code('BAD_TX')), w.t.now += 11 * 60_000;
    const r = await w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip: 'z' });
    await assert.rejects(w.shop.sign({ order: r.order, tx: 'AAAA' }), code('BAD_TX'));
    await assert.rejects(w.shop.sign({ order: '0'.repeat(32), tx: 'AAAA' }), code('NO_ORDER'));
    w.t.now += 11 * 60_000;
    await assert.rejects(w.shop.sign({ order: r.order, tx: 'AAAA' }), code('EXPIRED'));
    assert.equal((await w.shop.totals()).models[0].sold, 0);
  });

  test('saying no lets the copy go at once, but never one we have signed for', async () => {
    const w = await world({ store: await make() }), a = w.wallet(), { publicKey } = await a.getPublicKey({});
    const go = () => w.shop.reserve({ slug: 'valet-stand', receiveKey: publicKey, licenceSha256: w.licenceSha256, waiver: true, ip: '1' });
    const r = await go(); await w.shop.cancel({ order: r.order });
    const again = await go(); assert.equal(again.k, 1);
    const s = (await a.createAction({ ...again.action, inputBEEF: Array.from(Buffer.from(again.action.inputBEEF, 'base64')) })).signableTransaction;
    await w.shop.sign({ order: again.order, tx: Buffer.from(s.tx).toString('base64') });
    await w.shop.cancel({ order: again.order });
    assert.equal((await go()).k, 2);
    await assert.rejects(w.shop.sign({ order: r.order, tx: 'AAAA' }), code('CLOSED'));
  });

  test('reserving needs the licence that is showing, the tick, a price and a live model', async () => {
    const w = await world({ store: await make() }), k = PrivateKey.fromRandom().toPublicKey().toString();
    const go = (o) => w.shop.reserve({ slug: 'valet-stand', receiveKey: k, licenceSha256: w.licenceSha256, waiver: true, ip: '1', ...o });
    await assert.rejects(go({ licenceSha256: 'aa'.repeat(32) }), code('LICENCE_CHANGED'));
    await assert.rejects(go({ waiver: 'yes' }), code('WAIVER'));
    await assert.rejects(go({ receiveKey: 'x' }), code('BAD_KEY'));
    await assert.rejects(go({ slug: 'nope' }), code('NOT_FOUND'));
    w.deps.rates = 0; w.chain.down = true;
    await assert.rejects(go({}), code('CHAIN_DOWN'));
    w.chain.down = false; assert.equal((await go({})).k, 1); // the failed try let go of its copy
    w.model.priceGbp = null; await assert.rejects(go({}), code('NO_PRICE'));
  });

  test('the file opens only for whoever holds a genuine copy now', async () => {
    const w = await world({ store: await make() }), [a, b, c] = [w.wallet(), w.wallet(), w.wallet()];
    const first = (await buy(w, a)).receipt.copyOutpoint;
    const moved = await a.give(first, b);
    await assert.rejects(download(w, a, first), { code: 'NOT_HELD' });
    assert.ok((await download(w, b, moved)).url);
    // an old proof for the spent place, a proof for another challenge, someone else's key, a used challenge, another site
    const { challenge } = await w.shop.challenge({ slug: 'valet-stand', ip: '1' });
    const p = await b.proveCollectible({ outpoint: moved, challenge }), ask = (o) => w.shop.file({ slug: 'valet-stand', outpoint: moved, challenge, publicKey: p.publicKey, signature: p.signature, ip: '1', ...o });
    await assert.rejects(ask({ challenge: 'made-up' }), code('OLD_CHALLENGE'));
    await assert.rejects(ask({ publicKey: c.key.toPublicKey().toString() }), code('BAD_PROOF'));
    await assert.rejects(ask({}), code('OLD_CHALLENGE'));
    const k = PrivateKey.fromRandom(), ch = async () => (await w.shop.challenge({ slug: 'valet-stand', ip: '1' })).challenge;
    const signed = (o, x, host = HOST) => k.sign([...Buffer.from(`bwalletx collectible proof v1|${host}|${o}|${x}`)]).toDER('hex');
    let x = await ch(); await assert.rejects(ask({ challenge: x, publicKey: k.toPublicKey().toString(), signature: signed(moved, x) }), code('NOT_YOURS'));
    x = await ch(); await assert.rejects(ask({ challenge: x, publicKey: k.toPublicKey().toString(), signature: signed(moved, x, 'evil.example') }), code('BAD_PROOF'));
    x = await ch(); await assert.rejects(ask({ challenge: x, outpoint: first, publicKey: k.toPublicKey().toString(), signature: signed(first, x) }), code('MOVED'));
    x = await ch(); w.t.now += 6 * 60_000; await assert.rejects(ask({ challenge: x }), code('OLD_CHALLENGE'));
    // a one-satoshi coin that was never one of ours
    const { publicKey: ck } = await c.getPublicKey({}), fake = await c.createAction({ outputs: [{ lockingScript: '76a914' + Buffer.from((await import('@bsv/sdk')).Hash.hash160(ck, 'hex')).toString('hex') + '88ac', satoshis: 1, basket: '1sat' }] });
    await assert.rejects(download(w, c, `${fake.txid}_0`), code('NOT_A_COPY'));
    w.chain.down = true; await assert.rejects(download(w, b, moved), code('CHAIN_DOWN'));
  });

  test('a copy opens its file 20 times a day at most, and a dead file store says so', async () => {
    const w = await world({ store: await make() }), a = w.wallet(), at = (await buy(w, a)).receipt.copyOutpoint;
    for (let i = 0; i < 20; i++) await download(w, a, at, { ip: `7.7.7.${i}` }), w.t.now += 1000 * 130;
    await assert.rejects(download(w, a, at, { ip: '8.8.8.8' }), code('SLOW_DOWN'));
    w.t.now += 86_400_000; w.deps.files.link = async () => { throw new Error('down'); };
    await assert.rejects(download(w, a, at), code('NO_FILE'));
  });
});

test('per-character totals count a shared model in full for each', async () => {
  const w = await world();
  w.model.characters.push({ id: 'a', name: 'A' }, { id: 'b', name: 'B' });
  await buy(w, w.wallet());
  const t = await w.shop.totals();
  assert.deepEqual([t.characters.a.sold, t.characters.b.gbp, t.characters.a.models], [1, 12, ['valet-stand']]);
});

test('drafts and placeholder licences are never for sale on the live site', async () => {
  const w = await world({ live: true });
  assert.equal((await w.shop.view('valet-stand')).test, false);
  w.model.licence.placeholder = true;
  const k = PrivateKey.fromRandom().toPublicKey().toString();
  await assert.rejects(w.shop.reserve({ slug: 'valet-stand', receiveKey: k, licenceSha256: w.licenceSha256, waiver: true, ip: '1' }), code('NO_LICENCE'));
  w.model.status = 'draft';
  await assert.rejects(w.shop.view('valet-stand'), code('NOT_FOUND'));
  await assert.rejects(w.shop.challenge({ slug: 'valet-stand', ip: '1' }), code('NOT_FOUND'));
});

test('the signed sale is a whole, valid transaction', async () => {
  const w = await world(), b = await buy(w, w.wallet());
  assert.ok(await w.chain.txs.get(b.txid).verify('scripts only'));
  assert.ok(Transaction.fromHex(w.chain.txs.get(b.txid).toHex()));
});
