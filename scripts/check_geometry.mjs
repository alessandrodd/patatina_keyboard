// Geometry regression check for the 2D keyboard preview.
// Run: node scripts/check_geometry.mjs
// Verifies, for every form factor x layout: no overlapping keys, no duplicate ids,
// tidy right edges and a ragged-edge report so misaligned rows are obvious.
import { buildLayoutGeometry } from "../js/keyboard-preview.js";

const FORM_FACTORS = ["60%", "65%", "75%", "TKL (80%)", "Full / 96%", "Alice / Split"];
let failures = 0;

// The ISO Enter is L-shaped: 1.5u on top, only 1.25u (right aligned) on the bottom row.
// Its bounding box overlaps the neighbouring "#" key although the real shape does not.
function rects(k) {
  if (k.shape !== "iso-enter") return [k];
  return [
    { x: k.x, y: k.y, w: 1.5, h: 1 },
    { x: k.x + 0.25, y: k.y + 1, w: 1.25, h: 1 },
  ];
}
function overlapsLShape(a, b) {
  for (const ra of rects(a)) {
    for (const rb of rects(b)) {
      const ox = Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x);
      const oy = Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y);
      if (ox > 0.001 && oy > 0.001) return false;
    }
  }
  return true; // bounding boxes touch but real shapes do not
}

for (const ff of FORM_FACTORS) {
  for (const lm of ["ISO-DE", "ANSI"]) {
    const g = buildLayoutGeometry(ff, lm, false);
    const keys = g.keys;
    const issues = [];

    const ids = new Set();
    for (const k of keys) {
      if (ids.has(k.id)) issues.push("DUPLICATE id " + k.id);
      ids.add(k.id);
    }

    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = keys[i];
        const b = keys[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 0.001 && oy > 0.001 && !overlapsLShape(a, b)) {
          issues.push(`OVERLAP ${a.id}[${a.x},${a.y},w${a.w}] x ${b.id}[${b.x},${b.y},w${b.w}]`);
        }
      }
    }

    // Main block (left of the nav/numpad clusters) right edges per row
    const rowEdges = {};
    for (const k of keys) {
      if (k.x >= 15.3 && (ff === "TKL (80%)" || ff === "Full / 96%")) continue;
      if (k.id === "esc" && k.y === 0 && ff !== "60%" && ff !== "65%" && ff !== "Alice / Split") continue;
      const r = k.y.toFixed(2);
      rowEdges[r] = Math.max(rowEdges[r] || 0, k.x + k.w);
    }
    console.log(`${ff.padEnd(14)} ${lm.padEnd(7)} cols=${g.cols.toFixed(2)} rows=${g.rows.toFixed(2)} keys=${keys.length}`);
    console.log("    row right-edges: " + Object.entries(rowEdges).map(([y, x]) => `${y}:${x.toFixed(2)}`).join("  "));
    for (const s of issues) {
      failures++;
      console.log("    !! " + s);
    }
  }
}

if (failures) {
  console.error(`\n${failures} geometry problem(s)`);
  process.exit(1);
}
console.log("\nGeometry OK: no overlaps or duplicate ids");
