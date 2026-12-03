// The bModelX example shape: an original low-poly gold gem (no brand, no real object).
// Writes ../example-gem.glb (the viewer's "Try our example" model) and ../gem.svg (a flat drawing of the same mesh,
// used in the hero and on the share card). Run: node media-src/gem.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Icosahedron (20 faces), stretched upright, with a small seeded jitter so the facets read as hand-cut.
const t = (1 + Math.sqrt(5)) / 2;
let V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
V = V.map(norm);
const mid = new Map();
const midpoint = (a, b) => {
  const k = a < b ? `${a}_${b}` : `${b}_${a}`;
  if (!mid.has(k)) { V.push(norm(V[a].map((x, i) => (x + V[b][i]) / 2))); mid.set(k, V.length - 1); }
  return mid.get(k);
};
if (process.env.SUB) F = F.flatMap(([a, b, c]) => { const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
V = V.map(([x, y, z]) => { const r = 0.94 + rnd() * 0.1; return [x * r, y * r * 1.28, z * r]; });

const sub = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---- GLB (flat shaded: three vertices per face, one normal per face) ----
const pos = [], nor = [];
for (const [a, b, c] of F) {
  const n = norm(cross(sub(V[b], V[a]), sub(V[c], V[a])));
  for (const i of [a, b, c]) { pos.push(...V[i]); nor.push(...n); }
}
const P = new Float32Array(pos), N = new Float32Array(nor);
const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
const bin = Buffer.concat([Buffer.from(P.buffer), Buffer.from(N.buffer)]);
const count = P.length / 3;
const gltf = {
  asset: { version: '2.0', generator: 'bModelX example gem (media-src/gem.mjs)', copyright: 'The Bitcoin Corporation Ltd' },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'bModelX gem' }],
  meshes: [{ name: 'gem', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }],
  materials: [{ name: 'gold', pbrMetallicRoughness: { baseColorFactor: [1, 0.78, 0.26, 1], metallicFactor: 0.9, roughnessFactor: 0.32 } }],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: P.byteLength, target: 34962 }, { buffer: 0, byteOffset: P.byteLength, byteLength: N.byteLength, target: 34962 }],
  accessors: [
    { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max },
    { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
  ],
};
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const binP = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + binP.length, 8);
jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
bh.writeUInt32LE(binP.length, 0); bh.writeUInt32LE(0x004e4942, 4);
writeFileSync(join(here, '..', 'example-gem.glb'), Buffer.concat([head, jh, json, bh, binP]));

// ---- SVG: the same mesh, turned a little, drawn flat with gold shading ----
const rot = ([x, y, z], yaw, pitch) => {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
  return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
};
const R = V.map((v) => rot(v, 0.42, 0.26));
const light = norm([-0.5, 0.75, 0.6]);
const stops = [[0, [58, 40, 0]], [0.45, [201, 143, 0]], [0.75, [255, 210, 77]], [1, [255, 240, 184]]];
const shade = (s) => {
  s = Math.max(0, Math.min(1, s));
  for (let i = 1; i < stops.length; i++) if (s <= stops[i][0]) {
    const [s0, c0] = stops[i - 1], [s1, c1] = stops[i], k = (s - s0) / (s1 - s0);
    return '#' + c0.map((c, j) => Math.round(c + (c1[j] - c) * k).toString(16).padStart(2, '0')).join('');
  }
  return '#fff0b8';
};
const S = 172, C = 250; // scale and centre in a 500x500 box (y up in the mesh, down in SVG)
const faces = F.map(([a, b, c]) => {
  const n = norm(cross(sub(R[b], R[a]), sub(R[c], R[a])));
  return { a, b, c, n, z: (R[a][2] + R[b][2] + R[c][2]) / 3 };
}).filter((f) => f.n[2] > 0).sort((p, q) => p.z - q.z);
const pt = (i) => `${(C + R[i][0] * S).toFixed(1)},${(C - R[i][1] * S).toFixed(1)}`;
const polys = faces.map((f) => {
  const s = 0.18 + 0.82 * Math.max(0, dot(f.n, light)) + 0.12 * f.n[2];
  const col = shade(s);
  return `<polygon points="${pt(f.a)} ${pt(f.b)} ${pt(f.c)}" fill="${col}" stroke="${col}" stroke-width=".6"/>`;
}).join('');
const edges = faces.map((f) => `<polygon points="${pt(f.a)} ${pt(f.b)} ${pt(f.c)}"/>`).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500">${polys}<g fill="none" stroke="#000" stroke-opacity=".22" stroke-width="1" stroke-linejoin="round">${edges}</g></svg>`;
writeFileSync(join(here, '..', 'gem.svg'), svg);
console.log(`example-gem.glb: ${F.length} faces, ${count} vertices; gem.svg: ${faces.length} visible faces, ${svg.length} bytes`);
