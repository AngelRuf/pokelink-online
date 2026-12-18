import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { memoryStore } from './lib/room-store.mjs';
import { roomHandler } from './lib/rooms.mjs';

const publicDir = new URL('./public/', import.meta.url);
const types = new Map([
  ['/', 'text/html; charset=utf-8'], ['/style.css', 'text/css; charset=utf-8'],
  ...['app','scene','emulator','storage','room','video','cable','cable-clock','sw'].map(name => ['/' + name + '.js', 'text/javascript; charset=utf-8']),
  ['/manifest.webmanifest','application/manifest+json'], ['/icon.svg','image/svg+xml'],
  ['/icon-192.png','image/png'], ['/icon-512.png','image/png'],
  ['/engine/mgba.js','text/javascript; charset=utf-8'], ['/engine/mgba.wasm','application/wasm'],
  ['/engine/LICENSE.txt','text/plain; charset=utf-8'],
]);

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export function makeServer({ staleMs = 35_000 } = {}) {
  const handle = roomHandler({ store: memoryStore(), staleMs });
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/rooms' || url.pathname.startsWith('/api/rooms/')) {
        const incoming = new URL(url.pathname + url.search, 'http://' + req.headers.host);
        const options = { method: req.method, headers: req.headers };
        if (!['GET', 'HEAD', 'DELETE'].includes(req.method)) {
          options.body = Readable.toWeb(req);
          options.duplex = 'half';
        }
        const result = await handle(new Request(incoming, options), { client: req.socket.remoteAddress });
        res.writeHead(result.status, Object.fromEntries(result.headers));
        return res.end(await result.text());
      }

      const type = types.get(url.pathname);
      if (!type || !['GET', 'HEAD'].includes(req.method)) return json(res, 404, { error: 'Archivo no encontrado.' });
      const file = new URL(url.pathname === '/' ? 'index.html' : url.pathname.slice(1), publicDir);
      let info;
      try { info = await stat(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!info?.isFile()) return json(res, 404, { error: 'Archivo no encontrado.' });
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size });
      if (req.method === 'HEAD') return res.end();
      await pipeline(createReadStream(file), res);
    } catch {
      if (!res.headersSent && !res.destroyed) json(res, 500, { error: 'Error del servidor.' });
      else res.destroy();
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return server;
}

if (!process.env.NODE_TEST_CONTEXT) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  makeServer().listen(port, host, () => console.log('PokéLink Online disponible en http://' + host + ':' + port));
}
