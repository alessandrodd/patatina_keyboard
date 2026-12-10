import { KeyboardPreview } from "./keyboard-preview.js";
import { SwitchSoundEngine } from "./sound-engine.js";

const STORAGE_KEY = "dream_keeb_christmas_v1";

const DEFAULT_CONFIG = {
  appTitle: "Build Your Dream Keyboard",
  subtitle: "A Christmas gift workshop — pick every part, test the sound, and send me your dream build.",
  recipientName: "",
  welcomeTitle: "Merry Christmas! 🎄✨",
  welcomeMessage:
    "Instead of guessing your favorite switches, colors, and keycaps, I built this little workshop so you can design your own custom mechanical keyboard from real European & German shops. Mix and match anything you love — when you're happy with it, hit the button at the end to send your build to me on WhatsApp!",
  defaultLayout: "ISO-DE",
  whatsappPhone: "",
  whatsappHeader: "🎄✨ My Custom Mechanical Keyboard Build! ✨⌨️",
  whatsappFooter: "Ready to build this together! 🎁",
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
  layoutMode: "ISO-DE",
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
    .replaceAll('"', "&quot;");
}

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
  const board = getSelectedItem("board")?.item;
  const sw = getSelectedItem("switch")?.item;
  const kc = getSelectedItem("keycap")?.item;

  if (board && !(board.layouts || []).includes(appState.layoutMode)) {
    warnings.push(`Your selected board is ${board.layouts.join("/")} (not ${appState.layoutMode}).`);
  }
  if (kc && !(kc.layouts || []).includes(appState.layoutMode)) {
    warnings.push(`Your selected keycap set is ${kc.layouts.join("/")} (may lack ${appState.layoutMode} legends).`);
  }
  if (board && sw && board.socket_type !== sw.socket_type) {
    warnings.push(`Switch socket mismatch: board is ${board.socket_type}, switch is ${sw.socket_type}.`);
  }
  if (board && kc && board.socket_type !== kc.socket_type) {
    warnings.push(`Keycap socket mismatch: board is ${board.socket_type}, keycaps are ${kc.socket_type}.`);
  }
  return warnings;
}

function inferVariantTint(variantLabel) {
  const low = (variantLabel || "").toLowerCase();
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
  for (const [kw, hex] of map) {
    if (low.includes(kw)) return hex;
  }
  return null;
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
    // ignore storage quota errors
  }
}

function loadStateFromHashOrLocal() {
  // 1. Check URL hash #build=...
  if (window.location.hash.startsWith("#build=")) {
    try {
      const encoded = window.location.hash.slice("#build=".length);
      const parsed = JSON.parse(decodeURIComponent(escape(atob(encoded))));
      if (parsed && typeof parsed === "object") {
        if (parsed.l) appState.layoutMode = parsed.l;
        if (parsed.s) {
          for (const [slot, val] of Object.entries(parsed.s)) {
            if (val && appState.itemsById.has(val.id)) {
              appState.selection[slot] = val;
            }
          }
        }
        if (parsed.c) appState.caseColorOverride = parsed.c;
        return true;
      }
    } catch {
      // fall through
    }
  }
  // 2. Check localStorage
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed.layoutMode) appState.layoutMode = parsed.layoutMode;
    if (parsed.selection) {
      for (const [slot, val] of Object.entries(parsed.selection)) {
        if (val && appState.itemsById.has(val.id)) {
          appState.selection[slot] = val;
        }
      }
    }
    if (parsed.caseColorOverride) appState.caseColorOverride = parsed.caseColorOverride;
    if (parsed.customNote) appState.customNote = parsed.customNote;
    return true;
  } catch {
    return false;
  }
}

function encodeShareUrl() {
  const compact = { l: appState.layoutMode, s: {}, c: appState.caseColorOverride };
  for (const [slot, val] of Object.entries(appState.selection)) {
    if (val) compact.s[slot] = val;
  }
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(compact))));
  const base = window.location.href.split("#")[0];
  return `${base}#build=${encoded}`;
}

// ---------------------------------------------------------------------------
// WhatsApp message builder
// ---------------------------------------------------------------------------

