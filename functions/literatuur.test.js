import { test } from "node:test";
import assert from "node:assert/strict";
import { REGISTERS, handleLiteratuur } from "./literatuur.js";
import { fakeFirestore, fakeResponse } from "./versionedResource.test.js";

// --- Integriteit van elk gepubliceerd register (A1, A2) ---

const OPENBAARHEDEN = ["openbaar", "alleen-verwijzing", "niet-openbaar"];

for (const { sector, documenten } of Object.values(REGISTERS)) {
  for (const doc of documenten) {
    const naam = `${sector} ${doc.meta.version}`;

    test(`${naam}: meta noemt sector, versie en de tellers kloppen met de inhoud`, () => {
      assert.equal(doc.meta.sector, sector);
      assert.ok(doc.meta.gegenereerdOp);
      const t = doc.meta.tellers;
      assert.equal(t.totaal, doc.literatuur.length);
      assert.equal(t.openbaar + t.alleenVerwijzing + t.nietOpenbaar, t.totaal);
      assert.equal(t.openbaar, doc.literatuur.filter((b) => b.openbaarheid === "openbaar").length);
    });

    test(`${naam}: A1 — elke bron heeft een geldige openbaarheid met een reden`, () => {
      for (const b of doc.literatuur) {
        assert.ok(OPENBAARHEDEN.includes(b.openbaarheid), `${b.id}: ${b.openbaarheid}`);
        assert.ok(b.openbaarheidBron && b.openbaarheidBron.waarom, `${b.id} heeft geen reden`);
        if (b.openbaarheidBron.waarom !== "niet vastgelegd") {
          assert.ok(b.openbaarheidBron.door && b.openbaarheidBron.op, `${b.id}: vastgelegd zonder wie en wanneer`);
        }
      }
    });

    test(`${naam}: A2 — alleen een bevestigd openbare bron heeft kernpunten`, () => {
      for (const b of doc.literatuur) {
        if (b.openbaarheid === "openbaar") {
          assert.notEqual(b.openbaarheidBron.waarom, "niet vastgelegd", `${b.id} is openbaar zonder bevestiging`);
        } else {
          assert.equal(b.kernpunten, undefined, `${b.id} (${b.openbaarheid}) mag geen kernpunten hebben`);
        }
      }
    });

    test(`${naam}: geen lokale paden, unieke id's, bewijsniveau 1–4 of null, effecten als uid`, () => {
      assert.doesNotMatch(JSON.stringify(doc), /raw\/|Lokaal/);
      const ids = doc.literatuur.map((b) => b.id);
      assert.equal(new Set(ids).size, ids.length);
      for (const b of doc.literatuur) {
        assert.ok(b.bewijsniveau === null || [1, 2, 3, 4].includes(b.bewijsniveau), `${b.id}: ${b.bewijsniveau}`);
        for (const e of b.effecten) assert.match(e, new RegExp(`^${sector}:[a-z0-9-]+$`));
      }
    });
  }
}

// --- Routes (A3) ---

const COLLECTION = REGISTERS.arbeidsparticipatie.collection;
const docs = { "0.1": { meta: { version: "0.1" }, literatuur: [] } };
const get = async (path) => {
  const response = fakeResponse();
  await handleLiteratuur(fakeFirestore(docs, COLLECTION), { path, headers: {} }, response);
  return response;
};

test("GET /literatuur geeft de sectoren met een register", async () => {
  const res = await get("/api/v1/literatuur");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body).sectoren.map((s) => s.sector), Object.keys(REGISTERS));
});

test("GET /literatuur/{sector}/{versie} pint een versie, onveranderlijk gecachet (A3)", async () => {
  const res = await get("/api/v1/literatuur/arbeidsparticipatie/0.1");
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).meta.version, "0.1");
  assert.equal(res.headers["Cache-Control"], "public, max-age=31536000");
});

test("GET /literatuur/{sector}/versions en een onbekende sector", async () => {
  const v = await get("/api/v1/literatuur/arbeidsparticipatie/versions");
  assert.deepEqual(JSON.parse(v.body).versions, ["0.1"]);
  const onbekend = await get("/api/v1/literatuur/bestaatniet");
  assert.equal(onbekend.statusCode, 404);
});
