import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const gameRoot = resolve(fileURLToPath(new URL('./game/', import.meta.url)));
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
]);

const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  let target;
  try {
    target = resolve(gameRoot, `.${decodeURIComponent(pathname)}`);
    if (target !== gameRoot && !target.startsWith(`${gameRoot}${sep}`)) throw new Error('outside game root');
    if (statSync(target).isDirectory()) target = resolve(target, 'index.html');
    const body = readFileSync(target);
    response.writeHead(200, {
      'content-type': mime.get(extname(target).toLowerCase()) ?? 'application/octet-stream',
      'content-length': body.byteLength,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
});

const port = Number(process.env.PORT ?? 8765);
server.listen(port, '127.0.0.1', () => console.log(`BotArena game: http://127.0.0.1:${port}`));
