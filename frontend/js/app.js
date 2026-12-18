import { themeWipe } from './fx.js';
import { state, h, api, icon, save, load, modal, field, inp, toast, go, tr, loc, LANG, setLang, avatar } from './core.js';
import { renderDashboard } from './dashboard.js';
import { renderBom, openPart, refreshBom } from './bom.js';
import { startPresence, setWhere, onlineList } from './presence.js';
import { renderChecks } from './checks.js';
import { renderCharts } from './charts.js';
import { renderSeries } from './series.js';
import { renderFactors } from './factors.js';
import { renderLibrary } from './library.js';
import { renderDocs } from './docs.js';
import { renderIO } from './io.js';

const ROUTES = [
  ['uebersicht', 'Übersicht', 'home', renderDashboard],
  ['ccbom', 'CCBOM', 'list', renderBom],
  ['pruefung', 'Prüfung', 'check', renderChecks],
  ['diagramme', 'Diagramme', 'chart', renderCharts],
  ['serie', 'Serie & Trade-offs', 'trend', renderSeries],
  ['faktoren', 'CO2e-Faktoren', 'leaf', renderFactors],
  ['bibliothek', 'Bibliothek', 'book', renderLibrary],
  ['dokumente', 'Dokumente', 'doc', renderDocs],
  ['upload', 'Import & Export', 'swap', renderIO],
];

const root = document.getElementById('app');

function theme() {
  const t = load('ccbom.theme', null);
  if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
}
theme();

async function loadProjects() {
  state.projects = await api('/projects');
  const want = load('ccbom.pid', null);
  const p = state.projects.find((x) => x.id === want) || state.projects[0];
  state.pid = p ? p.id : null;
  state.project = p || null;
}

export async function refreshProjects() { await loadProjects(); shell(); route(); }

function shell() {
  root.innerHTML = '';
  const nav = h('nav', { class: 'nav', 'aria-label': 'Hauptnavigation' },
    ROUTES.map(([id, label, ic]) => h('a', { href: '#' + id, 'data-r': id }, icon(ic), h('span', null, label),
      id === 'pruefung' ? h('span', { class: 'badge', id: 'errbadge', hidden: true }) : null)));
  const projSel = h('select', { 'aria-label': 'Projekt', onchange: (e) => {
    if (e.target.value === '__new') { newProject(); e.target.value = state.pid; return; }
    state.pid = +e.target.value; state.project = state.projects.find((p) => p.id === state.pid); save('ccbom.pid', state.pid); window.dispatchEvent(new CustomEvent('ccbom:presence')); route();
  } },
  state.projects.map((p) => h('option', { value: p.id, selected: p.id === state.pid }, p.name + (p.archived ? ' (Archiv)' : ''))),
  h('option', { value: '__new' }, '+ Neues CCBOM …'));
  const userIn = h('input', { value: state.user, placeholder: 'Dein Name', 'aria-label': 'Dein Name', onchange: (e) => { state.user = e.target.value.trim(); save('ccbom.user', state.user); setWhere({}); toast('Gespeichert. Änderungen laufen jetzt unter deinem Namen.'); } });
  const side = h('aside', { class: 'side' },
    h('div', { class: 'brand' }, h('img', { src: '/static/assets/ccbom-logo-white.svg', alt: 'CCBOM · Lions Racing Team' }), h('div', { class: 'label' }, 'Cost & Manufacturing')),
    h('div', { class: 'proj' }, h('div', { class: 'label', style: { color: 'var(--t400)' } }, 'CCBOM'), state.projects.length ? projSel : null),
    nav,
    onlineList(),
    h('div', { class: 'foot' },
      h('div', { class: 'label', style: { color: 'var(--t400)' } }, 'Du arbeitest als'),
      state.meta?.auth?.enabled
        ? h('div', { class: 'row', style: { alignItems: 'center', gap: '8px' } }, avatar({ user: state.user, avatar: state.meta.auth.avatar }, 24),
          h('span', { title: state.meta.auth.email || '' }, state.user), h('a', { href: state.meta.auth.logout, style: { marginLeft: 'auto', color: 'inherit' } }, 'Abmelden'))
        : userIn,
      h('div', { class: 'row' },
        h('div', { class: 'langseg', role: 'group', 'aria-label': 'Sprache' }, [['de', 'DE'], ['en', 'EN']].map(([k, l]) =>
          h('button', { class: LANG === k ? 'on' : '', 'aria-pressed': String(LANG === k), onclick: () => { if (LANG !== k) setLang(k); } }, l))),
        h('button', { onclick: (ev) => { const cur = document.documentElement.getAttribute('data-theme'); const isDark = cur ? cur === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; save('ccbom.theme', isDark ? 'light' : 'dark'); themeWipe(theme, ev); if ((location.hash || '').startsWith('#diagramme')) route(); } }, 'Hell / Dunkel'),
        h('span', { id: 'factorinfo', style: { marginLeft: 'auto' } }))));
  const main = h('main', { class: 'main', id: 'main' });
  root.append(h('div', { class: 'shell' }, side, main));
}

