/* Home-page carousel of our own Scam City models (view only, nothing uploaded). One live viewer; the rest are pictures. */
(() => {
  const MV_SRC = '/vendor/model-viewer/model-viewer-4.0.0.min.js';
  const MV_SRI = 'sha384-sr9b4Ux0WhAUGclJ0ym0FSY2zSOMmNSn0bP/SA0e6bNCrpn/5W3QL8mm+LdlQMKw';
  const FEATURED = ['airliner', 'bus', 'spy-car', 'gas-mart', 'towtruck', 'six-confirmations', 'cafe', 'semi', 'tower', 'pawn', 'van', 'bougainvillea', 'emergency', 'streetwear', 'boxtruck', 'deli'];
  const $ = (id) => document.getElementById(id);
  const mv = $('mcmv'), track = $('mctrack'), name = $('mcname'), line = $('mcline'), link = $('mclink');
  if (!mv || !track) return;
  if (!customElements.get('model-viewer')) {
    self.ModelViewerElement ||= {};
    self.ModelViewerElement.dracoDecoderLocation ||= '/vendor/draco-1.5.6/';
    self.ModelViewerElement.meshoptDecoderLocation ||= '/vendor/meshoptimizer-0.22.0/meshopt_decoder.js';
    const s = document.createElement('script');
    s.type = 'module'; s.src = MV_SRC; s.integrity = MV_SRI; s.crossOrigin = 'anonymous';
    document.head.appendChild(s);
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let list = [], at = 0, timer = null, paused = false;
  const show = (i, scroll) => {
    at = (i + list.length) % list.length; const m = list[at];
    mv.src = m.file; mv.poster = m.poster; mv.alt = m.name + ', a Scam City 3D model';
    name.textContent = m.name; line.textContent = m.line; link.href = '/scam-city#' + m.id;
    track.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-current', String(j === at)));
    if (scroll) { const b = track.children[at]; track.scrollTo({ left: b.offsetLeft - (track.clientWidth - b.offsetWidth) / 2, behavior: still ? 'auto' : 'smooth' }); }
  };
  const tick = () => { clearTimeout(timer); if (!still && !paused && !document.hidden) timer = setTimeout(() => { show(at + 1, true); tick(); }, 6500); };
  const hold = () => { paused = true; clearTimeout(timer); };
  fetch('/models/scam-city/models.json').then((r) => r.json()).then((d) => {
    const by = Object.fromEntries(d.models.map((m) => [m.id, m]));
    list = FEATURED.map((id) => by[id]).filter(Boolean);
    list.forEach((m, j) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.setAttribute('aria-label', 'Show ' + m.name);
      const img = document.createElement('img'); img.src = m.poster; img.alt = ''; img.loading = 'lazy'; img.width = 150; img.height = 150;
      const t = document.createElement('span'); t.textContent = m.name;
      b.append(img, t); b.addEventListener('click', () => { hold(); show(j, true); });
      li.appendChild(b); track.appendChild(li);
    });
    show(0, false); tick();
  }).catch(() => { $('mc').hidden = true; });
  $('mcprev').addEventListener('click', () => { hold(); show(at - 1, true); });
  $('mcnext').addEventListener('click', () => { hold(); show(at + 1, true); });
  mv.addEventListener('pointerdown', hold);
  document.addEventListener('visibilitychange', tick);
})();
