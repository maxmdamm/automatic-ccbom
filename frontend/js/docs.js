import { loc, tr, state, h, api, pageHead, icon, eur, n, kg, toast, LANG, setLang } from './core.js';
import { supportingFigures } from './charts.js';
import { render3d } from './cad3d.js';
import { rateFormula, ohFormula, OH_KINDS, LOC_KINDS } from './library.js';
import { targetsDoc } from './targets.js';

export async function renderDocs(page, tab) {
  tab = tab || 'explanation';
  page.append(pageHead('Cost Report Documents, S 3.3', 'Dokumente', [
    h('div', { class: 'seg' }, [['explanation', 'Explanation File'], ['supporting', 'Supporting Material'], ['qr', 'QR-Aufkleber'], ['changelog', 'Changelog']].map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { location.hash = 'dokumente/' + k; } }, l))),
    h('button', { class: 'btn', title: 'Sprache der Oberfläche und der Dokumente umschalten', onclick: () => setLang(LANG === 'en' ? 'de' : 'en') }, LANG === 'en' ? 'English → Deutsch' : 'Deutsch → English'),
    h('button', { class: 'btn primary', onclick: () => window.print() }, icon('print'), 'Drucken / PDF'),
  ]));
  if (tab === 'changelog') return changelog(page);
  if (tab === 'supporting') { await supportingDoc(page); return editable(page, 'supporting'); }
  if (tab === 'qr') return qrLabels(page);
  await explanation(page);
  return editable(page, 'explanation');
}

