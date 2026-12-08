/* ═══════════════════════════════════════════════════════════
   Input modes. One implementation per Home tile.

   Every mode produces values that feed a template and then the
   printer. Modes that are not supported by Safari degrade to a
   clearly-labelled equivalent rather than failing silently.
   ═══════════════════════════════════════════════════════════ */

import { renderTemplate, randomLotto, PAPER } from './templates.js';
import { printer } from './printer.js';
import {
  recognizeInk, prepareDigitalInk, digitalInkState, hasNativeDigitalInk
} from './digital-ink.js';
import { createRecognizer, hasSpeech, UNSUPPORTED_MESSAGE } from './speech.js';
import {
  renderMagicSquare, renderClock, parseTime, formatTime, MAGIC_MIN
} from './reveals.js';
import { smoothStroke } from './handwriting.js';

/* ── Shared UI helpers ───────────────────────────────────── */

/**
 * Attributes that make an iOS text field silent.
 *
 * iOS shows a predictive / autocorrect bar for fields that do not opt out.
 * While that bar is active the system keyboard plays a soft "correction"
 * tick on every keystroke, which is very audible in a dark room and is
 * useless for a prediction you are typing in secret.  Turning off
 * spellcheck, autocorrect, autocapitalize and autocomplete removes the
 * predictive bar entirely, so the keyboard stays quiet.
 *
 * `autocapitalize` is kept configurable because some fields legitimately
 * want capitals.
 */
const QUIET_FIELD = {
  autocomplete: 'off',
  autocorrect: 'off',
  autocapitalize: 'off',
  spellcheck: 'false'
};

/** Builds a text field that does not trigger the iOS keyboard sounds. */
function quietField(tag, attrs = {}) {
  return h(tag, { ...QUIET_FIELD, ...attrs });
}

export const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
};

export const icon = (path, vb = '0 0 24 24') => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', vb);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
};

/* ── Mode registry ───────────────────────────────────────── */

export const MODES = [
  { id: 'image',    label: 'Image Print',  icon: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm1.5 2.5v11h13v-11h-13Zm2 2 4 3-4 3v-6Zm5 5.5 4-3v6l-4-3Z' },
  { id: 'observing',label: 'Observing',    icon: 'M12 4.5A7.5 7.5 0 1 0 12 19.5 7.5 7.5 0 0 0 12 4.5Zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Zm0 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
  { id: 'notes',    label: 'Notes',        icon: 'M5 3h11l4 4v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm10 1.5V8h3.5L15 4.5ZM7 11h10v1.5H7V11Zm0 3.5h10V16H7v-1.5Z' },
  { id: 'draw',     label: 'Draw',         icon: 'M3 17.2 14.7 5.5a2.1 2.1 0 0 1 3 3L6 20H3v-2.8Zm12.9-10.2 1.6 1.6-1.1 1.1-1.6-1.6 1.1-1.1ZM4.5 19.5h2.3l9.8-9.8-2.3-2.3L4.5 17.2v2.3Z' },
  { id: 'keyboard', label: 'Keyboard',     icon: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm2 2v2h2V7H5Zm3 0v2h2V7H8Zm3 0v2h2V7h-2Zm3 0v2h2V7h-2Zm3 0v2h2V7h-2ZM5 10.5v2h2v-2H5Zm3 0v2h2v-2H8Zm3 0v2h8v-2h-8ZM5 14v2h14v-2H5Z' },
  { id: 'swami',    label: 'Swami',        icon: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm1.5 3v2h4V7h-4Zm6 0v2h7V7h-7Zm-6 4v2h7v-2h-7Zm9 0v2h4v-2h-4Zm-9 4v2h4v-2h-4Zm6 0v2h7v-2h-7Z' },
  { id: 'api',      label: 'API',          icon: 'M12 2a3 3 0 0 1 3 3v1h1a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-1.6l-2.3 2.3a1 1 0 0 1-1.4 0L8.4 18H7a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4h1V5a3 3 0 0 1 3-3Zm0 2a1 1 0 0 0-1 1v2H8a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2.6l1.4 1.4 1.4-1.4H16a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2h-3V5a1 1 0 0 0-1-1Zm-2 7h8v2h-8v-2Z' },
  { id: 'voice',    label: 'Voice',        icon: 'M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2Z' },
  { id: 'eyes',     label: 'Eyes',         icon: 'M12 5C6.5 5 2.2 8.3 1 12c1.2 3.7 5.5 7 11 7s9.8-3.3 11-7c-1.2-3.7-5.5-7-11-7Zm0 2c3.9 0 7.3 2.2 8.7 5-1.4 2.8-4.8 5-8.7 5S4.7 14.8 3.3 12C4.7 9.2 8.1 7 12 7Zm0 1.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z' },
  { id: 'magic',    label: 'Magic Square', icon: 'M3 3h18v18H3V3Zm2 2v3h3V5H5Zm5 0v3h3V5h-3Zm5 0v3h3V5h-3ZM5 10v3h3v-3H5Zm5 0v3h3v-3h-3Zm5 0v3h3v-3h-3ZM5 15v3h3v-3H5Zm5 0v3h3v-3h-3Zm5 0v3h3v-3h-3Z' },
  { id: 'clock',    label: 'Clock',        icon: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm-1 3v6l4.2 2.1.9-1.8L13 11.5V7h-2Z' }
];

/* ── Mode factory contract ───────────────────────────────── */
/**
 * Each mode returns:
 *   { title, body:HTMLElement, actionLabel?:string, onAction?:()=>void }
 * The host app supplies a shared context: { tpl, values, setValues, preview }
 */

let ctx = null;
export function setModeContext(c) { ctx = c; }

/* ═══ 1. Image Print ═══════════════════════════════════════ */
function imageMode() {
  const wrap = h('div');
  const input = h('input', { type: 'file', accept: 'image/*', class: 'field', style: 'min-height:0;padding:10px' });
  const preview = h('div', { class: 'canvas-wrap' });
  let dataUrl = null;

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      dataUrl = reader.result;
      paint();
      // For image mode, we don't set values since the image is rendered separately
      // from the template fields
      ctx.setValues([]);
    };
    reader.readAsDataURL(file);
  });

  function paint() {
    preview.replaceChildren();
    if (!dataUrl) return;
    const im = new Image();
    im.onload = () => {
      const c = h('canvas');
      const w = 576;
      const hgt = Math.round(w * im.naturalHeight / Math.max(1, im.naturalWidth));
      c.width = w; c.height = hgt;
      c.getContext('2d').drawImage(im, 0, 0, w, hgt);
      preview.append(c);
    };
    im.src = dataUrl;
  }

  const clearImage = () => {
    dataUrl = null;
    input.value = '';
    preview.replaceChildren();
    ctx.setValues([]);
  };

  wrap.append(
    h('p', { class: 'hint' }, 'Choose a photo or artwork to print directly.'),
    input, preview,
    h('div', { class: 'toolbar' },
      h('button', { class: 'tool', onclick: clearImage }, 'Clear image')
    )
  );
  return { title: 'Image Print', body: wrap, onAction: () => {
    if (dataUrl) {
      // Create image from data URL and print it directly
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        // Photos keep the dithered path: hard-thresholding a photo plugs
        // its mid-tones into black blobs.
        printer.printCanvas(canvas, { photo: true });
      };
      img.src = dataUrl;
    } else {
      ctx.toast('No image selected');
    }
  }, onClear: clearImage };
}

/* ═══ 2. Observing ═════════════════════════════════════════ */
function observingMode() {
  const wrap = h('div');
  const note = h('p', { class: 'hint' },
    'Print a photo from your library directly, or reveal a typed prediction. ' +
    'The optional trigger prints the current prediction after a short delay.');
  const input = h('input', { type: 'file', accept: 'image/*', class: 'field', style: 'min-height:0;padding:10px' });
  const preview = h('div', { class: 'canvas-wrap' });
  let dataUrl = null;

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      dataUrl = reader.result;
      preview.replaceChildren();
      const im = new Image();
      im.onload = () => {
        const c = h('canvas');
        c.width = 576;
        c.height = Math.max(1, Math.round(576 * im.naturalHeight / Math.max(1, im.naturalWidth)));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        preview.append(c);
      };
      im.src = dataUrl;
      ctx.setValues([]);
    };
    reader.readAsDataURL(file);
  });

  const field = quietField('textarea', { class: 'field', placeholder: 'Prediction to reveal…' });
  const auto = h('div', { class: 'set-row' },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Auto trigger on motion')),
    toggle(false, (v) => {
      auto.dataset.on = v;
      if (v) {
        // Simulate motion detection with 3-second delay
        setTimeout(() => {
          if (auto.dataset.on === 'true' && field.value.trim()) {
            ctx.setValues([field.value]);
            printCurrent();
          }
        }, 3000);
      }
    })
  );
  wrap.append(note, input, preview, field, h('div', { class: 'set-card mt' }, auto));
  field.addEventListener('input', () => ctx.setValues([field.value]));
  return { title: 'Observing', body: wrap, onAction: () => {
    if (dataUrl) { printCanvasFrom(preview, { photo: true }); return; }
    ctx.setValues([field.value]);
    printCurrent();
  }, onClear: () => {
    // Clearing drops the prediction *and* the photo, so nothing stale is
    // left behind for the next print.
    field.value = '';
    field.dispatchEvent(new Event('input'));
    dataUrl = '';
    input.value = '';
    preview.replaceChildren();
    ctx.setValues([]);
  } };
}

