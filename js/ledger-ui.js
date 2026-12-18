/**
 * Smart Ledger — the drawer (dashboard + manual entries) and the "Save to ledger?" card
 * that appears in the chat after Yaren reads a bill, receipt or transaction.
 */
import * as L from './ledger.js';
import { t, uiLang } from './i18n.js';
import { esc, toast, toastAction } from './ui-helpers.js';

const LOCALE = { fa: 'fa-IR', tr: 'tr-TR', en: 'en-US' };
const loc = () => LOCALE[uiLang()] || 'en-US';
const money = (n, c) => L.fmtMoney(n, c, loc());
const fmtDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(loc(), { day: 'numeric', month: 'short' }); } catch { return d; } };
const monthLabel = (ym) => { try { return new Date(ym + '-15T12:00:00').toLocaleDateString(loc(), { month: 'long', year: 'numeric' }); } catch { return ym; } };
const catLabel = (c) => `${L.CATEGORY_ICON[c] || '•'} ${t('cat_' + c)}`;
const kindLabel = (k) => t('kind_' + k);

function dueLabel(e) {
  const d = L.daysUntil(e.due || e.date);
  if (d < 0) return { text: t('ledgerOverdue').replace('{n}', String(-d)), cls: 'overdue' };
  if (d === 0) return { text: t('ledgerDueToday'), cls: 'soon' };
  return { text: t('ledgerDueIn').replace('{n}', String(d)), cls: d <= 7 ? 'soon' : '' };
}

let viewMonth = '';
let editing = null; // null | 'new' | entry id | { prefill, onSaved }

/**
 * Render the ledger drawer.
 * opts: { close(), scan(source: 'camera'|'gallery'), ask(text), prefill?: {entry, onSaved} }
 */
