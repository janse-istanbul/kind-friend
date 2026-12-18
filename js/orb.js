/**
 * The Living Core — Yaren's fluid energy orb, drawn on a 2D canvas (no libraries, GPU-composited).
 *
 *   const orb = createOrb(canvas);
 *   orb.setState('idle' | 'listening' | 'thinking' | 'speaking');
 *   orb.setMood('neutral' | 'calm' | 'anxious' | 'sad' | 'bright' | 'angry');
 *   orb.setLevel(0..1)            // live loudness (mic or Yaren's voice)
 *   orb.attachAnalyser(analyser)  // or let a Web Audio analyser drive the level
 *
 * Idle: slow breathing. Listening: ripples with the voice. Thinking: golden-emerald waves
 * travelling outwards. Speaking: pulses with Yaren's voice. The aura colour follows the mood:
 * calm deep teal for anxiety or sadness, radiant emerald-gold for breakthroughs.
 * It pauses when the page is hidden and slows right down for "reduce motion".
 */

const MOODS = {
  neutral: { core: [110, 231, 183], aura: [52, 211, 153], accent: [245, 201, 139] },
  calm: { core: [94, 234, 212], aura: [20, 150, 150], accent: [125, 211, 252] },     // deep teal (anxiety)
  anxious: { core: [94, 234, 212], aura: [17, 132, 140], accent: [103, 232, 249] },
  sad: { core: [147, 197, 253], aura: [45, 120, 150], accent: [196, 181, 253] },
  bright: { core: [190, 242, 100], aura: [52, 211, 153], accent: [252, 211, 77] },  // emerald-gold (breakthrough)
  angry: { core: [253, 186, 116], aura: [180, 83, 9], accent: [251, 146, 60] },
};
export const MOOD_NAMES = Object.keys(MOODS);

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => c1.map((v, i) => lerp(v, c2[i], t));
const rgba = (c, a) => `rgba(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0}, ${a})`;

