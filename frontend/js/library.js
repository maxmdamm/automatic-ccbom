import { tr, state, h, api, pageHead, icon, eur, n, kg, modal, field, inp, sel, toast, num, confirmBox } from './core.js';
import { factorPicker } from './factorpicker.js';
import { renderChainsTab } from './chains.js';

const MACHINE_FIELDS = [
  ['invest', 'Anschaffung €'], ['years', 'Nutzungsdauer Jahre'], ['hours_per_year', 'Betriebsstunden / Jahr'], ['maintenance_pct', 'Wartung % / Jahr'],
  ['space_cost_year', 'Fläche € / Jahr'], ['tool_cost_year', 'Werkzeugsatz € / Jahr'], ['interest_pct', 'Zinsen % (auf halbe Anschaffung)'], ['power_kw', 'Nennleistung kW'], ['load_pct', 'Mittlere Auslastung der Leistung %'], ['energy_price', 'Strompreis €/kWh'], ['operator_rate', 'Bediener €/h (optional)'],
];
const VEH_KEY = { van: 'van_factor', lorry: 'transport_factor', rail: 'rail_factor', ship: 'ship_factor', air: 'air_factor' };
const LABOR_FIELDS = [['wage', 'Bruttolohn €/h'], ['social_pct', 'Sozialabgaben Arbeitgeber %'], ['training_pct', 'Schulung, Verwaltung %'], ['productivity_pct', 'Produktive Zeit %'], ['overhead_pct', 'Gemeinkosten %']];
// labour rate = wage × (1 + social + training) / productive share × (1 + overheads)
export function laborRate(p) { return num(p.wage) * (1 + (num(p.social_pct) + num(p.training_pct)) / 100) / (Math.max(p.productivity_pct == null || p.productivity_pct === '' ? 100 : num(p.productivity_pct), 1) / 100) * (1 + num(p.overhead_pct) / 100); }

const loadShare = (p) => (p.load_pct == null || p.load_pct === '' ? 100 : num(p.load_pct)) / 100;
export function rateFormula(r) {
  const p = r.params || {};
  if (r.kind === 'labor') { const prod = p.productivity_pct == null || p.productivity_pct === '' ? 100 : num(p.productivity_pct); return `${n(p.wage)} €/h × (1 + ${n(num(p.social_pct) + num(p.training_pct))} %) / ${n(prod)} % × (1 + ${n(p.overhead_pct)} %) = ${n(r.cost_per_h)} €/h`; }
  const T = tr;
  const parts = [];
  const hrs = num(p.hours_per_year) || 1;
  parts.push(T(`Abschreibung ${n(num(p.invest) / (num(p.years) || 1) / hrs)} €/h`));
  parts.push(T(`Wartung ${n(num(p.invest) * num(p.maintenance_pct) / 100 / hrs)} €/h`));
  parts.push(T(`Fläche ${n(num(p.space_cost_year) / hrs)} €/h`));
  if (num(p.tool_cost_year)) parts.push(T(`Werkzeugsatz ${n(num(p.tool_cost_year) / hrs)} €/h`));
  if (num(p.interest_pct)) parts.push(T(`Zinsen ${n(num(p.invest) * 0.5 * num(p.interest_pct) / 100 / hrs)} €/h`));
  parts.push(T(`Energie ${n(num(p.power_kw) * loadShare(p) * num(p.energy_price))} €/h`));
  if (num(p.operator_rate)) parts.push(T(`Bediener ${n(p.operator_rate)} €/h`));
  return parts.join(' + ') + ` = ${n(r.cost_per_h)} €/h`;
}