async function explanation(page) {
  const d = await api(`/projects/${state.pid}/explanation`);
  const td = await api(`/projects/${state.pid}/targets`);
  const p = d.project, s = d.library.settings, sum = d.summary;
  const usedRates = new Set(d.used_rates), usedMats = new Set(d.used_materials);
  const rates = d.library.rates.filter((r) => usedRates.has(r.id) || !d.used_rates.length);
  const mats = d.library.materials.filter((m) => usedMats.has(m.id) || !d.used_materials.length);
  const req = sum.systems.filter((x) => x.required);
  page.append(h('p', { class: 'ink2 noprint', style: { marginBottom: '16px', maxWidth: '75ch' } },
    'Das Dokument baut sich aus Bibliothek und CCBOM. Drucken als PDF, dann auf der Wettbewerbs-Website als Cost and Emissions Explanation File hochladen. Texte änderst du unter Bibliothek → Annahmen.'));
  const today = new Date().toLocaleDateString(loc());
  const sec = (id, t) => h('h2', { id, class: 'secHead' }, t);
  const part = (id, t) => h('h1', { id, class: 'partHead' }, t);
  const pc = d.library.settings;
  const st = d.stats || { by_system: {}, families: [] };
  const sysRows = Object.entries(st.by_system);
  const SC = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'];
  const costBar = () => {
    const keys = [['material', 'Material und Fastener', SC[0]], ['manufacturing', 'Fertigung (Maschine und Lohn)', SC[1]], ['tooling', 'Tooling', SC[2]], ['overhead', 'Overhead und Zuschläge', SC[3]]];
    const rowsV = sysRows.map(([code, r]) => ({ code, v: { material: r.material, manufacturing: r.manufacturing, tooling: r.tooling, overhead: r.overhead_items + r.surcharge_material + r.surcharge_production + r.surcharge_mgmt } }));
    const max = Math.max(...rowsV.map((r) => Object.values(r.v).reduce((a, b) => a + b, 0)), 1);
    const W = 640, bh = 26, H = rowsV.length * (bh + 10) + 46;
    let g = '';
    rowsV.forEach((r, i) => { let x = 70; const y = 8 + i * (bh + 10);
      g += `<text x="64" y="${y + 17}" text-anchor="end" font-size="12" font-weight="700" fill="currentColor">${r.code}</text>`;
      keys.forEach(([k, , c]) => { const w = (r.v[k] / max) * (W - 150); if (w > 0) g += `<rect x="${x}" y="${y}" width="${w}" height="${bh}" fill="${c}"/>`; x += w; });
      g += `<text x="${x + 6}" y="${y + 17}" font-size="11" fill="currentColor">${eur(Object.values(r.v).reduce((a, b) => a + b, 0))}</text>`; });
    keys.forEach(([, l, c], i) => { g += `<rect x="${70 + i * 150}" y="${H - 26}" width="10" height="10" fill="${c}"/><text x="${84 + i * 150}" y="${H - 17}" font-size="10.5" fill="currentColor">${l}</text>`; });
    const w = h('div', { class: 'docfig' }); w.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Kosten je System nach Kostenart">${g}</svg>`; return w;
  };
  const toc = h('nav', { class: 'doc-toc' }, h('h2', null, 'Inhaltsverzeichnis'), h('ul', null, [
    ['part-a', 'Teil A – Kosten'], ['sec-a1', 'A.1  Kostenmodell'], ['sec-a2', 'A.2  Maschinen- und Stundensätze'], ['sec-a3', 'A.3  Gemeinkostenmodell'], ['sec-a4', 'A.4  Kosten je Fertigungsprozess'], ['sec-a5', 'A.5  Transport, Overhead und Lagerung'], ['sec-a6', 'A.6  Kostenübersicht je System'],
    ['part-b', 'Teil B – Emissionen'], ['sec-b1', 'B.1  Methodik (GWP)'], ['sec-b2', 'B.2  Emissionen je Fertigungsprozess'], ['sec-b3', 'B.3  Transportemissionen'],
    ['part-c', 'Anhang – Eingangswerte (keine Rechnungen)'], ['sec-c1', 'C.1  Basiswerte'], ['sec-c2', 'C.2  Materialien'], ['sec-c3', 'C.3  Verwendete Emissionsfaktoren']]
    .map(([id, t]) => h('li', { class: id.startsWith('part') ? 'toc-part' : '' }, h('a', { href: '#' + id, onclick: (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); } }, t)))));
  const fmt1 = (v) => n(v, v < 10 ? 2 : 1);
  const tot = sum.systems.filter((x) => x.required).reduce((a, x) => ({ cost: a.cost + x.cost, em: a.em + x.em }), { cost: 0, em: 0 });
  const MODES = [['van', 'Transporter (< 3,5 t)', pc.van_factor], ['lorry', 'LKW 16–32 t', pc.transport_factor], ['rail', 'Bahn (Güterzug)', pc.rail_factor], ['ship', 'Binnenschiff', pc.ship_factor], ['air', 'Flugzeug', pc.air_factor]];
  page.append(h('article', { class: 'doc' },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '20px' } },
      h('div', null, h('div', { class: 'label' }, `${p.event || ''} · Team ${p.team_id || ''}`), h('h1', null, 'Cost and Emissions Explanation File'), h('p', { class: 'mut' }, `Lions Racing Team e.V. · Stand ${today}`)),
      h('img', { src: '/static/assets/logo-main.svg', alt: 'Lions Racing Team', style: { width: '150px' } })),
    toc,
    part('part-a', 'Teil A – Kosten'),
    sec('sec-a1', 'A.1  Kostenmodell (S 3.6.2)'),
    h('p', null, s.cost_model),
    h('p', null, 'Alle Kosten in EUR (S 3.4.19). Kosten je Part = Σ (Menge × Stückkosten) über Material, Prozesse, Fastener, Tooling und Overhead; multipliziert mit der Stückzahl im Fahrzeug.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Kostenebene'), h('th', null, 'Direkte Kosten'), h('th', null, 'Zuschlag'))),
      h('tbody', null, h('tr', null, h('td', null, 'Materialkosten'), h('td', null, 'Rohmaterial, Zukaufteile, Fastener (laut CCBOM)'), h('td', null, `Materialgemeinkosten ${n(pc.oh_material_pct ?? 5, 1)} %`)),
        h('tr', null, h('td', null, 'Fertigungskosten'), h('td', null, 'Maschinenkosten (Zeit × Maschinensatz) + Lohnkosten (Zeit × Lohnsatz), getrennt gerechnet und addiert'), h('td', null, `Produktionsgemeinkosten ${n(pc.oh_production_pct ?? 35, 1)} %`)),
        h('tr', null, h('td', null, 'Verwaltung und Vertrieb'), h('td', null, '–'), h('td', null, `Verwaltungs- und Vertriebsgemeinkosten ${n(pc.oh_mgmt_pct ?? 7, 1)} %`)))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Tabelle A.1: Aufbau der Kostenrechnung (Vollkostenrechnung): Herstellkosten = Material + Fertigung + Verwaltung/Vertrieb, jede Ebene mit Gemeinkostenzuschlag.'),
    sysRows.length ? [costBar(), h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Abbildung A.1: Kosten der Pflicht-Systeme nach Kostenart in EUR.')] : null,
    sec('sec-a2', 'A.2  Maschinen- und Stundensätze (S 3.4.21)'),
    h('div', { class: 'onepage' }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Satz'), h('th', { class: 'num' }, 'EUR/h'), h('th', { class: 'num' }, 'kW'), h('th', null, 'Herleitung'))),
      h('tbody', null, rates.map((r) => h('tr', null, h('td', null, r.name, r.notes ? h('div', { class: 'mut', style: { fontSize: '11px' } }, r.notes) : null), h('td', { class: 'num' }, n(r.cost_per_h)), h('td', { class: 'num' }, r.power_kw ? n(r.power_kw) : '–'),
        h('td', { class: 'mono', style: { fontSize: '11px' } }, rateFormula(r)))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Maschinensatz = Anschaffung / Nutzungsdauer / Betriebsstunden + Wartung + Fläche + Werkzeugsatz + Finanzierungszinsen (auf die halbe Anschaffung, Durchschnitt des gebundenen Kapitals) + Energie (Nennleistung × mittlere Auslastung × Strompreis) (+ Bediener). Lohnsatz = Bruttolohn × (1 + Sozialabgaben + Schulung/Verwaltung) / produktive Zeit × (1 + Gemeinkosten). Die produktive Zeit (Faustregel 75 %, rund 1.600 Stunden im Jahr) berücksichtigt Pausen, Urlaub, Krankheit, Schulung und Verwaltung. Studentische Arbeit und gesponserte Teile sind zu realen Industriekosten angesetzt.')),
    h('h3', null, 'Wechselkurse (S 3.4.19)'),
    d.library.currencies.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Währung'), h('th', { class: 'num' }, '1 Einheit in EUR'), h('th', null, 'Quelle'), h('th', null, 'Stand'))),
      h('tbody', null, d.library.currencies.map((c) => h('tr', null, h('td', { class: 'mono' }, c.code), h('td', { class: 'num' }, n(c.rate_to_eur, 4)), h('td', null, c.source), h('td', { class: 'mono' }, c.date)))))
      : h('p', null, 'Keine Fremdwährungen verwendet.'),
    sec('sec-a3', 'A.3  Gemeinkostenmodell'),
    h('p', null, 'Gemeinkostenzuschläge werden zusätzlich zu den direkten Kosten angesetzt. Die Standardwerte sind Beispielwerte der FSG-Richter, sie ersetzen eigene berechnete Sätze, sobald das Team welche hat.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Gemeinkostenart'), h('th', { class: 'num' }, 'Satz'), h('th', null, 'Deckt'), h('th', null, 'Bezug'), h('th', { class: 'num' }, 'Summe Pflicht-Systeme'))),
      h('tbody', null, [['Materialgemeinkosten', pc.oh_material_pct ?? 5, 'Lager, Kapitalbindung, Einkauf, Disposition', 'Material und Fastener', 'surcharge_material'],
        ['Produktionsgemeinkosten', pc.oh_production_pct ?? 35, 'Fertigungsleitung, CAM, Hilfsstoffe, Qualitätsmanagement', 'Maschinen- und Lohnkosten', 'surcharge_production'],
        ['Verwaltung und Vertrieb', pc.oh_mgmt_pct ?? 7, 'Verwaltung, Vorstand, Öffentlichkeitsarbeit', 'alle Kosten inkl. der beiden anderen Zuschläge', 'surcharge_mgmt']]
        .map(([nm, pct, cov, base, key]) => h('tr', null, h('td', null, nm), h('td', { class: 'num' }, n(pct, 1) + ' %'), h('td', null, cov), h('td', null, base), h('td', { class: 'num' }, eur(sysRows.reduce((a, [, r]) => a + (r[key] || 0), 0))))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Tabelle A.2: Gemeinkostenzuschläge. Sie stehen im CCBOM als eigene Overhead-Zeilen je Made Part, sodass jeder Zuschlag nachvollziehbar ist.'),
    sec('sec-a4', 'A.4  Kosten je Fertigungsprozess'),
    st.families.length ? [h('p', null, 'Prozesskosten je Part aus dem CCBOM (Maschinen- und Lohnzeilen, ohne Material), Spanne über alle Parts, die genau ein Verfahren nutzen. Zum Vergleich der Richtwert aus dem Explanation File 2026.'),
      h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Verfahren'), h('th', { class: 'num' }, 'Parts'), h('th', { class: 'num' }, 'Kosten je Part EUR'), h('th', { class: 'num' }, 'Richtwert 2026 EUR'))),
        h('tbody', null, st.families.map((f) => h('tr', null, h('td', null, f.name), h('td', { class: 'num' }, f.parts), h('td', { class: 'num' }, `${eur(f.cost_min)} – ${eur(f.cost_max)}`), h('td', { class: 'num mut' }, `${f.ref_cost[0]} – ${f.ref_cost[1]}`)))))]
      : h('p', { class: 'mut' }, 'Noch keine Parts mit einem einzelnen Fertigungsverfahren erfasst.'),
    h('p', null, 'Jedes Fertigungsverfahren ist als feste Folge einzelner Schritte modelliert. Arbeitsschritte: Zeit × Lohnsatz. Maschinenschritte: Zeit × Maschinensatz, CO2e = Leistung × Zeit × Strommix (beim Schweißen aus dem Datensatz je Meter Naht). Fremdleistungen: Menge × Preis, CO2e aus dem Datensatz je m². Konstruktion im CAD ist nach S 3.4.18 nicht enthalten.'),
    (d.library.chains || []).filter((c) => !d.used_chains || d.used_chains.includes(c.name)).map((c) => h('div', { class: 'chaindoc' }, h('h3', null, tr(c.name)),
      h('ol', null, c.steps.map((s) => h('li', null, tr(s.name), h('span', { class: 'mut' }, ` · ${s.kind === 'tooling' ? 'Tooling' : s.kind === 'service' ? tr('Fremdleistung') : s.kind === 'machine' ? tr(s.rate) : tr('Arbeit')}${s.ds ? ` · ${s.ds.source === 'idemat' ? 'Idemat' : 'ecoinvent'}: ${s.ds.name}` : ''}`)))))),
    sec('sec-a5', 'A.5  Transport, Overhead und Lagerung (S 3.4.3, S 3.4.24)'),
    d.library.overheads.length ? [
      h('p', null, 'Gemeinsame Overhead-Posten werden einmal hergeleitet und den Parts über eine Menge zugewiesen (Transport je kg Part, Lagerung je Part).'),
      h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Posten'), h('th', null, 'Herleitung'), h('th', { class: 'num' }, 'EUR'), h('th', { class: 'num' }, 'kg CO2e'), h('th', null, 'je'))),
        h('tbody', null, d.library.overheads.map((o) => h('tr', null, h('td', null, o.name, h('div', { class: 'mut', style: { fontSize: '11px' } }, (OH_KINDS.find((k) => k[0] === o.kind) || [0, o.kind])[1])),
          h('td', { style: { fontSize: '11.5px' } }, ohFormula(o, d.library)), h('td', { class: 'num' }, n(o.cost_per_unit, 4)), h('td', { class: 'num' }, kg(o.em_per_unit, 5)), h('td', null, o.unit))))),
      d.library.locations.length ? h('p', { style: { fontSize: '12px' } }, h('b', null, 'Orte: '), d.library.locations.map((l) => `${l.name} (${tr((LOC_KINDS.find((k) => k[0] === l.kind) || [0, l.kind])[1])}${l.address ? ', ' + l.address : ''})`).join(' · ')) : null,
    ] : h('p', { class: 'mut' }, 'Keine gemeinsamen Overhead-Posten angelegt.'),
    sec('sec-a6', 'A.6  Kostenübersicht je System'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'System'), h('th', { class: 'num' }, 'Parts'), h('th', { class: 'num' }, 'Kosten EUR'), h('th', { class: 'num' }, 'CO2e kg'))),
      h('tbody', null, req.map((x) => h('tr', null, h('td', null, `${x.code} · ${x.name}`), h('td', { class: 'num' }, x.parts), h('td', { class: 'num' }, eur(x.cost)), h('td', { class: 'num' }, kg(x.em, 2)))))),
    h('p', null, `Gesamtkosten der Pflicht-Systeme: ${eur(tot.cost)}.`),
    targetsDoc(td, sum),
    part('part-b', 'Teil B – Emissionen'),
    sec('sec-b1', 'B.1  Methodik Carbon Footprint (S 3.6.3)'),
    h('p', null, s.gwp_method),
    h('p', null, `Datenbasis: ${d.meta.ecoinvent || 'ecoinvent 3.9.1'}. Ersatz: ${d.meta.idemat || 'Idemat 2025'}. Strom: ${n(s.grid_factor, 3)} kg CO2e/kWh (${s.grid_factor_name}). LKW: ${n(s.transport_factor, 3)} kg CO2e/tkm (${s.transport_factor_name}). Transporter: ${n(s.van_factor, 3)} kg CO2e/tkm.`),
    h('p', null, `Gesamtemissionen der Pflicht-Systeme: ${fmt1(tot.em)} kg CO2e. Zum Vergleich: so viel stößt ein Pkw (rund 140 g CO2e/km) auf etwa ${n(tot.em / 0.14, 0)} km aus.`),
    isoSection(),
    sec('sec-b2', 'B.2  Emissionen je Fertigungsprozess'),
    st.families.length ? [h('p', null, 'CO2e der Prozesszeilen je Part (Energie der Maschinen), Spanne über alle Parts mit genau einem Verfahren, im Vergleich zum Richtwert aus dem Explanation File 2026.'),
      h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Verfahren'), h('th', { class: 'num' }, 'Parts'), h('th', { class: 'num' }, 'kg CO2e je Part'), h('th', { class: 'num' }, 'Richtwert 2026 kg'), h('th', { class: 'num' }, 'entspricht Pkw-km'))),
        h('tbody', null, st.families.map((f) => h('tr', null, h('td', null, f.name), h('td', { class: 'num' }, f.parts), h('td', { class: 'num' }, `${fmt1(f.em_min)} – ${fmt1(f.em_max)}`), h('td', { class: 'num mut' }, `${f.ref_em[0]} – ${f.ref_em[1]}`), h('td', { class: 'num mut' }, `${n(f.em_min / 0.14, 0)} – ${n(f.em_max / 0.14, 0)}`)))))]
      : h('p', { class: 'mut' }, 'Noch keine Parts mit einem einzelnen Fertigungsverfahren erfasst.'),
    sec('sec-b3', 'B.3  Transportemissionen'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Verkehrsträger'), h('th', { class: 'num' }, 'kg CO2e je Tonnenkilometer'), h('th', { class: 'num' }, 'g CO2e je kg und km'))),
      h('tbody', null, MODES.filter((m) => m[2]).map(([, nm, v]) => h('tr', null, h('td', null, nm), h('td', { class: 'num' }, n(v, 4)), h('td', { class: 'num' }, n(Number(v) || 0, 3)))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Tabelle B.1: Faktoren aus ecoinvent 3.9.1 (Market-Datensätze). Je kg und km gilt: g CO2e = kg CO2e je tkm.'),
    part('part-c', 'Anhang – Eingangswerte (keine Rechnungen)'),
    sec('sec-c1', 'C.1  Basiswerte'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Parameter'), h('th', null, 'Wert'), h('th', null, 'Quelle'))),
      h('tbody', null, [['Strompreis Industrie', `${n(pc.energy_price ?? 0.3, 2)} EUR/kWh`, 'Team-Annahme'], ['Strommix Deutschland', `${n(pc.grid_factor, 3)} kg CO2e/kWh`, pc.grid_factor_name],
        ['Materialgemeinkosten', `${n(pc.oh_material_pct ?? 5, 1)} %`, 'FSG-Best-Practice'], ['Produktionsgemeinkosten', `${n(pc.oh_production_pct ?? 35, 1)} %`, 'FSG-Best-Practice'], ['Verwaltung und Vertrieb', `${n(pc.oh_mgmt_pct ?? 7, 1)} %`, 'FSG-Best-Practice'],
        ['Finanzierungszins Maschinen', 'auf die halbe Anschaffung', 'FSG-Best-Practice'], ['Wechselkurse', d.library.currencies.length ? `${d.library.currencies.length} Währungen (A.2)` : 'keine', 'Bibliothek']]
        .map(([a, b, c]) => h('tr', null, h('td', null, a), h('td', null, b), h('td', { class: 'mut' }, c))))),
    sec('sec-c2', 'C.2  Materialien'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Material'), h('th', { class: 'num' }, 'EUR/kg'), h('th', { class: 'num' }, 'kg CO2e/kg'), h('th', null, 'Quelle / Datensatz'))),
      h('tbody', null, mats.map((m) => h('tr', null, h('td', null, m.name), h('td', { class: 'num' }, n(m.price_per_kg)), h('td', { class: 'num' }, kg(m.factor, 3)),
        h('td', { style: { fontSize: '11.5px' } }, `${m.factor_source === 'idemat' ? 'Idemat 2025' : 'ecoinvent 3.9.1'}: ${m.factor_name || ''}`))))),
    sec('sec-c3', 'C.3  Verwendete Emissionsfaktoren'),
    d.factors.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Quelle'), h('th', null, 'Datensatz'), h('th', { class: 'num' }, 'kg CO2e'), h('th', null, 'je'), h('th', { class: 'num' }, 'Zeilen'))),
      h('tbody', null, d.factors.map((f) => h('tr', null, h('td', null, f.source === 'idemat' ? 'Idemat 2025' : 'ecoinvent 3.9.1'), h('td', { style: { fontSize: '11.5px' } }, f.name), h('td', { class: 'num' }, kg(f.factor, 4)), h('td', null, f.unit), h('td', { class: 'num' }, f.uses)))))
      : h('p', { class: 'mut' }, 'Noch keine Faktoren über die Rechner verknüpft. Sobald Subparts mit Material- oder Datensatz-Rechner angelegt sind, erscheinen sie hier.'),
  ));
}

