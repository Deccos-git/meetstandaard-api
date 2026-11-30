import "dotenv/config";
import functions from "firebase-functions";
import admin from "firebase-admin";
import cors from "cors";
import serviceAccount from "./serviceAcountSecretKey.json" with { type: "json" };
import benchmarks from "./benchmarks.js";
import { handleArbeidsparticipatie } from "./arbeidsparticipatie.js";
import { handleMonetarisering } from "./monetarisering.js";
import { handleMeetstandaard } from "./meetstandaard.js";
import { handleLiteratuur } from "./literatuur.js";
import { handleBeheerLijst, handleBesluit, handleIndienen, handleLijst } from "./feedback.js";
import { handleChangelog } from "./changelog.js";
import { enforceRateLimit } from "./rateLimit.js";

// Initialize firebase
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

// Initialize firestore
const firestore = admin.firestore();
const settings = { timestampsInSnapshots: true };
firestore.settings(settings);

// Open CORS for the public, read-only reference-data endpoints. No credentials are
// involved, so `*` is safe and avoids app-origin whitelist gaps (e.g. apex domains).
// This guarantees Access-Control-Allow-Origin is present on the actual GET response,
// not just the OPTIONS preflight.
//
// `database` and `benchmark` used to carry their own allowlist of deccos.nl
// origins. It never was a security boundary — both are unauthenticated GETs that
// anyone can fetch outside a browser — but it did decide which of our own
// front-ends could read them, and that list only ever grew by incident: a
// white-label domain (fixtool.nl) went dark on the Maatschappelijke waarde card
// until someone read the console. Every other reference-data endpoint is already
// open, so these two now are too.
const publicCorsHandler = cors({ origin: "*" });

// Database endpoint
export const database = functions.https.onRequest((request, response) => {
  publicCorsHandler(request, response, async () => {
    try {
      if (request.method !== "GET") {
        return response.status(405).send("Method Not Allowed");
      }

      // Fetch all categories
      const getCategories = async () => {
        const categoriesSnapshot = await firestore.collection("categories").get();

        const categoriesPromises = categoriesSnapshot.docs.map(async (d) => {
          const effects = await getEffects(d.data().id);
          return {
            id: d.data().id,
            name: d.data().name,
            effects,
          };
        });

        return Promise.all(categoriesPromises);
      };

      // Fetch all effects for category, INCLUDING sectors
      const getEffects = async (categoryId) => {
        const effectsSnapshot = await firestore
          .collection("effects")
          .where("categorie", "==", categoryId)
          .get();

        const effectsArray = await Promise.all(
          effectsSnapshot.docs.map(async (d) => {
            const effectData = d.data();
            const questions = await getQuestions(effectData.id);

            return {
              id: effectData.id,
              name: effectData.name,
              description: effectData.description || "",

              // ✅ include sectors on effect-level (multiselect)
              sectors: Array.isArray(effectData.sectors) ? effectData.sectors : [],

              // ✅ monetarisering: per-score situation + monetary value
              // (columns "Score afgerond", "Situatieomschrijving per score",
              //  "Monetaire waarde", "Onderbouwing monetarisering")
              scores: Array.isArray(effectData.scores) ? effectData.scores : [],

              questions,
            };
          })
        );

        return effectsArray;
      };

      // Fetch all questions for effect, INCLUDING targetgroups logic
      const getQuestions = async (effectId) => {
        const questionsSnapshot = await firestore
          .collection("questions")
          .where("effectId", "==", effectId)
          .get();

        const questionsArray = questionsSnapshot.docs.map((d) => {
          const q = d.data();

          const targetGroupsMode = q.targetGroupsMode === "custom" ? "custom" : "all";
          const targetGroups =
            targetGroupsMode === "custom" && Array.isArray(q.targetGroups) ? q.targetGroups : [];

          return {
            id: q.id,
            name: q.name,
            scale: "1-5",
            posNeg: q.posNeg,

            // ✅ include targetgroup selection info
            targetGroupsMode,
            targetGroups,
          };
        });

        return questionsArray;
      };

      const categories = await getCategories();
      return response.status(200).json(categories);
    } catch (error) {
      console.log(error);
      return response.status(500).send("Error fetching data");
    }
  });
});

// Every endpoint here is an unauthenticated read. `maxInstances` is the hard
// ceiling on what the project can serve at once, and so on what a flood can
// cost, regardless of where it comes from; the per-IP limiter on top of it stops
// the ordinary case of one client looping. Raise this if legitimate traffic ever
// warrants it — it is a cost bound, not a capacity estimate.
const publicEndpoint = (corsMiddleware, label, handler) =>
  functions.runWith({ maxInstances: 10 }).https.onRequest((request, response) => {
    corsMiddleware(request, response, async () => {
      try {
        if (request.method !== "GET") {
          return response.status(405).send("Method Not Allowed");
        }
        if (!enforceRateLimit(request, response)) {
          return;
        }

        await handler(request, response);
      } catch (error) {
        console.error(`Error in ${label}:`, error);
        return response.status(500).send("Error fetching data");
      }
    });
  });