export async function renderLibrary(page, tab) {
  const lib = await api(`/projects/${state.pid}/library`);
  tab = tab || 'saetze';
  page.append(pageHead('Gilt für das ganze CCBOM', 'Bibliothek', null));
  const tabs = [['saetze', 'Stundensätze'], ['materialien', 'Materialien'], ['ketten', 'Prozessketten'], ['overhead', 'Overhead & Orte'], ['waehrungen', 'Wechselkurse'], ['einstellungen', 'Annahmen']];
  page.append(h('div', { class: 'seg', style: { marginBottom: '18px' } }, tabs.map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { location.hash = 'bibliothek/' + k; } }, l))));
  const host = h('div', { class: 'stack' });
  page.append(host);
  const refresh = async () => { page.innerHTML = ''; await renderLibrary(page, tab); };

  if (tab === 'saetze') {
    host.append(h('div', { class: 'note' }, h('b', null, 'S 3.4.21: '), 'Die Herleitung von Maschinenstundensätzen und Löhnen inkl. Gemeinkosten muss gezeigt werden. Jeder Satz hier wird mit Formel ins Explanation File übernommen. Ändern rechnet alle Prozesse neu, die ihn nutzen.'),
      h('div', null, h('button', { class: 'btn primary', onclick: () => editRate({ kind: 'machine', params: {} }, refresh) }, icon('plus'), 'Maschine'), ' ',
        h('button', { class: 'btn', onclick: () => editRate({ kind: 'labor', params: {} }, refresh) }, icon('plus'), 'Lohnsatz')),
      h('div', { class: 'tablewrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Art'), h('th', { class: 'num' }, '€/h'), h('th', { class: 'num' }, 'kW'), h('th', null, 'Herleitung'), h('th', { class: 'num' }, 'Genutzt'))),
        h('tbody', null, lib.rates.map((r) => h('tr', { class: 'click', onclick: () => editRate(r, refresh) },
          h('td', null, r.name), h('td', null, h('span', { class: 'tag' }, r.kind === 'labor' ? 'Lohn' : 'Maschine')), h('td', { class: 'num' }, n(r.cost_per_h)),
          h('td', { class: 'num' }, r.power_kw ? n(r.power_kw) : '–'), h('td', { class: 'wrap mono', style: { fontSize: '11.5px' } }, rateFormula(r)), h('td', { class: 'num' }, r.used)))))));
  }
  if (tab === 'materialien') {
    host.append(h('div', { class: 'note' }, 'Preis je kg und CO2e-Faktor je kg. ecoinvent ist die Hauptquelle, Idemat nur Ersatz. Neue Materialien findest du auch über ', h('a', { href: '#faktoren' }, 'CO2e-Faktoren'), '.'),
      h('div', null, h('button', { class: 'btn primary', onclick: () => editMat({ factor_source: 'ecoinvent' }, refresh) }, icon('plus'), 'Material')),
      h('div', { class: 'tablewrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Material'), h('th', null, 'Subtype'), h('th', { class: 'num' }, '€/kg'), h('th', { class: 'num' }, 'kg CO2e/kg'), h('th', null, 'Quelle'), h('th', null, 'Datensatz'), h('th', { class: 'num' }, 'Genutzt'))),
        h('tbody', null, lib.materials.map((m) => h('tr', { class: 'click', onclick: () => editMat(m, refresh) },
          h('td', null, m.name), h('td', { class: 'ink2' }, m.subtype), h('td', { class: 'num' }, n(m.price_per_kg)), h('td', { class: 'num' }, kg(m.factor, 3)),
          h('td', null, m.factor_source === 'idemat' ? h('span', { class: 'tag warn' }, 'Idemat') : h('span', { class: 'tag ok' }, 'ecoinvent')),
          h('td', { class: 'wrap mut', style: { fontSize: '12px' } }, m.factor_name), h('td', { class: 'num' }, m.used)))))));
  }
  if (tab === 'overhead') renderOverhead(host, lib, refresh);
  if (tab === 'ketten') renderChainsTab(host, lib, refresh);
  if (tab === 'waehrungen') {
    host.append(h('div', { class: 'note' }, h('b', null, 'S 3.4.19: '), 'Alle Kosten in EUR. Für umgerechnete Preise die verwendeten Kurse angeben. Diese Liste geht ins Explanation File.'),
      h('div', null, h('button', { class: 'btn primary', onclick: () => editCur({}, refresh) }, icon('plus'), 'Währung')),
      h('div', { class: 'tablewrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Währung'), h('th', { class: 'num' }, '1 Einheit = € '), h('th', null, 'Quelle'), h('th', null, 'Stand'))),
        h('tbody', null, lib.currencies.map((c) => h('tr', { class: 'click', onclick: () => editCur(c, refresh) },
          h('td', { class: 'mono' }, c.code), h('td', { class: 'num' }, n(c.rate_to_eur, 4)), h('td', null, c.source), h('td', { class: 'mono' }, c.date)))))));
  }
  if (tab === 'einstellungen') {
    const s = lib.settings;
    const grid = inp(s.grid_factor, { numeric: true }), tr = inp(s.transport_factor, { numeric: true }), van = inp(s.van_factor, { numeric: true });
    const ohm = inp(s.oh_material_pct ?? 5, { numeric: true }), ohp = inp(s.oh_production_pct ?? 35, { numeric: true }), ohv = inp(s.oh_mgmt_pct ?? 7, { numeric: true });
    const saveOh = () => api(`/projects/${state.pid}/settings`, { method: 'PUT', body: { oh_material_pct: num(ohm.value), oh_production_pct: num(ohp.value), oh_mgmt_pct: num(ohv.value) } });
    const cm = h('textarea', { class: 'in', rows: 4 }, s.cost_model || ''), gm = h('textarea', { class: 'in', rows: 5 }, s.gwp_method || '');
    const pickFor = (key, input, unit) => h('button', { class: 'btn sm', onclick: () => {
      const m = modal({ title: 'Datensatz wählen', width: 820, body: factorPicker({ unit, initial: unit === 'kWh' ? 'electricity low voltage' : 'transport freight lorry', onPick: async (f) => {
        input.value = f.gwp.toFixed(4); s[key + '_name'] = `${f.name} (${f.source})`; s[key + '_id'] = f.id; m.close(); toast('Übernommen. Speichern nicht vergessen.');
      } }) });
    } }, icon('search'), 'Datensatz');
    let req = (s.required_systems ?? 'LV,FR').split(',').filter(Boolean);
    const reqBox = h('div', { class: 'grid2', style: { gap: '6px 16px' } }, Object.entries(state.meta?.systems || {}).map(([code, name]) =>
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13.5px' } },
        h('input', { type: 'checkbox', checked: req.includes(code), onchange: (e) => { req = e.target.checked ? [...new Set([...req, code])] : req.filter((c) => c !== code); } }),
        h('span', { class: 'mono', style: { width: '26px' } }, code), name)));
    host.append(h('div', { class: 'card stack' }, h('h2', null, 'Geforderte Systeme (S 3.4.6)'),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Seit 2027 gibt es keine BOM des ganzen Fahrzeugs mehr, nur ein CCBOM für die ausgeschriebenen Systeme. 2027: Grounded Low Voltage System und Chassis and Body. Nur diese Systeme werden geprüft und stehen im Explanation File.'),
      reqBox),
    h('div', { class: 'card stack' }, h('h2', null, 'Emissionsfaktoren für Rechner'),
      h('div', { class: 'grid3' },
        field('Strom kg CO2e/kWh', grid, s.grid_factor_name), field('LKW kg CO2e/tkm', tr, s.transport_factor_name), field('Transporter kg CO2e/tkm', van, s.van_factor_name)),
      h('div', { style: { display: 'flex', gap: '8px' } }, pickFor('grid_factor', grid, 'kWh'), pickFor('transport_factor', tr, 'metric ton*km'), pickFor('van_factor', van, 'metric ton*km'))),
    h('div', { class: 'card stack' }, h('h2', null, 'Gemeinkosten-Zuschläge (Vollkostenrechnung)'),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Der FSG-Best-Practice-Ansatz: Materialgemeinkosten auf Material und Fastener, Produktionsgemeinkosten auf Maschinen- und Lohnkosten, Verwaltung und Vertrieb auf alles. Die Standardwerte 5 / 35 / 7 % sind Beispielwerte der FSG-Richter. Bitte mit euren eigenen Werten ersetzen, wenn ihr welche berechnet habt.'),
      h('div', { class: 'grid3' }, field('Material %', ohm), field('Produktion %', ohp), field('Verwaltung und Vertrieb %', ohv)),
      h('div', { style: { display: 'flex', gap: '8px' } }, h('button', { class: 'btn', onclick: async () => {
        await saveOh(); const r = await api(`/projects/${state.pid}/surcharges/apply`, { method: 'POST', body: {} });
        toast(`Zuschläge: ${r.created} neue Zeilen, ${r.updated} aktualisiert (Made Parts der Pflicht-Systeme).`);
      } }, 'Auf Made Parts der Pflicht-Systeme anwenden / neu berechnen'))),
    h('div', { class: 'card stack' }, h('h2', null, 'Texte für das Explanation File'),
      field('Kostenmodell (S 3.6.2)', cm), field('Methode GWP (S 3.6.3)', gm)),
    h('div', null, h('button', { class: 'btn primary', onclick: async () => {
      const r = await api(`/projects/${state.pid}/settings`, { method: 'PUT', body: { required_systems: req.join(','), grid_factor: num(grid.value), transport_factor: num(tr.value), van_factor: num(van.value), cost_model: cm.value, gwp_method: gm.value,
        grid_factor_name: s.grid_factor_name, transport_factor_name: s.transport_factor_name, van_factor_name: s.van_factor_name, oh_material_pct: num(ohm.value), oh_production_pct: num(ohp.value), oh_mgmt_pct: num(ohv.value) } });
      toast(r._recalculated ? `Gespeichert. ${r._recalculated} Prozesse mit neuem Strommix berechnet.` : 'Gespeichert.');
    } }, 'Speichern')));
  }
}

