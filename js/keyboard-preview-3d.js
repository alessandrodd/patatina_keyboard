/**
 * Lazy-loaded interactive 3D mechanical keyboard preview built with Three.js.
 * Reuses buildLayoutGeometry() and WCAG colour helpers from keyboard-preview.js so every
 * form factor (60%, 65%, 75%, TKL, Full/96%, Alice/Split) and layout (ANSI, ISO-IT) stays in sync.
 */

import { buildLayoutGeometry, keyCodes, keySoundKind, legendOn, safeColor, shadeHex } from "./keyboard-preview.js";

const THREE_CDNS = [
  "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
  "https://unpkg.com/three@0.170.0/build/three.module.js",
];

let threeModule;
export async function loadThree(attempt = 0) {
  if (threeModule) return threeModule;
  let error;
  for (const url of THREE_CDNS) {
    try {
      threeModule = await import(attempt ? `${url}?retry=${attempt}` : url);
      return threeModule;
    } catch (err) {
      error = err;
    }
  }
  throw error;
}

export const CAMERA_PRESETS = {
  angle: { yaw: -0.34, pitch: 0.68 },
  front: { yaw: 0, pitch: 0.56 },
  side: { yaw: -1.08, pitch: 0.34 },
  top: { yaw: 0, pitch: 1.48 },
};

/**
 * Pick the tailored 3D chassis archetype for a catalog board so flagship models
 * (YUNZII cat-ear/sleeping-cat, stacked ice sandwich, retro typewriter, LCD CNC, Alice)
 * get their recognizable real silhouette while staying 100% dynamic with any keycaps.
 */
export function resolveBoardArchetype(board) {
  if (!board) return "high_wedge";
  const title = String(board.title || "");
  if (/\bc68\b/i.test(title)) return "cat_top";
  if (/\b(?:c75|c98|cake\s*meow|cake\s*kitten)\b/i.test(title)) return "cat_ears";
  if (/\b(?:ql75|ql108|typewriter)\b/i.test(title)) return "typewriter";
  if (board.form_factor === "Alice / Split") return "alice_ergo";
  if (board.translucent || board.mount_style === "sandwich") return "sandwich_ice";
  if (/\b(?:lcd|al80|if99)\b/i.test(title)) return "lcd_wedge";
  if (board.profile_height === "low") return "low_slim";
  if (/\bheart\b/i.test(title) && /yunzii/i.test(title)) return "gasket_heart";
  return "high_wedge";
}

// Fit each corner in camera space, including its distance towards the eye.
// Keep user zoom separate from the fit across chrome resizes and rebuilds.
export function fitDistance(corners, { yaw, pitch }, { fov, aspect }) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const tanV = Math.tan(fov * Math.PI / 360) * 0.94;
  const tanH = tanV * aspect;
  let distance = 0;
  for (const { x, y, z } of corners) {
    const horizontal = sy * x + cy * z;
    const depth = cp * horizontal + sp * y;
    const right = cy * x - sy * z;
    const up = cp * y - sp * horizontal;
    distance = Math.max(distance, depth + Math.max(Math.abs(right) / tanH, Math.abs(up) / tanV));
  }
  return distance;
}

const KEY_TRAVEL = 0.16;

