// Charts page: Sankey (system → assembly → category), hot-spot treemap, heatmap.
// Hand-built SVG so it works offline and exports cleanly. Colours are resolved from the
// theme tokens at render time, so exported files keep them.
import { state, h, api, pageHead, icon, eur, eur0, kg, n, tr, load, save, toast } from './core.js';
import { render3d } from './cad3d.js';

const CATS = ['m', 'p', 'f', 't', 'o'];
const CAT_NAME = { m: 'Material', p: 'Prozesse', f: 'Fastener', t: 'Tooling', o: 'Overhead' };
// Categorical slots 1-5 of the validated reference palette (adjacent pairs pass CVD and normal-vision checks).
const CAT_LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'];
const CAT_DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'];
const SVGNS = 'http://www.w3.org/2000/svg';

let ui = Object.assign({ metric: 'em', scope: 'required', view: 'sankey', split: 'median' }, load('ccbom.charts', {}));
const keep = () => save('ccbom.charts', ui);

function isDark() {
  const t = document.documentElement.getAttribute('data-theme');
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k) => cs.getPropertyValue(k).trim();
  const dark = isDark();
  return { dark, ink: v('--ink'), ink2: v('--ink2'), mut: v('--mut'), line: v('--line'), surf: v('--surf'), bg: v('--bg'),
    node: dark ? '#A9B2BC' : '#333B47', cat: dark ? CAT_DARK : CAT_LIGHT,
    seqLo: dark ? '#232932' : '#F6E3E2', seqHi: dark ? '#FF6259' : '#B81A15',
    font: v('--font-txt') || 'sans-serif', mono: v('--font-mono') || 'monospace' };
}
function mix(a, b, t) {
  const p = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
function el(tag, attrs, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) e.setAttribute(k, v);
  kids.flat().forEach((k) => k != null && e.append(k instanceof Node ? k : document.createTextNode(String(k))));
  return e;
}
const val = (x) => (ui.metric === 'em' ? x.em : x.cost);
const fmt = (v) => (ui.metric === 'em' ? `${kg(v, v < 10 ? 2 : 1)} kg CO2e` : eur(v));
const asmLabel = (p) => (p.sub_assembly ? `${p.assembly} / ${p.sub_assembly}` : p.assembly) || '–';

// ---------- tooltip
let tip;
function showTip(e, html) {
  if (!tip) { tip = h('div', { class: 'charttip', role: 'tooltip' }); document.body.append(tip); }
  tip.innerHTML = ''; tip.append(...html); tip.hidden = false;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);
  const y = Math.min(e.clientY + 14, window.innerHeight - tip.offsetHeight - 10);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
function hideTip() { if (tip) tip.hidden = true; }
function hover(node, lines) {
  node.addEventListener('mousemove', (e) => showTip(e, lines()));
  node.addEventListener('mouseleave', hideTip);
}

// ---------- page
// Diagramme für das Supporting Material File: Sankey (CO2e und Kosten) und Make/Buy-Matrix, direkt aus den Daten
export async function supportingFigures(scope = 'required') {
  const data = await api(`/projects/${state.pid}/analytics?scope=${scope}`);
  const keepMetric = ui.metric;
  const out = [];
  const fig = (title, node, note) => h('figure', { class: 'sm-fig sm-wide' }, h('h3', null, title), node, note ? h('figcaption', null, note) : null);
  for (const [metric, label] of [['em', 'CO2e'], ['cost', 'Kosten']]) {
    ui.metric = metric;
    const parts = data.parts.filter((p) => val(p) > 0);
    if (parts.length) { const box = h('div', { class: 'chartbox' }); box.append(sankey(parts, 860)); out.push(fig(`Sankey: Wohin fließen die ${label === 'CO2e' ? 'CO2e-Emissionen' : 'Kosten'}?`, box, 'System → Baugruppe → Kategorie')); }
  }
  ui.metric = keepMetric;
  const mp = data.parts.filter((p) => p.cost > 0 && p.em > 0);
  if (mp.length) { const box = h('div', { class: 'chartbox' }); renderMatrix(box, mp, data.parts.filter((p) => p.cost > 0 && !(p.em > 0)).length); out.push(fig('Make/Buy-Matrix', box, 'Einordnung der Parts nach Kosten und CO2e, Punktgröße = Masse')); }
  return out;
}

