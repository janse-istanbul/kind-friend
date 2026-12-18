const CLAUDE_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
const GEMINI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash']);
const MAX_BODY = 12 * 1024 * 1024;
const LIMIT = { requests: 40, windowMs: 10 * 60 * 1000 };
const hits = new Map();

function cors(env) {
  return {
    'access-control-allow-origin': env.ALLOWED_ORIGIN || '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < LIMIT.windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > LIMIT.requests;
}

export default {
  async fetch(request, env) {
    const h = cors(env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: h });
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return new Response('Too large', { status: 413, headers: h });
    if (limited(request.headers.get('cf-connecting-ip') || 'x')) return new Response(JSON.stringify({ error: { message: 'Too many messages, please wait a few minutes.' } }), { status: 429, headers: { ...h, 'content-type': 'application/json' } });

    const url = new URL(request.url);
    let body;
    try { body = await request.json(); } catch { return new Response('Bad JSON', { status: 400, headers: h }); }

    let upstream;
    if (url.pathname.endsWith('/claude')) {
      if (!env.ANTHROPIC_API_KEY) return new Response('Claude not configured', { status: 501, headers: h });
      if (!CLAUDE_MODELS.has(body.model)) body.model = 'claude-opus-5-5';
      body.max_tokens = Math.min(body.max_tokens || 8000, 8000);
      upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2026-10-21',
          'anthropic-beta': 'server-side-fallback-2026-07-01',
        },
        body: JSON.stringify(body),
      });
    } else if (url.pathname.endsWith('/gemini')) {
      if (!env.GEMINI_API_KEY) return new Response('Gemini not configured', { status: 501, headers: h });
      const model = GEMINI_MODELS.has(url.searchParams.get('model')) ? url.searchParams.get('model') : 'gemini-3.5-flash-lite';
      if (body.generationConfig) body.generationConfig.maxOutputTokens = Math.min(body.generationConfig.maxOutputTokens || 8000, 8000);
      upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(body),
      });
    } else {
      return new Response('Not found', { status: 404, headers: h });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: { ...h, 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
    });
  },
};