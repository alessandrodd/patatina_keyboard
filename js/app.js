import { KeyboardPreview } from "./keyboard-preview.js";
import { SOUND_PACK_META, SwitchSoundEngine, resolvePackId } from "./sound-engine.js";

const STORAGE_KEY = "dream_keeb_christmas_v2";
const WELCOME_SEEN_KEY = "keeb_welcome_seen_v2";
const LAYOUTS = ["ANSI", "ISO-IT"];
const SLOT_IDS = ["board", "switch", "keycap", "artisan", "deskmat", "cable", "wrist_rest", "stabilizer"];
const SLOT_LABELS = {
  board: "Board / Kit",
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
// wa.me links break (or get silently truncated) once the encoded URL gets long; stay below ~4 KB URL limits
const WHATSAPP_MAX_ENCODED = 3000;
const NOTE_MAX_CHARS = 300;

const DEFAULT_CONFIG = {
  appTitle: "Build Your Dream Keyboard",
  subtitle: "Buon Natale, Patatina. Scegli i pezzi che ti piacciono e mandami la lista su WhatsApp.",
  recipientName: "",
  welcomeTitle: "Buon Natale, Piccolina",
  welcomeMessage:
    "So che la parte più bella di una tastiera meccanica è scegliersi i pezzi e montarla, quindi non ho voluto comprarne una io al posto tuo.\n\nQui trovi pezzi veri da negozi europei e da YUNZII, sia ANSI che ISO italiano. Puoi vederli in anteprima in 2D o 3D e sentire come suonano gli switch. Prenditi tutto il tempo che vuoi, e quando hai scelto mandami la lista su WhatsApp così ordino tutto.",
  defaultLayout: "ANSI",
  whatsappPhone: "",
  whatsappHeader: "Ecco i pezzi che ho scelto per la mia tastiera:",
  whatsappFooter: "Non vedo l'ora di montarla insieme! ❤️\nLa tua Micetta",
};

const COUNTRY_FLAG = {
  DE: "🇩🇪",
  EU: "🇪🇺",
  ES: "🇪🇸",
  IT: "🇮🇹",
  FR: "🇫🇷",
  NL: "🇳🇱",
  CZ: "🇨🇿",
  PT: "🇵🇹",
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
  { id: "board", label: "1. Board / Kit", short: "Board", required: true },
  { id: "switch", label: "2. Switches", short: "Switches", required: true },
  { id: "keycap", label: "3. Keycaps", short: "Keycaps", required: true },
  { id: "artisan", label: "4. Artisan Esc", short: "Artisan", required: false },
  { id: "extras", label: "5. Extras", short: "Extras", required: false },
];

const EXTRA_SUBTABS = [
  { id: "deskmat", label: "Deskmats" },
  { id: "cable", label: "Cables" },
  { id: "wrist_rest", label: "Wrist Rests" },
  { id: "stabilizer", label: "Stabilizers" },
];

const appState = {
  config: { ...DEFAULT_CONFIG },
  catalog: null,
  itemsById: new Map(),
  activeStep: "board",
  activeExtraTab: "deskmat",
  stageMode: "keyboard", // "keyboard" | "3d" | "moodboard"
  layoutMode: "ANSI",
  strictCompat: true,
  searchQuery: "",
  vendorFilter: "all",
  filters: {
    formFactor: "all",
    boardStyle: "all",
    switchType: "all",
    soundProfile: "all",
    keycapTheme: "all",
    keycapProfile: "all",
    artisanTheme: "all",
  },
  pageLimit: PAGE_SIZE,
  selection: {
    board: null, // { id, variantLabel }
    switch: null,
    keycap: null,
    artisan: null,
    deskmat: null,
    cable: null,
    wrist_rest: null,
    stabilizer: null,
  },
  customNote: "",
  cardVariant: new Map(), // item id -> option the user is looking at (kept across re-renders)
  stockDateText: "",
};

const sound = new SwitchSoundEngine();
let preview = null;
let preview3d = null;
let loading3d = false;
let latest3dBuild = null;
let moduleAttempt = 0;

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

// Only one load may be in flight. Stage changes replace the desired build, including
// null when leaving 3D, so a late import never mounts a hidden or obsolete board.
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
      // Failed module requests may be cached for the lifetime of the page.
      const module = moduleAttempt
        ? await import(`./keyboard-preview-3d.js?retry=${moduleAttempt}`)
        : await import("./keyboard-preview-3d.js");
      if (!latest3dBuild) return;
      const THREE = await module.loadThree(moduleAttempt);
      if (!latest3dBuild) return;
      preview3d = new module.KeyboardPreview3D(
        THREE, document.querySelector("#keyboard3dWrap .kb3d-viewport"),
        playKey, show3DPanel, fail3D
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

// Notes restored from old links can end mid-emoji. Never pass a lone surrogate to encodeURIComponent.
function cleanNote(note) {
  return typeof note === "string" ? note.slice(0, NOTE_MAX_CHARS).replace(/[\uD800-\uDFFF]/gu, "") : "";
}

/** UTF-8 safe base64url (no deprecated escape()/unescape(); works with emojis and accents). */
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

/** Shopify CDN images can be resized on the fly: don't ship 2000px photos to a phone for a 300px card. */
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

/** Layouts a given variant of an item can serve (variant-level info wins over the item-level list). */
function variantLayouts(item, variant) {
  return variant?.layouts?.length ? variant.layouts : item.layouts || [];
}

/** Variants of an item that make sense for a layout (all of them if none matches, so nothing disappears silently). */
function variantsForLayout(item, layout) {
  const all = item.variants || [];
  const fit = all.filter((v) => variantLayouts(item, v).includes(layout));
  return fit.length ? fit : all;
}

/** Best variant label: keep the preferred one if it fits the layout, otherwise the first fitting variant. */
function pickVariantLabel(item, layout, preferred) {
  const pool = variantsForLayout(item, layout);
  if (preferred && pool.some((v) => v.label === preferred)) return preferred;
  return pool[0]?.label || item.variants?.[0]?.label || "Standard";
}

const SOCKET_NAMES = { mx: "MX", low_profile: "low-profile", choc: "Choc" };

function resolveOption(item, variantLabel) {
  const option = item.variants.find((v) => v.label === variantLabel);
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

function activeCaseMaterial() {
  const b = getSelectedItem("board");
  return b?.item?.material || "aluminum";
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
  return warnings;
}

function inferVariantTint(variantLabel) {
  const map = [
    ["choco", "#815644"],
    ["coffee", "#795641"],
    ["brown", "#86583F"],
    ["nero", "#24262B"],
    ["schwarz", "#24262B"],
    ["bianco", "#F2F2F0"],
    ["weiß", "#F2F2F0"],
    ["blu", "#688EB8"],
    ["blau", "#688EB8"],
    ["pink", "#F3C3D2"],
    ["rose", "#EABBC7"],
    ["sakura", "#F8D1DC"],
    ["white", "#F2F2F0"],
    ["silver", "#D5DAE2"],
    ["cream", "#F1E9D8"],
    ["beige", "#E6DFD1"],
    ["black", "#24262B"],
    ["carbon", "#2B2D33"],
    ["grey", "#6E7480"],
    ["gray", "#6E7480"],
    ["navy", "#273752"],
    ["blue", "#688EB8"],
    ["green", "#5C7D66"],
    ["matcha", "#B9CEAB"],
    ["sage", "#B4C4AC"],
    ["purple", "#8D73BA"],
    ["lilac", "#CEBCE8"],
    ["lavender", "#CBB8E6"],
    ["red", "#AD4146"],
    ["burgundy", "#692836"],
    ["yellow", "#F0D273"],
    ["clear", "#DCE7F2"],
    ["frosted", "#DFE8F0"],
    ["acrylic", "#E0E9F1"],
    ["wood", "#8E6542"],
    ["walnut", "#6E4B31"],
  ];
  // "Pink / Milk Switch / White" -> the first segment that names a colour decides (not table order)
  const segments = String(variantLabel || "")
    .toLowerCase()
    .split(/\s*[\/|,]\s*/);
  for (const seg of segments) {
    // Don't paint a black or unspecified case red because it ships with Red switches.
    if (/\b(switch(?:es)?|gateron|cherry|keychron|linear|tactile|schalter|yunzii|akko)\b/.test(seg)) continue;
    for (const [kw, hex] of map) {
      if (new RegExp(`(^|[^a-z])${kw}([^a-z]|$)`).test(seg)) return hex;
    }
  }
  return null;
}

/**
 * Turn untrusted persisted / shared data into a valid selection: known slot, the item really belongs to that
 * slot, and the variant label exists (otherwise fall back to the first variant that fits the layout).
 */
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
    // ignore storage quota / private-mode errors
  }
}

function loadStateFromHashOrLocal() {
  // 1. Shared link: #build=<base64url JSON>  (legacy links used plain base64 of encodeURIComponent'd JSON)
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
        // Persist it and drop the long hash so that later edits + reloads don't snap back to the shared build
        saveStateLocal();
        history.replaceState(null, "", window.location.pathname + window.location.search);
        return true;
      }
    } catch {
      // broken / truncated link: fall through to local storage
    }
  }
  // 2. localStorage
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
  const base = window.location.href.split("#")[0];
  return `${base}#build=${encoded}`;
}

