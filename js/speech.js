/**
 * Voice: listening (speech-to-text) and Yaren's voice (text-to-speech).
 *
 * Listening
 *  - Inside the Android/iOS app: the native recogniser (@capacitor-community/speech-recognition),
 *    because Android's in-app browser has no Web Speech API.
 *  - In browsers: the Web Speech API (Chrome/Edge/Samsung Internet, Safari 14.5+).
 *  - Either way it sends SILENCE_MS after the person stops talking, or at once on stopListening().
 *  - onLevel(0..1) reports how loudly they speak, so the orb can ripple.
 *
 * Speaking
 *  - First choice: natural neural voices from the server (/api/tts → Azure Speech), chosen in Settings.
 *  - If the server has no voice key (or is offline), the device's own voice is used — but only a
 *    voice that really speaks the language, never a wrong-accent default (the old "Russian accent" bug).
 *  - onLevel(0..1) follows Yaren's voice while it plays.
 */
import { langInfo } from './config.js';

/* =========================== listening =========================== */

const WebRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const nativeRec = () => (window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.SpeechRecognition) || null;
export const canListen = !!(WebRecognition || nativeRec());
export const canSpeak = true; // neural voice works everywhere audio plays; device voice is the fallback

/** Send automatically after this much silence once the person has started talking. */
export const SILENCE_MS = 1500;
const NOTHING_HEARD_MS = 8000;

let active = null; // { finish(), engine }

export function isListening() { return !!active; }

export function listen(langCode, onInterim, { onLevel } = {}) {
  stopListening();
  const native = nativeRec();
  if (native) return listenNative(native, langCode, onInterim, onLevel);
  if (!WebRecognition) return Promise.reject(micError('unsupported'));
  return listenWeb(langCode, onInterim, onLevel);
}

/** Errors carry a short code the app turns into a clear, translated message. */
function micError(code) {
  const map = {
    'not-allowed': 'denied', 'service-not-allowed': 'denied', 'permission-denied': 'denied',
    'audio-capture': 'nomic', network: 'network', 'language-not-supported': 'lang', unsupported: 'unsupported',
  };
  const e = new Error(map[code] || code || 'failed');
  e.code = map[code] || 'failed';
  return e;
}

const MOBILE = /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Web Speech listening. Must be called straight from the tap (iOS Safari and Chrome on Android
 * only allow the microphone inside a user gesture), so nothing here awaits before start().
 * - Desktop: continuous, ends SILENCE_MS after the last words.
 * - Phones: single-utterance mode (continuous mode repeats words on Android and stalls on iOS);
 *   the phone ends it when the person stops talking, and we send at once.
 * The transcript is rebuilt from all results on every event, so no word is ever doubled.
 */
function listenWeb(langCode, onInterim, onLevel) {
  return new Promise((resolve, reject) => {
    let rec;
    try {
      rec = new WebRecognition();
      rec.lang = langInfo(langCode).speech;
      rec.interimResults = true;
      rec.continuous = !MOBILE;
      rec.maxAlternatives = 1;
    } catch (err) {
      reject(micError('unsupported'));
      return;
    }
    let text = '';
    let timer = null;
    let settled = false;
    let meter = null;
    const done = () => { clearTimeout(timer); meter?.stop(); if (active?.rec === rec) active = null; };
    const finish = () => {
      if (settled) return;
      settled = true;
      done();
      try { rec.stop(); } catch { /* already stopped */ }
      resolve(text.replace(/\s+/g, ' ').trim());
    };
    const fail = (code) => {
      if (settled) return;
      settled = true;
      done();
      try { rec.abort(); } catch { /* ignore */ }
      reject(micError(code));
    };
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(finish, ms); };
    rec.onaudiostart = () => { if (onLevel && !meter) meter = startMeter(onLevel); };
    rec.onresult = (e) => {
      let all = '';
      for (let i = 0; i < e.results.length; i++) all += e.results[i][0].transcript + ' ';
      text = all;
      onInterim?.(text.replace(/\s+/g, ' ').trim());
      if (!meter?.real) onLevel?.(0.6 + Math.random() * 0.3); // words arriving = voice activity
      arm(SILENCE_MS);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') finish();
      else fail(e.error);
    };
    rec.onend = finish; // the browser stopped (end of speech on phones): send what we have
    active = { rec, finish, engine: 'web' };
    try {
      rec.start();
    } catch (err) {
      fail(err?.name === 'NotAllowedError' ? 'not-allowed' : 'failed');
      return;
    }
    arm(NOTHING_HEARD_MS);
  });
}

