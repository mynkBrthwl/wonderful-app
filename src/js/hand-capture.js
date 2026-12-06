/* ═══════════════════════════════════════════════════════════
   HANDWRITING RECORDER

   Mounts the "teach Wonderfool your handwriting" flow into a
   container element.

     mountHandCapture(root, { existing, onDone, onCancel })

   The user writes each character inside a box with the standard
   guide lines (ascender / cap / x-height / baseline / descender).
   Strokes are captured with pen pressure and normalised to glyph
   units, then appended as a variant of that character.

   Any character that is skipped keeps working: the renderer
   falls back to the built-in Wonderfool Hand for that glyph.
   ═══════════════════════════════════════════════════════════ */

import {
  CHAR_SETS, SPACE_ADV, newHandId, saveHand, setActiveHandId,
  BUILTIN_CHARS, drawHandText, measureHand, smoothStroke
} from './handwriting.js';

/* ── Capture box geometry (canvas px) ────────────────────── */
const BOX_W = 360;
const BOX_H = 300;
const XH = 80;                  // px per x-height unit (glyph unit = XH px)
const BASE = 220;               // baseline
const ASC = BASE - XH * 1.5;    // 100  ascender line
const CAP = BASE - XH * 1.4;    // 108  cap-height line
const XHL = BASE - XH;          // 140  x-height line
const DESC = BASE + XH * 0.5;   // 260  descender line

const INK = '#111111';

