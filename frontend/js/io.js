import { tr, state, h, api, pageHead, icon, toast, confirmBox } from './core.js';
import { refreshProjects, newProject } from './app.js';

export async function renderIO(page) {
  const proj = state.project;
  const prev = await api(`/projects/${state.pid}/export/preview`);
  page.append(pageHead('Mass import der Wettbewerbs-Website', 'Import & Export', null));

  // ---------------- import
  let files = [];
  let mode = prev.counts.parts ? 'sync' : 'replace';
  const status = h('ul', { style: { margin: 0, paddingLeft: '18px', textAlign: 'left' } });
  const drawStatus = () => {
    status.innerHTML = '';
    for (const k of ['assemblies', 'parts', 'subparts']) {
      const f = files.find((x) => x.name.toLowerCase().endsWith(`_${k}.csv`));
      status.append(h('li', null, h('b', null, k), ': ', f ? h('span', { class: 'mono' }, f.name) : h('i', { class: 'mut' }, 'fehlt')));
    }
    go.disabled = files.length < 3;
  };
  const pickIn = h('input', { type: 'file', accept: '.csv', multiple: true, hidden: true, onchange: (e) => { setFiles(e.target.files); } });
  const drop = h('div', { class: 'drop' }, h('div', null, 'Die drei CSVs hierher ziehen oder ', h('button', { class: 'btn sm', onclick: () => pickIn.click() }, 'Dateien wählen')),
    h('div', { class: 'mut', style: { fontSize: '13px' } }, 'Zuordnung über den Dateinamen: *_assemblies.csv, *_parts.csv, *_subparts.csv'), status, pickIn);
  const setFiles = (list) => { files = [...list].filter((f) => f.name.toLowerCase().endsWith('.csv')); drawStatus(); };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); setFiles(e.dataTransfer.files); });
  const report = h('div');
  const modeSeg = h('div', { class: 'seg' });
  const drawMode = () => { modeSeg.innerHTML = ''; modeSeg.append(...[['sync', 'Projekt aktualisieren'], ['replace', 'Alles ersetzen']].map(([k, l]) => h('button', { class: mode === k ? 'on' : '', onclick: () => { mode = k; drawMode(); } }, l))); };
  drawMode();
  const go = h('button', { class: 'btn primary', disabled: true, onclick: async () => {
    if (mode === 'replace' && prev.counts.parts && !(await confirmBox('Alles ersetzen?', `Alle ${prev.counts.parts} Parts dieses CCBOMs werden durch den Snapshot ersetzt. Rechner-Einstellungen und lokale, noch nicht hochgeladene Parts gehen verloren.`, 'Ersetzen'))) return;
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    fd.append('mode', mode);
    go.disabled = true; go.textContent = tr('Importiere …');
    try {
      const r = await api(`/projects/${state.pid}/import`, { method: 'POST', body: fd });
      report.innerHTML = '';
      const row = (k) => h('tr', null, h('td', null, k), ...['new', 'updated', 'matched', 'removed'].map((x) => h('td', { class: 'num' }, r[k][x] ?? '–')));
      report.append(h('div', { class: 'card stack' }, h('h3', null, `Import fertig: ${r.snapshot}`),
        h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, 'Neu'), h('th', { class: 'num' }, 'Aktualisiert'), h('th', { class: 'num' }, 'Zugeordnet'), h('th', { class: 'num' }, 'Entfernt'))),
          h('tbody', null, row('assemblies'), row('parts'), row('subparts')))),
        r.warnings.length ? h('details', null, h('summary', null, `${r.warnings.length} Warnungen`), h('ul', null, r.warnings.slice(0, 50).map((w) => h('li', null, w)))) : null,
        h('div', null, h('a', { class: 'btn primary', href: '#uebersicht' }, 'Zur Übersicht'))));
      toast('Snapshot importiert.');
      await refreshProjects();
    } finally { go.disabled = false; go.textContent = tr('Importieren'); }
  } }, 'Importieren');

  const imp = h('div', { class: 'card stack' }, h('header', null, h('h2', null, '1  Snapshot importieren')),
    h('p', { class: 'ink2' }, 'Auf der Wettbewerbs-Website unter „Mass import“ den Snapshot herunterladen (drei CSVs mit gleichem Präfix) und hier hochladen.'),
    drop,
    h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' } }, modeSeg, go),
    h('p', { class: 'mut', style: { fontSize: '12.5px' } }, h('b', null, 'Aktualisieren: '), 'Website-Stand gewinnt bei Zeilen mit uid. Neue lokale Parts bleiben und bekommen ihre uid, wenn Assembly und Name passen. Auf der Website gelöschte Zeilen verschwinden. ', h('b', null, 'Ersetzen: '), 'leert das CCBOM und lädt den Snapshot neu.'),
    report);

  // ---------------- export
  const exp = h('div', { class: 'card stack' }, h('header', null, h('h2', null, '2  Für den Upload exportieren')),
    h('dl', { class: 'kv' },
      h('dt', null, 'Snapshot-Präfix'), h('dd', null, prev.snapshot || '– (erst importieren)'),
      h('dt', null, 'Assemblies'), h('dd', null, prev.counts.assemblies),
      h('dt', null, 'Parts'), h('dd', null, `${prev.counts.parts}  (neu ${prev.new_parts}, löschen ${prev.del_parts})`),
      h('dt', null, 'Subparts'), h('dd', null, `${prev.counts.subparts}  (neu ${prev.new_subs}, löschen ${prev.del_subs})`)),
    prev.skipped.length ? h('div', { class: 'note' }, h('b', null, `${prev.skipped.length} Parts nicht im Export: `), 'Sie hängen an Assemblies ohne assembly_uid. Assembly auf der Website anlegen, Snapshot importieren (Aktualisieren), dann exportieren.') : null,
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('a', { class: 'btn primary', href: `/api/projects/${state.pid}/export.zip`, download: '' }, icon('download'), 'ZIP mit 3 CSVs'),
      h('a', { class: 'btn', href: `/api/projects/${state.pid}/export/full.csv`, download: '' }, icon('download'), 'Komplett-CSV für Excel')),
    h('div', { class: 'note' }, h('b', null, 'So lädst du hoch: '), 'ZIP entpacken, auf der Website im Mass import alle drei Dateien zusammen hochladen, Vorschau prüfen, dann „Apply“. Danach den neuen Snapshot hier mit „Projekt aktualisieren“ importieren, damit neue Parts ihre uid und Part-Nr. bekommen.'),
    h('ul', { class: 'ink2', style: { margin: 0, paddingLeft: '18px', fontSize: '13px', display: 'grid', gap: '4px' } },
      h('li', null, 'Dateinamen behalten den Präfix des importierten Snapshots, so wie die Website es verlangt.'),
      h('li', null, 'Neue Parts bekommen einen temporären Schlüssel NEW-…, damit ihre Subparts im selben Upload angelegt werden.'),
      h('li', null, 'Gelöschte Zeilen tragen delete = 1. Auf der Website ist das endgültig.'),
      h('li', null, 'Kosten mit Dezimalpunkt, 2 Nachkommastellen; CO2e mit 8 Nachkommastellen.')));

  // ---------------- project
  const pj = h('div', { class: 'card stack' }, h('header', null, h('h2', null, 'CCBOM verwalten')),
    h('dl', { class: 'kv' }, h('dt', null, 'Name'), h('dd', null, proj.name), h('dt', null, 'Event'), h('dd', null, proj.event || '–'), h('dt', null, 'Team-ID'), h('dd', null, proj.team_id || '–'), h('dt', null, 'Angelegt'), h('dd', null, (proj.created_at || '').slice(0, 10))),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn', onclick: () => newProject() }, icon('plus'), 'Neues CCBOM'),
      h('button', { class: 'btn', onclick: async () => { await api(`/projects/${state.pid}`, { method: 'PATCH', body: { archived: proj.archived ? 0 : 1 } }); refreshProjects(); } }, proj.archived ? 'Aus dem Archiv holen' : 'Archivieren'),
      h('button', { class: 'btn ghost danger', onclick: async () => {
        if (!(await confirmBox('CCBOM löschen?', `„${proj.name}“ mit allen Parts, der Bibliothek und dem Verlauf wird gelöscht. Das lässt sich nicht rückgängig machen.`))) return;
        await api(`/projects/${state.pid}`, { method: 'DELETE' }); localStorage.removeItem('ccbom.pid'); refreshProjects();
      } }, icon('trash'), 'Löschen')));

  page.append(h('div', { class: 'cols c2e' }, imp, h('div', { class: 'stack' }, exp, pj)));
  drawStatus();
}
