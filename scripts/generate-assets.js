/**
 * Generates branded PNGs for Roast Me AI.
 * No external deps — pure Node.js zlib + Buffer.
 * Run: node scripts/generate-assets.js
 */
const zlib = require('zlib');
const fs   = require('fs');
const path = require('path');

// ─── Minimal PNG encoder ─────────────────────────────────────────────────────
function u32be(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const d = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const crc = u32be(crc32(Buffer.concat([t, d])));
  return Buffer.concat([u32be(d.length), t, d, crc]);
}
function makePNG(w, h, getPixel) {
  // Build raw image: 1 filter byte + w*4 bytes per row
  const raw = Buffer.alloc(h * (1 + w * 4));
  let p = 0;
  for (let y = 0; y < h; y++) {
    raw[p++] = 0; // filter: None
    for (let x = 0; x < w; x++) {
      const px = getPixel(x, y);
      raw[p++] = px[0]; raw[p++] = px[1];
      raw[p++] = px[2]; raw[p++] = px[3];
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ─── Colour helpers ───────────────────────────────────────────────────────────
const C = {
  bg:     [15, 15, 15, 255],
  bg2:    [26, 20, 36, 255],
  orange: [255, 107, 43, 255],
  amber:  [255, 185, 40, 255],
  purple: [139, 92, 246, 255],
  white:  [255, 255, 255, 255],
  trans:  [0, 0, 0, 0],
};
function mix(a, b, t) {
  t = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0]-a[0])*t),
    Math.round(a[1] + (b[1]-a[1])*t),
    Math.round(a[2] + (b[2]-a[2])*t),
    Math.round(a[3] + (b[3]-a[3])*t),
  ];
}
function withAlpha(col, a) { return [col[0], col[1], col[2], Math.round(a * 255)]; }

// ─── Shape helpers ────────────────────────────────────────────────────────────
/** Signed-distance field for a rounded rectangle centred at (cx,cy). */
function sdfRoundedRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
         Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * Layered flame SDF at centre (cx,cy), overall height `h`, width ratio `wr`.
 * Returns a value from 0 (outside) to 1 (deep inside the hottest core).
 */
function flameMask(x, y, cx, cy, h, wr = 0.42) {
  // Normalised coords with flame tip at top
  const ny = (y - (cy - h * 0.55)) / h;    // 0 = tip, 1 = base
  const nx = (x - cx) / (h * wr);          // −1…1 at widest

  if (ny < 0 || ny > 1) return 0;

  // Outer profile: wider in the lower half, narrow at tip and taper inward at base
  const outerW = Math.sin(ny * Math.PI) * (0.55 + ny * 0.45);
  if (Math.abs(nx) > outerW) return 0;

  // "Intensity" increases toward centre and toward mid-height
  const radial = 1 - Math.abs(nx) / outerW;
  const vert   = 1 - Math.abs(ny - 0.55);
  return Math.pow(radial, 0.6) * Math.pow(vert, 0.4);
}

/** Soft circle (1 inside, 0 outside, feathered edge of `blur` px). */
function circle(x, y, cx, cy, r, blur = 0) {
  const d = Math.hypot(x - cx, y - cy);
  if (blur <= 0) return d <= r ? 1 : 0;
  return Math.max(0, Math.min(1, (r + blur - d) / (blur * 2)));
}

// ─── Individual pixel functions ───────────────────────────────────────────────

/**
 * Icon (1024×1024): dark rounded-square bg, big orange/purple flame, glow.
 */
function iconPixel(x, y, S) {
  const cx = S * 0.5, cy = S * 0.52;

  // 1. Background: rounded square with subtle gradient
  const sdf = sdfRoundedRect(x, y, S/2, S/2, S*0.44, S*0.44, S*0.18);
  if (sdf > 1) return C.trans;                     // outside rounded square
  const bgAlpha = sdf < -1 ? 1 : 1 - sdf;         // anti-alias edge
  const bgGrad  = mix(C.bg, C.bg2, (x + y) / (S * 2));
  const bgColor = withAlpha(bgGrad, bgAlpha);

  // 2. Outer glow: soft purple halo
  const glowR = S * 0.31;
  const glow  = circle(x, y, cx, cy + S*0.04, glowR, S*0.09);
  const glowCol = withAlpha(C.purple, glow * 0.45);

  // 3. Flame
  const fh = S * 0.68;
  const f  = flameMask(x, y, cx, cy + S*0.04, fh, 0.40);
  if (f > 0) {
    // Colour: amber at base → orange mid → purple tip
    const ny = (y - (cy + S*0.04 - fh*0.55)) / fh;
    let flameCol;
    if (ny > 0.6) flameCol = mix(C.amber, C.orange, (ny - 0.6) / 0.4);
    else          flameCol = mix(C.orange, C.purple, (0.6 - ny) / 0.6);

    // Blend outer glow + bg under the flame
    const underBg = blendOver(bgColor, glowCol);
    return blendOver(underBg, withAlpha(flameCol, f * 0.97));
  }

  return blendOver(bgColor, glowCol);
}

