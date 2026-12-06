/* ═══════════════════════════════════════════════════════════
   HANDWRITING ENGINE

   A "hand" is a personal alphabet. Each character holds one or
   more recorded variants; a variant is a list of pen strokes in
   glyph units (baseline 0, x-height 1.0, up = negative).

   Rendering re-writes the text on every call: a fresh variant
   per character, pen-pressure width, slant shear, baseline
   drift and per-glyph jitter. Prints are therefore never
   identical, exactly like a real hand.

   Public API
     listHands() / getHand(id) / saveHand(h) / deleteHand(id)
     setActiveHandId(id) / getActiveHandId()
     layoutHand(text, size, opts)   → line boxes
     measureHand(text, size, opts)  → { width, height }
     drawHandText(ctx, text, x, y, opts)
     fitHandSize(text, maxWidth, maxSize, minSize, opts)
     handCoverage(hand)             → { recorded, total }
   ═══════════════════════════════════════════════════════════ */

import {
  BUILTIN_CHARS, BUILTIN_CHAR_LIST, CHAR_SETS, SPACE_ADV
} from './hand-alphabet.js';
import { PRELOADED_HAND } from './preloaded-handwriting.js';

export { BUILTIN_CHARS, BUILTIN_CHAR_LIST, CHAR_SETS, SPACE_ADV, PRELOADED_HAND };

/* ── Built-in hand ───────────────────────────────────────── */

export const BUILTIN_HAND = {
  id: 'builtin',
  name: 'Wonderfool Hand',
  builtin: true,
  chars: BUILTIN_CHARS,
  spaceAdv: SPACE_ADV
};

/**
 * The preloaded personal hand is the default on a fresh install so every
 * build (web, Android, iOS) writes in the recorded handwriting immediately,
 * with no recording step.  A user who explicitly picked another hand keeps
 * that choice because their saved activeId wins.
 */
export const DEFAULT_HAND_ID = PRELOADED_HAND?.id || 'builtin';

/* ── Storage ─────────────────────────────────────────────── */

const KEY = 'wonderfulapp.hands.v1';
let _cache = null;
let _version = 0;

function readState() {
  if (_cache) return _cache;
  const fallback = { hands: [], activeId: DEFAULT_HAND_ID };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) { _cache = fallback; return _cache; }
    const parsed = JSON.parse(raw);
    _cache = {
      hands: Array.isArray(parsed?.hands)
        ? parsed.hands
            .filter(h => h && typeof h === 'object' && typeof h.id === 'string')
            .map(h => ({ ...h, chars: sanitizeChars(h.chars || {}) }))
            .filter(h => Object.keys(h.chars).length)
        : [],
      activeId: typeof parsed?.activeId === 'string' ? parsed.activeId : DEFAULT_HAND_ID
    };
  } catch (_) {
    _cache = fallback;
  }
  return _cache;
}

function writeState(st) {
  const prev = _cache;
  const prevVersion = _version;
  _cache = st;
  _version++;
  try {
    localStorage.setItem(KEY, JSON.stringify(st));
    return true;
  } catch (_) {
    _cache = prev;
    _version = prevVersion;
    return false;
  }
}

export function listHands() {
  const st = readState();
  const stored = st.hands
    .filter(h => h && h.id !== 'builtin')
    // A stored copy of the bundled hand is the same personal alphabet, just
    // with any extra takes recorded on this device; mark it as preloaded so
    // it is presented and protected like the bundled one.
    .map(h => (PRELOADED_HAND && h.id === PRELOADED_HAND.id)
      ? { ...h, preloaded: true }
      : h);
  // Expose the bundled copy only when no stored copy exists.
  const storedIds = new Set(stored.map(h => h.id));
  const preloaded = PRELOADED_HAND && !storedIds.has(PRELOADED_HAND.id)
    ? [PRELOADED_HAND]
    : [];
  return [BUILTIN_HAND, ...preloaded, ...stored];
}

export function getHand(id) {
  return listHands().find(h => h.id === id) || PRELOADED_HAND || BUILTIN_HAND;
}

