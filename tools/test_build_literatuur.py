"""Tests voor build-literatuur.py — run: python3 -m unittest tools/test_build_literatuur.py"""
import importlib.util
import pathlib
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("bl", pathlib.Path(__file__).with_name("build-literatuur.py"))
bl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bl)

BRON = """# Card, Kluve & Weber (2018) — What works? A meta analysis of recent active labor market program evaluations

**Samenvatting**: Meta-analyse van 207 studies.

**Bronnen**:
- Card, D., Kluve, J., & Weber, A. (2018). What works? Journal of the European Economic Association, 16(3), 894–931.
- DOI: <https://doi.org/10.1093/jeea/jvx028>
- Lokaal: `raw/effecten-bronnen/19-participatieladder/card.pdf`

---

## Categorie
- **Type**: Samenhang
- **Primair gebruikt in**: [[effect-participatieladder]], [[effect-zelfvertrouwen]]

## Kernpunten
- Programma's met training werken op lange termijn beter.
- Effecten groeien na 2–3 jaar.

## Methodiek (kort)
Meta-analyse.
"""


def maak_kennisbank(tmp):
    d = pathlib.Path(tmp) / "wetenschappelijk" / "19-participatieladder"
    d.mkdir(parents=True)
    (d / "bron-card-2018.md").write_text(BRON, encoding="utf-8")
    return pathlib.Path(tmp)


RIJ = {"bestand": "wetenschappelijk/19-participatieladder/bron-card-2018.md", "voorstel": "niet-openbaar",
       "voorstel_waarom": "achter betaalmuur", "openbaarheid": "", "openbaarheid_waarom": "", "bewijsniveau": "",
       "bevestigd_door": "", "bevestigd_op": ""}