export async function renderCharts(page) {
  page.append(pageHead('Auswertung', 'Diagramme', null));
  const host = h('div', { class: 'stack' });
  page.append(host);
  const data = await api(`/projects/${state.pid}/analytics?scope=${ui.scope}`);
  const seg = (key, opts, after) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: ui[key] === v ? 'on' : '', 'aria-pressed': String(ui[key] === v),
    onclick: async () => { ui[key] = v; keep(); if (after) await after(); else draw(); } }, l)));
  const reload = async () => { page.innerHTML = ''; await renderCharts(page); };
  const chartHost = h('div', { class: 'card chartcard' });
  host.append(h('div', { class: 'toolbar' },
    seg('view', [['sankey', 'Sankey'], ['treemap', 'Hot-Spots'], ['heatmap', 'Heatmap'], ['matrix', 'Make/Buy-Matrix'], ['3d', '3D-Modell']]),
    seg('metric', [['em', 'CO2e'], ['cost', 'Kosten']]),
    seg('scope', [['required', `Pflicht-Systeme (${data.required.join(' + ')})`], ['all', 'Alle Systeme']], reload),
    seg('split', [['median', 'Grenze: Median'], ['mean', 'Grenze: Mittelwert']]),
    h('span', { style: { flex: 1 } }),
    h('button', { class: 'btn sm', onclick: () => exportChart('png') }, icon('download'), 'PNG'),
    h('button', { class: 'btn sm', onclick: () => exportChart('svg') }, icon('download'), 'SVG')),
  chartHost);

  function draw() {
    hideTip();
    host.querySelectorAll('.seg').forEach((sg) => sg.querySelectorAll('button').forEach((b) => b.classList.remove('on')));
    // re-mark active buttons
    const marks = { view: ui.view, metric: ui.metric, scope: ui.scope, split: ui.split };
    const segs = host.querySelectorAll('.toolbar .seg');
    [['view', ['sankey', 'treemap', 'heatmap', 'matrix', '3d']], ['metric', ['em', 'cost']], ['scope', ['required', 'all']], ['split', ['median', 'mean']]].forEach(([k, vals], i) => {
      segs[i].querySelectorAll('button').forEach((b, j) => { const on = vals[j] === marks[k]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    });
    chartHost.innerHTML = '';
    segs[2].hidden = ui.view === '3d';
    segs[1].hidden = ui.view === 'matrix'; // the matrix always shows both cost and CO2e
    segs[3].hidden = ui.view !== 'matrix';
    if (ui.view === '3d') { render3d(chartHost, { metric: ui.metric }); return; }
    if (ui.view === 'matrix') { renderMatrix(chartHost, data.parts.filter((p) => p.cost > 0 && p.em > 0), data.parts.filter((p) => p.cost > 0 && !(p.em > 0)).length); return; }
    const parts = data.parts.filter((p) => val(p) > 0);
    const total = parts.reduce((a, p) => a + val(p), 0);
    if (!parts.length) {
      chartHost.append(h('div', { class: 'empty' }, h('h3', null, ui.metric === 'em' ? 'Noch kein CO2e erfasst' : 'Noch keine Kosten erfasst'),
        h('p', null, ui.scope === 'required' ? 'In den Pflicht-Systemen sind noch keine Werte eingetragen. Schalte auf „Alle Systeme“ oder fülle die Parts aus.' : 'Sobald Parts Werte haben, erscheinen hier die Diagramme.'),
        ui.scope === 'required' ? h('button', { class: 'btn', onclick: async () => { ui.scope = 'all'; keep(); await reload(); } }, 'Alle Systeme anzeigen') : null));
      return;
    }
    const title = { sankey: 'Wohin fließen {x}?', treemap: 'Hot-Spots: welche Parts treiben {x}?', heatmap: 'Assemblies × Kategorien: {x}' }[ui.view];
    const what = ui.metric === 'em' ? 'die CO2e-Emissionen' : 'die Kosten';
    chartHost.append(h('header', null, h('h2', null, tr(title).replace('{x}', tr(what))), h('span', { class: 'mono mut' }, tr('Gesamt') + ' ' + fmt(total))));
    const box = h('div', { class: 'chartbox' });
    chartHost.append(box);
    const w = Math.max(640, Math.min(box.clientWidth || chartHost.clientWidth - 40, 1400));
    if (ui.view === 'sankey') box.append(sankey(parts, w));
    else if (ui.view === 'treemap') box.append(treemap(parts, w));
    else box.append(heatmap(parts, w));
    chartHost.append(tableView(parts, total));
  }
  draw();
  const onTheme = () => draw();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onTheme);
}

