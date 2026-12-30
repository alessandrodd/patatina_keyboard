import { KeyboardPreview } from "./keyboard-preview.js";
import { SOUND_PACK_META, SwitchSoundEngine, resolvePackId } from "./sound-engine.js";

const STORAGE_KEY = "dream_keeb_christmas_v2";
const PREVIOUS_BUILD_KEY = "dream_keeb_christmas_previous_v2"; // own build replaced by editing a shared one
const WELCOME_SEEN_KEY = "keeb_welcome_seen_v2";
const LAYOUTS = ["ANSI", "ISO-IT"];
const CORE_SLOTS = ["board", "switch", "keycap"];
const EXTRA_SLOTS = ["artisan", "deskmat", "cable", "wrist_rest", "stabilizer"];
const SLOT_IDS = [...CORE_SLOTS, ...EXTRA_SLOTS];

const SLOT_LABELS = {
  board: "Board",
  switch: "Switches",
  keycap: "Keycaps",
  artisan: "Artisan Esc",
  deskmat: "Deskmat",
  cable: "Cable",
  wrist_rest: "Wrist Rest",
  stabilizer: "Stabilizers",
};

// Italian slot headings kept specifically for the pre-filled Italian WhatsApp message
const WHATSAPP_SLOT_LABELS = {
  board: "Base / Kit",
  switch: "Switch",
  keycap: "Keycap",
  artisan: "Tasto Esc Artisan",
  deskmat: "Tappetino",
  cable: "Cavo",
  wrist_rest: "Poggiapolsi",
  stabilizer: "Stabilizzatori",
};

// Web audio follows the ring/silent switch on iPhones, which otherwise looks like broken sound
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const IOS_SOUND_HINT = "No sound on iPhone? Turn off silent mode (the switch or Action button on the side).";

const PAGE_SIZE = 36;
const WHATSAPP_MAX_ENCODED = 3000;
const NOTE_MAX_CHARS = 300;

const DEFAULT_CONFIG = {
  appTitle: "Build Your Dream Keyboard",
  subtitle: "Buon Natale, Patatina. Scegli i pezzi che ti piacciono e mandami la lista su WhatsApp.",
  recipientName: "",
  welcomeTitle: "Buon Natale, Piccolina",
  welcomeMessage:
    'Non volevo privarti del divertimento e della soddisfazione di scegliere i pezzi... né dello struggle di dover decidere tra i keycap orsetto e quelli gattino 😏\n\nQui hai tutte le opzioni che vuoi: quando hai scelto premi "Send on WhatsApp" e presto sarà tutto a casa per montarla assieme 😙',
  defaultLayout: "ANSI",
  whatsappPhone: "",
  whatsappHeader: "Ecco i pezzi che ho scelto per la mia tastiera:",
  whatsappFooter: "🥔🤏",
};

const SOUND_DESCRIPTIONS = {
  creamy: "Creamy & marbly",
  thocky: "Deep & thocky",
  clacky: "Bright & clacky",
  tactile: "Crisp tactile bump",
  silent: "Whisper quiet",
  clicky: "Classic clicky",
};

// Plain-language help for the words the switch step cannot avoid
const SWITCH_GLOSSARY = [
  ["Linear", "Smooth all the way down, no bump."],
  ["Tactile", "A small bump you can feel when the key registers."],
  ["Clicky", "A bump plus an audible click. The loudest kind."],
  ["Silent", "Dampened, for quiet rooms."],
  ["Creamy / Thocky / Clacky", "The sound: soft and smooth / low and deep / bright and sharp."],
  ["Force (g)", "How hard you press: under 42g is light, over 53g is heavy."],
  ["Factory lubed", "Already oiled by the maker, so smoother out of the box."],
  ["Long-pole", "Shorter press with a firmer, crisper landing."],
  ["3-pin / 5-pin", "Extra plastic legs for stability. Both fit most hot-swap boards; check the shop page if unsure."],
];

const STEPS = [
  { id: "board", label: "Board", required: true },
  { id: "switch", label: "Switches", required: true },
  { id: "keycap", label: "Keycaps", required: true },
  { id: "extras", label: "+ Extras", required: false, isExtras: true },
];

const EXTRA_SUBTABS = [
  { id: "artisan", label: "Artisan Esc" },
  { id: "deskmat", label: "Deskmats" },
  { id: "cable", label: "Cables" },
  { id: "wrist_rest", label: "Wrist Rests" },
  { id: "stabilizer", label: "Stabilizers" },
];

const SEARCH_PLACEHOLDERS = {
  board: "Search boards, colours, brands…",
  switch: "Search switches, feel, sound…",
  keycap: "Search keycaps, themes, colours…",
  artisan: "Search cute artisan Esc keys…",
  deskmat: "Search deskmats…",
  cable: "Search coiled cables…",
  wrist_rest: "Search wrist rests…",
  stabilizer: "Search stabilizers…",
};

const appState = {
  config: { ...DEFAULT_CONFIG },
  catalog: null,
  itemsById: new Map(),
  activeStep: "board",
  activeExtraTab: "artisan",
  stageMode: "keyboard", // "keyboard" | "3d" | "moodboard"
  layoutMode: "ANSI",
  strictCompat: true,
  searchQuery: "",
  vendorFilter: "all",
  filters: {
    formFactor: "all",
    boardStyle: "all",
    ledOrientation: "all",
    switchType: "all",
    soundProfile: "all",
    actuationForce: "all",
    switchFeature: "all",
    keycapTheme: "all",
    keycapProfile: "all",
    artisanTheme: "all",
  },
  pageLimit: PAGE_SIZE,
  selection: {
    board: null,
    switch: null,
    keycap: null,
    artisan: null,
    deskmat: null,
    cable: null,
    wrist_rest: null,
    stabilizer: null,
  },
  customNote: "",
  cardVariant: new Map(),
  stockDateText: "",
  importedBuildBackup: null, // her own build while a shared one is on screen
  importedSnapshot: "", // the shared build exactly as opened: any difference is an edit
  importedAdopted: false, // she edited the shared build, so it is now the saved one
  unavailableNotices: [], // [{ slot, text }], dropped once that slot is changed
};

const sound = new SwitchSoundEngine();
let preview = null;
let preview3d = null;
let loading3d = false;
let failed3d = false; // stays set until "Retry 3D", so a device without WebGL is not asked again on every pick
let latest3dBuild = null;
let moduleAttempt = 0;
let detailState = null; // { item, options, variantLabel }

function show3DPanel(panel) {
  for (const child of document.getElementById("keyboard3dWrap").children) {
    child.hidden = !child.classList.contains(`kb3d-${panel}`);
  }
}

function fail3D(error) {
  console.error("3D preview unavailable:", error);
  preview3d?.dispose();
  preview3d = null;
  failed3d = true;
  show3DPanel("fallback");
}

async function update3D(build) {
  latest3dBuild = build;
  if (!build) {
    preview3d?.setActive(false);
    return;
  }
  if (loading3d || failed3d) return;
  try {
    if (!preview3d) {
      loading3d = true;
      show3DPanel("loading");
      const module = moduleAttempt
        ? await import(`./keyboard-preview-3d.js?retry=${moduleAttempt}`)
        : await import("./keyboard-preview-3d.js");
      if (!latest3dBuild) return;
      const THREE = await module.loadThree(moduleAttempt);
      if (!latest3dBuild) return;
      preview3d = new module.KeyboardPreview3D(
        THREE,
        document.querySelector("#keyboard3dWrap .kb3d-viewport"),
        playKey,
        show3DPanel,
        fail3D
      );
      preview3d.init();
    }
    preview3d.setActive(true, latest3dBuild);
  } catch (error) {
    if (!preview3d) moduleAttempt++;
    fail3D(error);
  } finally {
    loading3d = false;
  }
}

function playKey(kind) {
  sound.play(activeSoundPack(), kind, activeCaseMaterial());
}

