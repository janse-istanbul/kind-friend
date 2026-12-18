/**
 * First launch: a 3-card welcome story, then a warm 5-step onboarding.
 *  Story: "I belong only to you" · honest privacy · it adapts to you
 *  1. Language & welcome   2. Country / city   3. Financial breathing room
 *  4. Vibe & closeness (+ Yaren's face)   5. What weighs on you now
 * A FA | TR | EN switcher sits at the top of every card.
 * Each answer is saved to the encrypted memory engine as soon as it is given.
 */
import { LANGUAGES, langInfo, AVATARS, avatarEmoji, VIBES } from './config.js';
import { state, updateProfile, saveSettings } from './memory.js';
import { t, setUiLang } from './i18n.js';
import { canListen, listen, stopListening } from './speech.js';
import { applyDirection, esc } from './ui-helpers.js';
import { wirePlaceInputs } from './places.js';

const root = () => document.getElementById('onboarding');

function detectLanguage() {
  const prefs = navigator.languages || [navigator.language || 'en'];
  for (const p of prefs) {
    const code = p.toLowerCase().split('-')[0];
    if (LANGUAGES.some((l) => l.code === code)) return code;
  }
  return 'fa';
}

const STEPS = 5;

/** The same FA | TR | EN segmented switcher as the header. */
function langSwitchHtml() {
  const cur = state.profile.language;
  return `<div class="lang-switch ob-lang" role="group" aria-label="${t('langSwitch')}">${['fa', 'tr', 'en']
    .map((c) => `<button type="button" data-lang="${c}" lang="${c}" class="${c === cur ? 'on' : ''}" aria-pressed="${c === cur}">${c.toUpperCase()}</button>`)
    .join('')}</div>`;
}

function shell(step, inner) {
  const dots = Array.from({ length: STEPS }, (_, i) => `<span class="dot ${i < step ? 'on' : ''}"></span>`).join('');
  return `
    <div class="ob-card" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      ${langSwitchHtml()}
      <div class="ob-dots" aria-label="${step}/${STEPS}">${dots}</div>
      <div class="avatar big" style="margin:0 auto" aria-hidden="true">${avatarEmoji(state.settings.hamdastAvatar)}</div>
      ${inner}
    </div>`;
}

/** The 3-card welcome story shown before setup. Resolves when finished or skipped. */
function showIntro() {
  return new Promise((resolve) => {
    const el = document.getElementById('intro');
    const cards = [
      ['💚', 'intro1Title', 'intro1Body'],
      ['🔐', 'intro2Title', 'intro2Body', 'intro2Small'],
      ['🌱', 'intro3Title', 'intro3Body'],
    ];
    let index = 0;
    const render = () => {
      el.innerHTML = `
        <div class="intro-top">${langSwitchHtml()}</div>
        <div class="intro-track" dir="ltr">
          ${cards.map(([icon, title, body, small], i) => `
            <section class="intro-card" dir="${document.documentElement.dir}" aria-hidden="${i !== index}">
              <div class="intro-art" aria-hidden="true">${icon}</div>
              <h2>${t(title)}</h2><p>${t(body)}</p>
              ${small ? `<p class="intro-small">${t(small)}</p>` : ''}
            </section>`).join('')}
        </div>
        <div class="intro-foot">
          <button class="intro-skip" data-skip>${t('introSkip')}</button>
          <div class="ob-dots">${cards.map((_, i) => `<span class="dot ${i <= index ? 'on' : ''}"></span>`).join('')}</div>
          <button class="btn primary" data-go>${index === cards.length - 1 ? t('introStart') : t('next')}</button>
        </div>`;
      const track = el.querySelector('.intro-track');
      track.scrollLeft = index * track.clientWidth;
      track.onscroll = () => {
        const i = Math.round(track.scrollLeft / track.clientWidth);
        if (i !== index) { index = i; updateFoot(); }
      };
      el.querySelector('[data-go]').onclick = () => {
        if (index >= cards.length - 1) return done();
        index += 1;
        track.scrollTo({ left: index * track.clientWidth, behavior: 'smooth' });
        updateFoot();
      };
      el.querySelector('[data-skip]').onclick = done;
      el.querySelectorAll('[data-lang]').forEach((b) => (b.onclick = () => {
        state.profile.language = b.dataset.lang;
        setUiLang(b.dataset.lang);
        applyDirection(b.dataset.lang);
        try { localStorage.setItem('hamdast.ui', b.dataset.lang); } catch { /* ignore */ }
        render();
      }));
    };
    const updateFoot = () => {
      el.querySelectorAll('.intro-foot .dot').forEach((d, i) => d.classList.toggle('on', i <= index));
      el.querySelector('[data-go]').textContent = index === cards.length - 1 ? t('introStart') : t('next');
    };
    const done = () => { el.hidden = true; el.innerHTML = ''; resolve(); };
    el.hidden = false;
    render();
  });
}

