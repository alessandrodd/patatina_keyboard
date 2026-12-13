"""Configuration for EU/Germany mechanical keyboard store scraping and catalog filtering."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_CACHE_DIR = Path(__file__).resolve().parent / "raw_cache"
DATA_DIR = ROOT_DIR / "data"

# Budget caps in EUR tuned for a ~200 EUR total gift budget
# (prices are NEVER exposed in the public frontend catalog).
# Adjust these values and re-run `python3 scraper/enrich_catalog.py` to update the catalog.
TOTAL_BUDGET_EUR = 200.0

BUDGET_CAPS_EUR = {
    "board": 145.0,       # Barebone kits, cases, DIY kits, Yunzii/Akko/Keychron boards
    "switch": 35.0,       # Switch packs
    "keycap": 60.0,       # Full keycap sets & ISO-IT/cute kits
    "artisan": 35.0,      # Single artisan / cute cat/bear / novelty accent keycaps
    "deskmat": 30.0,      # Deskmats
    "cable": 35.0,        # Coiled / aviator / USB-C cables
    "wrist_rest": 30.0,   # Wrist rests
    "stabilizer": 24.0,   # Stabilizers
}

# Approximate FX conversion to EUR for USD-priced storefronts (e.g. Yunzii)
CURRENCY_TO_EUR = {
    "EUR": 1.0,
    "USD": 0.93,
}

# Maximum total items per category in the final catalog (keeps GitHub Pages JSON fast & snappy
# while still offering huge variety across all 16 EU/DE vendors).
MAX_ITEMS_PER_CATEGORY = {
    "board": 300,
    "switch": 300,
    "keycap": 320,
    "artisan": 140,
    "deskmat": 120,
    "cable": 80,
    "wrist_rest": 60,
    "stabilizer": 50,
}

# Major EU & Germany mechanical keyboard vendors (all ship within EU to Germany, no customs).
VENDORS = [
    # Germany (DE)
    {
        "id": "keygem",
        "name": "KEYGEM",
        "country": "DE",
        "domain": "keygem.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "monacokeys",
        "name": "MonacoKeys",
        "country": "DE",
        "domain": "monacokeys.de",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 10,
    },
    {
        "id": "keychron_de",
        "name": "Keychron Germany",
        "country": "DE",
        "domain": "keychron.de",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "candykeys",
        "name": "CandyKeys",
        "country": "DE",
        "domain": "candykeys.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "oblotzky",
        "name": "Oblotzky Industries",
        "country": "DE",
        "domain": "oblotzky.industries",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 10,
    },
    {
        "id": "teleport",
        "name": "Teleport",
        "country": "DE",
        "domain": "theteleport.de",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 6,
    },
    {
        "id": "nyfter",
        "name": "Nyfter",
        "country": "DE",
        "domain": "nyfter.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 6,
    },
    {
        "id": "keyoo",
        "name": "Keyoo Keyboards",
        "country": "DE",
        "domain": "keyoo-keyboards.de",
        "platform": "woocommerce",
        "currency": "EUR",
        "max_pages": 8,
    },
    # European Union (ships duty-free to Germany)
    {
        "id": "yunzii",
        "name": "YUNZII",
        "country": "EU",
        "domain": "www.yunzii.com",
        "platform": "shopify",
        "currency": "USD",
        "max_pages": 10,
    },
    {
        "id": "akko_eu",
        "name": "Akko EU",
        "country": "EU",
        "domain": "akkogear.eu",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "monsgeek_eu",
        "name": "MonsGeek EU",
        "country": "EU",
        "domain": "monsgeek.eu",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 8,
    },
    {
        "id": "eloquentclicks",
        "name": "Eloquent Clicks",
        "country": "ES",
        "domain": "eloquentclicks.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "keychron_it",
        "name": "Keychron Italia",
        "country": "IT",
        "domain": "keychron.it",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 12,
    },
    {
        "id": "coffeekeys",
        "name": "Coffeekeys",
        "country": "IT",
        "domain": "coffeekeys.eu",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 10,
    },
    {
        "id": "deltakeyco",
        "name": "Delta Key Co",
        "country": "FR",
        "domain": "deltakeyco.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 10,
    },
    {
        "id": "splitkb",
        "name": "splitkb.com",
        "country": "NL",
        "domain": "splitkb.com",
        "platform": "shopify",
        "currency": "EUR",
        "max_pages": 8,
    },
    {
        "id": "42keebs",
        "name": "42.keebs",
        "country": "CZ",
        "domain": "42keebs.eu",
        "platform": "woocommerce",
        "currency": "EUR",
        "max_pages": 6,
    },
    {
        "id": "kriscables",
        "name": "Kriscables",
        "country": "PT",
        "domain": "kriscables.com",
        "platform": "woocommerce",
        "currency": "EUR",
        "max_pages": 6,
    },
]
