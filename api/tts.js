/**
 * Yaren's natural voice — neural text-to-speech (Vercel Function, Node.js runtime).
 *
 *   POST /api/tts   body: { text, voice, rate?, pitch? }  →  audio/mpeg
 *
 * Uses Azure AI Speech neural voices (official REST API). Until a key is set this answers
 * 200 { fallback: true } (JSON, header x-yaren-tts: off) and the app quietly uses the phone's own voice.
 *
 * Vercel → Project → Settings → Environment Variables:
 *   AZURE_SPEECH_KEY     (key 1 of your Azure "Speech" resource)
 *   AZURE_SPEECH_REGION  (that resource's region, e.g. westeurope)
 *
 * Same lock-down as /api/gemini (api/_guard.js): Yaren's own origins only, per-IP limits.
 * Only the voices below are allowed, text is capped, nothing is stored or logged.
 */
import { json, clientIp, makeLimiter, originAllowed, notAllowed } from './_guard.js';

export const config = { maxDuration: 30 };

export const VOICES = {
  'fa-IR-DilaraNeural': 'fa-IR', 'fa-IR-FaridNeural': 'fa-IR',
  'tr-TR-EmelNeural': 'tr-TR', 'tr-TR-AhmetNeural': 'tr-TR',
  'en-US-JennyNeural': 'en-US', 'en-US-GuyNeural': 'en-US',
};
const MAX_CHARS = 1500;
// 60 replies / 10 minutes and 500 / day per IP; 3000 / hour for the whole instance.
const rateLimited = makeLimiter(
  [{ requests: 60, windowMs: 10 * 60 * 1000 }, { requests: 500, windowMs: 24 * 60 * 60 * 1000 }],
  { requests: 3000, windowMs: 60 * 60 * 1000 },
);

const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const pct = (v, scale) => {
  const n = Math.round(((Number(v) || 1) - 1) * scale);
  return `${n >= 0 ? '+' : ''}${Math.max(-50, Math.min(60, n))}%`;
};

export function buildSsml(text, voice, rate = 1, pitch = 1) {
  const lang = VOICES[voice];
  return `<speak version='1.0' xml:lang='${lang}'><voice xml:lang='${lang}' name='${voice}'>`
    + `<prosody rate='${pct(rate, 100)}' pitch='${pct(pitch, 50)}'>${xml(text)}</prosody></voice></speak>`;
}

export async function POST(request) {
  if (!originAllowed(request)) return json(403, 'Origin not allowed.');
  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION;
  if (!key || !region) {
    // Not an error for the app: it simply uses the phone's own voice. (200, so browsers log nothing.)
    return new Response(JSON.stringify({ fallback: true, reason: 'Neural voice is not configured (AZURE_SPEECH_KEY, AZURE_SPEECH_REGION).' }), {
      status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-yaren-tts': 'off' },
    });
  }
  if (rateLimited(clientIp(request))) return json(429, 'Too many voice replies, please wait a few minutes.', { 'retry-after': '600' });

  let body;
  try { body = await request.json(); } catch { return json(400, 'Bad JSON.'); }
  const text = String(body?.text || '').trim().slice(0, MAX_CHARS);
  if (!text) return json(400, 'No text.');
  if (!VOICES[body.voice]) return json(400, 'Unknown voice.');

  const upstream = await fetch(`https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'yaren-companion',
    },
    body: buildSsml(text, body.voice, body.rate, body.pitch),
    signal: request.signal,
  });
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return json(upstream.status === 429 ? 429 : 502, `Voice service error (${upstream.status}).`);
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' },
  });
}

export const GET = notAllowed;
export const OPTIONS = notAllowed;
