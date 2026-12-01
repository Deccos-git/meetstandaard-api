"""Bouwt het literatuurregister van één sector: functions/data/literatuur-<sector>-<versie>.json.

Bron van de inhoud: de Kennisbank. De mapindeling verschilt per sector (INDELINGEN): arbeidsparticipatie heeft
wiki/20-bronnen/wetenschappelijk/**.md, energiearmoede wiki/bronnen/*.md met een andere notitievorm. Bron van de openbaarheid en
het bewijsniveau: literatuur/literatuur-<sector>.csv, bijgehouden door een mens. Zonder bevestiging (wie en
wanneer) is een bron 'niet-openbaar' — de regel valt dicht. 'Openbaar' = een open licentie zonder NC (CC BY, CC BY-SA,
CC0; besluit 2026-12-01); vrij te lezen zonder zo'n licentie = 'alleen-verwijzing'. Alleen een bevestigd 'openbaar' krijgt zijn
kernpunten mee; lokale paden (raw/, 'Lokaal:') komen nooit in de uitvoer.

Gebruik:
  python3 tools/build-literatuur.py --sector arbeidsparticipatie --versie 0.1 \\
      --kennisbank "/Users/gijs/Documents/MSI samengevoegd/sectoren/arbeidsparticipatie/wiki/20-bronnen"
  python3 tools/build-literatuur.py --sector energiearmoede --versie 0.1 \\
      --kennisbank "/Users/gijs/Documents/MSI samengevoegd/sectoren/energiearmoede/wiki"
  # eenmalig het csv aanmaken met de voorstellen uit een openbaarheidsoverzicht:
  python3 tools/build-literatuur.py --sector arbeidsparticipatie --kennisbank ... --maak-csv <overzicht.md>

Afnemer: de Deccos-app (onderzoeksvragen per sector, fase 2). Zie docs/decisions.md (literatuurregister).
"""
import argparse
import csv
import datetime
import glob
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
OPENBAARHEDEN = ("openbaar", "alleen-verwijzing", "niet-openbaar")
CSV_VELDEN = ["bestand", "titel", "voorstel", "voorstel_waarom", "openbaarheid", "openbaarheid_waarom",
              "bewijsniveau", "bevestigd_door", "bevestigd_op"]
# Mapnamen en wiki-links in de Kennisbank van arbeidsparticipatie die anders heten dan de slug van het effect in de standaard.
ALIASSEN = {
    "integratie": "integratie-nieuwkomers",
    "zelf-effectiviteit": "zelf-effectiviteit-empowerment",
    "empowerment": "zelf-effectiviteit-empowerment",
}

# Per sector: waar de bronnotities staan (glob onder --kennisbank), welke bestanden geen bron zijn, en in welke vorm ze
# geschreven zijn. 'wetenschappelijk' = de vorm van arbeidsparticipatie (**Bronnen**-lijst, ## Categorie); 'wiki' = de
# vorm van energiearmoede (velden als **Relevant voor**, **Type bron**, **Referentie**, **DOI**).
INDELINGEN = {
    "standaard": {"glob": "wetenschappelijk/**/*.md", "overslaan": set(), "vorm": "wetenschappelijk",
                  "bron": "Kennisbank wiki/20-bronnen/wetenschappelijk", "aliassen": ALIASSEN},
    "energiearmoede": {"glob": "bronnen/*.md", "overslaan": {"bronnen/overzicht-bronnen.md"}, "vorm": "wiki",
                       "bron": "Kennisbank wiki/bronnen", "aliassen": {}},
}


def indeling(sector):
    return INDELINGEN.get(sector, INDELINGEN["standaard"])


def bekende_uids(sector):
    """De uids van de nieuwste gegenereerde meetstandaard van de sector, om effecten tegen te toetsen."""
    bestanden = glob.glob(str(ROOT / "functions" / "data" / f"meetstandaard-{sector}-*.json"))
    if not bestanden:
        raise ValueError(f"Geen meetstandaard voor {sector} gevonden om de effecten te toetsen")

    def versie(pad):
        return [int(x) for x in re.search(r"-(\d+(?:\.\d+)*)\.json$", pad).group(1).split(".")]

    nieuwste = max(bestanden, key=versie)
    with open(nieuwste, encoding="utf-8") as f:
        effecten = json.load(f)["effecten"]
    return {e["uid"] for e in effecten if e.get("uid")}


def uid_van(sector, slug):
    slug = re.sub(r"^\d+-", "", slug)
    return f"{sector}:{indeling(sector)['aliassen'].get(slug, slug)}"


def sectie(tekst, kop):
    """De regels onder '## <kop>' tot de volgende '## '."""
    m = re.search(rf"^## {re.escape(kop)}\s*$(.*?)(?=^## |\Z)", tekst, re.M | re.S)
    return m.group(1) if m else ""


def bullets(blok):
    return [re.sub(r"^\s*-\s+", "", r).strip() for r in blok.splitlines() if re.match(r"^\s*-\s+", r)]


