/**
 * Voice — Web Speech API wrappers.
 *  - listen(): speech-to-text (Chrome/Edge/Samsung Internet on Android, Safari on iOS 14.5+)
 *  - speak():  text-to-speech using the best installed voice for the language
 * Both degrade gracefully: buttons hide when the browser has no support.
 */
import { langInfo } from './config.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = !!Recognition;
export const canSpeak = 'speechSynthesis' in window;

let recognizer = null;
/** Send automatically after this much silence once the person has started talking. */
export const SILENCE_MS = 1500;
const NOTHING_HEARD_MS = 8000;

/**
 * Start listening. Calls onInterim(text) while speaking and resolves with the final text.
 */
export function listen(langCode, onInterim) {
  if (!canListen) return Promise.reject(new Error('Speech recognition not supported'));
  stopListening();
  return new Promise((resolve, reject) => {
    const rec = new Recognition();
    recognizer = rec;
    rec.lang = langInfo(langCode).speech;
    rec.interimResults = true;
    // Keep listening through short pauses, and finish ourselves after SILENCE_MS of quiet:
    // much quicker than waiting for the browser's own end-of-speech timeout.
    rec.continuous = true;
    rec.maxAlternatives = 1;
    let finalText = '';
    let interimText = '';
    let timer = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (recognizer === rec) recognizer = null;
      try { rec.stop(); } catch { /* already stopped */ }
      // Some engines never mark the last words final before stop(); keep them.
      resolve((finalText + ' ' + interimText).replace(/\s+/g, ' ').trim());
    };
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(finish, ms); };
    rec.onresult = (e) => {
      interimText = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + ' ';
        else interimText += r[0].transcript;
      }
      onInterim?.((finalText + interimText).replace(/\s+/g, ' ').trim());
      arm(SILENCE_MS);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') finish();
      else { settled = true; clearTimeout(timer); if (recognizer === rec) recognizer = null; reject(new Error(e.error)); }
    };
    rec.onend = finish;
    rec.finish = finish;
    rec.start();
    arm(NOTHING_HEARD_MS); // give up quietly if nothing is said at all
  });
}

/** Stop now and send what was heard (second tap on the mic). */
export function stopListening() {
  if (recognizer?.finish) recognizer.finish();
  else try { recognizer?.stop(); } catch { /* ignore */ }
}

/** Remove Markdown and emoji-heavy decoration so the voice sounds natural. */
function plain(text) {
  return text
    .replace(/[#*_`>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\[BLANK\]/gi, '...')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ', ');
}

// Browsers don't say whether a voice is female or male, so guess from well-known voice names.
const FEMALE = /female|woman|zira|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|aria|jenny|emma|ava|allison|serena|kate|yelda|emel|seda|filiz|dilara|dorsa|zahra|sara|google .*(us|uk) english female|ayşe|elif/i;
const MALE = /\bmale\b|\bman\b|david|mark|daniel|alex|fred|george|guy|ryan|james|tom|aaron|arthur|oliver|ahmet|tolga|cem|dariush|farid|reza|ali\b/i;
export function voiceGender(v) {
  if (/female/i.test(v.name)) return 'female';
  if (MALE.test(v.name)) return 'male';
  if (FEMALE.test(v.name)) return 'female';
  return '';
}

/** Voices installed on this device for a language (best first). */
export function voicesFor(langCode) {
  if (!canSpeak) return [];
  const speechLang = langInfo(langCode).speech;
  const base = speechLang.split('-')[0];
  return speechSynthesis.getVoices()
    .filter((v) => v.lang?.replace('_', '-').toLowerCase().startsWith(base))
    .sort((a, b) => Number(b.lang === speechLang) - Number(a.lang === speechLang) || Number(/natural|neural|enhanced|premium/i.test(b.name)) - Number(/natural|neural|enhanced|premium/i.test(a.name)));
}

function pickVoice(speechLang, pref = {}) {
  const voices = speechSynthesis.getVoices();
  if (pref.voiceURI) {
    const chosen = voices.find((v) => v.voiceURI === pref.voiceURI);
    if (chosen && chosen.lang?.startsWith(speechLang.split('-')[0])) return chosen;
  }
  const base = speechLang.split('-')[0];
  const pool = voices.filter((v) => v.lang?.replace('_', '-').startsWith(base));
  if (pref.gender) {
    const g = pool.filter((v) => voiceGender(v) === pref.gender);
    if (g.length) return g.find((v) => v.lang === speechLang) || g[0];
  }
  return (
    pool.find((v) => v.lang === speechLang && /natural|neural|enhanced|premium/i.test(v.name)) ||
    pool.find((v) => v.lang === speechLang) ||
    pool[0] ||
    null
  );
}

let speakingId = null;

/** Voice style follows the chosen vibe: lively for "casual", slow and soft for "gentle". */
const STYLE = {
  casual: { rate: 1.03, pitch: 1.08 },
  gentle: { rate: 0.9, pitch: 1.0 },
  practical: { rate: 1.0, pitch: 1.0 },
};

/** Speak text. Returns false if no voice exists for this language on the device. */
/**
 * pref (from Settings): { voiceURI, gender: 'female'|'male'|'', pitch, rate } — pitch and rate
 * multiply the vibe's style (1 = unchanged).
 */
export function speak(text, langCode, id, vibe, onEnd, pref = {}) {
  if (!canSpeak) return false;
  speechSynthesis.cancel();
  const info = langInfo(langCode);
  const u = new SpeechSynthesisUtterance(plain(text));
  u.lang = info.speech;
  const voice = pickVoice(info.speech, pref);
  if (voice) u.voice = voice;
  const style = STYLE[vibe] || { rate: 0.95, pitch: 1.0 };
  u.rate = Math.min(2, Math.max(0.5, style.rate * (Number(pref.rate) || 1)));
  u.pitch = Math.min(2, Math.max(0, style.pitch * (Number(pref.pitch) || 1)));
  speakingId = id;
  u.onend = u.onerror = () => { if (speakingId === id) speakingId = null; onEnd?.(); };
  speechSynthesis.speak(u);
  return !!voice || speechSynthesis.getVoices().length === 0;
}

export function stopSpeaking() {
  speakingId = null;
  if (canSpeak) speechSynthesis.cancel();
}

export const isSpeaking = (id) => speakingId === id;

// Voices load asynchronously on some browsers.
const voiceListeners = new Set();
/** Run fn whenever the device's voice list changes (it loads late on some browsers). */
export const onVoicesChanged = (fn) => voiceListeners.add(fn);
if (canSpeak) speechSynthesis.onvoiceschanged = () => voiceListeners.forEach((fn) => fn());