// The public site's own origins, for everything that is not an open read.
//
// Not `*`, and not the same list as the dashboard's: these either read an
// Authorization header or accept a submission, so the set of pages allowed to
// call them should be the set of pages we actually ship. The preview-channel
// pattern is here because that is how the site is reviewed before it has a
// domain.
//
// TODO: add the public domain once it is chosen. Until then the site only runs
// on localhost and on a Firebase Hosting URL.
const appCorsHandler = cors({
  origin: [
    "http://localhost:5173",
    "https://meetstandaard-api.web.app",
    "https://meetstandaard-api.firebaseapp.com",
    /^https:\/\/meetstandaard-api--[a-z0-9-]+\.web\.app$/,
  ],
});

// Who the caller is, according to Firebase Auth — never according to the body.
// Returns null after writing the 401 itself, so a handler that forgets to check
// cannot proceed with an anonymous caller.
const authenticeer = async (request, response) => {
  const header = request.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    response.status(401).json({ error: "Log in om deze actie uit te voeren." });
    return null;
  }

  try {
    return await admin.auth().verifyIdToken(token);
  } catch (error) {
    // An expired token is the ordinary case (they last an hour), not an
    // incident — the client refreshes and retries.
    console.warn("Token verification failed:", error.code || error.message);
    response.status(401).json({ error: "Je sessie is verlopen. Log opnieuw in." });
    return null;
  }
};

// The counterpart of `publicEndpoint` for everything that needs to know who is
// calling: the writes only an admin may do, and the admin's own view of the
// moderation queue.
const authenticatedEndpoint = (label, handler, methode = "POST") =>
  functions.runWith({ maxInstances: 10 }).https.onRequest((request, response) => {
    appCorsHandler(request, response, async () => {
      try {
        // The browser preflights any request carrying an Authorization header.
        if (request.method === "OPTIONS") {
          return response.status(204).send("");
        }
        if (request.method !== methode) {
          return response.status(405).send("Method Not Allowed");
        }
        if (!enforceRateLimit(request, response)) {
          return;
        }

        const gebruiker = await authenticeer(request, response);
        if (!gebruiker) {
          return;
        }

        // Nothing written here may ever be cached.
        response.set("Cache-Control", "no-store");
        await handler(request, response, gebruiker);
      } catch (error) {
        console.error(`Error in ${label}:`, error);
        return response.status(500).send("Error handling request");
      }
    });
  });

// De enige schrijffunctie zonder login. Bewust een eigen wrapper en niet een
// tak binnen `authenticatedEndpoint`: het verschil tussen "iedereen mag dit" en
// "alleen een beheerder mag dit" hoort in de vorm van de functie te zitten, niet
// in een if halverwege een handler.
//
// De CORS-lijst is die van de site zelf, niet `*`. Dat houdt geen script tegen —
// CORS is een browserregel — maar het beperkt wel welke pagina's dit formulier
// namens een bezoeker kunnen versturen. De echte rem is de `schrijven`-limiet
// hieronder, plus het feit dat niets publiek wordt voordat het is beoordeeld.
const publicWriteEndpoint = (label, handler) =>
  functions.runWith({ maxInstances: 10 }).https.onRequest((request, response) => {
    appCorsHandler(request, response, async () => {
      try {
        if (request.method === "OPTIONS") {
          return response.status(204).send("");
        }
        if (request.method !== "POST") {
          return response.status(405).send("Method Not Allowed");
        }
        if (!enforceRateLimit(request, response, Date.now(), "schrijven")) {
          return;
        }

        response.set("Cache-Control", "no-store");
        await handler(request, response);
      } catch (error) {
        console.error(`Error in ${label}:`, error);
        return response.status(500).send("Error handling request");
      }
    });
  });

// Feedback indienen. Openbaar en zonder account — wie een fout ziet in een
// standaard hoort zich daarvoor niet eerst te hoeven registreren. Route:
//   POST .../api/v1/feedback
export const feedbackIndienen = publicWriteEndpoint("feedbackIndienen", (request, response) =>
  handleIndienen(firestore, request, response)
);

// Feedback beoordelen: status + toelichting, en daarmee ook de publicatie. Route:
//   POST .../api/v1/feedback/{id}/besluit    (alleen beheerders)
export const feedbackSchrijven = authenticatedEndpoint("feedbackSchrijven", (request, response, gebruiker) =>
  handleBesluit(firestore, request, response, gebruiker)
);