function buildWhatsAppMessage() {
  const lines = [];
  lines.push(appState.config.whatsappHeader || DEFAULT_CONFIG.whatsappHeader);
  lines.push("");

  const board = getSelectedItem("board");
  const formFactor = board?.item?.form_factor || "Custom";
  lines.push(`Layout: ${appState.layoutMode} (${appState.layoutMode === "ISO-DE" ? "QWERTZ" : "QWERTY"})`);
  lines.push(`Size: ${formFactor}`);
  lines.push("");

  const slotLabels = [
    ["board", "⌨️ Board / Kit"],
    ["switch", "🎛️ Switches"],
    ["keycap", "🎨 Keycaps"],
    ["artisan", "🐾 Artisan Esc Keycap"],
    ["deskmat", "🖼️ Deskmat"],
    ["cable", "🔌 Coiled Cable"],
    ["wrist_rest", "🪵 Wrist Rest"],
    ["stabilizer", "🔩 Stabilizers"],
  ];

  for (const [slot, heading] of slotLabels) {
    const sel = getSelectedItem(slot);
    if (!sel) continue;
    const { item, variantLabel } = sel;
    const varText = variantLabel && variantLabel !== "Standard" ? ` — Option: ${variantLabel}` : "";
    lines.push(`${heading}: ${item.title}${varText}`);
    lines.push(`   Shop: ${item.vendor} (${item.country})`);
    lines.push(`   Link: ${item.url}`);
    lines.push("");
  }

  if (appState.customNote.trim()) {
    lines.push(`💌 Note: "${appState.customNote.trim()}"`);
    lines.push("");
  }

  lines.push(appState.config.whatsappFooter || DEFAULT_CONFIG.whatsappFooter);
  return lines.join("\n");
}

function buildWhatsAppUrl() {
  const text = encodeURIComponent(buildWhatsAppMessage());
  const phone = (appState.config.whatsappPhone || "").replace(/[^0-9]/g, "");
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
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
      const hay = `${item.title} ${item.brand} ${item.vendor} ${(item.themes || []).join(" ")} ${item.profile || ""} ${item.form_factor || ""} ${item.switch_type || ""} ${item.sound_profile || ""} ${item.mount_style || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (cat === "board") {
      if (f.formFactor !== "all" && item.form_factor !== f.formFactor) return false;
      if (f.boardStyle === "barebone" && item.build_type !== "barebone") return false;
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
    `<span class="meta-pill is-accent">${appState.layoutMode} (${appState.layoutMode === "ISO-DE" ? "QWERTZ" : "QWERTY"})</span>`,
    `<span class="meta-pill">${board ? board.form_factor : "75% Preview"}</span>`,
  ];
  if (board) {
    const styleTxt = [
      board.build_type === "barebone" ? "Barebone Kit" : "Hotswap Board",
      board.mount_style === "sandwich" ? "Sandwich Mount" : `${board.mount_style} mount`,
      board.translucent ? "Translucent / Ice" : board.material,
    ].join(" · ");
    badges.push(`<span class="meta-pill">${escHtml(styleTxt)}</span>`);
  }
  if (sw) {
    badges.push(
      `<span class="meta-pill is-sound">🔊 ${escHtml(SOUND_DESCRIPTIONS[sw.sound_profile] || sw.sound_profile)} (${sw.actuation_g}g)</span>`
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
    warnBox.innerHTML = `<strong>Compatibility note:</strong> ${warnings.map(escHtml).join(" ")}`;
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
          <button class="mood-card is-empty" data-jump-slot="${slot}">
            <span class="mood-slot">${label}</span>
            <span class="mood-empty-hint">+ Choose ${label}</span>
          </button>`;
      }
      const img = getSelectedImage(slot);
      return `
        <button class="mood-card" data-jump-slot="${slot}">
          <div class="mood-thumb"><img src="${escHtml(img)}" alt="${escHtml(sel.item.title)}" loading="lazy"/></div>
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
  appState.pageLimit = 36;
  renderAll();
  document.getElementById("catalogSection")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
        <div class="dock-pill ${sel ? "is-filled" : ""}" data-jump-slot="${slot}">
          ${sel ? `<img src="${escHtml(img)}" alt="" class="dock-thumb"/>` : `<span class="dock-dot"></span>`}
          <div class="dock-text">
            <span class="dock-label">${label}</span>
            <span class="dock-val">${sel ? escHtml(sel.item.title) : "Not chosen"}</span>
          </div>
          ${sel ? `<button class="dock-clear" data-clear-slot="${slot}" title="Remove ${label}" aria-label="Remove ${label}">×</button>` : ""}
        </div>
      `;
    })
    .join("");

  dockEl.querySelectorAll("[data-jump-slot]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-clear-slot]")) return;
      jumpToSlot(el.dataset.jumpSlot);
    });
  });
  dockEl.querySelectorAll("[data-clear-slot]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const slot = btn.dataset.clearSlot;
      appState.selection[slot] = null;
      if (slot === "board") appState.caseColorOverride = null;
      saveStateLocal();
      renderAll();
    });
  });

  const doneBtn = document.getElementById("finishBuildBtn");
  const progressText =
    pickedCount === 0
      ? "Pick parts, Patatina ✨"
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
      <button class="step-tab ${isActive ? "is-active" : ""} ${isDone ? "is-done" : ""}" data-step="${s.id}">
        <span class="step-check">${isDone ? "✓" : ""}</span>
        <span>${s.label}</span>
        ${!s.required ? `<span class="step-opt">Optional</span>` : ""}
      </button>
    `;
  }).join("");

  nav.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.activeStep = btn.dataset.step;
      appState.searchQuery = "";
      appState.pageLimit = 36;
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
        <button class="chip-btn ${appState.activeExtraTab === t.id ? "is-active" : ""}" data-extra-tab="${t.id}">
          ${hasPick ? "✓ " : ""}${t.label}
        </button>`;
    }).join("");
    extraBar.querySelectorAll("[data-extra-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        appState.activeExtraTab = b.dataset.extraTab;
        appState.pageLimit = 36;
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
          `<button class="chip-btn ${f[groupKey] === val ? "is-active" : ""}" data-fkey="${groupKey}" data-fval="${val}">${lbl}</button>`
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
      appState.pageLimit = 36;
      renderContextualFilters();
      renderCatalog();
    });
  });
}