// ---------- Sankey: system → assembly → category
function sankey(parts, W) {
  const c = palette();
  const TOP = 12;
  const byAsm = new Map();
  for (const p of parts) {
    const k = `${p.system}|${asmLabel(p)}`;
    const a = byAsm.get(k) || { sys: p.system, name: asmLabel(p), v: 0, cats: Object.fromEntries(CATS.map((x) => [x, 0])) };
    a.v += val(p); CATS.forEach((x) => { a.cats[x] += ui.metric === 'em' ? p.split[x].em : p.split[x].cost; });
    byAsm.set(k, a);
  }
  let asms = [...byAsm.values()].sort((a, b) => b.v - a.v);
  if (asms.length > TOP) {
    const rest = asms.slice(TOP);
    const bySys = {};
    rest.forEach((a) => { const r = bySys[a.sys] = bySys[a.sys] || { sys: a.sys, name: tr(`Weitere ${a.sys}`), v: 0, cats: Object.fromEntries(CATS.map((x) => [x, 0])), n: 0, other: true }; r.v += a.v; r.n++; CATS.forEach((x) => { r.cats[x] += a.cats[x]; }); });
    asms = asms.slice(0, TOP).concat(Object.values(bySys).sort((a, b) => b.v - a.v));
  }
  const systems = [...new Set(asms.map((a) => a.sys))].map((s) => ({ id: 's:' + s, name: s, v: asms.filter((a) => a.sys === s).reduce((x, a) => x + a.v, 0) })).sort((a, b) => b.v - a.v);
  // keep assemblies grouped by system order to limit crossings
  asms.sort((a, b) => systems.findIndex((s) => s.name === a.sys) - systems.findIndex((s) => s.name === b.sys) || b.v - a.v);
  const cats = CATS.map((x, i) => ({ id: 'c:' + x, key: x, idx: i, name: tr(CAT_NAME[x]), v: asms.reduce((s, a) => s + a.cats[x], 0) })).filter((x) => x.v > 0);
  const total = systems.reduce((s, x) => s + x.v, 0);
  const H = Math.max(360, Math.min(720, 28 * asms.length + 80));
  const padT = 16, padB = 16, nodeW = 12, gap = 8;
  const colX = [170, Math.round(W * 0.48), W - 190];
  const scale = (H - padT - padB - gap * (Math.max(asms.length, systems.length, cats.length) - 1)) / total;
  const place = (list) => { let y = padT; const used = list.reduce((s, x) => s + x.v * scale, 0) + gap * (list.length - 1); y = padT + (H - padT - padB - used) / 2; list.forEach((x) => { x.y = y; x.h = Math.max(1.5, x.v * scale); y += x.h + gap; x.out = 0; x.in = 0; }); };
  place(systems); place(asms); place(cats);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Sankey-Diagramm'), style: `font-family:${c.font};max-width:${W}px` });
  svg.append(el('rect', { x: 0, y: 0, width: W, height: H, fill: c.surf }));
  const links = el('g', { fill: 'none' });
  svg.append(links);
  const band = (x0, y0, x1, y1, wdt, color, tipFn) => {
    const xm = (x0 + x1) / 2;
    const path = el('path', { d: `M${x0},${y0 + wdt / 2} C${xm},${y0 + wdt / 2} ${xm},${y1 + wdt / 2} ${x1},${y1 + wdt / 2}`, stroke: color, 'stroke-width': Math.max(1, wdt), 'stroke-opacity': 0.35 });
    path.addEventListener('mouseenter', () => path.setAttribute('stroke-opacity', 0.65));
    path.addEventListener('mouseleave', () => path.setAttribute('stroke-opacity', 0.35));
    hover(path, tipFn);
    links.append(path);
  };
  // system → assembly (neutral)
  for (const a of asms) {
    const s = systems.find((x) => x.name === a.sys);
    const wdt = a.v * scale;
    band(colX[0] + nodeW, s.y + s.out, colX[1], a.y + a.in, wdt, c.node, () => [h('b', null, `${a.sys} → ${a.name}`), h('div', null, fmt(a.v))]);
    s.out += wdt; a.in += wdt;
  }
  // assembly → category (category colour)
  for (const a of asms) {
    for (const ct of cats) {
      const v = a.cats[ct.key];
      if (v <= 0) continue;
      const wdt = v * scale;
      band(colX[1] + nodeW, a.y + a.out, colX[2], ct.y + ct.in, wdt, c.cat[ct.idx], () => [h('b', null, `${a.name} → ${ct.name}`), h('div', null, `${fmt(v)} · ${n((v / a.v) * 100, 0)} %`)]);
      a.out += wdt; ct.in += wdt;
    }
  }
  const label = (x, y, anchor, main, sub) => el('text', { x, y, 'text-anchor': anchor, 'dominant-baseline': 'middle', fill: c.ink, 'font-size': 12, stroke: c.surf, 'stroke-width': 4, 'stroke-linejoin': 'round', 'paint-order': 'stroke', 'pointer-events': 'none' },
    main, sub ? el('tspan', { fill: c.mut, 'font-family': c.mono, 'font-size': 11, dx: 6 }, sub) : null);
  const nodes = el('g');
  svg.append(nodes);
  systems.forEach((s) => { const r = el('rect', { x: colX[0], y: s.y, width: nodeW, height: s.h, rx: 2, fill: c.node }); hover(r, () => [h('b', null, `${s.name} · ${tr(data_sys(s.name))}`), h('div', null, fmt(s.v))]); nodes.append(r, label(colX[0] - 8, s.y + s.h / 2, 'end', s.name, `${n((s.v / total) * 100, 0)} %`)); });
  asms.forEach((a) => { const r = el('rect', { x: colX[1], y: a.y, width: nodeW, height: a.h, rx: 2, fill: c.node }); hover(r, () => [h('b', null, a.name), h('div', null, fmt(a.v)), a.other ? h('div', { class: 'mut' }, tr(`${a.n} kleinere Assemblies`)) : null]); nodes.append(r, a.h >= 9 ? label(colX[1] + nodeW + 6, a.y + a.h / 2, 'start', a.name.length > 30 ? a.name.slice(0, 29) + '…' : a.name, null) : null); });
  cats.forEach((ct) => { const r = el('rect', { x: colX[2], y: ct.y, width: nodeW, height: ct.h, rx: 2, fill: c.cat[ct.idx] }); hover(r, () => [h('b', null, ct.name), h('div', null, `${fmt(ct.v)} · ${n((ct.v / total) * 100, 0)} %`)]); nodes.append(r, label(colX[2] + nodeW + 8, ct.y + ct.h / 2, 'start', ct.name, `${n((ct.v / total) * 100, 0)} %`)); });
  return svg;
}
function data_sys(code) { return (state.meta?.systems || {})[code] || code; }

