/**
 * Yaren central proxy — Gemini (Vercel Function, Node.js runtime).
 * Runs on the same domain as the app, so ISPs that block workers.dev can't block it.
 *
 *   POST /api/gemini   (always gemini-3.5-flash-lite, the model with free quota)
 *   body: Gemini generateContent body  →  streams Gemini's SSE straight back
 *   If Google answers 429 (quota) and the request used Google Search grounding,
 *   it retries once without grounding and sets the header `x-yaren-search: off`,
 *   so the app can tell the user that live search was skipped.
 *
 * Lock-down (v3.0):
 *   - Origin: only https://kind-friend-six.vercel.app, this project's preview URLs
 *     (kind-friend-…-kindfriend1.vercel.app) and any ALLOWED_ORIGINS. Requests with no Origin, or from
 *     another site, get 403. (A script can fake headers, so the rate limits below
 *     are the real guard against quota draining.)
 *   - Rate limit per IP: 20 messages / 10 minutes and 150 / day, plus a ceiling
 *     per server instance. Best effort: counters live in each instance's memory.
 *     For a hard global limit, put Upstash Redis / Vercel KV behind rateLimited().
 *   - Only the fields the app sends are forwarded (no other models, tools or settings).
 *
 * Vercel → Project → Settings → Environment Variables:
 *   GEMINI_API_KEY   (required)
 *   ALLOWED_ORIGINS  (optional, comma-separated extra origins, e.g. https://yaren.app)
 *
 * Stores nothing and logs no message content.
 */
export const config = { maxDuration: 60 };

const MODEL = 'gemini-3.5-flash-lite'; // forced: other models have 0 free quota on this key
const PRODUCTION_ORIGIN = 'https://kind-friend-six.vercel.app';
// This project's own Vercel preview addresses only (they always end in "-kindfriend1.vercel.app",
// the team's scope). Not every *.vercel.app: that would let any Vercel site use our quota.
const PREVIEW_ORIGIN = /^https:\/\/kind-friend-[a-z0-9-]+-kindfriend1\.vercel\.app$/;
const MAX_BODY = 8 * 1024 * 1024;  // photos arrive as base64 (the app compresses them to well under 1 MB)
const MAX_TURNS = 60;
const LIMITS = [
  { requests: 20, windowMs: 10 * 60 * 1000 },     // short burst
  { requests: 150, windowMs: 24 * 60 * 60 * 1000 }, // per day
];
const INSTANCE_LIMIT = { requests: 900, windowMs: 60 * 60 * 1000 }; // whole instance, per hour
const hits = new Map();
let instanceHits = [];

const json = (status, message, extra = {}) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });

function clientIp(request) {
  // Vercel sets x-real-ip / x-forwarded-for itself; the client can't override them.
  return request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

export function rateLimited(ip, now = Date.now()) {
  const longest = Math.max(...LIMITS.map((l) => l.windowMs));
  const list = (hits.get(ip) || []).filter((t) => now - t < longest);
  if (LIMITS.some((l) => list.filter((t) => now - t < l.windowMs).length >= l.requests)) {
    hits.set(ip, list);
    return true;
  }
  instanceHits = instanceHits.filter((t) => now - t < INSTANCE_LIMIT.windowMs);
  if (instanceHits.length >= INSTANCE_LIMIT.requests) return true;
  list.push(now);
  instanceHits.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > longest) hits.delete(k);
  return false;
}

export function allowedOrigins(env = process.env) {
  const set = new Set([PRODUCTION_ORIGIN]);
  if (env.VERCEL_URL) set.add(`https://${env.VERCEL_URL}`);
  if (env.VERCEL_BRANCH_URL) set.add(`https://${env.VERCEL_BRANCH_URL}`);
  if (env.VERCEL_PROJECT_PRODUCTION_URL) set.add(`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`);
  (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean).forEach((o) => set.add(o));
  return set;
}

/** Strict: the browser must say it is our page. No Origin (curl, other servers) = refused. */
export function originAllowed(request, env = process.env) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'same-site') return false;
  const local = env.VERCEL_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return local || PREVIEW_ORIGIN.test(origin) || allowedOrigins(env).has(origin);
}

/** Forward only what the app itself sends. */
function cleanBody(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.contents) || !body.contents.length) return null;
  const maxOutputTokens = Math.min(Number(body.generationConfig?.maxOutputTokens) || 8000, 8000);
  const out = {
    contents: body.contents.slice(-MAX_TURNS),
    generationConfig: { maxOutputTokens },
  };
  if (body.systemInstruction?.parts) out.systemInstruction = { parts: body.systemInstruction.parts.slice(0, 4) };
  if (Array.isArray(body.tools) && body.tools.some((t) => t && 'google_search' in t)) out.tools = [{ google_search: {} }];
  return out;
}

export async function POST(request) {
  if (!originAllowed(request)) return json(403, 'Origin not allowed.');
  if (!process.env.GEMINI_API_KEY) return json(501, 'Gemini is not configured on the server (GEMINI_API_KEY).');
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json(413, 'Message too large.');
  if (rateLimited(clientIp(request))) return json(429, 'Too many messages, please wait a few minutes.', { 'retry-after': '600' });

  let body;
  try { body = cleanBody(await request.json()); } catch { return json(400, 'Bad JSON.'); }
  if (!body) return json(400, 'Bad request.');

  const call = (b) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify(b),
    signal: request.signal,
  });

  let upstream = await call(body);
  let searchSkipped = !body.tools;
  if (upstream.status === 429 && body.tools) {
    // Grounding has its own (smaller) quota; answer without live search rather than fail.
    await upstream.body?.cancel();
    delete body.tools;
    searchSkipped = true;
    upstream = await call(body);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
      'x-yaren-search': searchSkipped ? 'off' : 'on',
    },
  });
}

/** Anything but POST is refused (also covers OPTIONS preflights from other sites). */
export function GET() { return json(405, 'Method not allowed.', { allow: 'POST' }); }
export function OPTIONS() { return json(405, 'Method not allowed.', { allow: 'POST' }); }