export function renderLedgerDrawer(el, opts) {
  if (!viewMonth) viewMonth = L.today().slice(0, 7);
  if (opts.prefill) { editing = { prefill: opts.prefill.entry, onSaved: opts.prefill.onSaved }; opts = { ...opts, prefill: null }; }
  const rerender = () => renderLedgerDrawer(el, opts);
  const totals = L.monthTotals(viewMonth);
  const currencies = Object.keys(totals);
  const up = L.upcoming(90);
  const monthEntries = L.ledger.entries
    .filter((e) => e.kind !== 'bill' && e.date.slice(0, 7) === viewMonth)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const tiles = currencies.length
    ? currencies.map((c) => {
      const x = totals[c];
      return `<div class="ledger-tiles" data-cur="${esc(c)}">
        <div class="tile in"><small>${esc(t('ledgerIncome'))}</small><strong dir="ltr">${esc(money(x.income, c))}</strong></div>
        <div class="tile out"><small>${esc(t('ledgerExpenses'))}</small><strong dir="ltr">${esc(money(x.expense, c))}</strong></div>
        <div class="tile net ${x.net < 0 ? 'neg' : ''}"><small>${esc(t('ledgerNet'))}</small><strong dir="ltr">${esc(money(x.net, c))}</strong></div>
      </div>`;
    }).join('')
    : `<p class="muted small ledger-empty">${esc(t('ledgerEmptyMonth'))}</p>`;

  const cats = currencies.map((c) => {
    const by = Object.entries(totals[c].byCategory).sort((a, b) => b[1] - a[1]);
    if (!by.length) return '';
    const max = by[0][1] || 1;
    return `<div class="cat-bars">${by.map(([k, v]) => `
      <div class="cat-row"><span class="cat-name">${esc(catLabel(k))}</span>
        <span class="cat-bar"><i style="width:${Math.max(4, Math.round((v / max) * 100))}%"></i></span>
        <span class="cat-amt" dir="ltr">${esc(money(v, c))}</span></div>`).join('')}</div>`;
  }).join('');

  const row = (e, isBill) => {
    const due = isBill ? dueLabel(e) : null;
    const sign = e.kind === 'income' ? '+' : '−';
    return `<li class="entry ${e.kind}" data-id="${esc(e.id)}">
      <span class="entry-icon" aria-hidden="true">${L.CATEGORY_ICON[e.category] || '•'}</span>
      <span class="entry-main"><span class="entry-title" dir="auto">${esc(e.title || t('cat_' + e.category))}</span>
        <small>${isBill ? `<b class="due ${due.cls}">${esc(due.text)}</b> · ${esc(fmtDate(e.due || e.date))}` : `${esc(fmtDate(e.date))} · ${esc(t('cat_' + e.category))}`}</small></span>
      <span class="entry-amt" dir="ltr">${isBill ? '' : sign}${esc(money(e.amount, e.currency))}</span>
      <span class="entry-actions">
        ${isBill ? `<button class="mini ok" type="button" data-paid="${esc(e.id)}">✓ ${esc(t('ledgerPaid'))}</button>` : ''}
        <button class="mini" type="button" data-edit="${esc(e.id)}" aria-label="${esc(t('ledgerEdit'))}">✎</button>
        <button class="mini danger" type="button" data-del="${esc(e.id)}" aria-label="${esc(t('del'))}">🗑</button>
      </span></li>`;
  };

  el.innerHTML = `
    <div class="drawer-head"><h2>📊 ${esc(t('ledgerTitle'))}</h2><button class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button></div>
    <p class="muted small">🔐 ${esc(t('ledgerPrivacy'))}</p>
    <div class="ledger-actions">
      <button class="btn primary" type="button" data-add>＋ ${esc(t('ledgerAdd'))}</button>
      <button class="btn" type="button" data-scan="camera">📷 ${esc(t('ledgerScan'))}</button>
      <button class="btn ghost" type="button" data-scan="gallery">🖼️ ${esc(t('gallery'))}</button>
    </div>
    <div id="ledger-form-slot"></div>
    <section class="ledger-sec">
      <h3>⏰ ${esc(t('ledgerUpcoming'))}</h3>
      ${up.length ? `<ul class="entries">${up.map((e) => row(e, true)).join('')}</ul>` : `<p class="muted small">${esc(t('ledgerNoBills'))}</p>`}
    </section>
    <section class="ledger-sec">
      <div class="month-nav">
        <button class="icon-btn small" type="button" data-month="-1" aria-label="${esc(t('ledgerPrevMonth'))}">‹</button>
        <h3 class="month-name">${esc(monthLabel(viewMonth))}</h3>
        <button class="icon-btn small" type="button" data-month="1" aria-label="${esc(t('ledgerNextMonth'))}">›</button>
      </div>
      ${tiles}
      ${cats ? `<h4 class="muted small">${esc(t('ledgerByCategory'))}</h4>${cats}` : ''}
      ${monthEntries.length ? `<ul class="entries">${monthEntries.map((e) => row(e, false)).join('')}</ul>` : ''}
    </section>
    <button class="btn ghost ledger-ask" type="button" data-ask>💬 ${esc(t('ledgerAsk'))}</button>`;

  el.querySelector('[data-close]').onclick = () => { editing = null; opts.close(); };
  el.querySelector('[data-add]').onclick = () => { editing = 'new'; rerender(); };
  el.querySelectorAll('[data-scan]').forEach((b) => (b.onclick = () => opts.scan(b.dataset.scan)));
  el.querySelector('[data-ask]').onclick = () => opts.ask(t('ledgerAskQ'));
  el.querySelectorAll('[data-month]').forEach((b) => (b.onclick = () => {
    const d = new Date(viewMonth + '-15T12:00:00');
    d.setMonth(d.getMonth() + Number(b.dataset.month));
    viewMonth = d.toISOString().slice(0, 7);
    rerender();
  }));
  el.querySelectorAll('[data-paid]').forEach((b) => (b.onclick = async () => {
    await L.markPaid(b.dataset.paid);
    toast(t('ledgerMarkedPaid'));
    rerender();
  }));
  el.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => { editing = b.dataset.edit; rerender(); }));
  el.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
    const gone = L.ledger.entries.find((e) => e.id === b.dataset.del);
    await L.remove(b.dataset.del);
    rerender();
    toastAction(t('ledgerDeleted'), t('undo'), async () => { L.ledger.entries.push(gone); await L.save(); rerender(); }, 6000);
  }));

  if (editing) {
    const slot = el.querySelector('#ledger-form-slot');
    const current = typeof editing === 'string' && editing !== 'new' ? L.ledger.entries.find((e) => e.id === editing) : null;
    const pre = current || (typeof editing === 'object' ? editing.prefill : null) || { kind: 'expense', category: 'daily', currency: L.defaultCurrency(), date: L.today() };
    slot.innerHTML = formHtml(pre, !!current);
    const form = slot.querySelector('form');
    const syncDue = () => (form.querySelector('.due-field').hidden = form.kind.value !== 'bill');
    form.kind.addEventListener('change', syncDue);
    syncDue();
    form.querySelector('[data-cancel]').onclick = () => { editing = null; rerender(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      if (data.kind !== 'bill') data.due = data.due || '';
      let saved;
      if (current) saved = await L.update(current.id, data);
      else saved = await L.add(data, typeof editing === 'object' ? 'scan' : 'manual');
      if (!saved) { toast(t('ledgerBadAmount')); form.amount.focus(); return; }
      if (typeof editing === 'object') editing.onSaved?.(saved);
      editing = null;
      if (saved.kind !== 'bill') viewMonth = saved.date.slice(0, 7);
      toast(t('ledgerSaved'));
      rerender();
    };
    slot.scrollIntoView?.({ block: 'nearest' });
    form.amount.focus({ preventScroll: true });
  }
}