function editRate(r, done) {
  const isNew = !r.id;
  const fields = r.kind === 'labor' ? LABOR_FIELDS : MACHINE_FIELDS;
  const p = Object.assign({}, r.params || {});
  const name = inp(r.name || '');
  const notes = inp(r.notes || '');
  const out = h('span', { class: 'result' });
  const upd = () => {
    const tmp = { kind: r.kind, params: p };
    let rate;
    if (r.kind === 'labor') rate = laborRate(p);
    else { const hrs = num(p.hours_per_year) || 1; rate = num(p.invest) / (num(p.years) || 1) / hrs + num(p.invest) * num(p.maintenance_pct) / 100 / hrs + num(p.space_cost_year) / hrs + num(p.tool_cost_year) / hrs + num(p.invest) * 0.5 * num(p.interest_pct) / 100 / hrs + num(p.power_kw) * loadShare(p) * num(p.energy_price) + num(p.operator_rate); }
    tmp.cost_per_h = rate; out.textContent = rateFormula(tmp);
  };
  const inputs = fields.map(([k, l]) => { const i = inp(p[k] ?? '', { numeric: true, inputmode: 'decimal' }); i.addEventListener('input', () => { p[k] = num(i.value); upd(); }); return field(l, i); });
  upd();
  modal({
    title: isNew ? (r.kind === 'labor' ? 'Lohnsatz anlegen' : 'Maschine anlegen') : r.name, width: 720,
    body: [field('Name', name), h('div', { class: 'grid4' }, inputs), field('Quelle / Notiz', notes, 'z. B. Angebot, Herstellerangabe, Sponsor-Werkstatt'),
      h('div', { class: 'note mono', style: { fontSize: '12px' } }, out)],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (r.used && !(await confirmBox('Satz löschen?', `${r.used} Prozesse nutzen diesen Satz. Ihre Werte bleiben, werden aber nicht mehr automatisch aktualisiert.`))) return;
        await api(`/library/rates/${r.id}`, { method: 'DELETE' }); close(); done();
      } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        const body = { name: name.value, kind: r.kind, params: p, notes: notes.value };
        const res = isNew ? await api(`/projects/${state.pid}/library/rates`, { method: 'POST', body }) : await api(`/library/rates/${r.id}`, { method: 'PATCH', body });
        close(); toast(res.recalculated ? `Gespeichert. ${res.recalculated} Prozesse neu berechnet.` : 'Gespeichert.'); done();
      } }, 'Speichern')],
  });
}