function buildItemTags(item) {
  const tags = [];
  if (item.category === "board") {
    tags.push(item.form_factor);
    if ((item.layouts || []).includes("ISO-DE")) tags.push("ISO-DE");
    if (item.build_type === "barebone") tags.push("Barebone Kit");
    if (item.mount_style === "sandwich") tags.push("Sandwich Mount");
    else if (item.mount_style) tags.push(`${item.mount_style} mount`);
    if (item.translucent) tags.push("Translucent");
    else if (item.profile_height === "high") tags.push("High-Profile");
    if (item.has_knob) tags.push("Knob");
    if (item.wireless) tags.push("Wireless");
  } else if (item.category === "switch") {
    tags.push(item.switch_type);
    tags.push(SOUND_DESCRIPTIONS[item.sound_profile] || item.sound_profile);
    if (item.actuation_g) tags.push(`${item.actuation_g}g`);
    if (item.factory_lubed) tags.push("Factory Lubed");
  } else if (item.category === "keycap") {
    tags.push(`${item.profile} Profile`);
    if ((item.layouts || []).includes("ISO-DE")) tags.push("ISO-DE ✓");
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
  return tags.slice(0, 5);
}

function renderCatalog() {
  const grid = document.getElementById("catalogGrid");
  const countEl = document.getElementById("resultsCount");
  const loadMoreBtn = document.getElementById("loadMoreBtn");
  const cat = activeCategory();

  const items = getFilteredItems();
  countEl.textContent = `${items.length} in-stock EU/DE options`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No parts match those exact filters right now.</p>
        <button class="btn-secondary" id="resetFiltersBtn">Reset Filters</button>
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
      const selectedVar = isSelected ? currentSel.variantLabel : item.variants?.[0]?.label || "Standard";
      const activeVarObj = (item.variants || []).find((v) => v.label === selectedVar);
      const displayImg = activeVarObj?.image || item.image;
      const tags = buildItemTags(item);
      const flag = COUNTRY_FLAG[item.country] || "🇪🇺";
      const compat = isCompatible(item);

      const paletteDots =
        item.palette && ["board", "keycap", "artisan", "deskmat", "cable"].includes(item.category)
          ? `<div class="palette-dots" title="Preview color palette">
               <span style="background:${item.palette.alpha}"></span>
               <span style="background:${item.palette.mod}"></span>
               <span style="background:${item.palette.accent}"></span>
             </div>`
          : "";

      const variantSelect =
        item.variants && item.variants.length > 1
          ? `<select class="variant-select" data-variant-for="${item.id}" aria-label="Choose option">
               ${item.variants
                 .map(
                   (v) =>
                     `<option value="${escHtml(v.label)}" ${v.label === selectedVar ? "selected" : ""}>${escHtml(v.label)}</option>`
                 )
                 .join("")}
             </select>`
          : "";

      const soundBtn =
        item.category === "switch"
          ? `<button class="btn-hear" data-hear-profile="${item.sound_profile}" title="Preview switch sound">🔊 Hear</button>`
          : "";

      return `
        <article class="part-card ${isSelected ? "is-selected" : ""}" data-item-id="${item.id}">
          <div class="part-media">
            <img src="${escHtml(displayImg)}" alt="${escHtml(item.title)}" loading="lazy"/>
            <span class="vendor-badge">${flag} ${escHtml(item.vendor)}</span>
            ${paletteDots}
            ${!compat ? `<span class="compat-warn-badge">Other Layout</span>` : ""}
          </div>
          <div class="part-body">
            <h3 class="part-title">${escHtml(item.title)}</h3>
            <div class="part-tags">
              ${tags.map((t) => `<span class="tag-pill">${escHtml(t)}</span>`).join("")}
            </div>
            ${variantSelect}
            <div class="part-actions">
              ${soundBtn}
              <a class="link-subtle" href="${escHtml(item.url)}" target="_blank" rel="noopener noreferrer">View shop ↗</a>
              <button class="${isSelected ? "btn-picked" : "btn-pick"}" data-pick-id="${item.id}">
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
      const variantLabel = selEl ? selEl.value : item.variants?.[0]?.label || "Standard";

      if (appState.selection[item.category]?.id === id) {
        // Deselect if clicking again
        appState.selection[item.category] = null;
        if (item.category === "board") appState.caseColorOverride = null;
      } else {
        appState.selection[item.category] = { id, variantLabel };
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
      const vObj = (item.variants || []).find((v) => v.label === variantLabel);
      const card = sel.closest(".part-card");
      if (vObj?.image && card) {
        const img = card.querySelector(".part-media img");
        if (img) img.src = vObj.image;
      }
      // Auto-select or update active selection
      appState.selection[item.category] = { id, variantLabel };
      if (item.category === "board") {
        appState.caseColorOverride = inferVariantTint(variantLabel);
      }
      saveStateLocal();
      renderStage();
      renderStepTabs();
      renderCatalog();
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
}

function renderAll() {
  renderStage();
  renderStepTabs();
  renderContextualFilters();
  renderCatalog();
}

// ---------------------------------------------------------------------------
// Inspire Me / Curated Starter Presets
// ---------------------------------------------------------------------------

function applySurpriseBuild() {
  if (!appState.catalog) return;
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

  const b = pickRand(boards.filter((x) => x.build_type === "barebone")) || pickRand(boards);
  const sw = pickRand(switches);
  const kc = pickRand(cuteKeycaps.length ? cuteKeycaps : keycaps);
  const art = pickRand(artisans);
  const dm = pickRand(deskmats);
  const cb = pickRand(cables);

  appState.selection.board = b ? { id: b.id, variantLabel: b.variants?.[0]?.label || "Standard" } : null;
  appState.selection.switch = sw ? { id: sw.id, variantLabel: sw.variants?.[0]?.label || "Standard" } : null;
  appState.selection.keycap = kc ? { id: kc.id, variantLabel: kc.variants?.[0]?.label || "Standard" } : null;
  appState.selection.artisan = art ? { id: art.id, variantLabel: art.variants?.[0]?.label || "Standard" } : null;
  appState.selection.deskmat = dm ? { id: dm.id, variantLabel: dm.variants?.[0]?.label || "Standard" } : null;
  appState.selection.cable = cb ? { id: cb.id, variantLabel: cb.variants?.[0]?.label || "Standard" } : null;
  appState.caseColorOverride = null;

  saveStateLocal();
  renderAll();
  sound.playDemoSequence(activeSoundProfile(), activeCaseMaterial());
}

// ---------------------------------------------------------------------------
// Final Build & WhatsApp Modal
// ---------------------------------------------------------------------------

function openFinishModal() {
  const modal = document.getElementById("finishModal");
  const listEl = document.getElementById("finishPartsList");
  const noteInput = document.getElementById("personalNoteInput");
  const msgPreview = document.getElementById("whatsappPreviewText");
  const waBtn = document.getElementById("sendWhatsAppBtn");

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

  listEl.innerHTML = slots
    .map(([slot, label]) => {
      const sel = getSelectedItem(slot);
      if (!sel) return "";
      const img = getSelectedImage(slot);
      return `
        <div class="summary-row">
          <img src="${escHtml(img)}" alt="" class="summary-thumb"/>
          <div class="summary-info">
            <span class="summary-slot">${label}</span>
            <strong>${escHtml(sel.item.title)}</strong>
            <small>${escHtml(sel.variantLabel !== "Standard" ? `${sel.variantLabel} · ` : "")}${escHtml(sel.item.vendor)} (${sel.item.country})</small>
          </div>
          <a href="${escHtml(sel.item.url)}" target="_blank" rel="noopener noreferrer" class="link-subtle">Shop ↗</a>
        </div>`;
    })
    .join("");

  noteInput.value = appState.customNote;

  const refreshMsg = () => {
    appState.customNote = noteInput.value;
    saveStateLocal();
    msgPreview.textContent = buildWhatsAppMessage();
    waBtn.href = buildWhatsAppUrl();
  };

  noteInput.oninput = refreshMsg;
  refreshMsg();
  modal.hidden = false;
  document.body.classList.add("modal-open");
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
  document.body.classList.remove("modal-open");
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

async function init() {
  // Load config & catalog
  try {
    const cfgResp = await fetch("./config.json");
    if (cfgResp.ok) {
      appState.config = { ...DEFAULT_CONFIG, ...(await cfgResp.json()) };
    }
  } catch {
    // default config
  }

  appState.layoutMode = appState.config.defaultLayout || "ISO-DE";

  // Apply config text
  document.title = appState.config.appTitle;
  document.getElementById("headerTitle").textContent = appState.config.appTitle;
  document.getElementById("headerSubtitle").textContent = appState.config.subtitle;
  document.getElementById("welcomeTitle").textContent = appState.config.recipientName
    ? `${appState.config.welcomeTitle} (${appState.config.recipientName})`
    : appState.config.welcomeTitle;
  document.getElementById("welcomeMessage").textContent = appState.config.welcomeMessage;

  const catResp = await fetch("./data/catalog.json");
  if (!catResp.ok) {
    document.getElementById("catalogGrid").innerHTML =
      `<div class="empty-state"><p>Could not load catalog data. Make sure you are serving this page over HTTP (e.g. GitHub Pages or <code>python3 -m http.server</code>).</p></div>`;
    return;
  }

  appState.catalog = await catResp.json();
  appState.itemsById.clear();
  for (const it of appState.catalog.items) {
    appState.itemsById.set(it.id, it);
  }

  // Populate vendor select
  const vendorSelect = document.getElementById("vendorSelect");
  vendorSelect.innerHTML =
    `<option value="all">All ${appState.catalog.vendor_count} EU/DE Shops</option>` +
    appState.catalog.vendors.map((v) => `<option value="${escHtml(v)}">${escHtml(v)}</option>`).join("");

  document.getElementById("catalogBadge").textContent =
    `${appState.catalog.items.length.toLocaleString()} in-stock parts · ${appState.catalog.vendor_count} EU & German shops`;

  // Initialize 2D keyboard preview
  preview = new KeyboardPreview(document.getElementById("keyboardCanvasWrap"), (kind) => {
    sound.play(activeSoundProfile(), kind, activeCaseMaterial());
  });

  // Restore saved or shared build, or pre-select a cozy ISO-DE starter preview
  const restored = loadStateFromHashOrLocal();
  if (!restored) {
    // Show welcome gift modal on first visit
    const seenWelcome = sessionStorage.getItem("keeb_welcome_seen");
    if (!seenWelcome) {
      document.getElementById("welcomeModal").hidden = false;
      document.body.classList.add("modal-open");
    }
  }

  // Sync layout toggle UI
  document.querySelectorAll("[data-layout-mode]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.layoutMode === appState.layoutMode);
    btn.addEventListener("click", () => {
      appState.layoutMode = btn.dataset.layoutMode;
      document.querySelectorAll("[data-layout-mode]").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.layoutMode === appState.layoutMode);
      });
      saveStateLocal();
      renderAll();
    });
  });

  // Stage mode toggle (2D Keyboard vs Photo Moodboard)
  document.querySelectorAll("[data-stage-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.stageMode = btn.dataset.stageMode;
      document.querySelectorAll("[data-stage-mode]").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.stageMode === appState.stageMode);
      });
      renderStage();
    });
  });

  // Interactive typing test input
  const typingInput = document.getElementById("typingTestInput");
  typingInput.addEventListener("keydown", (e) => {
    const kind = preview.triggerCode(e.code) || (e.code === "Space" ? "space" : "alpha");
    sound.play(activeSoundProfile(), kind, activeCaseMaterial());
  });

  // Sound mute toggle
  const muteBtn = document.getElementById("muteSoundBtn");
  muteBtn.addEventListener("click", () => {
    sound.muted = !sound.muted;
    muteBtn.textContent = sound.muted ? "🔇 Sound Off" : "🔊 Sound On";
  });

  // Search, vendor, compatibility toggle
  document.getElementById("searchInput").addEventListener("input", (e) => {
    appState.searchQuery = e.target.value;
    appState.pageLimit = 36;
    renderCatalog();
  });
  vendorSelect.addEventListener("change", (e) => {
    appState.vendorFilter = e.target.value;
    appState.pageLimit = 36;
    renderCatalog();
  });
  document.getElementById("compatToggle").addEventListener("change", (e) => {
    appState.strictCompat = e.target.checked;
    appState.pageLimit = 36;
    renderCatalog();
  });

  // Load more
  document.getElementById("loadMoreBtn").addEventListener("click", () => {
    appState.pageLimit += 36;
    renderCatalog();
  });

  // Surprise / Inspire me button
  document.getElementById("inspireBtn").addEventListener("click", applySurpriseBuild);

  // Welcome modal close
  document.getElementById("startBuildingBtn").addEventListener("click", () => {
    sessionStorage.setItem("keeb_welcome_seen", "1");
    closeModal("welcomeModal");
  });
  document.getElementById("openGiftNoteBtn").addEventListener("click", () => {
    document.getElementById("welcomeModal").hidden = false;
    document.body.classList.add("modal-open");
  });

  // Finish modal open/close & copy buttons
  document.getElementById("finishBuildBtn").addEventListener("click", openFinishModal);
  document.getElementById("closeFinishModalBtn").addEventListener("click", () => closeModal("finishModal"));

  document.getElementById("copyMessageBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyMessageBtn");
    try {
      await navigator.clipboard.writeText(buildWhatsAppMessage());
      btn.textContent = "✓ Copied Message!";
      setTimeout(() => (btn.textContent = "📋 Copy Text"), 1800);
    } catch {
      btn.textContent = "Select & copy above";
    }
  });

  document.getElementById("copyLinkBtn").addEventListener("click", async () => {
    const btn = document.getElementById("copyLinkBtn");
    try {
      await navigator.clipboard.writeText(encodeShareUrl());
      btn.textContent = "✓ Build Link Copied!";
      setTimeout(() => (btn.textContent = "🔗 Copy Build Link"), 1800);
    } catch {
      btn.textContent = "Could not copy";
    }
  });

  // Backdrop click to close modals
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        if (backdrop.id === "welcomeModal") sessionStorage.setItem("keeb_welcome_seen", "1");
        closeModal(backdrop.id);
      }
    });
  });

  renderAll();
}

init();
