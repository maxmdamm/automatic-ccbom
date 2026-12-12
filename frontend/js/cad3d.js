// Interactive 3D part heatmap: the car's CAD model coloured by cost or CO2e per piece.
// Formats: STEP (read in the browser with OpenCascade / occt-import-js), GLB/glTF, STL.
// CAD nodes are matched to CCBOM parts by part number or name; the rest can be assigned by click.
import { state, h, api, icon, eur, kg, n, tr, toast, sel } from './core.js';

const THREE_V = '0.147.0'; // last three.js release that still ships the classic (non-module) example scripts
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_V}`;
const OCCT = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.22/dist/';
// green → amber → red from the design system's function colours
const STOPS = [[0x2E, 0x9E, 0x63], [0xD9, 0xA2, 0x2B], [0xE6, 0x28, 0x21]];
const GREY = 0x8a929c, NOVALUE = 0xc9cfd6;
const HOVER = 0x303030, PICK = 0x8a1f16; // emissive tints: hover lightens, selection glows lion red

const loaded = {};
function script(src) {
  if (loaded[src]) return loaded[src];
  loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(tr('Bibliothek konnte nicht geladen werden (Internet?).'))); document.head.append(s); });
  return loaded[src];
}
async function loadThree(format) {
  await script(`${CDN}/build/three.min.js`);
  await script(`${CDN}/examples/js/controls/OrbitControls.js`);
  if (format === 'glb' || format === 'gltf') await script(`${CDN}/examples/js/loaders/GLTFLoader.js`);
  if (format === 'stl') await script(`${CDN}/examples/js/loaders/STLLoader.js`);
  if (format === 'step') await script(`${OCCT}occt-import-js.js`);
}

export function cleanName(s) {
  return String(s || '').replace(/\.(sldprt|sldasm|catpart|catproduct|prt|asm|ipt|iam|step|stp|f3d)$/i, '')
    .replace(/[<(]\d+[>)]$/, '').replace(/[-_:. ]\d+$/, '').trim();
}
// names CAD kernels give to bodies without a real name; the part name sits on the parent node
const generic = (s) => !s || /^(compound|solid|shell|body|part|mesh|face|open cascade.*|\s*)(\s*[-_.:]?\s*\d+)?$/i.test(String(s).trim());
const norm = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');

function heat(t) {
  const x = Math.max(0, Math.min(1, t)) * 2, i = Math.min(1, Math.floor(x)), f = x - i;
  const a = STOPS[i], b = STOPS[i + 1];
  return (Math.round(a[0] + (b[0] - a[0]) * f) << 16) | (Math.round(a[1] + (b[1] - a[1]) * f) << 8) | Math.round(a[2] + (b[2] - a[2]) * f);
}
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// ---------- build a three.js scene from each format
async function buildObject(meta, buf) {
  const T = window.THREE;
  if (meta.format === 'glb' || meta.format === 'gltf') {
    const g = await new Promise((res, rej) => new T.GLTFLoader().parse(buf, '', res, rej));
    return g.scene;
  }
  if (meta.format === 'stl') {
    const geo = new T.STLLoader().parse(buf);
    const m = new T.Mesh(geo, new T.MeshStandardMaterial());
    m.name = meta.filename;
    return m;
  }
  const occt = await window.occtimportjs({ locateFile: (f) => OCCT + f });
  const r = occt.ReadStepFile(new Uint8Array(buf), null);
  if (!r.success) throw new Error(tr('Die STEP-Datei konnte nicht gelesen werden.'));
  const meshes = r.meshes.map((m) => {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) geo.setAttribute('normal', new T.Float32BufferAttribute(m.attributes.normal.array, 3));
    if (m.index) geo.setIndex(Array.from(m.index.array));
    if (!m.attributes.normal) geo.computeVertexNormals();
    return { geo, name: m.name };
  });
  const make = (node) => {
    const g = new T.Group(); g.name = node.name || '';
    (node.meshes || []).forEach((i) => { const mm = new T.Mesh(meshes[i].geo, new T.MeshStandardMaterial()); mm.name = generic(meshes[i].name) ? '' : meshes[i].name; g.add(mm); });
    (node.children || []).forEach((c) => g.add(make(c)));
    return g;
  };
  return make(r.root);
}

// ---------- view
export async function render3d(host, { metric, scope }) {
  const meta = await api(`/projects/${state.pid}/cad`);
  const data = await api(`/projects/${state.pid}/analytics?scope=all`);
  host.innerHTML = '';
  const upload = h('input', { type: 'file', accept: '.step,.stp,.glb,.gltf,.stl', hidden: true, onchange: (e) => doUpload(e.target.files[0]) });
  const status = h('span', { class: 'mut', style: { fontSize: '12px' } });
  async function doUpload(f) {
    if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    status.textContent = tr(`Lade ${f.name} hoch (${n(f.size / 1e6, 1)} MB) …`);
    try { await api(`/projects/${state.pid}/cad`, { method: 'POST', body: fd }); toast('CAD-Modell hochgeladen.'); render3d(host, { metric, scope }); }
    catch { status.textContent = ''; }
  }
  host.append(h('header', null, h('h2', null, metric === 'em' ? 'Bauteil-Heatmap: CO2e je Stück' : 'Bauteil-Heatmap: Kosten je Stück'),
    meta.model ? h('span', { class: 'mono mut', style: { fontSize: '12px' } }, `${meta.model.filename} · ${meta.model.size < 1e6 ? n(meta.model.size / 1e3, 0) + ' KB' : n(meta.model.size / 1e6, 1) + ' MB'}`) : null,
    h('button', { class: 'btn sm', onclick: () => upload.click() }, icon('upload'), meta.model ? 'Neues Modell' : 'CAD-Modell hochladen'), upload, status));
  if (!meta.model) {
    host.append(h('div', { class: 'empty' }, h('h3', null, 'Noch kein CAD-Modell'),
      h('p', { style: { maxWidth: '60ch' } }, 'Exportiere das Gesamtmodell des Autos als STEP (.stp) oder GLB und lade es hoch. Teile werden über die Part-Nr. (z. B. 353-FR-00001) oder den Part-Namen im CAD-Baum zugeordnet. Tipp: Nur LV und FR zu exportieren macht die Datei kleiner und schneller.'),
      h('button', { class: 'btn primary', onclick: () => upload.click() }, icon('upload'), 'CAD-Modell hochladen')));
    return;
  }
  const stage = h('div', { class: 'cad-stage' });
  const legend = h('div', { class: 'cad-legend' });
  const side = h('div', { class: 'cad-side' });
  const pop = h('div', { class: 'cad-pop', hidden: true, role: 'dialog' });
  const wrap = h('div', { class: 'cad-wrap' }, stage, pop, legend);
  host.append(h('div', { class: 'cad-grid' }, wrap, side));
  const loading = h('div', { class: 'cad-loading' }, h('div', { class: 'spin' }), h('span', null, meta.model.format === 'step' ? 'STEP wird gelesen, das kann bei großen Modellen dauern …' : 'Modell wird geladen …'));
  stage.append(loading);

  let T, obj;
  try {
    await loadThree(meta.model.format);
    T = window.THREE;
    const buf = await (await fetch(`/api/projects/${state.pid}/cad/file`)).arrayBuffer();
    obj = await buildObject(meta.model, buf);
  } catch (e) { loading.innerHTML = ''; loading.append(h('b', null, tr('Modell konnte nicht geladen werden: ')), String(e.message || e)); return; }
  loading.remove();
  // CAD systems (NX, SolidWorks, CATIA …) export STEP/STL with Z up, three.js shows Y up; glTF is Y up already
  if (meta.model.format === 'step' || meta.model.format === 'stl') { obj.rotation.x = -Math.PI / 2; obj.updateMatrixWorld(true); }

  // ---- match CAD nodes to parts
  const parts = data.parts;
  const byNo = new Map(), byName = new Map();
  parts.forEach((p) => { if (p.part_no) byNo.set(norm(p.part_no), p); if (p.part_no_custom) byNo.set(norm(p.part_no_custom), p); if (!byName.has(norm(p.part))) byName.set(norm(p.part), p); });
  const pById = new Map(parts.map((p) => [p.id, p]));
  const manual = meta.map || {};
  const noRe = /\d{2,4}-[A-Z]{2}-[A-Z]?\d{4,5}/i;
  const nameKeys = [...byName.keys()].filter((k) => k.length >= 8).sort((a, b) => b.length - a.length);
  const cache = new Map();
  function matchName(raw) {
    const key = cleanName(raw);
    if (!manual[key] && cache.has(raw)) return cache.get(raw);
    const r = matchRaw(raw, key);
    if (r?.how !== 'manuell') cache.set(raw, r);
    return r;
  }
  function matchRaw(raw, key) {
    if (!key) return null;
    if (manual[key] && pById.has(manual[key])) return { part: pById.get(manual[key]), key, how: 'manuell' };
    // part numbers like 353-FR-00001 or 353-ET-A0001-013P: try the longest token first, then shorter prefixes
    for (const tok of raw.match(/\d{2,4}[-_][A-Za-z]{2}[-_][A-Za-z0-9_-]+/g) || []) {
      const segs = tok.replace(/_/g, '-').split('-');
      for (let k = segs.length; k >= 3; k--) { const c = norm(segs.slice(0, k).join('-')); if (byNo.has(c)) return { part: byNo.get(c), key, how: 'Part-Nr.' }; }
    }
    const m = raw.match(noRe);
    if (m && byNo.has(norm(m[0]))) return { part: byNo.get(norm(m[0])), key, how: 'Part-Nr.' };
    if (byNo.has(norm(key))) return { part: byNo.get(norm(key)), key, how: 'Part-Nr.' };
    if (byName.has(norm(key))) return { part: byName.get(norm(key)), key, how: 'Name' };
    // part name contained in a longer CAD name, e.g. part "Tube 25.4x1.65" in "LR27_CH_FR_02_Tube_25.4x1.65_Round Tube"
    const nk = norm(key), hit = nameKeys.find((k) => nk.includes(k));
    if (hit) return { part: byName.get(hit), key, how: 'Name' };
    return null;
  }
  const meshes = [];
  obj.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) {
    let hit = null, keyNode = null;
    for (let a = m; a && a !== obj.parent; a = a.parent) {
      if (!a.name || generic(a.name)) continue;
      if (!keyNode) keyNode = a; // nearest named node = the part instance
      hit = matchName(a.name);
      if (hit) break;
    }
    m.userData.match = hit;
    m.userData.key = hit ? hit.key : cleanName(keyNode?.name || m.name);
    m.userData.label = keyNode?.name || m.name || tr('ohne Namen');
    // NX & Co. repeat the parent assembly name in front of each part name: cut it off for display
    let short = m.userData.key;
    for (let a = keyNode?.parent; a; a = a.parent) {
      if (a.name && !generic(a.name) && short.startsWith(a.name) && short.length > a.name.length) { short = short.slice(a.name.length).replace(/^[_ \-.:]+/, ''); break; }
    }
    // bodies sitting directly in an assembly node (next to sub-parts) have no part name of their own
    const isAsm = keyNode && keyNode.children.some((c) => !c.isMesh);
    m.userData.short = keyNode && keyNode !== obj && !isAsm ? short : '';
    m.material = new T.MeshStandardMaterial({ color: GREY, metalness: 0.15, roughness: 0.65 });
  }
  // readable labels: drop the prefix all CAD names share (assembly name, project code) and the underscores
  const shortOf = new Map(meshes.map((m) => [m.userData.key, m.userData.short]));
  const names = [...new Set(meshes.map((m) => m.userData.short).filter(Boolean))];
  let pre = names.length > 1 ? names.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }) : '';
  pre = pre.slice(0, Math.max(pre.search(/[_ \-][^_ \-]*$/) + 1, 0));
  const pretty = (key) => {
    const s = shortOf.get(key);
    if (!s) return tr('Körper ohne eigenen Namen');
    return (s.startsWith(pre) ? s.slice(pre.length) : s).replace(/_/g, ' ').trim() || s;
  };

  // ---- colours by quantile of the value per piece
  const per = (p) => (metric === 'em' ? p.em : p.cost) / (p.quantity || 1);
  function recolor() {
    const vals = [...new Set(meshes.map((m) => m.userData.match?.part).filter(Boolean))].map(per).filter((v) => v > 0).sort((a, b) => a - b);
    const rank = (v) => { if (vals.length < 2) return 0.5; let lo = 0, hi = vals.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (vals[mid] < v) lo = mid + 1; else hi = mid; } return lo / (vals.length - 1); };
    for (const m of meshes) {
      const p = m.userData.match?.part;
      const v = p ? per(p) : 0;
      m.material.color.setHex(!p ? GREY : v > 0 ? heat(rank(v)) : NOVALUE);
      m.material.emissive.setHex(0x000000);
    }
    const q = (f) => vals.length ? vals[Math.min(vals.length - 1, Math.round(f * (vals.length - 1)))] : 0;
    const f = (v) => (metric === 'em' ? `${kg(v, v < 1 ? 3 : 2)} kg` : eur(v));
    legend.innerHTML = '';
    if (!vals.length) {
      legend.append(h('div', { class: 'cad-keys' }, h('span', null, h('i', { style: { background: hex(GREY) } }), tr('Noch keine Teile mit Wert zugeordnet. Klick ein Teil an und wähle das passende Part.'))));
      return;
    }
    legend.append(h('div', { class: 'cad-bar' }), h('div', { class: 'cad-ticks' }, h('span', null, tr('günstig'), h('br'), f(q(0))), h('span', null, tr('mittel'), h('br'), f(q(0.5))), h('span', null, tr('teuer'), h('br'), f(q(1)))),
      h('div', { class: 'cad-keys' }, h('span', null, h('i', { style: { background: hex(NOVALUE) } }), tr('ohne Wert')), h('span', null, h('i', { style: { background: hex(GREY) } }), tr('nicht zugeordnet'))));
  }
  recolor();

  // ---- three.js scene
  const W = () => stage.clientWidth || 800, H = () => stage.clientHeight || 560;
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W(), H());
  const dark = document.documentElement.getAttribute('data-theme') ? document.documentElement.getAttribute('data-theme') === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  renderer.setClearColor(dark ? 0x0e1116 : 0xf6f8fa);
  stage.append(renderer.domElement);
  const scene = new T.Scene();
  scene.add(obj);
  // moderate light so the heat colours stay true from every side; a camera light keeps the near side readable
  scene.add(new T.HemisphereLight(0xffffff, 0x444444, 0.8));
  const sun = new T.DirectionalLight(0xffffff, 0.55); sun.position.set(1, 2, 1.5); scene.add(sun);
  const headlight = new T.DirectionalLight(0xffffff, 0.45);
  const box = new T.Box3().setFromObject(obj);
  const size = box.getSize(new T.Vector3()).length() || 1, center = box.getCenter(new T.Vector3());
  const camera = new T.PerspectiveCamera(40, W() / H(), size / 1000, size * 20);
  camera.position.copy(center).add(new T.Vector3(size * 0.6, size * 0.4, size * 1.0)); // three-quarter side view, whole car in frame
  headlight.position.set(0, 0, 0); headlight.target.position.set(0, 0, -1);
  camera.add(headlight, headlight.target); scene.add(camera);
  const controls = new T.OrbitControls(camera, renderer.domElement);
  controls.target.copy(center); controls.enableDamping = true; controls.update();
  let alive = true;
  const loop = () => { if (!alive || !document.body.contains(renderer.domElement)) { alive = false; renderer.dispose(); return; } controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); };
  loop();
  new ResizeObserver(() => { renderer.setSize(W(), H()); camera.aspect = W() / H(); camera.updateProjectionMatrix(); }).observe(stage);
  host.__cadCanvas = renderer.domElement;
  host.__cad = { meshes, camera, controls };

  // ---- picking, hover, pop-up
  const ray = new T.Raycaster(), mouse = new T.Vector2();
  let hovered = null, selected = null, downAt = null;
  const pick = (e) => { const r = renderer.domElement.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, camera); return ray.intersectObjects(meshes, false)[0]?.object || null; };
  const group = (m) => { const p = m.userData.match?.part; return p ? meshes.filter((x) => x.userData.match?.part === p) : meshes.filter((x) => x.userData.key === m.userData.key); };
  const glow = (m, c) => { if (m) group(m).forEach((x) => x.material.emissive.setHex(c)); };
  renderer.domElement.addEventListener('pointermove', (e) => {
    const m = pick(e);
    if (m !== hovered) { if (hovered && hovered !== selected) glow(hovered, 0); hovered = m; if (m && m !== selected) glow(m, HOVER); renderer.domElement.style.cursor = m ? 'pointer' : 'grab'; }
  });
  renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return; // it was a drag
    const m = pick(e);
    if (selected) glow(selected, 0);
    selected = m;
    if (!m) { pop.hidden = true; return; }
    glow(m, PICK);
    showPop(m, e);
  });
  function showPop(m, e) {
    const p = m.userData.match?.part;
    pop.innerHTML = '';
    const close = h('button', { class: 'iconbtn', 'aria-label': 'Schließen', onclick: () => { pop.hidden = true; glow(selected, 0); selected = null; } }, icon('x'));
    if (p) {
      pop.append(h('div', { class: 'cad-pop-head' }, h('b', null, p.part), close),
        h('div', { class: 'mono mut', style: { fontSize: '11.5px' } }, `${p.part_no || tr('neu')} · ${p.system} · ${p.assembly}`),
        h('dl', { class: 'kv' }, h('dt', null, 'Kosten'), h('dd', null, `${eur(p.cost / (p.quantity || 1))} ${tr('je Stück')}`), h('dt', null, 'CO2e'), h('dd', null, `${kg(p.em / (p.quantity || 1), 3)} kg ${tr('je Stück')}`)),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('button', { class: 'btn sm primary', onclick: () => window.dispatchEvent(new CustomEvent('ccbom:part', { detail: p.id })) }, 'Zum Bauteil'),
          m.userData.match.how === 'manuell' ? h('button', { class: 'btn sm ghost', onclick: () => assign(m, null) }, 'Zuordnung lösen') : h('span', { class: 'mut', style: { fontSize: '11.5px' } }, tr(`erkannt über ${m.userData.match.how}`))));
    } else {
      const opts = [['', tr('— Part wählen —')], ...parts.slice().sort((a, b) => (a.part_no || '').localeCompare(b.part_no || '')).map((x) => [x.id, `${x.part_no || tr('neu')} · ${x.part}`])];
      const s = sel('', opts, { onchange: (ev) => { if (ev.target.value) assign(m, +ev.target.value); } });
      pop.append(h('div', { class: 'cad-pop-head' }, h('b', null, pretty(m.userData.key)), close),
        h('div', { class: 'mono mut', style: { fontSize: '11px', wordBreak: 'break-all' } }, m.userData.label),
        h('p', { class: 'mut', style: { fontSize: '12.5px', margin: 0 } }, tr(`Nicht zugeordnet. Wähle das passende Part, das Tool merkt sich die Zuordnung für alle ${group(m).length} gleich benannten Teile.`)), s);
    }
    pop.hidden = false;
    const r = wrap.getBoundingClientRect();
    pop.style.left = Math.min(e.clientX - r.left + 12, r.width - pop.offsetWidth - 8) + 'px';
    pop.style.top = Math.min(e.clientY - r.top + 12, r.height - pop.offsetHeight - 8) + 'px';
  }
  async function assign(m, partId) {
    const key = m.userData.key;
    await api(`/projects/${state.pid}/cad/map`, { method: 'PUT', body: { key, part_id: partId } });
    if (partId) manual[key] = partId; else delete manual[key];
    const p = partId ? pById.get(partId) : null;
    meshes.filter((x) => x.userData.key === key).forEach((x) => { x.userData.match = p ? { part: p, key, how: 'manuell' } : matchName(x.userData.label); });
    recolor(); drawSide(); showPop(m, { clientX: parseFloat(pop.style.left) + wrap.getBoundingClientRect().left - 12, clientY: parseFloat(pop.style.top) + wrap.getBoundingClientRect().top - 12 });
    toast(partId ? 'Zugeordnet.' : 'Zuordnung gelöst.');
  }

  // ---- side panel: coverage and unassigned names
  function drawSide() {
    const keys = new Map();
    meshes.forEach((m) => { const k = m.userData.key; const e = keys.get(k) || { key: k, label: pretty(k), raw: m.userData.label, n: 0, part: m.userData.match?.part }; e.n++; keys.set(k, e); });
    const all = [...keys.values()], ok = all.filter((x) => x.part), miss = all.filter((x) => !x.part);
    const assignedParts = new Set(ok.map((x) => x.part.id));
    side.innerHTML = '';
    side.append(h('h3', null, 'Zuordnung'),
      h('div', { class: 'kv' }, h('dt', null, 'Körper im Modell'), h('dd', null, meshes.length), h('dt', null, 'Teilegruppen'), h('dd', null, all.length), h('dt', null, 'zugeordnet'), h('dd', null, `${ok.length} (${n(all.length ? (ok.length / all.length) * 100 : 0, 0)} %)`), h('dt', null, 'CCBOM-Parts im Modell'), h('dd', null, `${assignedParts.size} / ${parts.length}`)),
      h('p', { class: 'mut', style: { fontSize: '12px' } }, 'Klick auf ein graues Teil ordnet es zu. Am zuverlässigsten: Part-Nr. wie 353-FR-00001 im Dateinamen oder Bauteilnamen im CAD.'),
      ...(miss.length ? [h('div', { class: 'label' }, tr(`Nicht zugeordnet (${miss.length})`)), h('div', { class: 'cad-miss' }, miss.slice(0, 200).map((x) => h('button', { class: 'cad-missitem', title: x.raw, onclick: () => {
        const m = meshes.find((mm) => mm.userData.key === x.key);
        if (selected) glow(selected, 0); selected = m; glow(m, PICK);
        const r = stage.getBoundingClientRect(); showPop(m, { clientX: r.left + 40, clientY: r.top + 40 });
      } }, h('span', null, x.label), h('span', { class: 'mut' }, `×${x.n}`))))] : [h('p', { class: 'ok' }, 'Alle CAD-Teile sind zugeordnet.')]));
  }
  drawSide();
}
