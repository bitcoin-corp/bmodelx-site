/**
 * Numbered copies of one of our own models, in the format bWalletX already reads as "Copy k of N"
 * (bwalletX src/mobile/mint/numberedRun.ts writes it, src/mobile/media/masterCopy.ts checks it).
 *
 * What differs from the wallet's own numbered mint: the MASTER carries a picture, never the model. It also carries the
 * sha256 of the detailed file and of the buyer's licence. The copy format allows no extra fields, so each copy records
 * both hashes inside its own picture (a PNG text chunk, lib/shop/png.js). The copy's `seal` covers the picture and the
 * maker signs the seal, so neither hash can be changed afterwards.
 *
 * ⚠ Copies are locked to the SHOP's key when they are made, then sent to the buyer. Never mint a copy straight to a
 * buyer: the seal covers the owner lock, so a buyer could repeat an output locked to themselves and own two of "#7".
 */
import { BigNumber, BSM, ECDSA, Hash, OP, P2PKH, Script, Signature, Utils } from '@bsv/sdk';
import { readHashes } from './png.js';

const { toArray, toHex, toUTF8 } = Utils;
export const MAP_PREFIX = '1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5';
export const AIP_PREFIX = '15PciHG22SNLQJXMoSUaWVi7WSqc7hCfva';
const AIP_ALGORITHM = 'BITCOIN_ECDSA';
const PIPE = 0x7c;
const OUTPOINT = /^[0-9a-f]{64}_\d+$/;
const HEX64 = /^[0-9a-f]{64}$/;
export const COPY_KEYS = ['app', 'type', 'name', 'subType', 'subTypeData', 'kind', 'edition', 'editions', 'master', 'seal'];

export const sha256Hex = (bytes) => toHex(Hash.sha256(Array.from(bytes)));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** OP_0 OP_IF "ord" OP_1 <type> OP_0 <body> OP_ENDIF, the P2PKH lock, then OP_RETURN and the MAP when there is one. */
export function inscription(address, body, contentType, map) {
  const s = new Script()
    .writeOpCode(OP.OP_0).writeOpCode(OP.OP_IF)
    .writeBin(toArray('ord', 'utf8')).writeOpCode(OP.OP_1)
    .writeBin(toArray(contentType, 'utf8')).writeOpCode(OP.OP_0)
    .writeBin(Array.from(body)).writeOpCode(OP.OP_ENDIF);
  for (const c of new P2PKH().lock(address).chunks) s.chunks.push(c);
  if (!map) return Script.fromHex(new Script(s.chunks).toHex());
  s.writeOpCode(OP.OP_RETURN);
  writeMap(s, map);
  return s;
}
function writeMap(s, map) {
  s.writeBin(toArray(MAP_PREFIX, 'utf8'));
  s.writeBin(toArray('SET', 'utf8'));
  for (const [k, v] of Object.entries(map)) { s.writeBin(toArray(k, 'utf8')); s.writeBin(toArray(v, 'utf8')); }
}

/** The bytes a maker's signature covers: OP_RETURN, every push after it, then "|". */
function aipMessage(chunks) {
  const buf = [];
  let seen = false;
  for (const c of chunks) {
    if (c.op === OP.OP_RETURN) { buf.push(OP.OP_RETURN); seen = true; } else if (seen && c.data?.length) buf.push(...c.data);
  }
  buf.push(PIPE);
  return buf;
}
/** Adds the maker's signature to a script that ends in a MAP. */
export function signMap(script, key) {
  const hash = new BigNumber(BSM.magicHash(aipMessage(script.chunks)));
  const pub = key.toPublicKey();
  const sig = ECDSA.sign(hash, key, true);
  const out = new Script(script.chunks.slice());
  out.writeBin([PIPE]);
  for (const t of [AIP_PREFIX, AIP_ALGORITHM, pub.toAddress()]) out.writeBin(toArray(t, 'utf8'));
  out.writeBin(sig.toCompact(sig.CalculateRecoveryFactor(pub, hash), true));
  return out;
}

const TITLE_MAX = 100;
export function copyName(title, k, n) {
  const tail = ` #${k.toLocaleString('en-GB')} of ${n.toLocaleString('en-GB')}`;
  const t = title.trim(), room = TITLE_MAX - tail.length;
  return (t.length > room ? `${t.slice(0, room - 1).trimEnd()}…` : t) + tail;
}

/** The master: a picture, the size of the run, who signs the copies, and the two hashes. */
export function masterScript({ title, description, copies, signer, picture, address, fileSha256, licenceSha256, licenceUrl }) {
  if (!Number.isInteger(copies) || copies < 2 || copies > 1000) throw new Error('A run is 2 to 1,000 copies');
  if (!HEX64.test(fileSha256) || !HEX64.test(licenceSha256)) throw new Error('Both hashes are needed');
  return inscription(address, picture, 'image/png', {
    app: 'bModelX', type: 'ord', name: title,
    subType: 'collection',
    subTypeData: JSON.stringify({ description, quantity: copies, rarityLabels: [], traits: {} }),
    kind: 'model', edition: 'master', editions: String(copies), signer,
    fileSha256, licenceSha256, licence: licenceUrl,
  });
}

/** Copy k of n, sealed to its picture and the shop's lock, signed by the maker. */
export function copyScript({ title, masterId, k, n, picture, address, key }) {
  if (!OUTPOINT.test(masterId)) throw new Error('Bad master');
  const prefix = inscription(address, picture, 'image/png').toHex();
  const unsigned = inscription(address, picture, 'image/png', {
    app: 'bModelX', type: 'ord', name: copyName(title, k, n),
    subType: 'collectionItem', subTypeData: JSON.stringify({ collectionId: masterId, mintNumber: k }),
    kind: 'model', edition: `${k}/${n}`, editions: String(n), master: masterId,
    seal: toHex(Hash.sha256(toArray(prefix, 'hex'))),
  });
  if (!unsigned.toHex().startsWith(prefix)) throw new Error('Could not build the copy');
  return signMap(unsigned, key);
}

