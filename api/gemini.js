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
 * Lock-down (shared with /api/tts in api/_guard.js):
 *   - Origin: only https://yaran-ai.vercel.app, https://kind-friend-six.vercel.app, this project's preview URLs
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
import { json, clientIp, makeLimiter, originAllowed, notAllowed } from './_guard.js';

export const config = { maxDuration: 60 };

const MODEL = 'gemini-3.5-flash-lite'; // forced: other models have 0 free quota on this key
const MAX_BODY = 8 * 1024 * 1024;  // photos arrive as base64 (the app compresses them to well under 1 MB)
const MAX_TURNS = 60;
// 20 messages / 10 minutes and 150 / day per IP; 900 / hour for the whole instance.
export const rateLimited = makeLimiter(
  [{ requests: 20, windowMs: 10 * 60 * 1000 }, { requests: 150, windowMs: 24 * 60 * 60 * 1000 }],
  { requests: 900, windowMs: 60 * 60 * 1000 },
);
export { originAllowed };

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
export const GET = notAllowed;
export const OPTIONS = notAllowed;
