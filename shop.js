/* bModelX shop pages: one model (/m/<slug>) and one receipt (/receipt/<order>). The server decides everything that matters:
   this page never says a payment happened until the server has seen it on the chain. */
const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const page = document.querySelector('main').dataset.page, last = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() ?? '');
const gbp = (n) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);
const usd = (n) => '$' + n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bsv = (s) => `${(s / 1e8).toFixed(8).replace(/0{1,5}$/, '')} BSV`;
const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024)).toLocaleString('en-GB')} KB` : `${(n / 1048576).toFixed(1)} MB`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => { let s = ''; const u = Uint8Array.from(bytes); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const un64 = (s) => Array.from(atob(s), (c) => c.charCodeAt(0));

class Plain extends Error { constructor(m, code) { super(m); this.code = code; } }
async function api(action, body, query = '') {
  let r, j;
  try {
    r = await fetch(`/api/shop/${action}${query}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    j = await r.json();
  } catch { throw new Plain('We couldn’t reach bModelX. Check your connection and try again.', 'OFFLINE'); }
  if (!r.ok) throw new Plain(j?.error || 'Something went wrong on our side. Try again in a minute.', j?.code);
  return j;
}
const facts = (el, rows) => el.replaceChildren(...rows.filter(([, v]) => v).map(([k, v, code]) => {
  const d = document.createElement('div'), t = document.createElement('dt'), x = document.createElement('dd'), c = code ? document.createElement('code') : x;
  t.textContent = k; c.textContent = v; if (code) x.append(c); d.append(t, x); return d;
}));
const mail = (s) => { $('mail').textContent = s.email; $('mail').href = `mailto:${s.email}`; };

/** bWalletX in this browser if it's here; otherwise the family's own chooser (phone, extension, web wallet). */
async function getWallet() {
  if (window.CWI?.createAction) return window.CWI;
  const C = window.bWalletXConnect;
  if (!C) throw new Plain('bWalletX didn’t load. Reload the page and try again.');
  const list = await C.discoverWallets({ pairing: () => C.pairingModal({ title: 'Connect bWalletX' }) });
  const pick = list.find(C.isPresentBwalletX) || (await C.chooseWallet(list, { title: 'Connect bWalletX' }));
  if (!pick) throw new Plain('Nothing was started: no wallet was chosen.');
  return (await pick.connect({ identity: false })).wallet;
}
const refused = (e) => e?.code === 'ERR_PERMISSION_DENIED' || /denied|cancel|reject/i.test(e?.message ?? '');

