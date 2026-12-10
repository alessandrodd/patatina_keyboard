#!/usr/bin/env python3
"""Enrich scraped EU/DE keyboard products into a clean, compatibility-tagged frontend catalog.

- Classifies products into: board, switch, keycap, artisan, deskmat, cable, wrist_rest, stabilizer
- Filters out out-of-stock items, refurbished/used items, non-keyboard gear, and items above budget caps
- Strips ALL prices from the public output catalog (gift mode!)
- Tags ISO-DE / ANSI layout support, form factor, mount style, profile height, switch type & sound profile,
  cute/cat/bear/pastel/cozy themes, and visual color palettes for the live 2D keyboard preview.
"""

from __future__ import annotations

import argparse
import colorsys
import concurrent.futures
import glob
import io
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image
import requests

from config import BUDGET_CAPS_EUR, CURRENCY_TO_EUR, DATA_DIR, MAX_ITEMS_PER_CATEGORY, RAW_CACHE_DIR

# ---------------------------------------------------------------------------
# Exclusion & classification regexes
# ---------------------------------------------------------------------------

GLOBAL_EXCLUDE_RE = re.compile(
    r"\b(refurbished|b-stock|b stock|used|second hand|mystery box|gift card|gutschein|"
    r"voucher|mouse\b|mice\b|gaming mouse|maus\b|mäuse|headset|headphones|earbuds|"
    r"microphone|webcam|armsleeve|arm sleeve|t-shirt|hoodie|jacket|sticker pack|"
    r"switch opener|keycap puller|switch puller|lube station|krytox|tribosys|dielectric|"
    r"brush\b|tweezers|stem holder|spring\b|springs\b|o-ring|o-rings|switch film|switch films|"
    r"switch pad|foam\b|poron|pe sheet|tape mod|screwdriver|tool kit|carrying case|travel case|"
    r"dust cover|acoustic upgrade|daughterboard|encoder|rotary knob\b|knob only|"
    r"replacement pcb|spare pcb|extra pcb|pcb only|extra plate|switch plate|plate only|"
    r"fr4 plate|pom plate|brass plate|alu plate|pc plate|weight\b|brass weight|"
    r"feet\b|gasket strip|screws|standoffs|controller|pro micro|nice!nano|oled|"
    r"diode|trrs|tenting|battery|mill-max|hotswap socket|usb receiver|dongle|"
    r"numpad only|macropad|sampler|switch tester|testing kit|mystery|sample pack|"
    r"replacement keycap|spare keycap|add-on kit|addon kit|addons\b|add-on\b|spacebar kit|"
    r"novelties kit only|hall effect|magnetic switch|stabilizer wire|stabilizer shims|stab shims)\b",
    re.I,
)

# Products that are specifically boards/kits/cases
BOARD_EXCLUDE_SUBPARTS_RE = re.compile(
    r"\b(pcb\b|plate\b|case foam|carrying case|storage case|travel case|sleeve|bag\b|"
    r"badge|weight|wrist rest|deskmat|mousepad|cable|keycap|tastenkappe|switch|schalter|"
    r"stabilizer|stabilisator|knob|frame only|bottom case|top case|middle layer|accent bar|"
    r"palm rest|acoustic kit|upgrade kit|feet|gaskets|daughterboard|hall effect|magnetic|"
    r"\bhe\b|tmr\b|rapid trigger|optical|low-profile keycap)\b",
    re.I,
)

# Wait: some boards have "magnetic" in description for magnetic wrist rest or magnetic case!
# So apply HE/magnetic/optical check mainly on TITLE, not full description.
TITLE_NON_MECH_BOARD_RE = re.compile(
    r"\b(he\b|hall effect|magnetic|tmr\b|optical|mouse|mice|headset|palm rest|wrist rest|"
    r"carrying case|travel case|dust cover|plate\b|pcb\b|foam\b|knob\b|weight\b|badge\b|"
    r"feet\b|gasket\b|case only|bottom plate|top plate|acrylic plates|middle frame)\b",
    re.I,
)

ARTISAN_RE = re.compile(
    r"\b(artisan|resin keycap|metal keycap|aluminum keycap|brass keycap|cat paw|"
    r"paw keycap|esc keycap|single keycap|1u keycap|novelty keycap|r1 keycap|"
    r"artisan tastenkappe|keycap artisan|s-craft|dwarf factory|jelly key|clackeys|"
    r"kapcave|hirosart|latrialum|salvun|rama cap|hibi\b)\b",
    re.I,
)

STABILIZER_RE = re.compile(
    r"\b(stabilizer|stabilizers|stabilisator|stabilisatoren|stabs\b|tx ap\b|durock v[23]|staebies|knight stab)\b",
    re.I,
)

WRIST_REST_RE = re.compile(
    r"\b(wrist rest|palm rest|handballenauflage|handgelenkauflage|wristrest)\b",
    re.I,
)

CABLE_RE = re.compile(
    r"\b(coiled cable|aviator cable|lemo cable|usb-c cable|usb cable|spiralkabel|"
    r"custom cable|keyboard cable|braided cable|gx16|yc8|cable\b|kabel\b)\b",
    re.I,
)

DESKMAT_RE = re.compile(
    r"\b(deskmat|desk mat|deskpad|desk pad|mousepad|mouse pad|schreibtischunterlage|mauspad)\b",
    re.I,
)

KEYCAP_RE = re.compile(
    r"\b(keycap|keycaps|tastenkappen|tastenkappe|pbt set|abs set|gmk\b|gmk cyl|pbtfans|"
    r"epbt\b|dcs\b|dsa\b|sa profile|mt3\b|kat\b|kam\b|moa profile|mda profile|xda profile|"
    r"cherry profile|oem profile|osa profile|ksa profile|asa profile|keyset|keycap set)\b",
    re.I,
)

SWITCH_RE = re.compile(
    r"\b(switch|switches|schalter|tactile|linear|clicky|silent switch|gateron|kailh|"
    r"cherry mx|akko v3|hmX|bsun|ktt|jwicks|jwk|durock|boba u4|zealio|oil king|"
    r"milky yellow|cream yellow|lavender purple|baby kangaroo|ink black|alpaca|tangerine|"
    r"holy panda|morandi|vertex v1|ws morandi|wuque|ttc\b|outemu|everglide|tecsee|leobog|"
    r"choc v[12]|low profile switch)\b",
    re.I,
)

