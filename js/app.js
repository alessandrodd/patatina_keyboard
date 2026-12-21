import { KeyboardPreview } from "./keyboard-preview.js";
import { SOUND_PACK_META, SwitchSoundEngine, resolvePackId } from "./sound-engine.js";

const STORAGE_KEY = "dream_keeb_christmas_v2";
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
  whatsappFooter: "Non vedo l'ora di montarla insieme! ❤️\nLa tua Micetta",
};

const SOUND_DESCRIPTIONS = {
  creamy: "Creamy & marbly",
  thocky: "Deep & thocky",
  clacky: "Bright & clacky",
  tactile: "Crisp tactile bump",
  silent: "Whisper quiet",
  clicky: "Classic clicky",
};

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
};

const sound = new SwitchSoundEngine();
let preview = null;
let preview3d = null;
let loading3d = false;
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
  show3DPanel("fallback");
}

async function update3D(build) {
  latest3dBuild = build;
  if (!build) {
    preview3d?.setActive(false);
    return;
  }
  if (loading3d) return;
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

const SOCKET_NAMES = { mx: "MX", low_profile: "low-profile", choc: "Choc" };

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
  if (board && item.category === "keycap" && item.form_factor && item.form_factor !== board.form_factor) return false;
  return item.category === "board" || !board || !item.socket_type || item.socket_type === board.socket_type;
}

function getCompatWarnings() {
  const warnings = [];
  const layout = appState.layoutMode;
  const board = getSelectedItem("board")?.item;
  const sw = getSelectedItem("switch")?.item;
  const kc = getSelectedItem("keycap")?.item;
  const socket = (t) => SOCKET_NAMES[t] || t || "unknown";

  if (board && !board.layouts.includes(layout)) {
    warnings.push(`Your board option supports ${board.layouts.join("/")} only. Choose a ${layout} board.`);
  }
  if (kc && !kc.layouts.includes(layout)) {
    warnings.push(`Your keycap option may lack ${layout} legends.`);
  }
  if (board && kc?.form_factor && kc.form_factor !== board.form_factor) {
    warnings.push(`The ${kc.form_factor} keycap kit may not cover your ${board.form_factor} board.`);
  }
  const artisan = getSelectedItem("artisan")?.item;
  if (board && artisan && board.socket_type !== artisan.socket_type) {
    warnings.push("The artisan key and board use different switch profiles.");
  }
  if (board && sw && board.socket_type !== sw.socket_type) {
    warnings.push(`Switch mismatch: the board takes ${socket(board.socket_type)} switches, these are ${socket(sw.socket_type)}.`);
  }
  if (board && kc && board.socket_type !== kc.socket_type) {
    warnings.push(`Keycap mismatch: the board is ${socket(board.socket_type)}, the keycaps are ${socket(kc.socket_type)}.`);
  }
  if (board?.led_orientation === "north" && board.socket_type === "mx" && kc?.profile === "Cherry") {
    warnings.push("North-facing switch orientation with Cherry-profile keycaps: middle-row keys can occasionally rub unless paired with long-pole switches (MOA, OEM, XDA or SA avoid this).");
  }
  if (board?.led_orientation === "south" && board.has_backlight !== false && kc?.shine_through) {
    warnings.push("South-facing LEDs make top-legend shine-through keycaps dimmer than on a north-facing board (they still fit fine).");
  }
  return warnings;
}

