/**
 * Hamdast — main app controller.
 * Wires the memory engine, onboarding, chat UI, lifelines, voice and AI layer.
 */
import { APP_VERSION, LANGUAGES, langInfo, AVATARS, avatarEmoji, VIBES, PROXY_API_URL } from './config.js';
import * as memory from './memory.js';
import { state } from './memory.js';
import { ask, consult, detectConsultTarget, parseReply, MODEL_NAMES, mainBrain, proxyBase } from './ai.js';
import { openCanvas } from './canvas.js';
import { t, setUiLang } from './i18n.js';
import * as voice from './speech.js';
import { startOnboarding } from './onboarding.js';
import { requireUnlock, choosePin, verifyPin } from './lock.js';
import { applyDirection, compressImage, esc, renderMarkdown, toast } from './ui-helpers.js';

const $ = (sel) => document.querySelector(sel);
const chatEl = $('#chat');
const input = $('#input');

let pendingImage = null;   // { mime, data, preview, thumb }
let inFlight = null;       // AbortController of the running request
let deferredInstall = null;
let pinEnabled = false;
const AUTO_LOCK_MS = 60 * 1000; // lock again after 1 minute in the background

/* =========================================================
   Boot
   ========================================================= */
async function boot() {
  // Before unlocking, only non-sensitive preferences (UI language, theme) are readable.
  setUiLang(localStorage.getItem('hamdast.ui') || 'fa');
  applyDirection(localStorage.getItem('hamdast.ui') || 'fa');
  applyTheme(localStorage.getItem('hamdast.theme') || 'auto');
  pinEnabled = await memory.hasPin();
  if (pinEnabled) await requireUnlock();

  await memory.init();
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

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.title = `${t('appName')} · Hamdast`;
  $('#btn-mic').hidden = !voice.canListen;
}

function applyTheme(theme = state.settings.theme) {
  try { localStorage.setItem('hamdast.theme', theme); } catch { /* ignore */ }
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = theme;
}

/* =========================================================
   Chat rendering
   ========================================================= */
function renderChat() {
  chatEl.innerHTML = '';
  if (!state.history.length) {
    const name = state.profile.name ? ` ${state.profile.name}` : '';
    appendBubble({ id: 'welcome', role: 'assistant', local: true, text: `${t('ob1Title').replace(/[.!]$/, '')}${name} 🌿\n\n${t('talkOpener')}` });
  }
  state.history.forEach((m, i) => appendBubble(m, i === state.history.length - 1));
  if (mainBrain() === 'demo') showDemoNote();
  refreshHeader();
  scrollToEnd(false);
}

/** Header: user's photo on the profile button, and the read-aloud toggle state. */
function refreshHeader() {
  const pb = $('#btn-profile');
  pb.innerHTML = state.profile.photo ? `<img src="${state.profile.photo}" alt="">` : '🫶';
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
  note.innerHTML = `${esc(t('demoNote'))} <button class="link" type="button">${esc(t('settings'))}</button>`;
  note.querySelector('button').onclick = () => openDrawer('settings');
  chatEl.appendChild(note);
}

