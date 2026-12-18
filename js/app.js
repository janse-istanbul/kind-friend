/**
 * Yaren — main app controller.
 * Wires the memory engine, onboarding, chat UI, lifelines, voice and AI layer.
 */
import { APP_VERSION, APP_NAME, LANGUAGES, langInfo, AVATARS, avatarEmoji, VIBES, SUPPORT_URL } from './config.js';
import * as memory from './memory.js';
import { state } from './memory.js';
import { ask, parseReply, mainBrain, proxyBase } from './ai.js';
import { createOrb, drawCosmos } from './orb.js';
import { detectCrisis, crisisCardHtml, isDistressed } from './safety.js';
import { openCanvas } from './canvas.js';
import { t, setUiLang, UI_LANGS, uiLang } from './i18n.js';
import * as voice from './speech.js';
import { startOnboarding } from './onboarding.js';
import { requireUnlock, choosePin, verifyPin } from './lock.js';
import { applyDirection, compressImage, esc, renderMarkdown, toast, toastAction } from './ui-helpers.js';
import { wirePlaceInputs } from './places.js';
import * as ledger from './ledger.js';
import { renderLedgerDrawer, ledgerCardEl } from './ledger-ui.js';

const $ = (sel) => document.querySelector(sel);
const chatEl = $('#chat');
const input = $('#input');

let pendingImage = null;   // { mime, data, preview, thumb }
let inFlight = null;       // AbortController of the running request
let deferredInstall = null;
let pinEnabled = false;
let orb = null;            // the Living Core
let voiceMode = false;     // hands-free: listen → reply → speak → listen again
let voiceMisses = 0;       // empty listens in a row (voice mode stops after two)
let scanMode = false;      // the next picked photo is a bill/receipt for the ledger
const AUTO_LOCK_MS = 60 * 1000; // lock again after 1 minute in the background
// Catch Chrome's install offer as early as possible (it can fire before the app has finished starting).
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; refreshInstallButton(); });

/* =========================================================
   Boot
   ========================================================= */
async function boot() {
  startCore();
  // Before unlocking, only non-sensitive preferences (UI language, theme) are readable.
  setUiLang(localStorage.getItem('hamdast.ui') || 'fa');
  applyDirection(localStorage.getItem('hamdast.ui') || 'fa');
  applyTheme(localStorage.getItem('hamdast.theme') || 'dark');
  pinEnabled = await memory.hasPin();
  if (pinEnabled) await requireUnlock();

  await memory.init();
  await ledger.init();
  if (state.settings.theme !== 'light' && state.settings.theme !== 'dark') {
    state.settings.theme = 'dark'; // v3: the soothing dark green theme is the default ('auto' is gone)
    await memory.saveSettings();
  }
  if (state.settings.provider === 'claude' || 'claudeKey' in state.settings) {
    // v3: Claude is gone; Yaren answers with Gemini only, matching the privacy statement.
    if (state.settings.provider === 'claude') state.settings.provider = 'auto';
    delete state.settings.claudeKey; delete state.settings.claudeModel;
    await memory.saveSettings();
  }
  if (state.settings.provider !== 'auto' || state.settings.geminiKey || state.settings.proxyUrl || state.settings.webSearch === false) {
    // v4: no developer settings any more — everyone talks to Yaren's own server, with live search on.
    Object.assign(state.settings, { provider: 'auto', geminiKey: '', proxyUrl: '', webSearch: true, advanced: false });
    await memory.saveSettings();
  }
  applyTheme();
  setUiLang(state.profile.language || 'fa');
  applyDirection(state.profile.language);
  applyI18n();
  wireEvents();
  registerServiceWorker();

  if (!state.profile.onboarded) {
    startOnboarding(async (focus) => {
      applyI18n();
      renderChat();
      if (focus) await send(focus); // their first worry becomes the first conversation
    });
  } else {
    renderChat();
  }
}

/* =========================================================
   The Living Core (orb) & status line
   ========================================================= */
function startCore() {
  drawCosmos($('#cosmos'));
  orb = createOrb($('#orb'), { light: () => document.documentElement.dataset.theme === 'light' });
}

const STATUS_KEYS = { listening: 'orbListening', thinking: 'thinking', speaking: 'orbSpeaking' };
function setCore(stateName) {
  orb?.setState(stateName);
  document.body.dataset.core = stateName;
  const st = $('#orb-status');
  if (st) st.textContent = STATUS_KEYS[stateName] ? t(STATUS_KEYS[stateName]) : voiceMode ? t('voiceModeOnHint') : '';
}

const MOOD_WORDS = {
  bright: /\b(thank(s| you)|i did it|it worked|finally|so happy|great news)\b|teşekkür|başardım|çok mutluyum|harika|ممنون|مرسی|موفق شدم|خیلی خوشحالم|عالی شد/i,
  sad: /\b(lonely|alone|sad|cry(ing)?|grief|miss (him|her))\b|yalnız|üzgün|ağlıyorum|تنها|غمگین|گریه/i,
  anxious: /\b(scared|afraid|panic|anxious|worried|stress(ed)?|evict(ed|ion)?|deport)\b|korkuyorum|endişe|panik|stres|tahliye|می‌ترسم|میترسم|نگران|استرس|اخراج/i,
};
/** Quick on-device guess so the orb reacts before the AI answers. */
function moodFromText(text) {
  for (const [m, re] of Object.entries(MOOD_WORDS)) if (re.test(text)) return m;
  return null;
}

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  // Persian header shows both spellings, stacked so it fits on small phones: "یارن" over "Yaren".
  const brand = document.querySelector('.brand-name');
  const [main, sub] = t('appName').split('•').map((x) => x.trim());
  brand.innerHTML = sub ? `${esc(main)}<span class="brand-sub">${esc(sub)}</span>` : esc(main);
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.title = APP_NAME;
  $('#btn-mic').hidden = !voice.canListen;
  renderLangSwitch();
  refreshThemeButton();
  refreshVoiceModeButton();
  setCore(orb?.state || 'idle');
}

const THEME_COLORS = { dark: '#071A15', light: '#E0F2FE' };

function applyTheme(theme = state.settings.theme) {
  if (theme !== 'light') theme = 'dark';
  try { localStorage.setItem('hamdast.theme', theme); } catch { /* ignore */ }
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLORS[theme]));
  refreshThemeButton();
}

function refreshThemeButton() {
  const b = document.getElementById('btn-theme');
  if (!b) return;
  const dark = document.documentElement.dataset.theme !== 'light';
  b.textContent = dark ? '🌙' : '☀️';
  b.setAttribute('aria-pressed', String(dark));
  b.title = `${t('themeToggle')} · ${t(dark ? 'themeDarkName' : 'themeLightName')}`;
}

