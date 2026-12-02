/* ═══════════════════════════════════════════════════════════
   GESTURE RECOGNIZER

   Recognises hand-drawn capital letters and digits so Swipe
   Mode can be operated on a completely dark screen.

   The matcher is a multi-stroke variant of the $1 unistroke
   recogniser: every gesture is normalised, resampled and then
   compared against a set of block-letter templates using a
   symmetric chamfer distance.  Because it compares point
   clouds rather than stroke order, multi-stroke letters (A, E,
   H, T…) work no matter which stroke the user draws first.
   Stroke count and stroke endpoints add just enough pen-lift
   information to keep B/8 and D/0 apart.

   Public API
     recognizeGesture(strokes[, opts]) → { char, score, confidence } | null
     detectSpecialGesture(strokes[, opts]) → ' ' | '\b' | null
     GESTURE_CHARS
   ═══════════════════════════════════════════════════════════ */

import { BUILTIN_CHARS } from './hand-alphabet.js';

/** Characters the recogniser can return. */
export const GESTURE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const POINTS_PER_GESTURE = 72;

/* ── Geometry helpers ────────────────────────────────────── */

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function bounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return {
    minX, minY, maxX, maxY,
    w: maxX - minX,
    h: maxY - minY
  };
}

/** Resamples a polyline to exactly `n` points along its arc length. */
function resamplePolyline(points, n) {
  if (!points.length) return [];
  if (points.length === 1) return new Array(n).fill(points[0]);
  if (n < 2) return [points[0]];

  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
  }
  const total = cumulative[cumulative.length - 1];
  if (!Number.isFinite(total) || total <= 0) return new Array(n).fill(points[0]);

  const out = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = (i / (n - 1)) * total;
    while (j < cumulative.length - 2 && cumulative[j + 1] < target) j++;
    const span = cumulative[j + 1] - cumulative[j];
    const t = span > 0 ? (target - cumulative[j]) / span : 0;
    out.push([
      points[j][0] + (points[j + 1][0] - points[j][0]) * t,
      points[j][1] + (points[j + 1][1] - points[j][1]) * t
    ]);
  }
  return out;
}

function polylineLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) len += distance(points[i - 1], points[i]);
  return len;
}

/**
 * Normalises a multi-stroke gesture and resamples it to a fixed
 * number of points.  Uniform scaling keeps the letter's aspect
 * ratio, so O/0 and M/W stay distinguishable.
 */
