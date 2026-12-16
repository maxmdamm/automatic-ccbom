import { loc, tr, state, h, api, pageHead, icon, eur, n, kg, toast } from './core.js';
import { rateFormula, ohFormula, OH_KINDS, LOC_KINDS } from './library.js';
import { targetsDoc } from './targets.js';

export async function renderDocs(page, tab) {
  tab = tab || 'explanation';
  page.append(pageHead('Cost Report Documents, S 3.3', 'Dokumente', [
    h('div', { class: 'seg' }, [['explanation', 'Explanation File'], ['supporting', 'Supporting Material'], ['qr', 'QR-Aufkleber'], ['changelog', 'Changelog']].map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { location.hash = 'dokumente/' + k; } }, l))),
    h('button', { class: 'btn primary', onclick: () => window.print() }, icon('print'), 'Drucken / PDF'),
  ]));
  if (tab === 'changelog') return changelog(page);
  if (tab === 'supporting') return supportingDoc(page);
  if (tab === 'qr') return qrLabels(page);
  return explanation(page);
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
  page.append(h('article', { class: 'doc' },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '20px' } },
      h('div', null, h('div', { class: 'label' }, `${p.event || ''} · Team ${p.team_id || ''}`), h('h1', null, 'Cost and Emissions Explanation File'), h('p', { class: 'mut' }, `Lions Racing Team e.V. · Stand ${today}`)),
      h('img', { src: '/static/assets/logo-main.svg', alt: 'Lions Racing Team', style: { width: '150px' } })),
    h('h2', null, '1  Überblick'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'System'), h('th', { class: 'num' }, 'Parts'), h('th', { class: 'num' }, 'Kosten EUR'), h('th', { class: 'num' }, 'CO2e kg'))),
      h('tbody', null, req.map((x) => h('tr', null, h('td', null, `${x.code} · ${x.name}`), h('td', { class: 'num' }, x.parts), h('td', { class: 'num' }, eur(x.cost)), h('td', { class: 'num' }, kg(x.em, 2)))))),
    h('h2', null, '2  Kostenmodell (S 3.6.2)'),
    h('p', null, s.cost_model),
    h('p', null, 'Alle Kosten in EUR (S 3.4.19). Kosten je Part = Σ (Menge × Stückkosten) über Material, Prozesse, Fastener, Tooling und Overhead; multipliziert mit der Stückzahl im Fahrzeug.'),
    h('h2', null, '3  Stundensätze und Löhne (S 3.4.21)'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Satz'), h('th', { class: 'num' }, 'EUR/h'), h('th', { class: 'num' }, 'kW'), h('th', null, 'Herleitung'))),
      h('tbody', null, rates.map((r) => h('tr', null, h('td', null, r.name, r.notes ? h('div', { class: 'mut', style: { fontSize: '11px' } }, r.notes) : null), h('td', { class: 'num' }, n(r.cost_per_h)), h('td', { class: 'num' }, r.power_kw ? n(r.power_kw) : '–'),
        h('td', { class: 'mono', style: { fontSize: '11px' } }, rateFormula(r)))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Maschinensatz = Anschaffung / Nutzungsdauer / Betriebsstunden + Wartung + Fläche + Energie (+ Bediener). Lohnsatz = Bruttolohn × (1 + Sozialabgaben + Schulung/Verwaltung) / produktive Zeit × (1 + Gemeinkosten). Die produktive Zeit (Faustregel 75 %, rund 1.600 Stunden im Jahr) berücksichtigt Pausen, Urlaub, Krankheit, Schulung und Verwaltung. Studentische Arbeit und gesponserte Teile sind zu realen Industriekosten angesetzt.'),
    h('h2', null, '4  Wechselkurse (S 3.4.19)'),
    d.library.currencies.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Währung'), h('th', { class: 'num' }, '1 Einheit in EUR'), h('th', null, 'Quelle'), h('th', null, 'Stand'))),
      h('tbody', null, d.library.currencies.map((c) => h('tr', null, h('td', { class: 'mono' }, c.code), h('td', { class: 'num' }, n(c.rate_to_eur, 4)), h('td', null, c.source), h('td', { class: 'mono' }, c.date)))))
      : h('p', null, 'Keine Fremdwährungen verwendet.'),
    h('h2', null, '5  Methode Carbon Footprint (S 3.6.3)'),
    h('p', null, s.gwp_method),
    h('p', null, `Datenbasis: ${d.meta.ecoinvent || 'ecoinvent 3.9.1'}. Ersatz: ${d.meta.idemat || 'Idemat 2025'}. Strom: ${n(s.grid_factor, 3)} kg CO2e/kWh (${s.grid_factor_name}). LKW: ${n(s.transport_factor, 3)} kg CO2e/tkm (${s.transport_factor_name}). Transporter: ${n(s.van_factor, 3)} kg CO2e/tkm.`),
    isoSection(),
    h('h2', null, '6  Materialien'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Material'), h('th', { class: 'num' }, 'EUR/kg'), h('th', { class: 'num' }, 'kg CO2e/kg'), h('th', null, 'Quelle / Datensatz'))),
      h('tbody', null, mats.map((m) => h('tr', null, h('td', null, m.name), h('td', { class: 'num' }, n(m.price_per_kg)), h('td', { class: 'num' }, kg(m.factor, 3)),
        h('td', { style: { fontSize: '11.5px' } }, `${m.factor_source === 'idemat' ? 'Idemat 2025' : 'ecoinvent 3.9.1'}: ${m.factor_name || ''}`))))),
    h('h2', null, '7  Verwendete Emissionsfaktoren'),
    d.factors.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Quelle'), h('th', null, 'Datensatz'), h('th', { class: 'num' }, 'kg CO2e'), h('th', null, 'je'), h('th', { class: 'num' }, 'Zeilen'))),
      h('tbody', null, d.factors.map((f) => h('tr', null, h('td', null, f.source === 'idemat' ? 'Idemat 2025' : 'ecoinvent 3.9.1'), h('td', { style: { fontSize: '11.5px' } }, f.name), h('td', { class: 'num' }, kg(f.factor, 4)), h('td', null, f.unit), h('td', { class: 'num' }, f.uses)))))
      : h('p', { class: 'mut' }, 'Noch keine Faktoren über die Rechner verknüpft. Sobald Subparts mit Material- oder Datensatz-Rechner angelegt sind, erscheinen sie hier.'),
    h('h2', null, '8  Overhead, Transport und Lagerung (S 3.4.3, S 3.4.24)'),
    d.library.overheads.length ? [
      h('p', null, 'Gemeinsame Overhead-Posten werden einmal hergeleitet und den Parts über eine Menge zugewiesen (Transport je kg Part, Lagerung je Part).'),
      h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Posten'), h('th', null, 'Herleitung'), h('th', { class: 'num' }, 'EUR'), h('th', { class: 'num' }, 'kg CO2e'), h('th', null, 'je'))),
        h('tbody', null, d.library.overheads.map((o) => h('tr', null, h('td', null, o.name, h('div', { class: 'mut', style: { fontSize: '11px' } }, (OH_KINDS.find((k) => k[0] === o.kind) || [0, o.kind])[1])),
          h('td', { style: { fontSize: '11.5px' } }, ohFormula(o, d.library)), h('td', { class: 'num' }, n(o.cost_per_unit, 4)), h('td', { class: 'num' }, kg(o.em_per_unit, 5)), h('td', null, o.unit))))),
      d.library.locations.length ? h('p', { style: { fontSize: '12px' } }, h('b', null, 'Orte: '), d.library.locations.map((l) => `${l.name} (${tr((LOC_KINDS.find((k) => k[0] === l.kind) || [0, l.kind])[1])}${l.address ? ', ' + l.address : ''})`).join(' · ')) : null,
    ] : h('p', { class: 'mut' }, 'Keine gemeinsamen Overhead-Posten angelegt.'),
    h('h2', null, '9  Prozessketten (S 3.4.16)'),
    h('p', null, 'Jedes Fertigungsverfahren ist als feste Folge einzelner Schritte modelliert. Arbeitsschritte: Zeit × Lohnsatz. Maschinenschritte: Zeit × Maschinensatz, CO2e = Leistung × Zeit × Strommix (beim Schweißen aus dem Datensatz je Meter Naht). Fremdleistungen: Menge × Preis, CO2e aus dem Datensatz je m². Konstruktion im CAD ist nach S 3.4.18 nicht enthalten.'),
    (d.library.chains || []).filter((c) => !d.used_chains || d.used_chains.includes(c.name)).map((c) => h('div', { class: 'chaindoc' }, h('h3', null, tr(c.name)),
      h('ol', null, c.steps.map((s) => h('li', null, tr(s.name), h('span', { class: 'mut' }, ` · ${s.kind === 'tooling' ? 'Tooling' : s.kind === 'service' ? tr('Fremdleistung') : s.kind === 'machine' ? tr(s.rate) : tr('Arbeit')}${s.ds ? ` · ${s.ds.source === 'idemat' ? 'Idemat' : 'ecoinvent'}: ${s.ds.name}` : ''}`)))))),
    targetsDoc(td, sum),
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
  const today = new Date().toLocaleDateString(loc());
  const doc = h('article', { class: 'doc sm-doc' },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '20px' } },
      h('div', null, h('div', { class: 'label' }, `${p.event || ''} · Team ${p.team_id || ''}`), h('h1', null, 'Supporting Material File'),
        h('p', { class: 'mut' }, `Lions Racing Team e.V. · ${tr(`Stand ${today}`)} · ${d.required.map((c) => `${c} ${state.meta?.systems?.[c] || ''}`).join(', ')}`)),
      h('img', { src: '/static/assets/logo-main.svg', alt: 'Lions Racing Team', style: { width: '150px' } })),
    d.assemblies.filter((a) => a.parts.length || a.images.length).map((a) => h('section', { class: 'sm-asm' },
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
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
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
    h('h2', null, '5a  Einordnung nach ISO 14040 und ISO 14044'),
    h('p', null, 'Das Regelwerk der Formula Student bestimmt, was wir berechnen und wie wir es darstellen. Zusätzlich ordnen wir die Methode in die Begriffe der Normen ISO 14040 (Grundsätze und Rahmen) und ISO 14044 (Anforderungen) ein. Diese beschreiben eine Ökobilanz (Life Cycle Assessment, LCA) in vier Schritten: Ziel und Untersuchungsrahmen, Sachbilanz, Wirkungsabschätzung, Auswertung. Die linke Spalte nennt die Regel der Formula Student, die rechte, wie wir sie im Sinne der ISO-Begriffe umsetzen.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Regel Formula Student'), h('th', null, 'ISO-Begriff'), h('th', null, 'Umsetzung in diesem CCBOM'), h('th', null, 'Status'))),
      h('tbody', null, rows.map((r) => h('tr', null, h('td', { style: { fontSize: '11.5px' } }, r[0]), h('td', { style: { fontSize: '11.5px' } }, r[1]), h('td', { style: { fontSize: '11.5px' } }, r[2]), h('td', null, h('span', { class: 'tag ' + (r[3] === 'Annahme' ? 'warn' : '') }, r[3])))))),
    h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Regel: folgt direkt aus dem Regelwerk. Annahme: unsere Auslegung, die das Regelwerk nicht wörtlich vorgibt. Das Regelwerk der Formula Student nennt ISO 14040 und ISO 14044 selbst nicht, die Zuordnung ist unsere Einordnung. Die Normen müssen für eine formale Konformitätsaussage gekauft und im Wortlaut geprüft werden.'),
  ];
}
