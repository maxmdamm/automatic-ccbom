import { odometer, decode, collapseRow } from './fx.js';
import { state, h, api, icon, eur, kg, n, num, pageHead, modal, confirmBox, field, inp, sel, toast, mbTag, statusTag, STATUS, sevTag, debounce, load, save, go } from './core.js';
import { factorPicker } from './factorpicker.js';
import { setWhere, stackFor, others } from './presence.js';
import { openBomImport } from './bomimport.js';
import { gallery } from './attachments.js';
import { openApplyChain } from './chains.js';
import { avatar, tr, popover } from './core.js';

// What each subpart category means (FS Rules 2027, S 3.4), for new team members.
const TYPE_INFO = {
  m: { title: 'Material', rule: 'S 3.4.3, S 3.4.9',
    what: 'Das Rohmaterial, aus dem das Part entsteht: Platte, Rohr, Stange, Prepreg, Filament, Harz. Bei Bought Parts das gekaufte Teil selbst.',
    enter: 'Rohmasse inkl. Verschnitt × Preis je kg; CO2e kommt aus ecoinvent über die Bibliothek. Bought Part: nur den Preis, CO2e bleibt 0.',
    ex: '„EN AW-7075 Platte 10 mm“, 0,35 kg · „Bought Part“ Lager SKF 6001',
    not: 'Schrauben und Kleber (das sind Fastener).' },
  p: { title: 'Prozesse', rule: 'S 3.4.16, S 3.4.21',
    what: 'Alle Arbeitsschritte vom Material zum fertigen Part und die Montage: Part, Baugruppe und Einbau ins Fahrzeug.',
    enter: 'Zeit × Stundensatz (Maschine und/oder Arbeit). CO2e entsteht über die Maschinenleistung × Strommix. Rüsten und Programmieren gehören dazu.',
    ex: '„CNC-Fräsen“ 0,5 h · „Schweißen“ 0,3 h · „Montage am Monocoque“ 0,1 h',
    not: 'Entwicklungs- und Konstruktionsstunden (S 3.4.18).' },
  f: { title: 'Fastener', rule: 'S 3.4.11–3.4.13',
    what: 'Zusatzteile, mit denen ein Part oder eine Baugruppe befestigt wird: Schrauben, Muttern, Scheiben, Nieten, Kleber, Kabelbinder, Befestigungs-Tape.',
    enter: 'Norm und Größe im Kommentar, Stückzahl, Preis und CO2e (Masse × Stahl-/Alu-Faktor). Auch bei Bought Parts mit CO2e!',
    ex: '„DIN 912 M6×20 8.8“, 4 Stück · „Loctite 243“',
    not: 'Kantenschutz-Tape und Sicherungsdraht (das sind Parts). Selbst gefertigte Fastener sind Parts.' },
  t: { title: 'Tooling', rule: 'S 3.4.14, S 3.4.15',
    what: 'Teilspezifische Werkzeuge, ohne die das Part nicht in seine Form kommt: Laminierformen, Gussformen, Schweißvorrichtungen, Biege- und Stanzwerkzeuge, Bohrschablonen.',
    enter: 'Werkzeugkosten und ggf. CO2e des Werkzeugs, geteilt durch die Anzahl der damit gebauten Teile.',
    ex: '„Laminierform Seitenkasten (Alu)“ 1.200 € / 2 Teile',
    not: 'Hand- und Elektrowerkzeuge und Maschinen (die stecken im Stundensatz).' },
  o: { title: 'Overhead', rule: 'S 3.4.3, S 3.4.24',
    what: 'Alles, was zur Fertigung und Montage gehört, aber in keine andere Kategorie passt: Transport zwischen den Schritten, Lagerung, Verpackung, Prüfung und Vermessung, Entsorgung von Verschnitt.',
    enter: 'Am besten einen gemeinsamen Posten aus der Bibliothek (Overhead & Orte) wählen, dann bleibt alles einheitlich. Transport: Masse × Strecke × Faktor je tkm.',
    ex: '„Transport Werkstatt → Pulverbeschichter“ · „Lagerung Teilelager“',
    not: 'Entwicklungsstunden und Investitionen in Gebäude (S 3.4.18).' },
};
function typeInfo(t) {
  const i = TYPE_INFO[t];
  return [h('h4', null, h('span', { class: 'typechip on' }, t), i.title, h('span', { class: 'rule' }, i.rule)),
    h('dl', null, h('dt', null, 'Was ist das?'), h('dd', null, i.what), h('dt', null, 'Was trägst du ein?'), h('dd', null, i.enter),
      h('dt', null, 'Beispiel'), h('dd', null, i.ex), h('dt', null, 'Gehört nicht dazu'), h('dd', null, i.not))];
}
export function typeChipButton(t) {
  return h('button', { type: 'button', class: 'typechip on', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Was gehört hierher?',
    onclick: (e) => { e.stopPropagation(); popover(e.currentTarget, typeInfo(t)); } }, t);
}

let listWhere = 'CCBOM';
window.addEventListener('ccbom:presence', () => {
  document.querySelectorAll('td.live[data-pid]').forEach((td) => { td.innerHTML = ''; const st = stackFor(+td.dataset.pid); if (st) td.append(st); });
});

const TYPES = [['m', 'Material'], ['p', 'Prozesse'], ['f', 'Fastener'], ['t', 'Tooling'], ['o', 'Overhead']];
const TYPE1 = { m: 'Material', p: 'Prozess', f: 'Fastener', t: 'Tooling', o: 'Overhead' };
let ui = load('ccbom.bomui', { open: {}, sel: null, q: '', mb: '', st: '', err: false });
const keep = () => save('ccbom.bomui', ui);

// ------------------------------------------------------------------ page
export async function renderBom(page, sysArg) {
  let openAfter = null, asmArg = null;
  if (sysArg && sysArg.startsWith('asm-')) asmArg = +sysArg.slice(4);
  else if (sysArg && sysArg.startsWith('part-')) openAfter = +sysArg.slice(5);
  else if (sysArg) { ui.sel = { sys: sysArg }; ui.open[sysArg] = true; keep(); }
  if (sysArg) history.replaceState(null, '', '#ccbom');
  const tree = await api(`/projects/${state.pid}/tree`);
  state.tree = tree;
  if (asmArg) { const a = tree.assemblies.find((x) => x.id === asmArg); if (a) { ui.sel = { sys: a.system, asm: a.id }; ui.open[a.system] = true; keep(); } }
  if (openAfter) setTimeout(() => openPart(openAfter), 50);
  const head = pageHead('CCBOM', state.project?.name || 'CCBOM', [
    h('button', { class: 'btn', onclick: () => addAssembly() }, icon('plus'), 'Assembly'),
    h('button', { class: 'btn', onclick: () => startBomImport() }, icon('upload'), 'Stückliste (CSV)'),
    h('button', { class: 'btn primary', onclick: () => addPart() }, icon('plus'), 'Part'),
  ]);
  const left = h('div', { class: 'treecard' });
  const right = h('div', { style: { minWidth: 0 } });
  page.append(head, h('div', { class: 'bom' }, left, right));
  drawTree(left, right);
  drawParts(right);
}

function sysGroups() {
  const t = state.tree;
  const sys = {};
  for (const a of t.assemblies) {
    const code = a.system || '?';
    const g = sys[code] = sys[code] || { code, name: state.meta?.systems?.[code] || code, asms: [], cost: 0, em: 0, parts: 0, issues: 0 };
    g.asms.push(a); g.cost += a.cost; g.em += a.em; g.parts += a.parts; g.issues += a.issues;
  }
  const req = state.tree?.required || state.meta?.required || [];
  return Object.values(sys).sort((a, b) => (req.includes(b.code) - req.includes(a.code)) || a.code.localeCompare(b.code));
}

