// Cost targets (top-down) against the CCBOM (bottom-up), with a glide path over time.
import { state, h, api, icon, eur0, eur, kg, n, num, tr, modal, field, inp, toast } from './core.js';

const SVGNS = 'http://www.w3.org/2000/svg';

function status(actual, target) {
  if (!target) return { cls: '', label: tr('kein Ziel'), pct: null };
  const p = actual / target;
  if (p <= 1) return { cls: 'ok', label: tr('im Ziel'), pct: p };
  if (p <= 1.1) return { cls: 'warn', label: tr('knapp drüber'), pct: p };
  return { cls: 'bad', label: tr('über Ziel'), pct: p };
}

function glide(hist, target, freeze) {
  const cs = getComputedStyle(document.documentElement);
  const c = (k) => cs.getPropertyValue(k).trim();
  const W = 300, H = 90, L = 4, R = 4, T = 8, B = 16;
  if (hist.length < 2) return h('div', { class: 'mut', style: { fontSize: '11.5px' } }, tr('Verlauf erscheint ab dem zweiten Tag.'));
  const days = hist.map((x) => new Date(x.day).getTime());
  const x0 = Math.min(...days), x1 = Math.max(...days, freeze ? new Date(freeze).getTime() : 0);
  const maxY = Math.max(target || 0, ...hist.map((x) => x.cost)) * 1.1 || 1;
  const xs = (t) => L + ((t - x0) / Math.max(1, x1 - x0)) * (W - L - R), ys = (v) => T + (1 - v / maxY) * (H - T - B);
  const el = (tag, a) => { const e = document.createElementNS(SVGNS, tag); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Kostenverlauf') });
  if (target) { svg.append(el('line', { x1: L, x2: W - R, y1: ys(target), y2: ys(target), stroke: c('--ok'), 'stroke-width': 1.5, 'stroke-dasharray': '4 3' })); }
  if (freeze) { const fx = xs(new Date(freeze).getTime()); svg.append(el('line', { x1: fx, x2: fx, y1: T, y2: H - B, stroke: c('--accent'), 'stroke-width': 1.5 })); }
  svg.append(el('path', { d: hist.map((x, i) => `${i ? 'L' : 'M'}${xs(days[i])},${ys(x.cost)}`).join(' '), fill: 'none', stroke: c('--ink'), 'stroke-width': 2 }));
  const last = hist[hist.length - 1];
  svg.append(el('circle', { cx: xs(days[days.length - 1]), cy: ys(last.cost), r: 3.5, fill: c('--ink') }));
  const t = (x, y, s, anchor) => { const e = el('text', { x, y, 'font-size': 10, fill: c('--mut'), 'font-family': c('--font-mono'), 'text-anchor': anchor }); e.textContent = s; return e; };
  svg.append(t(L, H - 3, hist[0].day.slice(5), 'start'), t(W - R, H - 3, (freeze || last.day).slice(5), 'end'));
  return svg;
}

export async function renderTargetsCard(host) {
  const d = await api(`/projects/${state.pid}/targets`);
  const s = await api(`/projects/${state.pid}/summary`);
  const ts = d.targets.systems || {}, ta = d.targets.assemblies || {};
  const card = h('div', { class: 'card stack' });
  const hasAny = Object.values(ts).some((x) => num(x.cost) || num(x.em)) || Object.values(ta).some((x) => num(x.cost));
  card.append(h('header', null, h('h2', null, 'Kostenziele'), h('span', { class: 'mut', style: { fontSize: '12px' } }, 'Top-down-Ziel gegen Bottom-up aus dem CCBOM'),
    h('button', { class: 'btn sm', onclick: () => editTargets(d, s, () => { host.innerHTML = ''; renderTargetsCard(host); }) }, icon('edit'), hasAny ? 'Ziele bearbeiten' : 'Ziele festlegen')));
  if (!hasAny) {
    card.append(h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Legt für jedes Pflicht-System (und wichtige Baugruppen) ein Kosten- und CO2e-Ziel fest. Dann seht ihr hier täglich, ob das CCBOM im Ziel liegt, und habt für das Explanation File und die Diskussion einen Glide Path statt nur einer Endsumme.'));
    host.append(card);
    return;
  }
  const grid = h('div', { class: 'tgrid' });
  for (const code of d.required) {
    const sys = s.systems.find((x) => x.code === code) || { cost: 0, em: 0, name: code };
    const t = ts[code] || {};
    const st = status(sys.cost, num(t.cost)), se = status(sys.em, num(t.em));
    const hist = d.history.filter((x) => x.system === code);
    grid.append(h('div', { class: 'tcell' },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, h('span', { class: 'mono', style: { fontWeight: 600 } }, code), h('span', { class: 'ink2', style: { fontSize: '13px' } }, sys.name)),
      h('div', { class: 'trow' }, h('span', { class: 'label' }, 'Kosten'), h('span', { class: 'mono' }, `${eur0(sys.cost)} / ${t.cost ? eur0(t.cost) : '–'}`), h('span', { class: 'tag ' + st.cls }, st.pct != null ? `${n(st.pct * 100, 0)} %` : st.label)),
      st.pct != null ? h('div', { class: 'bar ' + (st.cls === 'ok' ? 'ok' : '') }, h('i', { style: { width: Math.min(100, st.pct * 100) + '%', background: st.cls === 'bad' ? 'var(--bad)' : st.cls === 'warn' ? 'var(--fn-amber)' : null } })) : null,
      h('div', { class: 'trow' }, h('span', { class: 'label' }, 'CO2e'), h('span', { class: 'mono' }, `${kg(sys.em, 0)} / ${t.em ? kg(t.em, 0) : '–'} kg`), h('span', { class: 'tag ' + se.cls }, se.pct != null ? `${n(se.pct * 100, 0)} %` : se.label)),
      glide(hist, num(t.cost), d.freeze_at)));
  }
  card.append(grid);
  const asmRows = Object.entries(ta).filter(([, v]) => num(v.cost)).map(([id, v]) => {
    const a = d.assemblies.find((x) => x.id === +id); const act = d.actual_assemblies[id] || { cost: 0, em: 0 };
    return a ? { a, t: num(v.cost), act: act.cost, st: status(act.cost, num(v.cost)) } : null;
  }).filter(Boolean).sort((x, y) => (y.st.pct || 0) - (x.st.pct || 0));
  if (asmRows.length) {
    card.append(h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Baugruppe'), h('th', { class: 'num' }, 'Ziel'), h('th', { class: 'num' }, 'Ist'), h('th', { class: 'num' }, 'Δ'), h('th', null, ''))),
      h('tbody', null, asmRows.map((r) => h('tr', null, h('td', null, `${r.a.system} · ${r.a.assembly}${r.a.sub_assembly ? ' / ' + r.a.sub_assembly : ''}`), h('td', { class: 'num' }, eur(r.t)), h('td', { class: 'num' }, eur(r.act)),
        h('td', { class: 'num' }, `${r.act - r.t >= 0 ? '+' : '−'}${eur(Math.abs(r.act - r.t))}`), h('td', null, h('span', { class: 'tag ' + r.st.cls }, r.st.label))))))));
  }
  if (d.freeze_at) card.append(h('p', { class: 'mut', style: { fontSize: '12px' } }, tr(`Roter Strich im Verlauf: Abgabe am ${d.freeze_at}. Grüne Linie: Ziel.`)));
  host.append(card);
}

