import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEETSTANDAARD_GELIJKE_KANSEN_1_1 as doc,
  MEETSTANDAARD_GELIJKE_KANSEN_1_0 as vorige,
} from "./meetstandaard.js";
import { corrigeerGelijkeKansen } from "./gelijkeKansen11.js";

// Gelijke kansen 1.1 is 1.0 with two corrections and nothing else, made before the
// app pins the sector (uids become permanent keys there): the typo 'sochale' in
// EFF-04, and leading/trailing spaces in ten stellingen. effectId (the old id in
// the shared `effects` collection) must stay, because the app migrates its
// organisations from that id to the uid.

const alleTeksten = (o, pad = "") =>
  typeof o === "string"
    ? [[pad, o]]
    : o && typeof o === "object"
      ? Object.entries(o).flatMap(([k, v]) => alleTeksten(v, `${pad}.${k}`))
      : [];

test("1.1: meta pins version and sector", () => {
  assert.equal(doc.meta.version, "1.1");
  assert.equal(doc.meta.sector, "gelijke-kansen");
  assert.equal(doc.meta.releasedAt, "2026-12-02");
  assert.match(doc.meta.toelichting, /^Versie 1\.1 /);
});

test("1.1: 'sochale' is gone, EFF-04 is 'sociale verbondenheid' in naam, slug en uid", () => {
  assert.ok(!JSON.stringify(doc).includes("sochale"));
  const eff = doc.effecten.find((e) => e.id === "EFF-04");
  assert.equal(eff.effect, "Sociale contacten, sociale cohesie, sociale verbondenheid");
  assert.equal(eff.slug, "sociale-contacten-sociale-cohesie-sociale-verbondenheid");
  assert.equal(eff.uid, "gelijke-kansen:sociale-contacten-sociale-cohesie-sociale-verbondenheid");
});

test("1.1: geen tekst begint of eindigt met een spatie", () => {
  const fout = alleTeksten(doc.effecten).filter(([, t]) => t !== t.trim());
  assert.deepEqual(fout, []);
  // Ten in 1.0, so the check above is not vacuous.
  assert.equal(alleTeksten(vorige.effecten).filter(([, t]) => t !== t.trim()).length, 10);
});

test("1.1: effecten, ids, effectIds, volgorde, polariteit en bedragen gelijk aan 1.0", () => {
  assert.deepEqual(doc.effecten.map((e) => [e.id, e.effectId]), vorige.effecten.map((e) => [e.id, e.effectId]));
  const uids = (d) => d.effecten.map((e) => e.uid);
  assert.deepEqual(
    uids(doc).filter((u) => !u.includes("verbondenheid")),
    uids(vorige).filter((u) => !u.includes("verbondenheid")),
  );
  const vragen = (d) => d.effecten.map((e) => e.stellingen.map((s) => [s.nummer, s.stelling.trim(), s.richting, s.bronId]));
  assert.deepEqual(vragen(doc), vragen(vorige));
  const zonderScore = (m) => ({ ...m, niveaus: m.niveaus.map(({ score, ...n }) => n) });
  assert.deepEqual(doc.effecten.map((e) => zonderScore(e.monetarisering)), vorige.effecten.map((e) => e.monetarisering));
  assert.deepEqual(doc.controle, vorige.controle);
});

// Consumers read `score` (every workbook-built document has it); the 1.0 snapshot
// only had `niveau`, which exportEffectenStandaard.js took from the source's
// `score`. Without it, Fysieke gezondheid and Gezonde leefstijl price at €0.
test("1.1: elk niveau met een bedrag draagt score, gelijk aan het niveau", () => {
  const niveaus = doc.effecten.flatMap((e) => e.monetarisering.niveaus.map((n) => [e.id, n]));
  assert.equal(niveaus.length, 10);
  for (const [id, n] of niveaus) assert.equal(n.score, n.niveau, `${id} niveau ${n.niveau}`);
  const eff01 = doc.effecten.find((e) => e.id === "EFF-01").monetarisering.niveaus;
  assert.deepEqual(eff01.map((n) => [n.score, n.totaleWaardeIndicatief]), [[1, -17500], [2, -8500], [3, -3000], [4, 0], [5, 2000]]);
});

test("corrigeerGelijkeKansen: verandert alleen wat 1.1 belooft", () => {
  const uit = corrigeerGelijkeKansen(vorige, { version: "1.1", releasedAt: "2026-12-02" });
  assert.deepEqual(uit, doc);
  // The input stays untouched: 1.0 is a published document.
  assert.ok(JSON.stringify(vorige).includes("sochale"));
});
