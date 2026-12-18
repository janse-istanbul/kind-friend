/**
 * AI connection layer.
 *
 *   ask() — Yaren's reply. Every request carries the full context: system
 *           prompt + app protocol + [USER_LIFE_PROFILE] + [LIVE_SEARCH] +
 *           [CONVERSATION_HISTORY].
 *
 * Providers:
 *   auto   : default. Gemini through the central proxy (PROXY_API_URL = '/api'),
 *            so users need no key. Falls back to the offline demo if no proxy is set.
 *   gemini : the user's own Gemini key (Advanced settings), else the central proxy
 *   demo   : offline canned replies so the UI can be tested without anything
 *
 * Yaren answers everything itself: there is no outside-AI consultation.
 * Central proxy contract (api/gemini.js on Vercel):
 *   POST {base}/gemini   body = Gemini generateContent body → Gemini SSE
 *   Response header x-yaren-search: off  → live search was skipped (quota)
 */
import { SYSTEM_PROMPT, APP_PROTOCOL, PROXY_API_URL } from './config.js';
import { state, buildProfileContext, recentTurns } from './memory.js';
import { buildLedgerContext, isMoneyTalk } from './ledger.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_PROXY_MODEL = 'gemini-3.5-flash-lite';

/**
 * Base URL of the central proxy (Settings override, else the built-in one). '/api' stays relative.
 * A saved override pointing at workers.dev is ignored: some ISPs block that domain.
 */
export const proxyBase = () => {
  const saved = (state.settings.proxyUrl || '').trim();
  const usable = saved && !/\.workers\.dev(\/|$)/i.test(saved) ? saved : '';
  return (usable || PROXY_API_URL || '').replace(/\/+$/, '');
};

/** Which model actually answers as Yaren right now: 'gemini' | 'demo'. */
export function mainBrain() {
  const p = state.settings.provider;
  if (p === 'demo') return 'demo';
  if (p === 'gemini') return isReady('gemini') ? 'gemini' : 'demo';
  return proxyBase() ? 'gemini' : 'demo'; // 'auto' (and legacy 'proxy' / 'claude'): Gemini through the central proxy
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

const searchOn = () => state.settings.webSearch !== false;

/**
 * The private ledger summary goes to the AI only when it is needed: the user is scanning a
 * document, or one of their last two messages is about money. Never with every message.
 */
function ledgerBlock(turns, image) {
  if (state.settings.ledgerAdvice === false) return '';
  const recentUser = turns.filter((t) => t.role === 'user').slice(-2).map((t) => t.text).join('\n');
  if (!image && !isMoneyTalk(recentUser)) return '';
  return buildLedgerContext();
}

function yarenSystem(turns, image) {
  const ledgerCtx = ledgerBlock(turns, image);
  const live = `[LIVE_SEARCH]: ${searchOn() ? 'ON — Google Search is available for this reply; use it for laws, offices, fees and deadlines, and cite what you find.' : 'OFF — you cannot check live sources for this reply.'}`;
  const historyNote = `[CONVERSATION_HISTORY]\nThe last ${turns.length} messages follow as chat turns. The final user turn is the new message.\n[/CONVERSATION_HISTORY]`;
  return [SYSTEM_PROMPT, APP_PROTOCOL, `${buildProfileContext()}${ledgerCtx ? `\n\n${ledgerCtx}` : ''}\n\n${live}\n\n${historyNote}`];
}

/** Does this provider have what it needs to run? */
export function isReady(provider) {
  if (provider === 'gemini') return !!state.settings.geminiKey?.trim() || !!proxyBase();
  return provider === 'demo';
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
  if (searchOn()) body.tools = [{ google_search: {} }];

  const url = key
    ? `${GEMINI_BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
    : `${proxyBase()}/gemini`;
  const headers = { 'content-type': 'application/json', ...(key ? { 'x-goog-api-key': key } : {}) };
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(parseError(await res.text()) || `HTTP ${res.status}`);
  const searchSkipped = !body.tools || res.headers.get('x-yaren-search') === 'off';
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
  return { text: full, sources: [...sources].map(([uri, title]) => ({ uri, title })), searchWidget, searchSkipped };
}

/* ---------------- Demo (offline) ---------------- */

async function callDemo(system, turns, onText, signal) {
  const lang = state.profile.language || 'fa';
  const fa = lang === 'fa' || lang === 'ps';
  const city = state.profile.city || (fa ? 'شهرت' : lang === 'tr' ? 'şehrin' : 'your city');
  const lastUser = turns[turns.length - 1]?.text || '';
  const isCanvas = lastUser.startsWith('[CANVAS]');
  const T = {
    tr: {
      canvas: `Çizimini gördüm 💗 Renkler bana biraz yorgunluk ama umut da anlatıyor.\nŞu an içinde en çok ne var?\n*(deneme cevabı)*\n[[CHOICES: Biraz yorgunum | Aslında iyiyim]]`,
      chat: `Buradayım kanka 💗 Anlattığın için çok sevindim.\nBu bir **deneme cevabı**; sunucu bağlanınca ${city} hayatına göre gerçekten cevap vereceğim.\n[[CHOICES: Ayarları aç | Başka bir şey sor]]`,
    },
    fa: {
      canvas: `نقاشی‌ات را دیدم 💗 رنگ‌هایش هم کمی خستگی دارد، هم یک عالمه امید.\nالان بیشتر چه حسی داری؟\n*(پاسخ نمایشی)*\n[[CHOICES: یک کم خسته‌ام | راستش خوبم]]`,
      chat: `عزیزم، اینجام 💗 خیلی خوشحالم که گفتی.\nاین یک **پاسخ نمایشی** است؛ وقتی سرور وصل شود، با توجه به زندگی‌ات در ${city} واقعی جواب می‌دهم.\n[[CHOICES: تنظیمات را باز کن | یک چیز دیگر بپرس]]`,
    },
    en: {
      canvas: `I see your drawing 💗 The colours feel a little tired, but hopeful too.\nWhat's sitting heaviest with you right now?\n*(demo reply)*\n[[CHOICES: I'm a bit tired | Honestly, I'm okay]]`,
      chat: `I'm right here 💗 So glad you told me.\nThis is a **demo reply**; once the server is connected I'll answer for real, with your life in ${city} in mind.\n[[CHOICES: Open settings | Ask something else]]`,
    },
  };
  const pack = lang === 'tr' ? T.tr : fa ? T.fa : T.en;
  const reply = isCanvas ? pack.canvas : pack.chat;
  let shown = '';
  for (const word of reply.split(/(\s+)/)) {
    if (signal?.aborted) break;
    shown += word;
    onText(shown);
    await new Promise((r) => setTimeout(r, 12));
  }
  return { text: reply, sources: [], searchSkipped: true };
}

