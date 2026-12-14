#!/usr/bin/env python3
"""
Build a versioned meetstandaard JSON document from the source workbook.

The workbook is the authoring format (10 sheets, one per aspect of the
standard); the API serves a single nested JSON document per version. This
script is the only bridge between the two, so a regenerated version is always
byte-reproducible from its source workbook.

Usage:
    python3 tools/build-meetstandaard.py \
        --xlsx "/path/to/meetstandaard.xlsx" \
        --sector energiearmoede \
        --version 0.9 \
        --released-at 2026-08-17 \
        --out functions/data/meetstandaard-energiearmoede-0.9.json

Requires: openpyxl (pip install openpyxl). Not a runtime dependency of the
Cloud Functions — the generated JSON is committed and imported directly.
"""

import argparse
import json
import re
from collections import Counter, OrderedDict, defaultdict

import openpyxl

from xlsx_common import clean, rows, slugify, split_list, to_int, to_number

SHEETS = {
    "effecten": "1-Effecten",
    "stellingen": "2-Stellingen",
    "situatieschetsen": "3-Situatieschetsen",
    "monetarisering": "4-Monetarisering-per-niveau",
    "proxies": "5-Stakeholder-proxywaarden",
    "bronnen": "6-Bronnen",
    "audit": "7-Audit",
    "aggregatie": "8-Aggregatie",
    "parameters": "9-Parameters",
}

# Sinds energiearmoede 0.13 (opbouw van 2026-10-20). Oudere workbooks hebben
# deze tabbladen niet; dan ontbreekt het veld in het document in plaats van een
# lege lijst te tonen die "geen rekenregels" zou suggereren.
OPTIONAL_SHEETS = {
    # Arbeidsparticipatie 1.0 heeft geen gevoeligheidsanalyse: zijn parameters
    # hebben één vaste waarde (geen bandbreedtes, besluit opdrachtgever).
    "gevoeligheid": "10-Gevoeligheid",
    "rekenregels": "11-Rekenregels",
    "organisatievragen": "12-Organisatievragen",
    "kwalificering": "13-Kwalificering",
}

SECTOR_LABELS = {
    "energiearmoede": "Energiearmoede",
    "wijkbedrijven": "Wijkbedrijven",
    "arbeidsparticipatie": "Arbeidsparticipatie",
    "vsv": "Voortijdig schoolverlaten",
}


def with_optional(record, row, fields):
    """Voeg velden toe die maar sommige workbooks hebben, alleen als de kolom bestaat.

    Zo blijft een herbouw van een ouder document byte-gelijk, en zegt een
    ontbrekend veld "dit workbook kent het niet" in plaats van een null die
    "onbekend" suggereert.
    """
    for key, column, parse in fields:
        if column in row:
            record[key] = parse(row[column])
    return record


def slug_from_path(path, fallback):
    """'wiki/effecten/fysieke-gezondheid.md' -> 'fysieke-gezondheid'.

    The path may also close a sentence ('... Zie wiki/effecten/co2-reductie.md.',
    energiearmoede since 2026-10-26); falling back to the effect name there would
    change the uid and break the series.
    """
    if path and path.endswith(".md"):
        return path.rsplit("/", 1)[-1][: -len(".md")]
    found = re.findall(r"wiki/effecten/([a-z0-9-]+)\.md\.?$", (path or "").strip())
    if found:
        return found[-1]
    return slugify(fallback)


def score_of(niveau):
    """Numeric Likert score, or None for effects scored on another scale."""
    if niveau is None:
        return None
    if isinstance(niveau, (int, float)):
        return int(niveau)
    return int(niveau) if re.fullmatch(r"\d+", str(niveau).strip()) else None


def effect_ids(value):
    """Alle EFF-nn in een cel, in volgorde en zonder dubbelen; leeg -> []."""
    return list(OrderedDict.fromkeys(re.findall(r"EFF-\d+", str(value or ""))))