async function toggleTheme() {
  state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
  applyTheme();
  await memory.saveSettings();
  toast(t(state.settings.theme === 'light' ? 'themeLightName' : 'themeDarkName'));
  const sd = $('#drawer-settings');
  if (!sd.hidden) renderSettingsDrawer(sd);
}

/** FA | TR | EN segmented control in the header. */
function renderLangSwitch() {
  const box = document.getElementById('lang-switch');
  if (!box) return;
  const cur = uiLang();
  const order = ['fa', 'tr', 'en'].filter((c) => UI_LANGS.includes(c));
  box.innerHTML = order.map((c) => `<button type="button" data-lang="${c}" class="${c === cur ? 'on' : ''}" aria-pressed="${c === cur}" lang="${c}">${c.toUpperCase()}</button>`).join('');
  box.setAttribute('aria-label', t('langSwitch'));
}

async function switchLanguage(code) {
  if (code === uiLang() && state.profile.language === code) return;
  state.profile.language = code; // switch the screen at once, then save
  try { localStorage.setItem('hamdast.ui', code); } catch { /* ignore */ }
  setUiLang(code);
  applyDirection(code);
  applyI18n();
  renderChat();
  ['profile', 'settings', 'ledger'].forEach((w) => {
    const d = $(`#drawer-${w}`);
    if (d.hidden) return;
    if (w === 'ledger') renderLedgerDrawer(d, ledgerOpts());
    else (w === 'profile' ? renderProfileDrawer : renderSettingsDrawer)(d);
  });
  await memory.updateProfile({ language: code });
}

/* =========================================================
   Chat rendering
   ========================================================= */
function renderChat() {
  chatEl.innerHTML = '';
  syncHasChat();
  if (!state.history.length) {
    const name = state.profile.name ? ` ${state.profile.name}` : '';
    appendBubble({ id: 'welcome', role: 'assistant', local: true, text: `${t('awakenLine1')}${name ? ` ${name.trim()}.` : ''}\n${t('awakenLine3')}` });
  }
  state.history.forEach((m, i) => appendBubble(m, i === state.history.length - 1));
  if (mainBrain() === 'demo') showDemoNote();
  refreshHeader();
  scrollToEnd(false);
}

/** Once a conversation exists, the orb rises and dims into the background so text stays sharp. */
function syncHasChat() {
  document.body.classList.toggle('has-chat', state.history.some((m) => !m.local || m.crisisCard));
}

/** Header: user's photo on the profile button, and the read-aloud toggle state. */
function refreshHeader() {
  const pb = $('#btn-profile');
  pb.querySelector('span').innerHTML = state.profile.photo ? `<img src="${state.profile.photo}" alt="">` : '🫶';
  pb.classList.toggle('has-photo', !!state.profile.photo);
  const vb = $('#btn-voice');
  vb.hidden = !voice.canSpeak;
  vb.textContent = state.settings.autoSpeak ? '🔊' : '🔈';
  vb.classList.toggle('on', !!state.settings.autoSpeak);
  vb.setAttribute('aria-pressed', String(!!state.settings.autoSpeak));
}

function avatarHtml(role) {
  if (role === 'user') return `<div class="avatar" aria-hidden="true">${state.profile.photo ? `<img src="${state.profile.photo}" alt="">` : '🙂'}</div>`;
  return `<div class="avatar" aria-hidden="true">${avatarEmoji(state.settings.hamdastAvatar)}</div>`;
}

function showDemoNote() {
  const note = document.createElement('div');
  note.className = 'sys-note';
  note.textContent = t('demoNote');
  chatEl.appendChild(note);
}

/** Assistant HTML: markdown + live-search sources (or a warning when live search was skipped) + crisis card. */
function assistantHtml(msg, streaming = false) {
  let html = renderMarkdown((msg.text || '').replace(/@@PROMPT\d+@@/g, ''));
  if (msg.sources?.length && !streaming) {
    html += `<details class="sources"><summary>🔎 ${esc(t('sources'))} (${msg.sources.length})</summary><ol>${msg.sources
      .map((s) => `<li><a href="${esc(s.uri)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`)
      .join('')}</ol></details>`;
  } else if (msg.searchSkipped && !streaming && !msg.local) {
    html += `<p class="search-off">${esc(t('searchOff'))}</p>`;
  }
  if (msg.crisisCard) html = crisisCardHtml() + html;
  return html;
}

/** Google requires showing its Search Suggestions with grounded answers; render them sandboxed. */
function searchWidgetFrame(html) {
  const f = document.createElement('iframe');
  f.className = 'search-widget';
  f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  f.setAttribute('title', 'Google Search suggestions');
  f.srcdoc = `<base target="_blank">${html}`;
  return f;
}

function appendBubble(msg, isLast = true) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${msg.role}${msg.error ? ' error' : ''}`;
  wrap.dataset.id = msg.id;
  wrap.insertAdjacentHTML('beforeend', avatarHtml(msg.role));
  const body = document.createElement('div');
  body.className = 'msg-body';
  wrap.appendChild(body);

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.dir = 'auto';
  if (msg.role === 'user') {
    if (msg.thumb) bubble.insertAdjacentHTML('beforeend', `<img class="thumb" src="${msg.thumb}" alt="">`);
    if (msg.hasImage && !msg.thumb) bubble.insertAdjacentHTML('beforeend', `<div class="tag">${esc(t('docSent'))}</div>`);
    const shown = msg.text.replace(/^\[AI GUIDE\]\s*/, '').replace(/^\[CANVAS\]\s*/, '🎨 ');
    bubble.insertAdjacentHTML('beforeend', `<p>${esc(shown).replace(/\n/g, '<br>')}</p>`);
  } else {
    bubble.innerHTML = assistantHtml(msg);
  }
  body.appendChild(bubble);
  if (msg.searchWidget) body.appendChild(searchWidgetFrame(msg.searchWidget));

  if (msg.role === 'assistant' && !msg.error && !msg.crisisCard) body.appendChild(actionRow(msg));
  if (msg.error) {
    const row = document.createElement('div');
    row.className = 'choices';
    const retry = document.createElement('button');
    retry.className = 'chip';
    retry.textContent = `↻ ${t('retry')}`;
    retry.onclick = () => { wrap.remove(); runAssistant(msg.retryImage); };
    row.appendChild(retry);
    body.appendChild(row);
  }
  if (msg.role === 'assistant' && msg.ledger?.length) body.appendChild(ledgerCardEl(msg, {
    persist: () => memory.saveHistory(),
    edit: (item, onSaved) => openDrawer('ledger', { prefill: { entry: item, onSaved } }),
    openLedger: () => openDrawer('ledger'),
  }));
  if (msg.role === 'assistant' && isLast && msg.choices?.length) body.appendChild(choiceRow(msg.choices));

  chatEl.appendChild(wrap);
  return { wrap, bubble };
}