function formHtml(e, isEdit) {
  const opt = (list, cur, label) => list.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(label(v))}</option>`).join('');
  const currencies = [...new Set([e.currency, L.defaultCurrency(), 'TRY', 'IRR', 'EUR', 'USD', 'GBP', 'AED', 'AFN'].filter(Boolean))];
  return `<form class="ledger-form glass-panel stack" autocomplete="off">
    <div class="row2">
      <label class="field"><span>${esc(t('ledgerKind'))}</span><select name="kind">${opt(L.KINDS, e.kind, kindLabel)}</select></label>
      <label class="field"><span>${esc(t('ledgerCategory'))}</span><select name="category">${opt(L.CATEGORIES, e.category, catLabel)}</select></label>
    </div>
    <label class="field"><span>${esc(t('ledgerTitleField'))}</span><input name="title" dir="auto" maxlength="80" value="${esc(e.title || '')}" placeholder="${esc(t('ledgerTitlePh'))}"></label>
    <div class="row2">
      <label class="field"><span>${esc(t('ledgerAmount'))}</span><input name="amount" inputmode="decimal" dir="ltr" required value="${e.amount ?? ''}"></label>
      <label class="field"><span>${esc(t('ledgerCurrency'))}</span><select name="currency">${currencies.map((c) => `<option ${c === e.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    </div>
    <div class="row2">
      <label class="field"><span>${esc(t('ledgerDate'))}</span><input name="date" type="date" value="${esc(e.date || L.today())}"></label>
      <label class="field due-field"><span>${esc(t('ledgerDue'))}</span><input name="due" type="date" value="${esc(e.due || '')}"></label>
    </div>
    <div class="btn-row"><button class="btn primary" type="submit">${esc(t(isEdit ? 'save' : 'ledgerSave'))}</button>
      <button class="btn ghost" type="button" data-cancel>${esc(t('cancel'))}</button></div>
  </form>`;
}

/**
 * The confirmation card under a reply that detected bills / receipts / transactions.
 * msg.ledger = [{ ...entry, status: 'pending'|'saved'|'dismissed' }]
 * opts: { persist(), edit(item, onSaved), openLedger() }
 */
export function ledgerCardEl(msg, opts) {
  const box = document.createElement('div');
  box.className = 'ledger-card';
  const draw = () => {
    box.innerHTML = msg.ledger.map((item, i) => {
      const what = `${L.CATEGORY_ICON[item.category] || '🧾'} <b dir="auto">${esc(item.title || t('cat_' + item.category))}</b> — <span dir="ltr">${esc(money(item.amount, item.currency))}</span>`;
      const when = item.kind === 'bill' && item.due ? ` · ${esc(t('ledgerDueShort'))} ${esc(fmtDate(item.due))}` : ` · ${esc(fmtDate(item.date))}`;
      const head = `<div class="lc-line"><small class="lc-kind">${esc(t('ledgerDetected'))} · ${esc(kindLabel(item.kind))}</small><div>${what}${when}</div></div>`;
      if (item.status === 'saved') return `<div class="lc-item saved">${head}<div class="lc-done">✓ ${esc(t('ledgerSavedTo'))} <button class="link" type="button" data-open>${esc(t('ledgerOpen'))}</button></div></div>`;
      if (item.status === 'dismissed') return '';
      return `<div class="lc-item">${head}<p class="lc-q">${esc(t('ledgerSaveQ'))}</p>
        <div class="btn-row"><button class="btn primary small" type="button" data-save="${i}">💾 ${esc(t('ledgerSave'))}</button>
        <button class="btn small" type="button" data-edit="${i}">✎ ${esc(t('ledgerEdit'))}</button>
        <button class="btn ghost small" type="button" data-skip="${i}">${esc(t('ledgerNotNow'))}</button></div></div>`;
    }).join('');
    box.hidden = !box.innerHTML.trim();
    box.querySelectorAll('[data-save]').forEach((b) => (b.onclick = async () => {
      const item = msg.ledger[b.dataset.save];
      const saved = await L.add(item, 'scan');
      if (!saved) { toast(t('ledgerBadAmount')); return; }
      item.status = 'saved'; item.savedId = saved.id;
      await opts.persist();
      toast(t('ledgerSaved'));
      draw();
    }));
    box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => {
      const item = msg.ledger[b.dataset.edit];
      opts.edit(item, async (saved) => { item.status = 'saved'; item.savedId = saved.id; await opts.persist(); draw(); });
    }));
    box.querySelectorAll('[data-skip]').forEach((b) => (b.onclick = async () => { msg.ledger[b.dataset.skip].status = 'dismissed'; await opts.persist(); draw(); }));
    box.querySelectorAll('[data-open]').forEach((b) => (b.onclick = opts.openLedger));
  };
  draw();
  return box;
}