def type_post_from_overdracht(value):
    """Kolom `overdracht` (ja/nee, arbeidsparticipatie) -> typePost.

    Leeg blijft None: onbekend is niet hetzelfde als reeel.
    """
    flag = ja_nee(value)
    if flag is None:
        return None
    return "overdracht" if flag else "reeel"


def ja_nee(value):
    """'ja'/'nee' -> True/False, leeg -> None.

    Alleen voor kolommen waarin de auteur een feit over de stelling vastlegt.
    Een leeg antwoord is niet hetzelfde als "nee": de workbooks van de
    standaarden die uit de `effects`-collectie migreren hebben deze kolom leeg
    overal waar het oude panel hem nooit heeft weggeschreven.

    Zie docs/pitfalls.md#data-ui-default-never-persisted.
    """
    if value is None:
        return None
    return str(value).strip().lower().startswith("ja")


def build_effecten(wb, sector):
    effecten = OrderedDict()
    for row in rows(wb[SHEETS["effecten"]]):
        eid = row["effect_id"]
        slug = slug_from_path(row.get("opmerkingen"), row.get("effect"))
        effecten[eid] = OrderedDict(
            id=eid,
            slug=slug,
            # Cross-standaard key, en de MSIId waarop consumenten joinen.
            #
            # `id` (EFF-01) telt per workbook opnieuw en `slug` komt uit de
            # effectnaam, dus twee sectoren met "Betere fysieke gezondheid"
            # leveren allebei `fysieke-gezondheid` op. Dat zijn niet dezelfde
            # effecten — een effect is pas hetzelfde over sectoren heen als de
            # stellingen identiek zijn — dus de sleutel moet de sector dragen.
            #
            # De versie zit er bewust niet in: een effect houdt zijn identiteit
            # over 0.9 -> 1.0 heen, en een versiegebonden sleutel zou elke
            # publicatie er voor een consument als een nieuw effect uit laten
            # zien. De versie hoort op het record, niet in de sleutel.
            #
            # De dubbele punt omdat het resultaat een Firestore-document-id moet
            # kunnen zijn (waar "/" een padscheiding is) en een URL-segment
            # zonder escapen.
            #
            # Tot 2026-08-24 werd hij alleen bij het seeden gezet, waardoor het
            # gecommitte document en het geserveerde document verschilden. Zie
            # docs/pitfalls.md#versioning-reseeding-strands-cached-clients.
            uid=f"{sector}:{slug}",
            effect=row.get("effect"),
            categorie=row.get("categorie"),
            typeEffect=row.get("type_effect"),
            definitie=row.get("definitie"),
            bronDefinitie=row.get("bron_definitie"),
            doelgroep=row.get("doelgroep"),
            relevantieSector=row.get("relevantie_sector"),
            crossSectorBenchmarkbaar=row.get("cross_sector_benchmarkbaar"),
            herkomstBestaandeStandaard=row.get("herkomst_bestaande_standaard"),
            monetariseerbaarheid=row.get("monetariseerbaarheid"),
            document=row.get("opmerkingen"),
            stellingen=[],
            situatieschetsen=[],
            monetarisering=OrderedDict(document=None, eenheid=None, niveaus=[]),
        )
        # Het effect-id in de vorige versie (arbeidsparticipatie 0.9 -> 1.0):
        # ids zijn per versie hernummerd, dus zonder dit veld is de reeks van
        # een effect over versies heen niet te volgen.
        # Een lijst, want een effect kan uit meer effecten zijn samengevoegd
        # ("EFF-11 (was EFF-11 Zelf-effectiviteit + EFF-12 Empowerment)").
        with_optional(effecten[eid], row, [("effectIdsVorigeVersie", "effect_id_0_9", effect_ids)])

    for row in rows(wb[SHEETS["stellingen"]]):
        effecten[row["effect_id"]]["stellingen"].append(
            OrderedDict(
                nummer=to_int(row.get("stelling_nummer")),
                stelling=row.get("stelling"),
                # De tweede pool van een tegenpolenpaar. Zonder dit veld
                # publiceert een bipolaire standaard halve vragen: "Heeft geen
                # begeleiding nodig" zonder "Heeft veel begeleiding nodig" is
                # geen schaal maar een bewering. Leeg waar het item enkelzijdig
                # is, of waar het workbook de kolom niet heeft.
                stellingRechts=row.get("stelling_rechts"),
                bron=row.get("bron_stelling"),
                origineleSchaal=row.get("originele_schaal"),
                gebruikteSchaal=row.get("gebruikte_schaal"),
                richting=row.get("richting"),
                # Een lege cel is *onbekend*, nooit "nee". Deze vlag bepaalt of
                # een hoge score meer of minder van het effect betekent, dus een
                # verzonnen `false` draait stil elk antwoord op die stelling om.
                negatiefGeformuleerd=ja_nee(row.get("negatief_geformuleerd")),
                letterlijkOvergenomen=ja_nee(row.get("letterlijk_overgenomen")),
                toelichting=row.get("toelichting"),
            )
        )

    for row in rows(wb[SHEETS["situatieschetsen"]]):
        effecten[row["effect_id"]]["situatieschetsen"].append(
            OrderedDict(
                niveau=str(row.get("likert_niveau")) if row.get("likert_niveau") is not None else None,
                score=score_of(row.get("likert_niveau")),
                label=row.get("niveau_label"),
                situatieschets=row.get("situatieschets"),
                bron=row.get("bron_situatieschets"),
                toelichting=row.get("toelichting"),
            )
        )

    # Proxies are keyed on (effect, niveau) so they can hang under the matching
    # monetarisering niveau instead of forcing consumers to join two lists.
    proxies = defaultdict(list)
    for row in rows(wb[SHEETS["proxies"]]):
        niveau = str(row.get("likert_niveau")) if row.get("likert_niveau") is not None else None
        proxies[(row["effect_id"], niveau)].append(
            OrderedDict(
                stakeholder=row.get("stakeholder"),
                proxy=row.get("proxy"),
                bedrag=to_number(row.get("bedrag")),
                bedragTekst=row.get("bedrag"),
                eenheid=row.get("eenheid"),
                # Reeel of overdrachtsbetaling. Een overdracht is herverdeling
                # en hoort niet in een netto maatschappelijk totaal; zonder dit
                # veld is dat alleen uit de proxynaam af te leiden, en die zegt
                # het niet altijd (Bijstandsuitvoeringskosten is reeel) of in
                # wisselende bewoordingen. Leeg waar het workbook de kolom niet
                # heeft: onbekend, nooit "reeel".
                typePost=row.get("type_post") or type_post_from_overdracht(row.get("overdracht")),
                # Direct financieel, indirect financieel of niet-financieel
                # (methodiek MSI). Leeg in workbooks van voor 2026-10-19.
                typeWaardering=row.get("type_waardering"),
                bronBedrag=row.get("bron_bedrag"),
                # Sinds de opbouw van 2026-10-20 vervangt één alinea
                # `onderbouwing` de vier velden hieronder. Die blijven in het
                # document zodat de vorm per versie gelijk is; in nieuwe
                # workbooks zijn ze null, in oude ontbreekt `onderbouwing`.
                onderbouwing=row.get("onderbouwing"),
                onderbouwingHerschreven=ja_nee(row.get("onderbouwing_herschreven")),
                bronEffectProxyRelatie=row.get("bron_effect_proxy_relatie"),
                toelichtingProxykeuze=row.get("toelichting_proxykeuze"),
                berekening=row.get("berekening"),
                aannames=row.get("aannames"),
                aannamescore=to_int(row.get("aannamescore")),
                overlapgroep=row.get("overlapgroep"),
                # Sinds de overlapregel van 2026-10-13 wordt overlap niet verrekend
                # maar zichtbaar gemaakt: met welke effecten deze post overlapt en
                # hoe sterk. Leeg in workbooks van voor die regel.
                overlaptMetEffect=split_list(row.get("overlapt_met_effect")),
                overlapSterkte=row.get("overlap_sterkte"),
            )
        )
        with_optional(proxies[(row["effect_id"], niveau)][-1], row, [("prijspeil", "prijspeil", clean)])

    for row in rows(wb[SHEETS["monetarisering"]]):
        eid = row["effect_id"]
        niveau = str(row.get("likert_niveau")) if row.get("likert_niveau") is not None else None
        monetarisering = effecten[eid]["monetarisering"]
        monetarisering["document"] = row.get("monetarisering_document")
        monetarisering["niveaus"].append(
            OrderedDict(
                niveau=niveau,
                score=score_of(row.get("likert_niveau")),
                totaleWaardeIndicatief=to_number(row.get("totale_waarde_niveau_indicatief")),
                # De eenheid hoort bij het niveau, niet bij het effect: een
                # effect kan op één niveau een percentage hebben en op de andere
                # euro's (EFF-07 niveau 5 in energiearmoede).
                eenheid=row.get("eenheid"),
                # De splitsing die bepaalt wat een consument mag optellen. Staat
                # hier en niet alleen op de proxyregels, zodat het antwoord op
                # "welk deel is maatschappelijk" geen inspectie van elke proxy
                # vergt.
                waarvanReeel=to_number(row.get("waarvan_reeel")),
                waarvanOverdracht=to_number(row.get("waarvan_overdracht")),
                berekening=row.get("berekening"),
                belangrijksteAannames=row.get("belangrijkste_aannames"),
                aannamescore=row.get("aannamescore"),
                proxies=proxies.pop((eid, niveau), []),
            )
        )
        # A-01 (arbeidsparticipatie): de bronwerkmap stelt voor enkele effecten
        # een bedrag vast zonder berekening. Leidend is de uitwerking
        # (totaleWaardeIndicatief, de som van de proxies); het vastgestelde
        # bedrag staat ernaast zodat het verschil zichtbaar blijft.
        with_optional(
            monetarisering["niveaus"][-1],
            row,
            [
                ("bronbedragVastgesteld", "bronbedrag_1_0_vastgesteld", to_number),
                ("waarvanOverlappend", "waarvan_overlappend", to_number),
            ],
        )

    # Tot 0.11 won hier de laatste rij, waardoor de eenheid van niveau 5 voor het
    # hele effect gold. Nu de eenheid van de meeste niveaus; bij een gelijke
    # stand die van het eerste niveau. Lees bij twijfel de eenheid per niveau.
    for effect in effecten.values():
        monetarisering = effect["monetarisering"]
        eenheden = [n["eenheid"] for n in monetarisering["niveaus"] if n["eenheid"]]
        if eenheden:
            monetarisering["eenheid"] = Counter(eenheden).most_common(1)[0][0]

    if proxies:
        raise SystemExit(f"proxy rows without a matching monetarisering niveau: {sorted(proxies)}")

    return list(effecten.values())