// ---------------------------------------------------------------------------
// WhatsApp message builder
// ---------------------------------------------------------------------------

/**
 * Build the WhatsApp text.
 *  - "full":    heading, option, shop + link per part
 *  - "compact": one line per part + link (used when the link would get too long for wa.me)
 *  - "minimal": titles shortened, no shop line
 */
function buildWhatsAppMessage(mode = "full") {
  const lines = [];
  lines.push(appState.config.whatsappHeader || DEFAULT_CONFIG.whatsappHeader);
  lines.push("");

  const board = getSelectedItem("board");
  lines.push(`Layout: ${appState.layoutMode === "ISO-IT" ? "ISO-IT (Italiano)" : "ANSI (US QWERTY)"}`);
  if (board?.item?.form_factor) lines.push(`Formato: ${board.item.form_factor}`);
  lines.push("");

  const slotEmoji = {
    board: "⌨️",
    switch: "🎛️",
    keycap: "🎨",
    artisan: "🐾",
    deskmat: "🖼️",
    cable: "🔌",
    wrist_rest: "🪵",
    stabilizer: "🔩",
  };
  const shorten = (text) => Array.from(text).length > 48 ? Array.from(text).slice(0, 47).join("").trimEnd() + "…" : text;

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

/** Pick the richest message that still fits a safe wa.me URL length. */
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
// Filtering & Rendering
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

  // Evaluate criteria together on a single purchasable option, not on unrelated siblings.
  const matches = (item) => {
    if (appState.strictCompat && !isCompatible(item, board)) return false;

    if (q) {
      const hay = [
        item.title, item.brand, item.vendor, ...item.themes, item.profile, item.form_factor,
        item.switch_type, item.sound_profile, item.mount_style, item.material, item.build_type,
        item.translucent ? "translucent" : "", item.label, ...item.layouts, item.socket_type,
      ].join(" ").toLowerCase();
      // A multi-size product title may mention other options. Trust the selected size first.
      if (!words.every((word) => {
        if (item.form_factor && ["60%", "65%", "75%", "80%", "96%"].includes(word)) {
          return item.form_factor.includes(word);
        }
        return hay.includes(word);
      })) return false;
    }

    if (cat === "board") {
      if (f.formFactor !== "all" && item.form_factor !== f.formFactor) return false;
      if (f.boardStyle === "barebone" && item.build_type !== "barebone") return false;
      if (f.boardStyle === "yunzii" && item.vendor_id !== "yunzii") return false;
      if (f.boardStyle === "sandwich_acrylic" && item.mount_style !== "sandwich" && !item.translucent && !item.sandwich_foam) return false;
      if (f.boardStyle === "high" && item.profile_height !== "high") return false;
      if (f.boardStyle === "low" && item.profile_height !== "low") return false;
      if (f.boardStyle === "wireless" && !item.wireless) return false;
      if (f.boardStyle === "cute" && !(item.themes || []).some((t) => ["cute", "cat", "bear", "pastel"].includes(t))) return false;
    }

    if (cat === "switch") {
      if (f.switchType !== "all" && item.switch_type !== f.switchType) return false;
      if (f.soundProfile !== "all" && item.sound_profile !== f.soundProfile) return false;
    }

    if (cat === "keycap") {
      if (f.keycapTheme === "yunzii" && item.vendor_id !== "yunzii") return false;
      else if (f.keycapTheme === "cat_bear" && !(item.themes || []).some((t) => t === "cat" || t === "bear")) return false;
      else if (f.keycapTheme === "cute_pastel" && !(item.themes || []).some((t) => t === "cute" || t === "pastel")) return false;
      else if (f.keycapTheme !== "all" && f.keycapTheme !== "yunzii" && f.keycapTheme !== "cat_bear" && f.keycapTheme !== "cute_pastel" && !(item.themes || []).includes(f.keycapTheme)) {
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

function renderStage() {
  const board = getSelectedItem("board")?.item || null;
  const sw = getSelectedItem("switch")?.item || null;
  const keycap = getSelectedItem("keycap")?.item || null;
  const artisan = getSelectedItem("artisan")?.item || null;
  const deskmat = getSelectedItem("deskmat")?.item || null;
  const cable = getSelectedItem("cable")?.item || null;
  const wristRest = getSelectedItem("wrist_rest")?.item || null;

  // Stage badges
  const metaEl = document.getElementById("stageMetaBadges");
  const badges = [
    `<span class="meta-pill is-accent">${appState.layoutMode === "ISO-IT" ? "ISO-IT (Italian)" : "ANSI (US QWERTY)"}</span>`,
    `<span class="meta-pill">${escHtml(board ? board.form_factor : "75% Preview")}</span>`,
  ];
  if (board) {
    const styleParts = [board.build_type === "barebone" ? "Barebone Kit" : "Assembled Board"];
    if (board.mount_style === "sandwich") styleParts.push("Sandwich Mount");
    else if (board.mount_style && board.mount_style !== "unspecified") styleParts.push(`${board.mount_style} mount`);
    if (board.sandwich_foam) styleParts.push("Sandwich foam");
    if (board.translucent) styleParts.push("Translucent / Ice");
    else if (board.material && board.material !== "unspecified") styleParts.push(board.material);
    badges.push(`<span class="meta-pill">${escHtml(styleParts.join(" · "))}</span>`);
  }
  const packId = resolvePackId(sw?.sound_pack || sw?.sound_profile);
  sound.preload(packId);
  if (sw) {
    const packShort = SOUND_PACK_META[packId]?.short || SOUND_DESCRIPTIONS[sw.sound_profile] || sw.sound_profile;
    const feel = SOUND_DESCRIPTIONS[sw.sound_profile] || sw.sound_profile;
    const ytHref = youtubeSoundTestUrl(sw, sw.label);
    badges.push(
      `<span class="meta-pill is-sound" title="Real recorded reference sample: ${escHtml(SOUND_PACK_META[packId]?.label || packShort)}">🔊 ${escHtml(packShort)} · ${escHtml(feel)}${sw.actuation_g ? ` (${sw.actuation_g}g)` : ""}</span>`
    );
    badges.push(
      `<a class="meta-pill is-yt" href="${escHtml(ytHref)}" target="_blank" rel="noopener noreferrer" title="Find sound tests for this switch on YouTube">▶ Switch sound tests on YouTube ↗</a>`
    );
  }
  metaEl.innerHTML = badges.join("");

  // Toggle 2D Keyboard vs 3D Preview vs Photo Moodboard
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

  // Update sound badge & warnings
  const warnBox = document.getElementById("compatBanner");
  const warnings = getCompatWarnings();
  if (warnings.length) {
    warnBox.hidden = false;
    warnBox.innerHTML = `<strong>Heads-up:</strong> ${warnings.map(escHtml).join(" ")}`;
  } else {
    warnBox.hidden = true;
  }

  renderBuildDock();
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
            <span class="mood-empty-hint">+ Choose ${label}</span>
          </button>`;
      }
      const img = sel.item.image;
      return `
        <button type="button" class="mood-card" data-jump-slot="${slot}">
          <div class="mood-thumb"><img src="${escHtml(thumbUrl(img, 480))}" alt="" loading="lazy" decoding="async"/></div>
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

function changeCategory(slot, jump = false) {
  const extra = EXTRA_SUBTABS.some((t) => t.id === slot);
  appState.activeStep = extra ? "extras" : slot;
  if (extra) appState.activeExtraTab = slot;
  appState.pageLimit = PAGE_SIZE;
  appState.searchQuery = "";
  document.getElementById("searchInput").value = "";
  // Don't carry an unavailable vendor to a different category.
  if (!appState.catalog.items.some((i) => i.category === slot && i.vendor === appState.vendorFilter)) {
    appState.vendorFilter = "all";
    document.getElementById("vendorSelect").value = "all";
  }
  renderStepTabs();
  renderContextualFilters();
  renderCatalog();
  const active = extra ? "#extraSubtabs .is-active" : "#stepTabs .is-active";
  document.querySelector(active)?.focus({ preventScroll: true });
  if (jump) document.getElementById("catalogSection").scrollIntoView({ block: "start" });
}

function jumpToSlot(slot) {
  changeCategory(slot, true);
}

function clearSlot(slot) {
  appState.selection[slot] = null;
  if (slot === "switch") sound.stopDemo();
  saveStateLocal();
  renderAll();
  document.querySelector(`#buildDockSlots [data-jump-slot="${slot}"]`)?.focus();
}

function renderBuildDock() {
  const dockEl = document.getElementById("buildDockSlots");
  const coreSlots = [
    ["board", "Board"],
    ["switch", "Switches"],
    ["keycap", "Keycaps"],
    ["artisan", "Artisan"],
    ["deskmat", "Deskmat"],
    ["cable", "Cable"],
    ["wrist_rest", "Wrist Rest"],
    ["stabilizer", "Stabilizers"],
  ];

  let pickedCount = 0;
  let corePicked = 0;

  dockEl.innerHTML = coreSlots
    .map(([slot, label]) => {
      const sel = getSelectedItem(slot);
      if (sel) {
        pickedCount++;
        if (["board", "switch", "keycap"].includes(slot)) corePicked++;
      }
      const img = sel?.item.image;
      return `
        <div class="dock-pill ${sel ? "is-filled" : ""}">
          <button type="button" class="dock-main" data-jump-slot="${slot}"
                  aria-label="${sel ? `${label}: ${escHtml(sel.item.title)}. Change` : `Choose ${label}`}">
            ${sel ? `<img src="${escHtml(thumbUrl(img, 120))}" alt="" class="dock-thumb" decoding="async"/>` : `<span class="dock-dot"></span>`}
            <span class="dock-text">
              <span class="dock-label">${label}</span>
              <span class="dock-val">${sel ? escHtml(sel.item.title) : "Not chosen"}</span>
            </span>
          </button>
          ${sel ? `<button type="button" class="dock-clear" data-clear-slot="${slot}" title="Remove ${label}" aria-label="Remove ${label}">×</button>` : ""}
        </div>
      `;
    })
    .join("");

  dockEl.querySelectorAll("[data-jump-slot]").forEach((el) => {
    el.addEventListener("click", () => jumpToSlot(el.dataset.jumpSlot));
  });
  dockEl.querySelectorAll("[data-clear-slot]").forEach((btn) => {
    btn.addEventListener("click", () => clearSlot(btn.dataset.clearSlot));
  });

  const doneBtn = document.getElementById("finishBuildBtn");
  const progressText =
    pickedCount === 0
      ? "Pick parts to finish"
      : corePicked === 3
        ? `I'm done · Send build (${pickedCount} parts)`
        : `I'm done (${pickedCount} picked)`;
  doneBtn.textContent = progressText;
  doneBtn.disabled = pickedCount === 0;
}

function renderStepTabs() {
  const nav = document.getElementById("stepTabs");
  nav.innerHTML = STEPS.map((s) => {
    const isActive = appState.activeStep === s.id;
    let isDone = false;
    if (s.id === "extras") {
      isDone = Boolean(
        appState.selection.deskmat ||
          appState.selection.cable ||
          appState.selection.wrist_rest ||
          appState.selection.stabilizer
      );
    } else {
      isDone = Boolean(appState.selection[s.id]);
    }
    return `
      <button type="button" class="step-tab ${isActive ? "is-active" : ""} ${isDone ? "is-done" : ""}" data-step="${s.id}" ${isActive ? 'aria-current="step"' : ""}>
        <span class="step-check">${isDone ? "✓" : ""}</span>
        <span>${s.label}</span>
        ${!s.required ? `<span class="step-opt">Optional</span>` : ""}
      </button>
    `;
  }).join("");

  centerActiveChip(nav);

  nav.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      changeCategory(btn.dataset.step === "extras" ? appState.activeExtraTab : btn.dataset.step);
    });
  });

  // Render extra sub-tabs if on extras step
  const extraBar = document.getElementById("extraSubtabs");
  if (appState.activeStep === "extras") {
    extraBar.hidden = false;
    extraBar.innerHTML = EXTRA_SUBTABS.map((t) => {
      const hasPick = Boolean(appState.selection[t.id]);
      return `
        <button type="button" class="chip-btn ${appState.activeExtraTab === t.id ? "is-active" : ""}" data-extra-tab="${t.id}" aria-pressed="${appState.activeExtraTab === t.id}">
          ${hasPick ? "✓ " : ""}${t.label}
        </button>`;
    }).join("");
    centerActiveChip(extraBar);
    extraBar.querySelectorAll("[data-extra-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        changeCategory(b.dataset.extraTab);
      });
    });
  } else {
    extraBar.hidden = true;
  }
}

