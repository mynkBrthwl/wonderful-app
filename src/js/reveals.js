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
    pen: (cfg.pen ?? 0.12) * (cfg.weight ?? 1),
    smooth: cfg.smooth ?? 2,
    nib: cfg.nib ?? 0.14,
    nibAngle: cfg.nibAngle ?? -0.55,
    ink: opts.inkColor || '#111111',
    scale: Math.max(0.5, Math.min(3, cfg.scale ?? 1))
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

  // A ruled line is nearly straight: a tiny bow is enough to look drawn by
  // hand.  The old 3 px-per-scale bow read as a squiggle at 304 dpi.
  const bow = (rnd() - 0.5) * 0.7 * scale;
  const phase = rnd() * Math.PI * 2;
  // Low-frequency, deterministic harmonics instead of a fresh random offset
  // at every sample.  Per-sample noise gave the line a visibly zig-zag edge
  // once it was thresholded for the thermal head; two slow waves still look
  // hand-drawn but leave the contour smooth.
  const wobble1 = Math.sin(phase * 1.7) * 0.55 + 0.45;
  const wobble2 = Math.sin(phase * 3.1) * 0.35 + 0.25;
  const steps = Math.max(24, Math.round(len / (7 * scale)));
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
    const tremble = (
      Math.sin(t * Math.PI * 2.1 + phase) * wobble1 +
      Math.sin(t * Math.PI * 5.3 + phase * 1.6) * wobble2
    ) * wobble * 0.45;
    const along = Math.sin(t * Math.PI * 3.1 + phase) * 0.16 * scale;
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
  const side = Math.min(W * (0.92 + grow * 0.02), H * (0.78 + grow * 0.03));
  const left = (W - side) / 2;
  const top = Math.max(54 * scale, (H - side) / 2 + 10 * scale);
  const cell = side / 4;

  // One size and one weight for every number.  Fit the widest value once,
  // then draw every cell at that size, so a 3-digit cell cannot make its
  // neighbours look bolder or larger.  (Previously each cell picked its own
  // random size and shrank individually.)
  //
  // The text-height setting multiplies the glyph size in drawHandText, so the
  // fit has to be computed on the *scaled* unit.  Cap the final height as well
  // as the width: a width-only fit let tall digits grow out of the top and
  // bottom of the cell as the setting was raised.
  const scaled = Math.max(0.5, Math.min(3, style.scale ?? 1));
  // drawHandText renders at `size * scale`, so cap that *final* unit: a glyph
  // is about 1.5× its unit tall, so 0.46 keeps it comfortably inside the cell
  // even when the text-height setting is raised.  (Capping `size` alone let
  // the height grow without bound and the numbers spilled out of the grid.)
  const maxUnit = cell * 0.46;
  let digitSize = Math.min(cell * 0.44, maxUnit / scaled);
  if (style.hand) {
    const room = cell * 0.82;
    for (const row of grid) {
      for (const v of row) {
        // Measured at size 1: layoutHand already folds style.scale into the
        // advance, so the result is directly the largest size that fits.
        const measured = measureHand(String(v), 1, {
          hand: style.hand,
          scale: scaled
        });
        if (measured.width > room) {
          digitSize = Math.min(digitSize, room / measured.width);
        }
      }
    }
  } else {
    digitSize = Math.min(cell * 0.40, maxUnit);
  }

  // Grid weight is exactly the digits' own stroke: drawHandText draws the
  // fill plus a round outline of `extra`, so the ruled lines use the same
  // total thickness instead of a separate guess.
  const digitUnit = digitSize * (style.scale ?? 1);
  const gridWidth = style.hand
    ? style.pen * digitUnit * 1.1 + Math.max(0, style.pen - 0.05) * digitUnit * 0.5
    : Math.max(2, digitSize * 0.11);

  // Hand-ruled 4×4 grid.  The four cells on each axis are not identical:
  // the internal lines sit at slightly uneven spacings, like a square ruled
  // by hand.  Each line also leans by only 0.5–1° (a touch, not a tilt) so
  // the square still reads as ruled rather than sloppy.
  const rnd = mulberry32(0x51A7 + n * 31 + orientation * 7);
  const xs = [0];
  const ys = [0];
  for (let i = 1; i < 4; i++) {
    xs.push(i / 4 + (rnd() - 0.5) * 0.05);
    ys.push(i / 4 + (rnd() - 0.5) * 0.05);
  }
  xs.push(1);
  ys.push(1);

  const tilt = (len) => {
    const deg = (0.5 + rnd() * 0.5) * (rnd() < 0.5 ? -1 : 1);
    return Math.tan((deg * Math.PI) / 180) * len;
  };
  const edgeJitter = () => (rnd() - 0.5) * 0.8 * scale;

  // Horizontal rules.
  for (let i = 0; i <= 4; i++) {
    const overL = (1 + rnd() * 7) * scale;
    const overR = (1 + rnd() * 7) * scale;
    const weight = gridWidth;
    const xa = left - overL + edgeJitter();
    const xb = left + side + overR + edgeJitter();
    const yc = top + side * ys[i] + edgeJitter() * 0.3;
    const dy = tilt(xb - xa);
    drawPencilLine(ctx, xa, yc - dy / 2, xb, yc + dy / 2, rnd, {
      scale, ink: style.ink, width: weight,
      wobble: 0.3 * scale, alpha: 0.98, extend: 0
    });
  }
  // Vertical rules.
  for (let i = 0; i <= 4; i++) {
    const overT = (1 + rnd() * 7) * scale;
    const overB = (1 + rnd() * 7) * scale;
    const weight = gridWidth;
    const ya = top - overT + edgeJitter();
    const yb = top + side + overB + edgeJitter();
    const xc = left + side * xs[i] + edgeJitter() * 0.3;
    const dx = tilt(yb - ya);
    drawPencilLine(ctx, xc - dx / 2, ya, xc + dx / 2, yb, rnd, {
      scale, ink: style.ink, width: weight,
      wobble: 0.3 * scale, alpha: 0.98, extend: 0
    });
  }

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const value = String(grid[r][c]);
      // Cell centres follow the uneven line positions so the numbers stay
      // centred in their (slightly irregular) cells.
      const cx = left + side * (xs[c] + xs[c + 1]) / 2 + (rnd() - 0.5) * cell * 0.04;
      const cy = top + side * (ys[r] + ys[r + 1]) / 2 + (rnd() - 0.5) * cell * 0.04;
      if (style.hand) {
        ctx.save();
        ctx.translate(cx, cy);
        // Just enough rotation to look written by hand, not enough to make
        // the row uneven.
        ctx.rotate((rnd() - 0.5) * 0.035);
        drawHandText(ctx, value, 0, digitSize * scaled * 0.70, {
          ...style,
          size: digitSize,
          align: 'center',
          // Uniform weight within the square: same seam, same pressure.
          jitter: Math.min(style.jitter, 0.12),
          nib: Math.min(style.nib, 0.06),
          seed: 1000 + r * 17 + c * 29 + n
        });
        ctx.restore();
      } else {
        ctx.save();
        ctx.fillStyle = style.ink;
        ctx.font = `bold ${digitSize}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(value, cx, cy);
        ctx.restore();
      }
    }
  }
  return canvas;
}

/* ── Analog clock renderer ───────────────────────────────── */

/**
 * One thick, smooth, hand-drawn clock circle.
 *
 * A real hand-drawn circle is never a compass circle: it is a little
 * elliptical, drifts in radius, and the pen usually carries on past the
 * starting point, leaving a short stroke that crosses the ring.  The shape
 * table below makes each print visibly different while keeping the contour
 * clean enough to binarise without a squiggly, pixelated edge.
 */
function drawHandCircle(ctx, cx, cy, radius, rnd, scale, ink, width) {
  const shapes = [
    { rx: 1.014, ry: 0.982, tilt: -0.020, over: 9,  flat: 0.012, cross: 1.0 },
    { rx: 0.986, ry: 1.021, tilt: 0.028,  over: 17, flat: 0.006, cross: 1.7 },
    { rx: 1.006, ry: 0.994, tilt: -0.010, over: 6,  flat: 0.000, cross: 0.8 },
    { rx: 1.024, ry: 0.978, tilt: 0.015,  over: 14, flat: 0.015, cross: 1.3 }
  ];
  const shape = shapes[(rnd() * shapes.length) | 0];
  const steps = 300;
  const start = -90 + (rnd() - 0.5) * 6;
  const sweep = 360 + shape.over;
  const phase = rnd() * Math.PI * 2;
  // 0.8–1.6 % radius drift: clearly hand-drawn, still reads as a circle.
  const wobbleAmp = 0.008 + rnd() * 0.008;
  const flatDir = rnd() * Math.PI * 2;
  const ct = Math.cos(shape.tilt);
  const st = Math.sin(shape.tilt);

  const ring = (angle, extra = 0) => {
    const a = (angle * Math.PI) / 180;
    let rr = radius * (1 +
      Math.sin(a * 2 + phase) * wobbleAmp +
      Math.sin(a * 3 + phase * 1.7) * wobbleAmp * 0.45) + extra;
    // A gentle flat spot on one side; the eye still reads a circle.
    rr -= shape.flat * Math.max(0, Math.cos(a - flatDir)) ** 2 * radius;
    let x = Math.cos(a) * rr * shape.rx;
    let y = Math.sin(a) * rr * shape.ry;
    return [cx + x * ct - y * st, cy + x * st + y * ct];
  };

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.globalAlpha = 0.98;

  // Main ring.  A faint outward spiral puts the finishing end just outside
  // the starting point instead of on top of it.
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = start + sweep * t;
    const p = ring(angle, radius * 0.004 * t);
    if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
  }
  ctx.stroke();

  // The finishing stroke, crossing the ring where the pen met the paper.
  // It sweeps from just inside the ring to just outside it, at a random
  // angle each print, which is the little overlap a real circle has.
  const crossStart = start - 5 + rnd() * 5;
  const crossSpan = 9 + rnd() * 12;
  const crossOffset = (rnd() < 0.5 ? -1 : 1) * (1.1 + rnd() * 2.2) * scale;
  ctx.beginPath();
  const crossSteps = 22;
  for (let i = 0; i <= crossSteps; i++) {
    const u = i / crossSteps;
    const angle = crossStart + crossSpan * u;
    const p = ring(angle, crossOffset * (2 * u - 1));
    if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * A small, irregular pen blob for the clock centre.  Several offset lobes of
 * different radius are filled as one shape, so it reads as ink that pooled
 * where the hands meet rather than a drawn dot.
 */
function drawCentreInk(ctx, cx, cy, size, rnd, ink) {
  const lobes = 4 + ((rnd() * 3) | 0);
  const rot = rnd() * Math.PI * 2;
  ctx.save();
  ctx.fillStyle = ink;
  for (let l = 0; l < lobes; l++) {
    const a = rot + (l / lobes) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
    const d = size * (0.08 + rnd() * 0.30);
    const r = size * (0.45 + rnd() * 0.55);
    const ox = Math.cos(a) * d;
    const oy = Math.sin(a) * d;
    // Smooth closed blob: sample the irregular radius, then run a quadratic
    // curve through the midpoints so the ink pool has no polygonal corners.
    const n = 14;
    const spin = rnd() * Math.PI * 2;
    const ring = [];
    for (let i = 0; i < n; i++) {
      const q = spin + (i / n) * Math.PI * 2;
      const rr = r * (0.78 + rnd() * 0.34);
      ring.push([
        cx + ox + Math.cos(q) * rr,
        cy + oy + Math.sin(q) * rr * (0.86 + rnd() * 0.22)
      ]);
    }
    ctx.beginPath();
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let prev = mid(ring[n - 1], ring[0]);
    ctx.moveTo(prev[0], prev[1]);
    for (let i = 0; i < n; i++) {
      const cur = ring[i];
      const next = ring[(i + 1) % n];
      const m = mid(cur, next);
      ctx.quadraticCurveTo(cur[0], cur[1], m[0], m[1]);
    }
    ctx.closePath();
    ctx.fill();
  }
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
  // The ring grows with the text-height setting so bigger numbers still sit
  // comfortably inside it, but it is capped so it can never overrun the
  // paper.
  const textScale = Math.max(0.5, Math.min(3, style.scale ?? 1));
  const grow = Math.min(1.22, 0.82 + textScale * 0.18);
  const radius = Math.min(W * 0.36, H * 0.33) * grow;
  // A fresh shape per render: the same time printed twice must not produce
  // the same ring.  `opts.seed` is only used by tests/exports that need a
  // repeatable drawing.
  const shapeSeed = Number.isFinite(opts.seed)
    ? opts.seed
    : ((Math.random() * 0xFFFFFFFF) >>> 0);
  const rnd = mulberry32((0xC10C + h * 60 + m + shapeSeed) >>> 0);

  const baseSize = radius * 0.225;
  // Match the digits: drawHandText lifts the pen by 10 %, so the circle
  // gets the same weight instead of the old thin 1.0× line.
  const circleWidth = style.hand
    ? Math.max(1.5, baseSize * style.pen * 1.15)
    : Math.max(2, 2.4 * scale);

  ctx.save();
  ctx.strokeStyle = style.ink;
  ctx.fillStyle = style.ink;

  drawHandCircle(ctx, cx, cy, radius, rnd, scale, style.ink, circleWidth);

  // Twelve ticks.  Each one crosses the ring: it starts inside and ends a
  // little outside, at a slightly different angle and length, so the marks
  // look laid down by hand instead of stamped at exact clock positions.
  for (let i = 0; i < 12; i++) {
    const jitter = (rnd() - 0.5) * 2.0;
    const a = ((i * 30 - 90 + jitter) * Math.PI) / 180;
    const long = i % 3 === 0;
    const len = (long ? 23 : 13) * scale * (0.72 + rnd() * 0.62);
    const inner = radius - len * (0.62 + rnd() * 0.28);
    const outer = radius + (0.6 + rnd() * 3.8) * scale;
    const mid = (inner + outer) / 2;
    const tangent = (rnd() - 0.5) * 1.1 * scale;
    ctx.save();
    ctx.strokeStyle = style.ink;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.97;
    ctx.lineWidth = circleWidth * (long ? 1.02 : 0.78 + rnd() * 0.16);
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
  // The text-height setting multiplies the glyph size, so cap the final unit
  // as well: without the cap a high setting grew the labels straight through
  // the ring even though the ring itself only grows a little.
  const labelScale = Math.max(0.5, Math.min(3, style.scale ?? 1));
  const maxLabelUnit = radius * 0.30;
  const labels = [
    ['12', 0, -1],
    ['3', 1, 0],
    ['6', 0, 1],
    ['9', -1, 0]
  ];
  for (const [text, dx, dy] of labels) {
    const wanted = baseSize * (0.9 + rnd() * 0.18);
    const size = style.hand ? Math.min(wanted, maxLabelUnit / labelScale) : wanted;
    const offset = radius * (0.70 + (rnd() - 0.5) * 0.02);
    const x = cx + dx * offset + (rnd() - 0.5) * 3 * scale;
    const y = cy + dy * offset + (rnd() - 0.5) * 3 * scale;
    if (style.hand) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rnd() - 0.5) * 0.055);
      drawHandText(ctx, text, 0, size * labelScale * 0.70, {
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

  // Two hands, each a single continuous stroke at the same pen weight as
  // the ring and the numbers.  A hand is not thicker than the digits.
  const handWidth = circleWidth * 1.05;
  drawClockHand(ctx, cx, cy, (h % 12) * 30 + m * 0.5 - 90,
    radius * 0.45, handWidth, h + m * 0.01, style.ink, scale);
  drawClockHand(ctx, cx, cy, m * 6 - 90,
    radius * 0.60, handWidth, h * 0.5 + m, style.ink, scale);

  // Irregular ink pooled where the hands meet, not a perfect drawn dot.
  drawCentreInk(ctx, cx, cy, handWidth * 1.25, rnd, style.ink);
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
