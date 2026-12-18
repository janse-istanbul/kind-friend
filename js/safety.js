/**
 * Safety layer that runs on the device, independent of the AI:
 *  - detectCrisis(): spots words about suicide, self-harm, abuse or violence (fa / tr / en)
 *  - crisisCardHtml(): a card with hard-coded, verified emergency numbers (tap to call)
 *  - isDistressed(): used to keep the voluntary support link out of sight when someone is struggling
 */
import { CRISIS_LINES, CRISIS_FALLBACK, crisisLinesFor } from './config.js';
import { state } from './memory.js';
import { t, uiLang } from './i18n.js';
import { esc } from './ui-helpers.js';

const PATTERNS = [
  // English
  /\b(suicid\w*|kill(ing)? my ?self|end (it all|my life)|want(ed)? to die|don'?t want to (live|be alive)|self[- ]?harm|cut(ting)? myself|hurt(ing)? myself|overdose)\b/i,
  /\b(he|she|they|my (husband|wife|partner|father|dad|mother|mum|mom|boss|landlord)) (hits?|beats?|hurts?|chokes?|threatens?) me\b/i,
  /\b(rape[d]?|sexual(ly)? assault\w*|domestic (violence|abuse)|abus(ed|ing|ive)|being (beaten|abused|trafficked)|in danger)\b/i,
  // Turkish
  /(intihar|kendimi öldür|ölmek istiyorum|yaşamak istemiyorum|canıma kıy|kendime zarar|bileklerimi kes|beni dövüyor|beni döv|şiddet görüyorum|şiddete uğruyorum|tecavüz|taciz|istismar|tehlikedeyim|beni öldürecek)/i,
  // Persian
  /(خودکشی|خودم را بکشم|خودمو بکشم|می‌خواهم بمیرم|میخوام بمیرم|می خواهم بمیرم|دیگر نمی‌خواهم زنده باشم|نمیخوام زنده باشم|به خودم آسیب|رگم را|رگمو|کتکم می‌زند|کتکم میزنه|منو میزنه|مرا می‌زند|خشونت خانگی|تجاوز|آزار جنسی|در خطرم|منو می‌کشه|مرا می‌کشد)/,
];

export function detectCrisis(text) {
  const s = String(text || '');
  return PATTERNS.some((re) => re.test(s));
}

/** True if the person seems to be struggling right now (recent crisis words, or survival-mode finances). */
export function isDistressed() {
  if (state.profile.finance === 'crisis') return true;
  return state.history.slice(-20).some((m) => m.crisis || (m.role === 'user' && detectCrisis(m.text)));
}

function label(line) {
  const l = uiLang();
  return line.label[l] || line.label.en;
}

/** HTML for the crisis card. Numbers are hard-coded (see CRISIS_LINES in config.js), never generated. */
export function crisisCardHtml() {
  const match = crisisLinesFor(state.profile.country);
  const lines = match ? match.lines : [CRISIS_FALLBACK];
  const item = (l) => `<li><a class="call" href="tel:${esc(l.num)}" dir="ltr">📞 ${esc(l.num)}</a><span>${esc(label(l))}</span></li>`;
  return `<div class="crisis-card" role="alert">
    <strong>🆘 ${esc(t('crisisTitle'))}</strong>
    <p>${esc(t('crisisBody'))}</p>
    <ul>${lines.map(item).join('')}</ul>
    ${match ? '' : `<p class="muted small">${esc(t('crisisSetCountry'))}</p>`}
  </div>`;
}

export const KNOWN_COUNTRIES = CRISIS_LINES.map((c) => c.id);