BOARD_RE = re.compile(
    r"\b(keyboard|tastatur|barebone|barebones|diy kit|keyboard kit|custom kit|"
    r"mechanical keyboard|60%|65%|75%|80%|tkl|96%|98%|100%|1800|alice|ergo|"
    r"keychron [qvkcp]|monsgeek m|yunzii\b|akko (5075|5087|5108|3068|3084|3098|mod|acr|spr|mu01|mu02|yu01)|"
    r"neo65|neo70|neo75|neo80|zoom65|zoom75|zoom tkl|tofu60|tofu65|bakeneko|kbd67|tiger lite|"
    r"lucky65|rainy75|bridge75|nd75|crush80|evo80|cycle7|cycle8|luminkey|mode envoy|mode sonnet|"
    r"qwertykeys|qk65|qk75|qk80|qk100|corne|lily58|sofle|kyria|elora|sweep|ferris|fruitbar|"
    r"southpaw|stacked acrylic|sandwich)\b",
    re.I,
)

# ---------------------------------------------------------------------------
# Color & palette lookup (keyword-driven + Pillow thumbnail refinement)
# ---------------------------------------------------------------------------

NAMED_PALETTES: list[tuple[str, dict[str, str]]] = [
    # Cute / animal / Sanrio / pastel sets
    ("cinnamoroll", {"alpha": "#F5FAFF", "mod": "#A9D4F5", "accent": "#7FB8EC", "legend": "#386894", "case": "#E8F4FD"}),
    ("kuromi", {"alpha": "#F4EEF8", "mod": "#3A3147", "accent": "#B983E5", "legend": "#2E2438", "case": "#2C2538"}),
    ("hello kitty", {"alpha": "#FFF7FA", "mod": "#F8BBD0", "accent": "#EC407A", "legend": "#88224A", "case": "#FDE4EE"}),
    ("sakura", {"alpha": "#FFF5F8", "mod": "#F5B7C9", "accent": "#E87A9A", "legend": "#6D3B4B", "case": "#F9D6E2"}),
    ("cherry blossom", {"alpha": "#FFF5F8", "mod": "#F4B6C7", "accent": "#E36B8D", "legend": "#6B3849", "case": "#F7D3E0"}),
    ("strawberry", {"alpha": "#FFF6F7", "mod": "#F5A6B5", "accent": "#E3536B", "legend": "#702837", "case": "#FDE2E6"}),
    ("peach", {"alpha": "#FFF7F0", "mod": "#F7C5A8", "accent": "#EE8A62", "legend": "#7A3F2B", "case": "#FDE5D7"}),
    ("matcha", {"alpha": "#F4F6EE", "mod": "#A9C298", "accent": "#6E9460", "legend": "#2F4528", "case": "#DCE7D2"}),
    ("botanical", {"alpha": "#EDF2EB", "mod": "#6B8B74", "accent": "#43634E", "legend": "#253A2C", "case": "#DDE6DD"}),
    ("garden", {"alpha": "#F3F6EE", "mod": "#8AAE82", "accent": "#E5989B", "legend": "#2F4632", "case": "#E2ECD9"}),
    ("honey", {"alpha": "#FFFBF0", "mod": "#F4C95D", "accent": "#E09F24", "legend": "#5B4318", "case": "#FAEDC8"}),
    ("bee", {"alpha": "#FFFBF0", "mod": "#F2C14E", "accent": "#302E2A", "legend": "#302E2A", "case": "#F9E6B3"}),
    ("bear", {"alpha": "#FAF3E8", "mod": "#D7B492", "accent": "#A6764E", "legend": "#4D3422", "case": "#EEDCC8"}),
    ("mocha", {"alpha": "#F6EFE7", "mod": "#B6967B", "accent": "#7A583E", "legend": "#3E2B1E", "case": "#DFCBB8"}),
    ("coffee", {"alpha": "#F4ECE3", "mod": "#9E7A5D", "accent": "#6B4A33", "legend": "#352317", "case": "#D9C3AF"}),
    ("latte", {"alpha": "#F9F3EC", "mod": "#D8C0A8", "accent": "#A9825E", "legend": "#4C3725", "case": "#ECE0D1"}),
    ("cat", {"alpha": "#FFF9F4", "mod": "#F2C6C2", "accent": "#E8998D", "legend": "#5D4037", "case": "#F8E5DF"}),
    ("neko", {"alpha": "#FFF8F5", "mod": "#F3C3C9", "accent": "#E67F95", "legend": "#5A3942", "case": "#FBE3E8"}),
    ("meow", {"alpha": "#FFF9F5", "mod": "#F6C8B6", "accent": "#EC8F76", "legend": "#5C3D31", "case": "#FDE6DC"}),
    ("duck", {"alpha": "#FFFDF2", "mod": "#FAD96B", "accent": "#F2994A", "legend": "#594417", "case": "#FDF0BD"}),
    ("panda", {"alpha": "#FAFAFA", "mod": "#2A2B2E", "accent": "#8BC34A", "legend": "#212224", "case": "#ECEEEF"}),
    ("lavender", {"alpha": "#F8F5FD", "mod": "#C7B4E6", "accent": "#9678C9", "legend": "#473566", "case": "#E8DFF7"}),
    ("lilac", {"alpha": "#F8F4FC", "mod": "#CDB8E8", "accent": "#9E7CC7", "legend": "#4A3666", "case": "#EAE0F6"}),
    ("taro", {"alpha": "#F7F3FB", "mod": "#BAA2DA", "accent": "#8061B0", "legend": "#3D2B59", "case": "#E4D9F2"}),
    ("mint", {"alpha": "#F2FBF8", "mod": "#A2DEC9", "accent": "#57B89A", "legend": "#235446", "case": "#D8F3EA"}),
    ("sage", {"alpha": "#F3F6F1", "mod": "#A7B99E", "accent": "#6E8566", "legend": "#30402D", "case": "#DFE7DB"}),
    ("olivia", {"alpha": "#F6F3F0", "mod": "#353336", "accent": "#E5B2A3", "legend": "#2C2A2D", "case": "#2B292C"}),
    ("9009", {"alpha": "#EDE9DF", "mod": "#CFC8B8", "accent": "#D88985", "legend": "#3E3C38", "case": "#E2DDD2"}),
    ("retro", {"alpha": "#EEE9DC", "mod": "#C8C0AE", "accent": "#C95B48", "legend": "#3B3833", "case": "#DFD9CA"}),
    ("beige", {"alpha": "#EFECE3", "mod": "#D4CCB9", "accent": "#B3684F", "legend": "#3D3A34", "case": "#E5DFD2"}),
    ("cream", {"alpha": "#FAF6EC", "mod": "#E4DAC6", "accent": "#C89D6C", "legend": "#473E33", "case": "#F0E9D8"}),
    ("milk", {"alpha": "#FCFBF7", "mod": "#EAE4D9", "accent": "#C6A882", "legend": "#474139", "case": "#F2EDE4"}),
    ("dolch", {"alpha": "#5B5E63", "mod": "#3B3D42", "accent": "#4EB3A8", "legend": "#E6E8EB", "case": "#2D2F34"}),
    ("wob", {"alpha": "#232529", "mod": "#1A1C20", "accent": "#4F545E", "legend": "#F2F3F5", "case": "#1D1F23"}),
    ("bow", {"alpha": "#F8F8F7", "mod": "#EAEAE7", "accent": "#2C2E33", "legend": "#202226", "case": "#ECECE9"}),
    ("black on white", {"alpha": "#F8F8F7", "mod": "#EAEAE7", "accent": "#2C2E33", "legend": "#202226", "case": "#ECECE9"}),
    ("white on black", {"alpha": "#232529", "mod": "#1A1C20", "accent": "#4F545E", "legend": "#F2F3F5", "case": "#1D1F23"}),
    ("black & gold", {"alpha": "#25262A", "mod": "#1C1D20", "accent": "#D9A84E", "legend": "#E6BE6C", "case": "#1E1F23"}),
    ("blue on white", {"alpha": "#F8FAFC", "mod": "#E6EDF5", "accent": "#3B72B4", "legend": "#254E82", "case": "#EAF0F7"}),
    ("nord", {"alpha": "#434C5E", "mod": "#3B4252", "accent": "#88C0D0", "legend": "#ECEFF4", "case": "#2E3440"}),
    ("dracula", {"alpha": "#363949", "mod": "#282A36", "accent": "#FF79C6", "legend": "#F8F8F2", "case": "#21222C"}),
    ("laser", {"alpha": "#2E2554", "mod": "#221A40", "accent": "#FF3B8D", "legend": "#40E0D0", "case": "#1E173B"}),
    ("cyber", {"alpha": "#2A2B36", "mod": "#1E1F29", "accent": "#F2D03B", "legend": "#E8EBF2", "case": "#1B1C24"}),
    ("ocean", {"alpha": "#EDF5FA", "mod": "#5D92B8", "accent": "#2D5F8A", "legend": "#1E3C57", "case": "#3B6C94"}),
    ("navy", {"alpha": "#2C3A52", "mod": "#1F2A3D", "accent": "#D4A359", "legend": "#ECF1F8", "case": "#1E293B"}),
    ("forest", {"alpha": "#2D3E35", "mod": "#223029", "accent": "#C7A46B", "legend": "#EBF2ED", "case": "#202E27"}),
    ("burgundy", {"alpha": "#F5F0EE", "mod": "#6B2635", "accent": "#A63A50", "legend": "#3A1720", "case": "#5C202D"}),
    ("crimson", {"alpha": "#F4EFEF", "mod": "#8E2833", "accent": "#C93B49", "legend": "#381519", "case": "#7A222B"}),
    ("sunset", {"alpha": "#FFF5EE", "mod": "#F2A07B", "accent": "#D95D67", "legend": "#542731", "case": "#F6CEB8"}),
    ("pastel", {"alpha": "#FFFDFB", "mod": "#F4C9D6", "accent": "#A7D6F0", "legend": "#544C5C", "case": "#F5E9F0"}),
    ("rainbow", {"alpha": "#FFFDFB", "mod": "#F4BBD3", "accent": "#9ED8F5", "legend": "#4A4453", "case": "#F7F3FA"}),
    ("clear", {"alpha": "#EDF2F7", "mod": "#DCE6F0", "accent": "#8EB4D6", "legend": "#3B4A59", "case": "#DCE7F2"}),
    ("frosted", {"alpha": "#EEF3F8", "mod": "#D9E4EE", "accent": "#94B3CE", "legend": "#3A4856", "case": "#DDE6EF"}),
    ("ice", {"alpha": "#ECF6FC", "mod": "#CBE4F5", "accent": "#76B6E0", "legend": "#294D69", "case": "#D6EBF8"}),
    ("transparent", {"alpha": "#EDF2F7", "mod": "#D7E2EC", "accent": "#7EAAD1", "legend": "#364554", "case": "#D9E4EE"}),
    ("translucent", {"alpha": "#EDF2F7", "mod": "#D7E2EC", "accent": "#7EAAD1", "legend": "#364554", "case": "#D9E4EE"}),
    ("acrylic", {"alpha": "#F1F4F8", "mod": "#DCE4EC", "accent": "#8BA7C4", "legend": "#3A4552", "case": "#E0E8F0"}),
    ("walnut", {"alpha": "#F4EDE4", "mod": "#8A6345", "accent": "#5C3E28", "legend": "#332216", "case": "#6B4930"}),
    ("wood", {"alpha": "#F5EFE6", "mod": "#A67C52", "accent": "#6E4B2F", "legend": "#382618", "case": "#8B6240"}),
    ("rose", {"alpha": "#FFF4F6", "mod": "#E8AAB8", "accent": "#C96D85", "legend": "#592A38", "case": "#ECC4CE"}),
    ("pink", {"alpha": "#FFF4F8", "mod": "#F4B4CA", "accent": "#E3749A", "legend": "#5E2B3E", "case": "#F6CAD9"}),
    ("purple", {"alpha": "#F6F2FC", "mod": "#A98ED4", "accent": "#7B57B8", "legend": "#362554", "case": "#6A4C9C"}),
    ("blue", {"alpha": "#F1F6FC", "mod": "#7CA4CF", "accent": "#3B6EA5", "legend": "#223E5E", "case": "#4E78A8"}),
    ("green", {"alpha": "#F2F7F3", "mod": "#7BA888", "accent": "#467555", "legend": "#233D2C", "case": "#4B7257"}),
    ("yellow", {"alpha": "#FFFDF0", "mod": "#F3CE63", "accent": "#D99E26", "legend": "#574114", "case": "#F3D97E"}),
    ("orange", {"alpha": "#FFF7F0", "mod": "#F29E63", "accent": "#D96629", "legend": "#592B12", "case": "#E88B4F"}),
    ("red", {"alpha": "#FCF4F4", "mod": "#C9595D", "accent": "#9E2E34", "legend": "#421619", "case": "#A83B40"}),
    ("silver", {"alpha": "#F4F5F7", "mod": "#CFD4DC", "accent": "#737C8A", "legend": "#2A2E35", "case": "#D3D8E0"}),
    ("grey", {"alpha": "#EAECEF", "mod": "#9DA4AF", "accent": "#5A6270", "legend": "#25282E", "case": "#6B7280"}),
    ("gray", {"alpha": "#EAECEF", "mod": "#9DA4AF", "accent": "#5A6270", "legend": "#25282E", "case": "#6B7280"}),
    ("white", {"alpha": "#FAFAFA", "mod": "#E8E9EC", "accent": "#B8C0CC", "legend": "#282C33", "case": "#F0F1F4"}),
    ("black", {"alpha": "#2A2C31", "mod": "#1E2024", "accent": "#555B66", "legend": "#EAECEF", "case": "#202226"}),
]