export function getActiveHandId() {
  const st = readState();
  const exists = listHands().some(h => h.id === st.activeId);
  return exists ? st.activeId : DEFAULT_HAND_ID;
}

export function setActiveHandId(id) {
  const st = readState();
  writeState({ ...st, activeId: id });
}

export function getActiveHand() {
  return getHand(getActiveHandId());
}

export function saveHand(hand) {
  const st = readState();
  const hands = st.hands.filter(h => h.id !== hand.id);
  hands.push(hand);
  if (!writeState({ ...st, hands, activeId: hand.id })) {
    throw new Error('Could not save handwriting — device storage is full');
  }
  return hand;
}

/** True when a hand has been saved on this device (as opposed to the bundle). */
export function hasStoredHand(id) {
  return readState().hands.some(h => h.id === id);
}

export function deleteHand(id) {
  const st = readState();
  // The built-in hand and the untouched bundled hand cannot be deleted.
  // A stored copy of the bundled hand can: deleting it just restores the
  // pristine bundled alphabet and drops the glyphs recorded on this device.
  if (id === 'builtin' || !hasStoredHand(id)) return false;
  writeState({
    hands: st.hands.filter(h => h.id !== id),
    activeId: st.activeId === id ? DEFAULT_HAND_ID : st.activeId
  });
  return true;
}

export function renameHand(id, name) {
  if (id === PRELOADED_HAND?.id) return false;
  const st = readState();
  const h = st.hands.find(x => x.id === id);
  if (!h) return false;
  h.name = name;
  writeState({ ...st });
  return true;
}

export function exportHand(id) {
  if (id === 'builtin') return null;
  const stored = readState().hands.find(x => x.id === id);
  const h = stored || (PRELOADED_HAND && id === PRELOADED_HAND.id ? PRELOADED_HAND : null);
  if (!h) return null;
  // Export only the serialisable fields (the preloaded record also carries a
  // `preloaded` flag that should not follow the file around).
  return JSON.stringify({
    id: h.id, name: h.name, chars: h.chars, spaceAdv: h.spaceAdv
  }, null, 2);
}

/** Keeps only well-formed glyphs from an imported file. */
function sanitizeChars(chars) {
  const out = {};
  for (const [ch, variants] of Object.entries(chars || {})) {
    if (!Array.isArray(variants)) continue;
    const clean = [];
    for (const v of variants) {
      if (!v || !Array.isArray(v.strokes)) continue;
      const strokes = v.strokes
        .filter(s => Array.isArray(s) && s.length)
        .map(s => s
          .filter(q => Array.isArray(q) && q.length >= 2 && Number.isFinite(+q[0]) && Number.isFinite(+q[1]))
          .map(q => [+q[0], +q[1], Number.isFinite(+q[2]) ? Math.max(0, Math.min(1, +q[2])) : 0.5]))
        .filter(s => s.length);
      if (!strokes.length) continue;
      const adv = Number.isFinite(+v.adv) ? +v.adv : 0.62;
      clean.push({ adv: Math.max(0.2, Math.min(3, adv)), strokes });
    }
    if (clean.length) out[ch] = clean.slice(0, 4);
  }
  return out;
}

export function importHand(json) {
  const h = typeof json === 'string' ? JSON.parse(json) : json;
  if (!h || typeof h !== 'object' || !h.chars) throw new Error('Not a handwriting file');
  const chars = sanitizeChars(h.chars);
  if (!Object.keys(chars).length) throw new Error('No usable glyphs in that file');
  const hand = {
    id: `hand_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: h.name || 'Imported handwriting',
    chars,
    spaceAdv: Number.isFinite(+h.spaceAdv) ? +h.spaceAdv : SPACE_ADV,
    createdAt: Date.now()
  };
  saveHand(hand);
  return hand;
}

export function newHandId() {
  return `hand_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/* ── Coverage / helpers ──────────────────────────────────── */

export function handCoverage(hand) {
  const recorded = Object.keys(hand?.chars || {}).filter(ch => {
    const v = hand.chars[ch];
    return Array.isArray(v) ? v.length > 0 : !!v;
  }).length;
  return { recorded, total: BUILTIN_CHAR_LIST.length };
}

function pickGlyph(hand, ch) {
  const own = hand?.chars?.[ch];
  if (Array.isArray(own) && own.length) {
    return own[(Math.random() * own.length) | 0];
  }
  if (own && own.strokes) return own;         // built-in form
  const b = BUILTIN_CHARS[ch];
  return b || null;
}

function glyphAdvance(hand, ch) {
  const g = pickGlyph(hand, ch);
  return g?.adv ?? 0.5;
}

/* ── Smoothing / stroking ────────────────────────────────── */

export function chaikin(pts, iters = 2) {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    if (p.length < 2) break;
    const out = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      const pa = a[2] ?? 0.5, pb = b[2] ?? 0.5;
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25, pa * 0.75 + pb * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75, pa * 0.25 + pb * 0.75]);
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}

