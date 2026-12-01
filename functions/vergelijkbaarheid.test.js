import { test } from "node:test";
import assert from "node:assert/strict";
import { vraagsetSleutel, bouwVergelijkbaarheid, handleVergelijkbaarheid } from "./vergelijkbaarheid.js";
import {
  MEETSTANDAARD_ENERGIEARMOEDE_0_14,
  MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2,
  MEETSTANDAARD_WIJKBEDRIJVEN_0_3,
  STANDAARDEN,
} from "./meetstandaard.js";
import { fakeResponse } from "./versionedResource.test.js";

const stelling = (tekst, extra = {}) => ({
  stelling: tekst,
  stellingRechts: null,
  negatiefGeformuleerd: false,
  gebruikteSchaal: "1-5",
  ...extra,
});

const effect = (stellingen) => ({ id: "EFF-01", slug: "x", uid: "s:x", effect: "X", stellingen });

const effectUit = (doc, slug) => doc.effecten.find((e) => e.slug === slug);

// --- vraagsetSleutel: afgeleid uit het instrument (ADR-003) ---

test("dezelfde stellingen in een andere volgorde en met een anders geschreven schaal geven dezelfde sleutel", () => {
  const a = effect([stelling("Ik voel me gezond"), stelling("Ik heb vaak pijn", { negatiefGeformuleerd: true })]);
  const b = effect([
    stelling("Ik heb vaak pijn", { negatiefGeformuleerd: true, gebruikteSchaal: "5-punt Likert (1-5)" }),
    stelling("Ik voel me gezond", { gebruikteSchaal: "5-punts Likert (1 = helemaal mee oneens, 5 = helemaal mee eens)" }),
  ]);
  assert.equal(vraagsetSleutel(a), vraagsetSleutel(b));
  assert.match(vraagsetSleutel(a), /^vs1:[0-9a-f]{16}$/);
});

test("spaties aan de rand en dubbele spaties maken geen ander instrument", () => {
  assert.equal(
    vraagsetSleutel(effect([stelling("Ik voel me gezond")])),
    vraagsetSleutel(effect([stelling("  Ik voel me  gezond ")]))
  );
});

test("één ander woord geeft een andere sleutel", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("Ik kan mij niet goed concentreren")])),
    vraagsetSleutel(effect([stelling("Ik kan mijn aandacht er niet goed bij houden")]))
  );
});

test("een andere hoofdletter is een andere tekst, want de invuller leest wat er staat", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("Ik voel me gezond")])),
    vraagsetSleutel(effect([stelling("ik voel me gezond")]))
  );
});

test("dezelfde tekst met een andere polariteit is een ander instrument", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("Ik heb vaak stress")])),
    vraagsetSleutel(effect([stelling("Ik heb vaak stress", { negatiefGeformuleerd: true })]))
  );
});

test("een tegenpolenpaar is een ander instrument dan een stelling met dezelfde linkertekst", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("Komt te laat")])),
    vraagsetSleutel(effect([stelling("Komt te laat", { stellingRechts: "Komt op tijd" })]))
  );
});

test("een andere schaalbreedte is een ander instrument", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("Ik voel me gezond")])),
    vraagsetSleutel(effect([stelling("Ik voel me gezond", { gebruikteSchaal: "1-7" })]))
  );
});

test("een stelling extra geeft een andere sleutel", () => {
  assert.notEqual(
    vraagsetSleutel(effect([stelling("A"), stelling("B")])),
    vraagsetSleutel(effect([stelling("A"), stelling("B"), stelling("C")]))
  );
});

test("een effect zonder stellingen heeft geen sleutel", () => {
  assert.equal(vraagsetSleutel(effect([])), null);
  assert.equal(vraagsetSleutel({ id: "EFF-18", slug: "participatieladder" }), null);
});

// Nooit een getal verzinnen: een schaal waaruit geen bereik te lezen is, maakt het effect onvergelijkbaar.
test("een schaal zonder leesbaar bereik maakt het effect onvergelijkbaar in plaats van te raden", () => {
  assert.equal(vraagsetSleutel(effect([stelling("A", { gebruikteSchaal: "Likert" })])), null);
  assert.equal(vraagsetSleutel(effect([stelling("A", { gebruikteSchaal: null })])), null);
});

// --- Tegen de gepubliceerde documenten (met de hand nagelopen 2026-12-01) ---

test("energiearmoede 0.14 en arbeidsparticipatie 1.2 meten mentale gezondheid met hetzelfde instrument", () => {
  assert.equal(
    vraagsetSleutel(effectUit(MEETSTANDAARD_ENERGIEARMOEDE_0_14, "mentale-gezondheid")),
    vraagsetSleutel(effectUit(MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2, "mentale-gezondheid"))
  );
});