function editMat(m, done) {
  const isNew = !m.id;
  const f = { factor_source: m.factor_source, factor_id: m.factor_id, factor_name: m.factor_name, factor: m.factor, factor_unit: m.factor_unit || 'kg' };
  const name = inp(m.name || ''), st = inp(m.subtype || '', { list: 'mst2' }), price = inp(m.price_per_kg ?? '', { numeric: true, inputmode: 'decimal' });
  const fac = inp(m.factor ?? '', { numeric: true, inputmode: 'decimal' }), notes = inp(m.notes || '');
  const info = h('div', { class: 'note' });
  const showInfo = () => { info.innerHTML = ''; if (f.factor_name) info.append(h('b', null, f.factor_source === 'idemat' ? 'Idemat (Ersatz): ' : 'ecoinvent: '), f.factor_name); else info.append('Kein Datensatz verknüpft.'); };
  showInfo();
  modal({
    title: isNew ? 'Material anlegen' : m.name, width: 720,
    body: [h('div', { class: 'grid2' }, field('Name', name), field('Subtype auf der Website', st)), h('datalist', { id: 'mst2' }, (state.meta?.subtypes?.m || []).map((v) => h('option', { value: v }))),
      h('div', { class: 'grid2' }, field('Preis €/kg', price), field('kg CO2e / kg', fac)), info,
      h('div', null, h('button', { class: 'btn sm', onclick: () => {
        const md = modal({ title: 'CO2e-Datensatz wählen', width: 820, body: factorPicker({ unit: 'kg', initial: name.value, onPick: (x) => {
          Object.assign(f, { factor_source: x.source, factor_id: x.id, factor_name: x.name, factor: x.gwp, factor_unit: x.unit }); fac.value = x.gwp.toFixed(4); showInfo(); md.close();
        } }) });
      } }, icon('search'), 'Datensatz wählen')),
      field('Notiz / Preisquelle', notes)],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => { await api(`/library/materials/${m.id}`, { method: 'DELETE' }); close(); done(); } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        const body = Object.assign({ name: name.value, subtype: st.value, price_per_kg: num(price.value), notes: notes.value }, f, { factor: num(fac.value) });
        const res = isNew ? await api(`/projects/${state.pid}/library/materials`, { method: 'POST', body }) : await api(`/library/materials/${m.id}`, { method: 'PATCH', body });
        close(); toast(res.recalculated ? `Gespeichert. ${res.recalculated} Zeilen neu berechnet.` : 'Gespeichert.'); done();
      } }, 'Speichern')],
  });
}

