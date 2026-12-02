/**
 * Gelijke kansen 1.1 = 1.0 with two corrections, nothing else.
 *
 * 1.0 is a snapshot of the shared `effects` collection (exportEffectenStandaard.js),
 * and the workbook in the kennisbank has moved on since (overlapregel 2026-10-13),
 * so neither source reproduces "1.0 minus its defects". This script does: it reads
 * the published 1.0 and applies an explicit list of corrections, needed before the
 * app pins the sector, because there a uid becomes a permanent key.
 *
 * - EFF-04 'sochale' -> 'sociale' in name, slug and uid.
 * - Leading/trailing spaces removed from every text in the effecten.
 * - Every niveau gets `score` next to `niveau`. Consumers read `score` (every
 *   workbook-built document has it); exportEffectenStandaard.js took `niveau` from
 *   the source's `score`, so this restores a field, it invents nothing.
 *
 * effectId stays: the app migrates its organisations from that id to the uid.
 *
 *   node gelijkeKansen11.js   # writes data/meetstandaard-gelijke-kansen-1.1.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const TYPFOUT = "sochale";
const HERSTELD = "sociale";

const trimAlles = (o) =>
  typeof o === "string"
    ? o.trim()
    : Array.isArray(o)
      ? o.map(trimAlles)
      : o && typeof o === "object"
        ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, trimAlles(v)]))
        : o;

const herstelTypfout = (effect) => {
  const vervang = (t) => (typeof t === "string" ? t.split(TYPFOUT).join(HERSTELD) : t);
  return { ...effect, effect: vervang(effect.effect), slug: vervang(effect.slug), uid: vervang(effect.uid) };
};

const metScore = (effect) => ({
  ...effect,
  monetarisering: {
    ...effect.monetarisering,
    niveaus: effect.monetarisering.niveaus.map(({ niveau, ...rest }) => {
      if (!Number.isInteger(niveau)) throw new Error(`${effect.id}: niveau ${niveau} is geen geheel getal`);
      return { niveau, score: niveau, ...rest };
    }),
  },
});

/**
 * @param {object} vorige - The published 1.0 document (not mutated)
 * @param {{ version: string, releasedAt: string }} meta
 * @returns {object} The 1.1 document
 */
export const corrigeerGelijkeKansen = (vorige, { version, releasedAt }) => {
  const effecten = trimAlles(vorige.effecten).map(herstelTypfout).map(metScore);
  const overgebleven = JSON.stringify(effecten).includes(TYPFOUT);
  if (overgebleven) throw new Error(`'${TYPFOUT}' staat nog ergens anders dan in naam, slug of uid`);
  return {
    ...vorige,
    meta: {
      ...vorige.meta,
      version,
      releasedAt,
      source: `meetstandaard-gelijke-kansen-${vorige.meta.version}.json met correcties`,
      generatedBy: "functions/gelijkeKansen11.js",
      toelichting:
        `Versie ${version} is ${vorige.meta.version} met drie correcties: een typfout in EFF-04, nu 'sociale verbondenheid' (naam, slug en uid), ` +
        `spaties aan het begin of eind van tien stellingen weg, en elk niveau draagt naast 'niveau' ook 'score' (dezelfde waarde). Effecten, effectIds, stellingen, polariteit en bedragen ` +
        `zijn verder gelijk. ${vorige.meta.toelichting}`,
    },
    effecten,
  };
};

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const vorige = JSON.parse(readFileSync(path.join(dir, "data/meetstandaard-gelijke-kansen-1.0.json"), "utf8"));
  const doc = corrigeerGelijkeKansen(vorige, { version: "1.1", releasedAt: "2026-12-02" });
  writeFileSync(path.join(dir, "data/meetstandaard-gelijke-kansen-1.1.json"), JSON.stringify(doc, null, 2) + "\n");
  console.log("Geschreven: data/meetstandaard-gelijke-kansen-1.1.json");
}
