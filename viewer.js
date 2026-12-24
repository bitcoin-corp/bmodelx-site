/* bModelX viewer (stage 1, local only). The chosen file is opened with URL.createObjectURL and shown in Google's
   <model-viewer>; it is never uploaded or sent anywhere. Limits: .glb, .gltf (self-contained) and .usdz, up to 50 MB.
   USDZ can't be drawn in a web page: on iPhone/iPad it opens in AR Quick Look, elsewhere we say so plainly. */
(() => {
  // Our own copies (vendor/, unchanged from npm): the page runs no script from a CDN.
  const MV_SRC = '/vendor/model-viewer/model-viewer-4.0.0.min.js';
  const MV_SRI = 'sha384-sr9b4Ux0WhAUGclJ0ym0FSY2zSOMmNSn0bP/SA0e6bNCrpn/5W3QL8mm+LdlQMKw';
  const MAX = 50 * 1024 * 1024;
  const KINDS = { glb: 'GLB', gltf: 'glTF', usdz: 'USDZ' };
  const $ = (id) => document.getElementById(id);
  const drop = $('drop'), mv = $('mv'), usdz = $('usdz'), busy = $('busy'), vbar = $('vbar'), msg = $('msg');
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let url = null, arLink = null, ready = null, seq = 0;

  const loadViewer = () => (ready ||= new Promise((resolve, reject) => {
    if (customElements.get('model-viewer')) return resolve();
    // model-viewer reads this as it loads. Without it, Draco-compressed models fetch their decoder from www.gstatic.com.
    // KTX2 textures aren't supported: their decoder needs eval, which our CSP refuses. Those models show untextured.
    self.ModelViewerElement ||= { dracoDecoderLocation: '/vendor/draco-1.5.6/' };
    const s = document.createElement('script');
    s.type = 'module'; s.src = MV_SRC; s.integrity = MV_SRI; s.crossOrigin = 'anonymous';
    s.onload = () => customElements.whenDefined('model-viewer').then(resolve);
    s.onerror = () => { ready = null; reject(new Error('viewer')); };
    document.head.appendChild(s);
  }));
  // Fetch the viewer once the Try section is near, so the first file opens quickly.
  const near = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { near.disconnect(); loadViewer().catch(() => {}); } }, { rootMargin: '600px' });
  near.observe($('try'));

  const size = (n) => n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
  const say = (text, kind = 'error') => { msg.textContent = text; msg.className = kind === 'info' ? 'msg info' : 'msg'; msg.hidden = !text; };
  const release = () => { if (url) URL.revokeObjectURL(url); url = null; if (arLink) arLink.remove(); arLink = null; };
  const show = (state) => {
    drop.hidden = state !== 'empty';
    mv.hidden = state !== 'model';
    usdz.hidden = state !== 'usdz';
    busy.hidden = state !== 'busy';
    vbar.hidden = state === 'empty' || state === 'busy';
  };
  const reset = (text) => { release(); mv.removeAttribute('src'); show('empty'); say(text); };

  // A .gltf that points at outside files (a .bin or textures) can't be opened on its own.
  async function checkGltf(file) {
    let j;
    try { j = JSON.parse(await file.text()); } catch { return 'This .gltf file isn’t valid glTF. Try exporting it again, or as a GLB.'; }
    if (!j || !j.asset || !j.asset.version) return 'This .gltf file isn’t valid glTF. Try exporting it again, or as a GLB.';
    const outside = [...(j.buffers || []), ...(j.images || [])].some((x) => x && typeof x.uri === 'string' && !x.uri.startsWith('data:'));
    if (outside) return 'This .gltf points to other files (a .bin or textures), so it can’t open on its own. Export it as a GLB, or as a glTF with everything embedded.';
    return '';
  }
  async function magic(file, n) { return new Uint8Array(await file.slice(0, n).arrayBuffer()); }

  async function open(file) {
    const my = ++seq;
    const name = file.name || 'model';
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    if (!KINDS[ext]) return reset(`bModelX opens GLB, glTF and USDZ files. “${name}” isn’t one of those.`);
    if (file.size > MAX) return reset(`“${name}” is ${size(file.size)}. The limit here is 50 MB.`);
    if (!file.size) return reset(`“${name}” is empty.`);
    if (ext === 'glb') {
      const m = await magic(file, 4);
      if (String.fromCharCode(...m) !== 'glTF') return reset(`“${name}” doesn’t look like a GLB file. Try exporting it again.`);
    }
    if (ext === 'usdz') {
      const m = await magic(file, 2);
      if (m[0] !== 0x50 || m[1] !== 0x4b) return reset(`“${name}” doesn’t look like a USDZ file. Try exporting it again.`);
    }
    if (ext === 'gltf') { const bad = await checkGltf(file); if (bad) return reset(bad); }
    if (my !== seq) return;

    release(); say('');
    $('fname').textContent = name;
    $('fmeta').textContent = `${KINDS[ext]} · ${size(file.size)}`;

    if (ext === 'usdz') {
      mv.removeAttribute('src');
      url = URL.createObjectURL(new Blob([file], { type: 'model/vnd.usdz+zip' }));
      const btn = $('usdzAR');
      if (isIOS) {
        $('usdzTitle').textContent = 'USDZ opens in AR on your iPhone';
        $('usdzText').textContent = 'A USDZ file can’t be drawn on a web page. Tap View in AR to see it in AR Quick Look.';
        // AR Quick Look wants a rel="ar" link that holds a single image.
        arLink = document.createElement('a');
        arLink.rel = 'ar'; arLink.href = url; arLink.download = name; arLink.hidden = true;
        arLink.appendChild(document.createElement('img'));
        document.body.appendChild(arLink);
        btn.hidden = false;
        btn.onclick = () => arLink && arLink.click();
      } else {
        $('usdzTitle').textContent = 'USDZ previews need an iPhone';
        $('usdzText').textContent = 'USDZ opens in AR Quick Look on iPhone and iPad, not in this browser. To see it here, try a GLB of the same model.';
        btn.hidden = true;
      }
      return show('usdz');
    }

    show('busy');
    try { await loadViewer(); } catch { return reset('The 3D viewer didn’t load. Check your connection and try again.'); }
    if (my !== seq) return;
    url = URL.createObjectURL(file);
    mv.src = url;
    show('model');
  }

  mv.addEventListener('load', () => {
    say(mv.canActivateAR ? '' : 'Drag to turn it, pinch or scroll to zoom. View in AR works on phones.', 'info');
  });
  mv.addEventListener('error', () => {
    if (!mv.getAttribute('src')) return;
    reset('This model couldn’t be shown. The file may be damaged, or use something the viewer doesn’t support. Try exporting it again as a GLB.');
  });

  const pick = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) open(f); };
  $('file').addEventListener('change', pick);
  $('file2').addEventListener('change', pick);

  // Drag and drop onto the box. Stop the browser opening a file dropped anywhere else on the page.
  const box = $('vbox');
  ['dragenter', 'dragover'].forEach((t) => box.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => box.addEventListener(t, () => drop.classList.remove('over')));
  box.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) open(f); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // Our own example: a gold low-poly gem (made by media-src/gem.mjs).
  async function example() {
    try {
      const r = await fetch('/example-gem.glb');
      if (!r.ok) throw new Error(String(r.status));
      await open(new File([await r.blob()], 'example-gem.glb', { type: 'model/gltf-binary' }));
    } catch { reset('The example didn’t load. Try your own file instead.'); }
  }
  $('example').addEventListener('click', example);
  if (location.hash === '#example') { $('try').scrollIntoView(); example(); }
})();