/**
 * Removes duplicate points so the smoothing window is not biased by the
 * dense pointer stream a pen tablet produces.
 */
function dedupePoints(pts) {
  const out = [];
  for (const q of pts) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1]) < 1e-4) continue;
    out.push(q);
  }
  return out.length ? out : pts;
}

/**
 * Smooths a recorded stroke.
 *
 * Chaikin alone barely changes a pen-tablet stroke because the pointer stream
 * is already dense.  A weighted moving average over the points is what removes
 * the small tremor left by the hand/tablet, and Chaikin then rounds the
 * remaining corners.  Turning Smoothing down keeps the raw tremor; turning it
 * up produces a much cleaner line, so the setting has a visible effect.
 *
 * @param {Array<[number,number,number?]>} pts
 * @param {number} amount 0 (raw) … 4 (very smooth)
 */
export function smoothStroke(pts, amount = 2) {
  const a = Math.max(0, Math.min(4, Number(amount) || 0));
  if (a <= 0 || pts.length < 3) return pts;
  const src = dedupePoints(pts);
  if (src.length < 3) return src;

  // Weighted moving average.  The radius grows with the slider, but the
  // endpoints stay anchored so the stroke still starts and ends where the
  // pen did.  A slightly wider window than before removes the high-frequency
  // tremor that binarised into zigzag edges at 304 dpi.
  const radius = Math.max(1, Math.round(a * 1.8));
  const averaged = src.map((q, i) => {
    if (i === 0 || i === src.length - 1) return q;
    let sx = 0, sy = 0, sp = 0, total = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= src.length) continue;
      const w = radius + 1 - Math.abs(k);
      sx += src[j][0] * w;
      sy += src[j][1] * w;
      sp += (src[j][2] ?? 0.5) * w;
      total += w;
    }
    return total ? [sx / total, sy / total, sp / total] : q;
  });

  const passes = Math.max(0, Math.min(3, Math.round(a)));
  return passes ? chaikin(averaged, passes) : averaged;
}

/**
 * Draws one stroke with pressure-varying width.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<[number,number,number?]>} pts  screen-space points
 * @param {{ink:string, pen:number, alpha:number}} style
 */
