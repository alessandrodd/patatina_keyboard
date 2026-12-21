#!/usr/bin/env python3
"""Enrich scraped EU/DE keyboard products into a clean, compatibility-tagged frontend catalog.

- Classifies products into: board, switch, keycap, artisan, deskmat, cable, wrist_rest, stabilizer
- Filters out out-of-stock items, refurbished/used items, non-keyboard gear, and items above budget caps
- Strips ALL prices from the public output catalog (gift mode!)
- Tags ISO-IT / ANSI layout support, form factor, mount style, profile height, switch type & sound profile,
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

from config import CURRENCY_TO_EUR, DATA_DIR, MAX_ITEMS_PER_CATEGORY, RAW_CACHE_DIR, VENDORS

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
    r"\b(he\b|hall effect|magnetic|magnetici|magnetico|tmr\b|optical|ottici|mouse|mice|headset|palm rest|wrist rest|poggiapolsi|"
    r"carrying case|travel case|dust cover|plate\b|pcb\b|foam\b|knob\b|weight\b|badge\b|"
    r"feet\b|case only|bottom plate|top plate|acrylic plates|middle frame|"
    r"stand\b|stands\b|folio|hülle|huelle|tripod|service\b|extras?\b|add-?ons?\b|accent\b|"
    r"number ?pad|nummernfeld|numpad)\b",
    re.I,
)

# Accessories / services / add-ons that must never be treated as a keyboard, keycap set, etc.
# (matched on title + product type, in every category)
NON_KEYBOARD_RE = re.compile(
    r"\b(keyboard stand|laptop stand|tablet stand|monitor stand|stand\b|folio|hülle|huelle|tripod|"
    r"assembly service|build(?:ing)? service|soldering service|lubing service|"
    r"needs base kit|requires base kit|number ?pad|nummernfeld|usb hub|monitor arm|"
    r"estrattore|dynacap|price difference|special link|tastierino|piastra|big kitty|switch pads?|switch (?:storage )?container|"
    r"keycap (?:storage|tray)|collection box|display unit|color samples|spacekeys|limited leftover units|"
    r"lubricant|schmiermittel|lube|stabilizer (?:shim|twister)|service|servizio|modding tastiere|alloggiamento (?:inferiore|superiore)|unteres gehäuse|"
    r"apri[- ]?switch|stelo per switch|domes|sliders?|dampeners?|iem|trs|interconnect cable|group[- ]buy|pre[- ]order|dekmats)\b",
    re.I,
)

# Incompatible switch technologies (Hall-Effect / magnetic, optical, electro-capacitive / Topre, TMR)
INCOMPAT_SWITCH_TECH_RE = re.compile(
    r"\b(he|hall[- ]?effect|magnetic[oaei]?|magnetisch\w*|optical|ottic[oaei]|optisch\w*|tmr|inductive|"
    r"electro[- ]?capacitive|topre|ec\s+switch(?:es)?)\b",
    re.I,
)
EC_TOKEN_RE = re.compile(r"(?:\bEC\b|\(EC\)|electro[- ]?capacitive|\btopre\b)")
SWITCH_PART_ONLY_RE = re.compile(
    r"(?:\b(?:sliders?|dampeners?|domes?|switch\s+parts?|housing\s+only|stems?\s+only)\b|"
    r"^\s*(?:stem|top|bottom)\s*-|"
    r"order\s+stem,\s*top,\s*and\s*bottom\s+housing\s+separately|"
    r"need\s+springs\s+for\s+a\s+complete\s+switch)",
    re.I,
)
SOLDER_OR_INCOMPLETE_BOARD_RE = re.compile(
    r"(?:\b(?:through[- ]?hole|easy\s+to\s+solder|solder[- ]?only|requires?\s+soldering|soldering\s+required|"
    r"gelötet\s+werden|löten\s+erforderlich|hand[- ]?solder|not\s+compatible\s+with[^.]{0,30}hotswap|"
    r"pro\s+micro[- ]based|pcb\s+assembly\s*\.?\s*for\s+a\s+complete|includes?\s+only\s+the\s+pre[- ]?soldered|"
    r"does\s+not\s+include\s+any\s+plate|pcb\s+nach\s+wahl|für\s+mx\s+und\s+ec)\b|"
    r"\bhalcyon\s+(?:corne|elora|kyria|lily58|ferris)\b)",
    re.I,
)

# Keycap *titles* that are only an add-on / sub-kit for another set
KEYCAP_ADDON_TITLE_RE = re.compile(
    r"\b(novelt(?:y|ies)|spacebars?|numpad kit|40s kit|ortho kit|add-?on kit|extension kit|"
    r"extensions?\b|accent kit|alphas? kit|mods? kit|relegendables?)\b",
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
    r"\b(wrist rest|palm rest|handballenauflage|handgelenkauflage|wristrest|poggiapolsi)\b",
    re.I,
)

CABLE_RE = re.compile(
    r"\b(coiled cable|aviator cable|usb-c cables|lemo cable|usb-c cable|usb cable|spiralkabel|"
    r"custom cable|keyboard cable|braided cable|gx16|yc8|cable\b|kabel\b|cavo a spirale|cavo aviator|cavo usb)\b",
    re.I,
)

DESKMAT_RE = re.compile(
    r"\b(deskmat|desk mat|deskpad|desk pad|mousepad|mouse pad|schreibtischunterlage|mauspad|tappetino)\b",
    re.I,
)

KEYCAP_RE = re.compile(
    r"\b(keycap|keycaps|tastenkappen|tastenkappe|copritasti|copritasto|pbt set|abs set|gmk\b|gmk cyl|pbtfans|"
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
    r"\b(keyboard|tastatur|tastiera|tastiere|barebone|barebones|diy kit|keyboard kit|custom kit|"
    r"mechanical keyboard|60%|65%|75%|80%|tkl|96%|98%|100%|1800|alice|ergo|"
    r"keychron [qvkcp]|monsgeek m|yunzii\b|akko (5075|5087|5108|3068|3084|3098|mod|acr|spr|mu01|mu02|yu01)|"
    r"neo65|neo70|neo75|neo80|zoom65|zoom75|zoom tkl|tofu60|tofu65|bakeneko|kbd67|tiger lite|"
    r"lucky65|rainy75|bridge75|nd75|crush80|evo80|cycle7|cycle8|luminkey|mode envoy|mode sonnet|"
    r"qwertykeys|qk65|qk75|qk80|qk100|corne|lily58|sofle|kyria|elora|sweep|ferris|fruitbar|"
    r"southpaw|stacked acrylic|sandwich|hibi june)\b",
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


def _rel_lum(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    chans = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        chans.append(c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * chans[0] + 0.7152 * chans[1] + 0.0722 * chans[2]


def contrast_ratio(a: str, b: str) -> float:
    la, lb = _rel_lum(a), _rel_lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def ensure_legend_contrast(pal: dict[str, str]) -> dict[str, str]:
    """Dark legends on dark keycaps (or light on light) make the preview unreadable: fix at the data level."""
    fixed = dict(pal)
    if contrast_ratio(fixed["alpha"], fixed["legend"]) < 4.5:
        dark, light = "#000000", "#FFFFFF"
        fixed["legend"] = dark if contrast_ratio(fixed["alpha"], dark) >= contrast_ratio(fixed["alpha"], light) else light
    return fixed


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

# Layout words that mean "legends for another country" (we support US ANSI and Italian ISO-IT).
_FOREIGN_CODES = r"de|ger|fra?|esp?|pt|pt-br|be|ca|uk|gb|nor|nl|ru|ko|kr|jp|cz|pl|tr|hu|swe|dan|fin|ch"
FOREIGN_LAYOUT_RE = re.compile(
    r"(?:\b(?:qwertz|german|deutsch\w*|azerty|french|français|francais|francés|frances|spanish|español|espanol|"
    r"portuguese|belgian|nordic|nordisch|nordeuk|nor-?de-?uk|korean|russian|russisch|cyrillic|hiragana|"
    r"katakana|japanese|jis|swiss|schweiz\w*|colemak|colevrak|dvorak|arabic|hebrew|turkish|polish|czech|"
    r"hungarian|esfr|de&fr|de/fr|tedesco|francese|spagnolo|britannico|nordico|svizzero|regno unito|svizzera|portugal|russo|coreano|di quella|hangul|norde|is-iso)\b"
    rf"|\b(?:{_FOREIGN_CODES})[- ](?:iso|ansi|kit|layout|version|versione)\b"
    rf"|\biso[- ](?:{_FOREIGN_CODES})\b"
    r"|\bfra:|\b(?:uk|de|es|fr|ch|jp|kr)[- ]?iso\b)",
    re.I,
)
IT_LAYOUT_RE = re.compile(
    r"\b(iso[- ]+ita?|ita?[- ]+iso|italy[- ]iso|italian|italiano|italiana|layout it|versione it)\b", re.I
)
ANSI_RE = re.compile(r"\b(ansi|us[- ]layout|us[- ]ansi|usa)\b", re.I)
BAREBONE_RE = re.compile(r"\b(bare ?bones?|diy kit|keyboard kit|custom kit|kit)\b", re.I)
FOREIGN_SENTINEL = "__foreign__"


def detect_variant_layouts(label: str, is_barebone: bool = False) -> list[str] | None:
    """Layouts a single variant label explicitly claims.

    Returns None when the label says nothing about layout (inherit the item's layouts) and
    [FOREIGN_SENTINEL] when it is explicitly a non-Italian ISO / other-language layout.
    """
    bare_iso = is_barebone or bool(re.search(r"\bbarebone\b", label, re.I))
    if FOREIGN_LAYOUT_RE.search(label) and not IT_LAYOUT_RE.search(label):
        if bare_iso and re.search(r"\biso\b", label, re.I):
            return ["ISO-IT"]
        return [FOREIGN_SENTINEL]
    has_it = bool(IT_LAYOUT_RE.search(label)) or bool(
        re.search(r"\b(it\b|italia\b)\b", label, re.I) and re.search(r"\b(iso|layout|versione|base)\b", label, re.I)
    )
    has_generic_iso = bool(re.search(r"\biso\b", label, re.I))
    has_ansi = bool(ANSI_RE.search(label))
    if (has_it or (bare_iso and has_generic_iso)) and has_ansi:
        return ["ANSI", "ISO-IT"]
    if has_it or (bare_iso and has_generic_iso):
        return ["ISO-IT"]
    if has_ansi:
        return ["ANSI"]
    if has_generic_iso:
        return [FOREIGN_SENTINEL]
    return None


def detect_layouts(
    title: str, blob: str, category: str, vendor_id: str = "", tags: list[str] | None = None
) -> list[str]:
    """Descriptions can mention optional language kits. Only listings or options establish legends."""
    if category not in ("board", "keycap"):
        return ["ANSI", "ISO-IT"]
    bare = category == "board" and bool(BAREBONE_RE.search(title))
    explicit = detect_variant_layouts(title, bare)
    if explicit == [FOREIGN_SENTINEL]:
        return []
    if explicit:
        return explicit
    # Reject listings whose description explicitly restricts them to a foreign layout (e.g. "Only offered in ISO ES").
    if not bare and re.search(
        r"\b(?:only\s+offered\s+in\s+iso[- ]?(?:es|de|fr|uk|nordic)|"
        r"nur\s+(?:im\s+|in\s+)?iso[- ]?(?:de|es|fr|uk|nordic)|"
        r"solo\s+(?:in\s+|en\s+)?iso[- ]?(?:es|de|fr|uk|nordic))\b",
        blob,
        re.I,
    ):
        return []
    # Reject listings tagged exclusively with foreign ISO layouts when neither ANSI nor ISO-IT is tagged.
    tag_list = [str(t) for t in (tags or [])]
    if tag_list and not bare:
        has_foreign_tag = any(FOREIGN_LAYOUT_RE.search(t) and not IT_LAYOUT_RE.search(t) for t in tag_list)
        has_supported_tag = any(ANSI_RE.search(t) or IT_LAYOUT_RE.search(t) for t in tag_list)
        if has_foreign_tag and not has_supported_tag:
            return []
    # Nyfter is a German ISO-DE keyboard brand unless ANSI/ISO-IT is explicitly stated.
    if vendor_id == "nyfter" and category == "board" and not bare:
        return []
    if re.search(r"\b(?:qwertz|iso-de)\b", blob, re.I) and not ANSI_RE.search(blob) and not bare:
        return []
    if bare and re.search(r"\b(?:ansi (?:and|und) iso|iso (?:and|und) ansi|ansi/iso|iso/ansi)\b", blob, re.I):
        return ["ANSI", "ISO-IT"]
    return ["ANSI"]


# Each form factor: (name, percent/key-count patterns that are safe to read from descriptions,
#                    model-code patterns that are only trusted in the *title*).
FORM_FACTOR_PATTERNS: list[tuple[str, str, str]] = [
    (
        "Alice / Split",
        r"\b(alice|arisu|split keyboard|split ergo|ergo|acr pro alice)\b",
        r"\b(corne|lily58|sofle|kyria|elora|sweep|ferris|q8|q10|v8|v10|k15|m6)\b",
    ),
    (
        "60%",
        r"(?<!\d)60%|\b(60 percent|60-percent|61-key|61 key)\b",
        r"\b(cat60|chroma 60|q4|v4|k12|k9|tofu60|neo60|gh60|pok3r|agar|d60|one 2 mini|nexus)\b",
    ),
    (
        "65%",
        r"(?<!\d)65%|\b(65 percent|65-percent|68-key|67-key|68 key|66-key)\b",
        r"\b(q2|q7|v2|k6|k7|neo65|zoom65|qk65|tofu65|lucky65|kbd67|3068|m7w|mu01|yu01|c68|al65|al66|al68|"
        r"al71|b68|x71|kc68|ikki68|eif68|paw65|if68|3068b|s-k71|bauer lite|k14)\b",
    ),
    (
        "75%",
        r"(?<!\d)75%|\b(75 percent|75-percent|75-key|84-key|82-key|84 key|82 key)\b",
        r"\b(q1|v1|k2|k3|p1|m1|m1w|5075|3084|mod007|mod 007|neo75|zoom75|qk75|rainy75|bridge75|nd75|"
        r"mu02|al75|b75|c75|yz75|yz84|x75|ql75|kc84|id80|sat75|magi75|node75|air75|halo75)\b",
    ),
    (
        "TKL (80%)",
        r"(?<!\d)80%|\b(tkl|80 percent|tenkeyless|87-key|88-key|87 key|tenkey less)\b",
        r"\b(q3|v3|k8|k1|m3|m3w|5087|neo80|zoom tkl|qk80|crush80|evo80|tiger|al80|b87|yz87|smurve80|tac87|c1|c3|8bitdo retro)\b",
    ),
    (
        "Full / 96%",
        r"(?<!\d)(100|96|98)%|\b(1800|full[- ]size|104-key|108-key|100-key|98-key|104 key)\b",
        r"\b(q5|q6|v5|v6|k4|k5|k10|k17|m2|m5|5098|5108|3098|3108|qk100|al98|b98|b104|c98|x98|"
        r"yz98|if98|if99|node100|air100|c2)\b",
    ),
]


def detect_form_factor(title: str, blob: str) -> str:
    """Pick the form factor named *first* in the title; fall back to the start of the description.

    The old implementation scanned a fixed priority list over the whole description, so an unrelated
    remark such as "also available as 60%" re-classified the board.
    """
    title_l = title.lower()

    def first_hit(text: str, use_models: bool) -> str | None:
        best: tuple[int, str] | None = None
        for name, pct_pat, model_pat in FORM_FACTOR_PATTERNS:
            for pat in (pct_pat, model_pat) if use_models else (pct_pat,):
                m = re.search(pat, text)
                if m and (best is None or m.start() < best[0]):
                    best = (m.start(), name)
        return best[1] if best else None

    if re.search(r"\bglorious barebone compact\b", title_l):
        return "60%"
    if re.search(r"\b(alice|arisu)\b", title_l):
        return "Alice / Split"
    hit = first_hit(title_l, True)
    if hit:
        return hit
    # description / tags: only the opening (the spec sentence), never model codes
    body = blob.lower()[len(title_l): len(title_l) + 700]
    return first_hit(re.sub(r"(\d)\s+%", r"\1%", body), False) or "75%"


def detect_mount_and_case(title: str, blob: str, variant_labels: list[str] | None = None) -> dict[str, Any]:
    """Case/mount facts. Only *evidence* is reported: unknown stays "unspecified" instead of a made-up default."""
    variant_labels = variant_labels or []
    tlow = title.lower()
    # Title + the opening of the description/tags (not the whole marketing text, which mentions every accessory).
    low = blob.lower()

    mount = "unspecified"
    if re.search(r"\b(sandwich[- ]mount|stacked acrylic|acrylic layer)\b", low):
        mount = "sandwich"
    elif re.search(r"\b(gasket|gasket-mount|gasket mount|leaf[- ]spring|rainy\s?75)\b", low):
        mount = "gasket"
    elif re.search(r"\b(top[- ]mount|top mount)\b", low):
        mount = "top"
    elif re.search(r"\b(tray[- ]mount|tray mount)\b", low):
        mount = "tray"
    elif re.search(r"\b(o-ring|oring)\b", low):
        mount = "o-ring"

    material = "unspecified"
    case_word = r"(?:case|body|frame|housing|chassis|shell|gehäuse|gehaeuse)"
    if re.search(r"\b(stacked acrylic|frosted acrylic|acrylic " + case_word + r"|acrylic keyboard|pmma)\b", low) or "acrylic" in tlow:
        material = "acrylic"
    elif (
        re.search(r"\b(polycarbonate|pc)\s+" + case_word + r"|\bpolycarbonate\s+(?:plate\s*&\s*case|keyboard|edition)\b|\bfrosted\s+polycarbonate\b|\b(?:translucent|clear)\s+" + case_word + r"\b", low)
        or re.search(r"\bpolycarbonate\b", tlow)
    ):
        material = "polycarbonate"
    elif re.search(r"\b(wood|wooden|walnut|bamboo|oak|maple|holz)\b", tlow) or re.search(
        r"\b(?:wood|wooden|walnut|bamboo|holz)\s+" + case_word, low
    ):
        material = "wood"
    elif re.search(
        r"\b(?:aluminum|aluminium|alu|cnc[- ]?(?:machined|aluminum)?)\s+" + case_word + r"|\bfull[- ](?:aluminum|aluminium)\b|"
        r"\bmetal " + case_word + r"|\ball[- ]metal\b|\bcnc\b|\b(?:aluminum|aluminium)\b.{0,24}\b(?:keyboard|tastatur)\b|"
        r"\b(?:q[1-9]|neo\d{2}|zoom\d{2}|qk\d{2}|tofu\s*(?:60|65|jr))\b",
        low,
    ):
        material = "aluminum"
    elif re.search(r"\b(?:abs|plastic|kunststoff)\s+" + case_word + r"|\bplastic (?:frame|body)\b", low):
        material = "abs"

    if "acryl-unterteil" in low:
        material = "aluminum / acrylic"
    profile_height = (
        "low"
        if (
            re.search(
                r"\b(low[- ]profile|ultra[- ]slim|slim|choc|k1|k3|k5|k7|s1|air75|air60|air96|air100|"
                r"k9|k15|k17|magi75|magi96|flow lite|lofree flow)\b",
                tlow,
            )
            or (re.search(r"\b(node75|node100)\b", tlow) and not re.search(r"\bhigh[- ]profile\b", tlow))
            or re.search(r"\b(low[- ]profile\s+(?:keyboard|tastatur|tastiera|mech|mechanical|wireless|switch)|ultra[- ]slim\s+wireless)\b", low[: len(tlow) + 400])
        )
        else "high"
    )

    labels_low = [v.lower() for v in variant_labels]
    if re.search(r"\b(barebone|barebones|bare bone|diy kit|keyboard kit|custom kit|case kit|kit)\b", tlow):
        build_type = "barebone"
    elif labels_low and all(re.search(r"\b(barebone|barebones|bare bone)\b", v) for v in labels_low):
        build_type = "barebone"
    else:
        build_type = "hotswap_board"

    # Some shops sell the same board assembled *and* as a barebone option: flag it so the "Barebone & DIY" filter finds it
    barebone_option = build_type == "barebone" or any(re.search(r"\b(barebone|barebones|bare bone)\b", v) for v in labels_low)

    if labels_low and all("keyboard kit" in v for v in labels_low):
        build_type = "barebone"
        barebone_option = True

    # Knob detection: explicit negative expressions ("without knob") win over bare "knob" substrings.
    no_knob_re = r"\b(without\s+knob|no\s+knob|ohne\s+knopf|ohne\s+drehregler|senza\s+manopola)\b"
    knob_re = r"\b(knob|rotary|encoder|drehregler|drehknopf|knopf|manopola)\b"
    def _label_has_knob(v: str) -> bool | None:
        if re.search(no_knob_re, v, re.I):
            return False
        if re.search(knob_re, v, re.I):
            return True
        return None
    var_knob_states = [_label_has_knob(v) for v in labels_low]
    if var_knob_states and all(s is False for s in var_knob_states):
        has_knob = False
    elif var_knob_states and all(s is True for s in var_knob_states):
        has_knob = True
    elif re.search(no_knob_re, tlow):
        has_knob = False
    else:
        has_knob = bool(
            re.search(knob_re, tlow)
            or re.search(r"\+\s*knob\b|\bdual[- ]style\s+knob\b|\bmit\s+drehknopf\b", low[: len(tlow) + 600])
        )

    # Wireless detection: respect explicit wired-only statements and per-variant wired/wireless labels.
    wired_only_re = r"\b(wired[- ]only|only\s+supports?\s+wired|does\s+not\s+support\s+wireless|no\s+wireless|nur\s+kabelgebunden|solo\s+cablata)\b"
    wireless_pos_re = r"\b(wireless|bluetooth|2\.4g|2\.4\s*ghz|tri[- ]?mode|dual[- ]?mode|kabellos\w*|senza\s+fili|bt5)\b"
    if re.search(wired_only_re, low) or (re.search(r"\b(wired|cablat[oa])\b", tlow) and not re.search(wireless_pos_re, tlow)):
        wireless = False
    else:
        wireless = bool(re.search(wireless_pos_re, low))

    # Separate PCB switch footprint from keycap stem mount for low-profile boards.
    if profile_height == "low":
        if re.search(r"\bchoc\b", tlow) or (labels_low and all(v.strip() == "choc" for v in labels_low)):
            socket_type = "kailh_choc_v1"
        elif re.search(r"\b(air75\s*v3|air60\s*v3|air100|node75|node100)\b", tlow) or re.search(r"\b(?:blush|red|brown|silver)\s+nano\b", " ".join(labels_low)):
            socket_type = "gateron_lp_3"
        elif re.search(r"\b(lofree\s+flow|magi75|magi96)\b", tlow):
            socket_type = "kailh_lp_pom"
        elif re.search(r"\b(keychron|air75\s*v2|gateron\s+low[- ]?profile|ks-33)\b", low[: len(tlow) + 500]):
            socket_type = "gateron_lp"
        else:
            socket_type = "low_profile_unknown"
    else:
        socket_type = "mx"
    keycap_stem = "choc" if socket_type == "kailh_choc_v1" else "mx"

    translucent = material in ("acrylic", "polycarbonate", "aluminum / acrylic") or "translucent top" in low or bool(
        re.search(r"\b(frosted|translucent|transparent|clear|ice|smoke)\b", tlow)
    )

    # LED / PCB switch orientation: south-facing avoids Cherry-profile interference; north-facing favors shine-through
    led_orientation = "unspecified"
    has_south_txt = bool(re.search(
        r"south[- ]?facing|nach\s+süden|süd[- ]?(?:ausgerichtet|facing|led)|rivolt[oaei]\s+a\s+sud|verso\s+sud|orientad[oa]s?\s+al\s+sur",
        low,
    ))
    has_north_txt = bool(re.search(
        r"north[- ]?facing|nach\s+norden|nord[- ]?(?:ausgerichtet|facing|led)|rivolt[oaei]\s+a\s+nord|verso\s+nord|orientad[oa]s?\s+al\s+norte",
        low,
    ))
    if has_south_txt and not has_north_txt:
        led_orientation = "south"
    elif has_north_txt and not has_south_txt:
        led_orientation = "north"
    elif re.search(
        r"\b(gmmk\s*2|glorious barebone|nyfboard|8bitdo retro|3068b|3098|lofree flow|air75|air100|"
        r"keychron\s+c[123]\b|keychron\s+k[23678]\s+(?:wireless|\(version|\(ansi|\(iso|v2))",
        tlow,
    ) and not re.search(r"\b(pro|max|ultra)\b", tlow):
        led_orientation = "north"
    elif re.search(
        r"\b(rainy\s?75|keychron\s+[qv]\d|keychron\s+k\d+\s+(?:pro|max|ultra)|lemokey|"
        r"yunzii\s+(?:c68|c75|c98|b75|b87|b98|b104|al80|al98|x71|x98|if68|if75|if99|ql75|ql108)|"
        r"monsgeek|5075b|mod\s*00[67]|mu01|mineral\s*0[12]|gem\s*01|tac87|"
        r"tofu6[05]|tofu jr|kbdfans|neo ergo|evo80|qk100|nd75|nd104|zoomtkl|ikki68|sat75|"
        r"bauer lite|praxis im|idobao|d60lite|paw65|halo75|mochi craft|mkc75)\b",
        tlow,
    ):
        led_orientation = "south"

    # Tri-state backlight: True (confirmed RGB/backlight), False (confirmed no RGB/backlight), None (unconfirmed)
    no_backlight_re = r"\b(no\s+(?:per[- ]?key\s+)?rgb|no\s+backlight|without\s+(?:rgb|backlight)|non[- ]?rgb|non[- ]?backlit|ohne\s+rgb|senza\s+rgb|8bitdo\s+retro|rainy\s?75\s+lite)\b"
    yes_backlight_re = r"\b(rgb\b|per[- ]?key\s+rgb|backlight|backlit|hintergrundbeleuchtung|retroilluminazione|rgb[- ]?beleuchtung|white\s+led|south[- ]?facing\s+(?:rgb|led)|north[- ]?facing\s+(?:rgb|led))\b"
    if re.search(no_backlight_re, low):
        has_backlight: bool | None = False
    elif re.search(yes_backlight_re, low):
        has_backlight = True
    else:
        has_backlight = None

    return {
        "mount_style": mount,
        "sandwich_foam": "sandwich foam" in low,
        "material": material,
        "profile_height": profile_height,
        "build_type": build_type,
        "barebone_option": barebone_option,
        "has_knob": has_knob,
        "wireless": wireless,
        "socket_type": socket_type,
        "keycap_stem": keycap_stem,
        "translucent": translucent,
        "led_orientation": led_orientation,
        "has_backlight": has_backlight,
    }


YOUTUBE_RE = re.compile(
    r"https?://(?:www\.)?(?:youtube\.com/(?:watch\?v=|embed/|shorts/)|youtu\.be/)([A-Za-z0-9_-]{11})"
)


def extract_youtube_url(text: str | None) -> str | None:
    if not text:
        return None
    m = YOUTUBE_RE.search(text)
    return f"https://www.youtube.com/watch?v={m.group(1)}" if m else None


def detect_sound_pack(text: str, sw_type: str, sound_profile: str) -> str:
    """Map a switch title/option to one of the 9 real microphone-recorded audio packs in ./audio/."""
    low = text.lower()
    if sw_type == "silent" or sound_profile == "silent":
        return "silent"
    if sw_type == "clicky" or sound_profile == "clicky":
        return "mx_blue"
    if sw_type == "tactile" or sound_profile == "tactile":
        if re.search(r"\b(brown|braun|marrone|pewter|light tactile|banana|banane|phantom brown)\b", low):
            return "mx_brown"
        if re.search(r"\b(topre|\bec\b|electro[- ]capacitive|soft|marshmallow|cushion)\b", low):
            return "topre_ec"
        return "oreo"
    # Linear switches split across 4 distinct real recorded linear packs
    if re.search(r"\b(black ink|ink black|mx black|cherry.*black|vintage black|obsidian|midnight|heavy linear|oil king|dark|nero|schwarz)\b", low):
        return "japanese_black"
    if re.search(r"\b(milky yellow|yellow|gelb|giallo|thock|thocky|deep|morandi|vertex|rosewood|caramel|coffee|wood|boba lt)\b", low):
        return "milky_yellow"
    if sound_profile == "clacky" or re.search(r"\b(hmx|clack|bright|crystal|silver|argento|silber|speed|red|rot|rosso|long[- ]pole|poppy|marble)\b", low):
        return "crystal_purple"
    if sound_profile == "thocky":
        return "milky_yellow"
    return "nk_cream"


def extract_pack_qty(text: str, allow_bare_int: bool = False) -> int | None:
    """Parse switch pack quantity (e.g. '35pcs', '10 Stück', 'x10', '45 Switches', or bare '70')."""
    if not text:
        return None
    low = text.lower().strip()
    if allow_bare_int and re.fullmatch(r"\d{1,3}", low):
        n = int(low)
        return n if 1 <= n <= 200 else None
    pats = [
        r"\b(\d{1,3})\s*(?:pcs?\.?|pieces?|st[üu]ck|pz\.?|switches?|schalter|interruttori)\b",
        r"(?:^|[\s(/\[]|pack\s+of\s+|set\s+of\s+|mit\s+)(\d{1,3})\s*(?:x\b|pcs?\b|st[üu]ck|pz\.?|switches?|schaltern?)",
        r"\bx\s*(\d{1,3})\b",
        r"\b(\d{1,3})x\b",
    ]
    for pat in pats:
        m = re.search(pat, low)
        if m:
            n = int(m.group(1))
            if 1 <= n <= 200:
                return n
    return None


def parse_actuation_force(title: str, desc: str) -> int | None:
    """Prefer explicitly labeled operating/actuation force (EN/DE/IT); avoid grabbing minimum or bottom-out force."""
    num = r"([2-9]\d)(?:\.\d)?\s*(?:±\s*\d+(?:\.\d)?)?\s*(?:gf|g|cn)\b"
    pats = [
        # EN/DE/IT label followed by number (with optional parenthetical, 'of'/'is'/'di', 'ca.'/'≈')
        rf"(?:operating|operation|actuation|trigger)\s+force\s*(?:\([^)]*\))?\s*(?:is|of|:|=)?\s*(?:around|approx\.?|ca\.?|rund|about|[≈~])?\s*{num}",
        rf"(?:forza\s+di\s+attuazione)\s*(?:di|:|=)?\s*(?:ca\.?|[≈~])?\s*{num}",
        rf"(?:aktivierungs|ausl[öo]se|bet[äa]tigungs)kraft\s*(?:\([^)]*\))?\s*(?::|=)?\s*(?:around|approx\.?|ca\.?|rund|etwa|[≈~])?\s*{num}",
        # Number immediately followed by actuation/operating force label (e.g. "60gf Operating Force", "45gf Aktivierungskraft", "50g actuation")
        rf"(?<![\d.]){num}\s*(?:operating\s+force|operation\s+force|actuation(?:\s+force)?|aktivierungskraft|ausl[öo]sekraft|bet[äa]tigungskraft|liegt\s+die\s+aktivierungskraft)\b",
    ]
    for pat in pats:
        m = re.search(pat, desc, re.I)
        if m:
            return int(m.group(1))
    m_title = re.search(r"(?<![\d.])([2-9]\d)(?:\.\d)?\s*(?:gf|g|cn)\b", title, re.I)
    if m_title:
        return int(m_title.group(1))
    return None


def detect_switch_meta(title: str, blob: str) -> dict[str, Any]:
    low = (title + " " + blob).lower()
    tlow = title.lower()

    is_silent = bool(re.search(r"\b(silent|silenzioso|quiet|whisper|leise|mute|hush|dolphin|penguin|boba u4(?!t)|shrimp|lichen|fairy|frozen silent|peach v[23]|lime v[23]|haze pink)\b", tlow)) or bool(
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

    # Sound profile for the Web Audio synthesizer (title-driven: descriptions mention "dark mode", "wood" desks etc.)
    if sw_type == "silent":
        sound = "silent"
    elif sw_type == "clicky":
        sound = "clicky"
    elif sw_type == "tactile":
        sound = "tactile"
    elif re.search(r"\b(thock|thocky|deep|oil king|black ink|obsidian|midnight|dark|boba|morandi|vertex|rosewood|wood)\b", tlow):
        sound = "thocky"
    elif re.search(r"\b(clack|clacky|high[- ]pitch|bright|hmx|long[- ]pole|poppy|marble)\b", tlow):
        sound = "clacky"
    else:
        sound = "creamy"

    if re.search(r"\b(ks-33|ks-27|gateron\s+low[- ]?profile|gateron\s+a\s+profilo\s+basso|low[- ]?profile\s+silent\s+switch|switch\s+silenzioso\s+low\s+profile)\b", low):
        socket_type = "gateron_lp"
        keycap_stem = "mx"
    elif re.search(r"\b(choc|kailh\s+low[- ]?profile\s+choc)\b", tlow):
        socket_type = "kailh_choc_v1"
        keycap_stem = "choc"
    elif re.search(r"\blow[- ]?profile\b", tlow):
        socket_type = "gateron_lp"
        keycap_stem = "mx"
    else:
        socket_type = "mx"
        keycap_stem = "mx"
    lubed = bool(re.search(r"\b(factory[- ]?lubed|pre[- ]?lubed|prelubed|vorgeschmiert|lubrication\s*[:=]?\s*yes)\b", low)) and not bool(
        re.search(r"\b(unlubed|factory[- ]?lubed\s*[:=]?\s*no|lubrication\s*[:=]?\s*no)\b", low)
    )
    long_pole = bool(re.search(r"\b(long[- ]?pole|extended\s+pole|early\s+bottom(?:ing)?)\b", low))
    pin_count: int | None = None
    if re.search(r"\b5[- ]?pin\b|\bpcb[- ]?mount\b", low) and not re.search(r"\b3[- ]?pin\b", low):
        pin_count = 5
    elif re.search(r"\b3[- ]?pin\b|\bplate[- ]?mount\b", low) and not re.search(r"\b5[- ]?pin\b", low):
        pin_count = 3

    # Actuation force only when clearly stated as operating/actuation force or in the title.
    actuation_g = parse_actuation_force(title, blob)
    # Only extract product-level pack_qty from title or explicit pack wording (ignore promo "Gift: 10pcs" text).
    desc_no_gift = re.sub(r"\bgift:\s*\d+\s*pcs?\b", "", blob[:450], flags=re.I)
    pack_qty = extract_pack_qty(title) or extract_pack_qty(desc_no_gift)
    sound_pack = detect_sound_pack(title, sw_type, sound)

    return {
        "switch_type": sw_type,
        "sound_profile": sound,
        "sound_pack": sound_pack,
        "socket_type": socket_type,
        "keycap_stem": keycap_stem,
        "factory_lubed": lubed,
        "long_pole": long_pole,
        "pin_count": pin_count,
        "actuation_g": actuation_g,
        "pack_qty": pack_qty,
    }


def detect_keycap_meta(title: str, blob: str) -> dict[str, Any]:
    low = (title + " " + blob).lower()
    tlow = title.lower()
    opening = low[: len(tlow) + 450]
    profile_pats = [
        ("GK7", r"\bgk7\b"),
        ("MAO", r"\bmao\b"),
        ("MOG", r"\bmog\b"),
        ("SAL", r"\bsal\b"),
        ("BottleCap", r"\bbottlecap\b"),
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
        ("Low-Profile", r"\blow[- ]profile\b|\blsa\b|\blpf\b|\bpff\b|\bchoc\b|\bmbk\b"),
        ("Cherry", r"\b(?:cherry|kirsch)\b|\bgmk\b|\bcyl\b"),
    ]
    found = next((name for name, pat in profile_pats if re.search(pat, tlow)), None)
    if not found:
        found = next((name for name, pat in profile_pats if re.search(pat, opening)), None)
    profile = found or "Unspecified"

    material = "PBT"
    if re.search(r"\b(double[- ]?shot abs|abs|gmk)\b", tlow) and "pbt" not in tlow:
        material = "ABS"
    elif re.search(r"\b(polycarbonate|translucent|transparent|clear|pudding|acrylic|ceramic)\b", tlow):
        material = "PC / Clear"

    shine_through = bool(re.search(r"\b(shine[- ]?through|backlit|pudding|retroilluminat[ioe])\b", tlow))

    # Separate keycap stem compatibility (MX cross stem vs Kailh Choc 2-prong) from height!
    is_choc = bool(re.search(r"\b(kailh\s+choc|choc\s+(?:v1|switches|transparent|glow|keycaps?)|mbk)\b", opening))
    keycap_stem = "choc" if is_choc else "mx"
    keycap_height = "low" if (profile == "Low-Profile" or is_choc or re.search(r"\blow[- ]?profile\b|\bbasso\s+profilo\b|\bprofilo\s+basso\b", opening)) else "standard"
    socket_type = "choc" if keycap_stem == "choc" else "mx"

    return {
        "profile": profile,
        "material": material,
        "shine_through": shine_through,
        "socket_type": socket_type,
        "keycap_stem": keycap_stem,
        "keycap_height": keycap_height,
    }


def detect_themes(title: str, blob: str) -> list[str]:
    """Themes come from the title (+ tags / product type), not the marketing paragraph.

    Descriptions of ordinary boards mention "cute colourways", "dark mode", "cat" (as in category) etc.
    """
    head = blob[: len(title) + 200]  # title + product type + the start of the tags
    low = head.lower()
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
    tlow = title.lower()
    ptlow = pt.lower()

    # Global exclusions on title + product_type
    if GLOBAL_EXCLUDE_RE.search(f"{title} {pt}"):
        return None
    if re.search(r"\b(mice|mouse|gaming mäuse|headset|armsleeve|tool|tools|ersatzteile|tastaturplatten)\b", ptlow):
        return None
    # Exclude mystery / bundle / promo
    if re.search(r"\b(mystery|bundle|gift|voucher|refurbished|b-stock|pre-order deposit|group buy deposit|shipping)\b", tlow):
        return None
    # Stands, folios, tripods, services, number pads, "needs base kit" add-ons ...
    if NON_KEYBOARD_RE.search(f"{title} {pt}"):
        return None

    # Incompatible switch technologies and non-mechanical keyboards (EN / IT / DE).
    tags_str = " ".join(str(t) for t in (item.get("tags") or []))
    desc_head = (item.get("description") or "")[:450]
    if re.search(
        r"\b(he|optical|ottic[oaei]|optisch\w*|tmr|magnetic[oaei]?|magnetisch\w*|inductive|actto|keychron b\d+|is0gr2)\b",
        tlow,
    ):
        return None
    if EC_TOKEN_RE.search(f"{title} {pt} {tags_str}"):
        return None
    if INCOMPAT_SWITCH_TECH_RE.search(f"{pt} {tags_str}"):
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

    if re.search(r"\bkeycaps?\b", tlow) and re.search(r"\bquantity:\s*1\s*pc\b", item.get("description", ""), re.I):
        return "artisan"

    if re.search(r"\btastenkappen-set\b", (item.get("description") or "")[:100], re.I) and "artisan" in ptlow:
        return None

    # 5. Artisan / novelty single keycap (title + product_type only, exclude full keycap sets & HIBI boards/keysets)
    if (
        (ARTISAN_RE.search(f"{title} {pt}") or "artisan" in ptlow or "zomo" in tlow)
        and not re.search(r"\b(keycap set|base kit|full set|\d{2,3}[- ]key|hibi\s+pbt|hibi\s+june)\b", tlow)
    ):
        return "artisan"

    # 6. Keycaps (check before switches & boards because "Cherry Profile Keycaps" mentions Cherry,
    #    but NEVER steal complete keyboards whose title mentions included keycaps, e.g. "Nyfboard ... mit PBT Keycaps").
    is_whole_keyboard_title = bool(
        re.search(r"\b(nyfboard|tastatur|tastiera|keyboard|hibi\s+june)\b", tlow)
        and not re.search(r"\b(keycap|keycaps|tastenkappen|copritasti|keyset)\b\s*(?:set|kit|\(|$)", tlow)
    ) or (ptlow == "tastatur" and bool(re.search(r"\bmit\b.*\bkeycaps?\b", tlow)))
    if not is_whole_keyboard_title and (
        re.search(r"\b(keycap|keycaps|tastenkappen|tastenkappe|copritasti|copritasto|keyset)\b", f"{title} {pt}", re.I)
        or (KEYCAP_RE.search(tlow) and not re.search(r"\b(keyboard|tastatur|tastiera|tastiere|barebone|switch|schalter)\b", tlow))
    ):
        # Exclude add-on sub-kits (novelties, spacebars, extensions, alphas-only ...): they need a base kit
        if KEYCAP_ADDON_TITLE_RE.search(tlow) or re.search(r"\b(40s|ergo blanks|switches and keycaps)\b", tlow):
            return None
        if re.search(r"\bkeycap set (?:ua / )?de$", tlow) or re.search(r"\brussian layout keycap", item.get("description") or "", re.I):
            return None
        return "keycap"

    # 7. Switches (allow titles like 'YUNZII Milk V2 Mechanical Keyboard Linear Switch')
    if (
        re.search(r"\b(switch|switches|schalter)\b", f"{title} {pt}", re.I)
        and not re.search(r"\b(barebone|keycap|tastenkappe|deskmat|opener|puller|film|pad|lube|tester)\b", tlow)
        and not re.search(r"\b(wireless.*keyboard|qmk/via.*keyboard|custom.*keyboard|hotswap.*keyboard)\b", tlow)
    ):
        if INCOMPAT_SWITCH_TECH_RE.search(desc_head) or SWITCH_PART_ONLY_RE.search(f"{title} {desc_head}"):
            return None
        return "switch"

    # 8. Boards / Barebone Kits / DIY Cases
    if (
        BOARD_RE.search(f"{title} {pt}")
        and not TITLE_NON_MECH_BOARD_RE.search(tlow)
        and not re.search(r"\b(numpad|calculator|sticker|stickers|artisan)\b", tlow)
    ):
        # Case-only accessories, micropads and 40% boards cannot take a standard preview layout.
        if re.search(r"\b(case(?: kit)?$|q9\b|40%)", tlow):
            return None
        # Exclude solder-only, through-hole, and PCB-only DIY projects from the guided gift catalog.
        if SOLDER_OR_INCOMPLETE_BOARD_RE.search(f"{title} {pt} {tags_str} {item.get('description') or ''}"):
            return None
        if re.search(r"\b(keyboard|tastatur|tastiera|tastiere|diy kit|kits|custom keyboard|benutzerdefinierte tastatur)\b", ptlow) or re.search(
            r"\b(keyboard|tastatur|tastiera|tastiere|barebone|diy kit|kit\b|60%|65%|75%|80%|tkl|100%|alice|keychron|monsgeek|yunzii|akko|neo\d|zoom\d|qk\d|tofu\d|lucky65|rainy75|bridge75|fruitbar|southpaw|corne|sofle|lily58|hibi\s+june)\b",
            tlow,
        ):
            # Exclude raw switches/keycaps/parts misclassified
            if not BOARD_EXCLUDE_SUBPARTS_RE.search(tlow):
                return "board"

    return None


BOARD_SUBPART_VARIANT_RE = re.compile(
    r"\b(pcb|plate|battery cover|accent pack|black accent|badge|weight|foam only|protector|"
    r"feet|gasket strip|carry case|daughterboard|wrist rest|stabilizer|screw|vorbestellung|pre-?order|add-?on)\b",
    re.I,
)

# Keycap variants that are *never* a standalone purchase: they are add-ons for a base kit.
# These always win over "base"/"set" words ("40s / Ortho Base Kit", "NorDeUk Kit (needs Base Kit)").
KEYCAP_ADDON_STRONG_RE = re.compile(
    r"(needs?\s+base|requires?\s+base|\bextensions?\b|\badd-?ons?\b|\badditions?\b|\bnovelt\w*|\bspacebars?\b|"
    r"\bnumpad\b|\bdeskmat\b|\bartisans?\b|\bcable\b|\b40s?\b|\b40%|\bmacro\b|\bortho\b|child kit|\brama\b|\bhibi\b|"
    r"\bthok\b|\bsalvun\b|\brelegend\w*|\blatin\b|\bhiragana\b|\bkatakana\b|\bcolemak\b|\bcolevrak\b|\bdvorak\b|"
    r"\bspare\b|\bsleeves\b|\bswitches\b|\bsampler\b|\bligature\b|\bwhitespace\b|\bobscure\b|\bprogram\b|"
    r"^\s*mac\s*$|\bmac\s*(?:kit|add-?on)\b|\bsublegend\b|\bcangjie\b|\b(?:german|deutsche?|iso|international) kit\b|^\s*iso\s*$|"
    r"\bhobbyist\b|\bbe the (?:weeb|komrad)\b|\bcommands\b|\bcover kit\b|\bfunction row\b|\bspecialt\w*)",
    re.I,
)
# Words that make a variant a partial kit unless it also says it is a full/complete set
KEYCAP_ADDON_SOFT_RE = re.compile(
    r"\b(alphas?|mods?|modifiers?|extras?|accents?|icons?|metal|international|iso kit|numbers?|space|bars)\b", re.I
)
KEYCAP_FULL_RE = re.compile(r"\b(full|complete|komplett\w*|vollst\w*|all-?in-?one|base kit|core kit)\b", re.I)

# Option labels that point at a warehouse outside the EU (customs / long delivery)
NON_EU_WAREHOUSE_RE = re.compile(r"\((?:cn|china)\)|\bcn warehouse\b|\bchina warehouse\b|\bdefault\(cn\)", re.I)

# Second-hand / refurbished / B-stock options hidden inside variant names ("Red-USED(Secondhand)")
USED_VARIANT_RE = re.compile(r"\b(used|secondhand|second[- ]hand|gebraucht|refurb\w*|b-?stock|open[- ]box|damaged)\b", re.I)

# Currency amounts must never reach the public catalog, even inside free text
AMOUNT = r"\b\d+(?:[.,\s]\d+)*"
CURRENCY = r"(?:[€$£¥]|\b(?:eur|euros?|usd|gbp|chf|cad|aud|jpy))"
CURRENCY_RE = re.compile(
    rf"(?:{CURRENCY}\s*{AMOUNT}|{AMOUNT}\s*(?:[€$£¥]|(?:eur|euros?|usd|gbp|chf|cad|aud|jpy)\b)|[€$£¥])", re.I
)


def scrub_prices(text: str) -> str:
    return re.sub(r"\s{2,}", " ", CURRENCY_RE.sub("", text)).strip()


SHOPIFY = {v["id"] for v in VENDORS if v["platform"] == "shopify"}
NON_ESC_SIZE = re.compile(r"\b(?:1\.\d+|[2-9](?:\.\d+)?)u\b", re.I)


def is_addon_keycap_variant(label: str) -> bool:
    if KEYCAP_ADDON_STRONG_RE.search(label):
        return True
    if KEYCAP_ADDON_SOFT_RE.search(label) and not KEYCAP_FULL_RE.search(label):
        return True
    return False


def pick_best_variants(item: dict[str, Any], cat: str) -> list[dict[str, Any]]:
    """Return available standalone variants (no upper budget cap; WITHOUT exposing prices).

    Drops sub-minimum placeholder/spare prices, variants that cannot be bought on their own
    (keycap add-on kits), explicit non-Italian layouts (AZERTY, Korean, UK-ISO, Nordic ...),
    and non-EU warehouses when an EU alternative exists.
    Variants that explicitly claim a layout carry it in ``layouts``.
    """
    fx = CURRENCY_TO_EUR.get((item.get("currency") or "EUR").upper(), 1.0)
    min_price_eur = 32.0 if cat == "board" else 14.0 if cat == "keycap" else 1.0
    # Modular sets often have small child kits; require a standalone base/full kit.
    modular = re.search(r"\b(gmk|epbt|kat|kam|pbtfans|dcs|swg|keykobo|kkb|kap|dmk|mw|milkyway|deadline)\b", item["title"], re.I)
    bare = cat == "board" and bool(BAREBONE_RE.search(item["title"]))
    valid = []
    seen_titles = set()
    for v in item.get("variants") or []:
        if not v.get("available"):
            continue
        price_eur = float(v.get("price") or 0) * fx
        if price_eur < min_price_eur:
            continue
        vtitle = scrub_prices((v.get("title") or "Default").strip()) or "Standard"
        if USED_VARIANT_RE.search(vtitle):
            continue
        if vtitle.lower() in ("default title", "default"):
            vtitle = "Standard"
        if cat == "board":
            if re.search(r"\b(non[- ]?hot[- ]?swap|solder(?:ed|ing)?|hand[- ]?solder|saldat[oaei]|electro[- ]?capacitive)\b", vtitle, re.I):
                continue
            if EC_TOKEN_RE.search(vtitle) or INCOMPAT_SWITCH_TECH_RE.search(vtitle):
                continue
            if BOARD_SUBPART_VARIANT_RE.search(vtitle) and not re.search(r"\b(case\b|kit\b|barebone|assembled|keyboard)\b", vtitle, re.I):
                continue
        if cat == "switch":
            if INCOMPAT_SWITCH_TECH_RE.search(vtitle) or EC_TOKEN_RE.search(vtitle) or SWITCH_PART_ONLY_RE.search(vtitle):
                continue
        v_layouts: list[str] | None = None
        if cat in ("board", "keycap"):
            v_layouts = detect_variant_layouts(vtitle, is_barebone=bare)
            if v_layouts == [FOREIGN_SENTINEL]:
                continue
        if cat == "keycap":
            if is_addon_keycap_variant(vtitle):
                continue
            if modular and not re.search(r"\b(base|full|complete|core|ansi)\b", vtitle, re.I):
                continue
            if re.search(r"\b(?:\d{1,2}(?:\.\d+)?u|[1-5]\d[- ]key|norde|rgbY|alert kit|alt color)\b", vtitle, re.I):
                continue
        if cat == "deskmat" and re.search(r"\b(spacebars?|artisan|relegend\w*)\b", vtitle, re.I):
            continue
        if cat == "artisan" and NON_ESC_SIZE.search(item["title"] + " " + vtitle):
            continue
        if vtitle.lower() in seen_titles:
            continue
        seen_titles.add(vtitle.lower())
        entry: dict[str, Any] = {
            "label": vtitle,
            "image": v.get("image") or "",
        }
        # Preserve Shopify's exact decimal string (some ids exceed JS safe integer precision).
        if item["vendor_id"] in SHOPIFY and str(v.get("id", "")).isdigit():
            entry["shopify_id"] = str(v["id"])
        if v_layouts:
            entry["layouts"] = v_layouts
        valid.append(entry)

    # Drop single-switch sample variants (1 switch) whenever multi-switch packs exist on the same listing.
    if cat == "switch" and len(valid) > 1:
        multi = [v for v in valid if (extract_pack_qty(v["label"], allow_bare_int=True) or 10) >= 5]
        if multi:
            valid = multi

    eu_only = [v for v in valid if not NON_EU_WAREHOUSE_RE.search(v["label"])]
    return eu_only or valid


def enrich_option(item: dict[str, Any], option: dict[str, Any]) -> None:
    """Export only differences from the product. Cards, audio and previews share these overrides."""
    label = option["label"]
    cat = item["category"]
    if cat == "board":
        if "polycarbonate" in label.lower():
            option.update(material="polycarbonate", translucent=True)
        if re.search(r"\b(?:60|65|75|80|96|100)%", label):
            option["form_factor"] = detect_form_factor(label, label)
        if label.lower() == "choc":
            option.update(socket_type="kailh_choc_v1", keycap_stem="choc", profile_height="low")
        elif label.lower() == "mx":
            option.update(socket_type="mx", keycap_stem="mx", profile_height="high")
        if re.search(r"\bbare ?bones?\b", label, re.I):
            option["build_type"] = "barebone"
        if re.search(r"\b(without\s+knob|no\s+knob|ohne\s+knopf|senza\s+manopola)\b", label, re.I):
            option["has_knob"] = False
        elif re.search(r"\b(knob|knopf|manopola)\b", label, re.I) and not item.get("has_knob"):
            option["has_knob"] = True
        if re.search(r"\b(tri[- ]?mode|dual[- ]?mode|wireless|bluetooth)\b", label, re.I):
            if not item.get("wireless"):
                option["wireless"] = True
        elif re.search(r"\bwired\b", label, re.I):
            if item.get("wireless"):
                option["wireless"] = False
        if re.search(r"\brainy\s?75\b", item["title"], re.I) and re.search(r"\blite\b", label, re.I):
            option["has_backlight"] = False
        elif re.search(r"\b(no\s+rgb|non[- ]?rgb|no\s+backlight)\b", label, re.I):
            option["has_backlight"] = False
    if cat == "switch":
        kind = None
        if re.search(r"\bsilent\b", label, re.I):
            kind = "silent"
        elif item["switch_type"] != "silent":
            for name, pat in (("clicky", r"\b(?:clicky|click)\b"), ("tactile", r"\btactile\b"), ("linear", r"\blinear\b")):
                if re.search(pat, label, re.I):
                    kind = name
                    break
            if not kind and re.search(r"\b(cherry(?:\s+mx)?|gateron|outemu|keychron|kailh)\b", item["title"], re.I):
                if re.search(r"\b(blue|blau|blu|phantomblau)\b", label, re.I):
                    kind = "clicky"
                elif re.search(r"\b(brown|braun|marrone|banana|banane)\b", label, re.I):
                    kind = "tactile"
                elif re.search(r"\b(red|rot|rosso|black|nero|schwarz|silver|argento|silber|yellow|gelb|giallo)\b", label, re.I):
                    kind = "linear"
        if kind and kind != item["switch_type"]:
            prof = "creamy" if kind == "linear" else kind
            option.update(
                switch_type=kind,
                sound_profile=prof,
                sound_pack=detect_sound_pack(f"{item['title']} {label}", kind, prof),
            )
        else:
            opt_pack = detect_sound_pack(label, item["switch_type"], item["sound_profile"])
            if opt_pack != item.get("sound_pack") and re.search(
                r"\b(black|yellow|red|silver|brown|blue|cream|silent|ink|nero|schwarz|gelb|giallo|rot|rosso|braun|marrone|blau|blu)\b",
                label,
                re.I,
            ):
                option["sound_pack"] = opt_pack
        v_force = re.search(r"(?<![\d.])([2-9]\d)(?:\.\d)?\s*(?:gf|g|cn)\b", label, re.I)
        if v_force:
            fg = int(v_force.group(1))
            if fg != item.get("actuation_g"):
                option["actuation_g"] = fg
        v_qty = extract_pack_qty(label, allow_bare_int=True)
        if v_qty and v_qty != item.get("pack_qty"):
            option["pack_qty"] = v_qty
        if re.search(r"\bunlubed\b", label, re.I):
            option["factory_lubed"] = False
        elif re.search(r"\blubed\b", label, re.I):
            option["factory_lubed"] = True
    if cat == "keycap":
        size = re.search(r"\b(?:60|65|75)%", label) or re.search(r"\b(?:60|65|75)% keycap", item["title"], re.I)
        if size:
            sz = size.group()[:3]
            option["form_factor"] = sz
            option["supported_form_factors"] = [sz]
        elif re.search(r"\b82-key\b", item["title"], re.I):
            option["form_factor"] = "75%"
            option["supported_form_factors"] = ["60%", "65%", "75%"]
        elif re.search(r"\btkl\s+base\b", label, re.I):
            option["supported_form_factors"] = ["60%", "65%", "75%", "TKL (80%)"]
        elif re.search(r"\btiny\s+base\b", label, re.I):
            option["supported_form_factors"] = ["60%", "65%"]
        profile = detect_keycap_meta(label, label)["profile"]
        if profile not in ("Unspecified", item["profile"]):
            option["profile"] = profile
    if cat in ("keycap", "artisan", "deskmat", "cable", "wrist_rest") and len(item["variants"]) > 1:
        pal, matched = infer_palette_from_text(label)
        if matched and pal != item["palette"]:
            option["palette"] = ensure_legend_contrast(pal)


def score_item(rec: dict[str, Any]) -> float:
    """Rank items so diverse, visual, ISO-IT, cute, and barebone highlights rise to the top."""
    s = 0.0
    if rec.get("image"):
        s += 10.0
    if "ISO-IT" in rec.get("layouts", []):
        s += 8.0
    if rec.get("vendor_id") == "keychron_it":
        s += 6.0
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
    if rec.get("country") == "DE":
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

    if not any(not f.endswith(("_summary.json", "palette_cache.json")) for f in raw_files):
        parser.error("No cached products. Run scrape_eu_stores.py first.")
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

            valid_variants = pick_best_variants(item, cat)
            if not valid_variants:
                stats_rejected[f"oos_or_ineligible:{cat}"] += 1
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

            blob = f"{title} {item.get('product_type', '')} {' '.join(item.get('tags') or [])} {item.get('description', '')}"
            layouts = detect_layouts(title, blob, cat, item.get("vendor_id", ""), item.get("tags"))
            if cat in ("board", "keycap"):
                kept = []
                for v in valid_variants:
                    effective = v.get("layouts") or layouts
                    if effective:
                        v["layouts"] = effective
                        kept.append(v)
                if not kept:
                    stats_rejected[f"no_supported_layout:{cat}"] += 1
                    continue
                valid_variants = kept
                union = {lay for v in valid_variants for lay in (v.get("layouts") or layouts)}
                layouts = [lay for lay in ("ANSI", "ISO-IT") if lay in union]
            seen_keys.add(dedup_key)
            themes = detect_themes(title, blob)
            if re.search(r"\brainy\s?75\b", title, re.I) and "pastel" not in themes:
                themes.append("pastel")
            palette, palette_matched = infer_palette_from_text(
                f"{title} {' '.join(v['label'] for v in valid_variants[:5])}"
            )

            var_imgs = {v.get("image") for v in valid_variants if v.get("image")}
            extra_gallery: list[str] = []
            seen_g = {main_img} | var_imgs
            for im in images:
                if im not in seen_g and isinstance(im, str) and im.startswith("https://"):
                    seen_g.add(im)
                    extra_gallery.append(im)
                    if len(extra_gallery) >= 5:
                        break

            rec: dict[str, Any] = {
                "id": f"{item['vendor_id']}_{item['source_id']}",
                "category": cat,
                "title": title,
                "brand": scrub_prices(item.get("brand") or item["vendor_name"]),
                "vendor": item["vendor_name"],
                "vendor_id": item["vendor_id"],
                "country": item["vendor_country"],
                "url": item["url"],
                "image": main_img,
                "variants": valid_variants,
                "layouts": layouts,
                "themes": themes,
                "palette": palette,
                "_palette_matched": palette_matched,
            }
            if extra_gallery:
                rec["images"] = extra_gallery

            if cat == "board":
                rec["form_factor"] = detect_form_factor(title, blob)
                rec.update(detect_mount_and_case(title, blob, [v["label"] for v in valid_variants]))
                if item.get("product_type") == "Keyboard Kit" or title in ("Praxis IM", "Bauer Lite"):
                    rec.update(build_type="barebone", barebone_option=True)
                yt = extract_youtube_url(item.get("description"))
                if yt:
                    rec["sound_video_url"] = yt
            elif cat == "switch":
                rec.update(detect_switch_meta(title, blob))
                yt = extract_youtube_url(item.get("description"))
                if yt:
                    rec["sound_video_url"] = yt
            elif cat == "keycap":
                rec.update(detect_keycap_meta(title, blob))
                if re.search(r"\b(?:iso/ansi|ansi/iso|ansi und iso)\b", blob, re.I):
                    rec["iso_physical"] = True
            elif cat == "artisan":
                is_choc_art = bool(re.search(r"\bchoc\b", title, re.I))
                rec["socket_type"] = "choc" if is_choc_art else "mx"
                rec["keycap_stem"] = "choc" if is_choc_art else "mx"
            elif cat == "wrist_rest":
                rec["form_factor"] = detect_form_factor(title, blob)

            for v in valid_variants:
                enrich_option(rec, v)
                if not v["image"]:
                    del v["image"]
            if cat == "switch":
                var_types = {v.get("switch_type", rec["switch_type"]) for v in valid_variants}
                var_forces = {v.get("actuation_g", rec["actuation_g"]) for v in valid_variants}
                if len(var_types) > 1 or (len(var_forces) > 1 and not all("actuation_g" in v for v in valid_variants)):
                    rec["actuation_g"] = None  # one force from the description cannot describe a whole range
                if all("pack_qty" in v for v in valid_variants):
                    rec["pack_qty"] = None
            if cat == "board":
                # Keep board-level wireless/has_knob aligned when every surviving variant overrides it
                if all("wireless" in v for v in valid_variants) and len({v["wireless"] for v in valid_variants}) == 1:
                    rec["wireless"] = valid_variants[0]["wireless"]
                    for v in valid_variants:
                        v.pop("wireless", None)
                if all("has_knob" in v for v in valid_variants) and len({v["has_knob"] for v in valid_variants}) == 1:
                    rec["has_knob"] = valid_variants[0]["has_knob"]
                    for v in valid_variants:
                        v.pop("has_knob", None)

            # NB: free-text shop descriptions are deliberately NOT exported (the UI never shows them and
            # they are the most likely place for a price to sneak into the public catalog).
            rec["title"] = scrub_prices(rec["title"])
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
        # First pass: guarantee Yunzii, Keychron Italia, cute/cat/bear, and ISO-IT highlights make it in
        priority = [
            it for it in items
            if (
                it["vendor_id"] in ("yunzii", "keychron_it")
                or "cat" in it["themes"]
                or "bear" in it["themes"]
                or "cute" in it["themes"]
                or "ISO-IT" in it["layouts"]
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

    if not final_items:
        parser.error("No eligible products. Keeping the existing catalog.")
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
        it["palette"] = ensure_legend_contrast(it["palette"])
        it.pop("_palette_matched", None)
        it.pop("_score", None)

    # Compute summary stats
    cat_counts = Counter(it["category"] for it in final_items)
    vendor_counts = Counter(it["vendor"] for it in final_items)
    iso_boards = sum(1 for it in final_items if it["category"] == "board" and "ISO-IT" in it["layouts"])
    iso_keycaps = sum(1 for it in final_items if it["category"] == "keycap" and "ISO-IT" in it["layouts"])
    ansi_boards = sum(1 for it in final_items if it["category"] == "board" and "ANSI" in it["layouts"])
    ansi_keycaps = sum(1 for it in final_items if it["category"] == "keycap" and "ANSI" in it["layouts"])
    barebones = sum(1 for it in final_items if it["category"] == "board" and it.get("barebone_option"))
    sandwich_boards = sum(1 for it in final_items if it["category"] == "board" and it.get("mount_style") == "sandwich")
    translucent_boards = sum(
        1 for it in final_items
        if it["category"] == "board" and (it.get("translucent") or any(v.get("translucent") for v in it["variants"]))
    )
    cute_items = sum(1 for it in final_items if "cute" in it.get("themes", []) or "cat" in it.get("themes", []) or "bear" in it.get("themes", []))

    catalog = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "region": "EU / Germany & Italy",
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
            "ansi_boards": ansi_boards,
            "ansi_keycaps": ansi_keycaps,
            "iso_it_boards": iso_boards,
            "iso_it_keycaps": iso_keycaps,
            "barebone_kits": barebones,
            "sandwich_mount_boards": sandwich_boards,
            "sandwich_foam_boards": sum(bool(it.get("sandwich_foam")) for it in final_items),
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
