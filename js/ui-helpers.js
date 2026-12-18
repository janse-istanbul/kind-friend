/** Small, dependency-free UI helpers shared by the app modules. */
import { langInfo } from './config.js';
import { uiLang } from './i18n.js';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Set page direction from the UI language (Persian UI is RTL). */
export function applyDirection(langCode) {
  const ui = uiLang();
  document.documentElement.lang = ui;
  document.documentElement.dir = ui === 'fa' ? 'rtl' : langInfo(langCode).dir === 'rtl' ? 'rtl' : 'ltr';
}

/**
 * Tiny, safe Markdown renderer for chat bubbles: escapes everything first,
 * then allows headings, bold, italics, bullet/numbered lists and [BLANK] markers.
 */
export function renderMarkdown(src) {
  const lines = esc(src).split('\n');
  let html = '';
  let list = null;
  const inline = (s) =>
    s
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,!?:]|$)/g, '$1<em>$2</em>')
      .replace(/\[BLANK\]/gi, '<span class="blank">[BLANK]</span>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      // [label](https://…) and bare https:// links open in a new tab
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/(^|[\s(:])(https?:\/\/[^\s<)]+[^\s<).,!?:;])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer" dir="ltr">$2</a>');
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^\s*#{1,4}\s+(.*)$/))) { closeList(); html += `<h4>${inline(m[1])}</h4>`; }
    else if ((m = line.match(/^\s*[-•*]\s+(.*)$/))) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if (!line.trim()) { closeList(); }
    else { closeList(); html += `<p>${inline(line)}</p>`; }
  }
  closeList();
  return html;
}

let toastTimer;
/** A toast with one action button (e.g. "Undo"). */
export function toastAction(msg, label, onAction, ms = 6000) {
  toast(msg, ms);
  const el = document.getElementById('toast');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-action';
  btn.textContent = label;
  btn.onclick = () => { onAction(); el.classList.remove('show'); setTimeout(() => (el.hidden = true), 250); };
  el.append(' ', btn);
  el.classList.add('has-action');
}

export function toast(msg, ms = 2600) {
  const el = document.getElementById('toast');
  el.classList.remove('has-action');
  el.textContent = msg;
  el.hidden = false;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => (el.hidden = true), 250); }, ms);
}

/**
 * Downscale a photo to ≤1600px JPEG so it uploads fast on mobile data
 * while keeping small print on letters readable.
 */
export async function compressImage(file, maxSide = 1600, quality = 0.85) {
  const bitmap = await createImageBitmap(file).catch(async () => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    return img;
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { mime: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl };
}