/** Plain text of a reply (legacy v2 prompt placeholders filled in for Copy, left out for reading aloud). */
function plainText(msg, withPrompts = true) {
  return (msg.text || '').replace(/@@PROMPT(\d+)@@/g, (_, i) => (withPrompts ? `\n${msg.prompts?.[i] ?? ''}\n` : ''));
}

function actionRow(msg) {
  const row = document.createElement('div');
  row.className = 'msg-actions';
  if (voice.canSpeak) {
    const speakBtn = document.createElement('button');
    speakBtn.className = 'mini';
    speakBtn.textContent = `🔊 ${t('readAloud')}`;
    speakBtn.onclick = () => toggleSpeak(msg, speakBtn);
    row.appendChild(speakBtn);
  }
  const copyBtn = document.createElement('button');
  copyBtn.className = 'mini';
  copyBtn.textContent = `📋 ${t('copy')}`;
  copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(plainText(msg)); toast(t('copied')); } catch { /* ignore */ }
  };
  row.appendChild(copyBtn);
  return row;
}

function toggleSpeak(msg, btn) {
  if (voice.isSpeaking(msg.id)) {
    voice.stopSpeaking();
    btn.textContent = `🔊 ${t('readAloud')}`;
    return;
  }
  document.querySelectorAll('.msg-actions .mini.speaking').forEach((b) => {
    b.classList.remove('speaking');
    b.textContent = `🔊 ${t('readAloud')}`;
  });
  btn.classList.add('speaking');
  btn.textContent = `⏹ ${t('stop')}`;
  speakText(plainText(msg, false), msg.id, () => {
    btn.classList.remove('speaking');
    btn.textContent = `🔊 ${t('readAloud')}`;
  });
}

const voicePref = () => ({
  engine: state.settings.voiceEngine || 'neural',
  neuralVoice: state.settings.neuralVoice,
  voiceURI: state.settings.voiceURI,
  gender: state.settings.voiceGender,
  pitch: state.settings.voicePitch,
  rate: state.settings.voiceRate,
  apiBase: proxyBase(),
});

/** Speak with Yaren's voice; the orb pulses with it. Resolves when it has started (or failed). */
async function speakText(text, id, onEnd) {
  setCore('speaking');
  const done = () => { if (orb?.state === 'speaking') setCore('idle'); onEnd?.(); };
  const how = await voice.speak(text, state.profile.language, id, state.profile.vibe, done, voicePref(), (lvl) => orb?.setLevel(lvl));
  if (how === 'none') {
    if (orb?.state === 'speaking') setCore('idle');
    toast(t('voiceNone'));
    onEnd?.();
  }
  return how;
}

/** Settings → Voice: device voices for the chat language (female/male guessed from the name), pitch, speed. */
function voiceFieldsHtml() {
  if (!voice.canSpeak) return '';
  const s = state.settings;
  const list = voice.voicesFor(state.profile.language);
  const sel = (v, cur) => (v === cur ? 'selected' : '');
  const autoVal = s.voiceURI ? '' : `auto:${s.voiceGender || ''}`;
  const g = (v) => { const x = voice.voiceGender(v); return x ? ` · ${t(x === 'female' ? 'voiceFemale' : 'voiceMale')}` : ''; };
  const lang = state.profile.language === 'ps' ? 'fa' : state.profile.language;
  const neural = voice.NEURAL_VOICES[lang] || [];
  const nv = voice.neuralVoiceFor(lang, { neuralVoice: s.neuralVoice, gender: s.voiceGender });
  const offNote = voice.neuralAvailable() === 'off' ? `<p class="muted small">${esc(t('neuralOff'))}</p>` : '';
  return `<fieldset class="voice-box">
      <legend>🗣️ ${esc(t('voiceSection'))}</legend>
      <label class="field"><span>${esc(t('voiceEngine'))}</span><select name="voiceEngine">
        <option value="neural" ${sel('neural', s.voiceEngine || 'neural')}>${esc(t('voiceEngineNeural'))}</option>
        <option value="device" ${sel('device', s.voiceEngine)}>${esc(t('voiceEngineDevice'))}</option></select></label>
      ${neural.length ? `<label class="field"><span>${esc(t('voiceNeuralPick'))}</span><select name="neuralVoice">
        ${neural.map((v) => `<option value="${v.id}" ${sel(v.id, nv?.id)}>${esc(v.id.split('-')[2].replace('Neural', ''))} · ${esc(t(v.gender === 'female' ? 'voiceFemale' : 'voiceMale'))}</option>`).join('')}
      </select></label>` : ''}
      ${offNote}
      <label class="field"><span>${esc(t('voicePick'))} (${esc(t('voiceEngineDevice'))})</span><select name="voice">
        <option value="auto:" ${sel('auto:', autoVal)}>${esc(t('voiceAuto'))}</option>
        <option value="auto:female" ${sel('auto:female', autoVal)}>${esc(t('voiceAutoFemale'))}</option>
        <option value="auto:male" ${sel('auto:male', autoVal)}>${esc(t('voiceAutoMale'))}</option>
        ${list.map((v) => `<option value="${esc(v.voiceURI)}" ${sel(v.voiceURI, s.voiceURI)}>${esc(v.name)} (${esc(v.lang)})${esc(g(v))}</option>`).join('')}
      </select></label>
      ${list.length ? '' : `<p class="muted small">${esc(t('voiceNone'))}</p>`}
      <label class="field"><span>${esc(t('voicePitch'))} <output data-out="voicePitch">${Number(s.voicePitch || 1).toFixed(1)}</output></span>
        <input type="range" name="voicePitch" min="0.5" max="1.5" step="0.1" value="${Number(s.voicePitch || 1)}"></label>
      <label class="field"><span>${esc(t('voiceRate'))} <output data-out="voiceRate">${Number(s.voiceRate || 1).toFixed(1)}×</output></span>
        <input type="range" name="voiceRate" min="0.6" max="1.6" step="0.1" value="${Number(s.voiceRate || 1)}"></label>
      <button class="btn" type="button" data-voice-test>▶️ ${esc(t('voiceTest'))}</button>
    </fieldset>`;
}

/** Read the voice fields from the settings form into state.settings. */
function readVoiceFields(form) {
  const v = form.querySelector('[name="voice"]');
  if (!v) return;
  if (v.value.startsWith('auto:')) { state.settings.voiceURI = ''; state.settings.voiceGender = v.value.slice(5) || state.settings.voiceGender; }
  else { state.settings.voiceURI = v.value; }
  state.settings.voiceEngine = form.querySelector('[name="voiceEngine"]')?.value || 'neural';
  const nv = form.querySelector('[name="neuralVoice"]');
  if (nv) {
    state.settings.neuralVoice = nv.value;
    state.settings.voiceGender = voice.NEURAL_VOICES[state.profile.language === 'ps' ? 'fa' : state.profile.language]?.find((x) => x.id === nv.value)?.gender || state.settings.voiceGender;
  }
  state.settings.voicePitch = Number(form.querySelector('[name="voicePitch"]').value) || 1;
  state.settings.voiceRate = Number(form.querySelector('[name="voiceRate"]').value) || 1;
}