/** Assistant HTML: markdown + copyable prompt cards + consultation details + live-search sources. */
function assistantHtml(msg, streaming = false) {
  let html = renderMarkdown(msg.text || '');
  html = html.replace(/<p>@@PROMPT(\d+)@@<\/p>/g, (_, i) => {
    const prompt = msg.prompts?.[i] ?? '';
    return `<div class="prompt-card">
      <div class="prompt-head"><span>✨ ${esc(t('promptLabel'))}</span>
        ${streaming ? '' : `<button class="copy-prompt" type="button" data-prompt="${i}">📋 ${esc(t('copyPrompt'))}</button>`}</div>
      <pre dir="auto">${esc(prompt)}</pre></div>`;
  });
  if (msg.consulted && !streaming) {
    html = `<div class="consult-badge">🤝 ${esc(t('consultedWith').replace('{m}', msg.consulted))}</div>` + html;
    if (msg.expert) {
      html += `<details class="expert"><summary>${esc(t('expertAnswer').replace('{m}', msg.consulted))}</summary>${renderMarkdown(msg.expert)}</details>`;
    }
  }
  if (msg.sources?.length && !streaming) {
    html += `<details class="sources"><summary>🔎 ${esc(t('sources'))} (${msg.sources.length})</summary><ol>${msg.sources
      .map((s) => `<li><a href="${esc(s.uri)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`)
      .join('')}</ol></details>`;
  }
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
    const shown = msg.text.replace(/^\[AI GUIDE\]\s*/, '🤖 ').replace(/^\[CANVAS\]\s*/, '🎨 ');
    bubble.insertAdjacentHTML('beforeend', `<p>${esc(shown).replace(/\n/g, '<br>')}</p>`);
  } else {
    bubble.innerHTML = assistantHtml(msg);
  }
  body.appendChild(bubble);
  if (msg.searchWidget) body.appendChild(searchWidgetFrame(msg.searchWidget));

  if (msg.role === 'assistant' && !msg.error) body.appendChild(actionRow(msg));
  if (msg.error) {
    const row = document.createElement('div');
    row.className = 'choices';
    const retry = document.createElement('button');
    retry.className = 'chip';
    retry.textContent = `↻ ${t('retry')}`;
    retry.onclick = () => { wrap.remove(); runAssistant(msg.retryImage, msg.retryConsult); };
    row.appendChild(retry);
    if (msg.needsKey) {
      const open = document.createElement('button');
      open.className = 'chip';
      open.textContent = `⚙️ ${t('settings')}`;
      open.onclick = () => openDrawer('settings');
      row.appendChild(open);
    }
    body.appendChild(row);
  }
  if (msg.role === 'assistant' && isLast && msg.choices?.length) body.appendChild(choiceRow(msg.choices));

  chatEl.appendChild(wrap);
  return { wrap, bubble };
}

/** Plain text of a reply, with prompts filled in (for Copy) or left out (for reading aloud). */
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
  voice.speak(plainText(msg, false), state.profile.language, msg.id, state.profile.vibe, () => {
    btn.classList.remove('speaking');
    btn.textContent = `🔊 ${t('readAloud')}`;
  });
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

/** A message from Hamdast that is shown locally and never sent to the AI. */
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

  const userMsg = memory.addMessage({
    role: 'user',
    text,
    hasImage: !!image,
    thumb: image?.thumb,
  });
  appendBubble(userMsg);
  input.value = '';
  autoGrow();
  clearAttachment();
  scrollToEnd();

  // "Ask Claude / Gemini about…" → Multi-AI Consultation
  await runAssistant(image, detectConsultTarget(text));
}

async function runAssistant(image, consultTarget = null) {
  if (!navigator.onLine && mainBrain() !== 'demo') toast(t('offline'));
  const { wrap, bubble } = appendBubble({ id: 'pending', role: 'assistant', text: '' }, false);
  wrap.querySelector('.msg-actions')?.remove();
  const typing = (label) =>
    `<span class="typing" aria-hidden="true"><i></i><i></i><i></i></span>${label ? `<span class="status">${esc(label)}</span>` : ''}`;
  bubble.innerHTML = typing(t('thinking'));
  scrollToEnd();
  setBusy(true);

  inFlight = new AbortController();
  const imagePart = image ? { mime: image.mime, data: image.data } : null;
  const onText = (soFar) => {
    const { text, prompts } = parseReply(soFar);
    if (text) bubble.innerHTML = assistantHtml({ text, prompts }, true);
    nearBottom() && scrollToEnd(false);
  };
  try {
    const result = consultTarget
      ? await consult({
          target: consultTarget,
          image: imagePart,
          signal: inFlight.signal,
          onText,
          onStatus: (phase, name) => { bubble.innerHTML = typing(t(phase === 'asking' ? 'asking' : 'explaining').replace('{m}', name)); },
        })
      : await ask({ image: imagePart, signal: inFlight.signal, onText });

    const { text, choices, remember, prompts } = parseReply(result.text);
    wrap.remove();
    const msg = memory.addMessage({
      role: 'assistant',
      text: text || '…',
      choices,
      prompts,
      sources: result.sources?.length ? result.sources : undefined,
      searchWidget: result.searchWidget || undefined,
      consulted: result.consulted,
      expert: result.expert,
    });
    appendBubble(msg);

    // Proactive Memory Updater: store new life facts the AI flagged.
    remember.forEach((note) => {
      const saved = memory.addNote(note);
      if (saved) toast(`🧠 ${t('remembered')} ${saved.text}`, 3800);
    });

    if (state.settings.autoSpeak) {
      const btn = chatEl.querySelector(`[data-id="${msg.id}"] .msg-actions .mini`);
      if (btn) toggleSpeak(msg, btn);
    }
  } catch (err) {
    wrap.remove();
    if (err.name !== 'AbortError') {
      console.error(err);
      const keyNote = err.needsKey ? t('consultNeedsKey').replace('{m}', MODEL_NAMES[err.needsKey]) : `${t('errorPrefix')}\n\n\`${err.message}\``;
      appendBubble({
        id: 'err-' + Date.now(),
        role: 'assistant',
        error: true,
        needsKey: err.needsKey,
        retryImage: image,
        retryConsult: consultTarget,
        text: keyNote,
      });
    }
  } finally {
    inFlight = null;
    setBusy(false);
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
  voice.stopSpeaking();
  btn.classList.add('live');
  const before = input.value ? input.value + ' ' : '';
  input.placeholder = t('listening');
  try {
    const text = await voice.listen(state.profile.language, (s) => { input.value = before + s; autoGrow(); });
    if (text) {
      input.value = before + text;
      await send(input.value, pendingImage); // speaking is a complete message — send it
    }
  } catch (err) {
    toast(`🎙️ ${err.message}`);
  } finally {
    btn.classList.remove('live');
    input.placeholder = t('composerPh');
  }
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
    if (!input.value.trim()) input.value = t('docPrompt');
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
  $('#guide-sheet').hidden = true;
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
  const topics = [
    ['💳', 'navDebt', 'navDebtQ'],
    ['💼', 'navJob', 'navJobQ'],
    ['🏠', 'navHouse', 'navHouseQ'],
    ['🤲', 'navAid', 'navAidQ'],
    ['⚖️', 'navLegal', 'navLegalQ'],
  ];
  sheet.innerHTML = `<div class="sheet-title">${esc(t('navTitle'))}</div>
    <div class="chip-wrap">${topics.map(([i, label, q]) => `<button class="chip" data-q="${q}">${i} ${esc(t(label))}</button>`).join('')}</div>`;
  sheet.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => send(t(b.dataset.q))));
  sheet.hidden = false;
}