/* ═══ 3. Notes ═════════════════════════════════════════════ */
function notesMode() {
  const wrap = h('div');
  const field = quietField('textarea', { class: 'field mono', placeholder: 'Write your prediction…', rows: '7' });
  const lines = h('p', { class: 'hint' }, 'Each line becomes one template field.');
  field.addEventListener('input', () => {
    const parts = field.value.split('\n').filter(s => s.trim());
    ctx.setValues(parts);
    lines.textContent = parts.length
      ? `${parts.length} field${parts.length > 1 ? 's' : ''} detected.`
      : 'Each line becomes one template field.';
  });
  wrap.append(field, lines);
  return attachSwipeToggle({
    title: 'Notes Mode',
    body: wrap,
    onAction: () => { ctx.setValues(field.value.split('\n').filter(s => s.trim())); printCurrent(); },
    // Clearing wipes the field *and* the template values, so the black
    // screen does not bring the old prediction back.
    onClear: () => {
      field.value = '';
      field.dispatchEvent(new Event('input'));
      ctx.setValues([]);
    }
  }, 'notes', () => field.value, (text) => {
    field.value = text;
    field.dispatchEvent(new Event('input'));
  });
}

/* ═══ 4. Draw ══════════════════════════════════════════════ */
function drawMode() {
  const wrap = h('div');

  // Draw at 3× the print head width.  The thermal raster is 576 dots, but
  // painting at 576 gives one-dot stair-steps; a 1728-px canvas is box-
  // filtered down by printImage, so curves arrive at the head smooth.
  const SS = 3;
  const PAD = 576 * SS;
  const pad = h('canvas', { class: 'draw-pad', width: String(PAD), height: String(PAD) });
  const ctx2 = pad.getContext('2d');
  const INK = '#111';

  // Every stroke keeps its own width and pencil state, so Undo can
  // rebuild the page exactly as it was drawn instead of fading pixels.
  let strokes = [];
  let active = null;
  let width = 6 * SS;
  let pencil = false;

  // Quadratic path through the midpoints: the same smoothing the iOS Notes
  // pen uses.  Straight lineTo segments are what produced the visible
  // zigzag on diagonal strokes.
  const tracePath = (points) => {
    if (!points.length) return;
    ctx2.moveTo(points[0].x, points[0].y);
    if (points.length === 2) {
      ctx2.lineTo(points[1].x, points[1].y);
      return;
    }
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      const n = points[i + 1];
      ctx2.quadraticCurveTo(p.x, p.y, (p.x + n.x) / 2, (p.y + n.y) / 2);
    }
    const last = points[points.length - 1];
    ctx2.lineTo(last.x, last.y);
  };

  const paintStroke = (s) => {
    ctx2.strokeStyle = INK;
    ctx2.globalAlpha = s.pencil ? 0.45 : 1;
    ctx2.lineWidth = s.width;
    ctx2.lineCap = 'round';
    ctx2.lineJoin = 'round';
    // Pointer samples are noisy at finger resolution.  A light Chaikin pass
    // removes the small zig-zag between samples before the midpoint quad
    // smooths the path, so a diagonal prints as a clean pen line instead of
    // a staircase.  smoothStroke is pure, so repainting (Undo) is stable.
    // The result is cached per stroke: paintAll runs every animation frame
    // while drawing, and re-smoothing every stroke each frame is wasteful.
    let points = s.points;
    if (s.points.length > 2) {
      if (!s._smooth || s._smoothLen !== s.points.length) {
        s._smooth = smoothStroke(s.points.map(p => [p.x, p.y]), 2)
          .map(([x, y]) => ({ x, y }));
        s._smoothLen = s.points.length;
      }
      points = s._smooth;
    }
    ctx2.beginPath();
    tracePath(points);
    ctx2.stroke();
    ctx2.globalAlpha = 1;
  };
  const paintAll = () => {
    ctx2.fillStyle = '#fff';
    ctx2.fillRect(0, 0, pad.width, pad.height);
    for (const s of strokes) paintStroke(s);
  };
  paintAll();

  let drawing = false;
  let paintQueued = false;
  const queuePaint = () => {
    if (paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      paintAll();
    });
  };

  const pos = (e) => {
    const r = pad.getBoundingClientRect();
    const t = e.touches?.[0] || e;
    return { x: (t.clientX - r.left) * (pad.width / r.width), y: (t.clientY - r.top) * (pad.height / r.height) };
  };
  const start = (e) => {
    e.preventDefault();
    drawing = true;
    const p = pos(e);
    active = { points: [p], width, pencil };
    strokes.push(active);
    queuePaint();
  };
  const move = (e) => {
    if (!drawing || !active) return;
    e.preventDefault();
    const coalesced = e.getCoalescedEvents?.();
    const events = (coalesced && coalesced.length) ? coalesced : [e];
    for (const ev of events) {
      const p = pos(ev);
      const last = active.points[active.points.length - 1];
      // Ignore sub-dot noise, then ease toward the new sample.  This keeps
      // the pen line calm instead of following every finger tremor.
      if (Math.hypot(p.x - last.x, p.y - last.y) < 2.2) continue;
      active.points.push({
        x: last.x + (p.x - last.x) * 0.62,
        y: last.y + (p.y - last.y) * 0.62
      });
    }
    queuePaint();
  };
  const end = () => { drawing = false; active = null; refreshTools(); };

  pad.addEventListener('pointerdown', start);
  pad.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);

  const clearPad = () => {
    strokes = [];
    active = null;
    paintAll();
    refreshTools();
  };

  const undo = () => {
    if (!strokes.length) return;
    strokes.pop();
    paintAll();
    refreshTools();
  };

  // Pen thicknesses in printed dots (the pad renders 3× and is scaled down
  // to the 576-dot head on print).
  const THICKNESSES = [3, 6, 12, 22];
  const widthBtns = THICKNESSES.map(w => h('button', {
    class: 'tool',
    'aria-label': `Pen thickness ${Math.round(w / 576 * 25.4 * 10) / 10} mm`,
    onclick: () => { width = w * SS; refreshTools(); }
  }, h('span', { class: 'pen-dot', style: `width:${Math.round(5 + w * 0.9)}px;height:${Math.round(5 + w * 0.9)}px` })));

  const pencilBtn = h('button', { class: 'tool', onclick: () => { pencil = !pencil; refreshTools(); } }, 'Pencil');
  const undoBtn = h('button', { class: 'tool', onclick: undo }, 'Undo');
  const clearBtn = h('button', { class: 'tool', onclick: clearPad }, 'Clear');

  function refreshTools() {
    widthBtns.forEach((b, i) => b.classList.toggle('on', THICKNESSES[i] * SS === width));
    pencilBtn.classList.toggle('on', pencil);
    undoBtn.disabled = !strokes.length && !active;
    undoBtn.style.opacity = undoBtn.disabled ? '0.4' : '';
  }
  refreshTools();

  const actions = h('div', { class: 'toolbar' },
    h('div', { class: 'toolbar', style: 'margin-top:0;gap:6px' }, widthBtns),
    pencilBtn, undoBtn, clearBtn
  );
  wrap.append(h('p', { class: 'hint' }, 'Sketch a prediction and print it. Undo removes the last stroke; Pencil draws light.'), pad, actions);
  return {
    title: 'Draw Mode',
    body: wrap,
    onAction: () => printCanvasEl(pad),
    onClear: () => { clearPad(); ctx.setValues([]); }
  };
}