class TestLezen(unittest.TestCase):
    def test_leest_titel_jaar_referentie_url_soort_effecten_kernpunten(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank(tmp)
            b = bl.lees_bron(kb, "wetenschappelijk/19-participatieladder/bron-card-2018.md", "arbeidsparticipatie")
        self.assertEqual(b["jaar"], 2018)
        self.assertTrue(b["referentie"].startswith("Card, D., Kluve, J., & Weber, A. (2018)"))
        self.assertEqual(b["url"], "https://doi.org/10.1093/jeea/jvx028")
        self.assertEqual(b["soort"], "Samenhang")
        self.assertEqual(b["effecten"], ["arbeidsparticipatie:participatieladder", "arbeidsparticipatie:zelfvertrouwen"])
        self.assertEqual(len(b["kernpunten"]), 2)

    def test_lokale_paden_komen_nergens_in_de_uitvoer(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank(tmp)
            doc = bl.bouw("arbeidsparticipatie", "0.1", kb, [dict(RIJ)], "2026-11-30")
        self.assertNotIn("raw/", str(doc))
        self.assertNotIn("Lokaal", str(doc))


class TestOpenbaarheid(unittest.TestCase):
    def bouw(self, **rij):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank(tmp)
            return bl.bouw("arbeidsparticipatie", "0.1", kb, [dict(RIJ, **rij)], "2026-11-30")

    def test_A1_een_voorstel_zonder_bevestiging_is_niet_openbaar_en_wordt_geteld(self):
        doc = self.bouw(voorstel="openbaar")
        [b] = doc["literatuur"]
        self.assertEqual(b["openbaarheid"], "niet-openbaar")
        self.assertEqual(b["openbaarheidBron"]["waarom"], "niet vastgelegd")
        self.assertEqual(doc["meta"]["tellers"]["nietVastgelegd"], 1)

    def test_A2_niet_openbaar_en_alleen_verwijzing_zonder_kernpunten(self):
        for o in ("niet-openbaar", "alleen-verwijzing"):
            doc = self.bouw(openbaarheid=o, openbaarheid_waarom="x", bevestigd_door="Gijs", bevestigd_op="2026-11-30")
            [b] = doc["literatuur"]
            self.assertEqual(b["openbaarheid"], o)
            self.assertNotIn("kernpunten", b)

    def test_bevestigd_openbaar_krijgt_kernpunten_en_bewijsniveau(self):
        doc = self.bouw(openbaarheid="openbaar", openbaarheid_waarom="OA gold, cc-by", bewijsniveau="4", bevestigd_door="Gijs", bevestigd_op="2026-11-30")
        [b] = doc["literatuur"]
        self.assertEqual(b["openbaarheid"], "openbaar")
        self.assertEqual(b["bewijsniveau"], 4)
        self.assertEqual(b["openbaarheidBron"], {"waarom": "OA gold, cc-by", "door": "Gijs", "op": "2026-11-30"})
        self.assertEqual(len(b["kernpunten"]), 2)
        self.assertEqual(doc["meta"]["tellers"]["openbaar"], 1)

    def test_ongeldige_openbaarheid_of_bewijsniveau_breekt_de_build(self):
        with self.assertRaises(ValueError):
            self.bouw(openbaarheid="gratis", bevestigd_door="Gijs", bevestigd_op="2026-11-30")
        with self.assertRaises(ValueError):
            self.bouw(openbaarheid="openbaar", bewijsniveau="7", bevestigd_door="Gijs", bevestigd_op="2026-11-30")

    def test_een_niet_commerciele_licentie_kan_niet_openbaar_zijn(self):
        # Besluit 2026-12-01: NC telt niet als openbaar (de Deccos-app is een betaald product).
        for waarom in ("OA gold, cc-by-nc", "CC BY-NC-SA 3.0 IGO", "cc-by-nc-nd"):
            with self.assertRaises(ValueError):
                self.bouw(openbaarheid="openbaar", openbaarheid_waarom=waarom, bevestigd_door="Gijs", bevestigd_op="2026-12-01")
        doc = self.bouw(openbaarheid="openbaar", openbaarheid_waarom="OA gold, cc-by", bevestigd_door="Gijs", bevestigd_op="2026-12-01")
        self.assertEqual(doc["literatuur"][0]["openbaarheid"], "openbaar")

    def test_een_bron_zonder_rij_in_het_csv_breekt_de_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank(tmp)
            with self.assertRaises(ValueError):
                bl.bouw("arbeidsparticipatie", "0.1", kb, [], "2026-11-30")


EA_NIEUW = """# Bron: Grey e.a. (2017) – The short-term health and psychosocial impacts of domestic energy efficiency investments

**Samenvatting**: Gecontroleerde voor- en nameting.
**bron_id**: C-147
**Referentie**: Grey, C. N. B., & Poortinga, W. (2017). The short-term health impacts. *BMC Public Health*, 17(1), 140.
**DOI**: <https://doi.org/10.1186/s12889-017-4075-4>
**Bestand**: Grey e.a. - 2017 - The short-term health.pdf
**Type bron**: wetenschappelijk artikel (quasi-experimenteel)
**Relevant voor**: [[../effecten/financiele-gezondheid]], [[../effecten/woontevredenheid]]
**Laatst bijgewerkt**: 2026-12-01

## Kernpunten
- Minder financiële problemen (abstract).
- Meer thermische tevredenheid (abstract).

## Hoe relevant voor de meetstandaard
Direct bewijs.
"""

# Oudere vorm in dezelfde map: geen Referentie- of DOI-veld, referentie onder '## APA-referentie', kopje 'Kernbevindingen',
# opsommingen die over meer regels doorlopen.
EA_OUD = """# Bron: The Cost of Poor Housing (Simetrica-Jacobs, 2022)

**Samenvatting**: Waardeert de impact van slechte woonomstandigheden.
**bron_id**: S-08
**Bestand**: Simetrica Jacobs - 2022 - The Cost of Poor Housing.pdf
**Type bron**: onderzoeksrapport (wellbeing-waardering).
**Relevant voor**: [[../effecten/woontevredenheid]]

## Kernbevindingen (met paginanummers)

- Gezondheidsrisico's in woningen kosten de NHS
  £ 1,4 miljard per jaar (p. 4).
- Koude woning gewaardeerd via welbevinden (tabel p. 6).

## APA-referentie

Simetrica-Jacobs (2022). *The Cost of Poor Housing.*

## Gerelateerde pagina's
- [[overzicht-bronnen]]
"""


def maak_kennisbank_ea(tmp):
    d = pathlib.Path(tmp) / "bronnen"
    d.mkdir(parents=True)
    (d / "grey-e-a-2017-wales.md").write_text(EA_NIEUW, encoding="utf-8")
    (d / "simetrica-2022-poor-housing.md").write_text(EA_OUD, encoding="utf-8")
    (d / "overzicht-bronnen.md").write_text("# Overzicht bronnen\n\nIndex.\n", encoding="utf-8")
    return pathlib.Path(tmp)


def rij_ea(bestand, **extra):
    return dict(RIJ, bestand=bestand, **extra)


class TestEnergiearmoede(unittest.TestCase):
    """De Kennisbank van energiearmoede: wiki/bronnen/*.md, met 'Relevant voor' in plaats van een Categorie-sectie."""

    def test_vindt_de_bronnen_en_slaat_het_overzicht_over(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            self.assertEqual(bl.bestanden_in(kb, "energiearmoede"),
                             ["bronnen/grey-e-a-2017-wales.md", "bronnen/simetrica-2022-poor-housing.md"])

    def test_leest_de_nieuwe_notitievorm(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            b = bl.lees_bron(kb, "bronnen/grey-e-a-2017-wales.md", "energiearmoede")
        self.assertEqual(b["titel"], "Grey e.a. (2017) – The short-term health and psychosocial impacts of domestic energy efficiency investments")
        self.assertEqual(b["jaar"], 2017)
        self.assertTrue(b["referentie"].startswith("Grey, C. N. B., & Poortinga, W. (2017)"))
        self.assertEqual(b["url"], "https://doi.org/10.1186/s12889-017-4075-4")
        self.assertEqual(b["soort"], "wetenschappelijk artikel (quasi-experimenteel)")
        self.assertEqual(b["effecten"], ["energiearmoede:financiele-gezondheid", "energiearmoede:woontevredenheid"])
        self.assertEqual(b["kernpunten"], ["Minder financiële problemen (abstract).", "Meer thermische tevredenheid (abstract)."])

    def test_leest_de_oudere_notitievorm(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            b = bl.lees_bron(kb, "bronnen/simetrica-2022-poor-housing.md", "energiearmoede")
        self.assertEqual(b["jaar"], 2022)
        self.assertEqual(b["referentie"], "Simetrica-Jacobs (2022). *The Cost of Poor Housing.*")
        self.assertIsNone(b["url"])
        self.assertEqual(b["soort"], "onderzoeksrapport (wellbeing-waardering)")
        self.assertEqual(b["effecten"], ["energiearmoede:woontevredenheid"])
        self.assertEqual(b["kernpunten"][0], "Gezondheidsrisico's in woningen kosten de NHS £ 1,4 miljard per jaar (p. 4).")

    def test_bouwt_het_register_zonder_lokale_bestandsnamen(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            rijen = [rij_ea("bronnen/grey-e-a-2017-wales.md", openbaarheid="openbaar", openbaarheid_waarom="cc-by",
                            bewijsniveau="2", bevestigd_door="Gijs", bevestigd_op="2026-12-02"),
                     rij_ea("bronnen/simetrica-2022-poor-housing.md")]
            doc = bl.bouw("energiearmoede", "0.1", kb, rijen, "2026-12-02")
        self.assertEqual([b["id"] for b in doc["literatuur"]], ["LIT-grey-e-a-2017-wales", "LIT-simetrica-2022-poor-housing"])
        self.assertEqual(doc["literatuur"][0]["kernpunten"], ["Minder financiële problemen (abstract).", "Meer thermische tevredenheid (abstract)."])
        self.assertNotIn("kernpunten", doc["literatuur"][1])
        self.assertIn("wiki/bronnen", doc["meta"]["bron"])
        self.assertNotIn(".pdf", str(doc))

    def test_de_aliassen_van_arbeidsparticipatie_gelden_hier_niet(self):
        # In arbeidsparticipatie heet het effect 'integratie-nieuwkomers'; in energiearmoede gewoon 'integratie'.
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            p = kb / "bronnen" / "grey-e-a-2017-wales.md"
            p.write_text(EA_NIEUW.replace("effecten/woontevredenheid", "effecten/integratie"), encoding="utf-8")
            b = bl.lees_bron(kb, "bronnen/grey-e-a-2017-wales.md", "energiearmoede")
        self.assertEqual(b["effecten"], ["energiearmoede:financiele-gezondheid", "energiearmoede:integratie"])
        self.assertEqual(bl.uid_van("arbeidsparticipatie", "integratie"), "arbeidsparticipatie:integratie-nieuwkomers")

    def test_een_onbekend_effect_breekt_de_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            kb = maak_kennisbank_ea(tmp)
            p = kb / "bronnen" / "grey-e-a-2017-wales.md"
            p.write_text(EA_NIEUW.replace("effecten/woontevredenheid", "effecten/bestaat-niet"), encoding="utf-8")
            with self.assertRaises(ValueError):
                bl.bouw("energiearmoede", "0.1", kb, [rij_ea("bronnen/grey-e-a-2017-wales.md"),
                                                      rij_ea("bronnen/simetrica-2022-poor-housing.md")], "2026-12-02")


if __name__ == "__main__":
    unittest.main()