function editCur(c, done) {
  const isNew = !c.id;
  const code = inp(c.code || '', { placeholder: 'USD' }), rate = inp(c.rate_to_eur ?? '', { numeric: true }), src = inp(c.source || 'EZB Referenzkurs'), date = inp(c.date || new Date().toISOString().slice(0, 10), { type: 'date' });
  modal({
    title: isNew ? 'Währung anlegen' : c.code, width: 520,
    body: [h('div', { class: 'grid2' }, field('Code', code), field('1 Einheit in €', rate)), h('div', { class: 'grid2' }, field('Quelle', src), field('Stand', date))],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => { await api(`/library/currencies/${c.id}`, { method: 'DELETE' }); close(); done(); } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        const body = { code: code.value.toUpperCase(), rate_to_eur: num(rate.value), source: src.value, date: date.value };
        if (isNew) await api(`/projects/${state.pid}/library/currencies`, { method: 'POST', body }); else await api(`/library/currencies/${c.id}`, { method: 'PATCH', body });
        close(); done();
      } }, 'Speichern')],
  });
}

// ------------------------------------------------------------------ shared overhead & locations
export const LOC_KINDS = [['workshop', 'Werkstatt'], ['storage', 'Lager'], ['partner', 'Fertigungspartner / Sponsor'], ['supplier', 'Lieferant'], ['event', 'Event / Strecke'], ['other', 'Sonstiges']];
export const OH_KINDS = [['transport', 'Transport'], ['storage', 'Lagerung'], ['packaging', 'Verpackung'], ['testing', 'Prüfung / Vermessung'], ['energy', 'Werkstatt-Energie'], ['disposal', 'Entsorgung / Recycling'], ['other', 'Sonstiges']];
const kindName = (list, k) => (list.find((x) => x[0] === k) || [k, k])[1];

export function ohFormula(o, lib) {
  const p = o.params || {};
  const loc = (id) => (lib.locations.find((l) => l.id === +id) || {}).name || '?';
  if (o.kind === 'transport') {
    const km = num(p.distance_km) * (p.roundtrip ? 2 : 1);
    return tr(`${loc(p.from_id)} → ${loc(p.to_id)}`) + ` · ${n(km, 0)} km${p.roundtrip ? ' (hin & zurück)' : ''} · ${n(o.em_per_unit * 1000, 3)} g CO2e/kg · ${n(p.trip_cost)} € / ${n(p.load_kg)} kg`;
  }
  if (o.kind === 'storage') {
    return `${loc(p.location_id)} · ${n(p.rent_month)} €/Monat × ${n(p.months)} × ${n(p.share_pct)} % / ${n(p.parts, 0)} Parts · ${n(p.kwh_month)} kWh/Monat`;
  }
  return p.basis_note || '';
}

