// Process chains: every manufacturing technology as a standard sequence of single steps
// (FSG feedback: preparation, setup, machining, post-processing, inspection, assembly as separate lines).
import { state, h, api, icon, modal, field, inp, sel, toast, num, n, eur, kg, tr, confirmBox } from './core.js';
import { factorPicker } from './factorpicker.js';

const KINDS = [['labor', 'Arbeit'], ['machine', 'Maschine'], ['service', 'Fremdleistung'], ['tooling', 'Werkzeug (Tooling)']];
const TECH = { additive: 'Additiv', machining: 'Zerspanen', cutting: 'Schneiden', forming: 'Umformen', joining: 'Fügen', composite: 'Faserverbund', electronics: 'Elektronik', surface: 'Oberfläche', assembly: 'Montage', other: 'Sonstiges' };

// Safe formula: numbers, + - * / ( ) and the chain's input names only.
export function evalExpr(expr, vars) {
  const s = String(expr ?? '').trim().replace(/,/g, '.');
  if (!s) return 0;
  if (!/^[\w\s.+\-*/()<>=]+$/.test(s) || /[^<>=!]=[^=]|^=|=$/.test(s)) return NaN;
  const js = s.replace(/[A-Za-z_]\w*/g, (k) => (k in vars ? `(${Number(vars[k]) || 0})` : 'NaN'));
  try { const v = Function(`"use strict";return (${js});`)(); return Number.isFinite(v) ? v : NaN; } catch { return NaN; }
}

function findRate(lib, name, kind) {
  const rates = lib.rates || [];
  return rates.find((r) => r.name === name) || (kind === 'labor' ? rates.find((r) => r.kind === 'labor') : null);
}

// Turn a chain + inputs into subpart bodies for the API, plus a preview.
export function buildLines(chain, vars, lib) {
  const grid = num(lib.settings?.grid_factor || 0.441);
  return chain.steps.map((st) => {
    const name = tr(st.name).slice(0, 40);
    if (st.kind === 'tooling') {
      const toolCost = evalExpr(st.tool_cost, vars), parts = Math.max(evalExpr(st.parts, vars) || 1, 1);
      const costs = toolCost / parts;
      return { st, ok: Number.isFinite(costs), hours: null, costs, em: 0, zero: !toolCost,
        body: { type: 't', subtype: st.subtype, quantity: 1, comments: name, costs, emissions: 0,
          comments_costs: `${n(toolCost)} € / ${n(parts, 0)} Teile`.slice(0, 40), comments_emissions: '',
          calc: { mode: 'tooling', tool_cost: toolCost, parts, tool_emissions: 0, chain: chain.name } } };
    }
    if (st.kind === 'service') {
      const amount = evalExpr(st.amount, vars), price = evalExpr(st.price, vars), ds = st.ds || {};
      const costs = amount * price, em = amount * num(ds.factor);
      return { st, ok: Number.isFinite(costs) && Number.isFinite(em), hours: null, costs, em, zero: !amount,
        body: { type: 'p', subtype: st.subtype, quantity: 1, comments: name, costs, emissions: em,
          comments_costs: `${n(amount, 3)} ${ds.unit || ''} × ${n(price)} €`.slice(0, 40),
          comments_emissions: `${n(amount, 3)} ${ds.unit || ''} × ${n(ds.factor, 3)} kgCO2e ${ds.source === 'idemat' ? 'Idemat' : 'ecoinvent'}`.slice(0, 40),
          calc: { mode: 'factor', amount, price, unit: ds.unit, factor: num(ds.factor), factor_source: ds.source, factor_id: ds.id, factor_name: ds.name, chain: chain.name } } };
    }
    const hours = evalExpr(st.hours, vars);
    const r = findRate(lib, st.rate, st.kind);
    const rate = r ? num(r.cost_per_h) : 0, kw = st.kind === 'machine' && r ? num(r.power_kw) : 0;
    const dsAmount = st.ds ? evalExpr(st.ds_amount, vars) : 0, dsFactor = st.ds ? num(st.ds.factor) : 0;
    const costs = hours * rate;
    const em = st.ds_only ? dsAmount * dsFactor : hours * kw * grid + dsAmount * dsFactor;
    const te = st.kind === 'labor' ? '' : st.ds ? `${n(dsAmount, 3)} ${st.ds.unit} × ${n(dsFactor, 3)} kgCO2e ${st.ds.source === 'idemat' ? 'Idemat' : 'ecoinvent'}` : `${n(hours, 3)} h × ${n(kw, 2)} kW × ${n(grid, 3)} kg/kWh`;
    return { st, ok: (Number.isFinite(costs) && Number.isFinite(em) && !!r) || hours === 0, rate: r, hours, costs, em, zero: hours === 0,
      body: { type: 'p', subtype: st.subtype, quantity: 1, comments: name, costs, emissions: em,
        comments_costs: `${n(hours, 3)} h × ${n(rate)} €/h ${r ? tr(r.name) : ''}`.slice(0, 40).trim(), comments_emissions: te.slice(0, 40),
        calc: { mode: 'process', kind: st.kind, hours, rate_id: r?.id, rate_name: r?.name, rate, power_kw: kw, grid,
          ds_amount: st.ds ? dsAmount : undefined, ds_factor: st.ds ? dsFactor : undefined, ds_only: st.ds_only || undefined,
          factor_source: st.ds?.source, factor_id: st.ds?.id, factor_name: st.ds?.name, chain: chain.name } } };
  });
}

