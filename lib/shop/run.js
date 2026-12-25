/**
 * Make a run: one master, then every copy, locked to the shop's key. NOT wired to any page or command: it runs only when
 * the owner says go for a drop. `wallet` is a BRC-100 wallet that pays the fees.
 *
 * The signing key is made here, used for this one run and thrown away. Nobody, us included, can add a copy later.
 */
import { PrivateKey, Transaction } from '@bsv/sdk';
import { copyScript, masterScript, sha256Hex } from './copies.js';
import { withHashes } from './png.js';

export async function mintRun({ wallet, model, licenceSha256, licenceUrl, picture, shopAddress }) {
  const key = PrivateKey.fromRandom();
  const hashes = { fileSha256: model.file.sha256, licenceSha256 }, art = withHashes(picture, hashes), n = model.copies;
  const send = async (scripts, description) => {
    const r = await wallet.createAction({
      description, options: { randomizeOutputs: false },
      outputs: scripts.map((s, i) => ({ lockingScript: s.toHex(), satoshis: 1, outputDescription: `${description} ${i + 1}`.slice(0, 50) })),
    });
    const tx = Transaction.fromAtomicBEEF(r.tx), txid = tx.id('hex');
    // What went out must be what we wrote, in the order we wrote it.
    if (txid !== r.txid || scripts.some((s, i) => tx.outputs[i]?.lockingScript.toHex() !== s.toHex() || tx.outputs[i].satoshis !== 1)) throw new Error(`The wallet changed the ${description}`);
    return txid;
  };
  const master = masterScript({ title: model.title, description: model.blurb, copies: n, signer: key.toPublicKey().toAddress(), picture: art, address: shopAddress, licenceUrl, ...hashes });
  const masterId = `${await send([master], 'master')}_0`;
  const scripts = Array.from({ length: n }, (_, i) => copyScript({ title: model.title, masterId, k: i + 1, n, picture: art, address: shopAddress, key }));
  const copies = [];
  for (let i = 0; i < n; i += 100) {
    const part = scripts.slice(i, i + 100), txid = await send(part, 'copies');
    part.forEach((s, j) => copies.push({ outpoint: `${txid}_${j}`, script: s.toHex() }));
  }
  return { masterId, masterScript: master.toHex(), copies, pictureSha256: sha256Hex(art) };
}
