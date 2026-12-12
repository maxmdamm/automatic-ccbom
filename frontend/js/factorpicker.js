// Search ecoinvent first, Idemat only as backup. Calls onPick({source,id,name,gwp,unit,price}).
import { h, api, icon, kg, debounce } from './core.js';

export function factorPicker({ onPick, unit = '', initial = '', compact = false }) {
  let markets = true;
  const q = h('input', { class: 'in', placeholder: 'z. B. aluminium, steel low-alloyed, epoxy, transport lorry', value: initial, 'aria-label': 'Datensatz suchen' });
  const list = h('div', { class: 'picklist', style: compact ? { maxHeight: '240px' } : null });
  const mk = h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12.5px', whiteSpace: 'nowrap' } },
    h('input', { type: 'checkbox', checked: true, onchange: (e) => { markets = e.target.checked; run(); } }), 'Nur „market for“');
  const run = debounce(async () => {
    const term = q.value.trim();
    if (term.length < 2) { list.innerHTML = ''; list.append(h('div', { class: 'empty', style: { padding: '18px' } }, 'Mindestens 2 Zeichen eingeben. Suche auf Englisch, so wie die Datenbanken benannt sind.')); return; }
    const r = await api(`/factors/search?q=${encodeURIComponent(term)}&markets=${markets ? 1 : 0}&unit=${encodeURIComponent(unit)}`);
    list.innerHTML = '';
    list.append(h('div', { class: 'sect' }, h('span', { class: 'label', style: { color: 'var(--ink)' } }, 'ecoinvent 3.9.1 · Hauptquelle'), h('span', { class: 'mut', style: { fontSize: '12px' } }, r.ecoinvent.length + ' Treffer')));
    if (!r.ecoinvent.length) list.append(h('div', { class: 'it' }, h('span', { class: 'n mut' }, markets ? 'Kein Markt-Datensatz. Haken bei „Nur market for“ entfernen oder anders suchen.' : 'Kein Treffer.')));
    r.ecoinvent.forEach((e) => list.append(h('div', { class: 'it', tabindex: 0, onclick: () => onPick({ source: 'ecoinvent', id: e.id, name: `${e.name} | ${e.location}`, gwp: e.gwp, unit: e.unit, price: e.price_eur2005 }),
      onkeydown: (ev) => { if (ev.key === 'Enter') ev.target.click(); } },
    h('span', { class: 'n' }, e.name), h('span', { class: 's' }, `${e.location} · ${e.product}`),
    h('span', { class: 'g' }, kg(e.gwp, 3), h('br'), h('span', { class: 'mut', style: { fontSize: '11px' } }, `kg CO2e/${e.unit}`)))));
    list.append(h('div', { class: 'sect' }, h('span', { class: 'label' }, 'Idemat 2025 · nur Ersatz'), h('span', { class: 'mut', style: { fontSize: '12px' } }, 'Nur nutzen, wenn ecoinvent nichts Passendes hat')));
    if (!r.idemat.length) list.append(h('div', { class: 'it' }, h('span', { class: 'n mut' }, 'Kein Treffer.')));
    r.idemat.forEach((e) => list.append(h('div', { class: 'it', tabindex: 0, onclick: () => onPick({ source: 'idemat', id: e.id, name: e.name, gwp: e.gwp, unit: (e.unit || 'kg').trim() }),
      onkeydown: (ev) => { if (ev.key === 'Enter') ev.target.click(); } },
    h('span', { class: 'n' }, e.name), h('span', { class: 's' }, e.grp || ''),
    h('span', { class: 'g' }, kg(e.gwp, 3), h('br'), h('span', { class: 'mut', style: { fontSize: '11px' } }, `kg CO2e/${(e.unit || 'kg').trim()}`)))));
  });
  q.addEventListener('input', run);
  run();
  return h('div', { class: 'stack', style: { gap: '8px' } },
    h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, h('div', { class: 'search', style: { flex: 1 } }, icon('search'), q), mk), list);
}
