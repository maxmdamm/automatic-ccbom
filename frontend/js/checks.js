import { state, h, api, pageHead, icon, load, save, n, kg, eur, tr } from './core.js';
import { openPart } from './bom.js';

export async function renderChecks(page, tab) {
  if (tab === 'plausibel') return renderPlausibility(page);
  const [all, tree] = await Promise.all([api(`/projects/${state.pid}/checks`), api(`/projects/${state.pid}/tree`)]);
  state.tree = tree;
  let f = load('ccbom.checkf', { sev: 'error', sys: '', rule: '' });
  page.append(pageHead('Prüfung nach FS Rules 2027, S 3', 'Was im CCBOM noch fehlt', checkTabs('vollstaendig')),
    h('p', { class: 'ink2', style: { marginBottom: '18px', maxWidth: '75ch' } },
      'S 3.7.3: Für fehlende Positionen gibt es Punktabzug bis auf 0 Punkte in der CCBOM Discussion. ',
      h('b', null, 'Fehler'), ' sind fast sicher Abzug, ', h('b', null, 'Prüfen'), ' sind wahrscheinliche Lücken, ', h('b', null, 'Hinweise'), ' Dinge, die Judges gern fragen.'),
    h('div', { class: 'note', style: { marginBottom: '18px' } }, h('b', null, 'Geprüft werden nur die geforderten Systeme:'), ' ', (state.tree?.required || ['LV', 'FR']).map((c) => `${c} · ${state.meta?.systems?.[c] || c}`).join(', '), '. ', h('a', { href: '#bibliothek/einstellungen' }, 'Ändern')));
  const host = h('div');
  page.append(host);
  const draw = () => {
    host.innerHTML = '';
    const systems = [...new Set(all.map((i) => i.system).filter(Boolean))].sort();
    const rules = [...new Set(all.map((i) => i.rule))].sort();
    const count = (sev) => all.filter((i) => i.severity === sev && (!f.sys || i.system === f.sys)).length;
    const list = all.filter((i) => (!f.sev || i.severity === f.sev) && (!f.sys || i.system === f.sys) && (!f.rule || i.rule === f.rule));
    host.append(h('div', { class: 'toolbar' },
      h('div', { class: 'seg' }, [['error', `Fehler ${count('error')}`], ['warn', `Prüfen ${count('warn')}`], ['info', `Hinweise ${count('info')}`], ['', 'Alle']].map(([v, l]) =>
        h('button', { class: f.sev === v ? 'on' : '', onclick: () => { f.sev = v; save('ccbom.checkf', f); draw(); } }, l))),
      h('select', { class: 'in', style: { width: 'auto' }, 'aria-label': 'System', onchange: (e) => { f.sys = e.target.value; save('ccbom.checkf', f); draw(); } },
        h('option', { value: '' }, 'Alle Systeme'), systems.map((s) => h('option', { value: s, selected: f.sys === s }, `${s} · ${state.meta?.systems?.[s] || s}`))),
      h('select', { class: 'in', style: { width: 'auto' }, 'aria-label': 'Regel', onchange: (e) => { f.rule = e.target.value; save('ccbom.checkf', f); draw(); } },
        h('option', { value: '' }, 'Alle Regeln'), rules.map((r) => h('option', { value: r, selected: f.rule === r }, r)))));
    if (!list.length) {
      host.append(h('div', { class: 'card empty' }, h('span', { class: 'dot ok', style: { width: '14px', height: '14px' } }), h('h3', null, 'Nichts offen für diesen Filter'), h('p', null, 'Gut so. Schau dir noch die anderen Stufen an.')));
      return;
    }
    const shown = list.slice(0, 400);
    host.append(h('div', { class: 'card', style: { padding: 0 } },
      shown.map((i) => h('div', { class: 'check', tabindex: 0, onclick: () => i.part_id && openPart(i.part_id), onkeydown: (e) => { if (e.key === 'Enter' && i.part_id) openPart(i.part_id); } },
        h('span', { class: 'dot ' + i.severity }),
        h('span', { class: 'where' }, `${i.system || ''} · ${i.part_no || ''}`),
        h('span', null, h('b', { style: { fontWeight: 600 } }, i.part || ''), h('span', { class: 'ink2' }, ' · ', i.message)),
        h('span', { class: 'rule' }, i.rule))),
      list.length > shown.length ? h('div', { class: 'mut', style: { padding: '12px 14px' } }, `${list.length - shown.length} weitere. Filter nach System, um sie zu sehen.`) : null));
  };
  draw();
}

function checkTabs(cur) {
  return h('div', { class: 'seg' }, [['vollstaendig', 'Vollständigkeit'], ['plausibel', 'Plausibilität']].map(([k, l]) =>
    h('button', { class: cur === k ? 'on' : '', onclick: () => { location.hash = k === 'vollstaendig' ? 'pruefung' : 'pruefung/plausibel'; } }, l)));
}