// ── Checking ───────────────────────────────────────────────────────────────────────────────────────────────

/** Everything after OP_RETURN arrives from the parser as one push: split it back into its own pushes. */
function expand(script) {
  const out = [];
  for (const c of script.chunks) {
    if (c.op === OP.OP_RETURN && c.data?.length) out.push({ op: OP.OP_RETURN }, ...Script.fromBinary(c.data).chunks);
    else out.push(c);
  }
  return out;
}
/** The picture inside an inscription built by `inscription`, or null. */
export function pictureOf(scriptHex) {
  const c = Script.fromHex(scriptHex).chunks;
  if (c[0]?.op !== OP.OP_0 || c[1]?.op !== OP.OP_IF || toUTF8(c[2]?.data ?? []) !== 'ord' || c[3]?.op !== OP.OP_1) return null;
  if (toUTF8(c[4]?.data ?? []) !== 'image/png' || c[5]?.op !== OP.OP_0 || c[7]?.op !== OP.OP_ENDIF) return null;
  return Uint8Array.from(c[6]?.data ?? []);
}
/** MAP fields of a script that ends in one (and, for a copy, its signature). */
export function readMap(scriptHex) {
  const ch = expand(Script.fromHex(scriptHex));
  const ret = ch.findIndex((c) => c.op === OP.OP_RETURN);
  if (ret < 1) return null;
  const parts = [[]];
  for (const c of ch.slice(ret + 1)) {
    const d = c.data ?? [];
    if (d.length === 1 && d[0] === PIPE) parts.push([]); else parts.at(-1).push(d);
  }
  const [map, aip] = parts;
  if (parts.length > 2 || map.length < 4 || map.length % 2 || toUTF8(map[0]) !== MAP_PREFIX || toUTF8(map[1]) !== 'SET') return null;
  const fields = {};
  for (let i = 2; i < map.length; i += 2) {
    const k = toUTF8(map[i]);
    if (Object.hasOwn(fields, k)) return null;
    fields[k] = toUTF8(map[i + 1]);
  }
  // Byte for byte what those fields write: nothing hidden in an odd push.
  const canon = new Script();
  writeMap(canon, fields);
  if (canon.chunks.length !== map.length || canon.chunks.some((c, i) => !same(c.data ?? [], map[i]))) return null;
  const cut = ch.findIndex((c, i) => i > ret && c.data?.length === 1 && c.data[0] === PIPE);
  return {
    fields, aip, message: aipMessage(ch.slice(0, cut < 0 ? undefined : cut)),
    prefix: new Script(Script.fromHex(scriptHex).chunks.slice(0, Script.fromHex(scriptHex).chunks.findIndex((c) => c.op === OP.OP_RETURN))).toHex(),
  };
}
function signedBy(message, signature, address) {
  try {
    const sig = Signature.fromCompact(signature), hash = new BigNumber(BSM.magicHash(message));
    for (let r = 0; r < 4; r++) {
      try {
        const pub = sig.RecoverPublicKey(r, hash);
        if (pub.toAddress() === address && BSM.verify(message, sig, pub)) return true;
      } catch { /* next */ }
    }
  } catch { /* malformed */ }
  return false;
}

/** The master as we expect it for this model, or null. */
export function verifyMaster(scriptHex, { copies, fileSha256, licenceSha256 }) {
  try {
    const m = readMap(scriptHex)?.fields;
    if (!m || m.edition !== 'master' || m.subType !== 'collection' || m.editions !== String(copies) || !m.signer) return null;
    if (m.fileSha256 !== fileSha256 || m.licenceSha256 !== licenceSha256) return null;
    return m;
  } catch { return null; }
}

/** {k, n} when this script is a genuine copy of that master, carrying the same two hashes; else null. */
export function verifyCopy(scriptHex, masterId, master) {
  try {
    const p = readMap(scriptHex);
    if (!p?.aip || p.aip.length !== 4 || toUTF8(p.aip[0]) !== AIP_PREFIX || toUTF8(p.aip[1]) !== AIP_ALGORITHM) return null;
    const f = p.fields, keys = Object.keys(f);
    const want = COPY_KEYS.filter((k) => k !== 'kind' || 'kind' in f);
    if (keys.length !== want.length || keys.some((k, i) => k !== want[i] || !f[k])) return null;
    if (f.master !== masterId || toUTF8(p.aip[2]) !== master.signer || !signedBy(p.message, p.aip[3], master.signer)) return null;
    const e = /^([1-9]\d{0,3})\/([1-9]\d{0,3})$/.exec(f.edition);
    if (!e || +e[1] > +e[2] || f.editions !== e[2] || master.editions !== e[2] || f.subType !== 'collectionItem') return null;
    const std = JSON.parse(f.subTypeData);
    if (std.collectionId !== masterId || std.mintNumber !== +e[1]) return null;
    if (!scriptHex.toLowerCase().startsWith(p.prefix) || toHex(Hash.sha256(toArray(p.prefix, 'hex'))) !== f.seal) return null;
    const h = readHashes(pictureOf(scriptHex) ?? new Uint8Array());
    if (h.fileSha256 !== master.fileSha256 || h.licenceSha256 !== master.licenceSha256) return null;
    return { k: +e[1], n: +e[2] };
  } catch { return null; }
}