// ---------- squarified treemap
function squarify(items, x, y, w, hgt) {
  const out = [];
  const sum = items.reduce((s, i) => s + i.v, 0);
  if (!sum || w <= 0 || hgt <= 0) return out;
  const scale = (w * hgt) / sum;
  let rest = items.map((i) => ({ ...i, a: i.v * scale })).filter((i) => i.a > 0);
  let rx = x, ry = y, rw = w, rh = hgt;
  const worst = (row, len) => { const s = row.reduce((t, r) => t + r.a, 0); const mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a)); return Math.max((len * len * mx) / (s * s), (s * s) / (len * len * mn)); };
  while (rest.length) {
    const len = Math.min(rw, rh);
    let row = [rest[0]], i = 1;
    while (i < rest.length && worst(row.concat(rest[i]), len) <= worst(row, len)) { row.push(rest[i]); i++; }
    const s = row.reduce((t, r) => t + r.a, 0);
    if (rw >= rh) { const cw = s / rh; let cy = ry; row.forEach((r) => { const ch = r.a / cw; out.push({ ...r, x: rx, y: cy, w: cw, h: ch }); cy += ch; }); rx += cw; rw -= cw; }
    else { const ch = s / rw; let cx = rx; row.forEach((r) => { const cw = r.a / ch; out.push({ ...r, x: cx, y: ry, w: cw, h: ch }); cx += cw; }); ry += ch; rh -= ch; }
    rest = rest.slice(i);
  }
  return out;
}