async function changelog(page) {
  const proj = state.project || {};
  const since = h('input', { class: 'in', type: 'date', style: { width: 'auto' }, value: (proj.freeze_at || '').slice(0, 10) });
  const host = h('div');
  page.append(h('p', { class: 'ink2 noprint', style: { marginBottom: '12px', maxWidth: '75ch' } }, 'S 3.3.2: Änderungen am Fahrzeug nach der Abgabe dürfen als separates Changelog gezeigt werden. Fehlende Parts können nicht nachgereicht werden. Trag das Abgabedatum ein, dann zeigt die Liste alles danach.'),
    h('div', { class: 'toolbar noprint' }, h('span', { class: 'label' }, 'Abgabe CRD'), since,
      h('button', { class: 'btn sm', onclick: async () => { await api(`/projects/${state.pid}`, { method: 'PATCH', body: { freeze_at: since.value } }); proj.freeze_at = since.value; toast('Abgabedatum gespeichert.'); draw(); } }, 'Speichern')), host);
  async function draw() {
    const rows = await api(`/projects/${state.pid}/changelog${since.value ? '?since=' + since.value : ''}`);
    host.innerHTML = '';
    const rel = rows.filter((r) => r.entity === 'part' || r.entity === 'subpart');
    host.append(h('article', { class: 'doc' }, h('div', { class: 'label' }, `${proj.event || ''} · Team ${proj.team_id || ''}`), h('h1', null, 'Changelog CCBOM'),
      h('p', { class: 'mut' }, since.value ? `Änderungen seit ${new Date(since.value).toLocaleDateString(loc())}` : 'Alle Änderungen'),
      rel.length ? h('table', { class: 't', style: { marginTop: '16px' } }, h('thead', null, h('tr', null, h('th', null, 'Datum'), h('th', null, 'Part'), h('th', null, 'Änderung'), h('th', null, 'Alt'), h('th', null, 'Neu'), h('th', null, 'Wer'))),
        h('tbody', null, rel.map((r) => h('tr', null, h('td', { class: 'mono', style: { fontSize: '11.5px', whiteSpace: 'nowrap' } }, r.at.replace('T', ' ').slice(0, 16)),
          h('td', null, h('span', { class: 'mono', style: { fontSize: '11.5px' } }, r.part_no || 'neu'), ' ', r.label || ''),
          h('td', null, `${r.entity === 'subpart' ? 'Subpart ' : ''}${r.action}${r.field ? ' ' + r.field : ''}`),
          h('td', { class: 'mut' }, r.old != null ? String(r.old).slice(0, 40) : ''), h('td', null, r.new != null ? String(r.new).slice(0, 60) : ''), h('td', null, r.by)))))
        : h('p', { style: { marginTop: '16px' } }, 'Keine Änderungen in diesem Zeitraum.')));
  }
  draw();
}