function typeKey(code) {
  const view = appState.stageMode === "3d" ? preview3d : preview;
  const kind = appState.stageMode !== "moodboard" && view?.triggerCode(code);
  playKey(kind || (code === "Space" ? "space" : "alpha"));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cleanNote(note) {
  return typeof note === "string" ? note.slice(0, NOTE_MAX_CHARS).replace(/[\uD800-\uDFFF]/gu, "") : "";
}

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(encoded) {
  const b64 = encoded.replaceAll("-", "+").replaceAll("_", "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function thumbUrl(url, width = 640) {
  if (!url) return "";
  try {
    if (/cdn\.shopify\.com|\/cdn\/shop\//.test(url) && !/[?&]width=/.test(url)) {
      return url + (url.includes("?") ? "&" : "?") + `width=${width}`;
    }
  } catch {
    // fall through
  }
  return url;
}

function variantLayouts(item, variant) {
  return variant?.layouts?.length ? variant.layouts : item.layouts || [];
}

function variantsForLayout(item, layout) {
  const all = item.variants || [];
  const fit = all.filter((v) => variantLayouts(item, v).includes(layout));
  return fit.length ? fit : all;
}

function pickVariantLabel(item, layout, preferred) {
  const pool = variantsForLayout(item, layout);
  if (preferred && pool.some((v) => v.label === preferred)) return preferred;
  return pool[0]?.label || item.variants?.[0]?.label || "Standard";
}

const SOCKET_NAMES = {
  mx: "MX",
  gateron_lp: "Gateron Low-Profile",
  gateron_lp_3: "Gateron LP 3.0 (Nano)",
  kailh_lp_pom: "Kailh Low-Profile POM",
  kailh_choc_v1: "Kailh Choc V1",
  low_profile_unknown: "low-profile (check fit)",
  low_profile: "low-profile",
  choc: "Choc",
};

const BOARD_KEY_COUNTS = {
  "60%": 64,
  "65%": 70,
  "75%": 84,
  "TKL (80%)": 88,
  "Full / 96%": 108,
  "Alice / Split": 70,
};

const DEFAULT_KEY_COUNT = 70; // smallest useful pack while no board is chosen

function neededSwitchCount(board) {
  return board?.form_factor ? BOARD_KEY_COUNTS[board.form_factor] || 84 : null;
}

/** One pack does the whole board without a pile of leftovers (a 450-piece bag "covers" any board too). */
function isOnePackFit(qty, needed) {
  return qty >= needed && qty <= needed * 2.5;
}

/** Core slots that already come in the box with the chosen board. */
function includedSlots(board = getSelectedItem("board")?.item) {
  return board?.included_parts || [];
}

/* PUBLIC-EDITION: uncomment when showing stock snapshot dates publicly
function stockChecked() {
  return appState.stockDateText ? `stock checked ${appState.stockDateText}` : "";
}
*/

/** Option name without its pack size: "Red / 35 Switches" and "Red / 110 Switches" are the same switch. */
function switchModelKey(label) {
  return label
    .toLowerCase()
    .replace(/\b\d{1,3}\s*-?\s*(?:(?:pcs?|pieces?|st(?:ü|ue?)ck|stk|pz|pezzi|switch(?:es)?|schaltern?|interruttor[ei]|packs?|x)(?![a-z])|(?=\s*(?:\/|$)))/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Of the same switch in several pack sizes, the one to suggest: one pack that covers the board, else the least waste. */
function bestPackLabel(item, options, board) {
  const model = switchModelKey(options[0].label);
  const needed = neededSwitchCount(board) || DEFAULT_KEY_COUNT;
  const ranked = options
    .filter((v) => switchModelKey(v.label) === model)
    .map((v) => ({ label: v.label, warehouse: v.warehouse, qty: resolveOption(item, v.label).pack_qty }))
    .filter((o) => o.qty > 0)
    .map((o) => {
      const packs = Math.ceil(needed / o.qty);
      return { ...o, packs, total: packs * o.qty, single: isOnePackFit(o.qty, needed) };
    })
    .sort((a, b) => Number(Boolean(a.warehouse)) - Number(Boolean(b.warehouse)) || b.single - a.single || a.total - b.total || a.packs - b.packs);
  return ranked[0]?.label || options[0].label;
}

/** Option shown first for an item: her earlier choice, then the best pack (switches) or the current layout (rest). */
function defaultOptionLabel(item, options, board) {
  const current = appState.selection[item.category];
  const remembered = current?.id === item.id ? current.variantLabel : appState.cardVariant.get(item.id);
  if (options.some((v) => v.label === remembered)) return remembered;
  if (item.category === "switch") return bestPackLabel(item, options, board);
  return options.find((v) => variantLayouts(item, v).includes(appState.layoutMode))?.label || options[0].label;
}

function computeSwitchPacks(board, sw) {
  if (!sw) return null;
  const packQty = Number.isInteger(sw.pack_qty) && sw.pack_qty > 0 ? sw.pack_qty : null;
  const neededKeys = neededSwitchCount(board);
  const packsNeeded = packQty && neededKeys ? Math.max(1, Math.ceil(neededKeys / packQty)) : null;
  return {
    packQty,
    neededKeys,
    packsNeeded,
    totalSwitches: packsNeeded && packQty ? packsNeeded * packQty : null,
  };
}

function keycapCoversFormFactor(kc, formFactor) {
  if (!kc || !formFactor) return true;
  if (Array.isArray(kc.supported_form_factors) && kc.supported_form_factors.length) {
    return kc.supported_form_factors.includes(formFactor);
  }
  if (kc.form_factor) return kc.form_factor === formFactor;
  return true;
}

function keycapCoverageLabel(kc) {
  const sff = kc?.supported_form_factors;
  if (Array.isArray(sff) && sff.length) {
    if (sff.length === 1) return sff[0];
    if (sff.includes("TKL (80%)") && !sff.includes("Full / 96%")) return "Up to TKL";
    if (sff.includes("75%") && !sff.includes("TKL (80%)")) return "Up to 75%";
    if (sff.includes("65%") && !sff.includes("75%")) return "60–65%";
    return sff.join(" / ");
  }
  return kc?.form_factor || "";
}

function hasMaterialSwitchVariants(item, options) {
  if (item.category !== "switch" || options.length <= 1) return false;
  // Pack sizes are not a taste question: the best one is preselected. A different switch is.
  return new Set(options.map((v) => switchModelKey(v.label))).size > 1;
}

function resolveOption(item, variantLabel) {
  const option = item.variants.find((v) => v.label === variantLabel) || item.variants[0];
  const url = new URL(item.url);
  if (option.shopify_id) url.searchParams.set("variant", option.shopify_id);
  return { ...item, ...option, image: option.image || item.image, url: url.href };
}

function optionText(label) {
  return label && label !== "Standard" ? label : "";
}

function getSelectedItem(slot) {
  const sel = appState.selection[slot];
  if (!sel) return null;
  const item = appState.itemsById.get(sel.id);
  if (!item) return null;
  return { item: resolveOption(item, sel.variantLabel), variantLabel: sel.variantLabel };
}

function activeSoundPack() {
  const sw = getSelectedItem("switch");
  return resolvePackId(sw?.item?.sound_pack || sw?.item?.sound_profile || "creamy");
}

function activeCaseMaterial() {
  const b = getSelectedItem("board");
  return b?.item?.material || "aluminum";
}

function youtubeSoundTestUrl(item, variantLabel = "") {
  if (item.sound_video_url) return item.sound_video_url;
  const stripNoise = (s) =>
    String(s || "")
      .replace(/\([^)]*(?:pcs|pieces|st[üu]ck|pack|switches|schalter|key)[^)]*\)/gi, " ")
      .replace(/\b\d+\s*(?:pcs|pieces|st[üu]ck|x)\b/gi, " ")
      .replace(/\(\s*\)/g, " ")
      .replace(/\b(?:qmk\/via|wireless|wired|mechanical|keyboard|switch(?:es)?|schalter|benutzerdefinierte|tastatur|kollektion|collezione|di|tastiere|personalizzate|kabellose)\b/gi, " ")
      .replace(/\s*\/\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  let model = stripNoise(item.title) || item.title;
  if (item.category === "switch" && variantLabel && variantLabel !== "Standard") {
    const cleanedVar = stripNoise(variantLabel);
    if (cleanedVar && !model.toLowerCase().includes(cleanedVar.toLowerCase())) {
      model = cleanedVar.toLowerCase().includes(model.toLowerCase()) ? cleanedVar : `${model} ${cleanedVar}`;
    }
  }
  const suffix = item.category === "switch" ? "switch sound test" : "keyboard sound test";
  const query = `${model} ${suffix}`.replace(/\s+/g, " ").trim();
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

function isCompatible(item, board) {
  if (!item.layouts.includes(appState.layoutMode)) return false;
  if (item.category === "board" || !board) return true;
  if (item.category === "switch") {
    if (board.socket_type === "low_profile_unknown") return false;
    return !item.socket_type || item.socket_type === board.socket_type;
  }
  if (item.category === "keycap") {
    if (!keycapCoversFormFactor(item, board.form_factor)) return false;
    const boardStem = board.keycap_stem || (board.socket_type === "kailh_choc_v1" ? "choc" : "mx");
    const capStem = item.keycap_stem || (item.socket_type === "choc" ? "choc" : "mx");
    if (boardStem !== capStem) return false;
    if (board.profile_height === "low" && boardStem === "mx" && item.keycap_height !== "low") return false;
    return true;
  }
  if (item.category === "artisan") {
    const boardStem = board.keycap_stem || (board.socket_type === "kailh_choc_v1" ? "choc" : "mx");
    const artStem = item.keycap_stem || (item.socket_type === "choc" ? "choc" : "mx");
    return boardStem === artStem;
  }
  return true;
}

function evaluateBuild() {
  const layout = appState.layoutMode;
  const pickedSlots = SLOT_IDS.filter((s) => appState.selection[s]);
  const board = getSelectedItem("board")?.item || null;
  const included = includedSlots(board);
  const missingCore = CORE_SLOTS.filter((s) => !appState.selection[s] && !included.includes(s));
  const sw = getSelectedItem("switch")?.item || null;
  const kc = getSelectedItem("keycap")?.item || null;
  const artisan = getSelectedItem("artisan")?.item || null;
  const socket = (t) => SOCKET_NAMES[t] || t || "unknown";

  const hardIssues = [];
  const advisories = appState.unavailableNotices.map((n) => n.text);

  if (board && !board.layouts.includes(layout)) {
    hardIssues.push(`Your board option supports ${board.layouts.join("/")} only — pick a ${layout} board or switch layout.`);
  }
  if (kc && !kc.layouts.includes(layout)) {
    hardIssues.push(`Your keycap option supports ${kc.layouts.join("/")} only and lacks ${layout} legends.`);
  }
  if (board && kc && !keycapCoversFormFactor(kc, board.form_factor)) {
    const cov = keycapCoverageLabel(kc) || "compact";
    hardIssues.push(`The ${cov} keycap kit does not cover your ${board.form_factor} board.`);
  }
  if (board && sw) {
    if (board.socket_type === "low_profile_unknown") {
      hardIssues.push("This low-profile board's switch footprint could not be confirmed automatically — check the shop listing before ordering switches.");
    } else if (board.socket_type !== sw.socket_type) {
      hardIssues.push(`Switch mismatch: the board uses ${socket(board.socket_type)} sockets, these switches are ${socket(sw.socket_type)}.`);
    }
  }
  if (board && kc) {
    const boardStem = board.keycap_stem || (board.socket_type === "kailh_choc_v1" ? "choc" : "mx");
    const capStem = kc.keycap_stem || (kc.socket_type === "choc" ? "choc" : "mx");
    if (boardStem !== capStem) {
      hardIssues.push(`Keycap stem mismatch: the board uses ${socket(boardStem)} stems, these keycaps fit ${socket(capStem)} stems.`);
    } else if (board.profile_height === "low" && boardStem === "mx" && kc.keycap_height !== "low") {
      hardIssues.push("Tall standard-height keycaps can hit the plate on a low-profile board — pick a Low-Profile keycap set.");
    }
  }
  if (board && artisan) {
    const boardStem = board.keycap_stem || (board.socket_type === "kailh_choc_v1" ? "choc" : "mx");
    const artStem = artisan.keycap_stem || (artisan.socket_type === "choc" ? "choc" : "mx");
    if (boardStem !== artStem) {
      hardIssues.push("The artisan Esc key and board use different switch stems.");
    }
  }

  // Non-blocking advisory tips
  if (board?.led_orientation === "north" && board.socket_type === "mx" && kc?.profile === "Cherry" && !sw?.long_pole) {
    advisories.push("North-facing switch orientation with Cherry-profile keycaps: middle-row keys can occasionally rub unless paired with long-pole switches (MOA, OEM, XDA or SA avoid this).");
  }
  if (board?.led_orientation === "south" && board.has_backlight === true && kc?.shine_through) {
    advisories.push("South-facing LEDs make top-legend shine-through keycaps dimmer than on a north-facing board (they still fit fine).");
  }
  const swaps = included.filter((s) => appState.selection[s]).map((s) => SLOT_LABELS[s].toLowerCase());
  if (swaps.length) {
    advisories.push(`Your board already comes with ${swaps.join(" and ")}. The ${swaps.join(" and ")} you picked are an optional swap, not something you need.`);
  }
  /* PUBLIC-EDITION: uncomment shipping/customs & pack-verification disclaimers for public release
  const fromChina = pickedSlots.filter((s) => getSelectedItem(s).item.warehouse === "CN").map((s) => SLOT_LABELS[s].toLowerCase());
  if (fromChina.length) {
    advisories.push(`Ships from a warehouse in China (${fromChina.join(", ")}): delivery takes longer and customs may apply.`);
  }
  if (board && sw) {
    const pack = computeSwitchPacks(board, sw);
    if (pack?.packsNeeded > 1) {
      advisories.push(`Your ${board.form_factor} board needs ~${pack.neededKeys} switches — order ${pack.packsNeeded} × ${pack.packQty}-piece packs (${pack.totalSwitches} total).`);
    } else if (!pack?.packQty) {
      advisories.push(`Verify the switch pack quantity on the shop page for your ${board.form_factor} board (~${pack.neededKeys} keys).`);
    }
  }
  */

  let status = "ready";
  if (pickedSlots.length === 0) status = "empty";
  else if (hardIssues.length > 0) status = "mismatch";
  else if (missingCore.length > 0) status = "incomplete";

  return {
    pickedSlots,
    included: included.filter((s) => !appState.selection[s]),
    corePicked: CORE_SLOTS.length - missingCore.length,
    missingCore,
    hardIssues,
    advisories,
    status,
  };
}

function inferVariantTint(variantLabel) {
  const map = [
    ["milky tea", "#D8C5B2"], ["babypink", "#F6C8D7"], ["dusty rose", "#D9A9B0"],
    ["choco", "#815644"], ["coffee", "#795641"], ["brown", "#86583F"],
    ["nero", "#24262B"], ["schwarz", "#24262B"], ["bianco", "#F2F2F0"],
    ["weiß", "#F2F2F0"], ["blu", "#688EB8"], ["blau", "#688EB8"],
    ["pink", "#F3C3D2"], ["rose", "#EABBC7"], ["sakura", "#F8D1DC"],
    ["white", "#F2F2F0"], ["silver", "#D5DAE2"], ["silber", "#D5DAE2"], ["cream", "#F1E9D8"],
    ["beige", "#E6DFD1"], ["black", "#24262B"], ["carbon", "#2B2D33"],
    ["taupe", "#9B9186"], ["grey", "#6E7480"], ["gray", "#6E7480"], ["navy", "#273752"],
    ["teal", "#3D7B7E"], ["slate", "#5B6E84"], ["aquamarine", "#6BB8BC"],
    ["blue", "#688EB8"], ["green", "#5C7D66"], ["matcha", "#B9CEAB"],
    ["sage", "#B4C4AC"], ["nebula", "#D9CFE6"], ["tyrian", "#70497D"], ["purple", "#8D73BA"],
    ["lilac", "#CEBCE8"], ["lavender", "#CBB8E6"], ["red", "#AD4146"], ["burgundy", "#692836"],
    ["sandgold", "#C6B08E"], ["copper", "#B8734B"], ["brass", "#C9A55A"],
    ["yellow", "#F0D273"], ["orange", "#D9804E"], ["clear", "#DCE7F2"], ["frosted", "#DFE8F0"],
    ["acrylic", "#E0E9F1"], ["wood", "#8E6542"], ["walnut", "#6E4B31"],
  ];
  const segments = String(variantLabel || "").toLowerCase().split(/\s*[\/|,]\s*/);
  for (const seg of segments) {
    if (/\b(switch(?:es)?|gateron|cherry|keychron|linear|tactile|schalter|yunzii|akko)\b/.test(seg)) continue;
    for (const [kw, hex] of map) {
      if (new RegExp(`(^|[^a-z])${kw}([^a-z]|$)`).test(seg)) return hex;
    }
  }
  return null;
}

function sanitizeSelection(raw, layout, trackUnavailable = false) {
  const clean = {};
  const unavailable = [];
  if (!raw || typeof raw !== "object") return { clean, unavailable };
  for (const slot of SLOT_IDS) {
    // Share links store a pick as [id, option]; older links and local saves as { id, variantLabel }
    const val = Array.isArray(raw[slot]) ? { id: raw[slot][0], variantLabel: raw[slot][1] } : raw[slot];
    if (!val || typeof val.id !== "string") continue;
    const item = appState.itemsById.get(val.id);
    if (!item || item.category !== slot) {
      if (trackUnavailable) unavailable.push({ slot, text: `A previously saved ${SLOT_LABELS[slot].toLowerCase()} option is no longer available — please choose another.` });
      continue;
    }
    const label = typeof val.variantLabel === "string" ? val.variantLabel : "";
    const exists = (item.variants || []).some((v) => v.label === label);
    if (!exists && label) {
      // Do not silently substitute a different variant if the saved one sold out / disappeared.
      if (trackUnavailable) {
        unavailable.push({ slot, text: `Your saved option “${label}” for ${item.title} is no longer available — please pick another option.` });
      }
      continue;
    }
    clean[slot] = { id: item.id, variantLabel: exists ? label : pickVariantLabel(item, layout, "") };
  }
  return { clean, unavailable };
}

function applyRestoredState(parsed, trackUnavailable = true) {
  if (LAYOUTS.includes(parsed.layoutMode)) appState.layoutMode = parsed.layoutMode;
  const { clean, unavailable } = sanitizeSelection(parsed.selection, appState.layoutMode, trackUnavailable);
  for (const slot of SLOT_IDS) appState.selection[slot] = clean[slot] || null;
  appState.customNote = cleanNote(parsed.customNote);
  appState.unavailableNotices = unavailable;
}

function readStoredBuild(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function currentBuildJson() {
  return JSON.stringify({
    layoutMode: appState.layoutMode,
    selection: appState.selection,
    customNote: appState.customNote,
  });
}

function saveStateLocal() {
  const payload = currentBuildJson();
  try {
    if (appState.importedBuildBackup && !appState.importedAdopted) {
      // Just looking at a shared link never touches her own build. The first real edit adopts the shared
      // build (so no edit is ever lost on reload) and keeps her own one aside for "Restore my build".
      if (payload === appState.importedSnapshot) return;
      localStorage.setItem(PREVIOUS_BUILD_KEY, JSON.stringify(appState.importedBuildBackup));
      appState.importedAdopted = true;
      renderImportedBanner();
    }
    localStorage.setItem(STORAGE_KEY, payload);
  } catch {
    // ignore private-mode errors
  }
}

/** Forget the set-aside build: either restored or no longer wanted. */
function endImport() {
  appState.importedBuildBackup = null;
  appState.importedAdopted = false;
  appState.importedSnapshot = "";
  try {
    localStorage.removeItem(PREVIOUS_BUILD_KEY);
  } catch {
    // ignore private-mode errors
  }
}

function renderImportedBanner() {
  const banner = document.getElementById("importedBuildBanner");
  if (!banner) return;
  banner.hidden = !appState.importedBuildBackup;
  document.getElementById("importedBannerText").textContent = appState.importedAdopted
    ? "You changed the shared build, so it is now saved as yours. Your earlier build is still kept."
    : "Viewing a shared build — your own saved build is still safe.";
  document.getElementById("adoptSharedBuildBtn").textContent = appState.importedAdopted ? "Keep this one" : "Use this build";
}

function loadStateFromHashOrLocal() {
  const existingLocal = readStoredBuild(STORAGE_KEY);
  const hasExistingLocal = Boolean(
    existingLocal &&
    (SLOT_IDS.some((slot) => existingLocal.selection?.[slot]) || cleanNote(existingLocal.customNote).trim())
  );

  if (window.location.hash.startsWith("#build=")) {
    try {
      const encoded = window.location.hash.slice("#build=".length);
      const parsed = JSON.parse(fromBase64Url(encoded));
      const { clean } = sanitizeSelection(parsed?.s, parsed?.l, false);
      if (LAYOUTS.includes(parsed?.l) && Object.keys(clean).length) {
        if (hasExistingLocal) {
          // Protect existing saved build & personal note until the user explicitly adopts or restores!
          appState.importedBuildBackup = existingLocal;
          appState.importedAdopted = false;
        }
        applyRestoredState({
          layoutMode: parsed.l,
          selection: parsed.s,
          customNote: typeof parsed.n === "string" ? parsed.n : "",
        });
        reconcileVariantsForLayout();
        appState.importedSnapshot = currentBuildJson();
        if (!hasExistingLocal) saveStateLocal();
        history.replaceState(null, "", window.location.pathname + window.location.search);
        return true;
      }
    } catch {
      // fall through
    }
  }
  if (!existingLocal) return false;
  applyRestoredState(existingLocal);
  const previous = readStoredBuild(PREVIOUS_BUILD_KEY);
  if (previous) {
    appState.importedBuildBackup = previous;
    appState.importedAdopted = true;
  }
  return SLOT_IDS.some((slot) => appState.selection[slot]);
}

function encodeShareUrl() {
  const compact = { l: appState.layoutMode, s: {} };
  for (const [slot, val] of Object.entries(appState.selection)) {
    if (!val) continue;
    const onlyOption = appState.itemsById.get(val.id)?.variants.length === 1;
    compact.s[slot] = onlyOption ? [val.id] : [val.id, val.variantLabel];
  }
  const encoded = toBase64Url(JSON.stringify(compact));
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#build=${encoded}`;
}

// ---------------------------------------------------------------------------
// WhatsApp message builder (Italian personal export)
// ---------------------------------------------------------------------------

function buildWhatsAppMessage(mode = "full", withLink = true) {
  const lines = [];
  lines.push(appState.config.whatsappHeader || DEFAULT_CONFIG.whatsappHeader);
  lines.push("");

  const board = getSelectedItem("board");
  const included = includedSlots(board?.item);
  lines.push(`Layout: ${appState.layoutMode === "ISO-IT" ? "ISO-IT (Italiano)" : "ANSI (US QWERTY)"}`);
  if (board?.item?.form_factor) lines.push(`Formato: ${board.item.form_factor}`);
  lines.push("");

  const slotEmoji = {
    board: "⌨️", switch: "🎛️", keycap: "🎨", artisan: "🐾",
    deskmat: "🖼️", cable: "🔌", wrist_rest: "🪵", stabilizer: "🔩",
  };
  const shorten = (text) => (Array.from(text).length > 48 ? Array.from(text).slice(0, 47).join("").trimEnd() + "…" : text);

  for (const slot of SLOT_IDS) {
    const sel = getSelectedItem(slot);
    if (!sel) {
      if (included.includes(slot)) {
        lines.push(`${slotEmoji[slot]} ${WHATSAPP_SLOT_LABELS[slot]}: già inclusi con la tastiera`);
        if (mode === "full") lines.push("");
      }
      continue;
    }
    const { item, variantLabel } = sel;
    const title = mode === "minimal" ? shorten(item.title) : item.title;
    const option = optionText(variantLabel);
    let qtyNote = included.includes(slot) ? " — opzionale, la tastiera li ha già inclusi" : "";
    if (slot === "switch") {
      const pack = computeSwitchPacks(board?.item, item);
      if (pack?.packsNeeded && pack.packQty) {
        qtyNote += pack.packsNeeded > 1
          ? ` — ${pack.packsNeeded}× conf. da ${pack.packQty} pz (${pack.totalSwitches} switch per ${board.item.form_factor})`
          : ` — 1 conf. da ${pack.packQty} pz`;
      } else if (pack?.packQty) {
        qtyNote += ` — conf. da ${pack.packQty} pz (verifica quanti ne servono)`;
      } else {
        qtyNote += ` — verifica quantità switch`;
      }
    }
    if (mode === "full") {
      lines.push(`${slotEmoji[slot]} ${WHATSAPP_SLOT_LABELS[slot]}: ${title}${option ? ` (${option})` : ""}${qtyNote}`);
      lines.push(`   Negozio: ${item.vendor} (${item.country})`);
      lines.push(`   Link: ${item.url}`);
      lines.push("");
    } else {
      lines.push(`${slotEmoji[slot]} ${title}${option ? ` (${option})` : ""}${qtyNote}${mode === "compact" ? ` — ${item.vendor}` : ""}`);
      lines.push(item.url);
    }
  }
  if (mode !== "full") lines.push("");

  const note = appState.customNote.trim();
  if (note) {
    lines.push(`Nota: ${note}`);
    lines.push("");
  }
  if (withLink) {
    lines.push(`Apri la configurazione: ${encodeShareUrl()}`);
    lines.push("");
  }

  lines.push(appState.config.whatsappFooter || DEFAULT_CONFIG.whatsappFooter);
  return lines.join("\n");
}

function buildWhatsAppPayload() {
  // Shorten part details first: the build link brings all of them back. Drop the link only as a last resort.
  const attempts = [["full", true], ["compact", true], ["minimal", true], ["minimal", false]];
  for (const [mode, withLink] of attempts) {
    const text = buildWhatsAppMessage(mode, withLink);
    const tooLong = buildWhatsAppUrl(text).length > WHATSAPP_MAX_ENCODED;
    if (!tooLong || !withLink) return { text, mode, tooLong };
  }
}

function buildWhatsAppUrl(text) {
  const encoded = encodeURIComponent(text);
  const phone = (appState.config.whatsappPhone || "").replace(/[^0-9]/g, "");
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

function activeCategory() {
  return appState.activeStep === "extras" ? appState.activeExtraTab : appState.activeStep;
}

function getFilteredItems(strictCompat = appState.strictCompat) {
  if (!appState.catalog) return [];
  const cat = activeCategory();
  const q = appState.searchQuery.trim().toLowerCase();
  const vf = appState.vendorFilter;
  const f = appState.filters;
  const board = getSelectedItem("board")?.item;
  const words = q.split(/\s+/);

  const matches = (item) => {
    if (strictCompat && !isCompatible(item, board)) return false;

    if (q) {
      const hay = [
        item.title, item.brand, item.vendor, ...item.themes, item.profile, item.form_factor,
        item.switch_type, item.sound_profile, item.mount_style, item.material, item.build_type,
        item.translucent ? "translucent" : "",
        item.led_orientation === "south" ? "south-facing south facing" : item.led_orientation === "north" ? "north-facing north facing" : "",
        item.label, ...item.layouts, item.socket_type,
      ].join(" ").toLowerCase();
      const hayCompact = hay.replace(/[\s\-–—]+/g, "");
      const qCompact = q.replace(/[\s\-–—]+/g, "");
      if (!words.every((word) => {
        if (item.form_factor && ["60%", "65%", "75%", "80%", "96%"].includes(word)) {
          return item.form_factor.includes(word);
        }
        return hay.includes(word);
      }) && !(qCompact.length >= 3 && hayCompact.includes(qCompact))) return false;
    }

    if (cat === "board") {
      if (f.formFactor === "compact") {
        if (!["60%", "65%", "75%"].includes(item.form_factor)) return false;
      } else if (f.formFactor !== "all" && item.form_factor !== f.formFactor) {
        return false;
      }
      if (f.boardStyle === "barebone" && item.build_type !== "barebone") return false;
      if (f.boardStyle === "assembled" && item.included_parts.length < 2) return false;
      if (f.boardStyle === "yunzii" && item.vendor_id !== "yunzii") return false;
      if (f.boardStyle === "sandwich_acrylic" && item.mount_style !== "sandwich" && !item.translucent && !item.sandwich_foam) return false;
      if (f.boardStyle === "high" && item.profile_height !== "high") return false;
      if (f.boardStyle === "low" && item.profile_height !== "low") return false;
      if (f.boardStyle === "wireless" && !item.wireless) return false;
      if (f.boardStyle === "cute" && !(item.themes || []).some((t) => ["cute", "cat", "bear", "pastel"].includes(t))) return false;
      if (f.ledOrientation !== "all" && item.led_orientation !== f.ledOrientation) return false;
    }

    if (cat === "switch") {
      if (f.switchType !== "all" && item.switch_type !== f.switchType) return false;
      if (f.soundProfile !== "all" && item.sound_profile !== f.soundProfile) return false;
      if (f.actuationForce !== "all") {
        const g = item.actuation_g;
        if (!Number.isFinite(g)) return false;
        if (f.actuationForce === "light" && g > 42) return false;
        if (f.actuationForce === "medium" && (g < 43 || g > 52)) return false;
        if (f.actuationForce === "heavy" && g < 53) return false;
      }
      if (f.switchFeature !== "all") {
        if (f.switchFeature === "lubed" && !item.factory_lubed) return false;
        if (f.switchFeature === "long_pole" && !item.long_pole) return false;
        if (f.switchFeature === "5-pin" && item.pin_count !== 5) return false;
        if (f.switchFeature === "3-pin" && item.pin_count !== 3) return false;
        if (f.switchFeature === "full_pack" && !isOnePackFit(item.pack_qty, neededSwitchCount(board) || DEFAULT_KEY_COUNT)) return false;
      }
    }

    if (cat === "keycap") {
      if (f.keycapTheme === "yunzii" && item.vendor_id !== "yunzii") return false;
      else if (f.keycapTheme === "cat_bear" && !(item.themes || []).some((t) => t === "cat" || t === "bear")) return false;
      else if (f.keycapTheme === "cute_pastel" && !(item.themes || []).some((t) => t === "cute" || t === "pastel")) return false;
      else if (
        f.keycapTheme !== "all" && f.keycapTheme !== "yunzii" && f.keycapTheme !== "cat_bear" && f.keycapTheme !== "cute_pastel" &&
        !(item.themes || []).includes(f.keycapTheme)
      ) {
        return false;
      }
      if (f.keycapProfile !== "all" && item.profile !== f.keycapProfile) return false;
    }

    if (cat === "artisan") {
      if (f.artisanTheme === "yunzii" && item.vendor_id !== "yunzii") return false;
      else if (f.artisanTheme === "cat_bear" && !(item.themes || []).some((t) => t === "cat" || t === "bear")) return false;
      else if (f.artisanTheme === "cute" && !(item.themes || []).some((t) => ["cute", "cat", "bear", "pastel"].includes(t))) return false;
    }

    return true;
  };

  const results = [];
  for (const item of appState.catalog.items) {
    if (item.category !== cat || (vf !== "all" && item.vendor !== vf)) continue;
    const options = item.variants.filter((v) => matches({ ...item, ...v }));
    if (options.length) results.push({ item, options });
  }
  return results;
}

function countActiveFilters() {
  const cat = activeCategory();
  let count = 0;
  if (appState.vendorFilter !== "all") count++;
  if (!appState.strictCompat) count++;
  const f = appState.filters;
  if (cat === "board") {
    if (f.formFactor !== "all") count++;
    if (f.boardStyle !== "all") count++;
    if (f.ledOrientation !== "all") count++;
  } else if (cat === "switch") {
    if (f.switchType !== "all") count++;
    if (f.soundProfile !== "all") count++;
    if (f.actuationForce !== "all") count++;
    if (f.switchFeature !== "all") count++;
  } else if (cat === "keycap") {
    if (f.keycapTheme !== "all") count++;
    if (f.keycapProfile !== "all") count++;
  } else if (cat === "artisan") {
    if (f.artisanTheme !== "all") count++;
  }
  return count;
}

function updateFilterButtonBadge() {
  const btn = document.getElementById("toggleFiltersBtn");
  const label = document.getElementById("filtersBtnLabel");
  const n = countActiveFilters();
  label.textContent = n > 0 ? `Filters (${n})` : "Filters";
  btn.classList.toggle("has-active", n > 0);
}

// ---------------------------------------------------------------------------
// Stage, Mini-Preview & Build Summary Rendering
// ---------------------------------------------------------------------------

function renderStage() {
  const board = getSelectedItem("board")?.item || null;
  const sw = getSelectedItem("switch")?.item || null;
  const keycap = getSelectedItem("keycap")?.item || null;
  const artisan = getSelectedItem("artisan")?.item || null;
  const deskmat = getSelectedItem("deskmat")?.item || null;
  const cable = getSelectedItem("cable")?.item || null;
  const wristRest = getSelectedItem("wrist_rest")?.item || null;

  const packId = resolvePackId(sw?.sound_pack || sw?.sound_profile);
  sound.preload(packId);

  // Quiet single-line stage caption
  const captionEl = document.getElementById("stageCaption");
  const parts = [];
  if (board) {
    parts.push(`${board.form_factor} ${board.title}`);
  } else {
    parts.push("75% preview");
  }
  if (sw) {
    const feel = SOUND_DESCRIPTIONS[sw.sound_profile] || sw.sound_profile;
    const ytHref = youtubeSoundTestUrl(sw, sw.label);
    captionEl.innerHTML =
      `<span>${escHtml(parts[0])} · ${escHtml(feel)}</span>` +
      `<span>·</span>` +
      `<a class="stage-yt-link" href="${escHtml(ytHref)}" target="_blank" rel="noopener noreferrer">YouTube sound test ↗</a>`;
  } else {
    captionEl.textContent = `${parts[0]} · Tap any key to hear it`;
  }

  // Update mobile sticky mini-preview bar
  const swatches = [
    inferVariantTint(board?.label) || board?.palette?.case || "#d9d3c9",
    keycap?.palette?.alpha || board?.palette?.alpha || "#f8f4ee",
    keycap?.palette?.accent || board?.palette?.accent || "#d98276",
  ];
  document.getElementById("miniStageSwatches").innerHTML = swatches
    .map((c) => `<span style="background:${escHtml(c)}"></span>`)
    .join("");
  document.getElementById("miniStageTitle").textContent = board ? board.title : "Your keyboard";
  document.getElementById("miniStageMeta").textContent =
    `${board ? board.form_factor : "75%"} · ${appState.layoutMode === "ISO-IT" ? "Italian (ISO-IT)" : "US English (ANSI)"}`;

  // Toggle 2D vs 3D vs Photos moodboard
  const kbWrap = document.getElementById("keyboardCanvasWrap");
  const kb3dWrap = document.getElementById("keyboard3dWrap");
  const moodWrap = document.getElementById("moodboardWrap");
  const previewBuild = {
    layoutMode: appState.layoutMode,
    board,
    keycap,
    artisan,
    deskmat,
    cable,
    wristRest,
    caseColorOverride: inferVariantTint(board?.label),
  };

  kbWrap.hidden = appState.stageMode !== "keyboard";
  kb3dWrap.hidden = appState.stageMode !== "3d";
  moodWrap.hidden = appState.stageMode !== "moodboard";
  document.getElementById("zoomKeysBtn").hidden = kbWrap.hidden;
  update3D(kb3dWrap.hidden ? null : previewBuild);
  if (!kbWrap.hidden) preview.render(previewBuild);
  if (!moodWrap.hidden) renderMoodboard(moodWrap);

  const warnBox = document.getElementById("compatBanner");
  const ev = evaluateBuild();
  const warnings = [...ev.hardIssues, ...ev.advisories];
  if (warnings.length) {
    warnBox.hidden = false;
    warnBox.classList.toggle("is-error", ev.hardIssues.length > 0);
    warnBox.innerHTML = `<strong>${ev.hardIssues.length ? "Compatibility check:" : "Heads-up:"}</strong> ${warnings.map(escHtml).join(" ")}`;
  } else {
    warnBox.hidden = true;
    warnBox.classList.remove("is-error");
  }

  renderImportedBanner();
  renderBuildSummary();
}

function renderMoodboard(container) {
  const slots = Object.entries(SLOT_LABELS);
  const included = includedSlots();
  const cards = slots
    .map(([slot, label]) => {
      const sel = getSelectedItem(slot);
      if (!sel) {
        return `
          <button type="button" class="mood-card is-empty" data-jump-slot="${slot}">
            <span class="mood-slot">${label}</span>
            <small>${included.includes(slot) ? "Included with your board" : "+ Choose"}</small>
          </button>`;
      }
      return `
        <button type="button" class="mood-card" data-jump-slot="${slot}">
          <div class="mood-thumb"><img src="${escHtml(thumbUrl(sel.item.image, 360))}" alt="" loading="lazy" decoding="async"/></div>
          <div class="mood-info">
            <span class="mood-slot">${label}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${escHtml(optionText(sel.variantLabel) || sel.item.vendor)}</small>
          </div>
        </button>`;
    })
    .join("");

  container.innerHTML = `<div class="moodboard-grid">${cards}</div>`;
  container.querySelectorAll("[data-jump-slot]").forEach((btn) => {
    btn.addEventListener("click", () => jumpToSlot(btn.dataset.jumpSlot));
  });
}

function getNextStepGuidance() {
  const ev = evaluateBuild();
  const { missingCore, hardIssues, status } = ev;

  if (status === "empty") {
    return { ...ev, action: "none", label: "Choose a board to start", isFinish: false };
  }
  // Never point at the step she is already on: offer the other missing part, or the review when this is the last one.
  const nextSlot = missingCore.find((slot) => slot !== activeCategory());
  if (nextSlot) {
    return {
      ...ev,
      action: nextSlot,
      label: `Next: ${SLOT_LABELS[nextSlot]} →`,
      isFinish: false,
    };
  }
  if (hardIssues.length > 0) {
    return {
      ...ev,
      action: "finish",
      label: "Review mismatches",
      isFinish: true,
    };
  }
  if (missingCore.length > 0) {
    return { ...ev, action: "finish", label: "Review partial build", isFinish: false };
  }
  return {
    ...ev,
    action: "finish",
    label: "Review & send ♡",
    isFinish: true,
  };
}

function renderBuildSummary() {
  const { pickedSlots, included, corePicked, hardIssues, status, action, label, isFinish } = getNextStepGuidance();
  const totalPicked = pickedSlots.length;

  // Desktop inline summary card
  const countEl = document.getElementById("desktopBuildCount");
  const hintEl = document.getElementById("desktopBuildHint");
  const editBtn = document.getElementById("desktopOpenSummaryBtn");
  const picksEl = document.getElementById("desktopBuildPicks");
  const deskActionBtn = document.getElementById("desktopPrimaryActionBtn");

  countEl.classList.toggle("is-warn", status === "mismatch");
  countEl.textContent =
    status === "empty"
      ? "Your build · 0 of 3 core parts"
      : status === "mismatch"
        ? `Your build · Check fit (${hardIssues.length} ${hardIssues.length === 1 ? "issue" : "issues"})`
        : status === "ready"
          ? `Your build · Ready (${totalPicked} ${totalPicked === 1 ? "part" : "parts"})`
          : `Your build · ${corePicked} of 3 core parts`;

  hintEl.hidden = totalPicked > 0;
  editBtn.hidden = totalPicked === 0;
  picksEl.hidden = totalPicked === 0;

  if (totalPicked > 0) {
    const includedRows = included
      .map(
        (slot) => `
          <div class="build-pick-row is-included">
            <button type="button" class="build-pick-main" data-jump-slot="${slot}" title="Swap the included ${SLOT_LABELS[slot].toLowerCase()} (optional)">
              <span class="build-pick-check" aria-hidden="true">✓</span>
              <span class="build-pick-text">
                <span class="build-pick-slot">${SLOT_LABELS[slot]}</span>
                <span class="build-pick-title">Included with your board · swap is optional</span>
              </span>
            </button>
          </div>`
      )
      .join("");
    picksEl.innerHTML = pickedSlots
      .map((slot) => {
        const sel = getSelectedItem(slot);
        return `
          <div class="build-pick-row">
            <button type="button" class="build-pick-main" data-jump-slot="${slot}">
              <img src="${escHtml(thumbUrl(sel.item.image, 120))}" alt="" class="build-pick-thumb" decoding="async"/>
              <span class="build-pick-text">
                <span class="build-pick-slot">${SLOT_LABELS[slot]}</span>
                <span class="build-pick-title">${escHtml(sel.item.title)}</span>
              </span>
            </button>
            <button type="button" class="build-pick-remove" data-clear-slot="${slot}" aria-label="Remove ${SLOT_LABELS[slot]}" title="Remove ${SLOT_LABELS[slot]}">×</button>
          </div>`;
      })
      .join("") + includedRows;

    picksEl.querySelectorAll("[data-jump-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const slot = btn.dataset.jumpSlot;
        jumpToSlot(slot); // redraws these rows, so hand the focus to the new button
        picksEl.querySelector(`[data-jump-slot="${CSS.escape(slot)}"]`)?.focus({ preventScroll: true });
      });
    });
    picksEl.querySelectorAll("[data-clear-slot]").forEach((btn) => {
      btn.addEventListener("click", () => clearSlot(btn.dataset.clearSlot));
    });
  }

  deskActionBtn.textContent = label;
  deskActionBtn.disabled = totalPicked === 0;
  deskActionBtn.dataset.nextAction = action;
  deskActionBtn.classList.toggle("is-finish", isFinish && status !== "mismatch");

  // Smart mobile bottom build bar (stays completely hidden until 1+ parts picked!)
  const mobBar = document.getElementById("mobileBuildBar");
  mobBar.hidden = totalPicked === 0;
  if (totalPicked > 0) {
    document.getElementById("mobileBarThumbs").innerHTML = pickedSlots
      .slice(0, 4)
      .map((slot) => {
        const sel = getSelectedItem(slot);
        return `<img src="${escHtml(thumbUrl(sel.item.image, 96))}" alt="" decoding="async"/>`;
      })
      .join("");
    document.getElementById("mobileBarTitle").textContent = "Your build";
    const mobSub = document.getElementById("mobileBarSub");
    mobSub.classList.toggle("is-warn", hardIssues.length > 0);
    mobSub.textContent =
      hardIssues.length > 0
        ? `Check fit (${hardIssues.length}) · Tap to fix`
        : status === "ready"
          ? `${totalPicked} ${totalPicked === 1 ? "part" : "parts"} · Ready to send`
          : `${corePicked}/3 core · Tap to review`;
    const mobActionBtn = document.getElementById("mobilePrimaryActionBtn");
    mobActionBtn.textContent = label;
    mobActionBtn.dataset.nextAction = action;
    mobActionBtn.classList.toggle("is-finish", isFinish && status !== "mismatch");
  }
}

function handleGuidedAction(action) {
  if (action === "finish") {
    openFinishModal();
  } else if (CORE_SLOTS.includes(action)) {
    changeCategory(action, true);
  }
}

// ---------------------------------------------------------------------------
// Category Tabs, Quick Chips & Advanced Filters Drawer
// ---------------------------------------------------------------------------

function changeCategory(slot, jump = false) {
  const extra = EXTRA_SUBTABS.some((t) => t.id === slot);
  appState.activeStep = extra ? "extras" : slot;
  if (extra) appState.activeExtraTab = slot;
  appState.pageLimit = PAGE_SIZE;
  appState.searchQuery = "";
  const searchEl = document.getElementById("searchInput");
  searchEl.value = "";
  searchEl.placeholder = SEARCH_PLACEHOLDERS[activeCategory()] || "Search parts…";

  if (!appState.catalog.items.some((i) => i.category === activeCategory() && i.vendor === appState.vendorFilter)) {
    appState.vendorFilter = "all";
    document.getElementById("vendorSelect").value = "all";
  }

  renderStepTabs();
  renderQuickChips();
  renderAdvancedFilters();
  updateFilterButtonBadge();
  renderCatalog();
  renderBuildSummary(); // the next-step button depends on the open step

  if (jump) {
    document.getElementById("catalogSection").scrollIntoView({ block: "start", behavior: "smooth" });
  }
}

function dropNotice(slot) {
  appState.unavailableNotices = appState.unavailableNotices.filter((n) => n.slot !== slot);
}

function jumpToSlot(slot) {
  changeCategory(slot, true);
}

function clearSlot(slot) {
  appState.selection[slot] = null;
  dropNotice(slot);
  if (slot === "switch") sound.stopDemo();
  saveStateLocal();
  renderAll();
}

function renderStepTabs() {
  const nav = document.getElementById("stepTabs");
  const included = includedSlots();
  nav.innerHTML = STEPS.map((s) => {
    const isActive = appState.activeStep === s.id;
    const isIncluded = included.includes(s.id) && !appState.selection[s.id];
    const isDone = s.id === "extras"
      ? EXTRA_SLOTS.some((slot) => Boolean(appState.selection[slot]))
      : Boolean(appState.selection[s.id]) || isIncluded;
    return `
      <button type="button" class="step-tab ${isActive ? "is-active" : ""} ${s.isExtras ? "is-extras" : ""}" data-step="${s.id}" ${isActive ? 'aria-current="step"' : ""}>
        ${isDone ? `<span class="step-dot" aria-hidden="true"></span>` : ""}
        <span>${s.label}</span>
        ${isIncluded ? `<span class="step-included">included</span>` : ""}
      </button>`;
  }).join("");

  nav.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stepId = btn.dataset.step;
      changeCategory(stepId === "extras" ? appState.activeExtraTab : stepId);
      document.querySelector(`#stepTabs [data-step="${CSS.escape(stepId)}"]`)?.focus({ preventScroll: true });
    });
  });

  const extraBar = document.getElementById("extraSubtabs");
  if (appState.activeStep === "extras") {
    extraBar.hidden = false;
    extraBar.innerHTML = EXTRA_SUBTABS.map((t) => {
      const hasPick = Boolean(appState.selection[t.id]);
      const active = appState.activeExtraTab === t.id;
      return `
        <button type="button" class="chip-btn ${active ? "is-active" : ""}" data-extra-tab="${t.id}" aria-pressed="${active}">
          ${hasPick ? "✓ " : ""}${t.label}
        </button>`;
    }).join("");
    extraBar.querySelectorAll("[data-extra-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        const tabId = b.dataset.extraTab;
        changeCategory(tabId);
        document.querySelector(`#extraSubtabs [data-extra-tab="${CSS.escape(tabId)}"]`)?.focus({ preventScroll: true });
      });
    });
  } else {
    extraBar.hidden = true;
  }
}

