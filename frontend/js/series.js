// Series scenarios (prototype → series production, S 3.1.1) and trade-off comparisons.
// The model works on the CCBOM lines of one part or assembly; every assumption is visible and saved.
import { state, h, api, pageHead, icon, eur, kg, n, num, tr, modal, field, inp, sel, toast, confirmBox, debounce } from './core.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const VOLUMES = [1, 10, 100, 1000, 10000, 100000];
const SETUP = /setup|rüst|ruest|program|slicing|bed setup|preparing|vorbereit|einricht/i;
const DEFAULTS = {
  type: 'series', scope: { kind: 'assembly', id: null }, volume: 1000, years: 3, lot: 100,
  discount: { 100: 5, 1000: 15, 10000: 25, 100000: 35 }, learning: 85, automation: 30,
  scrap: 10, overhead: 50, tool_cost: 0, tool_co2: 0, tool_life: 100000, overrides: {},
};

// ---------- model
const disc = (d, v) => { let r = 0; Object.keys(d).map(Number).sort((a, b) => a - b).forEach((k) => { if (v >= k) r = num(d[k]); }); return r / 100; };
// average learning-curve factor over N units (Wright): (1/N) Σ n^b, with b = log2(LR)
function learnAvg(N, lr) {
  const b = Math.log2(Math.max(0.5, Math.min(1, lr / 100)));
  if (N <= 1) return 1;
  if (N <= 2000) { let s = 0; for (let i = 1; i <= N; i++) s += Math.pow(i, b); return s / N; }
  const s = 1 + (Math.pow(N + 0.5, b + 1) - Math.pow(1.5, b + 1)) / (b + 1);
  return s / N;
}
function isBought(p, s) { return p.makebuy === 'b' || /^bought part/i.test(s.subtype || ''); }

export function seriesModel(parts, sc, V) {
  const N = Math.max(1, V * num(sc.years || 1));
  const lc = learnAvg(N, num(sc.learning));
  const auto = 1 - num(sc.automation) / 100;
  const d = disc(sc.discount || {}, V);
  const lot = Math.max(1, num(sc.lot) || 1);
  const cats = { m: { cost: 0, em: 0 }, p: { cost: 0, em: 0 }, f: { cost: 0, em: 0 }, t: { cost: 0, em: 0 }, o: { cost: 0, em: 0 } };
  for (const p of parts) {
    const q = num(p.quantity) || 1;
    for (const s of p.subparts) {
      const c = num(s.costs) * (num(s.quantity) || 1) * q, e = num(s.emissions) * (num(s.quantity) || 1) * q;
      if (s.type === 'm') {
        if (isBought(p, s)) { cats.m.cost += c * (1 - d); cats.m.em += e; }
        else { const k = 1 - num(sc.scrap) / 100; cats.m.cost += c * (1 - d) * k; cats.m.em += e * k; }
      } else if (s.type === 'f') { cats.f.cost += c * (1 - d); cats.f.em += e; }
      else if (s.type === 'p') {
        const ov = (sc.overrides || {})[s.id];
        const of = ov && ov.factor !== '' && ov.factor != null ? num(ov.factor) / 100 : 1;
        if (SETUP.test(s.subtype || '') || SETUP.test(s.comments || '')) { cats.p.cost += (c * of) / lot; cats.p.em += (e * of) / lot; }
        else { const k = lc * auto * of; cats.p.cost += c * k; cats.p.em += e * k; }
      } else if (s.type === 't') { /* prototype tooling is replaced by series tooling below */ }
      else if (s.type === 'o') { const k = num(sc.overhead) / 100; cats.o.cost += c * k; cats.o.em += e * k; }
    }
  }
  const tools = Math.ceil(N / Math.max(1, num(sc.tool_life) || 1));
  cats.t.cost += (num(sc.tool_cost) * tools) / N;
  cats.t.em += (num(sc.tool_co2) * tools) / N;
  const cost = Object.values(cats).reduce((a, x) => a + x.cost, 0), em = Object.values(cats).reduce((a, x) => a + x.em, 0);
  return { cats, cost, em, lc, d, N };
}
function prototype(parts) {
  const cats = { m: { cost: 0, em: 0 }, p: { cost: 0, em: 0 }, f: { cost: 0, em: 0 }, t: { cost: 0, em: 0 }, o: { cost: 0, em: 0 } };
  for (const p of parts) { const q = num(p.quantity) || 1; for (const s of p.subparts) { if (!cats[s.type]) continue; cats[s.type].cost += num(s.costs) * (num(s.quantity) || 1) * q; cats[s.type].em += num(s.emissions) * (num(s.quantity) || 1) * q; } }
  return { cats, cost: Object.values(cats).reduce((a, x) => a + x.cost, 0), em: Object.values(cats).reduce((a, x) => a + x.em, 0) };
}