/**
 * Adaptive-icon (1024×1024): full-bleed, slightly larger flame, no clipping.
 */
function adaptivePixel(x, y, S) {
  const cx = S * 0.5, cy = S * 0.52;
  const bgGrad = mix(C.bg, C.bg2, (x + y) / (S * 2));
  const fh = S * 0.76;
  const f  = flameMask(x, y, cx, cy + S*0.04, fh, 0.40);
  if (f > 0) {
    const ny = (y - (cy + S*0.04 - fh*0.55)) / fh;
    let flameCol;
    if (ny > 0.6) flameCol = mix(C.amber, C.orange, (ny - 0.6) / 0.4);
    else          flameCol = mix(C.orange, C.purple, (0.6 - ny) / 0.6);
    return blendOver(withAlpha(bgGrad, 1), withAlpha(flameCol, f * 0.97));
  }
  return withAlpha(bgGrad, 1);
}

/**
 * Splash (2048×2048): charcoal bg, centred flame, subtle vignette.
 */
function splashPixel(x, y, S) {
  const cx = S * 0.5, cy = S * 0.52;
  const fh = S * 0.55;

  // Vignette
  const vig = 1 - circle(x, y, S/2, S/2, S*0.42, S*0.1) * 0.0;
  const bgGrad = mix(C.bg, mix(C.bg, C.bg2, 0.6), (x + y) / (S * 2));

  // Glow halo
  const glow = circle(x, y, cx, cy + S*0.04, S*0.26, S*0.12);
  const glowCol = withAlpha(C.purple, glow * 0.3);

  const f = flameMask(x, y, cx, cy + S*0.04, fh, 0.38);
  if (f > 0) {
    const ny = (y - (cy + S*0.04 - fh*0.55)) / fh;
    let flameCol;
    if (ny > 0.6) flameCol = mix(C.amber, C.orange, (ny - 0.6) / 0.4);
    else          flameCol = mix(C.orange, C.purple, (0.6 - ny) / 0.6);
    const bg2 = blendOver(withAlpha(bgGrad, 1), glowCol);
    return blendOver(bg2, withAlpha(flameCol, f * 0.97));
  }
  return blendOver(withAlpha(bgGrad, 1), glowCol);
}

/**
 * Favicon (64×64): compact flame on dark background.
 */
function faviconPixel(x, y, S) {
  const cx = S * 0.5, cy = S * 0.52;
  const fh = S * 0.80;
  const f = flameMask(x, y, cx, cy + S*0.03, fh, 0.40);
  if (f > 0) {
    const ny = (y - (cy + S*0.03 - fh*0.55)) / fh;
    let flameCol;
    if (ny > 0.6) flameCol = mix(C.amber, C.orange, (ny - 0.6) / 0.4);
    else          flameCol = mix(C.orange, C.purple, (0.6 - ny) / 0.6);
    return withAlpha(flameCol, f * 0.98);
  }
  return withAlpha(C.bg, 1);
}

// ─── Alpha compositing ────────────────────────────────────────────────────────
function blendOver(dst, src) {
  const sa = src[3] / 255, da = dst[3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa < 1e-6) return C.trans;
  return [
    Math.round((src[0]*sa + dst[0]*da*(1-sa)) / oa),
    Math.round((src[1]*sa + dst[1]*da*(1-sa)) / oa),
    Math.round((src[2]*sa + dst[2]*da*(1-sa)) / oa),
    Math.round(oa * 255),
  ];
}

// ─── Write assets ─────────────────────────────────────────────────────────────
const ASSETS = [
  ['icon.png',          1024, iconPixel],
  ['adaptive-icon.png', 1024, adaptivePixel],
  ['splash.png',        2048, splashPixel],
  ['favicon.png',         64, faviconPixel],
];

const outDir = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(outDir, { recursive: true });

for (const [name, size, fn] of ASSETS) {
  const start = Date.now();
  const png = makePNG(size, size, (x, y) => fn(x, y, size));
  fs.writeFileSync(path.join(outDir, name), png);
  console.log(`✓ ${name}  ${size}×${size}  ${(png.length/1024).toFixed(1)} KB  (${Date.now()-start}ms)`);
}
console.log('\nDone — assets written to assets/');