DEFAULT_PALETTE = {
    "alpha": "#F7F4EE",
    "mod": "#DDD6C9",
    "accent": "#C97B63",
    "legend": "#38342E",
    "case": "#E5E2DC",
}


def hex_from_rgb(r: int, g: int, b: int) -> str:
    return f"#{max(0, min(255, r)):02x}{max(0, min(255, g)):02x}{max(0, min(255, b)):02x}"


def luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def infer_palette_from_text(text: str) -> tuple[dict[str, str], bool]:
    low = text.lower()
    for kw, pal in NAMED_PALETTES:
        if re.search(rf"(?<![a-z]){re.escape(kw)}(?![a-z])", low):
            return dict(pal), True
    return dict(DEFAULT_PALETTE), False


def shopify_thumb_url(url: str) -> str:
    if not url:
        return ""
    if "cdn.shopify.com" in url and "?" in url:
        return url + "&width=120"
    if "cdn.shopify.com" in url:
        return url + "?width=120"
    return url


def extract_palette_from_image(session: requests.Session, img_url: str) -> dict[str, str] | None:
    if not img_url:
        return None
    try:
        resp = session.get(shopify_thumb_url(img_url), timeout=8, headers={"User-Agent": "Mozilla/5.0"})
        if resp.status_code != 200 or len(resp.content) < 200:
            return None
        img = Image.open(io.BytesIO(resp.content)).convert("RGB")
        img.thumbnail((80, 80))
        # Crop center 70% to avoid pure white studio background borders
        w, h = img.size
        crop = img.crop((int(w * 0.15), int(h * 0.15), int(w * 0.85), int(h * 0.85)))
        quant = crop.quantize(colors=8, method=Image.Quantize.MEDIANCUT).convert("RGB")
        counts = quant.getcolors(maxcolors=64) or []
        counts.sort(reverse=True)

        # Filter out pure white studio backdrop (>248 all channels) if we have other colors
        usable = []
        for cnt, (r, g, b) in counts:
            if r > 246 and g > 246 and b > 246:
                continue
            usable.append((cnt, (r, g, b)))
        if not usable:
            usable = counts
        if not usable:
            return None

        # Find most saturated color as accent, brightest/most common as alpha, mid as mod
        by_sat = sorted(
            usable,
            key=lambda x: colorsys.rgb_to_hsv(x[1][0] / 255, x[1][1] / 255, x[1][2] / 255)[1]
            * (0.4 + 0.6 * min(1.0, x[0] / max(1, usable[0][0]))),
            reverse=True,
        )
        primary = usable[0][1]
        secondary = usable[1][1] if len(usable) > 1 else primary
        accent = by_sat[0][1]

        alpha_hex = hex_from_rgb(*primary)
        mod_hex = hex_from_rgb(*secondary)
        accent_hex = hex_from_rgb(*accent)
        legend_hex = "#23252A" if luminance(alpha_hex) > 0.45 else "#F4F5F7"
        return {
            "alpha": alpha_hex,
            "mod": mod_hex,
            "accent": accent_hex,
            "legend": legend_hex,
            "case": mod_hex,
        }
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Metadata taggers
# ---------------------------------------------------------------------------

