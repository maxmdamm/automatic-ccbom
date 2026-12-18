// Small motion details: number odometer, text decode, row collapse, dark-mode wipe.
// Everything is skipped when the system asks for reduced motion.
import { loc } from './core.js';

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t) => 1 - Math.pow(1 - t, 3);

// Count the first number inside el's text up (or from its previous value) to the shown value, keeping the format.
const prev = new Map(); // last shown value per key, so a re-render counts from there instead of from 0
export function odometer(el, ms = 650, key) {
  if (!el || reduced()) return;
  const node = el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : null; // leave child elements (units) alone
  if (!node) return;
  const text = node.textContent;
  const m = text.match(/-?\d[\d.,]*/);
  if (!m) return;
  const dec = (new Intl.NumberFormat(loc()).format(1.1)).charAt(1);
  const raw = m[0].trim();
  const lastSep = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'));
  const isDecimal = lastSep >= 0 && raw.charAt(lastSep) === dec && raw.length - lastSep - 1 <= 6;
  const decimals = isDecimal ? raw.length - lastSep - 1 : 0;
  const norm = isDecimal ? raw.slice(0, lastSep).replace(/[.,\s]/g, '') + '.' + raw.slice(lastSep + 1) : raw.replace(/[.,\s]/g, '');
  const target = parseFloat(norm);
  if (!isFinite(target)) return;
  const from = key && prev.has(key) ? prev.get(key) : 0;
  if (key) prev.set(key, target);
  if (from === target) return;
  const nf = new Intl.NumberFormat(loc(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const pre = text.slice(0, m.index), post = text.slice(m.index + m[0].length);
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    node.textContent = pre + nf.format(from + (target - from) * ease(k)) + post;
    if (k < 1) requestAnimationFrame(step); else node.textContent = text;
  };
  requestAnimationFrame(step);
}

// Scramble the characters of el, then settle left to right on the real text.
export function decode(el, ms = 600) {
  if (!el || reduced()) return;
  const final = el.textContent;
  if (!final || final.length > 40) return;
  const pool = '0123456789ABCDEFXZ#%=<>/\\$*+';
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms), done = Math.floor(final.length * k);
    el.textContent = final.slice(0, done) + [...final.slice(done)].map((c) => (c === ' ' ? ' ' : pool[Math.floor(Math.random() * pool.length)])).join('');
    if (k < 1) requestAnimationFrame(step); else el.textContent = final;
  };
  requestAnimationFrame(step);
}

// Let a table row shrink away; resolves when finished (the caller then does the real delete).
export function collapseRow(tr, ms = 240) {
  if (!tr || reduced()) return Promise.resolve();
  const cells = [...tr.children];
  const anims = cells.map((td) => {
    td.style.overflow = 'hidden';
    return td.animate([{ opacity: 1, paddingTop: getComputedStyle(td).paddingTop, paddingBottom: getComputedStyle(td).paddingBottom, lineHeight: getComputedStyle(td).lineHeight },
      { opacity: 0, paddingTop: '0px', paddingBottom: '0px', lineHeight: '0px', fontSize: '0px' }], { duration: ms, easing: 'ease-in', fill: 'forwards' }).finished;
  });
  return Promise.all(anims).catch(() => {});
}

// Light/dark switch as a circular wipe from the clicked point (View Transitions API; falls back to an instant switch).
export function themeWipe(apply, evt) {
  if (reduced() || !document.startViewTransition) { apply(); return; }
  const x = evt ? evt.clientX : innerWidth / 2, y = evt ? evt.clientY : innerHeight / 2;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = document.startViewTransition(apply);
  vt.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 600, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
}