function renderQuickChips() {
  const bar = document.getElementById("quickChips");
  const cat = activeCategory();
  const f = appState.filters;

  let chips = [];
  if (cat === "board") {
    chips = [
      { label: "All", active: f.boardStyle === "all" && f.formFactor === "all" && f.ledOrientation === "all", apply: () => { f.boardStyle = "all"; f.formFactor = "all"; f.ledOrientation = "all"; } },
      { label: "YUNZII", active: f.boardStyle === "yunzii", apply: () => { f.boardStyle = f.boardStyle === "yunzii" ? "all" : "yunzii"; } },
      { label: "Cute & pastel", active: f.boardStyle === "cute", apply: () => { f.boardStyle = f.boardStyle === "cute" ? "all" : "cute"; } },
      { label: "DIY kits", active: f.boardStyle === "barebone", apply: () => { f.boardStyle = f.boardStyle === "barebone" ? "all" : "barebone"; } },
      { label: "Wireless", active: f.boardStyle === "wireless", apply: () => { f.boardStyle = f.boardStyle === "wireless" ? "all" : "wireless"; } },
      { label: "Compact", active: f.formFactor === "compact", apply: () => { f.formFactor = f.formFactor === "compact" ? "all" : "compact"; } },
    ];
  } else if (cat === "switch") {
    chips = [
      { label: "All", active: f.soundProfile === "all" && f.switchType === "all" && f.actuationForce === "all" && f.switchFeature === "all", apply: () => { f.soundProfile = "all"; f.switchType = "all"; f.actuationForce = "all"; f.switchFeature = "all"; } },
      { label: "Creamy", active: f.soundProfile === "creamy", apply: () => { f.soundProfile = f.soundProfile === "creamy" ? "all" : "creamy"; } },
      { label: "Deep Thocky", active: f.soundProfile === "thocky", apply: () => { f.soundProfile = f.soundProfile === "thocky" ? "all" : "thocky"; } },
      { label: "Whisper Quiet", active: f.soundProfile === "silent", apply: () => { f.soundProfile = f.soundProfile === "silent" ? "all" : "silent"; } },
      { label: "Light (≤42g)", active: f.actuationForce === "light", apply: () => { f.actuationForce = f.actuationForce === "light" ? "all" : "light"; } },
    ];
  } else if (cat === "keycap") {
    chips = [
      { label: "All", active: f.keycapTheme === "all" && f.keycapProfile === "all", apply: () => { f.keycapTheme = "all"; f.keycapProfile = "all"; } },
      { label: "YUNZII", active: f.keycapTheme === "yunzii", apply: () => { f.keycapTheme = f.keycapTheme === "yunzii" ? "all" : "yunzii"; } },
      { label: "Cats & Bears", active: f.keycapTheme === "cat_bear", apply: () => { f.keycapTheme = f.keycapTheme === "cat_bear" ? "all" : "cat_bear"; } },
      { label: "Cute & pastel", active: f.keycapTheme === "cute_pastel", apply: () => { f.keycapTheme = f.keycapTheme === "cute_pastel" ? "all" : "cute_pastel"; } },
      { label: "Cozy", active: f.keycapTheme === "cozy", apply: () => { f.keycapTheme = f.keycapTheme === "cozy" ? "all" : "cozy"; } },
    ];
  } else if (cat === "artisan") {
    chips = [
      { label: "All", active: f.artisanTheme === "all", apply: () => { f.artisanTheme = "all"; } },
      { label: "YUNZII", active: f.artisanTheme === "yunzii", apply: () => { f.artisanTheme = f.artisanTheme === "yunzii" ? "all" : "yunzii"; } },
      { label: "Cats & Bears", active: f.artisanTheme === "cat_bear", apply: () => { f.artisanTheme = f.artisanTheme === "cat_bear" ? "all" : "cat_bear"; } },
      { label: "Cute & cozy", active: f.artisanTheme === "cute", apply: () => { f.artisanTheme = f.artisanTheme === "cute" ? "all" : "cute"; } },
    ];
  }

  bar.hidden = chips.length === 0;
  bar.innerHTML = chips
    .map((c, idx) => `<button type="button" class="chip-btn ${c.active ? "is-active" : ""}" data-qidx="${idx}" aria-pressed="${c.active}">${escHtml(c.label)}</button>`)
    .join("");

  bar.querySelectorAll("[data-qidx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = btn.dataset.qidx;
      chips[Number(idx)].apply();
      appState.pageLimit = PAGE_SIZE;
      renderQuickChips();
      renderAdvancedFilters();
      updateFilterButtonBadge();
      renderCatalog();
      document.querySelector(`#quickChips [data-qidx="${CSS.escape(idx)}"]`)?.focus({ preventScroll: true });
    });
  });
}

