import { loc, state, h, api, pageHead, kg, n, modal, field, inp, toast, num } from './core.js';
import { factorPicker } from './factorpicker.js';

export async function renderFactors(page) {
  const m = state.factorMeta || {};
  page.append(pageHead('Datenbasis für den Carbon Footprint', 'CO2e-Faktoren', null));
  if (!m.available) {
    page.append(h('div', { class: 'card empty' }, h('h3', null, 'Faktor-Datenbank fehlt'), h('p', null, 'data/factors.sqlite wurde nicht gefunden. Siehe README: tools/build_factors.py einmal ausführen.')));
    return;
  }
  const detail = h('div', { class: 'card stack' }, h('h2', null, 'Datensatz'), h('p', { class: 'mut' }, 'Links einen Datensatz wählen, um ihn als Material in die Bibliothek zu übernehmen.'));
  const pick = factorPicker({ onPick: (f) => showDetail(f) });
  page.append(h('div', { class: 'cols c2' }, h('div', { class: 'card stack' }, h('h2', null, 'Suchen'), pick), h('div', { class: 'stack' }, detail,
    h('div', { class: 'card stack' }, h('h2', null, 'Methode'),
      h('dl', { class: 'kv' },
        h('dt', null, 'Hauptquelle'), h('dd', null, 'ecoinvent 3.9.1 cut-off'),
        h('dt', null, 'Datensätze'), h('dd', null, (m.ecoinvent_count || 0).toLocaleString(loc())),
        h('dt', null, 'Methode'), h('dd', null, 'IPCC 2021 GWP100 (AR6)'),
        h('dt', null, 'Systemgrenze'), h('dd', null, 'Cradle-to-Gate'),
        h('dt', null, 'Ersatzquelle'), h('dd', null, `Idemat 2025 · ${(m.idemat_count || 0).toLocaleString(loc())}`),
        h('dt', null, 'Stand'), h('dd', null, m.built || '–')),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Die Werte sind die kumulierten Lebenszyklus-Emissionen je Referenzeinheit, berechnet aus den ecoinvent-Einheitsprozessen (Technosphären-Matrix gelöst wie in Brightway). Biogenes CO2 zählt 0, CO2 aus Landnutzung zählt mit. Idemat nur nehmen, wenn ecoinvent keinen passenden Datensatz hat, und im Explanation File begründen.'),
      h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Tipp: „market for …“ Datensätze enthalten Transport zum Markt und Verluste und passen meist besser als einzelne Produktionsprozesse.')))));

  function showDetail(f) {
    detail.innerHTML = '';
    detail.append(h('header', null, h('h2', null, f.source === 'idemat' ? 'Idemat 2025 (Ersatz)' : 'ecoinvent 3.9.1')),
      h('h3', null, f.name),
      h('dl', { class: 'kv' }, h('dt', null, 'CO2e'), h('dd', null, `${kg(f.gwp, 4)} kg / ${f.unit}`),
        f.price ? [h('dt', null, 'Referenzpreis'), h('dd', null, `${n(f.price, 2)} EUR2005 / ${f.unit}`)] : null,
        h('dt', null, 'ID'), h('dd', { style: { wordBreak: 'break-all', fontSize: '11px' } }, f.id)),
      f.unit === 'kg' ? h('div', null, h('button', { class: 'btn primary', onclick: () => addMaterial(f) }, 'Als Material übernehmen'))
        : h('p', { class: 'mut', style: { fontSize: '13px' } }, `Einheit ${f.unit}: im Subpart-Rechner unter „Datensatz“ nutzen.`));
  }
}

export function addMaterial(f) {
  const name = inp(f.name.replace(/^market (group )?for /, '').split(' | ')[0]);
  const st = inp('', { list: 'mst', placeholder: 'z. B. Aluminum, Steel, Other: …' });
  const price = inp(f.price && f.source === 'ecoinvent' ? (f.price * 1.5).toFixed(2) : '', { numeric: true, inputmode: 'decimal' });
  modal({
    title: 'Material in die Bibliothek', width: 560,
    body: [field('Name im Team', name), field('Subtype auf der Website', st), h('datalist', { id: 'mst' }, (state.meta?.subtypes?.m || []).map((v) => h('option', { value: v }))),
      field('Einkaufspreis €/kg', price, 'Euren echten Preis eintragen. Der ecoinvent-Preis ist von 2005 und nur ein grober Anhaltspunkt.'),
      h('div', { class: 'note' }, `${f.source === 'idemat' ? 'Idemat' : 'ecoinvent'}: ${f.name} · ${kg(f.gwp, 4)} kg CO2e/kg`)],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async () => {
      await api(`/projects/${state.pid}/library/materials`, { method: 'POST', body: { name: name.value, subtype: st.value, price_per_kg: num(price.value), factor_source: f.source, factor_id: f.id, factor_name: f.name, factor: f.gwp, factor_unit: f.unit } });
      close(); toast('Material übernommen.');
    } }, 'Übernehmen')],
  });
}