function editTargets(d, s, done) {
  const t = JSON.parse(JSON.stringify(d.targets));
  t.systems = t.systems || {}; t.assemblies = t.assemblies || {};
  const ni = (obj, key) => { const i = inp(obj[key] ?? '', { numeric: true, inputmode: 'decimal', placeholder: '–' }); i.addEventListener('input', () => { obj[key] = i.value === '' ? null : num(i.value); }); return i; };
  const sysRows = d.required.map((code) => { const o = t.systems[code] = t.systems[code] || {}; const act = s.systems.find((x) => x.code === code) || { cost: 0, em: 0, name: code };
    return h('tr', null, h('td', null, h('b', { class: 'mono' }, code), ' ', act.name), h('td', { class: 'num mut' }, eur0(act.cost)), h('td', null, ni(o, 'cost')), h('td', { class: 'num mut' }, `${kg(act.em, 0)} kg`), h('td', null, ni(o, 'em'))); });
  const asms = d.assemblies.filter((a) => d.required.includes(a.system)).sort((a, b) => `${a.system}${a.assembly}${a.sub_assembly}`.localeCompare(`${b.system}${b.assembly}${b.sub_assembly}`));
  const asmRows = asms.map((a) => { const o = t.assemblies[a.id] = t.assemblies[a.id] || {}; const act = d.actual_assemblies[a.id] || { cost: 0 };
    return h('tr', null, h('td', { style: { fontSize: '12.5px' } }, `${a.system} · ${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`), h('td', { class: 'num mut' }, eur0(act.cost)), h('td', null, ni(o, 'cost'))); });
  const note = h('textarea', { class: 'in', rows: 3, placeholder: tr('Woher kommen die Ziele? z. B. Vorjahr −10 %, Marktpreis eines vergleichbaren Systems, Budgetplan') }, t.note || '');
  note.addEventListener('input', () => { t.note = note.value; });
  modal({
    title: 'Kostenziele festlegen', width: 820,
    body: [h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Top-down: Was darf das System kosten und emittieren? Die Ist-Werte kommen bottom-up aus dem CCBOM. Lücken früh sehen und durch Design-to-Cost schließen, bevor Geld für Werkzeuge ausgegeben ist.'),
      h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'System'), h('th', { class: 'num' }, 'Ist €'), h('th', null, 'Ziel €'), h('th', { class: 'num' }, 'Ist CO2e'), h('th', null, 'Ziel kg CO2e'))), h('tbody', null, sysRows))),
      h('details', null, h('summary', { style: { cursor: 'pointer' } }, tr(`Ziele für Baugruppen (${asms.length})`)),
        h('div', { class: 'tablewrap', style: { marginTop: '8px', maxHeight: '320px', overflow: 'auto' } }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Baugruppe'), h('th', { class: 'num' }, 'Ist €'), h('th', null, 'Ziel €'))), h('tbody', null, asmRows)))),
      field('Herleitung der Ziele (für das Explanation File)', note)],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async () => {
      for (const k of Object.keys(t.assemblies)) if (!num(t.assemblies[k].cost)) delete t.assemblies[k];
      await api(`/projects/${state.pid}/targets`, { method: 'PUT', body: t }); close(); toast('Gespeichert.'); done();
    } }, 'Speichern')],
  });
}

// Section for the Explanation File
export function targetsDoc(d, s) {
  const ts = d.targets.systems || {};
  const rows = d.required.filter((c) => ts[c] && (num(ts[c].cost) || num(ts[c].em)));
  if (!rows.length) return null;
  return [h('h2', null, '10  Projekt- und Kostenziele'),
    d.targets.note ? h('p', null, d.targets.note) : null,
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'System'), h('th', { class: 'num' }, 'Ziel EUR'), h('th', { class: 'num' }, 'Ist EUR'), h('th', { class: 'num' }, 'Ziel kg CO2e'), h('th', { class: 'num' }, 'Ist kg CO2e'))),
      h('tbody', null, rows.map((c) => { const a = s.systems.find((x) => x.code === c) || { cost: 0, em: 0, name: c };
        return h('tr', null, h('td', null, `${c} · ${a.name}`), h('td', { class: 'num' }, ts[c].cost ? eur(ts[c].cost) : '–'), h('td', { class: 'num' }, eur(a.cost)), h('td', { class: 'num' }, ts[c].em ? kg(ts[c].em, 1) : '–'), h('td', { class: 'num' }, kg(a.em, 1))); })))];
}