function renderAdvancedFilters() {
  const bar = document.getElementById("contextFilters");
  const cat = activeCategory();
  const f = appState.filters;
  const needed = neededSwitchCount(getSelectedItem("board")?.item);

  const section = (title, groupKey, options) => `
    <div class="filter-section">
      <span class="filter-section-label">${escHtml(title)}</span>
      <div class="filter-group">
        ${options
          .map(
            ([val, lbl]) =>
              `<button type="button" class="chip-btn ${f[groupKey] === val ? "is-active" : ""}" data-fkey="${groupKey}" data-fval="${escHtml(val)}" aria-pressed="${f[groupKey] === val}">${escHtml(lbl)}</button>`
          )
          .join("")}
      </div>
    </div>`;

  if (cat === "board") {
    bar.innerHTML =
      section("Size", "formFactor", [
        ["all", "All sizes"],
        ["compact", "Compact (60–75%)"],
        ["60%", "60%"],
        ["65%", "65%"],
        ["75%", "75%"],
        ["TKL (80%)", "TKL (80%)"],
        ["Full / 96%", "Full / 96%"],
        ["Alice / Split", "Alice / Split"],
      ]) +
      section("Style", "boardStyle", [
        ["all", "All styles"],
        ["yunzii", "YUNZII"],
        ["assembled", "Ready to type (switches + keycaps included)"],
        ["barebone", "Barebone & DIY kits"],
        ["sandwich_acrylic", "Sandwich / Ice acrylic"],
        ["high", "High-profile"],
        ["low", "Low-profile"],
        ["wireless", "Wireless"],
        ["cute", "Cute & pastel"],
      ]) +
      section("Lights", "ledOrientation", [
        ["all", "Any"],
        ["south", "South-facing (all keycaps)"],
        ["north", "North-facing"],
      ]);
  } else if (cat === "switch") {
    bar.innerHTML =
      section("Feel", "switchType", [
        ["all", "All feels"],
        ["linear", "Linear (Smooth)"],
        ["tactile", "Tactile (Bumpy)"],
        ["silent", "Silent"],
        ["clicky", "Clicky"],
      ]) +
      section("Sound", "soundProfile", [
        ["all", "All sounds"],
        ["creamy", "Creamy"],
        ["thocky", "Deep Thocky"],
        ["clacky", "Bright Clacky"],
        ["silent", "Whisper Silent"],
        ["tactile", "Tactile"],
        ["clicky", "Clicky"],
      ]) +
      section("Force", "actuationForce", [
        ["all", "Any weight"],
        ["light", "Light (≤42g)"],
        ["medium", "Medium (43–52g)"],
        ["heavy", "Heavy (53g+)"],
      ]) +
      /* PUBLIC-EDITION: (f.actuationForce === "all" ? "" : `<p class="filter-hint">Switches whose shop lists no force are hidden.</p>`) + */
      section("Specs", "switchFeature", [
        ["all", "Any"],
        ["lubed", "Factory lubed"],
        ["long_pole", "Long-pole"],
        ["5-pin", "5-pin"],
        ["3-pin", "3-pin"],
        ["full_pack", needed ? `One pack fills my board (${needed}+)` : `Big packs (${DEFAULT_KEY_COUNT}+ switches)`],
      ]);
  } else if (cat === "keycap") {
    const profiles = Array.from(
      new Set(appState.catalog.items.filter((i) => i.category === "keycap").flatMap((i) => i.variants.map((v) => v.profile || i.profile)))
    ).sort();
    bar.innerHTML =
      section("Vibe", "keycapTheme", [
        ["all", "All vibes"],
        ["yunzii", "YUNZII"],
        ["cat_bear", "Cats & Bears"],
        ["cute_pastel", "Cute & pastel"],
        ["botanical", "Botanical"],
        ["cozy", "Cozy & warm"],
        ["retro", "Retro"],
        ["translucent", "Translucent"],
        ["minimal", "Minimal"],
        ["dark", "Dark"],
      ]) +
      section("Profile", "keycapProfile", [
        ["all", "All profiles"],
        ...profiles.map((p) => [p, p]),
      ]);
  } else if (cat === "artisan") {
    bar.innerHTML = section("Theme", "artisanTheme", [
      ["all", "All artisans"],
      ["yunzii", "YUNZII"],
      ["cat_bear", "Cats & Bears"],
      ["cute", "Cute & cozy"],
    ]);
  } else {
    bar.innerHTML = "";
  }

  bar.querySelectorAll("[data-fkey]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.fkey;
      const val = btn.dataset.fval;
      appState.filters[key] = val;
      appState.pageLimit = PAGE_SIZE;
      renderQuickChips();
      renderAdvancedFilters();
      updateFilterButtonBadge();
      renderCatalog();
      document.querySelector(`#contextFilters [data-fkey="${CSS.escape(key)}"][data-fval="${CSS.escape(val)}"]`)?.focus({ preventScroll: true });
    });
  });
}