function choiceRow(choices) {
  const row = document.createElement('div');
  row.className = 'choices';
  choices.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'choice';
    b.dir = 'auto';
    b.textContent = c;
    b.onclick = () => {
      if (mainBrain() === 'demo' && /settings|تنظیمات|ayarlar/i.test(c)) { openDrawer('settings'); return; }
      send(c);
    };
    row.appendChild(b);
  });
  return row;
}

function clearChoices() {
  chatEl.querySelectorAll('.choices').forEach((c) => c.remove());
}

function scrollToEnd(smooth = true) {
  requestAnimationFrame(() => chatEl.scrollTo({ top: chatEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
}

/** A message from Yaren that is shown locally and never sent to the AI. */
function addLocalAssistant(text) {
  const msg = memory.addMessage({ role: 'assistant', text, local: true });
  clearChoices();
  appendBubble(msg);
  scrollToEnd();
}

/* =========================================================
   Sending & streaming replies
   ========================================================= */
async function send(text, image = null) {
  text = (text || '').trim();
  if (!text && !image) return;
  if (inFlight) return;
  if (!text && image) text = t('docPrompt');

  voice.stopSpeaking();
  closeSheets();
  clearChoices();
  chatEl.querySelector('.sys-note')?.remove();
  chatEl.querySelector('[data-id="welcome"]')?.remove();

  const crisis = detectCrisis(text);
  const quickMood = crisis ? 'anxious' : moodFromText(text);
  if (quickMood) orb?.setMood(quickMood);
  const userMsg = memory.addMessage({
    role: 'user',
    text,
    hasImage: !!image,
    thumb: image?.thumb,
    crisis: crisis || undefined,
  });
  appendBubble(userMsg);
  syncHasChat();
  input.value = '';
  autoGrow();
  clearAttachment();
  scrollToEnd();

  // Safety first: hard-coded emergency numbers appear on the device at once, before (and whatever) the AI answers.
  if (crisis) {
    const card = memory.addMessage({ role: 'assistant', text: '', local: true, crisisCard: true });
    appendBubble(card, false);
  }
  await runAssistant(image, crisis);
}

async function runAssistant(image, crisis = false) {
  if (!navigator.onLine && mainBrain() !== 'demo') toast(t('offline'));
  const { wrap, bubble } = appendBubble({ id: 'pending', role: 'assistant', text: '' }, false);
  wrap.querySelector('.msg-actions')?.remove();
  const typing = (label) =>
    `<span class="typing" aria-hidden="true"><i></i><i></i><i></i></span>${label ? `<span class="status">${esc(label)}</span>` : ''}`;
  bubble.innerHTML = typing(t('thinking'));
  scrollToEnd();
  setBusy(true);
  setCore('thinking');

  inFlight = new AbortController();
  const imagePart = image ? { mime: image.mime, data: image.data } : null;
  const onText = (soFar) => {
    const { text } = parseReply(soFar);
    if (text) bubble.innerHTML = assistantHtml({ text }, true);
    nearBottom() && scrollToEnd(false);
  };
  try {
    const result = await ask({ image: imagePart, signal: inFlight.signal, onText });

    const { text, choices, remember, mood, ledger: found } = parseReply(result.text);
    const detected = found.map((x) => ledger.normalise(x, 'scan')).filter(Boolean).map((x) => ({ ...x, status: 'pending' }));
    if (mood) orb?.setMood(mood === 'neutral' && crisis ? 'anxious' : mood);
    wrap.remove();
    const msg = memory.addMessage({
      role: 'assistant',
      text: text || '…',
      choices,
      sources: result.sources?.length ? result.sources : undefined,
      searchWidget: result.searchWidget || undefined,
      searchSkipped: (!result.sources?.length && result.searchSkipped) || undefined,
      crisis: crisis || undefined,
      ledger: detected.length ? detected : undefined,
    });
    appendBubble(msg);

    // Proactive Memory Updater: store new life facts the AI flagged.
    remember.forEach((note) => {
      const saved = memory.addNote(note);
      if (saved) toast(`🧠 ${t('remembered')} ${saved.text}`, 3800);
    });

    setCore('idle');
    if (voiceMode) {
      // Hands-free: speak the reply, then listen again.
      speakText(plainText(msg, false), msg.id, () => { if (voiceMode) setTimeout(() => voiceMode && !inFlight && onMic(), 350); });
    } else if (state.settings.autoSpeak) {
      const btn = chatEl.querySelector(`[data-id="${msg.id}"] .msg-actions .mini`);
      if (btn) toggleSpeak(msg, btn);
    }
  } catch (err) {
    wrap.remove();
    if (err.name !== 'AbortError') {
      console.error(err);
      appendBubble({
        id: 'err-' + Date.now(),
        role: 'assistant',
        error: true,
        retryImage: image,
        text: `${t('errorPrefix')}\n\n\`${err.message}\``,
      });
    }
  } finally {
    inFlight = null;
    setBusy(false);
    if (orb?.state === 'thinking') setCore('idle');
    scrollToEnd();
  }
}

function nearBottom() {
  return chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 160;
}

function setBusy(busy) {
  $('#btn-send').disabled = busy;
  document.body.classList.toggle('busy', busy);
}

/* =========================================================
   Composer, voice, attachments
   ========================================================= */
function autoGrow() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 160) + 'px';
}

async function onMic() {
  const btn = $('#btn-mic');
  if (btn.classList.contains('live')) { voice.stopListening(); return; }
  if (!voice.canListen) { toast(`🎙️ ${t('micUnsupported')}`); setVoiceMode(false); return; }
  if (inFlight) return;
  voice.stopSpeaking();
  btn.classList.add('live');
  document.body.classList.add('listening');
  setCore('listening');
  const before = input.value ? input.value + ' ' : '';
  input.placeholder = t('listening');
  let heard = '';
  try {
    heard = await voice.listen(state.profile.language, (s) => { input.value = before + s; autoGrow(); }, { onLevel: (l) => orb?.setLevel(l) });
  } catch (err) {
    const key = { denied: 'micDenied', nomic: 'micNoDevice', network: 'micNetwork', lang: 'micLang', unsupported: 'micUnsupported' }[err.code] || 'micFailed';
    toast(`🎙️ ${t(key)}`, 6000);
    setVoiceMode(false);
  } finally {
    btn.classList.remove('live');
    document.body.classList.remove('listening');
    input.placeholder = t('composerPh');
    if (orb?.state === 'listening') setCore('idle');
  }
  if (heard) {
    voiceMisses = 0;
    input.value = before + heard;
    await send(input.value, pendingImage); // speaking is a complete message — send it
  } else if (voiceMode && ++voiceMisses >= 2) {
    setVoiceMode(false); // nobody is talking: don't keep the microphone open
  } else if (voiceMode) {
    setTimeout(() => voiceMode && onMic(), 300);
  }
}

/* ---------- Voice mode (hands-free) ---------- */
function refreshVoiceModeButton() {
  const b = $('#btn-voicemode');
  if (!b) return;
  b.setAttribute('aria-pressed', String(voiceMode));
  b.classList.toggle('on', voiceMode);
  document.body.classList.toggle('voice-mode', voiceMode);
}

function setVoiceMode(on) {
  if (voiceMode === on) return;
  voiceMode = on;
  voiceMisses = 0;
  refreshVoiceModeButton();
  if (on) {
    toast(t('voiceModeOn'));
    if (!inFlight) onMic();
  } else {
    voice.stopListening();
    voice.stopSpeaking();
    setCore('idle');
    toast(t('voiceModeOff'));
  }
}

/** Tapping the orb: stop speech if it's talking, otherwise listen (or stop listening). */
function onOrbTap() {
  closeRadial();
  if (voice.isSpeakingAny()) { voice.stopSpeaking(); setCore('idle'); if (voiceMode) onMic(); return; }
  onMic();
}

/* ---------- Reset space: wipe the conversation in one tap (with a few seconds to undo) ---------- */
let undoHistory = null;
async function resetSpace() {
  if (inFlight) inFlight.abort();
  voice.stopListening();
  voice.stopSpeaking();
  if (voiceMode) setVoiceMode(false);
  closeRadial();
  if (!state.history.length) { toast(t('resetEmpty')); return; }
  undoHistory = state.history.slice();
  await memory.clearHistory();
  orb?.setMood('neutral');
  setCore('idle');
  renderChat();
  toastAction(t('resetDone'), t('undo'), async () => {
    if (!undoHistory) return;
    state.history.splice(0, state.history.length, ...undoHistory);
    undoHistory = null;
    await memory.saveHistory();
    renderChat();
  }, 6000);
  setTimeout(() => { undoHistory = null; }, 6500);
}

/* ---------- Radial glass dock ---------- */
function openRadial() {
  const r = $('#radial');
  closeSheets();
  refreshSupportLink();
  r.hidden = false;
  requestAnimationFrame(() => r.classList.add('open'));
  $('#btn-dock').setAttribute('aria-expanded', 'true');
  document.body.classList.add('radial-open');
}
function closeRadial() {
  const r = $('#radial');
  if (r.hidden) return;
  r.classList.remove('open');
  r.hidden = true;
  $('#btn-dock').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('radial-open');
}

/** Quiet support link in the glass menu: never in chat, never while the person is struggling. */
function refreshSupportLink() {
  const a = $('#support-link');
  const show = !!SUPPORT_URL && !isDistressed();
  a.hidden = !show;
  if (show) { a.href = SUPPORT_URL; a.textContent = `☕ ${t('supportLink')}`; }
}

async function onFilePicked(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  closeSheets();
  try {
    const img = await compressImage(file);
    const thumb = await compressImage(file, 320, 0.6);
    pendingImage = { ...img, thumb: thumb.preview };
    const prev = $('#attach-preview');
    prev.querySelector('img').src = img.preview;
    prev.hidden = false;
    if (scanMode) input.value = t('scanPrompt');
    else if (!input.value.trim()) input.value = t('docPrompt');
    scanMode = false;
    autoGrow();
    input.focus();
  } catch (err) {
    toast(err.message);
  }
}

function clearAttachment() {
  pendingImage = null;
  $('#attach-preview').hidden = true;
}

/* =========================================================
   Lifelines
   ========================================================= */
function closeSheets() {
  $('#nav-sheet').hidden = true;
  $('#doc-sheet').hidden = true;
  $('#create-sheet').hidden = true;
}

/** Pillar 5: canvas, settings and the profile, in one small glass sheet. */
function toggleCreateSheet() {
  const sheet = $('#create-sheet');
  const willOpen = sheet.hidden;
  closeSheets();
  sheet.hidden = !willOpen;
}

/** Scan a bill / receipt / invoice: pick a photo, Yaren reads it and offers to save it to the ledger. */
function scanBill(source = 'camera') {
  closeSheets();
  closeDrawers();
  scanMode = true;
  $(source === 'gallery' ? '#file-gallery' : '#file-camera').click();
}

function toggleDocSheet() {
  const sheet = $('#doc-sheet');
  const willOpen = sheet.hidden;
  closeSheets();
  sheet.hidden = !willOpen;
}

function toggleNavSheet() {
  const sheet = $('#nav-sheet');
  const willOpen = sheet.hidden;
  closeSheets();
  if (!willOpen) return;
  const legal = [
    ['📜', 'navContract', 'navContractQ'],
    ['⚖️', 'navCourt', 'navCourtQ'],
    ['✍️', 'navPoa', 'navPoaQ'],
    ['🏛️', 'navCity', 'navCityQ'],
    ['🧾', 'navTax', 'navTaxQ'],
    ['🛂', 'navResidency', 'navResidencyQ'],
  ];
  const life = [
    ['🏠', 'navHouse', 'navHouseQ'],
    ['💼', 'navJob', 'navJobQ'],
    ['💳', 'navDebt', 'navDebtQ'],
    ['🤲', 'navAid', 'navAidQ'],
  ];
  const chips = (list) => list.map(([i, label, q]) => `<button class="chip" data-q="${q}">${i} ${esc(t(label))}</button>`).join('');
  sheet.innerHTML = `<div class="sheet-title">${esc(t('pillarLegalTitle'))}</div>
    <div class="chip-wrap">${chips(legal)}</div>
    <div class="sheet-title sub">${esc(t('navTitle'))}</div>
    <div class="chip-wrap">${chips(life)}</div>`;
  sheet.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => send(t(b.dataset.q))));
  sheet.hidden = false;
}

