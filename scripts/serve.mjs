// Static server for public/ with Range support (audio seeking) and the headers from vercel.json.
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public', import.meta.url));
const { headers: rules } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};

function resolve(url) {
  try {
    const path = decodeURIComponent(url.split('?')[0]);
    const file = join(root, path === '/' ? 'index.html' : path);
    return file.startsWith(root + sep) && !path.includes('\0') ? { path, file } : null;
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const fail = (status, extra) => res.writeHead(status, extra).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, { Allow: 'GET, HEAD' });
  const target = resolve(req.url);
  if (!target) return fail(403);
  const info = await stat(target.file).catch(() => null);
  if (!info?.isFile()) return fail(404);

  for (const rule of rules) {
    if (new RegExp(`^${rule.source}$`).test(target.path)) {
      for (const { key, value } of rule.headers) res.setHeader(key, value);
    }
  }
  res.setHeader('Content-Type', TYPES[extname(target.file)] ?? 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');

  let start = 0;
  let end = info.size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(Number(range[2]), end);
    if (start > end) return fail(416, { 'Content-Range': `bytes */${info.size}` });
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
  }
  res.setHeader('Content-Length', Math.max(0, end - start + 1));
  if (req.method === 'HEAD' || info.size === 0) return res.end();
  createReadStream(target.file, { start, end }).on('error', () => res.destroy()).pipe(res);
}).listen(Number(process.env.PORT ?? 4173), '127.0.0.1', function () {
  console.log(`http://127.0.0.1:${this.address().port}`);
});
