/**
 * Shared guard for Yaren's server functions. (Files that start with "_" are not routes on Vercel.)
 *  - originAllowed(): only Yaren's own pages may call the API
 *  - makeLimiter():   per-IP and per-instance rate limits (best effort: counters live in memory)
 */
// Yaren's public addresses: the short domain and the original one (both serve the same deployment).
const PRODUCTION_ORIGINS = ['https://yaran-ai.vercel.app', 'https://kind-friend-six.vercel.app'];
// This project's own Vercel preview addresses only (they always end in "-kindfriend1.vercel.app",
// the team's scope). Not every *.vercel.app: that would let any Vercel site use our quota.
const PREVIEW_ORIGIN = /^https:\/\/(kind-friend|yaran-ai)-[a-z0-9-]+-kindfriend1\.vercel\.app$/;

export const json = (status, message, extra = {}) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });

export function clientIp(request) {
  // Vercel sets x-real-ip / x-forwarded-for itself; the client can't override them.
  return request.headers.get('x-real-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

/** limits: [{ requests, windowMs }, …] per IP; instance: { requests, windowMs } for the whole instance. */
export function makeLimiter(limits, instance) {
  const hits = new Map();
  let instanceHits = [];
  const longest = Math.max(...limits.map((l) => l.windowMs));
  return function rateLimited(ip, now = Date.now()) {
    const list = (hits.get(ip) || []).filter((t) => now - t < longest);
    if (limits.some((l) => list.filter((t) => now - t < l.windowMs).length >= l.requests)) {
      hits.set(ip, list);
      return true;
    }
    instanceHits = instanceHits.filter((t) => now - t < instance.windowMs);
    if (instanceHits.length >= instance.requests) return true;
    list.push(now);
    instanceHits.push(now);
    hits.set(ip, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > longest) hits.delete(k);
    return false;
  };
}

export function allowedOrigins(env = process.env) {
  const set = new Set(PRODUCTION_ORIGINS);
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

export const notAllowed = () => json(405, 'Method not allowed.', { allow: 'POST' });
