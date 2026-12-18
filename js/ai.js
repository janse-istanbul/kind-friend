/**
 * AI connection layer.
 *
 * Entry points:
 *   ask()      — normal Hamdast reply from the "main brain" chosen in Settings
 *   consult()  — Multi-AI Consultation: quietly asks Claude or Gemini as an
 *                expert, then has Hamdast explain the answer warmly and simply
 *
 * Every request carries the full context: system prompt + app protocol +
 * [USER_LIFE_PROFILE] + [CONVERSATION_HISTORY].
 *
 * Providers ("main brain"):
 *   auto   : default. Gemini through the central proxy (PROXY_API_URL), so users
 *            need no key. Falls back to the offline demo if no proxy is set.
 *   claude : Anthropic Messages API (user's own key, else the central proxy)
 *   gemini : Google Gemini API (user's own key, else the central proxy), with
 *            Google Search grounding for up-to-date legal/municipal/financial info
 *   demo   : offline canned replies so the UI can be tested without anything
 *
 * Central proxy contract (api/*.js on Vercel, or server/worker.js / proxy.mjs):
 *   POST {base}/claude            body = Anthropic Messages body → Anthropic SSE
 *   POST {base}/gemini?model=ID   body = Gemini generateContent body → Gemini SSE
 * {base} is PROXY_API_URL: '/api' (same domain, relative) or a full https URL.
 *
 * Plain fetch is used (no SDK) so the app stays build-free static files.
 */
import { SYSTEM_PROMPT, APP_PROTOCOL, EXPERT_PROMPT, PROXY_API_URL } from './config.js';
import { state, buildProfileContext, recentTurns } from './memory.js';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2026-10-21';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_PROXY_MODEL = 'gemini-3.5-flash-lite';

export const MODEL_NAMES = { claude: 'Claude', gemini: 'Gemini' };

/**
 * Base URL of the central proxy (Settings override, else the built-in one). '/api' stays relative.
 * A saved override pointing at workers.dev is ignored: some ISPs block that domain.
 */
export const proxyBase = () => {
  const saved = (state.settings.proxyUrl || '').trim();
  const usable = saved && !/\.workers\.dev(\/|$)/i.test(saved) ? saved : '';
  return (usable || PROXY_API_URL || '').replace(/\/+$/, '');
};

/** Which model actually answers as Hamdast right now: 'claude' | 'gemini' | 'demo'. */
export function mainBrain() {
  const p = state.settings.provider;
  if (p === 'claude' || p === 'gemini') return isReady(p) ? p : 'demo';
  if (p === 'demo') return 'demo';
  return proxyBase() ? 'gemini' : 'demo'; // 'auto' (and legacy 'proxy'): Gemini through the central proxy
}

/** Convert history into strictly alternating user/assistant turns. */
function normaliseTurns(turns) {
  const out = [];
  for (const t of turns) {
    if (!t.text && !t.image) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text += `\n\n${t.text}`;
    else out.push({ ...t });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

function historyTurns(image) {
  const turns = normaliseTurns(recentTurns());
  if (image && turns.length) turns[turns.length - 1].image = image; // photo goes with the newest user turn
  return turns;
}

function hamdastSystem(turns, extra = '') {
  const historyNote = `[CONVERSATION_HISTORY]\nThe last ${turns.length} messages follow as chat turns. The final user turn is the new message.\n[/CONVERSATION_HISTORY]`;
  return [SYSTEM_PROMPT, APP_PROTOCOL, `${buildProfileContext()}\n\n${historyNote}${extra ? `\n\n${extra}` : ''}`];
}

/** Does this provider have what it needs to run? */
export function isReady(provider) {
  const s = state.settings;
  if (provider === 'claude') return !!s.claudeKey?.trim() || !!proxyBase();
  if (provider === 'gemini') return !!s.geminiKey?.trim() || !!proxyBase();
  return provider === 'demo';
}

/* ---------------- Claude (Anthropic) ---------------- */

function claudeBody(system, turns) {
  return {
    model: state.settings.claudeModel || 'claude-opus-5-5',
    max_tokens: 8000,
    stream: true,
    // The first two blocks never change, so they are cached; the profile block varies.
    system: system.map((text, i) => (i === 1 ? { type: 'text', text, cache_control: { type: 'ephemeral' } } : { type: 'text', text })),
    output_config: { effort: 'medium' },
    // Server-side fallback: if a safety classifier declines, the API retries on a suitable model.
    fallbacks: 'default',
    messages: turns.map((t) => ({
      role: t.role,
      content: t.image
        ? [
            { type: 'image', source: { type: 'base64', media_type: t.image.mime, data: t.image.data } },
            { type: 'text', text: t.text },
          ]
        : t.text,
    })),
  };
}

async function claudeRequest(url, headers, body, onText, signal) {
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const errText = await res.text();
    const err = new Error(parseError(errText) || `HTTP ${res.status}`);
    err.status = res.status;
    err.raw = errText;
    throw err;
  }
  let full = '';
  let stopReason = null;
  await readSSE(res, (evt) => {
    if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
      full += evt.delta.text;
      onText(full);
    } else if (evt.type === 'message_delta' && evt.delta?.stop_reason) {
      stopReason = evt.delta.stop_reason;
    } else if (evt.type === 'error') {
      throw new Error(evt.error?.message || 'Stream error');
    }
  });
  if (stopReason === 'refusal' && !full.trim()) throw new Error('The AI service declined this request.');
  return { text: full, sources: [] };
}

