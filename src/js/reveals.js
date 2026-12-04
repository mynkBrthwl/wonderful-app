/* ═══════════════════════════════════════════════════════════
   Handwritten magic square and analog clock features.

   Both are drawn with the active handwriting hand so they match
   the rest of the prediction. The magic square uses a classic 4×4
   layout (fixed offsets + four derived cells) and can be
   rotated/mirrored so every print looks freshly made.
   ═══════════════════════════════════════════════════════════ */

import { PAPER } from './templates.js';
import {
  drawHandText, measureHand, getHand, getActiveHandId
} from './handwriting.js';

/* ── Deterministic wobble ────────────────────────────────── */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── Magic square ────────────────────────────────────────── */

/** Layout map: null = one of the four cells that adapt to the total. */
const MAGIC_BASE = [
  [null, 1, 12, 7],
  [11, 8, null, 2],
  [5, 10, 3, null],
  [4, null, 6, 9]
];

/**
 * Order in which the four adaptive cells receive n-21 … n-18.
 * Keeps the derived cells balanced across the square.
 */
const MAGIC_SLOTS = [
  [1, 2], // n - 21
  [0, 0], // n - 20
  [3, 1], // n - 19
  [2, 3]  // n - 18
];

export const MAGIC_MIN = 27;

/**
 * Builds the 4×4 square whose rows, columns and diagonals all sum to total.
 * @param {number} total
 * @param {number} [orientation] 0-7 (0-3 rotations, 4-7 the same mirrored)
 * @returns {number[][]}
 */
export function magicSquare(total, orientation = 0) {
  const n = Math.max(MAGIC_MIN, Math.floor(Number(total) || MAGIC_MIN));
  const grid = MAGIC_BASE.map(row => row.slice());
  const derived = [n - 21, n - 20, n - 19, n - 18];
  MAGIC_SLOTS.forEach(([r, c], i) => { grid[r][c] = derived[i]; });

  let g = grid;
  const turns = ((orientation % 4) + 4) % 4;
  const mirror = ((orientation % 8) + 8) % 8 >= 4;
  for (let i = 0; i < turns; i++) {
    const next = Array.from({ length: 4 }, () => Array(4));
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) next[c][3 - r] = g[r][c];
    }
    g = next;
  }
  if (mirror) g = g.map(row => row.slice().reverse());
  return g;
}

/* ── Shared canvas/hand helpers ──────────────────────────── */

function paperFor(tpl, opts = {}) {
  // Reveals use a compact drawing sheet rather than a full receipt so the
  // printed length matches the drawing and the motor does not run through
  // a large blank tail.
  if (opts.paper) return PAPER[opts.paper] || PAPER.reveal;
  return PAPER.reveal;
}

function makePaper(tpl, opts) {
  const paper = paperFor(tpl, opts);
  const scale = opts.scale ?? 1;
  const canvas = document.createElement('canvas');
  canvas.width = paper.w * scale;
  canvas.height = paper.h * scale;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx, scale, W: canvas.width, H: canvas.height };
}

/** Normalises the same hand options used by renderTemplate(). */
function handStyle(opts = {}) {
  const cfg = opts.hand || {};
  const hand = opts.handwriting === false
    ? null
    : getHand(cfg.id || getActiveHandId());
  return {
    hand,
    jitter: cfg.jitter ?? 0.35,
    slant: ((cfg.slant ?? 8) * Math.PI) / 180,
    pen: (cfg.pen ?? 0.10) * (cfg.weight ?? 1),
    smooth: cfg.smooth ?? 2,
    ink: opts.inkColor || '#111111',
    scale: Math.max(0.5, Math.min(1.6, cfg.scale ?? 1))
  };
}

/**
 * A single pencil stroke: slightly bowed and trembling, with both ends pushed
 * out past the given points so ruled lines overhang the grid like hand-drawn
 * paper. No gaps and no double pass.
 */