function treemap(parts, W) {
  const c = palette();
  const H = Math.round(Math.min(720, Math.max(420, W * 0.55)));
  const groups = new Map();
  for (const p of parts) { const k = `${p.system} · ${asmLabel(p)}`; const g = groups.get(k) || { name: k, v: 0, items: [] }; g.v += val(p); g.items.push({ v: val(p), p }); groups.set(k, g); }
  const glist = [...groups.values()].sort((a, b) => b.v - a.v);
  const total = glist.reduce((s, g) => s + g.v, 0);
  const maxShare = Math.max(...parts.map((p) => val(p) / total));
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Hot-Spot-Karte'), style: `font-family:${c.font};max-width:${W}px` });
  svg.append(el('rect', { x: 0, y: 0, width: W, height: H, fill: c.surf }));
  const legendH = 34;
  const rects = squarify(glist.map((g) => ({ v: g.v, g })), 0, 0, W, H - legendH);
  for (const r of rects) {
    const g = r.g;
    const head = r.h > 40 && r.w > 70 ? 18 : 0;
    const inner = squarify(g.items.sort((a, b) => b.v - a.v), r.x + 2, r.y + head + 2, r.w - 4, r.h - head - 4);
    const gg = el('g');
    gg.append(el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: c.surf, stroke: c.line }));
    if (head) gg.append(el('text', { x: r.x + 6, y: r.y + 12, fill: c.ink2, 'font-size': 11, 'font-family': c.mono }, clip(g.name, r.w - 12, 6.4)));
    for (const it of inner) {
      const share = it.v / total;
      const t = Math.pow(share / maxShare, 0.5);
      const fill = mix(c.seqLo, c.seqHi, t);
      const cell = el('rect', { x: it.x + 1, y: it.y + 1, width: Math.max(0, it.w - 2), height: Math.max(0, it.h - 2), rx: 2, fill, style: 'cursor:pointer' });
      hover(cell, () => [h('b', null, it.p.part), h('div', { class: 'mono' }, it.p.part_no || tr('neu')), h('div', null, `${fmt(it.v)} · ${n(share * 100, 1)} %`), h('div', { class: 'mut' }, `${tr(it.p.makebuy === 'm' ? 'Made Part' : 'Bought Part')} · ${tr('Menge')} ${n(it.p.quantity)}`)]);
      cell.addEventListener('click', () => { hideTip(); window.dispatchEvent(new CustomEvent('ccbom:part', { detail: it.p.id })); });
      gg.append(cell);
      if (it.w > 60 && it.h > 30) {
        const light = t > 0.55;
        const col = light ? '#FFFFFF' : c.ink;
        gg.append(el('text', { x: it.x + 6, y: it.y + 16, fill: col, 'font-size': 11.5, 'pointer-events': 'none' }, clip(it.p.part, it.w - 12, 6.6)),
          el('text', { x: it.x + 6, y: it.y + 30, fill: col, 'font-size': 10.5, 'font-family': c.mono, 'pointer-events': 'none', opacity: 0.85 }, `${n(share * 100, 1)} %`));
      }
    }
    svg.append(gg);
  }
  // legend: sequential scale
  const lg = el('g', { transform: `translate(0, ${H - legendH + 10})` });
  const defs = el('defs');
  const grad = el('linearGradient', { id: 'hotgrad', x1: 0, x2: 1 });
  [0, 0.25, 0.5, 0.75, 1].forEach((s) => grad.append(el('stop', { offset: s, 'stop-color': mix(c.seqLo, c.seqHi, s) })));
  defs.append(grad); svg.append(defs);
  lg.append(el('text', { x: 0, y: 11, fill: c.mut, 'font-size': 11 }, tr('Anteil je Part')),
    el('rect', { x: 100, y: 2, width: 160, height: 12, rx: 2, fill: 'url(#hotgrad)' }),
    el('text', { x: 266, y: 11, fill: c.mut, 'font-size': 11, 'font-family': c.mono }, `0 – ${n(maxShare * 100, 1)} %`),
    el('text', { x: W, y: 11, fill: c.mut, 'font-size': 11, 'text-anchor': 'end' }, tr('Fläche = Anteil · Klick öffnet das Part')));
  svg.append(lg);
  return svg;
}
function clip(s, px, cw) { const max = Math.floor(px / cw); return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '…' : s; }

