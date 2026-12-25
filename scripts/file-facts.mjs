// The facts the page states about a detailed model file: size, polygons and sha256. Reads it, never copies it.
//   node scripts/file-facts.mjs /path/outside/the/repo/model.glb
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function facts(bytes, name) {
  const b = Buffer.from(bytes);
  if (b.toString('latin1', 0, 4) !== 'glTF' || b.readUInt32LE(4) !== 2 || b.readUInt32LE(8) !== b.length) throw new Error('Not a complete GLB (glTF 2.0) file');
  const g = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  // Triangles drawn, counting a mesh once for every place it's used.
  const tris = (p) => { const n = g.accessors[p.indices ?? p.attributes.POSITION].count, m = p.mode ?? 4; return m === 4 ? Math.floor(n / 3) : m === 5 || m === 6 ? Math.max(0, n - 2) : 0; };
  const mesh = (g.meshes ?? []).map((m) => m.primitives.reduce((a, p) => a + tris(p), 0));
  const polygons = (g.nodes ?? []).reduce((a, n) => a + (n.mesh === undefined ? 0 : mesh[n.mesh]), 0);
  return { name, type: 'GLB (glTF 2.0)', bytes: b.length, polygons, sha256: createHash('sha256').update(b).digest('hex') };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const p = resolve(process.argv[2] ?? '');
  if (p.startsWith(resolve(new URL('..', import.meta.url).pathname))) throw new Error('Keep the detailed file outside this repo: the repo is public');
  console.log(JSON.stringify(facts(readFileSync(p), basename(p)), null, 2));
}