def detect_layouts(title: str, blob: str, category: str) -> list[str]:
    low = (title + " " + blob).lower()
    tlow = title.lower()
    has_iso_de = bool(
        re.search(
            r"\b(iso-de|iso de|qwertz|german|deutsch|de-iso|nordic/iso|iso/ansi|ansi/iso|"
            r"iso support|supports iso|iso layout|iso kit|international kit|nor-de|norde|"
            r"de/uk|de/fr|uk/de|iso\b)\b",
            low,
        )
    )
    has_ansi = bool(
        re.search(r"\b(ansi|us layout|qwerty|ansi/iso|iso/ansi)\b", low)
    )
    # Keycaps with >= 125 keys (e.g. 130-key, 140-key, 150-key, 170-key, 210-key) almost always include ISO Enter + extra mods;
    # however true German ÄÖÜß legends need explicit DE/German/International/QWERTZ mention or DE vendor ISO-DE kit.
    iso_only_title = bool(re.search(r"\b(iso-de|iso de|qwertz|iso\b)\b", tlow)) and "ansi" not in tlow
    ansi_only_title = bool(re.search(r"\bansi\b", tlow)) and "iso" not in tlow

    if re.search(r"\b(azerty|iso-fr|iso-uk|iso-es|iso-it|iso-nordic|iso nordic)\b", tlow) and not re.search(r"\b(iso-de|de&fr|german|qwertz)\b", tlow):
        return ["ANSI"] if has_ansi else []

    if iso_only_title:
        return ["ISO-DE"]
    if ansi_only_title:
        return ["ANSI"]
    if has_iso_de and has_ansi:
        return ["ISO-DE", "ANSI"]
    if has_iso_de:
        # Many keycap sets with ISO-DE base kits support both ANSI and ISO-DE
        if category == "keycap":
            return ["ISO-DE", "ANSI"]
        return ["ISO-DE"]
    # Default for switches/artisans/extras: universal; for boards/keycaps without ISO mention: ANSI
    if category in ("board", "keycap"):
        return ["ANSI"]
    return ["ISO-DE", "ANSI"]


def detect_form_factor(title: str, blob: str) -> str:
    # Check title first for accuracy (note: avoid matching 'split backspace' or 'split shift' as split keyboard)
    for text in (title.lower(), blob.lower()):
        if re.search(
            r"\b(alice|arisu|ergo|split keyboard|split ergo|corne|lily58|sofle|kyria|elora|sweep|ferris|q8\b|q10\b|v8\b|v10\b|acr pro alice)\b",
            text,
        ):
            return "Alice / Split"
        if re.search(r"(?<!\d)60%|\b(60 percent|60-percent|cat60|chroma 60|q4\b|v4\b|k12\b|tofu60|neo60|61-key|61 key|gh60|pok3r)\b", text):
            return "60%"
        if re.search(r"(?<!\d)65%|\b(65 percent|65-percent|q2\b|v2\b|k6\b|neo65|zoom65|qk65|tofu65|lucky65|kbd67|3068|68-key|67-key|68 key|m7w|mu01|yu01|c68|al65|al66|al68|al71|b68|x71|kc68)\b", text):
            return "65%"
        if re.search(r"(?<!\d)75%|\b(75 percent|75-percent|q1\b|v1\b|k2\b|p1\b|m1\b|m1w|m1 v|5075|3084|mod007|mod 007|neo75|zoom75|qk75|rainy75|bridge75|nd75|75-key|84-key|82-key|mu02|al75|b75|c75|yz75|yz84|x75|ql75|kc84)\b", text):
            return "75%"
        if re.search(r"(?<!\d)80%|\b(tkl|80 percent|tenkeyless|q3\b|v3\b|k8\b|m3\b|m3w|5087|neo80|zoom tkl|qk80|crush80|evo80|tiger|87-key|88-key|al80|b87|yz87)\b", text):
            return "TKL (80%)"
        if re.search(r"(?<!\d)(100|96|98)%|\b(1800|full[- ]size|numpad|q5\b|q6\b|v5\b|v6\b|k4\b|k10\b|m2\b|m5\b|5098|5108|3098|3108|qk100|104-key|108-key|al98|b98|b104|c98|x98|yz98|if98|if99)\b", text):
            return "Full / 96%"
    return "75%"