function prepareGesture(strokes) {
  const clean = (strokes || [])
    .map(s => (Array.isArray(s) ? s : [])
      .filter(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
      .map(p => [+p[0], +p[1]]))
    .filter(s => s.length);

  if (!clean.length) return null;

  const all = clean.flat();
  const box = bounds(all);
  const span = Math.max(box.w, box.h);
  if (!Number.isFinite(span) || span < 1e-6) return null;

  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const normalised = clean.map(stroke => stroke.map(p => [
    (p[0] - cx) / span,
    (p[1] - cy) / span
  ]));

  // Allocate the point budget by arc length; every stroke gets at
  // least two points so dots and tiny serifs still count.
  const lengths = normalised.map(polylineLength);
  const total = lengths.reduce((a, b) => a + b, 0);
  const points = [];

  if (total <= 1e-6) {
    points.push(normalised[0][0] || [0, 0]);
  } else {
    normalised.forEach((stroke, i) => {
      const share = lengths[i] / total;
      const count = Math.max(2, Math.round(POINTS_PER_GESTURE * share));
      points.push(...resamplePolyline(stroke, count));
    });
  }

  // Pen-lift information is a strong signal for letters such as B (three
  // strokes) versus 8 (one continuous stroke).  Keep the endpoints in the
  // same normalised space as the point cloud.
  const endpoints = [];
  for (const stroke of normalised) {
    endpoints.push(stroke[0]);
    endpoints.push(stroke[stroke.length - 1]);
  }

  return {
    points,
    endpoints,
    aspect: box.h > 1e-6 ? box.w / box.h : box.w > 0 ? 99 : 1,
    strokeCount: clean.length
  };
}

/* ── Template build ──────────────────────────────────────── */

/**
 * Template variants make the matcher forgiving of wide/narrow,
 * slanted and tilted handwriting without blurring letters
 * together.  [xScale, shear, rotation]
 */
const VARIANTS = [
  // [xScale, shear, rotation]
  [1.00, 0.00, 0.00],
  [1.18, 0.00, 0.00],
  [1.36, 0.00, 0.00],
  [0.84, 0.00, 0.00],
  [0.70, 0.00, 0.00],
  [1.00, 0.14, 0.00],
  [1.00, -0.10, 0.00],
  [1.00, 0.24, 0.00],
  [1.00, -0.22, 0.00],
  // Natural hand tilt.  Keep the steps modest so M/W and 6/9 do
  // not become each other's nearest neighbour.
  [1.00, 0.00, 0.14],
  [1.00, 0.00, -0.14],
  [1.00, 0.00, 0.25],
  [1.00, 0.00, -0.25],
  [1.14, 0.10, 0.12],
  [0.86, -0.10, -0.12]
];

function buildTemplates() {
  const templates = [];
  for (const ch of GESTURE_CHARS) {
    const glyph = BUILTIN_CHARS[ch];
    if (!glyph?.strokes?.length) continue;

    for (const [xScale, shear, rotation] of VARIANTS) {
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      let raw = glyph.strokes.map(stroke => stroke.map(([x, y]) => {
        // Built-in glyph space already has y negative above the baseline,
        // the same direction as screen coordinates, so no flip is needed.
        const sx = x * xScale;
        const sy = y;
        const rx = sx * cos - sy * sin;
        const ry = sx * sin + sy * cos;
        return [rx + shear * ry, ry];
      }));

      // Shear can push a glyph sideways; recentre so the shell
      // thickness is even.
      const all = raw.flat();
      const b = bounds(all);
      const shift = (b.minX + b.maxX) / 2;
      raw = raw.map(stroke => stroke.map(([x, y]) => [x - shift, y]));

      const prepared = prepareGesture(raw);
      if (prepared) templates.push({ char: ch, ...prepared });
    }
  }
  return templates;
}

const TEMPLATES = buildTemplates();

/* ── Matching ────────────────────────────────────────────── */

function chamfer(from, to) {
  let sum = 0;
  for (const p of from) {
    let best = Infinity;
    for (const q of to) {
      const dx = p[0] - q[0];
      const dy = p[1] - q[1];
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    sum += Math.sqrt(best);
  }
  return sum / Math.max(1, from.length);
}

function scoreTemplate(input, template) {
  const forward = chamfer(input.points, template.points);
  const backward = chamfer(template.points, input.points);
  const shape = (forward + backward) / 2;

  // Aspect is a useful tie-breaker for O/0, I/1 and C/G.  Keep
  // the weight small so natural width changes never dominate.
  const aspect = Math.abs(Math.log((Math.max(0.05, input.aspect) + 0.08) /
    (Math.max(0.05, template.aspect) + 0.08)));
  const aspectPenalty = Math.min(0.04, aspect * 0.024);

  // Pen lifts: B (three strokes) and 8 (one stroke) overlap heavily as
  // point clouds, so a stroke-count mismatch is a cheap, reliable hint.
  const strokePenalty = Math.min(0.05,
    Math.abs(input.strokeCount - template.strokeCount) * 0.014);

  // Where strokes start and end.  Drawing a D as one loop, or an 8 as
  // two circles, changes the endpoints far more than the body.
  let endPenalty = 0;
  if (input.endpoints?.length && template.endpoints?.length) {
    const ef = chamfer(input.endpoints, template.endpoints);
    const eb = chamfer(template.endpoints, input.endpoints);
    endPenalty = Math.min(0.05, ((ef + eb) / 2) * 0.14);
  }

  return shape + aspectPenalty + strokePenalty + endPenalty;
}

/* ── Special gestures ────────────────────────────────────── */

/**
 * Long, straight horizontal swipes are reserved:
 *   →  space
 *   ←  backspace
 * Returns null when the stroke is not a deliberate horizontal swipe.
 */
export function detectSpecialGesture(strokes, opts = {}) {
  if (!Array.isArray(strokes) || strokes.length !== 1) return null;
  const points = strokes[0];
  if (!Array.isArray(points) || points.length < 2) return null;

  const minSwipe = Math.max(40, Number(opts.minSwipe) || 90);
  const a = points[0];
  const b = points[points.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);

  if (length < minSwipe) return null;
  if (Math.abs(dx) < Math.abs(dy) * 2.4) return null;

  // Reject curved arcs: a letter C drawn quickly must not become
  // a space.  Compare the largest deviation from the chord.
  let maxDeviation = 0;
  for (const p of points) {
    const dev = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / length;
    if (dev > maxDeviation) maxDeviation = dev;
  }
  if (maxDeviation > Math.min(16, length * 0.16)) return null;

  return dx > 0 ? ' ' : '\b';
}

/**
 * Recognises a drawn character.
 *
 * @param {Array<Array<[number,number]>>} strokes
 * @param {{minSwipe?:number}} [opts]
 * @returns {{char:string, score:number, confidence:number, runnerUp:string|null}|null}
 */
export function recognizeGesture(strokes, opts = {}) {
  const special = detectSpecialGesture(strokes, opts);
  if (special) {
    return { char: special, score: 0, confidence: 1, runnerUp: null };
  }

  const input = prepareGesture(strokes);
  if (!input) return null;

  let best = null;
  let second = null;
  const candidates = [];
  for (const template of TEMPLATES) {
    const score = scoreTemplate(input, template);
    candidates.push({ char: template.char, score });
    if (!best || score < best.score) {
      second = best;
      best = { char: template.char, score };
    } else if (!second || score < second.score) {
      second = { char: template.char, score };
    }
  }

  if (!best) return null;

  // A tight score means a close match.  The value is advisory;
  // the caller can still use the best guess.
  const confidence = Math.max(0, Math.min(1, 1 - best.score / 0.16));

  return {
    char: best.char,
    score: best.score,
    confidence,
    runnerUp: second?.char ?? null,
    candidates: candidates.sort((a, b) => a.score - b.score).slice(0, 5)
  };
}
