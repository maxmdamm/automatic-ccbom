import { load, save, state, h, api, eur, eur0, kg, pct, pageHead, icon, go, mbTag } from './core.js';
import { renderTargetsCard } from './targets.js';

const TYPE_NAMES = { m: 'Material', p: 'Prozesse', f: 'Fastener', t: 'Tooling', o: 'Overhead' };


// FSG decision tree "bought part or make part" (S 3.5.8 / S 3.5.9), always visible on the start page.
function decisionCard() {
  const box = (x, y, w, hh, lines) => `<rect class="dbox" x="${x}" y="${y}" width="${w}" height="${hh}" rx="14"/>` +
    lines.map((t, i) => `<text x="${x + w / 2}" y="${y + hh / 2 + (i - (lines.length - 1) / 2) * 19 + 5}" text-anchor="middle">${t}</text>`).join('');
  const arrow = (x1, y1, x2, y2, c) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${c}" stroke-width="3" marker-end="url(#ar-${c})"/>`;
  const svg = `<svg viewBox="0 0 880 410" role="img" aria-label="Entscheidungsbaum Bought Part oder Make Part">
    <defs>${['yes', 'no'].map((c) => `<marker id="ar-${c}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="${c}"/></marker>`).join('')}</defs>
    ${arrow(405, 82, 275, 146, 'yes')}<text class="lbl" x="300" y="106" text-anchor="middle">Yes!</text>
    ${arrow(505, 82, 690, 146, 'no')}<text class="lbl" x="640" y="106" text-anchor="middle">No!</text>
    ${arrow(195, 222, 150, 286, 'yes')}<text class="lbl" x="150" y="254" text-anchor="middle">Yes!</text>
    ${arrow(265, 222, 430, 286, 'no')}<text class="lbl" x="380" y="254" text-anchor="middle">No!</text>
    ${arrow(740, 232, 740, 286, 'no')}
    ${box(330, 8, 250, 72, ['Do you use a bought', 'part from a catalogue?'])}
    ${box(110, 150, 240, 70, ['Do you modify it?'])}
    ${box(640, 150, 200, 80, ['That is a', 'make part!'])}
    ${box(20, 290, 300, 110, ['List the bought part as', 'material (no CO₂) and add', 'the required fasteners,', 'processes, etc. (S3.5.9)'])}
    ${box(340, 290, 280, 110, ['List the bought part as', 'material (no CO₂) and add', 'the required fasteners', '(S3.5.8)'])}
    ${box(640, 290, 200, 64, ['Calculate', 'everything'])}
  </svg>`;
  const wrap = h('div', { class: 'decision' });
  wrap.innerHTML = svg;
  let open = load('ccbom.decision', true);
  const card = h('div', { class: 'card', style: { marginBottom: 'var(--gap)' } });
  const btn = h('button', { class: 'btn sm ghost', 'aria-expanded': String(open) });
  const sync = () => { wrap.hidden = !open; btn.textContent = open ? 'Einklappen' : 'Ausklappen'; btn.setAttribute('aria-expanded', String(open)); };
  btn.onclick = () => { open = !open; save('ccbom.decision', open); sync(); };
  sync();
  card.append(h('header', null, h('h2', null, 'Entscheidung: Bought Part oder Make Part'), h('span', { class: 'mut' }, 'Quelle: FSG-Regelwerk'), btn), wrap);
  return card;
}

export async function renderDashboard(page) {
  const s = await api(`/projects/${state.pid}/summary`);
  const b = document.getElementById('errbadge');
  if (b) { b.hidden = !s.severity.error; b.textContent = s.severity.error; }
  const p = s.project;
  page.append(pageHead(p.event || 'Cost & Manufacturing', p.name, [
    h('a', { class: 'btn', href: '#pruefung' }, icon('check'), 'Prüfung'),
    h('a', { class: 'btn primary', href: '#ccbom' }, icon('list'), 'Zum CCBOM'),
  ]));

  if (!s.total.parts) {
    page.append(decisionCard());
    page.append(h('div', { class: 'card empty' }, h('h3', null, 'Noch keine Parts'),
      h('p', null, 'Importiere den Snapshot von der Wettbewerbs-Website, dann erscheinen hier Kosten, CO2e und offene Punkte.'),
      h('a', { class: 'btn primary', href: '#upload' }, icon('upload'), 'Snapshot importieren')));
    return;
  }
  page.append(decisionCard());
  const req = s.systems.filter((x) => x.required);
  const reqCost = req.reduce((a, x) => a + x.cost, 0), reqEm = req.reduce((a, x) => a + x.em, 0);
  const reqParts = req.reduce((a, x) => a + x.parts, 0), reqDone = req.reduce((a, x) => a + x.complete, 0);

  page.append(h('div', { class: 'tiles', style: { marginBottom: 'var(--gap)' } },
    h('div', { class: 'tile hero' }, h('div', { class: 'label' }, `Kosten Pflicht-Systeme ${req.map((x) => x.code).join(' + ')}`), h('div', { class: 'v' }, eur0(reqCost)),
      h('div', { class: 'mut', style: { fontSize: '12px', color: 'var(--t400)' } }, `Gesamtfahrzeug ${eur0(s.total.cost)}`)),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'CO2e Pflicht-Systeme'), h('div', { class: 'v' }, kg(reqEm, 1), h('small', null, 'kg')),
      h('div', { class: 'mut', style: { fontSize: '12px' } }, `Gesamtfahrzeug ${kg(s.total.em, 1)} kg`)),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, `Parts ohne Fehler (${req.map((x) => x.code).join(' + ')})`), h('div', { class: 'v' }, pct(reqDone, reqParts), h('small', null, '%')),
      h('div', { class: 'bar ok' }, h('i', { style: { width: pct(reqDone, reqParts) + '%' } })), h('div', { class: 'mut', style: { fontSize: '12px' } }, `${reqDone} von ${reqParts}`)),
    h('div', { class: 'tile' }, h('div', { class: 'label' }, 'Offene Punkte'),
      h('div', { class: 'v' }, s.severity.error, h('small', null, 'Fehler')),
      h('div', { class: 'mut', style: { fontSize: '12px' } }, `${s.severity.warn} zu prüfen · ${s.severity.info} Hinweise`))));

  // systems
  const maxCost = Math.max(...s.systems.map((x) => x.cost), 1);
  const sysTable = h('div', { class: 'tablewrap' }, h('table', { class: 't' },
    h('thead', null, h('tr', null, h('th', null, 'System'), h('th', null, ''), h('th', { class: 'num' }, 'Parts'), h('th', null, 'Ohne Fehler'),
      h('th', { class: 'num' }, 'Kosten'), h('th', { style: { width: '18%' } }, ''), h('th', { class: 'num' }, 'CO2e kg'))),
    h('tbody', null, s.systems.map((x) => h('tr', { class: 'click', onclick: () => go('ccbom/' + x.code) },
      h('td', null, h('span', { class: 'mono', style: { fontWeight: 600, marginRight: '10px' } }, x.code), x.name),
      h('td', null, x.required ? h('span', { class: 'tag req', title: 'S 3.4.6: Pflicht für 2027' }, 'Pflicht 2027') : h('span', { class: 'mut', style: { fontSize: '12px' } }, 'nicht gefordert')),
      h('td', { class: 'num' }, x.parts),
      h('td', null, x.required ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
        h('div', { class: 'bar ok', style: { flex: 1, minWidth: '60px' } }, h('i', { style: { width: pct(x.complete, x.parts) + '%' } })),
        h('span', { class: 'mono mut', style: { fontSize: '12px', width: '36px' } }, pct(x.complete, x.parts) + '%')) : h('span', { class: 'mut' }, '–')),
      h('td', { class: 'num' }, eur(x.cost)),
      h('td', null, h('div', { class: 'bar' }, h('i', { style: { width: (x.cost / maxCost) * 100 + '%' } }))),
      h('td', { class: 'num' }, kg(x.em, 2)))))));

  const totalCostT = Object.values(s.by_type).reduce((a, x) => a + x.cost, 0) || 1;
  const totalEmT = Object.values(s.by_type).reduce((a, x) => a + x.em, 0) || 1;
  const split = h('div', { class: 'card' }, h('header', null, h('h2', null, 'Wofür Kosten und CO2e anfallen')),
    h('div', { class: 'tablewrap', style: { border: 0 } }, h('table', { class: 't' },
      h('thead', null, h('tr', null, h('th', null, 'Kategorie'), h('th', { class: 'num' }, 'Kosten'), h('th', { class: 'num' }, 'Anteil'), h('th', { class: 'num' }, 'CO2e kg'), h('th', { class: 'num' }, 'Anteil'))),
      h('tbody', null, Object.entries(s.by_type).map(([k, v]) => h('tr', null, h('td', null, h('span', { class: 'typechip', style: { marginRight: '8px' } }, k), TYPE_NAMES[k]),
        h('td', { class: 'num' }, eur0(v.cost)), h('td', { class: 'num mut' }, pct(v.cost, totalCostT) + ' %'),
        h('td', { class: 'num' }, kg(v.em, 1)), h('td', { class: 'num mut' }, pct(v.em, totalEmT) + ' %')))))),
    h('p', { class: 'mut', style: { fontSize: '12px', marginTop: '10px' } }, 'Bought Parts tragen nach S 3.4.11 kein CO2e, nur ihre Fastener.'));

  const targetsHost = h('div', { style: { marginBottom: 'var(--gap)' } });
  page.append(targetsHost);
  renderTargetsCard(targetsHost);
  page.append(h('div', { class: 'stack' },
    h('div', { class: 'card' }, h('header', null, h('h2', null, 'Systeme'), h('span', { class: 'mut' }, 'Klick öffnet das System im CCBOM')), sysTable),
    h('div', { class: 'cols c2e' },
      topList('Teuerste Parts', s.top_cost, (x) => eur(x.cost)),
      topList('Größter CO2e-Anteil', s.top_em, (x) => kg(x.em, 2) + ' kg')),
    h('div', { class: 'cols c2e' }, split,
      h('div', { class: 'card' }, h('header', null, h('h2', null, 'Wer hat was offen')),
        h('div', { class: 'tablewrap', style: { border: 0 } }, h('table', { class: 't' },
          h('thead', null, h('tr', null, h('th', null, 'Verantwortlich'), h('th', { class: 'num' }, 'Parts'), h('th', { class: 'num' }, 'Offen'))),
          h('tbody', null, s.owners.slice(0, 10).map((o) => h('tr', null, h('td', null, o.owner === '—' ? h('span', { class: 'mut' }, 'Nicht zugewiesen') : o.owner),
            h('td', { class: 'num' }, o.parts), h('td', { class: 'num' }, o.open)))))))),
    h('div', { class: 'card' }, h('header', null, h('h2', null, 'Letzte Änderungen'), h('a', { class: 'btn sm ghost', href: '#dokumente/changelog' }, 'Alle')),
      s.recent.length ? h('div', { class: 'hist' }, s.recent.map((r) => h('div', null, h('span', { class: 'mono' }, r.at.replace('T', ' ').slice(0, 16)), h('span', null, r.by),
        h('span', null, `${r.part_no || ''} ${r.label || ''} · ${r.action}${r.field ? ' ' + r.field : ''}${r.new ? ' → ' + String(r.new).slice(0, 40) : ''}`))))
        : h('p', { class: 'mut' }, 'Noch nichts geändert.'))));
}

function topList(title, items, val) {
  return h('div', { class: 'card' }, h('header', null, h('h2', null, title)),
    h('div', { class: 'tablewrap', style: { border: 0 } }, h('table', { class: 't' },
      h('tbody', null, items.map((x) => h('tr', { class: 'click', onclick: () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: x.id })) },
        h('td', { class: 'mono', style: { width: '120px', fontSize: '12px' } }, x.part_no || 'neu'),
        h('td', { class: 'wrap' }, x.part), h('td', null, mbTag(x.makebuy)), h('td', { class: 'num' }, val(x))))))));
}