def detect_mount_and_case(title: str, blob: str) -> dict[str, Any]:
    low = (title + " " + blob).lower()
    mount = "gasket"
    if re.search(r"\b(sandwich|stacked acrylic|acrylic layer|sandwich-mount|sandwich mount)\b", low):
        mount = "sandwich"
    elif re.search(r"\b(gasket|gasket-mount|gasket mount|leaf[- ]spring)\b", low):
        mount = "gasket"
    elif re.search(r"\b(top[- ]mount|top mount)\b", low):
        mount = "top"
    elif re.search(r"\b(tray[- ]mount|tray mount)\b", low):
        mount = "tray"
    elif re.search(r"\b(o-ring|oring)\b", low):
        mount = "o-ring"

    material = "aluminum"
    if re.search(r"\b(acrylic|stacked acrylic|frosted acrylic|pmma)\b", low):
        material = "acrylic"
    elif re.search(r"\b(polycarbonate|\bpc case|translucent|transparent|clear case|ice)\b", low):
        material = "polycarbonate"
    elif re.search(r"\b(wood|wooden|walnut|bamboo|oak|maple)\b", low):
        material = "wood"
    elif re.search(r"\b(aluminum|aluminium|cnc|metal case|alloy|q[1-9]\b|m1|m2|m3|neo\d|zoom\d|qk\d)\b", low):
        material = "aluminum"
    elif re.search(r"\b(abs|plastic|pbt case)\b", low):
        material = "abs"

    profile_height = "low" if re.search(r"\b(low[- ]profile|ultra[- ]slim|choc|k3\b|k1\b|k5\b|k7\b|s1\b|air75|air60)\b", low) else "high"

    if re.search(r"\b(barebone|barebones|bare bone|diy kit|keyboard kit|custom kit|kit\b)\b", title.lower()):
        build_type = "barebone"
    elif re.search(r"\b(barebone|barebones)\b", low):
        build_type = "barebone"
    else:
        build_type = "hotswap_board"

    has_knob = bool(re.search(r"\b(knob|rotary|encoder|drehregler)\b", low))
    wireless = bool(re.search(r"\b(wireless|bluetooth|2\.4g|tri-mode|trimode|qmk/via wireless|pro\b|max\b)\b", low))
    socket_type = "low_profile" if profile_height == "low" else "mx"
    translucent = material in ("acrylic", "polycarbonate") or bool(
        re.search(r"\b(frosted|translucent|transparent|clear|ice|smoke)\b", low)
    )

    return {
        "mount_style": mount,
        "material": material,
        "profile_height": profile_height,
        "build_type": build_type,
        "has_knob": has_knob,
        "wireless": wireless,
        "socket_type": socket_type,
        "translucent": translucent,
    }


def detect_switch_meta(title: str, blob: str) -> dict[str, Any]:
    low = (title + " " + blob).lower()
    tlow = title.lower()

    is_silent = bool(re.search(r"\b(silent|quiet|whisper|leise|mute|hush|dolphin|penguin|boba u4(?!t)|shrimp|lichen|fairy|frozen silent|peach v[23]|lime v[23]|haze pink)\b", tlow)) or bool(
        re.search(r"\b(silent linear|silent tactile|silent switch|silent schalter)\b", low)
    )
    if is_silent:
        sw_type = "silent"
    elif re.search(r"\b(clicky|click bar|box jade|box navy|box white|kailh blue|cherry mx blue|gateron blue|zeal clickiez)\b", tlow):
        sw_type = "clicky"
    elif re.search(r"\b(linear|lineare)\b", tlow) and "tactile" not in tlow:
        sw_type = "linear"
    elif re.search(r"\b(tactile|taktil)\b", tlow):
        sw_type = "tactile"
    elif re.search(r"\b(clicky)\b", low):
        sw_type = "clicky"
    elif re.search(r"\b(tactile|taktil|brown|panda|boba u4t|kangaroo|lavender purple|banana|quin|anubis|neapolitan|koala|kiwis|sunflower|coffee chip)\b", low):
        sw_type = "tactile"
    else:
        sw_type = "linear"

    # Sound profile for Web Audio synthesizer
    if sw_type == "silent":
        sound = "silent"
    elif sw_type == "clicky":
        sound = "clicky"
    elif sw_type == "tactile":
        sound = "tactile"
    elif re.search(r"\b(thock|thocky|deep|oil king|black ink|obsidian|midnight|dark|boba|morandi|vertex|rosewood|wood)\b", low):
        sound = "thocky"
    elif re.search(r"\b(clack|clacky|high[- ]pitch|bright|hmx|long[- ]pole|poppy|marble)\b", low):
        sound = "clacky"
    else:
        sound = "creamy"

    socket_type = "low_profile" if re.search(r"\b(low[- ]profile|choc|ks-33|ks-27|gateron low)\b", low) else "mx"
    lubed = bool(re.search(r"\b(factory lubed|pre-lubed|prelubed|lubed|vorgeschmiert)\b", low))

    # Extract actuation force if mentioned (e.g., "45g", "50gf")
    m_force = re.search(r"\b([3-7]\d)\s*(?:g|gf|cn)\b", low)
    actuation_g = int(m_force.group(1)) if m_force else (45 if sw_type == "linear" else 55 if sw_type == "tactile" else 42 if sw_type == "silent" else 50)

    # Extract pack size if mentioned (e.g. "10 switches", "35pcs", "45 pcs")
    m_pack = re.search(r"\b(10|18|30|35|36|45|50|70|90|100|110)\s*(?:pcs|pieces|switches|schalter|st[üu]ck|pack)\b", low)
    pack_size = int(m_pack.group(1)) if m_pack else (10 if "10x" in tlow else 35)

    return {
        "switch_type": sw_type,
        "sound_profile": sound,
        "socket_type": socket_type,
        "factory_lubed": lubed,
        "actuation_g": actuation_g,
        "pack_size": pack_size,
    }


