// Look at the shop on this computer with a pretend chain, wallet and price. Nothing leaves the machine.
//   node scripts/preview.mjs [port]      then open http://localhost:<port>/m/valet-stand
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../lib/shop/http.js';
import { world } from '../test/world.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.json': 'application/json', '.txt': 'text/plain' };
export async function preview(port, options) {
  const w = await world(options), csp = JSON.parse(await readFile(join(ROOT, 'vercel.json'))).headers[0].headers[0].value.replace('; upgrade-insecure-requests', '');
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, `http://localhost:${port}`), send = (s, t, b) => { res.writeHead(s, { 'Content-Type': t, 'Content-Security-Policy': csp }); res.end(b); };
    if (u.pathname.startsWith('/api/shop/')) {
      let raw = ''; for await (const c of req) raw += c;
      let body; try { body = raw ? JSON.parse(raw) : undefined; } catch { body = null; }
      const r = await handle(w.shop, { method: req.method, action: u.pathname.slice(10), query: Object.fromEntries(u.searchParams), body, ip: 'local', origin: req.headers.origin, auth: req.headers.authorization }, { origins: [`http://localhost:${port}`], adminToken: 'preview' });
      return send(r.status, 'application/json', JSON.stringify(r.body));
    }
    const p = /^\/m\/[a-z0-9-]+$/.test(u.pathname) ? '/m.html' : /^\/receipt\/[0-9a-f]{32}$/.test(u.pathname) ? '/receipt.html' : u.pathname === '/' ? '/index.html' : normalize(u.pathname);
    try { return send(200, TYPES[extname(p)] ?? 'application/octet-stream', await readFile(join(ROOT, p))); } catch { return send(404, 'text/plain', 'Not found'); }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { ...w, server };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const port = Number(process.argv[2] ?? 4178); await preview(port); console.log(`http://localhost:${port}/m/valet-stand`); }
