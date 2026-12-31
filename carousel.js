/* Hero carousel: our gem first, then featured client models in the same stage. View only, nothing uploaded. */
(() => {
  const MV_SRC = '/vendor/model-viewer/model-viewer-4.0.0.min.js';
  const MV_SRI = 'sha384-sr9b4Ux0WhAUGclJ0ym0FSY2zSOMmNSn0bP/SA0e6bNCrpn/5W3QL8mm+LdlQMKw';
  const FEATURED = ['airliner', 'bus', 'spy-car', 'gas-mart', 'towtruck', 'six-confirmations', 'cafe', 'semi', 'tower', 'pawn', 'van', 'bougainvillea', 'emergency', 'streetwear', 'boxtruck', 'deli'];
  const GEM = { gem: true, name: 'bModelX gem', line: 'Our own example model', poster: '/gem.svg' };
  const $ = (id) => document.getElementById(id);
  const mv = $('mcmv'), gem = $('hgem'), track = $('mctrack'), name = $('mcname'), line = $('mcline');
  if (!mv || !track) return;
  let mvLoading = false;
  const needViewer = () => {
    if (mvLoading || customElements.get('model-viewer')) return; mvLoading = true;
    self.ModelViewerElement ||= {};
    self.ModelViewerElement.dracoDecoderLocation ||= '/vendor/draco-1.5.6/';
    self.ModelViewerElement.meshoptDecoderLocation ||= '/vendor/meshoptimizer-0.22.0/meshopt_decoder.js';
    const s = document.createElement('script');
    s.type = 'module'; s.src = MV_SRC; s.integrity = MV_SRI; s.crossOrigin = 'anonymous';
    document.head.appendChild(s);
  };
  needViewer(); // load early so the meshopt decoder is set before any compressed model
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let list = [GEM], at = 0, timer = null, paused = false;
  const show = (i, scroll) => {
    at = (i + list.length) % list.length; const m = list[at];
    if (m.gem) { mv.hidden = true; gem.style.opacity = '1'; }
    else { needViewer(); mv.src = m.file; mv.alt = m.name + ', a 3D model'; mv.hidden = false; gem.style.opacity = '0'; }
    name.textContent = m.name; line.textContent = m.line;
    track.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-current', String(j === at)));
    if (scroll) { const b = track.children[at]; track.scrollTo({ left: b.offsetLeft - (track.clientWidth - b.offsetWidth) / 2, behavior: still ? 'auto' : 'smooth' }); }
  };
  const tick = () => { clearTimeout(timer); if (!still && !paused && !document.hidden) timer = setTimeout(() => { show(at + 1, true); tick(); }, 6500); };
  const hold = () => { paused = true; clearTimeout(timer); };
  const draw = () => {
    track.textContent = '';
    list.forEach((m, j) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.setAttribute('aria-label', 'Show ' + m.name);
      const img = document.createElement('img'); img.src = m.poster; img.alt = ''; img.loading = 'lazy'; img.width = 48; img.height = 48;
      b.appendChild(img); b.addEventListener('click', () => { hold(); show(j, true); });
      li.appendChild(b); track.appendChild(li);
    });
  };
  fetch('/models/scam-city/models.json').then((r) => r.json()).then((d) => {
    const by = Object.fromEntries(d.models.map((m) => [m.id, m]));
    list = [GEM, ...FEATURED.map((id) => by[id]).filter(Boolean)];
    draw(); show(0, false); tick();
  }).catch(() => { draw(); show(0, false); });
  $('mcprev').addEventListener('click', () => { hold(); show(at - 1, true); });
  $('mcnext').addEventListener('click', () => { hold(); show(at + 1, true); });
  mv.addEventListener('pointerdown', hold);
  document.addEventListener('visibilitychange', tick);
})();
