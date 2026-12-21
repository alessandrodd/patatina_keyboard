"""Switch specifications read from shop text, plus a small curated table for text that cannot be parsed.

Every spec is *evidence based*. `None` means "the shop does not say" and is shown as such in the UI,
which is not the same as `False` ("the shop says no"). Item facts and per-option facts go through the
same functions, so a listing and its options can never be classified by different rules.
"""

from __future__ import annotations

import re
from typing import Any

# ---------------------------------------------------------------------------
# Feel (linear / tactile / clicky / silent)
# ---------------------------------------------------------------------------

_SILENT = r"silent|silenzios[oaie]|quiet|whisper|leise[rns]?|mute|hush"
_CLICKY = r"clicky|click|klick(?:end\w*)?"
_TACTILE = r"tactile|tattil[ei]|taktil\w*"
_LINEAR = r"linear[ei]?|lineare[rns]?"
_KINDS = (("silent", _SILENT), ("clicky", _CLICKY), ("tactile", _TACTILE), ("linear", _LINEAR))
_ANY_KIND = rf"{_SILENT}|{_CLICKY}|{_TACTILE}|{_LINEAR}"

# Model names that identify the feel on their own (only ever matched in titles and option names).
_SILENT_MODELS = r"dolphin|penguin|boba u4(?!t)|shrimp|lichen|fairy|peach v[23]|lime v[23]|haze pink"
_CLICKY_MODELS = r"click bar|box (?:jade|navy|white(?!\s+owl))|kailh blue|cherry mx blue|gateron blue|speed bronz[eo]"
_TACTILE_MODELS = (
    r"brown|panda|boba u4t|kangaroo|lavender purple|banana|quinn?|anubis|neapolitan|koala|kiwis?|sunflower|coffee chip"
)

# Colour names only mean something for makers that use the classic colour code.
COLOUR_CODED_RE = re.compile(r"\b(cherry(?:\s+mx)?|gateron|outemu|keychron|kailh|box switch)\b", re.I)
_CLICKY_COLOURS = r"(?:phantom)?blau(?:er|e|es)?|blue|blu(?!\s+scuro)|bronz[eo]"
_TACTILE_COLOURS = r"\w*braun(?:er|e|es)?|brown|marrone|banan[ae]|mint|menta|minze|purple|lila|viola"
_LINEAR_COLOURS = (
    r"red|rot(?:er|e|es)?|ross[oa]|black|ner[oa]|schwarz\w*|silver|argento|silber\w*|yellow|\w*gelb(?:er|e|es)?|giall[oa]|"
    r"white|wei(?:ß|ss)\w*|bianc[oa]|cream|burgundy|dunkelblau|blu\s+scuro|dark blue"
)


def _first_kind(text: str) -> str | None:
    """The feel a text states. "Silent tactile" and "mute linear" are silent switches."""
    low = re.sub(rf"\b(?:kein\w*|no|not|non|without|ohne)\s+(?:{_ANY_KIND})\b", " ", text, flags=re.I)
    if re.search(rf"\b(?:{_SILENT})\b", low, re.I):
        return "silent"
    if re.search(r"\b(?:tactile\W+clicky|clicky\W+tactile)\b", low, re.I):
        return "clicky"
    hits = [(m.start(), name) for name, pat in _KINDS[1:] for m in [re.search(rf"\b(?:{pat})\b", low, re.I)] if m]
    return min(hits)[1] if hits else None


def _stated_type(text: str) -> str | None:
    m = re.search(
        rf"\b(?:type|typ|tipo|bauart)\s*:?\s*((?:(?:early bottoming|{_ANY_KIND})\b[\s/-]*)+)", text, re.I
    )
    return _first_kind(m.group(1)) if m else None


def _tag_kind(tags: list[str]) -> str | None:
    kinds = set()
    for tag in tags:
        if re.fullmatch(rf"(?:{_ANY_KIND})(?:\s+(?:{_ANY_KIND}))?(?:\s+(?:switch(?:es)?|schalter))?", tag.strip(), re.I):
            kinds.add(_first_kind(tag))
    if "silent" in kinds:
        return "silent"
    return kinds.pop() if len(kinds) == 1 else None


