// Import a component BOM (e.g. PCB from KiCad / Altium / Eagle / distributor cart) into one (sub-)assembly.
// Each line becomes a bought part (name = description, comment = manufacturer + MPN, quantity),
// with one "Bought Part" material line carrying the unit price. Matches the team's FSG26 convention.
import { state, h, api, icon, modal, field, sel, toast, num, n, eur, tr } from './core.js';

const NAME_MAX = 25;
const COMMENT_MAX = 40;

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', inq = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inq) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') inq = false; else cell += ch;
    } else if (ch === '"') inq = true;
    else if (ch === delim) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; if (row.some((c) => c.trim())) rows.push(row); row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

// header candidates per field, first match wins (lower-case, compared without spaces/punctuation)
const GUESS = {
  name: ['description', 'beschreibung', 'comment', 'value', 'wert', 'bezeichnung', 'partname', 'name', 'customerreference'],
  qty: ['quantity', 'qty', 'menge', 'anzahl', 'stückzahl', 'stueckzahl', 'count', 'quantityperpcb'],
  ref: ['designator', 'reference', 'references', 'refdes', 'ref', 'parts', 'bauteile'],
  mfr: ['manufacturer', 'manufacturer1', 'mfr', 'hersteller', 'manufacturername', 'mfg'],
  mpn: ['mpn', 'manufacturerpartnumber', 'manufacturerpartnumber1', 'mfrpartnumber', 'mfrpart', 'mfgpartnumber', 'herstellerteilenummer', 'partnumber', 'artikelnummer'],
  price: ['unitprice', 'unitpriceeur', 'einzelpreis', 'stückpreis', 'stueckpreis', 'price', 'preis', 'supplierunitprice1', 'unitprice(eur)', 'priceperunit'],
  dnp: ['dnp', 'donotpopulate', 'excludefrombom', 'nichtbestücken', 'nichtbestuecken', 'populate', 'fitted'],
};
const norm = (s) => String(s || '').toLowerCase().replace(/[\s_\-.#:]/g, '');

function guess(headers) {
  const hn = headers.map(norm);
  const out = {};
  for (const [k, cands] of Object.entries(GUESS)) {
    let idx = -1;
    for (const c of cands) { idx = hn.indexOf(c); if (idx >= 0) break; }
    if (idx < 0) for (const c of cands) { idx = hn.findIndex((x) => x.includes(c)); if (idx >= 0) break; }
    out[k] = idx;
  }
  // "Comment" in Altium is the value; prefer a real description if both exist
  return out;
}

function priceOf(v) {
  let t = String(v || '').replace(/[€$£\s]|EUR|USD|GBP/gi, '');
  if (!t) return 0;
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else t = t.replace(',', '.');
  const x = parseFloat(t);
  return isNaN(x) ? 0 : x;
}

function headerRow(rows) {
  // first row within the first 15 that contains a quantity or designator-like header
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const g = guess(rows[i]);
    if ((g.qty >= 0 || g.ref >= 0) && (g.name >= 0 || g.mpn >= 0)) return i;
  }
  return 0;
}

export function openBomImport({ assemblies, defaultAssembly, onDone }) {
  const asmSel = sel(defaultAssembly || '', [['', '— Sub-Assembly wählen —'], ...assemblies.map((x) => [x.id, `${x.system} · ${x.assembly}${x.sub_assembly ? ' / ' + x.sub_assembly : ''}`])]);
  const fileIn = h('input', { type: 'file', accept: '.csv,.txt,.tsv', class: 'in' });
  const mapHost = h('div', { class: 'stack', style: { gap: '10px' } });
  const prevHost = h('div');
  const curSel = sel('EUR', [['EUR', 'EUR'], ...(state.lib?.currencies || []).map((c) => [c.code, `${c.code} (${n(c.rate_to_eur, 4)} €)`])]);
  const upd = h('input', { type: 'checkbox', checked: true });
  const summary = h('span', { class: 'result' });
  let headers = [], data = [], map = {}, items = [], fname = '';

  const build = () => {
    const rate = curSel.value === 'EUR' ? 1 : num((state.lib?.currencies || []).find((c) => c.code === curSel.value)?.rate_to_eur) || 1;
    const get = (r, k) => (map[k] >= 0 ? String(r[map[k]] ?? '').trim() : '');
    items = data.map((r) => {
      const refs = get(r, 'ref');
      let qty = map.qty >= 0 ? num(get(r, 'qty')) : 0;
      if (!qty && refs) qty = refs.split(/[,;\s]+/).filter(Boolean).length;
      const mfr = get(r, 'mfr'), mpn = get(r, 'mpn');
      const fullName = get(r, 'name') || mpn || refs;
      const comment = [mfr, mpn].filter(Boolean).join(' ');
      const dnpRaw = get(r, 'dnp').toLowerCase();
      const positive = map.dnp >= 0 && /populate|fitted|bestück|bestueck/.test(norm(headers[map.dnp])) && !/donot|nicht/.test(norm(headers[map.dnp]));
      const dnp = map.dnp >= 0 && (positive ? /^(no|nein|0|false|n)$/.test(dnpRaw) : /^(x|1|yes|ja|true|dnp|dnf|nf|y)$/.test(dnpRaw));
      return { refs, qty: qty || 1, fullName, part: fullName.slice(0, NAME_MAX), comments: comment.slice(0, COMMENT_MAX), fullComment: comment,
        unit_price: Math.round(priceOf(get(r, 'price')) * rate * 1e6) / 1e6, use: !dnp && !!fullName, dnp };
    }).filter((x) => x.fullName || x.comments);
    drawPreview();
  };

  const drawMap = () => {
    mapHost.innerHTML = '';
    if (!headers.length) return;
    const opts = [['-1', '— keine —'], ...headers.map((hd, i) => [String(i), hd || `Spalte ${i + 1}`])];
    const mk = (k, label, hint) => field(label, sel(String(map[k] ?? -1), opts, { onchange: (e) => { map[k] = +e.target.value; build(); } }), hint);
    mapHost.append(h('div', { class: 'label' }, 'Spalten-Zuordnung (automatisch erkannt, bei Bedarf ändern)'),
      h('div', { class: 'grid4' }, mk('name', 'Part-Name', 'max. 25 Zeichen'), mk('qty', 'Menge', 'Leer: Designatoren zählen'), mk('mfr', 'Hersteller'), mk('mpn', 'Hersteller-Nr. (MPN)')),
      h('div', { class: 'grid4' }, mk('ref', 'Designatoren'), mk('price', 'Stückpreis'), field('Währung des Preises', curSel), mk('dnp', 'Nicht bestücken (DNP)')));
  };

  const drawPreview = () => {
    prevHost.innerHTML = '';
    if (!items.length) { summary.textContent = ''; return; }
    const used = items.filter((x) => x.use);
    const total = used.reduce((a, x) => a + x.qty * x.unit_price, 0);
    const cut = used.filter((x) => x.fullName.length > NAME_MAX).length;
    summary.textContent = tr(`${used.length} von ${items.length} Zeilen · ${used.reduce((a, x) => a + x.qty, 0)} Bauteile · ${eur(total)}`);
    prevHost.append(
      cut ? h('div', { class: 'note', style: { marginBottom: '8px' } }, h('b', null, tr(`${cut} Namen länger als 25 Zeichen:`)), ' ', 'Sie werden gekürzt, weil die Website nur 25 Zeichen speichert. Hersteller und MPN stehen im Kommentar.') : null,
      h('div', { class: 'tablewrap', style: { maxHeight: '320px', overflow: 'auto' } }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Part-Name'), h('th', null, 'Kommentar'), h('th', null, 'Designatoren'), h('th', { class: 'num' }, 'Menge'), h('th', { class: 'num' }, 'Stückpreis'))),
        h('tbody', null, items.map((x) => h('tr', { class: x.use ? '' : 'del' },
          h('td', null, h('input', { type: 'checkbox', checked: x.use, 'aria-label': 'Zeile übernehmen', onchange: (e) => { x.use = e.target.checked; drawPreview(); } })),
          h('td', null, x.part, x.fullName.length > NAME_MAX ? h('span', { class: 'tag warn', style: { marginLeft: '6px' }, title: x.fullName }, 'gekürzt') : null, x.dnp ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, 'DNP') : null),
          h('td', { class: 'mono', style: { fontSize: '12px' } }, x.comments),
          h('td', { class: 'mut', style: { fontSize: '12px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: x.refs }, x.refs),
          h('td', { class: 'num' }, n(x.qty)),
          h('td', { class: 'num' }, x.unit_price ? `${n(x.unit_price, 4)} €` : h('span', { class: 'tag warn' }, 'fehlt'))))))));
  };

  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    if (!f) return;
    fname = f.name;
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
    const rows = parseCSV(text);
    const hi = headerRow(rows);
    headers = rows[hi] || [];
    data = rows.slice(hi + 1);
    map = guess(headers);
    if (map.name >= 0 && map.mpn === map.name) map.mpn = -1;
    drawMap(); build();
    if (!data.length) toast('Keine Zeilen in der Datei gefunden.', true);
  });
  curSel.addEventListener('change', build);

  modal({
    title: 'Stückliste importieren', width: 980,
    body: [
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Für Platinen und andere Baugruppen mit vielen Kaufteilen: Jede Zeile wird ein Bought Part in der gewählten Sub-Assembly, mit Hersteller und MPN als Kommentar und dem Stückpreis als Material-Zeile. CSV-Export aus KiCad, Altium, Eagle oder dem Warenkorb von Mouser, DigiKey, LCSC funktioniert.'),
      h('div', { class: 'grid2' }, field('Ziel: Sub-Assembly', asmSel, 'Leg die Sub-Assembly (z. B. „BSPD PCB“) vorher auf der Website an.'), field('CSV-Datei', fileIn)),
      mapHost, prevHost,
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' } }, upd, 'Vorhandene Parts mit gleichem Hersteller + MPN aktualisieren statt doppelt anlegen (für eine neue Platinen-Revision)'),
      h('div', { class: 'note' }, h('b', null, 'Nicht vergessen:'), ' ', 'Die unbestückte Leiterplatte selbst, Bestückung und Reflow-Löten legst du als eigene Parts bzw. Prozesse an. Bought Parts tragen kein CO2e (S 3.4.11).')],
    footer: (close) => [summary, h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async (e) => {
        if (!asmSel.value) { toast('Bitte eine Sub-Assembly wählen.', true); return; }
        const use = items.filter((x) => x.use);
        if (!use.length) { toast('Keine Zeilen ausgewählt.', true); return; }
        e.target.disabled = true;
        try {
          const r = await api(`/projects/${state.pid}/bom-import`, { method: 'POST', body: {
            assembly_id: +asmSel.value, update_existing: upd.checked, source: fname,
            items: use.map((x) => ({ part: x.part, quantity: x.qty, comments: x.comments, unit_price: x.unit_price,
              sub_comment: (x.refs || x.comments).slice(0, COMMENT_MAX), cost_comment: x.unit_price ? tr(`Stückliste ${fname}`).slice(0, COMMENT_MAX) : '' })),
          } });
          close();
          toast(tr(`Stückliste importiert: ${r.created} neu, ${r.updated} aktualisiert.`));
          onDone && onDone(+asmSel.value);
        } finally { e.target.disabled = false; }
      } }, icon('upload'), 'Importieren')],
  });
}
