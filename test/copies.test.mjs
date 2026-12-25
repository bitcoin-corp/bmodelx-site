import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PrivateKey, Script } from '@bsv/sdk';
import { copyScript, inscription, pictureOf, signMap, verifyCopy, verifyMaster } from '../lib/shop/copies.js';
import { readHashes, withHashes } from '../lib/shop/png.js';
import { facts } from '../scripts/file-facts.mjs';
import { handle } from '../lib/shop/http.js';
import { liveShop } from '../lib/shop/live.js';
import { chainFrom } from '../lib/shop/outside.js';
import { png, world } from './world.mjs';

test('every copy of a run checks out, and carries both hashes in its picture', async () => {
  const w = await world(), want = { copies: 5, fileSha256: w.model.file.sha256, licenceSha256: w.licenceSha256 };
  const master = verifyMaster(w.run.masterScript, want);
  assert.ok(master);
  w.run.copies.forEach((c, i) => {
    assert.deepEqual(verifyCopy(c.script, w.run.masterId, master), { k: i + 1, n: 5 });
    assert.deepEqual(readHashes(pictureOf(c.script)), { fileSha256: want.fileSha256, licenceSha256: want.licenceSha256 });
  });
  assert.equal(verifyMaster(w.run.masterScript, { ...want, licenceSha256: 'aa'.repeat(32) }), null);
  // The detailed file itself is in none of it.
  const bytes = Buffer.from(w.detailed).toString('hex').slice(200, 600);
  for (const t of w.chain.txs.values()) assert.ok(!t.toHex().includes(bytes));
});

test('forged and altered copies fail', async () => {
  const w = await world(), master = verifyMaster(w.run.masterScript, { copies: 5, fileSha256: w.model.file.sha256, licenceSha256: w.licenceSha256 });
  const good = w.run.copies[0].script, id = w.run.masterId, bad = (s) => assert.equal(verifyCopy(s, id, master), null);
  const hashes = { fileSha256: w.model.file.sha256, licenceSha256: w.licenceSha256 }, mine = PrivateKey.fromRandom();
  bad(copyScript({ title: 'Valet stand', masterId: id, k: 1, n: 5, picture: withHashes(png(), hashes), address: mine.toAddress(), key: mine }).toHex()); // someone else's signature
  const i = good.indexOf('6a'); bad(good.replace(/76a914[0-9a-f]{40}88ac/, `76a914${'22'.repeat(20)}88ac`)); // moved to another owner
  bad(good.replace(Buffer.from('1/5').toString('hex'), Buffer.from('2/5').toString('hex'))); assert.ok(i > 0);
  bad(good.replace(Buffer.from(hashes.licenceSha256).toString('hex'), Buffer.from('b'.repeat(64)).toString('hex')));
  bad(''); bad('00'); assert.equal(verifyCopy(good, id.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')), master), null);
  assert.equal(verifyCopy(signMap(inscription(mine.toAddress(), png(), 'image/png', { app: 'x', type: 'y' }), mine).toHex(), id, master), null);
  assert.ok(Script.fromHex(good));
});

test('a run is refused unless it is whole, genuine and ours to sell', async () => {
  const w = await world(), other = await world();
  await assert.rejects(w.shop.addRun({ slug: 'valet-stand', ...w.run, copies: w.run.copies.slice(1) }), { code: 'BAD_RUN' });
  await assert.rejects(w.shop.addRun({ slug: 'valet-stand', ...w.run, copies: other.run.copies }), { code: 'BAD_COPY' });
  await assert.rejects(w.shop.addRun({ slug: 'valet-stand', ...other.run }), { code: 'BAD_COPY' }); // locked to another shop's key
});

test('png hashes: written once, read back, refused when doubled or not a PNG', () => {
  const h = { fileSha256: 'a'.repeat(64), licenceSha256: 'b'.repeat(64) }, p = withHashes(png(), h);
  assert.deepEqual(readHashes(p), h); assert.throws(() => withHashes(p, h)); assert.throws(() => withHashes(new Uint8Array(40), h)); assert.deepEqual(readHashes(png()), {});
});

test('file facts match the model', () => {
  const f = facts(readFileSync(new URL('../models/valet-stand.glb', import.meta.url)), 'x.glb');
  assert.equal(f.polygons, 252); assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.throws(() => facts(Buffer.from('nope nope nope'), 'x'));
});

test('http: closed to other sites, totals need the token, errors stay plain', async () => {
  const w = await world(), o = { origins: ['https://bmodelx.com'], adminToken: 't' };
  const get = (action, x = {}) => handle(w.shop, { method: 'GET', action, ...x }, o), post = (action, x) => handle(w.shop, { method: 'POST', action, origin: 'https://bmodelx.com', ...x }, o);
  assert.equal((await get('model', { query: { slug: 'valet-stand' } })).status, 200);
  assert.equal((await get('totals')).status, 404); assert.equal((await get('totals', { auth: 'Bearer x' })).status, 404); assert.equal((await get('totals', { auth: 'Bearer t' })).status, 200);
  assert.equal((await handle(w.shop, { method: 'GET', action: 'totals', auth: 'Bearer undefined' }, { origins: [] })).status, 404);
  assert.equal((await post('challenge', { origin: 'https://evil.example', body: { slug: 'valet-stand' } })).status, 403);
  assert.equal((await post('challenge', { body: 'x' })).status, 400);
  for (const a of ['addRun', 'constructor', 'toString', '__proto__']) { assert.equal((await post(a, { body: {} })).status, 404); assert.equal((await get(a)).status, 404); }
  w.shop.view = async () => { throw new Error('secret database detail'); };
  const r = await get('model', { query: {} }); assert.equal(r.status, 503); assert.ok(!JSON.stringify(r.body).includes('secret'));
});

test('the live shop stays off until every setting is there, and the live catalogue is all drafts', async () => {
  assert.equal(liveShop({}), null); assert.equal(liveShop({ BMODELX_SHOP: '1' }), null);
  const c = JSON.parse(readFileSync(new URL('../shop/catalogue.json', import.meta.url)));
  for (const m of c.models) { assert.equal(m.status, 'draft'); assert.equal(m.priceGbp, null); }
});

test('indexers: unreadable or disagreeing answers throw, never "unspent"', async () => {
  const o = `${'ab'.repeat(32)}_0`, dot = o.replace('_', '.');
  const f = (map) => async (u) => { const k = Object.keys(map).find((x) => u.includes(x)); return k ? Response.json(map[k]) : new Response('', { status: 500 }); };
  await assert.rejects(chainFrom(f({ 'gorillapool': { spend: '' } })).spendOf(o));
  await assert.rejects(chainFrom(f({ '1sat.app': { outpoint: `${'cd'.repeat(32)}.0` } })).spendOf(o));
  assert.equal(await chainFrom(f({ '1sat.app': { outpoint: dot } })).spendOf(o), null);
  assert.equal(await chainFrom(f({ '1sat.app': { outpoint: dot }, 'gorillapool': { spend: 'ef'.repeat(32) } })).spendOf(o), 'ef'.repeat(32));
  await assert.rejects(chainFrom(f({ '1sat.app': { origin: dot }, 'gorillapool': { origin: { outpoint: `${'cd'.repeat(32)}_0` } } })).originOf(o));
});