def switch_kind(title: str, desc: str, tags: list[str]) -> tuple[str, bool]:
    """(feel, confirmed). `confirmed` is False when nothing in the listing states it."""
    clean_title = re.sub(r"\bpre[- ]click\b", " ", title, flags=re.I)
    if re.search(rf"\b(?:{_SILENT_MODELS})\b", clean_title, re.I):
        return "silent", True
    kind = _first_kind(clean_title) or _stated_type(desc) or _tag_kind(tags)
    if kind == "linear" and re.search(r"\bsilent\s+(?:linear|switch)", desc[:300], re.I):
        return "silent", True
    if kind:
        return kind, True
    for name, pat in (("clicky", _CLICKY_MODELS), ("tactile", _TACTILE_MODELS)):
        if re.search(rf"\b(?:{pat})\b", clean_title, re.I):
            return name, True
    m = re.search(rf"\b({_ANY_KIND})\b[\w\s-]{{0,24}}\b(?:switch(?:es)?|schalter|interruttor[ei])", desc, re.I)
    if m and (kind := _first_kind(m.group(1))):
        return kind, True
    if COLOUR_CODED_RE.search(title) and (kind := colour_kind(title)):
        return kind, True
    if kind := _first_kind(desc):
        return kind, True
    return "linear", False


def colour_kind(label: str) -> str | None:
    label = re.sub(r"\b\w+\s+(?:case|housing|top|bottom)\b", " ", label, flags=re.I)  # "Black Case / Blue" is a Blue
    hits = [
        (m.start(), -len(m.group()), name)
        for name, pat in (("clicky", _CLICKY_COLOURS), ("tactile", _TACTILE_COLOURS), ("linear", _LINEAR_COLOURS))
        for m in [re.search(rf"\b(?:{pat})\b", label, re.I)]
        if m
    ]
    # "Cap Latte-marrone" / "Cappuccio dorato-marrone" / "Dunkelblau": the longest match at a position wins
    return min(hits)[2] if hits else None


def option_kind(title: str, label: str) -> str | None:
    """Feel named by one option ("Linear / CS Air", "Blau / 110 Schalter"), or None to inherit the listing's."""
    if kind := _first_kind(label):
        return kind
    if not COLOUR_CODED_RE.search(title):
        return None
    if re.search(r"\bKS-3X?", title, re.I) and re.search(r"\b(?:green|grün|verde)\b", label, re.I):
        return "clicky"  # Gateron Green is a heavier Gateron Blue
    if re.search(r"\bbox\b", title, re.I) and re.search(r"\b(?:white(?!\s+owl)|jade|navy)\b", label, re.I):
        return "clicky"
    if re.search(r"\bgateron\s+(?:box\s+)?cj\b", title, re.I):
        return None  # a linear family sold in several colours
    return colour_kind(label)


# ---------------------------------------------------------------------------
# Actuation force
# ---------------------------------------------------------------------------

_NUM = r"(?<![\d.,])([2-9]\d)(?:[.,]\d+)?\s*(?:(?:±|\+/-|\+-)\s*\d+(?:[.,]\d)?)?\s*(?:gf|g|cn)\b"
_NUM_G = r"(?<![\d.,])([2-9]\d)(?:[.,]\d+)?\s*(?:gf|g|cn)?\s*(?:±|\+/-)\s*\d+(?:[.,]\d)?\s*(?:gf|g|cn)\b"
_FORCE_LABEL = (
    r"(?:operati(?:ng|on)|actuat(?:ion|ing)|work(?:ing)?)\s+force(?:\s*l)?|pre-?\s?force|"
    r"forza\s+(?:di\s+)?(?:attuazione|azionamento)|"
    r"(?:aktivierungs|ausl[öo]se|bet[äa]tigungs)(?:kraft|druck)|(?<!pre-)\bactuation(?=\s*:)|\boperating(?=\s*:?\s*\d)|\baktivierung(?=\s*:)"
)
_NOT_ACTUATION = r"bottom|end\b|max|peak|tactile|initial|min\b|distance|travel|point|weg\b|tasthub|boden"
_FILLER = rf"(?:(?!{_NOT_ACTUATION})[^\d]){{0,28}}?"
_LABEL_THEN_NUM = re.compile(rf"\b(?:{_FORCE_LABEL}){_FILLER}(?:{_NUM_G}|{_NUM})", re.I)
_NUM_THEN_LABEL = re.compile(
    rf"(?:{_NUM_G}|{_NUM})\s*(?:(?:of|di|der|die|liegt)\s+)*(?:operati(?:ng|on)\s+force|actuation(?!\s*(?:distance|travel|point))(?:\s+force)?|"
    rf"(?:aktivierungs|ausl[öo]se|bet[äa]tigungs)(?:kraft|druck)|beim\s+ausl[öo]sen|di\s+attuazione)\b",
    re.I,
)