// ---------------------------------------------------------------------------
// Catalog Rendering (Photo-First Cards + Audio-First Switch Rows)
// ---------------------------------------------------------------------------

function capitalize(word) {
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

function buildItemTags(item) {
  const tags = [];
  if (item.category === "board") {
    tags.push(item.form_factor);
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT");
    if (item.build_type === "barebone") tags.push("Barebone Kit");
    else if (item.barebone_option) tags.push("Barebone option");
    if (item.included_parts.length === 2) tags.push("Switches + keycaps included");
    else if (item.included_parts.length === 1) tags.push("Switches included, keycaps not");
    else tags.push("Needs switches + keycaps");
    if (item.mount_style === "sandwich") tags.push("Sandwich Mount");
    else if (item.mount_style && item.mount_style !== "unspecified") tags.push(`${item.mount_style} mount`);
    if (item.sandwich_foam) tags.push("Sandwich foam");
    if (item.translucent) tags.push("Translucent");
    else if (item.profile_height === "high") tags.push("High-Profile");
    if (item.profile_height === "low") tags.push("Low-Profile");
    if (item.socket_type && item.socket_type !== "mx") tags.push(SOCKET_NAMES[item.socket_type]);
    if (item.has_knob) tags.push("Knob");
    if (item.wireless) tags.push("Wireless");
    if (item.led_orientation === "south") {
      tags.push(item.has_backlight === true ? "South-facing LED" : item.has_backlight === false ? "South-facing PCB (no RGB)" : "South-facing PCB");
    } else if (item.led_orientation === "north") {
      tags.push(item.has_backlight === true ? "North-facing LED" : item.has_backlight === false ? "North-facing PCB (no RGB)" : "North-facing PCB");
    }
  } else if (item.category === "switch") {
    /* PUBLIC-EDITION: tags.push(`${capitalize(item.switch_type)}${item.type_inferred ? " (our guess: not stated by the shop)" : ""}`); */
    tags.push(capitalize(item.switch_type));
    tags.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    /* PUBLIC-EDITION:
    tags.push(item.actuation_g ? `${item.actuation_g}g actuation` : "Force not listed");
    tags.push(item.pack_qty ? `${item.pack_qty} pcs/pack` : "Pack size: see shop");
    */
    if (item.actuation_g) tags.push(`${item.actuation_g}g actuation`);
    if (item.pack_qty) tags.push(`${item.pack_qty} pcs/pack`);
    if (item.factory_lubed) tags.push("Factory lubed");
    else if (item.factory_lubed === false) tags.push("Not lubed");
    if (item.long_pole) tags.push("Long-pole");
    if (item.pin_count) tags.push(`${item.pin_count}-pin`);
    if (item.socket_type) tags.unshift(SOCKET_NAMES[item.socket_type]);
  } else if (item.category === "keycap") {
    const cov = keycapCoverageLabel(item);
    if (cov) tags.push(cov);
    if (item.profile && item.profile !== "Unspecified") {
      tags.push(item.profile === "Low-Profile" ? item.profile : `${item.profile} profile`);
    }
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT");
    if (item.material) tags.push(item.material);
    if (item.shine_through) tags.push("Shine-through");
    tags.unshift(item.keycap_stem === "choc" ? "Choc stem" : "MX stem");
  } else if (item.category === "artisan") {
    tags.push(item.keycap_stem === "choc" ? "Choc stem" : "MX stem");
    tags.push("1u Esc accent");
  }
  /* PUBLIC-EDITION: if (item.warehouse === "CN") tags.push("Ships from China"); */
  return tags.filter(Boolean);
}

function buildCompactMeta(item, board = null) {
  const bits = [];
  if (item.category === "board") {
    if (item.form_factor) bits.push(item.form_factor);
    bits.push(item.build_type === "barebone" ? "DIY kit" : "Ready to type");
    bits.push(item.vendor);
  } else if (item.category === "switch") {
    const opt = optionText(item.label);
    bits.push(capitalize(item.switch_type));
    if (item.actuation_g) bits.push(`${item.actuation_g}g`);
    const pack = computeSwitchPacks(board, item);
    if (pack?.packQty) {
      bits.push(pack.packsNeeded > 1 ? `${pack.packQty} pcs/pack (need ${pack.packsNeeded}×)` : `${pack.packQty} pcs/pack`);
    } else if (opt) {
      bits.push(opt);
    }
    bits.push(item.vendor);
    return bits.filter(Boolean).slice(0, 4).join(" · ");
  } else if (item.category === "keycap") {
    if (item.profile && item.profile !== "Unspecified") bits.push(item.profile);
    if ((item.layouts || []).includes("ISO-IT") && appState.layoutMode === "ISO-IT") bits.push("ISO-IT");
    bits.push(item.vendor);
  } else if (item.category === "artisan") {
    bits.push("1u Esc");
    bits.push(item.vendor);
  } else {
    bits.push(item.vendor);
  }
  return bits.filter(Boolean).slice(0, 3).join(" · ");
}

let syncMuteUI = () => {};

function playSwitchDemo(btn, packId, defaultLabel = "Listen") {
  if (!(window.AudioContext || window.webkitAudioContext)) {
    flashButton(btn.querySelector("span") || btn, "No audio", defaultLabel);
    return;
  }
  // If user explicitly clicks Listen while muted, unmute immediately so audio always responds!
  if (sound.muted) {
    sound.muted = false;
    syncMuteUI();
  }
  const labelEl = btn.querySelector("span") || btn;
  sound.playDemoSequence(packId, activeCaseMaterial(), {
    onStart: () => {
      btn.classList.add("is-playing");
      labelEl.textContent = "Playing…";
    },
    onEnd: () => {
      btn.classList.remove("is-playing");
      labelEl.textContent = defaultLabel;
    },
    onError: () => {
      btn.classList.remove("is-playing");
      flashButton(labelEl, "Blocked", defaultLabel);
    },
  });
}

function toggleSelectPart(cat, itemId, variantLabel) {
  const current = appState.selection[cat];
  const isSame = current?.id === itemId && current.variantLabel === variantLabel;
  if (isSame) {
    appState.selection[cat] = null;
    if (cat === "switch") sound.stopDemo();
  } else {
    appState.selection[cat] = { id: itemId, variantLabel };
    dropNotice(cat);
    appState.cardVariant.set(itemId, variantLabel);
    if (cat === "switch") sound.playDemoSequence(activeSoundPack(), activeCaseMaterial());
    else sound.play(activeSoundPack(), "alpha", activeCaseMaterial());
  }
  saveStateLocal();
  renderAll();
}

function renderCatalog() {
  const grid = document.getElementById("catalogGrid");
  const countEl = document.getElementById("resultsCount");
  const loadMoreBtn = document.getElementById("loadMoreBtn");
  const cat = activeCategory();

  const items = getFilteredItems();
  const board = getSelectedItem("board")?.item;
  /* PUBLIC-EDITION: countEl.textContent = [`${items.length} option${items.length === 1 ? "" : "s"}`, stockChecked()].filter(Boolean).join(" · "); */
  countEl.textContent = `${items.length} option${items.length === 1 ? "" : "s"}`;
  renderPickerNote(cat, board);
  grid.classList.toggle("is-switch-list", cat === "switch");

  if (!items.length) {
    renderEmptyState(grid, cat, board);
    loadMoreBtn.hidden = true;
    return;
  }

  const currentSel = appState.selection[cat];
  const visible = items.slice(0, appState.pageLimit);

  if (cat === "switch") {
    grid.innerHTML = visible
      .map(({ item, options }) => {
        const selectedVar = defaultOptionLabel(item, options, board);
        const resolved = resolveOption(item, selectedVar);
        const ytHref = youtubeSoundTestUrl(resolved, selectedVar);
        const isPickedExact = currentSel?.id === item.id && currentSel.variantLabel === selectedVar;
        const needsOptionChoice = !isPickedExact && !appState.cardVariant.has(item.id) && hasMaterialSwitchVariants(item, options);
        // The pack size is already in the line, so only name the option when it is a different switch
        const model = switchModelKey(selectedVar);
        const optDisplay = options.length > 1 && model && resolved.pack_qty && !switchModelKey(item.title).includes(model) ? selectedVar : "";
        return `
          <article class="switch-row ${isPickedExact ? "is-selected" : ""}" data-item-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}">
            <button type="button" class="switch-thumb-btn" data-open-detail="${escHtml(item.id)}" data-ctrl="thumb" aria-label="Details for ${escHtml(item.title)}">
              <img src="${escHtml(thumbUrl(resolved.image, 200))}" data-fallback-src="${escHtml(item.image)}" alt="" loading="lazy" decoding="async"/>
            </button>
            <div class="switch-info">
              <button type="button" class="switch-title-btn" data-open-detail="${escHtml(item.id)}" data-ctrl="title" title="${escHtml(item.title)}">${escHtml(item.title)}</button>
              <div class="switch-sub">${escHtml(buildCompactMeta(resolved, board))}${optDisplay ? ` · ${escHtml(optDisplay)}` : ""}${"" /* PUBLIC-EDITION: resolved.warehouse === "CN" ? " · Ships from China" : "" */}</div>
            </div>
            <div class="switch-actions">
              ${options.length > 1 ? `<button type="button" class="btn-options-pill" data-open-detail="${escHtml(item.id)}" data-ctrl="opts" title="Choose switch option or pack size">${options.length} opts</button>` : ""}
              <a class="btn-yt" href="${escHtml(ytHref)}" target="_blank" rel="noopener noreferrer" aria-label="YouTube sound test for ${escHtml(item.title)}" title="Watch real YouTube sound tests for this switch">
                <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/></svg>
                <span>Sound test ↗</span>
              </a>
              <button type="button" class="${isPickedExact ? "btn-picked" : "btn-pick"}" data-pick-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}" data-needs-sheet="${needsOptionChoice ? "1" : "0"}" aria-pressed="${isPickedExact}">
                ${isPickedExact ? "✓ Chosen" : needsOptionChoice ? "Options…" : "Choose"}
              </button>
            </div>
          </article>`;
      })
      .join("");
  } else {
    grid.innerHTML = visible
      .map(({ item, options }) => {
        const selectedVar = defaultOptionLabel(item, options, board);
        const resolved = resolveOption(item, selectedVar);
        const isPickedExact = currentSel?.id === item.id && currentSel.variantLabel === selectedVar;
        const compatOk = isCompatible(resolved, board);
        const firstColor = cat === "board" ? inferVariantTint(selectedVar) || resolved.palette.case : resolved.palette.alpha;
        const showDots = ["board", "keycap", "artisan", "deskmat", "cable", "wrist_rest"].includes(cat);

        return `
          <article class="part-card ${isPickedExact ? "is-selected" : ""}" data-item-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}">
            <button type="button" class="part-media-btn" data-open-detail="${escHtml(item.id)}" data-ctrl="media" aria-label="View details for ${escHtml(item.title)}">
              <img src="${escHtml(thumbUrl(resolved.image, 520))}" data-fallback-src="${escHtml(item.image)}" alt="" loading="lazy" decoding="async"/>
              ${showDots ? `<div class="palette-dots" aria-hidden="true"><span style="background:${escHtml(firstColor)}"></span><span style="background:${escHtml(resolved.palette.mod)}"></span><span style="background:${escHtml(resolved.palette.accent)}"></span></div>` : ""}
              ${compatOk ? "" : `<span class="compat-warn-badge">Check fit</span>`}${"" /* PUBLIC-EDITION: compatOk && resolved.warehouse === "CN" ? '<span class="compat-warn-badge">Ships from China</span>' : "" */}
            </button>
            <div class="part-body">
              <button type="button" class="part-title-btn" data-open-detail="${escHtml(item.id)}" data-ctrl="title" title="${escHtml(item.title)}">${escHtml(item.title)}</button>
              <div class="part-meta-line">${escHtml(buildCompactMeta(resolved, board))}</div>
              <div class="part-card-footer">
                <button type="button" class="${isPickedExact ? "btn-picked" : "btn-pick"}" data-pick-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}" aria-pressed="${isPickedExact}">
                  ${isPickedExact ? "✓ Chosen" : "Choose"}
                </button>
                ${options.length > 1 ? `<button type="button" class="btn-options-pill" data-open-detail="${escHtml(item.id)}" data-ctrl="opts" title="Choose colour or option">${options.length} opts</button>` : ""}
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  // Bind card events
  const optionsMap = new Map(visible.map((entry) => [entry.item.id, entry]));

  grid.querySelectorAll("[data-open-detail]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const entry = optionsMap.get(btn.dataset.openDetail);
      if (entry) {
        openPartDetail(entry.item, entry.options, {
          itemId: entry.item.id,
          ctrl: btn.dataset.ctrl || "title",
        });
      }
    });
  });

  grid.querySelectorAll("[data-pick-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.pickId;
      if (btn.dataset.needsSheet === "1") {
        const entry = optionsMap.get(id);
        if (entry) {
          openPartDetail(entry.item, entry.options, { itemId: id, ctrl: "pick" });
          return;
        }
      }
      toggleSelectPart(cat, id, btn.dataset.option);
      grid.querySelector(`[data-pick-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    });
  });

  if (items.length > visible.length) {
    loadMoreBtn.hidden = false;
    loadMoreBtn.textContent = `Show more (${items.length - visible.length} more)`;
  } else {
    loadMoreBtn.hidden = true;
  }
}

/** One line of context above the list: is this part even needed, and what do the words mean. */
function renderPickerNote(cat, board) {
  const note = document.getElementById("pickerNote");
  const isIncluded = includedSlots(board).includes(cat);
  note.hidden = !isIncluded;
  if (isIncluded) {
    note.textContent = `Your board already comes with ${SLOT_LABELS[cat].toLowerCase()}, so you can skip this step. Pick here only if you want to swap them.`;
  }
  /* PUBLIC-EDITION: const glossary = document.getElementById("switchGlossary"); if (glossary) glossary.hidden = cat !== "switch"; */
}

function renderEmptyState(grid, cat, board) {
  const name = SLOT_LABELS[cat].toLowerCase();
  const included = includedSlots(board).includes(cat);
  const fitting = (item) => item.category === cat && item.variants.some((v) => isCompatible({ ...item, ...v }, board));
  const nothingFits = appState.strictCompat && board && !appState.catalog.items.some(fitting);
  const hiddenByFit = appState.strictCompat ? getFilteredItems(false).length : 0;
  const hasFilters = countActiveFilters() > (appState.strictCompat ? 0 : 1) || Boolean(appState.searchQuery.trim());

  let message = "No matching parts for these filters.";
  if (nothingFits) {
    document.getElementById("pickerNote").hidden = true; // the message below says the same
    message = cat === "switch"
      ? `None of these shops sell separate switches for this board (it uses ${SOCKET_NAMES[board.socket_type] || "special"} sockets).`
      : `None of these shops sell ${name} that fit this board.`;
    message += included
      ? ` That is fine: your board already comes with ${name}.`
      : " A different board gives you more choice.";
  } else if (hiddenByFit) {
    message = `Nothing here fits your board and layout with these filters, but ${hiddenByFit} other ${hiddenByFit === 1 ? "option does" : "options do"} match.`;
  }

  const next = getNextStepGuidance();
  const buttons = [
    nothingFits && included && next.action !== cat ? ["emptyNextBtn", next.isFinish ? "Review my build" : next.label, "btn-primary-sm"] : null,
    hasFilters && !nothingFits ? ["resetFiltersBtn", "Clear filters", "btn-secondary"] : null,
    hiddenByFit ? ["showAllPartsBtn", "Show parts that may not fit", "btn-secondary"] : null,
  ].filter(Boolean);
  grid.innerHTML = `
    <div class="empty-state">
      <p>${escHtml(message)}</p>
      <div class="empty-actions">
        ${buttons.map(([id, label, cls]) => `<button type="button" class="${cls}" id="${id}">${escHtml(label)}</button>`).join("")}
      </div>
    </div>`;
  document.getElementById("emptyNextBtn")?.addEventListener("click", () => handleGuidedAction(next.action));
  document.getElementById("resetFiltersBtn")?.addEventListener("click", clearCategoryFilters);
  document.getElementById("showAllPartsBtn")?.addEventListener("click", () => {
    appState.strictCompat = false;
    document.getElementById("compatToggle").checked = false;
    updateFilterButtonBadge();
    renderCatalog();
  });
}

function clearCategoryFilters() {
  appState.searchQuery = "";
  appState.vendorFilter = "all";
  appState.pageLimit = PAGE_SIZE;
  Object.keys(appState.filters).forEach((k) => (appState.filters[k] = "all"));
  document.getElementById("searchInput").value = "";
  document.getElementById("vendorSelect").value = "all";
  renderQuickChips();
  renderAdvancedFilters();
  updateFilterButtonBadge();
  renderCatalog();
}

// ---------------------------------------------------------------------------
// Part Detail Sheet Modal
// ---------------------------------------------------------------------------

function openPartDetail(item, options, returnFocusDescriptor = null) {
  const initialVar = defaultOptionLabel(item, options, getSelectedItem("board")?.item);
  detailState = { item, options, variantLabel: initialVar, activeImage: null, returnFocusDescriptor };
  renderPartDetail();
  openModal("partDetailModal");
}

function setDetailImage(rawUrl, fallbackUrl = "") {
  const img = document.getElementById("detailImg");
  img.classList.remove("is-broken");
  img.parentElement.classList.remove("img-failed");
  delete img.dataset.retried;
  delete img.dataset.fallbackUsed;
  img.dataset.fallbackSrc = fallbackUrl || "";

  const nextSrc = thumbUrl(rawUrl, 800);
  if (img.getAttribute("src") === nextSrc && img.complete && img.naturalWidth > 0) {
    img.classList.remove("is-loading");
    return;
  }
  img.classList.add("is-loading");
  img.onload = () => img.classList.remove("is-loading");
  img.onerror = () => img.classList.remove("is-loading");
  img.src = nextSrc;
  if (img.complete && img.naturalWidth > 0) img.classList.remove("is-loading");
}

function collectItemGallery(item, options, resolved) {
  const byUrl = new Map();
  for (const v of options) {
    const u = v.image || "";
    if (!u) continue;
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(v.label);
  }
  const seen = new Set();
  const list = [];
  const push = (u) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    const matched = byUrl.get(u) || [];
    list.push({
      url: u,
      uniqueVariant: matched.length === 1 ? matched[0] : null,
    });
  };
  push(resolved.image);
  push(item.image);
  for (const v of options) push(v.image);
  for (const extra of item.images || []) push(extra);
  return list.slice(0, 8);
}