// ------------------------------------------------------------------ apply in a part
export async function openApplyChain(part, lib, done) {
  const chains = lib.chains || [];
  if (!chains.length) { toast('Keine Prozessketten in der Bibliothek.', true); return; }
  const existing = (part.subparts || []).filter((s) => s.type === 'p' && !s.pending_delete).length;
  let chain = chains[0];
  const vars = {};
  const chainSel = sel(chain.id, chains.map((c) => [c.id, `${tr(c.name)} · ${tr(TECH[c.tech] || c.tech || '')}`]), { onchange: (e) => { chain = chains.find((c) => c.id === +e.target.value); drawInputs(); } });
  const inHost = h('div', { class: 'grid3' });
  const prev = h('div');
  const sum = h('span', { class: 'result' });
  let lines = [];
  function drawInputs() {
    inHost.innerHTML = '';
    for (const k of Object.keys(vars)) delete vars[k];
    (chain.params || []).forEach((p) => {
      vars[p.key] = num(p.default);
      const i = inp(p.default ?? '', { numeric: true, inputmode: 'decimal' });
      i.addEventListener('input', () => { vars[p.key] = num(i.value); drawPreview(); });
      inHost.append(field(tr(p.label), i));
    });
    drawPreview();
  }
  function drawPreview() {
    lines = buildLines(chain, vars, lib).filter((l) => !l.zero);
    const tc = lines.reduce((a, l) => a + (Number.isFinite(l.costs) ? l.costs : 0), 0), te = lines.reduce((a, l) => a + (Number.isFinite(l.em) ? l.em : 0), 0);
    sum.textContent = tr(`${lines.length} Schritte · ${eur(tc)} · ${kg(te, 3)} kg CO2e`);
    prev.innerHTML = '';
    prev.append(h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Schritt'), h('th', null, 'Subtype'), h('th', null, 'Satz'), h('th', { class: 'num' }, 'Zeit h'), h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'CO2e kg'))),
      h('tbody', null, lines.map((l, i) => h('tr', { class: l.ok ? '' : 'del' }, h('td', { class: 'mono mut' }, i + 1), h('td', null, tr(l.st.name)), h('td', { class: 'ink2', style: { fontSize: '12px' } }, l.st.subtype),
        h('td', { style: { fontSize: '12px' } }, l.st.kind === 'tooling' ? h('span', { class: 'tag' }, 'Tooling') : l.st.kind === 'service' ? h('span', { class: 'tag' }, 'Fremdleistung') : l.rate ? tr(l.rate.name) : h('span', { class: 'tag bad', title: tr(`Satz „${l.st.rate}“ fehlt in der Bibliothek`) }, 'Satz fehlt')),
        h('td', { class: 'num' }, l.hours == null ? '–' : n(l.hours, 3)), h('td', { class: 'num' }, eur(l.costs)), h('td', { class: 'num' }, kg(l.em, 3))))))));
  }
  drawInputs();
  modal({
    title: 'Prozesskette anwenden', width: 920,
    body: [h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Legt alle Schritte des Verfahrens als einzelne Prozesszeilen an, so wie die FSG es erwartet. Zeiten und Sätze kannst du danach in jeder Zeile anpassen. Ketten pflegst du in der Bibliothek.'),
      existing ? h('div', { class: 'note' }, h('b', null, tr(`Das Part hat schon ${existing} Prozesszeilen.`)), ' ', 'Die neuen Schritte kommen dazu. Lösche doppelte Zeilen danach.') : null,
      field('Verfahren', chainSel), inHost, prev],
    footer: (close) => [sum, h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async (e) => {
      if (lines.some((l) => !l.ok)) { toast('Nicht alle Schritte lassen sich rechnen. Fehlende Sätze in der Bibliothek anlegen oder Formel prüfen.', true); return; }
      e.target.disabled = true;
      let np = null;
      try { for (const l of lines) np = await api(`/parts/${part.id}/subparts`, { method: 'POST', body: l.body }); } finally { e.target.disabled = false; }
      close(); toast(tr(`${lines.length} Prozessschritte angelegt.`)); done && done(np);
    } }, 'Schritte anlegen')],
  });
}

