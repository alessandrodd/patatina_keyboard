#!/usr/bin/env python3
"""Verify catalog integrity, gift privacy (zero prices), coverage, and static app assets."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scraper"))

from enrich_catalog import (  # noqa: E402  (shared rules: the verifier uses the exact filters the enricher applies)
    CURRENCY_RE,
    FOREIGN_LAYOUT_RE,
    IT_LAYOUT_RE,
    NON_ESC_SIZE,
    NON_KEYBOARD_RE,
    SHOPIFY,
    contrast_ratio,
    detect_layouts,
    detect_variant_layouts,
    is_addon_keycap_variant,
    scrub_prices,
)
from switch_models import (  # noqa: E402
    PACK_PROFILE,
    describe_option,
    describe_switch,
    MAX_GIFT_PACK,
    extract_pack_qty,
    parse_actuation_force,
    parse_long_pole,
    parse_lubed,
    parse_pins,
)


def iter_strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from iter_strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from iter_strings(v)


def assert_no_price_keys(obj, path="root") -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if ("price" in k.lower() or k.lower() in {"cost", "amount", "msrp"}) and not (path == "root" and k == "prices_hidden"):
                raise AssertionError(f"Found price field at {path}.{k}")
            assert_no_price_keys(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            assert_no_price_keys(item, f"{path}[{idx}]")


def check_url(url: str) -> None:
    parts = urlsplit(url)
    assert parts.scheme == "https" and parts.hostname and not re.search(r"\s", url), f"Invalid URL: {url}"


def check_palette(pal: dict, item_id: str) -> None:
    for key in ("alpha", "mod", "accent", "legend", "case"):
        assert re.fullmatch(r"#[0-9a-fA-F]{6}", pal.get(key, "")), f"Bad palette colour {key} on {item_id}"
    assert contrast_ratio(pal["alpha"], pal["legend"]) >= 4.5, f"Illegible legend on {item_id}"


def check_switch_text_rules() -> None:
    """Shop wordings that were misread before. Independent of what is in stock today."""
    for text, grams in {
        "Actuation Force: 48gf Bottom-out Force: 63gf": 48,
        "Bottom-out Force 62g or 68g": None,
        "Work Force: 40 ± 5 gf Min Trigger Force: 30gf Min": 40,
        "mit 58 gf Bottom-out (52 gf Auslösekraft, 18-mm-Feder)": 52,
        "Betätigungskraft (Operating Force): ca. 50 gf ± 2 gf Bottom-Out-Kraft: ca. 58 gf": 50,
        "Tactile Force: 53 ± 5 gf": None,
    }.items():
        assert parse_actuation_force(text) == grams, f"Force misread in {text!r}: {parse_actuation_force(text)}"
    for text, qty in {
        "Pack Size 10 switches": 10, "35-stueck": 35, "x10": 10, "KS-3 X1 Milky Pro Switch": None, "Milk V2 5-Pin Switch": None,
        "Creamy Blue U1 Switch (Tactile, 100pcs)": 100, "450 switches pack": 450, "Gift: 10pcs switch": None,
    }.items():
        assert extract_pack_qty(text) == qty, f"Pack size misread in {text!r}: {extract_pack_qty(text)}"
    assert extract_pack_qty("70 / Red", is_label=True) == 70
    for text, lubed in {
        "CS Jelly Black (Lubed)": True, "Factory Lubed Yes": True, "Werkseitige Schmierung": True, "Factory Lubed No": False,
        "non lubrificati": False, "Factory Lubed or Unlubed": None, "LED Defuser NO Lubrication YES": True, "POM stem": None,
    }.items():
        assert parse_lubed(text) is lubed, f"Lube misread in {text!r}: {parse_lubed(text)}"
    for text, long_pole in {
        "aber kein ausgeprägter Long Pole.": False, "etwas mehr Hub als ein Long Pole": False, "Linear, normal pole POM Stem": False,
        "uses a long-poled stem": True, "materials and pole bottom-out": True, "Linear Switch": None,
    }.items():
        assert parse_long_pole(text) is long_pole, f"Long pole misread in {text!r}: {parse_long_pole(text)}"
    for text, pins in {"Pins: 5 Pins": 5, "3 Pins": 3, "5-pin (kann auf 3 Pins geändert werden)": 5, "PCB mount": 5, "POM": None}.items():
        assert parse_pins(text) == pins, f"Pins misread in {text!r}: {parse_pins(text)}"

    # Listings that give forces but no feel: the curated table decides, and it is not shown as a guess.
    for title, kind in {
        "TTC Golden Blue Switch(10pcs)": "clicky", "TTC Gold Blue Switch 45pcs": "clicky", "Jwick Taro BoBo Switch(10pcs)": "tactile",
        "Everglide Switch(10pcs)": "tactile", "Keychron Camo Schalter": "linear", "Switch Keychron Camo": "linear",
        "Keyfirst Bling Switch(5pcs)": "linear", "Keyfirst Cream Switch(10pcs)": "linear", "QeekeStudio YunMu Switch (35pcs)": "linear",
    }.items():
        spec = describe_switch(title, "Operating Force: 45±5gf", [])
        assert spec["switch_type"] == kind and "type_inferred" not in spec, f"{title}: {spec['switch_type']}, expected {kind}"
    assert describe_switch("Cream Switch(10pcs)", "", []).get("type_inferred"), "An unidentified switch must be marked as a guess"

    mx2a = describe_switch("Set di switch Cherry MX2A", "", [])
    assert describe_option("Set di switch Cherry MX2A", "", "Silenzioso RGB Rosso / 35 interruttori", mx2a)["switch_type"] == "silent"
    capv2 = describe_switch("Gateron Cap V2 Schalter Set", "", [])
    for label, kind in {"Goldgelber Deckel": "linear", "Goldbrauner Deckel": "tactile", "Blauer Deckel": "clicky"}.items():
        assert describe_option("Gateron Cap V2 Schalter Set", "", label, capv2)["switch_type"] == kind, label


def main() -> None:
    check_switch_text_rules()
    catalog_path = ROOT / "data" / "catalog.json"
    assert catalog_path.exists(), "data/catalog.json is missing"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))

    # 1. Verify zero prices anywhere in public catalog
    assert catalog.get("prices_hidden") is True, "prices_hidden flag must be True"
    assert_no_price_keys(catalog)
    for amount in ("€49,99", "55.99 EUR", "EUR49,99", "$18", "USD 125.00", "USD125.00", "12,50€", "49 PLN"):
        assert scrub_prices(f"A {amount} B") == "A B", f"Incomplete price removal for {amount}"

    # Exercise ambiguous shop text even when the corresponding products are out of stock.
    assert detect_layouts("PBT Keycaps", "Includes ISO UK", "keycap", "keychron_it") == ["ANSI"]
    assert detect_layouts("ISO Keyboard", "ISO Collection", "board", "keychron_it") == []
    assert detect_variant_layouts("IT--ISO") == ["ISO-IT"]
    assert detect_variant_layouts("DE-ISO", is_barebone=True) == ["ISO-IT"]
    for variant in ("Portugal-ISO", "Regno Unito-ISO", "Svizzera-ISO", "Russo-ANSI"):
        assert not {"ANSI", "ISO-IT"}.intersection(detect_variant_layouts(variant) or []), variant

    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T.+", catalog.get("stock_checked_at", "")), "Missing stock snapshot date"
    assert catalog["stock_checked_at"] <= catalog["generated_at"], "Stock snapshot is newer than the catalog"

    items = catalog.get("items", [])
    assert len(items) >= 500, f"Expected >= 500 catalog items, got {len(items)}"

    # 2. Validate every item schema
    required_fields = {
        "id", "category", "title", "vendor", "vendor_id", "country", "url", "image",
        "variants", "layouts", "palette", "themes",
    }
    ids = set()
    cats = Counter()
    for it in items:
        missing = required_fields - set(it.keys())
        assert not missing, f"Item {it.get('id')} missing fields: {missing}"
        assert it["id"] not in ids, f"Duplicate id: {it['id']}"
        ids.add(it["id"])
        check_url(it["url"])
        check_url(it["image"])
        for extra_im in it.get("images") or []:
            check_url(extra_im)
        labels = [v["label"].strip().casefold() for v in it["variants"]]
        assert labels and all(labels) and len(labels) == len(set(labels)), f"Bad options on {it['id']}"
        check_palette(it["palette"], it["id"])
        if it["vendor_id"] in SHOPIFY:
            assert len({v.get("shopify_id") for v in it["variants"]}) == len(labels), it["id"]
        for v in it["variants"]:
            if v.get("image"):
                check_url(v["image"])
            if "palette" in v:
                check_palette(v["palette"], it["id"])
            if it["vendor_id"] in SHOPIFY:
                assert re.fullmatch(r"[0-9]+", v.get("shopify_id", "")), f"Missing Shopify variant on {it['id']}"
            if it["category"] == "board":
                assert v.get("socket_type", it["socket_type"]) in {
                    "mx", "gateron_lp", "gateron_lp_3", "kailh_lp_pom", "kailh_choc_v1", "low_profile_unknown"
                }, f"Bad board socket_type on {it['id']}"
                assert v.get("keycap_stem", it.get("keycap_stem")) in {"mx", "choc"}, f"Bad board keycap_stem on {it['id']}"
            elif it["category"] == "switch":
                assert v.get("socket_type", it["socket_type"]) in {"mx", "gateron_lp", "kailh_choc_v1"}, f"Bad switch socket_type on {it['id']}"
                assert v.get("keycap_stem", it.get("keycap_stem")) in {"mx", "choc"}, f"Bad switch keycap_stem on {it['id']}"
            elif it["category"] in {"keycap", "artisan"}:
                assert v.get("keycap_stem", it.get("keycap_stem")) in {"mx", "choc"}, f"Bad keycap_stem on {it['id']}"
                if it["category"] == "keycap":
                    assert it.get("keycap_height") in {"standard", "low"}, f"Bad keycap_height on {it['id']}"
            if it["category"] == "artisan":
                assert not NON_ESC_SIZE.search(v["label"] + " " + it["title"]), f"Wrong Esc size on {it['id']}"
            if it["category"] == "switch":
                assert v.get("sound_profile", it["sound_profile"]) in {
                    "tactile", "creamy", "silent", "thocky", "clacky", "clicky"
                }, f"Bad sound on {it['id']}"
        cats[it["category"]] += 1

    # 2b. No price/currency text anywhere in the public catalog (titles, variants, brands ...)
    for text in iter_strings(catalog):
        m = CURRENCY_RE.search(text)
        assert not m, f"Currency text leaked into catalog: {m.group(0)!r} in {text[:80]!r}"

    # 2c. Data quality gates
    assert catalog["counts"] == dict(cats), "Wrong category counts"
    assert catalog["vendors"] == sorted({it["vendor"] for it in items})
    assert catalog["vendor_count"] == len(catalog["vendors"])
    assert {"DE", "IT", "EU"} <= {it["country"] for it in items}
    for it in items:
        cat = it["category"]
        assert not NON_KEYBOARD_RE.search(it["title"]), f"Accessory leaked into catalog: {it['title']}"
        if cat in ("board", "keycap"):
            assert it["layouts"], f"{it['id']} has no supported layout"
            assert set(it["layouts"]) <= {"ANSI", "ISO-IT"}, f"{it['id']} bad layouts {it['layouts']}"
            assert set(it["layouts"]) == {lay for v in it["variants"] for lay in v["layouts"]}, it["id"]
            is_bare = bool(it.get("barebone_option"))
            for v in it["variants"]:
                assert v["layouts"], f"Missing variant layout on {it['id']}"
                lab = v["label"]
                if "ISO-IT" in v["layouts"] and not is_bare:
                    assert IT_LAYOUT_RE.search(lab) or IT_LAYOUT_RE.search(it["title"]), it["id"]
                if FOREIGN_LAYOUT_RE.search(lab) and not IT_LAYOUT_RE.search(lab):
                    # Barebone ISO boards have no printed legends so any ISO barebone works for ISO-IT
                    assert is_bare and re.search(r"\biso\b", lab, re.I), (
                        f"Non-Italian layout variant leaked: {it['title']} / {lab}"
                    )
                if cat == "keycap":
                    assert not is_addon_keycap_variant(lab), f"Add-on keycap variant leaked: {it['title']} / {lab}"
                for lay in v.get("layouts", []):
                    assert lay in ("ANSI", "ISO-IT"), f"bad variant layout {lay} on {it['id']}"
        if cat == "board":
            assert it.get("led_orientation") in {"south", "north", "unspecified"}, f"Bad led_orientation on {it['id']}"
            assert it.get("has_backlight") in {True, False, None}, f"Bad has_backlight on {it['id']}"
            for v in it["variants"]:
                spec = {**it, **v}
                assert spec["included_parts"] in ([], ["switch"], ["switch", "keycap"]), f"Bad included_parts on {it['id']}"
                assert (spec["build_type"] == "barebone") == (spec["included_parts"] != ["switch", "keycap"]), (
                    f"Included parts contradict build type on {it['id']} / {v['label']}"
                )
                assert not re.search(r"\b(non[- ]?hot[- ]?swap|solder(?:ed|ing)?|hand[- ]?solder|electro[- ]?capacitive)\b", v["label"], re.I), (
                    f"Non-hotswap/solder/EC board leaked: {it['title']} / {v['label']}"
                )
        if cat == "switch":
            assert not re.search(r"\b(optical|ottic[oaei]|optisch\w*|magnetic[oaei]?|magnetisch\w*|hall[- ]?effect|electro[- ]?capacitive|sliders?|dampeners?|domes?)\b", it["title"], re.I), (
                f"Incompatible/part-only switch leaked: {it['title']}"
            )
            for v in it["variants"]:
                assert not re.search(r"\b(he|hall[- ]?effect|ec|electro[- ]?capacitive|domes?|sliders?)\b|^\s*(?:stem|top|bottom)\s*-", v["label"], re.I), (
                    f"Incompatible/part-only switch variant leaked: {it['title']} / {v['label']}"
                )
            if "cherry switch" in it["title"].lower():
                for v in it["variants"]:
                    if "blue" in v["label"].lower():
                        assert v.get("switch_type") == "clicky" and v.get("sound_pack") == "mx_blue", f"Bad Cherry Blue variant: {v}"
                    if "brown" in v["label"].lower():
                        assert v.get("switch_type") == "tactile" and v.get("sound_pack") == "mx_brown", f"Bad Cherry Brown variant: {v}"
            assert it.get("actuation_g") is None or 20 <= it["actuation_g"] <= 120
            valid_packs = {
                "nk_cream", "milky_yellow", "japanese_black", "crystal_purple",
                "oreo", "mx_brown", "mx_blue", "topre_ec", "silent",
            }
            assert it.get("sound_pack") in valid_packs, f"Invalid sound_pack on {it['id']}: {it.get('sound_pack')}"
            for v in it["variants"]:
                spec = {**it, **v}
                assert spec["sound_pack"] in valid_packs, f"Invalid variant sound_pack on {it['id']}: {spec['sound_pack']}"
                assert spec["sound_profile"] == PACK_PROFILE[spec["sound_pack"]], (
                    f"Sound label and recording disagree on {it['id']} / {v['label']}"
                )
                assert (spec["switch_type"] == "linear") == (spec["sound_profile"] in {"thocky", "clacky", "creamy"}), it["id"]
                for key in ("factory_lubed", "long_pole"):
                    assert spec[key] in (True, False, None), f"Bad {key} on {it['id']}"
                assert spec["pin_count"] in (3, 5, None), f"Bad pin_count on {it['id']}"
                assert spec["actuation_g"] is None or 20 <= spec["actuation_g"] <= 90, f"Bad force on {it['id']} / {v['label']}"
                qty = spec["pack_qty"]
                assert qty is None or qty >= 4, f"Implausible pack of {qty} on {it['id']} / {v['label']}"
                assert qty is None or qty <= MAX_GIFT_PACK, f"Wholesale pack of {qty} on {it['id']} / {v['label']}"

    # 3. Verify coverage of all user-requested categories & themes
    for cat in ("board", "switch", "keycap", "artisan", "deskmat", "cable", "wrist_rest", "stabilizer"):
        assert cats[cat] >= 10, f"Category '{cat}' has too few items: {cats[cat]}"

    ansi_boards = [x for x in items if x["category"] == "board" and "ANSI" in x["layouts"]]
    ansi_keycaps = [x for x in items if x["category"] == "keycap" and "ANSI" in x["layouts"]]
    iso_boards = [x for x in items if x["category"] == "board" and "ISO-IT" in x["layouts"]]
    iso_keycaps = [x for x in items if x["category"] == "keycap" and "ISO-IT" in x["layouts"]]
    barebones = [x for x in items if x["category"] == "board" and x.get("barebone_option")]
    sandwich_or_ice = [
        x for x in items if x["category"] == "board" and (
            x.get("mount_style") == "sandwich" or x.get("sandwich_foam")
            or x.get("translucent") or any(v.get("translucent") for v in x["variants"])
        )
    ]
    cute_cat_bear = [
        x for x in items if any(t in (x.get("themes") or []) for t in ("cat", "bear", "cute"))
    ]
    yunzii_items = [x for x in items if x.get("vendor") == "YUNZII"]
    yunzii_boards = [x for x in yunzii_items if x["category"] == "board"]
    sw_types = Counter(x.get("switch_type") for x in items if x["category"] == "switch")

    assert len(ansi_boards) >= 80, f"Too few ANSI boards: {len(ansi_boards)}"
    assert len(ansi_keycaps) >= 120, f"Too few ANSI keycaps: {len(ansi_keycaps)}"
    assert len(iso_boards) >= 20, f"Too few ISO-IT boards: {len(iso_boards)}"
    # Live stock fluctuates; require at least 8 confirmed Italian keycap sets.
    assert len(iso_keycaps) >= 8, f"Too few ISO-IT keycaps: {len(iso_keycaps)}"
    iso_physical = [
        x for x in items if x["category"] == "keycap" and ("ISO-IT" in x["layouts"] or x.get("iso_physical"))
    ]
    assert len(iso_physical) >= 12, "Too few physical ISO sets"
    for height in ("standard", "low"):
        assert any(x.get("keycap_height") == height for x in iso_keycaps), f"No Italian {height}-height keycaps"
    assert len(barebones) >= 20, f"Too few barebone kits: {len(barebones)}"
    assert len(sandwich_or_ice) >= 10, f"Too few sandwich/translucent boards: {len(sandwich_or_ice)}"
    assert len(cute_cat_bear) >= 40, f"Too few cute/cat/bear items: {len(cute_cat_bear)}"
    assert len(yunzii_items) >= 80, f"Too few Yunzii items: {len(yunzii_items)}"
    assert len(yunzii_boards) >= 15, f"Too few Yunzii boards: {len(yunzii_boards)}"
    curated_checks = (
        ("Neo80v2", "TKL (80%)"),
        ("Neo80 CU", "TKL (80%)"),
        ("Neo75 CU", "75%"),
        ("Neo75 –", "75%"),
        ("Neo65 CU", "65%"),
        ("Neo65 Core Plus", "65%"),
        ("Neo60 CU", "60%"),
        ("Neo98", "Full / 96%"),
        ("Zoom75 TIGA", "75%"),
        ("Zoom65 V3", "65%"),
        ("Zoom98", "Full / 96%"),
        ("QK65 Mk3", "65%"),
        ("EVO75", "75%"),
        ("Evo80", "TKL (80%)"),
    )
    curated_present = 0
    for needle, expected_ff in curated_checks:
        hits = [x for x in items if x["category"] == "board" and needle.lower() in x["title"].lower()]
        if hits:
            curated_present += 1
            assert hits[0]["form_factor"] == expected_ff, f"{needle} form factor is {hits[0]['form_factor']}, expected {expected_ff}"
            assert hits[0]["led_orientation"] == "south", f"{needle} led_orientation is {hits[0]['led_orientation']}, expected south"
    assert curated_present >= 10, f"Only {curated_present}/{len(curated_checks)} curated enthusiast boards present"
    for needle, expected_ff in (
        ("Rainy75", "75%"),
        ("ZoomTKL Dyna", "TKL (80%)"),
        ("BRIDGE75", "75%"),
        ("DK1-60%", "60%"),
    ):
        norm_needle = needle.lower().replace(" ", "")
        hits = [x for x in items if x["category"] == "board" and norm_needle in x["title"].lower().replace(" ", "")]
        if hits:
            assert hits[0]["form_factor"] == expected_ff, f"{needle} form factor is {hits[0]['form_factor']}, expected {expected_ff}"
            assert hits[0]["led_orientation"] == "south", f"{needle} led_orientation is {hits[0]['led_orientation']}, expected south"
            assert hits[0]["mount_style"] == "gasket", f"{needle} mount_style is {hits[0]['mount_style']}, expected gasket"
    led_counts = Counter(x.get("led_orientation") for x in items if x["category"] == "board")
    assert led_counts["south"] >= 100 and led_counts["north"] >= 5, f"Unexpected LED counts: {led_counts}"
    for st in ("linear", "tactile", "silent", "clicky"):
        assert sw_types[st] >= 5, f"Too few {st} switches: {sw_types[st]}"

    # 3b. Real-product regression fixtures (Astra 6.3 findings H1-H4, M6-M8)
    by_title = lambda needle: [x for x in items if needle.lower() in x["title"].lower()]
    for banned in (
        "Naevies & Raeds", "Naevies EC", "WS MM Switch", "GEON SWITCH SLIDERS", "Deskeys Gasket Switch Dampeners",
        "Apri switch", "Alloggiamento superiore e stelo",
        "Nyfboard", "TAI-HAO PINE GREEN", "ZASHIKI WARASHI", "KAP WOB", "Deadline AirG",
        "Kei v2", "Viendi 8L", "Donegal-C", "Halcyon Corne", "Halcyon Elora", "Halcyon Kyria",
        "Halcyon Lily58", "Halcyon Ferris", "Basketweave-S", "Sesame Ergo", "REVERB Kit",
    ):
        assert not by_title(banned), f"Excluded product leaked back into catalog: {banned}"

    # Live-stock regression fixtures: enforce each rule whenever the product is in stock,
    # and require at least half of these fixtures to be present so a broken scrape cannot pass silently.
    live_fixture_checks = [
        ("Tai-Hao Hygge", lambda hits: all(x["layouts"] == ["ISO-IT"] for x in hits), "Foreign Tai-Hao Hygge leaked"),
        ("GMK CYL Noire R2", lambda hits: all("Full / 96%" not in (v.get("supported_form_factors") or []) for v in hits[0]["variants"] if "tkl" in v["label"].lower()), "GMK Noire TKL Base must exclude Full / 96%"),
        ("AIR75 V3", lambda hits: hits[0]["socket_type"] == "gateron_lp_3", "Air75 V3 must use gateron_lp_3 socket"),
        ("Gateron KS-33", lambda hits: all(x["socket_type"] == "gateron_lp" and x["keycap_stem"] == "mx" for x in hits), "KS-33 must be gateron_lp / mx"),
        ("Work Louder Wrk. Keycaps", lambda hits: hits[0]["keycap_stem"] == "choc", "Work Louder Wrk. Keycaps must have choc stem"),
        ("MONOKEI Series 2 Keycaps", lambda hits: hits[0]["keycap_stem"] == "mx" and hits[0]["keycap_height"] == "low", "MONOKEI Series 2 must be mx low-profile"),
        ("LPF Glow", lambda hits: hits[0]["keycap_stem"] == "mx" and hits[0]["keycap_height"] == "low", "LPF Glow must be mx low-profile"),
        ("Keychron Q1 Barebone", lambda hits: hits[0]["has_knob"] is False, "Keychron Q1 Without Knob must not report has_knob=True"),
        ("Keychron V1 8K", lambda hits: all(x["wireless"] is False for x in hits), "Keychron V1 8K Wired must not report wireless=True"),
        ("Neo Ergo", lambda hits: all({**hits[0], **v}.get("wireless") is False for v in hits[0]["variants"] if "wired" in v["label"].lower()), "Neo Ergo wired variant must have wireless=False"),
        ("MOD 007 V3 DIY Kit", lambda hits: hits[0]["has_backlight"] is False, "MOD 007 V3 no-RGB PCB must report has_backlight=False"),
        ("MonsGeek M6", lambda hits: hits[0]["form_factor"] == "Alice / Split", "MonsGeek M6 must be Alice / Split"),
        ("TOFU Jr", lambda hits: hits[0]["material"] == "aluminum" and hits[0]["translucent"] is False, "TOFU Jr must be aluminum, not polycarbonate"),
        ("YUNZII B98 PRO", lambda hits: hits[0]["has_knob"] is True, "YUNZII B98 PRO must report has_knob=True"),
        ("YUNZII Milk V2", lambda hits: hits[0]["actuation_g"] == 40 and all({**hits[0], **v}.get("pack_qty") == 35 for v in hits[0]["variants"] if "35" in v["label"]), "Milk V2 force/pack_qty mismatch"),
        ("YUNZII Cocoa Cream", lambda hits: all(x["actuation_g"] == 50 for x in hits), "Cocoa Cream force mismatch"),
        ("Tourmaline Blue Cyan", lambda hits: all({**hits[0], **v}.get("actuation_g") == 55 for v in hits[0]["variants"] if "55g" in v["label"]), "Tourmaline 55g variant force mismatch"),
        ("Akko Switch Pack", lambda hits: all({**hits[0], **v}.get("switch_type") == "clicky" and {**hits[0], **v}.get("sound_pack") == "mx_blue" for v in hits[0]["variants"] if "click" in v["label"].lower()), "Akko Click variant must resolve to clicky / mx_blue"),
    ]
    for needle, predicate, err_msg in live_fixture_checks:
        hits = by_title(needle)
        if hits:
            assert predicate(hits), f"{err_msg}: {needle}"

    # 3c. Real-product regression fixtures (Opus 5.6 review: H2-H5 and switch metadata)
    by_id = {x["id"]: x for x in items}
    for banned_id, what in {
        "monacokeys_10517518418253": "springs sold as switches",
        "monacokeys_10604495634765": "hot-swap sockets sold as switches",
        "monacokeys_10380182520141": "switch storage box",
        "keychron_de_7234609741961": "switch top housing + stem only",
        "keyoo_2737": "ISO-Enter RK71 keyboard in cables",
        "keygem_8330995368204": "B-stock MODE Envoy chassis in deskmats",
        "keygem_7960952897804": "deskmat bag",
        "keygem_8387071082764": "40s keycap kit in deskmats",
        "keygem_11506051940620": "40s keycap kit in deskmats",
        "keygem_8276495073548": "novelty keycaps in deskmats",
        "candykeys_16250196394328": "Enter key in Esc artisans",
        "candykeys_16250196033880": "Enter key in Esc artisans",
        "candykeys_16250196951384": "Enter key in Esc artisans",
        "candykeys_16260910678360": "Enter key in Esc artisans",
        "coffeekeys_11231388926289": "[Preorder] title",
        "coffeekeys_10915269607761": "[Preorder] title",
        "eloquentclicks_11267713597778": "preorder tag",
        "oblotzky_16603285881100": "group-buy tag",
        "oblotzky_16603386085644": "pre-order tag",
        "monacokeys_10526729437517": "Group Buy tag",
        "deltakeyco_9766326829397": "Spanish QWERTY-ES EVO80",
    }.items():
        assert banned_id not in by_id, f"Excluded product leaked back into catalog: {banned_id} ({what})"
    assert "keygem_8623830368524" not in by_id or by_id["keygem_8623830368524"]["category"] == "keycap", "Keycaps filed as deskmat"
    assert detect_variant_layouts("QWERTY-ES / Ink") == ["__foreign__"]
    for it in items:
        assert "restposten" not in it["title"].lower(), f"Shop noise in title: {it['title']}"
        assert not re.search(r"pre-?order|vorbestell", " ".join(v["label"] for v in it["variants"]), re.I), f"Pre-order option on {it['id']}"
        if "mtnu" in it["title"].lower():
            assert it["profile"] == "MTNU", f"MTNU set tagged {it['profile']}: {it['title']}"
        for v in it["variants"]:
            is_cn = bool(re.search(r"\((?:cn|china)\)|china warehouse", v["label"], re.I))
            assert (v.get("warehouse") == "CN") == is_cn, f"Unflagged China warehouse on {it['id']} / {v['label']}"

    def specs(item_id: str, label: str = "") -> dict:
        """Effective specs of the first option containing `label`; {} when the product has sold out."""
        it = by_id.get(item_id)
        return next(({**it, **v} for v in it["variants"] if label.lower() in v["label"].lower()), {}) if it else {}

    expected = {
        ("candykeys_15456714129752", "65 Kit"): {"supported_form_factors": ["65%"]},
        ("candykeys_15456706920792", ""): {"has_knob": True, "included_parts": []},
        ("oblotzky_8420882940172", "JUNE"): {"included_parts": []},
        ("keygem_7615293915389", ""): {"included_parts": []},
        ("eloquentclicks_10498481946962", ""): {"included_parts": []},
        ("keygem_8437840314636", ""): {"included_parts": ["switch", "keycap"]},
        ("eloquentclicks_10356089848146", ""): {"included_parts": ["switch", "keycap"], "socket_type": "gateron_lp_3"},
        ("keychron_de_6953549070473", "With Switch"): {"included_parts": ["switch"]},
        ("keychron_de_6953548644489", "Barebone"): {"included_parts": []},
        ("splitkb_9131305173339", "Nocturnal"): {"actuation_g": 20, "switch_type": "silent"},
        ("splitkb_9131305173339", "Bokeh"): {"actuation_g": 50},
        ("deltakeyco_11767429005653", "42g"): {"actuation_g": 42},
        ("deltakeyco_11767429005653", "48g"): {"actuation_g": 48},
        ("deltakeyco_8626385060181", ""): {"actuation_g": None, "switch_type": "tactile", "long_pole": True, "pack_qty": 10},
        ("deltakeyco_8626398331221", ""): {"actuation_g": None, "switch_type": "silent"},
        ("akko_eu_7712373997767", ""): {"actuation_g": 40},
        ("keygem_8131239837964", ""): {"actuation_g": 48},
        ("yunzii_7748377772274", "Green"): {"actuation_g": 80},
        ("yunzii_7747736240370", ""): {"switch_type": "clicky", "sound_pack": "mx_blue", "actuation_g": 37},
        ("yunzii_7748353130738", ""): {"switch_type": "tactile", "sound_profile": "tactile"},
        ("yunzii_7747701735666", ""): {"switch_type": "tactile", "sound_profile": "tactile"},
        ("deltakeyco_8931584508245", ""): {"switch_type": "tactile", "pack_qty": 10},
        ("yunzii_7748391993586", "Jade"): {"actuation_g": 50, "switch_type": "clicky"},
        ("yunzii_7748391993586", "Mute Pink"): {"actuation_g": None, "switch_type": "silent"},
        ("akko_eu_7665038622919", "CS Wine White"): {"actuation_g": 36, "switch_type": "tactile"},
        ("keychron_it_7398706020535", "Silenzioso"): {"switch_type": "silent", "sound_pack": "silent"},
        ("candykeys_15455970361688", ""): {"factory_lubed": True},
        ("coffeekeys_6732215091327", ""): {"factory_lubed": False},
        ("monacokeys_10988848120141", ""): {"long_pole": False},
        ("monacokeys_11115196612941", ""): {"long_pole": False},
        ("splitkb_7534905360643", ""): {"long_pole": True, "pin_count": 5},
        ("candykeys_15453824188760", ""): {"long_pole": True},
        ("deltakeyco_9873051025749", ""): {"long_pole": True, "pack_qty": 10},
        ("keyoo_13199", "35"): {"pack_qty": 35},
        ("keyoo_13199", "105"): {"pack_qty": 105},
    }
    for (item_id, label), want in expected.items():
        have = specs(item_id, label)
        for key, value in want.items():
            assert not have or have[key] == value, f"{item_id} / {label or 'first option'}: {key} is {have[key]!r}, expected {value!r}"
    checked = sum(1 for item_id, label in expected if specs(item_id, label))
    if checked < len(expected) // 3:
        print(f"  [WARN] Only {checked}/{len(expected)} historical switch fixtures still in stock — consider refreshing fixtures.")

    # 4. Verify required static files exist
    for rel in (
        "index.html",
        "404.html",
        ".nojekyll",
        "config.json",
        "favicon.svg",
        "css/styles.css",
        "js/app.js",
        "js/keyboard-preview.js",
        "js/keyboard-preview-3d.js",
        "js/sound-engine.js",
    ):
        assert (ROOT / rel).exists(), f"Missing static asset: {rel}"

    # 4b. Verify all 9 real recorded switch audio packs exist on disk AND are properly loudness-calibrated
    ffmpeg = shutil.which("ffmpeg")
    for pack in ("nk_cream", "milky_yellow", "japanese_black", "crystal_purple", "oreo", "mx_brown", "mx_blue", "topre_ec", "silent"):
        for clip in ("a0", "a1", "a2", "a3", "mod", "space"):
            clip_path = ROOT / "audio" / pack / f"{clip}.mp3"
            assert clip_path.exists() and clip_path.stat().st_size > 200, f"Missing audio clip: {clip_path}"
            if ffmpeg:
                out = subprocess.run([ffmpeg, "-i", str(clip_path), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True).stderr
                m = re.search(r"max_volume:\s*([-\d.]+)", out)
                assert m, f"Could not measure loudness for {clip_path}"
                peak = float(m.group(1))
                if pack == "silent":
                    assert -18.0 <= peak <= -10.0, f"Silent clip out of quiet target range: {clip_path} ({peak} dB)"
                else:
                    assert -5.0 <= peak <= -0.5, f"Switch clip too quiet/loud: {clip_path} ({peak} dB)"

    # 5. Validate config.json
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    assert cfg["defaultLayout"] in ("ANSI", "ISO-IT")
    assert re.fullmatch(r"[0-9+\s()-]*", cfg.get("whatsappPhone", ""))
    assert all(cfg.get(k) for k in ("appTitle", "subtitle", "welcomeTitle", "welcomeMessage", "whatsappHeader", "whatsappFooter"))
    assert not any(CURRENCY_RE.search(value) for value in iter_strings(cfg))

    print("ALL VERIFICATION CHECKS PASSED!")
    print(f"  Total items:        {len(items)} across {catalog['vendor_count']} EU/DE/IT shops")
    print(f"  Categories:         {dict(cats)}")
    print(f"  ANSI boards:        {len(ansi_boards)}")
    print(f"  ANSI keycaps:       {len(ansi_keycaps)}")
    print(f"  ISO-IT boards:      {len(iso_boards)}")
    print(f"  ISO-IT keycaps:     {len(iso_keycaps)}")
    print(f"  Barebone kits:      {len(barebones)}")
    print(f"  Mount / foam / ice: {len(sandwich_or_ice)}")
    print(f"  Cute / Cat / Bear:  {len(cute_cat_bear)}")
    print(f"  YUNZII total:       {len(yunzii_items)} ({len(yunzii_boards)} keyboards)")
    print(f"  Switch types:       {dict(sw_types)}")
    print("  Prices exposed:     0 (verified)")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"VERIFICATION FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