/** 4th lifeline: AI Guide & Prompt Maker + Multi-AI Consultation. */
function toggleGuideSheet() {
  const sheet = $('#guide-sheet');
  const willOpen = sheet.hidden;
  closeSheets();
  if (!willOpen) return;
  const examples = t('guideEx').split('|');
  sheet.innerHTML = `<div class="sheet-title">${esc(t('guideTitle'))}</div>
    <form class="guide-form"><input name="task" dir="auto" placeholder="${esc(t('guidePh'))}" enterkeyhint="go">
      <button class="btn primary" type="submit">${esc(t('guideGo'))}</button></form>
    <div class="chip-wrap">${examples.map((e) => `<button class="chip" data-task="${esc(e)}">${esc(e)}</button>`).join('')}</div>
    <div class="sheet-sub">${esc(t('consultTitle'))}</div>
    <div class="chip-wrap">
      <button class="chip consult" data-consult="consultClaude">🟠 Claude</button>
      <button class="chip consult" data-consult="consultGemini">🔵 Gemini</button></div>`;
  const go = (task) => task.trim() && send(t('guideQ').replace('{task}', task.trim()));
  sheet.querySelector('form').onsubmit = (e) => { e.preventDefault(); go(e.target.task.value); };
  sheet.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => go(b.dataset.task)));
  sheet.querySelectorAll('[data-consult]').forEach((b) => (b.onclick = () => send(t(b.dataset.consult))));
  sheet.hidden = false;
  sheet.querySelector('input').focus();
}

function startTalk() {
  closeSheets();
  addLocalAssistant(t('talkOpener'));
  input.focus();
}

/* =========================================================
   Drawers: Profile (memory) & Settings
   ========================================================= */
function openDrawer(which) {
  closeSheets();
  const el = $(`#drawer-${which}`);
  if (which === 'profile') renderProfileDrawer(el);
  else renderSettingsDrawer(el);
  $('#scrim').hidden = false;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('open'));
}