def build_controle(effecten):
    """Cross-check each niveau total against the sum of its proxy amounts.

    The workbook derives `totale_waarde_niveau_indicatief` by summing the proxy
    rows, so a difference means the source itself is inconsistent (e.g. a
    percentage summed as if it were euros). We publish the discrepancies rather
    than silently reconciling them — this standard's whole point is traceability.
    """
    niet_gemonetariseerd, afwijkingen = [], []

    for effect in effecten:
        for niveau in effect["monetarisering"]["niveaus"]:
            tekstueel = [p for p in niveau["proxies"] if p["bedrag"] is None and p["bedragTekst"]]
            for proxy in tekstueel:
                niet_gemonetariseerd.append(
                    OrderedDict(
                        effectId=effect["id"],
                        niveau=niveau["niveau"],
                        proxy=proxy["proxy"],
                        bedragTekst=proxy["bedragTekst"],
                        eenheid=proxy["eenheid"],
                    )
                )

            som = round(sum(p["bedrag"] for p in niveau["proxies"] if p["bedrag"] is not None), 2)
            totaal = niveau["totaleWaardeIndicatief"]
            if totaal is not None and abs(som - totaal) > 0.01:
                afwijkingen.append(
                    OrderedDict(
                        effectId=effect["id"],
                        niveau=niveau["niveau"],
                        somProxybedragen=som,
                        totaleWaardeIndicatief=totaal,
                        verschil=round(totaal - som, 2),
                    )
                )

    return OrderedDict(
        toelichting=(
            "Automatische controles op deze versie. `nietGemonetariseerd` bevat proxyregels "
            "waarvan het bedrag geen enkelvoudig geldbedrag is (PM, n.v.t., een percentage); "
            "die tellen als 0 mee in de som. `somAfwijkingen` bevat niveaus waar de opgegeven "
            "`totaleWaardeIndicatief` afwijkt van de som van de proxybedragen — dat is een "
            "inconsistentie in de bron, niet in de conversie."
        ),
        nietGemonetariseerd=niet_gemonetariseerd,
        somAfwijkingen=afwijkingen,
    )


