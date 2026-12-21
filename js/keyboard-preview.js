/**
 * Rich 2D interactive mechanical keyboard preview renderer.
 * Supports:
 *  - True ANSI (US QWERTY) default & Italian ISO-IT (QWERTY, L-shaped ISO Enter, split 1.25u Left Shift + <>, è/ò/à/ù/ì)
 *  - Form factors: 60%, 65%, 75% (with optional rotary knob), TKL (80%), Full / 96%, Alice / Split
 *  - Case material & mount styling: aluminum, frosted/ice acrylic/PC, sandwich-mount exposed rim, wood, high/low profile
 *  - Real keycap color palettes (alpha, mod, accent, legend) + artisan/cute Esc accent badge
 *  - Deskmat backdrop, coiled USB-C cable, and optional wrist rest
 *  - Interactive click + physical keyboard press animations
 */

const UNIT = 44; // 1u width/height in SVG coordinates
const GAP = 4;
// Horizontal gap between the two halves of the Alice / split alphas (in key units)
const ALICE_GAP = 0.5;

/** Build key specs for the core 60% / 65% / 75% / TKL / Full / Alice layouts. */
export function buildLayoutGeometry(formFactor, layoutMode, hasKnob) {
  const isISO = layoutMode === "ISO-IT";
  const keys = [];
  const addKey = (id, label, sub, x, y, w = 1, h = 1, role = "alpha", code = "", shape = "rect") => {
    keys.push({ id, label, sub, x, y, w, h, role, code, shape });
  };

  const hasFnRow = formFactor === "75%" || formFactor === "TKL (80%)" || formFactor === "Full / 96%";
  const isAlice = formFactor === "Alice / Split";
  const rowOffsetY = hasFnRow ? 1.22 : 0;

  // Function row for 75%, TKL, Full
  if (hasFnRow) {
    addKey("esc", "ESC", "", 0, 0, 1, 1, "accent", "Escape");
    if (formFactor === "75%") {
      const fLabels = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"];
      fLabels.forEach((lbl, i) => {
        // three groups of four with a half-unit gap; the row ends before the DEL/knob column at x = 15
        addKey(`f${i + 1}`, lbl, "", 1.5 + i + Math.floor(i / 4) * 0.5, 0, 1, 1, i >= 4 && i < 8 ? "mod" : "alpha", `F${i + 1}`);
      });
      if (hasKnob) {
        addKey("knob", "VOL", "", 15, 0, 1, 1, "knob", "", "knob");
      } else {
        addKey("del-top", "DEL", "", 15, 0, 1, 1, "mod", "Delete");
      }
    } else {
      // TKL & Full standard F-row clusters
      ["F1", "F2", "F3", "F4"].forEach((lbl, i) => addKey(`f${i + 1}`, lbl, "", 2 + i, 0, 1, 1, "alpha", lbl));
      ["F5", "F6", "F7", "F8"].forEach((lbl, i) => addKey(`f${i + 5}`, lbl, "", 6.5 + i, 0, 1, 1, "mod", lbl));
      ["F9", "F10", "F11", "F12"].forEach((lbl, i) => addKey(`f${i + 9}`, lbl, "", 11 + i, 0, 1, 1, "alpha", lbl));
      addKey("prt", "PRT", "", 15.4, 0, 1, 1, "mod", "PrintScreen");
      addKey("scr", "SCR", "", 16.4, 0, 1, 1, "mod", "ScrollLock");
      if (hasKnob && formFactor === "TKL (80%)") {
        addKey("knob", "VOL", "", 17.4, 0, 1, 1, "knob", "", "knob");
      } else {
        addKey("pau", "PAU", "", 17.4, 0, 1, 1, "mod", "Pause");
      }
      if (hasKnob && formFactor === "Full / 96%") {
        addKey("knob", "VOL", "", 21.8, 0, 1, 1, "knob", "", "knob");
      }
    }
  }

  // Row 0: Number row (Italian ISO-IT vs US ANSI)
  const numRow = isISO
    ? [
        ["\\", "Backquote"],
        ["1", "Digit1"],
        ["2", "Digit2"],
        ["3", "Digit3"],
        ["4", "Digit4"],
        ["5", "Digit5"],
        ["6", "Digit6"],
        ["7", "Digit7"],
        ["8", "Digit8"],
        ["9", "Digit9"],
        ["0", "Digit0"],
        ["'", "Minus"],
        ["ì", "Equal"],
      ]
    : [
        ["`", "Backquote"],
        ["1", "Digit1"],
        ["2", "Digit2"],
        ["3", "Digit3"],
        ["4", "Digit4"],
        ["5", "Digit5"],
        ["6", "Digit6"],
        ["7", "Digit7"],
        ["8", "Digit8"],
        ["9", "Digit9"],
        ["0", "Digit0"],
        ["-", "Minus"],
        ["=", "Equal"],
      ];

  numRow.forEach(([lbl, code], i) => {
    const isEsc = i === 0 && !hasFnRow;
    const xPos = isAlice && i >= 7 ? i + ALICE_GAP : i;
    addKey(
      isEsc ? "esc" : `num-${i}`,
      isEsc ? "ESC" : lbl,
      isEsc ? lbl : i === 0 ? (isISO ? "|" : "~") : "",
      xPos,
      rowOffsetY,
      1,
      1,
      isEsc ? "accent" : "alpha",
      isEsc ? "Escape" : code
    );
  });
  addKey("bksp", "⌫", "", isAlice ? 13 + ALICE_GAP : 13, rowOffsetY, 2, 1, "mod", "Backspace");

  // Row 1: QWERTY (Italian ISO-IT has è +)
  addKey("tab", "TAB", "", 0, rowOffsetY + 1, 1.5, 1, "mod", "Tab");
  const r1 = isISO
    ? ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "è", "+"]
    : ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]"];
  const r1Codes = [
    "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "BracketLeft", "BracketRight",
  ];
  r1.forEach((lbl, i) => {
    const xPos = isAlice && i >= 5 ? 1.5 + i + ALICE_GAP : 1.5 + i;
    addKey(`r1-${i}`, lbl, "", xPos, rowOffsetY + 1, 1, 1, "alpha", r1Codes[i]);
  });

  if (isISO) {
    // True L-shaped ISO Enter spanning Row 1 & Row 2!
    const isoX = isAlice ? 13.5 + ALICE_GAP : 13.5;
    addKey("enter", "↵", "ISO", isoX, rowOffsetY + 1, 1.5, 2, "accent", "Enter", "iso-enter");
  } else {
    const bsX = isAlice ? 13.5 + ALICE_GAP : 13.5;
    addKey("backslash", "\\", "", bsX, rowOffsetY + 1, 1.5, 1, "alpha", "Backslash");
  }

  // Row 2: Home row (Italian ISO-IT has ò à ù)
  addKey("caps", "CAPS", "", 0, rowOffsetY + 2, 1.75, 1, "mod", "CapsLock");
  const r2 = isISO
    ? ["A", "S", "D", "F", "G", "H", "J", "K", "L", "ò", "à", "ù"]
    : ["A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "'"];
  const r2Codes = [
    "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon", "Quote", "Backslash",
  ];
  r2.forEach((lbl, i) => {
    const xPos = isAlice && i >= 5 ? 1.75 + i + ALICE_GAP : 1.75 + i;
    addKey(`r2-${i}`, lbl, "", xPos, rowOffsetY + 2, 1, 1, "alpha", r2Codes[i]);
  });

  if (!isISO) {
    const entX = isAlice ? 12.75 + ALICE_GAP : 12.75;
    addKey("enter", "ENTER", "", entX, rowOffsetY + 2, 2.25, 1, "accent", "Enter");
  }

  // Row 3: Bottom alpha row
  if (isISO) {
    addKey("lshift", "⇧", "", 0, rowOffsetY + 3, 1.25, 1, "mod", "ShiftLeft");
    addKey("iso-extra", "< >", "", 1.25, rowOffsetY + 3, 1, 1, "alpha", "IntlBackslash");
  } else {
    addKey("lshift", "SHIFT", "", 0, rowOffsetY + 3, 2.25, 1, "mod", "ShiftLeft");
  }

  const r3 = isISO
    ? ["Z", "X", "C", "V", "B", "N", "M", ",", ".", "-"]
    : ["Z", "X", "C", "V", "B", "N", "M", ",", ".", "/"];
  const r3Codes = ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Comma", "Period", "Slash"];
  r3.forEach((lbl, i) => {
    const xPos = isAlice && i >= 5 ? 2.25 + i + ALICE_GAP : 2.25 + i;
    addKey(`r3-${i}`, lbl, "", xPos, rowOffsetY + 3, 1, 1, "alpha", r3Codes[i]);
  });

  if (formFactor === "65%" || formFactor === "75%") {
    addKey("rshift", "⇧", "", 12.25, rowOffsetY + 3, 1.75, 1, "mod", "ShiftRight");
    addKey("up", "↑", "", 14.0, rowOffsetY + 3, 1, 1, "mod", "ArrowUp");
  } else if (isAlice) {
    addKey("rshift", "⇧", "", 12.25 + ALICE_GAP, rowOffsetY + 3, 1.75, 1, "mod", "ShiftRight");
    addKey("up", "↑", "", 14 + ALICE_GAP, rowOffsetY + 3, 1, 1, "mod", "ArrowUp");
  } else {
    addKey("rshift", "SHIFT", "", 12.25, rowOffsetY + 3, 2.75, 1, "mod", "ShiftRight");
  }

  // Row 4: Spacebar row
  addKey("lctrl", "CTRL", "", 0, rowOffsetY + 4, 1.25, 1, "mod", "ControlLeft");
  addKey("lwin", "⌘", "", 1.25, rowOffsetY + 4, 1.25, 1, "mod", "MetaLeft");
  addKey("lalt", "ALT", "", 2.5, rowOffsetY + 4, 1.25, 1, "mod", "AltLeft");

  if (isAlice) {
    // Split spacebar: 2.25u + FN + gap + 2.75u, then ALT GR / FN / CTRL, ending exactly where the arrow cluster starts
    addKey("space-l", "", "", 3.75, rowOffsetY + 4, 2.25, 1, "alpha", "Space");
    addKey("fn-mid", "FN", "", 6, rowOffsetY + 4, 1, 1, "mod", "");
    addKey("space-r", "", "", 7 + ALICE_GAP, rowOffsetY + 4, 2.75, 1, "alpha", "Space");
    addKey("ralt", isISO ? "AltGr" : "ALT", "", 10.25, rowOffsetY + 4, 1.25, 1, "mod", "AltRight");
    addKey("fn", "FN", "", 11.5, rowOffsetY + 4, 1, 1, "mod", "");
    addKey("rctrl", "CTRL", "", 12.5, rowOffsetY + 4, 1, 1, "mod", "ControlRight");
    addKey("left", "←", "", 13.5, rowOffsetY + 4, 1, 1, "mod", "ArrowLeft");
    addKey("down", "↓", "", 14.5, rowOffsetY + 4, 1, 1, "mod", "ArrowDown");
    addKey("right", "→", "", 15.5, rowOffsetY + 4, 1, 1, "mod", "ArrowRight");
  } else if (formFactor === "65%" || formFactor === "75%") {
    addKey("space", "", "", 3.75, rowOffsetY + 4, 6.25, 1, "alpha", "Space");
    addKey("ralt", isISO ? "AltGr" : "ALT", "", 10.0, rowOffsetY + 4, 1, 1, "mod", "AltRight");
    addKey("fn", "FN", "", 11.0, rowOffsetY + 4, 1, 1, "mod", "");
    addKey("rctrl", "CTRL", "", 12.0, rowOffsetY + 4, 1, 1, "mod", "ControlRight");
    addKey("left", "←", "", 13.0, rowOffsetY + 4, 1, 1, "mod", "ArrowLeft");
    addKey("down", "↓", "", 14.0, rowOffsetY + 4, 1, 1, "mod", "ArrowDown");
    addKey("right", "→", "", 15.0, rowOffsetY + 4, 1, 1, "mod", "ArrowRight");
  } else {
    addKey("space", "", "", 3.75, rowOffsetY + 4, 6.25, 1, "alpha", "Space");
    addKey("ralt", isISO ? "AltGr" : "ALT", "", 10.0, rowOffsetY + 4, 1.25, 1, "mod", "AltRight");
    addKey("fn", "FN", "", 11.25, rowOffsetY + 4, 1.25, 1, "mod", "");
    addKey("menu", "MENU", "", 12.5, rowOffsetY + 4, 1.25, 1, "mod", "");
    addKey("rctrl", "CTRL", "", 13.75, rowOffsetY + 4, 1.25, 1, "mod", "ControlRight");
  }

  // Right nav column for 65%, 75% and Alice (75% already has DEL / the knob in its function row)
  if (formFactor === "65%" || formFactor === "75%" || isAlice) {
    const navX = isAlice ? 15 + ALICE_GAP : 15.0;
    const navKeys =
      formFactor === "75%"
        ? [["PGUP", "PageUp"], ["PGDN", "PageDown"], ["HOME", "Home"], ["END", "End"]]
        : [["DEL", "Delete"], ["PGUP", "PageUp"], ["PGDN", "PageDown"], ["HOME", "Home"]];
    navKeys.forEach(([lbl, code], i) => {
      if (isAlice && hasKnob && i === 0) {
        addKey("knob", "VOL", "", navX, rowOffsetY + i, 1, 1, "knob", "", "knob");
      } else {
        addKey(`nav-${i + 1}`, lbl, "", navX, rowOffsetY + i, 1, 1, "mod", code);
      }
    });
  }

  // TKL & Full navigation cluster
  if (formFactor === "TKL (80%)" || formFactor === "Full / 96%") {
    const nx = 15.4;
    addKey("ins", "INS", "", nx, rowOffsetY, 1, 1, "mod", "Insert");
    addKey("home", "HOME", "", nx + 1, rowOffsetY, 1, 1, "mod", "Home");
    addKey("pgup", "PGUP", "", nx + 2, rowOffsetY, 1, 1, "mod", "PageUp");
    addKey("del", "DEL", "", nx, rowOffsetY + 1, 1, 1, "mod", "Delete");
    addKey("end", "END", "", nx + 1, rowOffsetY + 1, 1, 1, "mod", "End");
    addKey("pgdn", "PGDN", "", nx + 2, rowOffsetY + 1, 1, 1, "mod", "PageDown");

    addKey("up", "↑", "", nx + 1, rowOffsetY + 3, 1, 1, "mod", "ArrowUp");
    addKey("left", "←", "", nx, rowOffsetY + 4, 1, 1, "mod", "ArrowLeft");
    addKey("down", "↓", "", nx + 1, rowOffsetY + 4, 1, 1, "mod", "ArrowDown");
    addKey("right", "→", "", nx + 2, rowOffsetY + 4, 1, 1, "mod", "ArrowRight");
  }

  // Full / 96% Numpad
  if (formFactor === "Full / 96%") {
    const px = 18.8;
    addKey("nlk", "NUM", "", px, rowOffsetY, 1, 1, "mod", "NumLock");
    addKey("ndiv", "/", "", px + 1, rowOffsetY, 1, 1, "mod", "NumpadDivide");
    addKey("nmul", "*", "", px + 2, rowOffsetY, 1, 1, "mod", "NumpadMultiply");
    addKey("nsub", "-", "", px + 3, rowOffsetY, 1, 1, "mod", "NumpadSubtract");

    addKey("n7", "7", "", px, rowOffsetY + 1, 1, 1, "alpha", "Numpad7");
    addKey("n8", "8", "", px + 1, rowOffsetY + 1, 1, 1, "alpha", "Numpad8");
    addKey("n9", "9", "", px + 2, rowOffsetY + 1, 1, 1, "alpha", "Numpad9");
    addKey("nadd", "+", "", px + 3, rowOffsetY + 1, 1, 2, "mod", "NumpadAdd");

    addKey("n4", "4", "", px, rowOffsetY + 2, 1, 1, "alpha", "Numpad4");
    addKey("n5", "5", "", px + 1, rowOffsetY + 2, 1, 1, "alpha", "Numpad5");
    addKey("n6", "6", "", px + 2, rowOffsetY + 2, 1, 1, "alpha", "Numpad6");

    addKey("n1", "1", "", px, rowOffsetY + 3, 1, 1, "alpha", "Numpad1");
    addKey("n2", "2", "", px + 1, rowOffsetY + 3, 1, 1, "alpha", "Numpad2");
    addKey("n3", "3", "", px + 2, rowOffsetY + 3, 1, 1, "alpha", "Numpad3");
    addKey("nent", "↵", "", px + 3, rowOffsetY + 3, 1, 2, "accent", "NumpadEnter");

    addKey("n0", "0", "", px, rowOffsetY + 4, 2, 1, "alpha", "Numpad0");
    addKey("ndot", isISO ? "," : ".", "", px + 2, rowOffsetY + 4, 1, 1, "alpha", "NumpadDecimal");
  }

  let maxX = 0;
  let maxY = 0;
  for (const k of keys) {
    maxX = Math.max(maxX, k.x + k.w);
    maxY = Math.max(maxY, k.y + k.h);
  }

  return { keys, cols: maxX, rows: maxY };
}

