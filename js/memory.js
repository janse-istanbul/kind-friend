/**
 * Memory Engine — "پروفایل زندگی" (Life Profile) + conversation history.
 *
 * Holds the in-memory copy of the user's data, persists it through the
 * encrypted Vault, and builds the compressed [USER_LIFE_PROFILE] and
 * [CONVERSATION_HISTORY] blocks that are injected into every AI request.
 */
import * as vault from './vault.js';
import { DEFAULT_SETTINGS, langInfo } from './config.js';

const EMPTY_PROFILE = {
  onboarded: false,
  name: '',
  language: '',
  country: '',
  city: '',
  finance: '',       // 'crisis' | 'tight' | 'stable' | 'comfortable' | 'business' | 'wealthy'
  family: '',
  challenges: '',
  focus: '',         // answer to the last onboarding step
  vibe: '',          // 'casual' | 'gentle' | 'practical' — how close/casual Hamdast talks
  photo: '',         // the user's profile photo (small JPEG data URL, never sent to the AI)
  email: '',         // optional, only used to pre-fill the self-backup email
  notes: [],         // [{ id, text, at }] — facts learned in conversation
  createdAt: null,
};

export const state = {
  profile: structuredClone(EMPTY_PROFILE),
  history: [],       // [{ id, role: 'user'|'assistant', text, hasImage?, choices?, at }]
  settings: { ...DEFAULT_SETTINGS },
};