export async function startOnboarding(onDone) {
  const el = root();
  let step = 1;
  const p = state.profile;
  if (!p.language) {
    p.language = detectLanguage();
  }
  setUiLang(p.language);
  applyDirection(p.language);
  await showIntro();
  el.hidden = false;

  const render = () => {
    if (step === 1) {
      el.innerHTML = shell(1, `
        <h1 id="ob-title" class="ob-title">${t('ob1Title')}</h1>
        <p class="ob-body">${t('ob1Body')}</p>
        <div class="lang-main">
          ${LANGUAGES.filter((l) => l.ui).map((l) => `<button class="lang-card ${l.code === p.language ? 'selected' : ''}" data-lang="${l.code}" lang="${l.code}">${l.label}</button>`).join('')}
        </div>
        <p class="lang-more-label">${t('moreLangs')}</p>
        <div class="lang-more">
          ${LANGUAGES.filter((l) => !l.ui).map((l) => `<button class="chip lang ${l.code === p.language ? 'selected' : ''}" data-lang="${l.code}" lang="${l.code}">${l.label}</button>`).join('')}
        </div>
        <div class="ob-actions"><button class="btn primary" data-next>${t('next')}</button></div>`);
      el.querySelectorAll('[data-lang]').forEach((b) =>
        b.addEventListener('click', () => {
          p.language = b.dataset.lang;
          setUiLang(p.language);
          applyDirection(p.language);
          updateProfile({ language: p.language });
          try { localStorage.setItem('hamdast.ui', p.language); } catch { /* ignore */ }
          render();
        }),
      );
    }

    if (step === 2) {
      el.innerHTML = shell(2, `
        <h1 id="ob-title" class="ob-title">${t('ob2Title')}</h1>
        <p class="ob-body">${t('ob2Body')}</p>
        <label class="field"><span>${t('country')}</span>
          <input id="ob-country" autocomplete="off" placeholder="${t('countryPh')}" value="${esc(p.country)}"></label>
        <label class="field"><span>${t('city')}</span>
          <input id="ob-city" autocomplete="off" placeholder="${t('cityPh')}" value="${esc(p.city)}"></label>
        <div class="ob-actions">
          <button class="btn ghost" data-back>${t('back')}</button>
          <button class="btn primary" data-next>${t('next')}</button></div>`);
      wirePlaceInputs(el.querySelector('#ob-country'), el.querySelector('#ob-city'), p.language);
      el.querySelector('#ob-country').focus();
    }

    if (step === 3) {
      const opt = (val, icon) => `
        <button class="fin-opt ${p.finance === val ? 'selected' : ''}" data-fin="${val}">
          <span class="fin-icon" aria-hidden="true">${icon}</span>
          <span><strong>${t('fin' + val[0].toUpperCase() + val.slice(1))}</strong>
          <small>${t('fin' + val[0].toUpperCase() + val.slice(1) + 'Sub')}</small></span>
        </button>`;
      el.innerHTML = shell(3, `
        <h1 id="ob-title" class="ob-title">${t('ob3Title')}</h1>
        <p class="ob-body">${t('ob3Body')}</p>
        <div class="fin-list">${opt('crisis', '🌧️')}${opt('tight', '🌥️')}${opt('stable', '☀️')}</div>
        <div class="ob-actions">
          <button class="btn ghost" data-back>${t('back')}</button>
          <button class="btn primary" data-next>${t('skip')}</button></div>`);
      el.querySelectorAll('[data-fin]').forEach((b) =>
        b.addEventListener('click', () => {
          updateProfile({ finance: b.dataset.fin });
          step = 4;
          render();
        }),
      );
    }

    if (step === 4) {
      const vibeOpt = (v, icon) => {
        const key = 'vibe' + v[0].toUpperCase() + v.slice(1);
        return `<button class="fin-opt ${p.vibe === v ? 'selected' : ''}" data-vibe="${v}">
          <span class="fin-icon" aria-hidden="true">${icon}</span>
          <span><strong>${t(key)}</strong><small>${t(key + 'Sub')}</small></span></button>`;
      };
      const icons = { casual: '😄', gentle: '🕊️', practical: '🧭' };
      el.innerHTML = shell(4, `
        <h1 id="ob-title" class="ob-title">${t('vibeTitle')}</h1>
        <p class="ob-body">${t('vibeBody')}</p>
        <div class="vibe-list">${VIBES.map((v) => vibeOpt(v, icons[v])).join('')}</div>
        <p class="ob-body" style="margin-top:.4rem">${t('avatarPick')}</p>
        <div class="avatar-grid">${AVATARS.map((a) => `<button class="avatar-opt ${state.settings.hamdastAvatar === a.id ? 'selected' : ''}" data-avatar="${a.id}" aria-label="${a.id}">${a.emoji}</button>`).join('')}</div>
        <div class="ob-actions">
          <button class="btn ghost" data-back>${t('back')}</button>
          <button class="btn primary" data-next>${t('next')}</button></div>`);
      el.querySelectorAll('[data-vibe]').forEach((b) => b.addEventListener('click', () => {
        updateProfile({ vibe: b.dataset.vibe });
        el.querySelectorAll('[data-vibe]').forEach((x) => x.classList.toggle('selected', x === b));
      }));
      el.querySelectorAll('[data-avatar]').forEach((b) => b.addEventListener('click', () => {
        state.settings.hamdastAvatar = b.dataset.avatar;
        saveSettings();
        el.querySelector('.avatar.big').textContent = avatarEmoji(b.dataset.avatar);
        el.querySelectorAll('[data-avatar]').forEach((x) => x.classList.toggle('selected', x === b));
      }));
    }

    if (step === 5) {
      el.innerHTML = shell(5, `
        <h1 id="ob-title" class="ob-title">${t('ob4Title')}</h1>
        <p class="ob-body">${t('ob4Body')}</p>
        <div class="ob-focus">
          <textarea id="ob-focus" rows="4" placeholder="${t('ob4Ph')}">${esc(p.focus)}</textarea>
          ${canListen ? `<button class="icon-btn mic-inline" id="ob-mic" aria-label="${t('mic')}">🎙️</button>` : ''}
        </div>
        <div class="ob-actions">
          <button class="btn ghost" data-back>${t('back')}</button>
          <button class="btn primary" data-finish>${t('begin')}</button></div>`);
      const ta = el.querySelector('#ob-focus');
      ta.focus();
      el.querySelector('#ob-mic')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (btn.classList.contains('live')) { stopListening(); return; }
        btn.classList.add('live');
        try {
          const before = ta.value ? ta.value + ' ' : '';
          const text = await listen(p.language, (s) => { ta.value = before + s; });
          if (text) ta.value = before + text;
        } catch { /* mic denied — typing still works */ }
        btn.classList.remove('live');
      });
    }

    if (step !== 1) {
      el.querySelectorAll('.ob-lang [data-lang]').forEach((btn) => btn.addEventListener('click', () => {
        if (step === 2) p.country = el.querySelector('#ob-country').value.trim(), p.city = el.querySelector('#ob-city').value.trim();
        if (step === 5) p.focus = el.querySelector('#ob-focus').value;
        p.language = btn.dataset.lang;
        setUiLang(p.language);
        applyDirection(p.language);
        updateProfile({ language: p.language });
        try { localStorage.setItem('hamdast.ui', p.language); } catch { /* ignore */ }
        render();
      }));
    }
    el.querySelector('[data-next]')?.addEventListener('click', next);
    el.querySelector('[data-back]')?.addEventListener('click', () => { step -= 1; render(); });
    el.querySelector('[data-finish]')?.addEventListener('click', finish);
  };

  function next() {
    if (step === 2) {
      updateProfile({
        country: el.querySelector('#ob-country').value.trim(),
        city: el.querySelector('#ob-city').value.trim(),
      });
    }
    step += 1;
    render();
  }

  async function finish() {
    const focus = el.querySelector('#ob-focus').value.trim();
    await updateProfile({
      focus,
      challenges: p.challenges || focus,
      onboarded: true,
      createdAt: p.createdAt || new Date().toISOString(),
    });
    el.hidden = true;
    el.innerHTML = '';
    onDone(focus);
  }

  // Enter key advances on the location step.
  el.onkeydown = (e) => {
    if (e.key === 'Enter' && step === 2) { e.preventDefault(); next(); }
  };

  render();
  return langInfo(p.language);
}
