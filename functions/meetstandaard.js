import { handleVersionedResource, sendCached, sendError } from "./versionedResource.js";
import { handleVergelijkbaarheid } from "./vergelijkbaarheid.js";
import energiearmoede09 from "./data/meetstandaard-energiearmoede-0.9.json" with { type: "json" };
import energiearmoede010 from "./data/meetstandaard-energiearmoede-0.10.json" with { type: "json" };
import energiearmoede011 from "./data/meetstandaard-energiearmoede-0.11.json" with { type: "json" };
import energiearmoede012 from "./data/meetstandaard-energiearmoede-0.12.json" with { type: "json" };
import energiearmoede013 from "./data/meetstandaard-energiearmoede-0.13.json" with { type: "json" };
import energiearmoede014 from "./data/meetstandaard-energiearmoede-0.14.json" with { type: "json" };
import energiearmoede015 from "./data/meetstandaard-energiearmoede-0.15.json" with { type: "json" };
import milieuCirculariteit09 from "./data/interventiebibliotheek-milieu-circulariteit-0.9.json" with { type: "json" };
import milieuCirculariteit010 from "./data/interventiebibliotheek-milieu-circulariteit-0.10.json" with { type: "json" };
import milieuCirculariteit011 from "./data/interventiebibliotheek-milieu-circulariteit-0.11.json" with { type: "json" };
import milieuCirculariteit012 from "./data/interventiebibliotheek-milieu-circulariteit-0.12.json" with { type: "json" };
import arbeidsparticipatie09 from "./data/meetstandaard-arbeidsparticipatie-0.9.json" with { type: "json" };
import arbeidsparticipatie10 from "./data/meetstandaard-arbeidsparticipatie-1.0.json" with { type: "json" };
import arbeidsparticipatie11 from "./data/meetstandaard-arbeidsparticipatie-1.1.json" with { type: "json" };
import arbeidsparticipatie12 from "./data/meetstandaard-arbeidsparticipatie-1.2.json" with { type: "json" };
import arbeidsparticipatie13 from "./data/meetstandaard-arbeidsparticipatie-1.3.json" with { type: "json" };
import gelijkeKansen10 from "./data/meetstandaard-gelijke-kansen-1.0.json" with { type: "json" };
import gelijkeKansen11 from "./data/meetstandaard-gelijke-kansen-1.1.json" with { type: "json" };
import arbeidsvaardigheden09 from "./data/meetstandaard-arbeidsvaardigheden-0.9.json" with { type: "json" };
import wijkbedrijven01 from "./data/meetstandaard-wijkbedrijven-0.1.json" with { type: "json" };
import wijkbedrijven02 from "./data/meetstandaard-wijkbedrijven-0.2.json" with { type: "json" };
import wijkbedrijven03 from "./data/meetstandaard-wijkbedrijven-0.3.json" with { type: "json" };
import vsv01 from "./data/meetstandaard-vsv-0.1.json" with { type: "json" };

// The published standaarden, each served as one versioned document per version.
//
// Two kinds live here, distinguished by `meta.kind` on the document itself:
//
// - a sector meetstandaard ("meetstandaard"): effecten with their stellingen,
//   situatieschetsen and monetarisering per niveau, plus bronnen, parameters,
//   the aggregatie/overlapmodel, the gevoeligheidsanalyse and the audittrail.
// - an interventiebibliotheek ("interventiebibliotheek"): interventions with
//   their physical effect per unit, the central prices and emission factors they
//   are converted with, and the CO2 monetisation.
//
// The endpoint does not care which: a version is a document, and versioning,
// caching and routing are identical. Consumers switch on `meta.kind`.
//
// The documents are generated from their authoring workbooks by the scripts in
// tools/ and committed under data/. They are the source for seeding Firestore
// (see seedMeetstandaard.js); the HTTP function reads from Firestore so a new
// version can be published without redeploying.
//
// Adding a standaard = one entry here + its generated document. Adding a version
// = generate and seed; no code change, since versions are resolved per request.
export const STANDAARDEN = {
  energiearmoede: {
    sector: "energiearmoede",
    label: "Energiearmoede",
    collection: "MeetstandaardEnergiearmoede",
    documenten: [energiearmoede09, energiearmoede010, energiearmoede011, energiearmoede012, energiearmoede013, energiearmoede014, energiearmoede015],
  },
  arbeidsvaardigheden: {
    sector: "arbeidsvaardigheden",
    label: "Arbeidsvaardigheden",
    collection: "MeetstandaardArbeidsvaardigheden",
    documenten: [arbeidsvaardigheden09],
  },
  "milieu-circulariteit": {
    sector: "milieu-circulariteit",
    label: "Milieu & circulariteit",
    collection: "MeetstandaardMilieuCirculariteit",
    documenten: [milieuCirculariteit09, milieuCirculariteit010, milieuCirculariteit011, milieuCirculariteit012],
  },
  wijkbedrijven: {
    sector: "wijkbedrijven",
    label: "Wijkbedrijven",
    collection: "MeetstandaardWijkbedrijven",
    documenten: [wijkbedrijven01, wijkbedrijven02, wijkbedrijven03],
  },
  vsv: {
    sector: "vsv",
    label: "Voortijdig schoolverlaten",
    collection: "MeetstandaardVsv",
    documenten: [vsv01],
  },
  // Arbeidsparticipatie 0.9 is a snapshot of the shared `effects` collection
  // (functions/exportEffectenStandaard.js), thinner than a workbook-generated
  // document; `controle` says how. From 1.0 it is generated from the workbook
  // like energiearmoede (docs/migratie-standaarden.md, stap 1-4).
  arbeidsparticipatie: {
    sector: "arbeidsparticipatie",
    label: "Arbeidsparticipatie",
    collection: "MeetstandaardArbeidsparticipatie",
    documenten: [arbeidsparticipatie09, arbeidsparticipatie10, arbeidsparticipatie11, arbeidsparticipatie12, arbeidsparticipatie13],
  },
  // Snapshot of a standaard that still lives as a sector tag on the shared
  // `effects` collection, so its version comes from the API rather than from a
  // constant in the frontend. See functions/exportEffectenStandaard.js.
  "gelijke-kansen": {
    sector: "gelijke-kansen",
    label: "Gelijke kansen",
    collection: "MeetstandaardGelijkeKansen",
    documenten: [gelijkeKansen10, gelijkeKansen11],
  },
};

