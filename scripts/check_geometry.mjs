// Run with Node from the repo root. No DOM or package installation needed.
import assert from "node:assert/strict";
import { buildLayoutGeometry, keyCodes, keySoundKind, neighborIndex } from "../js/keyboard-preview.js";
import { CAMERA_PRESETS, fitDistance, resolveBoardArchetype } from "../js/keyboard-preview-3d.js";

const FORM_FACTORS = ["60%", "65%", "75%", "TKL (80%)", "Full / 96%", "Alice / Split"];
const EPSILON = 0.001;

// Project a bounding box large enough for a case with mat, cable and wrist rest.
// The preview module itself must import without a browser or a Three.js download.
function checkFraming(cols, rows) {
  const corners = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    corners.push({ x: x * (cols + 6.6) / 2, y: y * 1.2, z: z * (rows + 7.5) / 2 });
  }
  for (const aspect of [300 / 215, 370 / 215, 1176 / 310]) {
    for (const [name, view] of Object.entries(CAMERA_PRESETS)) {
      const { yaw, pitch } = view;
      const distance = fitDistance(corners, view, { aspect, fov: 34 });
      let extent = 0;
      for (const { x, y, z } of corners) {
        const side = x * Math.cos(yaw) - z * Math.sin(yaw);
        const forward = x * Math.sin(yaw) + z * Math.cos(yaw);
        const up = y * Math.cos(pitch) - forward * Math.sin(pitch);
        const depth = distance - y * Math.sin(pitch) - forward * Math.cos(pitch);
        assert.ok(depth > 0.2 && depth < 240);
        const halfHeight = depth * Math.tan(17 * Math.PI / 180);
        extent = Math.max(extent, Math.abs(side) / (halfHeight * aspect), Math.abs(up) / halfHeight);
      }
      assert.ok(extent > 0.85 && extent < 0.99, `${name} fit at aspect ${aspect}: ${extent}`);
    }
  }
}

// Check both rows of ISO Enter, including the notch next to ù.
function rects(k) {
  if (k.shape !== "iso-enter") return [k];
  return [
    { ...k, h: 1 },
    { ...k, x: k.x + 0.25, y: k.y + 1, w: k.w - 0.25, h: 1 },
  ];
}

function checkLayout(ff, iso, knob) {
  const layout = iso ? "ISO-IT" : "ANSI";
  const { keys, cols, rows } = buildLayoutGeometry(ff, layout, knob);
  const byId = new Map(keys.map((k) => [k.id, k]));
  checkFraming(cols, rows);
  const byCode = (code) => keys.filter((k) => keyCodes(k).includes(code));
  assert.equal(byCode("Backquote").length, 1);
  assert.equal(byCode("Space").length, ff === "Alice / Split" ? 2 : 1);
  for (const space of byCode("Space")) assert.equal(keySoundKind(space), "space");
  assert.equal(keySoundKind(byCode("KeyA")[0]), "alpha");
  assert.equal(keySoundKind(byCode("Enter")[0]), "mod");
  assert.equal(byId.size, keys.length, "Duplicate key id");
  const KNOB_FORM_FACTORS = ["75%", "TKL (80%)", "Full / 96%", "Alice / Split"];
  assert.equal(byId.has("knob"), knob && KNOB_FORM_FACTORS.includes(ff));
  const enter = byId.get("enter");
  assert.deepEqual([enter.shape, enter.w, enter.h], iso ? ["iso-enter", 1.5, 2] : ["rect", 2.25, 1]);
  assert.equal(byId.get("lshift").w, iso ? 1.25 : 2.25);
  assert.equal(byId.has("iso-extra"), iso);
  assert.equal(byId.get("num-0")?.label ?? byId.get("esc").sub, iso ? "\\" : "`");
  const legends = {
    KeyQ: "Q", KeyW: "W", KeyE: "E", KeyR: "R", KeyT: "T", KeyY: "Y", KeyZ: "Z",
    Minus: iso ? "'" : "-", Equal: iso ? "ì" : "=", BracketLeft: iso ? "è" : "[",
    BracketRight: iso ? "+" : "]", Semicolon: iso ? "ò" : ";", Quote: iso ? "à" : "'",
    Backslash: iso ? "ù" : "\\", Slash: iso ? "-" : "/", AltRight: iso ? "AltGr" : "ALT",
  };
  if (iso) legends.IntlBackslash = "< >";
  for (const [code, label] of Object.entries(legends)) {
    assert.deepEqual(keys.filter((k) => k.code === code).map((k) => k.label), [label], code);
  }

  const edges = new Map();
  const boxes = keys.flatMap(rects);
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.w > 0 && a.h > 0 && a.x + a.w <= cols && a.y + a.h <= rows, a.id);
    for (const b of boxes.slice(i + 1)) {
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox <= EPSILON || oy <= EPSILON, "Overlap " + a.id + " / " + b.id);
    }
    if (cols >= 18 && a.x >= 15.3) continue;
    const row = a.y.toFixed(2);
    edges.set(row, Math.max(edges.get(row) || 0, a.x + a.w));
  }
  assert.equal(edges.size, Math.floor(rows));
  for (const [row, edge] of edges) {
    assert.equal(edge, cols >= 18 ? 15 : cols, "Misaligned main row " + row);
  }

  // Every key should be reachable from the single Tab stop.
  const visited = new Set([0]);
  for (const index of visited) {
    for (const dir of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      visited.add(neighborIndex(keys, index, dir));
    }
  }
  assert.deepEqual(keys.filter((_, i) => !visited.has(i)).map((k) => k.id), [], "Unreachable keys");
  console.log(ff, layout, knob ? "with knob" : "", keys.length, "keys OK");
}

