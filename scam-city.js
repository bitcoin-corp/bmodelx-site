/* Made in Scam City gallery: view only. Models are our own files under /models/scam-city; nothing is uploaded. */
(() => {
  const MV_SRC = '/vendor/model-viewer/model-viewer-4.0.0.min.js';
  const MV_SRI = 'sha384-sr9b4Ux0WhAUGclJ0ym0FSY2zSOMmNSn0bP/SA0e6bNCrpn/5W3QL8mm+LdlQMKw';
  self.ModelViewerElement ||= {};
  self.ModelViewerElement.dracoDecoderLocation = '/vendor/draco-1.5.6/';
  self.ModelViewerElement.meshoptDecoderLocation = '/vendor/meshoptimizer-0.22.0/meshopt_decoder.js';
  const s = document.createElement('script');
  s.type = 'module'; s.src = MV_SRC; s.integrity = MV_SRI; s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
  const $ = (id) => document.getElementById(id);
  const mv = $('scmv'), grid = $('scgrid'), filter = $('scfilter');
  let models = [], group = 'All';
  const show = (m, push) => {
    mv.dataset.tex = m.tex || '';
    mv.src = m.file; mv.alt = m.name + ', a Scam City 3D model';
    $('scname').textContent = m.name; $('scline').textContent = m.line; $('sctag').textContent = m.group;
    for (const b of grid.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.id === m.id));
    if (push) history.replaceState(null, '', '#' + m.id);
  };
  const draw = () => {
    grid.textContent = '';
    for (const m of models.filter((x) => group === 'All' || x.group === group)) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.dataset.id = m.id;
      const img = document.createElement('img'); img.src = m.poster; img.alt = ''; img.loading = 'lazy'; img.width = 300; img.height = 300;
      const t = document.createElement('span'); t.textContent = m.name;
      const g = document.createElement('small'); g.textContent = m.group; t.appendChild(g);
      b.append(img, t); b.addEventListener('click', () => { show(m, true); mv.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
      li.appendChild(b); grid.appendChild(li);
    }
  };
  // Some vehicles get their paint from a separate texture, as in the game.
  mv.addEventListener('load', async () => {
    const t = mv.dataset.tex; if (!t || !mv.model) return;
    try { const tex = await mv.createTexture(t); for (const mat of mv.model.materials) mat.pbrMetallicRoughness.baseColorTexture.setTexture(tex); } catch {}
  });
  fetch('/models/scam-city/models.json').then((r) => r.json()).then((d) => {
    models = d.models;
    for (const g of ['All', ...new Set(models.map((m) => m.group))]) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = g; b.setAttribute('aria-pressed', String(g === group));
      b.addEventListener('click', () => { group = g; for (const x of filter.children) x.setAttribute('aria-pressed', String(x === b)); draw(); });
      filter.appendChild(b);
    }
    draw();
    show(models.find((m) => m.id === location.hash.slice(1)) || models.find((m) => m.id === 'airliner') || models[0], false);
  }).catch(() => { $('scname').textContent = 'The models could not be loaded. Please try again.'; });
})();
