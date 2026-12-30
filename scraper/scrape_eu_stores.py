#!/usr/bin/env python3
"""Multi-vendor EU/Germany mechanical keyboard store scraper.

Fetches live product catalogs from major EU/DE Shopify & WooCommerce keyboard stores
and saves normalized raw JSON dumps into scraper/raw_cache/.

Designed for both local runs and unattended daily CI:
- Raises on partial page failures, repeated pages, or max_pages truncation.
- Parses both numeric and RFC 9110 HTTP-date Retry-After headers (defers if wait > budget).
- Preserves existing cached vendor JSON on error or suspicious total/in-stock drops (atomic writes),
  with explicit 7-day staleness expiry so dead shops do not linger forever.
- Emits `any_refreshed=true|false` to $GITHUB_OUTPUT so CI caches fresh scrapes even if later steps fail.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from pathlib import Path
from typing import Any

import requests

from config import RAW_CACHE_DIR, VENDORS

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
    "Accept-Language": "en-US,en;q=0.9,de;q=0.8",
}

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")

# Drop guards (overridable via --accept-drop when a store genuinely shrinks)
SUSPICIOUS_DROP_RATIO = 0.35
SUSPICIOUS_DROP_MIN_PREV = 20
SUSPICIOUS_INSTOCK_DROP_RATIO = 0.25
SUSPICIOUS_INSTOCK_MIN_PREV = 20
MAX_FALLBACK_DAYS = 7
MAX_RETRY_AFTER_SECS = 20.0


def strip_html(text: str | None) -> str:
    if not text:
        return ""
    cleaned = TAG_RE.sub(" ", text)
    cleaned = unescape(cleaned)
    return WS_RE.sub(" ", cleaned).strip()


def _parse_retry_after(header_val: str | None, fallback: float) -> float | None:
    """Return delay in seconds, or None if the server asked us to wait longer than our per-request budget."""
    if not header_val:
        return fallback
    raw = header_val.strip()
    try:
        secs = float(raw)
    except ValueError:
        try:
            dt = parsedate_to_datetime(raw)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            secs = (dt - datetime.now(timezone.utc)).total_seconds()
        except Exception:
            return fallback
    if secs > MAX_RETRY_AFTER_SECS:
        return None  # Exceeds job budget — defer vendor to cached fallback immediately
    return max(1.0, secs)


def _get_json(session: requests.Session, url: str, retries: int = 3) -> tuple[Any, dict[str, str]]:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = session.get(url, headers=HEADERS, timeout=20)
            if resp.status_code in (429, 503):
                wait = _parse_retry_after(resp.headers.get("Retry-After"), 3.0 * (attempt + 1))
                last_err = RuntimeError(f"HTTP {resp.status_code} ({url})")
                if wait is None:
                    raise RuntimeError(
                        f"HTTP {resp.status_code} Retry-After exceeds {int(MAX_RETRY_AFTER_SECS)}s budget ({url})"
                    )
                if attempt + 1 < retries:
                    time.sleep(wait + random.uniform(0.1, 0.5))
                continue
            if resp.status_code in (400, 401, 402, 403, 404, 410, 422):
                # Permanent client/auth/challenge error: do not hammer the endpoint
                raise RuntimeError(f"HTTP {resp.status_code} permanent error ({url})")
            if resp.status_code >= 500:
                last_err = RuntimeError(f"HTTP {resp.status_code} server error ({url})")
                if attempt + 1 < retries:
                    time.sleep(1.5 * (attempt + 1) + random.uniform(0.1, 0.4))
                continue
            resp.raise_for_status()
            return resp.json(), dict(resp.headers)
        except RuntimeError:
            raise
        except Exception as exc:
            last_err = exc
            if attempt + 1 < retries:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"Failed GET {url}: {last_err}")


def scrape_shopify(vendor: dict[str, Any]) -> list[dict[str, Any]]:
    session = requests.Session()
    domain = vendor["domain"]
    max_pages = vendor.get("max_pages", 10)
    raw_products: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for page in range(1, max_pages + 1):
        url = f"https://{domain}/products.json?limit=250&page={page}"
        data, _ = _get_json(session, url)
        if not isinstance(data, dict) or not isinstance(data.get("products"), list):
            raise RuntimeError(f"Unexpected Shopify JSON shape on page {page} for {domain}")

        products = data["products"]
        if not products:
            break

        new_on_page = 0
        for p in products:
            handle = p.get("handle", "")
            sid = str(p.get("id", handle))
            if sid in seen_ids:
                continue
            seen_ids.add(sid)
            new_on_page += 1

            product_url = f"https://{domain}/products/{handle}" if handle else f"https://{domain}"
            images = [img.get("src", "") for img in (p.get("images") or []) if img.get("src")]

            variants = []
            for v in p.get("variants") or []:
                price_str = v.get("price") or "0"
                try:
                    price = float(price_str)
                except ValueError:
                    price = 0.0
                feat_img = (v.get("featured_image") or {}).get("src") or ""
                variants.append(
                    {
                        "id": str(v.get("id", "")),
                        "title": (v.get("title") or "Default").strip(),
                        "available": bool(v.get("available", False)),
                        "price": price,
                        "sku": v.get("sku") or "",
                        "image": feat_img,
                        "option1": v.get("option1") or "",
                        "option2": v.get("option2") or "",
                        "option3": v.get("option3") or "",
                    }
                )

            tags = p.get("tags") or []
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]

            raw_products.append(
                {
                    "vendor_id": vendor["id"],
                    "vendor_name": vendor["name"],
                    "vendor_country": vendor["country"],
                    "source_id": sid,
                    "handle": handle,
                    "title": (p.get("title") or "").strip(),
                    "brand": (p.get("vendor") or vendor["name"]).strip(),
                    "product_type": (p.get("product_type") or "").strip(),
                    "tags": tags,
                    "description": strip_html(p.get("body_html"))[:1500],
                    "url": product_url,
                    "images": images[:6],
                    "variants": variants,
                    "currency": vendor["currency"],
                }
            )

        if new_on_page == 0:
            raise RuntimeError(f"Repeated Shopify page {page} for {domain} (0 new product IDs)")
        if len(products) < 250:
            break
        if page == max_pages:
            # Probe one extra page to detect silent truncation when max_pages is hit
            probe_url = f"https://{domain}/products.json?limit=1&page={max_pages + 1}"
            probe_data, _ = _get_json(session, probe_url)
            if isinstance(probe_data, dict) and probe_data.get("products"):
                raise RuntimeError(
                    f"Hit max_pages={max_pages} with more products remaining on {domain}; raise max_pages"
                )
        time.sleep(0.35 + random.uniform(0.0, 0.2))

    return raw_products


def scrape_woocommerce(vendor: dict[str, Any]) -> list[dict[str, Any]]:
    session = requests.Session()
    domain = vendor["domain"]
    max_pages = vendor.get("max_pages", 6)
    raw_products: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for page in range(1, max_pages + 1):
        url = f"https://{domain}/wp-json/wc/store/v1/products?per_page=100&page={page}"
        products, resp_headers = _get_json(session, url)

        if not isinstance(products, list):
            raise RuntimeError(f"Unexpected WooCommerce JSON shape on page {page} for {domain}")
        if not products:
            break

        new_on_page = 0
        for p in products:
            sid = str(p.get("id", ""))
            if sid in seen_ids:
                continue
            seen_ids.add(sid)
            new_on_page += 1

            prices = p.get("prices") or {}
            minor_unit = int(prices.get("currency_minor_unit", 2) or 2)
            raw_price = prices.get("price") or prices.get("regular_price") or "0"
            try:
                price = float(raw_price) / (10**minor_unit)
            except ValueError:
                price = 0.0

            images = [img.get("src", "") for img in (p.get("images") or []) if img.get("src")]
            cats = [c.get("name", "") for c in (p.get("categories") or []) if c.get("name")]
            tags = [t.get("name", "") for t in (p.get("tags") or []) if t.get("name")]

            in_stock = bool(p.get("is_in_stock", False)) and bool(p.get("is_purchasable", True))
            variations = p.get("variations") or []
            variants = []
            if variations:
                for var in variations:
                    attrs = var.get("attributes") or []
                    vtitle = " / ".join(a.get("value", "") for a in attrs if a.get("value")) or "Default"
                    var_in_stock = (
                        bool(var["is_in_stock"]) if "is_in_stock" in var else in_stock
                    )
                    variants.append(
                        {
                            "id": str(var.get("id", "")),
                            "title": vtitle,
                            "available": var_in_stock,
                            "price": price,
                            "sku": "",
                            "image": "",
                            "option1": vtitle,
                            "option2": "",
                            "option3": "",
                        }
                    )
            else:
                variants.append(
                    {
                        "id": sid,
                        "title": "Default",
                        "available": in_stock,
                        "price": price,
                        "sku": p.get("sku") or "",
                        "image": images[0] if images else "",
                        "option1": "Default",
                        "option2": "",
                        "option3": "",
                    }
                )

            raw_products.append(
                {
                    "vendor_id": vendor["id"],
                    "vendor_name": vendor["name"],
                    "vendor_country": vendor["country"],
                    "source_id": sid,
                    "handle": p.get("slug") or "",
                    "title": strip_html(p.get("name") or ""),
                    "brand": vendor["name"],
                    "product_type": ", ".join(cats),
                    "tags": tags + cats,
                    "description": strip_html(
                        (p.get("short_description") or "") + " " + (p.get("description") or "")
                    )[:1500],
                    "url": p.get("permalink") or f"https://{domain}",
                    "images": images[:6],
                    "variants": variants,
                    "currency": prices.get("currency_code") or vendor["currency"],
                }
            )

        if new_on_page == 0:
            raise RuntimeError(f"Repeated WooCommerce page {page} for {domain} (0 new product IDs)")
        total_pages_hdr = resp_headers.get("X-WP-TotalPages") or resp_headers.get("x-wp-totalpages")
        if total_pages_hdr and total_pages_hdr.isdigit() and page >= int(total_pages_hdr):
            break
        if len(products) < 100:
            break
        if page == max_pages:
            raise RuntimeError(
                f"Hit max_pages={max_pages} with full page on {domain}; raise max_pages"
            )
        time.sleep(0.35 + random.uniform(0.0, 0.2))

    return raw_products


def scrape_vendor(vendor: dict[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    if vendor["platform"] == "shopify":
        items = scrape_shopify(vendor)
    elif vendor["platform"] == "woocommerce":
        items = scrape_woocommerce(vendor)
    else:
        raise ValueError(f"Unsupported platform: {vendor['platform']}")
    return vendor["id"], items


def _read_cached_items(path: Path) -> list[dict[str, Any]] | None:
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else None
    except Exception:
        return None


def _atomic_write_json(path: Path, payload: Any, indent: int | None = None) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=indent, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _count_in_stock(items: list[dict[str, Any]]) -> int:
    return sum(
        1 for item in items if any(var.get("available") for var in item.get("variants", []))
    )


def _write_gh_output(key: str, val: str) -> None:
    out_file = os.environ.get("GITHUB_OUTPUT")
    if out_file:
        with open(out_file, "a", encoding="utf-8") as fh:
            fh.write(f"{key}={val}\n")


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Scrape EU/DE mechanical keyboard stores.")
    parser.add_argument(
        "--min-vendors",
        type=int,
        default=0,
        help="Exit non-zero if fewer than N vendors refresh live with in-stock products.",
    )
    parser.add_argument(
        "--require-min-vendors",
        action="store_true",
        help="Reject --min-vendors <= 0 or > len(VENDORS) (enforced in CI).",
    )
    parser.add_argument(
        "--accept-drop",
        action="store_true",
        help="Allow large per-vendor product or in-stock drops (use when a store genuinely shrinks).",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=4,
        help="Concurrent vendor workers (default: 4 to stay polite on rate limits).",
    )
    args = parser.parse_args()

    if args.require_min_vendors and not (1 <= args.min_vendors <= len(VENDORS)):
        parser.error(f"--min-vendors must be between 1 and {len(VENDORS)} when --require-min-vendors is set.")

    RAW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    started = time.time()
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    print(f"Scraping {len(VENDORS)} EU/DE mechanical keyboard stores...")

    prev_summary_path = RAW_CACHE_DIR / "_summary.json"
    prev_summary: dict[str, Any] = {}
    if prev_summary_path.exists():
        try:
            prev_summary = json.loads(prev_summary_path.read_text(encoding="utf-8"))
        except Exception:
            prev_summary = {}
    prev_vendors_meta = prev_summary.get("vendors") or {}

    summary: dict[str, Any] = {
        "scraped_at": now_iso,
        "vendors": {},
    }
    total_products = 0
    total_in_stock = 0
    vendors_refreshed = 0
    vendors_fallback = 0
    vendors_failed = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = {pool.submit(scrape_vendor, v): v for v in VENDORS}
        for fut in concurrent.futures.as_completed(futures):
            vendor = futures[fut]
            vid = vendor["id"]
            out_path = RAW_CACHE_DIR / f"{vid}.json"
            prev_items = _read_cached_items(out_path)
            prev_count = len(prev_items) if prev_items is not None else 0
            prev_in_stock = _count_in_stock(prev_items) if prev_items else 0
            prev_meta = prev_vendors_meta.get(vid) or {}
            prev_success_iso = prev_meta.get("last_success_at") or prev_summary.get("scraped_at")
            prev_failures = int(prev_meta.get("consecutive_failures") or 0)

            try:
                _, items = fut.result()
                in_stock = _count_in_stock(items)

                if not args.accept_drop:
                    if not items and prev_count >= 1:
                        raise RuntimeError(f"Empty response (previously had {prev_count} products)")
                    if prev_count >= SUSPICIOUS_DROP_MIN_PREV and len(items) < prev_count * SUSPICIOUS_DROP_RATIO:
                        raise RuntimeError(
                            f"Suspicious count drop: got {len(items)} vs cached {prev_count}"
                        )
                    if prev_in_stock >= SUSPICIOUS_INSTOCK_MIN_PREV and in_stock < prev_in_stock * SUSPICIOUS_INSTOCK_DROP_RATIO:
                        raise RuntimeError(
                            f"Suspicious in-stock drop: got {in_stock} vs cached {prev_in_stock}"
                        )

                _atomic_write_json(out_path, items)
                status = "ok" if items else "empty"
                summary["vendors"][vid] = {
                    "name": vendor["name"],
                    "country": vendor["country"],
                    "status": status,
                    "total": len(items),
                    "in_stock": in_stock,
                    "last_success_at": now_iso if items else prev_success_iso,
                    "consecutive_failures": 0,
                }
                if items and in_stock > 0:
                    vendors_refreshed += 1
                total_products += len(items)
                total_in_stock += in_stock
                print(
                    f"  [OK] {vendor['name']:22s} ({vendor['country']}): "
                    f"{len(items):4d} products ({in_stock:4d} in stock)"
                )
            except Exception as exc:
                last_ok_dt = _parse_iso(prev_success_iso)
                cache_expired = (
                    last_ok_dt is not None and (now_dt - last_ok_dt) > timedelta(days=MAX_FALLBACK_DAYS)
                )
                if prev_items is not None and prev_count > 0 and not cache_expired:
                    vendors_fallback += 1
                    total_products += prev_count
                    total_in_stock += prev_in_stock
                    summary["vendors"][vid] = {
                        "name": vendor["name"],
                        "country": vendor["country"],
                        "status": "cached_fallback",
                        "total": prev_count,
                        "in_stock": prev_in_stock,
                        "last_success_at": prev_success_iso,
                        "consecutive_failures": prev_failures + 1,
                        "error": str(exc),
                    }
                    print(
                        f"  [CACHE] {vendor['name']:19s} ({vendor['country']}): "
                        f"kept {prev_count:4d} cached products ({exc})",
                        file=sys.stderr,
                    )
                else:
                    vendors_failed += 1
                    if cache_expired and out_path.exists():
                        out_path.unlink(missing_ok=True)
                    reason = f"cache expired (>{MAX_FALLBACK_DAYS}d); {exc}" if cache_expired else str(exc)
                    summary["vendors"][vid] = {
                        "name": vendor["name"],
                        "country": vendor["country"],
                        "status": "error",
                        "total": 0,
                        "in_stock": 0,
                        "last_success_at": prev_success_iso,
                        "consecutive_failures": prev_failures + 1,
                        "error": reason,
                    }
                    print(f"  [ERR] {vendor['name']}: {reason}", file=sys.stderr)

    # Only advance global stock_checked_at when enough vendors refreshed live (not on a 1-vendor fluke)
    freshness_threshold = max(args.min_vendors, len(VENDORS) // 2)
    if vendors_refreshed < freshness_threshold and prev_summary.get("scraped_at"):
        summary["scraped_at"] = prev_summary["scraped_at"]

    summary["vendors_refreshed"] = vendors_refreshed
    summary["vendors_fallback"] = vendors_fallback
    summary["vendors_failed"] = vendors_failed
    summary["total_products"] = total_products
    summary["total_in_stock"] = total_in_stock
    summary["elapsed_seconds"] = round(time.time() - started, 1)
    _atomic_write_json(prev_summary_path, summary, indent=2)
    _write_gh_output("any_refreshed", "true" if vendors_refreshed > 0 else "false")
    _write_gh_output("vendors_refreshed", str(vendors_refreshed))
    print(
        f"\nDone in {summary['elapsed_seconds']}s: {total_products} total products "
        f"({total_in_stock} in stock) | refreshed={vendors_refreshed}/{len(VENDORS)}, "
        f"cached_fallback={vendors_fallback}, failed={vendors_failed}."
    )

    if args.min_vendors > 0 and vendors_refreshed < args.min_vendors:
        print(
            f"ERROR: Only {vendors_refreshed} vendors refreshed live (minimum required: {args.min_vendors}).",
            file=sys.stderr,
        )
        sys.exit(2)


if __name__ == "__main__":
    main()