def build_bronnen(wb):
    bronnen = OrderedDict()
    for row in rows(wb[SHEETS["bronnen"]]):
        bid = row["bron_id"]
        bronnen[bid] = OrderedDict(
            id=bid,
            apaReferentie=row.get("apa_referentie"),
            bestand=row.get("bestand"),
            typeBron=row.get("type_bron"),
            relevantVoor=split_list(row.get("relevant_voor")),
            pagina=row.get("pagina_tabblad_tabel"),
            betrouwbaarheid=row.get("betrouwbaarheid"),
            opmerkingen=row.get("opmerkingen"),
        )
    return bronnen


def build_aggregatie(wb):
    """Sheet 8 holds the overlap table, then (before 2026-10-13) a worked example.

    Two layouts exist. Up to energiearmoede 0.10 column 5 is `alpha`, a factor
    that removed double counting when effects were summed. From the overlap rule
    of 2026-10-13 nothing is corrected: column 5 is `correctiefactor` (always
    "geen") and columns 8-9 say how strong the overlap is and why.
    """
    ws = wb[SHEETS["aggregatie"]]
    header = [clean(c) for c in next(ws.iter_rows(max_row=1, values_only=True))]
    if len(header) > 4 and header[4] == "correctiefactor":
        return build_overlapoverzicht(ws)
    overlapgroepen, voorbeeld = [], OrderedDict(titel=None, regels=[], totaal=None, overlapcorrectie=None)
    section = "overlap"

    for row in ws.iter_rows(min_row=2, values_only=True):
        cells = [clean(c) for c in row]
        if all(c is None for c in cells):
            continue
        first = cells[0]

        if isinstance(first, str) and first.startswith("VOORBEELD"):
            section, voorbeeld["titel"] = "voorbeeld", first
            continue
        if first == "overlapgroep":  # repeated header inside the example block
            continue

        if section == "overlap":
            overlapgroepen.append(
                OrderedDict(
                    overlapgroep=first,
                    cluster=cells[1],
                    aantalEffecten=to_int(cells[2]),
                    effecten=split_list(cells[3]),
                    alpha=to_number(cells[4]),
                    methode=cells[5],
                    correctieNodig=(cells[6] or "").lower() == "ja",
                )
            )
        elif first == "TOTAAL":
            voorbeeld["totaal"] = OrderedDict(naieveSom=to_number(cells[2]), gecorrigeerd=to_number(cells[5]))
        elif first == "Overlapcorrectie":
            voorbeeld["overlapcorrectie"] = to_number(cells[5])
        else:
            voorbeeld["regels"].append(
                OrderedDict(
                    overlapgroep=first,
                    aantalBijdragen=to_int(cells[1]),
                    naieveSom=to_number(cells[2]),
                    dominante=to_number(cells[3]),
                    alpha=to_number(cells[4]),
                    gecorrigeerd=to_number(cells[5]),
                )
            )

    return OrderedDict(overlapgroepen=overlapgroepen, voorbeeld=voorbeeld)