def parse_actuation_force(text: str) -> int | None:
    """Force needed to register a press. Bottom-out, tactile-peak and spring weights are never returned."""
    for m in _LABEL_THEN_NUM.finditer(text):
        # "actuation 50g bottom-out" names the bottom-out force; "50g bottom-out 63g" starts the next field
        if re.match(r"\s*(?:bottom|end\s*force|max)(?![^;,]{0,24}\d)", text[m.end():], re.I):
            continue
        return int(m.group(1) or m.group(2))
    for m in _NUM_THEN_LABEL.finditer(text):
        before = text[max(0, m.start() - 26): m.start()]
        # "bottom-out 62g actuation" is not a match, "58gf bottom-out (52gf actuation" is
        if re.search(r"(?<!gf )(?<!g )(?<!cn )\b(?:bottom|end\s*force|max|peak|tactile\s+force)[^\d]*$", before, re.I):
            continue
        return int(m.group(1) or m.group(2))
    return None


def parse_named_weight(text: str) -> int | None:
    """A weight in a product or option name ("55g", "Nocturnal (linear / 20gf)")."""
    m = re.search(_NUM, text, re.I)
    return int(m.group(1)) if m else None


def names_other_weight(desc: str, grams: int) -> bool:
    """Is the weight in the name described as bottom-out / spring / tactile weight rather than actuation?"""
    # "Actuation Force: 42g/48g Bottom-out Force: 48g/55g": listed as an actuation force, so it is one
    if re.search(rf"\b(?:{_FORCE_LABEL})[^\d]{{0,28}}(?:\d\d\s*(?:gf|g|cn)?\s*(?:/|or|oder|,|&|and)\s*)*{grams}\s*(?:gf|g|cn)\b", desc, re.I):
        return False
    return bool(
        re.search(
            rf"(?:bottom[- ]?out|bottoming|spring(?:\s+weight)?|tactile\s+(?:force|peak|bump)|end\s*force|feder\w*)[^.;]{{0,40}}?\b{grams}\s*(?:g|gf|cn)\b"
            rf"|\b{grams}\s*(?:g|gf|cn)\b\s*(?:bottom[- ]?out|(?:\w+\s+){{0,2}}springs?\b|tactile\s+(?:force|peak))",
            desc,
            re.I,
        )
    )


# ---------------------------------------------------------------------------
# Factory lube, long pole, pins
# ---------------------------------------------------------------------------

