// Shared helpers: DOM builder, API, formatting, icons, toast, modal, translation.
import { EN } from './i18n_en.js';
export const state = {
  pid: null, project: null, projects: [], meta: null, factorMeta: null,
  user: load('ccbom.user', ''), tree: null, sid: tabId(), online: [],
};

function tabId() {
  try {
    let id = sessionStorage.getItem('ccbom.sid');
    if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); sessionStorage.setItem('ccbom.sid', id); }
    return id;
  } catch { return String(Math.random()).slice(2); }
}

// ---------- language: German is the source text, English comes from i18n_en.js
export const LANG = (() => { try { return JSON.parse(localStorage.getItem('ccbom.lang')) || 'de'; } catch { return 'de'; } })();
document.documentElement.lang = LANG;
export const loc = () => (LANG === 'en' ? 'en-GB' : 'de-DE');
export function setLang(l) { save('ccbom.lang', l); location.reload(); }
const exact = new Map();
const pats = [];
for (const [de, en] of Object.entries(EN)) {
  if (!de.includes('{')) { exact.set(de, en); continue; }
  const names = [];
  const re = de.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (m, k) => { names.push(k); return k === 'n' || k === 'm' ? '([-+\\d.,\\s]+?)' : '([\\s\\S]+?)'; });
  pats.push([new RegExp('^' + re + '$'), names, en]);
}
const cache = new Map();
export function tr(s) {
  if (LANG !== 'en' || typeof s !== 'string' || !/[A-Za-zÄÖÜäöüß]/.test(s)) return s;
  if (cache.has(s)) return cache.get(s);
  const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const core = m[2];
  let out = exact.get(core);
  if (out === undefined) {
    for (const [re, names, en] of pats) {
      const mm = core.match(re);
      if (mm) { out = en; names.forEach((k, i) => { out = out.split('{' + k + '}').join(tr(mm[i + 1])); }); break; }
    }
  }
  const res = out === undefined ? s : m[1] + out + m[3];
  if (cache.size < 20000) cache.set(s, res);
  return res;
}

export function load(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }
export function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k === 'placeholder' || k === 'title' || k === 'aria-label' || k === 'alt') el.setAttribute(k, tr(String(v)));
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(tr(String(k))));
  }
}
export const $ = (s, r = document) => r.querySelector(s);

export async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: { 'X-User': encodeURIComponent(state.user || ''), 'X-Session': state.sid } };
  if (opts.body instanceof FormData) o.body = opts.body;
  else if (opts.body !== undefined) { o.body = JSON.stringify(opts.body); o.headers['Content-Type'] = 'application/json'; }
  const r = await fetch('/api' + path, o);
  if (r.status === 401) { location.href = '/auth/login?next=' + encodeURIComponent(location.pathname + location.hash); throw new Error('Nicht angemeldet.'); }
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch { /* ignore */ }
    if (!(opts.quiet && opts.quiet.includes(r.status))) toast(msg, true);
    const err = new Error(msg); err.status = r.status;
    throw err;
  }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r;
}

const nf2 = new Intl.NumberFormat(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat(loc(), { maximumFractionDigits: 0 });
export const eur = (v) => nf2.format(v || 0) + ' €';
export const eur0 = (v) => nf0.format(v || 0) + ' €';
export const kg = (v, d = 3) => new Intl.NumberFormat(loc(), { minimumFractionDigits: d, maximumFractionDigits: d }).format(v || 0);
export const n = (v, d = 2) => new Intl.NumberFormat(loc(), { maximumFractionDigits: d }).format(v || 0);
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const num = (v) => { let t = String(v ?? '').trim(); if (t.includes(',') && !t.includes('.')) t = t.replace(',', '.'); else t = t.replace(/,/g, ''); const x = parseFloat(t); return isNaN(x) ? 0 : x; };
export const esc = (s) => String(s ?? '');
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

let toastTimer;
export function toast(msg, err = false, action) {
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  while (box.children.length >= 3) box.firstChild.remove(); // newest on top, at most three
  const mark = err ? null : svg('<svg class="tick" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5" class="ring"/><path d="M7.5 12.5l3 3 6-6.5" class="chk"/></svg>');
  const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, mark, h('span', null, tr(msg)),
    action ? h('button', { onclick: () => { action.fn(); t.remove(); } }, action.label) : null);
  box.append(t);
  setTimeout(() => t.remove(), action ? 7000 : 3500);
}
function svg(markup) { const d = document.createElement('div'); d.innerHTML = markup; return d.firstChild; }

