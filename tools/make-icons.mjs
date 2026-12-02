/* Generates the Glyphs app icons from the moon-head mark.
   The mark mirrors the Glyphs Pro App Store icon:
     • a solid gold crescent whose horns point left
     • a head silhouette on the left, built from horizontal
       gold "text line" dashes (the OCR / print-line motif)
       whose right edge follows the face profile (nose, lips, chin)
   Black background is transparent in the PNG. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = new URL('../assets/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const GOLD = [201, 162, 39];

/* ── tiny PNG encoder (RGBA, no deps) ─────────────────────── */
function crc32(buf) {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ── geometry (normalised 0..1 space) ─────────────────────── */

// Crescent: outer circle minus inner circle, opening to the LEFT.
const C1 = { x: 0.60, y: 0.50, r: 0.47 };  // outer
const C2 = { x: 0.53, y: 0.50, r: 0.41 };  // inner cut

const inCrescent = (u, v) => {
  const d1 = (u - C1.x) ** 2 + (v - C1.y) ** 2;
  const d2 = (u - C2.x) ** 2 + (v - C2.y) ** 2;
  return d1 <= C1.r * C1.r && d2 >= C2.r * C2.r;
};

// Face profile right edge per vertical band. The dashes stop at this
// edge, leaving the face (nose/lips/chin) as a black silhouette gap
// against the crescent's inner arc.
const PROFILE_EDGE = [
  [0.220, 0.40], // top of head
  [0.300, 0.45],
  [0.380, 0.49], // forehead
  [0.440, 0.535],// brow → nose bridge
  [0.500, 0.565],// nose tip
  [0.545, 0.515],// under nose
  [0.575, 0.530],// upper lip
  [0.605, 0.505],// mouth
  [0.640, 0.475],// chin
  [0.680, 0.435],// jaw
  [0.740, 0.395],// neck
  [0.900, 0.36]  // lower neck
];

function profileEdge(y) {
  for (let i = 0; i < PROFILE_EDGE.length - 1; i++) {
    const [y0, e0] = PROFILE_EDGE[i];
    const [y1, e1] = PROFILE_EDGE[i + 1];
    if (y >= y0 && y < y1) return e0 + (e1 - e0) * ((y - y0) / (y1 - y0));
  }
  return PROFILE_EDGE[PROFILE_EDGE.length - 1][1];
}

// Left edge of the head (back of head curve).
function headLeft(y) {
  const midY = 0.5;
  const t = Math.min(1, Math.abs(y - midY) / 0.27);
  return 0.055 + 0.10 * t * t;
}

function pseudo(n) {
  let x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function dashRows() {
  const rows = [];
  const dy = 0.0315;
  let i = 0;
  for (let y = 0.240; y <= 0.728; y += dy, i++) {
    const y0 = y - dy / 2;
    const y1 = y + dy / 2;
    const mid = (y0 + y1) / 2;
    const left = headLeft(mid);
    const right = profileEdge(mid);
    if (right <= left + 0.02) continue;
    // split [left, right] into dashes
    let x = left;
    const seed = Math.round(mid * 997);
    let k = 0;
    while (x < right - 0.010) {
      const w = 0.045 + pseudo(seed * 3 + k * 17) * 0.075;
      const gap = 0.016 + pseudo(seed * 7 + k * 29) * 0.028;
      const end = Math.min(x + w, right);
      if (end - x >= 0.014) rows.push({ y0, y1, x0: x, x1: end });
      x = end + gap;
      k++;
    }
  }
  return rows;
}

const ROWS = dashRows();

function renderIcon(S, { maskable = false } = {}) {
  const buf = Buffer.alloc(S * S * 4);
  const pad = maskable ? 0.14 : 0.0;
  const scale = 1 - pad * 2;

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const u = (px / S - pad) / scale;
      const v = (py / S - pad) / scale;
      const i = (py * S + px) * 4;

      let on = false;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        if (inCrescent(u, v)) on = true;
        else {
          for (const d of ROWS) {
            if (v >= d.y0 && v <= d.y1 && u >= d.x0 && u <= d.x1) { on = true; break; }
          }
        }
      }
      if (on) {
        buf[i] = GOLD[0]; buf[i + 1] = GOLD[1]; buf[i + 2] = GOLD[2]; buf[i + 3] = 255;
      }
    }
  }
  return encodePNG(S, S, buf);
}

for (const [size, name, opts] of [
  [192, 'icon-192.png', {}],
  [512, 'icon-512.png', {}],
  [180, 'icon-180.png', {}],
  [512, 'icon-maskable-512.png', { maskable: true }]
]) {
  writeFileSync(OUT + name, renderIcon(size, opts));
  console.log('wrote', name, size);
}