// ---------- page
export async function renderSeries(page, arg) {
  const list = await api(`/projects/${state.pid}/scenarios`);
  const tree = await api(`/projects/${state.pid}/tree`);
  page.append(pageHead('Serie & Trade-offs, S 3.1.1', 'Was würde das in Serie kosten?', [
    h('button', { class: 'btn', onclick: () => create('tradeoff') }, icon('plus'), 'Trade-off'),
    h('button', { class: 'btn primary', onclick: () => create('series') }, icon('plus'), 'Serien-Szenario'),
  ]));
  const left = h('div', { class: 'treecard', style: { padding: '6px 0' } });
  const right = h('div', { style: { minWidth: 0 } });
  page.append(h('div', { class: 'bom' }, left, right));
  const current = list.find((x) => x.id === +arg) || list[0];
  left.append(list.length ? h('ul', { class: 'tree' }, list.map((x) => h('li', null, h('div', { class: 'sys' + (current && x.id === current.id ? ' on' : ''), onclick: () => { location.hash = 'serie/' + x.id; } },
    h('span', { class: 'code' }, x.data.type === 'tradeoff' ? '⇄' : '↗'), h('span', { class: 'nm', title: x.name }, x.name), h('span', { class: 'meta' }, (x.updated_at || '').slice(5, 10))))))
    : h('div', { class: 'empty', style: { padding: '24px 14px' } }, h('p', null, 'Noch keine Szenarien.')));
  if (!current) {
    right.append(h('div', { class: 'card stack' }, h('h2', null, 'Wofür ist das?'),
      h('p', { class: 'ink2' }, 'S 3.1.1 bewertet ausdrücklich das Verständnis für Trade-offs zwischen Inhalt und Kosten, Make-or-Buy-Entscheidungen und den Unterschied zwischen Prototyp und Serienfertigung. In Part 2 „Cost Understanding“ und im Real Case kommen genau diese Fragen.'),
      h('ul', { class: 'ink2', style: { margin: 0, paddingLeft: '18px', display: 'grid', gap: '6px' } },
        h('li', null, h('b', null, 'Serien-Szenario: '), 'rechnet ein Part oder eine Baugruppe aus dem CCBOM auf Stückzahlen wie 1.000 pro Jahr hoch: Mengenrabatt, Lernkurve, Automatisierung, Rüstkosten auf die Losgröße verteilt, Serienwerkzeug und Verfahrenswechsel je Prozess.'),
        h('li', null, h('b', null, 'Trade-off: '), 'vergleicht Varianten (z. B. CFK gegen Alu, Kaufteil gegen Eigenbau) nach Kosten, CO2e und Masse, inklusive € und kg CO2e je eingespartem Gramm.')),
      h('div', null, h('button', { class: 'btn primary', onclick: () => create('series') }, icon('plus'), 'Erstes Serien-Szenario'))));
    return;
  }
  if (current.data.type === 'tradeoff') return tradeoffEditor(right, current, tree);
  return seriesEditor(right, current, tree);

  async function create(type) {
    const name = type === 'series' ? tr('Serie: neues Szenario') : tr('Trade-off: neuer Vergleich');
    const data = type === 'series' ? JSON.parse(JSON.stringify(DEFAULTS)) : { type: 'tradeoff', variants: [] };
    if (type === 'series') {
      const first = tree.assemblies.find((a) => (tree.required || []).includes(a.system) && a.parts) || tree.assemblies[0];
      data.scope = { kind: 'assembly', id: first ? first.id : null };
    }
    const r = await api(`/projects/${state.pid}/scenarios`, { method: 'POST', body: { name, data } });
    location.hash = 'serie/' + r.id;
  }
}

