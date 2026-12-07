/* ═══════════════════════════════════════════════════════════
   DIGITAL INK RECOGNITION

   On the Android build this bridges to ML Kit's DigitalInkRecognizer —
   the same engine the reference app uses for its DIGITAL INK screen.  ML Kit
   recognises real handwriting (mixed stroke orders, letters joined in one
   motion, digits) far more reliably than the local template matcher.

   The web / iOS build has no ML Kit runtime, so every call falls back to the
   bundled `gesture-recognizer.js` matcher.  A missing model download, a
   bridge error or an empty result also falls back, so the black screen keeps
   working offline.

   Public API
     hasNativeDigitalInk()          → boolean
     prepareDigitalInk()            → Promise<boolean>
     recognizeInk(strokes, opts)    → Promise<result|null>
   ═══════════════════════════════════════════════════════════ */

import {
  detectSpecialGesture, recognizeGesture
} from './gesture-recognizer.js';

function plugin() {
  try {
    return (typeof window !== 'undefined' && window.Capacitor?.Plugins?.DigitalInk) || null;
  } catch (_) {
    return null;
  }
}

let lastSource = 'none';
let lastError = '';

/** Diagnostics for the Settings screen and logcat-style debugging. */
export function digitalInkState() {
  return { source: lastSource, error: lastError };
}

/** True when the ML Kit bridge is registered (Android native build). */
export function hasNativeDigitalInk() {
  return typeof plugin()?.recognize === 'function';
}

/** Loads/downloads the model ahead of the first character. */
export async function prepareDigitalInk() {
  const p = plugin();
  if (!p?.prepare) return false;
  try {
    const res = await p.prepare();
    if (res?.ready === false) {
      lastError = 'model not ready';
      return false;
    }
    return true;
  } catch (err) {
    lastError = String(err?.message || err || 'model unavailable');
    return false;
  }
}

/**
 * Converts [x, y] / [x, y, t] strokes to the plugin's point objects.
 * ML Kit needs timestamps; when the caller did not record one we synthesise
 * a steady, monotonic clock so the model still has a usable velocity signal.
 */
function toNativeStrokes(strokes) {
  const out = [];
  let clock = 0;
  for (const stroke of strokes || []) {
    const points = [];
    for (const p of stroke || []) {
      if (!Array.isArray(p) || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1])) continue;
      let t;
      if (Number.isFinite(+p[2])) {
        t = Math.round(+p[2]);
        clock = Math.max(clock, t);
      } else {
        // A steady synthetic clock: ML Kit wants monotonic timestamps, and
        // 12 ms per sample is a plausible pen speed.
        clock += 12;
        t = clock;
      }
      // Arrays, not objects: the Android bridge reads each point with
      // JSONArray.getJSONArray(i).
      points.push([+p[0], +p[1], t]);
    }
    if (points.length) out.push(points);
  }
  return out;
}

/**
 * Picks the first candidate whose characters are all allowed.
 *
 * ML Kit recognises whole words, and the reference app relies on that
 * language context: "HELLO" is far more reliable than H, E, L, L, O read in
 * isolation.  The candidate is therefore kept whole, not cut to one letter;
 * characters outside the mode's alphabet (e.g. the digits-only clock) are
 * removed.
 */
function pickText(candidates, alphabet) {
  const allowed = alphabet ? new Set(String(alphabet).toUpperCase().split('')) : null;
  for (const candidate of candidates || []) {
    let text = String(candidate?.text ?? '').trim().toUpperCase();
    if (!text) continue;
    if (allowed) text = [...text].filter(ch => allowed.has(ch)).join('');
    // If an alphabet is set, a candidate with no allowed characters is not
    // useful — let a lower-ranked candidate answer instead.
    if (!text) continue;
    return text;
  }
  return '';
}

/**
 * Recognises the strokes drawn since the last pause.
 *
 * @param {Array<Array<[number,number,number]>>} strokes
 * @param {{alphabet?:string,minSwipe?:number,preContext?:string,
 *   writingWidth?:number,writingHeight?:number}} [opts]
 * @returns {Promise<{char:string,text:string,confidence:number,source:string,
 *   runnerUp?:string|null}|null>}
 */
export async function recognizeInk(strokes, opts = {}) {
  // Long horizontal swipes are reserved for space / backspace before any
  // classifier sees them; ML Kit would otherwise read them as a dash or "1".
  const special = detectSpecialGesture(strokes, opts);
  if (special) {
    return {
      char: special, text: special, score: 0, confidence: 1,
      runnerUp: null, source: 'swipe'
    };
  }

  const p = plugin();
  if (p?.recognize) {
    try {
      const native = toNativeStrokes(strokes);
      if (native.length) {
        const payload = { strokes: native };
        // Pre-context (the text already written) is ML Kit's biggest
        // accuracy lever: it resolves u/n, l/1 and word breaks.
        if (opts.preContext) payload.preContext = String(opts.preContext).slice(-20);
        if (opts.writingWidth > 0) payload.writingWidth = opts.writingWidth;
        if (opts.writingHeight > 0) payload.writingHeight = opts.writingHeight;
        const res = await p.recognize(payload);
        const text = pickText(res?.candidates, opts.alphabet);
        if (text) {
          lastSource = 'mlkit';
          lastError = '';
          return {
            char: text,
            text,
            score: 0,
            confidence: 0.92,
            runnerUp: res?.candidates?.[1]?.text ?? null,
            source: 'mlkit'
          };
        }
        lastError = 'no candidate matched the alphabet';
      }
    } catch (err) {
      // A failed model/download must not swallow the character: use the
      // bundled matcher below.  Keep the reason for the Settings/debug view.
      lastError = String(err?.message || err || 'recognition failed');
      try { console.warn('[digital ink] ML Kit failed:', lastError); } catch (_) {}
    }
  }

  const fallback = recognizeGesture(strokes, opts);
  if (!fallback?.char) return null;
  lastSource = 'gesture';
  return { ...fallback, text: fallback.char, source: 'gesture' };
}