def detect_keycap_meta(title: str, blob: str) -> dict[str, Any]:
    low = (title + " " + blob).lower()
    profile = "Cherry"
    for prof_name, pat in [
        ("MOA", r"\bmoa\b"),
        ("MDA", r"\bmda\b"),
        ("XDA", r"\bxda\b"),
        ("OSA", r"\bosa\b"),
        ("KSA", r"\bksa\b"),
        ("ASA", r"\basa\b"),
        ("MT3", r"\bmt3\b"),
        ("KAT", r"\bkat\b"),
        ("DSA", r"\bdsa\b"),
        ("SA", r"\bsa profile\b|\bsa\b"),
        ("OEM", r"\boem\b"),
        ("Low-Profile", r"\blow[- ]profile\b|\blsa\b|\bchoc\b"),
        ("Cherry", r"\bcherry\b|\bgmk\b|\bcyl\b"),
    ]:
        if re.search(pat, low):
            profile = prof_name
            break

    material = "PBT"
    if re.search(r"\b(double[- ]?shot abs|\babs\b|gmk\b)\b", low) and "pbt" not in low:
        material = "ABS"
    elif re.search(r"\b(polycarbonate|translucent|transparent|clear|pudding|acrylic|ceramic)\b", low):
        material = "PC / Clear"

    shine_through = bool(re.search(r"\b(shine[- ]?through|backlit|pudding|transparent|translucent|side[- ]?printed)\b", low))
    socket_type = "low_profile" if profile == "Low-Profile" else "mx"

    return {
        "profile": profile,
        "material": material,
        "shine_through": shine_through,
        "socket_type": socket_type,
    }


def detect_themes(title: str, blob: str) -> list[str]:
    low = (title + " " + blob).lower()
    tlow = title.lower()
    themes = []
    if re.search(r"\b(cat|cats|neko|meow|kitty|hello kitty|paw|cat paw|kitten|calico|ragdoll|siamese|maneki)\b", low):
        themes.append("cat")
    if re.search(r"\b(bear|bears|teddy|panda|koala|greedy bear|polar bear|boba bear|honey bear|gummy bear)\b", low):
        themes.append("bear")
    if re.search(
        r"\b(cute|kawaii|cat|bear|paw|bunny|rabbit|duck|frog|shiba|corgi|capybara|dog|puppy|"
        r"cinnamoroll|kuromi|sanrio|hello kitty|mochi|milk|peach|strawberry|sakura|cherry blossom|"
        r"pastel|sweet|candy|cookie|bakery|boba|tea|donut|ice cream|bunny|hamster|fox|owl|bee|honey)\b",
        low,
    ):
        themes.append("cute")
    if re.search(r"\b(pastel|pink|lilac|lavender|mint|peach|baby blue|cream|macaron|dream|cloud|cotton)\b", tlow):
        themes.append("pastel")
    if re.search(r"\b(sakura|botanical|floral|flower|blossom|garden|matcha|forest|leaf|moss|sage|lotus|rose|daisy)\b", tlow):
        themes.append("botanical")
    if re.search(r"\b(retro|9009|beige|vintage|classic|80s|90s|gameboy|snes|nes|dmg|macintosh|commodore)\b", tlow):
        themes.append("retro")
    if re.search(r"\b(coffee|mocha|latte|espresso|chocolate|caramel|walnut|wood|cozy|warm|autumn|biscuit|tiramisu)\b", tlow):
        themes.append("cozy")
    if re.search(r"\b(frosted|transparent|translucent|clear|ice|crystal|acrylic|jelly|pudding)\b", tlow):
        themes.append("translucent")
    if re.search(r"\b(minimal|bow|wob|black on white|white on black|monochrome|clean|minimalist)\b", tlow):
        themes.append("minimal")
    if re.search(r"\b(dark|black|obsidian|night|midnight|shadow|dracula|cyber|stealth|carbon|noir)\b", tlow):
        themes.append("dark")
    return sorted(set(themes))


def classify_product(item: dict[str, Any]) -> str | None:
    title = item.get("title") or ""
    pt = item.get("product_type") or ""
    tags_str = " ".join(item.get("tags") or [])
    desc = item.get("description") or ""
    tlow = title.lower()
    ptlow = pt.lower()
    header = f"{title} {pt} {tags_str}".lower()

    # Global exclusions on title + product_type
    if GLOBAL_EXCLUDE_RE.search(f"{title} {pt}"):
        return None
    if re.search(r"\b(mice|mouse|gaming mäuse|headset|armsleeve|tool|tools|ersatzteile|tastaturplatten)\b", ptlow):
        return None
    # Exclude mystery / bundle / promo
    if re.search(r"\b(mystery|bundle|gift|voucher|refurbished|b-stock|pre-order deposit|group buy deposit|shipping)\b", tlow):
        return None

    # 1. Deskmats (check BEFORE artisan because 'Artisan FX' is a famous mousepad brand!)
    if DESKMAT_RE.search(f"{title} {pt}"):
        return "deskmat"

    # 2. Stabilizers
    if STABILIZER_RE.search(f"{title} {pt}"):
        return "stabilizer"

    # 3. Wrist rests
    if WRIST_REST_RE.search(f"{title} {pt}"):
        return "wrist_rest"

    # 4. Cables (check before boards because titles often say 'Coiled Keyboard Cable')
    if CABLE_RE.search(f"{title} {pt}") and not re.search(r"\b(wireless keyboard|mechanical keyboard|barebone|diy kit)\b", tlow):
        return "cable"

    # 5. Artisan / novelty single keycap (title + product_type only, exclude full keycap sets)
    if (
        (ARTISAN_RE.search(f"{title} {pt}") or "artisan" in ptlow or "zomo" in tlow)
        and not re.search(r"\b(keycap set|base kit|full set|\d{2,3}[- ]key)\b", tlow)
    ):
        return "artisan"

    # 6. Keycaps (check before switches & boards because "Cherry Profile Keycaps" mentions Cherry)
    if (
        re.search(r"\b(keycap|keycaps|tastenkappen|tastenkappe|keyset)\b", f"{title} {pt}", re.I)
        or (KEYCAP_RE.search(tlow) and not re.search(r"\b(keyboard|tastatur|barebone|switch|schalter)\b", tlow))
    ):
        # Exclude single spacebar / add-on kits unless ISO-DE kit
        if re.search(r"\b(novelty kit|novelties|accent kit|spacebar|numpad kit|40s kit|ortho kit)\b", tlow) and not re.search(r"\b(base|full|set|iso-de|iso de)\b", tlow):
            return None
        return "keycap"

    # 7. Switches (allow titles like 'YUNZII Milk V2 Mechanical Keyboard Linear Switch')
    if (
        re.search(r"\b(switch|switches|schalter)\b", f"{title} {pt}", re.I)
        and not re.search(r"\b(barebone|keycap|tastenkappe|deskmat|opener|puller|film|pad|lube|tester)\b", tlow)
        and not re.search(r"\b(wireless.*keyboard|qmk/via.*keyboard|custom.*keyboard|hotswap.*keyboard)\b", tlow)
    ):
        return "switch"

    # 8. Boards / Barebone Kits / DIY Cases
    if (
        BOARD_RE.search(f"{title} {pt}")
        and not TITLE_NON_MECH_BOARD_RE.search(tlow)
        and not re.search(r"\b(numpad|calculator|sticker|stickers|artisan)\b", tlow)
    ):
        if re.search(r"\b(keyboard|tastatur|diy kit|kits|custom keyboard|benutzerdefinierte tastatur)\b", ptlow) or re.search(
            r"\b(keyboard|tastatur|barebone|diy kit|kit\b|60%|65%|75%|80%|tkl|100%|alice|keychron|monsgeek|akko|neo\d|zoom\d|qk\d|tofu\d|lucky65|rainy75|bridge75|fruitbar|southpaw|corne|sofle|lily58)\b",
            tlow,
        ):
            # Exclude raw switches/keycaps/parts misclassified
            if not BOARD_EXCLUDE_SUBPARTS_RE.search(tlow):
                return "board"

    return None