function drawTree(left, right) {
  left.innerHTML = '';
  const req = state.tree?.required || state.meta?.required || [];
  const all = h('li', null, h('div', { class: 'sys' + (!ui.sel ? ' on' : ''), onclick: () => { ui.sel = null; keep(); drawTree(left, right); drawParts(right); } },
    h('span', { class: 'code' }, '∑'), h('span', { class: 'nm' }, 'Alle Parts'), h('span', { class: 'meta' }, state.tree.parts.filter((p) => !p.pending_delete).length)));
  const items = sysGroups().map((g) => {
    const open = !!ui.open[g.code];
    // group assemblies: main assembly + its sub-assemblies (same assembly name)
    const byName = {};
    g.asms.forEach((a) => { (byName[a.assembly] = byName[a.assembly] || []).push(a); });
    const asmNodes = Object.entries(byName).sort((a, b) => a[0].localeCompare(b[0])).flatMap(([name, list]) => {
      list.sort((a, b) => (a.sub_assembly || '').localeCompare(b.sub_assembly || ''));
      return list.map((a) => h('div', { class: 'asm' + (a.sub_assembly ? ' subasm' : '') + (ui.sel?.asm === a.id ? ' on' : ''), title: a.assembly_no,
        onclick: (e) => { e.stopPropagation(); ui.sel = { sys: g.code, asm: a.id }; keep(); drawTree(left, right); drawParts(right); } },
      h('span', { class: 'nm' }, a.sub_assembly ? '↳ ' + a.sub_assembly : (name || a.assembly_no || 'ohne Namen')),
      a.issues ? h('span', { class: 'dot error', title: `${a.issues} Fehler` }) : null,
      h('span', { class: 'meta' }, a.parts),
      !a.uid ? h('span', { class: 'tag warn', title: 'Nur lokal angelegt' }, 'lokal') : null));
    });
    return h('li', { class: open ? 'open' : '' },
      h('div', { class: 'sys' + (ui.sel?.sys === g.code && !ui.sel.asm ? ' on' : ''), onclick: () => { ui.open[g.code] = !open || !(ui.sel?.sys === g.code && !ui.sel.asm) ? true : false; ui.sel = { sys: g.code }; keep(); drawTree(left, right); drawParts(right); } },
        icon('chev'), h('span', { class: 'code' }, g.code), h('span', { class: 'nm', title: g.name }, g.name),
        req.includes(g.code) ? h('span', { class: 'dot', style: { background: 'var(--accent)' }, title: 'Pflicht 2027' }) : h('span', { class: 'meta', title: 'S 3.4.6: nicht gefordert, wird nicht geprüft' }, 'n. g.'),
        h('span', { class: 'meta' }, g.parts)),
      open ? asmNodes : null);
  });
  left.append(h('ul', { class: 'tree' }, all, items));
}

