import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_3 as doc,
  MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2 as vorige,
} from "./meetstandaard.js";

// Arbeidsparticipatie 1.3 differs from 1.2 only in text: nine onderbouwingen of
// uitvoeringskosten bijstand (EFF-09, 15, 17) no longer mention the old €2.900 of
// the outputmeting (audit A-25 solved), and the auditlijst was cleaned up after
// the API releases (kennisbank 7aa9422). No amount, effect or stelling changes,
// so a consumer needs no question migration and no recalculation.

const vragen = (d) => d.effecten.map((e) => e.stellingen.map((s) => [s.nummer, s.stelling, s.negatiefGeformuleerd]));
const bedragen = (d) =>
  d.effecten.map((e) =>
    e.monetarisering.niveaus.map((n) => [n.totaleWaardeIndicatief, n.waarvanReeel, n.waarvanOverdracht, n.proxies.map((p) => p.bedrag)]),
  );
const zonderOnderbouwing = (d) =>
  d.effecten.map((e) => ({
    ...e,
    monetarisering: { ...e.monetarisering, niveaus: e.monetarisering.niveaus.map((n) => ({ ...n, proxies: n.proxies.map(({ onderbouwing, ...p }) => p) })) },
  }));

test("1.3: meta pins version and sector", () => {
  assert.equal(doc.meta.version, "1.3");
  assert.equal(doc.meta.sector, "arbeidsparticipatie");
  assert.equal(doc.meta.releasedAt, "2026-11-30");
  assert.match(doc.meta.toelichting, /^Versie 1\.3 /);
});

test("1.3: same effecten, ids, uids, stellingen and amounts as 1.2", () => {
  assert.deepEqual(doc.effecten.map((e) => e.uid), vorige.effecten.map((e) => e.uid));
  assert.deepEqual(vragen(doc), vragen(vorige));
  assert.deepEqual(bedragen(doc), bedragen(vorige));
});

test("1.3: besides onderbouwing text, only the auditlijst changes", () => {
  assert.deepEqual(zonderOnderbouwing(doc), zonderOnderbouwing(vorige));
  for (const deel of ["bronnen", "parameters", "aggregatie", "rekenregels", "controle"]) {
    assert.deepEqual(doc[deel], vorige[deel], deel);
  }
  assert.notDeepEqual(doc.audit, vorige.audit);
});

test("1.3: no onderbouwing still calls A-25 open or mentions the old €2.900", () => {
  for (const effect of doc.effecten) {
    for (const niveau of effect.monetarisering.niveaus) {
      for (const p of niveau.proxies) {
        assert.doesNotMatch(p.onderbouwing ?? "", /A-25 staat open|€2\.900/, `${effect.id} ${niveau.niveau} "${p.proxy}"`);
      }
    }
  }
});

test("1.3: auditlijst carries the cleanup of 2026-11-30, with the duplicate B-11 renamed to B-16", () => {
  const regel = (id) => doc.audit.find((r) => r.itemId === id);
  assert.equal(regel("B-10").status, "opgelost 2026-11-30");
  assert.equal(regel("B-16").status, "deels opgelost");
  assert.equal(doc.audit.filter((r) => r.itemId === "B-11").length, 1);
  assert.equal(doc.audit.length, vorige.audit.length);
});
