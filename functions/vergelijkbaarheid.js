import crypto from "crypto";
import { sendCached } from "./versionedResource.js";

// Vergelijkbaarheid over sectoren heen, afgeleid uit het instrument (ADR-003).
//
// Twee effecten zijn alleen vergelijkbaar als hun vragensets exact gelijk zijn. De kolom
// `crossSectorBenchmarkbaar` in de werkmappen is een bewering en zat er al vaker naast
// (wijkbedrijven 0.3 noemt mentale gezondheid vergelijkbaar, terwijl 2 van de 5 stellingen anders
// zijn). Daarom rekenen we het uit: per effect een vingerafdruk van wat de invuller ziet en hoe het
// gescoord wordt. Herschrijf één stelling en het effect valt vanzelf uit zijn groep.
//
// De sleutel staat NIET in de gepubliceerde documenten: een versie is onveranderlijk (ADR-001).
// Hij komt uit een eigen route, die elke keer de gepubliceerde versies uit Firestore leest.
//
// Wat in de vingerafdruk zit, per stelling (de volgorde telt niet; een effectscore is een gemiddelde):
// - de tekst zoals de invuller hem leest (alleen witruimte rechtgezet, hoofdletters tellen wel);
// - de rechterpool, bij een tegenpolenpaar;
// - `negatiefGeformuleerd`, want dat bepaalt het spiegelen. `richting` is vrije tekst en telt niet;
// - het bereik van de schaal ("1-5"). De beschrijving verschilt per werkmap, het bereik niet.
//
// Het voorvoegsel `vs1` is de versie van deze regel. Verandert de normalisatie, dan wordt het `vs2`,
// zodat een opgeslagen sleutel nooit stil iets anders gaat betekenen.
const ALGORITME = "vs1";

const normaliseer = (tekst) => String(tekst).normalize("NFC").replace(/\s+/g, " ").trim();

// Het bereik uit een vrij geschreven schaal: "1-5", "5-punt Likert (1-5)" en
// "5-punts Likert (1 = helemaal mee oneens, 5 = helemaal mee eens)" zijn allemaal 1-5.
// Zonder getallen is er geen bereik, en dan raden we niet (docs/pitfalls.md#data-never-invent-a-kengetal).
const schaalBereik = (schaal) => {
  const getallen = (String(schaal ?? "").match(/\d+/g) || []).map(Number);
  if (getallen.length === 0) return null;
  return `${Math.min(...getallen)}-${Math.max(...getallen)}`;
};

/**
 * Vingerafdruk van de vragenset van één effect, of null als het effect niet vergelijkbaar is
 * (geen stellingen, of een schaal zonder leesbaar bereik).
 * @param {{ stellingen?: Array<object> }} effect
 * @returns {string|null}
 */
export const vraagsetSleutel = (effect) => {
  const stellingen = effect?.stellingen || [];
  if (stellingen.length === 0) return null;

  const delen = [];
  for (const s of stellingen) {
    const bereik = schaalBereik(s.gebruikteSchaal);
    if (!bereik) return null;
    delen.push(JSON.stringify([
      normaliseer(s.stelling),
      s.stellingRechts ? normaliseer(s.stellingRechts) : null,
      s.negatiefGeformuleerd === true,
      bereik,
    ]));
  }
  delen.sort();
  const hash = crypto.createHash("sha256").update(delen.join("\n")).digest("hex");
  return `${ALGORITME}:${hash.slice(0, 16)}`;
};

/**
 * Alle effecten van alle meetstandaarden met hun sleutel, en de sleutels die in meer dan één sector
 * voorkomen. Een interventiebibliotheek heeft geen stellingen en doet niet mee.
 * @param {Array<{ meta: { sector: string, version: string, kind?: string }, effecten?: Array<object> }>} documenten
 */
export const bouwVergelijkbaarheid = (documenten) => {
  const effecten = documenten
    .filter((d) => d.meta?.kind !== "interventiebibliotheek")
    .flatMap((d) => (d.effecten || []).map((e) => ({
      sector: d.meta.sector,
      versie: d.meta.version,
      effectId: e.id ?? null,
      slug: e.slug ?? null,
      uid: e.uid ?? null,
      effect: e.effect ?? null,
      aantalStellingen: (e.stellingen || []).length,
      sleutel: vraagsetSleutel(e),
    })));

  const perSleutel = new Map();
  for (const e of effecten) {
    if (!e.sleutel) continue;
    if (!perSleutel.has(e.sleutel)) perSleutel.set(e.sleutel, []);
    perSleutel.get(e.sleutel).push(e);
  }

  const volgorde = (a, b) => (a.sector + a.versie + a.slug).localeCompare(b.sector + b.versie + b.slug, "nl", { numeric: true });
  const gedeeld = [...perSleutel.entries()]
    .map(([sleutel, lijst]) => ({
      sleutel,
      sectoren: [...new Set(lijst.map((e) => e.sector))].sort(),
      aantalStellingen: lijst[0].aantalStellingen,
      effecten: [...lijst].sort(volgorde).map(({ sector, versie, effectId, slug, uid, effect }) => ({ sector, versie, effectId, slug, uid, effect })),
    }))
    .filter((g) => g.sectoren.length > 1)
    .sort((a, b) => (a.effecten[0].slug || "").localeCompare(b.effecten[0].slug || "", "nl"));

  return { effecten: [...effecten].sort(volgorde), gedeeld };
};

// Leest wat de API werkelijk serveert (Firestore), niet de documenten in de repo: die kunnen
// achterlopen op wat live staat (docs/pitfalls.md#versioning-reseeding-strands-cached-clients).
const leesAlleVersies = async (firestore, standaarden) => {
  const perStandaard = await Promise.all(
    Object.values(standaarden).map(async ({ collection }) => {
      const snapshot = await firestore.collection(collection).get();
      return snapshot.docs.map((d) => d.data());
    })
  );
  return perStandaard.flat();
};

//   GET .../api/v1/meetstandaard/vergelijkbaarheid
// Een index, geen gepinde versie: een nieuwe versie kan een groep laten ontstaan of verdwijnen,
// dus hij krijgt de korte cache van een index.
// `standaarden` komt van meetstandaard.js (STANDAARDEN), dat deze route aanroept; als parameter, zodat de
// twee modules elkaar niet importeren.
export const handleVergelijkbaarheid = async (firestore, request, response, standaarden) => {
  const uitkomst = bouwVergelijkbaarheid(await leesAlleVersies(firestore, standaarden));
  return sendCached(request, response, {
    meta: {
      algoritme: ALGORITME,
      regel: "Twee effecten zijn vergelijkbaar als hun vragensets exact gelijk zijn: dezelfde stellingen (volgorde telt niet), dezelfde rechterpool, dezelfde formulering (positief of negatief) en hetzelfde schaalbereik. Afgeleid, niet opgegeven (ADR-003).",
    },
    ...uitkomst,
  });
};