function createRoundedRectShape(THREE, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  const hw = w / 2;
  const hh = h / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw + rad, -hh);
  s.lineTo(hw - rad, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  s.lineTo(hw, hh - rad);
  s.quadraticCurveTo(hw, hh, hw - rad, hh);
  s.lineTo(-hw + rad, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  s.lineTo(-hw, -hh + rad);
  s.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  return s;
}

/** Hollow rectangular frame (outer rounded rect minus inner rounded cutout) for stacked sandwich layers. */
function createRoundedFrameShape(THREE, outerW, outerH, outerR, innerW, innerH, innerR) {
  const shape = createRoundedRectShape(THREE, outerW, outerH, outerR);
  const rad = Math.min(innerR, innerW / 2, innerH / 2);
  const hw = innerW / 2;
  const hh = innerH / 2;
  const hole = new THREE.Path();
  // Clockwise winding for hole
  hole.moveTo(-hw + rad, -hh);
  hole.quadraticCurveTo(-hw, -hh, -hw, -hh + rad);
  hole.lineTo(-hw, hh - rad);
  hole.quadraticCurveTo(-hw, hh, -hw + rad, hh);
  hole.lineTo(hw - rad, hh);
  hole.quadraticCurveTo(hw, hh, hw, hh - rad);
  hole.lineTo(hw, -hh + rad);
  hole.quadraticCurveTo(hw, -hh, hw - rad, -hh);
  hole.lineTo(-hw + rad, -hh);
  shape.holes.push(hole);
  return shape;
}

/** Winged ergonomic Alice/Split chassis contour (Shape +Y = back, -Y = front). */
function createAliceCaseShape(THREE, w, d) {
  const hw = w / 2;
  const hd = d / 2;
  const s = new THREE.Shape();
  // Front-center subtle upward wrist notch, angled out to front-right corner
  s.moveTo(0, -hd + 0.42);
  s.quadraticCurveTo(hw * 0.45, -hd - 0.14, hw - 0.45, -hd - 0.12);
  s.quadraticCurveTo(hw + 0.14, -hd - 0.08, hw + 0.16, -hd + 0.52);
  // Right outer angled edge
  s.lineTo(hw + 0.02, hd - 0.55);
  s.quadraticCurveTo(hw, hd + 0.08, hw - 0.62, hd + 0.18);
  // Gently peaked back edge
  s.quadraticCurveTo(hw * 0.35, hd + 0.34, 0, hd + 0.08);
  s.quadraticCurveTo(-hw * 0.35, hd + 0.34, -hw + 0.62, hd + 0.18);
  s.quadraticCurveTo(-hw, hd + 0.08, -hw - 0.02, hd - 0.55);
  // Left outer angled edge
  s.lineTo(-hw - 0.16, -hd + 0.52);
  s.quadraticCurveTo(-hw - 0.14, -hd - 0.08, -hw + 0.45, -hd - 0.12);
  s.quadraticCurveTo(-hw * 0.45, -hd - 0.14, 0, -hd + 0.42);
  return s;
}

/** Smooth triangular cat-ear silhouette for YUNZII C75 / C98 Cake Meow & Cake Kitten. */
function createCatEarShape(THREE, baseW, height) {
  const hw = baseW / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.quadraticCurveTo(-hw * 0.82, height * 0.82, 0, height);
  s.quadraticCurveTo(hw * 0.82, height * 0.82, hw, 0);
  s.lineTo(-hw, 0);
  return s;
}

/** Tiny sculpted heart badge for YUNZII B87 Heart series. */
function createHeartShape(THREE, scale = 0.24) {
  const s = new THREE.Shape();
  s.moveTo(0, -0.75 * scale);
  s.bezierCurveTo(0.9 * scale, -0.1 * scale, 1.05 * scale, 0.85 * scale, 0.42 * scale, 1.0 * scale);
  s.bezierCurveTo(0.12 * scale, 1.05 * scale, 0, 0.72 * scale, 0, 0.55 * scale);
  s.bezierCurveTo(0, 0.72 * scale, -0.12 * scale, 1.05 * scale, -0.42 * scale, 1.0 * scale);
  s.bezierCurveTo(-1.05 * scale, 0.85 * scale, -0.9 * scale, -0.1 * scale, 0, -0.75 * scale);
  return s;
}

/** Tiny glowing pixel-kitty TFT display texture for LCD boards (YUNZII AL80 / IF99 / B98 Pro). */
function makeLcdScreenTexture(THREE, accentHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 112;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#17141E";
  ctx.fillRect(0, 0, 192, 112);

  // Soft pastel screen border glow
  ctx.strokeStyle = accentHex || "#F49EB2";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 184, 104);

  // Cute tiny black-kitty face with green eyes on the left side of the mini LCD
  ctx.fillStyle = "#2E2938";
  ctx.beginPath();
  ctx.moveTo(28, 52); ctx.lineTo(34, 24); ctx.lineTo(52, 42); ctx.closePath();
  ctx.moveTo(86, 52); ctx.lineTo(80, 24); ctx.lineTo(62, 42); ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(57, 64, 30, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4ADE80";
  ctx.beginPath();
  ctx.arc(45, 62, 7.5, 0, Math.PI * 2);
  ctx.arc(69, 62, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#141218";
  ctx.beginPath();
  ctx.arc(45, 62, 4, 0, Math.PI * 2);
  ctx.arc(69, 62, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F7A1B5";
  ctx.beginPath();
  ctx.moveTo(57, 74); ctx.lineTo(53, 69); ctx.lineTo(61, 69); ctx.closePath();
  ctx.fill();

  // Status readout on the right side of the mini LCD
  ctx.fillStyle = "#FFE8EE";
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.textAlign = "left";
  ctx.fillText("12:25", 102, 54);
  ctx.fillStyle = accentHex || "#F49EB2";
  ctx.font = '700 14px "Nunito", sans-serif';
  ctx.fillText("BT · 100%", 102, 80);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Cute sleeping-cat face canvas texture with soft transparent oval edges for the YUNZII C68 top silhouette. */
function makeSleepingCatTexture(THREE, caseHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 160, 96);

  // Rosy cheeks
  ctx.fillStyle = "rgba(244, 152, 174, 0.62)";
  ctx.beginPath();
  ctx.ellipse(42, 58, 12, 7, 0, 0, Math.PI * 2);
  ctx.ellipse(118, 58, 12, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Peaceful closed sleeping eyes + tiny w-smile
  ctx.strokeStyle = legendOn(caseHex, "#4A3A40");
  ctx.lineWidth = 4.8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(54, 46, 11, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(106, 46, 11, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.fillStyle = "#F09BB0";
  ctx.beginPath();
  ctx.moveTo(80, 62); ctx.lineTo(74, 54); ctx.lineTo(86, 54); ctx.closePath();
  ctx.fill();

  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(74, 64, 6, 0.1 * Math.PI, 0.95 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(86, 64, 6, 0.05 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// In the shape plane +Y points down the layout, towards the spacebar.
// The narrower lower row leaves the quarter-unit notch beside ù.
function isoEnterShape(THREE, w, d, r) {
  const x = w / 2;
  const z = d / 2;
  const step = -x + 0.25;
  const edge = z - 1;
  const s = new THREE.Shape();
  s.moveTo(-x + r, -z);
  s.lineTo(x - r, -z);
  s.quadraticCurveTo(x, -z, x, -z + r);
  s.lineTo(x, z - r);
  s.quadraticCurveTo(x, z, x - r, z);
  s.lineTo(step + r, z);
  s.quadraticCurveTo(step, z, step, z - r);
  s.lineTo(step, edge + r);
  s.quadraticCurveTo(step, edge, step - r, edge);
  s.lineTo(-x + r, edge);
  s.quadraticCurveTo(-x, edge, -x, edge - r);
  s.lineTo(-x, -z + r);
  s.quadraticCurveTo(-x, -z, -x + r, -z);
  return s;
}

// One mesh per key, including ISO Enter and round typewriter caps. The legend uses the actual top face,
// so it cannot sink below the bevel or create a separate hit target.
function keycapGeometry(THREE, key, height, inset, rounded, typewriter = false) {
  const bevel = 0.035;
  const w = key.w - 0.08 - 2 * bevel;
  const d = key.h - 0.08 - 2 * bevel;
  let shape;
  if (key.shape === "iso-enter") {
    shape = isoEnterShape(THREE, w, d, 0.08);
  } else if (typewriter && key.w <= 1.25 && key.h <= 1.05) {
    // Classic circular typewriter keycap
    const r = Math.min(w, d) * 0.48;
    shape = new THREE.Shape();
    shape.absarc(0, 0, r, 0, Math.PI * 2, false);
  } else if (typewriter) {
    // Pill-rounded wide typewriter modifier / spacebar
    shape = createRoundedRectShape(THREE, w, d, Math.min(w, d) * 0.46);
  } else {
    shape = createRoundedRectShape(THREE, w, d, rounded ? 0.16 : 0.08);
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height - 2 * bevel, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, curveSegments: typewriter ? 14 : 3,
  });
  // +Y becomes +Z (front), +Z becomes -Y. Put the first cap at the top.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, height - bevel, 0);
  const { position, uv } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const shrink = 2 * inset * position.getY(i) / height;
    uv.setXY(i, 0.5 + x / w, 0.5 - z / d);
    position.setX(i, x * (1 - shrink / w));
    position.setZ(i, z * (1 - shrink / d));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Draw a crisp keycap top texture (with optional subtle dish highlight and cute cat/bear/blossom artisan art). */
function makeKeycapTopTexture(THREE, { label, sub, fill, legendColor, isArtisan, artisanThemes, roundedProfile, key }) {
  const cw = Math.min(512, 128 * key.w);
  const ch = 128 * key.h;
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");

  // Base fill
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, cw, ch);

  // Subtle sculpted dish radial sheen
  const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.46, 6, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.56);
  grad.addColorStop(0, "rgba(255,255,255,0.16)");
  grad.addColorStop(0.75, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0,0.08)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cw, ch);

  // Subtle rim highlight for MOA/rounded profiles
  if (roundedProfile) {
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, cw - 10, ch - 10);
  }

  ctx.fillStyle = legendColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (isArtisan) {
    const cx = cw / 2;
    const cy = ch / 2;
    if (artisanThemes.includes("cat")) {
      // Cute flat cat paw
      ctx.beginPath();
      ctx.ellipse(cx, cy + 12, 22, 17, 0, 0, Math.PI * 2);
      ctx.fill();
      [
        [-22, -11],
        [-8, -22],
        [8, -22],
        [22, -11],
      ].forEach(([dx, dy]) => {
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, 9.5, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (artisanThemes.includes("bear")) {
      // Cute bear face
      ctx.beginPath();
      ctx.arc(cx - 20, cy - 20, 12, 0, Math.PI * 2);
      ctx.moveTo(cx + 32, cy - 20);
      ctx.arc(cx + 20, cy - 20, 12, 0, Math.PI * 2);
      ctx.moveTo(cx + 26, cy + 4);
      ctx.arc(cx, cy + 4, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx - 9, cy - 1, 3.8, 0, Math.PI * 2);
      ctx.moveTo(cx + 12.8, cy - 1);
      ctx.arc(cx + 9, cy - 1, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx, cy + 10, 9, 6.2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Cute blossom
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18, 13, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#FFF5CC";
      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (label) {
    const fontSize = label.length >= 5 ? 28 : label.length >= 4 ? 32 : label.length >= 3 ? 38 : 48;
    ctx.font = `700 ${fontSize}px "JetBrains Mono", "Nunito", sans-serif`;
    const iso = key.shape === "iso-enter";
    ctx.fillText(label, cw / 2, iso ? ch / 4 : ch / 2 + 2, cw - 14);
    if (sub) {
      ctx.globalAlpha = 0.78;
      ctx.font = `700 22px "JetBrains Mono", sans-serif`;
      ctx.fillText(sub, iso ? cw / 2 + 16 : cw - 24, iso ? ch * 0.74 : ch - 22);
      ctx.globalAlpha = 1;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeWoodTexture(THREE, baseHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = "rgba(42, 22, 8, 0.16)";
  for (let y = 6; y < 128; y += 11) {
    ctx.lineWidth = 2 + (y % 3);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(85, y + ((y % 2) ? 4 : -4), 170, y - 3, 256, y + 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  // ExtrudeGeometry supplies UVs in model units.
  tex.repeat.set(0.13, 0.38);
  return tex;
}

function makeDeskmatTexture(THREE, pal) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = pal.alpha;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle stitched border
  ctx.strokeStyle = pal.mod;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 240);

  ctx.save();
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = pal.accent;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(18, 18, 476, 220);
  ctx.restore();

  // Soft corner decorative dots
  ctx.fillStyle = pal.accent;
  ctx.globalAlpha = 0.24;
  ctx.beginPath();
  ctx.arc(462, 212, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.mod;
  ctx.globalAlpha = 0.36;
  ctx.beginPath();
  ctx.arc(432, 220, 10, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class KeyboardPreview3D {
  constructor(THREE, viewport, onKeyTrigger, showPanel, onError) {
    this.THREE = THREE;
    this.viewport = viewport;
    this.onKeyTrigger = onKeyTrigger;
    this.showPanel = showPanel;
    this.onError = onError;
    this.events = new AbortController();
    this.motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.disposables = [];
    this.pickMeshes = [];
    this.codeToKeys = new Map();
    this.animatedKeys = new Set();
    this.activePointers = new Map();
    this.active = false;
    this.contextLost = false;
    this.rafId = 0;
    this.view = { ...CAMERA_PRESETS.angle, zoom: 1 };
    this.target = { ...this.view };
    this._tick = this._tick.bind(this);
  }

  init() {
    const { THREE, viewport } = this;
    const { signal } = this.events;
    const canvas = document.createElement("canvas");
    this.canvas = canvas;
    canvas.className = "kb3d-canvas";
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "group");
    canvas.setAttribute("aria-label", "3D keyboard. Drag sideways or use arrow keys to rotate, pinch, scroll or press plus and minus to zoom, Home to reset. Tap a key or type to hear switches.");

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;

    const scene = new THREE.Scene();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.2, 240);
    this.camera = camera;

    // Warm cozy studio lighting
    const hemi = new THREE.HemisphereLight(0xfffaf6, 0xeadad4, 1.45);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.65);
    keyLight.position.set(7, 15, 9);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 42;
    keyLight.shadow.camera.left = -16;
    keyLight.shadow.camera.right = 16;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.015;
    renderer.shadowMap.autoUpdate = false;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xfbe2eb, 0.85);
    rimLight.position.set(-10, 7, -8);
    scene.add(rimLight);

    // Subtle shadow-catching studio floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.ShadowMaterial({ opacity: 0.16 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);

    viewport.prepend(canvas);
    for (const button of viewport.querySelectorAll("[data-preset]")) {
      button.addEventListener("click", () => this.applyPreset(button.dataset.preset), { signal });
    }
    this.applyPreset("angle");
    this._bindInteractions(canvas);
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this._pause();
      this.showPanel("fallback");
    }, { signal });
    // Three reinstates its GL state first. Reuse the CPU-side scene and re-upload on draw.
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      if (!this.active) return;
      try {
        this.setActive(true, this.latestBuild);
      } catch (error) {
        this.onError(error);
      }
    }, { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this._pause();
      else this._requestFrame();
    }, { signal });
    window.addEventListener("blur", () => this._releasePointers(), { signal });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this._handleResize());
      this.resizeObserver.observe(canvas);
    } else {
      window.addEventListener("resize", () => this._handleResize(), { signal });
    }
  }

  setActive(active, build) {
    this.active = active;
    if (!active) {
      this._pause();
      return;
    }
    this.latestBuild = build;
    if (this.contextLost) return;
    this.showPanel("viewport");
    // The catalog resolves fresh objects on every stage refresh. Only changes
    // to the visible selection should allocate new geometry and textures.
    const buildKey = JSON.stringify(build);
    if (this.buildKey !== buildKey) {
      this._releasePointers();
      this._buildBoard(build);
      this.buildKey = buildKey;
    }
    this._handleResize();
    this._requestFrame();
  }

  dispose() {
    this.active = false;
    this._pause();
    this.events.abort();
    this.resizeObserver?.disconnect();
    this._clearBoard();
    this.scene?.traverse((object) => {
      object.geometry?.dispose();
      object.material?.dispose();
      object.shadow?.dispose();
    });
    this.renderer?.dispose();
    this.canvas?.remove();
  }

  _markPreset(name) {
    for (const button of this.viewport.querySelectorAll("[data-preset]")) {
      button.setAttribute("aria-pressed", String(button.dataset.preset === name));
    }
  }

  applyPreset(name) {
    const preset = CAMERA_PRESETS[name];
    const delta = preset.yaw - this.view.yaw;
    this.target.yaw = this.view.yaw + Math.atan2(Math.sin(delta), Math.cos(delta));
    this.target.pitch = preset.pitch;
    this.target.zoom = 1;
    this._markPreset(name);
    this._requestFrame();
  }

  _orbit(dx, dy) {
    this.target.yaw += dx;
    this.target.pitch = Math.max(0.18, Math.min(1.48, this.target.pitch + dy));
    this._markPreset(null);
    this._requestFrame();
  }

  _zoom(value) {
    this.target.zoom = Math.max(0.65, Math.min(2.2, value));
    this._requestFrame();
  }

  _bindInteractions(canvas) {
    const listen = (type, handler, options) => {
      canvas.addEventListener(type, handler, { ...options, signal: this.events.signal });
    };
    const raycaster = new this.THREE.Raycaster();
    const pointerNdc = new this.THREE.Vector2();

    const pickKeyAt = (clientX, clientY) => {
      if (!this.pickMeshes.length || !this.active || this.contextLost) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, this.camera);
      const hits = raycaster.intersectObjects(this.pickMeshes, false);
      return hits.length ? hits[0].object.userData.keyEntry || null : null;
    };

    const hitKeyAt = (clientX, clientY) => {
      const entry = pickKeyAt(clientX, clientY);
      if (entry) {
        this._pressKeyEntry(entry);
        this.onKeyTrigger?.(entry.kind, entry.id);
      }
    };

    listen("pointerdown", (e) => {
      if (e.button !== 0 || !this.active || this.contextLost || this.activePointers.size >= 2) return;
      canvas.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 1) {
        this.dragState = {
          id: e.pointerId,
          lastX: e.clientX,
          lastY: e.clientY,
          moved: 0,
        };
      } else if (this.activePointers.size === 2) {
        this.dragState = null;
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this.pinchStartZoom = this.target.zoom;
      }
    });

    listen("pointermove", (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 2 && this.pinchStartDist > 0) {
        const pts = Array.from(this.activePointers.values());
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this._zoom(this.pinchStartZoom * d / this.pinchStartDist);
        return;
      }

      if (this.dragState && this.dragState.id === e.pointerId) {
        const dx = e.clientX - this.dragState.lastX;
        const dy = e.clientY - this.dragState.lastY;
        this.dragState.moved += Math.hypot(dx, dy);
        this.dragState.lastX = e.clientX;
        this.dragState.lastY = e.clientY;
        // A vertical swipe belongs to the page (touch-action: pan-y), so a finger only turns the board
        // sideways. The Top / Front / Angle buttons tilt it.
        const tilt = e.pointerType === "touch" ? 0 : dy * 0.0075;
        if (this.dragState.moved >= 7) this._orbit(-dx * 0.0085, tilt);
      }
    });

    const endPointer = (e, allowClick) => {
      const wasDrag = this.dragState && this.dragState.id === e.pointerId;
      const moved = wasDrag ? this.dragState.moved : 99;
      this.activePointers.delete(e.pointerId);
      if (wasDrag) this.dragState = null;
      if (this.activePointers.size < 2) this.pinchStartDist = 0;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (allowClick && wasDrag && moved < 7) {
        hitKeyAt(e.clientX, e.clientY);
      }
    };

    listen("pointerup", (e) => endPointer(e, true));
    listen("pointercancel", (e) => endPointer(e, false));
    listen("lostpointercapture", (e) => endPointer(e, false));

    listen(
      "wheel",
      (e) => {
        if (e.ctrlKey || !e.deltaY) return;
        e.preventDefault();
        this._zoom(this.target.zoom * (e.deltaY > 0 ? 0.92 : 1.08));
      },
      { passive: false }
    );

    // Only reset camera on double-clicking empty canvas space so rapid key taps never undo zoom/angle (L3).
    listen("dblclick", (e) => {
      if (!pickKeyAt(e.clientX, e.clientY)) this.applyPreset("angle");
    });
    listen("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      switch (e.key) {
        case "ArrowLeft": this._orbit(-0.12, 0); break;
        case "ArrowRight": this._orbit(0.12, 0); break;
        case "ArrowUp": this._orbit(0, 0.1); break;
        case "ArrowDown": this._orbit(0, -0.1); break;
        case "+": case "=": this._zoom(this.target.zoom * 1.12); break;
        case "-": this._zoom(this.target.zoom / 1.12); break;
        case "Home": this.applyPreset("angle"); break;
        default: {
          if (e.repeat || e.key === "Tab") return;
          const kind = this.triggerCode(e.code);
          if (!kind) return;
          this.onKeyTrigger(kind);
        }
      }
      e.preventDefault();
    });
  }

  _releasePointers() {
    for (const id of this.activePointers.keys()) {
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    }
    this.activePointers.clear();
    this.dragState = null;
    this.pinchStartDist = 0;
  }

  _clearBoard() {
    if (this.boardRoot && this.scene) {
      this.scene.remove(this.boardRoot);
    }
    this.boardRoot = null;
    for (const resource of this.disposables) resource.dispose();
    this.disposables = [];
    this.pickMeshes = [];
    this.codeToKeys.clear();
    this.animatedKeys.clear();
  }

  _track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  _buildBoard(buildState) {
    const THREE = this.THREE;
    this._clearBoard();

    const { layoutMode, board, keycap, artisan, deskmat, cable, wristRest, caseColorOverride } = buildState;
    const archetype = resolveBoardArchetype(board);
    const formFactor = board?.form_factor || "75%";
    const hasKnob = board ? Boolean(board.has_knob) : true;
    const material = board?.material || (archetype === "lcd_wedge" ? "aluminum" : "aluminum");
    const mountStyle = board?.mount_style || "gasket";
    const sandwichFoam = Boolean(board?.sandwich_foam);
    const translucent = Boolean(board?.translucent) || archetype === "sandwich_ice";
    const lowProfile = archetype === "low_slim" || board?.profile_height === "low";
    const isCatSilicone = archetype === "cat_ears" || archetype === "cat_top";
    const isTypewriter = archetype === "typewriter";
    const keycapProfile = keycap?.profile || (isCatSilicone ? "MOA" : "Cherry");
    const roundedProfile = /^(MOA|MAO|MOG|XDA|DSA|BottleCap)$/i.test(keycapProfile);
    const tallProfile = /^(SA|MT3|KAT|KSA)$/i.test(keycapProfile);
    const useTypewriterCaps = isTypewriter && !keycap;

    const keyPal = {
      alpha: safeColor(keycap?.palette?.alpha || (isCatSilicone ? board?.palette?.alpha : null), "#FAF6EE"),
      mod: safeColor(keycap?.palette?.mod || (isCatSilicone ? board?.palette?.mod : null), "#DFD7C8"),
      accent: safeColor(keycap?.palette?.accent || (isCatSilicone ? board?.palette?.accent : null), "#D98A7C"),
      legend: safeColor(keycap?.palette?.legend, "#3A342E"),
    };
    const caseColor = safeColor(caseColorOverride || board?.palette?.case || board?.palette?.mod, "#E5DFD5");
    const artisanThemes = (artisan || keycap)?.themes || [];
    const hasCuteKeycap = Boolean(artisan) || artisanThemes.includes("cat") || artisanThemes.includes("bear");

    const { keys, cols, rows } = buildLayoutGeometry(formFactor, layoutMode, hasKnob);

    const U = 1.0; // 1u = 1 world unit
    const surfaceY = deskmat?.palette ? 0.08 : 0;
    const bezelX =
      archetype === "cat_top" ? 0.92
      : archetype === "cat_ears" ? 0.64
      : archetype === "sandwich_ice" ? 0.62
      : archetype === "typewriter" ? 0.62
      : archetype === "alice_ergo" ? 0.68
      : lowProfile ? 0.34
      : 0.48;
    const bezelZ =
      archetype === "cat_top" ? 0.64
      : archetype === "cat_ears" ? 0.62
      : archetype === "sandwich_ice" ? 0.62
      : archetype === "typewriter" ? 0.56
      : archetype === "alice_ergo" ? 0.66
      : lowProfile ? 0.34
      : 0.48;
    const extraBackZ =
      archetype === "typewriter" ? 1.35
      : archetype === "cat_ears" ? 0.85
      : archetype === "cat_top" ? 0.95
      : archetype === "lcd_wedge" ? 0.45
      : 0;
    const kbW = cols * U + bezelX * 2;
    const kbD = rows * U + bezelZ * 2;
    const caseH =
      lowProfile ? 0.38
      : archetype === "cat_ears" || archetype === "cat_top" ? 0.92
      : archetype === "sandwich_ice" ? 0.84
      : archetype === "typewriter" ? 0.94
      : 0.78;
    const tiltRad = lowProfile ? 0.055 : archetype === "typewriter" ? 0.125 : 0.105;

    const root = new THREE.Group();
    this.boardRoot = root;
    this.scene.add(root);

    // 1. Optional Deskmat underneath everything
    if (deskmat?.palette) {
      const dmPal = {
        alpha: safeColor(deskmat.palette.alpha, "#F2EAE4"),
        mod: safeColor(deskmat.palette.mod, "#D4C6BD"),
        accent: safeColor(deskmat.palette.accent, "#C44659"),
      };
      const dmW = kbW + 5.6;
      const rear = (cable ? 2.8 : 1.5) + extraBackZ;
      const front = wristRest ? 3.7 : 1.5;
      const dmD = kbD + rear + front;
      const dmGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, dmW, dmD, 0.65), {
        depth: 0.08,
        bevelEnabled: false,
      }));
      dmGeo.rotateX(-Math.PI / 2);
      const dmTex = this._track(makeDeskmatTexture(THREE, dmPal));
      const pos = dmGeo.attributes.position;
      const uv = dmGeo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) + dmW / 2) / dmW, 1 - (pos.getZ(i) + dmD / 2) / dmD);
      }
      const dmMat = this._track(new THREE.MeshStandardMaterial({ map: dmTex, roughness: 0.92, metalness: 0.02 }));
      const dmMesh = new THREE.Mesh(dmGeo, dmMat);
      dmMesh.position.z = (front - rear) / 2;
      dmMesh.receiveShadow = true;
      root.add(dmMesh);
    }

    // 2. Tilted keyboard chassis group
    const kbGroup = new THREE.Group();
    kbGroup.rotation.x = tiltRad;
    kbGroup.position.y = surfaceY + Math.sin(tiltRad) * (kbD / 2);
    root.add(kbGroup);

    // Rubber feet support the raised rear edge.
    const footH = Math.sin(tiltRad) * (kbD - 0.5);
    const footGeo = this._track(new THREE.BoxGeometry(1.2, footH, 0.42));
    const footMat = this._track(new THREE.MeshStandardMaterial({ color: 0x38353a, roughness: 0.9 }));
    for (const x of [-kbW / 2 + 1.35, kbW / 2 - 1.35]) {
      const foot = new THREE.Mesh(footGeo, footMat);
      foot.position.set(x, surfaceY + footH / 2, -kbD / 2 + 0.6);
      foot.castShadow = true;
      root.add(foot);
    }

    // Case material by archetype & material
    let caseMat;
    if (archetype === "sandwich_ice") {
      caseMat = this._track(
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(shadeHex(caseColor, 22)),
          roughness: 0.16,
          metalness: 0.04,
          transparent: true,
          opacity: 0.66,
          depthWrite: false,
          clearcoat: 0.72,
          clearcoatRoughness: 0.14,
        })
      );
    } else if (material === "wood") {
      const woodTex = this._track(makeWoodTexture(THREE, caseColor));
      caseMat = this._track(new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.62, metalness: 0.04 }));
    } else if (isCatSilicone) {
      caseMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(caseColor), roughness: 0.62, metalness: 0.02 }));
    } else if (material === "aluminum" || archetype === "lcd_wedge") {
      caseMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(caseColor), roughness: 0.34, metalness: 0.46 }));
    } else {
      caseMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(caseColor), roughness: 0.52, metalness: 0.08 }));
    }

    const plateW = cols * U + 0.14;
    const plateD = rows * U + 0.14;
    let plateTopY = caseH + 0.06;

    // Build tailored 3D chassis per archetype!
    if (archetype === "sandwich_ice") {
      // Multi-layer stacked acrylic / polycarbonate sandwich with visible glowing mid-diffuser & corner standoffs
      const outerR = 0.44;
      const innerR = 0.2;

      // Layer 1: Clear bottom acrylic base plate
      const botGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.08, kbD - 0.08, outerR), {
        depth: 0.14, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2,
      }));
      botGeo.rotateX(-Math.PI / 2);
      botGeo.translate(0, 0.03, 0);
      const botMesh = new THREE.Mesh(botGeo, caseMat);
      botMesh.castShadow = true;
      botMesh.receiveShadow = true;
      botMesh.renderOrder = 1;
      kbGroup.add(botMesh);

      // Layer 2: Frosted glowing RGB diffuser middle layer (clean gap above bottom bevel)
      const diffGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.02, kbD - 0.02, outerR), {
        depth: 0.14, bevelEnabled: false,
      }));
      diffGeo.rotateX(-Math.PI / 2);
      const diffMat = this._track(new THREE.MeshStandardMaterial({
        color: 0xe6f3ff,
        emissive: new THREE.Color(shadeHex(keyPal.accent, 25)),
        emissiveIntensity: 0.36,
        roughness: 0.32,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
      }));
      const diffMesh = new THREE.Mesh(diffGeo, diffMat);
      diffMesh.position.y = 0.22;
      diffMesh.renderOrder = 2;
      kbGroup.add(diffMesh);

      // Layer 3: Visible inner switch plate sitting above diffuser
      const innerPlateMat = this._track(new THREE.MeshStandardMaterial({
        color: 0xf4f7fb, roughness: 0.35, metalness: 0.25,
      }));
      const innerPlate = new THREE.Mesh(this._track(new THREE.BoxGeometry(plateW + 0.24, 0.08, plateD + 0.24)), innerPlateMat);
      innerPlate.position.y = 0.42;
      innerPlate.receiveShadow = true;
      kbGroup.add(innerPlate);

      // Layer 4: Stacked clear acrylic mid-spacer frame (0.45..0.60, clean gap below top bevel at 0.63)
      const frameShape = createRoundedFrameShape(THREE, kbW, kbD, outerR, plateW + 0.08, plateD + 0.08, innerR);
      const midRingGeo = this._track(new THREE.ExtrudeGeometry(frameShape, { depth: 0.15, bevelEnabled: false }));
      midRingGeo.rotateX(-Math.PI / 2);
      const midRing = new THREE.Mesh(midRingGeo, caseMat);
      midRing.position.y = 0.45;
      midRing.renderOrder = 3;
      kbGroup.add(midRing);

      // Layer 5: Clear bevelled top acrylic bezel frame (bevel starts at 0.63)
      const topFrameGeo = this._track(new THREE.ExtrudeGeometry(frameShape, {
        depth: 0.17, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2,
      }));
      topFrameGeo.rotateX(-Math.PI / 2);
      const topFrame = new THREE.Mesh(topFrameGeo, caseMat);
      topFrame.position.y = 0.67;
      topFrame.castShadow = true;
      topFrame.renderOrder = 4;
      kbGroup.add(topFrame);

      // Subtle frosted seam lines in the gaps between stacked layers
      const seamMat = this._track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.48, depthWrite: false }));
      for (const sy of [0.205, 0.37, 0.61]) {
        const seamGeo = this._track(new THREE.ExtrudeGeometry(frameShape, { depth: 0.014, bevelEnabled: false }));
        seamGeo.rotateX(-Math.PI / 2);
        const seam = new THREE.Mesh(seamGeo, seamMat);
        seam.position.y = sy;
        seam.renderOrder = 5;
        kbGroup.add(seam);
      }

      // Metallic corner & center-edge standoffs + hex screws through the acrylic stack
      const postGeo = this._track(new THREE.CylinderGeometry(0.085, 0.085, caseH + 0.03, 12));
      const headGeo = this._track(new THREE.CylinderGeometry(0.145, 0.145, 0.04, 6));
      const brassMat = this._track(new THREE.MeshStandardMaterial({ color: 0xdcc48b, roughness: 0.25, metalness: 0.85 }));
      const sx = kbW / 2 - 0.27;
      const sz = kbD / 2 - 0.27;
      for (const [px, pz] of [[-sx, -sz], [0, -sz], [sx, -sz], [-sx, sz], [0, sz], [sx, sz]]) {
        const post = new THREE.Mesh(postGeo, brassMat);
        post.position.set(px, caseH / 2 + 0.02, pz);
        kbGroup.add(post);
        const head = new THREE.Mesh(headGeo, brassMat);
        head.position.set(px, caseH + 0.06, pz);
        kbGroup.add(head);
      }

      // Soft studio underglow beneath the translucent ice shell
      const glowGeo = this._track(new THREE.ShapeGeometry(createRoundedRectShape(THREE, kbW + 0.3, kbD + 0.3, 0.55)));
      const glowMat = this._track(new THREE.MeshBasicMaterial({
        color: new THREE.Color(shadeHex(keyPal.accent, 30)),
        transparent: true, opacity: 0.24, depthWrite: false,
      }));
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.rotation.x = -Math.PI / 2;
      glowMesh.position.y = 0.03;
      kbGroup.add(glowMesh);

      plateTopY = 0.56;
    } else if (archetype === "cat_ears") {
      // YUNZII C75 / C98 Cake Meow & Cake Kitten: puffy silicone shell + 3D sculpted cat ears on back rim
      const outerGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.28, kbD - 0.28, 0.72), {
        depth: caseH - 0.32, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.15, bevelSegments: 5,
      }));
      outerGeo.rotateX(-Math.PI / 2);
      outerGeo.translate(0, 0.16, 0);
      const caseMesh = new THREE.Mesh(outerGeo, caseMat);
      caseMesh.castShadow = true;
      caseMesh.receiveShadow = true;
      kbGroup.add(caseMesh);

      // Soft creamy lower silicone trim
      const trimGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.16, kbD - 0.16, 0.74), {
        depth: 0.14, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3,
      }));
      trimGeo.rotateX(-Math.PI / 2);
      const trimMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(caseColor, 18)), roughness: 0.65 }));
      const trimMesh = new THREE.Mesh(trimGeo, trimMat);
      trimMesh.position.y = 0.04;
      kbGroup.add(trimMesh);

      // Two adorable 3D sculpted cat ears rising along the top/back rim
      const earW = Math.min(2.7, kbW * 0.18);
      const earH = 1.05;
      const earGeo = this._track(new THREE.ExtrudeGeometry(createCatEarShape(THREE, earW, earH), {
        depth: caseH * 0.68, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 4,
      }));
      earGeo.rotateX(-Math.PI / 2);

      const innerEarGeo = this._track(new THREE.ExtrudeGeometry(createCatEarShape(THREE, earW * 0.56, earH * 0.56), {
        depth: 0.08, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2,
      }));
      innerEarGeo.rotateX(-Math.PI / 2);
      const innerEarMat = this._track(new THREE.MeshStandardMaterial({
        color: new THREE.Color(shadeHex(keyPal.accent, 22)), roughness: 0.55,
      }));

      for (const side of [-1, 1]) {
        const earGroup = new THREE.Group();
        earGroup.position.set(side * kbW * 0.27, 0.14, -kbD / 2 + 0.24);
        earGroup.rotation.y = side * -0.07;

        const earMesh = new THREE.Mesh(earGeo, caseMat);
        earMesh.castShadow = true;
        earMesh.receiveShadow = true;
        earGroup.add(earMesh);

        const padMesh = new THREE.Mesh(innerEarGeo, innerEarMat);
        padMesh.position.set(0, caseH * 0.68 + 0.12, -0.08);
        earGroup.add(padMesh);
        kbGroup.add(earGroup);
      }
    } else if (archetype === "cat_top") {
      // YUNZII C68: wide pill-rounded silicone body + cute 3D sleeping cat perched on top center
      const pillR = Math.min(kbD * 0.44, 1.9);
      const pillGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.32, kbD - 0.32, pillR), {
        depth: caseH - 0.34, bevelEnabled: true, bevelThickness: 0.17, bevelSize: 0.16, bevelSegments: 5,
      }));
      pillGeo.rotateX(-Math.PI / 2);
      pillGeo.translate(0, 0.17, 0);
      const caseMesh = new THREE.Mesh(pillGeo, caseMat);
      caseMesh.castShadow = true;
      caseMesh.receiveShadow = true;
      kbGroup.add(caseMesh);

      // Cute 3D sleeping cat head + ears + paws perched visibly on the top center rim
      const catGroup = new THREE.Group();
      catGroup.position.set(0, caseH + 0.06, -kbD / 2 - 0.16);

      const headGeo = this._track(new THREE.SphereGeometry(1.08, 24, 18));
      headGeo.scale(1.36, 0.78, 0.92);
      const headMesh = new THREE.Mesh(headGeo, caseMat);
      headMesh.castShadow = true;
      headMesh.receiveShadow = true;
      catGroup.add(headMesh);

      // Transparent sleeping-face decal positioned cleanly proud of the curved crown (zero sphere occlusion)
      const faceTex = this._track(makeSleepingCatTexture(THREE, caseColor));
      const faceMat = this._track(new THREE.MeshStandardMaterial({
        map: faceTex,
        transparent: true,
        roughness: 0.6,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }));
      const faceMesh = new THREE.Mesh(this._track(new THREE.PlaneGeometry(1.56, 0.92)), faceMat);
      faceMesh.rotation.x = -Math.PI / 2 + 0.42;
      faceMesh.position.set(0, 0.82, 0.34);
      catGroup.add(faceMesh);

      // Little ears & tiny resting front paws
      const tinyEarGeo = this._track(new THREE.ConeGeometry(0.4, 0.7, 16));
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(tinyEarGeo, caseMat);
        ear.position.set(side * 0.94, 0.56, -0.34);
        ear.rotation.z = side * -0.45;
        ear.rotation.x = -0.25;
        ear.castShadow = true;
        catGroup.add(ear);

        const paw = new THREE.Mesh(this._track(new THREE.SphereGeometry(0.34, 14, 12)), caseMat);
        paw.scale.set(1.25, 0.68, 1.0);
        paw.position.set(side * 1.24, 0.18, 0.52);
        paw.castShadow = true;
        catGroup.add(paw);
      }
      kbGroup.add(catGroup);
    } else if (archetype === "typewriter") {
      // YUNZII QL75 / QL108: stepped retro typewriter chassis + rear carriage bar + chrome levers/knobs
      const mainGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.16, kbD - 0.14, 0.46), {
        depth: caseH - 0.18, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.08, bevelSegments: 3,
      }));
      mainGeo.rotateX(-Math.PI / 2);
      mainGeo.translate(0, 0.09, 0);
      const caseMesh = new THREE.Mesh(mainGeo, caseMat);
      caseMesh.castShadow = true;
      caseMesh.receiveShadow = true;
      kbGroup.add(caseMesh);

      // Raised stepped vintage rear carriage housing + recessed tablet/paper slot
      const carriageD = 1.48;
      const carriageH = caseH + 0.46;
      const carriageGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW - 0.24, carriageD, 0.36), {
        depth: carriageH - 0.16, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: 3,
      }));
      carriageGeo.rotateX(-Math.PI / 2);
      const carriage = new THREE.Mesh(carriageGeo, caseMat);
      carriage.position.set(0, 0.08, -kbD / 2 - carriageD * 0.42);
      carriage.castShadow = true;
      carriage.receiveShadow = true;
      kbGroup.add(carriage);

      // Dark paper/tablet groove across the carriage top
      const slotMat = this._track(new THREE.MeshStandardMaterial({ color: 0x2a262c, roughness: 0.8 }));
      const slot = new THREE.Mesh(this._track(new THREE.BoxGeometry(kbW - 2.6, 0.09, 0.26)), slotMat);
      slot.position.set(0, carriageH - 0.02, -kbD / 2 - carriageD * 0.44);
      kbGroup.add(slot);

      // Chrome typewriter bail bar & twin retro rotary knobs
      const chromeMat = this._track(new THREE.MeshStandardMaterial({ color: 0xe6eaf0, roughness: 0.18, metalness: 0.88 }));
      const bar = new THREE.Mesh(this._track(new THREE.CylinderGeometry(0.06, 0.06, kbW - 2.0, 14)), chromeMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, carriageH + 0.18, -kbD / 2 - carriageD * 0.62);
      bar.castShadow = true;
      kbGroup.add(bar);

      const dialGeo = this._track(new THREE.CylinderGeometry(0.32, 0.36, 0.34, 24));
      const sideDialGeo = this._track(new THREE.CylinderGeometry(0.28, 0.28, 0.46, 20));
      for (const side of [-1, 1]) {
        const topDial = new THREE.Mesh(dialGeo, chromeMat);
        topDial.position.set(side * (kbW / 2 - 0.72), carriageH + 0.15, -kbD / 2 - carriageD * 0.42);
        topDial.castShadow = true;
        kbGroup.add(topDial);

        const sideDial = new THREE.Mesh(sideDialGeo, chromeMat);
        sideDial.rotation.z = Math.PI / 2;
        sideDial.position.set(side * (kbW / 2 + 0.14), carriageH * 0.65, -kbD / 2 - carriageD * 0.42);
        sideDial.castShadow = true;
        kbGroup.add(sideDial);
      }
    } else if (archetype === "alice_ergo") {
      // True winged ergonomic Alice/Split chassis contour
      const aliceGeo = this._track(new THREE.ExtrudeGeometry(createAliceCaseShape(THREE, kbW, kbD), {
        depth: caseH - 0.16, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: 3,
      }));
      aliceGeo.rotateX(-Math.PI / 2);
      aliceGeo.translate(0, 0.08, 0);
      const caseMesh = new THREE.Mesh(aliceGeo, caseMat);
      caseMesh.castShadow = true;
      caseMesh.receiveShadow = true;
      kbGroup.add(caseMesh);

      // Subtle metallic accent badge between split halves
      const badgeMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(keyPal.accent, 6)), roughness: 0.3, metalness: 0.55 }));
      const badge = new THREE.Mesh(this._track(new THREE.BoxGeometry(0.26, 0.07, 1.35)), badgeMat);
      badge.position.set(-0.22, caseH + 0.05, 0.3);
      kbGroup.add(badge);
    } else {
      // high_wedge, low_slim, lcd_wedge, gasket_heart
      const cornerR = archetype === "lcd_wedge" ? 0.18 : lowProfile ? 0.24 : 0.34;
      const bevelSz = archetype === "lcd_wedge" ? 0.05 : 0.065;
      const caseShape = createRoundedRectShape(THREE, kbW - 0.12, kbD - 0.12, cornerR);
      const caseGeo = this._track(
        new THREE.ExtrudeGeometry(caseShape, {
          depth: caseH - 0.14,
          bevelEnabled: true,
          bevelThickness: 0.07,
          bevelSize: bevelSz,
          bevelSegments: 3,
        })
      );
      caseGeo.rotateX(-Math.PI / 2);
      caseGeo.translate(0, 0.07, 0);
      const caseMesh = new THREE.Mesh(caseGeo, caseMat);
      caseMesh.castShadow = true;
      caseMesh.receiveShadow = true;
      kbGroup.add(caseMesh);

      // Subtle two-piece CNC parting seam on high-profile/LCD wedges (or foam mid-layer if flagged)
      if (!lowProfile) {
        const seamColor = sandwichFoam ? 0xf8f1e8 : shadeHex(caseColor, -24);
        const seamDepth = sandwichFoam ? 0.11 : 0.035;
        const midGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, kbW + 0.02, kbD + 0.02, cornerR + 0.04), {
          depth: seamDepth, bevelEnabled: false,
        }));
        midGeo.rotateX(-Math.PI / 2);
        const midMesh = new THREE.Mesh(midGeo, this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(seamColor), roughness: 0.45 })));
        midMesh.position.y = caseH * 0.46;
        kbGroup.add(midMesh);
      }

      // Mini glowing TFT LCD display bezel on top-right for AL80 / IF99 / B98 Pro
      if (archetype === "lcd_wedge") {
        const screenHousingW = 2.2;
        const screenHousingD = 1.15;
        const screenZ = -kbD / 2 - 0.36;
        const housingGeo = this._track(new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, screenHousingW, screenHousingD, 0.16), {
          depth: 0.28, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2,
        }));
        housingGeo.rotateX(-Math.PI / 2);
        const housing = new THREE.Mesh(housingGeo, caseMat);
        housing.position.set(kbW / 2 - screenHousingW / 2 - 0.42, caseH - 0.06, screenZ);
        housing.castShadow = true;
        kbGroup.add(housing);

        const screenTex = this._track(makeLcdScreenTexture(THREE, keyPal.accent));
        const screenMat = this._track(new THREE.MeshStandardMaterial({
          map: screenTex,
          emissiveMap: screenTex,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: 0.55,
          roughness: 0.15,
          metalness: 0.1,
        }));
        const screenMesh = new THREE.Mesh(this._track(new THREE.PlaneGeometry(screenHousingW - 0.24, screenHousingD - 0.22)), screenMat);
        screenMesh.rotation.x = -Math.PI / 2;
        screenMesh.position.set(kbW / 2 - screenHousingW / 2 - 0.42, caseH + 0.255, screenZ);
        kbGroup.add(screenMesh);
      }

      // Cute sculpted 3D pastel heart badge on YUNZII B87 Heart series
      if (archetype === "gasket_heart") {
        const heartGeo = this._track(new THREE.ExtrudeGeometry(createHeartShape(THREE, 0.26), {
          depth: 0.06, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2,
        }));
        heartGeo.rotateX(-Math.PI / 2);
        const heartMat = this._track(new THREE.MeshStandardMaterial({
          color: new THREE.Color(keyPal.accent), roughness: 0.28, metalness: 0.25,
        }));
        const heart = new THREE.Mesh(heartGeo, heartMat);
        heart.position.set(kbW / 2 - 0.9, caseH + 0.06, kbD / 2 - 0.24);
        kbGroup.add(heart);
      }
    }

    // The plate top sits above the case bevel and meets the skirts exactly (sandwich already placed its inner plate).
    if (archetype !== "sandwich_ice") {
      const plateGeo = this._track(new THREE.BoxGeometry(plateW, 0.08, plateD));
      const plateMat = this._track(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(shadeHex(caseColor, -40)),
          roughness: 0.65,
          metalness: 0.2,
        })
      );
      const plateMesh = new THREE.Mesh(plateGeo, plateMat);
      plateMesh.position.y = plateTopY - 0.04;
      plateMesh.receiveShadow = true;
      kbGroup.add(plateMesh);
    }

    // 3. Keycaps & optional rotary knob
    const baseKeyH = lowProfile ? 0.24 : tallProfile ? 0.58 : roundedProfile ? 0.44 : 0.46;
    const inset = lowProfile ? 0.035 : roundedProfile ? 0.055 : 0.085;
    const startX = -(cols * U) / 2;
    const startZ = -(rows * U) / 2;

    // Shared side materials by role (keeps draw overhead tiny)
    const sideMats = {
      alpha: this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(keyPal.alpha, -12)), roughness: 0.55, metalness: 0.02 })),
      mod: this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(keyPal.mod, -12)), roughness: 0.55, metalness: 0.02 })),
      accent: this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(keyPal.accent, -12)), roughness: 0.5, metalness: 0.04 })),
    };
    const typewriterWallMat = useTypewriterCaps
      ? this._track(new THREE.MeshStandardMaterial({ color: 0xe2e6ec, roughness: 0.22, metalness: 0.82 }))
      : null;

    const geoCache = new Map();

    for (const k of keys) {
      const cx = startX + (k.x + k.w / 2) * U;
      const cz = startZ + (k.y + k.h / 2) * U;

      if (k.shape === "knob") {
        const knobGroup = new THREE.Group();
        knobGroup.position.set(cx, plateTopY, cz);
        const cylGeo = this._track(new THREE.CylinderGeometry(0.38, 0.41, 0.46, 28));
        const cylMat = this._track(
          new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(caseColor, -14)), roughness: 0.26, metalness: 0.72 })
        );
        const knobMesh = new THREE.Mesh(cylGeo, cylMat);
        knobMesh.position.y = 0.23;
        knobMesh.castShadow = true;
        knobGroup.add(knobMesh);

        const notchGeo = this._track(new THREE.BoxGeometry(0.05, 0.04, 0.2));
        const notchMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(legendOn(caseColor, null)), roughness: 0.4 }));
        const notch = new THREE.Mesh(notchGeo, notchMat);
        notch.position.set(0, 0.46, -0.14);
        knobGroup.add(notch);

        const entry = { id: k.id, code: "", kind: "mod", group: knobGroup, restY: plateTopY, press: 0 };
        knobMesh.userData.keyEntry = entry;
        this.pickMeshes.push(knobMesh);
        kbGroup.add(knobGroup);
        continue;
      }

      let fill = keyPal.alpha;
      let sideMat = sideMats.alpha;
      if (k.role === "mod") {
        fill = keyPal.mod;
        sideMat = sideMats.mod;
      } else if (k.role === "accent") {
        fill = keyPal.accent;
        sideMat = sideMats.accent;
      }
      if (k.id === "esc" && artisan?.palette?.accent) {
        fill = safeColor(artisan.palette.accent, fill);
        sideMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(fill, -14)), roughness: 0.35, metalness: 0.1 }));
      }

      const topColor = shadeHex(fill, 10);
      const legendColor = k.role === "alpha" ? legendOn(topColor, keyPal.legend) : legendOn(topColor, null);
      const isArtisanEsc = k.id === "esc" && hasCuteKeycap;
      const keyKind = keySoundKind(k);

      // Subtle Cherry/OEM sculpted row height variation (top rows slightly taller, home row lowest)
      const rowSculpt = lowProfile || roundedProfile ? 1.0 : k.y < 1.5 ? 1.08 : k.y < 3.0 ? 0.96 : 1.02;
      const kh = baseKeyH * rowSculpt;

      const keyGroup = new THREE.Group();
      keyGroup.position.set(cx, plateTopY, cz);
      kbGroup.add(keyGroup);

      const cacheKey = `${k.shape}_${k.w}_${k.h}_${kh}_${useTypewriterCaps ? "tw" : "std"}`;
      let geo = geoCache.get(cacheKey);
      if (!geo) {
        geo = this._track(keycapGeometry(THREE, k, kh, inset, roundedProfile, useTypewriterCaps));
        geoCache.set(cacheKey, geo);
      }
      const topTex = this._track(makeKeycapTopTexture(THREE, {
        key: k, label: k.label, sub: k.sub, fill: topColor, legendColor,
        isArtisan: isArtisanEsc, artisanThemes, roundedProfile: roundedProfile || useTypewriterCaps,
      }));
      const topMat = this._track(new THREE.MeshStandardMaterial({
        map: topTex, roughness: isArtisanEsc ? 0.3 : 0.52, metalness: 0.02,
      }));
      const wallMat = typewriterWallMat || sideMat;
      // ExtrudeGeometry groups caps and walls into two draw calls.
      const mesh = new THREE.Mesh(geo, [topMat, wallMat]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      keyGroup.add(mesh);

      const entry = { id: k.id, kind: keyKind, group: keyGroup, restY: plateTopY, press: 0 };
      mesh.userData.keyEntry = entry;
      this.pickMeshes.push(mesh);
      for (const code of keyCodes(k)) {
        if (!this.codeToKeys.has(code)) this.codeToKeys.set(code, []);
        this.codeToKeys.get(code).push(entry);
      }
    }

    // 4. Optional 3D Coiled USB-C Cable
    if (cable) {
      const cableHex = safeColor(cable.palette?.accent || cable.palette?.mod, "#C44659");
      const cableMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(cableHex), roughness: 0.42, metalness: 0.08 }));
      const portX = -kbW * 0.34;
      const backZ = -kbD / 2 - (archetype === "typewriter" ? 1.15 : 0);
      const yCable = surfaceY + 0.35;

      // USB-C housing plug
      const plug = new THREE.Mesh(
        this._track(new THREE.BoxGeometry(0.42, 0.24, 0.58)),
        this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(shadeHex(cableHex, -25)), roughness: 0.35, metalness: 0.4 }))
      );
      plug.position.set(portX, caseH / 2, backZ - 0.27);
      plug.castShadow = true;
      kbGroup.add(plug);

      // The plug follows the tilted case. Transform its exit into the desk frame
      // before curving down to the horizontal coil.
      const exit = plug.localToWorld(new THREE.Vector3(0, 0, -0.26));
      const coilZ = backZ - 1.95;
      const pts = [
        exit,
        exit.clone().add(new THREE.Vector3(0, 0, -0.22)),
        new THREE.Vector3(portX, yCable + 0.12, coilZ + 0.55),
        new THREE.Vector3(portX + 0.42, yCable, coilZ + 0.28),
      ];

      const coilStart = portX + 0.95;
      const coilTurns = 18;
      const coilLen = Math.min(5.2, kbW * 0.36);
      const coilR = 0.28;
      for (let i = 0; i <= coilTurns * 12; i++) {
        const t = i / (coilTurns * 12);
        const ang = t * coilTurns * Math.PI * 2;
        pts.push(
          new THREE.Vector3(
            coilStart + t * coilLen,
            yCable + Math.sin(ang) * coilR * 0.85,
            coilZ + Math.cos(ang) * coilR
          )
        );
      }
      const endCoilX = coilStart + coilLen;
      pts.push(new THREE.Vector3(endCoilX + 0.48, yCable, coilZ + coilR));
      pts.push(new THREE.Vector3(kbW / 2 + 2.4, yCable, coilZ + coilR));

      const curve = new THREE.CatmullRomCurve3(pts);
      curve.arcLengthDivisions = pts.length * 4;
      const tubeGeo = this._track(new THREE.TubeGeometry(curve, 340, 0.095, 8, false));
      const tubeMesh = new THREE.Mesh(tubeGeo, cableMat);
      tubeMesh.castShadow = true;
      root.add(tubeMesh);

      // Metallic aviator connector
      const aviator = new THREE.Mesh(
        this._track(new THREE.CylinderGeometry(0.18, 0.18, 0.9, 16)),
        this._track(new THREE.MeshStandardMaterial({ color: 0xd0d6df, roughness: 0.25, metalness: 0.82 }))
      );
      aviator.rotation.z = Math.PI / 2;
      aviator.position.set(endCoilX + 0.58, yCable, coilZ + coilR);
      aviator.castShadow = true;
      root.add(aviator);
    }

    // 5. Optional 3D Sloped Wrist Rest
    if (wristRest) {
      const wristColor = safeColor(wristRest.palette?.mod || wristRest.palette?.case, "#8E6542");
      const wrW = kbW - 0.12;
      const wrD = 2.0;
      const wrGeo = this._track(
        new THREE.ExtrudeGeometry(createRoundedRectShape(THREE, wrW, wrD, 0.28), {
          depth: 0.42,
          bevelEnabled: true,
          bevelThickness: 0.08,
          bevelSize: 0.07,
          bevelSegments: 3,
        })
      );
      wrGeo.rotateX(-Math.PI / 2);
      // Slope only the upper surface. The beveled base stays flat on the mat.
      const pos = wrGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const height = (pos.getY(i) + 0.08) * (lowProfile ? 0.72 : 1);
        pos.setY(i, height * (1 - 0.16 * pos.getZ(i)));
      }
      wrGeo.computeVertexNormals();
      const wrMat = this._track(new THREE.MeshStandardMaterial({ color: new THREE.Color(wristColor), roughness: 0.58, metalness: 0.05 }));
      const wrMesh = new THREE.Mesh(wrGeo, wrMat);
      wrMesh.position.set(0, surfaceY, kbD / 2 + wrD / 2 + 0.45);
      wrMesh.castShadow = true;
      wrMesh.receiveShadow = true;
      root.add(wrMesh);
    }

    // Include the complete tilted assembly and accessories, excluding the studio floor.
    const bounds = new THREE.Box3().setFromObject(root);
    this.center = bounds.getCenter(new THREE.Vector3());
    this.corners = [];
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          this.corners.push(new THREE.Vector3(x, y, z).sub(this.center));
        }
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  triggerCode(code) {
    if (!this.active || this.contextLost) return null;
    const entries = this.codeToKeys.get(code);
    if (!entries) return null;
    entries.forEach((entry) => this._pressKeyEntry(entry));
    return entries[0].kind;
  }

  _pressKeyEntry(entry) {
    entry.press = 1;
    this.animatedKeys.add(entry);
    this._requestFrame();
  }

  _handleResize() {
    if (!this.active || this.contextLost) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h || (w === this.width && h === this.height)) return;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.renderer.setSize(w, h, false);
    this._requestFrame();
  }

  _updateCamera(dt) {
    const damping = this.motion.matches ? 1 : 1 - Math.exp(-12 * dt);
    let moving = false;
    for (const field of ["yaw", "pitch", "zoom"]) {
      const delta = this.target[field] - this.view[field];
      if (damping === 1 || Math.abs(delta) < 0.0005) {
        this.view[field] = this.target[field];
      } else {
        this.view[field] += delta * damping;
        moving = true;
      }
    }

    const { yaw, pitch, zoom } = this.view;
    const distance = fitDistance(this.corners, this.view, this.camera);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    this.camera.position.set(sy * cp, sp, cy * cp).multiplyScalar(distance).add(this.center);
    this.camera.lookAt(this.center);
    this.camera.zoom = zoom;
    this.camera.updateProjectionMatrix();
    return moving;
  }

  _requestFrame() {
    if (this.rafId || !this.active || this.contextLost || document.hidden) return;
    this.lastFrameTs = performance.now();
    this.rafId = requestAnimationFrame(this._tick);
  }

  _tick(now) {
    this.rafId = 0;
    if (!this.active || this.contextLost || document.hidden || !this.width) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
    this.lastFrameTs = now;
    try {
      const moving = this._updateCamera(dt);
      if (this.animatedKeys.size) this.renderer.shadowMap.needsUpdate = true;
      for (const entry of this.animatedKeys) {
        entry.press = Math.max(0, entry.press - dt * 6.8);
        entry.group.position.y = entry.restY - Math.sin(entry.press * Math.PI / 2) * KEY_TRAVEL;
        if (!entry.press) this.animatedKeys.delete(entry);
      }
      this.renderer.render(this.scene, this.camera);
      if (moving || this.animatedKeys.size) this.rafId = requestAnimationFrame(this._tick);
    } catch (error) {
      this.onError(error);
    }
  }

  _pause() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this._releasePointers();
    for (const entry of this.animatedKeys) entry.group.position.y = entry.restY;
    this.animatedKeys.clear();
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
  }
}