function centerActiveChip(group) {
  const active = group.querySelector(".is-active");
  if (active && group.scrollWidth > group.clientWidth) {
    group.scrollLeft = active.offsetLeft - (group.clientWidth - active.offsetWidth) / 2;
  }
}

function renderContextualFilters() {
  const bar = document.getElementById("contextFilters");
  const cat = activeCategory();
  const f = appState.filters;

  const chipGroup = (groupKey, options) =>
    `<div class="filter-group">${options
      .map(
        ([val, lbl]) =>
          `<button type="button" class="chip-btn ${f[groupKey] === val ? "is-active" : ""}" data-fkey="${groupKey}" data-fval="${escHtml(val)}" aria-pressed="${f[groupKey] === val}">${escHtml(lbl)}</button>`
      )
      .join("")}</div>`;

  if (cat === "board") {
    bar.innerHTML =
      chipGroup("formFactor", [
        ["all", "All Sizes"],
        ["60%", "60%"],
        ["65%", "65%"],
        ["75%", "75%"],
        ["TKL (80%)", "TKL (80%)"],
        ["Full / 96%", "Full / 96%"],
        ["Alice / Split", "Alice / Split"],
      ]) +
      chipGroup("boardStyle", [
        ["all", "All Styles"],
        ["yunzii", "🐾 YUNZII"],
        ["barebone", "Barebone & DIY Kits"],
        ["sandwich_acrylic", "Sandwich Foam, Mount & Ice"],
        ["high", "High-Profile"],
        ["low", "Low-Profile"],
        ["wireless", "Wireless"],
        ["cute", "Cute & Pastel"],
      ]);
  } else if (cat === "switch") {
    bar.innerHTML =
      chipGroup("switchType", [
        ["all", "All Feel Types"],
        ["linear", "Linear (Smooth)"],
        ["tactile", "Tactile (Bumpy)"],
        ["silent", "Silent (Quiet)"],
        ["clicky", "Clicky"],
      ]) +
      chipGroup("soundProfile", [
        ["all", "All Sounds"],
        ["creamy", "Creamy"],
        ["thocky", "Deep Thocky"],
        ["clacky", "Bright Clacky"],
        ["silent", "Whisper Silent"],
        ["tactile", "Tactile"],
        ["clicky", "Clicky"],
      ]);
  } else if (cat === "keycap") {
    bar.innerHTML =
      chipGroup("keycapTheme", [
        ["all", "All Vibes"],
        ["yunzii", "🐾 YUNZII"],
        ["cat_bear", "🐱 Cat & Bear"],
        ["cute_pastel", "🌸 Cute & Pastel"],
        ["botanical", "🌿 Botanical"],
        ["cozy", "☕ Cozy & Warm"],
        ["retro", "📼 Retro"],
        ["translucent", "✨ Translucent"],
        ["minimal", "⬜ Minimal"],
        ["dark", "⬛ Dark"],
      ]) +
      chipGroup("keycapProfile", [
        ["all", "All Profiles"],
        ...Array.from(new Set(appState.catalog.items.filter((i) => i.category === "keycap")
          .flatMap((i) => i.variants.map((v) => v.profile || i.profile)))).sort().map((name) => [name, name]),
      ]);
  } else if (cat === "artisan") {
    bar.innerHTML = chipGroup("artisanTheme", [
      ["all", "All Artisans"],
      ["yunzii", "🐾 YUNZII"],
      ["cat_bear", "🐱 Cat & Bear"],
      ["cute", "🌸 Cute & Cozy"],
    ]);
  } else {
    bar.innerHTML = "";
  }

  bar.querySelectorAll(".filter-group").forEach(centerActiveChip);
  bar.querySelectorAll("[data-fkey]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.filters[btn.dataset.fkey] = btn.dataset.fval;
      appState.pageLimit = PAGE_SIZE;
      for (const chip of btn.parentElement.children) {
        chip.classList.toggle("is-active", chip === btn);
        chip.setAttribute("aria-pressed", String(chip === btn));
      }
      renderCatalog();
    });
  });
}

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
  } else if (item.category === "switch") {
    tags.push(item.switch_type ? item.switch_type[0].toUpperCase() + item.switch_type.slice(1) : "");
    tags.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    if (item.actuation_g) tags.push(`${item.actuation_g}g`);
    if (item.factory_lubed) tags.push("Factory Lubed");
  } else if (item.category === "keycap") {
    if (item.form_factor) tags.push(item.form_factor);
    if (item.profile !== "Unspecified") tags.push(item.profile === "Low-Profile" ? item.profile : `${item.profile} Profile`);
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT ✓");
    tags.push(item.material);
    if (item.shine_through) tags.push("Shine-Through");
  } else if (item.category === "artisan") {
    tags.push("1u Esc Accent");
  }

  if (item.socket_type && item.category !== "board") tags.unshift(SOCKET_NAMES[item.socket_type]);
  for (const th of item.themes || []) {
    if (th === "cat") tags.push("🐱 Cat");
    else if (th === "bear") tags.push("🐻 Bear");
    else if (th === "cute" && !tags.includes("🐱 Cat") && !tags.includes("🐻 Bear")) tags.push("✨ Cute");
  }
  return tags.filter(Boolean).slice(0, 5);
}