/* ═══ 5. Swipe (dark screen gesture input) ═════════════════ */

/**
 * Modes that can host the dark-screen gesture input.
 *
 * The black screen is an *input method*, not a mode of its own: it is
 * offered as a toggle inside the modes where writing a prediction by
 * hand makes sense.  It is deliberately not offered where the mode
 * already owns the whole screen or already has its own input device:
 *
 *   image     – the picture is the output; there is nothing to type
 *   observing – the reveal is timed, not typed
 *   draw      – the sketch pad is the output; there is nothing to type
 *   api       – values arrive from an endpoint, not from a finger
 *   swami     – its own on-screen keypad is the input
 *   keyboard  – a physical or on-screen keyboard is the input
 *   voice     – the microphone is the input
 *
 * Magic Square and Clock do offer it, because their input is a number:
 * the recogniser reads the digits off the black screen and the reveal
 * is drawn from them.
 */
export const SWIPE_TOGGLE_MODES = ['notes', 'magic', 'clock'];

/** True when a mode offers the dark-screen gesture input. */
export function hasSwipeToggle(modeId) {
  return SWIPE_TOGGLE_MODES.includes(modeId);
}

/**
 * Attaches the dark-screen toggle to a mode's body.
 *
 * The mode keeps ownership of its own text: the toggle only reads it
 * when the black screen opens and writes back whatever was drawn.
 *
 * @param {object} mode the mode descriptor returned by a mode factory
 * @param {string} modeId
 * @param {() => string} [currentText]
 * @param {(text: string) => void} [onText]
 * @param {(text: string) => boolean} [print] custom print action
 * @param {string} [hint] mode-specific explanation
 */
function attachSwipeToggle(mode, modeId, currentText, onText, print, hint, alphabet) {
  if (!hasSwipeToggle(modeId)) return mode;
  const toggle = swipeToggle(modeId, { currentText, onText, print, hint, alphabet });
  mode.body.append(toggle.element);
  const previousCleanup = mode.cleanup;
  mode.cleanup = () => {
    toggle.cleanup();
    previousCleanup?.();
  };
  return mode;
}

/**
 * Builds the dark-screen input toggle for a mode.
 *
 * The toggle remembers whether it is on in the app settings, and adds a
 * button that turns the screen black for as long as the user wants.
 * The characters drawn on the black screen are appended to whatever the
 * mode already holds, so the mode's own output stays the single source
 * of truth.
 *
 * @param {string} modeId
 * @param {object} opts
 * @param {() => string} [opts.currentText] reads the mode's current text
 * @param {(text: string) => void} [opts.onText] receives the new text
 * @param {(text: string) => boolean} [opts.print] custom print action used
 *   by the auto-print countdown instead of the plain template print
 * @param {string} [opts.hint] mode-specific explanation
 * @returns {{ element: HTMLElement, cleanup: () => void }}
 */
export function swipeToggle(modeId, { currentText, onText, print, hint, alphabet } = {}) {
  const settings = ctx.settings?.() || {};
  const key = `swipeToggle_${modeId}`;
  const delaySeconds = () => {
    const n = Number(ctx.settings?.()?.swipeAutoPrintSeconds);
    return Number.isFinite(n) && n > 0 ? Math.min(10, Math.max(5, n)) : 7;
  };

  let enabled = settings[key] !== false;
  let darkCleanup = null;
  let disposed = false;

  const save = () => {
    const s = ctx.settings?.();
    if (!s) return;
    s[key] = enabled;
    ctx.saveSettings?.();
  };

  const enterDark = () => {
    if (disposed || darkCleanup) return;
    // The mode owns the text, so it is read *now* rather than cached.
    // Caching it meant that clearing the field (typing, or the Clear
    // button) left the old value on the black screen the next time it
    // was opened.
    const text = currentText?.() ?? '';
    darkCleanup = mountSwipeDarkScreen({
      initialText: text,
      delaySeconds,
      print,
      alphabet,
      onText: (next) => {
        onText?.(next);
      },
      onPrinted: () => { /* the mode's own text already holds the value */ },
      onExit: () => { darkCleanup = null; }
    });
  };

  const button = h('button', {
    class: 'tool',
    onclick: enterDark
  }, 'Enter black screen');

  const row = h('div', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Black screen input'),
      h('div', { class: 'val' }, 'Turn the screen black and write with your finger')),
    toggle(enabled, (v) => {
      enabled = v;
      save();
      button.disabled = !v;
      button.style.display = v ? '' : 'none';
    })
  );

  button.disabled = !enabled;
  button.style.display = enabled ? '' : 'none';

  const engineLabel = () => {
    const st = digitalInkState();
    if (hasNativeDigitalInk()) {
      return st.source === 'mlkit'
        ? 'ML Kit en-US'
        : (st.error ? `built-in matcher (ML Kit: ${st.error})` : 'ML Kit en-US (loading)');
    }
    return 'built-in matcher';
  };

  const element = h('div', { class: 'set-card' },
    row,
    h('div', { class: 'toolbar', style: 'padding:8px 16px 14px' }, button),
    h('p', { class: 'hint', style: 'padding:0 16px 14px' },
      (hint || (
        'The screen turns black, like a phone that is switched off. Write letters and ' +
        'digits; the prediction prints itself a few seconds after you stop. ' +
        'Three fingers tap leaves the black screen, two undo.'
      )) + ` Ink engine: ${engineLabel()}.`)
  );

  return {
    element,
    cleanup: () => {
      disposed = true;
      darkCleanup?.();
      darkCleanup = null;
    }
  };
}

function vibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch (_) {}
}

/**
 * Full-screen black gesture surface.
 *
 * - Pointer strokes are collected into one character; after a short
 *   pause the character is recognised and appended to the prediction.
 * - Any further character resets the auto-print countdown.
 * - 2-finger tap removes the last character.
 * - 3-finger tap (or Escape on desktop) exits back to the mode UI.
 *
 * @param {object} o
 * @param {string} [o.initialText]       text the surface starts with
 * @param {() => number} [o.delaySeconds] auto-print delay in seconds
 * @param {(text: string) => void} [o.onText] receives the new text
 * @param {(text: string) => void} [o.onPrinted] called after a successful print
 * @param {(text: string) => boolean} [o.print] custom print action; it
 *   returns false when it declined the print (e.g. the number was invalid),
 *   in which case the text is kept and no toast is shown.
 * @param {() => void} [o.onExit]
 * @returns {() => void} a function that removes the black screen
 */
export function mountSwipeDarkScreen({
  initialText = '', delaySeconds, onText, onPrinted, print, onExit, alphabet
}) {
  const layer = h('div', {
    class: 'swipe-dark',
    role: 'application',
    'aria-label': 'Swipe black screen'
  });
  const canvas = h('canvas', { class: 'swipe-dark-canvas' });
  const hint = h('div', { class: 'swipe-dark-hint' },
    'Draw capital letters · 2-finger tap undo · 3-finger tap exit');
  layer.append(canvas, hint);
  document.body.append(layer);

  const g = canvas.getContext('2d');
  const pointers = new Map();

  let text = String(initialText || '');
  let strokes = [];
  let active = null;
  let width = 1, height = 1, dpr = 1;
  let maxPointers = 0;
  let multiTouch = false;
  let gestureMoved = 0;
  let gestureDownAt = 0;
  let recognizeTimer = 0;
  // Bumped whenever the pending character is superseded or the surface is
  // closed.  The ML Kit bridge answers asynchronously, and a late result for
  // an earlier character must never be appended to a newer one.
  let recognizeSeq = 0;
  let printTimer = 0;
  let hintTimer = 0;
  let closed = false;

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // Keep the display awake while the black screen is up.  The surface looks
  // like a switched-off phone, but the device itself must not auto-lock, or
  // the gesture input is interrupted.  Uses the Screen Wake Lock API where
  // available and silently does nothing elsewhere.
  let wakeLock = null;
  const requestWakeLock = async () => {
    try {
      if (navigator.wakeLock?.request) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock?.addEventListener?.('release', () => { wakeLock = null; });
      }
    } catch (_) { wakeLock = null; }
  };
  const releaseWakeLock = () => {
    try { wakeLock?.release?.(); } catch (_) {}
    wakeLock = null;
  };
  const onVisibility = () => {
    if (!closed && document.visibilityState === 'visible' && !wakeLock) requestWakeLock();
  };
  document.addEventListener('visibilitychange', onVisibility);
  requestWakeLock();

  const paint = () => {
    // The input surface must stay completely black — as if the phone were
    // switched off.  Never render the user's strokes; confirm input with
    // haptics only.
    g.clearRect(0, 0, width, height);
  };

  const resize = () => {
    // The black layer is sized by CSS to the full layout viewport plus the
    // safe-area insets, so the canvas is measured from the layer itself
    // rather than from window.innerHeight.  window.innerHeight is the
    // *small* viewport on iOS, which left the bottom of the screen (the
    // home-indicator strip) uncovered.
    const rect = layer.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width) || window.innerWidth || 1);
    height = Math.max(1, Math.round(rect.height) || window.innerHeight || 1);
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint();
  };

  const cancelRecognition = () => {
    if (recognizeTimer) { clearTimeout(recognizeTimer); recognizeTimer = 0; }
  };

  // Results are processed in the order they were drawn.  ML Kit answers
  // asynchronously, so a fast writer can start the next word before the
  // previous one comes back; a queue keeps every character instead of
  // dropping the late one.  `invalidateInk()` is for undo/clear/exit, where
  // an in-flight result must not be appended any more.
  const inkQueue = [];
  let inkBusy = false;
  const invalidateInk = () => {
    cancelRecognition();
    recognizeSeq++;
    inkQueue.length = 0;
  };

  // Warm the ML Kit model while the user positions their finger.  On the web
  // this is a no-op and the template matcher is used instead.
  prepareDigitalInk().catch(() => {});
  const cancelPrint = () => {
    if (printTimer) { clearTimeout(printTimer); printTimer = 0; }
  };

  const schedulePrint = () => {
    cancelPrint();
    if (closed || !text.trim()) return;
    const secs = Math.min(10, Math.max(5, Number(delaySeconds?.()) || 7));
    printTimer = setTimeout(autoPrint, secs * 1000);
  };

  const autoPrint = () => {
    printTimer = 0;
    if (closed || !text.trim()) return;
    const value = text;

    if (!printer.connected) {
      ctx.toast?.('Printer not connected — prediction kept');
      vibrate([40, 60, 40]);
      return;
    }

    try {
      // A mode can take over the print: Magic Square and Clock read a
      // number off the black screen and print their own reveal.
      if (print) {
        if (print(value) === false) {
          // The mode rejected the input (e.g. the number was invalid).
          // The text is kept so it can be corrected.
          vibrate([40, 60, 40]);
          return;
        }
        onPrinted?.(value);
        text = '';
        onText?.(text);
        vibrate([25, 40, 90]);
        return;
      }

      ctx.setValues([value]);
      const tpl = ctx.tpl();
      const opts = printOpts();
      const printCanvas = renderTemplate(tpl, [value], opts);
      if (printer.printCanvas(printCanvas, { key: printKey(tpl, [value], opts) }) === false) {
        ctx.toast?.('Print failed');
        vibrate([40, 60, 40]);
        return;
      }
      onPrinted?.(value);
      text = '';
      onText?.(text);
      vibrate([25, 40, 90]);
    } catch (err) {
      ctx.toast?.(err.message || 'Print failed');
      vibrate([40, 60, 40]);
    }
  };

  const undo = () => {
    cancelPrint();
    invalidateInk();
    if (text) {
      text = text.slice(0, -1);
      onText?.(text);
    }
    strokes = [];
    active = null;
    paint();
    vibrate(14);
    if (text.trim()) schedulePrint();
  };

  /** Empties the prediction and cancels any pending auto-print. */
  const clear = () => {
    cancelPrint();
    invalidateInk();
    text = '';
    strokes = [];
    active = null;
    paint();
    onText?.('');
    vibrate(14);
  };

  const release = () => {
    if (closed) return;
    closed = true;
    invalidateInk();
    cancelPrint();
    if (hintTimer) clearTimeout(hintTimer);
    releaseWakeLock();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', resize);
    window.removeEventListener('keydown', onKey);
    layer.removeEventListener('pointerdown', onDown);
    layer.removeEventListener('pointermove', onMove);
    layer.removeEventListener('pointerup', onUp);
    layer.removeEventListener('pointercancel', onCancel);
    layer.removeEventListener('contextmenu', preventDefault);
    layer.remove();
    onExit?.();
  };

  const finishCharacter = () => {
    recognizeTimer = 0;
    if (closed || !strokes.length) return;

    // Include time: ML Kit uses velocity, and the local matcher ignores the
    // third coordinate.
    const copy = strokes.map(stroke => stroke.map(p => [p[0], p[1], p[2]]));
    strokes = [];
    active = null;
    paint();
    inkQueue.push(copy);
    drainInk();
  };

  const drainInk = async () => {
    if (inkBusy) return;
    inkBusy = true;
    try {
      while (!closed && inkQueue.length) {
        const copy = inkQueue.shift();
        const seq = recognizeSeq;
        let result = null;
        try {
          // A space/backspace swipe has to cross a good part of the screen.
          // This stops a wide top bar (T, E, F) being mistaken for a space
          // when the user pauses before drawing the stem.
          result = await recognizeInk(copy, {
            minSwipe: Math.min(width, height) * 0.45,
            alphabet,
            // What is already written, so ML Kit has language context; and
            // the size of the writing area, which tells it how large a
            // single line is (that separates O from o, comma from slash).
            preContext: text,
            writingWidth: width,
            writingHeight: height
          });
          if (closed || seq !== recognizeSeq) continue;
          // A dot (a single tiny tap) is a full stop.
          if (!result && copy.length === 1 && copy[0].length) {
            const xs = copy[0].map(p => p[0]);
            const ys = copy[0].map(p => p[1]);
            const span = Math.max(
              Math.max(...xs) - Math.min(...xs),
              Math.max(...ys) - Math.min(...ys)
            );
            if (span < 9) result = { char: '.', text: '.', confidence: 0.10 };
          }
        } catch (_) {}

        if (closed || seq !== recognizeSeq) continue;
        if (!result?.char) {
          vibrate([8, 40, 8]);
          // A failed gesture must not silently cancel the pending auto-print.
          if (text.trim()) schedulePrint();
          continue;
        }

        if (result.char === '\b') {
          if (!text) continue;
          text = text.slice(0, -1);
          onText?.(text);
          vibrate(12);
        } else {
          // ML Kit can return a whole word for ink drawn with joined
          // letters.  Appending the filtered text keeps that context — the
          // reference app recognises words, not isolated glyphs, and its
          // accuracy comes from exactly that.
          text += result.text ?? result.char;
          onText?.(text);
          vibrate(result.confidence > 0.4 ? 18 : [10, 35, 10]);
        }
        schedulePrint();
      }
    } finally {
      inkBusy = false;
    }
  };

  const scheduleRecognition = () => {
    cancelRecognition();
    if (!strokes.length) return;
    // Keep the pause just long enough to collect a multi-stroke capital or a
    // dot, but short enough that consecutive characters do not feel laggy.
    // The recognition queue preserves order, so a fast writer can start the
    // next character while the previous result is still being computed.
    // 1400 ms made the black screen feel unresponsive after every stroke.
    const wait = hasNativeDigitalInk() ? 700 : 550;
    recognizeTimer = setTimeout(finishCharacter, wait);
  };

  const localPoint = (e) => {
    const r = layer.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  function preventDefault(e) { e.preventDefault(); }

  function onDown(e) {
    if (closed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();

    const p = localPoint(e);
    pointers.set(e.pointerId, { last: p, moved: 0 });

    if (pointers.size === 1) {
      maxPointers = 1;
      multiTouch = false;
      gestureMoved = 0;
      gestureDownAt = now();
      cancelPrint();
      // A new stroke may continue the current character/word, or start a
      // new one.  Cancel the pending pause-timer so the two are never
      // recognized as a garbled mix; the timer restarts when the pen lifts.
      cancelRecognition();
      active = [[p[0], p[1], gestureDownAt]];
      strokes.push(active);
      paint();
    } else {
      maxPointers = Math.max(maxPointers, pointers.size);
      multiTouch = true;
      invalidateInk();
      // Discard the partial character: this gesture is multi-finger.
      strokes = [];
      active = null;
      paint();
    }

    try { layer.setPointerCapture?.(e.pointerId); } catch (_) {}
  }

  function onMove(e) {
    if (closed) return;
    const info = pointers.get(e.pointerId);
    if (!info) return;
    e.preventDefault();

    // Android delivers the intermediate samples of a fast stroke through
    // getCoalescedEvents(); using only the dispatched point drops most of
    // the pen path, which is exactly what made the ML Kit model see a
    // coarse, jagged version of the letter.  The reference implementation
    // adds every historical point of a MotionEvent, so do the same here.
    const coalesced = e.getCoalescedEvents?.() || [];
    const events = coalesced.length ? coalesced.slice() : [];
    if (!events.length || events[events.length - 1] !== e) events.push(e);

    for (const ev of events) {
      const q = localPoint(ev);
      const step = Math.hypot(q[0] - info.last[0], q[1] - info.last[1]);
      if (!(step > 0)) continue;
      info.moved += step;
      info.last = q;
      gestureMoved = Math.max(gestureMoved, info.moved);

      if (pointers.size === 1 && active) {
        const t = Number.isFinite(ev.timeStamp) && ev.timeStamp > 0
          ? ev.timeStamp
          : now();
        active.push([q[0], q[1], t]);
        // No on-screen ink: the stroke stays invisible by design.
      }
    }
  }

  function onUp(e) {
    if (closed) return;
    const info = pointers.get(e.pointerId);
    if (!info) return;
    e.preventDefault();
    pointers.delete(e.pointerId);
    if (pointers.size > 0) return;

    const duration = now() - gestureDownAt;
    const tap = gestureMoved < 14 && duration < 500;
    const fingers = maxPointers;
    maxPointers = 0;

    if (fingers >= 3) {
      release();
      return;
    }

    if (fingers === 2 && tap) {
      undo();
      multiTouch = false;
      active = null;
      return;
    }

    if (multiTouch) {
      strokes = [];
      active = null;
      multiTouch = false;
      paint();
      if (text.trim()) schedulePrint();
      return;
    }

    active = null;
    scheduleRecognition();
  }

  function onCancel(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      invalidateInk();
      strokes = [];
      active = null;
      multiTouch = false;
      maxPointers = 0;
      paint();
      if (text.trim()) schedulePrint();
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      release();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      clear();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      cancelPrint();
      autoPrint();
    }
  }

  layer.addEventListener('pointerdown', onDown);
  layer.addEventListener('pointermove', onMove);
  layer.addEventListener('pointerup', onUp);
  layer.addEventListener('pointercancel', onCancel);
  layer.addEventListener('contextmenu', preventDefault);
  window.addEventListener('resize', resize);
  window.addEventListener('keydown', onKey);

  hintTimer = setTimeout(() => { hint.style.opacity = '0'; }, 2000);
  resize();

  return release;
}