export function newProject(prefill = {}) {
  const name = inp(prefill.name || 'FSG27 CCBOM'), ev = inp(prefill.event || 'Formula Student Germany 2027'), team = inp(prefill.team || '353');
  const copy = h('select', { class: 'in' }, h('option', { value: '' }, 'Standard-Bibliothek (Beispielwerte)'),
    state.projects.map((p) => h('option', { value: p.id }, 'Bibliothek übernehmen aus: ' + p.name)));
  modal({
    title: 'Neues CCBOM anlegen', width: 560,
    body: [field('Name', name), h('div', { class: 'grid2' }, field('Event', ev), field('Team-ID', team, 'Steht im Dateinamen des Exports, z. B. tid-353')),
      field('Stundensätze, Materialien und Wechselkurse', copy),
      h('div', { class: 'note' }, 'Danach lädst du unter ', h('b', null, 'Import & Export'), ' den Snapshot (3 CSV-Dateien) von der Wettbewerbs-Website hoch. Assemblies kommen immer von dort.')],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        const r = await api('/projects', { method: 'POST', body: { name: name.value, event: ev.value, team_id: team.value, copy_library_from: copy.value ? +copy.value : null } });
        save('ccbom.pid', r.id); close(); await refreshProjects(); go('upload');
      } }, 'Anlegen')],
  });
}

export async function updateBadge() {
  if (!state.pid) return;
  try {
    const s = await api(`/projects/${state.pid}/summary`);
    const b = document.getElementById('errbadge');
    if (b) { b.hidden = !s.severity.error; b.textContent = s.severity.error; }
    return s;
  } catch { return null; }
}

async function route() {
  const [id, arg] = (location.hash.slice(1) || 'uebersicht').split('/');
  const r = ROUTES.find((x) => x[0] === id) || ROUTES[0];
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === r[0]));
  const main = document.getElementById('main');
  main.innerHTML = '';
  const page = h('div', { class: 'page' });
  main.append(page);
  if (!state.pid && r[0] !== 'faktoren') { welcome(page); return; }
  const sp = h('div', { class: 'empty' }, h('div', { class: 'spin' }));
  page.append(sp);
  try { await r[3](page, arg); sp.remove(); } catch (e) { console.error(e); page.append(h('div', { class: 'empty' }, h('h3', null, 'Seite konnte nicht geladen werden'), h('p', null, String(e.message || e)))); }
  if (r[0] !== 'uebersicht') updateBadge();
  document.title = `${tr(r[1])} · CCBOM · Lions Racing Team`;
  if (r[0] !== 'ccbom') setWhere({ view: r[0], where: r[1], part_id: null, editing: false });
}