/* ---------------- shared helpers ---------------- */

const CALLERS = { gemini: callGemini, demo: callDemo };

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
 * Ask Yaren. The newest user message must already be in memory history.
 * @returns {Promise<{text:string, sources:Array, searchWidget?:string, searchSkipped?:boolean}>} raw reply incl. protocol tags
 */
export async function ask({ image, onText, signal }) {
  const turns = historyTurns(image);
  return call(mainBrain(), yarenSystem(turns, image), turns, onText, signal);
}

/**
 * Split protocol tags out of a reply.
 * Returns visible text, choice buttons, memory notes, ledger items (for the save card) and the mood tag (for the orb).
 */
export function parseReply(raw) {
  const choices = [];
  const remember = [];
  let text = raw.replace(/\[\[\/?PROMPT\]\]/gi, ''); // legacy tag from v2 history
  text = text.replace(/\[\[CHOICES:([^\]]*)\]\]/gi, (_, list) => {
    choices.push(...list.split('|').map((s) => s.trim()).filter(Boolean));
    return '';
  });
  const ledger = [];
  text = text.replace(/\[\[LEDGER:\s*(\{[^\]]*?\})\s*\]\]/gi, (_, json) => {
    try { const o = JSON.parse(json); if (o && typeof o === 'object') ledger.push(o); } catch { /* ignore a malformed item */ }
    return '';
  });
  let mood = '';
  text = text.replace(/\[\[MOOD:\s*([a-z]+)\s*\]\]/gi, (_, m) => { mood = m.toLowerCase(); return ''; });
  text = text.replace(/\[\[REMEMBER:([^\]]*)\]\]/gi, (_, note) => {
    remember.push(note.trim());
    return '';
  });
  // Hide a half-streamed tag at the very end while text is still arriving.
  text = text.replace(/\[\[[^\]]*$/, '').trim();
  return { text, choices: choices.slice(0, 2), remember, mood, ledger: ledger.slice(0, 5) };
}
