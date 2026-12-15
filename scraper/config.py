"""Configuration for EU/Germany mechanical keyboard store scraping and catalog filtering."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_CACHE_DIR = Path(__file__).resolve().parent / "raw_cache"
DATA_DIR = ROOT_DIR / "data"

# Budget caps in EUR tuned for a ~400 EUR total gift budget
# (prices are NEVER exposed in the public frontend catalog).
# Adjust these values and re-run `python3 scraper/enrich_catalog.py` to update the catalog.
TOTAL_BUDGET_EUR = 400.0

BUDGET_CAPS_EUR = {
    "board": 285.0,       # Barebone kits, CNC aluminum & DIY kits, Yunzii/Akko/Keychron Q/MonsGeek
    "switch": 70.0,       # Switch packs (including full 70-110 packs & premium tactile/linear)
    "keycap": 135.0,      # Full keycap sets (PBTfans, GMK, ePBT, ISO-IT & cute sets)
    "artisan": 65.0,      # Single artisan / cute cat/bear / resin & metal novelty Esc keycaps
    "deskmat": 45.0,      # Deskmats
    "cable": 65.0,        # Coiled / aviator / custom USB-C cables
    "wrist_rest": 55.0,   # Wood / resin / silicone wrist rests
    "stabilizer": 40.0,   # Premium stabilizers
}

# Approximate FX conversion to EUR for USD-priced storefronts (e.g. Yunzii)
CURRENCY_TO_EUR = {
    "EUR": 1.0,
    "USD": 0.93,
}

# Maximum total items per category in the final catalog (keeps GitHub Pages JSON fast & snappy
# while still offering huge variety across all EU/DE vendors).
MAX_ITEMS_PER_CATEGORY = {
    "board": 400,
    "switch": 360,
    "keycap": 420,
    "artisan": 160,
    "deskmat": 130,
    "cable": 90,
    "wrist_rest": 70,
    "stabilizer": 55,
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