// ------------------------------------------------------------------ library tab
export function renderChainsTab(host, lib, refresh) {
  host.append(h('div', { class: 'note' }, h('b', null, 'Prozessketten: '), 'Jedes Verfahren als feste Folge einzelner Schritte (Fertigungsdaten vorbereiten, Rüsten, Bearbeiten, Nacharbeit, Prüfen, Montage). Im Part unter Prozesse mit „Kette anwenden“ einsetzen. Konstruktion im CAD gehört nicht dazu (S 3.4.18), die Fertigungsvorbereitung schon.'),
    h('div', null, h('button', { class: 'btn primary', onclick: () => editChain({ name: '', tech: 'other', params: [], steps: [] }, lib, refresh) }, icon('plus'), 'Prozesskette')));
  const grid = h('div', { class: 'chaingrid' });
  for (const c of lib.chains || []) {
    grid.append(h('div', { class: 'card stack chaincard', tabindex: 0, onclick: () => editChain(c, lib, refresh), onkeydown: (e) => { if (e.key === 'Enter') editChain(c, lib, refresh); } },
      h('header', null, h('h3', null, tr(c.name)), h('span', { class: 'tag' }, tr(TECH[c.tech] || c.tech || ''))),
      h('ol', { class: 'chainsteps' }, c.steps.map((s) => h('li', null, h('span', null, tr(s.name)), h('span', { class: 'mut' }, s.kind === 'tooling' ? 'Tooling' : s.kind === 'service' ? tr('Fremdleistung') : s.kind === 'machine' ? tr(s.rate) : tr('Arbeit'))))),
      (c.params || []).length ? h('div', { class: 'mut', style: { fontSize: '12px' } }, tr('Eingaben: ') + c.params.map((p) => tr(p.label)).join(', ')) : null));
  }
  host.append(grid);
}