function drawPencilLine(ctx, x1, y1, x2, y2, rnd, opts = {}) {
  const scale = opts.scale ?? 1;
  const ink = opts.ink || '#111111';
  const width = opts.width ?? 2;
  const alpha = opts.alpha ?? 1;
  const wobble = opts.wobble ?? 1.3;
  const extend = opts.extend ?? 0;
  const len = Math.max(1, Math.hypot(x2 - x1, y2 - y1));
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const nx = -uy;
  const ny = ux;

  const sx = x1 - ux * (extend + (rnd() - 0.5) * 1.4 * scale);
  const sy = y1 - uy * (extend + (rnd() - 0.5) * 1.4 * scale);
  const ex = x2 + ux * (extend + (rnd() - 0.5) * 1.4 * scale);
  const ey = y2 + uy * (extend + (rnd() - 0.5) * 1.4 * scale);

  const bow = (rnd() - 0.5) * 3.0 * scale;
  const phase = rnd() * Math.PI * 2;
  const steps = Math.max(10, Math.round(len / (10 * scale)));
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const curve = Math.sin(t * Math.PI) * bow;
    const tremble = Math.sin(t * Math.PI * 2.3 + phase) * wobble * 0.4 +
      (rnd() - 0.5) * wobble;
    const along = (rnd() - 0.5) * 0.6 * scale;
    const px = sx + (ex - sx) * t + nx * (curve + tremble) + ux * along;
    const py = sy + (ey - sy) * t + ny * (curve + tremble) + uy * along;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

/* ── Magic-square renderer ───────────────────────────────── */

/**
 * @param {object} tpl template record (only paper is used)
 * @param {number} total magic constant (>= 27)
 * @param {object} [opts] renderOpts() from the app
 * @param {number} [opts.orientation] 0-7
 * @returns {HTMLCanvasElement}
 */
export function renderMagicSquare(tpl, total, opts = {}) {
  const { canvas, ctx, scale, W, H } = makePaper(tpl, opts);
  const style = handStyle(opts);
  const n = Math.max(MAGIC_MIN, Math.floor(Number(total) || MAGIC_MIN));
  const orientation = opts.orientation ?? Math.floor(Math.random() * 8);
  const grid = magicSquare(n, orientation);

  // Larger totals produce 3- (sometimes 4-) digit cells.  Give those numbers
  // a slightly larger grid so they are not squeezed, then shrink the digits a
  // little inside the cell so a wide recorded hand still fits.
  const digits = Math.max(...grid.flat()).toString().length;
  const grow = digits >= 3 ? 1 : 0;
  const side = Math.min(W * (0.84 + grow * 0.045), H * (0.64 + grow * 0.075));
  const left = (W - side) / 2;
  const top = Math.max(54 * scale, (H - side) / 2 + 10 * scale);
  const cell = side / 4;
  // Same stroke weight as the digits: pen width × digit size.
  const gridWidth = style.hand
    ? Math.max(1.3, cell * 0.42 * style.pen)
    : Math.max(1.8, 2.4 * scale);

  // Hand-drawn border + 4×4 grid. Each line is a single pencil stroke with
  // its own bow and uneven ends, overhanging the grid a little past the
  // outer corners so the ruled lines look hand-drawn.
  const rnd = mulberry32(0x51A7 + n * 31 + orientation * 7);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((rnd() - 0.5) * 0.024);
  ctx.translate(-W / 2, -H / 2);
  for (let i = 0; i <= 4; i++) {
    const p = i / 4;
    const jitter = () => (rnd() - 0.5) * 2.8 * scale;
    // Each line overhangs the grid by a random amount, so no two ruled
    // lines end at the same distance past the corners.
    const overhang = () => (2 + rnd() * 9) * scale;
    drawPencilLine(ctx, left + jitter(), top + side * p + jitter(),
      left + side + jitter(), top + side * p + jitter(), rnd, {
        scale, ink: style.ink, width: gridWidth * (0.88 + rnd() * 0.24),
        wobble: 1.9 * scale, alpha: 0.86 + rnd() * 0.14,
        extend: overhang()
      });
    drawPencilLine(ctx, left + side * p + jitter(), top + jitter(),
      left + side * p + jitter(), top + side + jitter(), rnd, {
        scale, ink: style.ink, width: gridWidth * (0.88 + rnd() * 0.24),
        wobble: 1.9 * scale, alpha: 0.86 + rnd() * 0.14,
        extend: overhang()
      });
  }

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const value = String(grid[r][c]);
      const cx = left + cell * (c + 0.5) + (rnd() - 0.5) * cell * 0.075;
      const cy = top + cell * (r + 0.5) + (rnd() - 0.5) * cell * 0.075;
      const baseSize = cell * (0.39 + rnd() * 0.07);
      // Measure the actual value in this hand and shrink only when it would
      // otherwise run into the next cell.  This keeps single digits large
      // and lets 3- and 4-digit cells grow without overlapping.
      let size = baseSize;
      if (style.hand) {
        const room = cell * 0.84;
        const measured = measureHand(value, baseSize, {
          hand: style.hand,
          scale: style.scale
        });
        if (measured.width > room) size = baseSize * (room / measured.width);
      }
      if (style.hand) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((rnd() - 0.5) * 0.085);
        drawHandText(ctx, value, 0, size * 0.42, {
          ...style,
          size,
          align: 'center',
          seed: 1000 + r * 17 + c * 29 + n
        });
        ctx.restore();
      } else {
        ctx.save();
        ctx.fillStyle = style.ink;
        ctx.font = `bold ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(value, cx, cy);
        ctx.restore();
      }
    }
  }
  ctx.restore();
  return canvas;
}

/* ── Analog clock renderer ───────────────────────────────── */

/**
 * Single pencil circle: deliberately imperfect.
 *
 * The radius drifts with a slow, hand-like wobble and the whole ring is a
 * little elliptical and tilted, so it never reads as a compass-drawn circle.
 * The stroke width breathes along the ring as if the pencil pressure changed.
 */
function drawHandCircle(ctx, cx, cy, radius, rnd, scale, ink, width) {
  const steps = 220;
  const start = -90 + (rnd() - 0.5) * 5;
  const sweep = 360 + (rnd() - 0.5) * 9;
  const phase = rnd() * Math.PI * 2;
  const tilt = (rnd() - 0.5) * 0.06;
  const squash = 1 + (rnd() - 0.5) * 0.035;
  const wobbleAmp = 0.014 + rnd() * 0.010;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.globalAlpha = 0.9 + rnd() * 0.1;
  ctx.beginPath();
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = ((start + sweep * t) * Math.PI) / 180;
    const rr = radius * (1 +
      Math.sin(a * 2 + phase) * wobbleAmp +
      Math.sin(a * 5 + phase * 1.7) * wobbleAmp * 0.45 +
      (rnd() - 0.5) * 0.010);
    let x = Math.cos(a) * rr;
    let y = Math.sin(a) * rr * squash;
    const rx = x * ct - y * st;
    const ry = x * st + y * ct;
    x = cx + rx;
    y = cy + ry;
    pts.push([x, y]);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // A second, lighter pass over part of the ring: the pencil went round more
  // than once, which is exactly what makes a sketched circle look human.
  const from = Math.floor(steps * (0.12 + rnd() * 0.2));
  const to = Math.floor(steps * (0.55 + rnd() * 0.28));
  ctx.globalAlpha = 0.22 + rnd() * 0.16;
  ctx.lineWidth = width * (0.8 + rnd() * 0.3);
  ctx.beginPath();
  for (let i = from; i <= to; i++) {
    if (i === from) ctx.moveTo(pts[i][0], pts[i][1]);
    else ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * One continuous clock hand.
 *
 * The hand is a single pen stroke: a gentle bow, a short tail behind the
 * centre and a constant width equal to the digit stroke, so the hands and the
 * numbers look like they came from the same pencil.  The tip is only very
 * slightly rounded off, not a separate tapered segment.
 */
function drawClockHand(ctx, cx, cy, degrees, length, width, seed, ink, scale) {
  const rnd = mulberry32(Math.floor(seed * 100000) >>> 0);
  const a = (degrees * Math.PI) / 180;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const nx = -uy;
  const ny = ux;
  const tail = (2 + rnd() * 4) * scale;
  const tipLen = length * (0.96 + rnd() * 0.06);
  const sx = cx - ux * tail;
  const sy = cy - uy * tail;
  const tipx = cx + ux * tipLen;
  const tipy = cy + uy * tipLen;
  const bow = (rnd() - 0.5) * length * 0.05;
  const steps = 22;

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const curve = Math.sin(t * Math.PI) * bow;
    const x = sx + (tipx - sx) * t + nx * curve;
    const y = sy + (tipy - sy) * t + ny * curve;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws a hand-sketched analog clock for the given time.
 * @param {object} tpl template record (only paper is used)
 * @param {number} hour 0-23
 * @param {number} minute 0-59
 * @param {object} [opts] renderOpts() from the app
 * @returns {HTMLCanvasElement}
 */
export function renderClock(tpl, hour, minute, opts = {}) {
  const { canvas, ctx, scale, W, H } = makePaper(tpl, opts);
  const style = handStyle(opts);
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  const m = ((Number(minute) || 0) % 60 + 60) % 60;

  const cx = W / 2;
  const cy = H / 2 + 8 * scale;
  const radius = Math.min(W * 0.36, H * 0.33);
  const rnd = mulberry32(0xC10C + h * 60 + m);

  const baseSize = radius * 0.225;
  const circleWidth = style.hand
    ? Math.max(1.3, baseSize * style.pen)
    : Math.max(2, 2.4 * scale);

  ctx.save();
  ctx.strokeStyle = style.ink;
  ctx.fillStyle = style.ink;

  drawHandCircle(ctx, cx, cy, radius, rnd, scale, style.ink, circleWidth);

  // Twelve uneven ticks, each with its own angle and length drift.
  for (let i = 0; i < 12; i++) {
    const jitter = (rnd() - 0.5) * 3.2;
    const a = ((i * 30 - 90 + jitter) * Math.PI) / 180;
    const long = i % 3 === 0;
    const len = (long ? 21 : 11) * scale + (rnd() - 0.5) * 4 * scale;
    const inner = radius - len;
    const outer = radius - (1.5 + rnd() * 2.5) * scale;
    const mid = (inner + outer) / 2;
    const tangent = (rnd() - 0.5) * 2 * scale;
    ctx.save();
    ctx.strokeStyle = style.ink;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85 + rnd() * 0.15;
    ctx.lineWidth = circleWidth * (long ? 1 : 0.9);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.quadraticCurveTo(
      cx + Math.cos(a) * mid - Math.sin(a) * tangent,
      cy + Math.sin(a) * mid + Math.cos(a) * tangent,
      cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.stroke();
    ctx.restore();
  }

  // 12 / 3 / 6 / 9, each written at a slightly different size and angle.
  const labels = [
    ['12', 0, -1],
    ['3', 1, 0],
    ['6', 0, 1],
    ['9', -1, 0]
  ];
  for (const [text, dx, dy] of labels) {
    const size = baseSize * (0.9 + rnd() * 0.18);
    const offset = radius * (0.70 + (rnd() - 0.5) * 0.02);
    const x = cx + dx * offset + (rnd() - 0.5) * 3 * scale;
    const y = cy + dy * offset + (rnd() - 0.5) * 3 * scale;
    if (style.hand) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rnd() - 0.5) * 0.055);
      drawHandText(ctx, text, 0, size * 0.36, {
        ...style, size, align: 'center',
        seed: 200 + text.charCodeAt(0) + Math.floor(rnd() * 50)
      });
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = style.ink;
      ctx.font = `${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
      ctx.restore();
    }
  }

  // Two hands, each a single continuous stroke.  `circleWidth` is the pen
  // width at the digits' x-height; the glyph renderer thickens that by
  // pressure (~1.25× on average), so match it here instead of drawing the
  // hands as thin printed lines.
  const handWidth = circleWidth * 1.25;
  drawClockHand(ctx, cx, cy, (h % 12) * 30 + m * 0.5 - 90,
    radius * 0.45, handWidth, h + m * 0.01, style.ink, scale);
  drawClockHand(ctx, cx, cy, m * 6 - 90,
    radius * 0.60, handWidth, h * 0.5 + m, style.ink, scale);

  // Irregular ink blob at the centre, sized like the pen rather than a dot.
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.fillStyle = style.ink;
    ctx.globalAlpha = 0.9 - i * 0.22;
    ctx.beginPath();
    ctx.arc(cx + (rnd() - 0.5) * 2 * scale,
      cy + (rnd() - 0.5) * 2 * scale,
      handWidth * (1.1 + rnd() * 0.45), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  return canvas;
}

/* ── Time parsing ────────────────────────────────────────── */

/**
 * Accepts "9:30", "09:30", "0930", "930" or "9". Returns null when invalid.
 * @returns {{hour:number, minute:number}|null}
 */
export function parseTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  let hour, minute;
  let m = raw.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (m) {
    hour = Number(m[1]);
    minute = Number(m[2]);
  } else if ((m = raw.match(/^(\d{3,4})$/))) {
    const digits = m[1];
    hour = Number(digits.slice(0, digits.length - 2));
    minute = Number(digits.slice(-2));
  } else if ((m = raw.match(/^(\d{1,2})$/))) {
    hour = Number(m[1]);
    minute = 0;
  } else {
    return null;
  }
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

/** Formats 24h time as a friendly 12-hour label. */
export function formatTime(hour, minute) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  const m = ((Number(minute) || 0) % 60 + 60) % 60;
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}