// ------------------------------------------------------------------ Supporting Material File (S 3.5)
async function supportingDoc(page) {
  const d = await api(`/projects/${state.pid}/supporting`);
  const p = d.project;
  const allParts = d.assemblies.flatMap((a) => a.parts.map((x) => Object.assign({ asm: a }, x)));
  let showBought = false;
  const missingHost = h('div', { class: 'noprint' });
  const drawMissing = () => {
    missingHost.innerHTML = '';
    const miss = allParts.filter((x) => !x.images.length && (showBought || x.makebuy === 'm'));
    const withImg = allParts.filter((x) => x.images.length).length;
    missingHost.append(h('div', { class: 'card stack', style: { marginBottom: 'var(--gap)' } },
      h('header', null, h('h2', null, tr(`${miss.length} Parts ohne Bild`)), h('span', { class: 'mut' }, tr(`${withImg} von ${allParts.length} Parts haben ein Bild`)),
        h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px' } }, h('input', { type: 'checkbox', checked: showBought, onchange: (e) => { showBought = e.target.checked; drawMissing(); } }), 'Bought Parts einbeziehen')),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Klick öffnet das Part, dort lädst du unter „Bilder & Zeichnungen“ ein Foto oder eine Zeichnung hoch. Für Made Parts sind Bilder am wichtigsten, Bought Parts erklären sich oft über die Katalognummer.'),
      miss.length ? h('div', { class: 'tablewrap', style: { maxHeight: '260px', overflow: 'auto' } }, h('table', { class: 't' },
        h('tbody', null, miss.map((x) => h('tr', { class: 'click', onclick: () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: x.id })) },
          h('td', { class: 'mono', style: { fontSize: '12px', width: '130px' } }, x.part_no || 'neu'), h('td', { class: 'wrap' }, x.part),
          h('td', null, x.makebuy === 'm' ? h('span', { class: 'tag m' }, 'Made') : h('span', { class: 'tag' }, 'Bought')),
          h('td', { class: 'mut', style: { fontSize: '12px' } }, `${x.asm.system} · ${x.asm.assembly}${x.asm.sub_assembly ? ' / ' + x.asm.sub_assembly : ''}`))))))
        : h('p', { class: 'mut' }, 'Alles bebildert.')));
  };
  drawMissing();
  const img = (a, cls) => h('figure', { class: cls || 'sm-fig' }, h('img', { src: `/api/attachments/${a.id}/file`, alt: a.caption || a.filename }), a.caption ? h('figcaption', null, a.caption) : null);
  const figHost = h('div'), cadHost = h('div', { class: 'noprint' });
  supportingFigures().then((f) => f.forEach((x) => figHost.append(x))).catch(() => {});
  api(`/projects/${state.pid}/cad`).then(async (c) => { if (c.model) { cadHost.append(h('h3', null, tr('3D-Modell des Fahrzeugs (CAD)')), h('p', { class: 'mut', style: { fontSize: '12px' } }, tr('Interaktive Ansicht, wird nicht gedruckt. Für das PDF Ansicht drehen und als Bild am Part oder an der Baugruppe hinterlegen.'))); const box = h('div', { class: 'chartcard' }); cadHost.append(box); await render3d(box, { metric: 'em', scope: 'required' }); } }).catch(() => {});
  const toc = h('nav', { class: 'doc-toc' }, h('h2', null, tr('Inhaltsverzeichnis')), h('ul', null, [['asm-diagrams', tr('Diagramme und Gesamtmodell')]].concat(d.assemblies.filter((a) => a.parts.length || a.images.length).map((a) => ['asm-' + a.id, `${a.system} · ${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`])).map(([id, t]) => h('li', null, h('a', { href: '#' + id }, t)))));
  const today = new Date().toLocaleDateString(loc());
  const doc = h('article', { class: 'doc sm-doc' },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '20px' } },
      h('div', null, h('div', { class: 'label' }, `${p.event || ''} · Team ${p.team_id || ''}`), h('h1', null, 'Supporting Material File'),
        h('p', { class: 'mut' }, `Lions Racing Team e.V. · ${tr(`Stand ${today}`)} · ${d.required.map((c) => `${c} ${state.meta?.systems?.[c] || ''}`).join(', ')}`)),
      h('img', { src: '/static/assets/logo-main.svg', alt: 'Lions Racing Team', style: { width: '150px' } })),
    toc,
    h('section', { class: 'sm-asm', id: 'asm-diagrams' }, h('h2', null, 'Diagramme und Gesamtmodell'), figHost, cadHost),
    d.assemblies.filter((a) => a.parts.length || a.images.length).map((a) => h('section', { class: 'sm-asm', id: 'asm-' + a.id },
      h('h2', null, h('span', { class: 'mono', style: { fontSize: '13px', marginRight: '10px' } }, `${a.system} · ${a.assembly_no || ''}`), `${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`),
      a.images.length ? h('div', { class: 'sm-grid sm-grid-2' }, a.images.map((x) => img(x))) : null,
      a.parts.length ? h('table', { class: 't sm-table' },
        h('thead', null, h('tr', null, h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'M/B'), h('th', { class: 'num' }, 'Menge'), h('th', null, 'Material'), h('th', null, 'Prozesse'))),
        h('tbody', null, a.parts.map((x) => h('tr', null, h('td', { class: 'mono', style: { fontSize: '11px', whiteSpace: 'nowrap' } }, x.part_no || 'neu'),
          h('td', null, x.part, x.comments ? h('div', { class: 'mut', style: { fontSize: '11px' } }, x.comments) : null), h('td', null, x.makebuy === 'm' ? 'Made' : 'Bought'),
          h('td', { class: 'num' }, n(x.quantity)), h('td', { style: { fontSize: '11.5px' } }, x.materials.join(', ')), h('td', { style: { fontSize: '11.5px' } }, x.processes.join(', ')))))) : null,
      a.parts.some((x) => x.images.length) ? h('div', { class: 'sm-grid' }, a.parts.filter((x) => x.images.length).flatMap((x) => x.images.map((im) =>
        h('figure', { class: 'sm-fig' }, h('img', { src: `/api/attachments/${im.id}/file`, alt: im.caption || x.part }),
          h('figcaption', null, h('span', { class: 'mono' }, x.part_no || tr('neu')), ' ', x.part, im.caption ? ` · ${im.caption}` : ''))))) : null)));
  page.append(h('p', { class: 'ink2 noprint', style: { marginBottom: '16px', maxWidth: '75ch' } }, 'Aus den Bildern der Parts und Baugruppen entsteht das Supporting Material File (S 3.5.1): je Baugruppe Übersichtsbilder, die Part-Liste mit Material und Prozessen und die Bilder der Parts. Als PDF drucken und auf der Wettbewerbs-Website hochladen.'),
    missingHost, doc);
}