// ---------- heatmap: assemblies × categories
function heatmap(parts, W) {
  const c = palette();
  const byAsm = new Map();
  for (const p of parts) {
    const k = `${p.system} · ${asmLabel(p)}`;
    const a = byAsm.get(k) || { name: k, v: 0, cats: Object.fromEntries(CATS.map((x) => [x, 0])) };
    a.v += val(p); CATS.forEach((x) => { a.cats[x] += ui.metric === 'em' ? p.split[x].em : p.split[x].cost; });
    byAsm.set(k, a);
  }
  const rows = [...byAsm.values()].sort((a, b) => b.v - a.v).slice(0, 18);
  const max = Math.max(...rows.flatMap((r) => CATS.map((x) => r.cats[x])), 1e-9);
  const labelW = Math.min(300, W * 0.32), cellH = 30, headH = 28, totalW = 110;
  const cellW = (W - labelW - totalW) / CATS.length;
  const H = headH + rows.length * cellH + 8;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Heatmap'), style: `font-family:${c.font};max-width:${W}px` });
  svg.append(el('rect', { x: 0, y: 0, width: W, height: H, fill: c.surf }));
  CATS.forEach((x, i) => svg.append(el('text', { x: labelW + i * cellW + cellW / 2, y: 18, 'text-anchor': 'middle', fill: c.mut, 'font-size': 11, 'font-family': c.mono, 'letter-spacing': '0.06em' }, tr(CAT_NAME[x]).toUpperCase())));
  svg.append(el('text', { x: W - 8, y: 18, 'text-anchor': 'end', fill: c.mut, 'font-size': 11, 'font-family': c.mono }, tr('SUMME')));
  rows.forEach((r, ri) => {
    const y = headH + ri * cellH;
    svg.append(el('text', { x: labelW - 10, y: y + cellH / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle', fill: c.ink, 'font-size': 12 }, clip(r.name, labelW - 16, 6.6)));
    CATS.forEach((x, i) => {
      const v = r.cats[x];
      const t = v > 0 ? Math.pow(v / max, 0.5) : 0;
      const cell = el('rect', { x: labelW + i * cellW + 1, y: y + 1, width: cellW - 2, height: cellH - 2, rx: 2, fill: v > 0 ? mix(c.seqLo, c.seqHi, t) : c.bg });
      hover(cell, () => [h('b', null, r.name), h('div', null, `${tr(CAT_NAME[x])}: ${fmt(v)}`), h('div', { class: 'mut' }, `${n(r.v ? (v / r.v) * 100 : 0, 0)} % ${tr('des Assemblys')}`)]);
      svg.append(cell);
      if (v > 0 && cellW > 56) svg.append(el('text', { x: labelW + i * cellW + cellW / 2, y: y + cellH / 2, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: t > 0.55 ? '#FFFFFF' : c.ink, 'font-size': 11, 'font-family': c.mono, 'pointer-events': 'none' }, ui.metric === 'em' ? kg(v, v < 10 ? 2 : 0) : eur0(v)));
    });
    svg.append(el('text', { x: W - 8, y: y + cellH / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle', fill: c.ink, 'font-size': 11.5, 'font-family': c.mono }, ui.metric === 'em' ? kg(r.v, 1) : eur0(r.v)));
  });
  return svg;
}

// ---------- make/buy matrix: CO2e vs. production cost, split into four fields
const QUAD = {
  critical: { name: 'Kritisch, optimieren', hint: 'Redesign oder Outsourcing', color: '#D85A30', tint: 'rgba(250,236,231,.6)' },
  buy: { name: 'Buy empfohlen', hint: 'Eigenfertigung vermeiden', color: '#534AB7', tint: 'rgba(238,237,254,.6)' },
  make: { name: 'Make bevorzugt', hint: 'Eigenfertigung lohnt sich', color: '#3B6D11', tint: 'rgba(234,243,222,.5)' },
  either: { name: 'Make oder Buy', hint: 'Weitere Kriterien prüfen', color: '#0F6E56', tint: 'rgba(225,245,238,.5)' },
};
function quadOf(p, cx, ce) {
  const hiC = p.cost >= cx, hiE = p.em > 0 && p.em >= ce;
  return hiE ? (hiC ? 'critical' : 'buy') : (hiC ? 'make' : 'either');
}
function renderMatrix(host, parts, skipped = 0) {
  if (!parts.length) { host.append(h('div', { class: 'empty' }, h('h3', null, 'Noch nichts einzuordnen'), h('p', null, 'Die Matrix nimmt nur Parts auf, die Kosten und CO2e haben. Bought Parts tragen nach S 3.4.11 kein CO2e und fehlen deshalb.'))); return; }
  const pick = (a) => { const v = a.slice().sort((x, y) => x - y); return ui.split === 'mean' ? v.reduce((s, x) => s + x, 0) / v.length : (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2); };
  const cx = pick(parts.map((p) => p.cost)), ce = pick(parts.map((p) => p.em));
  const c = palette();
  const W = 860, H = 560, L = 70, R = 24, T = 20, B = 52, pw = W - L - R, ph = H - T - B;
  // log scales (costs and CO2e span several orders of magnitude); zero CO2e is placed on the floor line
  const minC = Math.min(...parts.map((p) => p.cost)), maxC = Math.max(...parts.map((p) => p.cost));
  const pe = parts.filter((p) => p.em > 0).map((p) => p.em);
  const minE = pe.length ? Math.min(...pe) : 1, maxE = pe.length ? Math.max(...pe) : 10;
  const lg = (v, lo, hi) => { const a = Math.log10(Math.max(lo, 1e-9)), b = Math.log10(Math.max(hi, lo * 1.0001)); return (Math.log10(Math.max(v, lo)) - a) / (b - a || 1); };
  const padC = Math.pow(maxC / minC || 1, 0.06), padE = Math.pow(maxE / minE || 1, 0.1);
  const loC = minC / padC, hiC2 = maxC * padC, loE = minE / padE / 1.6, hiE2 = maxE * padE;
  const X = (v) => L + lg(v, loC, hiC2) * pw, Y = (v) => T + ph - (v > 0 ? lg(v, loE, hiE2) : 0) * ph;
  const maxMass = Math.max(...parts.map((p) => p.mass || 0), 0);
  const rad = (p) => (maxMass > 0 && p.mass > 0 ? 3.5 + Math.sqrt(p.mass / maxMass) * 9 : 3.5);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': tr('Make/Buy-Matrix'), style: `font-family:${c.font};max-width:${W}px` });
  svg.append(el('rect', { x: 0, y: 0, width: W, height: H, fill: c.surf }));
  const xs = X(cx), ys = Y(ce);
  const dark = c.dark;
  const field = (x0, y0, x1, y1, q) => svg.append(el('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: QUAD[q].color, 'fill-opacity': dark ? 0.16 : 0.1 }));
  field(L, T, xs, ys, 'buy'); field(xs, T, L + pw, ys, 'critical'); field(L, ys, xs, T + ph, 'either'); field(xs, ys, L + pw, T + ph, 'make');
  svg.append(el('path', { d: `M${L} ${ys}H${L + pw}M${xs} ${T}V${T + ph}`, stroke: c.mut, 'stroke-dasharray': '5 3', fill: 'none' }));
  svg.append(el('path', { d: `M${L} ${T}V${T + ph}H${L + pw}`, stroke: c.ink2, 'stroke-width': 1.5, fill: 'none' }));
  const label = (x, y, anchor, q) => { svg.append(el('text', { x, y, 'text-anchor': anchor, fill: QUAD[q].color, 'font-size': 12.5, 'font-weight': 700 }, tr(QUAD[q].name)));
    svg.append(el('text', { x, y: y + 14, 'text-anchor': anchor, fill: c.mut, 'font-size': 10.5 }, tr(QUAD[q].hint))); };
  label(L + 10, T + 18, 'start', 'buy'); label(L + pw - 10, T + 18, 'end', 'critical'); label(L + 10, T + ph - 24, 'start', 'either'); label(L + pw - 10, T + ph - 24, 'end', 'make');
  svg.append(el('text', { x: L + pw / 2, y: H - 14, 'text-anchor': 'middle', fill: c.ink, 'font-size': 12.5, 'font-weight': 700 }, tr('Produktionskosten (log.)')));
  svg.append(el('text', { x: L - 8, y: T + 10, 'text-anchor': 'end', fill: c.mut, 'font-size': 10.5 }, tr('hoch')));
  svg.append(el('text', { x: L + 4, y: H - B + 16, fill: c.mut, 'font-size': 10.5 }, tr('niedrig')));
  svg.append(el('text', { x: L + pw, y: H - B + 16, 'text-anchor': 'end', fill: c.mut, 'font-size': 10.5 }, tr('hoch')));
  svg.append(el('text', { transform: `translate(18 ${T + ph / 2}) rotate(-90)`, 'text-anchor': 'middle', fill: c.ink, 'font-size': 12.5, 'font-weight': 700 }, tr('CO₂e-Emissionen (log.)')));
  svg.append(el('text', { x: xs + 4, y: T + ph - 6, fill: c.mut, 'font-size': 10 }, `${eur(cx)}`));
  svg.append(el('text', { x: L + pw - 4, y: ys - 4, 'text-anchor': 'end', fill: c.mut, 'font-size': 10 }, `${kg(ce, 2)} kg`));
  const sorted = parts.slice().sort((a, b) => (b.mass || 0) - (a.mass || 0)); // small dots on top
  const counts = { critical: 0, buy: 0, make: 0, either: 0 };
  for (const p of sorted) {
    const q = quadOf(p, cx, ce); counts[q]++;
    const dot = el('circle', { cx: X(p.cost), cy: Y(p.em), r: rad(p), fill: QUAD[q].color, 'fill-opacity': 0.8, stroke: p.makebuy === 'b' ? c.ink : c.surf, 'stroke-width': p.makebuy === 'b' ? 1.6 : 1, style: 'cursor:pointer' });
    hover(dot, () => [h('b', null, p.part), h('div', { class: 'mut' }, `${p.part_no || tr('neu')} · ${p.system} · ${tr(p.makebuy === 'b' ? 'Buy' : 'Make')}`),
      h('div', null, `${eur(p.cost)} · ${kg(p.em, 2)} kg CO2e${p.mass ? ' · ' + kg(p.mass, 2) + ' kg' : ''}`), h('div', { style: { color: QUAD[q].color, fontWeight: 600 } }, tr(QUAD[q].name))]);
    dot.addEventListener('click', () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: p.id })));
    svg.append(dot);
  }
  host.append(h('header', null, h('h2', null, tr('Make/Buy-Matrix: CO2e gegen Produktionskosten')), h('span', { class: 'mono mut' }, `${parts.length} Parts`)));
  const box = h('div', { class: 'chartbox' }); box.append(svg); host.append(box);
  // legend + counts
  host.append(h('div', { class: 'qleg' }, Object.keys(QUAD).map((q) => h('div', { class: 'qi' }, h('i', { style: { background: QUAD[q].color } }), h('b', null, tr(QUAD[q].name)), h('span', { class: 'mut' }, ` ${counts[q]} Parts · ${tr(QUAD[q].hint)}`)))));
  host.append(h('p', { class: 'mut', style: { fontSize: '12px', margin: '6px 4px 0' } },
    `${tr('Die Grenzen sind der')} ${ui.split === 'mean' ? tr('Mittelwert') : tr('Median')} ${tr('aller angezeigten Parts. Punktgröße = Masse der Material-Subparts, dicker dunkler Rand = bereits Buy. Nur Parts mit Kosten und CO2e werden eingeordnet.')}${skipped ? ' ' + skipped + ' ' + tr('Parts ohne CO2e (Bought Parts nach S 3.4.11 oder noch nicht gefüllt) fehlen deshalb.') : ''} ${tr('Die Matrix ist eine Orientierung, keine Entscheidung.')}`));
  // table: parts that sit in a field that disagrees with their current make/buy status, plus the critical ones
  const rec = (p) => { const q = quadOf(p, cx, ce); return { p, q }; };
  const rows = parts.map(rec).filter(({ p, q }) => q === 'critical' || (q === 'buy' && p.makebuy !== 'b') || (q === 'make' && p.makebuy === 'b')).sort((a, b) => (b.p.cost + b.p.em) - (a.p.cost + a.p.em)).slice(0, 30);
  host.append(h('details', { class: 'charttable', open: rows.length ? '' : null }, h('summary', null, tr('Prüfen: Parts, deren Feld nicht zur aktuellen Einstufung passt')),
    h('div', { class: 'tablewrap', style: { marginTop: '10px' } }, rows.length ? h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'Jetzt'), h('th', null, 'Matrix sagt'), h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'CO2e kg'))),
      h('tbody', null, rows.map(({ p, q }) => h('tr', { class: 'click', onclick: () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: p.id })) },
        h('td', { class: 'mono', style: { fontSize: '12px' } }, p.part_no || 'neu'), h('td', { class: 'wrap' }, p.part), h('td', null, p.makebuy === 'b' ? 'Buy' : 'Make'),
        h('td', { style: { color: QUAD[q].color, fontWeight: 600 } }, tr(QUAD[q].name)), h('td', { class: 'num' }, eur(p.cost)), h('td', { class: 'num' }, kg(p.em, 2)))))) : h('p', { class: 'mut' }, tr('Keine Abweichungen.')))));
}