function scopeOptions(tree) {
  const req = tree.required || [];
  const asms = tree.assemblies.slice().sort((a, b) => (req.includes(b.system) - req.includes(a.system)) || `${a.system}${a.assembly}${a.sub_assembly}`.localeCompare(`${b.system}${b.assembly}${b.sub_assembly}`));
  const amap = Object.fromEntries(tree.assemblies.map((a) => [a.id, a]));
  return [
    ...asms.map((a) => [`assembly:${a.id}`, `${tr('Baugruppe')} · ${a.system} · ${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''} (${a.parts})`]),
    ...tree.parts.filter((p) => !p.pending_delete && p.makebuy === 'm' && req.includes(amap[p.assembly_id]?.system)).map((p) => [`part:${p.id}`, `${tr('Part')} · ${p.part_no || tr('neu')} · ${p.part}`]),
  ];
}

async function header(host, sc, extra) {
  const name = inp(sc.name, { 'aria-label': 'Name des Szenarios', style: { font: '700 18px var(--font-disp)', border: 0, padding: '2px 0', background: 'transparent' } });
  name.addEventListener('change', () => { sc.name = name.value; extra.save(); });
  host.append(h('div', { class: 'card', style: { display: 'flex', gap: '10px', alignItems: 'center', marginBottom: 'var(--gap)' } },
    h('div', { style: { flex: 1, minWidth: 0 } }, name, h('div', { class: 'mut', style: { fontSize: '12px' } }, tr(`Zuletzt gespeichert ${(sc.updated_at || '').replace('T', ' ').slice(0, 16)} von ${sc.updated_by || '–'}`))),
    h('button', { class: 'btn ghost danger', onclick: async () => { if (await confirmBox('Szenario löschen?', tr(`„${sc.name}“ wird gelöscht.`))) { sc.deleted = true; await api(`/scenarios/${sc.id}`, { method: 'DELETE' }); location.hash = 'serie'; } } }, icon('trash'), 'Löschen')));
}