// ------------------------------------------------------------------ QR labels per assembly
function loadQR() {
  if (window.QRCode) return Promise.resolve(true);
  return new Promise((res) => {
    const s = document.createElement('script');
    s.src = '/static/vendor/qrcode.min.js';
    s.onload = () => res(true); s.onerror = () => res(false);
    document.head.append(s);
  });
}

async function qrLabels(page) {
  const [tree, ok] = await Promise.all([api(`/projects/${state.pid}/tree`), loadQR()]);
  const base = state.meta?.lan_url || location.origin;
  const req = tree.required || [];
  const asms = tree.assemblies.filter((a) => req.includes(a.system)).sort((a, b) => `${req.indexOf(a.system)}${a.assembly}${a.sub_assembly}`.localeCompare(`${req.indexOf(b.system)}${b.assembly}${b.sub_assembly}`));
  page.append(h('p', { class: 'ink2 noprint', style: { marginBottom: '12px', maxWidth: '75ch' } },
    'Ein Aufkleber je Baugruppe der Pflicht-Systeme. Am Auto scannt ihr den Code mit dem Tablet und landet direkt bei der Baugruppe im CCBOM, so könnt ihr den Judges jedes Teil zeigen (die Diskussion findet am Fahrzeug statt, S 3.2.2). Das Tablet muss im selben Netz wie der Rechner mit dem Tool sein.'),
    h('div', { class: 'note noprint', style: { marginBottom: '16px' } }, h('b', null, 'Adresse im Code: '), h('span', { class: 'mono' }, base), '  ', !ok ? h('b', null, tr('QR-Bibliothek nicht geladen (kein Internet?). Die Aufkleber zeigen dann nur die Adresse.')) : null));
  const sheet = h('div', { class: 'qr-sheet' });
  for (const a of asms) {
    const url = `${base}/#ccbom/asm-${a.id}`;
    const code = h('div', { class: 'qr-code' });
    sheet.append(h('div', { class: 'qr-label' }, code,
      h('div', { class: 'qr-text' }, h('div', { class: 'qr-sys' }, `${a.system} · ${a.assembly_no || ''}`), h('div', { class: 'qr-name' }, a.assembly), a.sub_assembly ? h('div', { class: 'qr-sub' }, a.sub_assembly) : null,
        h('div', { class: 'qr-meta' }, tr(`${a.parts} Parts`)), h('img', { src: '/static/assets/logo-main.svg', alt: '', class: 'qr-logo' }))));
    if (ok) new window.QRCode(code, { text: url, width: 112, height: 112, correctLevel: window.QRCode.CorrectLevel.M });
    else code.append(h('div', { class: 'mono', style: { fontSize: '9px', wordBreak: 'break-all' } }, url));
  }
  page.append(asms.length ? sheet : h('div', { class: 'card empty' }, h('h3', null, 'Keine Baugruppen in den Pflicht-Systemen')));
}