_UNLUBED = re.compile(
    r"\bunlubed\b|\bungeschmiert\w*|\bnon\s+lubrificat[ioae]|\bnot\s+(?:factory[- ]?)?lubed|\bno\s+(?:factory\s+)?(?:lube|lubrication)\b(?!\s*[:=]?\s*yes)|"
    r"\bohne\s+(?:werks\S*\s*)?schmierung|\bnicht\s+(?:\w+\s+)?geschmiert|\bvollständig\s+trocken|\bperfectly\s+dry|"
    r"\b(?:factory[- ]?(?:lubed?|lubing|lubrication)|lubrication|lubed|lubrificazione(?:\s+di\s+fabbrica)?|schmierung)\s*[:=]?\s*(?:no|nein|none|keine)\b",
    re.I,
)
_LUBED = re.compile(
    r"\bfactory[- ]?(?:pre[- ]?)?(?:lubed?|lubing|lubricated|lubrication)\b|\bpre[- ]?lubed\b|\bprelubed\b|\blubed\s+version\b|"
    r"\b(?:werks\S*|vor|ab\s+werk(?:\s+\w+)?)[\s-]?(?:ge)?schmier\w*|\bgeschmiert\w*|\bgelubed|\blubrication\s*[:=]?\s*(?:yes|lubed)|"
    r"\blubrificazione(?:\s+di\s+fabbrica)?\s*[:=]?\s*s[iì]\b|\b(?:pre-?)?lubrificat[ioae]\b|\(lubed\)|[-–]\s*lubed\b|^lubed\b|\blubed\s*$|"
    r"\b(?:lightly|well|smoothly|nicely|machine|hand)[- ]lubed\b",
    re.I,
)
_LUBE_NOISE = re.compile(
    r"\blubed\s+(?:or|/|and|&)\s+unlubed\b|\bunlubed\s+(?:or|/|and|&)\s+lubed\b|\blubed\s+rails?\b|\bself-?lubricating\b|"
    r"\b(?:remov\w+|without|no)\s+(?:the\s+)?need\s+(?:to|for)\s+lub\w+|\blube\s+(?:station|brush|service)\b",
    re.I,
)


def parse_lubed(text: str) -> bool | None:
    if _LUBE_NOISE.search(text) and re.search(r"\bunlubed\b", _LUBE_NOISE.search(text).group(), re.I):
        return None  # sold both ways: only the option can tell
    text = _LUBE_NOISE.sub(" ", text)
    if _UNLUBED.search(text):
        return False
    return True if _LUBED.search(text) else None


_NOT_LONG_POLE = re.compile(
    r"\blong[- ]?pole\s*[:=]?\s*(?:no|nein)\b|\bnormal(?:er)?\s+pole\b|\b(?:kein\w*|not?\s+a|no|ohne)\s+(?:\w+\s+){0,2}long[- ]?pole|"
    r"\b(?:mehr|weniger|more|less|longer|shorter)\s+(?:\w+\s+){0,2}(?:als|than)\s+(?:ein(?:en)?|a|many|most|other)?\s*long[- ]?pole",
    re.I,
)
_LONG_POLE = re.compile(
    r"\blong[- ]?poled?\b|\bextended\s+pole\b|\blengthen(?:ed)?\s+stem\b|\bverlängerte[nrs]?\s+stem\b|\blanger\s+stem\b|"
    r"\bearly\s+bottom(?:ing)?(?:[- ]?out)?\b|\bpole\s+bottom-?out\b",
    re.I,
)


def parse_long_pole(text: str) -> bool | None:
    if _NOT_LONG_POLE.search(text):
        return False
    return True if _LONG_POLE.search(text) else None


def parse_pins(text: str) -> int | None:
    """First pin statement wins: "5-pin (can be clipped to 3-pin)" is a 5-pin switch."""
    m = re.search(
        r"\b(?:(5|five|fünf|cinque)|(3|three|drei|tre))[\s-]*pins?\b|\b(pcb)[\s-]*mount|\b(plate)[\s-]*mount|\bmount:\s*(pcb)\b", text, re.I
    )
    if not m:
        return None
    return 5 if m.group(1) or m.group(3) or m.group(5) else 3


# ---------------------------------------------------------------------------
# Pack size
# ---------------------------------------------------------------------------

_UNIT = r"(?:pcs?\b\.?|pieces?\b|st[üu]e?c?k(?:e|en)?\b|stk\b|pz\b\.?|pezzi\b|swit?c?h(?:es)?\b|schaltern?\b|interruttor[ei]\b)"


# The largest board here needs about 104 switches. Anything above this is a wholesale carton, not a gift.
MAX_GIFT_PACK = 150