async function renderPlausibility(page) {
  const d = await api(`/projects/${state.pid}/plausibility`);
  const o = d.overview;
  const open = (id) => openPart(id);
  page.append(pageHead('Prüfung nach FS Rules 2027, S 3', 'Ist das realistisch?', checkTabs('plausibel')),
    h('p', { class: 'ink2', style: { marginBottom: '18px', maxWidth: '75ch' } },
      'S 3.2.3: Die Kosten und Emissionen müssen korrekt und realistisch sein. Judges vergleichen gern ähnliche Teile. Diese Seite sucht Made Parts, die bei €/kg, CO2e/kg oder Prozesszeit je kg stark von vergleichbaren Teilen abweichen (gleiches Material bzw. gleicher Prozess, mindestens 4 Vergleichsteile).'));
  page.append(h('div', { class: 'tiles', style: { marginBottom: 'var(--gap)' } },
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Made Parts mit Masse'), h('div', { class: 'v' }, d.made_with_mass, h('small', null, tr(`von ${d.made_with_mass + d.no_mass.length}`)))),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Erfasste Masse'), h('div', { class: 'v' }, kg(o.mass, 1), h('small', null, 'kg'))),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'CO2e je kg Bauteil'), h('div', { class: 'v' }, o.em_per_kg != null ? kg(o.em_per_kg, 1) : '–', h('small', null, 'kg/kg')),
      h('div', { class: 'mut', style: { fontSize: '12px' } }, 'Alu-Frästeile liegen oft bei 15–30, Stahl-Schweißteile bei 3–8, CFK bei 30–80.')),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Kosten je kg Bauteil'), h('div', { class: 'v' }, o.cost_per_kg != null ? n(o.cost_per_kg, 0) : '–', h('small', null, '€/kg')))));

  const f = d.findings;
  page.append(h('div', { class: 'card stack' }, h('header', null, h('h2', null, 'Auffällige Werte'), h('span', { class: 'mut' }, tr(`${f.length} Treffer`))),
    f.length ? h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'Kennzahl'), h('th', null, 'Vergleichsgruppe'), h('th', { class: 'num' }, 'Wert'), h('th', { class: 'num' }, 'Median der Gruppe'), h('th', { class: 'num' }, 'Abweichung'))),
      h('tbody', null, f.map((x) => h('tr', { class: 'click', onclick: () => open(x.part_id) },
        h('td', { class: 'mono', style: { fontSize: '12px' } }, x.part_no || 'neu'), h('td', { class: 'wrap' }, x.part),
        h('td', null, h('span', { class: 'tag ' + (x.direction === 'hoch' ? 'warn' : '') }, `${x.metric} ${x.direction === 'hoch' ? '↑' : '↓'}`)),
        h('td', { class: 'ink2', style: { fontSize: '12.5px' } }, tr(`${x.group} (${x.n} Teile)`)),
        h('td', { class: 'num' }, n(x.value, 2)), h('td', { class: 'num mut' }, n(x.median, 2)),
        h('td', { class: 'num' }, x.factor >= 1 ? `× ${n(x.factor, 1)}` : `÷ ${n(1 / x.factor, 1)}`))))))
      : h('p', { class: 'mut' }, d.made_with_mass < 4 ? 'Für einen Vergleich braucht es mindestens 4 Made Parts mit Masse pro Material. Trag die Masse im Part ein (Masse Fertigteil) oder nutze den Material-Rechner.' : 'Keine starken Ausreißer gefunden.'),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Ein Ausreißer ist nicht automatisch falsch: Kleine Teile haben oft hohe €/kg. Du solltest die Abweichung aber erklären können.')));

  page.append(h('div', { class: 'card stack', style: { marginTop: 'var(--gap)' } }, h('header', null, h('h2', null, 'Made Parts ohne Masse'), h('span', { class: 'mut' }, tr(`${d.no_mass.length} Parts`))),
    d.no_mass.length ? [h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Ohne Masse lassen sich €/kg und CO2e/kg nicht prüfen, und Transport je kg fehlt. Trag im Part „Masse Fertigteil“ ein oder rechne das Material mit dem Material-Rechner.'),
      h('div', { class: 'tablewrap', style: { maxHeight: '420px', overflow: 'auto' } }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'Assembly'), h('th', null, 'Material'), h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'CO2e kg'))),
        h('tbody', null, d.no_mass.map((x) => h('tr', { class: 'click', onclick: () => open(x.part_id) },
          h('td', { class: 'mono', style: { fontSize: '12px' } }, x.part_no || 'neu'), h('td', { class: 'wrap' }, x.part), h('td', { class: 'mut', style: { fontSize: '12px' } }, `${x.system} · ${x.assembly}`),
          h('td', { class: 'ink2' }, x.material), h('td', { class: 'num' }, eur(x.cost)), h('td', { class: 'num' }, kg(x.em, 3)))))))]
      : h('p', { class: 'mut' }, 'Alle Made Parts haben eine Masse.')));
}