function renderPartDetail() {
  if (!detailState) return;
  const { item, options, variantLabel } = detailState;
  const resolved = resolveOption(item, variantLabel);
  const cat = item.category;
  const gallery = collectItemGallery(item, options, resolved);
  const activeImg = detailState.activeImage && gallery.some((g) => g.url === detailState.activeImage)
    ? detailState.activeImage
    : resolved.image;
  detailState.activeImage = activeImg;

  setDetailImage(activeImg, item.image || "");

  const galleryEl = document.getElementById("detailGallery");
  if (gallery.length > 1) {
    galleryEl.hidden = false;
    galleryEl.innerHTML = gallery
      .map(
        (photo, idx) => `
          <button type="button" class="detail-thumb-btn ${photo.url === activeImg ? "is-active" : ""}" data-gidx="${idx}" title="${escHtml(photo.uniqueVariant || `Photo ${idx + 1}`)}" aria-label="${escHtml(photo.uniqueVariant ? `Select ${photo.uniqueVariant}` : `Photo ${idx + 1} of ${gallery.length}`)}" aria-pressed="${photo.url === activeImg}">
            <img src="${escHtml(thumbUrl(photo.url, 160))}" alt="" loading="lazy" decoding="async"/>
          </button>`
      )
      .join("");
    galleryEl.querySelectorAll("[data-gidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = gallery[Number(btn.dataset.gidx)];
        if (!chosen) return;
        // If this photo uniquely identifies a purchasable variant, sync the draft option so image & selection never diverge.
        if (chosen.uniqueVariant && chosen.uniqueVariant !== detailState.variantLabel) {
          selectDetailVariant(chosen.uniqueVariant, false);
          return;
        }
        if (chosen.url === detailState.activeImage) return;
        detailState.activeImage = chosen.url;
        setDetailImage(chosen.url, item.image || "");
        for (const el of galleryEl.children) {
          const on = el === btn;
          el.classList.toggle("is-active", on);
          el.setAttribute("aria-pressed", String(on));
        }
      });
    });
  } else {
    galleryEl.hidden = true;
    galleryEl.innerHTML = "";
  }

  document.getElementById("detailVendor").textContent = `${item.vendor} · ${item.country}`;
  document.getElementById("detailShopLink").href = resolved.url;
  document.getElementById("detailTitle").textContent = item.title;

  const specs = buildItemTags(resolved);
  document.getElementById("detailSpecs").innerHTML = specs
    .map((t) => `<span class="tag-pill">${escHtml(t)}</span>`)
    .join("");

  // Variant selector (pills if <= 8 options, select if > 8, read-only pill if single meaningful option)
  const varWrap = document.getElementById("detailVariantsWrap");
  const chipsEl = document.getElementById("detailVariantChips");
  const selectEl = document.getElementById("detailVariantSelect");
  const singleEl = document.getElementById("detailSingleOption");
  const singleLabel = optionText(variantLabel);

  if (options.length > 1) {
    varWrap.hidden = false;
    singleEl.hidden = true;
    if (options.length <= 8) {
      chipsEl.hidden = false;
      selectEl.hidden = true;
      chipsEl.innerHTML = options
        .map(
          (v) =>
            `<button type="button" class="variant-chip ${v.label === variantLabel ? "is-active" : ""}" data-dvar="${escHtml(v.label)}" aria-pressed="${v.label === variantLabel}">${escHtml(v.label)}</button>`
        )
        .join("");
      chipsEl.querySelectorAll("[data-dvar]").forEach((btn) => {
        btn.addEventListener("click", () => selectDetailVariant(btn.dataset.dvar));
      });
    } else {
      chipsEl.hidden = true;
      selectEl.hidden = false;
      selectEl.innerHTML = options
        .map((v) => `<option value="${escHtml(v.label)}" ${v.label === variantLabel ? "selected" : ""}>${escHtml(v.label)}</option>`)
        .join("");
      selectEl.onchange = () => selectDetailVariant(selectEl.value);
    }
  } else if (singleLabel) {
    varWrap.hidden = false;
    chipsEl.hidden = true;
    selectEl.hidden = true;
    singleEl.hidden = false;
    singleEl.textContent = singleLabel;
  } else {
    varWrap.hidden = true;
    singleEl.hidden = true;
  }

  // Sound preview & YouTube link
  const soundRow = document.getElementById("detailSoundRow");
  const hearBtn = document.getElementById("detailHearBtn");
  const ytLink = document.getElementById("detailYtLink");
  const soundNote = document.getElementById("detailSoundNote");

  if (cat === "switch" || cat === "board") {
    soundRow.hidden = false;
    ytLink.hidden = false;
    ytLink.href = youtubeSoundTestUrl(resolved, variantLabel);
    if (cat === "switch") {
      const packId = resolvePackId(resolved.sound_pack || resolved.sound_profile);
      hearBtn.hidden = false;
      hearBtn.disabled = false;
      hearBtn.classList.remove("is-playing");
      const hearLabel = hearBtn.querySelector("span");
      if (hearLabel) hearLabel.textContent = "Quick sample";
      hearBtn.onclick = () => playSwitchDemo(hearBtn, packId, "Quick sample");
      /* PUBLIC-EDITION:
      soundNote.hidden = false;
      const packInfo = computeSwitchPacks(getSelectedItem("board")?.item, resolved);
      const qtyHint = packInfo?.packsNeeded > 1
        ? ` Needs ${packInfo.packsNeeded} × ${packInfo.packQty}-pc packs for your ${getSelectedItem("board")?.item?.form_factor} board.`
        : "";
      soundNote.textContent = `Open YouTube to hear this exact switch. Quick sample plays a general ${SOUND_PACK_META[packId]?.short || packId} reference.${qtyHint}${IS_IOS ? " " + IOS_SOUND_HINT : ""}`;
      */
      soundNote.hidden = !IS_IOS;
      soundNote.textContent = IS_IOS ? IOS_SOUND_HINT : "";
    } else {
      hearBtn.hidden = true;
      soundNote.hidden = true;
    }
  } else {
    soundRow.hidden = true;
    soundNote.hidden = true;
  }

  // Always show the exact option being committed right above the CTA so gallery browsing can never mislead
  const summaryEl = document.getElementById("detailSelectedSummary");
  if (singleLabel) {
    summaryEl.hidden = false;
    summaryEl.textContent = `Selected option: ${singleLabel}`;
  } else {
    summaryEl.hidden = true;
  }

  // Choose / Update / Remove CTA (commits explicitly; browsing options stays a draft until clicked)
  const sel = appState.selection[cat];
  const isChosenSame = sel?.id === item.id && sel.variantLabel === variantLabel;
  const isChosenOther = sel?.id === item.id && sel.variantLabel !== variantLabel;
  const chooseBtn = document.getElementById("detailChooseBtn");
  chooseBtn.textContent = isChosenSame
    ? "✓ Chosen · Remove from build"
    : isChosenOther
      ? "Update to this option"
      : "Choose this part";
  chooseBtn.classList.toggle("is-chosen", isChosenSame);
  chooseBtn.onclick = () => {
    const itemId = item.id;
    // Close first so sheet-owned audio stops cleanly before starting committed selection feedback (L1).
    closeModal("partDetailModal", true);
    toggleSelectPart(cat, itemId, variantLabel);
    document.querySelector(`#catalogGrid [data-pick-id="${CSS.escape(itemId)}"]`)?.focus({ preventScroll: true });
  };
}

function selectDetailVariant(newLabel, focusChip = true) {
  if (!detailState) return;
  sound.stopDemo();
  detailState.variantLabel = newLabel;
  detailState.activeImage = null;
  const { item } = detailState;
  appState.cardVariant.set(item.id, newLabel);
  renderPartDetail();
  if (focusChip) {
    document.querySelector(`#detailVariantChips [data-dvar="${CSS.escape(newLabel)}"]`)?.focus({ preventScroll: true });
  }
}

function renderAll() {
  renderStage();
  renderStepTabs();
  renderQuickChips();
  renderAdvancedFilters();
  updateFilterButtonBadge();
  renderCatalog();
}

function reconcileVariantsForLayout() {
  for (const slot of ["board", "keycap"]) {
    const sel = appState.selection[slot];
    const item = sel && appState.itemsById.get(sel.id);
    if (!item) continue;
    const current = (item.variants || []).find((v) => v.label === sel.variantLabel);
    if (variantLayouts(item, current).includes(appState.layoutMode)) continue;
    const better = pickVariantLabel(item, appState.layoutMode, "");
    const betterObj = (item.variants || []).find((v) => v.label === better);
    if (betterObj && variantLayouts(item, betterObj).includes(appState.layoutMode) && better !== sel.variantLabel) {
      appState.selection[slot] = { id: sel.id, variantLabel: better };
      appState.cardVariant.set(sel.id, better);
    }
  }
}

// ---------------------------------------------------------------------------
// Inspire Me
// ---------------------------------------------------------------------------