BOARD_SUBPART_VARIANT_RE = re.compile(
    r"\b(pcb|plate|battery cover|accent pack|black accent|badge|weight|foam only|protector|"
    r"feet|gasket strip|carry case|daughterboard|wrist rest|stabilizer|screw|vorbestellung|pre-?order)\b",
    re.I,
)

KEYCAP_ADDON_VARIANT_RE = re.compile(
    r"\b(novelties|novelty|spacebar|spacebars|numpad|accent|deskmat|artisan|cable|40s|"
    r"macro|ortho|extension|bars\b|child kit|rama|hibi|thok|metal|salvun|norde|nor-?de|"
    r"international|iso kit|spare|addon|add-on|relegendable|latin|hiragana kit)\b",
    re.I,
)


def pick_best_variants(item: dict[str, Any], cat: str, max_price_eur: float) -> list[dict[str, Any]]:
    """Return available variants within EUR budget cap (WITHOUT exposing prices)."""
    fx = CURRENCY_TO_EUR.get((item.get("currency") or "EUR").upper(), 1.0)
    min_price_eur = 32.0 if cat == "board" else 14.0 if cat == "keycap" else 1.0
    valid = []
    seen_titles = set()
    for v in item.get("variants") or []:
        if not v.get("available"):
            continue
        price_eur = float(v.get("price") or 0) * fx
        if price_eur < min_price_eur or price_eur > max_price_eur:
            continue
        vtitle = (v.get("title") or "Default").strip()
        if vtitle.lower() == "default title":
            vtitle = "Standard"
        if cat == "board" and BOARD_SUBPART_VARIANT_RE.search(vtitle) and not re.search(r"\b(case\b|kit\b|barebone|assembled|keyboard)\b", vtitle, re.I):
            continue
        if cat == "keycap" and KEYCAP_ADDON_VARIANT_RE.search(vtitle) and not re.search(r"\b(base|full|set|kit\s*\+|all-in-one)\b", vtitle, re.I):
            continue
        if vtitle.lower() in seen_titles:
            continue
        seen_titles.add(vtitle.lower())
        valid.append(
            {
                "label": vtitle,
                "image": v.get("image") or "",
                "_price_eur": round(price_eur, 2),  # internal only; stripped before JSON write!
            }
        )
    return valid


