/**
 * Hamdast central proxy — Gemini (Vercel Function, Node.js runtime).
 * Runs on the same domain as the app, so ISPs that block workers.dev can't block it.
 *
 *   POST /api/gemini   (any ?model= is ignored: always gemini-3.5-flash-lite, the model with free quota)
 *   body: Gemini generateContent body  →  streams Gemini's SSE straight back
 *   If Google answers 429 (quota) and the request used Google Search grounding,
 *   it retries once without grounding, so the user still gets a reply.
 *
 * Vercel → Project → Settings → Environment Variables:
 *   GEMINI_API_KEY   (required)
 *   ALLOWED_ORIGINS  (optional, comma-separated extra sites allowed to call this, e.g. a custom domain)
 *
 * Stores nothing and logs no message content.
 */
export const config = { maxDuration: 60 };

const MODEL = 'gemini-3.5-flash-lite'; // forced: other models have 0 free quota on this key
const MAX_BODY = 12 * 1024 * 1024;                       // photos arrive as base64
const LIMIT = { requests: 40, windowMs: 10 * 60 * 1000 }; // per IP, same as the Worker (best effort, per instance)
const hits = new Map();

const json = (status, message) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers: { 'content-type': 'application/json' } });

function clientIp(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < LIMIT.windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > LIMIT.windowMs) hits.delete(k);
  return list.length > LIMIT.requests;
}

/** Only the app itself (same site) or explicitly allowed sites may call this. */
function originAllowed(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin navigations/tools; the rate limit still applies
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  try { return new URL(origin).host === host || extra.includes(origin); } catch { return false; }
}

export async function POST(request) {
  if (!process.env.GEMINI_API_KEY) return json(501, 'Gemini is not configured on the server (GEMINI_API_KEY).');
  if (!originAllowed(request)) return json(403, 'Origin not allowed.');
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json(413, 'Message too large.');
  if (rateLimited(clientIp(request))) return json(429, 'Too many messages, please wait a few minutes.');

  let body;
  try { body = await request.json(); } catch { return json(400, 'Bad JSON.'); }

  body.generationConfig = { ...(body.generationConfig || {}) };
  body.generationConfig.maxOutputTokens = Math.min(body.generationConfig.maxOutputTokens || 8000, 8000);

  const call = (b) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify(b),
    signal: request.signal,
  });

  let upstream = await call(body);
  if (upstream.status === 429 && body.tools) {
    // Grounding has its own (smaller) quota; answer without live search rather than fail.
    await upstream.body?.cancel();
    delete body.tools;
    upstream = await call(body);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
    },
  });
}