def bullets_met_vervolg(blok):
    """Opsommingstekens, waarbij een ingesprongen vervolgregel bij het vorige punt hoort."""
    punten = []
    for r in blok.splitlines():
        if re.match(r"^\s*-\s+", r):
            punten.append(re.sub(r"^\s*-\s+", "", r).strip())
        elif punten and r.strip() and re.match(r"^\s+\S", r):
            punten[-1] += " " + r.strip()
    return punten


def veld(tekst, naam):
    m = re.search(rf"^\*\*{re.escape(naam)}\*\*:\s*(.+)$", tekst, re.M)
    return m.group(1).strip() if m else None


def lees_bron(kennisbank, bestand, sector):
    """Eén bronbestand uit de Kennisbank, zonder openbaarheid."""
    tekst = (pathlib.Path(kennisbank) / bestand).read_text(encoding="utf-8")
    if indeling(sector)["vorm"] == "wiki":
        return lees_wiki_bron(tekst, sector)
    titel = re.search(r"^# (.+)$", tekst, re.M).group(1).strip()
    jaar = re.search(r"\((\d{4})", titel)
    bronnen = re.search(r"\*\*Bronnen\*\*:\s*\n((?:\s*-.*\n?)+)", tekst)
    regels = bullets(bronnen.group(1)) if bronnen else []
    referentie = next((r for r in regels if not re.match(r"^(URL|DOI|Lokaal|NL-versie)\b", r)), titel)
    links = [re.search(r"(https?://[^\s>)]+)", r) for r in regels if re.match(r"^(URL|DOI)\b", r)]
    url = next((m.group(1) for m in links if m), None)
    soort = re.search(r"^- \*\*Type\*\*:\s*(.+)$", tekst, re.M)
    effecten = []
    map_slug = pathlib.Path(bestand).parent.name
    if re.match(r"^\d+-", map_slug):
        effecten.append(uid_van(sector, map_slug))
    for link in re.findall(r"\[\[effect-([a-z0-9-]+)\]\]", sectie(tekst, "Categorie")):
        u = uid_van(sector, link)
        if u not in effecten:
            effecten.append(u)
    return {
        "titel": titel,
        "jaar": int(jaar.group(1)) if jaar else None,
        "referentie": referentie,
        "url": url,
        "soort": soort.group(1).strip() if soort else None,
        "effecten": effecten,
        "kernpunten": bullets(sectie(tekst, "Kernpunten")),
    }


def lees_wiki_bron(tekst, sector):
    """De notitievorm van energiearmoede. Het veld **Bestand** (lokale pdf-naam) wordt bewust niet gelezen."""
    titel = re.sub(r"^Bron:\s*", "", re.search(r"^# (.+)$", tekst, re.M).group(1).strip())
    jaar = re.search(r"\((\d{4})", titel) or re.search(r",\s*(\d{4})\)", titel)
    apa = [r.strip() for r in sectie(tekst, "APA-referentie").splitlines() if r.strip()]
    referentie = veld(tekst, "Referentie") or (apa[0] if apa else titel)
    link = re.search(r"(https?://[^\s>)]+)", (veld(tekst, "DOI") or "") + " " + (veld(tekst, "URL") or ""))
    soort = veld(tekst, "Type bron")
    effecten = []
    for slug in re.findall(r"\[\[(?:\.\./)?effecten/([a-z0-9-]+)\]\]", veld(tekst, "Relevant voor") or ""):
        u = uid_van(sector, slug)
        if u not in effecten:
            effecten.append(u)
    kop = re.search(r"^## (Kernpunten|Kernbevindingen[^\n]*)$", tekst, re.M)
    return {
        "titel": titel,
        "jaar": int(jaar.group(1)) if jaar else None,
        "referentie": referentie,
        "url": link.group(1) if link else None,
        "soort": soort.rstrip(".") if soort else None,
        "effecten": effecten,
        "kernpunten": bullets_met_vervolg(sectie(tekst, kop.group(1))) if kop else [],
    }


def bron_id(bestand):
    return "LIT-" + re.sub(r"^bron-", "", pathlib.Path(bestand).stem)


def openbaarheid_van(rij):
    """(openbaarheid, waarom-blok, bewijsniveau) uit een csv-rij; onbevestigd = niet-openbaar."""
    bevestigd = (rij.get("bevestigd_door") or "").strip() and (rij.get("bevestigd_op") or "").strip()
    o = (rij.get("openbaarheid") or "").strip()
    if not bevestigd or not o:
        return "niet-openbaar", {"waarom": "niet vastgelegd"}, None
    if o not in OPENBAARHEDEN:
        raise ValueError(f"{rij['bestand']}: onbekende openbaarheid '{o}'")
    # Besluit 2026-12-01: een niet-commerciële licentie (CC BY-NC…) is niet openbaar voor de Deccos-app (betaald
    # product); zo'n bron is hooguit alleen-verwijzing.
    if o == "openbaar" and re.search(r"\bnc\b|by-nc", (rij.get("openbaarheid_waarom") or "").lower()):
        raise ValueError(f"{rij['bestand']}: een NC-licentie kan niet 'openbaar' zijn — kies alleen-verwijzing")
    niveau = (rij.get("bewijsniveau") or "").strip()
    if niveau and niveau not in ("1", "2", "3", "4"):
        raise ValueError(f"{rij['bestand']}: bewijsniveau moet 1–4 zijn, niet '{niveau}'")
    waarom = {"waarom": (rij.get("openbaarheid_waarom") or "").strip(), "door": rij["bevestigd_door"].strip(), "op": rij["bevestigd_op"].strip()}
    return o, waarom, int(niveau) if niveau else None