function closeDrawers() {
  document.querySelectorAll('.drawer').forEach((d) => {
    d.classList.remove('open');
    setTimeout(() => (d.hidden = true), 220);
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
      <div class="field"><span>${esc(t('hamdastAvatar'))}</span>
        <div class="avatar-grid">${AVATARS.map((a) => `<button type="button" class="avatar-opt ${state.settings.hamdastAvatar === a.id ? 'selected' : ''}" data-avatar="${a.id}" aria-label="${a.id}">${a.emoji}</button>`).join('')}</div></div>
    </div>
    <form id="profile-form" class="stack" style="margin-top:.8rem">
      <label class="field"><span>${esc(t('name'))}</span><input name="name" value="${esc(p.name)}"></label>
      <label class="field"><span>${esc(t('vibe'))}</span><select name="vibe"><option value=""></option>
        ${VIBES.map((v) => `<option value="${v}" ${p.vibe === v ? 'selected' : ''}>${esc(t('vibe' + v[0].toUpperCase() + v.slice(1)))}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(t('language'))}</span><select name="language">
        ${LANGUAGES.map((l) => `<option value="${l.code}" ${p.language === l.code ? 'selected' : ''}>${l.label}</option>`).join('')}</select></label>
      <div class="row2">
        <label class="field"><span>${esc(t('country'))}</span><input name="country" value="${esc(p.country)}"></label>
        <label class="field"><span>${esc(t('city'))}</span><input name="city" value="${esc(p.city)}"></label>
      </div>
      <label class="field"><span>${esc(t('finance'))}</span><select name="finance">
        <option value=""></option>${finOpt('crisis', 'finCrisis')}${finOpt('tight', 'finTight')}${finOpt('stable', 'finStable')}</select></label>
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
    </div>`;

  el.querySelector('[data-close]').onclick = closeDrawers;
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
  // Photo & Hamdast avatar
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
    const name = `hamdast-backup-${new Date().toISOString().slice(0, 10)}.hamdast.json`;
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
  const live = mainBrain() !== 'demo';
  const theme = (v, k) => `<option value="${v}" ${s.theme === v ? 'selected' : ''}>${esc(t(k))}</option>`;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  el.innerHTML = `
    <div class="drawer-head"><h2>${esc(t('settings'))}</h2><button class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button></div>
    <div class="server-status ${live ? '' : 'off'}">${live ? '💗 ' + esc(t('serverOk')) : '🌙 ' + esc(t('serverNone'))}</div>
    <form id="settings-form" class="stack" style="margin-top:.8rem">
      <label class="field"><span>${esc(t('theme'))}</span><select name="theme">
        ${theme('auto', 'themeAuto')}${theme('light', 'themeLight')}${theme('dark', 'themeDark')}</select></label>
      <label class="switch"><input type="checkbox" name="autoSpeak" ${s.autoSpeak ? 'checked' : ''}><span>🔊 ${esc(t('autoSpeak'))}</span></label>
      <details class="advanced" ${s.advanced ? 'open' : ''}>
      <summary>🛠️ ${esc(t('advanced'))}</summary>
      <div class="stack">
      <label class="field"><span>🧠 ${esc(t('mainBrain'))}</span><select name="provider">
        ${prov('auto', 'provAuto')}${prov('claude', 'provClaude')}${prov('gemini', 'provGemini')}${prov('demo', 'provDemo')}</select></label>
      <fieldset class="keys">
        <legend>🔑 ${esc(t('keysSection'))}</legend>
        <p class="muted small">${esc(t('keysNote'))}</p>
        <label class="field"><span>🟠 Claude — ${esc(t('apiKey'))}</span><input name="claudeKey" type="password" autocomplete="off" dir="ltr" placeholder="sk-ant-…" value="${esc(s.claudeKey)}"></label>
        <label class="field"><span>${esc(t('model'))} (Claude)</span><input name="claudeModel" dir="ltr" value="${esc(s.claudeModel)}"></label>
        <label class="field"><span>🔵 Gemini — ${esc(t('apiKey'))}</span><input name="geminiKey" type="password" autocomplete="off" dir="ltr" placeholder="AIza…" value="${esc(s.geminiKey)}"></label>
        <label class="field"><span>${esc(t('model'))} (Gemini)</span><input name="geminiModel" dir="ltr" value="${esc(s.geminiModel)}"></label>
        <label class="switch"><input type="checkbox" name="webSearch" ${s.webSearch !== false ? 'checked' : ''}><span>🔎 ${esc(t('webSearch'))}</span></label>
        <p class="muted small">${esc(t('webSearchNote'))}</p>
        <p class="muted small">${esc(t('apiKeyNote'))}</p>
      </fieldset>
      <label class="field"><span>${esc(t('proxyUrl'))}</span><input name="proxyUrl" type="url" dir="ltr" placeholder="${esc(PROXY_API_URL || 'https://hamdast-proxy.you.workers.dev')}" value="${esc(s.proxyUrl)}"></label>
      </div></details>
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
      ${standalone ? '' : deferredInstall ? `<button class="btn" data-install>📲 ${esc(t('install'))}</button>` : isIos ? `<p class="muted small">📲 ${esc(t('installIos'))}</p>` : ''}
      <p class="muted small">Hamdast v${APP_VERSION}</p>
    </div>`;

  const form = el.querySelector('#settings-form');
  form.querySelector('details.advanced').ontoggle = (e) => { state.settings.advanced = e.target.open; memory.saveSettings(); };
  el.querySelector('[data-close]').onclick = closeDrawers;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    Object.assign(state.settings, {
      provider: fd.get('provider'),
      claudeKey: (fd.get('claudeKey') ?? s.claudeKey).trim(),
      geminiKey: (fd.get('geminiKey') ?? s.geminiKey).trim(),
      claudeModel: (fd.get('claudeModel') || s.claudeModel).trim(),
      geminiModel: (fd.get('geminiModel') || s.geminiModel).trim(),
      proxyUrl: (fd.get('proxyUrl') ?? s.proxyUrl).trim(),
      theme: fd.get('theme'),
      autoSpeak: fd.get('autoSpeak') === 'on',
      webSearch: fd.get('webSearch') === 'on',
    });
    await memory.saveSettings();
    applyTheme();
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
  el.querySelector('[data-install]')?.addEventListener('click', async () => {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    renderSettingsDrawer(el);
  });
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
  $('#btn-mic').addEventListener('click', onMic);
  $('#life-doc').addEventListener('click', toggleDocSheet);
  $('#life-nav').addEventListener('click', toggleNavSheet);
  $('#life-talk').addEventListener('click', startTalk);
  $('#life-guide').addEventListener('click', toggleGuideSheet);
  $('#btn-voice').addEventListener('click', async () => {
    state.settings.autoSpeak = !state.settings.autoSpeak;
    if (!state.settings.autoSpeak) voice.stopSpeaking();
    await memory.saveSettings();
    refreshHeader();
    toast(t(state.settings.autoSpeak ? 'voiceOn' : 'voiceOff'));
  });
  $('#btn-canvas').addEventListener('click', () => {
    closeSheets();
    openCanvas({
      onSend: async (blob) => {
        const img = await compressImage(blob, 1200, 0.85);
        const thumb = await compressImage(blob, 320, 0.7);
        send(t('canvasPrompt'), { ...img, thumb: thumb.preview });
      },
    });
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
  // One-tap "Copy prompt" on prompt cards
  chatEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.copy-prompt');
    if (!btn) return;
    const msg = state.history.find((m) => m.id === btn.closest('.msg')?.dataset.id);
    const prompt = msg?.prompts?.[btn.dataset.prompt];
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      const ta = Object.assign(document.createElement('textarea'), { value: prompt });
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    btn.textContent = `✅ ${t('copied')}`;
    setTimeout(() => (btn.textContent = `📋 ${t('copyPrompt')}`), 2000);
    toast(t('promptCopied'));
  });
  $('#btn-camera').addEventListener('click', () => $('#file-camera').click());
  $('#btn-gallery').addEventListener('click', () => $('#file-gallery').click());
  $('#file-camera').addEventListener('change', onFilePicked);
  $('#file-gallery').addEventListener('change', onFilePicked);
  $('#btn-unattach').addEventListener('click', clearAttachment);
  $('#btn-profile').addEventListener('click', () => openDrawer('profile'));
  $('#btn-settings').addEventListener('click', () => openDrawer('settings'));
  $('#scrim').addEventListener('click', closeDrawers);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawers(); closeSheets(); } });

  const syncOnline = () => ($('#offline-bar').hidden = navigator.onLine);
  addEventListener('online', syncOnline);
  addEventListener('offline', syncOnline);
  syncOnline();

  // Auto-lock: if a PIN is set and the app was in the background for a while,
  // reload so the PIN key is dropped from memory and the lock screen returns.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); voice.stopSpeaking(); return; }
    if (pinEnabled && hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS && !inFlight) location.reload();
  });

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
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
  document.body.insertAdjacentHTML('beforeend', `<p style="padding:1rem">Hamdast could not start: ${esc(err.message)}</p>`);
});

// Exposed for debugging in the browser console.
window.hamdast = { state, langInfo };