async function callClaude(system, turns, onText, signal) {
  const key = (state.settings.claudeKey || '').trim();
  if (!key) {
    // No personal key: go through the central proxy, which adds the key server-side.
    if (!proxyBase()) throw new Error('No Claude key or central server configured.');
    return claudeRequest(`${proxyBase()}/claude`, { 'content-type': 'application/json' }, claudeBody(system, turns), onText, signal);
  }
  const headers = {
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-beta': 'server-side-fallback-2026-07-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const body = claudeBody(system, turns);
  try {
    return await claudeRequest(ANTHROPIC_URL, headers, body, onText, signal);
  } catch (err) {
    // If the account/model doesn't accept server-side fallbacks, retry once without them.
    if (err.status === 400 && /fallback/i.test(err.raw || '')) {
      delete body.fallbacks;
      delete headers['anthropic-beta'];
      return claudeRequest(ANTHROPIC_URL, headers, body, onText, signal);
    }
    throw err;
  }
}


/* ---------------- Gemini (Google) ---------------- */

async function callGemini(system, turns, onText, signal) {
  const key = (state.settings.geminiKey || '').trim();
  if (!key && !proxyBase()) throw new Error('No Gemini key or central server configured.');
  // The central server only runs gemini-3.5-flash-lite (the model with free quota). A model saved
  // in Settings by an older version (e.g. gemini-3.8-flash) is used only with the user's own key.
  const model = key ? state.settings.geminiModel || GEMINI_PROXY_MODEL : GEMINI_PROXY_MODEL;
  const body = {
    systemInstruction: { parts: [{ text: system.join('\n\n') }] },
    contents: turns.map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [
        ...(t.image ? [{ inline_data: { mime_type: t.image.mime, data: t.image.data } }] : []),
        { text: t.text },
      ],
    })),
    generationConfig: { maxOutputTokens: 8000 },
  };
  // Live web search: Gemini decides when to search Google and grounds its answer in the results.
  if (state.settings.webSearch !== false) body.tools = [{ google_search: {} }];

  const url = key
    ? `${GEMINI_BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
    : `${proxyBase()}/gemini?model=${encodeURIComponent(model)}`;
  const headers = { 'content-type': 'application/json', ...(key ? { 'x-goog-api-key': key } : {}) };
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(parseError(await res.text()) || `HTTP ${res.status}`);
  let full = '';
  const sources = new Map();
  let searchWidget = '';
  await readSSE(res, (evt) => {
    const cand = evt.candidates?.[0];
    for (const p of cand?.content?.parts || []) if (p.text && !p.thought) full += p.text;
    const gm = cand?.groundingMetadata;
    for (const c of gm?.groundingChunks || []) if (c.web?.uri) sources.set(c.web.uri, c.web.title || c.web.uri);
    if (gm?.searchEntryPoint?.renderedContent) searchWidget = gm.searchEntryPoint.renderedContent;
    onText(full);
  });
  return { text: full, sources: [...sources].map(([uri, title]) => ({ uri, title })), searchWidget };
}

/* ---------------- Demo (offline) ---------------- */

async function callDemo(system, turns, onText, signal) {
  const lang = state.profile.language || 'fa';
  const fa = lang === 'fa' || lang === 'ps';
  const city = state.profile.city || (fa ? 'شهرت' : lang === 'tr' ? 'şehrin' : 'your city');
  const lastUser = turns[turns.length - 1]?.text || '';
  const wantsGuide = lastUser.includes('[AI GUIDE]');
  const demoPrompt = '[[PROMPT]]\nAct as a friendly career coach. I live in ' + (state.profile.city || '[CITY]') + ' and my budget is tight. Help me write a one-page CV for entry-level jobs. Ask me 5 short questions first, then write the CV in clear, simple language.\n[[/PROMPT]]';
  const isCanvas = lastUser.startsWith('[CANVAS]');
  const T = {
    tr: {
      guide: `Bunun için en iyisi **ChatGPT (ücretsiz)**: https://chatgpt.com\n1. Aç ve giriş yap\n2. Aşağıdaki istemi kopyala, yapıştır\n\n${demoPrompt}\n\n*(deneme cevabı)*\n[[CHOICES: Başka bir araç öner | İstemi kısalt]]`,
      canvas: `Çizimini gördüm 💗 Renkler bana biraz yorgunluk ama umut da anlatıyor.\nŞu an içinde en çok ne var?\n*(deneme cevabı)*\n[[CHOICES: Biraz yorgunum | Aslında iyiyim]]`,
      chat: `Buradayım kanka 💗 Anlattığın için çok sevindim.\nBu bir **deneme cevabı**; sunucu bağlanınca ${city} hayatına göre gerçekten cevap vereceğim.\n[[CHOICES: Ayarları aç | Başka bir şey sor]]`,
    },
    fa: {
      guide: `برای این کار بهترینش **ChatGPT (رایگان)** است: https://chatgpt.com\n1. بازش کن و وارد شو\n2. پرامپت زیر را کپی کن و بچسبان\n\n${demoPrompt}\n\n*(پاسخ نمایشی)*\n[[CHOICES: یک ابزار دیگر پیشنهاد بده | پرامپت را کوتاه‌تر کن]]`,
      canvas: `نقاشی‌ات را دیدم 💗 رنگ‌هایش هم کمی خستگی دارد، هم یک عالمه امید.\nالان بیشتر چه حسی داری؟\n*(پاسخ نمایشی)*\n[[CHOICES: یک کم خسته‌ام | راستش خوبم]]`,
      chat: `عزیزم، اینجام 💗 خیلی خوشحالم که گفتی.\nاین یک **پاسخ نمایشی** است؛ وقتی سرور وصل شود، با توجه به زندگی‌ات در ${city} واقعی جواب می‌دهم.\n[[CHOICES: تنظیمات را باز کن | یک چیز دیگر بپرس]]`,
    },
    en: {
      guide: `Best pick for this: **ChatGPT (free)**: https://chatgpt.com\n1. Open it and sign in\n2. Copy the prompt below and paste it there\n\n${demoPrompt}\n\n*(demo reply)*\n[[CHOICES: Suggest another tool | Make the prompt shorter]]`,
      canvas: `I see your drawing 💗 The colours feel a little tired, but hopeful too.\nWhat's sitting heaviest with you right now?\n*(demo reply)*\n[[CHOICES: I'm a bit tired | Honestly, I'm okay]]`,
      chat: `I'm right here 💗 So glad you told me.\nThis is a **demo reply**; once the server is connected I'll answer for real, with your life in ${city} in mind.\n[[CHOICES: Open settings | Ask something else]]`,
    },
  };
  const pack = lang === 'tr' ? T.tr : fa ? T.fa : T.en;
  const reply = wantsGuide ? pack.guide : isCanvas ? pack.canvas : pack.chat;
  let shown = '';
  for (const word of reply.split(/(\s+)/)) {
    if (signal?.aborted) break;
    shown += word;
    onText(shown);
    await new Promise((r) => setTimeout(r, 12));
  }
  return { text: reply, sources: [] };
}

