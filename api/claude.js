/**
 * Hamdast central proxy — Claude (Vercel Function, Node.js runtime).
 * Used when the main brain is set to Claude, or for "ask Claude…" consultations.
 *
 *   POST /api/claude
 *   body: Anthropic Messages API body  →  streams Anthropic's SSE straight back
 *
 * Vercel → Project → Settings → Environment Variables:
 *   ANTHROPIC_API_KEY (optional — without it this route answers 501 and the app
 *                      shows a friendly error; Gemini keeps working)
 *   ALLOWED_ORIGINS   (optional, comma-separated extra sites allowed to call this)
 *
 * Stores nothing and logs no message content.
 */
export const config = { maxDuration: 60 };

const MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_BODY = 12 * 1024 * 1024;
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

function originAllowed(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  try { return new URL(origin).host === host || extra.includes(origin); } catch { return false; }
}

export async function POST(request) {
  if (!process.env.ANTHROPIC_API_KEY) return json(501, 'Claude is not configured on the server (ANTHROPIC_API_KEY).');
  if (!originAllowed(request)) return json(403, 'Origin not allowed.');
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json(413, 'Message too large.');
  if (rateLimited(clientIp(request))) return json(429, 'Too many messages, please wait a few minutes.');

  let body;
  try { body = await request.json(); } catch { return json(400, 'Bad JSON.'); }
  if (!MODELS.has(body.model)) body.model = DEFAULT_MODEL;
  body.max_tokens = Math.min(body.max_tokens || 8000, 8000);

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify(body),
    signal: request.signal,
  });

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
    },
  });
}
