#!/usr/bin/env python3
"""Multi-vendor EU/Germany mechanical keyboard store scraper.

Fetches live product catalogs from major EU/DE Shopify & WooCommerce keyboard stores
and saves normalized raw JSON dumps into scraper/raw_cache/.
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import sys
import time
from datetime import datetime, timezone
from html import unescape
from typing import Any

import requests

from config import RAW_CACHE_DIR, VENDORS

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def strip_html(text: str | None) -> str:
    if not text:
        return ""
    cleaned = TAG_RE.sub(" ", text)
    cleaned = unescape(cleaned)
    return WS_RE.sub(" ", cleaned).strip()


def _get_json(session: requests.Session, url: str, retries: int = 3) -> Any:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = session.get(url, headers=HEADERS, timeout=18)
            if resp.status_code == 429:
                wait = 2.0 * (attempt + 1)
                time.sleep(wait)
                continue
            if resp.status_code >= 500:
                time.sleep(1.0 * (attempt + 1))
                continue
            resp.raise_for_status()
            return resp.json()
        except Exception as exc:
            last_err = exc
            time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Failed GET {url}: {last_err}")


def scrape_shopify(vendor: dict[str, Any]) -> list[dict[str, Any]]:
    session = requests.Session()
    domain = vendor["domain"]
    max_pages = vendor.get("max_pages", 10)
    raw_products: list[dict[str, Any]] = []

    for page in range(1, max_pages + 1):
        url = f"https://{domain}/products.json?limit=250&page={page}"
        try:
            data = _get_json(session, url)
        except Exception as exc:
            print(f"  [{vendor['id']}] page {page} error: {exc}", file=sys.stderr)
            break

        products = data.get("products", [])
        if not products:
            break

        for p in products:
            handle = p.get("handle", "")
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
                    "source_id": str(p.get("id", handle)),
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

        if len(products) < 250:
            break
        time.sleep(0.25)

    return raw_products


def scrape_woocommerce(vendor: dict[str, Any]) -> list[dict[str, Any]]:
    session = requests.Session()
    domain = vendor["domain"]
    max_pages = vendor.get("max_pages", 6)
    raw_products: list[dict[str, Any]] = []

    for page in range(1, max_pages + 1):
        url = f"https://{domain}/wp-json/wc/store/v1/products?per_page=100&page={page}"
        try:
            products = _get_json(session, url)
        except Exception as exc:
            print(f"  [{vendor['id']}] page {page} error: {exc}", file=sys.stderr)
            break

        if not isinstance(products, list) or not products:
            break

        for p in products:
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
            # Extract simple variations if present
            variations = p.get("variations") or []
            variants = []
            if variations:
                for var in variations:
                    attrs = var.get("attributes") or []
                    vtitle = " / ".join(a.get("value", "") for a in attrs if a.get("value")) or "Default"
                    variants.append(
                        {
                            "id": str(var.get("id", "")),
                            "title": vtitle,
                            "available": in_stock,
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
                        "id": str(p.get("id", "")),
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
                    "source_id": str(p.get("id", "")),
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

        if len(products) < 100:
            break
        time.sleep(0.25)

    return raw_products


def scrape_vendor(vendor: dict[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    if vendor["platform"] == "shopify":
        items = scrape_shopify(vendor)
    elif vendor["platform"] == "woocommerce":
        items = scrape_woocommerce(vendor)
    else:
        raise ValueError(f"Unsupported platform: {vendor['platform']}")
    return vendor["id"], items


def main() -> None:
    RAW_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    started = time.time()
    print(f"Scraping {len(VENDORS)} EU/DE mechanical keyboard stores...")

    summary: dict[str, Any] = {
        "scraped_at": datetime.now(timezone.utc).isoformat(),
        "vendors": {},
    }
    total_products = 0
    total_in_stock = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(scrape_vendor, v): v for v in VENDORS}
        for fut in concurrent.futures.as_completed(futures):
            vendor = futures[fut]
            vid = vendor["id"]
            try:
                _, items = fut.result()
                in_stock = sum(
                    1 for item in items if any(var.get("available") for var in item.get("variants", []))
                )
                out_path = RAW_CACHE_DIR / f"{vid}.json"
                out_path.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
                summary["vendors"][vid] = {
                    "name": vendor["name"],
                    "country": vendor["country"],
                    "total": len(items),
                    "in_stock": in_stock,
                }
                total_products += len(items)
                total_in_stock += in_stock
                print(
                    f"  [OK] {vendor['name']:22s} ({vendor['country']}): "
                    f"{len(items):4d} products ({in_stock:4d} in stock)"
                )
            except Exception as exc:
                summary["vendors"][vid] = {"name": vendor["name"], "error": str(exc)}
                print(f"  [ERR] {vendor['name']}: {exc}", file=sys.stderr)

    summary["total_products"] = total_products
    summary["total_in_stock"] = total_in_stock
    summary["elapsed_seconds"] = round(time.time() - started, 1)
    (RAW_CACHE_DIR / "_summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"\nDone in {summary['elapsed_seconds']}s: {total_products} total products "
        f"({total_in_stock} in stock) across {len(VENDORS)} EU/DE stores."
    )


if __name__ == "__main__":
    main()