export function createOrb(canvas, { light = () => false } = {}) {
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state = 'idle';
  let mood = 'neutral';
  let colors = { ...MOODS.neutral };
  let target = MOODS.neutral;
  let level = 0;          // smoothed loudness
  let levelIn = 0;        // latest raw loudness
  let analyser = null;
  let buf = null;
  let raf = 0;
  let w = 0, h = 0, dpr = 1;
  let t0 = performance.now();
  const waves = [];       // thinking / speaking pulses
  const motes = Array.from({ length: 26 }, (_, i) => ({ a: (i / 26) * Math.PI * 2, r: 0.9 + Math.random() * 0.7, s: 0.12 + Math.random() * 0.25, z: Math.random() }));

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, r.width); h = Math.max(1, r.height);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(canvas);
  resize();

  let lastWave = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const t = (now - t0) / 1000 * (reduce ? 0.25 : 1);
    // colours glide to the target mood
    for (const k of ['core', 'aura', 'accent']) colors[k] = mix(colors[k], target[k], 0.03);
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      levelIn = Math.min(1, Math.sqrt(sum / buf.length) * 4);
    }
    level = lerp(level, levelIn, levelIn > level ? 0.35 : 0.08);
    if (!analyser) levelIn *= 0.92; // event-driven levels fade on their own

    if ((state === 'thinking' && now - lastWave > 900) || (state === 'speaking' && level > 0.25 && now - lastWave > 380)) {
      waves.push({ born: now, gold: state === 'thinking' });
      lastWave = now;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const R = Math.min(w, h) * 0.26;
    const breathe = 1 + Math.sin(t * 1.1) * (state === 'idle' ? 0.045 : 0.02);
    const voice = state === 'listening' || state === 'speaking' ? level : 0;
    const base = R * breathe * (1 + voice * 0.28);
    const isLight = light();
    ctx.globalCompositeOperation = isLight ? 'source-over' : 'lighter';

    // outer aura
    const aura = ctx.createRadialGradient(cx, cy, base * 0.3, cx, cy, base * 2.6);
    aura.addColorStop(0, rgba(colors.aura, isLight ? 0.22 : 0.32));
    aura.addColorStop(0.45, rgba(colors.aura, isLight ? 0.08 : 0.12));
    aura.addColorStop(1, rgba(colors.aura, 0));
    ctx.fillStyle = aura;
    ctx.beginPath(); ctx.arc(cx, cy, base * 2.6, 0, Math.PI * 2); ctx.fill();

    // travelling waves (thinking = golden-emerald, speaking = voice)
    for (let i = waves.length - 1; i >= 0; i--) {
      const age = (now - waves[i].born) / 2200;
      if (age >= 1) { waves.splice(i, 1); continue; }
      ctx.strokeStyle = rgba(waves[i].gold ? mix(colors.accent, colors.core, 0.3) : colors.core, (1 - age) * 0.55);
      ctx.lineWidth = 2 * (1 - age) + 0.5;
      ctx.beginPath(); ctx.arc(cx, cy, base * (1.05 + age * 1.5), 0, Math.PI * 2); ctx.stroke();
    }

    // fluid membranes: three wobbling layers
    const layers = [
      { c: colors.aura, a: 0.35, k: 1.18, f: 3, sp: 0.6 },
      { c: mix(colors.core, colors.accent, 0.35), a: 0.45, k: 1.05, f: 4, sp: -0.9 },
      { c: colors.core, a: 0.55, k: 0.92, f: 5, sp: 1.3 },
    ];
    for (const L of layers) {
      const amp = 0.05 + voice * 0.22 + (state === 'thinking' ? 0.05 : 0);
      ctx.beginPath();
      for (let s = 0; s <= 96; s++) {
        const a = (s / 96) * Math.PI * 2;
        const n = Math.sin(a * L.f + t * L.sp) * 0.6 + Math.sin(a * (L.f + 2) - t * L.sp * 1.7) * 0.4;
        const r = base * L.k * (1 + n * amp);
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        s ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(cx - base * 0.25, cy - base * 0.3, base * 0.05, cx, cy, base * L.k * 1.2);
      g.addColorStop(0, rgba([255, 255, 255], L.a * 0.6));
      g.addColorStop(0.35, rgba(L.c, L.a));
      g.addColorStop(1, rgba(L.c, 0));
      ctx.fillStyle = g;
      ctx.fill();
    }

    // bright heart
    const heart = ctx.createRadialGradient(cx, cy, 0, cx, cy, base * 0.55);
    heart.addColorStop(0, rgba([255, 255, 255], 0.9));
    heart.addColorStop(0.4, rgba(mix(colors.core, colors.accent, 0.25), 0.55));
    heart.addColorStop(1, rgba(colors.core, 0));
    ctx.fillStyle = heart;
    ctx.beginPath(); ctx.arc(cx, cy, base * 0.55, 0, Math.PI * 2); ctx.fill();

    // orbiting motes of light
    for (const m of motes) {
      const a = m.a + t * m.s * (state === 'thinking' ? 2.2 : 1);
      const rr = base * (1.35 + m.r * 0.55 + voice * 0.4);
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.86;
      ctx.fillStyle = rgba(m.z > 0.6 ? colors.accent : colors.core, 0.35 + 0.4 * Math.sin(t * 2 + m.a) ** 2);
      ctx.beginPath(); ctx.arc(x, y, 0.8 + m.z * 1.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  raf = requestAnimationFrame(frame);

  return {
    setState(s) { state = s; canvas.dataset.state = s; if (s !== 'listening' && s !== 'speaking') { analyser = null; } },
    get state() { return state; },
    setMood(m) { if (MOODS[m]) { mood = m; target = MOODS[m]; canvas.dataset.mood = m; } },
    get mood() { return mood; },
    setLevel(v) { levelIn = Math.max(levelIn, Math.min(1, v)); },
    attachAnalyser(a) { analyser = a; buf = a ? new Uint8Array(a.fftSize) : null; },
    destroy() { cancelAnimationFrame(raf); ro?.disconnect(); },
  };
}

/** Starlight / nebula depth behind everything: drawn once per resize (cheap), twinkle is CSS. */
export function drawCosmos(canvas) {
  const paint = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = innerWidth, h = innerHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n = Math.round((w * h) / 2600);
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h, r = rnd() ** 3 * 1.4 + 0.2;
      c.fillStyle = `rgba(${rnd() > 0.85 ? '245,220,170' : '200,255,235'}, ${0.15 + rnd() * 0.55})`;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
  };
  paint();
  let tm;
  addEventListener('resize', () => { clearTimeout(tm); tm = setTimeout(paint, 200); });
}
