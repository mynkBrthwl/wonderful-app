/* ═══════════════════════════════════════════════════════════
   Template model + render engine.

   This app prints "physical predictions": receipts, folded lottery
   tickets, words, numbers, drawings. A template is a named layout
   with one or more text fields; the renderer paints it onto a
   white canvas that is then rasterised for the thermal head.
   ═══════════════════════════════════════════════════════════ */

import {
  drawHandText, measureHand, fitHandSize, lineHeightOf,
  getHand, getActiveHandId
} from './handwriting.js';

/** Glyph types available on a template (icon: text or image). */
export const GLYPH_TYPES = ['text', 'icon', 'number', 'receipt', 'ticket', 'drawing', 'none'];

export const DEFAULT_FONTS = [
  'Helvetica', 'Courier New', 'Times New Roman', 'Georgia', 'Palatino',
  'Marker Felt', 'Bradley Hand', 'Noteworthy', 'Chalkduster', 'Papyrus',
  'American Typewriter', 'Zapfino'
];

/** Paper shapes understood by the renderer. */
export const PAPER = {
  receipt:  { w: 576, h: 900,  label: 'Receipt',     torn: true  },
  ticket:   { w: 576, h: 420,  label: 'Folded ticket', torn: false },
  note:     { w: 576, h: 360,  label: 'Note',        torn: true  },
  slip:     { w: 576, h: 240,  label: 'Slip',        torn: true  },
  image:    { w: 576, h: 800,  label: 'Image',       torn: false },
  // Compact sheet for the clock / magic-square drawings.  A full receipt
  // left ~40% blank paper, which meant the motor ran far longer than the
  // drawing needed.
  reveal:   { w: 576, h: 560,  label: 'Drawing',     torn: false }
};

/**
 * Seed templates — generic prediction-paper layouts (receipt, ticket,
 * slip). Names are intentionally generic: no third-party business names.
 */
export function seedTemplates() {
  return [
    { id: 'master-api', name: '*Master API', glyph: 'icon',     paper: 'receipt',  fields: ['Prediction', 'Date'], playlistRank: null, enabled: true },
    { id: 'hotel-receipt', name: '*Hotel Receipt', glyph: 'icon',    paper: 'ticket',   fields: ['Guest name', 'Room number'], playlistRank: null, enabled: true },
    { id: 'special-api', name: '*Special API multi-input shared', glyph: 'icon', paper: 'receipt', fields: ['Title', 'Value'], playlistRank: null, enabled: true },
    { id: '123abc', name: '123ABC', glyph: 'text',          paper: 'slip',     fields: ['Prediction'], playlistRank: null, enabled: true },
    { id: '3-word-prediction', name: '3 word prediction', glyph: 'text', paper: 'receipt', fields: ['Word 1', 'Word 2', 'Word 3'], playlistRank: null, enabled: true },
    { id: '3-words', name: '3 words', glyph: 'text',          paper: 'slip',     fields: ['Word 1', 'Word 2', 'Word 3'], playlistRank: null, enabled: true },
    { id: '4-word-test', name: '4 word test', glyph: 'text',   paper: 'slip',     fields: ['Word 1', 'Word 2', 'Word 3', 'Word 4'], playlistRank: null, enabled: true },
    { id: 'lotto-5of50', name: '5 of 50 lotto', glyph: 'number',  paper: 'ticket',   fields: ['Draw 1', 'Draw 2', 'Draw 3', 'Draw 4', 'Draw 5'], playlistRank: null, enabled: true },
    { id: 'acrostic-name', name: 'Acrostic name', glyph: 'text', paper: 'receipt', fields: ['Acrostic line'], playlistRank: null, enabled: true },
    { id: 'cinema-ticket', name: 'Cinema Ticket', glyph: 'ticket',   paper: 'ticket',   fields: ['Cinema', 'Title', 'Seat', 'Date'], playlistRank: null, enabled: true }
  ];
}

