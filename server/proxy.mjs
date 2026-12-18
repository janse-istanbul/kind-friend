/**
 * Hamdast central proxy — plain Node 18+ version (no dependencies).
 * Same contract as server/worker.js; use whichever host you prefer.
 *
 *   ANTHROPIC_API_KEY=sk-ant-... GEMINI_API_KEY=AIza... \
 *   ALLOWED_ORIGIN=https://your-app.example node server/proxy.mjs
 *
 * Put it behind HTTPS (e.g. Render, Railway, Fly.io, or nginx + Let's Encrypt)
 * and set PROXY_API_URL in js/config.js to its base URL.
 */
import http from 'node:http';
import worker from './worker.js';

const env = {
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN,
};
if (!env.ANTHROPIC_API_KEY && !env.GEMINI_API_KEY) { console.error('Set ANTHROPIC_API_KEY and/or GEMINI_API_KEY'); process.exit(1); }
const PORT = process.env.PORT || 8787;

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
  headers.set('cf-connecting-ip', req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || 'x');
  const request = new Request(`http://localhost${req.url}`, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const response = await worker.fetch(request, env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) for await (const chunk of response.body) res.write(chunk);
  res.end();
}).listen(PORT, () => console.log(`Hamdast proxy on :${PORT}`));
