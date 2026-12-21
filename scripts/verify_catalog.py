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


def main() -> None:
    catalog_path = ROOT / "data" / "catalog.json"
    assert catalog_path.exists(), "data/catalog.json is missing"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))

    # 1. Verify zero prices anywhere in public catalog
    assert catalog.get("prices_hidden") is True, "prices_hidden flag must be True"
    assert_no_price_keys(catalog)
    for amount in ("€49,99", "55.99 EUR", "$18", "USD 125.00", "12,50€"):
        assert scrub_prices(f"A {amount} B") == "A B", f"Incomplete price removal for {amount}"

    # Exercise ambiguous shop text even when the corresponding products are out of stock.
    assert detect_layouts("PBT Keycaps", "Includes ISO UK", "keycap", "keychron_it") == ["ANSI"]
    assert detect_layouts("ISO Keyboard", "ISO Collection", "board", "keychron_it") == []
    assert detect_variant_layouts("IT--ISO") == ["ISO-IT"]
    assert detect_variant_layouts("DE-ISO", is_barebone=True) == ["ISO-IT"]
    for variant in ("Portugal-ISO", "Regno Unito-ISO", "Svizzera-ISO", "Russo-ANSI"):
        assert not {"ANSI", "ISO-IT"}.intersection(detect_variant_layouts(variant) or []), variant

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
            if it["category"] in {"board", "switch", "keycap", "artisan"}:
                assert v.get("socket_type", it["socket_type"]) in {"mx", "low_profile", "choc"}, it["id"]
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
            for v in it["variants"]:
                assert not re.search(r"\bnon[- ]?hot[- ]?swap\b", v["label"], re.I), f"Non-hotswap board leaked: {it['title']} / {v['label']}"
        if cat == "switch":
            assert not re.search(r"\b(optical|ottic[oaei]|optisch\w*|magnetic[oaei]?|magnetisch\w*|hall[- ]?effect)\b", it["title"], re.I), (
                f"Non-MX optical/magnetic switch leaked: {it['title']}"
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
                if "sound_pack" in v:
                    assert v["sound_pack"] in valid_packs, f"Invalid variant sound_pack on {it['id']}: {v['sound_pack']}"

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
    # The cache contains 14 confirmed IT sets. Generic ISO Enter support alone does not supply Italian legends.
    assert len(iso_keycaps) >= 14, f"Too few ISO-IT keycaps: {len(iso_keycaps)}"
    iso_physical = [
        x for x in items if x["category"] == "keycap" and ("ISO-IT" in x["layouts"] or x.get("iso_physical"))
    ]
    assert len(iso_physical) >= 15, "Too few physical ISO sets"
    for socket in ("mx", "low_profile"):
        assert any(x["socket_type"] == socket for x in iso_keycaps), f"No Italian keycaps for {socket}"
    assert len(barebones) >= 20, f"Too few barebone kits: {len(barebones)}"
    assert len(sandwich_or_ice) >= 15, f"Too few sandwich/translucent boards: {len(sandwich_or_ice)}"
    assert len(cute_cat_bear) >= 40, f"Too few cute/cat/bear items: {len(cute_cat_bear)}"
    assert len(yunzii_items) >= 100, f"Too few Yunzii items: {len(yunzii_items)}"
    assert len(yunzii_boards) >= 20, f"Too few Yunzii boards: {len(yunzii_boards)}"
    rainy75 = [x for x in items if x["category"] == "board" and "rainy75" in x["title"].lower().replace(" ", "")]
    assert rainy75 and rainy75[0]["led_orientation"] == "south" and rainy75[0]["mount_style"] == "gasket", "Missing/mis-tagged Rainy75"
    led_counts = Counter(x.get("led_orientation") for x in items if x["category"] == "board")
    assert led_counts["south"] >= 100 and led_counts["north"] >= 5, f"Unexpected LED counts: {led_counts}"
    for st in ("linear", "tactile", "silent", "clicky"):
        assert sw_types[st] >= 5, f"Too few {st} switches: {sw_types[st]}"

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