/* ---------------- shared helpers ---------------- */

const CALLERS = { claude: callClaude, gemini: callGemini, demo: callDemo };

function call(provider, system, turns, onText, signal) {
  return (CALLERS[provider] || callDemo)(system, turns, onText || (() => {}), signal);
}

async function readSSE(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data || data === '[DONE]') continue;
      try { onEvent(JSON.parse(data)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    }
  }
}

function parseError(text) {
  try {
    const j = JSON.parse(text);
    return j.error?.message || j.message || null;
  } catch { return text?.slice(0, 200) || null; }
}

/* ---------------- public API ---------------- */

/**
 * Ask Hamdast. The newest user message must already be in memory history.
 * @returns {Promise<{text:string, sources:Array, searchWidget?:string}>} raw reply incl. protocol tags
 */
export async function ask({ image, onText, signal }) {
  const turns = historyTurns(image);
  return call(mainBrain(), hamdastSystem(turns), turns, onText, signal);
}

/**
 * Multi-AI Consultation.
 * 1) Ask `target` ('claude' | 'gemini') as a plain expert, with the user's context.
 * 2) Have Hamdast (the main brain, or the target itself if the main brain is
 *    the demo or has no key) explain that answer warmly and simply.
 * @returns {Promise<{text, sources, searchWidget, expert:string, consulted:string}>}
 */
