/**
 * Private Ledger — Yaren's on-device accounting.
 *
 * Every entry lives only in the encrypted Vault (IndexedDB + AES-GCM, plus the
 * optional PIN layer). Nothing is stored on a server. Google AI only sees:
 *   - a bill/receipt photo when the user scans it, and
 *   - a compact summary (buildLedgerContext) when the user asks about money.
 *
 * Entry: { id, kind: 'expense'|'income'|'bill', category, title, amount, currency,
 *          date: 'YYYY-MM-DD', due: 'YYYY-MM-DD'|'', note, source: 'scan'|'manual'|'chat', createdAt }
 * A 'bill' is an upcoming bill or installment; marking it paid turns it into an expense.
 */
import * as vault from './vault.js';
import { state } from './memory.js';

export const KINDS = ['expense', 'income', 'bill'];
export const CATEGORIES = ['utilities', 'housing', 'installments', 'business', 'daily', 'health', 'transport', 'education', 'salary', 'other'];
export const CATEGORY_ICON = {
  utilities: '💡', housing: '🏠', installments: '🔁', business: '🏢', daily: '🛒',
  health: '🩺', transport: '🚌', education: '🎓', salary: '💼', other: '•',
};

export const ledger = { entries: [] };

export async function init() {
  const saved = await vault.load('ledger', []);
  ledger.entries = Array.isArray(saved) ? saved.filter(valid) : [];
  return ledger;
}

export const save = () => vault.save('ledger', ledger.entries);

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const iso = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
export const today = () => iso();
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

function valid(e) {
  return e && KINDS.includes(e.kind) && Number.isFinite(e.amount) && e.amount >= 0 && typeof e.currency === 'string';
}