for (const ff of FORM_FACTORS) {
  for (const iso of [false, true]) {
    checkLayout(ff, iso, false);
    if (["75%", "TKL (80%)", "Full / 96%", "Alice / Split"].includes(ff)) checkLayout(ff, iso, true);
  }
}
// Verify tailored 3D board archetype classification (including real catalog regression fixtures)
import fs from "node:fs";
const catalog = JSON.parse(fs.readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8"));
const byTitle = (q) => catalog.items.find((x) => x.category === "board" && x.title.toLowerCase().includes(q.toLowerCase()));

assert.equal(resolveBoardArchetype({ title: "YUNZII C75 Cake Meow Wireless Mechanical Keyboard" }), "cat_ears");
assert.equal(resolveBoardArchetype({ title: "YUNZII C68 Hi-Fi Mechanical Keyboard" }), "cat_top");
assert.equal(resolveBoardArchetype({ title: "YUNZII X71 Transparent Wireless Gasket Mechanical Keyboard", translucent: true }), "sandwich_ice");
assert.equal(resolveBoardArchetype({ title: "YUNZII QL75 Retro Typewriter QMK/VIA Mechanical Keyboard" }), "typewriter");
assert.equal(resolveBoardArchetype({ title: "YUNZII AL80 QMK/VIA Aluminum LCD Mechanical Keyboard" }), "lcd_wedge");
assert.equal(resolveBoardArchetype({ title: "Praxis IM", form_factor: "Alice / Split", translucent: true }), "alice_ergo");
assert.equal(resolveBoardArchetype({ title: "YUNZII B87 Matcha Heart QMK/VIA Custom Mechanical Keyboard" }), "gasket_heart");
assert.equal(resolveBoardArchetype({ title: "Keychron K3 Pro", profile_height: "low" }), "low_slim");
assert.equal(resolveBoardArchetype(null), "high_wedge");

// Deterministic synthetic fixtures (never affected by live shop sell-outs)
assert.equal(resolveBoardArchetype({ title: "MonsGeek M6", form_factor: "Alice / Split" }), "alice_ergo");
assert.equal(resolveBoardArchetype({ title: "TOFU Jr", material: "aluminum", translucent: false }), "high_wedge");
assert.equal(resolveBoardArchetype({ title: "YUNZII B98 PRO", has_knob: true }), "high_wedge");

// Real catalog checks whenever those boards are in stock
const m6 = byTitle("MonsGeek M6");
if (m6) assert.equal(resolveBoardArchetype(m6), "alice_ergo");
const tofuJr = byTitle("TOFU Jr");
if (tofuJr) assert.equal(resolveBoardArchetype(tofuJr), "high_wedge");
const b98 = byTitle("YUNZII B98 PRO");
if (b98) {
  assert.equal(resolveBoardArchetype(b98), "high_wedge");
  assert.equal(b98.has_knob, true);
}
const b104 = byTitle("YUNZII B104");
if (b104) assert.equal(b104.has_knob, true);

console.log("Geometry, legends, navigation, key sounds, 3D archetypes and 3D framing OK");