// 5a  Einordnung nach ISO 14040/14044. Oberste Ebene = Regelwerk der Formula Student (S 3.4.22–3.4.25, S 3.6.3);
// die ISO-Begriffe stehen darunter und verweisen auf die Regel, die sie erfüllen. "Annahme" = unsere Auslegung, nicht Wortlaut der Regel.
function isoSection() {
  const rows = [
    ['S 3.4.22 Cradle-to-Gate: von der Rohstoffgewinnung bis zum fertigen Teil am Werkstor', 'Systemgrenze (ISO 14044, 4.2.3.3)', 'Alles von der Rohstoffgewinnung über Material, Fertigung und Transporte bis zum fertigen Part. Nutzung, Entsorgung und Entwicklungsaufwand (R&D) liegen außerhalb.', 'Regel'],
    ['S 3.4.22–3.4.25 Ein Part des Fahrzeugs wird bewertet', 'Funktionelle Einheit und Referenzfluss (ISO 14044, 4.2.3.2)', 'Ein Part in der Stückzahl, die im Fahrzeug verbaut ist. Alle Ergebnisse beziehen sich darauf, nicht auf Kilometer oder Lebensdauer.', 'Annahme'],
    ['S 3.4.22–3.4.25 Sachbilanz je Part: Material, Prozesse, Transport', 'Sachbilanz, Life Cycle Inventory (ISO 14044, 4.3)', 'Je Part werden Masse, Material, Fertigungszeiten, Maschinenleistung und Transportweg erfasst und mit Datensätzen verknüpft. Die Erfassung steht in den Subparts des CCBOM.', 'Regel'],
    ['S 3.6.3 Angabe der Faktoren und der Methode', 'Datenquellen und Datenqualität (ISO 14044, 4.2.3.6)', 'Hauptquelle ist ecoinvent 3.9.1, Ersatz ist Idemat 2025, nur wenn ecoinvent nichts Passendes hat. Jeder verwendete Datensatz steht in Abschnitt 7. Strom: Mix Deutschland. Die Datenqualität wurde nicht gesondert bewertet.', 'Annahme'],
    ['S 3.6.3 Angabe der Methode für CO2e', 'Wirkungsabschätzung (ISO 14044, 4.4): Wirkungskategorie Klimawandel, Indikator GWP100 in kg CO2e', 'Alle Klimagase werden mit IPCC 2021 (AR6) GWP100 in CO2-Äquivalente umgerechnet. Biogenes CO2 zählt als null. Andere Wirkungen wie Wasser, Versauerung oder Ressourcen werden nicht betrachtet.', 'Regel'],
    ['S 3.4.11 Bought Parts ohne CO2e, nur Fastener', 'Abschneidekriterium (ISO 14044, 4.2.3.3.3)', 'Zugekaufte Fertigteile werden vom Regelwerk ausgenommen. Das ist ein Abschneiden nach Regel, nicht nach Massen- oder Wirkungsanteil. Nicht zu verwechseln mit dem Systemmodell "cut-off" von ecoinvent.', 'Regel'],
    ['S 3.6.3 Angabe der Faktoren', 'Allokation (ISO 14044, 4.3.4)', 'Wenn ein Prozess mehrere Produkte liefert, teilt ecoinvent nach dem Systemmodell "cut-off" zu. Wir rechnen keine eigene Allokation, wir übernehmen die Datensätze unverändert.', 'Annahme'],
    ['S 3.6.3 Erklärung des Ergebnisses', 'Auswertung, Interpretation (ISO 14044, 4.5) und Unsicherheit', 'Wir weisen Ergebnisse je Part und System aus. Unsicherheiten und Sensitivitäten sind nicht berechnet. Große Werte sollten mit dem Datensatz in Abschnitt 7 nachvollzogen werden.', 'Annahme'],
    ['S 3.5 und S 3.6 Veröffentlichung im Wettbewerb', 'Berichterstattung (ISO 14044, 5) und Kritische Prüfung (ISO 14044, 6)', 'Dieses Dokument ist der Bericht. Eine unabhängige kritische Prüfung ist nicht durchgeführt. ISO verlangt sie für öffentliche Vergleiche zwischen Produkten, hier ist das nicht der Zweck.', 'Annahme'],
  ];
  return [
    h('h2', null, 'B.1a  Einordnung nach ISO 14040 und ISO 14044'),
    h('p', null, 'Das Regelwerk der Formula Student bestimmt, was wir berechnen und wie wir es darstellen. Zusätzlich ordnen wir die Methode in die Begriffe der Normen ISO 14040 (Grundsätze und Rahmen) und ISO 14044 (Anforderungen) ein. Diese beschreiben eine Ökobilanz (Life Cycle Assessment, LCA) in vier Schritten: Ziel und Untersuchungsrahmen, Sachbilanz, Wirkungsabschätzung, Auswertung. Die linke Spalte nennt die Regel der Formula Student, die rechte, wie wir sie im Sinne der ISO-Begriffe umsetzen.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Regel Formula Student'), h('th', null, 'ISO-Begriff'), h('th', null, 'Umsetzung in diesem CCBOM'), h('th', null, 'Status'))),
      h('tbody', null, rows.map((r) => h('tr', null, h('td', { style: { fontSize: '11.5px' } }, r[0]), h('td', { style: { fontSize: '11.5px' } }, r[1]), h('td', { style: { fontSize: '11.5px' } }, r[2]), h('td', null, h('span', { class: 'tag ' + (r[3] === 'Annahme' ? 'warn' : '') }, r[3])))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Regel: folgt direkt aus dem Regelwerk. Annahme: unsere Auslegung, die das Regelwerk nicht wörtlich vorgibt. Das Regelwerk der Formula Student nennt ISO 14040 und ISO 14044 selbst nicht, die Zuordnung ist unsere Einordnung. Die Normen müssen für eine formale Konformitätsaussage gekauft und im Wortlaut geprüft werden.'),
  ];
}