async function modelPage() {
  let m, busy = false;
  const PENDING = `bmodelx:order:${last}`, MINE = `bmodelx:copy:${last}`;
  const keep = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };
  const kept = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const say = (t, bad = false) => { $('say').textContent = t; $('say').className = `say${bad ? ' bad' : ''}`; show('say', !!t); };
  const canBuy = () => m.price?.sats && m.left > m.held && (m.test || !m.licence.placeholder);
  const label = () => (!m.minted ? 'Not on sale yet' : !m.left ? 'All copies sold' : !m.price ? 'Price to come' : !m.price.sats ? 'BSV price unavailable' : m.left <= m.held ? 'All on hold right now' : `Buy a copy · ${gbp(m.price.gbp)}`);
  const draw = () => {
    $('price').textContent = m.price ? gbp(m.price.gbp) : 'Price to come';
    $('price2').textContent = m.price?.sats ? `about ${usd(m.price.usd)} · ${bsv(m.price.sats)}` : '';
    $('left').textContent = !m.minted ? `${m.copies} copies planned` : `${m.left} of ${m.copies} left`;
    if (!busy) { $('buy').textContent = label(); $('buy').disabled = !canBuy() || !$('okLicence').checked || !$('okWaiver').checked; }
  };
  const load = async () => { m = await api('model', null, `?slug=${encodeURIComponent(last)}`); };

  try { await load(); } catch (e) {
    show('loading', false); show('gone');
    if (e.code !== 'NOT_FOUND') { document.querySelector('#gone h1').textContent = 'This page didn’t load'; $('goneWhy').textContent = e.message; }
    return;
  }
  document.title = `${m.title} · bModelX`;
  $('title').textContent = m.title; $('blurb').textContent = m.blurb; show('testbar', m.test);
  facts($('facts'), [['File', m.file.name], ['Type', m.file.type], ['Size', m.file.bytes && size(m.file.bytes)], ['Polygons', m.file.polygons && m.file.polygons.toLocaleString('en-GB')], ['Copies', `${m.copies}, numbered`], ['Fingerprint', m.file.sha256, true]]);
  $('needs').textContent = m.file.needs;
  $('sellerName').textContent = m.seller.name; $('sellerAll').textContent = `${m.seller.name}, a business. ${m.seller.company}. ${m.seller.address}.`; mail(m.seller);
  $('licName').textContent = m.licence.name; $('licText').textContent = m.licence.text; $('licHash').textContent = m.licence.sha256;
  $('okLicence').onchange = $('okWaiver').onchange = draw;
  draw(); show('loading', false); show('model');
  self.ModelViewerElement ||= { dracoDecoderLocation: '/vendor/draco-1.5.6/' };
  import('/vendor/model-viewer/model-viewer-4.0.0.min.js').then(() => { $('mv').alt = `${m.title}, a 3D model you can turn`; $('mv').addEventListener('error', () => show('mvOff')); $('mv').src = m.preview; }).catch(() => show('mvOff'));

  const finished = (o) => {
    keep(PENDING, null); keep(MINE, o.copyOutpoint);
    say(''); show('shop', false); show('again', false); show('done');
    $('doneTitle').textContent = `You have copy ${o.k} of ${o.n}`; $('receipt').href = `/receipt/${o.order}`;
  };
  /** Ask the server until the chain has it. Never says "paid" by itself. */
  const settle = async (id, tries = 20) => {
    for (let i = 0; i < tries; i++) {
      let o = null;
      try { o = await api('order', null, `?id=${id}`); } catch (e) { if (e.code === 'NO_ORDER') { keep(PENDING, null); return say(''); } }
      if (o?.state === 'sold') return finished(o);
      if (o?.state === 'lost') { keep(PENDING, null); return say('That copy went to someone else first. Your payment didn’t go out, so you’ve paid nothing. You can buy another copy.', true); }
      if (o?.state === 'reserved') { keep(PENDING, null); return say(''); }
      say('Your wallet has sent it. Waiting for the network to show it…');
      await wait(Math.min(1500 + i * 500, 6000));
    }
    say('The network hasn’t shown your payment yet. Don’t pay again. Reload this page in a few minutes and it will pick up where it left off.', true);
  };

  $('buy').onclick = async () => {
    if (busy) return;
    busy = true; $('buy').disabled = true; $('buy').textContent = 'Opening your wallet…'; say('');
    let signed = false, order = null;
    try {
      const w = await getWallet();
      const { publicKey, keyID } = await w.getPublicKey({ protocolID: [1, 'bwalletx ordinal receive'], keyID: 'ordinal', counterparty: 'self' });
      // Only bWalletX hands back a keyID here. Another wallet might not keep the copy safe, so stop before any money moves.
      if (!keyID) throw new Plain('This needs bWalletX, so your copy is kept safely. Get it at bwalletx.com/get.');
      const r = await api('reserve', { slug: m.slug, receiveKey: publicKey, licenceSha256: m.licence.sha256, waiver: $('okWaiver').checked });
      order = r.order;
      $('buy').textContent = 'Approve it in bWalletX…';
      say(`Copy ${r.k} is held for you for 10 minutes. The price is ${gbp(r.priceGbp)} (${bsv(r.sats)}) plus a tiny network fee.`);
      const a = r.action;
      a.inputBEEF = un64(a.inputBEEF); a.outputs[0].customInstructions = JSON.stringify({ keyID, name: r.copyName });
      const { signableTransaction: s } = await w.createAction(a);
      if (!s) throw new Plain('Your wallet didn’t hand the payment back to finish. Nothing was paid.');
      let unlock;
      try { unlock = (await api('sign', { order, tx: b64(s.tx) })).unlockingScript; } catch (e) { await w.abortAction?.({ reference: s.reference }).catch(() => {}); throw e; }
      signed = true; keep(PENDING, order); $('buy').textContent = 'Sending…';
      await w.signAction({ reference: s.reference, spends: { 0: { unlockingScript: unlock } } });
      await settle(order);
    } catch (e) {
      if (signed) await settle(order, 6); // it may have gone out all the same: the chain says
      else {
        if (order) await api('cancel', { order }).catch(() => {}); // let the copy go now, not in 10 minutes
        say(e instanceof Plain ? e.message : refused(e) ? 'You said no in bWalletX, so nothing was paid.' : `Your wallet couldn’t do that, so nothing was paid. ${e?.message ?? ''}`.trim(), true);
      }
    }
    busy = false;
    await load().catch(() => {}); draw();
  };

  // ── The full file ──
  const candidates = async (w) => {
    const mine = kept(MINE);
    if (mine) return [mine];
    const { outputs = [] } = (await w.listOutputs?.({ basket: '1sat', includeTags: true, includeCustomInstructions: true, limit: 1000 })) ?? {};
    const name = (o) => { try { return JSON.parse(o.customInstructions).name ?? ''; } catch { return ''; } };
    return outputs.filter((o) => o.tags?.includes(`collection:${m.masterId}`) || name(o).startsWith(`${m.title} #`)).map((o) => o.outpoint.replace('.', '_')).slice(0, 5);
  };
  const getFile = async (btn) => {
    const was = btn.textContent; btn.disabled = true; btn.textContent = 'Checking your copy…'; say('');
    try {
      const w = await getWallet();
      const prove = w.proveCollectible?.bind(w) ?? window.CWI?.proveCollectible?.bind(window.CWI);
      if (!prove) throw new Plain('To download, open this page in the bWalletX app, or in Chrome with the bWalletX extension.');
      let list = await candidates(w), err = new Plain(`We couldn’t find a copy of ${m.title} in this wallet.`);
      for (let i = 0; i < list.length; i++) {
        try {
          const { challenge } = await api('challenge', { slug: m.slug });
          const p = await prove({ outpoint: list[i], challenge });
          const f = await api('file', { slug: m.slug, outpoint: list[i], challenge, publicKey: p.publicKey, signature: p.signature });
          const l = document.createElement('a'); l.href = f.url; l.download = f.name; l.rel = 'noreferrer'; document.body.append(l); l.click(); l.remove();
          return say(`Downloading ${f.name} (${size(f.bytes)}). If it doesn’t start, press Download again: each link lasts a minute.`);
        } catch (e) {
          err = e;
          // The copy we remembered has been sent on, or came from another account: look in this wallet instead.
          if ((e.code === 'NOT_HELD' || e.code === 'MOVED') && kept(MINE)) { keep(MINE, null); list = [...list, ...(await candidates(w))]; }
          else if (!['NOT_HELD', 'MOVED', 'NOT_A_COPY'].includes(e.code)) break;
        }
      }
      throw err;
    } catch (e) {
      say(e instanceof Plain ? e.message : e?.code === 'NOT_ON_CHAIN' ? 'Your copy isn’t on the chain yet. Try again in a minute.' : e?.code === 'NOT_HELD' ? 'This wallet doesn’t hold that copy.' : e?.code === 'LISTED' ? 'Your copy is up for sale. Take it off sale first.' : refused(e) ? 'You said no in bWalletX, so nothing was downloaded.' : `Your wallet couldn’t prove your copy. ${e?.message ?? ''}`.trim(), true);
    } finally { btn.disabled = false; btn.textContent = was; }
  };
  $('get').onclick = () => getFile($('get')); $('own').onclick = () => getFile($('own'));
  if (kept(PENDING)) await settle(kept(PENDING), 6);
}