/* ═══ 6. Keyboard ══════════════════════════════════════════ */
function keyboardMode() {
  const wrap = h('div');
  const field = quietField('input', { type: 'text', class: 'field', style: 'min-height:0', placeholder: 'Type prediction…' });
  field.addEventListener('input', () => ctx.setValues([field.value]));
  wrap.append(
    h('p', { class: 'hint' }, 'Type discreetly. A paired Bluetooth keyboard works the same way.'),
    field
  );
  return {
    title: 'Keyboard Mode',
    body: wrap,
    onAction: () => { ctx.setValues([field.value]); printCurrent(); },
    onClear: () => { field.value = ''; ctx.setValues([]); }
  };
}

/* ═══ 7. Swami ═════════════════════════════════════════════ */
function swamiMode() {
  const wrap = h('div');
  const out = h('div', { class: 'mono', style: 'font-size:30px;letter-spacing:.22em;text-align:center;color:var(--gold);min-height:44px;margin-top:8px' });
  const grid = h('div', { class: 'swami-pad' });
  const KEYS = ['1','2','3','4','5','6','7','8','9','A','0','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z',' ','⌫','✓'];
  for (const k of KEYS) {
    grid.append(h('button', {
      class: 'swami-key' + (k.length > 1 ? ' wide' : ''),
      onclick: () => {
        if (k === '⌫') out.textContent = out.textContent.slice(0, -1);
        else if (k === '✓') { ctx.setValues([out.textContent.trim()]); printCurrent(); return; }
        else out.textContent += k;
        ctx.setValues([out.textContent.trim()]);
      }
    }, k));
  }
  wrap.append(h('p', { class: 'hint' }, 'The digital nail writer — enter secretly, then confirm.'), out, grid);
  return {
    title: 'Swami Mode',
    body: wrap,
    onAction: () => { ctx.setValues([out.textContent.trim()]); printCurrent(); },
    onClear: () => { out.textContent = ''; ctx.setValues([]); }
  };
}