function filtered() {
  const t = state.tree;
  const amap = Object.fromEntries(t.assemblies.map((a) => [a.id, a]));
  const q = ui.q.trim().toLowerCase();
  return t.parts.filter((p) => {
    const a = amap[p.assembly_id] || {};
    if (ui.sel?.asm && p.assembly_id !== ui.sel.asm) return false;
    if (ui.sel?.sys && a.system !== ui.sel.sys) return false;
    if (ui.mb && p.makebuy !== ui.mb) return false;
    if (ui.st && (p.status || 'open') !== ui.st) return false;
    if (ui.err && !p.errors) return false;
    if (q && !`${p.part_no} ${p.part} ${p.comments} ${p.owner} ${a.assembly} ${a.sub_assembly}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function drawParts(right) {
  right.innerHTML = '';
  const amap = Object.fromEntries(state.tree.assemblies.map((a) => [a.id, a]));
  const selAsm = ui.sel?.asm ? amap[ui.sel.asm] : null;
  const title = selAsm ? `${selAsm.assembly}${selAsm.sub_assembly ? ' / ' + selAsm.sub_assembly : ''}` : ui.sel?.sys ? (state.meta?.systems?.[ui.sel.sys] || ui.sel.sys) : 'Alle Parts';
  listWhere = 'CCBOM · ' + (selAsm ? `${selAsm.system} ${title}` : title);
  if (!drawer) setWhere({ view: 'ccbom', where: listWhere, part_id: null, editing: false });
  const tableHost = h('div');
  const search = h('input', { class: 'in', placeholder: 'Suchen: Part-Nr., Name, Kommentar, Person', value: ui.q, 'aria-label': 'Parts durchsuchen',
    oninput: debounce((e) => { ui.q = e.target.value; keep(); table(); }, 150) });
  const seg = (key, opts) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: ui[key] === v ? 'on' : '', onclick: () => { ui[key] = v; keep(); drawParts(right); } }, l)));
  right.append(
    h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' } },
      h('h2', null, title), selAsm ? h('span', { class: 'mono mut', style: { fontSize: '12px' } }, selAsm.assembly_no) : null,
      selAsm ? h('button', { class: 'btn sm', style: { marginLeft: 'auto' }, onclick: () => assemblyImages(selAsm) }, icon('upload'), 'Bilder der Baugruppe') : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search'), search),
      seg('mb', [['', 'Alle'], ['m', 'Made'], ['b', 'Bought']]),
      h('select', { class: 'in', style: { width: 'auto' }, 'aria-label': 'Status', onchange: (e) => { ui.st = e.target.value; keep(); table(); } },
        h('option', { value: '' }, 'Jeder Status'), Object.entries(STATUS).map(([k, v]) => h('option', { value: k, selected: ui.st === k }, v))),
      h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px' } },
        h('input', { type: 'checkbox', checked: ui.err, onchange: (e) => { ui.err = e.target.checked; keep(); table(); } }), 'Nur mit Fehlern')),
    tableHost);
  function table() {
    const list = filtered();
    tableHost.innerHTML = '';
    if (!list.length) {
      tableHost.append(h('div', { class: 'card empty' }, h('h3', null, state.tree.parts.length ? 'Keine Parts für diese Auswahl' : 'Noch keine Parts'),
        h('p', null, state.tree.parts.length ? 'Filter zurücksetzen oder ein anderes Assembly wählen.' : 'Importiere den Snapshot oder lege ein Part an.'),
        selAsm ? h('button', { class: 'btn primary', onclick: () => addPart() }, icon('plus'), 'Part in diesem Assembly') : null));
      return;
    }
    let tc = 0, te = 0;
    list.forEach((p) => { if (!p.pending_delete) { tc += p.cost; te += p.em; } });
    const rows = list.map((p) => {
      const a = amap[p.assembly_id] || {};
      return h('tr', { class: 'click' + (p.pending_delete ? ' del' : ''), onclick: () => openPart(p.id) },
        h('td', { class: 'live', 'data-pid': p.id, style: { width: '1%', paddingRight: 0 } }, stackFor(p.id)),
        h('td', { class: 'mono', style: { fontSize: '12px', whiteSpace: 'nowrap' } }, p.part_no || h('span', { class: 'tag warn' }, 'neu')),
        h('td', { class: 'wrap' }, h('div', null, p.part), h('div', { class: 'mut', style: { fontSize: '12px' } }, [p.comments, !selAsm ? (a.sub_assembly || a.assembly) : null].filter(Boolean).join(' · '))),
        h('td', null, mbTag(p.makebuy)),
        h('td', null, h('div', { style: { display: 'flex', gap: '3px' } }, ['m', 'p', 'f', 't', 'o'].map((t) => h('span', { class: 'typechip' + (p.types.includes(t) ? ' on' : ''), title: TYPE1[t] }, t)))),
        h('td', { class: 'num' }, n(p.quantity)),
        h('td', { class: 'num' }, eur(p.cost)),
        h('td', { class: 'num' }, kg(p.em, 3)),
        h('td', null, statusTag(p.status)),
        h('td', null, !p.in_scope ? h('span', { class: 'mut', title: 'System nicht gefordert, wird nicht geprüft' }, '–') : p.errors ? h('span', { class: 'tag bad', title: 'Fehler' }, p.errors) : p.warns ? h('span', { class: 'tag warn' }, p.warns) : h('span', { class: 'dot ok', title: 'Keine Fehler' })),
        h('td', { class: 'mut', style: { fontSize: '12px' } }, p.owner || ''));
    });
    tableHost.append(h('div', { class: 'tablewrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', { 'aria-label': 'Wer ist hier' }, ''), h('th', null, 'Part-Nr.'), h('th', null, 'Part'), h('th', null, 'M/B'), h('th', null, 'Inhalt'), h('th', { class: 'num' }, 'Menge'),
        h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'CO2e kg'), h('th', null, 'Status'), h('th', null, 'Prüfung'), h('th', null, 'Wer'))),
      h('tbody', null, rows),
      h('tfoot', null, h('tr', null, h('td', { colspan: 6 }, `${list.length} Parts`), h('td', { class: 'num' }, eur(tc)), h('td', { class: 'num' }, kg(te, 3)), h('td', { colspan: 3 }))))));
  }
  table();
}

export async function refreshBom() { return reloadPage(); }

async function assemblyImages(a) {
  const body = h('div', { class: 'stack' });
  const load = async () => {
    const items = await api(`/projects/${state.pid}/attachments?assembly_id=${a.id}`);
    body.innerHTML = '';
    body.append(h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'Übersichtsbilder, Explosionsansichten und Zeichnungen der ganzen Baugruppe. Sie stehen im Supporting Material vor den Parts.'),
      gallery({ assemblyId: a.id, items, onChange: load }));
  };
  await load();
  modal({ title: tr(`Bilder: ${a.assembly}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`), width: 900, body });
}

async function startBomImport() {
  if (!state.tree?.assemblies?.length) { toast('Erst einen Snapshot importieren oder ein Assembly anlegen.', true); return; }
  state.lib = await api(`/projects/${state.pid}/library`);
  const asms = state.tree.assemblies.slice().sort((a, b) => `${a.system}${a.assembly}${a.sub_assembly}`.localeCompare(`${b.system}${b.assembly}${b.sub_assembly}`));
  openBomImport({ assemblies: asms, defaultAssembly: ui.sel?.asm || '', onDone: async (aid) => {
    const a = asms.find((x) => x.id === aid);
    if (a) { ui.sel = { sys: a.system, asm: aid }; ui.open[a.system] = true; keep(); }
    await reloadPage();
  } });
}

async function reloadPage() {
  const page = document.querySelector('.page');
  if (!page || !location.hash.startsWith('#ccbom')) return;
  const tree = await api(`/projects/${state.pid}/tree`);
  state.tree = tree;
  const left = page.querySelector('.treecard'), right = page.querySelector('.bom > div:last-child');
  if (left && right) { drawTree(left, right); drawParts(right); }
}

// ------------------------------------------------------------------ assemblies / parts
function addAssembly() {
  const systems = Object.entries(state.meta.systems);
  const s = sel(ui.sel?.sys || 'LV', systems.map(([k, v]) => [k, `${k} · ${v}`]));
  const a = inp(''), sub = inp(''), no = inp(''), uid = inp('', { numeric: true });
  modal({
    title: 'Assembly anlegen', width: 580,
    body: [h('div', { class: 'note' }, h('b', null, 'Assemblies sind beim Upload nur Referenz. '), 'Leg sie zuerst auf der Wettbewerbs-Website an und importiere dann den Snapshot neu (Projekt aktualisieren). Lokal angelegte Assemblies helfen beim Planen, ihre Parts werden aber erst exportiert, wenn die assembly_uid eingetragen ist.'),
      field('System', s), h('div', { class: 'grid2' }, field('Assembly', a), field('Sub-Assembly (optional)', sub)),
      h('div', { class: 'grid2' }, field('Assembly-Nr.', no, 'z. B. 353-LV-A0003-011'), field('assembly_uid (von der Website)', uid, 'Leer lassen, wenn noch nicht vorhanden'))],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async () => {
      if (!a.value.trim()) { toast('Name fehlt.', true); return; }
      const r = await api(`/projects/${state.pid}/assemblies`, { method: 'POST', body: { system: s.value, assembly: a.value, sub_assembly: sub.value, assembly_no: no.value, uid: uid.value } });
      ui.sel = { sys: s.value, asm: r.id }; ui.open[s.value] = true; keep(); close(); reloadPage();
    } }, 'Anlegen')],
  });
}

function addPart() {
  const asms = state.tree.assemblies.slice().sort((a, b) => `${a.system}${a.assembly}${a.sub_assembly}`.localeCompare(`${b.system}${b.assembly}${b.sub_assembly}`));
  if (!asms.length) { toast('Erst einen Snapshot importieren oder ein Assembly anlegen.', true); return; }
  const def = ui.sel?.asm || (asms.find((a) => a.system === ui.sel?.sys) || asms[0]).id;
  const a = sel(def, asms.map((x) => [x.id, `${x.system} · ${x.assembly}${x.sub_assembly ? ' / ' + x.sub_assembly : ''}`]));
  const name = inp('', { placeholder: 'Klarer Name, z. B. „Steering Wheel Quick Release“' });
  const qty = inp('1', { numeric: true, inputmode: 'decimal' });
  const comm = inp('', { placeholder: 'Hersteller, Typ, Norm, Werkstoff …' });
  let mb = 'b';
  const mbHost = h('div');
  const drawMb = () => { mbHost.innerHTML = ''; mbHost.append(decision(mb, (v) => { mb = v; drawMb(); })); };
  drawMb();
  modal({
    title: 'Part anlegen', width: 720,
    body: [field('Assembly', a), field('Part-Name', name, 'S 3.4.7: Der Name beschreibt genau, was enthalten ist.'), h('div', { class: 'grid2' }, field('Menge im Fahrzeug', qty), field('Kommentar', comm)),
      h('div', { class: 'label' }, 'Make or Buy'), mbHost],
    footer: (close) => [h('button', { class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: async () => {
      if (!name.value.trim()) { toast('Name fehlt.', true); return; }
      const r = await api(`/projects/${state.pid}/parts`, { method: 'POST', body: { assembly_id: +a.value, part: name.value.trim(), quantity: num(qty.value) || 1, makebuy: mb, comments: comm.value, owner: state.user } });
      close(); await reloadPage(); openPart(r.id);
    } }, 'Anlegen und befüllen')],
  });
}

// Make/Buy decision (FSG CCBOM decision chart, S 3.4.8–3.4.10)
function decision(mb, onSet) {
  const st = decision.st = decision.st || {};
  const cat = st.cat ?? (mb === 'm' ? null : true);
  const mod = st.mod ?? null;
  const set = (k, v) => { st[k] = v; const res = st.cat === false ? 'm' : st.mod === true ? 'm' : 'b'; onSet(res); };
  const yn = (k, cur) => h('div', { class: 'ans' }, h('button', { type: 'button', class: 'btn sm' + (cur === true ? ' dark' : ''), onclick: () => set(k, true) }, 'Ja'),
    h('button', { type: 'button', class: 'btn sm' + (cur === false ? ' dark' : ''), onclick: () => set(k, false) }, 'Nein'));
  const outTxt = (cat == null && mod == null && mb === 'm') ? 'Made Part: alles berechnen (Material, Prozesse, Fastener, Tooling, Overhead).' : cat === false ? 'Made Part: alles berechnen (Material, Prozesse, Fastener, Tooling, Overhead).'
    : mod === true ? 'Modifiziertes Bought Part = Made Part (S 3.4.9). Bought Part als Material ohne CO2e, dazu Prozesse, Fastener usw.'
      : 'Bought Part (S 3.4.8). Als Material ohne CO2e eintragen, dazu nur die nötigen Fastener.';
  return h('div', { class: 'decide' },
    h('div', null, h('span', { class: 'q' }, 'Kaufst du es fertig aus einem Katalog?'), yn('cat', cat), h('span', { class: 'mut', style: { fontSize: '12px' } }, 'S 3.4.10: Nur Katalogteile dürfen Bought Parts sein.')),
    h('div', { class: cat === false ? 'dim' : '' }, h('span', { class: 'q' }, 'Veränderst du es?'), yn('mod', mod), h('span', { class: 'mut', style: { fontSize: '12px' } }, 'Bohren, kürzen, beschichten …')),
    h('div', null, h('span', { class: 'q' }, 'Ergebnis'), h('div', null, mb === 'm' ? h('span', { class: 'tag m' }, 'Made Part') : h('span', { class: 'tag' }, 'Bought Part')), h('span', { class: 'out' }, outTxt)));
}

// ------------------------------------------------------------------ part drawer
let drawer = null;
export async function openPart(id) {
  if (!state.pid) return;
  if (drawer) drawer.close(true);
  const scrim = h('div', { class: 'scrim' });
  const el = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true' });
  let lib = null;
  let cur = null;
  let lockedBy = null;
  const live = h('div', { class: 'livebar', hidden: true });
  const drawLive = () => {
    const list = others().filter((e) => e.part_id === id);
    live.hidden = !list.length; live.innerHTML = '';
    if (list.length) live.append(h('span', { class: 'avstack' }, list.slice(0, 4).map((e) => avatar(e, 22))),
      h('span', null, `${list.map((e) => e.user).join(', ')} ${list.length > 1 ? 'sind' : 'ist'} auch in diesem Part${list.some((e) => e.editing) ? (list.length > 1 ? ' und bearbeiten gerade eine Zeile.' : ' und bearbeitet gerade eine Zeile.') : '.'}`));
  };
  const onPresence = () => drawLive();
  const onChanges = async (e) => {
    const hit = e.detail.filter((c) => c.part_id === id);
    if (!hit.length) return;
    const by = [...new Set(hit.map((c) => c.user))].join(', ');
    if (document.querySelector('.modal')) { toast(`${by} hat dieses Part gerade geändert. Nach dem Schließen siehst du den neuen Stand.`); pendingReload = true; return; }
    if (document.activeElement && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { pendingReload = true; toast(`${by} hat dieses Part geändert.`); return; }
    try { render(await api(`/parts/${id}`)); toast(`${by} hat dieses Part geändert. Ansicht aktualisiert.`); } catch { /* part deleted */ }
  };
  let pendingReload = false;
  const reloadTimer = setInterval(async () => {
    if (pendingReload && !document.querySelector('.modal') && !(document.activeElement && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) {
      pendingReload = false; try { render(await api(`/parts/${id}`)); } catch { /* ignore */ }
    }
  }, 1500);
  window.addEventListener('ccbom:presence', onPresence);
  window.addEventListener('ccbom:changes', onChanges);
  const close = (silent) => {
    scrim.remove(); el.remove(); document.removeEventListener('keydown', key); drawer = null;
    window.removeEventListener('ccbom:presence', onPresence); window.removeEventListener('ccbom:changes', onChanges); clearInterval(reloadTimer);
    if (!lockedBy) api(`/parts/${id}/unlock`, { method: 'POST', quiet: [400, 404, 423] }).catch(() => {});
    if (!silent) setWhere({ view: 'ccbom', where: listWhere, part_id: null, editing: false });
    if (!silent && dirty) reloadPage();
  };
  const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal')) close(); };
  scrim.addEventListener('click', () => close());
  document.addEventListener('keydown', key);
  document.body.append(scrim, el);
  drawer = { close };
  let dirty = false;
  el.append(h('div', { class: 'empty' }, h('div', { class: 'spin' })));
  try { await api(`/parts/${id}/lock`, { method: 'POST', quiet: [423] }); } catch (e) { if (e.status === 423) lockedBy = (e.holder || e.message.replace(/ bearbeitet.*$/, '')) || 'Jemand'; }
  const [p, l] = await Promise.all([api(`/parts/${id}`), api(`/projects/${state.pid}/library`)]);
  lib = l;
  render(p);

  function render(p) {
    cur = p;
    el.innerHTML = '';
    setWhere({ view: 'ccbom', where: `Part ${p.part_no || 'neu'} · ${p.part}`, part_id: p.id });
    const patch = async (body) => { const np = await api(`/parts/${p.id}`, { method: 'PATCH', body }); dirty = true; render(np); };
    const a = p.assembly || {};
    const name = h('input', { class: 'in', value: p.part, style: { font: '700 20px var(--font-disp)', border: 0, padding: '2px 0', background: 'transparent' }, 'aria-label': 'Part-Name',
      onchange: (e) => patch({ part: e.target.value }) });
    el.append(h('header', null,
      h('div', { class: 'top' },
        h('div', { class: 'title' },
          h('div', { class: 'label' }, `${a.system || ''} · ${a.assembly || ''}${a.sub_assembly ? ' / ' + a.sub_assembly : ''}`),
          name,
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('span', { class: 'mono', style: { fontSize: '13px' } }, p.part_no || 'Neu, Nr. wird beim Upload vergeben'),
            mbTag(p.makebuy), statusTag(p.status), p.pending_delete ? h('span', { class: 'tag bad' }, 'Wird beim Upload gelöscht') : null,
            !p.uid ? h('span', { class: 'tag warn' }, 'Noch nicht hochgeladen') : null), live),
        h('button', { class: 'iconbtn', title: 'Duplizieren', 'aria-label': 'Duplizieren', onclick: async () => { const r = await api(`/parts/${p.id}/duplicate`, { method: 'POST' }); dirty = true; toast('Kopie angelegt.'); openPart(r.id); } }, icon('copy')),
        p.pending_delete
          ? h('button', { class: 'iconbtn', title: 'Löschen zurücknehmen', onclick: async () => { await api(`/parts/${p.id}?undo=1`, { method: 'DELETE' }); dirty = true; render(await api(`/parts/${p.id}`)); } }, icon('undo'))
          : h('button', { class: 'iconbtn', title: 'Löschen', 'aria-label': 'Part löschen', onclick: async () => {
            if (!(await confirmBox('Part löschen?', p.uid ? 'Das Part wird beim nächsten Upload mit delete = 1 markiert. Auf der Website ist das endgültig. Bis dahin kannst du es zurücknehmen.' : 'Das Part ist noch nicht hochgeladen und wird sofort gelöscht.'))) return;
            const r = await api(`/parts/${p.id}`, { method: 'DELETE' }); dirty = true;
            if (r.pending) render(await api(`/parts/${p.id}`)); else close();
          } }, icon('trash')),
        h('button', { class: 'iconbtn keep', onclick: () => close(), 'aria-label': 'Schließen' }, icon('x')))));

    el.classList.toggle('ro', !!lockedBy);
    if (lockedBy) el.append(h('div', { class: 'note', style: { margin: '0 20px' } }, h('b', null, `${lockedBy} bearbeitet dieses Part gerade.`), ' Du siehst den aktuellen Stand, kannst aber nichts ändern. Schließe das Fenster und öffne das Part später erneut.'));
    drawLive();
    decode(el.querySelector('.title .mono'));
    const body = h('div', { class: 'body' });
    el.append(body);
    // totals
    body.append(h('div', { class: 'totals' },
      h('div', null, h('span', { class: 'label' }, 'Kosten je Stück'), h('span', { class: 'v' }, eur(p.cost_unit))),
      h('div', null, h('span', { class: 'label' }, `Kosten × ${n(p.quantity)}`), h('span', { class: 'v' }, eur(p.cost))),
      h('div', null, h('span', { class: 'label' }, 'CO2e je Stück'), h('span', { class: 'v' }, kg(p.em_unit, 3), h('small', { class: 'mut' }, ' kg'))),
      h('div', null, h('span', { class: 'label' }, `CO2e × ${n(p.quantity)}`), h('span', { class: 'v' }, kg(p.em, 3), h('small', { class: 'mut' }, ' kg')))));

    body.querySelectorAll('.totals .v').forEach((v, i) => odometer(v, 650, `p${p.id}:${i}`));

    // issues
    if (!p.in_scope) body.append(h('div', { class: 'note' }, h('b', null, 'Nicht gefordert:'), ' ', 'Dieses System muss 2027 nicht eingereicht werden (S 3.4.6). Das Part wird deshalb nicht geprüft.'));
    const errs = p.issues.filter((i) => i.severity !== 'info');
    const infos = p.issues.filter((i) => i.severity === 'info');
    if (p.issues.length) {
      body.append(h('div', { class: 'stack', style: { gap: '6px' } },
        errs.map((i) => h('div', { style: { display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '13px' } }, sevTag(i.severity), h('span', { style: { flex: 1 } }, i.message), h('span', { class: 'mono mut', style: { fontSize: '11px' } }, i.rule))),
        infos.length ? h('details', null, h('summary', { class: 'mut', style: { fontSize: '13px', cursor: 'pointer' } }, `${infos.length} Hinweise`),
          infos.map((i) => h('div', { style: { display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '13px', marginTop: '6px' } }, sevTag('info'), h('span', { style: { flex: 1 } }, i.message), h('span', { class: 'mono mut', style: { fontSize: '11px' } }, i.rule)))) : null));
    }

    // subparts
    const subs = p.subparts;
    for (const [t, label] of TYPES) {
      const list = subs.filter((s) => s.type === t);
      const sum = list.filter((s) => !s.pending_delete).reduce((a, s) => [a[0] + s.quantity * s.costs, a[1] + s.quantity * s.emissions], [0, 0]);
      body.append(h('div', { class: 'subgroup' },
        h('div', { class: 'gh' }, h('h3', null, typeChipButton(t), label, !list.length ? h('span', { class: 'infohint' }, '← Symbol antippen: Was gehört hierher?') : null),
          list.length ? h('span', { class: 'mono mut', style: { fontSize: '12px' } }, `${eur(sum[0])} · ${kg(sum[1], 3)} kg`) : null,
          t === 'p' ? h('button', { class: 'btn sm primary', onclick: () => openApplyChain(p, lib, (np) => { dirty = true; if (np) render(np); }) }, icon('list'), 'Kette anwenden') : null,
          h('button', { class: 'btn sm', onclick: () => editSub(p, { type: t }, lib, (np) => { dirty = true; render(np); }) }, icon('plus'), TYPE1[t])),
        list.length ? h('div', { class: 'tablewrap' }, h('table', { class: 't' },
          h('thead', null, h('tr', null, h('th', null, 'Subtype'), h('th', null, 'Kommentar'), h('th', { class: 'num' }, 'Menge'), h('th', { class: 'num' }, 'Kosten/Einh.'), h('th', { class: 'num' }, 'CO2e/Einh.'), h('th', null, ''))),
          h('tbody', null, list.map((s) => h('tr', { class: 'click subrow' + (s.pending_delete ? ' del' : ''), onclick: () => editSub(p, s, lib, (np) => { dirty = true; render(np); }) },
            h('td', null, h('div', null, s.subtype || '–'), s.calc && s.calc.mode && s.calc.mode !== 'manual' ? h('div', { class: 'calcinfo' }, calcLabel(s.calc)) : null),
            h('td', { class: 'wrap ink2', style: { fontSize: '12.5px' } }, s.comments || ''),
            h('td', { class: 'num' }, n(s.quantity, 3)),
            h('td', { class: 'num' }, eur(s.costs)),
            h('td', { class: 'num' }, kg(s.emissions, 4)),
            h('td', { style: { whiteSpace: 'nowrap', textAlign: 'right' } },
              s.pending_delete ? h('button', { class: 'iconbtn', title: 'Zurücknehmen', onclick: async (e) => { e.stopPropagation(); dirty = true; render(await api(`/subparts/${s.id}?undo=1`, { method: 'DELETE' })); } }, icon('undo'))
                : h('button', { class: 'iconbtn', title: 'Löschen', 'aria-label': 'Subpart löschen', onclick: async (e) => { e.stopPropagation(); const row = e.target.closest('tr'); const req = api(`/subparts/${s.id}`, { method: 'DELETE' }); await collapseRow(row); dirty = true; render(await req); } }, icon('trash')))))))) : null));
    }

    // part fields
    const owners = state.meta?.owners || [];
    const ownerIn = inp(p.owner || '', { list: 'ownerlist', onchange: (e) => patch({ owner: e.target.value }) });
    let mb = p.makebuy;
    const mbHost = h('div');
    const drawMb = () => { mbHost.innerHTML = ''; mbHost.append(decision(mb, (v) => { const ch = v !== mb; mb = v; drawMb(); if (ch) patch({ makebuy: v }); })); };
    decision.st = { cat: p.makebuy === 'b' ? true : null, mod: null };
    drawMb();
    body.append(h('div', { class: 'stack', style: { gap: '12px' } },
      h('h3', null, 'Part-Daten'),
      h('div', { class: 'grid4' },
        field('Menge', inp(p.quantity, { numeric: true, inputmode: 'decimal', onchange: (e) => patch({ quantity: num(e.target.value) || 1 }) })),
        field('Status', sel(p.status || 'open', Object.entries(STATUS), { onchange: (e) => patch({ status: e.target.value }) })),
        field('Verantwortlich', ownerIn),
        field('Eigene Nr.', inp(p.part_no_custom || '', { onchange: (e) => patch({ part_no_custom: e.target.value }) }))),
      (() => {
        const raw = (p.subparts || []).filter((x) => x.type === 'm' && !x.pending_delete && x.calc?.mode === 'material').reduce((a, x) => a + num(x.calc.mass) * num(x.quantity || 1), 0);
        return h('div', { class: 'grid4' }, field('Masse Fertigteil kg', inp(p.mass_kg ?? '', { numeric: true, inputmode: 'decimal', placeholder: raw ? n(raw, 3) : '', onchange: (e) => patch({ mass_kg: e.target.value === '' ? null : num(e.target.value) }) }),
          raw ? tr(`Rohmasse aus Material-Zeilen: ${n(raw, 3)} kg`) : 'Für Plausibilität und Transport je kg'));
      })(),
      h('datalist', { id: 'ownerlist' }, owners.map((o) => h('option', { value: o }))),
      field('Kommentar (wird hochgeladen)', inp(p.comments || '', { onchange: (e) => patch({ comments: e.target.value }) })),
      field('Interne Notiz (bleibt im Tool)', h('textarea', { class: 'in', onchange: (e) => patch({ notes: e.target.value }) }, p.notes || '')),
      field('Assembly', sel(p.assembly_id, state.tree ? state.tree.assemblies.map((x) => [x.id, `${x.system} · ${x.assembly}${x.sub_assembly ? ' / ' + x.sub_assembly : ''}`]) : [[p.assembly_id, a.assembly]],
        { onchange: (e) => patch({ assembly_id: +e.target.value }), disabled: !!p.uid }), p.uid ? 'Bei hochgeladenen Parts ist die Zuordnung auf der Website fest.' : null),
      h('div', { class: 'label' }, 'Make or Buy'), mbHost));

    body.append(h('div', { class: 'stack', style: { gap: '10px' } },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px' } }, h('h3', null, 'Bilder & Zeichnungen'),
        h('span', { class: 'mut', style: { fontSize: '12px' } }, 'Für das Supporting Material File (S 3.5)')),
      gallery({ partId: p.id, items: p.attachments || [], onChange: async () => { dirty = true; render(await api(`/parts/${p.id}`)); } })));
    if (p.history.length) {
      body.append(h('details', null, h('summary', { class: 'label', style: { cursor: 'pointer' } }, 'Verlauf'),
        h('div', { class: 'hist', style: { marginTop: '8px' } }, p.history.map((r) => h('div', null, h('span', { class: 'mono' }, r.at.replace('T', ' ').slice(0, 16)), h('span', null, r.by),
          h('span', null, `${r.action}${r.field ? ' ' + r.field : ''}${r.old != null ? ': ' + String(r.old).slice(0, 30) : ''}${r.new != null ? ' → ' + String(r.new).slice(0, 40) : ''}`))))));
    }
  }
}

function calcLabel(c) {
  switch (c.mode) {
    case 'material': return `${n(c.mass, 4)} kg × ${n(c.price)} €/kg · ${n(c.factor, 3)} kg CO2e/kg${c.factor_source === 'idemat' ? ' (Idemat)' : ''}`;
    case 'process': return `${n(c.hours, 3)} h × ${n(c.rate)} €/h · ${n(c.power_kw, 2)} kW`;
    case 'factor': return `${n(c.amount, 4)} ${c.unit || ''} × ${n(c.factor, 3)} kg CO2e`;
    case 'transport': return `${n(c.mass, 3)} kg · ${n(c.distance, 0)} km · ${n(c.factor, 3)} kg/tkm`;
    case 'tooling': return `${n(c.tool_cost)} € / ${n(c.parts, 0)} Teile`;
    case 'currency': return `${n(c.amount)} ${c.code} × ${n(c.rate, 4)}`;
    case 'shared': return `${tr(c.name || '')} · ${n(c.amount, 4)} ${c.unit || ''}`;
    default: return '';
  }
}

// ------------------------------------------------------------------ subpart editor
const MODES = {
  m: [['material', 'Material'], ['factor', 'Datensatz'], ['currency', 'Fremdwährung'], ['manual', 'Manuell']],
  p: [['process', 'Stundensatz'], ['factor', 'Datensatz'], ['manual', 'Manuell']],
  f: [['factor', 'Datensatz'], ['material', 'Material'], ['manual', 'Manuell']],
  t: [['tooling', 'Werkzeug'], ['manual', 'Manuell']],
  o: [['shared', 'Gemeinsamer Posten'], ['transport', 'Transport'], ['factor', 'Datensatz'], ['manual', 'Manuell']],
};

function editSub(part, s0, lib, done) {
  const isNew = !s0.id;
  const s = JSON.parse(JSON.stringify(s0));
  s.quantity = s.quantity ?? 1;
  const settings = lib.settings || {};
  let type = s.type || 'm';
  let c = s.calc || { mode: isNew ? (type === 'm' && part.makebuy === 'b' ? 'manual' : MODES[type][0][0]) : 'manual' };
  if (isNew && type === 'm' && part.makebuy === 'b') { s.subtype = 'Bought Part'; }
  const bought = () => part.makebuy === 'b' && type === 'm' || /^bought part/i.test(subtype.value);

  const typeSel = sel(type, TYPES.map(([k, v]) => [k, TYPE1[k]]), { onchange: (e) => { type = e.target.value; c = { mode: MODES[type][0][0] }; fillSubtypes(); drawCalc(); } });
  const subtype = inp(s.subtype || '', { list: 'stlist', placeholder: 'Wählen oder „Other: …“ eintragen' });
  const stlist = h('datalist', { id: 'stlist' });
  const fillSubtypes = () => { stlist.innerHTML = ''; (state.meta?.subtypes?.[type] || []).forEach((v) => stlist.append(h('option', { value: v }))); };
  fillSubtypes();
  const qty = inp(s.quantity, { numeric: true, inputmode: 'decimal' });
  const comments = inp(s.comments || '', { placeholder: 'Was genau? z. B. „DIN 912 M6x20 8.8“, „EN AW-7075 Platte 10 mm“' });
  const cc = inp(s.comments_costs || '', { placeholder: 'Wird aus dem Rechner gefüllt' });
  const ce = inp(s.comments_emissions || '', { placeholder: 'Wird aus dem Rechner gefüllt' });
  let ccTouched = !!s.comments_costs && !(s.calc && s.calc.mode !== 'manual');
  let ceTouched = !!s.comments_emissions && !(s.calc && s.calc.mode !== 'manual');
  cc.addEventListener('input', () => { ccTouched = true; });
  ce.addEventListener('input', () => { ceTouched = true; });

  const calcHost = h('div', { class: 'stack', style: { gap: '12px' } });
  const result = h('span', { class: 'result' });
  const modeHost = h('div');

  const manualCost = inp(s.costs ?? 0, { numeric: true, inputmode: 'decimal' });
  const manualEm = inp(s.emissions ?? 0, { numeric: true, inputmode: 'decimal' });

  function compute() {
    let costs = num(manualCost.value), em = num(manualEm.value), tc = '', te = '';
    const f = (x) => num(x);
    switch (c.mode) {
      case 'material': costs = f(c.mass) * f(c.price); em = f(c.mass) * f(c.factor);
        tc = `${n(c.mass, 3)} kg × ${n(c.price)} €/kg`;
        te = `${n(c.mass, 3)} kg × ${n(c.factor, 2)} kgCO2e/kg ${c.factor_source === 'idemat' ? 'Idemat' : 'ecoinvent'}`; break;
      case 'process': costs = f(c.hours) * f(c.rate); em = f(c.hours) * f(c.power_kw) * f(c.grid);
        tc = `${n(c.hours, 3)} h × ${n(c.rate)} €/h ${c.rate_name || ''}`;
        te = `${n(c.hours, 3)} h × ${n(c.power_kw, 2)} kW × ${n(c.grid, 3)} kg/kWh`; break;
      case 'factor': costs = f(c.amount) * f(c.price); em = f(c.amount) * f(c.factor);
        tc = c.price ? `${n(c.amount, 4)} ${c.unit || ''} × ${n(c.price)} €` : '';
        te = `${n(c.amount, 4)} ${c.unit || ''} × ${n(c.factor, 3)} kgCO2e ${c.factor_source === 'idemat' ? 'Idemat' : 'ecoinvent'}`; break;
      case 'transport': costs = f(c.price); em = f(c.mass) / 1000 * f(c.distance) * f(c.factor);
        tc = c.price ? `Transportkosten ${n(c.price)} €` : '';
        te = `${n(f(c.mass) / 1000 * f(c.distance), 4)} tkm × ${n(c.factor, 3)} kgCO2e/tkm`; break;
      case 'tooling': { const k = Math.max(f(c.parts) || 1, 1); costs = f(c.tool_cost) / k; em = f(c.tool_emissions) / k;
        tc = `Werkzeug ${n(c.tool_cost)} € / ${n(k, 0)} Teile`; te = c.tool_emissions ? `Werkzeug ${n(c.tool_emissions, 3)} kgCO2e / ${n(k, 0)} Teile` : ''; break; }
      case 'shared': costs = f(c.amount) * f(c.cost_per_unit); em = f(c.amount) * f(c.em_per_unit);
        tc = `${n(c.amount, 3)} ${c.unit || ''} × ${n(c.cost_per_unit, 4)} €`; te = `${n(c.amount, 3)} ${c.unit || ''} × ${n(c.em_per_unit, 4)} kgCO2e`; break;
      case 'currency': costs = f(c.amount) * f(c.rate || 1); tc = `${n(c.amount)} ${c.code || ''} × ${n(c.rate, 4)} €/${c.code || ''}`; break;
      default: break;
    }
    if (bought()) { em = 0; if (c.mode !== 'manual' || !ceTouched) te = 'Bought Part: kein CO2e (S 3.4.11)'; }
    // the website keeps 40 characters of a comment
    if (c.mode !== 'manual') { if (!ccTouched && tc) cc.value = tr(tc).slice(0, 40).trim(); if (!ceTouched && te) ce.value = tr(te).slice(0, 40).trim(); }
    const q = num(qty.value) || 1;
    result.innerHTML = '';
    result.append(tr(`${eur(costs)} · ${kg(em, 4)} kg CO2e je Einheit`), q !== 1 ? h('span', { class: 'mut' }, `  ·  × ${n(q, 3)} = ${eur(costs * q)}`) : '');
    return { costs, em };
  }
  qty.addEventListener('input', compute);
  manualCost.addEventListener('input', compute); manualEm.addEventListener('input', compute);
  subtype.addEventListener('input', compute);

  const fmtv = (v) => (typeof v === 'number' && !Number.isInteger(v) ? String(+v.toFixed(4)) : (v ?? ''));
  const bind = (key, attrs = {}) => { const i = inp(fmtv(c[key]), Object.assign({ numeric: true, inputmode: 'decimal' }, attrs)); i.addEventListener('input', () => { c[key] = attrs.text ? i.value : num(i.value); compute(); }); return i; };

  function factorRow() {
    const info = h('div', { class: 'note' });
    const show = () => { info.innerHTML = ''; if (c.factor_name) info.append(h('b', null, (c.factor_source === 'idemat' ? 'Idemat 2025 (Ersatz): ' : 'ecoinvent 3.9.1: ')), c.factor_name, ' → ', h('span', { class: 'mono' }, `${n(c.factor, 4)} kg CO2e/${c.unit || 'kg'}`)); else info.append('Noch kein Datensatz gewählt.'); };
    show();
    const btn = h('button', { class: 'btn sm', type: 'button', onclick: () => {
      const m = modal({ title: 'CO2e-Datensatz wählen', width: 820, body: factorPicker({ initial: c.search || subtype.value.replace(/^Other:\s*/i, ''), onPick: (f) => {
        c.factor = f.gwp; c.factor_source = f.source; c.factor_id = f.id; c.factor_name = f.name; c.unit = f.unit;
        if (c.mode === 'factor' && !c.price && f.price && f.source === 'ecoinvent') c.price_hint = f.price;
        m.close(); drawCalc();
      } }) });
    } }, icon('search'), c.factor_name ? 'Anderen Datensatz' : 'Datensatz suchen');
    return h('div', { class: 'stack', style: { gap: '8px' } }, info, h('div', null, btn));
  }

  function drawCalc() {
    modeHost.innerHTML = '';
    if (!MODES[type].some(([m]) => m === c.mode)) c.mode = MODES[type][0][0];
    modeHost.append(h('div', { class: 'seg' }, MODES[type].map(([m, l]) => h('button', { type: 'button', class: c.mode === m ? 'on' : '', onclick: () => { if (c.mode === 'manual' && m !== 'manual') { ccTouched = false; ceTouched = false; } c = Object.assign({}, c, { mode: m }); drawCalc(); } }, l))));
    calcHost.innerHTML = '';
    if (bought() && type === 'm') calcHost.append(h('div', { class: 'note' }, h('b', null, 'Bought Part: '), 'nur Kosten eintragen. CO2e bleibt 0 (S 3.4.9, S 3.4.11). Fastener und Prozesse für Änderungen kommen als eigene Zeilen dazu.'));
    if (c.mode === 'material') {
      const mats = lib.materials;
      const matSel = sel(c.material_id || '', [['', '— Material aus Bibliothek —'], ...mats.map((m) => [m.id, `${tr(m.name)} · ${n(m.price_per_kg)} €/kg · ${n(m.factor, 2)} kgCO2e/kg${m.factor_source === 'idemat' ? ' (Idemat)' : ''}`])],
        { onchange: (e) => { const m = mats.find((x) => x.id === +e.target.value); if (m) { Object.assign(c, { material_id: m.id, material_name: m.name, price: m.price_per_kg, factor: m.factor, factor_source: m.factor_source, factor_id: m.factor_id, factor_name: m.factor_name, unit: 'kg' }); if (!subtype.value || isNew) subtype.value = m.subtype || subtype.value; } drawCalc(); } });
      calcHost.append(field('Material', matSel, 'Preise und Faktoren pflegst du in der Bibliothek. Änderungen dort rechnen alle Zeilen neu.'),
        h('div', { class: 'grid3' }, field('Masse (Rohteil) kg', bind('mass'), 'Inkl. Verschnitt / Zerspanung'), field('Preis €/kg', bind('price')), field('kg CO2e / kg', bind('factor'))),
        factorRow());
    } else if (c.mode === 'process') {
      const rates = lib.rates;
      if (c.grid == null) c.grid = num(settings.grid_factor || 0.441);
      const rSel = sel(c.rate_id || '', [['', '— Stundensatz wählen —'], ...rates.map((r) => [r.id, `${tr(r.name)} · ${n(r.cost_per_h)} €/h${r.power_kw ? ' · ' + n(r.power_kw) + ' kW' : ''}`])],
        { onchange: (e) => { const r = rates.find((x) => x.id === +e.target.value); if (r) Object.assign(c, { rate_id: r.id, rate_name: r.name, rate: r.cost_per_h, power_kw: r.power_kw, kind: r.kind }); drawCalc(); } });
      calcHost.append(field('Maschine oder Arbeit', rSel, 'S 3.4.21: Die Herleitung der Sätze steht in der Bibliothek und im Explanation File.'),
        h('div', { class: 'grid4' }, field('Zeit h', bind('hours'), '0,25 h = 15 min'), field('Satz €/h', bind('rate')), field('Leistung kW', bind('power_kw')), field('Strom kg CO2e/kWh', bind('grid'))));
    } else if (c.mode === 'factor') {
      calcHost.append(factorRow(), h('div', { class: 'grid3' }, field(`Menge (${c.unit || 'Einheit des Datensatzes'})`, bind('amount')), field(`Preis €/${c.unit || 'Einh.'}`, bind('price'), c.price_hint ? `ecoinvent-Referenzpreis ${n(c.price_hint, 2)} €/${c.unit} (EUR2005, nur Orientierung)` : null), field('kg CO2e / Einheit', bind('factor'))));
    } else if (c.mode === 'transport') {
      const opts = [['lorry', `LKW 16–32 t · ${settings.transport_factor} kg/tkm`, settings.transport_factor, settings.transport_factor_name], ['van', `Transporter < 3,5 t · ${settings.van_factor} kg/tkm`, settings.van_factor, settings.van_factor_name], ['custom', 'Eigener Datensatz …']];
      const tSel = sel(c.vehicle || '', [['', '— Fahrzeug —'], ...opts.map((o) => [o[0], o[1]])], { onchange: (e) => { const o = opts.find((x) => x[0] === e.target.value); c.vehicle = e.target.value; if (o && o[2]) { c.factor = num(o[2]); c.factor_name = o[3]; c.factor_source = 'ecoinvent'; } drawCalc(); } });
      if (!subtype.value) subtype.value = 'Other: Transportation';
      calcHost.append(field('Fahrzeug', tSel, 'S 3.4.24: Transporte zwischen den Schritten gehören in den Carbon Footprint.'),
        h('div', { class: 'grid4' }, field('Masse kg', bind('mass')), field('Strecke km', bind('distance')), field('kg CO2e / tkm', bind('factor')), field('Kosten €', bind('price'))),
        c.vehicle === 'custom' ? factorRow() : null);
    } else if (c.mode === 'tooling') {
      calcHost.append(h('p', { class: 'ink2', style: { fontSize: '13px' } }, 'S 3.4.14: Teilspezifische Werkzeuge (Formen, Schweißvorrichtungen, Stanzwerkzeuge) anteilig auf die damit gefertigten Teile umlegen. Hand- und Elektrowerkzeuge gehören nicht dazu (S 3.4.15).'),
        h('div', { class: 'grid3' }, field('Werkzeugkosten €', bind('tool_cost')), field('Teile je Werkzeug', bind('parts')), field('Werkzeug CO2e kg', bind('tool_emissions'), 'Optional, z. B. Formmaterial × Faktor')));
    } else if (c.mode === 'shared') {
      const ohs = lib.overheads || [];
      const mass = (part.subparts || []).filter((x) => x.type === 'm' && !x.pending_delete && x.calc?.mode === 'material').reduce((a, x) => a + num(x.calc.mass) * num(x.quantity || 1), 0);
      const oSel = sel(c.overhead_id || '', [['', '— Posten wählen —'], ...ohs.map((o) => [o.id, `${tr(o.name)} · ${n(o.cost_per_unit, 4)} € · ${n(o.em_per_unit, 4)} kg CO2e je ${o.unit}`])],
        { onchange: (e) => { const o = ohs.find((x) => x.id === +e.target.value); if (o) { Object.assign(c, { overhead_id: o.id, name: o.name, unit: o.unit, cost_per_unit: o.cost_per_unit, em_per_unit: o.em_per_unit }); if (!c.amount) c.amount = o.unit === 'kg' ? (mass || 1) : 1; const kindSub = { transport: 'Other: Transportation', storage: 'Other: Storage', packaging: 'Other: Packaging', testing: 'Other: Quality Inspection', energy: 'Other: Workshop Energy', disposal: 'Other: Waste Disposal' }[o.kind]; if (kindSub && (!subtype.value || isNew)) subtype.value = kindSub; if (!comments.value) comments.value = o.name.slice(0, 40); } drawCalc(); } });
      calcHost.append(ohs.length ? field('Gemeinsamer Overhead-Posten', oSel, 'Posten pflegst du in der Bibliothek unter „Overhead & Orte“. Änderungen dort rechnen diese Zeile mit.')
        : h('div', { class: 'note' }, 'Noch keine gemeinsamen Posten. ', h('a', { href: '#bibliothek/overhead' }, 'In der Bibliothek anlegen'), '.'),
      h('div', { class: 'grid3' }, field(`Menge (${c.unit || 'Einheit'})`, bind('amount'), c.unit === 'kg' ? (mass ? tr(`Masse aus Material-Zeilen: ${n(mass, 3)} kg`) : 'Keine Material-Masse erfasst') : null),
        field('€ je Einheit', bind('cost_per_unit')), field('kg CO2e je Einheit', bind('em_per_unit'))));
    } else if (c.mode === 'currency') {
      const cur = lib.currencies;
      const cSel = sel(c.code || '', [['', '— Währung —'], ...cur.map((x) => [x.code, `${x.code} · ${n(x.rate_to_eur, 4)} €`])], { onchange: (e) => { const x = cur.find((k) => k.code === e.target.value); if (x) Object.assign(c, { code: x.code, rate: x.rate_to_eur }); drawCalc(); } });
      calcHost.append(h('div', { class: 'grid3' }, field('Währung', cSel, 'S 3.4.19: Kurse stehen in der Bibliothek.'), field('Betrag', bind('amount')), field('Kurs €', bind('rate'))));
    } else {
      calcHost.append(h('div', { class: 'grid2' }, field('Kosten je Einheit €', manualCost), field('CO2e je Einheit kg', manualEm, bought() ? 'Bought Part: bleibt 0' : null)));
    }
    compute();
  }
  drawCalc();

  setWhere({ editing: true });
  modal({
    onClose: () => setWhere({ editing: false }),
    title: isNew ? `${TYPE1[type]} hinzufügen` : `${TYPE1[type]} bearbeiten`, width: 820,
    body: [h('div', { class: 'grid3' }, field('Typ', typeSel), h('div', { style: { gridColumn: 'span 2' } }, field('Subtype', subtype)), stlist),
      h('div', { class: 'grid4' }, h('div', { style: { gridColumn: 'span 3' } }, field('Kommentar', comments)), field('Menge', qty, 'Je Part')),
      h('div', { class: 'label' }, 'Berechnung'), modeHost, calcHost,
      h('div', { class: 'grid2' }, field('Kommentar Kosten', cc), field('Kommentar CO2e', ce))],
    footer: (close) => [result, h('button', { class: 'btn', onclick: close }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: async () => {
        const { costs, em } = compute();
        if (!subtype.value.trim()) { toast('Subtype fehlt.', true); return; }
        const body = { type, subtype: subtype.value.trim(), quantity: num(qty.value) || 1, comments: comments.value, comments_costs: cc.value, comments_emissions: ce.value,
          costs, emissions: em, calc: c.mode === 'manual' ? null : c };
        let np;
        try {
          np = isNew ? await api(`/parts/${part.id}/subparts`, { method: 'POST', body })
            : await api(`/subparts/${s.id}`, { method: 'PATCH', body: Object.assign({ if_updated_at: s0.updated_at }, body), quiet: [409] });
        } catch (err) {
          if (err.status !== 409) return;
          const force = await confirmBox('Gleichzeitig geändert', `${err.message} Speichern überschreibt deren Änderung mit deiner. Abbrechen lässt deine Eingaben im Fenster stehen.`, 'Trotzdem speichern');
          if (!force) return;
          np = await api(`/subparts/${s.id}`, { method: 'PATCH', body: Object.assign({ force: true }, body) });
        }
        close(); done(np); toast('Gespeichert.');
      } }, 'Speichern')],
  });
}