def build_overlapoverzicht(ws):
    overlapgroepen = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        cells = [clean(c) for c in row] + [None] * 9
        if all(c is None for c in cells):
            continue
        overlapgroepen.append(
            OrderedDict(
                overlapgroep=cells[0],
                cluster=cells[1],
                aantalEffecten=to_int(cells[2]),
                effecten=split_list(cells[3]),
                correctiefactor=cells[4],
                methode=cells[5],
                correctieNodig=(cells[6] or "").lower() == "ja",
                overlapSterkte=cells[7],
                motivering=cells[8],
            )
        )
    return OrderedDict(
        toelichting=(
            "Overlap wordt niet financieel gecorrigeerd, ook niet bij optellen. Per overlapgroep staat "
            "met welke effecten een kostenpost overlapt en hoe sterk (hoog/middel/laag/geen). Wie "
            "bedragen van meerdere effecten optelt, rapporteert een som zonder overlapcorrectie en "
            "noemt deze groepen erbij."
        ),
        overlapgroepen=overlapgroepen,
    )


def build_parameters(wb):
    return [
        OrderedDict(
            id=slugify(row["parameter"]),
            parameter=row["parameter"],
            centraleWaarde=to_number(row.get("centrale_waarde")),
            centraleWaardeTekst=row.get("centrale_waarde"),
            peiljaar=row.get("peiljaar"),
            rangeLaag=to_number(row.get("range_laag")),
            rangeLaagTekst=row.get("range_laag"),
            rangeHoog=to_number(row.get("range_hoog")),
            rangeHoogTekst=row.get("range_hoog"),
            bron=row.get("bron"),
            gevoeligheid=(row.get("gevoeligheid") or "").lower() == "ja",
            opmerking=row.get("opmerking"),
        )
        for row in rows(wb[SHEETS["parameters"]])
    ]