/* ═══ 8. API ═══════════════════════════════════════════════ */
function apiMode() {
  const wrap = h('div');
  const s = ctx.settings?.() || {};
  const savedEndpoint = () => s.apiEndpoint || '';
  const deepLink = location.origin + location.pathname + '?screen=mode&mode=api&value=YOUR_VALUE';

  let closed = false;
  let timer = 0;

  const lastVal = h('div', { class: 'val' }, '—');
  const log = h('div', {
    class: 'mono',
    style: 'font-size:13px;color:var(--fg-2);background:var(--bg-1);border:1px solid var(--hairline);border-radius:12px;padding:12px;min-height:120px;white-space:pre-wrap;word-break:break-word'
  }, 'Waiting for input…');

  function pickValue(data, depth = 0) {
    if (data == null || depth > 4) return '';
    if (typeof data === 'string') return data;
    if (typeof data === 'number' || typeof data === 'boolean') return String(data);
    if (Array.isArray(data)) return data.map((item) => pickValue(item, depth + 1)).filter(Boolean).join('\n');
    for (const k of ['value', 'prediction', 'text', 'peek', 'message', 'result']) {
      if (data[k] != null && data[k] !== '') return pickValue(data[k], depth + 1);
    }
    return '';
  }

  function receive(value, source) {
    if (closed) return;
    const text = String(value ?? '').trim();
    if (!text) return;
    lastVal.textContent = text;
    log.textContent = `Received via ${source} at ${new Date().toLocaleTimeString()}\n${text}`;
    ctx.setValues([text]);
  }

  const input = quietField('input', {
    type: 'url',
    class: 'field',
    style: 'min-height:0;padding:10px;font-size:13px',
    placeholder: 'https://example.com/api',
    value: savedEndpoint()
  });

  async function fetchNow(manual = false) {
    const url = savedEndpoint();
    if (!url) {
      if (manual) ctx.toast('Set an API endpoint first');
      return;
    }
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { Accept: 'application/json, text/plain' }
      });
      const body = await res.text();
      let v = '';
      try { v = pickValue(JSON.parse(body)); } catch (_) { v = body.trim(); }
      if (closed) return;
      if (!res.ok) {
        log.textContent = `Endpoint returned ${res.status} ${res.statusText}\n${body.slice(0, 400)}`;
        if (manual) ctx.toast(`Endpoint error ${res.status}`);
        return;
      }
      if (v) receive(v, 'API');
      else if (manual) log.textContent = `Checked ${new URL(url, location.href).pathname} — no value yet`;
    } catch (err) {
      if (closed) return;
      log.textContent = `Fetch failed: ${err.message}\n\n` +
        'The endpoint must allow cross-origin requests (CORS). For local tests, ' +
        `use ${location.origin}/api?value=HELLO.`;
      if (manual) ctx.toast('Fetch failed');
    }
  }

  function schedule() {
    clearInterval(timer);
    timer = 0;
    if (s.apiAutoPoll !== false && savedEndpoint()) {
      const secs = Math.max(2, Number(s.apiPollSeconds) || 5);
      timer = setInterval(() => fetchNow(false), secs * 1000);
    }
  }

  const endpointVal = h('div', { class: 'val mono', style: 'font-size:12px;word-break:break-all' },
    savedEndpoint() || 'Not set — paste a URL below');

  function saveEndpoint() {
    s.apiEndpoint = input.value.trim();
    ctx.saveSettings?.();
    endpointVal.textContent = s.apiEndpoint || 'Not set — paste a URL below';
    schedule();
    ctx.toast(s.apiEndpoint ? 'API endpoint saved' : 'API endpoint cleared');
    if (s.apiEndpoint) fetchNow(false);
  }

  const urlRow = h('div', { class: 'set-card mt' },
    h('div', { class: 'set-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, 'API endpoint'),
        endpointVal),
      h('button', { class: 'pill-btn', onclick: saveEndpoint }, 'Save')
    ),
    h('div', { class: 'set-row' }, h('div', { class: 'grow' }, input)),
    h('div', { class: 'set-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, 'Auto-fetch'),
        h('div', { class: 'val' }, `Poll every ${Math.max(2, Number(s.apiPollSeconds) || 5)}s while open`)),
      toggle(s.apiAutoPoll !== false, (v) => {
        s.apiAutoPoll = v;
        ctx.saveSettings?.();
        schedule();
        if (v) fetchNow(false);
      })
    ),
    h('div', { class: 'set-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, 'Last received'),
        lastVal)
    )
  );

  const actions = h('div', { class: 'toolbar' },
    h('button', { class: 'tool', onclick: () => fetchNow(true) }, 'Fetch now'),
    h('button', { class: 'tool', onclick: () => copy(deepLink) }, 'Copy deep link')
  );

  wrap.append(
    h('p', { class: 'hint' },
      'Receive information from a compatible app or the URL scheme. The endpoint is ' +
      'polled in the background while this screen is open.'),
    urlRow,
    actions,
    h('p', { class: 'hint mono', style: 'word-break:break-all' }, deepLink),
    h('div', { class: 'mt' }, log)
  );

  // URL-scheme equivalent for the web: a deep link with ?value=...
  const params = new URLSearchParams(location.search);
  const incoming = ['value', 'prediction', 'text', 'peek']
    .map(k => params.get(k))
    .find(v => v != null && v !== '');
  if (incoming) receive(incoming, 'URL scheme');

  // Companion apps / iframes can also push a value directly. Only messages
  // from this origin (or a null origin, as used by native bridges) are trusted.
  const onMessage = (e) => {
    if (e.origin && e.origin !== window.location.origin) return;
    const v = pickValue(e.data);
    if (v) receive(v, 'postMessage');
  };
  window.addEventListener('message', onMessage);

  schedule();
  if (savedEndpoint()) setTimeout(() => fetchNow(false), 150);

  return {
    title: 'API Mode',
    body: wrap,
    onAction: () => printCurrent(),
    onClear: () => {
      lastVal.textContent = '—';
      log.textContent = 'Waiting for input…';
      ctx.setValues([]);
    },
    cleanup: () => {
      closed = true;
      clearInterval(timer);
      window.removeEventListener('message', onMessage);
    }
  };
}

