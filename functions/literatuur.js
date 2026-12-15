import arbeidsparticipatie01 from "./data/literatuur-arbeidsparticipatie-0.1.json" with { type: "json" };
import arbeidsparticipatie02 from "./data/literatuur-arbeidsparticipatie-0.2.json" with { type: "json" };
import arbeidsparticipatie03 from "./data/literatuur-arbeidsparticipatie-0.3.json" with { type: "json" };
import energiearmoede01 from "./data/literatuur-energiearmoede-0.1.json" with { type: "json" };
import { handleVersionedResource, sendCached, sendError } from "./versionedResource.js";

// Het literatuurregister per sector: wetenschappelijke bronnen over verbanden ("zelfvertrouwen hangt samen
// met werk"), los van de `bronnen` in een meetstandaard (die zijn voor de monetarisering). Eigen versies,
// zodat een bevestigde openbaarheid geen nieuwe meetstandaard vraagt.
//
// Openbaarheid valt dicht: alleen een door een mens bevestigd `openbaar` heeft kernpunten (tools/build-literatuur.py).
// Afnemer: de Deccos-app, onderzoeksvragen per sector (fase 2).
//
//   GET .../api/v1/literatuur                     -> sectoren met een register
//   GET .../api/v1/literatuur/{sector}            -> nieuwste versie
//   GET .../api/v1/literatuur/{sector}/versions   -> versie-index
//   GET .../api/v1/literatuur/{sector}/{versie}   -> gepinde versie (404 als onbekend)

export const REGISTERS = {
  arbeidsparticipatie: {
    sector: "arbeidsparticipatie",
    label: "Arbeidsparticipatie",
    collection: "LiteratuurArbeidsparticipatie",
    // 0.2 (2026-12-01): 13 open verbandbronnen (CC BY 4.0) bevestigd.
    // 0.3 (2026-12-15): +32 open bronnen bij de werkzame elementen (mechanisme → effect), CC BY vor; 45 openbaar.
    documenten: [arbeidsparticipatie01, arbeidsparticipatie02, arbeidsparticipatie03],
  },
  energiearmoede: {
    sector: "energiearmoede",
    label: "Energiearmoede",
    collection: "LiteratuurEnergiearmoede",
    // 0.1 (2026-12-02): 182 bronnen uit de Kennisbank (wiki/bronnen), 20 open verbandbronnen (CC BY) bevestigd.
    documenten: [energiearmoede01],
  },
};

const basePath = (request) => {
  const segments = (request.path || "/").split("/").filter(Boolean);
  const index = segments.lastIndexOf("literatuur");
  return index === -1 ? "/api/v1/literatuur" : `/${segments.slice(0, index + 1).join("/")}`;
};

const sectorIndex = (request) => ({
  sectoren: Object.values(REGISTERS).map(({ sector, label }) => ({
    sector,
    label,
    href: `${basePath(request)}/${sector}`,
    versions: `${basePath(request)}/${sector}/versions`,
  })),
});

export const handleLiteratuur = async (firestore, request, response) => {
  const segments = (request.path || "/").split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  const prev = segments[segments.length - 2];
  const sector = REGISTERS[last] ? last : REGISTERS[prev] ? prev : null;

  if (!sector) {
    if (!last || last === "literatuur") return sendCached(request, response, sectorIndex(request));
    return sendError(response, 404, { error: `Geen literatuurregister voor: ${last}`, ...sectorIndex(request) });
  }

  return handleVersionedResource({
    firestore,
    collection: REGISTERS[sector].collection,
    resourceSegment: sector,
    request,
    response,
  });
};
