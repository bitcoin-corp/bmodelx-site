# bModelX.com

**Licence: [Open BSV License version 4](LICENSE)**, © The Bitcoin Corporation Ltd.

The website for **bModelX**, bmodelx.com: your 3D models, on Bitcoin. Part of the bWalletX family, by The Bitcoin Corporation Ltd (company no. 16735102).

This is **stage 1** of the CEO ruling of 3 Dec 2026 (`bitcoin-corp/legal/RULING-2026-12-03-BMODELX-OPEN-MARKET.md`): private only. A creator opens their own model in the browser, views it (and in AR on a phone), and mints it in their own bWalletX. There are no public listings, no gallery of other people's models, no selling and no server upload. Stages 2 (public listings) and 3 (sales) have their own gates in the ruling and are shown as Coming.

Not deployed yet: RB gives the ship word. When he does, it deploys from `main` on Vercel (scope b0ase), replacing the holding page from `b0ase/bx-holding`. Add `bmodelx.com` to the wallet's theme allowlist (`themeSites.ts` and `site/lib/themeSites.js`) so bWalletX wears `/.well-known/bwalletx-theme.json`.

## Files

- `index.html`: the page (hand-written, no build step).
- `viewer.js`: the local viewer. Opens the file with `URL.createObjectURL` in Google's `<model-viewer>` 4.0.0 (our own copy in `vendor/`, with an SRI hash, loaded when the Try section comes near). Accepts .glb, self-contained .gltf and .usdz up to 50 MB, checks the file's first bytes, and refuses anything else with a plain message. USDZ only opens in AR Quick Look on iPhone/iPad; elsewhere the page says so. AR modes are WebXR and Quick Look (Scene Viewer can't open a local file).
- `vendor/`: other people's code, copied unchanged with its licence so no CDN can change what the page runs. `model-viewer/` is `dist/model-viewer.min.js` from npm `@google/model-viewer@4.0.0` (sha256 `774edda21e1be2a0934e460ca5943af1fe3f88da130a9f98bd6a9d611576cacf`). `draco-1.5.6/` is the decoder it needs for Draco-compressed models, the same files as in `examples/jsm/libs/draco/` of npm `three@0.163.0`. KTX2 textures aren't supported (their decoder needs `eval`, which the CSP refuses): those models show untextured. To update model-viewer, copy the new file in under its version number, change `MV_SRC` and `MV_SRI` in `viewer.js`, and check which Draco version it names.
- `bwx-connect.js` + connect.bwalletx.com's `connect.js`: the optional Connect bWalletX button (copied from bsearchx-site). Not needed to view or mint.
- `example-gem.glb` and `gem.svg`: our own low-poly gold gem (the "Try our example" model and the hero drawing), both made by `node media-src/gem.mjs`.
- `og-bmodelx-v1.png`: the share card; its source is `media-src/og-bmodelx.html` (render at 1200x630). Change the file name (v2, v3...) when the card changes.
- `vercel.json`: CSP (scripts only from this site and connect.bwalletx.com, which is ours; blob: for local files), security headers, the theme file's CORS header, www → apex.
- `.well-known/bwalletx-theme.json`, `robots.txt`, `sitemap.xml`, `llms.txt`.

## Rules for the copy

- Status is honest: a thing is Live only when someone can use it today. Every Coming item stays visible.
- Words follow the ruling §6. "Sell your 3D models" appears only as a Coming item. Never: invest, value, worth, floor, rare, trading, exchange, or anything suggesting profit from resale.
- Keep the "Only mint what's yours" note (ruling §3): no ripped game/film/app assets, no real brands' logos, product designs or characters without the rights.
- No Scam City mention.