/** Best default currency for this person (from their country), else the one they use most. */
export function defaultCurrency() {
  const used = mostUsedCurrency();
  if (used) return used;
  const c = String(state.profile.country || '').toLowerCase();
  if (/turk|türk|ترکیه/.test(c)) return 'TRY';
  if (/iran|ایران|i̇ran/.test(c)) return 'IRR';
  if (/afghan|افغان/.test(c)) return 'AFN';
  if (/germany|deutsch|almanya|france|spain|ital|nether|austria|belg|greece|europe|آلمان|فرانسه/.test(c)) return 'EUR';
  if (/united kingdom|england|uk\b|britain|ingiltere|انگلیس/.test(c)) return 'GBP';
  if (/emirates|uae|dubai|امارات/.test(c)) return 'AED';
  return state.profile.language === 'tr' ? 'TRY' : 'USD';
}
function mostUsedCurrency() {
  const n = {};
  ledger.entries.forEach((e) => (n[e.currency] = (n[e.currency] || 0) + 1));
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

/** Clean up an entry coming from the AI or a form. Returns null if it is unusable. */
export function normalise(raw = {}, source = 'manual') {
  const kind = KINDS.includes(String(raw.kind || raw.type || '').toLowerCase()) ? String(raw.kind || raw.type).toLowerCase()
    : /income|gelir|درآمد/i.test(raw.type || '') ? 'income' : /bill|install|fatura|taksit|قبض|قسط/i.test(raw.type || '') ? 'bill' : 'expense';
  const amount = typeof raw.amount === 'number' ? raw.amount : Number(String(raw.amount ?? '').replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e13) return null;
  const currency = /^[A-Za-z]{3}$/.test(String(raw.currency || '')) ? String(raw.currency).toUpperCase() : defaultCurrency();
  const category = CATEGORIES.includes(String(raw.category || '').toLowerCase()) ? String(raw.category).toLowerCase() : kind === 'income' ? 'salary' : 'other';
  return {
    id: raw.id || uid(),
    kind,
    category,
    title: String(raw.title || raw.vendor || '').trim().slice(0, 80),
    amount: Math.round(amount * 100) / 100,
    currency,
    date: isDate(raw.date) ? raw.date : today(),
    due: isDate(raw.due) ? raw.due : '',
    note: String(raw.note || '').trim().slice(0, 200),
    source,
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

export async function add(raw, source) {
  const e = normalise(raw, source);
  if (!e) return null;
  ledger.entries.push(e);
  await save();
  return e;
}

export async function update(id, raw) {
  const i = ledger.entries.findIndex((e) => e.id === id);
  if (i < 0) return null;
  const e = normalise({ ...ledger.entries[i], ...raw, id }, ledger.entries[i].source);
  if (!e) return null;
  ledger.entries[i] = e;
  await save();
  return e;
}

export async function remove(id) {
  ledger.entries = ledger.entries.filter((e) => e.id !== id);
  await save();
}

/** Mark an upcoming bill / installment as paid: it becomes an expense dated today. */
export async function markPaid(id) {
  return update(id, { kind: 'expense', date: today() });
}

export async function clear() {
  ledger.entries = [];
  await save();
}

/* ---------------- Summaries ---------------- */

const month = (d = new Date()) => iso(d).slice(0, 7);

/** Totals for one month ('YYYY-MM'), per currency: { TRY: { income, expense, net, byCategory } }. */
export function monthTotals(ym = month()) {
  const out = {};
  for (const e of ledger.entries) {
    if (e.kind === 'bill' || e.date.slice(0, 7) !== ym) continue;
    const c = (out[e.currency] ||= { income: 0, expense: 0, net: 0, byCategory: {} });
    if (e.kind === 'income') c.income += e.amount;
    else { c.expense += e.amount; c.byCategory[e.category] = (c.byCategory[e.category] || 0) + e.amount; }
    c.net = c.income - c.expense;
  }
  return out;
}

/** Unpaid bills and installments, soonest first. `days` limits how far ahead (overdue ones always count). */
export function upcoming(days = 60) {
  const limit = Date.now() + days * 864e5;
  return ledger.entries
    .filter((e) => e.kind === 'bill')
    .map((e) => ({ ...e, dueAt: Date.parse(e.due || e.date) }))
    .filter((e) => e.dueAt <= limit)
    .sort((a, b) => a.dueAt - b.dueAt);
}

export const daysUntil = (dateStr) => Math.round((Date.parse(dateStr) - Date.parse(today())) / 864e5);

export function fmtMoney(amount, currency, locale) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
  } catch {
    return `${Math.round(amount * 100) / 100} ${currency}`;
  }
}

const MONEY_WORDS = new RegExp([
  // en
  '\\b(buy|buying|afford|budget|money|spend|spent|spending|save|saving|savings|bill|bills|rent|salary|income|expense|debt|loan|installment|instalment|mortgage|invest|investment|price|cost|pay|paying|paid|payment|bought|purchase|ledger|finances?|tax|cash ?flow|profit|revenue)\\b',
  // tr
  'alay[iı]m|almal[iı]|al[iı]r m[iı]y[iı]m|bütçe|butce|para|harca|tasarruf|birikim|fatura|kira|maaş|maas|gelir|gider|borç|borc|kredi|taksit|yatırım|yatirim|fiyat|ödeme|odeme|vergi|hesab|kâr|kar zarar|ciro',
  // fa
  'بخرم|بخرمش|خرید|بودجه|پول|خرج|هزینه|پس[‌ ]?انداز|قبض|اجاره|حقوق|درآمد|بدهی|وام|قسط|سرمایه|قیمت|پرداخت|مالیات|حساب|سود|فروش',
].join('|'), 'i');

/** Should the ledger summary go with this message? Only when the conversation is about money. */
export function isMoneyTalk(text) {
  return MONEY_WORDS.test(String(text || ''));
}

/**
 * Compact, privacy-minded summary for the AI: this month's totals, the top spending
 * categories and the next unpaid bills. No notes, no history beyond what is needed.
 */
export function buildLedgerContext() {
  if (!ledger.entries.length) return '';
  const ym = month();
  const lines = [`[PRIVATE_LEDGER] (the user's own on-device ledger; month ${ym}; amounts in the stated currency)`];
  const totals = monthTotals(ym);
  const cur = Object.keys(totals);
  if (!cur.length) lines.push('This month: no income or expenses recorded yet.');
  for (const c of cur) {
    const x = totals[c];
    const top = Object.entries(x.byCategory).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${round(v)}`).join(', ');
    lines.push(`This month ${c}: income ${round(x.income)}, expenses ${round(x.expense)}, net ${round(x.net)}${top ? ` (top: ${top})` : ''}`);
  }
  const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
  const last = monthTotals(month(prev));
  for (const c of Object.keys(last)) lines.push(`Last month ${c}: income ${round(last[c].income)}, expenses ${round(last[c].expense)}`);
  const up = upcoming(60).slice(0, 8);
  if (up.length) {
    lines.push('Upcoming unpaid bills / installments:');
    up.forEach((e) => {
      const d = daysUntil(e.due || e.date);
      lines.push(`- ${e.title || e.category}: ${round(e.amount)} ${e.currency}, due ${e.due || e.date} (${d < 0 ? `${-d} days OVERDUE` : `in ${d} days`}), ${e.category}`);
    });
    const sums = {};
    up.forEach((e) => (sums[e.currency] = (sums[e.currency] || 0) + e.amount));
    lines.push(`Total due in the next 60 days: ${Object.entries(sums).map(([c, v]) => `${round(v)} ${c}`).join(', ')}`);
  } else {
    lines.push('No unpaid bills or installments recorded.');
  }
  lines.push('[/PRIVATE_LEDGER]');
  return lines.join('\n');
}
const round = (n) => Math.round(n * 100) / 100;