// ---------- series editor
async function seriesEditor(host, sc, tree) {
  const d = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), sc.data);
  const save = debounce(async () => { if (sc.deleted) return; const r = await api(`/scenarios/${sc.id}`, { method: 'PUT', body: { name: sc.name, data: d }, quiet: [404] }).catch(() => null); if (r) { sc.updated_at = r.updated_at; sc.updated_by = r.updated_by; } }, 500);
  await header(host, sc, { save });
  const scopeSel = sel(`${d.scope.kind}:${d.scope.id}`, scopeOptions(tree), { onchange: async (e) => { const [k, id] = e.target.value.split(':'); d.scope = { kind: k, id: +id }; d.overrides = {}; save(); await loadParts(); drawResults(); drawProcs(); } });
  const numIn = (obj, key, attrs = {}) => { const i = inp(obj[key] ?? '', Object.assign({ numeric: true, inputmode: 'decimal' }, attrs)); i.addEventListener('input', () => { obj[key] = i.value === '' ? '' : num(i.value); save(); draw(); }); return i; };
  const params = h('div', { class: 'card stack' }, h('h3', null, 'Annahmen'),
    field('Umfang', scopeSel),
    h('div', { class: 'grid4' }, field('Stück pro Jahr', numIn(d, 'volume')), field('Jahre', numIn(d, 'years'), 'Laufzeit für Lernkurve und Werkzeug'), field('Losgröße', numIn(d, 'lot'), 'Rüsten und Programmieren je Los'), field('Lernrate %', numIn(d, 'learning'), '85 % = jede Verdopplung kostet 15 % weniger Zeit')),
    h('div', { class: 'grid4' }, field('Automatisierung %', numIn(d, 'automation'), 'Weniger Prozesszeit durch Vorrichtungen, Roboter'), field('Weniger Verschnitt %', numIn(d, 'scrap'), 'Besseres Halbzeug, Nesting'), field('Overhead %', numIn(d, 'overhead'), 'Anteil des Prototyp-Overheads je Teil'), h('div')),
    h('div', { class: 'label' }, 'Mengenrabatt auf Material, Kaufteile und Fastener'),
    h('div', { class: 'grid4' }, [100, 1000, 10000, 100000].map((k) => field(tr(`ab ${n(k, 0)} Stk/Jahr %`), numIn(d.discount, String(k))))),
    h('div', { class: 'label' }, 'Serienwerkzeug (ersetzt das Prototyp-Tooling)'),
    h('div', { class: 'grid4' }, field('Werkzeugkosten €', numIn(d, 'tool_cost'), 'z. B. Druckgussform, Stanzwerkzeug'), field('Werkzeug CO2e kg', numIn(d, 'tool_co2')), field('Standmenge Stück', numIn(d, 'tool_life'), 'Danach neues Werkzeug'), h('div')));
  const procHost = h('div', { class: 'card stack' });
  const resHost = h('div', { class: 'stack' });
  host.append(h('div', { class: 'stack' }, resHost, params, procHost));
  let parts = [];
  async function loadParts() {
    if (!d.scope.id) { parts = []; return; }
    const r = await api(`/projects/${state.pid}/scope-lines?${d.scope.kind === 'part' ? 'part_id' : 'assembly_id'}=${d.scope.id}`);
    parts = r.parts;
  }
  function drawProcs() {
    procHost.innerHTML = '';
    const lines = parts.flatMap((p) => p.subparts.filter((s) => s.type === 'p').map((s) => ({ p, s })));
    procHost.append(h('h3', null, 'Prozesse in Serie'),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Pro Prozess kannst du einen Verfahrenswechsel annehmen: z. B. CNC-Fräsen → Druckguss mit 10 % der Zeit, Handlaminat → RTM mit 30 %. Leer = 100 %. Rüsten und Programmieren werden automatisch auf die Losgröße verteilt.'));
    if (!lines.length) { procHost.append(h('p', { class: 'mut' }, 'Keine Prozesse im gewählten Umfang.')); return; }
    procHost.append(h('div', { class: 'tablewrap', style: { maxHeight: '360px', overflow: 'auto' } }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Part'), h('th', null, 'Prozess'), h('th', { class: 'num' }, 'Prototyp €'), h('th', null, 'Art'), h('th', { class: 'num' }, 'Serie: Zeit %'), h('th', null, 'Annahme'))),
      h('tbody', null, lines.map(({ p, s }) => {
        const ov = d.overrides[s.id] = d.overrides[s.id] || {};
        const f = inp(ov.factor ?? '', { numeric: true, inputmode: 'decimal', placeholder: '100', style: { width: '80px' } });
        f.addEventListener('input', () => { ov.factor = f.value === '' ? '' : num(f.value); save(); drawResults(); });
        const note = inp(ov.note || '', { placeholder: 'z. B. Druckguss statt Fräsen' });
        note.addEventListener('change', () => { ov.note = note.value; save(); });
        return h('tr', null, h('td', { class: 'wrap', style: { fontSize: '12.5px' } }, p.part), h('td', null, s.subtype || '–'), h('td', { class: 'num' }, eur(num(s.costs) * (num(s.quantity) || 1) * (num(p.quantity) || 1))),
          h('td', null, SETUP.test(s.subtype || '') || SETUP.test(s.comments || '') ? h('span', { class: 'tag' }, 'je Los') : h('span', { class: 'tag' }, 'je Teil')), h('td', { class: 'num' }, f), h('td', null, note));
      })))));
  }
  function drawResults() {
    resHost.innerHTML = '';
    if (!parts.length) { resHost.append(h('div', { class: 'card empty' }, h('h3', null, 'Nichts im Umfang'), h('p', null, 'Wähle unten eine Baugruppe oder ein Made Part, das schon Kosten im CCBOM hat.'))); return; }
    const proto = prototype(parts);
    const V = Math.max(1, num(d.volume) || 1);
    const m = seriesModel(parts, d, V);
    const curve = VOLUMES.map((v) => ({ v, ...seriesModel(parts, d, v) }));
    const cats = [['m', 'Material'], ['p', 'Prozesse'], ['f', 'Fastener'], ['t', 'Tooling'], ['o', 'Overhead']];
    const pct = (a, b) => (b ? `${n(((a - b) / b) * 100, 0)} %` : '–');
    resHost.append(h('div', { class: 'tiles' },
      h('div', { class: 'tile hero' }, h('div', { class: 'label' }, tr(`Serie bei ${n(V, 0)} Stk/Jahr`)), h('div', { class: 'v' }, eur(m.cost)), h('div', { style: { fontSize: '12px', color: 'var(--t400)' } }, tr(`je Fahrzeugsatz · ${pct(m.cost, proto.cost)} ggü. Prototyp`))),
      h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Prototyp (CCBOM)'), h('div', { class: 'v' }, eur(proto.cost)), h('div', { class: 'mut', style: { fontSize: '12px' } }, `${kg(proto.em, 2)} kg CO2e`)),
      h('div', { class: 'tile' }, h('div', { class: 'label' }, 'CO2e in Serie'), h('div', { class: 'v' }, kg(m.em, 2), h('small', null, 'kg')), h('div', { class: 'mut', style: { fontSize: '12px' } }, tr(`${pct(m.em, proto.em)} ggü. Prototyp`))),
      h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Lernkurve'), h('div', { class: 'v' }, `${n(m.lc * 100, 0)}`, h('small', null, '%')), h('div', { class: 'mut', style: { fontSize: '12px' } }, tr(`der Prototyp-Zeit im Schnitt über ${n(m.N, 0)} Stück`)))));
    resHost.append(h('div', { class: 'cols c2e' },
      h('div', { class: 'card stack' }, h('header', null, h('h3', null, 'Stückkosten nach Stückzahl'), h('span', { class: 'mut', style: { fontSize: '12px' } }, 'Stück pro Jahr, logarithmisch')), lineChart(curve, proto, V)),
      h('div', { class: 'card stack' }, h('h3', null, 'Wo die Kosten bleiben'),
        h('div', { class: 'tablewrap' }, h('table', { class: 't' },
          h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, 'Prototyp'), h('th', { class: 'num' }, tr(`Serie ${n(V, 0)}`)), h('th', { class: 'num' }, 'Δ'))),
          h('tbody', null, cats.map(([k, l]) => h('tr', null, h('td', null, l), h('td', { class: 'num' }, eur(proto.cats[k].cost)), h('td', { class: 'num' }, eur(m.cats[k].cost)), h('td', { class: 'num mut' }, pct(m.cats[k].cost, proto.cats[k].cost))))),
          h('tfoot', null, h('tr', null, h('td', null, 'Summe'), h('td', { class: 'num' }, eur(proto.cost)), h('td', { class: 'num' }, eur(m.cost)), h('td', { class: 'num' }, pct(m.cost, proto.cost)))))),
        h('p', { class: 'mut', style: { fontSize: '12px' } }, tr(`Mengenrabatt ${n(m.d * 100, 0)} % · Werkzeug ${eur(m.cats.t.cost)} je Satz`)))));
    resHost.append(h('details', { class: 'card' }, h('summary', { style: { cursor: 'pointer' } }, 'So rechnet das Modell'),
      h('ul', { class: 'ink2', style: { fontSize: '13px', margin: '10px 0 0', paddingLeft: '18px', display: 'grid', gap: '4px' } },
        h('li', null, 'Material: Prototyp-Kosten × (1 − Mengenrabatt) × (1 − weniger Verschnitt); CO2e × (1 − weniger Verschnitt). Kaufteile nur mit Rabatt.'),
        h('li', null, 'Prozesse je Teil: Prototyp-Kosten × Lernkurve × (1 − Automatisierung) × Verfahrensfaktor. Lernkurve nach Wright: Mittelwert von n^log2(Lernrate) über alle Stück der Laufzeit.'),
        h('li', null, 'Rüsten und Programmieren: Prototyp-Kosten × Verfahrensfaktor / Losgröße.'),
        h('li', null, 'Tooling: Serienwerkzeug × Anzahl nötiger Werkzeuge / Gesamtstückzahl. Das Prototyp-Tooling fällt weg.'),
        h('li', null, 'Overhead: Anteil der Prototyp-Werte. Prozess-CO2e skaliert mit der Prozesszeit.'))));
  }
  function draw() { drawResults(); }
  await loadParts();
  drawResults(); drawProcs();
}