/** Generates a 5-number lotto set. */
export function randomLotto(count = 5, max = 50) {
  const set = new Set();
  while (set.size < count) set.add(1 + Math.floor(Math.random() * max));
  return [...set].sort((a, b) => a - b);
}

/* ═══ Renderer ═════════════════════════════════════════════ */

const CRUMPLE_SEED = 20261119;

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
 * Draws a crumpled-paper edge effect along the bottom of a receipt.
 */
function crumple(ctx, w, h, seed = CRUMPLE_SEED) {
  const rnd = mulberry32(seed);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, h);
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * w;
    const jag = (rnd() - 0.35) * (h * 0.055);
    ctx.lineTo(x, h - 8 - Math.abs(jag));
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0,0,0,.10)';
  ctx.fill();
  ctx.restore();
}

/** Renders a torn-paper texture over the whole sheet (subtle). */
function paperTexture(ctx, w, h, seed = CRUMPLE_SEED + 7) {
  const rnd = mulberry32(seed);
  ctx.save();
  ctx.globalAlpha = 0.035;
  for (let i = 0; i < 180; i++) {
    const x = rnd() * w, y = rnd() * h;
    const r = 1 + rnd() * 3;
    ctx.fillStyle = rnd() > .5 ? '#000' : '#888';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/**
 * Renders a template to a canvas.
 *
 * @param {object} tpl      template record
 * @param {string[]} values values for tpl.fields
 * @param {object} [opts]
 * @param {number} [opts.scale]      device-pixel scale (default 1)
 * @param {string} [opts.font]       CSS font family
 * @param {number} [opts.fontSize]   base font size in canvas px
 * @param {string} [opts.align]      'center' | 'left' | 'right'
 * @param {boolean} [opts.handwriting] write text with a recorded hand
 * @param {object} [opts.hand]       { id, jitter, slant, pen, scale }
 * @param {string} [opts.inkColor]   ink colour
 * @param {object} [opts.image]      optional { dataUrl, x, y, w, h }
 * @returns {HTMLCanvasElement}
 */
export function renderTemplate(tpl, values = [], opts = {}) {
  const paper = PAPER[tpl.paper] || PAPER.receipt;
  const scale = opts.scale ?? 1;
  // A template may override the paper length while the 576-dot width stays
  // fixed, so a receipt can be cut to the exact length the user wants.
  const overrideH = Number(tpl.pageLength);
  const paperH = Number.isFinite(overrideH) && overrideH > 0
    ? Math.max(80, Math.min(4000, Math.round(overrideH)))
    : paper.h;
  const W = paper.w * scale;
  const H = paperH * scale;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Paper — clean white by default so the 1-bit thermal output is
  // free of dithered background speckle. `texture` is preview-only
  // decoration and is never used for printing.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (opts.texture) paperTexture(ctx, W, H);

  const family = opts.font || 'Helvetica';
  const handwriting = !!opts.handwriting;

  // Resolve the handwriting configuration once per render.
  const handCfg = opts.hand || {};
  const hand = handwriting ? getHand(handCfg.id || getActiveHandId()) : null;
  const handStyle = {
    hand,
    jitter: handCfg.jitter ?? 0.35,
    slant: (handCfg.slant ?? 8) * Math.PI / 180,
    pen: (handCfg.pen ?? 0.12) * (handCfg.weight ?? 1),
    smooth: handCfg.smooth ?? 2,
    nib: handCfg.nib ?? 0.14,
    nibAngle: handCfg.nibAngle ?? -0.55,
    ink: opts.inkColor || '#111111'
  };
  const handScale = Math.max(0.5, Math.min(1.6, handCfg.scale ?? 1));

  const fontStack = handwriting
    ? `"Bradley Hand","Segoe Script","Comic Sans MS",cursive`
    : `"${family}", "Helvetica Neue", Helvetica, Arial, sans-serif`;

  const ink = opts.inkColor || '#111111';
  const align = opts.align || 'center';

  // Optional image layer (logos, drawings)
  if (opts.image?.dataUrl) {
    try {
      const img = drawableImage(opts.image.dataUrl);
      if (img.complete && img.naturalWidth) {
        ctx.save();
        ctx.globalAlpha = opts.image.opacity ?? 1;
        ctx.drawImage(img,
          (opts.image.x || 0) * scale, (opts.image.y || 0) * scale,
          (opts.image.w || W / scale) * scale, (opts.image.h || H / scale) * scale);
        ctx.restore();
      }
    } catch (_) {}
  }

  const fields = tpl.fields || [];
  const count = Math.max(1, fields.length);

  // Layout: a receipt stacks fields vertically; a ticket splits into two columns.
  const margin = 40 * scale;
  const usableW = W - margin * 2;

  ctx.fillStyle = ink;
  ctx.textBaseline = 'middle';

  // Lays a hand-written value out in its cell without drawing it, so the
  // label can be placed against the real ink box before anything is painted.
  const handLayout = (text, cellTop, cellH, maxW, maxSize, reserve = 0) => {
    const maxS = maxSize * handScale;
    const o = { ...handStyle, maxWidth: maxW };
    let size = fitHandSize(text, maxW, maxS, Math.max(8, 9 * scale), o);
    let m = measureHand(text, size, o);
    let lh = lineHeightOf(size, o);
    // Keep wrapped blocks inside short papers (slip / ticket cells).
    const blockPx = (m.lines.length - 1) * lh + size * 1.5;
    const maxBlock = Math.max(8, cellH * 0.92 - reserve);
    if (blockPx > maxBlock) {
      size *= maxBlock / blockPx;
      m = measureHand(text, size, o);
      lh = lineHeightOf(size, o);
    }
    const usedH = (m.lines.length - 1) * lh + size * 1.5;
    // The block sits at the bottom of the cell so the label's strip above
    // it stays free.
    const base = cellTop + reserve + (cellH - reserve - usedH) / 2 + size * 0.42;
    return { size, base, lines: m.lines.length, lh, opts: o };
  };

  // Fold guides for ticket paper: short edge notches rather than a crease
  // across the middle, which would cut through the prediction itself.
  if (tpl.paper === 'ticket') {
    ctx.strokeStyle = 'rgba(0,0,0,.22)';
    ctx.setLineDash([4 * scale, 4 * scale]);
    ctx.beginPath();
    ctx.moveTo(margin * 0.35, H / 2); ctx.lineTo(margin * 1.1, H / 2);
    ctx.moveTo(W - margin * 1.1, H / 2); ctx.lineTo(W - margin * 0.35, H / 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const blockH = (H - margin * 2) / count;
  fields.forEach((f, i) => {
    const v = String(values[i] ?? '').trim();
    const cellTop = margin + blockH * i;
    const cx = align === 'left' ? margin : align === 'right' ? W - margin : W / 2;
    const text = v || f;

    // The value is fitted exactly as before.  It is only measured, so the
    // label can be placed against its real ink box.
    let ink;          // { capTop, inkH } of the value before any shift
    let drawValue;    // paints the value, offset by the label's shift
    let fontSize = (opts.fontSize || 44) * scale;
    const centreY = cellTop + blockH / 2;
    // A label needs a strip of its own above the value.  The strip is only
    // reserved when the value would otherwise leave no room for it, so a
    // roomy cell keeps its value exactly where it was.
    const wantLabel = !!(opts.showLabels && v);
    const labelStrip = LABEL_SIZE * scale + 4 * scale;
    const reserve = wantLabel && blockH < labelStrip * 2 ? labelStrip : 0;
    // The plain (no label) output must stay byte-identical to the renderer
    // before labels existed, so the value is only moved when a label is
    // actually drawn.
    const plain = !wantLabel;
    if (hand) {
      const lay = handLayout(text, cellTop, blockH, usableW, (opts.fontSize || 44) * 0.62 * scale,
        reserve);
      ink = {
        capTop: lay.base - HAND_ASCENT * lay.size,
        inkH: HAND_ASCENT * lay.size + (lay.lines - 1) * lay.lh + HAND_DESCENT * lay.size
      };
      drawValue = (dy) => drawHandText(ctx, text, cx, lay.base + dy,
        { ...lay.opts, size: lay.size, align });
    } else {
      const size = fitFontSize(ctx, text, usableW, fontSize, fontStack, 16 * scale);
      fontSize = size;
      ctx.font = `${size}px ${fontStack}`;
      ctx.textAlign = align;
      if (plain) {
        // Exactly as before: the canvas' `middle` baseline, value centred
        // in its cell.
        ctx.textBaseline = 'middle';
        ink = middleInkBox(ctx, text, size, centreY);
        drawValue = (dy) => {
          ctx.font = `${size}px ${fontStack}`;
          ctx.textAlign = align;
          ctx.textBaseline = 'middle';
          ctx.fillText(text, cx, centreY + dy);
        };
      } else {
        // The value is painted with an explicit alphabetic baseline, so the
        // label can be placed against exactly the geometry the browser uses.
        // (The canvas' `middle` baseline is not the middle of the ink, which
        // is why the baseline is computed rather than assumed.)
        // The value sits below the label's strip.
        const centre = centreY + reserve / 2;
        const base = valueBaseline(ctx, text, size, centre);
        const inkBox = inkBounds(ctx, text, size, base);
        ink = { capTop: inkBox.top, inkH: inkBox.bottom - inkBox.top };
        drawValue = (dy) => {
          ctx.font = `${size}px ${fontStack}`;
          ctx.textAlign = align;
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(text, cx, base + dy);
        };
      }
    }
    // The value must fit inside its own cell.  A long value in a short
    // cell is shrunk (and wrapped) until it fits, so it can never run
    // into the neighbouring field — with or without a label.  Without a
    // label the plain output is left exactly as it was.
    if (wantLabel && (ink.capTop < cellTop || ink.capTop + ink.inkH > cellTop + blockH)) {
      if (hand) {
        // Handwriting shrinks to the cell height.
        const room = blockH * 0.92;
        const need = ink.inkH;
        if (need > room && need > 0) {
          const k = room / need;
          const lay = handLayout(text, cellTop, blockH, usableW, (opts.fontSize || 44) * 0.62 * scale * k,
            reserve);
          const ink2 = {
            capTop: lay.base - HAND_ASCENT * lay.size,
            inkH: HAND_ASCENT * lay.size + (lay.lines - 1) * lay.lh + HAND_DESCENT * lay.size
          };
          ink = ink2;
          drawValue = (dy) => drawHandText(ctx, text, cx, lay.base + dy,
            { ...lay.opts, size: lay.size, align });
        }
      } else {
        const avail = blockH * 0.92;
        const cur = ink.inkH;
        if (cur > avail && cur > 0) {
          const k = avail / cur;
          const size2 = Math.max(10 * scale, Math.floor(fontSize * k));
          ctx.font = `${size2}px ${fontStack}`;
          const base2 = valueBaseline(ctx, text, size2, centreY + reserve / 2);
          const ink2 = inkBounds(ctx, text, size2, base2);
          ink = { capTop: ink2.top, inkH: ink2.bottom - ink2.top };
          drawValue = (dy) => {
            ctx.font = `${size2}px ${fontStack}`;
            ctx.textAlign = align;
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(text, cx, base2 + dy);
          };
        }
      }
    }

    // Label: above the value, never touching it, clipped to its own cell
    // so it can never reach into the neighbouring field.
    let labelPlan = null;
    if (wantLabel) {
      const label = f.toUpperCase();
      const labelSize = fitFontSize(ctx, label, usableW, LABEL_SIZE * scale, fontStack, MIN_LABEL_SIZE * scale);
      const labelCap = capHeight(ctx, label, labelSize);
      const gap = Math.max(2 * scale, labelSize * 0.2);
      // A label that cannot be read is worse than no label at all.
      if (ctx.measureText(label).width <= usableW) {
        const place = labelPlacement({
          cellTop, cellH: blockH,
          valueCapTop: ink.capTop, valueInkH: ink.inkH,
          labelCap, gap,
          minLabelCap: labelCap * (MIN_LABEL_SIZE * scale) / labelSize
        });
        if (place) {
          labelPlan = {
            text: label,
            size: labelSize * (place.labelCap / labelCap),
            baseline: place.labelBaseline,
            shift: place.valueShift
          };
        }
      }
    }

    drawValue(labelPlan ? labelPlan.shift : 0);

    if (labelPlan) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, cellTop, W, blockH);
      ctx.clip();
      ctx.globalAlpha = .4;
      ctx.font = `${labelPlan.size}px ${fontStack}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(labelPlan.text, cx, labelPlan.baseline);
      ctx.restore();
    }
  });

  if (paper.torn && opts.texture) crumple(ctx, W, H);
  return canvas;
}

/** Shrinks the font until the text fits the given width. */
function fitFontSize(ctx, text, maxWidth, maxSize, fontStack, minSize) {
  if (!text) return maxSize;
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${size}px ${fontStack}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = `${size}px ${fontStack}`;
  return size;
}

/* ── Field labels ───────────────────────────────────────────── */

// Label font sizes at scale 1.  The label hugs its value, so it only has
// to be readable and wide enough for the cell.
const LABEL_SIZE = 13;
const MIN_LABEL_SIZE = 7;

// Hand glyph units: baseline 0, x-height 1.0, cap height 1.4, descender +0.5.
const HAND_ASCENT = 1.55;
const HAND_DESCENT = 0.55;

/**
 * Places a field label above its value inside one cell.
 *
 * The label hugs its value: its baseline is exactly `gap` above the value's
 * cap height, so the two can never touch, and the whole pair stays inside
 * the cell.  When the cell is tight the value slides down — never past the
 * cell's bottom — to make room, and the label shrinks to whatever space is
 * left.  A label that would become too small to read is dropped instead of
 * being drawn over the value.
 *
 * @param {object} o
 * @param {number} o.cellTop      top of the cell
 * @param {number} o.cellH        height of the cell
 * @param {number} o.valueCapTop  y of the value's cap height (unshifted)
 * @param {number} o.valueInkH    ink height of the value (cap top → ink bottom)
 * @param {number} o.labelCap     cap height of the label at the wanted size
 * @param {number} o.gap          clear space kept between label and value
 * @param {number} o.minLabelCap  smallest cap height that still reads
 * @returns {{labelCap:number, labelBaseline:number, valueShift:number}|null}
 */
export function labelPlacement({
  cellTop, cellH, valueCapTop, valueInkH, labelCap, gap, minLabelCap
}) {
  const cellBottom = cellTop + cellH;
  // Two ways to fit the label above the value:
  //  a) the value stays where it is and the label tucks in above it;
  //  b) the label rests on the cell's top edge and the value slides down.
  // The bigger label wins, so a roomy cell keeps the value where it was.
  const tucked = Math.min(labelCap, valueCapTop - gap - cellTop);
  const pushed = Math.min(labelCap, cellH - valueInkH - gap);
  let cap = Math.max(tucked, pushed);
  if (cap < minLabelCap) return null;

  let valueShift = 0;
  let labelBaseline;
  if (tucked >= pushed) {
    // The value stays put; the label sits just above its cap height.
    cap = tucked;
    labelBaseline = valueCapTop - gap;
  } else {
    // The value slides down to the foot of the cell to make room.
    cap = pushed;
    valueShift = Math.max(0, (cellTop + cap + gap) - valueCapTop);
    labelBaseline = valueCapTop + valueShift - gap;
  }
  // The value must never be pushed past the bottom of its own cell.
  const room = cellBottom - (valueCapTop + valueInkH);
  if (valueShift > room) return null;
  // The label must stay inside its own cell as well: a label whose
  // baseline would fall below the cell's bottom is dropped rather than
  // drawn over the value that follows it.
  if (labelBaseline > cellBottom) return null;
  return { labelCap: cap, labelBaseline, valueShift };
}

/** Ink box of a value painted with `textBaseline = 'middle'`. */
function middleInkBox(ctx, text, size, centreY) {
  const prev = ctx.textBaseline;
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(text);
  ctx.textBaseline = prev;
  const fa = m.fontBoundingBoxAscent;
  const fd = m.fontBoundingBoxDescent;
  // 'middle' anchors the middle of the em square on centreY.
  const offset = Number.isFinite(fa) && Number.isFinite(fd) ? (fa - fd) / 2 : size * 0.35;
  const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : size * 0.72;
  const descent = Number.isFinite(m.actualBoundingBoxDescent)
    ? Math.max(0, m.actualBoundingBoxDescent) : size * 0.25;
  return { capTop: centreY + offset - ascent, inkH: ascent + descent };
}

/**
 * Ink box of a value painted with an explicit alphabetic baseline.
 *
 * Returns the ink's top (cap height line) and its bottom, so the label can
 * be placed against the value's real ink.
 */
function inkBounds(ctx, text, size, baseline) {
  const prev = ctx.textBaseline;
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(text);
  ctx.textBaseline = prev;
  const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : size * 0.72;
  const descent = Number.isFinite(m.actualBoundingBoxDescent)
    ? Math.max(0, m.actualBoundingBoxDescent) : size * 0.25;
  return { top: baseline - ascent, bottom: baseline + descent };
}

/**
 * Baseline of a value painted with `textBaseline = 'middle'`.
 *
 * Chrome and Safari place the baseline half the em box below the anchor
 * point, but only report the font's own ascent and descent when the
 * metrics are known.  When they are not (some fallback fonts), the
 * baseline is derived from the glyph ink instead, which is what the
 * browser effectively does.
 */
function valueBaseline(ctx, text, size, centreY) {
  const prev = ctx.textBaseline;
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(text);
  ctx.textBaseline = prev;
  const fa = m.fontBoundingBoxAscent;
  const fd = m.fontBoundingBoxDescent;
  if (Number.isFinite(fa) && Number.isFinite(fd)) return centreY + (fa - fd) / 2;
  const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : size * 0.72;
  const descent = Number.isFinite(m.actualBoundingBoxDescent)
    ? Math.max(0, m.actualBoundingBoxDescent) : size * 0.25;
  return centreY - (ascent - descent) / 2;
}

/** Cap height (ink above the baseline) of the current font, in px. */
function capHeight(ctx, text, size) {
  const prev = ctx.textBaseline;
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(text);
  ctx.textBaseline = prev;
  const asc = m.actualBoundingBoxAscent;
  return Number.isFinite(asc) && asc > 0 ? asc : size * 0.72;
}

const _imgCache = new Map();
function drawableImage(url) {
  if (_imgCache.has(url)) return _imgCache.get(url);
  const im = new Image();
  im.crossOrigin = 'anonymous';
  im.src = url;
  _imgCache.set(url, im);
  return im;
}

/* ═══ Storage ═══════════════════════════════════════════════ */

const STORE_KEY = 'wonderfulapp.templates.v1';

export function loadTemplates() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return seedTemplates();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return seedTemplates();
    return parsed;
  } catch (_) {
    return seedTemplates();
  }
}

export function saveTemplates(list) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch (_) {}
}

export function upsertTemplate(list, tpl) {
  const i = list.findIndex(t => t.id === tpl.id);
  if (i >= 0) list[i] = { ...list[i], ...tpl }; else list.push(tpl);
  saveTemplates(list);
  return list;
}

export function removeTemplate(list, id) {
  const next = list.filter(t => t.id !== id);
  saveTemplates(next);
  return next;
}

export function newTemplateId() {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