/* ═══ 9. Voice ═════════════════════════════════════════════ */
function voiceMode() {
  const wrap = h('div');
  const btn = h('button', { class: 'tool', style: 'font-size:15px;padding:12px 18px' }, '🎙  Start listening');
  const out = h('div', { class: 'mono mt', style: 'font-size:17px;color:var(--gold);min-height:30px' });
  let rec = null;
  let listening = false;

  const setListening = (value) => {
    listening = value;
    btn.textContent = value ? '🎙  Listening…' : '🎙  Start listening';
  };

  if (!hasSpeech()) {
    wrap.append(h('p', { class: 'warn' }, UNSUPPORTED_MESSAGE));
  } else {
    btn.addEventListener('click', async () => {
      if (listening) {
        await rec?.stop();
        return;
      }
      out.textContent = '';
      if (rec) {
        try { await rec.destroy(); } catch (_) {}
      }
      rec = createRecognizer({
        language: 'en-US',
        onResult: (text) => {
          out.textContent = text;
          ctx.setValues([text]);
        },
        onEnd: () => setListening(false),
        onError: (message) => {
          out.textContent = message || 'Voice input unavailable.';
          setListening(false);
        }
      });
      setListening(true);
      try {
        await rec.start();
      } catch (err) {
        out.textContent = err?.message || 'Voice input unavailable.';
        setListening(false);
        try { await rec?.destroy(); } catch (_) {}
      }
    });
  }

  wrap.append(h('p', { class: 'hint' }, 'Control printing using voice input.'), btn, out);
  return {
    title: 'Voice Mode',
    body: wrap,
    onAction: () => { if (out.textContent) { ctx.setValues([out.textContent]); printCurrent(); } },
    onClear: () => { out.textContent = ''; ctx.setValues([]); },
    cleanup: () => { rec?.destroy(); }
  };
}

/* ═══ 10. Eyes ═════════════════════════════════════════════ */
function eyesMode() {
  const wrap = h('div');
  const status = h('p', { class: 'hint' }, 'Point the camera at printed or handwritten text to recognise it.');
  const video = h('video', { class: 'draw-pad', autoplay: '', playsinline: '', muted: '' });
  video.style.objectFit = 'cover';
  const out = h('div', { class: 'mono mt', style: 'font-size:16px;color:var(--gold);min-height:44px;white-space:pre-wrap' });
  const start = h('button', { class: 'tool' }, '▶  Start camera');
  let stream = null, raf = 0;

  const hasOCR = 'TextDetector' in window || window.Capacitor?.Plugins?.TextRecognition;
  if (!hasOCR) {
    wrap.append(h('p', { class: 'warn' }, 'This browser has no built-in text detector. Live OCR is unavailable here; use Draw or Notes mode.'));
  }

  start.addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) { status.textContent = 'Camera access is not available.'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      await video.play();
      start.textContent = '■  Stop camera';
      if (hasOCR) loop();
    } catch (err) {
      status.textContent = `Camera error: ${err.message}`;
    }
  });

  async function loop() {
    if (!stream) return;
    try {
      const { detectText } = await import('./ocr.js');
      const t = await detectText(video);
      if (t) {
        out.textContent = t;
        ctx.setValues([t]);
      }
    } catch (_) {}
    raf = requestAnimationFrame(loop);
  }

  wrap.append(status, h('div', { class: 'mt' }, video), h('div', { class: 'toolbar' }, start), out);
  return {
    title: 'Eyes Mode',
    body: wrap,
    onAction: () => { if (out.textContent) { ctx.setValues([out.textContent]); printCurrent(); } },
    onClear: () => { out.textContent = ''; ctx.setValues([]); },
    cleanup: () => { cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); }
  };
}

/* ═══ 11. Magic Square ═════════════════════════════════════ */
function magicMode() {
  const wrap = h('div');
  const field = quietField('input', {
    type: 'text',
    class: 'field reveal-input',
    inputmode: 'numeric',
    placeholder: `Magic total (${MAGIC_MIN} or more)`
  });
  const note = h('p', { class: 'hint' },
    'Every row, column and diagonal will sum to your number.');
  const preview = h('div', { class: 'reveal-preview' });
  let orientation = Math.floor(Math.random() * 8);
  let timer = 0;

  const paint = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const n = parseInt(field.value.replace(/[^0-9]/g, ''), 10);
      preview.replaceChildren();
      if (!Number.isFinite(n) || n < MAGIC_MIN) {
        note.textContent = `Enter a total of ${MAGIC_MIN} or more.`;
        return;
      }
      preview.append(renderMagicSquare(ctx.tpl(), n,
        { ...ctx.renderOpts(), handwriting: true, orientation }));
      note.textContent =
        `Magic constant ${n} · every row, column and diagonal adds up.`;
    }, 120);
  };
  field.addEventListener('input', paint);

  const shuffle = h('button', {
    class: 'tool', type: 'button',
    onclick: () => {
      orientation = Math.floor(Math.random() * 8);
      paint();
    }
  }, 'Shuffle');

  // Prints the magic square for a total.  Shared by the Print button and
  // by the black screen, which reads the number off the screen.
  const printMagic = (value) => {
    const n = parseInt(String(value ?? '').replace(/[^0-9]/g, ''), 10);
    if (!Number.isFinite(n) || n < MAGIC_MIN) {
      ctx.toast(`Enter a total of ${MAGIC_MIN} or more`);
      return false;
    }
    const opts = printOpts({ handwriting: true, orientation });
    printReveal(renderMagicSquare(ctx.tpl(), n, opts),
      `reveal:magic:${n}:${orientation}:${JSON.stringify(opts.hand)}`);
    return true;
  };

  wrap.append(
    h('p', { class: 'hint' },
      'Enter a total and print a handwritten magic square.'),
    field,
    h('div', { class: 'toolbar' }, shuffle),
    note,
    preview
  );

  return attachSwipeToggle({
    title: 'Magic Square',
    body: wrap,
    onAction: () => printMagic(field.value),
    // Clearing wipes the total, so the black screen starts empty.
    onClear: () => {
      field.value = '';
      field.dispatchEvent(new Event('input'));
      preview.replaceChildren();
      note.textContent = `Enter a total of ${MAGIC_MIN} or more.`;
    }
  }, 'magic',
    () => field.value,
    (text) => {
      field.value = text;
      field.dispatchEvent(new Event('input'));
    },
    // The black screen reads the number and prints the magic square for it.
    (text) => printMagic(text),
    'The screen turns black, like a phone that is switched off. Write the magic total ' +
    `(${MAGIC_MIN} or more) with your finger; the magic square is printed a few seconds ` +
    'after the last digit. Three fingers tap leaves the black screen, two undo.',
    '0123456789'
  );
}