def score_item(rec: dict[str, Any]) -> float:
    """Rank items so diverse, visual, ISO-DE, cute, and barebone highlights rise to the top."""
    s = 0.0
    if rec.get("image"):
        s += 10.0
    if "ISO-DE" in rec.get("layouts", []):
        s += 8.0
    if rec.get("category") == "board":
        if rec.get("build_type") == "barebone":
            s += 9.0
        if rec.get("mount_style") in ("sandwich", "gasket"):
            s += 4.0
        if rec.get("translucent"):
            s += 3.0
    themes = rec.get("themes", [])
    if "cat" in themes or "bear" in themes:
        s += 12.0
    if "cute" in themes or "pastel" in themes or "cozy" in themes:
        s += 6.0
    if rec.get("vendor_id") == "yunzii":
        s += 10.0
    if rec.get("vendor_country") == "DE":
        s += 3.0
    if len(rec.get("variants", [])) > 1:
        s += 2.0
    return s


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--extract-colors",
        action="store_true",
        help="Fetch small thumbnails via Pillow to refine color palettes for items without named color keywords.",
    )
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    raw_files = sorted(glob.glob(str(RAW_CACHE_DIR / "*.json")))

    candidates_by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    seen_keys: set[str] = set()
    stats_rejected = Counter()

    for fpath in raw_files:
        if fpath.endswith("_summary.json") or fpath.endswith("palette_cache.json"):
            continue
        raw_items = json.loads(Path(fpath).read_text(encoding="utf-8"))
        for item in raw_items:
            cat = classify_product(item)
            if not cat:
                stats_rejected["unclassified_or_excluded"] += 1
                continue

            cap = BUDGET_CAPS_EUR[cat]
            valid_variants = pick_best_variants(item, cat, cap)
            if not valid_variants:
                stats_rejected[f"oos_or_over_budget:{cat}"] += 1
                continue

            images = [im for im in (item.get("images") or []) if im]
            main_img = images[0] if images else (valid_variants[0].get("image") or "")
            if not main_img:
                stats_rejected[f"no_image:{cat}"] += 1
                continue

            title = item["title"].strip()
            norm_title = re.sub(r"[^a-z0-9]+", "", title.lower())
            # Deduplicate identical titles across sister stores (e.g. Akko EU & MonsGeek EU) or within same store
            vendor_group = "akko_monsgeek" if item["vendor_id"] in ("akko_eu", "monsgeek_eu") else item["vendor_id"]
            dedup_key = f"{vendor_group}::{norm_title}"
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)

            blob = f"{title} {item.get('product_type', '')} {' '.join(item.get('tags') or [])} {item.get('description', '')}"
            layouts = detect_layouts(title, blob, cat)
            themes = detect_themes(title, blob)
            palette, palette_matched = infer_palette_from_text(
                f"{title} {' '.join(v['label'] for v in valid_variants[:5])}"
            )

            rec: dict[str, Any] = {
                "id": f"{item['vendor_id']}_{item['source_id']}",
                "category": cat,
                "title": title,
                "brand": item.get("brand") or item["vendor_name"],
                "vendor": item["vendor_name"],
                "vendor_id": item["vendor_id"],
                "country": item["vendor_country"],
                "url": item["url"],
                "image": main_img,
                "variants": [
                    {"label": v["label"], **({"image": v["image"]} if v["image"] else {})}
                    for v in valid_variants[:12]
                ],
                "layouts": layouts,
                "themes": themes,
                "palette": palette,
                "_palette_matched": palette_matched,
            }

            if cat == "board":
                rec["form_factor"] = detect_form_factor(title, blob)
                rec.update(detect_mount_and_case(title, blob))
            elif cat == "switch":
                rec.update(detect_switch_meta(title, blob))
            elif cat == "keycap":
                rec.update(detect_keycap_meta(title, blob))
            elif cat == "artisan":
                rec["socket_type"] = "mx"
            elif cat == "wrist_rest":
                rec["form_factor"] = detect_form_factor(title, blob)

            # Build concise human subtitle/highlights (no prices!)
            summary = item.get("description") or ""
            if len(summary) > 180:
                summary = summary[:177].rsplit(" ", 1)[0] + "..."
            rec["summary"] = summary
            rec["_score"] = score_item(rec)
            candidates_by_cat[cat].append(rec)

    # Cap per category while ensuring balanced representation across vendors & themes
    final_items: list[dict[str, Any]] = []
    for cat, items in candidates_by_cat.items():
        cap_count = MAX_ITEMS_PER_CATEGORY.get(cat, 150)
        # Group by vendor and interleave top-scored items so no single store crowds out others
        by_vendor: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for it in items:
            by_vendor[it["vendor_id"]].append(it)
        for vlist in by_vendor.values():
            vlist.sort(key=lambda x: (-x["_score"], x["title"]))

        selected: list[dict[str, Any]] = []
        # First pass: guarantee Yunzii, cute/cat/bear, and ISO-DE highlights make it in
        priority = [
            it for it in items
            if (
                it["vendor_id"] == "yunzii"
                or "cat" in it["themes"]
                or "bear" in it["themes"]
                or "cute" in it["themes"]
                or "ISO-DE" in it["layouts"]
            )
        ]
        priority.sort(key=lambda x: (-x["_score"], x["title"]))
        selected_ids = set()
        for it in priority[: int(cap_count * 0.65)]:
            selected.append(it)
            selected_ids.add(it["id"])

        # Round-robin fill from all vendors up to cap_count
        idx = 0
        vendor_keys = sorted(by_vendor.keys())
        while len(selected) < cap_count:
            added_any = False
            for vk in vendor_keys:
                vlist = by_vendor[vk]
                if idx < len(vlist):
                    cand = vlist[idx]
                    if cand["id"] not in selected_ids:
                        selected.append(cand)
                        selected_ids.add(cand["id"])
                        if len(selected) >= cap_count:
                            break
                    added_any = True
            if not added_any:
                break
            idx += 1

        selected.sort(key=lambda x: (-x["_score"], x["title"]))
        final_items.extend(selected)

    # Optional Pillow thumbnail palette extraction for items without keyword-matched palettes
    palette_cache_path = RAW_CACHE_DIR / "palette_cache.json"
    palette_cache: dict[str, dict[str, str]] = {}
    if palette_cache_path.exists():
        try:
            palette_cache = json.loads(palette_cache_path.read_text(encoding="utf-8"))
        except Exception:
            palette_cache = {}

    if args.extract_colors:
        to_fetch = [
            it for it in final_items
            if it["category"] in ("board", "keycap", "artisan", "deskmat", "cable")
            and not it["_palette_matched"]
            and it["image"] not in palette_cache
        ]
        print(f"Extracting real color palettes from {len(to_fetch)} product thumbnails...")
        session = requests.Session()

        def _fetch_one(url: str) -> tuple[str, dict[str, str] | None]:
            return url, extract_palette_from_image(session, url)

        with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
            for url, pal in pool.map(lambda u: _fetch_one(u), [it["image"] for it in to_fetch]):
                if pal:
                    palette_cache[url] = pal

        palette_cache_path.write_text(json.dumps(palette_cache), encoding="utf-8")

    # Apply cached image palettes and strip internal fields
    for it in final_items:
        if not it.get("_palette_matched") and it["image"] in palette_cache:
            it["palette"] = palette_cache[it["image"]]
        it.pop("_palette_matched", None)
        it.pop("_score", None)

    # Compute summary stats
    cat_counts = Counter(it["category"] for it in final_items)
    vendor_counts = Counter(it["vendor"] for it in final_items)
    iso_boards = sum(1 for it in final_items if it["category"] == "board" and "ISO-DE" in it["layouts"])
    iso_keycaps = sum(1 for it in final_items if it["category"] == "keycap" and "ISO-DE" in it["layouts"])
    barebones = sum(1 for it in final_items if it["category"] == "board" and it.get("build_type") == "barebone")
    sandwich_boards = sum(1 for it in final_items if it["category"] == "board" and it.get("mount_style") == "sandwich")
    translucent_boards = sum(1 for it in final_items if it["category"] == "board" and it.get("translucent"))
    cute_items = sum(1 for it in final_items if "cute" in it.get("themes", []) or "cat" in it.get("themes", []) or "bear" in it.get("themes", []))

    catalog = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "region": "EU / Germany",
        "prices_hidden": True,
        "vendor_count": len(vendor_counts),
        "vendors": sorted(vendor_counts.keys()),
        "counts": dict(cat_counts),
        "items": final_items,
    }

    catalog_path = DATA_DIR / "catalog.json"
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    stats = {
        "generated_at": catalog["generated_at"],
        "total_items": len(final_items),
        "catalog_size_kb": round(catalog_path.stat().st_size / 1024, 1),
        "by_category": dict(cat_counts),
        "by_vendor": dict(vendor_counts.most_common()),
        "highlights": {
            "iso_de_boards": iso_boards,
            "iso_de_keycaps": iso_keycaps,
            "barebone_kits": barebones,
            "sandwich_mount_boards": sandwich_boards,
            "translucent_acrylic_boards": translucent_boards,
            "cute_cat_bear_items": cute_items,
        },
        "rejected": dict(stats_rejected),
    }
    (DATA_DIR / "catalog_stats.json").write_text(json.dumps(stats, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"Wrote {len(final_items)} enriched items to {catalog_path} ({stats['catalog_size_kb']} KB)")
    print("By category:", dict(cat_counts))
    print("Highlights:", stats["highlights"])


if __name__ == "__main__":
    main()
