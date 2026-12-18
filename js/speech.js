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

/**
 * Start listening. Calls onInterim(text) while speaking and resolves with the final text.
 */
export function listen(langCode, onInterim) {
  if (!canListen) return Promise.reject(new Error('Speech recognition not supported'));
  stopListening();
  return new Promise((resolve, reject) => {
    recognizer = new Recognition();
    recognizer.lang = langInfo(langCode).speech;
    recognizer.interimResults = true;
    recognizer.continuous = false;
    recognizer.maxAlternatives = 1;
    let finalText = '';
    recognizer.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      onInterim?.((finalText + interim).trim());
    };
    recognizer.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') resolve(finalText.trim());
      else reject(new Error(e.error));
    };
    recognizer.onend = () => { recognizer = null; resolve(finalText.trim()); };
    recognizer.start();
  });
}

export function stopListening() {
  try { recognizer?.stop(); } catch { /* ignore */ }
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

function pickVoice(speechLang) {
  const voices = speechSynthesis.getVoices();
  const base = speechLang.split('-')[0];
  return (
    voices.find((v) => v.lang === speechLang && /natural|neural|enhanced|premium/i.test(v.name)) ||
    voices.find((v) => v.lang === speechLang) ||
    voices.find((v) => v.lang?.startsWith(base)) ||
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
export function speak(text, langCode, id, vibe, onEnd) {
  if (!canSpeak) return false;
  speechSynthesis.cancel();
  const info = langInfo(langCode);
  const u = new SpeechSynthesisUtterance(plain(text));
  u.lang = info.speech;
  const voice = pickVoice(info.speech);
  if (voice) u.voice = voice;
  const style = STYLE[vibe] || { rate: 0.95, pitch: 1.0 };
  u.rate = style.rate;
  u.pitch = style.pitch;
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
if (canSpeak) speechSynthesis.onvoiceschanged = () => {};
