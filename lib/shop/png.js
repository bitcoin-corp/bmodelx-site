/** Writes and reads the two hashes in a copy's picture: PNG text chunks, which picture viewers ignore. */
import { crc32 } from 'node:zlib';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const isPng = (b) => b.length > 33 && SIG.every((x, i) => b[i] === x);
const FIELDS = { 'bmodelx-file-sha256': 'fileSha256', 'bmodelx-licence-sha256': 'licenceSha256' };

function* chunks(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 8; i + 12 <= b.length; ) {
    const n = v.getUint32(i), end = i + 12 + n;
    if (end > b.length) return;
    yield { at: i, end, type: String.fromCharCode(...b.subarray(i + 4, i + 8)), data: b.subarray(i + 8, i + 8 + n) };
    i = end;
  }
}
export function withHashes(png, { fileSha256, licenceSha256 }) {
  if (!isPng(png)) throw new Error('The copy picture must be a PNG');
  if (Object.keys(readHashes(png)).length) throw new Error('That picture already carries hashes');
  const parts = Object.entries({ 'bmodelx-file-sha256': fileSha256, 'bmodelx-licence-sha256': licenceSha256 }).map(([k, h]) => {
    if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(`Bad ${k}`);
    const body = Buffer.from(`tEXt${k}\0${h}`, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(body.length - 4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  });
  const ihdr = 8 + 25; // the header chunk is always first and always 25 bytes
  return new Uint8Array(Buffer.concat([png.subarray(0, ihdr), ...parts, png.subarray(ihdr)]));
}
export function readHashes(png) {
  const out = {};
  if (!isPng(png)) return out;
  for (const c of chunks(png)) {
    if (c.type !== 'tEXt') continue;
    const [k, v] = Buffer.from(c.data).toString('latin1').split('\0');
    const f = FIELDS[k];
    if (!f) continue;
    if (out[f]) return {}; // said twice: trust neither
    out[f] = v;
  }
  return out;
}