async function receiptPage() {
  let o;
  try { o = await api('order', null, `?id=${encodeURIComponent(last)}`); } catch (e) { show('loading', false); show('gone'); $('goneWhy').textContent = e.message; return; }
  show('loading', false);
  if (o.state !== 'sold') { show('gone'); $('goneWhy').textContent = o.state === 'signed' ? 'The network hasn’t shown this payment yet. Reload in a minute.' : 'This order was never paid.'; return; }
  document.title = `Receipt · ${o.title} · bModelX`;
  $('rTitle').textContent = `${o.title}, copy ${o.k} of ${o.n}`;
  facts($('rFacts'), [
    ['Paid', `${gbp(o.priceGbp)} (about ${usd(o.priceUsd)})`], ['In BSV', bsv(o.sats)],
    ['Date', new Date(o.soldAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/London' }) + ' UK time'],
    ['Seller', `${o.seller.name}, a business. ${o.seller.company}. ${o.seller.address}.`], ['File', `${o.file.name}, ${o.file.type}, ${size(o.file.bytes)}`],
    ['Payment', o.txid, true], ['File print', o.file.sha256, true], ['Licence', o.licence.name], ['Licence print', o.licence.sha256, true], ['Order', o.order, true],
  ]);
  $('rWaiver').textContent = o.waiver; mail(o.seller); $('rBack').href = `/m/${o.slug}`; $('rPrint').onclick = () => print();
  show('rec');
}
(page === 'receipt' ? receiptPage : modelPage)();
