// Images and drawings per part or assembly, for the Supporting Material File (S 3.5).
import { state, h, api, icon, toast, confirmBox, tr } from './core.js';

// Shrink photos before upload: keeps the database small and prints sharp enough on A4.
async function prepare(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error(tr('Nur Bilder (JPG, PNG, WebP). Zeichnungen bitte als PNG exportieren.'));
  const keepPng = file.type === 'image/png';
  const max = keepPng ? 2400 : 1800;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp || (bmp.width <= max && bmp.height <= max && file.size < 2.5e6)) return file;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise((res) => cv.toBlob(res, keepPng ? 'image/png' : 'image/jpeg', 0.85));
  return new File([blob], file.name.replace(/\.\w+$/, keepPng ? '.png' : '.jpg'), { type: blob.type });
}

export function gallery({ partId = null, assemblyId = null, items = [], onChange }) {
  const box = h('div', { class: 'gallery' });
  const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true, onchange: (e) => upload(e.target.files) });
  async function upload(files) {
    for (const f of [...files]) {
      try {
        const file = await prepare(f);
        const fd = new FormData();
        fd.append('file', file);
        if (partId) fd.append('part_id', partId);
        if (assemblyId) fd.append('assembly_id', assemblyId);
        fd.append('kind', /zeich|draw|dwg|explo/i.test(f.name) || f.type === 'image/png' ? 'drawing' : 'photo');
        await api(`/projects/${state.pid}/attachments`, { method: 'POST', body: fd });
      } catch (err) { toast(err.message || String(err), true); }
    }
    onChange && onChange();
  }
  const drop = h('div', { class: 'gal-add', tabindex: 0, role: 'button', onclick: () => input.click(), onkeydown: (e) => { if (e.key === 'Enter') input.click(); } },
    icon('upload'), h('span', null, 'Bild hinzufügen'), h('small', null, 'Foto, Zeichnung, Explosionsansicht'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files); });
  for (const a of items) {
    const cap = h('input', { class: 'in', value: a.caption || '', placeholder: 'Bildunterschrift', 'aria-label': 'Bildunterschrift',
      onchange: (e) => api(`/attachments/${a.id}`, { method: 'PATCH', body: { caption: e.target.value } }) });
    const kind = h('button', { class: 'tag', title: 'Art umschalten', onclick: async () => { await api(`/attachments/${a.id}`, { method: 'PATCH', body: { kind: a.kind === 'drawing' ? 'photo' : 'drawing' } }); onChange && onChange(); } }, a.kind === 'drawing' ? 'Zeichnung' : 'Foto');
    box.append(h('figure', { class: 'gal-item' },
      h('a', { href: `/api/attachments/${a.id}/file`, target: '_blank', rel: 'noopener' }, h('img', { src: `/api/attachments/${a.id}/file`, alt: a.caption || a.filename, loading: 'lazy' })),
      h('figcaption', null, cap, h('div', { class: 'gal-row' }, kind,
        h('button', { class: 'iconbtn', title: 'Löschen', 'aria-label': 'Bild löschen', onclick: async () => {
          if (!(await confirmBox('Bild löschen?', tr(`„${a.filename}“ wird gelöscht.`)))) return;
          await api(`/attachments/${a.id}`, { method: 'DELETE' }); onChange && onChange();
        } }, icon('trash'))))));
  }
  box.append(drop, input);
  return box;
}