export async function consult({ target, image, onStatus, onText, signal }) {
  const name = MODEL_NAMES[target];
  if (!isReady(target)) {
    const err = new Error(`Add a ${name} API key in Settings to consult ${name}.`);
    err.needsKey = target;
    throw err;
  }
  const turns = historyTurns(image);

  onStatus?.('asking', name);
  const expert = await call(target, [EXPERT_PROMPT, buildProfileContext()], turns, null, signal);

  onStatus?.('explaining', name);
  const main = mainBrain();
  const explainer = main !== 'demo' ? main : target;
  const note = `[EXPERT_CONSULTATION]
The user asked you to consult ${name}. Its full answer is below. Explain it to the user in their language: warm, simple, phone-friendly. Keep every important fact, deadline and link; drop jargon; flag anything that looks wrong, risky or unaffordable for their financial status. Start by saying in a few words that you asked ${name}.
---
${expert.text}
---
[/EXPERT_CONSULTATION]`;
  const reply = await call(explainer, hamdastSystem(turns, note), turns, onText, signal);
  const sources = [...(expert.sources || []), ...(reply.sources || [])];
  return {
    ...reply,
    sources: sources.filter((s, i) => sources.findIndex((x) => x.uri === s.uri) === i),
    searchWidget: reply.searchWidget || expert.searchWidget || '',
    expert: expert.text,
    consulted: name,
  };
}

/**
 * Detect "ask Claude / Gemini …" in Persian, Turkish or English.
 * Returns 'claude' | 'gemini' | null.
 */
export function detectConsultTarget(text) {
  const names = '(claude|کلود|gemini|جمینای|جمنای|جیمینای|جمینی)';
  const verbs = '(ask|consult|check with|بپرس|سوال کن|سؤال کن|مشورت|sor|danış)';
  const re = new RegExp(`${names}[\\s\\S]{0,40}?${verbs}|${verbs}[\\s\\S]{0,40}?${names}`, 'i');
  const m = text.match(re);
  if (!m) return null;
  return /gemini|جم|جیم/i.test(m[0]) ? 'gemini' : 'claude';
}

/**
 * Split protocol tags out of a reply.
 * Returns visible text (with prompt placeholders), choice buttons, memory notes and copyable prompts.
 */
export function parseReply(raw) {
  const choices = [];
  const remember = [];
  const prompts = [];
  let text = raw.replace(/\[\[PROMPT\]\]([\s\S]*?)(\[\[\/PROMPT\]\]|$)/gi, (_, body) => {
    prompts.push(body.trim());
    return `\n@@PROMPT${prompts.length - 1}@@\n`;
  });
  text = text.replace(/\[\[CHOICES:([^\]]*)\]\]/gi, (_, list) => {
    choices.push(...list.split('|').map((s) => s.trim()).filter(Boolean));
    return '';
  });
  text = text.replace(/\[\[REMEMBER:([^\]]*)\]\]/gi, (_, note) => {
    remember.push(note.trim());
    return '';
  });
  // Hide a half-streamed tag at the very end while text is still arriving.
  text = text.replace(/\[\[[^\]]*$/, '').trim();
  return { text, choices: choices.slice(0, 2), remember, prompts };
}