function lineChart(curve, proto, V) {
  const cs = getComputedStyle(document.documentElement);
  const c = (k) => cs.getPropertyValue(k).trim();
  const W = 560, H = 260, L = 64, R = 16, T = 14, B = 34;
  const xs = (v) => L + ((Math.log10(v) - 0) / (Math.log10(VOLUMES[VOLUMES.length - 1]))) * (W - L - R);
  const maxY = Math.max(proto.cost, ...curve.map((p) => p.cost)) * 1.1 || 1;
  const ys = (y) => T + (1 - y / maxY) * (H - T - B);
  const el = (tag, a, ...k) => { const e = document.createElementNS(SVGNS, tag); Object.entries(a).forEach(([x, y]) => e.setAttribute(x, y)); k.forEach((z) => e.append(z instanceof Node ? z : document.createTextNode(z))); return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Stückkosten nach Stückzahl') });
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const y = (maxY / ticks) * i;
    svg.append(el('line', { x1: L, x2: W - R, y1: ys(y), y2: ys(y), stroke: c('--line'), 'stroke-width': 1 }),
      el('text', { x: L - 8, y: ys(y) + 4, 'text-anchor': 'end', 'font-size': 11, fill: c('--mut'), 'font-family': c('--font-mono') }, n(y, 0) + ' €'));
  }
  VOLUMES.forEach((v) => svg.append(el('text', { x: xs(v), y: H - 12, 'text-anchor': 'middle', 'font-size': 11, fill: c('--mut'), 'font-family': c('--font-mono') }, v >= 1000 ? `${n(v / 1000, 0)}k` : String(v))));
  svg.append(el('line', { x1: L, x2: W - R, y1: ys(proto.cost), y2: ys(proto.cost), stroke: c('--mut'), 'stroke-width': 1.5, 'stroke-dasharray': '4 4' }),
    el('text', { x: W - R, y: ys(proto.cost) - 6, 'text-anchor': 'end', 'font-size': 11, fill: c('--ink2') }, tr('Prototyp (CCBOM)')));
  const d = curve.map((p, i) => `${i ? 'L' : 'M'}${xs(p.v)},${ys(p.cost)}`).join(' ');
  svg.append(el('path', { d, fill: 'none', stroke: c('--ink'), 'stroke-width': 2 }));
  curve.forEach((p) => {
    const dot = el('circle', { cx: xs(p.v), cy: ys(p.cost), r: 4.5, fill: c('--ink'), stroke: c('--surf'), 'stroke-width': 2 });
    const t = el('title', {}, `${n(p.v, 0)} Stk/Jahr: ${eur(p.cost)} · ${kg(p.em, 2)} kg CO2e`); dot.append(t); svg.append(dot);
  });
  const vx = xs(Math.min(Math.max(V, 1), VOLUMES[VOLUMES.length - 1]));
  svg.append(el('line', { x1: vx, x2: vx, y1: T, y2: H - B, stroke: c('--accent'), 'stroke-width': 1.5 }));
  return h('div', { class: 'chartbox' }, svg);
}