async function listenNative(plugin, langCode, onInterim, onLevel) {
  const perm = await plugin.requestPermissions().catch(() => ({ speechRecognition: 'denied' }));
  if (perm.speechRecognition !== 'granted') throw micError('not-allowed');
  return new Promise((resolve) => {
    let text = '';
    let timer = null;
    let settled = false;
    const handles = [];
    const finish = async () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (active?.finish === finish) active = null;
      try { await plugin.stop(); } catch { /* ignore */ }
      handles.forEach((h) => h?.remove?.());
      resolve(text.trim());
    };
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(finish, ms); };
    active = { finish, engine: 'native' };
    Promise.all([
      plugin.addListener('partialResults', (d) => {
        text = d.matches?.[0] || text;
        onInterim?.(text);
        onLevel?.(0.6 + Math.random() * 0.3);
        arm(SILENCE_MS);
      }),
      plugin.addListener('listeningState', (d) => { if (d.status === 'stopped' && text) arm(300); }),
    ]).then((hs) => handles.push(...hs));
    plugin.start({ language: langInfo(langCode).speech, partialResults: true, popup: false, maxResults: 1 })
      .catch(() => finish());
    arm(NOTHING_HEARD_MS);
  });
}

/** Stop now and send what was heard (second tap on the mic or the orb). */
export function stopListening() {
  active?.finish();
}

/**
 * Real loudness from the microphone on desktop browsers. Phones get event-driven levels instead,
 * because a second microphone stream can stop speech recognition from hearing anything there.
 */
function startMeter(onLevel) {
  const mobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  if (mobile || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) return { real: false, stop() {} };
  let stream = null, ctx = null, raf = 0, stopped = false;
  const meter = { real: true, stop() { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); ctx?.close(); } };
  navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
    if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
    stream = s; ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(s).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
      onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 5));
      raf = requestAnimationFrame(tick);
    };
    tick();
  }).catch(() => { meter.real = false; });
  return meter;
}

/* =========================== speaking =========================== */

/** Natural neural voices offered in Settings (served by /api/tts). */
export const NEURAL_VOICES = {
  fa: [{ id: 'fa-IR-DilaraNeural', gender: 'female' }, { id: 'fa-IR-FaridNeural', gender: 'male' }],
  tr: [{ id: 'tr-TR-EmelNeural', gender: 'female' }, { id: 'tr-TR-AhmetNeural', gender: 'male' }],
  en: [{ id: 'en-US-JennyNeural', gender: 'female' }, { id: 'en-US-GuyNeural', gender: 'male' }],
};
const baseLang = (code) => (code === 'ps' ? 'fa' : code);
export function neuralVoiceFor(langCode, pref = {}) {
  const list = NEURAL_VOICES[baseLang(langCode)];
  if (!list) return null;
  return list.find((v) => v.id === pref.neuralVoice) || list.find((v) => v.gender === (pref.gender || 'female')) || list[0];
}

let neuralState = 'unknown'; // 'unknown' | 'ok' | 'off' (server has no voice key this session)
export const neuralAvailable = () => neuralState;

let speakingId = null;
let audioEl = null;
let audioCtx = null;
let levelRaf = 0;
let currentEnd = null;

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