export function shadeHex(hex, amount) {
  const rgb = parseHex(hex) || [204, 204, 204];
  const [r, g, b] = rgb.map((v) => Math.max(0, Math.min(255, v + amount)));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function parseHex(hex) {
  let clean = String(hex || "").replace("#", "").trim();
  if (clean.length === 3) clean = clean.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relLuminance(hex) {
  const rgb = parseHex(hex) || [238, 238, 238];
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Best of near-black / near-white for a background (WCAG contrast). */
function contrastLegend(bg) {
  const ink = contrastRatio(bg, "#23252A") >= contrastRatio(bg, "#F5F6F8") ? "#23252A" : "#F5F6F8";
  if (contrastRatio(bg, ink) >= 4.5) return ink;
  return contrastRatio(bg, "#000000") >= 4.5 ? "#000000" : "#FFFFFF";
}

/** Use the keycap set's own legend colour, but only when it is actually readable on the key top. */
export function legendOn(bg, preferred) {
  if (preferred && parseHex(preferred) && contrastRatio(bg, preferred) >= 4.5) return preferred;
  return contrastLegend(bg);
}

export function safeColor(value, fallback) {
  return parseHex(value) ? (value.startsWith("#") ? value : `#${value}`) : fallback;
}

const KEY_NAMES = {
  "⌫": "Backspace",
  "⇧": "Shift",
  "⌘": "Super",
  "↵": "Enter",
  "←": "Left arrow",
  "→": "Right arrow",
  "↑": "Up arrow",
  "↓": "Down arrow",
  "< >": "Less than / greater than",
};

export function keySoundKind(k) {
  if (k.id.startsWith("space")) return "space";
  return k.w >= 1.5 || k.role !== "alpha" ? "mod" : "alpha";
}

// Compact boards share the number-row punctuation with Escape.
export function keyCodes(k) {
  if (k.id === "esc" && k.sub) return ["Escape", "Backquote"];
  return k.code ? [k.code] : [];
}

function keyAriaLabel(k) {
  if (k.id.startsWith("space")) return "Spacebar";
  return `${KEY_NAMES[k.label] || k.label || k.id} key`;
}

function cuteGlyphSvg(themes, cx, cy, color) {
  if (themes.includes("cat")) {
    // Cute cat paw / kitty ears
    return `
      <g transform="translate(${cx - 10}, ${cy - 10})" fill="${color}">
        <ellipse cx="10" cy="13.5" rx="5.2" ry="4"/>
        <circle cx="4.8" cy="7.6" r="2.2"/>
        <circle cx="8.4" cy="5.6" r="2.2"/>
        <circle cx="12.2" cy="5.6" r="2.2"/>
        <circle cx="15.5" cy="7.8" r="2.2"/>
      </g>`;
  }
  if (themes.includes("bear")) {
    // Cute bear face
    return `
      <g transform="translate(${cx - 10}, ${cy - 10})" fill="${color}">
        <circle cx="5.2" cy="5.5" r="2.8"/>
        <circle cx="14.8" cy="5.5" r="2.8"/>
        <circle cx="10" cy="11.2" r="6.2"/>
        <circle cx="7.9" cy="10.2" r="0.9" fill="#ffffff"/>
        <circle cx="12.1" cy="10.2" r="0.9" fill="#ffffff"/>
        <ellipse cx="10" cy="12.5" rx="2" ry="1.4" fill="#ffffff" opacity="0.85"/>
      </g>`;
  }
  // Cute blossom / sparkle artisan icon
  return `
    <g transform="translate(${cx - 9}, ${cy - 9})" fill="${color}">
      <circle cx="9" cy="4.2" r="3"/>
      <circle cx="13.6" cy="7.6" r="3"/>
      <circle cx="11.8" cy="13" r="3"/>
      <circle cx="6.2" cy="13" r="3"/>
      <circle cx="4.4" cy="7.6" r="3"/>
      <circle cx="9" cy="9.2" r="2.2" fill="#FFF7D6"/>
    </g>`;
}

// Source order differs from visual order for the navigation block, numpad and ISO Enter.
export function neighborIndex(keys, index, direction) {
  if (direction === "Home") return 0;
  if (direction === "End") return keys.length - 1;
  const from = keys[index];
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const sign = direction === "ArrowLeft" || direction === "ArrowUp" ? -1 : 1;
  let best = index;
  let distance = Infinity;
  keys.forEach((k, i) => {
    const dx = k.x + k.w / 2 - from.x - from.w / 2;
    const dy = k.y + k.h / 2 - from.y - from.h / 2;
    const forward = sign * (horizontal ? dx : dy);
    const across = Math.abs(horizontal ? dy : dx);
    const span = horizontal ? k.h + from.h : k.w + from.w;
    if (forward < 0.5 || across >= span / 2 - 0.01) return;
    const score = forward + across;
    if (score < distance) {
      distance = score;
      best = i;
    }
  });
  return best;
}

export class KeyboardPreview {
  constructor(containerEl, onKeyTrigger) {
    this.container = containerEl;
    this.onKeyTrigger = onKeyTrigger;
    this.codeToEl = new Map();
    this.state = null;
  }

  render(buildState) {
    this.state = buildState;
    const {
      layoutMode,
      board,
      keycap,
      artisan,
      deskmat,
      cable,
      wristRest,
      caseColorOverride,
    } = buildState;

    const formFactor = board?.form_factor || "75%";
    const hasKnob = board ? Boolean(board.has_knob) : true;
    const material = board?.material || "aluminum";
    const mountStyle = board?.mount_style || "gasket";
    const translucent = Boolean(board?.translucent);
    const lowProfile = board?.profile_height === "low";

    const keyPal = keycap?.palette || {
      alpha: "#FAF6EE",
      mod: "#DFD7C8",
      accent: "#D98A7C",
      legend: "#3A342E",
      case: "#E6DFD3",
    };

    const caseColor = safeColor(
      caseColorOverride || board?.palette?.case || board?.palette?.mod,
      "#E5DFD5"
    );

    const deskmatPal = deskmat?.palette
      ? {
          alpha: safeColor(deskmat.palette.alpha, "#F1EEE8"),
          mod: safeColor(deskmat.palette.mod, "#DDD6C9"),
          accent: safeColor(deskmat.palette.accent, "#C97B63"),
        }
      : null;
    const cableColor = safeColor(cable?.palette?.accent || cable?.palette?.mod, "#C85A46");
    const wristColor = safeColor(wristRest?.palette?.mod, "#8B6240");

    const artisanThemes = (artisan || keycap)?.themes || [];
    const hasArtisan = Boolean(artisan);
    const hasCuteKeycap =
      hasArtisan ||
      artisanThemes.includes("cat") ||
      artisanThemes.includes("bear");

    const { keys, cols, rows } = buildLayoutGeometry(formFactor, layoutMode, hasKnob);

    const padX = lowProfile ? 14 : 20;
    const padY = lowProfile ? 14 : 20;
    const kbWidth = cols * UNIT + padX * 2;
    const kbHeight = rows * UNIT + padY * 2;

    const deskPadX = deskmat ? 52 : cable ? 40 : 10;
    const topSpace = cable ? 62 : deskmat ? 28 : 10;
    const bottomSpace = wristRest ? 76 : deskmat ? 26 : 12;
    const svgW = kbWidth + deskPadX * 2;
    const svgH = kbHeight + topSpace + bottomSpace;

    const kbX = deskPadX;
    const kbY = topSpace;

    // Coiled cable SVG path emerging from top-left of keyboard
    let cableSvg = "";
    if (cable) {
      const portX = kbX + 74;
      const portY = kbY + 2;
      const coils = [];
      const startX = portX + 26;
      for (let i = 0; i < 16; i++) {
        const cx = startX + i * 9;
        coils.push(
          `<ellipse cx="${cx}" cy="${portY - 24}" rx="4.2" ry="10.5" fill="none" stroke="${cableColor}" stroke-width="3.6"/>`
        );
      }
      cableSvg = `
        <g class="kb-cable">
          <path d="M ${portX} ${portY} L ${portX} ${portY - 14} Q ${portX} ${portY - 24} ${portX + 12} ${portY - 24} L ${startX - 4} ${portY - 24}"
                fill="none" stroke="${cableColor}" stroke-width="5" stroke-linecap="round"/>
          <rect x="${portX - 6}" y="${portY - 9}" width="12" height="12" rx="3" fill="${shadeHex(cableColor, -28)}" stroke="#222" stroke-opacity="0.18"/>
          ${coils.join("")}
          <rect x="${startX + 144}" y="${portY - 30}" width="26" height="12" rx="4" fill="#C4C9D2" stroke="#7A828F" stroke-width="1"/>
          <path d="M ${startX + 170} ${portY - 24} L ${svgW - 14} ${portY - 24}"
                fill="none" stroke="${cableColor}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="1 0"/>
        </g>
      `;
    }

    // Deskmat backdrop SVG
    let deskmatSvg = "";
    if (deskmatPal) {
      deskmatSvg = `
        <g class="kb-deskmat">
          <rect x="8" y="8" width="${svgW - 16}" height="${svgH - 16}" rx="20"
                fill="${deskmatPal.alpha}" stroke="${deskmatPal.mod}" stroke-width="3"/>
          <rect x="16" y="16" width="${svgW - 32}" height="${svgH - 32}" rx="14"
                fill="none" stroke="${deskmatPal.accent}" stroke-opacity="0.35" stroke-width="1.5" stroke-dasharray="6 5"/>
          <circle cx="${svgW - 44}" cy="${svgH - 34}" r="12" fill="${deskmatPal.accent}" opacity="0.22"/>
          <circle cx="${svgW - 64}" cy="${svgH - 28}" r="7" fill="${deskmatPal.mod}" opacity="0.35"/>
        </g>
      `;
    }

    // Wrist rest SVG
    let wristSvg = "";
    if (wristRest) {
      const wy = kbY + kbHeight + 16;
      wristSvg = `
        <g class="kb-wrist-rest">
          <rect x="${kbX + 4}" y="${wy + 4}" width="${kbWidth - 8}" height="46" rx="12" fill="rgba(20,18,16,0.14)"/>
          <rect x="${kbX + 4}" y="${wy}" width="${kbWidth - 8}" height="44" rx="11"
                fill="${wristColor}" stroke="${shadeHex(wristColor, -22)}" stroke-width="1.5"/>
          <rect x="${kbX + 12}" y="${wy + 5}" width="${kbWidth - 24}" height="10" rx="5" fill="#ffffff" opacity="0.16"/>
        </g>
      `;
    }

    // Case layer (aluminum, frosted acrylic/ice translucent, sandwich-mount exposed mid-layer, wood)
    const caseTop = translucent ? shadeHex(caseColor, 16) : caseColor;
    const caseRim = shadeHex(caseColor, -26);
    const plateBg = translucent ? "rgba(255,255,255,0.45)" : shadeHex(caseColor, -42);
    const sandwichRim =
      mountStyle === "sandwich"
        ? `<rect x="${kbX - 3}" y="${kbY - 3}" width="${kbWidth + 6}" height="${kbHeight + 6}" rx="19"
                 fill="none" stroke="#F6EFE6" stroke-width="4" stroke-dasharray="14 6" opacity="0.9"/>`
        : "";
    const iceGlow = translucent
      ? `<rect x="${kbX - 5}" y="${kbY - 5}" width="${kbWidth + 10}" height="${kbHeight + 10}" rx="20"
               fill="none" stroke="#9AD0F5" stroke-width="4" opacity="0.45"/>`
      : "";

    // Render all keys
    const keySvgs = keys
      .map((k) => {
        const px = kbX + padX + k.x * UNIT;
        const py = kbY + padY + k.y * UNIT;
        const pw = k.w * UNIT - GAP;
        const ph = k.h * UNIT - GAP;

        if (k.shape === "knob") {
          const cx = px + pw / 2;
          const cy = py + ph / 2;
          return `
            <g class="kb-key kb-knob" data-key-id="${k.id}" data-code="" data-kind="mod" role="button" tabindex="-1" aria-label="Volume knob">
              <circle cx="${cx}" cy="${cy + 2}" r="18" fill="rgba(0,0,0,0.22)"/>
              <circle cx="${cx}" cy="${cy}" r="17" fill="${shadeHex(caseColor, -15)}" stroke="${shadeHex(caseColor, -40)}" stroke-width="2"/>
              <circle cx="${cx}" cy="${cy}" r="12.5" fill="${shadeHex(caseColor, 12)}" stroke="rgba(255,255,255,0.45)" stroke-width="1"/>
              <line x1="${cx}" y1="${cy - 9}" x2="${cx}" y2="${cy - 3}" stroke="${contrastLegend(caseColor)}" stroke-width="2.2" stroke-linecap="round"/>
            </g>
          `;
        }

        let fill = keyPal.alpha;
        if (k.role === "mod") fill = keyPal.mod;
        if (k.role === "accent") fill = keyPal.accent;
        if (k.id === "esc" && artisan?.palette?.accent) {
          fill = artisan.palette.accent;
        }

        const topFill = shadeHex(fill, 14);
        const sideFill = shadeHex(fill, -24);
        // Alphas use the set's own legend colour (if readable on the key top); mods/accents always pick best contrast
        const legendColor = k.role === "alpha" ? legendOn(topFill, keyPal.legend) : contrastLegend(topFill);
        const keyAria = k.id === "esc" && hasCuteKeycap ? "Escape (cute accent key)" : keyAriaLabel(k);
        const keyKind = keySoundKind(k);

        // True L-shaped ISO Enter key!
        if (k.shape === "iso-enter") {
          // Top row: 1.5u wide; bottom row: 1.25u wide aligned to right edge (0.25u step on left)
          const topW = 1.5 * UNIT - GAP;
          const stepX = 0.25 * UNIT;
          const midY = UNIT - GAP / 2;
          const botH = 2 * UNIT - GAP;
          const r = 6;
          const outerPath = `
            M ${px + r} ${py}
            H ${px + topW - r} Q ${px + topW} ${py} ${px + topW} ${py + r}
            V ${py + botH - r} Q ${px + topW} ${py + botH} ${px + topW - r} ${py + botH}
            H ${px + stepX + r} Q ${px + stepX} ${py + botH} ${px + stepX} ${py + botH - r}
            V ${py + midY + r} Q ${px + stepX} ${py + midY} ${px + stepX - r} ${py + midY}
            H ${px + r} Q ${px} ${py + midY} ${px} ${py + midY - r}
            V ${py + r} Q ${px} ${py} ${px + r} ${py} Z
          `;
          const innerPad = 4;
          const innerPath = `
            M ${px + innerPad + 4} ${py + 3}
            H ${px + topW - innerPad - 4} Q ${px + topW - innerPad} ${py + 3} ${px + topW - innerPad} ${py + 7}
            V ${py + botH - 10} Q ${px + topW - innerPad} ${py + botH - 6} ${px + topW - innerPad - 4} ${py + botH - 6}
            H ${px + stepX + innerPad + 4} Q ${px + stepX + innerPad} ${py + botH - 6} ${px + stepX + innerPad} ${py + botH - 10}
            V ${py + midY - 2} Q ${px + stepX + innerPad} ${py + midY - 6} ${px + stepX + innerPad - 4} ${py + midY - 6}
            H ${px + innerPad + 4} Q ${px + innerPad} ${py + midY - 6} ${px + innerPad} ${py + midY - 10}
            V ${py + 7} Q ${px + innerPad} ${py + 3} ${px + innerPad + 4} ${py + 3} Z
          `;
          return `
            <g class="kb-key" data-key-id="${k.id}" data-code="${k.code}" data-kind="mod" role="button" tabindex="-1" aria-label="${keyAria}">
              <path d="${outerPath}" fill="${sideFill}" stroke="rgba(0,0,0,0.16)" stroke-width="0.8"/>
              <path d="${innerPath}" fill="${topFill}"/>
              <text x="${px + topW - 18}" y="${py + 28}" text-anchor="middle" fill="${legendColor}"
                    font-size="14" font-weight="700" font-family="'JetBrains Mono', monospace">↵</text>
              <text x="${px + topW - 18}" y="${py + 58}" text-anchor="middle" fill="${legendColor}"
                    font-size="8.5" font-weight="600" font-family="Nunito, sans-serif">ISO</text>
            </g>
          `;
        }

        const isArtisanEsc = k.id === "esc" && hasCuteKeycap;
        const cx = px + pw / 2;
        const cy = py + ph / 2;
        const fontSize = k.label.length >= 4 ? 8.5 : k.label.length >= 3 ? 9.5 : 11.5;

        return `
          <g class="kb-key ${isArtisanEsc ? "kb-key-artisan" : ""}" data-key-id="${k.id}" data-code="${k.code}" data-kind="${keyKind}" role="button" tabindex="-1" aria-label="${keyAria}">
            <rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="6.5"
                  fill="${sideFill}" stroke="rgba(0,0,0,0.16)" stroke-width="0.8"/>
            <rect x="${px + 3.2}" y="${py + 2.4}" width="${pw - 6.4}" height="${ph - 7.4}" rx="4.5"
                  fill="${topFill}"/>
            ${
              isArtisanEsc
                ? cuteGlyphSvg(artisanThemes, cx, cy - 1.5, legendColor)
                : `<text x="${cx}" y="${cy + 2.5}" text-anchor="middle" fill="${legendColor}"
                         font-size="${fontSize}" font-weight="600"
                         font-family="'JetBrains Mono', 'Plus Jakarta Sans', monospace">${k.label.replaceAll("<", "&lt;")}</text>`
            }
            ${
              k.sub
                ? `<text x="${px + pw - 9}" y="${py + ph - 10}" text-anchor="middle" fill="${legendColor}"
                         font-size="8" font-family="'JetBrains Mono', monospace">${k.sub}</text>`
                : ""
            }
          </g>
        `;
      })
      .join("");

    const woodStripes =
      material === "wood"
        ? `<path d="M ${kbX + 8} ${kbY + 10} Q ${kbX + kbWidth / 2} ${kbY + 2} ${kbX + kbWidth - 8} ${kbY + 12}"
                 stroke="rgba(45,25,10,0.18)" stroke-width="3" fill="none"/>
           <path d="M ${kbX + 12} ${kbY + kbHeight - 8} Q ${kbX + kbWidth / 2} ${kbY + kbHeight - 15} ${kbX + kbWidth - 12} ${kbY + kbHeight - 6}"
                 stroke="rgba(45,25,10,0.16)" stroke-width="3" fill="none"/>`
        : "";

    this.container.innerHTML = `
      <svg class="kb-svg" viewBox="0 0 ${svgW} ${svgH}" style="--kb-w:${Math.round(svgW)}" role="group"
           aria-label="Interactive ${layoutMode} ${formFactor} mechanical keyboard preview. Use the arrow keys to move between keys and Enter or Space to press.">
        <defs>
          <filter id="kbShadow" x="-8%" y="-8%" width="118%" height="126%">
            <feDropShadow dx="0" dy="10" stdDeviation="9" flood-color="#1E1B18" flood-opacity="0.22"/>
          </filter>
          <linearGradient id="caseSheen" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="${translucent ? "0.42" : "0.22"}"/>
            <stop offset="100%" stop-color="#000000" stop-opacity="${translucent ? "0.04" : "0.14"}"/>
          </linearGradient>
        </defs>

        ${deskmatSvg}
        ${cableSvg}
        ${wristSvg}

        <g class="kb-case" filter="url(#kbShadow)">
          ${iceGlow}
          ${sandwichRim}
          <rect x="${kbX}" y="${kbY}" width="${kbWidth}" height="${kbHeight}" rx="16"
                fill="${caseRim}" stroke="rgba(0,0,0,0.18)" stroke-width="1"/>
          <rect x="${kbX + 2}" y="${kbY + 2}" width="${kbWidth - 4}" height="${kbHeight - (lowProfile ? 5 : 9)}" rx="14"
                fill="${caseTop}" fill-opacity="${translucent ? "0.84" : "1"}"/>
          <rect x="${kbX + 2}" y="${kbY + 2}" width="${kbWidth - 4}" height="${kbHeight - (lowProfile ? 5 : 9)}" rx="14"
                fill="url(#caseSheen)"/>
          ${woodStripes}
          <!-- Recessed switch plate -->
          <rect x="${kbX + padX - 6}" y="${kbY + padY - 6}"
                width="${cols * UNIT + 8}" height="${rows * UNIT + 8}" rx="9"
                fill="${plateBg}" stroke="rgba(0,0,0,0.14)" stroke-width="1"/>
        </g>

        <g class="kb-keys">
          ${keySvgs}
        </g>
      </svg>
    `;

    // Bind pointer events & physical keycode lookup
    this.codeToEl.clear();
    const keyEls = Array.from(this.container.querySelectorAll(".kb-key"));
    keyEls.forEach((el, idx) => {
      for (const code of keyCodes(keys[idx])) {
        if (!this.codeToEl.has(code)) this.codeToEl.set(code, []);
        this.codeToEl.get(code).push(el);
      }
      if (idx === 0) el.setAttribute("tabindex", "0"); // roving tabindex: one tab stop for the whole board

      const press = () => {
        this._pressEl(el);
        this.onKeyTrigger(el.dataset.kind || "alpha", el.dataset.keyId || "");
      };
      // A click also supports assistive activation and is cancelled by a touch scroll.
      el.addEventListener("click", press);
      el.addEventListener("focus", () => {
        this.container.querySelector('.kb-key[tabindex="0"]')?.setAttribute("tabindex", "-1");
        el.setAttribute("tabindex", "0");
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (!e.repeat) press();
          return;
        }
        if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        keyEls[neighborIndex(keys, idx, e.key)].focus();
      });
    });
  }

  triggerCode(code) {
    const els = this.codeToEl.get(code);
    if (!els || !els.length) return null;
    els.forEach((el) => this._pressEl(el));
    return els[0].dataset.kind || "alpha";
  }

  _pressEl(el) {
    el.classList.remove("is-pressed");
    // Trigger reflow to restart animation on rapid presses
    void el.getBoundingClientRect();
    el.classList.add("is-pressed");
    clearTimeout(el._pressTimer);
    el._pressTimer = setTimeout(() => el.classList.remove("is-pressed"), 140);
  }
}