/** 4th lifeline: the feelings canvas 🎨. */
function openFeelingsCanvas() {
  closeSheets();
  openCanvas({
    onSend: async (blob) => {
      const img = await compressImage(blob, 1200, 0.85);
      const thumb = await compressImage(blob, 320, 0.7);
      send(t('canvasPrompt'), { ...img, thumb: thumb.preview });
    },
  });
}

function startTalk() {
  closeSheets();
  addLocalAssistant(t('talkOpener'));
  input.focus();
}

/* =========================================================
   Drawers: Profile (memory) & Settings
   ========================================================= */
const ledgerOpts = (extra = {}) => ({
  close: closeDrawers,
  scan: scanBill,
  ask: (q) => { closeDrawers(); send(q); },
  ...extra,
});

function openDrawer(which, extra) {
  closeSheets();
  closeRadial();
  document.querySelectorAll('.drawer').forEach((d) => { if (d.id !== `drawer-${which}`) { d.classList.remove('open'); d.hidden = true; } });
  const el = $(`#drawer-${which}`);
  if (which === 'profile') renderProfileDrawer(el);
  else if (which === 'ledger') renderLedgerDrawer(el, ledgerOpts(extra));
  else renderSettingsDrawer(el);
  $('#scrim').hidden = false;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('open'));
}