function renderCatalog() {
  const grid = document.getElementById("catalogGrid");
  const countEl = document.getElementById("resultsCount");
  const loadMoreBtn = document.getElementById("loadMoreBtn");
  const cat = activeCategory();
  const layout = appState.layoutMode;

  const items = getFilteredItems();
  const board = getSelectedItem("board")?.item;
  countEl.textContent = `${items.length} option${items.length === 1 ? "" : "s"}${appState.stockDateText ? ` · catalog ${appState.stockDateText}` : ""}`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No matching parts. Try resetting filters${appState.strictCompat ? " or turning off compatibility to see other layouts and sockets" : ""}.</p>
        <button type="button" class="btn-secondary" id="resetFiltersBtn">Reset Filters</button>
      </div>`;
    document.getElementById("resetFiltersBtn")?.addEventListener("click", () => {
      appState.searchQuery = "";
      appState.vendorFilter = "all";
      appState.pageLimit = PAGE_SIZE;
      Object.keys(appState.filters).forEach((k) => (appState.filters[k] = "all"));
      document.getElementById("searchInput").value = "";
      document.getElementById("vendorSelect").value = "all";
      renderContextualFilters();
      renderCatalog();
      document.getElementById("compatToggle").focus();
    });
    loadMoreBtn.hidden = true;
    return;
  }

  const currentSel = appState.selection[cat];
  const visible = items.slice(0, appState.pageLimit);

  function cardMarkup({ item, options }) {
    const picked = currentSel?.id === item.id;
    const remembered = picked && options.some((v) => v.label === currentSel.variantLabel)
      ? currentSel.variantLabel : appState.cardVariant.get(item.id);
    const selectedVar = options.find((v) => v.label === remembered)?.label
      || options.find((v) => variantLayouts(item, v).includes(layout))?.label || options[0].label;
    const flag = COUNTRY_FLAG[item.country] || "🇪🇺";

    const variantSelect =
      options.length > 1
        ? `<select class="variant-select" data-variant-for="${escHtml(item.id)}" aria-label="Option for ${escHtml(item.title)}">
             ${options
               .map(
                 (v) =>
                   `<option value="${escHtml(v.label)}" ${v.label === selectedVar ? "selected" : ""}>${escHtml(v.label)}</option>`
               )
               .join("")}
           </select>`
        : optionText(selectedVar) ? `<small class="option-label">${escHtml(selectedVar)}</small>` : "";

    const soundBtn =
      item.category === "switch"
        ? `<button type="button" class="btn-hear" data-hear-pack="" data-hear-id="${escHtml(item.id)}" aria-label="Hear sample for ${escHtml(item.title)}" title="Play real recorded switch sample" ${sound.muted ? "disabled" : ""}>🔊 Hear</button>`
        : "";

    const ytBtn =
      item.category === "switch" || item.category === "board"
        ? `<a class="btn-yt" data-yt-link href="${escHtml(youtubeSoundTestUrl(item, selectedVar))}" target="_blank" rel="noopener noreferrer" aria-label="YouTube sound test for ${escHtml(item.title)}" title="Watch real YouTube sound test">▶ Sound test</a>`
        : "";

    return `
      <article class="part-card" data-item-id="${escHtml(item.id)}">
        <div class="part-media">
          <img alt="" loading="lazy" decoding="async"/>
          <span class="vendor-badge">${flag} ${escHtml(item.vendor)}</span>
          <div class="palette-dots" title="Preview colour palette" aria-hidden="true" hidden></div>
          <span class="compat-warn-badge" hidden>Other layout, size or socket</span>
        </div>
        <div class="part-body">
          <h3 class="part-title" title="${escHtml(item.title)}">${escHtml(item.title)}</h3>
          <div class="part-tags"></div>
          ${variantSelect}
          <div class="part-actions">
            ${soundBtn}
            ${ytBtn}
            <a class="link-subtle" href="${escHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="View shop for ${escHtml(item.title)}">Shop ↗</a>
            <button type="button" data-pick-id="${escHtml(item.id)}" data-option="${escHtml(selectedVar)}"></button>
          </div>
        </div>
      </article>
    `;
  }
  grid.innerHTML = visible.map(cardMarkup).join("");

  // Keep the native select and focus in place. Only refresh details for the card that changed.
  function updateCard(card, variantLabel) {
    const item = resolveOption(appState.itemsById.get(card.dataset.itemId), variantLabel);
    const selected = appState.selection[cat];
    const picked = selected?.id === item.id && selected.variantLabel === variantLabel;
    card.classList.toggle("is-selected", picked);
    const pick = card.querySelector("[data-pick-id]");
    pick.dataset.option = variantLabel;
    pick.className = picked ? "btn-picked" : "btn-pick";
    pick.textContent = picked ? "✓ Selected" : "Select";
    pick.setAttribute("aria-label", `${picked ? "Selected, remove" : "Select"} ${item.title}`);
    pick.setAttribute("aria-pressed", String(picked));
    card.querySelector(".link-subtle").href = item.url;
    card.querySelector(".compat-warn-badge").hidden = isCompatible(item, board);
    card.querySelector(".part-tags").innerHTML = buildItemTags(item)
      .map((tag) => `<span class="tag-pill">${escHtml(tag)}</span>`).join("");

    const img = card.querySelector("img");
    const src = thumbUrl(item.image);
    if (img.dataset.photo !== src) {
      img.dataset.photo = src;
      delete img.dataset.retried;
      img.classList.remove("is-broken");
      img.parentElement.classList.remove("img-failed");
      img.parentElement.removeAttribute("aria-label");
      img.src = src;
    }
    const dots = card.querySelector(".palette-dots");
    if (["board", "keycap", "artisan", "deskmat", "cable", "wrist_rest"].includes(cat)) {
      const first = cat === "board" ? inferVariantTint(variantLabel) || item.palette.case : item.palette.alpha;
      dots.hidden = false;
      dots.innerHTML = [first, item.palette.mod, item.palette.accent]
        .map((color) => `<span style="background:${escHtml(color)}"></span>`).join("");
    }
    const hear = card.querySelector("[data-hear-pack]");
    if (hear) {
      const packId = resolvePackId(item.sound_pack || item.sound_profile);
      hear.dataset.hearPack = packId;
      hear.title = `Play real recorded sample (${SOUND_PACK_META[packId]?.short || packId})`;
    }
    const ytLink = card.querySelector("[data-yt-link]");
    if (ytLink) ytLink.href = youtubeSoundTestUrl(item, variantLabel);
  }

  for (const card of grid.children) {
    const pick = card.querySelector("[data-pick-id]");
    updateCard(card, pick.dataset.option);
    card.querySelector("select")?.addEventListener("change", (e) => {
      const variantLabel = e.target.value;
      const id = card.dataset.itemId;
      appState.cardVariant.set(id, variantLabel);
      if (card.classList.contains("is-selected")) {
        if (cat === "switch") sound.stopDemo();
        appState.selection[cat] = { id, variantLabel };
        saveStateLocal();
        renderStage();
      }
      updateCard(card, variantLabel);
    });

    pick.addEventListener("click", () => {
      const previous = grid.querySelector(".is-selected");
      const id = card.dataset.itemId;
      const variantLabel = pick.dataset.option;
      if (previous === card) {
        appState.selection[cat] = null;
        if (cat === "switch") sound.stopDemo();
      } else {
        appState.selection[cat] = { id, variantLabel };
        appState.cardVariant.set(id, variantLabel);
        if (cat === "switch") sound.playDemoSequence(activeSoundPack(), activeCaseMaterial());
        else sound.play(activeSoundPack(), "alpha", activeCaseMaterial());
      }
      if (previous && previous !== card) updateCard(previous, previous.querySelector("[data-pick-id]").dataset.option);
      updateCard(card, variantLabel);
      saveStateLocal();
      renderStage();
      renderStepTabs();
    });

    card.querySelector("[data-hear-pack]")?.addEventListener("click", (e) => {
      sound.playDemoSequence(e.currentTarget.dataset.hearPack, activeCaseMaterial());
    });
  }

  if (items.length > visible.length) {
    loadMoreBtn.hidden = false;
    loadMoreBtn.textContent = `Show more (${items.length - visible.length} remaining)`;
  } else {
    loadMoreBtn.hidden = true;
  }
}

function renderAll() {
  renderStage();
  renderStepTabs();
  renderContextualFilters();
  renderCatalog();
}

/** After the layout changes, move selected parts to an option that actually fits the new layout (if one exists). */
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
// Inspire Me / Curated Starter Presets
// ---------------------------------------------------------------------------

function applySurpriseBuild() {
  if (!appState.catalog) return;
  // One accidental tap must never wipe a build she has been working on
  if (SLOT_IDS.some((slot) => appState.selection[slot])) {
    const ok = window.confirm("Inspire Me will replace the parts you picked so far with a surprise build. Continue?");
    if (!ok) return;
  }
  const items = appState.catalog.items;
  const layout = appState.layoutMode;

  const boards = items.filter(
    (x) => x.category === "board" && x.form_factor !== "Alice / Split" &&
      x.variants.some((v) => variantLayouts(x, v).includes(layout) && (v.socket_type || x.socket_type) === "mx")
  );
  const switches = items.filter((x) => x.category === "switch" && x.socket_type === "mx");
  const keycaps = items.filter(
    (x) => x.category === "keycap" && x.layouts.includes(layout) && x.socket_type === "mx"
      && x.variants.every((v) => !v.form_factor)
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
// Modals (focus management, Escape, scroll lock)
// ---------------------------------------------------------------------------

const modalReturnFocus = new Map();

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modalReturnFocus.set(id, document.activeElement);
  modal.hidden = false;
  document.body.classList.add("modal-open");
  const card = modal.querySelector(".modal-card");
  if (card) card.scrollTop = 0;
  for (const el of document.querySelectorAll("body > header, body > main, body > aside")) el.inert = true;
  modal.querySelector("h2[tabindex], button")?.focus({ preventScroll: true });
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
  if (id === "welcomeModal") {
    try {
      sessionStorage.setItem(WELCOME_SEEN_KEY, "1");
    } catch {
      // private mode: fine, the modal just reappears next visit
    }
  }
  if (!document.querySelector(".modal-backdrop:not([hidden])")) {
    document.body.classList.remove("modal-open");
    for (const el of document.querySelectorAll("body > header, body > main, body > aside")) el.inert = false;
  }
  const back = modalReturnFocus.get(id);
  modalReturnFocus.delete(id);
  const target = back && back !== document.body && back.isConnected ? back : document.querySelector("[data-layout-mode].is-active");
  target?.focus({ preventScroll: true });
}

function openFinishModal() {
  const listEl = document.getElementById("finishPartsList");
  const noteInput = document.getElementById("personalNoteInput");
  const msgPreview = document.getElementById("whatsappPreviewText");
  const waBtn = document.getElementById("sendWhatsAppBtn");
  const lengthNote = document.getElementById("waLengthNote");

  listEl.innerHTML = SLOT_IDS.map((slot) => {
    const sel = getSelectedItem(slot);
    if (!sel) return "";
    const img = sel.item.image;
    const showVariant = optionText(sel.variantLabel);
    return `
        <div class="summary-row">
          <img src="${escHtml(thumbUrl(img, 120))}" alt="" class="summary-thumb" decoding="async"/>
          <div class="summary-info">
            <span class="summary-slot">${SLOT_LABELS[slot]}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${showVariant ? `${escHtml(sel.variantLabel)} · ` : ""}${escHtml(sel.item.vendor)} (${escHtml(sel.item.country)})</small>
          </div>
          <a href="${escHtml(sel.item.url)}" target="_blank" rel="noopener noreferrer" class="link-subtle" aria-label="Shop for ${escHtml(sel.item.title)}">Shop ↗</a>
        </div>`;
  }).join("");

  const warnings = getCompatWarnings();
  const warningBox = document.getElementById("finishWarnings");
  warningBox.hidden = !warnings.length;
  warningBox.textContent = warnings.join(" ");
  noteInput.maxLength = NOTE_MAX_CHARS;
  noteInput.value = appState.customNote;

  const refreshMsg = () => {
    document.getElementById("manualCopy").hidden = true;
    appState.customNote = cleanNote(noteInput.value);
    saveStateLocal();
    const payload = buildWhatsAppPayload();
    msgPreview.textContent = payload.text;
    if (payload.mode === "full") waBtn.removeAttribute("aria-describedby");
    else waBtn.setAttribute("aria-describedby", "waLengthNote");
    waBtn.href = buildWhatsAppUrl(payload.text);
    if (payload.tooLong) {
      lengthNote.hidden = false;
      lengthNote.textContent =
        "This build is so big that WhatsApp may cut the link short. Tap “Copy Text” and paste it into the chat to be safe.";
    } else if (payload.mode !== "full") {
      lengthNote.hidden = false;
      lengthNote.textContent = "Shortened a little so the WhatsApp link keeps working. “Copy Text” has the full details.";
    } else {
      lengthNote.hidden = true;
    }
  };

  noteInput.oninput = refreshMsg;
  refreshMsg();
  openModal("finishModal");
}

/** Clipboard with a fallback for http:// pages and older iOS Safari. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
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
    // Leave the full message or URL selected for manual copy.
  }
  ta.scrollIntoView({ block: "center" });
  return false;
}

function flashButton(btn, text, resetText) {
  btn.textContent = text;
  clearTimeout(btn._flashTimer);
  btn._flashTimer = setTimeout(() => (btn.textContent = resetText), 2000);
}

/** Broken product photo -> friendly placeholder instead of a broken-image icon. */
function installImageFallback() {
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.retried !== "1" && img.src.includes("width=")) {
        // the resized CDN variant failed: retry once with the original URL before giving up
        img.dataset.retried = "1";
        img.src = img.src.replace(/([?&])width=\d+&?/, "$1").replace(/[?&]$/, "");
        return;
      }
      img.classList.add("is-broken");
      img.closest(".part-media, .mood-thumb")?.classList.add("img-failed");
      if (img.closest(".part-media, .mood-thumb")) img.parentElement.setAttribute("aria-label", "Photo unavailable");
    },
    true
  );
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function showFatalError(message) {
  const grid = document.getElementById("catalogGrid");
  document.getElementById("preview").hidden = true;
  document.getElementById("build").hidden = true;
  document.querySelector(".toolbar-card").hidden = true;
  document.querySelectorAll(".header-actions button").forEach((btn) => { btn.disabled = true; });
  if (grid) grid.innerHTML = `<div class="empty-state" role="alert"><p>${escHtml(message)}</p><a href="">Reload workshop</a></div>`;
  const badge = document.getElementById("catalogBadge");
  if (badge) badge.textContent = "Catalog unavailable";
}

async function init() {
  installImageFallback();

  // Load config & catalog
  try {
    const cfgResp = await fetch("./config.json");
    if (cfgResp.ok) {
      appState.config = { ...DEFAULT_CONFIG, ...(await cfgResp.json()) };
    }
  } catch {
    // default config
  }

  appState.layoutMode = LAYOUTS.includes(appState.config.defaultLayout) ? appState.config.defaultLayout : "ANSI";

  // Apply config text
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
    showFatalError(
      "Could not load the parts catalog. Check your connection and reload the page."
    );
    return;
  }

  appState.itemsById.clear();
  for (const it of appState.catalog.items) {
    appState.itemsById.set(it.id, it);
  }
  if (appState.catalog.generated_at) {
    const d = new Date(appState.catalog.generated_at);
    if (!Number.isNaN(d.getTime())) {
      appState.stockDateText = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    }
  }

  // Populate vendor select
  const vendorSelect = document.getElementById("vendorSelect");
  vendorSelect.innerHTML =
    `<option value="all">All ${appState.catalog.vendor_count} EU Shops</option>` +
    appState.catalog.vendors.map((v) => `<option value="${escHtml(v)}">${escHtml(v)}</option>`).join("");

  document.getElementById("catalogBadge").textContent =
    `${appState.catalog.items.length.toLocaleString()} parts · ${appState.catalog.vendor_count} EU shops`;

  // Initialize 2D keyboard preview
  preview = new KeyboardPreview(document.getElementById("keyboardCanvasWrap"), playKey);

  // Restore saved or shared build
  const restored = loadStateFromHashOrLocal();
  reconcileVariantsForLayout();
  if (!restored) {
    // Show welcome gift modal on first visit
    let seenWelcome = null;
    try {
      seenWelcome = sessionStorage.getItem(WELCOME_SEEN_KEY);
    } catch {
      seenWelcome = null;
    }
    if (!seenWelcome) openModal("welcomeModal");
  }

  // Sync layout toggle UI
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

  // Stage mode toggle and recovery from unavailable WebGL or module downloads
  const syncStageButtons = () =>
    document.querySelectorAll("[data-stage-mode]").forEach((b) => {
      const on = b.dataset.stageMode === appState.stageMode;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  syncStageButtons();

  // Full first-run reset: clears saved build, filters, audio, 3D scene, URL hash, and reopens welcome note
  const resetEverything = () => {
    const ok = window.confirm("Reset everything and start over like the first visit?");
    if (!ok) return;

    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem("dream_keeb_christmas_v1");
    } catch {
      // ignore storage errors
    }
    try {
      sessionStorage.removeItem(WELCOME_SEEN_KEY);
      sessionStorage.removeItem("keeb_welcome_seen");
    } catch {
      // ignore storage errors
    }
    if (window.location.hash) {
      try {
        history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch {
        // ignore history errors
      }
    }

    sound.stopDemo();
    const muteBtnEl = document.getElementById("muteSoundBtn");
    if (window.AudioContext || window.webkitAudioContext) {
      sound.muted = false;
      muteBtnEl.textContent = "🔊 Sound On";
      muteBtnEl.setAttribute("aria-pressed", "true");
    }

    latest3dBuild = null;
    if (!loading3d) {
      preview3d?.dispose();
      preview3d = null;
    }

    appState.activeStep = "board";
    appState.activeExtraTab = "deskmat";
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

    document.getElementById("typingTestInput").value = "";
    document.getElementById("searchInput").value = "";
    vendorSelect.value = "all";
    document.getElementById("compatToggle").checked = true;
    document.getElementById("personalNoteInput").value = "";
    document.getElementById("manualCopy").hidden = true;

    const finishModal = document.getElementById("finishModal");
    if (finishModal && !finishModal.hidden) closeModal("finishModal");

    syncLayoutButtons();
    syncStageButtons();
    renderAll();

    for (const id of ["stepTabs", "buildDockSlots", "stageMetaBadges"]) {
      const el = document.getElementById(id);
      if (el) el.scrollLeft = 0;
    }
    window.scrollTo(0, 0);
    openModal("welcomeModal");
  };
  document.querySelectorAll("[data-stage-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.stageMode = btn.dataset.stageMode;
      syncStageButtons();
      renderStage();
    });
  });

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

  document.getElementById("zoomKeysBtn").addEventListener("click", (e) => {
    const wrap = document.getElementById("keyboardCanvasWrap");
    const zoomed = wrap.classList.toggle("is-zoomed");
    e.currentTarget.setAttribute("aria-pressed", String(zoomed));
    e.currentTarget.textContent = zoomed ? "Fit keys" : "Zoom keys";
  });

  // Start decoding on touch-down so the first tap can use the recording on release.
  document.querySelector(".keyboard-stage-body").addEventListener("pointerdown", (event) => {
    if (event.target.closest(".kb-key, .kb3d-canvas")) sound.prepare(activeSoundPack());
  });

  // Interactive typing test input
  const typingInput = document.getElementById("typingTestInput");
  typingInput.addEventListener("focus", () => sound.prepare(activeSoundPack()));
  const italianCodes = { "è": "BracketLeft", "ì": "Equal", "ò": "Semicolon", "à": "Quote", "ù": "Backslash" };
  let physicalInput = false;
  typingInput.addEventListener("keydown", (e) => {
    physicalInput = Boolean(e.code && e.key !== "Unidentified");
    // Held keys auto-repeat dozens of times per second: one click per physical press is what a real board does
    if (e.repeat || e.isComposing || (e.ctrlKey && !e.getModifierState("AltGraph")) || e.metaKey) return;
    if (!e.code || e.key === "Unidentified" || e.key === "Tab") return;
    typeKey(e.code);
  });

  typingInput.addEventListener("keyup", () => { physicalInput = false; });
  typingInput.addEventListener("blur", () => { physicalInput = false; });
  // Software keyboards often emit only input events, without a physical key code.
  typingInput.addEventListener("input", (e) => {
    if (e.isComposing || e.inputType !== "insertText" || !e.data || physicalInput) return;
    const code = e.data === " " ? "Space"
      : /^[a-z]$/i.test(e.data) ? `Key${e.data.toUpperCase()}`
      : /^[0-9]$/.test(e.data) ? `Digit${e.data}`
      : appState.layoutMode === "ISO-IT" ? italianCodes[e.data.toLowerCase()] : "";
    typeKey(code);
  });

  // Sound mute toggle
  const muteBtn = document.getElementById("muteSoundBtn");
  if (!(window.AudioContext || window.webkitAudioContext)) {
    sound.muted = true;
    muteBtn.textContent = "Sound unavailable";
    muteBtn.disabled = true;
    muteBtn.setAttribute("aria-pressed", "false");
  }
  muteBtn.addEventListener("click", () => {
    sound.muted = !sound.muted;
    if (!sound.muted) sound.prepare(activeSoundPack());
    muteBtn.textContent = sound.muted ? "🔇 Sound Off" : "🔊 Sound On";
    muteBtn.setAttribute("aria-pressed", String(!sound.muted));
    document.querySelectorAll("[data-hear-pack]").forEach((btn) => { btn.disabled = sound.muted; });
  });

  // Search, vendor, compatibility toggle
  document.getElementById("searchInput").value = "";
  document.getElementById("compatToggle").checked = appState.strictCompat;
  document.getElementById("searchInput").addEventListener("input", (e) => {
    appState.searchQuery = e.target.value;
    appState.pageLimit = PAGE_SIZE;
    renderCatalog();
  });
  vendorSelect.addEventListener("change", (e) => {
    appState.vendorFilter = e.target.value;
    appState.pageLimit = PAGE_SIZE;
    renderCatalog();
  });
  document.getElementById("compatToggle").addEventListener("change", (e) => {
    appState.strictCompat = e.target.checked;
    appState.pageLimit = PAGE_SIZE;
    renderCatalog();
  });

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

  // Surprise / Inspire me & Full Reset buttons
  document.getElementById("inspireBtn").addEventListener("click", applySurpriseBuild);
  document.getElementById("resetAllBtn").addEventListener("click", resetEverything);

  // Welcome modal
  document.getElementById("startBuildingBtn").addEventListener("click", () => closeModal("welcomeModal"));
  document.getElementById("openGiftNoteBtn").addEventListener("click", () => openModal("welcomeModal"));

  // Finish modal open/close & copy buttons
  document.getElementById("finishBuildBtn").addEventListener("click", openFinishModal);
  document.getElementById("closeFinishModalBtn").addEventListener("click", () => closeModal("finishModal"));

  document.getElementById("copyMessageBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyMessageBtn");
    // Copy the full message (not the length-limited WhatsApp version)
    const ok = await copyToClipboard(buildWhatsAppMessage("full"));
    flashButton(btn, ok ? "✓ Copied Message!" : "Select the text above & copy", "📋 Copy Text");
  });

  document.getElementById("copyLinkBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyLinkBtn");
    const ok = await copyToClipboard(encodeShareUrl());
    flashButton(btn, ok ? "✓ Build Link Copied!" : "Copy the link above", "🔗 Copy Build Link");
  });

  // Backdrop click + Escape close modals
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });
  document.addEventListener("keydown", (e) => {
    const open = Array.from(document.querySelectorAll(".modal-backdrop:not([hidden])"));
    if (!open.length) return;
    const top = open[open.length - 1];
    if (e.key === "Escape") {
      e.preventDefault();
      closeModal(top.id);
      return;
    }
    if (e.key === "Tab") {
      // keep Tab inside the dialog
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