def extract_pack_qty(text: str, is_label: bool = False) -> int | None:
    """Switches per pack ("35pcs", "35-stueck", "x10", "Pack Size 10 switches", "10-Pack").

    Option labels may also be a bare count ("70", "10 / Red") or a count of "packs" of one switch.
    """
    low = re.sub(r"\bgift:?\s*\d+\s*(?:pcs?|switches)?\b", " ", (text or "").lower())
    pats = [
        rf"(?<![\w.])(?<!\d,)(\d{{1,3}})\s*[- ]?\s*(?:x\s+)?{_UNIT}",
        r"\b(?:pack\s+size|pack(?:s|ung(?:en)?)?\s+(?:of|à|mit|zu|da)|set\s+of|confezion[ei]\s+da|sold\s+in)\s*:?\s*(\d{1,3})\b",
        r"(?<![\w.])(\d{1,3})[- ]pack\b",
        r"(?<![\w.])x\s?(\d{2,3})\b",
        r"(?<![\w.])(\d{2,3})\s?x(?!\w)",
    ]
    if is_label:
        pats += [r"^\s*(\d{1,3})\s*(?:/|$)", r"\b(\d{1,3})\s+packs\b"]
    for pat in pats:
        m = re.search(pat, low)
        if m and 1 <= int(m.group(1)) <= 500:
            return int(m.group(1))
    return None


# ---------------------------------------------------------------------------
# Listings that describe several models one after the other
# ---------------------------------------------------------------------------


def _model_words(label: str) -> str:
    name = re.sub(rf"\b\d+\s*{_UNIT}|\b(?:linear|tactile|click|clicky|switch(?:es)?)\s*/", " ", label, flags=re.I)
    name = re.sub(r"\([^)]*\)|/", " ", name)
    return re.sub(r"\s+", " ", re.sub(r"\bswitch(?:es)?\b", " ", name, flags=re.I)).strip()


def model_section(desc: str, label: str) -> str | None:
    """The block of a description headed by this option's model name ("Red Switch Operating Force: ...")."""
    name = _model_words(label)
    if len(name) < 3:
        return None
    head = re.escape(name).replace(r"\ ", r"[\s-]+")
    for m in re.finditer(rf"(?<![\w-]){head}(?:\s+switch)?(?:\s*-\s*lubed)?\s+(?=(?:switch\s+)?(?:type|total travel|operating)\b)", desc, re.I):
        block = re.split(r"\bswitch\s+(?=operating|type|total)", desc[m.end(): m.end() + 260], maxsplit=1, flags=re.I)[0]
        # stop where the next model starts repeating the first field of this one
        first = re.match(r"(?:switch\s+)?(type|total travel|operating (?:force|travel))", block, re.I)
        if first:
            again = re.search(re.escape(first.group(1)), block[first.end():], re.I)
            if again:
                block = block[: first.end() + again.start()]
        return block
    return None


# ---------------------------------------------------------------------------
# Curated corrections
# ---------------------------------------------------------------------------

