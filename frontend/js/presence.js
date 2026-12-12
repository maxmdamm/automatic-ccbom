// Heartbeat: tells the server where this tab is, gets back who else is online and what changed.
import { state, h, avatar } from './core.js';

const where = { view: '', where: '', part_id: null, editing: false };
let rev = null;
let timer = null;
let inflight = false;

export function setWhere(patch) {
  Object.assign(where, patch);
  beat();
}

export function others() {
  return state.online.filter((e) => e.sid !== state.sid && e.project_id === state.pid);
}

export async function beat() {
  if (inflight) return;
  inflight = true;
  try {
    const r = await fetch('/api/presence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sid: state.sid, user: state.user, project_id: state.pid, since: rev === null ? -1 : rev, ...where }),
    });
    if (!r.ok) return;
    const d = await r.json();
    state.online = d.online;
    window.dispatchEvent(new CustomEvent('ccbom:presence'));
    if (rev !== null && d.rev < rev) rev = null; // server restarted
    if (rev !== null && d.changes.length) {
      const mine = d.changes.filter((c) => !c.project_id || c.project_id === state.pid);
      if (mine.length) window.dispatchEvent(new CustomEvent('ccbom:changes', { detail: mine }));
    }
    rev = d.rev;
  } catch { /* offline: try again next tick */ } finally { inflight = false; }
}

export function startPresence() {
  beat();
  clearInterval(timer);
  timer = setInterval(beat, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
  window.addEventListener('pagehide', () => {
    try { navigator.sendBeacon('/api/presence/leave', new Blob([JSON.stringify({ sid: state.sid })], { type: 'application/json' })); } catch { /* ignore */ }
  });
}

// Sidebar list: everyone in this CCBOM, with where they are.
export function onlineList() {
  const box = h('div', { class: 'online', 'aria-live': 'polite' });
  const draw = () => {
    box.innerHTML = '';
    const here = state.online.filter((e) => e.project_id === state.pid);
    const elsewhere = state.online.filter((e) => e.project_id !== state.pid);
    box.append(h('div', { class: 'label', style: { color: 'var(--t400)' } }, `Gerade online · ${here.length}`));
    here.forEach((e) => box.append(h('div', { class: 'who', title: e.where },
      avatar(e, 24),
      h('div', { class: 'wt' }, h('span', { class: 'wn' }, e.user + (e.sid === state.sid ? ' (du)' : '')),
        h('span', { class: 'ww' }, (e.editing ? 'bearbeitet · ' : '') + (e.where || e.view || '–'))))));
    if (elsewhere.length) box.append(h('div', { class: 'ww', style: { paddingLeft: '2px' } }, `+ ${elsewhere.length} in anderen CCBOMs`));
  };
  window.addEventListener('ccbom:presence', draw);
  draw();
  return box;
}

// Small avatar stack of others on one part (for table rows and the drawer).
export function stackFor(partId) {
  const list = others().filter((e) => e.part_id === partId);
  if (!list.length) return null;
  return h('span', { class: 'avstack', title: list.map((e) => e.user + (e.editing ? ' (bearbeitet)' : '')).join(', ') },
    list.slice(0, 3).map((e) => avatar(e, 20)));
}