export const MEETSTANDAARD_ENERGIEARMOEDE_0_9 = energiearmoede09;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_10 = energiearmoede010;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_11 = energiearmoede011;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_12 = energiearmoede012;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_13 = energiearmoede013;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_14 = energiearmoede014;
export const MEETSTANDAARD_ENERGIEARMOEDE_0_15 = energiearmoede015;
export const MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_0 = arbeidsparticipatie10;
export const MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_1 = arbeidsparticipatie11;
export const MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_2 = arbeidsparticipatie12;
export const MEETSTANDAARD_ARBEIDSPARTICIPATIE_1_3 = arbeidsparticipatie13;
export const MEETSTANDAARD_WIJKBEDRIJVEN_0_1 = wijkbedrijven01;
export const MEETSTANDAARD_WIJKBEDRIJVEN_0_2 = wijkbedrijven02;
export const MEETSTANDAARD_WIJKBEDRIJVEN_0_3 = wijkbedrijven03;
export const MEETSTANDAARD_VSV_0_1 = vsv01;
export const MEETSTANDAARD_GELIJKE_KANSEN_1_0 = gelijkeKansen10;
export const MEETSTANDAARD_GELIJKE_KANSEN_1_1 = gelijkeKansen11;
export const INTERVENTIEBIBLIOTHEEK_MILIEU_CIRCULARITEIT_0_9 = milieuCirculariteit09;

const basePath = (request) => {
  const segments = (request.path || "/").split("/").filter(Boolean);
  const index = segments.lastIndexOf("meetstandaard");
  return index === -1 ? "/api/v1/meetstandaard" : `/${segments.slice(0, index + 1).join("/")}`;
};

const sectorIndex = (request) => ({
  sectoren: Object.values(STANDAARDEN).map(({ sector, label }) => ({
    sector,
    label,
    href: `${basePath(request)}/${sector}`,
    versions: `${basePath(request)}/${sector}/versions`,
  })),
});

// The contract path is /api/v1/meetstandaard/...:
//   GET .../meetstandaard                     -> index of available standaarden
//   GET .../meetstandaard/{sector}            -> latest version of that standaard
//   GET .../meetstandaard/{sector}/versions   -> version index for that standaard
//   GET .../meetstandaard/{sector}/{version}  -> pinned version (404 if unknown)
//   GET .../meetstandaard/vergelijkbaarheid   -> welke effecten over sectoren heen
//                                                 hetzelfde instrument hebben (ADR-003)
export const handleMeetstandaard = async (firestore, request, response) => {
  const segments = (request.path || "/").split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  const prev = segments[segments.length - 2];

  // The sector is the last segment on a bare sector request, and the
  // second-to-last on `/versions` and pinned-version requests.
  const sector = STANDAARDEN[last] ? last : STANDAARDEN[prev] ? prev : null;

  // Over alle standaarden heen, dus vóór de sectorroute (ADR-003). Geen sector heet zo.
  if (!sector && last === "vergelijkbaarheid") {
    return handleVergelijkbaarheid(firestore, request, response, STANDAARDEN);
  }

  if (!sector) {
    // `last` is undefined when the function is hit at its bare URL (path "/"),
    // which is the natural place to discover what this endpoint serves.
    if (!last || last === "meetstandaard") {
      return sendCached(request, response, sectorIndex(request));
    }
    // Versions are per standaard, so a bare /versions is a route mistake rather
    // than an unknown sector — say so instead of blaming the sector name.
    if (last === "versions") {
      return sendError(response, 404, {
        error: "Versions are listed per sector: use /{sector}/versions",
        ...sectorIndex(request),
      });
    }
    return sendError(response, 404, {
      error: `Unknown sector: ${last}`,
      ...sectorIndex(request),
    });
  }

  return handleVersionedResource({
    firestore,
    collection: STANDAARDEN[sector].collection,
    resourceSegment: sector,
    request,
    response,
  });
};
