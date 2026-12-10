#!/usr/bin/env python3
"""Verify catalog integrity, gift privacy (zero prices), coverage, and static app assets."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def assert_no_price_keys(obj, path="root") -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if "price" in k.lower() and k != "prices_hidden":
                raise AssertionError(f"Found price field at {path}.{k}")
            assert_no_price_keys(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            assert_no_price_keys(item, f"{path}[{idx}]")


def main() -> None:
    catalog_path = ROOT / "data" / "catalog.json"
    assert catalog_path.exists(), "data/catalog.json is missing"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))

    # 1. Verify zero prices anywhere in public catalog
    assert catalog.get("prices_hidden") is True, "prices_hidden flag must be True"
    assert_no_price_keys(catalog)

    items = catalog.get("items", [])
    assert len(items) >= 500, f"Expected >= 500 catalog items, got {len(items)}"

    # 2. Validate every item schema
    required_fields = {"id", "category", "title", "vendor", "country", "url", "image", "variants", "layouts", "palette"}
    ids = set()
    cats = Counter()
    for it in items:
        missing = required_fields - set(it.keys())
        assert not missing, f"Item {it.get('id')} missing fields: {missing}"
        assert it["id"] not in ids, f"Duplicate id: {it['id']}"
        ids.add(it["id"])
        assert it["url"].startswith("https://"), f"Invalid url: {it['url']}"
        assert it["image"].startswith("http"), f"Invalid image url: {it['image']}"
        assert len(it["variants"]) >= 1, f"Item {it['id']} has no variants"
        cats[it["category"]] += 1

    # 3. Verify coverage of all user-requested categories & themes
    for cat in ("board", "switch", "keycap", "artisan", "deskmat", "cable", "wrist_rest", "stabilizer"):
        assert cats[cat] >= 10, f"Category '{cat}' has too few items: {cats[cat]}"

    iso_boards = [x for x in items if x["category"] == "board" and "ISO-DE" in x["layouts"]]
    iso_keycaps = [x for x in items if x["category"] == "keycap" and "ISO-DE" in x["layouts"]]
    barebones = [x for x in items if x["category"] == "board" and x.get("build_type") == "barebone"]
    sandwich_or_ice = [
        x for x in items if x["category"] == "board" and (x.get("mount_style") == "sandwich" or x.get("translucent"))
    ]
    cute_cat_bear = [
        x for x in items if any(t in (x.get("themes") or []) for t in ("cat", "bear", "cute"))
    ]
    yunzii_items = [x for x in items if x.get("vendor") == "YUNZII"]
    yunzii_boards = [x for x in yunzii_items if x["category"] == "board"]
    sw_types = Counter(x.get("switch_type") for x in items if x["category"] == "switch")

    assert len(iso_boards) >= 50, f"Too few ISO-DE boards: {len(iso_boards)}"
    assert len(iso_keycaps) >= 50, f"Too few ISO-DE keycaps: {len(iso_keycaps)}"
    assert len(barebones) >= 30, f"Too few barebone kits: {len(barebones)}"
    assert len(sandwich_or_ice) >= 15, f"Too few sandwich/translucent boards: {len(sandwich_or_ice)}"
    assert len(cute_cat_bear) >= 40, f"Too few cute/cat/bear items: {len(cute_cat_bear)}"
    assert len(yunzii_items) >= 100, f"Too few Yunzii items: {len(yunzii_items)}"
    assert len(yunzii_boards) >= 20, f"Too few Yunzii boards: {len(yunzii_boards)}"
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
        "js/sound-engine.js",
    ):
        assert (ROOT / rel).exists(), f"Missing static asset: {rel}"

    # 5. Validate config.json
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    assert "appTitle" in cfg and "whatsappHeader" in cfg

    print("ALL VERIFICATION CHECKS PASSED!")
    print(f"  Total items:        {len(items)} across {catalog['vendor_count']} EU/DE shops")
    print(f"  Categories:         {dict(cats)}")
    print(f"  ISO-DE boards:      {len(iso_boards)}")
    print(f"  ISO-DE keycaps:     {len(iso_keycaps)}")
    print(f"  Barebone kits:      {len(barebones)}")
    print(f"  Sandwich / Ice:     {len(sandwich_or_ice)}")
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