// De werkmap noemt dit 'cross-sector benchmarkbaar: ja', maar 2 van de 5 stellingen zijn anders.
test("wijkbedrijven 0.3 meet mentale gezondheid met een ander instrument dan arbeidsparticipatie 1.2", () => {
  assert.notEqual(
    vraagsetSleutel(effectUit(MEETSTANDAARD_WIJKBEDRIJVEN_0_3, "mentale-gezondheid")),
    vraagsetSleutel(effectUit(MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2, "mentale-gezondheid"))
  );
});

test("fysieke gezondheid deelt maar 2 van de 5 stellingen en is dus niet vergelijkbaar", () => {
  assert.notEqual(
    vraagsetSleutel(effectUit(MEETSTANDAARD_ENERGIEARMOEDE_0_14, "fysieke-gezondheid")),
    vraagsetSleutel(effectUit(MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2, "fysieke-gezondheid"))
  );
});

// --- bouwVergelijkbaarheid ---

const doc = (sector, version, effecten, kind) => ({ meta: { sector, version, ...(kind ? { kind } : {}) }, effecten });

test("een sleutel die in twee sectoren voorkomt wordt één gedeelde groep, met elke versie erin", () => {
  const gezond = [stelling("Ik voel me gezond")];
  const uitkomst = bouwVergelijkbaarheid([
    doc("a", "1.0", [{ ...effect(gezond), slug: "gezond", uid: "a:gezond" }]),
    doc("a", "1.1", [{ ...effect(gezond), slug: "gezond", uid: "a:gezond" }]),
    doc("b", "0.1", [{ ...effect(gezond), slug: "gezondheid", uid: "b:gezondheid" }]),
    doc("c", "0.1", [{ ...effect([stelling("Iets anders")]), slug: "anders", uid: "c:anders" }]),
  ]);

  assert.equal(uitkomst.gedeeld.length, 1);
  const [groep] = uitkomst.gedeeld;
  assert.deepEqual(groep.sectoren, ["a", "b"]);
  assert.deepEqual(
    groep.effecten.map((e) => `${e.sector}@${e.versie}:${e.slug}`),
    ["a@1.0:gezond", "a@1.1:gezond", "b@0.1:gezondheid"]
  );
  assert.equal(groep.aantalStellingen, 1);
});

test("een sleutel die alleen binnen één sector over versies terugkomt is niet gedeeld", () => {
  const s = [stelling("A")];
  const uitkomst = bouwVergelijkbaarheid([doc("a", "1.0", [effect(s)]), doc("a", "1.1", [effect(s)])]);
  assert.deepEqual(uitkomst.gedeeld, []);
});

test("elk effect staat in de lijst, ook zonder sleutel, zodat zichtbaar is wat niet meedoet", () => {
  const uitkomst = bouwVergelijkbaarheid([doc("a", "1.0", [effect([stelling("A")]), { ...effect([]), slug: "ladder", uid: "a:ladder" }])]);
  assert.equal(uitkomst.effecten.length, 2);
  assert.equal(uitkomst.effecten.find((e) => e.slug === "ladder").sleutel, null);
});

test("een interventiebibliotheek doet niet mee, want die heeft geen stellingen maar interventies", () => {
  const uitkomst = bouwVergelijkbaarheid([doc("m", "0.9", [effect([stelling("A")])], "interventiebibliotheek")]);
  assert.deepEqual(uitkomst.effecten, []);
});

// --- handleVergelijkbaarheid: leest wat de API werkelijk serveert ---

const fakeFirestore = (perCollectie) => ({
  collection: (naam) => ({
    get: async () => ({
      docs: Object.entries(perCollectie[naam] || {}).map(([id, data]) => ({ id, data: () => data })),
    }),
  }),
});

test("de route leest alle gepubliceerde versies van elke standaard uit Firestore", async () => {
  const gezond = [stelling("Ik voel me gezond")];
  const firestore = fakeFirestore({
    [STANDAARDEN.energiearmoede.collection]: { "0.14": doc("energiearmoede", "0.14", [{ ...effect(gezond), slug: "g", uid: "energiearmoede:g" }]) },
    [STANDAARDEN.wijkbedrijven.collection]: { "0.3": doc("wijkbedrijven", "0.3", [{ ...effect(gezond), slug: "g", uid: "wijkbedrijven:g" }]) },
  });
  const response = fakeResponse();
  await handleVergelijkbaarheid(firestore, { path: "/api/v1/meetstandaard/vergelijkbaarheid", headers: {} }, response, STANDAARDEN);

  assert.equal(response.statusCode, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.meta.algoritme, "vs1");
  assert.deepEqual(body.gedeeld.map((g) => g.sectoren), [["energiearmoede", "wijkbedrijven"]]);
  assert.match(response.headers["Cache-Control"], /max-age=300\b/, "een nieuwe versie kan de groepen veranderen, dus geen jaar cachen");
});
