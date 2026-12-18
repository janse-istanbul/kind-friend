/**
 * PIN lock screen (optional, 4 digits).
 *  - requireUnlock(): shown on launch when a PIN is set; resolves once unlocked.
 *  - choosePin():     asks for a new PIN twice; resolves with it, or null if cancelled.
 *  - verifyPin():     asks for the current PIN (before changing/removing it).
 * Wrong attempts trigger growing wait times (5 tries, then 30s, 60s, 120s…).
 * "Forgot PIN" can only wipe the data: without the PIN it cannot be decrypted.
 */
import { t } from './i18n.js';
import { unlock, wipeAll } from './memory.js';

const FAILS = 'hamdast.pinFails';
const UNTIL = 'hamdast.pinLockUntil';
const root = () => document.getElementById('lock');

function pad({ title, subtitle = '', cancel = false, forgot = false, onPin }) {
  return new Promise((resolve) => {
    const el = root();
    let digits = '';
    let busy = false;

    el.innerHTML = `
      <div class="lock-card" role="dialog" aria-modal="true" aria-labelledby="lock-title">
        <img src="icons/icon.svg" alt="" width="64" height="64" class="lock-logo">
        <h1 id="lock-title" class="lock-title">${title}</h1>
        <p class="lock-sub" aria-live="polite">${subtitle}</p>
        <div class="pin-dots" aria-hidden="true">${'<span></span>'.repeat(4)}</div>
        <div class="keypad" dir="ltr">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="key" data-k="${n}">${n}</button>`).join('')}
          <button class="key ghost" data-act="${cancel ? 'cancel' : forgot ? 'forgot' : ''}">${cancel ? t('cancel') : forgot ? t('pinForgot') : ''}</button>
          <button class="key" data-k="0">0</button>
          <button class="key ghost" data-act="back" aria-label="${t('back')}">⌫</button>
        </div>
      </div>`;
    el.hidden = false;
    const sub = el.querySelector('.lock-sub');
    const dots = [...el.querySelectorAll('.pin-dots span')];
    const paint = () => dots.forEach((d, i) => d.classList.toggle('on', i < digits.length));

    const press = async (k) => {
      if (busy) return;
      if (k === 'back') { digits = digits.slice(0, -1); paint(); return; }
      if (digits.length >= 4) return;
      digits += k;
      paint();
      if (digits.length < 4) return;
      busy = true;
      const result = await onPin(digits);
      if (result === true || typeof result === 'object') {
        el.hidden = true;
        el.innerHTML = '';
        document.removeEventListener('keydown', onKey);
        resolve(result === true ? digits : result.value);
        return;
      }
      // result is an error message
      el.querySelector('.pin-dots').classList.add('shake');
      sub.textContent = result;
      setTimeout(() => { el.querySelector('.pin-dots')?.classList.remove('shake'); digits = ''; paint(); busy = false; }, 450);
    };

    el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => press(b.dataset.k)));
    el.querySelector('[data-act="back"]').onclick = () => press('back');
    el.querySelector('[data-act="cancel"]')?.addEventListener('click', () => {
      el.hidden = true; el.innerHTML = ''; document.removeEventListener('keydown', onKey); resolve(null);
    });
    el.querySelector('[data-act="forgot"]')?.addEventListener('click', async () => {
      if (!confirm(t('pinForgotConfirm'))) return;
      await wipeAll();
      location.reload();
    });
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
    };
    document.addEventListener('keydown', onKey);
  });
}

function waitSeconds() {
  return Math.max(0, Math.ceil((Number(localStorage.getItem(UNTIL) || 0) - Date.now()) / 1000));
}

/** Launch gate: resolves once the right PIN was entered. */
export function requireUnlock() {
  return pad({
    title: t('pinEnter'),
    subtitle: waitSeconds() ? t('pinWait').replace('{s}', waitSeconds()) : '',
    forgot: true,
    onPin: async (pin) => {
      const wait = waitSeconds();
      if (wait) return t('pinWait').replace('{s}', wait);
      if (await unlock(pin)) {
        localStorage.removeItem(FAILS);
        localStorage.removeItem(UNTIL);
        return true;
      }
      const fails = Number(localStorage.getItem(FAILS) || 0) + 1;
      localStorage.setItem(FAILS, fails);
      if (fails >= 5) {
        const secs = 30 * 2 ** (fails - 5);
        localStorage.setItem(UNTIL, Date.now() + secs * 1000);
        return t('pinWait').replace('{s}', secs);
      }
      return t('pinWrong');
    },
  });
}

/** Ask for the current PIN (used before change/remove). Resolves true/false. */
export async function verifyPin() {
  const pin = await pad({
    title: t('pinCurrent'),
    cancel: true,
    onPin: async (p) => ((await unlock(p)) ? true : t('pinWrong')),
  });
  return !!pin;
}

/** Choose a new PIN (entered twice). Resolves with the PIN or null. */
export async function choosePin() {
  const first = await pad({ title: t('pinNew'), subtitle: t('pinNewSub'), cancel: true, onPin: async () => true });
  if (!first) return null;
  return pad({
    title: t('pinConfirm'),
    cancel: true,
    onPin: async (p) => (p === first ? true : t('pinMismatch')),
  });
}