def build_gevoeligheid(wb):
    """Sheet 10 ends with a free-text 'Interpretatie:' footer rather than a row."""
    scenarios, interpretatie = [], None
    for row in rows(wb[OPTIONAL_SHEETS["gevoeligheid"]]):
        driver = row.get("driver")
        if isinstance(driver, str) and driver.startswith("Interpretatie"):
            interpretatie = driver
            continue
        scenarios.append(
            OrderedDict(
                driver=driver,
                uitkomstMaat=row.get("uitkomst-maat"),
                laag=OrderedDict(waarde=row.get("laag_waarde"), uitkomst=to_number(row.get("laag_uitkomst"))),
                midden=OrderedDict(waarde=row.get("midden_waarde"), uitkomst=to_number(row.get("midden_uitkomst"))),
                hoog=OrderedDict(waarde=row.get("hoog_waarde"), uitkomst=to_number(row.get("hoog_uitkomst"))),
                toelichting=row.get("toelichting"),
            )
        )
    return OrderedDict(interpretatie=interpretatie, scenarios=scenarios)


def build_audit(wb):
    return [
        OrderedDict(
            onderdeel=row.get("onderdeel"),
            itemId=row.get("item_id"),
            probleem=row.get("probleem"),
            ernst=row.get("ernst"),
            voorgesteldeActie=row.get("voorgestelde_actie"),
            status=row.get("status"),
        )
        for row in rows(wb[SHEETS["audit"]])
    ]


def build_rekenregels(ws):
    return [
        OrderedDict(
            onderdeel=row.get("onderdeel"),
            parameter=row.get("parameter"),
            waarde=row.get("waarde"),
            bron=row.get("bron"),
            toelichting=row.get("toelichting"),
        )
        for row in rows(ws)
    ]


def build_organisatievragen(ws):
    return [
        OrderedDict(
            nummer=to_int(row.get("vraag_nummer")),
            vraag=row.get("vraag"),
            antwoordopties=row.get("antwoordopties"),
            soort=row.get("soort"),
            kenmerk=row.get("kenmerk"),
            invuller=row.get("invuller"),
            bron=row.get("bron"),
            toelichting=row.get("toelichting"),
        )
        for row in rows(ws)
    ]


