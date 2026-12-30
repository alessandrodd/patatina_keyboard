#!/usr/bin/env python3
"""Compare newly built data/catalog.json against HEAD:data/catalog.json for safe CI auto-commits.

Checks:
1. Fails closed on unexpected git errors (never skips regression protection on git failure).
2. Regression guard: blocks publishing if total items, core categories, vendor count, or any
   major single vendor (>=40 items) drops sharply (overridable via --accept-drop on manual runs).
3. Meaningful-change detection: compares items by ID (ignoring volatile timestamps and pure order churn).

Outputs `changed=true|false` to $GITHUB_OUTPUT and appends a Markdown report to $GITHUB_STEP_SUMMARY.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "data" / "catalog.json"
SUMMARY_PATH = ROOT / "scraper" / "raw_cache" / "_summary.json"

MAX_DROP_RATIO = 0.25         # Reject if total or core category drops >25%
MAX_VENDOR_DROP = 3           # Reject if >3 catalog vendors disappear
MAJOR_VENDOR_MIN_ITEMS = 40   # Per-vendor guard applies to vendors with >=40 items
MAX_SINGLE_VENDOR_DROP = 0.60 # Reject if a major vendor loses >60% of its items


def load_head_catalog() -> dict[str, Any] | None:
    check = subprocess.run(
        ["git", "-C", str(ROOT), "cat-file", "-e", "HEAD:data/catalog.json"],
        capture_output=True,
        text=True,
    )
    if check.returncode != 0:
        # Distinguish "file genuinely not in HEAD" vs unexpected git repository error
        err = (check.stderr or "").lower()
        if "not a valid object name" in err or "does not exist" in err or "path 'data/catalog.json' does not exist" in err:
            return None
        raise RuntimeError(f"git cat-file failed unexpectedly: {check.stderr.strip()}")

    res = subprocess.run(
        ["git", "-C", str(ROOT), "show", "HEAD:data/catalog.json"],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(f"git show HEAD:data/catalog.json failed: {res.stderr.strip()}")
    return json.loads(res.stdout)


def canonical_catalog_content(cat: dict[str, Any]) -> dict[str, Any]:
    """Strip volatile timestamps and compare items keyed by ID so order-only churn doesn't commit."""
    stripped = {k: v for k, v in cat.items() if k not in ("generated_at", "stock_checked_at", "items")}
    stripped["items_by_id"] = {it["id"]: it for it in (cat.get("items") or [])}
    return stripped


def write_gh_output(key: str, val: str) -> None:
    out_file = os.environ.get("GITHUB_OUTPUT")
    if out_file:
        with open(out_file, "a", encoding="utf-8") as fh:
            fh.write(f"{key}={val}\n")