function applySurpriseBuild() {
  if (!appState.catalog) return;
  if (SLOT_IDS.some((slot) => appState.selection[slot])) {
    const ok = window.confirm("Inspire Me will replace your current picks with a surprise build. Continue?");
    if (!ok) return;
  }
  const items = appState.catalog.items;
  const layout = appState.layoutMode;
  const pickRand = (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

  // Flatten a category to purchasable options that ship from the EU (or the shop's own country).
  const optionsOf = (cat) =>
    items
      .filter((x) => x.category === cat)
      .flatMap((x) => x.variants.map((v) => ({ item: x, variantLabel: v.label, resolved: resolveOption(x, v.label) })))
      .filter((p) => p.resolved.warehouse !== "CN");
  const isCute = (p) =>
    p.item.vendor_id === "yunzii" || (p.item.themes || []).some((t) => ["cat", "bear", "cute", "pastel", "botanical"].includes(t));

  // Half the time a kit to build together, half the time a cute ready-made board. Choose a product first, then
  // an option, so a board sold in 20 colours is not 20 times as likely.
  const boards = optionsOf("board").filter(
    (p) => p.item.form_factor !== "Alice / Split" && p.resolved.layouts.includes(layout) && p.resolved.socket_type === "mx"
  );
  const kits = boards.filter((p) => p.resolved.included_parts.length === 0);
  const readyMade = boards.filter((p) => p.resolved.included_parts.length === 2);
  const cuteReady = readyMade.filter(isCute);
  const pickProduct = (pairs) => {
    const id = pickRand([...new Set(pairs.map((p) => p.item.id))]);
    return pickRand(pairs.filter((p) => p.item.id === id));
  };
  const pools = [kits, cuteReady.length ? cuteReady : readyMade].filter((pool) => pool.length);
  const chosenBoard = pickProduct(pickRand(pools) || boards);
  if (!chosenBoard) return;
  const included = chosenBoard.resolved.included_parts;

  const pickCompatibleOption = (cat, preferCute = false) => {
    const all = optionsOf(cat).filter((p) => isCompatible(p.resolved, chosenBoard.resolved));
    const cute = preferCute ? all.filter(isCute) : [];
    return pickProduct(cute.length ? cute : all);
  };
  const pickSwitches = () => {
    const needed = neededSwitchCount(chosenBoard.resolved);
    const all = optionsOf("switch").filter((p) => isCompatible(p.resolved, chosenBoard.resolved));
    const onePack = all.filter((p) => isOnePackFit(p.resolved.pack_qty, needed));
    return pickProduct(onePack.length ? onePack : all);
  };

  const chosen = {
    board: chosenBoard,
    switch: included.includes("switch") ? null : pickSwitches(),
    keycap: included.includes("keycap") ? null : pickCompatibleOption("keycap", true),
    artisan: pickCompatibleOption("artisan", true),
    deskmat: pickCompatibleOption("deskmat", true),
    cable: pickCompatibleOption("cable"),
    wrist_rest: null,
    stabilizer: null,
  };

  appState.unavailableNotices = [];
  for (const slot of SLOT_IDS) {
    const c = chosen[slot];
    appState.selection[slot] = c ? { id: c.item.id, variantLabel: c.variantLabel } : null;
  }
  saveStateLocal();
  renderAll();
  sound.playDemoSequence(activeSoundPack(), activeCaseMaterial());
}

// ---------------------------------------------------------------------------
// Modals & Finish Summary
// ---------------------------------------------------------------------------

const modalReturnFocus = new Map();

function openModal(id, returnTarget = null) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modalReturnFocus.set(id, returnTarget || document.activeElement);
  modal.hidden = false;
  document.body.classList.add("modal-open");
  const card = modal.querySelector(".modal-card");
  if (card) card.scrollTop = 0;
  for (const el of document.querySelectorAll("body > header, body > main, body > aside, #mobileMiniStage")) el.inert = true;
  modal.querySelector("h2[tabindex], button")?.focus({ preventScroll: true });
}

function closeModal(id, skipReturnFocus = false) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
  if (id === "welcomeModal") {
    try {
      sessionStorage.setItem(WELCOME_SEEN_KEY, "1");
    } catch {
      // ignore
    }
  }
  let detailReturnDesc = null;
  if (id === "partDetailModal") {
    // Always stop sheet-owned audio so delayed decode/resume can never play after dismissal (L1).
    sound.stopDemo();
    const closedItem = detailState?.item;
    detailReturnDesc = detailState?.returnFocusDescriptor || null;
    detailState = null;
    // Sync catalog row to any variant the user previewed in the detail sheet
    if (closedItem && closedItem.category === activeCategory()) renderCatalog();
  }
  if (!document.querySelector(".modal-backdrop:not([hidden])")) {
    document.body.classList.remove("modal-open");
    for (const el of document.querySelectorAll("body > header, body > main, body > aside, #mobileMiniStage")) el.inert = false;
  }
  const back = modalReturnFocus.get(id);
  modalReturnFocus.delete(id);
  if (skipReturnFocus) return;
  let target = back && back !== document.body && back.isConnected ? back : null;
  if (!target && detailReturnDesc?.itemId) {
    const escId = CSS.escape(detailReturnDesc.itemId);
    const ctrl = detailReturnDesc.ctrl;
    target =
      (ctrl === "pick" && document.querySelector(`#catalogGrid [data-pick-id="${escId}"]`)) ||
      (ctrl && document.querySelector(`#catalogGrid [data-open-detail="${escId}"][data-ctrl="${CSS.escape(ctrl)}"]`)) ||
      document.querySelector(`#catalogGrid [data-open-detail="${escId}"]`) ||
      document.querySelector(`#catalogGrid [data-pick-id="${escId}"]`);
  }
  (target || document.querySelector("[data-stage-mode].is-active"))?.focus({ preventScroll: true });
}

function refreshFinishModalContent() {
  const listEl = document.getElementById("finishPartsList");
  const noteInput = document.getElementById("personalNoteInput");
  const msgPreview = document.getElementById("whatsappPreviewText");
  const waBtn = document.getElementById("sendWhatsAppBtn");
  const lengthNote = document.getElementById("waLengthNote");
  const titleEl = document.getElementById("finishModalTitle");
  const leadEl = document.getElementById("finishModalLead");

  const ev = evaluateBuild();
  const { pickedSlots, included, corePicked, missingCore, hardIssues, advisories, status } = ev;
  if (!pickedSlots.length) {
    closeModal("finishModal");
    return;
  }

  if (status === "mismatch") {
    titleEl.textContent = "Check compatibility before sending";
    leadEl.textContent = "One or more picks do not match your selected layout or board yet — review the warning below, or send the list anyway.";
  } else if (status === "incomplete") {
    const missingNames = missingCore.map((s) => SLOT_LABELS[s].toLowerCase()).join(" and ");
    titleEl.textContent = `Partial build (${corePicked} of 3 core parts)`;
    leadEl.textContent = `Still missing ${missingNames}. You can finish picking or share this partial list as-is.`;
  } else {
    titleEl.textContent = "Your build is ready";
    leadEl.textContent = "Check your picks, add a note if you want, and send the list on WhatsApp.";
  }
  /* PUBLIC-EDITION: if (appState.stockDateText) leadEl.textContent += ` Stock was last checked on ${appState.stockDateText}.`; */

  const board = getSelectedItem("board")?.item || null;
  listEl.innerHTML = pickedSlots
    .map((slot) => {
      const sel = getSelectedItem(slot);
      const showVariant = optionText(sel.variantLabel);
      let packExtra = "";
      if (slot === "switch") {
        const pack = computeSwitchPacks(board, sel.item);
        if (pack?.packsNeeded > 1) packExtra = ` · Order ${pack.packsNeeded}× ${pack.packQty}-pc packs`;
        else if (pack?.packQty) packExtra = ` · ${pack.packQty}-pc pack`;
      }
      return `
        <div class="summary-row">
          <img src="${escHtml(thumbUrl(sel.item.image, 120))}" alt="" class="summary-thumb" decoding="async"/>
          <div class="summary-info">
            <span class="summary-slot">${SLOT_LABELS[slot]}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${showVariant ? `${escHtml(sel.variantLabel)} · ` : ""}${escHtml(sel.item.vendor)} (${escHtml(sel.item.country)})${escHtml(packExtra)}</small>
          </div>
          <div class="summary-row-actions">
            <a href="${escHtml(sel.item.url)}" target="_blank" rel="noopener noreferrer" class="link-subtle" aria-label="Shop for ${escHtml(sel.item.title)}">Shop ↗</a>
            <button type="button" class="build-pick-remove" data-summary-remove="${slot}" aria-label="Remove ${SLOT_LABELS[slot]}" title="Remove ${SLOT_LABELS[slot]}">×</button>
          </div>
        </div>`;
    })
    .join("") + included
    .map(
      (slot) => `
        <div class="summary-row is-included">
          <span class="build-pick-check" aria-hidden="true">✓</span>
          <div class="summary-info">
            <span class="summary-slot">${SLOT_LABELS[slot]}</span>
            <strong>Included with your board</strong>
          </div>
        </div>`
    )
    .join("");

  listEl.querySelectorAll("[data-summary-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      clearSlot(btn.dataset.summaryRemove);
      refreshFinishModalContent();
    });
  });

  const hasExtras = EXTRA_SLOTS.some((s) => Boolean(appState.selection[s]));
  document.getElementById("finishExtrasHint").hidden = hasExtras;

  const warnings = [...hardIssues, ...advisories];
  const warningBox = document.getElementById("finishWarnings");
  warningBox.hidden = !warnings.length;
  warningBox.classList.toggle("is-error", hardIssues.length > 0);
  warningBox.textContent = warnings.join(" ");

  document.getElementById("manualCopy").hidden = true;
  appState.customNote = cleanNote(noteInput.value);
  saveStateLocal();
  const payload = buildWhatsAppPayload();
  msgPreview.textContent = payload.text;
  if (payload.mode === "full") waBtn.removeAttribute("aria-describedby");
  else waBtn.setAttribute("aria-describedby", "waLengthNote");
  if (payload.tooLong) {
    const phone = (appState.config.whatsappPhone || "").replace(/[^0-9]/g, "");
    waBtn.href = phone ? `https://wa.me/${phone}` : "https://wa.me/";
    const waSpan = waBtn.querySelector("span");
    if (waSpan) waSpan.textContent = "Open WhatsApp (paste copied text)";
    lengthNote.hidden = false;
    lengthNote.textContent =
      "This build is too long for a pre-filled WhatsApp link. Tap “Copy text” below, then open WhatsApp and paste it.";
  } else if (payload.mode !== "full") {
    waBtn.href = buildWhatsAppUrl(payload.text);
    const waSpan = waBtn.querySelector("span");
    if (waSpan) waSpan.textContent = "Send on WhatsApp";
    lengthNote.hidden = false;
    lengthNote.textContent = "Shortened a little so the WhatsApp link keeps working. “Copy text” has the full details.";
  } else {
    waBtn.href = buildWhatsAppUrl(payload.text);
    const waSpan = waBtn.querySelector("span");
    if (waSpan) waSpan.textContent = "Send on WhatsApp";
    lengthNote.hidden = true;
  }
}

function openFinishModal() {
  const noteInput = document.getElementById("personalNoteInput");
  noteInput.maxLength = NOTE_MAX_CHARS;
  noteInput.value = appState.customNote;
  noteInput.oninput = refreshFinishModalContent;
  refreshFinishModalContent();
  if (SLOT_IDS.some((s) => appState.selection[s])) openModal("finishModal");
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back
  }
  const ta = document.getElementById("manualCopy");
  const back = document.activeElement;
  ta.value = text;
  ta.hidden = false;
  ta.focus({ preventScroll: true });
  try {
    ta.select();
    ta.setSelectionRange(0, text.length);
    if (document.execCommand("copy")) {
      ta.hidden = true;
      back.focus({ preventScroll: true });
      return true;
    }
  } catch {
    // manual copy
  }
  ta.scrollIntoView({ block: "center" });
  return false;
}

function flashButton(btn, text, resetText) {
  btn.textContent = text;
  clearTimeout(btn._flashTimer);
  btn._flashTimer = setTimeout(() => (btn.textContent = resetText), 2000);
}

function installImageFallback() {
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.retried !== "1" && img.src.includes("width=")) {
        img.dataset.retried = "1";
        try {
          const u = new URL(img.src);
          u.searchParams.delete("width");
          img.src = u.href;
        } catch {
          img.src = img.src.replace(/([?&])width=\d+&?/, "$1").replace(/[?&]$/, "");
        }
        return;
      }
      if (img.dataset.fallbackSrc && img.dataset.fallbackUsed !== "1" && img.dataset.fallbackSrc !== img.src) {
        img.dataset.fallbackUsed = "1";
        img.src = img.dataset.fallbackSrc;
        return;
      }
      img.classList.add("is-broken");
      img.closest(".part-media-btn, .mood-thumb, .detail-media, .switch-thumb-btn")?.classList.add("img-failed");
    },
    true
  );
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function showFatalError(message) {
  const grid = document.getElementById("catalogGrid");
  document.querySelector(".stage-column").hidden = true;
  document.querySelector(".toolbar-card").hidden = true;
  document.querySelector(".picker-top").hidden = true;
  document.getElementById("mobileBuildBar").hidden = true;
  document.querySelectorAll(".header-actions button").forEach((btn) => { btn.disabled = true; });
  if (grid) grid.innerHTML = `<div class="empty-state" role="alert"><p>${escHtml(message)}</p><a href="">Reload workshop</a></div>`;
}