// Someone else saved something: refresh what this tab shows, without interrupting typing.
let pendingRefresh = false;
let lastRefresh = 0;
function busy() {
  const a = document.activeElement;
  return !!document.querySelector('.modal') || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.closest('.main, .drawer'));
}
async function softRefresh() {
  if (busy()) { pendingRefresh = true; return; }
  pendingRefresh = false;
  lastRefresh = Date.now();
  const id = (location.hash.slice(1) || 'uebersicht').split('/')[0];
  if (id === 'ccbom') { await refreshBom(); updateBadge(); return; }
  if (['uebersicht', 'pruefung', 'bibliothek', 'dokumente'].includes(id)) {
    const y = window.scrollY;
    await route();
    window.scrollTo(0, y);
  }
}
window.addEventListener('ccbom:changes', (e) => {
  if (e.detail.some((c) => c.kind === 'import')) { refreshProjects(); return; }
  const wait = Math.max(0, 2500 - (Date.now() - lastRefresh));
  setTimeout(softRefresh, wait);
});
setInterval(() => { if (pendingRefresh && !busy()) softRefresh(); }, 2000);

function askName() {
  const n = inp('', { placeholder: 'Vor- und Nachname', autocomplete: 'name' });
  modal({
    title: 'Wer bist du?', width: 440,
    body: [h('p', { class: 'ink2' }, 'Dein Name erscheint bei den anderen in „Gerade online“ und im Verlauf jeder Änderung.'), field('Name', n)],
    footer: (close) => [h('button', { class: 'btn primary', onclick: () => {
      const v = n.value.trim(); if (!v) { toast('Bitte Namen eintragen.', true); return; }
      state.user = v; save('ccbom.user', v); close(); shell(); route();
    } }, 'Los geht’s')],
  });
  n.addEventListener('keydown', (e) => { if (e.key === 'Enter') n.closest('.box').querySelector('.btn.primary').click(); });
}

function welcome(page) {
  page.append(h('div', { class: 'phead' }, h('div', { class: 't' }, h('div', { class: 'label' }, 'Cost & Manufacturing'), h('h1', null, 'Willkommen beim CCBOM-Tool'))),
    h('div', { class: 'cols c2e' },
      h('div', { class: 'card stack' }, h('h2', null, 'So startest du'),
        h('ol', { style: { margin: 0, paddingLeft: '20px', display: 'grid', gap: '8px' } },
          h('li', null, 'Lege ein CCBOM für das Event an.'),
          h('li', null, 'Lade auf der Wettbewerbs-Website den Snapshot herunter (Mass import: assemblies, parts, subparts) und importiere ihn hier.'),
          h('li', null, 'Füllt Parts, Materialien und Prozesse mit den Rechnern aus. CO2e kommt aus ecoinvent, Idemat nur als Ersatz.'),
          h('li', null, 'Exportiere die drei CSVs und lade sie auf der Website wieder hoch.')),
        h('div', null, h('button', { class: 'btn primary', onclick: () => newProject() }, icon('plus'), 'CCBOM anlegen'))),
      h('div', { class: 'card stack' }, h('h2', null, 'Pflicht 2027'),
        h('p', { class: 'ink2' }, 'Nach S 3.4.6 muss für 2027 ein CCBOM für „Grounded Low Voltage System“ (LV) und „Chassis and Body“ (FR) eingereicht werden. Alle Parts, Prozesse, Tooling, Fastener und Overhead mit Kosten in EUR und CO2e in kg.'))));
}

async function boot() {
  try { state.meta = await api('/meta'); state.factorMeta = await api('/factors/meta'); } catch { /* shown via toast */ }
  if (state.meta?.auth?.enabled) state.user = state.meta.auth.name || '';
  await loadProjects();
  shell();
  const fi = document.getElementById('factorinfo');
  if (fi && state.factorMeta) fi.textContent = state.factorMeta.available ? `ecoinvent ${state.factorMeta.ecoinvent_count.toLocaleString(loc())}` : tr('Keine Faktor-DB');
  route();
  startPresence();
  if (!state.user && !state.meta?.auth?.enabled) setTimeout(askName, 300);
}
window.addEventListener('hashchange', route);
window.addEventListener('ccbom:part', (e) => openPart(e.detail));
boot();