// De moderatiewachtrij: alles op een standaard, inclusief wat nog niet is
// beoordeeld en inclusief het e-mailadres van de indiener. Alleen beheerders.
//   GET .../api/v1/feedback/{standaard}
export const feedbackBeheer = authenticatedEndpoint(
  "feedbackBeheer",
  (request, response, gebruiker) => handleBeheerLijst(firestore, request, response, gebruiker),
  "GET"
);

// Feedback lezen. Publiek en zonder login, want het hele punt van feedback
// verzamelen is dat iedereen kan zien wat er gezegd is en wat ermee gebeurd is.
//   GET .../api/v1/feedback/{standaard}
//
// Alleen beoordeelde feedback. Het formulier staat open, dus zonder die filter
// zou een inzending zichzelf publiceren.
//
// Geen cache: wie net iets heeft geplaatst hoort het meteen te zien staan, en
// een status die een dag lang oud blijft ondermijnt precies het vertrouwen dat
// dit onderdeel moet opbouwen.
export const feedback = publicEndpoint(publicCorsHandler, "feedback", async (request, response) => {
  response.set("Cache-Control", "no-store");
  return handleLijst(firestore, request, response);
});

// Wat er tussen versies van een standaard is veranderd. Bewust NIET
// geversioneerd: een gepubliceerde versie is onveranderlijk en kan dus nooit
// zijn eigen geschiedenis bevatten. Routes:
//   GET .../api/v1/changelog                 (per standaard hoeveel entries)
//   GET .../api/v1/changelog/{standaard}     (de entries, nieuwste eerst)
export const changelog = publicEndpoint(publicCorsHandler, "changelog", (request, response) =>
  handleChangelog(request, response)
);

// Arbeidsparticipatie (participatieladder) parameters endpoint.
// Read-only, public, versioned reference data. Routes:
//   GET .../api/v1/arbeidsparticipatie/parameters            (latest)
//   GET .../api/v1/arbeidsparticipatie/parameters/{version}  (pinned)
//   GET .../api/v1/arbeidsparticipatie/versions              (list)
export const arbeidsparticipatie = publicEndpoint(
  publicCorsHandler,
  "arbeidsparticipatie",
  (request, response) => handleArbeidsparticipatie(firestore, request, response)
);

// Monetarisering onderbouwing endpoint.
// Read-only, public, versioned reference data: per effect en per score de
// volledige onderbouwing van de monetaire waardering (literatuur, financiële
// opbouw per kostencomponent, aannames en bronnen). Routes:
//   GET .../api/v1/monetarisering/onderbouwing            (latest)
//   GET .../api/v1/monetarisering/onderbouwing/{version}  (pinned)
//   GET .../api/v1/monetarisering/versions                (list)
export const monetarisering = publicEndpoint(
  publicCorsHandler,
  "monetarisering",
  (request, response) => handleMonetarisering(firestore, request, response)
);

// Meetstandaard endpoint: the full sector meetstandaard as one versioned
// document (effecten, stellingen, situatieschetsen, monetarisering per niveau
// met stakeholder-proxywaarden, bronnen, parameters, aggregatiemodel,
// gevoeligheidsanalyse en audittrail). Read-only, public. Routes:
//   GET .../api/v1/meetstandaard                     (index of sectoren)
//   GET .../api/v1/meetstandaard/{sector}            (latest)
//   GET .../api/v1/meetstandaard/{sector}/versions   (list)
//   GET .../api/v1/meetstandaard/{sector}/{version}  (pinned, e.g. /0.9)
export const meetstandaard = publicEndpoint(
  publicCorsHandler,
  "meetstandaard",
  (request, response) => handleMeetstandaard(firestore, request, response)
);

// Literatuurregister per sector: wetenschappelijke bronnen over verbanden, met openbaarheid (alleen een
// bevestigd 'openbaar' heeft kernpunten). Eigen versies, los van de meetstandaard. Read-only, public.
//   GET .../api/v1/literatuur                    (sectoren met een register)
//   GET .../api/v1/literatuur/{sector}           (latest)
//   GET .../api/v1/literatuur/{sector}/versions  (list)
//   GET .../api/v1/literatuur/{sector}/{version} (pinned, e.g. /0.1)
export const literatuur = publicEndpoint(
  publicCorsHandler,
  "literatuur",
  (request, response) => handleLiteratuur(firestore, request, response)
);

// Benchmark endpoint
export const benchmark = publicEndpoint(publicCorsHandler, "benchmark", async (request, response) => {
  const benchmarksData = await benchmarks({ firestore });

  if (!benchmarksData) {
    return response.status(404).json({ error: "No datasets found" });
  }

  return response.status(200).json(benchmarksData);
});