// ---------- table view (accessibility + exact numbers)
function tableView(parts, total) {
  const top = parts.slice().sort((a, b) => val(b) - val(a)).slice(0, 25);
  let cum = 0;
  return h('details', { class: 'charttable' }, h('summary', null, tr('Als Tabelle: die 25 größten Parts')),
    h('div', { class: 'tablewrap', style: { marginTop: '10px' } }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'Assembly'), ...CATS.map((x) => h('th', { class: 'num' }, CAT_NAME[x])), h('th', { class: 'num' }, 'Summe'), h('th', { class: 'num' }, 'Kumuliert'))),
      h('tbody', null, top.map((p) => { cum += val(p); return h('tr', { class: 'click', onclick: () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: p.id })) },
        h('td', { class: 'mono', style: { fontSize: '12px' } }, p.part_no || 'neu'), h('td', { class: 'wrap' }, p.part), h('td', { class: 'mut', style: { fontSize: '12px' } }, `${p.system} · ${asmLabel(p)}`),
        ...CATS.map((x) => h('td', { class: 'num' }, ui.metric === 'em' ? kg(p.split[x].em, 2) : eur(p.split[x].cost))), h('td', { class: 'num' }, fmt(val(p))), h('td', { class: 'num mut' }, `${n((cum / total) * 100, 0)} %`)); })))));
}

