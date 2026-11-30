/**
 * Publiceer de literatuurregisters (data/literatuur-<sector>-<versie>.json) naar Firestore, zodat de
 * `literatuur` Cloud Function ze kan serveren. Zelfde regel als seedMeetstandaard.js: een bestaande versie
 * wordt OVERGESLAGEN tenzij --force — een gepubliceerde versie is onveranderlijk, een correctie is een
 * nieuwe versie (docs/pitfalls.md#versioning-reseeding-strands-cached-clients).
 *
 * Run:  node seedLiteratuur.js
 *       node seedLiteratuur.js --sector arbeidsparticipatie
 */

import admin from "firebase-admin";
import serviceAccount from "./serviceAcountSecretKey.json" with { type: "json" };
import { REGISTERS } from "./literatuur.js";

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const firestore = admin.firestore();

const sectorFlag = process.argv.indexOf("--sector");
const onlySector = sectorFlag === -1 ? null : process.argv[sectorFlag + 1];
const force = process.argv.includes("--force");

let geschreven = 0;
let overgeslagen = 0;
for (const { sector, collection, documenten } of Object.values(REGISTERS)) {
  if (onlySector && onlySector !== sector) continue;
  for (const document of documenten) {
    const { version } = document.meta;
    const ref = firestore.collection(collection).doc(version);
    const bestaand = await ref.get();
    if (bestaand.exists && !force) {
      const gelijk = JSON.stringify(bestaand.data()) === JSON.stringify(document);
      console.log(`Skipped ${collection}/${version} — bestaat al${gelijk ? ", identiek" : " en WIJKT AF; --force zou dit overschrijven"}`);
      overgeslagen += 1;
      continue;
    }
    await ref.set(document);
    geschreven += 1;
    console.log(`Wrote ${collection}/${version} — ${document.literatuur.length} bronnen, ${document.meta.tellers.openbaar} openbaar`);
  }
}
console.log(`Klaar: ${geschreven} geschreven, ${overgeslagen} overgeslagen.`);
process.exit(0);