function inferVariantTint(variantLabel) {
  const map = [
    ["choco", "#815644"], ["coffee", "#795641"], ["brown", "#86583F"],
    ["nero", "#24262B"], ["schwarz", "#24262B"], ["bianco", "#F2F2F0"],
    ["weiß", "#F2F2F0"], ["blu", "#688EB8"], ["blau", "#688EB8"],
    ["pink", "#F3C3D2"], ["rose", "#EABBC7"], ["sakura", "#F8D1DC"],
    ["white", "#F2F2F0"], ["silver", "#D5DAE2"], ["cream", "#F1E9D8"],
    ["beige", "#E6DFD1"], ["black", "#24262B"], ["carbon", "#2B2D33"],
    ["grey", "#6E7480"], ["gray", "#6E7480"], ["navy", "#273752"],
    ["blue", "#688EB8"], ["green", "#5C7D66"], ["matcha", "#B9CEAB"],
    ["sage", "#B4C4AC"], ["purple", "#8D73BA"], ["lilac", "#CEBCE8"],
    ["lavender", "#CBB8E6"], ["red", "#AD4146"], ["burgundy", "#692836"],
    ["yellow", "#F0D273"], ["clear", "#DCE7F2"], ["frosted", "#DFE8F0"],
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

function sanitizeSelection(raw, layout) {
  const clean = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const slot of SLOT_IDS) {
    const val = raw[slot];
    if (!val || typeof val.id !== "string") continue;
    const item = appState.itemsById.get(val.id);
    if (!item || item.category !== slot) continue;
    const label = typeof val.variantLabel === "string" ? val.variantLabel : "";
    const exists = (item.variants || []).some((v) => v.label === label);
    clean[slot] = { id: item.id, variantLabel: exists ? label : pickVariantLabel(item, layout, "") };
  }
  return clean;
}

function applyRestoredState(parsed) {
  if (LAYOUTS.includes(parsed.layoutMode)) appState.layoutMode = parsed.layoutMode;
  const selection = sanitizeSelection(parsed.selection, appState.layoutMode);
  for (const slot of SLOT_IDS) appState.selection[slot] = selection[slot] || null;
  appState.customNote = cleanNote(parsed.customNote);
}

function saveStateLocal() {
  try {
    const payload = {
      layoutMode: appState.layoutMode,
      selection: appState.selection,
      customNote: appState.customNote,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore private-mode errors
  }
}

function loadStateFromHashOrLocal() {
  if (window.location.hash.startsWith("#build=")) {
    try {
      const encoded = window.location.hash.slice("#build=".length);
      const parsed = JSON.parse(fromBase64Url(encoded));
      if (LAYOUTS.includes(parsed?.l) && Object.keys(sanitizeSelection(parsed.s, parsed.l)).length) {
        applyRestoredState({
          layoutMode: parsed.l,
          selection: parsed.s,
          customNote: typeof parsed.n === "string" ? parsed.n : appState.customNote,
        });
        saveStateLocal();
        history.replaceState(null, "", window.location.pathname + window.location.search);
        return true;
      }
    } catch {
      // fall through
    }
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;
    applyRestoredState(parsed);
    return SLOT_IDS.some((slot) => appState.selection[slot]);
  } catch {
    return false;
  }
}

function encodeShareUrl() {
  const compact = { l: appState.layoutMode, s: {} };
  for (const [slot, val] of Object.entries(appState.selection)) {
    if (val) compact.s[slot] = val;
  }
  const encoded = toBase64Url(JSON.stringify(compact));
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#build=${encoded}`;
}

// ---------------------------------------------------------------------------
// WhatsApp message builder (Italian personal export)
// ---------------------------------------------------------------------------

function buildWhatsAppMessage(mode = "full") {
  const lines = [];
  lines.push(appState.config.whatsappHeader || DEFAULT_CONFIG.whatsappHeader);
  lines.push("");

  const board = getSelectedItem("board");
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
    if (!sel) continue;
    const { item, variantLabel } = sel;
    const title = mode === "minimal" ? shorten(item.title) : item.title;
    const option = optionText(variantLabel);
    if (mode === "full") {
      lines.push(`${slotEmoji[slot]} ${WHATSAPP_SLOT_LABELS[slot]}: ${title}${option ? ` (${option})` : ""}`);
      lines.push(`   Negozio: ${item.vendor} (${item.country})`);
      lines.push(`   Link: ${item.url}`);
      lines.push("");
    } else {
      lines.push(`${slotEmoji[slot]} ${title}${option ? ` (${option})` : ""}${mode === "compact" ? ` — ${item.vendor}` : ""}`);
      lines.push(item.url);
    }
  }
  if (mode !== "full") lines.push("");

  const note = appState.customNote.trim();
  if (note) {
    lines.push(`Nota: ${note}`);
    lines.push("");
  }

  lines.push(appState.config.whatsappFooter || DEFAULT_CONFIG.whatsappFooter);
  return lines.join("\n");
}

function buildWhatsAppPayload() {
  for (const mode of ["full", "compact", "minimal"]) {
    const text = buildWhatsAppMessage(mode);
    const tooLong = buildWhatsAppUrl(text).length > WHATSAPP_MAX_ENCODED;
    if (!tooLong || mode === "minimal") return { text, mode, tooLong };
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

function getFilteredItems() {
  if (!appState.catalog) return [];
  const cat = activeCategory();
  const q = appState.searchQuery.trim().toLowerCase();
  const vf = appState.vendorFilter;
  const f = appState.filters;
  const board = getSelectedItem("board")?.item;
  const words = q.split(/\s+/);

  const matches = (item) => {
    if (appState.strictCompat && !isCompatible(item, board)) return false;

    if (q) {
      const hay = [
        item.title, item.brand, item.vendor, ...item.themes, item.profile, item.form_factor,
        item.switch_type, item.sound_profile, item.mount_style, item.material, item.build_type,
        item.translucent ? "translucent" : "",
        item.led_orientation === "south" ? "south-facing south facing" : item.led_orientation === "north" ? "north-facing north facing" : "",
        item.label, ...item.layouts, item.socket_type,
      ].join(" ").toLowerCase();
      if (!words.every((word) => {
        if (item.form_factor && ["60%", "65%", "75%", "80%", "96%"].includes(word)) {
          return item.form_factor.includes(word);
        }
        return hay.includes(word);
      })) return false;
    }

    if (cat === "board") {
      if (f.formFactor === "compact") {
        if (!["60%", "65%", "75%"].includes(item.form_factor)) return false;
      } else if (f.formFactor !== "all" && item.form_factor !== f.formFactor) {
        return false;
      }
      if (f.boardStyle === "barebone" && item.build_type !== "barebone") return false;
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
  const warnings = getCompatWarnings();
  if (warnings.length) {
    warnBox.hidden = false;
    warnBox.innerHTML = `<strong>Heads-up:</strong> ${warnings.map(escHtml).join(" ")}`;
  } else {
    warnBox.hidden = true;
  }

  renderBuildSummary();
}

function renderMoodboard(container) {
  const slots = Object.entries(SLOT_LABELS);
  const cards = slots
    .map(([slot, label]) => {
      const sel = getSelectedItem(slot);
      if (!sel) {
        return `
          <button type="button" class="mood-card is-empty" data-jump-slot="${slot}">
            <span class="mood-slot">${label}</span>
            <small>+ Choose</small>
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
  const pickedSlots = SLOT_IDS.filter((s) => appState.selection[s]);
  const corePicked = CORE_SLOTS.filter((s) => appState.selection[s]).length;
  const missingCore = CORE_SLOTS.find((s) => !appState.selection[s]);

  if (pickedSlots.length === 0) {
    return { pickedSlots, corePicked, action: "none", label: "Choose a board to start", isFinish: false };
  }
  if (missingCore) {
    return {
      pickedSlots,
      corePicked,
      action: missingCore,
      label: `Next: ${SLOT_LABELS[missingCore]} →`,
      isFinish: false,
    };
  }
  return {
    pickedSlots,
    corePicked,
    action: "finish",
    label: "Review & send ♡",
    isFinish: true,
  };
}

function renderBuildSummary() {
  const { pickedSlots, corePicked, action, label, isFinish } = getNextStepGuidance();
  const totalPicked = pickedSlots.length;

  // Desktop inline summary card
  const countEl = document.getElementById("desktopBuildCount");
  const hintEl = document.getElementById("desktopBuildHint");
  const editBtn = document.getElementById("desktopOpenSummaryBtn");
  const picksEl = document.getElementById("desktopBuildPicks");
  const deskActionBtn = document.getElementById("desktopPrimaryActionBtn");

  countEl.textContent =
    totalPicked === 0
      ? "Your build · 0 of 3 core parts"
      : corePicked === 3
        ? `Your build · Ready (${totalPicked} ${totalPicked === 1 ? "part" : "parts"})`
        : `Your build · ${corePicked} of 3 core parts`;

  hintEl.hidden = totalPicked > 0;
  editBtn.hidden = totalPicked === 0;
  picksEl.hidden = totalPicked === 0;

  if (totalPicked > 0) {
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
      .join("");

    picksEl.querySelectorAll("[data-jump-slot]").forEach((btn) => {
      btn.addEventListener("click", () => jumpToSlot(btn.dataset.jumpSlot));
    });
    picksEl.querySelectorAll("[data-clear-slot]").forEach((btn) => {
      btn.addEventListener("click", () => clearSlot(btn.dataset.clearSlot));
    });
  }

  deskActionBtn.textContent = label;
  deskActionBtn.disabled = totalPicked === 0;
  deskActionBtn.dataset.nextAction = action;
  deskActionBtn.classList.toggle("is-finish", isFinish);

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
    document.getElementById("mobileBarSub").textContent =
      corePicked === 3 ? `${totalPicked} parts · Tap to edit` : `${corePicked}/3 core · Tap to review`;
    const mobActionBtn = document.getElementById("mobilePrimaryActionBtn");
    mobActionBtn.textContent = label;
    mobActionBtn.dataset.nextAction = action;
    mobActionBtn.classList.toggle("is-finish", isFinish);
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

  if (jump) {
    document.getElementById("catalogSection").scrollIntoView({ block: "start", behavior: "smooth" });
  }
}

function jumpToSlot(slot) {
  changeCategory(slot, true);
}

function clearSlot(slot) {
  appState.selection[slot] = null;
  if (slot === "switch") sound.stopDemo();
  saveStateLocal();
  renderAll();
}

function renderStepTabs() {
  const nav = document.getElementById("stepTabs");
  nav.innerHTML = STEPS.map((s) => {
    const isActive = appState.activeStep === s.id;
    const isDone = s.id === "extras"
      ? EXTRA_SLOTS.some((slot) => Boolean(appState.selection[slot]))
      : Boolean(appState.selection[s.id]);
    return `
      <button type="button" class="step-tab ${isActive ? "is-active" : ""} ${s.isExtras ? "is-extras" : ""}" data-step="${s.id}" ${isActive ? 'aria-current="step"' : ""}>
        ${isDone ? `<span class="step-dot" aria-hidden="true"></span>` : ""}
        <span>${s.label}</span>
      </button>`;
  }).join("");

  nav.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      changeCategory(btn.dataset.step === "extras" ? appState.activeExtraTab : btn.dataset.step);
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
      b.addEventListener("click", () => changeCategory(b.dataset.extraTab));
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
      { label: "Wireless", active: f.boardStyle === "wireless", apply: () => { f.boardStyle = f.boardStyle === "wireless" ? "all" : "wireless"; } },
      { label: "Compact", active: f.formFactor === "compact", apply: () => { f.formFactor = f.formFactor === "compact" ? "all" : "compact"; } },
    ];
  } else if (cat === "switch") {
    chips = [
      { label: "All", active: f.soundProfile === "all" && f.switchType === "all", apply: () => { f.soundProfile = "all"; f.switchType = "all"; } },
      { label: "Creamy", active: f.soundProfile === "creamy", apply: () => { f.soundProfile = f.soundProfile === "creamy" ? "all" : "creamy"; } },
      { label: "Deep Thocky", active: f.soundProfile === "thocky", apply: () => { f.soundProfile = f.soundProfile === "thocky" ? "all" : "thocky"; } },
      { label: "Whisper Quiet", active: f.soundProfile === "silent", apply: () => { f.soundProfile = f.soundProfile === "silent" ? "all" : "silent"; } },
      { label: "Tactile", active: f.soundProfile === "tactile", apply: () => { f.soundProfile = f.soundProfile === "tactile" ? "all" : "tactile"; } },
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
      chips[Number(btn.dataset.qidx)].apply();
      appState.pageLimit = PAGE_SIZE;
      renderQuickChips();
      renderAdvancedFilters();
      updateFilterButtonBadge();
      renderCatalog();
    });
  });
}

function renderAdvancedFilters() {
  const bar = document.getElementById("contextFilters");
  const cat = activeCategory();
  const f = appState.filters;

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
        ["barebone", "Barebone & DIY kits"],
        ["sandwich_acrylic", "Sandwich / Ice acrylic"],
        ["high", "High-profile"],
        ["low", "Low-profile"],
        ["wireless", "Wireless"],
        ["cute", "Cute & pastel"],
      ]) +
      section("Switch / LED orientation", "ledOrientation", [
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
      appState.filters[btn.dataset.fkey] = btn.dataset.fval;
      appState.pageLimit = PAGE_SIZE;
      renderQuickChips();
      renderAdvancedFilters();
      updateFilterButtonBadge();
      renderCatalog();
    });
  });
}

// ---------------------------------------------------------------------------
// Catalog Rendering (Photo-First Cards + Audio-First Switch Rows)
// ---------------------------------------------------------------------------

function buildItemTags(item) {
  const tags = [];
  if (item.category === "board") {
    tags.push(item.form_factor);
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT");
    if (item.build_type === "barebone") tags.push("Barebone Kit");
    else if (item.barebone_option) tags.push("Barebone option");
    if (item.mount_style === "sandwich") tags.push("Sandwich Mount");
    else if (item.mount_style && item.mount_style !== "unspecified") tags.push(`${item.mount_style} mount`);
    if (item.sandwich_foam) tags.push("Sandwich foam");
    if (item.translucent) tags.push("Translucent");
    else if (item.profile_height === "high") tags.push("High-Profile");
    if (item.profile_height === "low") tags.push("Low-Profile");
    if (item.has_knob) tags.push("Knob");
    if (item.wireless) tags.push("Wireless");
    if (item.led_orientation === "south") tags.push(item.has_backlight === false ? "South-facing PCB" : "South-facing LED");
    else if (item.led_orientation === "north") tags.push(item.has_backlight === false ? "North-facing PCB" : "North-facing LED");
  } else if (item.category === "switch") {
    if (item.switch_type) tags.push(item.switch_type[0].toUpperCase() + item.switch_type.slice(1));
    tags.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    if (item.actuation_g) tags.push(`${item.actuation_g}g`);
    if (item.factory_lubed) tags.push("Factory lubed");
  } else if (item.category === "keycap") {
    if (item.form_factor) tags.push(item.form_factor);
    if (item.profile && item.profile !== "Unspecified") {
      tags.push(item.profile === "Low-Profile" ? item.profile : `${item.profile} profile`);
    }
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT");
    if (item.material) tags.push(item.material);
    if (item.shine_through) tags.push("Shine-through");
  } else if (item.category === "artisan") {
    tags.push("1u Esc accent");
  }
  if (item.socket_type && item.category !== "board") tags.unshift(SOCKET_NAMES[item.socket_type]);
  return tags.filter(Boolean);
}

function buildCompactMeta(item) {
  const bits = [];
  if (item.category === "board") {
    if (item.form_factor) bits.push(item.form_factor);
    if (item.wireless) bits.push("Wireless");
    else if (item.build_type === "barebone") bits.push("Barebone");
    else if (item.translucent) bits.push("Ice acrylic");
    bits.push(item.vendor);
  } else if (item.category === "switch") {
    if (item.switch_type) bits.push(item.switch_type[0].toUpperCase() + item.switch_type.slice(1));
    bits.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    if (item.actuation_g) bits.push(`${item.actuation_g}g`);
    bits.push(item.vendor);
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
  const layout = appState.layoutMode;

  const items = getFilteredItems();
  const board = getSelectedItem("board")?.item;
  countEl.textContent = `${items.length} option${items.length === 1 ? "" : "s"}`;
  grid.classList.toggle("is-switch-list", cat === "switch");

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No matching parts. Try clearing filters${appState.strictCompat ? " or turning off “Only compatible parts” inside Filters" : ""}.</p>
        <button type="button" class="btn-secondary" id="resetFiltersBtn">Clear filters</button>
      </div>`;
    document.getElementById("resetFiltersBtn")?.addEventListener("click", clearCategoryFilters);
    loadMoreBtn.hidden = true;
    return;
  }

  const currentSel = appState.selection[cat];
  const visible = items.slice(0, appState.pageLimit);

  if (cat === "switch") {
    grid.innerHTML = visible
      .map(({ item, options }) => {
        const picked = currentSel?.id === item.id;
        const remembered = picked && options.some((v) => v.label === currentSel.variantLabel)
          ? currentSel.variantLabel
          : appState.cardVariant.get(item.id);
        const selectedVar = options.find((v) => v.label === remembered)?.label || options[0].label;
        const resolved = resolveOption(item, selectedVar);
        const ytHref = youtubeSoundTestUrl(resolved, selectedVar);
        const isPickedExact = currentSel?.id === item.id && currentSel.variantLabel === selectedVar;
        return `
          <article class="switch-row ${isPickedExact ? "is-selected" : ""}" data-item-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}">
            <button type="button" class="switch-thumb-btn" data-open-detail="${escHtml(item.id)}" aria-label="Details for ${escHtml(item.title)}">
              <img src="${escHtml(thumbUrl(resolved.image, 200))}" data-fallback-src="${escHtml(item.image)}" alt="" loading="lazy" decoding="async"/>
            </button>
            <div class="switch-info">
              <button type="button" class="switch-title-btn" data-open-detail="${escHtml(item.id)}" title="${escHtml(item.title)}">${escHtml(item.title)}</button>
              <div class="switch-sub">${escHtml(buildCompactMeta(resolved))}</div>
            </div>
            <div class="switch-actions">
              <a class="btn-yt" href="${escHtml(ytHref)}" target="_blank" rel="noopener noreferrer" aria-label="YouTube sound test for ${escHtml(item.title)}" title="Watch real YouTube sound tests for this switch">
                <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/></svg>
                <span>Sound test ↗</span>
              </a>
              <button type="button" class="${isPickedExact ? "btn-picked" : "btn-pick"}" data-pick-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}" aria-pressed="${isPickedExact}">
                ${isPickedExact ? "✓ Chosen" : "Choose"}
              </button>
            </div>
          </article>`;
      })
      .join("");
  } else {
    grid.innerHTML = visible
      .map(({ item, options }) => {
        const picked = currentSel?.id === item.id;
        const remembered = picked && options.some((v) => v.label === currentSel.variantLabel)
          ? currentSel.variantLabel
          : appState.cardVariant.get(item.id);
        const selectedVar = options.find((v) => v.label === remembered)?.label
          || options.find((v) => variantLayouts(item, v).includes(layout))?.label
          || options[0].label;
        const resolved = resolveOption(item, selectedVar);
        const isPickedExact = currentSel?.id === item.id && currentSel.variantLabel === selectedVar;
        const compatOk = isCompatible(resolved, board);
        const firstColor = cat === "board" ? inferVariantTint(selectedVar) || resolved.palette.case : resolved.palette.alpha;
        const showDots = ["board", "keycap", "artisan", "deskmat", "cable", "wrist_rest"].includes(cat);

        return `
          <article class="part-card ${isPickedExact ? "is-selected" : ""}" data-item-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}">
            <button type="button" class="part-media-btn" data-open-detail="${escHtml(item.id)}" aria-label="View details for ${escHtml(item.title)}">
              <img src="${escHtml(thumbUrl(resolved.image, 520))}" data-fallback-src="${escHtml(item.image)}" alt="" loading="lazy" decoding="async"/>
              ${showDots ? `<div class="palette-dots" aria-hidden="true"><span style="background:${escHtml(firstColor)}"></span><span style="background:${escHtml(resolved.palette.mod)}"></span><span style="background:${escHtml(resolved.palette.accent)}"></span></div>` : ""}
              ${compatOk ? "" : `<span class="compat-warn-badge">Check fit</span>`}
            </button>
            <div class="part-body">
              <button type="button" class="part-title-btn" data-open-detail="${escHtml(item.id)}" title="${escHtml(item.title)}">${escHtml(item.title)}</button>
              <div class="part-meta-line">${escHtml(buildCompactMeta(resolved))}</div>
              <div class="part-card-footer">
                <button type="button" class="${isPickedExact ? "btn-picked" : "btn-pick"}" data-pick-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}" aria-pressed="${isPickedExact}">
                  ${isPickedExact ? "✓ Chosen" : "Choose"}
                </button>
                ${options.length > 1 ? `<button type="button" class="btn-options-pill" data-open-detail="${escHtml(item.id)}" title="Choose colour or option">${options.length} opts</button>` : ""}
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
      if (entry) openPartDetail(entry.item, entry.options);
    });
  });

  grid.querySelectorAll("[data-pick-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.pickId;
      toggleSelectPart(cat, id, btn.dataset.option);
      grid.querySelector(`[data-pick-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    });
  });

  grid.querySelectorAll("[data-hear-pack]").forEach((btn) => {
    btn.addEventListener("click", () => {
      playSwitchDemo(btn, btn.dataset.hearPack, "Listen");
    });
  });

  if (items.length > visible.length) {
    loadMoreBtn.hidden = false;
    loadMoreBtn.textContent = `Show more (${items.length - visible.length} more)`;
  } else {
    loadMoreBtn.hidden = true;
  }
}

function clearCategoryFilters() {
  appState.searchQuery = "";
  appState.vendorFilter = "all";
  appState.strictCompat = true;
  appState.pageLimit = PAGE_SIZE;
  Object.keys(appState.filters).forEach((k) => (appState.filters[k] = "all"));
  document.getElementById("searchInput").value = "";
  document.getElementById("vendorSelect").value = "all";
  document.getElementById("compatToggle").checked = true;
  renderQuickChips();
  renderAdvancedFilters();
  updateFilterButtonBadge();
  renderCatalog();
}

// ---------------------------------------------------------------------------
// Part Detail Sheet Modal
// ---------------------------------------------------------------------------

function openPartDetail(item, options) {
  const cat = item.category;
  const currentSel = appState.selection[cat];
  const remembered = currentSel?.id === item.id && options.some((v) => v.label === currentSel.variantLabel)
    ? currentSel.variantLabel
    : appState.cardVariant.get(item.id);
  const initialVar = options.find((v) => v.label === remembered)?.label
    || options.find((v) => variantLayouts(item, v).includes(appState.layoutMode))?.label
    || options[0].label;

  detailState = { item, options, variantLabel: initialVar, activeImage: null };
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
  const seen = new Set();
  const list = [];
  const push = (u) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    list.push(u);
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
  const activeImg = detailState.activeImage && gallery.includes(detailState.activeImage)
    ? detailState.activeImage
    : resolved.image;
  detailState.activeImage = activeImg;

  setDetailImage(activeImg, item.image || "");

  const galleryEl = document.getElementById("detailGallery");
  if (gallery.length > 1) {
    galleryEl.hidden = false;
    galleryEl.innerHTML = gallery
      .map(
        (photoUrl, idx) => `
          <button type="button" class="detail-thumb-btn ${photoUrl === activeImg ? "is-active" : ""}" data-gidx="${idx}" aria-label="Photo ${idx + 1} of ${gallery.length}" aria-pressed="${photoUrl === activeImg}">
            <img src="${escHtml(thumbUrl(photoUrl, 160))}" alt="" loading="lazy" decoding="async"/>
          </button>`
      )
      .join("");
    galleryEl.querySelectorAll("[data-gidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = gallery[Number(btn.dataset.gidx)];
        if (!chosen || chosen === detailState.activeImage) return;
        detailState.activeImage = chosen;
        setDetailImage(chosen, item.image || "");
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

  // Variant selector (pills if <= 8 options, select if > 8)
  const varWrap = document.getElementById("detailVariantsWrap");
  const chipsEl = document.getElementById("detailVariantChips");
  const selectEl = document.getElementById("detailVariantSelect");

  if (options.length > 1) {
    varWrap.hidden = false;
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
  } else {
    varWrap.hidden = true;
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
      soundNote.hidden = false;
      soundNote.textContent = `Open YouTube to hear this exact switch. Quick sample plays a general ${SOUND_PACK_META[packId]?.short || packId} reference.`;
    } else {
      hearBtn.hidden = true;
      soundNote.hidden = true;
    }
  } else {
    soundRow.hidden = true;
    soundNote.hidden = true;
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
    toggleSelectPart(cat, itemId, variantLabel);
    closeModal("partDetailModal");
    document.querySelector(`#catalogGrid [data-pick-id="${CSS.escape(itemId)}"]`)?.focus({ preventScroll: true });
  };
}

function selectDetailVariant(newLabel) {
  if (!detailState) return;
  sound.stopDemo();
  detailState.variantLabel = newLabel;
  detailState.activeImage = null;
  const { item } = detailState;
  appState.cardVariant.set(item.id, newLabel);
  renderPartDetail();
  // Keep focus on the newly selected chip if using keyboard navigation
  document.querySelector(`#detailVariantChips [data-dvar="${CSS.escape(newLabel)}"]`)?.focus({ preventScroll: true });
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

  const boards = items.filter(
    (x) =>
      x.category === "board" &&
      x.form_factor !== "Alice / Split" &&
      x.variants.some((v) => variantLayouts(x, v).includes(layout) && (v.socket_type || x.socket_type) === "mx")
  );
  const switches = items.filter((x) => x.category === "switch" && x.socket_type === "mx");
  const keycaps = items.filter(
    (x) => x.category === "keycap" && x.layouts.includes(layout) && x.socket_type === "mx" && x.variants.every((v) => !v.form_factor)
  );
  const cuteKeycaps = keycaps.filter((x) => (x.themes || []).some((t) => ["cat", "bear", "cute", "pastel", "botanical"].includes(t)));
  const artisans = items.filter((x) => x.category === "artisan" && x.socket_type === "mx");
  const deskmats = items.filter((x) => x.category === "deskmat");
  const cables = items.filter((x) => x.category === "cable");

  const pickRand = (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

  const choice = {
    board: pickRand(boards.filter((x) => x.barebone_option)) || pickRand(boards),
    switch: pickRand(switches),
    keycap: pickRand(cuteKeycaps.length ? cuteKeycaps : keycaps),
    artisan: pickRand(artisans),
    deskmat: pickRand(deskmats),
    cable: pickRand(cables),
  };

  for (const slot of SLOT_IDS) {
    const it = choice[slot];
    const bare = slot === "board" && it?.variants.find((v) => v.build_type === "barebone" && v.layouts.includes(layout));
    appState.selection[slot] = it ? { id: it.id, variantLabel: pickVariantLabel(it, layout, bare?.label) } : null;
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

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
  if (id === "welcomeModal") {
    try {
      sessionStorage.setItem(WELCOME_SEEN_KEY, "1");
    } catch {
      // ignore
    }
  }
  if (id === "partDetailModal") {
    const closedItem = detailState?.item;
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
  const target = back && back !== document.body && back.isConnected ? back : document.querySelector("[data-stage-mode].is-active");
  target?.focus({ preventScroll: true });
}

function refreshFinishModalContent() {
  const listEl = document.getElementById("finishPartsList");
  const noteInput = document.getElementById("personalNoteInput");
  const msgPreview = document.getElementById("whatsappPreviewText");
  const waBtn = document.getElementById("sendWhatsAppBtn");
  const lengthNote = document.getElementById("waLengthNote");

  const pickedSlots = SLOT_IDS.filter((s) => appState.selection[s]);
  if (!pickedSlots.length) {
    closeModal("finishModal");
    return;
  }

  listEl.innerHTML = pickedSlots
    .map((slot) => {
      const sel = getSelectedItem(slot);
      const showVariant = optionText(sel.variantLabel);
      return `
        <div class="summary-row">
          <img src="${escHtml(thumbUrl(sel.item.image, 120))}" alt="" class="summary-thumb" decoding="async"/>
          <div class="summary-info">
            <span class="summary-slot">${SLOT_LABELS[slot]}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${showVariant ? `${escHtml(sel.variantLabel)} · ` : ""}${escHtml(sel.item.vendor)} (${escHtml(sel.item.country)})</small>
          </div>
          <div class="summary-row-actions">
            <a href="${escHtml(sel.item.url)}" target="_blank" rel="noopener noreferrer" class="link-subtle" aria-label="Shop for ${escHtml(sel.item.title)}">Shop ↗</a>
            <button type="button" class="build-pick-remove" data-summary-remove="${slot}" aria-label="Remove ${SLOT_LABELS[slot]}" title="Remove ${SLOT_LABELS[slot]}">×</button>
          </div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll("[data-summary-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      clearSlot(btn.dataset.summaryRemove);
      refreshFinishModalContent();
    });
  });

  const hasExtras = EXTRA_SLOTS.some((s) => Boolean(appState.selection[s]));
  document.getElementById("finishExtrasHint").hidden = hasExtras;

  const warnings = getCompatWarnings();
  const warningBox = document.getElementById("finishWarnings");
  warningBox.hidden = !warnings.length;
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

  // Mobile sticky mini-preview observer + resize recomputation
  const stageCard = document.getElementById("preview");
  const miniStage = document.getElementById("mobileMiniStage");
  if ("IntersectionObserver" in window && stageCard && miniStage) {
    const updateMiniVisibility = () => {
      const isSmall = window.matchMedia("(max-width: 1023px)").matches;
      const rect = stageCard.getBoundingClientRect();
      miniStage.hidden = !isSmall || rect.bottom > 16;
    };
    const observer = new IntersectionObserver(updateMiniVisibility, { threshold: [0, 0.05] });
    observer.observe(stageCard);
    window.addEventListener("resize", updateMiniVisibility);
  }
  document.getElementById("miniStageExpandBtn").addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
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