function renderOverhead(host, lib, refresh) {
  host.append(h('div', { class: 'note' }, h('b', null, 'Gemeinsamer Overhead: '), 'Transporte, Lager und andere Posten einmal zentral anlegen und vielen Parts zuweisen. Ändert sich ein Wert, rechnet das Tool alle Parts neu, die den Posten nutzen. Transporte zwischen den Schritten gehören in den Carbon Footprint (S 3.4.24).'));
  // locations
  host.append(h('div', { class: 'card stack' }, h('header', null, h('h2', null, 'Orte'), h('button', { class: 'btn sm', onclick: () => editLoc({}, refresh) }, icon('plus'), 'Ort')),
    lib.locations.length ? h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Art'), h('th', null, 'Adresse / Ort'), h('th', null, 'Notiz'))),
      h('tbody', null, lib.locations.map((l) => h('tr', { class: 'click', onclick: () => editLoc(l, refresh) },
        h('td', null, l.name), h('td', null, h('span', { class: 'tag' }, kindName(LOC_KINDS, l.kind))), h('td', { class: 'ink2' }, l.address || ''), h('td', { class: 'mut' }, l.notes || ''))))))
      : h('p', { class: 'mut' }, 'Noch keine Orte. Leg z. B. „Werkstatt Campus“, „Teilelager“ und eure Fertigungspartner an.')));
  // shared items
  host.append(h('div', { class: 'card stack' }, h('header', null, h('h2', null, 'Gemeinsame Overhead-Posten'),
    h('button', { class: 'btn sm primary', onclick: () => editOh({ kind: 'transport', params: { vehicle: 'van' } }, lib, refresh) }, icon('plus'), 'Posten')),
  lib.overheads.length ? h('div', { class: 'tablewrap' }, h('table', { class: 't' },
    h('thead', null, h('tr', null, h('th', null, 'Posten'), h('th', null, 'Art'), h('th', null, 'Herleitung'), h('th', { class: 'num' }, '€ / Einheit'), h('th', { class: 'num' }, 'kg CO2e / Einheit'), h('th', null, 'Einheit'), h('th', { class: 'num' }, 'Genutzt'), h('th', null, ''))),
    h('tbody', null, lib.overheads.map((o) => h('tr', { class: 'click', onclick: () => editOh(o, lib, refresh) },
      h('td', null, o.name), h('td', null, h('span', { class: 'tag' }, kindName(OH_KINDS, o.kind))), h('td', { class: 'wrap mono', style: { fontSize: '11.5px' } }, ohFormula(o, lib)),
      h('td', { class: 'num' }, n(o.cost_per_unit, 4)), h('td', { class: 'num' }, kg(o.em_per_unit, 5)), h('td', null, o.unit), h('td', { class: 'num' }, o.used),
      h('td', null, h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); applyOh(o, refresh); } }, 'Auf Parts anwenden')))))))
    : h('p', { class: 'mut' }, 'Noch keine Posten. Typisch: ein Transport je Weg (z. B. Werkstatt → Pulverbeschichter) und ein Posten fürs Teilelager.')));
}

function editLoc(l, done) {
  const isNew = !l.id;
  const name = inp(l.name || ''), kind = sel(l.kind || 'workshop', LOC_KINDS), addr = inp(l.address || '', { placeholder: 'z. B. Hermann-Blenk-Str. 42, Braunschweig' }), notes = inp(l.notes || '');
  modal({
    title: isNew ? 'Ort anlegen' : l.name, width: 560,
    body: [h('div', { class: 'grid2' }, field('Name', name), field('Art', kind)), field('Adresse / Ort', addr), field('Notiz', notes)],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => { await api(`/library/locations/${l.id}`, { method: 'DELETE' }); close(); done(); } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        if (!name.value.trim()) { toast('Name fehlt.', true); return; }
        const body = { name: name.value.trim(), kind: kind.value, address: addr.value, notes: notes.value };
        if (isNew) await api(`/projects/${state.pid}/library/locations`, { method: 'POST', body }); else await api(`/library/locations/${l.id}`, { method: 'PATCH', body });
        close(); done();
      } }, 'Speichern')],
  });
}