function editChain(c0, lib, done) {
  const isNew = !c0.id;
  const c = JSON.parse(JSON.stringify(c0));
  const name = inp(tr(c.name || '')), tech = sel(c.tech || 'other', Object.entries(TECH));
  const paramsHost = h('div', { class: 'stack', style: { gap: '6px' } });
  const stepsHost = h('div', { class: 'stack', style: { gap: '6px' } });
  const rateOpts = (kind) => (lib.rates || []).filter((r) => (kind === 'machine' ? r.kind === 'machine' : r.kind === 'labor')).map((r) => [r.name, `${tr(r.name)} · ${n(r.cost_per_h)} €/h`]);
  function drawParams() {
    paramsHost.innerHTML = '';
    c.params.forEach((p, i) => {
      const key = inp(p.key, { placeholder: 'z. B. print_h', style: { fontFamily: 'var(--font-mono)' } }), label = inp(tr(p.label || '')), def = inp(p.default ?? '', { numeric: true });
      key.addEventListener('change', () => { p.key = key.value.replace(/\W/g, '_'); key.value = p.key; });
      label.addEventListener('change', () => { p.label = label.value; });
      def.addEventListener('change', () => { p.default = num(def.value); });
      paramsHost.append(h('div', { class: 'chainrow', style: { gridTemplateColumns: '1fr 2fr 1fr auto' } }, key, label, def,
        h('button', { class: 'iconbtn', 'aria-label': 'Eingabe entfernen', onclick: () => { c.params.splice(i, 1); drawParams(); } }, icon('trash'))));
    });
    paramsHost.append(h('div', null, h('button', { class: 'btn sm', onclick: () => { c.params.push({ key: 'wert' + (c.params.length + 1), label: '', default: 1 }); drawParams(); } }, icon('plus'), 'Eingabe')));
  }
  function drawSteps() {
    stepsHost.innerHTML = '';
    stepsHost.append(h('div', { class: 'chainrow chainhead' }, ...['Schritt', 'Subtype', 'Art', 'Satz / Preis', 'Zeit h / Menge', ''].map((t) => h('span', { class: 'label' }, t))));
    c.steps.forEach((s, i) => {
      const nm = inp(tr(s.name || '')); nm.addEventListener('change', () => { s.name = nm.value; });
      const st = inp(s.subtype || '', { list: 'stlist-chain' }); st.addEventListener('change', () => { s.subtype = st.value; });
      const kind = sel(s.kind || 'labor', KINDS, { onchange: (e) => { s.kind = e.target.value; drawSteps(); } });
      let a, b;
      if (s.kind === 'service') {
        a = inp(s.price || '', { placeholder: '€ je Einheit (Formel)' }); a.addEventListener('change', () => { s.price = a.value; });
        b = inp(s.amount || '', { placeholder: 'Menge (Formel)' }); b.addEventListener('change', () => { s.amount = b.value; });
      } else if (s.kind === 'tooling') {
        a = inp(s.tool_cost || '', { placeholder: 'Werkzeugkosten € (Formel)' }); a.addEventListener('change', () => { s.tool_cost = a.value; });
        b = inp(s.parts || '', { placeholder: 'Teile je Werkzeug (Formel)' }); b.addEventListener('change', () => { s.parts = b.value; });
      } else {
        a = sel(s.rate || '', [['', '— Satz —'], ...rateOpts(s.kind)], { onchange: (e) => { s.rate = e.target.value; } });
        b = inp(s.hours || '', { placeholder: 'z. B. 0.25 oder print_h', style: { fontFamily: 'var(--font-mono)' } }); b.addEventListener('change', () => { s.hours = b.value; });
      }
      const dsBtn = h('button', { class: 'btn sm', title: s.ds ? `${s.ds.name} · ${s.ds.factor} kg CO2e/${s.ds.unit}` : tr('CO2e-Datensatz (z. B. je Meter Naht)'), onclick: () => {
        const m = modal({ title: 'CO2e-Datensatz für den Schritt', width: 820, body: factorPicker({ initial: s.name, onPick: (f) => {
          s.ds = { source: f.source, id: f.id, name: f.name, factor: f.gwp, unit: f.unit };
          if (s.kind !== 'service' && !s.ds_amount) s.ds_amount = '1';
          m.close(); drawSteps();
        } }) });
      } }, s.ds ? `${n(s.ds.factor, 3)}/${s.ds.unit}` : 'Datensatz');
      const move = (d) => { const j = i + d; if (j < 0 || j >= c.steps.length) return; [c.steps[i], c.steps[j]] = [c.steps[j], c.steps[i]]; drawSteps(); };
      const row = h('div', { class: 'chainrow' }, nm, st, kind, a, b,
        h('div', { style: { display: 'flex', gap: '2px' } },
          h('button', { class: 'iconbtn', 'aria-label': 'Nach oben', onclick: () => move(-1) }, icon('up')),
          h('button', { class: 'iconbtn', 'aria-label': 'Nach unten', onclick: () => move(1) }, icon('down')),
          h('button', { class: 'iconbtn', 'aria-label': 'Schritt entfernen', onclick: () => { c.steps.splice(i, 1); drawSteps(); } }, icon('trash'))));
      const extra = s.kind !== 'labor' && s.kind !== 'tooling' ? h('div', { class: 'chainextra' }, dsBtn,
        s.ds && s.kind !== 'service' ? (() => { const x = inp(s.ds_amount || '', { placeholder: 'Menge für den Datensatz (Formel)', style: { fontFamily: 'var(--font-mono)', maxWidth: '260px' } }); x.addEventListener('change', () => { s.ds_amount = x.value; }); return x; })() : null,
        s.ds && s.kind === 'machine' ? h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12.5px' } },
          h('input', { type: 'checkbox', checked: !!s.ds_only, onchange: (e) => { s.ds_only = e.target.checked; } }), 'CO2e nur aus Datensatz (Strom steckt schon drin)') : null,
        s.ds ? h('button', { class: 'btn sm ghost', onclick: () => { delete s.ds; delete s.ds_amount; delete s.ds_only; drawSteps(); } }, 'Datensatz entfernen') : null) : null;
      stepsHost.append(row);
      if (extra) stepsHost.append(extra);
    });
    stepsHost.append(h('div', null, h('button', { class: 'btn sm', onclick: () => { c.steps.push({ name: '', subtype: '', kind: 'labor', rate: (lib.rates || []).find((r) => r.kind === 'labor')?.name || '', hours: '0.1' }); drawSteps(); } }, icon('plus'), 'Schritt')),
      h('datalist', { id: 'stlist-chain' }, (state.meta?.subtypes?.p || []).map((v) => h('option', { value: v }))));
  }
  drawParams(); drawSteps();
  modal({
    title: isNew ? 'Prozesskette anlegen' : tr(c.name), width: 1100,
    body: [h('div', { class: 'grid2' }, field('Name', name), field('Bereich', tech)),
      h('div', { class: 'label' }, 'Eingaben (werden beim Anwenden abgefragt und in Formeln genutzt)'), paramsHost,
      h('div', { class: 'label' }, 'Schritte in Reihenfolge'), stepsHost,
      h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Formeln: Zahlen, + − × ÷, Klammern, Vergleiche wie (op2_h>0) und die Namen der Eingaben, z. B. 0.25*setups oder n_comp*10/3600. Schritte mit 0 h oder Menge 0 werden beim Anwenden ausgelassen.')],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (!(await confirmBox('Prozesskette löschen?', tr(`„${tr(c.name)}“ wird aus der Bibliothek gelöscht. Bereits angelegte Prozesszeilen bleiben.`)))) return;
        await api(`/library/chains/${c.id}`, { method: 'DELETE' }); close(); done();
      } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        if (!name.value.trim()) { toast('Name fehlt.', true); return; }
        if (!c.steps.length) { toast('Mindestens ein Schritt.', true); return; }
        const vars = Object.fromEntries(c.params.map((p) => [p.key, num(p.default)]));
        const bad = c.steps.find((s) => !Number.isFinite(evalExpr(s.kind === 'service' ? s.amount : s.kind === 'tooling' ? s.tool_cost : s.hours, vars)));
        if (bad) { toast(tr(`Formel im Schritt „${bad.name}“ ist ungültig.`), true); return; }
        const body = { name: name.value.trim() === tr(c0.name || '') ? c0.name : name.value.trim(), tech: tech.value, params: c.params, steps: c.steps };
        if (isNew) await api(`/projects/${state.pid}/library/chains`, { method: 'POST', body }); else await api(`/library/chains/${c.id}`, { method: 'PATCH', body });
        close(); toast('Gespeichert.'); done();
      } }, 'Speichern')],
  });
}
