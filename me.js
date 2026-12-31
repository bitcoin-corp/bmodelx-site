/* Signed-in view: when bWalletX connects, show the person's own panel (Studio, jobs, their models).
   Nothing is sent anywhere except the public name lookup bwx-connect.js already uses. */
(() => {
  const box = document.getElementById('me'); if (!box) return;
  const who = document.getElementById('mewho');
  let k = null;
  const name = async (key) => {
    try {
      const r = await fetch(`https://pay.bwallet.space/api/paymail/lookup?key=${encodeURIComponent(key)}`);
      const j = r.ok ? await r.json() : null;
      if (j && typeof j.paymail === 'string' && key === k) who.textContent = j.paymail.split('@')[0];
    } catch {}
  };
  document.addEventListener('bwalletx:connected', (e) => {
    k = (e.detail && e.detail.identityKey) || null;
    who.textContent = k ? k.slice(0, 6) + '…' + k.slice(-4) : 'you';
    box.hidden = false; document.body.classList.add('signed-in');
    if (k) name(k);
  });
  document.addEventListener('bwalletx:disconnected', () => { k = null; box.hidden = true; document.body.classList.remove('signed-in'); });
})();