function editOh(o, lib, done) {
  const isNew = !o.id;
  const p = Object.assign({}, o.params || {});
  const s = lib.settings || {};
  const name = inp(o.name || '', { placeholder: 'z. B. Transport Werkstatt → Pulverbeschichter' });
  const notes = inp(o.notes || '', { placeholder: 'Quelle, Annahme' });
  let kind = o.kind || 'transport';
  const kindSel = sel(kind, OH_KINDS, { onchange: (e) => { kind = e.target.value; draw(); } });
  const host = h('div', { class: 'stack', style: { gap: '12px' } });
  const out = h('div', { class: 'note mono', style: { fontSize: '12px' } });
  const locOpts = [['', '— Ort wählen —'], ...lib.locations.map((l) => [l.id, `${l.name} (${tr(kindName(LOC_KINDS, l.kind))})`])];
  const numIn = (k, attrs = {}) => { const i = inp(p[k] ?? '', Object.assign({ numeric: true, inputmode: 'decimal' }, attrs)); i.addEventListener('input', () => { p[k] = num(i.value); calcOut(); }); return i; };
  const locSel = (k) => sel(p[k] || '', locOpts, { onchange: (e) => { p[k] = e.target.value ? +e.target.value : null; calcOut(); } });
  function calcOut() {
    let cpu = 0, epu = 0, unit = 'Part', txt = '';
    if (kind === 'transport') {
      const km = num(p.distance_km) * (p.roundtrip ? 2 : 1);
      const f = p.vehicle === 'custom' ? num(p.factor) : num(s[VEH_KEY[p.vehicle || 'lorry']]);
      cpu = num(p.trip_cost) / Math.max(num(p.load_kg) || 1, 0.001); epu = km / 1000 * f; unit = 'kg';
      txt = `${n(km, 0)} km × ${n(f, 3)} kg CO2e/tkm = ${n(epu * 1000, 3)} g CO2e je kg Part · ${n(p.trip_cost)} € / ${n(p.load_kg)} kg = ${n(cpu, 4)} € je kg`;
    } else if (kind === 'storage') {
      const parts = Math.max(num(p.parts) || 1, 1), months = num(p.months) || 0, share = (p.share_pct == null ? 100 : num(p.share_pct)) / 100;
      cpu = num(p.rent_month) * months * share / parts; epu = num(p.kwh_month) * months * share * num(s.grid_factor) / parts;
      txt = `${n(p.rent_month)} €/Monat × ${n(months)} Monate × ${n(share * 100)} % / ${n(parts, 0)} Parts = ${n(cpu, 4)} € je Part · ${n(p.kwh_month)} kWh × ${n(months)} × ${n(share * 100)} % × ${n(s.grid_factor, 3)} / ${n(parts, 0)} = ${n(epu, 4)} kg CO2e je Part`;
    } else {
      cpu = num(p.cost_per_unit); epu = num(p.em_per_unit); unit = p.unit || 'Part';
      txt = `${n(cpu, 4)} € und ${n(epu, 4)} kg CO2e je ${unit}`;
    }
    out.textContent = tr(txt);
    return { cpu, epu, unit };
  }
  function draw() {
    host.innerHTML = '';
    if (kind === 'transport') {
      const veh = sel(p.vehicle || 'van', [['van', `Transporter < 3,5 t · ${s.van_factor} kg/tkm`], ['lorry', `LKW 16–32 t · ${s.transport_factor} kg/tkm`], ['rail', `Bahn · ${s.rail_factor ?? '–'} kg/tkm`], ['ship', `Binnenschiff · ${s.ship_factor ?? '–'} kg/tkm`], ['air', `Flugzeug · ${s.air_factor ?? '–'} kg/tkm`], ['custom', 'Eigener Faktor']], { onchange: (e) => { p.vehicle = e.target.value; draw(); } });
      const rt = h('input', { type: 'checkbox', checked: !!p.roundtrip, onchange: (e) => { p.roundtrip = e.target.checked; calcOut(); } });
      host.append(h('div', { class: 'grid3' }, field('Von', locSel('from_id')), field('Nach', locSel('to_id')), field('Strecke km (einfach)', numIn('distance_km'))),
        h('div', { class: 'grid3' }, field('Fahrzeug', veh), p.vehicle === 'custom' ? field('kg CO2e / tkm', numIn('factor')) : h('div'),
          h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', alignSelf: 'end', paddingBottom: '10px' } }, rt, 'Hin- und Rückfahrt')),
        h('div', { class: 'grid2' }, field('Kosten je Fahrt €', numIn('trip_cost'), 'Sprit, Miete, Spedition'), field('Ladung je Fahrt kg', numIn('load_kg'), 'Damit werden die Kosten auf die Teile verteilt')),
        h('p', { class: 'mut', style: { fontSize: '12.5px' } }, 'Einheit: kg Part. Beim Anwenden nimmt das Tool die Masse aus den Material-Zeilen des Parts.'));
    } else if (kind === 'storage') {
      host.append(h('div', { class: 'grid3' }, field('Lagerort', locSel('location_id')), field('Miete / Kosten € pro Monat', numIn('rent_month')), field('Monate', numIn('months'))),
        h('div', { class: 'grid3' }, field('Anteil fürs Auto %', numIn('share_pct'), 'Wie viel des Lagers die Fahrzeugteile belegen'), field('Anzahl gelagerter Parts', numIn('parts')), field('Strom/Heizung kWh pro Monat', numIn('kwh_month'))),
        h('p', { class: 'mut', style: { fontSize: '12.5px' } }, 'Einheit: je Part.'));
    } else {
      const unitIn = inp(p.unit || 'Part', { list: 'ohunits' }); unitIn.addEventListener('input', () => { p.unit = unitIn.value; calcOut(); });
      host.append(h('div', { class: 'grid3' }, field('Kosten € je Einheit', numIn('cost_per_unit')), field('kg CO2e je Einheit', numIn('em_per_unit')), field('Einheit', unitIn)),
        h('datalist', { id: 'ohunits' }, ['Part', 'kg', 'h', 'Stück'].map((u) => h('option', { value: u }))));
    }
    calcOut();
  }
  draw();
  modal({
    title: isNew ? 'Overhead-Posten anlegen' : o.name, width: 760,
    body: [h('div', { class: 'grid2' }, field('Name', name), field('Art', kindSel)), host, out, field('Notiz / Quelle', notes)],
    footer: (close) => [
      !isNew ? h('button', { class: 'btn ghost danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (o.used && !(await confirmBox('Posten löschen?', tr(`${o.used} Zeilen nutzen diesen Posten. Ihre Werte bleiben, werden aber nicht mehr automatisch aktualisiert.`)))) return;
        await api(`/library/overheads/${o.id}`, { method: 'DELETE' }); close(); done();
      } }, 'Löschen') : null,
      h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        if (!name.value.trim()) { toast('Name fehlt.', true); return; }
        const body = { name: name.value.trim(), kind, params: p, notes: notes.value };
        const res = isNew ? await api(`/projects/${state.pid}/library/overheads`, { method: 'POST', body }) : await api(`/library/overheads/${o.id}`, { method: 'PATCH', body });
        close(); toast(res.recalculated ? tr(`Gespeichert. ${res.recalculated} Zeilen neu berechnet.`) : 'Gespeichert.'); done();
      } }, 'Speichern')],
  });
}