def bestanden_in(kennisbank, sector):
    ind = indeling(sector)
    alle = (str(p.relative_to(kennisbank)) for p in pathlib.Path(kennisbank).glob(ind["glob"]))
    return sorted(b for b in alle if b not in ind["overslaan"])


def bouw(sector, versie, kennisbank, rijen, vandaag):
    uids = bekende_uids(sector)
    per_bestand = {r["bestand"]: r for r in rijen}
    literatuur = []
    tellers = {"totaal": 0, "openbaar": 0, "alleenVerwijzing": 0, "nietOpenbaar": 0, "nietVastgelegd": 0}
    for bestand in bestanden_in(kennisbank, sector):
        if bestand not in per_bestand:
            raise ValueError(f"{bestand} staat niet in het csv: voeg een rij toe (leeg = niet-openbaar)")
        b = lees_bron(kennisbank, bestand, sector)
        onbekend = [u for u in b["effecten"] if u not in uids]
        if onbekend:
            raise ValueError(f"{bestand}: onbekende effecten {onbekend}")
        o, waarom, niveau = openbaarheid_van(per_bestand[bestand])
        item = {
            "id": bron_id(bestand),
            "titel": b["titel"],
            "referentie": b["referentie"],
            "jaar": b["jaar"],
            "url": b["url"],
            "soort": b["soort"],
            "effecten": b["effecten"],
            "bewijsniveau": niveau,
            "openbaarheid": o,
            "openbaarheidBron": waarom,
        }
        if o == "openbaar":
            item["kernpunten"] = b["kernpunten"]
        literatuur.append(item)
        tellers["totaal"] += 1
        tellers[{"openbaar": "openbaar", "alleen-verwijzing": "alleenVerwijzing", "niet-openbaar": "nietOpenbaar"}[o]] += 1
        if waarom["waarom"] == "niet vastgelegd":
            tellers["nietVastgelegd"] += 1
    return {
        "meta": {
            "sector": sector,
            "version": versie,
            "gegenereerdOp": vandaag,
            "bron": "%s + literatuur/literatuur-%s.csv" % (indeling(sector)["bron"], sector),
            "regel": "Alleen een door een mens bevestigd 'openbaar' telt en heeft kernpunten; al het andere is niet-openbaar of alleen-verwijzing.",
            "tellers": tellers,
        },
        "literatuur": sorted(literatuur, key=lambda x: x["id"]),
    }


def maak_csv(kennisbank, overzicht, pad, sector):
    """Eenmalig: een rij per bronbestand, met het voorstel uit een openbaarheidsoverzicht. Bevestigt niets."""
    voorstellen = {}
    for regel in pathlib.Path(overzicht).read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\| `([^`]+)` \| (.*) \| ([a-z -]+) \| (.*) \|$", regel)
        if m:
            voorstellen[m.group(1)] = (m.group(3).strip(), m.group(4).strip())
    with open(pad, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=CSV_VELDEN)
        w.writeheader()
        for bestand in bestanden_in(kennisbank, sector):
            voorstel, waarom = voorstellen.get(bestand, ("handmatig", "niet in het overzicht"))
            w.writerow({"bestand": bestand, "titel": lees_bron(kennisbank, bestand, sector)["titel"],
                        "voorstel": voorstel, "voorstel_waarom": waarom})


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sector", required=True)
    p.add_argument("--versie")
    p.add_argument("--kennisbank", required=True)
    p.add_argument("--maak-csv", dest="maak_csv")
    a = p.parse_args()
    csv_pad = ROOT / "literatuur" / f"literatuur-{a.sector}.csv"
    if a.maak_csv:
        if csv_pad.exists():
            raise SystemExit(f"{csv_pad} bestaat al; niet overschreven")
        maak_csv(a.kennisbank, a.maak_csv, csv_pad, a.sector)
        print(f"geschreven: {csv_pad}")
        return
    if not a.versie:
        raise SystemExit("--versie is nodig")
    with open(csv_pad, encoding="utf-8") as f:
        rijen = list(csv.DictReader(f))
    doc = bouw(a.sector, a.versie, a.kennisbank, rijen, datetime.date.today().isoformat())
    uit = ROOT / "functions" / "data" / f"literatuur-{a.sector}-{a.versie}.json"
    uit.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"geschreven: {uit}  {doc['meta']['tellers']}")


if __name__ == "__main__":
    main()
