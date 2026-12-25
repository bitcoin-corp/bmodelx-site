// A simple valet stand for building the shop: a stand-in, not the model that will be sold.
// Writes ../models/valet-stand.glb. Run: node media-src/valet-stand.mjs
import { writeFileSync } from 'node:fs';
const P = [], N = [], groups = [];
const box = (cx, cy, cz, w, h, d, tilt = 0) => {
  const c = Math.cos(tilt), s = Math.sin(tilt), rot = ([x, y, z]) => [x, y * c - z * s, y * s + z * c];
  for (const [n, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]]) {
    const at = (a, b) => rot([0, 1, 2].map((i) => ((n[i] + a * u[i] + b * v[i]) * [w, h, d][i]) / 2)).map((x, i) => x + [cx, cy, cz][i]);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { P.push(...at(a, b)); N.push(...rot(n)); }
  }
};
const group = (colour, metal, rough, draw) => { const from = P.length / 3; draw(); groups.push({ from, count: P.length / 3 - from, colour, metal, rough }); };
group([0.05, 0.05, 0.06, 1], 0.1, 0.5, () => { box(0, 0.55, 0, 0.62, 0.9, 0.42); box(0, 0.06, 0, 0.74, 0.12, 0.54); });
group([1, 0.72, 0.2, 1], 0.9, 0.3, () => { box(0, 1.02, 0, 0.7, 0.04, 0.5); box(0, 0.13, 0, 0.76, 0.03, 0.56); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) box(-0.21 + c * 0.14, 0.42 + r * 0.17, 0.222, 0.05, 0.09, 0.02); });
group([0.5, 0.06, 0.08, 1], 0, 0.8, () => { box(0, 1.1, 0.02, 0.6, 0.04, 0.42, 0.28); });
group([0.93, 0.9, 0.82, 1], 0, 0.9, () => { box(-0.02, 1.135, 0.02, 0.36, 0.012, 0.26, 0.28); });
group([0.05, 0.05, 0.06, 1], 0.1, 0.5, () => { for (const x of [-0.42, 0.42]) box(x, 0.8, -0.1, 0.03, 1.6, 0.03); });
group([1, 0.72, 0.2, 1], 0.6, 0.35, () => { box(0, 1.66, -0.1, 0.98, 0.2, 0.05); });
const pos = new Float32Array(P), nor = new Float32Array(N), bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(nor.buffer)]);
const acc = [], prims = [];
for (const g of groups) {
  const xs = P.slice(g.from * 3, (g.from + g.count) * 3), lim = (f) => [0, 1, 2].map((k) => Math.fround(f(...xs.filter((_, i) => i % 3 === k))));
  acc.push({ bufferView: 0, byteOffset: g.from * 12, componentType: 5126, count: g.count, type: 'VEC3', min: lim(Math.min), max: lim(Math.max) }, { bufferView: 1, byteOffset: g.from * 12, componentType: 5126, count: g.count, type: 'VEC3' });
  prims.push({ attributes: { POSITION: acc.length - 2, NORMAL: acc.length - 1 }, material: prims.length });
}
const j = { asset: { version: '2.0', generator: 'bModelX (media-src/valet-stand.mjs)', copyright: 'The Bitcoin Corporation Ltd' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Valet stand (stand-in)' }], meshes: [{ primitives: prims }],
  materials: groups.map((g) => ({ pbrMetallicRoughness: { baseColorFactor: g.colour, metallicFactor: g.metal, roughnessFactor: g.rough } })), buffers: [{ byteLength: bin.length }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 }, { buffer: 0, byteOffset: pos.byteLength, byteLength: nor.byteLength, target: 34962 }], accessors: acc };
let json = Buffer.from(JSON.stringify(j)); json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
const head = Buffer.alloc(20); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16);
const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
writeFileSync(new URL('../models/valet-stand.glb', import.meta.url), Buffer.concat([head, json, bh, bin]));
console.log('polygons', P.length / 9);