// ---------- trade-off editor
async function tradeoffEditor(host, sc, tree) {
  const d = Object.assign({ type: 'tradeoff', variants: [] }, sc.data);
  const save = debounce(async () => { if (sc.deleted) return; const r = await api(`/scenarios/${sc.id}`, { method: 'PUT', body: { name: sc.name, data: d }, quiet: [404] }).catch(() => null); if (r) { sc.updated_at = r.updated_at; sc.updated_by = r.updated_by; } }, 500);
  await header(host, sc, { save });
  const res = h('div', { class: 'card stack' });
  const edit = h('div', { class: 'card stack' });
  host.append(h('div', { class: 'stack' }, res, edit));
  const partOpts = [['', '— aus dem CCBOM übernehmen —'], ...tree.parts.filter((p) => !p.pending_delete).map((p) => [p.id, `${p.part_no || tr('neu')} · ${p.part}`])];
  async function fromPart(v, id) {
    const r = await api(`/projects/${state.pid}/scope-lines?part_id=${id}`);
    const p = r.parts[0]; if (!p) return;
    const t = prototype([Object.assign({}, p, { quantity: 1 })]);
    Object.assign(v, { part_id: p.id, name: v.name || p.part, cost: Math.round(t.cost * 100) / 100, em: Math.round(t.em * 1000) / 1000, mass: p.mass || v.mass || 0 });
  }
  function drawEdit() {
    edit.innerHTML = '';
    edit.append(h('header', null, h('h3', null, 'Varianten'), h('button', { class: 'btn sm', onclick: () => { d.variants.push({ name: tr(`Variante ${String.fromCharCode(65 + d.variants.length)}`), cost: 0, em: 0, mass: 0, note: '' }); save(); drawEdit(); drawRes(); } }, icon('plus'), 'Variante')),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Die erste Variante ist die Basis. Werte je Stück; aus dem CCBOM übernehmen oder für eine Alternative schätzen (z. B. Alu-Frästeil statt CFK-Laminat).'));
    d.variants.forEach((v, i) => {
      const nameIn = inp(v.name || ''); nameIn.addEventListener('change', () => { v.name = nameIn.value; save(); drawRes(); });
      const ni = (k) => { const x = inp(v[k] ?? '', { numeric: true, inputmode: 'decimal' }); x.addEventListener('input', () => { v[k] = num(x.value); save(); drawRes(); }); return x; };
      const pick = sel(v.part_id || '', partOpts, { onchange: async (e) => { if (e.target.value) { await fromPart(v, +e.target.value); save(); drawEdit(); drawRes(); } } });
      const note = inp(v.note || '', { placeholder: 'Annahmen, Quelle' }); note.addEventListener('change', () => { v.note = note.value; save(); });
      edit.append(h('div', { class: 'stack', style: { gap: '8px', paddingTop: i ? '12px' : 0, borderTop: i ? '1px solid var(--line)' : 0 } },
        h('div', { class: 'grid3' }, field(i === 0 ? tr('Name (Basis)') : 'Name', nameIn), h('div', { style: { gridColumn: 'span 2' } }, field('Aus Part übernehmen', pick))),
        h('div', { class: 'grid4' }, field('Kosten € je Stück', ni('cost')), field('CO2e kg je Stück', ni('em')), field('Masse kg je Stück', ni('mass')),
          h('div', { style: { alignSelf: 'end' } }, h('button', { class: 'btn ghost danger sm', onclick: () => { d.variants.splice(i, 1); save(); drawEdit(); drawRes(); } }, icon('trash'), 'Entfernen'))),
        field('Notiz', note)));
    });
  }
  function drawRes() {
    res.innerHTML = '';
    res.append(h('h3', null, 'Vergleich'));
    if (d.variants.length < 2) { res.append(h('p', { class: 'mut' }, 'Leg mindestens zwei Varianten an.')); return; }
    const b = d.variants[0];
    res.append(h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Variante'), h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'CO2e kg'), h('th', { class: 'num' }, 'Masse kg'), h('th', { class: 'num' }, 'Δ Masse'), h('th', { class: 'num' }, '€ je g gespart'), h('th', { class: 'num' }, 'g CO2e je g gespart'))),
      h('tbody', null, d.variants.map((v, i) => {
        const dm = (num(b.mass) - num(v.mass)) * 1000;
        const dc = num(v.cost) - num(b.cost), de = num(v.em) - num(b.em);
        return h('tr', null, h('td', null, v.name, i === 0 ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, 'Basis') : null),
          h('td', { class: 'num' }, eur(v.cost)), h('td', { class: 'num' }, kg(v.em, 2)), h('td', { class: 'num' }, n(v.mass, 3)),
          h('td', { class: 'num' }, i ? `${dm >= 0 ? '−' : '+'}${n(Math.abs(dm), 0)} g` : '–'),
          h('td', { class: 'num' }, i && dm > 0 ? `${n(dc / dm, 2)} €` : '–'), h('td', { class: 'num' }, i && dm > 0 ? `${n((de * 1000) / dm, 0)} g` : '–'));
      })))));
    const best = d.variants.slice(1).map((v) => ({ v, dm: (num(b.mass) - num(v.mass)) * 1000, dc: num(v.cost) - num(b.cost), de: num(v.em) - num(b.em) }));
    res.append(h('ul', { class: 'ink2', style: { fontSize: '13px', margin: 0, paddingLeft: '18px', display: 'grid', gap: '4px' } }, best.map((x) =>
      h('li', null, h('b', null, x.v.name + ': '), tr(`${x.dm >= 0 ? 'spart' : 'kostet zusätzlich'} ${n(Math.abs(x.dm), 0)} g, ${x.dc >= 0 ? 'kostet' : 'spart'} ${eur(Math.abs(x.dc))} und ${x.de >= 0 ? 'verursacht' : 'spart'} ${kg(Math.abs(x.de), 2)} kg CO2e je Stück.`)))));
  }
  drawEdit(); drawRes();
}