export function modal({ title, body, footer, width, onClose }) {
  const close = () => { wrap.remove(); scrim.remove(); document.removeEventListener('keydown', key); onClose && onClose(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const scrim = h('div', { class: 'scrim', onclick: close });
  const box = h('div', { class: 'box', role: 'dialog', 'aria-modal': 'true', style: width ? { width: `min(${width}px, 100%)` } : null },
    h('header', null, h('h2', null, title), h('button', { class: 'iconbtn', onclick: close, 'aria-label': 'Schließen' }, icon('x'))),
    h('div', { class: 'body' }, body),
    footer ? h('footer', null, typeof footer === 'function' ? footer(close) : footer) : null);
  const wrap = h('div', { class: 'modal' }, box);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', key);
  document.body.append(scrim, wrap);
  const first = box.querySelector('input,select,textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return { close, box };
}

export function confirmBox(title, text, okLabel = 'Löschen') {
  return new Promise((res) => {
    const m = modal({
      title, body: h('p', null, text), width: 460,
      footer: (close) => [h('button', { class: 'btn', onclick: () => { close(); res(false); } }, 'Abbrechen'),
        // resolve before closing: closing fires onClose, which would otherwise answer "cancel" first
        h('button', { class: 'btn primary', onclick: () => { res(true); m.close(); } }, okLabel)],
      onClose: () => res(false),
    });
  });
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null);
}
export function inp(value, attrs = {}) {
  return h('input', Object.assign({ class: 'in' + (attrs.type === 'number' || attrs.numeric ? ' num' : ''), value: value ?? '' }, attrs));
}
export function sel(value, options, attrs = {}) {
  const s = h('select', Object.assign({ class: 'in' }, attrs),
    options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(value) }, l); }));
  return s;
}

export function sevTag(sev) {
  return { error: h('span', { class: 'tag bad' }, LANG === 'en' ? 'Error' : 'Fehler'), warn: h('span', { class: 'tag warn' }, 'Prüfen'), info: h('span', { class: 'tag' }, 'Hinweis') }[sev];
}
export function mbTag(mb) { return mb === 'm' ? h('span', { class: 'tag m', title: 'Made Part' }, 'Made') : h('span', { class: 'tag', title: 'Bought Part' }, 'Bought'); }
export const STATUS = { open: 'Offen', progress: 'In Arbeit', done: 'Fertig', reviewed: 'Geprüft' };
export function statusTag(s) {
  const cls = { open: '', progress: 'warn', done: 'ok', reviewed: 'ok' }[s || 'open'];
  return h('span', { class: 'tag ' + cls }, STATUS[s || 'open'] || s);
}

const P = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  chart: '<path d="M3 5c6 0 6 6 12 6h6M3 12c6 0 6 7 12 7h6M3 19h4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01" stroke-width="3"/>',
  check: '<path d="M9 12l2 2 4-4"/><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/>',
  leaf: '<path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15"/><path d="M5 19l7-7"/>',
  book: '<path d="M4 4h10a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M4 16a4 4 0 0 1 4-4h10"/>',
  doc: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  swap: '<path d="M7 4v13M3 13l4 4 4-4M17 20V7M21 11l-4-4-4 4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  calc: '<rect x="5" y="3" width="14" height="18"/><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M5 12l7 7 7-7"/>',
  upload: '<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>',
  download: '<path d="M12 4v12M6 10l6 6 6-6M4 20h16"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
  print: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = P[name] || '';
  return s;
}

export function pageHead(eyebrow, title, actions) {
  return h('div', { class: 'phead' }, h('div', { class: 't' }, h('div', { class: 'label' }, eyebrow), h('h1', null, title)),
    actions ? h('div', { class: 'actions' }, actions) : null);
}

export function go(hash) { location.hash = hash; }

// Initials avatar today; a team-login profile picture later (entry.avatar = URL).
const AV = ['#333B47', '#5C6673', '#232932', '#0E1116', '#838D99'];
export function avatar(e, size = 26) {
  const name = (e && e.user) || '?';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  let hsh = 0; for (const ch of name) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  const st = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.4) + 'px' };
  if (e && e.avatar) return h('img', { class: 'av', src: e.avatar, alt: name, title: name, style: st });
  return h('span', { class: 'av', title: name, style: Object.assign(st, { background: AV[hsh % AV.length] }) }, ini);
}

// Small explanation bubble next to an element. Closes on outside click, Escape or a second click.
let openPop = null;
export function popover(anchor, content) {
  if (openPop) { const same = openPop.anchor === anchor; openPop.close(); if (same) return; }
  const box = h('div', { class: 'pop', role: 'dialog' }, content);
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 24);
  box.style.width = w + 'px';
  box.style.left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12)) + 'px';
  const below = r.bottom + 8 + box.offsetHeight < window.innerHeight;
  box.style.top = (below ? r.bottom + 8 : Math.max(12, r.top - box.offsetHeight - 8)) + 'px';
  anchor.setAttribute('aria-expanded', 'true');
  const close = () => { box.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', key, true); openPop = null; };
  const out = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); } };
  setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key, true); });
  openPop = { anchor, close };
}