# Listings whose own text is ambiguous, wrong or silent on a point that matters here. Keep this short: a
# rule that applies to more than one product belongs in the parsers above.
SWITCH_MODEL_OVERRIDES: list[tuple[re.Pattern[str], dict[str, Any], str]] = [
    (re.compile(r"\bboba\s+u4t\b", re.I), {"switch_type": "tactile", "long_pole": True}, "U4T is the non-silent, long-pole U4"),
    (re.compile(r"\bboba\s+u4\b(?!t)", re.I), {"switch_type": "silent"}, "U4 is a silent tactile"),
    (re.compile(r"\bcream\s+blue\b", re.I), {"switch_type": "tactile"}, "Akko Cream Blue is a tactile"),
    (re.compile(r"\b(?:ktt\s+(?:peach|kang\s+white)|matcha\s+green)\b", re.I), {"switch_type": "linear"}, "linear families"),
    (re.compile(r"\bgateron\s+(?:box\s+)?cj\b", re.I), {"switch_type": "linear"}, "linear family, named after a colour"),
    (re.compile(r"\bg\s+pro\s+1\.0\b", re.I), {"switch_type": "linear"}, "shop only stocks White/Silver, both linear"),
    (re.compile(r"\btype\s+r\s+tactile\b", re.I), {"long_pole": None}, "text compares it with long-pole switches without saying"),
    (
        re.compile(r"\b(?:oil\s+king|jelly\s+(?:black|white)|cs\s+(?:crystal\s+)?silver|cream\s+(?:black|yellow)|speed\s+silver|ttc\s+ace)\b(?!.*\b(?:tactile|silent)\b)", re.I),
        {"switch_type": "linear"},
        "well-known linears whose listings never say so",
    ),
    # The shop text of the next ones gives forces but no feel. Checked against other shops' listings and force curves.
    (re.compile(r"\bttc\s+(?:gold(?:en)?\s+blue|brother)\b", re.I), {"switch_type": "clicky"}, "TTC Golden Blue, also sold as TTC Brother, is a clicky"),
    (re.compile(r"\bjwick\s+taro\b", re.I), {"switch_type": "tactile"}, "JWICK Taro is a tactile (other shops here say so too)"),
    (re.compile(r"^everglide\s+switch\b", re.I), {"switch_type": "tactile"}, "the text calls it the \"Original Panda\", a tactile"),
    (
        re.compile(r"\bkeychron\s+camo\b|\bkeyfirst\s+(?:cream|bling)\b|\bqeekestudio\s+yunmu\b", re.I),
        {"switch_type": "linear"},
        "sold as linears elsewhere; the YunMu force curve on the shop's own photo has no bump",
    ),
    (re.compile(r"\bbox\s+royal\b", re.I), {"actuation_g": None}, "shop text gives two conflicting forces"),
]


def model_override(title: str) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    for pattern, fields, _reason in SWITCH_MODEL_OVERRIDES:
        if pattern.search(title):
            merged.update(fields)
    return merged


# ---------------------------------------------------------------------------
# Sound
# ---------------------------------------------------------------------------

# The recording decides the described character, so the label can never disagree with what is played.
PACK_PROFILE = {
    "silent": "silent",
    "mx_blue": "clicky",
    "mx_brown": "tactile",
    "topre_ec": "tactile",
    "oreo": "tactile",
    "japanese_black": "thocky",
    "milky_yellow": "thocky",
    "crystal_purple": "clacky",
    "nk_cream": "creamy",
}


def sound_for(name: str, kind: str) -> dict[str, str]:
    """Pick one of the recorded audio packs in ./audio/ from the feel and the product or option name."""
    low = name.lower()

    def has(words: str) -> bool:
        return bool(re.search(rf"\b(?:{words})\b", low))

    if kind == "silent":
        pack = "silent"
    elif kind == "clicky":
        pack = "mx_blue"
    elif kind == "tactile":
        if has(r"brown|\w*braun\w*|marrone|pewter|light tactile|banan[ae]"):
            pack = "mx_brown"
        elif has(r"topre|ec|soft|marshmallow|cushion"):
            pack = "topre_ec"
        else:
            pack = "oreo"
    elif has(r"black ink|ink black|black|obsidian|midnight|heavy linear|oil king|dark|nero|schwarz\w*"):
        pack = "japanese_black"
    elif has(r"yellow|\w*gelb\w*|giallo|thock|thocky|deep|morandi|vertex|rosewood|caramel|coffee|wood|boba"):
        pack = "milky_yellow"
    elif has(r"hmx|clack|clacky|high[- ]pitch|bright|crystal|silver|argento|silber\w*|speed|red|rot\w*|rosso|long[- ]pole|poppy|marble"):
        pack = "crystal_purple"
    else:
        pack = "nk_cream"
    return {"sound_pack": pack, "sound_profile": PACK_PROFILE[pack]}


# ---------------------------------------------------------------------------
# Entry points
# ---------------------------------------------------------------------------