async function applyOh(o, done) {
  const tree = await api(`/projects/${state.pid}/tree`);
  const req = tree.required || [];
  const opts = [...req.map((c) => [`sys:${c}`, `${tr('System')} ${c} · ${state.meta?.systems?.[c] || c}`]),
    ...tree.assemblies.filter((a) => req.includes(a.system)).sort((a, b) => `${a.system}${a.assembly}${a.sub_assembly}`.localeCompare(`${b.system}${b.assembly}${b.sub_assembly}`))
      .map((a) => [`asm:${a.id}`, `${a.system} · ${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`])];
  const scope = sel(opts[0]?.[0] || '', opts);
  const made = h('input', { type: 'checkbox', checked: true });
  const basis = sel(o.unit === 'kg' ? 'mass' : 'one', [['mass', 'Masse des Parts (aus Material-Zeilen)'], ['one', '1 je Part']]);
  modal({
    title: tr(`„${o.name}“ anwenden`), width: 600,
    body: [h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Jedes Part im Bereich bekommt eine Overhead-Zeile mit diesem Posten. Hat ein Part die Zeile schon, wird sie aktualisiert, nicht verdoppelt.'),
      field('Bereich', scope), field('Menge je Part', basis, o.unit === 'kg' ? 'Parts ohne Material-Masse werden übersprungen.' : null),
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' } }, made, 'Nur Made Parts (Transporte zwischen Fertigungsschritten)')],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async () => {
      const [k, v] = scope.value.split(':');
      const r = await api(`/projects/${state.pid}/overheads/${o.id}/apply`, { method: 'POST', body: { system: k === 'sys' ? v : null, assembly_id: k === 'asm' ? +v : null, made_only: made.checked, basis: basis.value } });
      close(); toast(tr(`Angewendet: ${r.created} neu, ${r.updated} aktualisiert`) + (r.no_mass ? tr(` · ${r.no_mass} ohne Masse übersprungen`) : '')); done();
    } }, 'Anwenden')],
  });
}