/** Voice style follows the chosen vibe: lively for "casual", slow and soft for "gentle". */
const STYLE = {
  casual: { rate: 1.03, pitch: 1.08 },
  gentle: { rate: 0.92, pitch: 1.0 },
  practical: { rate: 1.0, pitch: 1.0 },
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Speak text. pref = { engine: 'neural'|'device', neuralVoice, voiceURI, gender, pitch, rate, apiBase }.
 * onLevel(0..1) follows the voice for the orb. Resolves to 'neural' | 'device' | 'none'.
 */
export async function speak(text, langCode, id, vibe, onEnd, pref = {}, onLevel) {
  stopSpeaking();
  speakingId = id;
  currentEnd = onEnd || null;
  const style = STYLE[vibe] || { rate: 0.96, pitch: 1.0 };
  const rate = clamp(style.rate * (Number(pref.rate) || 1), 0.5, 2);
  const pitch = clamp(style.pitch * (Number(pref.pitch) || 1), 0.5, 1.6);
  const clean = plain(text).slice(0, 1500);
  const nv = pref.engine !== 'device' && neuralState !== 'off' ? neuralVoiceFor(langCode, pref) : null;
  if (nv && pref.apiBase) {
    try {
      const ok = await speakNeural(clean, nv.id, rate, pitch, id, pref.apiBase, onLevel);
      if (ok) return 'neural';
    } catch { /* fall back to the device voice */ }
    if (speakingId !== id) return 'none';
  }
  return speakDevice(clean, langCode, id, rate, pitch, pref, onLevel) ? 'device' : (finishSpeaking(id), 'none');
}

async function speakNeural(text, voiceId, rate, pitch, id, apiBase, onLevel) {
  const res = await fetch(`${apiBase}/tts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, voice: voiceId, rate, pitch }),
  });
  if (res.status === 404 || res.headers.get('x-yaren-tts') === 'off' || /json/.test(res.headers.get('content-type') || '')) {
    neuralState = 'off'; // no voice key on the server (this page load): use the device voice
    return false;
  }
  if (!res.ok) return false;
  const blob = await res.blob();
  if (speakingId !== id) return true; // stopped while loading
  neuralState = 'ok';
  const url = URL.createObjectURL(blob);
  audioEl = new Audio(url);
  audioEl.dataset.voice = voiceId;
  if (onLevel && window.AudioContext) {
    try {
      audioCtx = audioCtx || new AudioContext();
      const an = audioCtx.createAnalyser(); an.fftSize = 512;
      audioCtx.createMediaElementSource(audioEl).connect(an);
      an.connect(audioCtx.destination);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        levelRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* level meter is optional */ }
  }
  const el = audioEl;
  el.onended = el.onerror = () => { URL.revokeObjectURL(url); finishSpeaking(id); };
  await el.play();
  return true;
}

// Browsers don't say whether a voice is female or male, so guess from well-known voice names.
const FEMALE = /female|woman|zira|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|aria|jenny|emma|ava|allison|serena|kate|yelda|emel|seda|filiz|dilara|dorsa|zahra|sara|ayşe|elif/i;
const MALE = /\bmale\b|\bman\b|david|mark|daniel|alex|fred|george|guy|ryan|james|tom|aaron|arthur|oliver|ahmet|tolga|cem|dariush|farid|reza|ali\b/i;
export function voiceGender(v) {
  if (/female/i.test(v.name)) return 'female';
  if (MALE.test(v.name)) return 'male';
  if (FEMALE.test(v.name)) return 'female';
  return '';
}

/** Device voices that really speak this language (best first). */
export function voicesFor(langCode) {
  if (!('speechSynthesis' in window)) return [];
  const speechLang = langInfo(langCode).speech;
  const base = speechLang.split('-')[0];
  return speechSynthesis.getVoices()
    .filter((v) => v.lang?.replace('_', '-').toLowerCase().startsWith(base))
    .sort((a, b) => Number(b.lang === speechLang) - Number(a.lang === speechLang) || Number(/natural|neural|enhanced|premium|online/i.test(b.name)) - Number(/natural|neural|enhanced|premium|online/i.test(a.name)));
}

function speakDevice(text, langCode, id, rate, pitch, pref, onLevel) {
  if (!('speechSynthesis' in window)) return false;
  const list = voicesFor(langCode);
  // No voice for this language on the device: stay silent instead of reading it in a wrong accent.
  if (!list.length && speechSynthesis.getVoices().length) return false;
  const voice = list.find((v) => v.voiceURI === pref.voiceURI) || (pref.gender && list.find((v) => voiceGender(v) === pref.gender)) || list[0] || null;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = langInfo(langCode).speech;
  if (voice) u.voice = voice;
  u.rate = rate;
  u.pitch = pitch;
  if (onLevel) u.onboundary = () => onLevel(0.5 + Math.random() * 0.4);
  u.onend = u.onerror = () => finishSpeaking(id);
  speechSynthesis.speak(u);
  return true;
}

function finishSpeaking(id) {
  if (speakingId !== id) return;
  speakingId = null;
  cancelAnimationFrame(levelRaf);
  const cb = currentEnd;
  currentEnd = null;
  cb?.();
}

/** Stop at once. The onEnd callback is NOT called: stopping on purpose is not "finished speaking". */
export function stopSpeaking() {
  speakingId = null;
  currentEnd = null;
  if (audioEl) { audioEl.onended = audioEl.onerror = null; audioEl.pause(); audioEl = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  cancelAnimationFrame(levelRaf);
}

export const isSpeaking = (id) => speakingId === id;
export const isSpeakingAny = () => !!speakingId;

const voiceListeners = new Set();
/** Run fn whenever the device's voice list changes (it loads late on some browsers). */
export const onVoicesChanged = (fn) => voiceListeners.add(fn);
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => voiceListeners.forEach((fn) => fn());