const h = (tag, attrs = {}, ...children) => {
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

/**
 * Attributes that keep iOS quiet.
 *
 * While the predictive/autocorrect bar is up, iOS plays a tick on every
 * keystroke.  That is very audible when the app is used in the dark, so
 * every text field opts out of the bar and the system sounds.
 */
const QUIET_FIELD = {
  autocomplete: 'off',
  autocorrect: 'off',
  autocapitalize: 'none',
  spellcheck: 'false'
};

/** Creates a text field that does not trigger the iOS keyboard sounds. */
const quietField = (tag, attrs = {}) =>
  h(tag, { ...QUIET_FIELD, ...attrs });

const groupOf = (ch) =>
  /[a-z]/.test(ch) ? 'Lowercase'
  : /[A-Z]/.test(ch) ? 'Uppercase'
  : /[0-9]/.test(ch) ? 'Numbers'
  : 'Symbols';

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ═══ Recorder ═══════════════════════════════════════════════ */

export function mountHandCapture(root, { existing = null, onDone, onCancel, start = false, setName = 'standard' } = {}) {
  root.replaceChildren();

  const state = {
    name: existing?.name || 'My handwriting',
    setKey: setName,
    chars: cloneChars(existing?.chars || {}),
    order: [],
    index: 0,
    started: false,
    finished: false
  };

  function cloneChars(chars) {
    const out = {};
    for (const [ch, v] of Object.entries(chars)) {
      out[ch] = Array.isArray(v) ? v.map(x => ({ adv: x.adv, strokes: x.strokes.map(s => s.map(q => [...q])) })) : v;
    }
    return out;
  }

  /* ── Intro ─────────────────────────────────────────────── */
  function renderIntro() {
    const nameInput = quietField('input', { type: 'text', class: 'hand-name', value: state.name, placeholder: 'Name your handwriting' });

    const countOf = (key) => new Set(CHAR_SETS[key].split('')).size;
    const setOptions = [
      ['quick', 'Quick', `a–z, 0–9 and basic punctuation · ${countOf('quick')} glyphs`],
      ['standard', 'Standard', `adds capitals and symbols · ${countOf('standard')} glyphs`],
      ['full', 'Everything', `every glyph the printer supports · ${countOf('full')} glyphs`]
    ].map(([key, label, sub]) =>
      h('button', {
        class: 'hand-set' + (state.setKey === key ? ' on' : ''),
        onclick: (e) => {
          state.setKey = key;
          for (const b of root.querySelectorAll('.hand-set')) b.classList.remove('on');
          e.currentTarget.classList.add('on');
        }
      },
        h('div', { class: 'name' }, label),
        h('div', { class: 'sub' }, sub))
    );

    root.append(h('div', { class: 'hand-intro' },
      h('div', { class: 'hand-intro-mark' }, '✍'),
      h('h2', {}, existing ? 'Add more of your hand' : 'Teach Wonderfool your handwriting'),
      h('p', { class: 'hand-lead' },
        'Write each character in the box. Wonderfool keeps your actual strokes and prints ' +
        'every prediction in your own hand — with a new variation each time.'),
      h('div', { class: 'hand-field' },
        h('label', {}, 'Name'),
        nameInput),
      existing ? null : h('div', { class: 'hand-field' },
        h('label', {}, 'Character set'),
        h('div', { class: 'hand-sets' }, setOptions)),
      h('p', { class: 'hint' },
        existing
          ? 'Recorded glyphs are added as extra variants. Skipping a glyph leaves the existing version.'
          : 'You can stop at any time. Any glyph you skip is written with the built-in Wonderfool Hand.'),
      h('div', { class: 'toolbar' },
        h('button', {
          class: 'pill-btn accent',
          style: 'flex:1;min-height:46px',
          onclick: () => {
            state.name = nameInput.value.trim() || 'My handwriting';
            beginRecording();
          }
        }, existing ? 'Continue recording' : 'Start writing'),
        h('button', { class: 'pill-btn', onclick: onCancel }, 'Cancel'))
    ));
  }

  function beginRecording() {
    state.order = [...new Set(CHAR_SETS[state.setKey].split(''))];
    state.index = 0;
    state.started = true;
    renderRecord();
  }

  /* ── Record ────────────────────────────────────────────── */
  function renderRecord() {
    root.replaceChildren();

    const char = state.order[state.index] || '';
    const group = groupOf(char);
    const groupChars = state.order.filter(c => groupOf(c) === group);
    const groupIndex = groupChars.indexOf(char);

    const progress = h('div', { class: 'hand-progress-bar' },
      h('i', { style: `width:${(state.index / Math.max(1, state.order.length)) * 100}%` }));

    const canvas = h('canvas', { class: 'hand-canvas', width: BOX_W, height: BOX_H });
    const ctx = canvas.getContext('2d');

    const strokes = [];
    let live = null;
    let lastT = 0, lastX = 0, lastY = 0;

    /* ── drawing ── */
    function paint() {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, BOX_W, BOX_H);

      // guide lines
      ctx.save();
      ctx.lineWidth = 1;
      const guide = (y, color, dash) => {
        ctx.strokeStyle = color;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(18, y);
        ctx.lineTo(BOX_W - 18, y);
        ctx.stroke();
      };
      guide(ASC, '#c9d8e8', [4, 5]);
      guide(CAP, '#d5e2ef', [2, 6]);
      guide(XHL, '#c9d8e8', [4, 5]);
      guide(BASE, '#9fb3c8', []);
      guide(DESC, '#dde6ef', [2, 6]);
      ctx.setLineDash([]);

      ctx.fillStyle = '#b6c6d6';
      ctx.font = '9px -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('ascender', 20, ASC - 4);
      ctx.textAlign = 'right';
      ctx.fillText('cap', BOX_W - 20, CAP + 10);
      ctx.textAlign = 'left';
      ctx.fillText('x-height', 20, XHL - 4);
      ctx.fillText('baseline', 20, BASE + 12);
      ctx.fillText('descender', 20, DESC + 11);
      ctx.restore();

      // recorded strokes
      for (const s of strokes) inkStroke(s);
      if (live) inkStroke(live);
    }

    function inkStroke(pts) {
      if (!pts.length) return;
      // Redraw the preview from a smoothed copy of the raw samples, using a
      // quadratic path through the midpoints.  Per-segment lineTo strokes
      // showed every capture tremor as a zigzag edge.
      const sm = pts.length > 2
        ? smoothStroke(pts.map(p => [p[0], p[1], p[2] ?? 0.5]), 2)
        : pts;
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.fillStyle = INK;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (sm.length === 1) {
        const press = sm[0][2] ?? 0.5;
        ctx.beginPath();
        ctx.arc(sm[0][0], sm[0][1], (0.9 + press * 2.6) / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
      let press = 0;
      for (const p of sm) press += p[2] ?? 0.5;
      press /= sm.length;
      ctx.lineWidth = 0.9 + press * 2.6;
      ctx.beginPath();
      ctx.moveTo(sm[0][0], sm[0][1]);
      if (sm.length === 2) {
        ctx.lineTo(sm[1][0], sm[1][1]);
      } else {
        for (let i = 1; i < sm.length - 1; i++) {
          const a = sm[i];
          const b = sm[i + 1];
          ctx.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        }
        const last = sm[sm.length - 1];
        ctx.lineTo(last[0], last[1]);
      }
      ctx.stroke();
      ctx.restore();
    }

    /* ── input ── */
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      return [
        (e.clientX - r.left) * (BOX_W / r.width),
        (e.clientY - r.top) * (BOX_H / r.height)
      ];
    };

    const pressureOf = (e, x, y, t) => {
      if (e.pressure > 0 && Math.abs(e.pressure - 0.5) > 0.01) return clamp(e.pressure, 0.15, 1);
      const dt = Math.max(4, t - lastT);
      const speed = Math.hypot(x - lastX, y - lastY) / dt; // px per ms
      return clamp(0.92 - speed * 0.35, 0.32, 0.95);
    };

    const onDown = (e) => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      try { canvas.setPointerCapture?.(e.pointerId); } catch (_) { /* synthetic / stale pointer */ }
      const [x, y] = pos(e);
      const t = performance.now();
      const p = pressureOf(e, x, y, t);
      live = [[x, y, p]];
      lastT = t; lastX = x; lastY = y;
      paint();
      updateActions();
    };

    const onMove = (e) => {
      if (!live) return;
      e.preventDefault();
      const coalesced = e.getCoalescedEvents?.();
      const events = (coalesced && coalesced.length) ? coalesced : [e];
      for (const ev of events) {
        const [x, y] = pos(ev);
        const t = performance.now();
        const last = live[live.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) < 1.1) continue;
        live.push([x, y, pressureOf(ev, x, y, t)]);
        lastT = t; lastX = x; lastY = y;
      }
      paint();
    };

    const onUp = (e) => {
      if (!live) return;
      e.preventDefault();
      if (live.length >= 2) strokes.push(live);
      else if (live.length === 1) strokes.push(live);
      live = null;
      paint();
      updateActions();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);

    /* ── actions ── */
    const actions = h('div', { class: 'toolbar hand-actions' });
    const nextBtn = h('button', { class: 'tool on', onclick: () => next() }, 'Next ›');
    const undoBtn = h('button', { class: 'tool', onclick: () => { strokes.pop(); paint(); updateActions(); } }, 'Undo');
    const clearBtn = h('button', { class: 'tool', onclick: () => { strokes.length = 0; paint(); updateActions(); } }, 'Clear');
    const skipBtn = h('button', { class: 'tool', onclick: () => next(true) }, 'Skip');
    const sectionBtn = h('button', { class: 'tool', onclick: skipSection }, 'Skip section');
    actions.append(undoBtn, clearBtn, sectionBtn, nextBtn);

    function updateActions() {
      undoBtn.disabled = !strokes.length;
      clearBtn.disabled = !strokes.length;
      undoBtn.style.opacity = strokes.length ? '' : '.35';
      clearBtn.style.opacity = strokes.length ? '' : '.35';
    }

    function next(skip = false) {
      if (live) { strokes.push(live); live = null; }
      if (!skip && strokes.length) {
        const variant = normalize(strokes);
        if (variant) {
          const arr = state.chars[char] || [];
          arr.push(variant);
          state.chars[char] = arr.slice(-3);      // keep up to 3 variants
        }
      }
      strokes.length = 0;
      state.index++;
      if (state.index >= state.order.length) renderDone();
      else renderRecord();
    }

    function skipSection() {
      const g = groupOf(char);
      let i = state.index;
      while (i < state.order.length && groupOf(state.order[i]) === g) i++;
      state.index = i;
      if (state.index >= state.order.length) renderDone();
      else renderRecord();
    }

    function normalize(src) {
      const all = src.flat();
      if (!all.length) return null;
      let minX = Infinity, maxX = -Infinity;
      for (const q of all) { if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0]; }
      // Decimate dense pointer streams, then smooth the kept samples before
      // saving.  Storing a clean stroke means a newly recorded glyph prints
      // as smoothly as the bundled hand even at low Smoothing settings.
      const MAX_POINTS = 90;
      const decimate = (stroke) => {
        if (stroke.length <= MAX_POINTS) return stroke;
        const step = stroke.length / MAX_POINTS;
        const kept = [];
        for (let i = 0; i < MAX_POINTS; i++) kept.push(stroke[Math.floor(i * step)]);
        kept.push(stroke[stroke.length - 1]);
        return kept;
      };
      const out = src.map(s => smoothStroke(decimate(s), 2).map(([x, y, p]) => [
        (x - minX) / XH,
        (y - BASE) / XH,
        p
      ]));
      const adv = Math.max(0.3, (maxX - minX) / XH + 0.13);
      return { adv, strokes: out };
    }

    /* ── layout ── */
    const have = (state.chars[char] || []).length;

    root.append(
      h('div', { class: 'hand-record' },
        h('div', { class: 'hand-record-head' },
          h('div', { class: 'hand-progress-text' },
            h('span', { class: 'hand-group' }, group),
            h('span', { class: 'hand-count' }, `${groupIndex + 1} / ${groupChars.length}`),
            h('span', { class: 'hand-overall' }, `${state.index + 1} of ${state.order.length}`)),
          progress),
        h('div', { class: 'hand-char-wrap' },
          h('div', { class: 'hand-char' }, char === ' ' ? '␣' : char),
          h('div', { class: 'hand-char-sub' },
            have ? `Already recorded · writing adds variant ${Math.min(3, have + 1)}/3` : 'Write it in the box below')),
        h('div', { class: 'hand-stage' }, canvas),
        h('div', { class: 'hand-tip' }, 'Guides: ascender, cap height, x-height, baseline, descender. Write naturally across the baseline.'),
        actions,
        h('div', { class: 'hand-foot' },
          h('button', { class: 'link-btn', onclick: renderDone }, 'Finish now'),
          h('button', { class: 'link-btn', onclick: onCancel }, 'Cancel')))
    );

    updateActions();
    paint();
  }

  /* ── Done ──────────────────────────────────────────────── */
  function renderDone() {
    root.replaceChildren();
    state.finished = true;

    const sample = h('canvas', { class: 'hand-sample', width: 576, height: 190 });
    const nameInput = quietField('input', { type: 'text', class: 'hand-name', value: state.name });
    const recorded = Object.keys(state.chars).filter(k => (state.chars[k] || []).length).length;

    const hand = {
      id: existing?.id || newHandId(),
      name: state.name,
      chars: state.chars,
      spaceAdv: existing?.spaceAdv ?? SPACE_ADV,
      createdAt: existing?.createdAt || Date.now()
    };

    // Preview with what has been recorded so far.
    requestAnimationFrame(() => paintSample(sample, hand));

    const errEl = h('p', {
      class: 'hint',
      style: 'display:none;color:#ff6b6b;text-align:center;margin:10px 0 0'
    });

    root.append(h('div', { class: 'hand-done' },
      h('div', { class: 'hand-intro-mark' }, '✓'),
      h('h2', {}, 'Your hand is ready'),
      h('p', { class: 'hand-lead' },
        `${recorded} glyph${recorded === 1 ? '' : 's'} recorded. ` +
        'This is how a prediction will print:'),
      h('div', { class: 'hand-sample-wrap' }, sample),
      h('div', { class: 'hand-field' },
        h('label', {}, 'Name'),
        nameInput),
      errEl,
      h('div', { class: 'toolbar' },
        h('button', {
          class: 'pill-btn accent',
          style: 'flex:1;min-height:46px',
          onclick: () => {
            if (!recorded) {
              errEl.textContent = 'Record at least one glyph first.';
              errEl.style.display = '';
              return;
            }
            hand.name = nameInput.value.trim() || 'My handwriting';
            try {
              saveHand(hand);
            } catch (err) {
              errEl.textContent = err.message;
              errEl.style.display = '';
              return;
            }
            setActiveHandId(hand.id);
            onDone?.(hand);
          }
        }, 'Save & use'),
        h('button', {
          class: 'pill-btn',
          onclick: () => {
            hand.name = nameInput.value.trim() || state.name;
            state.name = hand.name;
            state.index = 0;
            state.order = [...new Set(CHAR_SETS[state.setKey].split(''))];
            renderRecord();
          }
        }, 'Add variants')))
    );
  }

  function paintSample(canvas, hand) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const line1 = 'The quick brown fox';
    const line2 = 'jumps over 2 lazy dogs 0123';
    const maxW = canvas.width - 40;
    const o = { hand, jitter: 0.16, slant: 0.14, pen: 0.12, smooth: 3 };
    // Both sample lines must fit on one line each, so measure without
    // wrapping here (fitHandSize may allow a smaller size by wrapping).
    const oneLine = (t) => {
      let size = 30;
      while (size > 8 && measureHand(t, size, o).width > maxW) size -= 1;
      return size;
    };
    const size = Math.min(30, oneLine(line1), oneLine(line2));
    drawHandText(ctx, line1, canvas.width / 2, canvas.height * 0.42, {
      ...o, align: 'center', size
    });
    drawHandText(ctx, line2, canvas.width / 2, canvas.height * 0.42 + size * 1.9, {
      ...o, align: 'center', size
    });
  }

  if (start) beginRecording();
  else renderIntro();

  return {
    destroy() { root.replaceChildren(); },
    finish() { renderDone(); }
  };
}