/* ═══ 12. Clock ════════════════════════════════════════════ */
function clockMode() {
  const wrap = h('div');
  const field = quietField('input', {
    type: 'text',
    class: 'field reveal-input',
    inputmode: 'numeric',
    placeholder: 'Time (9:30 or 2130)'
  });
  const note = h('p', { class: 'hint' },
    'Enter a time and print a hand-sketched analog clock.');
  const preview = h('div', { class: 'reveal-preview' });
  let timer = 0;

  const paint = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const t = parseTime(field.value);
      preview.replaceChildren();
      if (!t) {
        note.textContent = 'Enter a time such as 9:30 or 2130.';
        return;
      }
      preview.append(renderClock(ctx.tpl(), t.hour, t.minute,
        { ...ctx.renderOpts(), handwriting: true }));
      note.textContent = `Clock set to ${formatTime(t.hour, t.minute)}.`;
    }, 120);
  };
  field.addEventListener('input', paint);

  const now = h('button', {
    class: 'tool', type: 'button',
    onclick: () => {
      const d = new Date();
      field.value = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
      paint();
    }
  }, 'Use current time');

  // Prints the analog clock for a time.  Shared by the Print button and
  // by the black screen, which reads the time off the screen.
  const printClock = (value) => {
    const t = parseTime(value);
    if (!t) {
      ctx.toast('Enter a time such as 9:30 or 2130');
      return false;
    }
    const opts = printOpts({ handwriting: true });
    printReveal(renderClock(ctx.tpl(), t.hour, t.minute, opts),
      `reveal:clock:${t.hour}:${t.minute}:${JSON.stringify(opts.hand)}`);
    return true;
  };

  wrap.append(
    h('p', { class: 'hint' },
      'Enter a time and print a hand-sketched analog clock.'),
    field,
    h('div', { class: 'toolbar' }, now),
    note,
    preview
  );

  return attachSwipeToggle({
    title: 'Clock',
    body: wrap,
    onAction: () => printClock(field.value),
    // Clearing wipes the time, so the black screen starts empty.
    onClear: () => {
      field.value = '';
      field.dispatchEvent(new Event('input'));
      preview.replaceChildren();
      note.textContent = 'Enter a time such as 9:30 or 2130.';
    }
  }, 'clock',
    () => field.value,
    (text) => {
      field.value = text;
      field.dispatchEvent(new Event('input'));
    },
    // The black screen reads the time and prints the clock for it.
    (text) => printClock(text),
    'The screen turns black, like a phone that is switched off. Write the time ' +
    '(9:30, or 2130 for 21:30) with your finger; the clock is printed a few seconds ' +
    'after the last digit. Three fingers tap leaves the black screen, two undo.',
    '0123456789'
  );
}

/* ── Shared printing ─────────────────────────────────────── */

/**
 * Crops the blank paper above and below a drawing.  Width is preserved so
 * the drawing keeps its scale; only the motor-turning blank tail is removed.
 */
export function trimVerticalWhitespace(canvas, pad = 24) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  let top = -1, bottom = -1;
  for (let y = 0; y < height && top < 0; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) { top = y; break; }
    }
  }
  if (top < 0) return canvas;
  for (let y = height - 1; y >= top && bottom < 0; y--) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) { bottom = y; break; }
    }
  }
  const margin = Math.round(pad * (width / 576));
  const y0 = Math.max(0, top - margin);
  const y1 = Math.min(height, bottom + margin + 1);
  if (y1 - y0 >= height - 2) return canvas;

  const out = document.createElement('canvas');
  out.width = width;
  out.height = y1 - y0;
  out.getContext('2d').drawImage(canvas, 0, y0, width, y1 - y0, 0, 0, width, y1 - y0);
  return out;
}

function printReveal(canvas, key = '') {
  if (!printer.connected) { ctx.toast('Printer not connected'); return; }
  printer.printCanvas(trimVerticalWhitespace(canvas), { key });
  ctx.toast('Sent to printer');
}

/**
 * Print-only render options.  Previews stay at 2× for responsiveness; the
 * actual page is rendered at 3× and box-filtered down to the 304 dpi head.
 */
function printOpts(extra = {}) {
  return { ...ctx.renderOpts(), scale: 3, ...extra };
}

/** Stable identity for a rendered page, used to drop duplicate triggers. */
function printKey(tpl, values, opts = ctx.renderOpts()) {
  return [
    'tpl', tpl?.id || '', values.join('\u0001'),
    opts.font || '', opts.handwriting ? 1 : 0, opts.inkColor || '',
    JSON.stringify(opts.hand || {})
  ].join('|');
}

function printCurrent() {
  const tpl = ctx.tpl();
  const values = ctx.values();
  const opts = printOpts();
  const canvas = renderTemplate(tpl, values, opts);
  printCanvasEl(canvas, printKey(tpl, values, opts));
}

function printCanvasEl(canvas, key = '', meta = {}) {
  if (!printer.connected) { ctx.toast('Printer not connected'); return; }
  printer.printCanvas(canvas, { key, ...meta });
  ctx.toast('Sent to printer');
}

function printCanvasFrom(wrap, meta = {}) {
  const canvas = wrap.querySelector('canvas');
  if (canvas) printCanvasEl(canvas, '', meta);
}

/* ── Toggle component ────────────────────────────────────── */
export function toggle(value, onChange) {
  const el = h('button', { class: 'sw', role: 'switch', 'aria-checked': value ? 'true' : 'false' });
  el.addEventListener('click', () => {
    const next = el.getAttribute('aria-checked') !== 'true';
    el.setAttribute('aria-checked', next ? 'true' : 'false');
    onChange?.(next);
  });
  return el;
}

function copy(text) {
  navigator.clipboard?.writeText(text).then(
    () => ctx.toast('Copied'),
    () => ctx.toast('Copy failed')
  );
}

/* ── Factory map ─────────────────────────────────────────── */
export const MODE_FACTORIES = {
  image: imageMode,
  observing: observingMode,
  notes: notesMode,
  draw: drawMode,
  keyboard: keyboardMode,
  swami: swamiMode,
  api: apiMode,
  voice: voiceMode,
  eyes: eyesMode,
  magic: magicMode,
  clock: clockMode
};

export function buildMode(id) {
  const f = MODE_FACTORIES[id];
  return f ? f() : { title: 'Mode', body: h('div'), onAction: null };
}
