/* ═══════════════════════════════════════════════════════════
   Template model + render engine.

   Glyphs Pro prints "physical predictions": receipts, folded lottery
   tickets, words, numbers, drawings. A template is a named layout
   with one or more text fields; the renderer paints it onto a
   white canvas that is then rasterised for the thermal head.
   ═══════════════════════════════════════════════════════════ */

import {
  drawHandText, measureHand, fitHandSize, lineHeightOf,
  getHand, getActiveHandId
} from './handwriting.js';

/** Glyph types shipped with the reference (Glyphs icon: text/icon). */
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
 * Seed templates — names mirror the Templates screen in Glyphs Pro
 * (*master api, *Premier Inn, … AMC Ticket, 5 aus 50 lotto …).
 */
export function seedTemplates() {
  return [
    { id: 'master-api', name: '*master api', glyph: 'icon',     paper: 'receipt',  fields: ['Prediction', 'Date'], playlistRank: null, enabled: true },
    { id: 'premier-inn', name: '*Premier Inn', glyph: 'icon',    paper: 'ticket',   fields: ['Guest name', 'Room number'], playlistRank: null, enabled: true },
    { id: 'special-api', name: '*Special API multi-input shared', glyph: 'icon', paper: 'receipt', fields: ['Title', 'Value'], playlistRank: null, enabled: true },
    { id: '123abc', name: '123ABC', glyph: 'text',          paper: 'slip',     fields: ['Prediction'], playlistRank: null, enabled: true },
    { id: '3-word-prediction', name: '3 word prediction', glyph: 'text', paper: 'receipt', fields: ['Word 1', 'Word 2', 'Word 3'], playlistRank: null, enabled: true },
    { id: '3-words', name: '3 words', glyph: 'text',          paper: 'slip',     fields: ['Word 1', 'Word 2', 'Word 3'], playlistRank: null, enabled: true },
    { id: '4-word-test', name: '4 word test', glyph: 'text',   paper: 'slip',     fields: ['Word 1', 'Word 2', 'Word 3', 'Word 4'], playlistRank: null, enabled: true },
    { id: '5aus50', name: '5 aus 50 lotto', glyph: 'number',  paper: 'ticket',   fields: ['Draw 1', 'Draw 2', 'Draw 3', 'Draw 4', 'Draw 5'], playlistRank: null, enabled: true },
    { id: 'acrostics-vrtx', name: 'ACROSTICS NameForge VRTX', glyph: 'text', paper: 'receipt', fields: ['Acrostic line'], playlistRank: null, enabled: true },
    { id: 'amc-ticket', name: 'AMC Ticket', glyph: 'ticket',   paper: 'ticket',   fields: ['AMC', 'Title', 'Seat', 'Date'], playlistRank: null, enabled: true }
  ];
}

/** Generates a 5-number lotto set (the "5 aus 50" style). */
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
 * Uses the same idea as the reference's crumple receipt preview.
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
  const W = paper.w * scale;
  const H = paper.h * scale;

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
    pen: (handCfg.pen ?? 0.10) * (handCfg.weight ?? 1),
    smooth: handCfg.smooth ?? 2,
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

  const handText = (text, cellTop, cellH, anchorX, maxW, maxSize, alignMode) => {
    const maxS = maxSize * handScale;
    const o = { ...handStyle, maxWidth: maxW };
    let size = fitHandSize(text, maxW, maxS, Math.max(8, 9 * scale), o);
    let m = measureHand(text, size, o);
    let lh = lineHeightOf(size, o);
    // Keep wrapped blocks inside short papers (slip / ticket cells).
    const blockPx = (m.lines.length - 1) * lh + size * 1.5;
    const maxBlock = cellH * 0.92;
    if (blockPx > maxBlock) {
      size *= maxBlock / blockPx;
      m = measureHand(text, size, o);
      lh = lineHeightOf(size, o);
    }
    const base = cellTop + (cellH - (m.lines.length - 1) * lh) / 2 + size * 0.42;
    drawHandText(ctx, text, anchorX, base, { ...o, size, align: alignMode });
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
    let size;
    if (hand) {
      size = fitHandSize(v || f, usableW, (opts.fontSize || 44) * 0.62 * scale * handScale,
        Math.max(8, 9 * scale), { ...handStyle, maxWidth: usableW });
      handText(v || f, cellTop, blockH, cx, usableW, (opts.fontSize || 44) * 0.62 * scale, align);
    } else {
      size = fitFontSize(ctx, v || f, usableW, (opts.fontSize || 44) * scale, fontStack, 16 * scale);
      ctx.font = `${size}px ${fontStack}`;
      ctx.textAlign = align;
      ctx.fillText(v || f, cx, cellTop + blockH / 2);
    }

    if (opts.showLabels && v) {
      ctx.globalAlpha = .4;
      ctx.font = `${13 * scale}px ${fontStack}`;
      ctx.textAlign = align;
      ctx.fillText(f.toUpperCase(), cx, cellTop + blockH / 2 + size * (hand ? 1.35 : .78));
      ctx.globalAlpha = 1;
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
