import { KeyboardPreview } from "./keyboard-preview.js";
import { SwitchSoundEngine } from "./sound-engine.js";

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
  cable: "Coiled Cable",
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
  cable: "Cavo a Spirale",
  wrist_rest: "Poggiapolsi",
  stabilizer: "Stabilizzatori",
};
const PAGE_SIZE = 36;
// wa.me links break (or get silently truncated) once the encoded URL gets long; stay below ~4 KB URL limits
const WHATSAPP_MAX_ENCODED = 3000;
const NOTE_MAX_CHARS = 300;

const DEFAULT_CONFIG = {
  appTitle: "Build Your Dream Keyboard",
  subtitle: "Buon Natale, Patatina — scegli ogni dettaglio, prova il suono dei tasti e mandami la tua creazione.",
  recipientName: "",
  welcomeTitle: "Buon Natale! 🎄✨",
  welcomeMessage:
    "Invece di provare a indovinare i tuoi switch, colori o keycap preferiti, ho creato questo piccolo laboratorio tutto per te, Piccolina! Puoi abbinare qualsiasi base, switch, keycap e accessorio da veri negozi europei (inclusa Yunzii) e provarne persino il suono. Quando sei soddisfatta, premi il pulsante in fondo per mandarmi tutto su WhatsApp!",
  defaultLayout: "ANSI",
  whatsappPhone: "",
  whatsappHeader: "🎄✨ La mia tastiera meccanica dei sogni! ✨⌨️",
  whatsappFooter: "Pronta a costruirla insieme! 🎁🐾 — la tua Micetta",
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
  { id: "cable", label: "Coiled Cables" },
  { id: "wrist_rest", label: "Wrist Rests" },
  { id: "stabilizer", label: "Stabilizers" },
];

const appState = {
  config: { ...DEFAULT_CONFIG },
  catalog: null,
  itemsById: new Map(),
  activeStep: "board",
  activeExtraTab: "deskmat",
  stageMode: "keyboard", // "keyboard" | "moodboard"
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
  pageLimit: 36,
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
  caseColorOverride: null,
  customNote: "",
  cardVariant: new Map(), // item id -> option the user is looking at (kept across re-renders)
  stockDateText: "",
};

const sound = new SwitchSoundEngine();
let preview = null;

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

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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

const SOCKET_NAMES = { mx: "MX", low_profile: "low-profile" };

function getSelectedItem(slot) {
  const sel = appState.selection[slot];
  if (!sel) return null;
  const item = appState.itemsById.get(sel.id);
  if (!item) return null;
  return { item, variantLabel: sel.variantLabel || item.variants?.[0]?.label || "Standard" };
}

function getSelectedImage(slot) {
  const data = getSelectedItem(slot);
  if (!data) return "";
  const v = (data.item.variants || []).find((x) => x.label === data.variantLabel);
  return v?.image || data.item.image || "";
}

function activeSoundProfile() {
  const sw = getSelectedItem("switch");
  return sw?.item?.sound_profile || "creamy";
}

function activeCaseMaterial() {
  const b = getSelectedItem("board");
  return b?.item?.material || "aluminum";
}

function isCompatible(item) {
  const layout = appState.layoutMode;
  const boardSel = getSelectedItem("board")?.item;

  if (item.category === "board") {
    return (item.layouts || []).includes(layout);
  }
  if (item.category === "keycap") {
    const layoutOk = (item.layouts || []).includes(layout);
    const socketOk = !boardSel || !item.socket_type || item.socket_type === boardSel.socket_type;
    return layoutOk && socketOk;
  }
  if (item.category === "switch") {
    if (!boardSel) return true;
    return !item.socket_type || item.socket_type === boardSel.socket_type;
  }
  return true;
}