function closeDrawers() {
  document.querySelectorAll('.drawer').forEach((d) => {
    d.classList.remove('open');
    setTimeout(() => { if (!d.classList.contains('open')) d.hidden = true; }, 220);
  });
  $('#scrim').hidden = true;
}

function renderProfileDrawer(el) {
  const p = state.profile;
  const finOpt = (v, k) => `<option value="${v}" ${p.finance === v ? 'selected' : ''}>${esc(t(k))}</option>`;
  el.innerHTML = `
    <div class="drawer-head"><h2>${esc(t('memTitle'))}</h2><button class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button></div>
    <p class="muted">${esc(t('memIntro'))}</p>
    <div class="stack">
      <div class="field"><span>${esc(t('yourPhoto'))}</span>
        <div class="photo-row">${avatarHtml('user').replace('class="avatar"', 'class="avatar big"')}
          <button class="btn" type="button" data-photo>📷 ${esc(t('addPhoto'))}</button>
          ${p.photo ? `<button class="btn ghost" type="button" data-photo-remove>${esc(t('removePhoto'))}</button>` : ''}</div></div>
    </div>
    <form id="profile-form" class="stack" style="margin-top:.8rem">
      <label class="field"><span>${esc(t('name'))}</span><input name="name" value="${esc(p.name)}"></label>
      <label class="field"><span>${esc(t('vibe'))}</span><select name="vibe"><option value=""></option>
        ${VIBES.map((v) => `<option value="${v}" ${p.vibe === v ? 'selected' : ''}>${esc(t('vibe' + v[0].toUpperCase() + v.slice(1)))}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(t('language'))}</span><select name="language">
        ${LANGUAGES.map((l) => `<option value="${l.code}" ${p.language === l.code ? 'selected' : ''}>${l.label}</option>`).join('')}</select></label>
      <div class="row2">
        <label class="field"><span>${esc(t('country'))}</span><input name="country" autocomplete="off" value="${esc(p.country)}"></label>
        <label class="field"><span>${esc(t('city'))}</span><input name="city" autocomplete="off" value="${esc(p.city)}"></label>
      </div>
      <label class="field"><span>${esc(t('finance'))}</span><select name="finance">
        <option value=""></option>${finOpt('crisis', 'finCrisis')}${finOpt('tight', 'finTight')}${finOpt('stable', 'finStable')}${finOpt('comfortable', 'finComfortable')}${finOpt('business', 'finBusiness')}${finOpt('wealthy', 'finWealthy')}</select></label>
      <label class="field"><span>${esc(t('family'))}</span><textarea name="family" rows="2" placeholder="${esc(t('familyPh'))}">${esc(p.family)}</textarea></label>
      <label class="field"><span>${esc(t('challenges'))}</span><textarea name="challenges" rows="3">${esc(p.challenges)}</textarea></label>
      <label class="field"><span>${esc(t('emailField'))}</span><input name="email" type="email" dir="ltr" autocomplete="email" value="${esc(p.email)}"></label>
      <button class="btn primary" type="submit">${esc(t('save'))}</button>
    </form>
    <h3>${esc(t('notes'))}</h3>
    <ul class="notes">${p.notes.length ? p.notes.map((n) => `
      <li><span dir="auto">${esc(n.text)}</span><small>${n.at.slice(0, 10)}</small>
      <button class="mini danger" data-del="${n.id}">${esc(t('del'))}</button></li>`).join('') : `<li class="muted">${esc(t('noNotes'))}</li>`}</ul>
    <form id="note-form" class="note-add"><input name="note" placeholder="${esc(t('addNote'))}" dir="auto"><button class="btn" type="submit">+</button></form>
    <section class="backup-box">
      <h3>💾 ${esc(t('backupTitle'))}</h3>
      <p class="muted small">${esc(t('backupNote'))}</p>
      <input type="password" id="backup-pass" autocomplete="new-password" placeholder="${esc(t('backupPass'))}">
      <button class="btn primary" type="button" data-backup="email">📧 ${esc(t('backupEmail'))}</button>
      <button class="btn" type="button" data-backup="download">⬇️ ${esc(t('backupDownload'))}</button>
      <button class="btn ghost" type="button" data-backup="restore">♻️ ${esc(t('backupRestore'))}</button>
      <input type="file" id="backup-file" accept=".json,.hamdast,application/json" hidden>
    </section>
    <div class="danger-zone">
      <button class="btn ghost" data-clear>${esc(t('clearChat'))}</button>
      <button class="btn danger" data-wipe>${esc(t('wipeAll'))}</button>
    </div>
    ${SUPPORT_URL && !isDistressed() ? `<div class="support-box">
      <a class="support-link" href="${esc(SUPPORT_URL)}" target="_blank" rel="noopener noreferrer">☕ ${esc(t('supportLink'))}</a>
      <p class="muted small">${esc(t('supportNote'))}</p></div>` : ''}`;

  el.querySelector('[data-close]').onclick = closeDrawers;
  wirePlaceInputs(el.querySelector('[name="country"]'), el.querySelector('[name="city"]'), p.language);
  el.querySelector('#profile-form').onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    Object.keys(data).forEach((k) => (data[k] = data[k].trim()));
    const langChanged = data.language !== p.language;
    await memory.updateProfile(data);
    if (langChanged) { setUiLang(data.language); applyDirection(data.language); applyI18n(); renderChat(); }
    toast(t('saved'));
    renderProfileDrawer(el);
  };
  // Photo & Yaren's avatar
  el.querySelector('[data-photo]').onclick = () => $('#file-photo').click();
  el.querySelector('[data-photo-remove]')?.addEventListener('click', async () => {
    await memory.updateProfile({ photo: '' });
    renderChat(); renderProfileDrawer(el);
  });
  el.querySelectorAll('[data-avatar]').forEach((b) => (b.onclick = async () => {
    state.settings.hamdastAvatar = b.dataset.avatar;
    await memory.saveSettings();
    renderChat(); renderProfileDrawer(el);
  }));
  // Encrypted backup: share/email, download, restore
  const passOk = () => {
    const pass = el.querySelector('#backup-pass').value;
    if (pass.length < 6) { toast(t('backupPassShort')); el.querySelector('#backup-pass').focus(); return null; }
    return pass;
  };
  el.querySelectorAll('[data-backup]').forEach((b) => (b.onclick = async () => {
    const mode = b.dataset.backup;
    if (mode === 'restore') { if (passOk()) el.querySelector('#backup-file').click(); return; }
    const pass = passOk();
    if (!pass) return;
    const blob = await memory.exportEncryptedBackup(pass);
    const name = `yaren-backup-${new Date().toISOString().slice(0, 10)}.hamdast.json`;
    const file = new File([blob], name, { type: 'application/json' });
    const summary = memory.readableSummary({
      title: t('sumTitle'), name: t('name'), location: t('sumLocation'), family: t('family'), challenges: t('challenges'), notes: t('notes'),
    });
    if (mode === 'email' && navigator.canShare?.({ files: [file] })) {
      // Phones: share sheet → pick the mail app; the encrypted file is attached automatically.
      try {
        await navigator.share({ files: [file], title: t('backupMailSubject'), text: summary });
        toast(t('backupShared'));
        return;
      } catch (err) { if (err.name === 'AbortError') return; }
    }
    downloadBlob(blob, name);
    if (mode === 'email') {
      const body = `${summary}\n\n— ${t('backupMailAttach')}`.slice(0, 1800);
      location.href = `mailto:${encodeURIComponent(p.email || '')}?subject=${encodeURIComponent(t('backupMailSubject'))}&body=${encodeURIComponent(body)}`;
    }
  }));
  el.querySelector('#backup-file').onchange = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      await memory.importEncryptedBackup(await f.text(), el.querySelector('#backup-pass').value);
      await ledger.init();
      setUiLang(state.profile.language); applyDirection(state.profile.language); applyI18n(); applyTheme();
      toast(t('backupRestored'));
      closeDrawers(); renderChat();
    } catch (err) {
      toast(t(err.message === 'bad-file' ? 'backupBadFile' : 'backupWrongPass'));
    }
  };
  el.querySelector('#note-form').onsubmit = (e) => {
    e.preventDefault();
    if (memory.addNote(e.target.note.value)) renderProfileDrawer(el);
  };
  el.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await memory.removeNote(b.dataset.del); renderProfileDrawer(el); }));
  el.querySelector('[data-clear]').onclick = async () => {
    if (!confirm(t('clearConfirm'))) return;
    await memory.clearHistory();
    closeDrawers();
    renderChat();
  };
  el.querySelector('[data-wipe]').onclick = async () => {
    if (!confirm(t('wipeConfirm'))) return;
    await memory.wipeAll();
    location.reload();
  };
}

function renderSettingsDrawer(el) {
  const s = state.settings;
  const current = s.provider === 'proxy' ? 'auto' : s.provider;
  const prov = (v, k) => `<option value="${v}" ${current === v ? 'selected' : ''}>${esc(t(k))}</option>`;
  const themeNow = s.theme === 'light' ? 'light' : 'dark';
  const live = mainBrain() !== 'demo';
  const theme = (v, k) => `<option value="${v}" ${themeNow === v ? 'selected' : ''}>${esc(t(k))}</option>`;
  const standalone = isInstalled();
  el.innerHTML = `
    <div class="drawer-head"><h2>${esc(t('settings'))}</h2><button class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button></div>
    <div class="server-status ${live ? '' : 'off'}">${live ? '💗 ' + esc(t('serverOk')) : '🌙 ' + esc(t('serverNone'))}</div>
    <form id="settings-form" class="stack" style="margin-top:.8rem">
      <label class="field"><span>${esc(t('theme'))}</span><select name="theme">
        ${theme('dark', 'themeDarkName')}${theme('light', 'themeLightName')}</select></label>
      <label class="switch"><input type="checkbox" name="autoSpeak" ${s.autoSpeak ? 'checked' : ''}><span>🔊 ${esc(t('autoSpeak'))}</span></label>
      <label class="switch"><input type="checkbox" name="ledgerAdvice" ${s.ledgerAdvice !== false ? 'checked' : ''}><span>📊 ${esc(t('ledgerAdvice'))}</span></label>
      <p class="muted small">${esc(t('ledgerAdviceNote'))}</p>
      ${voiceFieldsHtml()}
      <button class="btn primary" type="submit">${esc(t('save'))}</button>
    </form>
    <section class="pin-box">
      <h3>🔒 ${esc(t('pinSection'))}</h3>
      <p class="muted small">${esc(t(pinEnabled ? 'pinOn' : 'pinOff'))}</p>
      <div class="btn-row">${pinEnabled
        ? `<button class="btn" data-pin="change">${esc(t('pinChange'))}</button><button class="btn ghost" data-pin="remove">${esc(t('pinRemove'))}</button>`
        : `<button class="btn primary" data-pin="set">${esc(t('pinSet'))}</button>`}</div>
      <p class="muted small">${esc(t('pinNote'))}</p>
    </section>
    <div class="stack" style="margin-top:1rem">
      ${standalone ? '' : `<button class="btn" type="button" data-install>📲 ${esc(t('installApp'))}</button>`}
      <p class="muted small">🔐 ${esc(t('privacyLine'))}</p>
      <p class="muted small">${APP_NAME} v${APP_VERSION}</p>
    </div>`;

  const form = el.querySelector('#settings-form');
  el.querySelector('[data-close]').onclick = closeDrawers;
  form.querySelectorAll('input[type="range"]').forEach((r) => r.addEventListener('input', () => {
    form.querySelector(`[data-out="${r.name}"]`).textContent = Number(r.value).toFixed(1) + (r.name === 'voiceRate' ? '×' : '');
  }));
  form.querySelector('[data-voice-test]')?.addEventListener('click', () => {
    readVoiceFields(form);
    speakText(t('voiceTestText'), 'voice-test');
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    Object.assign(state.settings, {
      theme: fd.get('theme'),
      autoSpeak: fd.get('autoSpeak') === 'on',
      ledgerAdvice: fd.get('ledgerAdvice') === 'on',
    });
    readVoiceFields(form);
    applyTheme();
    await memory.saveSettings();
    toast(t('saved'));
    closeDrawers();
    renderChat();
  };
  el.querySelectorAll('[data-pin]').forEach((b) => (b.onclick = async () => {
    const action = b.dataset.pin;
    if (action !== 'set' && !(await verifyPin())) return;
    if (action === 'remove') {
      await memory.setPin(null);
      pinEnabled = false;
      toast(t('pinRemoved'));
    } else {
      const pin = await choosePin();
      if (!pin) return;
      await memory.setPin(pin);
      pinEnabled = true;
      toast(t('pinSetDone'));
    }
    renderSettingsDrawer(el);
  }));
  el.querySelector('[data-install]')?.addEventListener('click', installApp);
}

/* =========================================================
   Install on phone: Android/desktop native prompt, iPhone 2-step guide
   ========================================================= */
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /android/i.test(navigator.userAgent);
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || !!window.Capacitor?.isNativePlatform?.();
const APK_URL = 'https://github.com/janse-istanbul/kind-friend/releases/download/android-latest/yaren.apk';

function refreshInstallButton() {
  const b = $('#btn-install');
  if (b) b.hidden = isInstalled();
}

async function installApp() {
  closeRadial();
  if (deferredInstall) {
    const prompt = deferredInstall;
    deferredInstall = null; // the native prompt can only be shown once
    prompt.prompt();
    const choice = await prompt.userChoice.catch(() => null);
    if (choice?.outcome === 'accepted') toast(t('installDone'));
    refreshInstallButton();
    return;
  }
  showInstallGuide();
}

function showInstallGuide() {
  const g = $('#install-guide');
  const steps = IS_IOS
    ? [['⬆️', 'installIos1'], ['➕', 'installIos2']]
    : [['⋮', 'installMenu1'], ['📲', 'installMenu2']];
  g.innerHTML = `
    <div class="drawer-head"><h2 id="install-title">📲 ${esc(t('installApp'))}</h2><button class="icon-btn" type="button" data-close aria-label="${esc(t('close'))}">✕</button></div>
    <p class="muted small">${esc(t(IS_IOS ? 'installIosIntro' : 'installMenuIntro'))}</p>
    <ol class="install-steps">${steps.map(([icon, key], i) => `<li><span class="step-icon" aria-hidden="true">${icon}</span><span><b>${i + 1}.</b> ${esc(t(key))}</span></li>`).join('')}</ol>
    ${IS_ANDROID ? `<a class="btn ghost" href="${APK_URL}" rel="noopener">⬇️ ${esc(t('installApk'))}</a>` : ''}
    <button class="btn primary" type="button" data-close>${esc(t('gotIt'))}</button>`;
  $('#scrim').hidden = false;
  g.hidden = false;
  g.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeInstallGuide));
  g.querySelector('[data-close]').focus();
}

function closeInstallGuide() {
  const g = $('#install-guide');
  if (g.hidden) return;
  g.hidden = true;
  if (document.querySelectorAll('.drawer.open').length === 0) $('#scrim').hidden = true;
}

/* =========================================================
   Events
   ========================================================= */
function wireEvents() {
  $('#composer').addEventListener('submit', (e) => { e.preventDefault(); send(input.value, pendingImage); });
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', (e) => {
    // Enter sends on devices with a physical keyboard; Shift+Enter for a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) {
      e.preventDefault();
      send(input.value, pendingImage);
    }
  });
  $('#btn-mic').addEventListener('click', () => { closeRadial(); onMic(); });
  $('#orb-btn').addEventListener('click', onOrbTap);
  $('#btn-voicemode').addEventListener('click', () => setVoiceMode(!voiceMode));
  $('#btn-reset').addEventListener('click', resetSpace);
  $('#btn-dock').addEventListener('click', () => ($('#radial').hidden ? openRadial() : closeRadial()));
  $('#radial').addEventListener('click', (e) => { if (e.target.closest('button')) closeRadial(); });
  document.addEventListener('pointerdown', (e) => {
    if (!$('#radial').hidden && !e.target.closest('#radial') && !e.target.closest('#btn-dock')) closeRadial();
  });
  input.addEventListener('focus', () => document.body.classList.add('typing'));
  input.addEventListener('blur', () => setTimeout(() => document.body.classList.remove('typing'), 150));
  $('#life-legal').addEventListener('click', toggleNavSheet);
  $('#life-ledger').addEventListener('click', () => openDrawer('ledger'));
  $('#life-doc').addEventListener('click', toggleDocSheet);
  $('#life-talk').addEventListener('click', startTalk);
  $('#life-create').addEventListener('click', toggleCreateSheet);
  $('#btn-canvas').addEventListener('click', openFeelingsCanvas);
  $('#btn-scan-bill').addEventListener('click', () => scanBill('camera'));
  $('#btn-settings-2').addEventListener('click', () => openDrawer('settings'));
  $('#btn-theme').addEventListener('click', toggleTheme);
  $('#lang-switch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (b) switchLanguage(b.dataset.lang);
  });
  $('#btn-voice').addEventListener('click', async () => {
    state.settings.autoSpeak = !state.settings.autoSpeak;
    if (!state.settings.autoSpeak) voice.stopSpeaking();
    refreshHeader();
    await memory.saveSettings();
    toast(t(state.settings.autoSpeak ? 'voiceOn' : 'voiceOff'));
  });

  $('#file-photo').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const img = await compressImage(f, 256, 0.82);
    await memory.updateProfile({ photo: img.preview });
    renderChat();
    if (!$('#drawer-profile').hidden) renderProfileDrawer($('#drawer-profile'));
  });
  $('#btn-camera').addEventListener('click', () => { scanMode = false; $('#file-camera').click(); });
  $('#btn-gallery').addEventListener('click', () => { scanMode = false; $('#file-gallery').click(); });
  $('#file-camera').addEventListener('change', onFilePicked);
  $('#file-gallery').addEventListener('change', onFilePicked);
  $('#btn-unattach').addEventListener('click', clearAttachment);
  $('#btn-profile').addEventListener('click', () => openDrawer('profile'));
  $('#btn-settings').addEventListener('click', () => openDrawer('settings'));
  $('#scrim').addEventListener('click', () => { closeInstallGuide(); closeDrawers(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeInstallGuide(); closeDrawers(); closeSheets(); closeRadial(); } });
  $('#btn-install').addEventListener('click', installApp);
  refreshInstallButton();
  addEventListener('appinstalled', () => { deferredInstall = null; refreshInstallButton(); toast(t('installDone')); });

  const syncOnline = () => ($('#offline-bar').hidden = navigator.onLine);
  addEventListener('online', syncOnline);
  addEventListener('offline', syncOnline);
  syncOnline();

  // Auto-lock: if a PIN is set and the app was in the background for a while,
  // reload so the PIN key is dropped from memory and the lock screen returns.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); voice.stopSpeaking(); if (voiceMode) setVoiceMode(false); return; }
    if (pinEnabled && hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS && !inFlight) location.reload();
  });

  // Device voices load late on some phones: refresh the voice list if Settings is open and still empty.
  voice.onVoicesChanged(() => {
    const d = $('#drawer-settings');
    if (!d.hidden && d.querySelectorAll('[name="voice"] option').length <= 3) renderSettingsDrawer(d);
  });
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('service-worker.js').catch((err) => console.warn('SW registration failed', err));
  }
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<p style="padding:1rem">Yaren could not start: ${esc(err.message)}</p>`);
});

// Exposed for debugging in the browser console.
window.hamdast = { state, langInfo, ledger: ledger.ledger, get orb() { return orb; }, get voiceMode() { return voiceMode; } };