// ---------- export
function exportChart(kind) {
  const cv = document.querySelector('.cad-stage canvas');
  if (ui.view === '3d') {
    if (!cv) { toast('Kein Diagramm zum Speichern.', true); return; }
    if (kind === 'svg') { toast('Das 3D-Modell lässt sich nur als PNG speichern.', true); return; }
    cv.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `CCBOM_3D_${ui.metric === 'em' ? 'CO2e' : 'Kosten'}.png` }); document.body.append(a); a.click(); a.remove(); }, 'image/png');
    return;
  }
  const svg = document.querySelector('.chartbox svg');
  if (!svg) { toast('Kein Diagramm zum Speichern.', true); return; }
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', SVGNS);
  const vb = svg.viewBox.baseVal;
  clone.setAttribute('width', vb.width); clone.setAttribute('height', vb.height);
  const xml = new XMLSerializer().serializeToString(clone);
  const name = `CCBOM_${ui.view}_${ui.metric === 'em' ? 'CO2e' : 'Kosten'}`;
  const dl = (url, file) => { const a = h('a', { href: url, download: file }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); };
  if (kind === 'svg') { dl(URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' })), name + '.svg'); return; }
  const img = new Image();
  img.onload = () => {
    const k = 2;
    const cv = h('canvas', { width: vb.width * k, height: vb.height * k });
    const ctx = cv.getContext('2d');
    ctx.scale(k, k); ctx.drawImage(img, 0, 0);
    cv.toBlob((b) => dl(URL.createObjectURL(b), name + '.png'), 'image/png');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
}