export async function init() {
  const [profile, history, settings] = await Promise.all([
    vault.load('profile'),
    vault.load('history', []),
    vault.load('settings'),
  ]);
  state.profile = { ...structuredClone(EMPTY_PROFILE), ...(profile || {}) };
  state.history = Array.isArray(history) ? history : [];
  state.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  return state;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const saveProfile = () => vault.save('profile', state.profile);
export const saveHistory = () => vault.save('history', state.history.slice(-300)); // cap on-device history
export const saveSettings = () => vault.save('settings', state.settings);

export function updateProfile(patch) {
  Object.assign(state.profile, patch);
  return saveProfile();
}

export function addNote(text) {
  const clean = String(text || '').trim().slice(0, 300);
  if (!clean) return null;
  const exists = state.profile.notes.some((n) => n.text.toLowerCase() === clean.toLowerCase());
  if (exists) return null;
  const note = { id: uid(), text: clean, at: new Date().toISOString() };
  state.profile.notes.push(note);
  state.profile.notes = state.profile.notes.slice(-60);
  saveProfile();
  return note;
}

export function removeNote(id) {
  state.profile.notes = state.profile.notes.filter((n) => n.id !== id);
  return saveProfile();
}

export function addMessage(msg) {
  const full = { id: uid(), at: new Date().toISOString(), ...msg };
  state.history.push(full);
  saveHistory();
  return full;
}

export function clearHistory() {
  state.history = [];
  return saveHistory();
}

export async function wipeAll() {
  await vault.wipe();
  state.profile = structuredClone(EMPTY_PROFILE);
  state.history = [];
  state.settings = { ...DEFAULT_SETTINGS };
}

const VIBE_LABEL = {
  casual: 'casual — warm, playful best friend; texting style, light slang when the mood is good',
  gentle: 'gentle — calm, soft, reassuring advisor',
  practical: 'practical — brief, clear, straight to the steps',
};

const FINANCE_LABEL = {
  crisis: 'SURVIVAL/CRISIS MODE — only zero-cost paths',
  tight: 'TIGHT BUDGET — prefer free or very low-cost options',
  stable: 'Stable — everyday life is covered',
  comfortable: 'COMFORTABLE — has savings; wants smart planning, not survival tips',
  business: 'BUSINESS OWNER / SELF-EMPLOYED — think cash flow, contracts, tax, staff, growth',
  wealthy: 'HIGH NET WORTH — think asset protection, tax efficiency, contracts, estate and family wealth',
};

/** Compressed profile summary injected behind the scenes into every request. */
export function buildProfileContext() {
  const p = state.profile;
  const lang = p.language ? `${langInfo(p.language).label} (${p.language})` : 'unknown — mirror the user';
  const lines = [
    '[USER_LIFE_PROFILE]',
    p.name && `Name: ${p.name}`,
    `Native language: ${lang}`,
    `Location: ${[p.city, p.country].filter(Boolean).join(', ') || 'unknown — ask gently when relevant'}`,
    `Financial status: ${FINANCE_LABEL[p.finance] || 'unknown'}`,
    `[VIBE]: ${VIBE_LABEL[p.vibe] || 'not chosen — be warm and gentle'}`,
    p.family && `Family / living situation: ${p.family}`,
    p.challenges && `Ongoing challenges: ${p.challenges}`,
    p.focus && p.focus !== p.challenges && `What weighed on them at onboarding: ${p.focus}`,
    p.notes.length && `Remembered facts:\n${p.notes.slice(-30).map((n) => `- ${n.text} (noted ${n.at.slice(0, 10)})`).join('\n')}`,
    `Today's date: ${new Date().toISOString().slice(0, 10)}`,
    '[/USER_LIFE_PROFILE]',
  ];
  return lines.filter(Boolean).join('\n');
}

/**
 * Recent turns as provider-neutral messages. Images are never re-sent from
 * history (only the new message carries an image) to keep requests small.
 */
export function recentTurns() {
  const n = state.settings.historyTurns || 20;
  return state.history
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .filter((m) => !m.local) // skip local-only UI messages (e.g. openers, errors)
    .slice(-n)
    .map((m) => {
      // Legacy v2 messages may hold prompt placeholders; fill them back in as plain text.
      const text = (m.text || '').replace(/@@PROMPT(\d+)@@/g, (_, i) => m.prompts?.[i] ?? '');
      return { role: m.role, text: m.hasImage ? `[Shared a document photo] ${text}` : text };
    });
}

/* ---------------- PIN lock (delegates to the vault) ---------------- */
const RECORDS = ['profile', 'history', 'settings', 'ledger'];
export const hasPin = () => vault.hasPin();
export const unlock = (pin) => vault.unlock(pin);
/** Set or change the PIN; pass null to remove it. Data is re-encrypted in place. */
export const setPin = (pin) => vault.setPin(pin, RECORDS);

/* ---------------- Encrypted backup (for moving to a new phone) ----------------
 * The backup is a small JSON file whose payload is AES-GCM encrypted with a key
 * derived from a passphrase the user chooses (PBKDF2-SHA256, 600k rounds).
 * It can be emailed to yourself or kept in cloud storage: without the
 * passphrase it is unreadable. API keys are never included.
 */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function passKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function exportEncryptedBackup(pass) {
  const { claudeKey, geminiKey, ...settings } = state.settings; // eslint-disable-line no-unused-vars
  const ledger = await vault.load('ledger', []); // the private ledger travels with the backup, encrypted
  const payload = JSON.stringify({ profile: state.profile, history: state.history, settings, ledger });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await passKey(pass, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(payload));
  const file = { app: 'hamdast', format: 1, createdAt: new Date().toISOString(), kdf: 'PBKDF2-SHA256-600000', salt: b64(salt), iv: b64(iv), data: b64(data) };
  return new Blob([JSON.stringify(file)], { type: 'application/json' });
}

/** Restore from a backup file. Throws 'wrong-pass' or 'bad-file'. */
export async function importEncryptedBackup(text, pass) {
  let file;
  try { file = JSON.parse(text); } catch { throw new Error('bad-file'); }
  if (file.app !== 'hamdast' || !file.data) throw new Error('bad-file');
  let plain;
  try {
    const key = await passKey(pass, unb64(file.salt));
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data));
  } catch { throw new Error('wrong-pass'); }
  const data = JSON.parse(new TextDecoder().decode(plain));
  const keep = { geminiKey: state.settings.geminiKey };
  state.profile = { ...structuredClone(EMPTY_PROFILE), ...data.profile, onboarded: true };
  state.history = Array.isArray(data.history) ? data.history : [];
  state.settings = { ...DEFAULT_SETTINGS, ...data.settings, ...keep };
  await Promise.all([saveProfile(), saveHistory(), saveSettings(), ...(Array.isArray(data.ledger) ? [vault.save('ledger', data.ledger)] : [])]);
}

/** Short, readable summary of the profile & notes, for the body of a self-email. */
export function readableSummary(labels) {
  const p = state.profile;
  const lines = [
    `${labels.title} — ${new Date().toLocaleDateString()}`,
    '',
    p.name && `${labels.name}: ${p.name}`,
    (p.city || p.country) && `${labels.location}: ${[p.city, p.country].filter(Boolean).join(', ')}`,
    p.family && `${labels.family}: ${p.family}`,
    p.challenges && `${labels.challenges}: ${p.challenges}`,
    '',
    p.notes.length && `${labels.notes}:`,
    ...p.notes.map((n) => `• ${n.text} (${n.at.slice(0, 10)})`),
  ];
  return lines.filter((l) => l !== false && l !== undefined && l !== null && l !== 0).join('\n');
}