def append_step_summary(lines: list[str]) -> None:
    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        with open(summary_file, "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate catalog diff and regression guards.")
    parser.add_argument(
        "--accept-drop",
        action="store_true",
        help="Bypass drop-ratio regression guards (for manual runs when a real store shrinks).",
    )
    parser.add_argument(
        "--summary-only",
        action="store_true",
        help="Print scrape health summary only (used in CI always() step if an earlier step failed).",
    )
    args = parser.parse_args()

    scrape_summary: dict[str, Any] = {}
    if SUMMARY_PATH.exists():
        try:
            scrape_summary = json.loads(SUMMARY_PATH.read_text(encoding="utf-8"))
        except Exception:
            scrape_summary = {}

    if args.summary_only:
        lines = ["### Scrape Status (run exited early)", ""]
        if scrape_summary:
            lines.append(
                f"- **Refreshed live:** {scrape_summary.get('vendors_refreshed', 0)} | "
                f"**Cached fallback:** {scrape_summary.get('vendors_fallback', 0)} | "
                f"**Failed:** {scrape_summary.get('vendors_failed', 0)}"
            )
            for vid, info in sorted((scrape_summary.get("vendors") or {}).items()):
                if info.get("status") != "ok":
                    lines.append(f"  - `{vid}` ({info.get('status')}): {info.get('error', 'no items')}")
        else:
            lines.append("- No scrape summary written.")
        append_step_summary(lines)
        print("\n".join(lines))
        return

    if not CATALOG_PATH.exists():
        print("ERROR: data/catalog.json is missing", file=sys.stderr)
        sys.exit(1)

    new_cat = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    old_cat = load_head_catalog()

    if old_cat is None:
        write_gh_output("changed", "true")
        print("No previous HEAD catalog found — marking changed=true.")
        return

    old_items = old_cat.get("items") or []
    new_items = new_cat.get("items") or []
    old_counts = old_cat.get("counts") or {}
    new_counts = new_cat.get("counts") or {}

    errors: list[str] = []
    if not args.accept_drop:
        if old_items and len(new_items) < len(old_items) * (1.0 - MAX_DROP_RATIO):
            errors.append(
                f"Total items dropped sharply: {len(old_items)} -> {len(new_items)} "
                f"(>{int(MAX_DROP_RATIO * 100)}% drop)"
            )
        for core_cat in ("board", "switch", "keycap"):
            old_n = int(old_counts.get(core_cat, 0))
            new_n = int(new_counts.get(core_cat, 0))
            if old_n >= 20 and new_n < old_n * (1.0 - MAX_DROP_RATIO):
                errors.append(
                    f"Category '{core_cat}' dropped sharply: {old_n} -> {new_n} "
                    f"(>{int(MAX_DROP_RATIO * 100)}% drop)"
                )
        old_vc = int(old_cat.get("vendor_count", 0))
        new_vc = int(new_cat.get("vendor_count", 0))
        if old_vc - new_vc > MAX_VENDOR_DROP:
            errors.append(f"Vendor count dropped sharply: {old_vc} -> {new_vc}")

        # Per-vendor guard catches a single major shop silently vanishing
        old_by_v = Counter(it.get("vendor") for it in old_items)
        new_by_v = Counter(it.get("vendor") for it in new_items)
        for vname, prev_n in sorted(old_by_v.items()):
            if prev_n >= MAJOR_VENDOR_MIN_ITEMS:
                cur_n = new_by_v.get(vname, 0)
                if cur_n < prev_n * (1.0 - MAX_SINGLE_VENDOR_DROP):
                    errors.append(
                        f"Vendor '{vname}' dropped sharply: {prev_n} -> {cur_n} "
                        f"(>{int(MAX_SINGLE_VENDOR_DROP * 100)}% drop)"
                    )

    old_ids = {it["id"]: it for it in old_items}
    new_ids = {it["id"]: it for it in new_items}
    added = sorted(set(new_ids) - set(old_ids))
    removed = sorted(set(old_ids) - set(new_ids))
    modified = sum(
        1 for iid in (set(old_ids) & set(new_ids)) if old_ids[iid] != new_ids[iid]
    )

    changed = canonical_catalog_content(old_cat) != canonical_catalog_content(new_cat)

    md_lines = [
        "### Daily Catalog Refresh Summary",
        "",
        f"- **Items:** {len(old_items)} → **{len(new_items)}** (`+{len(added)}` added, `-{len(removed)}` removed, `~{modified}` updated)",
        f"- **Vendors in catalog:** {old_cat.get('vendor_count', 0)} → **{new_cat.get('vendor_count', 0)}**",
    ]
    if scrape_summary:
        md_lines.append(
            f"- **Scrape health:** {scrape_summary.get('vendors_refreshed', '?')} refreshed live, "
            f"{scrape_summary.get('vendors_fallback', 0)} cached fallback, "
            f"{scrape_summary.get('vendors_failed', 0)} failed"
        )
    md_lines.append(f"- **Meaningful catalog diff:** `{'yes' if changed else 'no'}`")

    if errors:
        md_lines.append("")
        md_lines.append("#### Blocked by regression guard")
        for err in errors:
            md_lines.append(f"- {err}")
        append_step_summary(md_lines)
        for err in errors:
            print(f"REGRESSION GUARD FAILED: {err}", file=sys.stderr)
        write_gh_output("changed", "false")
        sys.exit(1)

    append_step_summary(md_lines)
    write_gh_output("changed", "true" if changed else "false")
    print("\n".join(md_lines))


if __name__ == "__main__":
    main()
