/**
 * Feelings canvas (بوم احساسات) — a calm drawing & handwriting pad.
 *  - Finger, mouse or stylus (uses pen pressure when available)
 *  - Pastel pink / blue brushes, ink, eraser, size, undo, clear
 *  - "Send to Hamdast" hands the drawing to the chat as an image
 * Nothing is saved unless the user sends or downloads it.
 */
import { t } from './i18n.js';
import { esc } from './ui-helpers.js';

const COLORS = ['#F472B6', '#F9A8D4', '#38BDF8', '#7DD3FC', '#A78BFA', '#FCD34D', '#1E293B'];
const PAPER = '#FFFDFE';

export function openCanvas({ onSend }) {
  const el = document.getElementById('canvas');
  el.innerHTML = `
    <div class="canvas-head">
      <h2>🎨 ${esc(t('canvas'))}</h2>
      <button class="icon-btn" data-close aria-label="${esc(t('close'))}">✕</button>
    </div>
    <p class="canvas-hint">${esc(t('canvasHint'))}</p>
    <div class="canvas-wrap"><canvas aria-label="${esc(t('canvas'))}"></canvas></div>
    <div class="canvas-tools">
      ${COLORS.map((c, i) => `<button class="swatch ${i === 0 ? 'selected' : ''}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}
      <button class="tool" data-tool="eraser">🧽 ${esc(t('canvasEraser'))}</button>
      <input class="size-range" type="range" min="2" max="36" value="7" aria-label="size">
      <button class="tool" data-act="undo" aria-label="${esc(t('canvasUndo'))}">↶</button>
      <button class="tool" data-act="clear" aria-label="${esc(t('canvasClear'))}">🗑️</button>
    </div>
    <div class="canvas-actions">
      <button class="btn ghost" data-act="save">⬇️ ${esc(t('canvasSave'))}</button>
      <button class="btn primary" data-act="send">💗 ${esc(t('canvasSend'))}</button>
    </div>`;
  el.hidden = false;

  const canvas = el.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const sizeInput = el.querySelector('.size-range');
  let color = COLORS[0];
  let erasing = false;
  let drawing = false;
  let last = null;
  let dirty = false;
  const history = [];
  let ready = false;

  function fit() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const prev = ready ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
    ready = true;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, rect.width, rect.height);
    if (prev) ctx.putImageData(prev, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.6 };
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    history.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (history.length > 25) history.shift();
    drawing = true;
    last = pos(e);
    // a single tap leaves a dot
    ctx.beginPath();
    ctx.fillStyle = erasing ? PAPER : color;
    ctx.arc(last.x, last.y, (sizeInput.value * (erasing ? 2.2 : last.p * 1.4)) / 2, 0, Math.PI * 2);
    ctx.fill();
    dirty = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const points = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of points) {
      const p = pos(ev);
      const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
      ctx.strokeStyle = erasing ? PAPER : color;
      ctx.lineWidth = sizeInput.value * (erasing ? 2.2 : p.p * 1.4);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last = p;
    }
  });
  const end = () => { drawing = false; last = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  el.querySelectorAll('[data-color]').forEach((b) => (b.onclick = () => {
    color = b.dataset.color;
    erasing = false;
    el.querySelectorAll('.swatch, .tool').forEach((x) => x.classList.toggle('selected', x === b));
  }));
  el.querySelector('[data-tool="eraser"]').onclick = (e) => {
    erasing = true;
    el.querySelectorAll('.swatch, .tool').forEach((x) => x.classList.toggle('selected', x === e.currentTarget));
  };
  el.querySelector('[data-act="undo"]').onclick = () => { const img = history.pop(); if (img) ctx.putImageData(img, 0, 0); };
  el.querySelector('[data-act="clear"]').onclick = () => {
    history.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const r = canvas.getBoundingClientRect();
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, r.width, r.height);
    dirty = false;
  };
  el.querySelector('[data-act="save"]').onclick = () => {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `hamdast-canvas-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
    a.click();
  };
  el.querySelector('[data-act="send"]').onclick = () => {
    if (!dirty) return;
    canvas.toBlob((blob) => { close(); onSend(blob); }, 'image/png');
  };
  const close = () => {
    el.hidden = true;
    el.innerHTML = '';
    removeEventListener('resize', fit);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  el.querySelector('[data-close]').onclick = close;
  document.addEventListener('keydown', onKey);
  addEventListener('resize', fit);
  requestAnimationFrame(fit);
}