def _socket(title: str, text: str) -> dict[str, str]:
    if re.search(
        r"\b(ks-33|ks-27|gateron\s+low[- ]?profile|gateron\s+a\s+profilo\s+basso|low[- ]?profile\s+silent\s+switch|"
        r"switch\s+silenzioso\s+low\s+profile)\b", text, re.I
    ):
        return {"socket_type": "gateron_lp", "keycap_stem": "mx"}
    if re.search(r"\bchoc\b", title, re.I):
        return {"socket_type": "kailh_choc_v1", "keycap_stem": "choc"}
    if re.search(r"\blow[- ]?profile\b", title, re.I):
        return {"socket_type": "gateron_lp", "keycap_stem": "mx"}
    return {"socket_type": "mx", "keycap_stem": "mx"}


def _pack_from_description(desc: str) -> int | None:
    m = re.search(
        rf"\b(?:pack\s+size|sold\s+in|includes?|contains|packs?\s+(?:of|contains)|(?:jede|einer|pro)\s+packung|only|\(or|set\s+(?:of|comes\s+with))\b"
        rf"[^.\d]{{0,40}}(\d{{1,3}})\s*[- ]?(?:{_UNIT}|/?\s*(?:pack|bag))",
        desc, re.I,
    )
    return int(m.group(1)) if m else None


def describe_switch(title: str, desc: str, tags: list[str]) -> dict[str, Any]:
    """Specs of a switch listing as a whole."""
    desc = re.sub(r"\s+", " ", desc)
    text = f"{title} . {' . '.join(tags)} . {desc}"
    kind, confirmed = switch_kind(title, desc, tags)
    force = parse_actuation_force(desc)
    if force is None and (grams := parse_named_weight(title)) and not names_other_weight(desc, grams):
        force = grams
    title_lube, title_pins = parse_lubed(title), parse_pins(title)
    spec: dict[str, Any] = {
        "switch_type": kind,
        **_socket(title, text),
        "factory_lubed": parse_lubed(text) if title_lube is None else title_lube,
        "long_pole": parse_long_pole(text),
        "pin_count": title_pins or parse_pins(desc),
        "actuation_g": force,
        "pack_qty": extract_pack_qty(title) or _pack_from_description(re.sub(r"\bgift:?\s*\d+\s*pcs?\b", " ", desc, flags=re.I)),
    }
    if spec["socket_type"] != "mx":
        spec["pin_count"] = None  # 3-/5-pin only means something for full-height MX sockets
    override = model_override(title)
    spec.update(override)
    if not confirmed and "switch_type" not in override:
        spec["type_inferred"] = True
    spec.update(sound_for(title, spec["switch_type"]))
    return spec


def describe_option(title: str, desc: str, label: str, base: dict[str, Any]) -> dict[str, Any]:
    """The *effective* specs of one option. The caller exports only what differs from the listing."""
    desc = re.sub(r"\s+", " ", desc)
    section = model_section(desc, label)
    spec = dict(base)

    kind = (_stated_type(section) if section else None) or option_kind(title, label)
    if re.search(rf"\b(?:{_SILENT})\b", label, re.I) or base["switch_type"] == "silent":
        kind = "silent"
    if kind:
        spec["switch_type"] = kind
        spec.pop("type_inferred", None)
    if kind and kind != base["switch_type"]:
        spec.update(sound_for(f"{title} {label}", kind))
    elif option_kind(title, label) or re.search(r"\b(?:ink|cream|crystal)\b", label, re.I):
        spec.update(sound_for(label, spec["switch_type"]))

    force = parse_actuation_force(section) if section else None
    if force is None and (grams := parse_named_weight(label)) and not names_other_weight(desc, grams):
        force = grams
    if force is not None:
        spec["actuation_g"] = force
    elif section:
        spec["actuation_g"] = None  # this model has its own spec block, and that block gives no force

    if (qty := extract_pack_qty(label, is_label=True)) is not None:
        spec["pack_qty"] = qty
    for key, parser in (("factory_lubed", parse_lubed), ("long_pole", parse_long_pole), ("pin_count", parse_pins)):
        if (value := parser(label)) is not None:
            spec[key] = value
    return spec