def build_kwalificering(ws):
    """Stellingen die controleren of de doelgroep wordt bereikt; geen effect en niet gemonetariseerd."""
    return [
        OrderedDict(
            nummer=to_int(row.get("vraag_nummer")),
            stelling=row.get("stelling"),
            oorspronkelijkeVraag=row.get("oorspronkelijke_vraag"),
            schaal=row.get("schaal"),
            kenmerk=row.get("kenmerk_energiearmoede"),
            plaatsInVragenlijst=row.get("plaats_in_vragenlijst"),
            bron=row.get("bron"),
            letterlijkOvergenomen=ja_nee(row.get("letterlijk_overgenomen")),
            gebruik=row.get("gebruik"),
        )
        for row in rows(ws)
    ]


OPTIONAL_BUILDERS = {
    "rekenregels": build_rekenregels,
    "organisatievragen": build_organisatievragen,
    "kwalificering": build_kwalificering,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xlsx", required=True)
    parser.add_argument("--sector", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--released-at", required=True, help="ISO date, e.g. 2026-08-17")
    parser.add_argument("--out", required=True)
    # De standaardtekst beschrijft een document met bedragen. Een standaard die
    # niet monetariseert zou daarmee over zichzelf liegen, en meta.toelichting is
    # het eerste wat een consument leest.
    parser.add_argument("--toelichting", default=None)
    args = parser.parse_args()

    wb = openpyxl.load_workbook(args.xlsx, data_only=True)
    missing = [name for name in SHEETS.values() if name not in wb.sheetnames]
    if missing:
        raise SystemExit(f"workbook is missing required sheets: {missing}")

    effecten = build_effecten(wb, args.sector)

    document = OrderedDict(
        meta=OrderedDict(
            version=args.version,
            sector=args.sector,
            sectorLabel=SECTOR_LABELS.get(args.sector, args.sector.title()),
            releasedAt=args.released_at,
            source=f"Meetstandaard {SECTOR_LABELS.get(args.sector, args.sector)} (meetstandaard.xlsx)",
            generatedBy="tools/build-meetstandaard.py",
            toelichting=args.toelichting or (
                "Release candidate voor versie 1.0. De inhoud is compleet en intern geauditeerd "
                "(zie `audit`), maar nog niet extern gevalideerd; onderdelen gemarkeerd als "
                "'needs verification' (nv) kunnen in 1.0 nog wijzigen. Bedragen zijn indicatieve "
                "maatschappelijke kosten (negatief) of baten (positief) per persoon per jaar ten "
                "opzichte van de nullijn. Overlap tussen effecten wordt niet verrekend: elk bedrag is "
                "de som van alle proxyregels van dat niveau. Tel bedragen van verschillende effecten "
                "niet zonder meer op; `aggregatie` en `overlapSterkte` per proxy laten zien waar ze "
                "overlappen. Overdrachten (`waarvanOverdracht`) horen niet in een maatschappelijk totaal."
            ),
        ),
        effecten=effecten,
        bronnen=build_bronnen(wb),
        parameters=build_parameters(wb),
        aggregatie=build_aggregatie(wb),
    )
    # Op de plek waar het altijd stond, zodat een herbouw van een ouder document gelijk blijft.
    if OPTIONAL_SHEETS["gevoeligheid"] in wb.sheetnames:
        document["gevoeligheid"] = build_gevoeligheid(wb)
    document["audit"] = build_audit(wb)
    for key, sheet in OPTIONAL_SHEETS.items():
        if key != "gevoeligheid" and sheet in wb.sheetnames:
            document[key] = OPTIONAL_BUILDERS[key](wb[sheet])
    document["controle"] = build_controle(effecten)

    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(document, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    proxy_count = sum(len(n["proxies"]) for e in document["effecten"] for n in e["monetarisering"]["niveaus"])
    controle = document["controle"]
    print(
        f"Wrote {args.out}: {len(document['effecten'])} effecten, {proxy_count} proxyregels, "
        f"{len(document['bronnen'])} bronnen, {len(document['parameters'])} parameters"
    )
    for row in controle["somAfwijkingen"]:
        print(f"  warning: {row['effectId']} niveau {row['niveau']} total {row['totaleWaardeIndicatief']} != som {row['somProxybedragen']}")
    print(f"  {len(controle['nietGemonetariseerd'])} proxyregels zonder enkelvoudig geldbedrag")


if __name__ == "__main__":
    main()