// ------------------------------------------------------------------ Dokumente von Hand bearbeiten
// Der Text wird direkt im Dokument getippt und je Sprache gespeichert. "Neu erzeugen" verwirft die Handarbeit.
async function editable(page, name) {
  const art = page.querySelector('article.doc');
  if (!art) return;
  const key = `doc_html_${name}_${LANG}`;
  const lib = await api(`/projects/${state.pid}/library`);
  const saved = lib.settings[key];
  const note = h('span', { class: 'mut noprint', style: { fontSize: '12.5px' } });
  const nav = (e) => { const a = e.target.closest('a[href^="#sec-"],a[href^="#part-"],a[href^="#asm-"]'); if (a) { e.preventDefault(); document.getElementById(a.getAttribute('href').slice(1))?.scrollIntoView({ behavior: 'smooth' }); } };
  art.addEventListener('click', nav);
  if (saved) { art.innerHTML = saved; note.textContent = 'Von Hand bearbeitete Fassung (' + (LANG === 'en' ? 'English' : 'Deutsch') + ').'; }
  let on = false;
  const btn = h('button', { class: 'btn', onclick: async () => {
    if (!on) { on = true; art.contentEditable = 'true'; art.classList.add('editing'); btn.textContent = tr('Speichern'); note.textContent = tr('Bearbeiten: einfach in den Text klicken und tippen. Tabellenwerte kommen aus den Daten, Änderungen daran besser im CCBOM machen.'); return; }
    on = false; art.contentEditable = 'false'; art.classList.remove('editing');
    await api(`/projects/${state.pid}/settings`, { method: 'PUT', body: { [key]: art.innerHTML } });
    btn.textContent = tr('Bearbeiten'); note.textContent = tr('Gespeichert. Diese Fassung ersetzt die automatisch erzeugte.'); toast(tr('Dokument gespeichert.'));
  } }, 'Bearbeiten');
  const reset = h('button', { class: 'btn', onclick: async () => {
    if (!confirm(tr('Handarbeit verwerfen und das Dokument neu aus den Daten erzeugen?'))) return;
    await api(`/projects/${state.pid}/settings`, { method: 'PUT', body: { [key]: '' } }); location.reload();
  } }, 'Neu erzeugen');
  art.before(h('div', { class: 'toolbar noprint', style: { marginBottom: '12px', gap: '8px', alignItems: 'center' } }, btn, reset, note));
}