function strokeInk(ctx, pts, style) {
  if (!pts.length) return;
  // Smooth the recorded points first, then draw.  The smoothing slider
  // controls both the moving average and the Chaikin rounding, so raising it
  // visibly cleans up the pen's tremor instead of just subdividing the line.
  const passes = Math.max(0, Math.min(4, style.smooth ?? 2));
  const sm = pts.length > 2 && passes > 0 ? smoothStroke(pts, passes) : pts;
  const n = sm.length;
  const pen = style.pen;
  const rand = style.rand || (() => 0.5);
  const phase = (sm[0][0] * 0.071 + sm[0][1] * 0.053) % (Math.PI * 2);

  // Distance between samples is a good proxy for pen speed: a slow hand
  // leaves points close together and lays down more ink, a fast flick
  // stretches them out and thins the line.  This is what stops rendered
  // strokes from looking like a constant-width vector path.
  const gaps = [];
  for (let i = 0; i < n - 1; i++) {
    gaps.push(Math.hypot(sm[i + 1][0] - sm[i][0], sm[i + 1][1] - sm[i][1]));
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const medianGap = sorted.length ? Math.max(0.001, sorted[sorted.length >> 1]) : 1;

  // Width profile: pressure, pen speed, a low-frequency wobble and a very
  // slight nib asymmetry.  The variation is deliberately gentler than a
  // real pencil: at 304 dpi a line that pinches to 55 % binarises into a
  // broken, zigzag edge, which is exactly the "pixelated" look we are
  // avoiding.  A minimum width also stops the nib from vanishing between
  // samples.
  const nib = Math.max(0, Math.min(1, style.nib ?? 0.14));
  const nibAngle = style.nibAngle ?? -0.55;
  const widths = sm.map((q, i) => {
    const t = n > 1 ? i / (n - 1) : 0.5;
    const taper = Math.min(1, Math.min(t, 1 - t) / 0.12);
    const press = q[2] ?? 0.5;
    const gap = gaps[Math.min(i, gaps.length - 1)] || medianGap;
    const speed = Math.max(0.45, Math.min(2.4, gap / medianGap));
    const speedInk = 1.04 - 0.06 * (speed - 1);
    const wobble = 0.985 + 0.025 * Math.sin(i * 0.17 + phase) +
      (rand() - 0.5) * 0.015;
    let angle = phase;
    if (n > 1) {
      const j = Math.min(i, Math.max(0, n - 2));
      angle = Math.atan2(sm[j + 1][1] - sm[j][1], sm[j + 1][0] - sm[j][0]);
    }
    const nibWidth = (1 - nib * 0.12) + nib * 0.22 * Math.abs(Math.sin(angle - nibAngle));
    const pool = 1 + 0.09 * Math.exp(-t / 0.045) + 0.05 * Math.exp(-(1 - t) / 0.035);
    const w = pen * (0.80 + 0.42 * press) * (0.88 + 0.12 * taper) *
      wobble * speedInk * nibWidth * pool;
    // Never let the rendered stroke collapse below 80 % of the chosen pen:
    // that is what makes a thin diagonal break into dots.
    return Math.max(pen * 0.8, w);
  });

  // A tiny, low-frequency centre-line wander.  Rendering perfectly straight
  // vector segments is the main reason synthetic handwriting reads as
  // "computer font"; real ink always has a little fibre drag.
  const wanderAmp = Math.max(0.15, pen * 0.055);
  const wander = sm.map((q, i) =>
    (rand() - 0.5) * wanderAmp +
    0.3 * wanderAmp * Math.sin(i * 0.43 + phase * 3.1)
  );

  ctx.save();
  ctx.fillStyle = style.ink;
  ctx.globalAlpha = style.alpha;

  if (n === 1) {
    ctx.beginPath();
    ctx.arc(sm[0][0], sm[0][1], Math.max(0.45, widths[0] * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Draw the stroke as one filled outline instead of a chain of separately
  // stroked segments.  Per-segment strokes leave a round cap at every sample;
  // where their widths differ, those caps turn the edge into a row of bumps,
  // and the 1-bit print threshold renders that as a zigzag.  A single
  // variable-width polygon has a continuous, smooth boundary.
  const normals = sm.map((_, i) => {
    const a = sm[Math.max(0, i - 1)];
    const b = sm[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  });
  const centers = sm.map((q, i) => [
    q[0] + normals[i][0] * wander[i],
    q[1] + normals[i][1] * wander[i]
  ]);
  const half = widths.map(w => Math.max(0.45, w * 0.5));
  const left = centers.map((c, i) => [
    c[0] + normals[i][0] * half[i], c[1] + normals[i][1] * half[i]
  ]);
  const right = centers.map((c, i) => [
    c[0] - normals[i][0] * half[i], c[1] - normals[i][1] * half[i]
  ]);

  const capSteps = 8;
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
  // Round tip: left → forward → right.
  const endAngle = Math.atan2(normals[n - 1][1], normals[n - 1][0]);
  for (let k = 1; k <= capSteps; k++) {
    const a = endAngle - (Math.PI * k) / capSteps;
    ctx.lineTo(centers[n - 1][0] + Math.cos(a) * half[n - 1],
      centers[n - 1][1] + Math.sin(a) * half[n - 1]);
  }
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  // Round start: right → backward → left.
  const startAngle = Math.atan2(normals[0][1], normals[0][0]);
  for (let k = 1; k <= capSteps; k++) {
    const a = startAngle + Math.PI * (1 - k / capSteps);
    ctx.lineTo(centers[0][0] + Math.cos(a) * half[0],
      centers[0][1] + Math.sin(a) * half[0]);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ── Layout ──────────────────────────────────────────────── */

function spaceWidth(o) {
  return (o.spaceAdv ?? SPACE_ADV) * o.size * (o.scale ?? 1);
}

function charWidth(ch, o) {
  if (ch === ' ') return spaceWidth(o);
  return glyphAdvance(o.hand, ch) * o.size * (o.scale ?? 1) + o.letterSpacing;
}

function lineWidth(chars, o) {
  let w = 0;
  for (const ch of chars) w += charWidth(ch, o);
  return w;
}

/**
 * Breaks text into lines, wrapping at maxWidth.
 * @returns {{chars:string[], width:number}[]}
 */
export function layoutHand(text, size, opts = {}) {
  const o = { ...opts, size, letterSpacing: (opts.letterSpacing ?? 0.03) * size };
  const lines = [];
  const maxW = opts.maxWidth || 0;

  for (const para of String(text ?? '').split('\n')) {
    if (!para.trim()) { lines.push({ chars: [], width: 0 }); continue; }
    const words = para.trim().split(/\s+/);
    let cur = [];
    for (const word of words) {
      const wWord = lineWidth([...word], o);
      const wJoined = cur.length ? lineWidth([...cur, ' ', ...word], o) : wWord;
      if (cur.length && maxW && wJoined > maxW) {
        lines.push({ chars: cur, width: lineWidth(cur, o) });
        cur = [...word];
      } else {
        if (cur.length) cur.push(' ');
        cur.push(...word);
      }
    }
    if (cur.length) lines.push({ chars: cur, width: lineWidth(cur, o) });
  }
  if (!lines.length) lines.push({ chars: [], width: 0 });
  return lines;
}

export function lineHeightOf(size, opts = {}) {
  return (opts.lineHeight ?? 1.9) * size;
}

export function measureHand(text, size, opts = {}) {
  const lines = layoutHand(text, size, opts);
  return {
    lines,
    width: lines.reduce((m, l) => Math.max(m, l.width), 0),
    height: Math.max(1, lines.length) * lineHeightOf(size, opts)
  };
}

/* ── Drawing ─────────────────────────────────────────────── */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Writes text in a hand.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} x            anchor (left / centre / right of the line)
 * @param {number} baselineY    baseline of the first line
 * @param {object} opts
 *   hand      — hand record (default built-in)
 *   size      — x-height in px
 *   align     — 'left' | 'center' | 'right'
 *   ink       — ink colour
 *   slant     — radians of forward slant (0.14 ≈ 8°)
 *   jitter    — 0 (mechanical) … 1 (loose)
 *   pen       — pen width as a fraction of x-height
 *   maxWidth  — wrap width in px
 *   lineHeight— multiplier of size
 *   opacity   — ink alpha
 *   seed      — deterministic layout seed
 * @returns {{width:number, height:number, lines:number}}
 */
export function drawHandText(ctx, text, x, baselineY, opts = {}) {
  const hand = opts.hand || BUILTIN_HAND;
  const size = Math.max(4, opts.size || 24);
  const spacing = (opts.letterSpacing ?? 0.03) * size;
  const o = { ...opts, hand, size };

  const jitter = Math.max(0, Math.min(1, opts.jitter ?? 0.35));
  const slant = opts.slant ?? 0.14;
  // A 10 % lift over the raw setting keeps a 304 dpi head from binarising
  // the stroke into a dotted line; the Pen/Weight sliders still scale it.
  const pen = Math.max(0.3, (opts.pen ?? 0.12) * size * 1.1);
  const ink = opts.ink || '#111111';
  const alpha = opts.opacity ?? 1;
  const lines = layoutHand(text, size, o);
  const lh = lineHeightOf(size, opts);

  const rand = mulberry32(opts.seed ?? ((Math.random() * 0xFFFFFFFF) >>> 0));
  const driftSeed = rand() * 100;

  const metrics = { width: 0, height: 0, lines: lines.length };

  lines.forEach((line, li) => {
    const lineW = line.width;
    metrics.width = Math.max(metrics.width, lineW);

    const anchorX = opts.align === 'center' ? x - lineW / 2
                  : opts.align === 'right'  ? x - lineW
                  : x;

    // Smooth low-frequency baseline drift across the line.
    const drift = (wx) => jitter * size * 0.11 *
      (Math.sin(wx * 0.011 + driftSeed) * 0.62 + Math.sin(wx * 0.027 + driftSeed * 2.3) * 0.38);

    let penX = anchorX;
    const baseY = baselineY + li * lh;

    for (const ch of line.chars) {
      if (ch === ' ') { penX += spaceWidth(o); continue; }

      const glyph = pickGlyph(hand, ch);
      if (!glyph) {
        // Unknown character: fall back to the system cursive face.
        ctx.save();
        ctx.fillStyle = ink;
        ctx.globalAlpha = alpha;
        ctx.font = `italic ${size * 1.85}px "Bradley Hand","Segoe Script","Snell Roundhand",cursive`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(ch, penX, baseY + drift(penX));
        ctx.restore();
        penX += size * 0.62 + spacing;
        continue;
      }

      // Per-instance variation.  The ranges are deliberately wide enough
      // that Neatness 0 (mechanical, even) and Neatness 100 (loose) are
      // visibly different, while still looking like the same hand.
      const rot = (rand() - 0.5) * jitter * 0.20;
      const sc = 1 + (rand() - 0.5) * jitter * 0.16;
      const dy = (rand() - 0.5) * jitter * size * 0.09 + drift(penX);
      const dx = (rand() - 0.5) * jitter * size * 0.055;
      const slantJ = slant + (rand() - 0.5) * jitter * 0.09;
      const tanS = Math.tan(slantJ);
      const cosR = Math.cos(rot), sinR = Math.sin(rot);
      const ox = penX + dx, oy = baseY + dy;

      const transform = (gx, gy) => {
        let px = gx * size * sc;
        let py = gy * size * sc;
        px += -py * tanS;                       // forward slant
        const rx = px * cosR - py * sinR;       // tiny rotation
        const ry = px * sinR + py * cosR;
        return [ox + rx, oy + ry];
      };

      for (const stroke of glyph.strokes) {
        const screen = stroke.map(q => {
          const [sx, sy] = transform(q[0], q[1]);
          return [sx, sy, q[2] ?? 0.5];
        });
        strokeInk(ctx, screen, {
          ink, pen, alpha, rand,
          smooth: opts.smooth ?? 2,
          nib: opts.nib,
          nibAngle: opts.nibAngle
        });
      }

      penX += glyph.adv * size * sc + spacing +
              (rand() - 0.5) * jitter * size * 0.10;
    }
  });

  metrics.height = lines.length * lh;
  return metrics;
}

/**
 * Largest hand size (x-height px) at which the text fits maxWidth,
 * allowing word wrap. Shrinks only when a single word cannot fit.
 */
export function fitHandSize(text, maxWidth, maxSize, minSize = 10, opts = {}) {
  let size = maxSize;
  const step = Math.max(1, maxSize > 80 ? 2 : 1);
  while (size > minSize) {
    const lines = layoutHand(text, size, { ...opts, maxWidth });
    const widest = lines.reduce((m, l) => Math.max(m, l.width), 0);
    if (widest <= maxWidth) break;
    size -= step;
  }
  return Math.max(minSize, size);
}

/* ── Ink test helper (used by the recorder preview) ──────── */

export function renderHandSample(canvas, text, opts = {}) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const size = opts.size || 30;
  drawHandText(ctx, text, canvas.width / 2, size * 1.6, {
    align: 'center',
    hand: opts.hand,
    size,
    jitter: opts.jitter ?? 0.35,
    slant: opts.slant ?? 0.14,
    pen: opts.pen ?? 0.10,
    smooth: opts.smooth ?? 2,
    ink: opts.ink || '#111111'
  });
}