async function init() {
  installImageFallback();

  try {
    const cfgResp = await fetch("./config.json");
    if (cfgResp.ok) appState.config = { ...DEFAULT_CONFIG, ...(await cfgResp.json()) };
  } catch {
    // default config
  }

  appState.layoutMode = LAYOUTS.includes(appState.config.defaultLayout) ? appState.config.defaultLayout : "ANSI";

  document.title = appState.config.appTitle;
  document.getElementById("headerTitle").textContent = appState.config.appTitle;
  document.getElementById("headerSubtitle").textContent = appState.config.subtitle;
  document.getElementById("welcomeTitle").textContent = appState.config.recipientName
    ? `${appState.config.welcomeTitle} (${appState.config.recipientName})`
    : appState.config.welcomeTitle;
  document.getElementById("welcomeMessage").textContent = appState.config.welcomeMessage;

  try {
    const catResp = await fetch("./data/catalog.json");
    if (!catResp.ok) throw new Error(`HTTP ${catResp.status}`);
    const catalog = await catResp.json();
    if (catalog.prices_hidden !== true || !Array.isArray(catalog.items) || !catalog.items.length) {
      throw new Error("Missing gift catalog");
    }
    appState.catalog = catalog;
  } catch {
    showFatalError("Could not load the parts catalog. Check your connection and reload the page.");
    return;
  }

  /* PUBLIC-EDITION: uncomment stock check date & beginner switch glossary for public launch
  const checked = new Date(appState.catalog.stock_checked_at);
  if (!Number.isNaN(checked.getTime())) {
    appState.stockDateText = checked.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  const glossaryList = document.getElementById("switchGlossaryList");
  if (glossaryList) {
    glossaryList.innerHTML = SWITCH_GLOSSARY.map(
      ([term, meaning]) => `<dt>${escHtml(term)}</dt><dd>${escHtml(meaning)}</dd>`
    ).join("");
  }
  const iosHint = document.getElementById("iosSoundHint");
  if (iosHint) {
    iosHint.textContent = IOS_SOUND_HINT;
    iosHint.hidden = !IS_IOS;
  }
  */

  appState.itemsById.clear();
  for (const it of appState.catalog.items) appState.itemsById.set(it.id, it);

  const vendorSelect = document.getElementById("vendorSelect");
  vendorSelect.innerHTML =
    `<option value="all">All ${appState.catalog.vendor_count} EU Shops</option>` +
    appState.catalog.vendors.map((v) => `<option value="${escHtml(v)}">${escHtml(v)}</option>`).join("");

  preview = new KeyboardPreview(document.getElementById("keyboardCanvasWrap"), playKey);

  const restored = loadStateFromHashOrLocal();
  reconcileVariantsForLayout();
  if (!restored) {
    let seenWelcome = null;
    try {
      seenWelcome = sessionStorage.getItem(WELCOME_SEEN_KEY);
    } catch {
      seenWelcome = null;
    }
    if (!seenWelcome) openModal("welcomeModal");
  }

  // Header overflow menu (⋯)
  const menuBtn = document.getElementById("headerMenuBtn");
  const menu = document.getElementById("headerMenu");
  const closeHeaderMenu = () => {
    menu.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  };
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = menu.hidden;
    menu.hidden = !opening;
    menuBtn.setAttribute("aria-expanded", String(opening));
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !e.target.closest(".menu-wrap")) closeHeaderMenu();
  });

  // Layout switcher
  const syncLayoutButtons = () =>
    document.querySelectorAll("[data-layout-mode]").forEach((b) => {
      const on = b.dataset.layoutMode === appState.layoutMode;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  syncLayoutButtons();
  document.querySelectorAll("[data-layout-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (appState.layoutMode === btn.dataset.layoutMode) return;
      appState.layoutMode = btn.dataset.layoutMode;
      syncLayoutButtons();
      reconcileVariantsForLayout();
      appState.pageLimit = PAGE_SIZE;
      saveStateLocal();
      renderAll();
    });
  });

  // Stage mode switcher
  const syncStageButtons = () =>
    document.querySelectorAll("[data-stage-mode]").forEach((b) => {
      const on = b.dataset.stageMode === appState.stageMode;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  syncStageButtons();
  document.querySelectorAll("[data-stage-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.stageMode = btn.dataset.stageMode;
      syncStageButtons();
      renderStage();
    });
  });

  // Sound mute toggle (uses toggleAttribute on inline SVG icons for full cross-browser support)
  const muteBtn = document.getElementById("muteSoundBtn");
  syncMuteUI = () => {
    muteBtn.classList.toggle("is-muted", sound.muted);
    muteBtn.setAttribute("aria-pressed", String(!sound.muted));
    muteBtn.querySelector(".icon-sound-on")?.toggleAttribute("hidden", sound.muted);
    muteBtn.querySelector(".icon-sound-off")?.toggleAttribute("hidden", !sound.muted);
  };
  if (!(window.AudioContext || window.webkitAudioContext)) {
    sound.muted = true;
    muteBtn.disabled = true;
  }
  syncMuteUI();
  muteBtn.addEventListener("click", () => {
    sound.muted = !sound.muted;
    if (!sound.muted) sound.prepare(activeSoundPack());
    syncMuteUI();
  });

  // Expandable typing bar
  const typingBtn = document.getElementById("toggleTypingBtn");
  const typingBar = document.getElementById("typingBar");
  const typingInput = document.getElementById("typingTestInput");
  typingBtn.addEventListener("click", () => {
    const opening = typingBar.hidden;
    typingBar.hidden = !opening;
    typingBtn.setAttribute("aria-expanded", String(opening));
    if (opening) {
      sound.prepare(activeSoundPack());
      typingInput.focus();
    }
  });

  // Full first-run reset
  const resetEverything = () => {
    closeHeaderMenu();
    const ok = window.confirm("Reset everything and start over like the first visit?");
    if (!ok) return;

    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(PREVIOUS_BUILD_KEY);
      localStorage.removeItem("dream_keeb_christmas_v1");
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem(WELCOME_SEEN_KEY);
      sessionStorage.removeItem("keeb_welcome_seen");
    } catch {
      // ignore
    }
    if (window.location.hash) {
      try {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }

    sound.stopDemo();
    if (window.AudioContext || window.webkitAudioContext) {
      sound.muted = false;
      syncMuteUI();
    }

    latest3dBuild = null;
    failed3d = false;
    if (!loading3d) {
      preview3d?.dispose();
      preview3d = null;
    }

    appState.activeStep = "board";
    appState.activeExtraTab = "artisan";
    appState.stageMode = "keyboard";
    appState.layoutMode = LAYOUTS.includes(appState.config.defaultLayout) ? appState.config.defaultLayout : "ANSI";
    appState.strictCompat = true;
    appState.searchQuery = "";
    appState.vendorFilter = "all";
    Object.keys(appState.filters).forEach((k) => (appState.filters[k] = "all"));
    appState.pageLimit = PAGE_SIZE;
    for (const slot of SLOT_IDS) appState.selection[slot] = null;
    appState.customNote = "";
    appState.cardVariant.clear();
    endImport();
    appState.unavailableNotices = [];

    const kbWrap = document.getElementById("keyboardCanvasWrap");
    kbWrap.classList.remove("is-zoomed");
    kbWrap.scrollLeft = 0;
    const zoomBtn = document.getElementById("zoomKeysBtn");
    zoomBtn.setAttribute("aria-pressed", "false");
    zoomBtn.textContent = "Zoom keys";

    typingBar.hidden = true;
    typingBtn.setAttribute("aria-expanded", "false");
    typingInput.value = "";

    const filtersDrawer = document.getElementById("filtersDrawer");
    filtersDrawer.hidden = true;
    document.getElementById("toggleFiltersBtn").setAttribute("aria-expanded", "false");

    const searchEl = document.getElementById("searchInput");
    searchEl.value = "";
    searchEl.placeholder = SEARCH_PLACEHOLDERS.board;
    vendorSelect.value = "all";
    document.getElementById("compatToggle").checked = true;
    document.getElementById("personalNoteInput").value = "";
    const manualCopyEl = document.getElementById("manualCopy");
    manualCopyEl.value = "";
    manualCopyEl.hidden = true;
    document.getElementById("whatsappPreviewText").textContent = "";
    document.getElementById("sendWhatsAppBtn").href = "https://wa.me/";
    document.getElementById("finishPartsList").innerHTML = "";

    for (const mid of ["finishModal", "partDetailModal"]) {
      const m = document.getElementById(mid);
      if (m && !m.hidden) closeModal(mid);
    }

    syncLayoutButtons();
    syncStageButtons();
    renderAll();
    window.scrollTo(0, 0);
    openModal("welcomeModal");
  };

  // 3D fallback & retry
  document.getElementById("kb3dFallbackBtn").addEventListener("click", () => {
    const button = document.querySelector('[data-stage-mode="keyboard"]');
    button.click();
    button.focus();
  });
  document.getElementById("kb3dRetryBtn").addEventListener("click", () => {
    preview3d?.dispose();
    preview3d = null;
    failed3d = false;
    document.querySelector('[data-stage-mode="3d"]').focus();
    renderStage();
  });
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    latest3dBuild = null;
    preview3d?.dispose();
    preview3d = null;
  });

  // Mobile zoom keys
  document.getElementById("zoomKeysBtn").addEventListener("click", (e) => {
    const wrap = document.getElementById("keyboardCanvasWrap");
    const zoomed = wrap.classList.toggle("is-zoomed");
    e.currentTarget.setAttribute("aria-pressed", String(zoomed));
    e.currentTarget.textContent = zoomed ? "Fit keys" : "Zoom keys";
  });

  // Mobile sticky mini-preview sentinel observer + dynamic scroll padding (L4)
  const sentinel = document.getElementById("stageEndSentinel");
  const miniStage = document.getElementById("mobileMiniStage");
  if ("IntersectionObserver" in window && sentinel && miniStage) {
    const syncMiniPadding = () => {
      const h = !miniStage.hidden ? Math.ceil(miniStage.getBoundingClientRect().height) + 12 : 16;
      document.documentElement.style.setProperty("--mini-stage-h", `${h}px`);
    };
    const updateMiniVisibility = (entry) => {
      const isSmall = window.matchMedia("(max-width: 1023px)").matches;
      const top = entry?.boundingClientRect?.top ?? sentinel.getBoundingClientRect().top;
      miniStage.hidden = !isSmall || top > 16;
      syncMiniPadding();
    };
    const observer = new IntersectionObserver(
      (entries) => updateMiniVisibility(entries[0]),
      { rootMargin: "-16px 0px 0px 0px", threshold: 0 }
    );
    observer.observe(sentinel);
    window.addEventListener("resize", () => updateMiniVisibility());
  }
  document.getElementById("miniStageExpandBtn").addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Shared-build protection banner buttons (M3)
  window.addEventListener("hashchange", () => {
    if (!window.location.hash.startsWith("#build=")) return;
    if (loadStateFromHashOrLocal()) {
      syncLayoutButtons();
      reconcileVariantsForLayout();
      renderAll();
    }
  });
  document.getElementById("restoreSavedBuildBtn")?.addEventListener("click", () => {
    if (!appState.importedBuildBackup) return;
    const backup = appState.importedBuildBackup;
    endImport();
    applyRestoredState(backup);
    syncLayoutButtons();
    reconcileVariantsForLayout();
    saveStateLocal();
    renderAll();
  });
  document.getElementById("adoptSharedBuildBtn")?.addEventListener("click", () => {
    endImport();
    saveStateLocal();
    renderImportedBanner();
  });

  // Require explicit confirmation before sending on WhatsApp when hard incompatibilities exist (M4)
  document.getElementById("sendWhatsAppBtn").addEventListener("click", (e) => {
    const ev = evaluateBuild();
    if (ev.hardIssues.length > 0) {
      const ok = window.confirm("Your build has a compatibility mismatch (" + ev.hardIssues[0] + "). Send this list on WhatsApp anyway?");
      if (!ok) e.preventDefault();
    }
  });

  // Prepare audio on pointerdown
  document.querySelector(".keyboard-stage-body").addEventListener("pointerdown", (event) => {
    if (event.target.closest(".kb-key, .kb3d-canvas")) sound.prepare(activeSoundPack());
  });

  // Interactive typing test input
  typingInput.addEventListener("focus", () => sound.prepare(activeSoundPack()));
  const italianCodes = { "è": "BracketLeft", "ì": "Equal", "ò": "Semicolon", "à": "Quote", "ù": "Backslash" };
  let physicalInput = false;
  typingInput.addEventListener("keydown", (e) => {
    physicalInput = Boolean(e.code && e.key !== "Unidentified");
    if (e.repeat || e.isComposing || (e.ctrlKey && !e.getModifierState("AltGraph")) || e.metaKey) return;
    if (!e.code || e.key === "Unidentified" || e.key === "Tab") return;
    typeKey(e.code);
  });
  typingInput.addEventListener("keyup", () => { physicalInput = false; });
  typingInput.addEventListener("blur", () => { physicalInput = false; });
  typingInput.addEventListener("input", (e) => {
    if (e.isComposing || e.inputType !== "insertText" || !e.data || physicalInput) return;
    const code = e.data === " " ? "Space"
      : /^[a-z]$/i.test(e.data) ? `Key${e.data.toUpperCase()}`
      : /^[0-9]$/.test(e.data) ? `Digit${e.data}`
      : appState.layoutMode === "ISO-IT" ? italianCodes[e.data.toLowerCase()] : "";
    typeKey(code);
  });

  // Search, Filters drawer, vendor, compatibility
  const searchInput = document.getElementById("searchInput");
  searchInput.value = "";
  document.getElementById("compatToggle").checked = appState.strictCompat;

  searchInput.addEventListener("input", (e) => {
    appState.searchQuery = e.target.value;
    appState.pageLimit = PAGE_SIZE;
    renderCatalog();
  });

  const filtersBtn = document.getElementById("toggleFiltersBtn");
  const filtersDrawer = document.getElementById("filtersDrawer");
  filtersBtn.addEventListener("click", () => {
    const opening = filtersDrawer.hidden;
    filtersDrawer.hidden = !opening;
    filtersBtn.setAttribute("aria-expanded", String(opening));
  });

  vendorSelect.addEventListener("change", (e) => {
    appState.vendorFilter = e.target.value;
    appState.pageLimit = PAGE_SIZE;
    updateFilterButtonBadge();
    renderCatalog();
  });

  document.getElementById("compatToggle").addEventListener("change", (e) => {
    appState.strictCompat = e.target.checked;
    appState.pageLimit = PAGE_SIZE;
    updateFilterButtonBadge();
    renderCatalog();
  });

  document.getElementById("clearFiltersBtn").addEventListener("click", clearCategoryFilters);

  // Load more
  document.getElementById("loadMoreBtn").addEventListener("click", () => {
    const firstNew = appState.pageLimit;
    appState.pageLimit += PAGE_SIZE;
    renderCatalog();
    const card = document.getElementById("catalogGrid").children[firstNew];
    if (card) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "start" });
    }
  });

  // Guided build summary buttons (desktop + mobile)
  document.getElementById("desktopPrimaryActionBtn").addEventListener("click", (e) => {
    handleGuidedAction(e.currentTarget.dataset.nextAction);
  });
  document.getElementById("desktopOpenSummaryBtn").addEventListener("click", openFinishModal);
  document.getElementById("mobilePrimaryActionBtn").addEventListener("click", (e) => {
    handleGuidedAction(e.currentTarget.dataset.nextAction);
  });
  document.getElementById("mobileBuildSummaryBtn").addEventListener("click", openFinishModal);

  // Header actions
  document.getElementById("inspireBtn").addEventListener("click", applySurpriseBuild);
  document.getElementById("openGiftNoteBtn").addEventListener("click", () => {
    closeHeaderMenu();
    openModal("welcomeModal", menuBtn);
  });
  document.getElementById("resetAllBtn").addEventListener("click", resetEverything);

  // Modals
  document.getElementById("startBuildingBtn").addEventListener("click", () => closeModal("welcomeModal"));
  document.getElementById("closeDetailModalBtn").addEventListener("click", () => closeModal("partDetailModal"));
  document.getElementById("closeFinishModalBtn").addEventListener("click", () => closeModal("finishModal"));
  document.getElementById("finishAddExtrasBtn").addEventListener("click", () => {
    closeModal("finishModal");
    changeCategory("artisan", true);
  });

  document.getElementById("copyMessageBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyMessageBtn");
    const ok = await copyToClipboard(buildWhatsAppMessage("full"));
    flashButton(btn, ok ? "Copied!" : "Select & copy above", "Copy text");
  });

  document.getElementById("copyLinkBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyLinkBtn");
    const ok = await copyToClipboard(encodeShareUrl());
    flashButton(btn, ok ? "Link copied!" : "Copy link above", "Copy build link");
  });

  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      closeHeaderMenu();
      menuBtn.focus();
      return;
    }
    const open = Array.from(document.querySelectorAll(".modal-backdrop:not([hidden])"));
    if (!open.length) return;
    const top = open[open.length - 1];
    if (e.key === "Escape") {
      e.preventDefault();
      closeModal(top.id);
      return;
    }
    if (e.key === "Tab") {
      const focusables = Array.from(top.querySelectorAll("button:not([disabled]), a[href], textarea, input, select, [tabindex='0']")).filter(
        (el) => !el.hidden && el.offsetParent !== null
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !focusables.includes(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  renderAll();
}

init().catch((err) => {
  console.error(err);
  showFatalError("Something went wrong while starting the workshop. Please reload the page.");
});