function getCompatWarnings() {
  const warnings = [];
  const layout = appState.layoutMode;
  const boardSel = getSelectedItem("board");
  const kcSel = getSelectedItem("keycap");
  const board = boardSel?.item;
  const sw = getSelectedItem("switch")?.item;
  const kc = kcSel?.item;
  const socket = (t) => SOCKET_NAMES[t] || t || "unknown";

  const optionFits = (sel) => {
    const v = (sel.item.variants || []).find((x) => x.label === sel.variantLabel);
    return variantLayouts(sel.item, v).includes(layout);
  };

  if (board && !(board.layouts || []).includes(layout)) {
    warnings.push(`Your board is ${board.layouts.join("/")} only (not ${layout}).`);
  } else if (boardSel && !optionFits(boardSel)) {
    warnings.push(`The board option “${boardSel.variantLabel}” is not a ${layout} layout.`);
  }
  if (kc && !(kc.layouts || []).includes(layout)) {
    warnings.push(`Your keycap set is ${kc.layouts.join("/")} only, so it may lack ${layout} legends.`);
  } else if (kcSel && !optionFits(kcSel)) {
    warnings.push(`The keycap option “${kcSel.variantLabel}” is not a ${layout} kit.`);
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
    ["blue", "#688EB8"],
    ["navy", "#273752"],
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
  appState.caseColorOverride = HEX_COLOR_RE.test(parsed.caseColorOverride || "") ? parsed.caseColorOverride : null;
  if (typeof parsed.customNote === "string") appState.customNote = parsed.customNote.slice(0, NOTE_MAX_CHARS);
}

function saveStateLocal() {
  try {
    const payload = {
      layoutMode: appState.layoutMode,
      selection: appState.selection,
      caseColorOverride: appState.caseColorOverride,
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
      let json;
      try {
        json = fromBase64Url(encoded);
      } catch {
        json = decodeURIComponent(Array.from(atob(encoded), (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""));
      }
      const parsed = JSON.parse(json);
      if (parsed && typeof parsed === "object") {
        applyRestoredState({
          layoutMode: parsed.l,
          selection: parsed.s,
          caseColorOverride: parsed.c,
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
  const compact = { l: appState.layoutMode, s: {}, c: appState.caseColorOverride };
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
  const shorten = (text, max) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);

  for (const slot of SLOT_IDS) {
    const sel = getSelectedItem(slot);
    if (!sel) continue;
    const { item, variantLabel } = sel;
    const hasOption = variantLabel && variantLabel !== "Standard" && (item.variants || []).length > 1;
    const title = mode === "minimal" ? shorten(item.title, 48) : item.title;
    const option = hasOption ? shorten(variantLabel, mode === "full" ? 120 : 60) : "";
    if (mode === "full") {
      lines.push(`${slotEmoji[slot]} ${WHATSAPP_SLOT_LABELS[slot]}: ${title}${option ? ` — Opzione: ${option}` : ""}`);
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
    lines.push(`💌 Nota: "${note}"`);
    lines.push("");
  }

  lines.push(appState.config.whatsappFooter || DEFAULT_CONFIG.whatsappFooter);
  return lines.join("\n");
}

/** Pick the richest message that still fits a safe wa.me URL length. */
function buildWhatsAppPayload() {
  const modes = ["full", "compact", "minimal"];
  for (const mode of modes) {
    const text = buildWhatsAppMessage(mode);
    if (encodeURIComponent(text).length <= WHATSAPP_MAX_ENCODED || mode === "minimal") {
      return { text, mode, tooLong: encodeURIComponent(text).length > WHATSAPP_MAX_ENCODED };
    }
  }
  return { text: buildWhatsAppMessage("minimal"), mode: "minimal", tooLong: true };
}

function buildWhatsAppUrl(text) {
  const encoded = encodeURIComponent(text ?? buildWhatsAppPayload().text);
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

  return appState.catalog.items.filter((item) => {
    if (item.category !== cat) return false;
    if (appState.strictCompat && !isCompatible(item)) return false;
    if (vf !== "all" && item.vendor !== vf) return false;

    if (q) {
      const hay = `${item.title} ${item.brand} ${item.vendor} ${(item.themes || []).join(" ")} ${item.profile || ""} ${item.form_factor || ""} ${item.switch_type || ""} ${item.sound_profile || ""} ${item.mount_style || ""} ${(item.variants || []).map((v) => v.label).join(" ")}`.toLowerCase();
      // every word must match somewhere ("yunzii pink" finds a pink Yunzii board, in any order)
      if (!q.split(/\s+/).every((word) => hay.includes(word))) return false;
    }

    if (cat === "board") {
      if (f.formFactor !== "all" && item.form_factor !== f.formFactor) return false;
      if (f.boardStyle === "barebone" && !item.barebone_option) return false;
      if (f.boardStyle === "yunzii" && item.vendor_id !== "yunzii") return false;
      if (f.boardStyle === "sandwich_acrylic" && item.mount_style !== "sandwich" && !item.translucent) return false;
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
  });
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
    const styleParts = [board.build_type === "barebone" ? "Barebone Kit" : "Hotswap Board"];
    if (board.mount_style === "sandwich") styleParts.push("Sandwich Mount");
    else if (board.mount_style && board.mount_style !== "unspecified") styleParts.push(`${board.mount_style} mount`);
    if (board.translucent) styleParts.push("Translucent / Ice");
    else if (board.material && board.material !== "unspecified") styleParts.push(board.material);
    badges.push(`<span class="meta-pill">${escHtml(styleParts.join(" · "))}</span>`);
  }
  if (sw) {
    const feel = SOUND_DESCRIPTIONS[sw.sound_profile] || sw.sound_profile;
    badges.push(
      `<span class="meta-pill is-sound">🔊 ${escHtml(feel)}${sw.actuation_g ? ` (${sw.actuation_g}g)` : ""}</span>`
    );
  }
  metaEl.innerHTML = badges.join("");

  // Toggle 2D Keyboard vs Photo Moodboard
  const kbWrap = document.getElementById("keyboardCanvasWrap");
  const moodWrap = document.getElementById("moodboardWrap");
  if (appState.stageMode === "keyboard") {
    kbWrap.hidden = false;
    moodWrap.hidden = true;
    preview.render({
      layoutMode: appState.layoutMode,
      board,
      keycap,
      artisan,
      deskmat,
      cable,
      wristRest,
      caseColorOverride: appState.caseColorOverride,
    });
  } else {
    kbWrap.hidden = true;
    moodWrap.hidden = false;
    renderMoodboard(moodWrap);
  }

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
  const slots = [
    ["board", "Board / Kit"],
    ["switch", "Switches"],
    ["keycap", "Keycaps"],
    ["artisan", "Artisan Esc"],
    ["deskmat", "Deskmat"],
    ["cable", "Coiled Cable"],
    ["wrist_rest", "Wrist Rest"],
    ["stabilizer", "Stabilizers"],
  ];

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
      const img = getSelectedImage(slot);
      return `
        <button type="button" class="mood-card" data-jump-slot="${slot}">
          <div class="mood-thumb"><img src="${escHtml(thumbUrl(img, 480))}" alt="${escHtml(sel.item.title)}" loading="lazy" decoding="async"/></div>
          <div class="mood-info">
            <span class="mood-slot">${label}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${escHtml(sel.item.vendor)}</small>
          </div>
        </button>`;
    })
    .join("");

  container.innerHTML = `<div class="moodboard-grid">${cards}</div>`;
  container.querySelectorAll("[data-jump-slot]").forEach((btn) => {
    btn.addEventListener("click", () => jumpToSlot(btn.dataset.jumpSlot));
  });
}

function jumpToSlot(slot) {
  if (["deskmat", "cable", "wrist_rest", "stabilizer"].includes(slot)) {
    appState.activeStep = "extras";
    appState.activeExtraTab = slot;
  } else {
    appState.activeStep = slot;
  }
  appState.pageLimit = PAGE_SIZE;
  // A leftover search from another step would silently hide everything here
  appState.searchQuery = "";
  const searchEl = document.getElementById("searchInput");
  if (searchEl) searchEl.value = "";
  renderAll();
  document.getElementById("catalogSection")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function clearSlot(slot) {
  appState.selection[slot] = null;
  if (slot === "board") appState.caseColorOverride = null;
  saveStateLocal();
  renderAll();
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
    ["stabilizer", "Stabs"],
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
      const img = sel ? getSelectedImage(slot) : "";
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
      ? "Pick parts to finish ✨"
      : corePicked === 3
        ? `I'm Done! Send Build (${pickedCount} parts) 🎁`
        : `I'm Done (${pickedCount} picked) 🎁`;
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

  const activeTab = nav.querySelector(".is-active");
  if (activeTab) {
    // center the active tab (innerHTML rebuild resets the scroll position of the bar)
    nav.scrollLeft = Math.max(0, activeTab.offsetLeft - (nav.clientWidth - activeTab.offsetWidth) / 2);
  }

  nav.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.activeStep = btn.dataset.step;
      appState.searchQuery = "";
      appState.pageLimit = PAGE_SIZE;
      const searchEl = document.getElementById("searchInput");
      if (searchEl) searchEl.value = "";
      renderAll();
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
    extraBar.querySelectorAll("[data-extra-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        appState.activeExtraTab = b.dataset.extraTab;
        appState.pageLimit = PAGE_SIZE;
        renderCatalog();
        renderStepTabs();
      });
    });
  } else {
    extraBar.hidden = true;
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
          `<button type="button" class="chip-btn ${f[groupKey] === val ? "is-active" : ""}" data-fkey="${groupKey}" data-fval="${val}" aria-pressed="${f[groupKey] === val}">${lbl}</button>`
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
        ["sandwich_acrylic", "Sandwich & Translucent / Ice"],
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
        ["Cherry", "Cherry"],
        ["MOA", "MOA (Cute Rounded)"],
        ["XDA", "XDA"],
        ["OEM", "OEM"],
        ["SA", "SA (High Sculpted)"],
        ["KAT", "KAT"],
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

  bar.querySelectorAll("[data-fkey]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.filters[btn.dataset.fkey] = btn.dataset.fval;
      appState.pageLimit = PAGE_SIZE;
      renderContextualFilters();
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
    if (item.translucent) tags.push("Translucent");
    else if (item.profile_height === "high") tags.push("High-Profile");
    if (item.has_knob) tags.push("Knob");
    if (item.wireless) tags.push("Wireless");
  } else if (item.category === "switch") {
    tags.push(item.switch_type ? item.switch_type[0].toUpperCase() + item.switch_type.slice(1) : "");
    tags.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    if (item.actuation_g) tags.push(`${item.actuation_g}g`);
    if (item.factory_lubed) tags.push("Factory Lubed");
  } else if (item.category === "keycap") {
    tags.push(`${item.profile} Profile`);
    if ((item.layouts || []).includes("ISO-IT")) tags.push("ISO-IT ✓");
    tags.push(item.material);
    if (item.shine_through) tags.push("Shine-Through");
  } else if (item.category === "artisan") {
    tags.push("1u Esc Accent");
  }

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

  // Keep keyboard focus on the same control across the re-render (otherwise Tab order restarts at the page top)
  const focused = document.activeElement;
  let focusSelector = "";
  if (focused && grid.contains(focused)) {
    const d = focused.dataset;
    if (d.pickId) focusSelector = `[data-pick-id="${CSS.escape(d.pickId)}"]`;
    else if (d.variantFor) focusSelector = `[data-variant-for="${CSS.escape(d.variantFor)}"]`;
    else if (d.hearId) focusSelector = `[data-hear-id="${CSS.escape(d.hearId)}"]`;
  }

  const items = getFilteredItems();
  countEl.textContent = `${items.length} option${items.length === 1 ? "" : "s"} in stock${appState.stockDateText ? ` (checked ${appState.stockDateText})` : ""}`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No parts match those exact filters right now.</p>
        <button type="button" class="btn-secondary" id="resetFiltersBtn">Reset Filters</button>
      </div>`;
    document.getElementById("resetFiltersBtn")?.addEventListener("click", () => {
      appState.searchQuery = "";
      appState.vendorFilter = "all";
      appState.strictCompat = false;
      Object.keys(appState.filters).forEach((k) => (appState.filters[k] = "all"));
      document.getElementById("searchInput").value = "";
      document.getElementById("vendorSelect").value = "all";
      document.getElementById("compatToggle").checked = false;
      renderAll();
    });
    loadMoreBtn.hidden = true;
    return;
  }

  const visible = items.slice(0, appState.pageLimit);
  const currentSel = appState.selection[cat];

  grid.innerHTML = visible
    .map((item) => {
      const isSelected = currentSel?.id === item.id;
      const options = appState.strictCompat ? variantsForLayout(item, layout) : item.variants || [];
      const remembered = isSelected ? currentSel.variantLabel : appState.cardVariant.get(item.id);
      const selectedVar = options.some((v) => v.label === remembered)
        ? remembered
        : pickVariantLabel(item, layout, options[0]?.label);
      const activeVarObj = (item.variants || []).find((v) => v.label === selectedVar);
      const displayImg = activeVarObj?.image || item.image;
      const tags = buildItemTags(item);
      const flag = COUNTRY_FLAG[item.country] || "🇪🇺";
      const compat = isCompatible(item);

      const paletteDots =
        item.palette && ["board", "keycap", "artisan", "deskmat", "cable"].includes(item.category)
          ? `<div class="palette-dots" title="Preview colour palette" aria-hidden="true">
               <span style="background:${escHtml(item.palette.alpha)}"></span>
               <span style="background:${escHtml(item.palette.mod)}"></span>
               <span style="background:${escHtml(item.palette.accent)}"></span>
             </div>`
          : "";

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
          : "";

      const soundBtn =
        item.category === "switch"
          ? `<button type="button" class="btn-hear" data-hear-profile="${escHtml(item.sound_profile)}" data-hear-id="${escHtml(item.id)}" title="Preview switch sound">🔊 Hear</button>`
          : "";

      return `
        <article class="part-card ${isSelected ? "is-selected" : ""}" data-item-id="${escHtml(item.id)}">
          <div class="part-media">
            <img src="${escHtml(thumbUrl(displayImg))}" alt="${escHtml(item.title)}" loading="lazy" decoding="async"/>
            <span class="vendor-badge">${flag} ${escHtml(item.vendor)}</span>
            ${paletteDots}
            ${!compat ? `<span class="compat-warn-badge">Other layout / socket</span>` : ""}
          </div>
          <div class="part-body">
            <h3 class="part-title" title="${escHtml(item.title)}">${escHtml(item.title)}</h3>
            <div class="part-tags">
              ${tags.map((t) => `<span class="tag-pill">${escHtml(t)}</span>`).join("")}
            </div>
            ${variantSelect}
            <div class="part-actions">
              ${soundBtn}
              <a class="link-subtle" href="${escHtml(item.url)}" target="_blank" rel="noopener noreferrer">View shop ↗</a>
              <button type="button" class="${isSelected ? "btn-picked" : "btn-pick"}" data-pick-id="${escHtml(item.id)}" aria-pressed="${isSelected}">
                ${isSelected ? "✓ Selected" : "Select"}
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");

  // Bind card events
  grid.querySelectorAll("[data-pick-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.pickId;
      const item = appState.itemsById.get(id);
      if (!item) return;
      const card = btn.closest(".part-card");
      const selEl = card?.querySelector(".variant-select");
      const variantLabel = selEl ? selEl.value : pickVariantLabel(item, appState.layoutMode, "");

      if (appState.selection[item.category]?.id === id) {
        // Deselect if clicking again
        appState.selection[item.category] = null;
        if (item.category === "board") appState.caseColorOverride = null;
      } else {
        appState.selection[item.category] = { id, variantLabel };
        appState.cardVariant.set(id, variantLabel);
        if (item.category === "board") {
          appState.caseColorOverride = inferVariantTint(variantLabel);
        }
        if (item.category === "switch") {
          sound.playDemoSequence(item.sound_profile, activeCaseMaterial());
        } else {
          sound.play(activeSoundProfile(), "alpha", activeCaseMaterial());
        }
      }
      saveStateLocal();
      renderStage();
      renderStepTabs();
      renderCatalog();
    });
  });

  grid.querySelectorAll("[data-variant-for]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const id = sel.dataset.variantFor;
      const item = appState.itemsById.get(id);
      if (!item) return;
      const variantLabel = sel.value;
      appState.cardVariant.set(id, variantLabel);
      const vObj = (item.variants || []).find((v) => v.label === variantLabel);
      const card = sel.closest(".part-card");
      const img = card?.querySelector(".part-media img");
      if (img) {
        img.classList.remove("is-broken");
        img.closest(".part-media")?.classList.remove("img-failed");
        img.src = thumbUrl(vObj?.image || item.image);
      }
      // Only touch the build if this exact part is already part of it. Previously merely browsing the option
      // list silently selected the part, so the next "Select" click *removed* it again.
      if (appState.selection[item.category]?.id === id) {
        appState.selection[item.category] = { id, variantLabel };
        if (item.category === "board") appState.caseColorOverride = inferVariantTint(variantLabel);
        saveStateLocal();
        renderStage();
      }
    });
  });

  grid.querySelectorAll("[data-hear-profile]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      sound.playDemoSequence(btn.dataset.hearProfile, activeCaseMaterial());
    });
  });

  if (items.length > visible.length) {
    loadMoreBtn.hidden = false;
    loadMoreBtn.textContent = `Show more (${items.length - visible.length} remaining)`;
  } else {
    loadMoreBtn.hidden = true;
  }

  if (focusSelector) grid.querySelector(focusSelector)?.focus({ preventScroll: true });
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
      if (slot === "board") appState.caseColorOverride = inferVariantTint(better) || appState.caseColorOverride;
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
    (x) => x.category === "board" && (x.layouts || []).includes(layout) && x.socket_type === "mx"
  );
  const switches = items.filter((x) => x.category === "switch" && x.socket_type === "mx");
  const keycaps = items.filter(
    (x) => x.category === "keycap" && (x.layouts || []).includes(layout) && x.socket_type === "mx"
  );
  const cuteKeycaps = keycaps.filter((x) => (x.themes || []).some((t) => ["cat", "bear", "cute", "pastel", "botanical"].includes(t)));
  const artisans = items.filter((x) => x.category === "artisan");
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
    appState.selection[slot] = it ? { id: it.id, variantLabel: pickVariantLabel(it, layout, "") } : null;
  }
  const b = choice.board;
  appState.caseColorOverride = b ? inferVariantTint(appState.selection.board.variantLabel) : null;

  saveStateLocal();
  renderAll();
  sound.playDemoSequence(activeSoundProfile(), activeCaseMaterial());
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
  const first = modal.querySelector("button:not([hidden]), a[href], textarea, input, select");
  // focus the primary action without making the page jump
  requestAnimationFrame(() => first?.focus({ preventScroll: true }));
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
  }
  const back = modalReturnFocus.get(id);
  modalReturnFocus.delete(id);
  if (back && typeof back.focus === "function" && document.contains(back)) back.focus({ preventScroll: true });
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
    const img = getSelectedImage(slot);
    const showVariant = sel.variantLabel && sel.variantLabel !== "Standard" && (sel.item.variants || []).length > 1;
    return `
        <div class="summary-row">
          <img src="${escHtml(thumbUrl(img, 120))}" alt="" class="summary-thumb" decoding="async"/>
          <div class="summary-info">
            <span class="summary-slot">${SLOT_LABELS[slot]}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${showVariant ? `${escHtml(sel.variantLabel)} · ` : ""}${escHtml(sel.item.vendor)} (${escHtml(sel.item.country)})</small>
          </div>
          <a href="${escHtml(sel.item.url)}" target="_blank" rel="noopener noreferrer" class="link-subtle">Shop ↗</a>
        </div>`;
  }).join("");

  noteInput.maxLength = NOTE_MAX_CHARS;
  noteInput.value = appState.customNote;

  const refreshMsg = () => {
    appState.customNote = noteInput.value.slice(0, NOTE_MAX_CHARS);
    saveStateLocal();
    const payload = buildWhatsAppPayload();
    msgPreview.textContent = payload.text;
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
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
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
      img.closest(".part-media, .mood-thumb, .summary-thumb-wrap")?.classList.add("img-failed");
      img.alt = img.alt || "Photo unavailable";
    },
    true
  );
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function showFatalError(message) {
  const grid = document.getElementById("catalogGrid");
  if (grid) grid.innerHTML = `<div class="empty-state"><p>${message}</p></div>`;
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
    appState.catalog = await catResp.json();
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
  preview = new KeyboardPreview(document.getElementById("keyboardCanvasWrap"), (kind) => {
    sound.play(activeSoundProfile(), kind, activeCaseMaterial());
  });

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
      appState.layoutMode = btn.dataset.layoutMode;
      syncLayoutButtons();
      reconcileVariantsForLayout();
      appState.pageLimit = PAGE_SIZE;
      saveStateLocal();
      renderAll();
    });
  });

  // Stage mode toggle (2D Keyboard vs Photo Moodboard)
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

  // Interactive typing test input
  const typingInput = document.getElementById("typingTestInput");
  typingInput.addEventListener("keydown", (e) => {
    // Held keys auto-repeat dozens of times per second: one click per physical press is what a real board does
    if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey) return;
    const kind = preview.triggerCode(e.code) || (e.code === "Space" ? "space" : "alpha");
    sound.play(activeSoundProfile(), kind, activeCaseMaterial());
  });

  // Sound mute toggle
  const muteBtn = document.getElementById("muteSoundBtn");
  muteBtn.addEventListener("click", () => {
    sound.muted = !sound.muted;
    muteBtn.textContent = sound.muted ? "🔇 Sound Off" : "🔊 Sound On";
    muteBtn.setAttribute("aria-pressed", String(sound.muted));
  });

  // Search, vendor, compatibility toggle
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
    appState.pageLimit += PAGE_SIZE;
    renderCatalog();
  });

  // Surprise / Inspire me button
  document.getElementById("inspireBtn").addEventListener("click", applySurpriseBuild);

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
    flashButton(btn, ok ? "✓ Build Link Copied!" : "Could not copy", "🔗 Copy Build Link");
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
      const focusables = Array.from(top.querySelectorAll("button:not([disabled]), a[href], textarea, input, select")).filter(
        (el) => !el.hidden && el.offsetParent !== null
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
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
