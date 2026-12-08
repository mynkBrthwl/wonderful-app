/* ═══════════════════════════════════════════════════════════
   Wonderfool — app controller.
   Navigation between Home, Templates, Settings, Mode and Printer,
   plus the shared print-preview pipeline.
   ═══════════════════════════════════════════════════════════ */

import { MODES, buildMode, setModeContext, toggle, h, icon, SWIPE_TOGGLE_MODES } from './modes.js';
import {
  loadTemplates, saveTemplates, upsertTemplate, removeTemplate,
  newTemplateId, renderTemplate, PAPER, GLYPH_TYPES, DEFAULT_FONTS
} from './templates.js';
import { printer, PRINT_WIDTH_CHOICES, DEFAULT_PRINT_WIDTH, isCompactHeadPrinter, COMPACT_PRINT_WIDTH, PRINT_SPEED_CHOICES } from './printer.js';
import {
  listHands, getHand, getActiveHandId, setActiveHandId, deleteHand,
  hasStoredHand, renameHand, exportHand, importHand, handCoverage,
  renderHandSample, ensureHandwritingFont, DEFAULT_HAND_ID
} from './handwriting.js';
import { mountHandCapture } from './hand-capture.js';
import { isSppAvailable, listBonded } from './spp-capacitor.js';

/* In the native build, install the Web Bluetooth polyfill BEFORE printer.js
   is used. The import is static so it is evaluated first, and the polyfill
   overrides navigator.bluetooth before any scan can happen. */
import { installBluetoothPolyfill, isNativeApp } from './ble-capacitor.js';

if (window.Capacitor) {
  installBluetoothPolyfill();
}

const $ = (sel) => document.querySelector(sel);

/**
 * Attributes that make an iOS text field silent.
 *
 * iOS shows a predictive / autocorrect bar for fields that do not opt out.
 * While that bar is active the system keyboard plays a soft tick on every
 * keystroke, which is very audible in a dark room.  Turning off
 * spellcheck, autocorrect, autocapitalize and autocomplete removes the
 * predictive bar entirely.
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

/** A labelled form control used by the template editor. */
function formBlock(label, control, hint) {
  return h('div', { class: 'form-block' },
    h('div', { class: 'form-label' }, label),
    control,
    hint ? h('div', { class: 'form-hint' }, hint) : null);
}

/* ── Settings persistence ────────────────────────────────── */

/* These keys must be initialised before `state` below: loadSettings()
   reads SETTINGS_KEY while the module is still evaluating.  Declaring
   them afterwards put the constant in its temporal dead zone, the read
   threw, and the catch silently returned defaults on every reload. */
const SETTINGS_KEY = 'wonderfulapp.settings.v1';
const BLUEFY_APP_URL = 'https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055';

const state = {
  screen: 'splash',
  templates: loadTemplates(),
  activeTemplateId: null,
  values: [],
  modeId: null,
  modeCleanup: null,
  settings: loadSettings()
};

/** iPhone/iPad detection, including iPadOS reporting itself as a Mac. */
function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** True only when the page can actually open the Web Bluetooth chooser. */
function hasWebBluetooth() {
  return typeof navigator.bluetooth?.requestDevice === 'function';
}

function copyPageLink() {
  const url = location.href;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).then(
      () => toast('Page link copied'),
      () => toast(url)
    );
    return;
  }
  const input = document.createElement('textarea');
  input.value = url;
  input.style.cssText = 'position:fixed;opacity:0';
  document.body.append(input);
  input.select();
  try { document.execCommand('copy'); toast('Page link copied'); }
  catch (_) { toast(url); }
  input.remove();
}

/**
 * Local development gets a working mock endpoint at /api (serve.js).
 * A deployed build starts with no endpoint so nothing is fetched from an
 * unknown server until the user configures one in Settings → API.
 */
function localApiEndpoint() {
  try {
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      return location.origin + '/api';
    }
  } catch (_) {}
  return '';
}

function loadSettings() {
  const defaults = {
    font: 'Helvetica',
    handwriting: true,
    handId: DEFAULT_HAND_ID,
    handChoiceExplicit: false,
    handNeatness: 65,
    handSlant: 8,
    handPen: 10,
    handWeight: 100,
    handSmooth: 3,
    handScale: 100,
    inkColor: '#111111',
    printWidthDots: DEFAULT_PRINT_WIDTH,
    protocol: 'escpos',
    jobFraming: 'auto',
    labelWidthMm: 58,
    density: 2,
    printShading: 'auto',
    printSpeedBytes: 40,
    cutPaper: false,
    opacity: 10,
    peakColor: '#C9A227',
    printerName: '',
    autoShutMin: 0,
    showLabels: false,
    apiEndpoint: localApiEndpoint(),
    apiAutoPoll: true,
    apiPollSeconds: 5,
    swipeAutoPrintSeconds: 7
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const merged = raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    // Older builds stored handId "builtin" because that was the only default.
    // Move those installs onto the bundled personal hand once, unless the
    // user has explicitly picked a hand since.
    if (merged.handId === 'builtin' && DEFAULT_HAND_ID !== 'builtin' &&
        merged.handChoiceExplicit !== true) {
      merged.handId = DEFAULT_HAND_ID;
    }
    // Older builds offered widths past the 2-inch head; bring them back.
    if (!PRINT_WIDTH_CHOICES.includes(Number(merged.printWidthDots))) {
      merged.printWidthDots = DEFAULT_PRINT_WIDTH;
    }
    if (!PRINT_SPEED_CHOICES.includes(Number(merged.printSpeedBytes))) {
      merged.printSpeedBytes = 40;
    }
    return merged;
  } catch (_) { return defaults; }
}

function persistSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (_) {}
}

// Flush settings when the app is backgrounded or closed (PWA / mobile).
window.addEventListener('pagehide', persistSettings);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistSettings();
});

/* ── Screens ─────────────────────────────────────────────── */

const screens = {
  home: $('#home'),
  templates: $('#templates'),
  settings: $('#settings'),
  mode: $('#mode'),
  printer: $('#printer'),
  hand: $('#hand')
};

function show(name) {
  for (const [k, el] of Object.entries(screens)) el.hidden = (k !== name);
  state.screen = name;
  window.scrollTo(0, 0);
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

/* ── Modal ───────────────────────────────────────────────── */

function modal({ title, body, confirmText = 'OK', cancelText = 'Cancel', onConfirm }) {
  const card = $('#modal-card');
  card.replaceChildren();
  if (title) card.append(h('h3', {}, title));
  if (body) card.append(body);
  const actions = h('div', { class: 'modal-actions' });
  if (cancelText) actions.append(h('button', { class: 'pill-btn', onclick: closeModal }, cancelText));
  if (confirmText) actions.append(h('button', {
    class: 'pill-btn accent',
    onclick: () => { const ok = onConfirm?.(); if (ok !== false) closeModal(); }
  }, confirmText));
  card.append(actions);
  $('#modal').hidden = false;
}
function closeModal() { $('#modal').hidden = true; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

/* ═══ Home ══════════════════════════════════════════════════ */

function buildHome() {
  const grid = $('#mode-grid');
  grid.replaceChildren();
  for (const m of MODES) {
    if (state.settings[`mode_${m.id}`] === false) continue;
    const cell = h('button', { class: 'mode-cell', 'data-mode': m.id, onclick: () => openMode(m.id) });
    cell.append(icon(m.icon), h('span', { class: 'label' }, m.label));
    grid.append(cell);
  }
}

/* ═══ Templates ═════════════════════════════════════════════ */

function buildTemplates() {
  const list = $('#tpl-list');
  list.replaceChildren();
  for (const t of state.templates) {
    const row = h('div', { class: 'tpl-row' + (t.enabled === false ? ' off' : '') });
    const badge = h('button', {
      class: 'tpl-badge' + (t.glyph === 'none' ? ' muted' : ''),
      title: `Glyph: ${t.glyph}`,
      onclick: (e) => { e.stopPropagation(); editTemplate(t); }
    }, 'i');

    const main = h('div', { class: 'tpl-main', onclick: () => editTemplate(t) },
      h('div', { class: 'tpl-name' }, t.name),
      h('div', { class: 'tpl-sub' }, `Icon: ${t.glyph} · Playlist Rank: ${t.playlistRank ?? 'Not Set'}`)
    );

    const sw = toggle(t.enabled !== false, (v) => {
      t.enabled = v;
      saveTemplates(state.templates);
      row.classList.toggle('off', !v);
    });

    row.append(main, badge, sw);
    list.append(row);
  }
}

/** Templates that are switched on are the only ones offered by modes. */
function isTemplateEnabled(t) { return t.enabled !== false; }
function enabledTemplates() { return state.templates.filter(isTemplateEnabled); }

/** Renders a template with sample values and shows it in a modal. */
function showPreview(t) {
  if (!t) { toast('No template selected'); return; }
  const s = state.settings;
  const sample = (t.fields || []).map((f, i) =>
    (t.glyph === 'number' || /number|date|room/i.test(f))
      ? String(10 + i * 7)
      : ['Prediction', 'Guest name', 'Title', 'Word'][i % 4]);
  const canvas = renderTemplate(t, sample, {
    font: s.font,
    handwriting: s.handwriting,
    inkColor: s.inkColor,
    showLabels: s.showLabels,
    texture: true,
    hand: {
      id: s.handId || getActiveHandId(),
      jitter: 0.16,
      slant: 8,
      pen: (s.handPen ?? 10) / 100,
      smooth: s.handSmooth ?? 3,
      scale: s.handScale / 100
    }
  });
  const paper = PAPER[t.paper] || PAPER.receipt;
  const pageH = Number(t.pageLength) > 0 ? Number(t.pageLength) : paper.h;
  const wrap = h('div', {},
    h('div', { class: 'canvas-wrap', style: 'background:#fff;border-radius:12px;overflow:hidden' }, canvas),
    h('p', { class: 'hint mt' },
      `${paper.label} · ${paper.w}×${pageH} dots · ${(t.fields || []).length} field(s)`));
  modal({ title: t.name, body: wrap, confirmText: null, cancelText: 'Close' });
}

function editTemplate(t) {
  const name = quietField('input', { type: 'text', value: t.name, placeholder: 'Template name' });
  const glyph = h('select', {});
  for (const g of GLYPH_TYPES) glyph.append(h('option', { value: g, selected: g === t.glyph }, g));
  const paper = h('select', {});
  for (const [k, v] of Object.entries(PAPER)) paper.append(h('option', { value: k, selected: k === t.paper }, `${v.label} (${v.w}×${v.h})`));
  const length = quietField('input', {
    type: 'number', min: '80', max: '4000', step: '10', inputmode: 'numeric',
    value: t.pageLength ?? '',
    placeholder: String((PAPER[t.paper] || PAPER.receipt).h)
  });
  paper.addEventListener('change', () => {
    length.placeholder = String((PAPER[paper.value] || PAPER.receipt).h);
  });
  const fields = quietField('textarea', { rows: '4', placeholder: 'One field per line' });
  fields.value = (t.fields || []).join('\n');
  const rank = quietField('input', { type: 'number', min: '1', step: '1', value: t.playlistRank ?? '', placeholder: 'Not set' });

  const body = h('div', {},
    formBlock('Name', name),
    formBlock('Glyph', glyph),
    formBlock('Paper', paper),
    formBlock('Page length (dots)', length,
      'Width stays fixed at 576 dots. Leave blank for the paper default.'),
    formBlock('Playlist rank', rank),
    formBlock('Fields (one per line)', fields),
    h('div', { class: 'toolbar' },
      h('button', { class: 'tool', onclick: () => { state.templates = removeTemplate(state.templates, t.id); buildTemplates(); closeModal(); toast('Template deleted'); } }, 'Delete'),
      h('button', { class: 'tool', onclick: () => { const nt = { ...t }; delete nt.id; modal({ title: 'New template', body: cloneForNew(t), confirmText: 'Create', onConfirm: () => { const name2 = $('#modal-card input')?.value?.trim(); if (!name2) return false; state.templates = upsertTemplate(state.templates, { ...nt, id: newTemplateId(), name: name2 }); buildTemplates(); toast('Template created'); } }); } }, 'Duplicate')
    )
  );

  modal({
    title: 'Edit template',
    body,
    confirmText: 'Save',
    onConfirm: () => {
      const n = name.value.trim();
      if (!n) { toast('Name required'); return false; }
      const pageLength = parseInt(length.value, 10);
      state.templates = upsertTemplate(state.templates, {
        ...t,
        name: n,
        glyph: glyph.value,
        paper: paper.value,
        pageLength: Number.isFinite(pageLength)
          ? Math.max(80, Math.min(4000, pageLength))
          : null,
        playlistRank: rank.value ? Math.max(1, parseInt(rank.value, 10)) : null,
        fields: fields.value.split('\n').map(s => s.trim()).filter(Boolean)
      });
      buildTemplates();
      toast('Template saved');
    }
  });
}

function cloneForNew(t) {
  return h('div', {}, quietField('input', { type: 'text', placeholder: 'Template name', value: `${t.name} copy` }));
}

$('#tpl-add').addEventListener('click', () => {
  const name = quietField('input', { type: 'text', placeholder: 'Template name' });
  const glyph = h('select', {});
  for (const g of GLYPH_TYPES) glyph.append(h('option', { value: g }, g));
  const paper = h('select', {});
  for (const [k, v] of Object.entries(PAPER)) paper.append(h('option', { value: k, selected: k === 'receipt' }, `${v.label} (${v.w}×${v.h})`));
  const length = quietField('input', {
    type: 'number', min: '80', max: '4000', step: '10', inputmode: 'numeric',
    placeholder: String(PAPER.receipt.h)
  });
  paper.addEventListener('change', () => {
    length.placeholder = String((PAPER[paper.value] || PAPER.receipt).h);
  });
  const fields = quietField('textarea', { rows: '3', placeholder: 'One field per line' });
  fields.value = 'Prediction';

  modal({
    title: 'New template',
    body: h('div', {},
      formBlock('Name', name),
      formBlock('Glyph', glyph),
      formBlock('Paper', paper),
      formBlock('Page length (dots)', length,
        'Width stays fixed at 576 dots. Leave blank for the paper default.'),
      formBlock('Fields (one per line)', fields)),
    confirmText: 'Create',
    onConfirm: () => {
      const n = name.value.trim();
      if (!n) { toast('Name required'); return false; }
      const pageLength = parseInt(length.value, 10);
      state.templates = upsertTemplate(state.templates, {
        id: newTemplateId(), name: n, glyph: glyph.value, paper: paper.value,
        pageLength: Number.isFinite(pageLength)
          ? Math.max(80, Math.min(4000, pageLength))
          : null,
        fields: fields.value.split('\n').map(s => s.trim()).filter(Boolean),
        playlistRank: null, enabled: true
      });
      buildTemplates();
      toast('Template created');
    }
  });
});

$('#tpl-close').addEventListener('click', () => show('home'));
$('#tpl-preview').addEventListener('click', () => {
  const t = activeTemplate();
  if (!t) { toast('No template selected'); return; }
  showPreview(t);
});
$('#tpl-import').addEventListener('click', () => {
  const input = h('input', { type: 'file', accept: 'application/json' });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const incoming = Array.isArray(parsed) ? parsed : [parsed];
      for (const t of incoming) {
        state.templates = upsertTemplate(state.templates, { id: t.id || newTemplateId(), playlistRank: null, enabled: true, ...t });
      }
      state.templates = loadTemplates();
      buildTemplates();
      toast('Templates imported');
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  });
  modal({ title: 'Import templates', body: h('div', {}, input, h('p', { class: 'hint' }, 'Choose a Wonderfool template JSON file.')), confirmText: null, cancelText: 'Done' });
});

/* ═══ Settings ══════════════════════════════════════════════ */

function buildSettings() {
  const body = $('#set-body');
  body.replaceChildren();
  const s = state.settings;

  const group = (label, rows) => h('div', { class: 'set-group' },
    h('div', { class: 'set-group-label' }, label),
    h('div', { class: 'set-card' }, rows));

  const navRow = (name, value, onClick) => h('div', { class: 'set-row tappable', onclick: onClick },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, name)),
    value ? h('div', { class: 'val' }, value) : null,
    h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
  );

  const sliderRow = (label, value, min, max, onChange, onInput) => {
    const num = h('span', { class: 'num' }, String(value));
    return h('div', { class: 'slider-row' },
      h('span', { style: 'font-size:14px;min-width:74px' }, label),
      h('input', {
        type: 'range', min: String(min), max: String(max), value: String(value),
        oninput: (e) => { num.textContent = e.target.value; onInput?.(+e.target.value); },
        onchange: (e) => { num.textContent = e.target.value; onChange(+e.target.value); }
      }),
      num);
  };

  const printerVal = printer.connected
    ? (printer.batteryPercent >= 0
      ? `${printer.deviceName} · ${printer.batteryPercent}%`
      : printer.deviceName)
    : (printer.remembered ? `${printer.remembered.name} · tap to connect` : 'Not connected');
  const printerRow = h('div', { class: 'set-row tappable', onclick: openPrinter },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Printer'),
      h('div', { class: 'val' }, printerVal)),
    h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
  );

  const modeRows = ['notes', 'eyes', 'keyboard', 'swami', 'voice', 'api', 'magic', 'clock']
    .map(id => {
      const m = MODES.find(x => x.id === id);
      const on = s[`mode_${id}`] !== false;
      return navRow(m.label + ' Mode', on ? 'On' : 'Off', () => {
        s[`mode_${id}`] = !on;
        persistSettings();
        buildHome();
        buildSettings();
      });
    });

  // Swipe mode prints by itself a few seconds after the last drawn glyph.
  const swipeDelay = Math.min(10, Math.max(5, Number(s.swipeAutoPrintSeconds) || 7));
  const swipeDelayRow = navRow(
    'Swipe auto-print delay',
    `${swipeDelay} seconds`,
    () => choose(
      'Swipe auto-print delay',
      ['5', '6', '7', '8', '9', '10'],
      String(swipeDelay),
      (v) => {
        s.swipeAutoPrintSeconds = +v;
        persistSettings();
        buildSettings();
        toast(`Swipe prints ${v} seconds after the last character`);
      }
    )
  );

  // The black screen is an input method, not a mode: it can be switched
  // on inside the modes where writing a prediction by hand makes sense.
  const swipeModeRows = SWIPE_TOGGLE_MODES.map(id => {
    const m = MODES.find(x => x.id === id);
    const key = `swipeToggle_${id}`;
    const on = s[key] !== false;
    return navRow(`${m.label} Mode`, on ? 'Black screen on' : 'Black screen off', () => {
      s[key] = !on;
      persistSettings();
      buildSettings();
    });
  });

  /* ── Handwriting ───────────────────────────────────────── */
  const activeHand = getHand(s.handId || getActiveHandId());
  const cov = handCoverage(activeHand);
  const editableHands = listHands().filter(x => !x.builtin);

  const handToggleRow = h('div', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Handwritten predictions'),
      h('div', { class: 'val' }, s.handwriting
        ? `Using ${activeHand.name}`
        : 'Off — printed in a typeface')),
    toggle(s.handwriting, v => { s.handwriting = v; persistSettings(); buildSettings(); })
  );

  const styleRow = h('div', { class: 'set-row tappable', onclick: () => openHandPicker(buildSettings) },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Handwriting style'),
      h('div', { class: 'val' }, `${activeHand.name} · ${cov.recorded}/${cov.total} glyphs`)),
    h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
  );

  const recordRow = h('div', { class: 'set-row tappable', onclick: () => openCapture(null) },
    h('div', { class: 'grow' },
      h('div', { class: 'name', style: 'color:var(--gold)' }, 'Record my handwriting'),
      h('div', { class: 'val' }, 'Teach the app your own glyphs')),
    h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
  );

  const manageRow = h('div', { class: 'set-row tappable', onclick: openManageHands },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Manage hands'),
      h('div', { class: 'val' }, 'Delete or reset recorded handwriting')),
    h('div', { class: 'val' }, String(editableHands.length)),
    h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
  );

  // Live sample so thickness / height / smoothness can be judged without
  // leaving Settings.
  const handSample = h('canvas', { class: 'hand-settings-sample', width: '520', height: '190' });
  let handSampleTimer = 0;
  const paintHandSample = () => {
    clearTimeout(handSampleTimer);
    handSampleTimer = setTimeout(() => {
      const hand = getHand(s.handId || getActiveHandId());
      renderHandSample(handSample, 'The quick fox 0123', {
        hand,
        size: 26 * ((s.handScale ?? 100) / 100),
        jitter: 0.16,
        slant: (8 * Math.PI) / 180,
        pen: (s.handPen ?? 10) / 100,
        smooth: s.handSmooth ?? 3,
        ink: s.inkColor || '#111111'
      });
    }, 40);
  };

  const handSlider = (label, value, min, max, key) => sliderRow(
    label, value, min, max,
    v => { s[key] = v; persistSettings(); },
    v => { s[key] = v; paintHandSample(); }
  );

  // Four thickness presets, like Draw mode.  Each is a pen size relative to
  // the glyph height; the dot shows the resulting printed weight.
  const PEN_PRESETS = [6, 10, 14, 18, 24];
  const penBtns = PEN_PRESETS.map(v => h('button', {
    class: 'tool',
    'aria-label': `Handwriting thickness ${v}`,
    onclick: () => {
      s.handPen = v;
      persistSettings();
      refreshHandTools();
      paintHandSample();
    }
  }, h('span', {
    class: 'pen-dot',
    style: `width:${Math.round(4 + v * 0.85)}px;height:${Math.round(4 + v * 0.85)}px`
  })));
  const refreshHandTools = () => {
    let nearest = 0;
    PEN_PRESETS.forEach((v, i) => {
      if (Math.abs(v - (s.handPen ?? 10)) < Math.abs(PEN_PRESETS[nearest] - (s.handPen ?? 10))) nearest = i;
    });
    penBtns.forEach((b, i) => b.classList.toggle('on', i === nearest));
  };
  refreshHandTools();

  const thicknessRow = h('div', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Pen thickness'),
      h('div', { class: 'val' }, 'Thin to thick')),
    h('div', { class: 'toolbar', style: 'margin-top:0;gap:6px' }, penBtns)
  );

  const handGroup = h('div', { class: 'set-group' },
    h('div', { class: 'set-group-label' }, 'Handwriting'),
    h('div', { class: 'set-card' },
      handToggleRow,
      styleRow,
      recordRow,
      manageRow,
      thicknessRow,
      handSlider('Text height', s.handScale, 50, 240, 'handScale'),
      handSlider('Smoothness', s.handSmooth ?? 3, 2, 4, 'handSmooth')
    ),
    h('div', { class: 'hand-settings-preview' }, handSample),
    h('p', { class: 'hint', style: 'padding:8px 16px 0' },
      'Live sample — every prediction is drawn fresh from your strokes with a new variant ' +
      'and smooth, Notes-like curves.')
  );
  paintHandSample();

  // Print width.  A 203 dpi pocket printer has a 384-dot head; sending a
  // 576-dot page overruns its line buffer and some firmware resets.
  const compactHead = printer.connected && isCompactHeadPrinter(printer.deviceName);
  const effectiveWidth = compactHead ? COMPACT_PRINT_WIDTH : s.printWidthDots;
  const widthRow = h('div', { class: 'set-row tappable', onclick: () => choose('Print width', PRINT_WIDTH_CHOICES.map(String), String(s.printWidthDots), v => { s.printWidthDots = +v; printer.printWidthDots = +v; persistSettings(); buildSettings(); }) },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Print width'),
      compactHead
        ? h('div', { class: 'hint', style: 'margin:2px 0 0' },
          `Using ${COMPACT_PRINT_WIDTH} dots for this pocket printer`)
        : null),
    h('div', { class: 'val' },
      `${effectiveWidth} dots · ${(effectiveWidth / 304 * 25.4).toFixed(0)} mm`)
  );

  const cutRow = h('div', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Cut paper after printing'),
      h('div', { class: 'val' },
        s.cutPaper ? 'Cut command enabled' : 'Off — tear by hand (pocket printers)')),
    toggle(s.cutPaper === true, v => {
      s.cutPaper = v;
      printer.cutPaper = v;
      persistSettings();
      buildSettings();
    })
  );

  const protocolRow = h('div', { class: 'set-row tappable', onclick: () => choose('Printer protocol', ['escpos', 'tspl'], s.protocol, v => { s.protocol = v; printer.protocol = v; persistSettings(); buildSettings(); }) },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Protocol')),
    h('div', { class: 'val' }, s.protocol.toUpperCase())
  );

  // Some 304 dpi printers use the vendor `10 FF F1` job wrapper, while a
  // standard ESC/POS printer can read those bytes as a shutdown command.
  // Auto uses the advertised printer family; this override is the escape
  // hatch if a printer needs the other framing.
  const framingNames = {
    auto: 'Auto — by printer family',
    standard: 'Standard — bare ESC/POS page',
    vendor: 'Vendor — 10 FF job wrapper'
  };
  const framingRow = h('div', { class: 'set-row tappable', onclick: () => choose('Job framing', Object.values(framingNames), framingNames[s.jobFraming] || framingNames.auto, v => {
    s.jobFraming = Object.keys(framingNames).find(k => framingNames[k] === v) || 'auto';
    printer.jobFraming = s.jobFraming;
    persistSettings();
    buildSettings();
  }) },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Job framing'),
      h('div', { class: 'hint', style: 'margin:2px 0 0' },
        'Leave on Auto. Change only if the printer powers off or prints nothing.')),
    h('div', { class: 'val' }, (framingNames[s.jobFraming] || framingNames.auto).split(' — ')[0])
  );

  const shadingNames = {
    auto: 'Auto — crisp text, dithered photos',
    crisp: 'Crisp — sharp text & drawings',
    dither: 'Dithered — smooth photos'
  };
  const shadingRow = h('div', { class: 'set-row tappable', onclick: () => choose('Print shading', Object.values(shadingNames), shadingNames[s.printShading] || shadingNames.auto, v => {
    s.printShading = Object.keys(shadingNames).find(k => shadingNames[k] === v) || 'auto';
    printer.printShading = s.printShading;
    persistSettings();
    buildSettings();
  }) },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Print shading'),
      h('div', { class: 'hint', style: 'margin:2px 0 0' },
        'Auto keeps handwriting and drawings solid black; photos get dot shading.')),
    h('div', { class: 'val' }, (shadingNames[s.printShading] || shadingNames.auto).split(' — ')[0])
  );

  const densityNames = { 1: 'Light', 2: 'Medium', 3: 'Dark' };
  const densityRow = h('div', { class: 'set-row tappable', onclick: () => choose('Print darkness', Object.values(densityNames), densityNames[s.density] || 'Medium', v => {
    s.density = Number(Object.keys(densityNames).find(k => densityNames[k] === v)) || 2;
    // UI 1/2/3 (light/medium/dark) → firmware 0/1/2.  Sending 3 was
    // out of range and could drive the head at maximum heat.
    printer.density = Math.max(0, Math.min(2, s.density - 1));
    persistSettings();
    if (printer.connected) printer.setDensity(printer.density);
    buildSettings();
  }) },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Print darkness')),
    h('div', { class: 'val' }, densityNames[s.density] || 'Medium')
  );

  // Bluetooth write payload.  Bigger packets mean fewer GATT round-trips and
  // a faster page, but a larger burst into the printer's RX buffer.  40 B is
  // the default; step down to 20 B if a page ever cuts out.
  const speedLabels = PRINT_SPEED_CHOICES.map(n => `${n} B`);
  const speedRow = h('div', { class: 'set-row tappable', onclick: () => choose(
    'Print speed', speedLabels,
    `${Number(s.printSpeedBytes) || 40} B`,
    v => {
      const bytes = Math.round(Number(parseInt(v, 10)) || 40);
      s.printSpeedBytes = bytes;
      printer.setPrintSpeed(bytes);
      persistSettings();
      buildSettings();
      toast(`Print speed: ${bytes} B per write`);
    }
  ) },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Print speed'),
      h('div', { class: 'hint', style: 'margin:2px 0 0' },
        'iPhone/iPad Bluetooth write size — higher is faster. Step down if a page stops.')),
    h('div', { class: 'val' }, `${Number(s.printSpeedBytes) || 40} B`)
  );

  const fontRow = h('div', { class: 'set-row tappable', onclick: () => choose('Font', DEFAULT_FONTS, s.font, v => { s.font = v; persistSettings(); buildSettings(); }) },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Font')),
    h('div', { class: 'val' }, s.font)
  );

  const labelsRow = h('div', { class: 'set-row' },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Show field labels')),
    toggle(s.showLabels, v => { s.showLabels = v; persistSettings(); buildSettings(); })
  );

  const opacityRow = h('div', { class: 'slider-row' },
    h('span', { style: 'font-size:14px;min-width:64px' }, 'Opacity'),
    h('input', {
      type: 'range', min: '0', max: '100', value: String(s.opacity),
      oninput: (e) => { s.opacity = +e.target.value; e.target.nextElementSibling.textContent = s.opacity; persistSettings(); }
    }),
    h('span', { class: 'num' }, String(s.opacity))
  );

  const palette = ['#000000','#404040','#808080','#C0C0C0','#FFFFFF','#C9A227','#E3C25C','#8A6E1B',
                   '#FF3B30','#FF9500','#FFCC00','#34C759','#00C7BE','#007AFF','#5856D6','#AF52DE',
                   '#FF2D55','#8E8E93','#A2845E','#636366'];
  const swatches = h('div', { class: 'swatches' });
  for (const c of palette) {
    swatches.append(h('button', {
      class: 'swatch' + (c === s.peakColor ? ' sel' : ''),
      style: `background:${c}`,
      onclick: () => { s.peakColor = c; persistSettings(); buildSettings(); }
    }));
  }

  const peak = h('div', { class: 'set-group' },
    h('div', { class: 'set-group-label' }, 'Peek Settings'),
    h('div', { class: 'set-card' },
      h('div', { class: 'set-row' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Fetching Peek Color')),
        h('div', { class: 'val', style: `color:${s.peakColor}` }, '●')
      ),
      opacityRow, swatches
    )
  );

  // The auto-shutdown timer is a proprietary `10 FF` command.  It is
  // only understood by the reference printer families, and other
  // printers read those bytes as a shutdown — so the setting is shown
  // as unavailable unless a known vendor printer is connected.
  const vendorOnly = printer.connected && !printer.isVendorPrinter;
  const shutdownRow = h('div', {
    class: 'set-row' + (vendorOnly ? '' : ' tappable'),
    onclick: vendorOnly ? null : () => choose('Auto shutdown', ['Never', '5', '10', '20', '30', '60'], s.autoShutMin === 0 ? 'Never' : String(s.autoShutMin), v => {
      s.autoShutMin = v === 'Never' ? 0 : +v;
      printer.autoShutMinutes = s.autoShutMin;
      persistSettings();
      if (printer.connected) printer.setShutTime(s.autoShutMin);
      buildSettings();
    })
  },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Auto shutdown'),
      vendorOnly
        ? h('div', { class: 'hint', style: 'margin:2px 0 0' },
          'Not available for this printer — the command is vendor-specific.')
        : null),
    h('div', { class: 'val' }, vendorOnly ? '—' : (s.autoShutMin === 0 ? 'Never' : `${s.autoShutMin} min`))
  );

  const apiRow = navRow(
    'API endpoint',
    s.apiEndpoint ? s.apiEndpoint.replace(/^https?:\/\//, '') : 'Not set',
    editApiEndpoint
  );

  const apiPollRow = h('div', { class: 'set-row' },
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, 'Auto-fetch API data'),
      h('div', { class: 'val' }, s.apiEndpoint
        ? `Every ${s.apiPollSeconds || 5}s while API Mode is open`
        : 'Set an endpoint above')),
    toggle(s.apiAutoPoll !== false, v => {
      s.apiAutoPoll = v;
      persistSettings();
      buildSettings();
    })
  );

  const helpGroup = h('div', { class: 'set-group' },
    h('div', { class: 'set-group-label' }, 'Help'),
    h('div', { class: 'set-card' },
      navRow('Printing on iPhone / iPad', 'Bluetooth setup', openIosPrintingGuide),
      navRow('Feature guide', 'How every mode works', openGuide),
      navRow('About Wonderfool', 'V1.6.0 · Native iOS + web', openAbout)
    )
  );

  body.append(
    group('Printer', [printerRow, widthRow, protocolRow, framingRow, shadingRow, densityRow, speedRow, cutRow, shutdownRow]),
    group('Appearance', [fontRow, labelsRow]),
    group('Modes', modeRows),
    group('Black screen input', [swipeDelayRow, ...swipeModeRows]),
    h('p', { class: 'hint', style: 'padding:8px 16px 0' },
      'The black screen turns the display off, like a phone that is switched off. Draw capital ' +
      'letters and digits with one or more strokes; 3-finger tap exits, 2-finger tap removes the ' +
      'last character, swipe right for a space and swipe left to delete. Turn it on inside the ' +
      'modes you want it in — the modes above each have their own switch.'),
    group('API', [apiRow, apiPollRow]),
    handGroup,
    peak,
    helpGroup
  );
}

/* ═══ Settings helpers ══════════════════════════════════════ */

function openSettings() {
  buildSettings();
  show('settings');
}

function editApiEndpoint() {
  const input = quietField('input', {
    type: 'url',
    value: state.settings.apiEndpoint || '',
    placeholder: 'https://example.com/api'
  });
  modal({
    title: 'API endpoint',
    body: h('div', {},
      input,
      h('p', { class: 'hint' },
        'API Mode polls this URL while it is open. The endpoint must allow ' +
        'cross-origin requests (CORS) and return JSON or plain text.'),
      h('p', { class: 'hint' },
        'Accepted JSON keys: value, prediction, text, peek. ' +
        `The local dev server mocks it at ${location.origin}/api?value=HELLO.`)
    ),
    confirmText: 'Save',
    onConfirm: () => {
      state.settings.apiEndpoint = input.value.trim();
      persistSettings();
      buildSettings();
      toast(state.settings.apiEndpoint ? 'API endpoint saved' : 'API endpoint cleared');
    }
  });
}

function openAbout() {
  modal({
    title: 'Wonderfool',
    body: h('div', {},
      h('p', {}, 'Create and print physical predictions with complete control over your performance.'),
      h('p', { class: 'hint' }, 'Wonderfool · V1.6.0'),
      h('p', { class: 'hint' }, 'An independent app for creative purposes.'))
  });
}

function openIosPrintingGuide() {
  const step = (n, text) => h('p', { class: 'hint' }, `${n}. ${text}`);
  // In the native app there is nothing to set up: CoreBluetooth is used
  // directly.  The Bluefy steps only apply to the web build.
  if (isNativeApp()) {
    modal({
      title: 'Printing on iPhone / iPad',
      body: h('div', {},
        h('p', {},
          'This is the native app, so it talks to the printer over CoreBluetooth ' +
          'directly — no browser needed.'),
        step(1, 'Switch the printer on and make sure it is in BLE mode.'),
        step(2, 'Tap the printer icon on Home to open the Printer screen.'),
        step(3, 'Tap “Scan for printers”. Every nearby Bluetooth device is listed — ' +
          'pick your printer, whatever name it shows.'),
        step(4, 'The printer is connected and remembered. Open a mode and print.'),
        h('p', { class: 'hint' },
          'If the printer switches itself off as soon as it connects, tell us the ' +
          'exact name it advertises — some printers react badly to the vendor ' +
          'control commands, and the app can skip them.')
      ),
      confirmText: null,
      cancelText: 'Close'
    });
    return;
  }
  modal({
    title: 'Printing on iPhone / iPad',
    body: h('div', {},
      h('p', {},
        'The native iOS app uses CoreBluetooth directly, so it can scan and print ' +
        'without a browser. In a plain browser, Safari does not expose Web Bluetooth; ' +
        'use the free Bluefy browser, which does support it on iPhone and iPad.'),
      h('p', {}, 'In the native app, tap the printer icon and scan. For the web build in Bluefy:'),
      step(1, 'Install Bluefy from the App Store.'),
      step(2, 'Tap “Copy page link” below.'),
      step(3, 'Open Bluefy and paste the link into its address bar.'),
      step(4, 'In Wonderfool, tap the printer icon → Scan for printers → select your printer.'),
      step(5, 'Keep Bluefy open while printing. Netlify already provides the HTTPS ' +
        'connection Web Bluetooth requires.'),
      h('div', { class: 'toolbar mt' },
        h('button', { class: 'tool', onclick: copyPageLink }, 'Copy page link'),
        h('button', { class: 'tool', onclick: () => window.open(BLUEFY_APP_URL, '_blank', 'noopener') }, 'Get Bluefy')
      ),
      h('p', { class: 'hint' },
        'The buttons below apply to the web build. The native iOS app needs no browser ' +
        'and does not use these steps.')
    ),
    confirmText: null,
    cancelText: 'Close'
  });
}

function openGuide() {
  const section = (title, body) => h('div', {},
    h('h3', { style: 'margin-top:16px' }, title),
    h('p', {}, body)
  );
  modal({
    title: 'Feature guide',
    body: h('div', {},
      section('Quick start',
        'Open Templates (top-right on Home), switch on at least one template, then choose a ' +
        'mode. Enter a prediction, check the live preview, tap Print, and pick it up from the printer. ' +
        'Tap the gear at the bottom-left for Settings, printer pairing, handwriting and this guide.'),
      section('Templates on/off',
        'The switch on each template row is its visibility switch. A switched-off template stays ' +
        'in the Templates list so you can edit it later, but it is removed from every mode’s ' +
        'template chooser and cannot be printed. If every template is off, modes ask you to ' +
        'enable one first.'),
      section('How templates work',
        'A template is a named layout: a paper shape, an optional icon, and one field per ' +
        'line of text. When a mode produces values, the first value fills the first field, the ' +
        'second fills the second, and so on; extra values are ignored and missing fields print ' +
        'blank. Tap a template’s “i” badge (or its row) to edit its name, icon, paper, playlist ' +
        'rank and fields. The preview button (top-right of Templates) renders the selected ' +
        'template with sample values. Duplicate makes a copy; Delete removes it.'),
      section('Paper sizes',
        'Templates do not all use the same paper length. Each template’s paper shape sets the ' +
        'printed length: Receipt 576×900, Image 576×800, Folded ticket 576×420, Note 576×360, ' +
        'Slip 576×240 dots (width×height). The paper is shown in the template editor and on the ' +
        'preview. Magic Square and Clock always print on full Receipt paper.'),
      section('Input modes',
        'Image Print: choose an image file and print it directly. ' +
        'Observing: print a photo from your library, or reveal a typed prediction with the ' +
        'auto-trigger. Notes: one template field per line. Draw: sketch on the pad. ' +
        'Keyboard: type discreetly, including from a Bluetooth keyboard. Swami: digital ' +
        'nail-writer keypad. API: receive values from an endpoint, deep link or postMessage. ' +
        'Voice: Web Speech dictation. Eyes: camera OCR where TextDetector exists. ' +
        'Magic Square and Clock are separate features on Home.'),
      section('Black screen input',
        'The black screen is an input method, not a mode of its own. Inside Notes, Eyes, ' +
        'Magic Square and Clock you can switch on “Black screen input” and then tap ' +
        '“Enter black screen”. The display turns completely black, like a phone that is switched ' +
        'off, and you write capital letters and digits with your finger. Every character is ' +
        'recognised and shown only by a buzz; the prediction prints itself after the pause set in ' +
        'Settings → Black screen input. Three-finger tap leaves the black screen, two-finger tap ' +
        'removes the last character, swipe right for a space and swipe left to delete. The switch ' +
        'is remembered per mode, so you can keep the black screen only where you use it.'),
      section('Magic Square and Clock',
        'Magic Square: enter a total of 27 or more. The live preview is a hand-drawn 4×4 square ' +
        'whose rows, columns and diagonals all sum to that number; Shuffle rotates/mirrors it. ' +
        'Clock: enter a time such as 9:30 or 2130 for a hand-sketched analog clock, or tap Use ' +
        'current time. Both print from the Print button at the top-right. Both also accept the ' +
        'number from the black screen: write the total (Magic Square) or the time (Clock) on the ' +
        'black screen and the matching reveal is printed once the pause has elapsed.'),
      section('API Mode and endpoints',
        'Set the endpoint in Settings → API endpoint or directly in API Mode. The app sends a ' +
        'GET request to that URL every 5 seconds while API Mode is open (toggle under Settings → ' +
        'Auto-fetch API data). Return {"value":"PREDICTION"} or any of prediction, text, peek, ' +
        'or plain text. You can also inject a value with the URL ' +
        '?screen=mode&mode=api&value=… or window.postMessage({value:"…"}). ' +
        `For local testing the dev server exposes ${location.origin}/api — open it in a browser ` +
        'for an input form, or call /api?value=HELLO for JSON.'),
      section('API CORS errors',
        'A “Fetch failed / CORS” message means the endpoint did not allow this page’s origin. ' +
        'The server must send the header Access-Control-Allow-Origin: * (or your exact origin), ' +
        'and answer the OPTIONS preflight. This is a server setting, not something the app can ' +
        'bypass. If you control the endpoint, add CORS headers; if not, use the deep link ' +
        '(?screen=mode&mode=api&value=…) or postMessage, which need no fetch at all.'),
      section('Handwriting',
        'Handwritten predictions use real pen strokes. Turn Handwritten off to use the selected ' +
        'font instead. Choose a built-in or recorded hand under Handwriting style; record new ' +
        'glyphs with Record my handwriting. Hands are stored locally and can be renamed, deleted, ' +
        'exported as .hand.json and imported again.'),
      section('Printing',
        'Pick the print width in dots (384/576/608), ESC/POS for receipt printers or TSPL for ' +
        'labels, print darkness (Light/Medium/Dark), and auto-shutdown. BLE printers use the ' +
        'native CoreBluetooth stack in the iOS app, or Web Bluetooth in a browser. In the native ' +
        'app, Scan for printers lists every nearby Bluetooth device — any BLE thermal printer ' +
        'works, whatever name it advertises. Safari on iPhone/iPad does not expose Web ' +
        'Bluetooth, so use the native app (or the free Bluefy browser) there. Classic SPP ' +
        'printers need a USB/serial bridge. The 1-bit output is produced with ' +
        'gamma-corrected Floyd–Steinberg dithering so thin handwriting survives on thermal ' +
        'paper.'),
      section('Browser limitations',
        'Multi-printer fan-out, playlist auto-advance and the native multi-box template designer ' +
        'are not implemented. In the native iOS app, Voice uses on-device speech recognition and ' +
        'Eyes uses the camera. A plain browser needs the Web Speech API and a browser text ' +
        'detector, which Safari does not provide, so Keyboard, Notes or Swami are the reliable ' +
        'alternatives there.')
    ),
    confirmText: null,
    cancelText: 'Close'
  });
}

/* ═══ Handwriting management ═══════════════════════════════ */

let captureApi = null;
let captureReturn = 'settings';

function openHandPicker(onChange) {
  const activeId = state.settings.handId || getActiveHandId();
  const body = h('div', {});

  for (const hand of listHands()) {
    const cov = handCoverage(hand);
    body.append(h('button', {
      class: 'set-row tappable',
      style: 'width:100%;text-align:left;border-radius:0',
      onclick: () => {
        state.settings.handId = hand.id;
        state.settings.handwriting = true;
        state.settings.handChoiceExplicit = true;
        setActiveHandId(hand.id);
        persistSettings();
        closeModal();
        onChange?.();
      }
    },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, hand.name),
        h('div', { class: 'val' },
          hand.builtin
            ? 'Built-in alphabet'
            : `${cov.recorded} of ${cov.total} glyphs${hand.preloaded ? ' · preloaded' : ''}`)),
      hand.id === activeId
        ? h('div', { class: 'val', style: 'color:var(--gold)' }, '✓')
        : null
    ));
  }

  body.append(
    h('button', {
      class: 'set-row tappable',
      style: 'width:100%;text-align:left;border-radius:0',
      onclick: () => { closeModal(); openCapture(null, onChange); }
    },
      h('div', { class: 'grow' },
        h('div', { class: 'name', style: 'color:var(--gold)' }, 'Record new handwriting…'),
        h('div', { class: 'val' }, 'Write your own glyphs')))
  );

  modal({ title: 'Handwriting style', body, confirmText: null, cancelText: 'Close' });
}

function openManageHands() {
  const body = h('div', {});
  const hands = listHands().filter(h => !h.builtin);
  const anyStored = hands.some(h => hasStoredHand(h.id));

  if (!anyStored) {
    body.append(h('p', { class: 'hint', style: 'padding:4px 0 12px' },
      'No custom hands yet. Record one from Settings → Record my handwriting.'));
  }

  for (const hand of hands) {
    const cov = handCoverage(hand);
    const stored = hasStoredHand(hand.id);
    body.append(h('div', { class: 'set-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, hand.name),
        h('div', { class: 'val' },
          `${cov.recorded} glyphs${hand.preloaded ? ' · bundled' : ''}`)),
      stored && !hand.preloaded
        ? h('button', { class: 'tool', onclick: () => renameFlow(hand) }, 'Rename')
        : null,
      h('button', {
        class: 'tool',
        disabled: !stored,
        style: stored ? '' : 'opacity:.35',
        onclick: () => {
          if (!stored) return;
          const msg = hand.preloaded
            ? `Reset “${hand.name}” and remove the glyphs recorded on this device? The bundled hand is kept.`
            : `Delete “${hand.name}”?`;
          if (!confirm(msg)) return;
          if (!deleteHand(hand.id)) return;
          if (state.settings.handId === hand.id) state.settings.handId = DEFAULT_HAND_ID;
          persistSettings();
          buildSettings();
          closeModal();
          toast(hand.preloaded ? 'Handwriting reset' : 'Handwriting deleted');
        }
      }, hand.preloaded ? 'Reset' : 'Delete')
    ));
  }

  body.append(h('div', { class: 'toolbar' },
    h('button', { class: 'tool', onclick: exportFlow }, 'Export'),
    h('button', { class: 'tool', onclick: importFlow }, 'Import')));

  modal({ title: 'Manage hands', body, confirmText: null, cancelText: 'Close' });
}

function renameFlow(hand) {
  const input = quietField('input', { type: 'text', value: hand.name });
  modal({
    title: 'Rename handwriting',
    body: input,
    confirmText: 'Rename',
    onConfirm: () => {
      const name = input.value.trim();
      if (!name) return false;
      renameHand(hand.id, name);
      if (state.settings.handId === hand.id) state.settings.handId = hand.id;
      buildSettings();
      toast('Renamed');
    }
  });
}

function exportFlow() {
  const active = getHand(state.settings.handId || getActiveHandId());
  if (active.builtin) { toast('Record your own hand to export'); return; }
  const json = exportHand(active.id);
  if (!json) { toast('Nothing to export'); return; }
  const blob = new Blob([json], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${active.name.replace(/\s+/g, '-').toLowerCase()}.hand.json` });
  document.body.append(a);
  a.click();
  a.remove();
  toast('Handwriting exported');
}

function importFlow() {
  const input = h('input', { type: 'file', accept: 'application/json,.json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const hand = importHand(await file.text());
      state.settings.handId = hand.id;
      state.settings.handwriting = true;
      state.settings.handChoiceExplicit = true;
      persistSettings();
      buildSettings();
      closeModal();
      toast(`Imported “${hand.name}”`);
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  });
  modal({
    title: 'Import handwriting',
    body: h('div', {}, input, h('p', { class: 'hint' }, 'Choose a .hand.json file exported from this app.')),
    confirmText: null, cancelText: 'Done'
  });
}

function openCapture(existing = null, onSaved = null, autoStart = false) {
  captureReturn = state.screen === 'mode' ? 'mode' : 'settings';
  show('hand');
  $('#hand-title').textContent = existing ? 'Add to my handwriting' : 'Record handwriting';

  captureApi = mountHandCapture($('#hand-body'), {
    existing,
    start: autoStart,
    setName: state.settings.handSet || 'standard',
    onDone: (hand) => {
      state.settings.handId = hand.id;
      state.settings.handwriting = true;
      state.settings.handChoiceExplicit = true;
      persistSettings();
      toast(`Handwriting saved · ${handCoverage(hand).recorded} glyphs`);
      captureApi?.destroy?.();
      captureApi = null;
      show(captureReturn);
      if (captureReturn === 'mode') {
        onSaved?.() ?? updatePreview();
      } else {
        buildSettings();
      }
    },
    onCancel: cancelCapture
  });

  // QA hook: jump straight to the “ready to save” screen.
  if (new URLSearchParams(location.search).get('finish') === '1') {
    requestAnimationFrame(() => captureApi?.finish?.());
  }
}

function cancelCapture() {
  captureApi?.destroy?.();
  captureApi = null;
  show(captureReturn);
}

$('#hand-close').addEventListener('click', cancelCapture);

function choose(title, options, current, onPick) {
  const body = h('div', {});
  for (const o of options) {
    body.append(h('button', {
      class: 'set-row tappable', style: 'width:100%;text-align:left;border-radius:0',
      onclick: () => { onPick(o); closeModal(); }
    },
      h('div', { class: 'grow' }, h('div', { class: 'name' }, o)),
      o === current ? h('div', { class: 'val', style: 'color:var(--gold)' }, '✓') : null
    ));
  }
  modal({ title, body, confirmText: null, cancelText: 'Close' });
}

$('#set-save').addEventListener('click', () => { persistSettings(); buildHome(); toast('Settings saved'); show('home'); });

/* ═══ Mode screen ═══════════════════════════════════════════ */

function activeTemplate() {
  const enabled = enabledTemplates();
  const t = enabled.find(x => x.id === state.activeTemplateId);
  return t || enabled[0] || null;
}

function renderOpts() {
  const s = state.settings;
  return {
    // Render at 2× and let printImage downsample to the head width.  On a
    // 304 dpi head this is what removes the stair-stepping from thick
    // strokes without blurring fine detail.
    scale: 2,
    font: s.font,
    handwriting: s.handwriting,
    inkColor: s.inkColor,
    showLabels: s.showLabels,
    hand: {
      id: s.handId || getActiveHandId(),
      jitter: 0.16,
      slant: 8,
      pen: (s.handPen ?? 10) / 100,
      smooth: s.handSmooth ?? 3,
      scale: s.handScale / 100
    }
  };
}

/** Compact handwriting controls shown above the live preview. */
function handwritingCard() {
  const card = h('div', { class: 'set-card mt' });

  const fill = () => {
    const s = state.settings;
    const hand = getHand(s.handId || getActiveHandId());
    const cov = handCoverage(hand);
    card.replaceChildren(
      h('div', { class: 'set-row' },
        h('div', { class: 'grow' },
          h('div', { class: 'name' }, 'Handwritten'),
          h('div', { class: 'val' }, s.handwriting
            ? `${hand.name} · ${cov.recorded} glyphs`
            : 'Typeface')),
        toggle(s.handwriting, (v) => {
          s.handwriting = v;
          persistSettings();
          fill();
          updatePreview();
        })
      ),
      h('div', { class: 'set-row tappable', onclick: () => openHandPicker(() => { fill(); updatePreview(); }) },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, 'Handwriting style')),
        h('div', { class: 'val' }, hand.name),
        h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
      ),
      h('div', { class: 'set-row tappable', onclick: () => openCapture(null, () => { fill(); updatePreview(); }) },
        h('div', { class: 'grow' }, h('div', { class: 'name', style: 'color:var(--gold)' }, 'Record my handwriting')),
        h('svg', { class: 'chev', viewBox: '0 0 24 24' }, h('path', { d: 'M9 5l7 7-7 7' }))
      )
    );
  };

  fill();
  return card;
}

let previewCanvas = null;

/** Modes that render their own output and do not use a template. */
const TEMPLATELESS_MODES = new Set(['magic', 'clock']);

function openMode(modeId) {
  const freeform = TEMPLATELESS_MODES.has(modeId);
  const tpl = activeTemplate();
  if (!freeform && !tpl) { toast('Enable a template in Templates first'); return; }

  // Close whatever the previous mode/template view was using (timers,
  // camera tracks, message listeners) before rebuilding.
  state.modeCleanup?.();
  state.modeCleanup = null;

  state.modeId = modeId;
  state.values = [];

  setModeContext({
    tpl: () => activeTemplate(),
    values: () => state.values,
    setValues: (v) => {
      state.values = v;
      updatePreview();
    },
    renderOpts,
    toast,
    settings: () => state.settings,
    saveSettings: persistSettings,
    openSettings
  });

  const mode = buildMode(modeId);

  const body = $('#mode-body');
  body.replaceChildren();
  body.append(mode.body);
  body.append(handwritingCard());

  // Live print preview (only for template-based modes, not freeform ones).
  const previewWrap = h('div', { class: 'canvas-wrap mt', id: 'mode-preview' });
  if (!['draw', 'image', 'magic', 'clock'].includes(modeId)) {
    body.append(h('div', { class: 'set-group-label', style: 'padding:0 0 8px' }, 'Print preview'), previewWrap);
  }

  // Template chooser — only templates switched on in the Templates screen.
  if (!freeform) {
    const chooser = h('div', { class: 'toolbar' });
    for (const t of enabledTemplates()) {
      chooser.append(h('button', {
        class: 'tool' + (t.id === tpl?.id ? ' on' : ''),
        onclick: () => { state.activeTemplateId = t.id; openMode(modeId); }
      }, t.name));
    }
    body.append(chooser);
  }

  $('#mode-title').textContent = mode.title;
  const action = $('#mode-action');
  action.hidden = !mode.onAction;
  action.textContent = 'Print';
  action.onclick = () => mode.onAction?.();

  // Clear wipes the output.  A mode that owns its own text (Notes,
  // Keyboard, Swami, Magic Square, Clock, Eyes) clears it through its own
  // hook; the others fall back to emptying the template values.
  const clearBtn = $('#mode-clear');
  clearBtn.hidden = !(mode.onClear || mode.onAction);
  clearBtn.onclick = () => {
    if (mode.onClear) {
      mode.onClear();
    } else {
      state.values = [];
      ctxSetValues([]);
      updatePreview();
    }
    toast('Cleared');
  };

  state.modeCleanup = mode.cleanup || null;
  show('mode');
  updatePreview();
}

/** Empties the template values and refreshes the preview. */
function ctxSetValues(values) {
  state.values = values;
  updatePreview();
}

function updatePreview() {
  const wrap = $('#mode-preview');
  if (!wrap) return;
  const tpl = activeTemplate();
  if (!tpl) return;
  const canvas = renderTemplate(tpl, state.values, renderOpts());
  previewCanvas = canvas;
  wrap.replaceChildren(canvas);
}

$('#mode-close').addEventListener('click', () => {
  state.modeCleanup?.();
  state.modeCleanup = null;
  show('home');
});

/* ═══ Printer ═══════════════════════════════════════════════ */

function openPrinter() {
  // Remember where we came from so Close returns there (not to the last
  // opened mode, which produced a second Close button).
  state.printerReturn = (state.screen === 'printer' || state.screen === 'splash')
    ? 'home'
    : state.screen;
  show('printer');
  refreshPrinterList();
}

function refreshPrinterStatus() {
  const dot = $('#printer-dot');
  const stateText = $('#printer-state');
  const batt = $('#printer-batt');
  const st = printer.state;
  dot.className = 'dot' + (st === 'connected' ? ' ok' : st === 'connecting' || st === 'printing' ? ' busy' : '');
  stateText.textContent = st === 'connected'
    ? `Connected to ${printer.deviceName}`
    : st === 'connecting' ? 'Connecting…'
    : st === 'printing' ? 'Printing…'
    : 'Printer not connected';
  batt.textContent = printer.batteryPercent >= 0
    ? `Battery ${printer.batteryPercent}%`
    : (printer.connected ? 'Battery —' : '');
}

function refreshHomePrinter() {
  const dot = $('#home-printer-dot');
  if (!dot) return;
  const st = printer.state;
  dot.className = 'conn-dot' + (st === 'connected' ? ' ok' : st === 'connecting' || st === 'printing' ? ' busy' : '');
}

function shutLabel(min) {
  return min === 0 ? 'Never' : `${min} minutes`;
}

function pickAutoShut() {
  const options = [0, 5, 10, 20, 30, 60];
  choose('Auto power off',
    options.map(m => shutLabel(m)),
    shutLabel(state.settings.autoShutMin),
    (label) => {
      const min = options.find(m => shutLabel(m) === label) ?? 0;
      state.settings.autoShutMin = min;
      printer.autoShutMinutes = min;
      persistSettings();
      buildSettings();
      if (printer.connected) {
        printer.setShutTime(min);
        toast(min === 0 ? 'Auto power off: Never' : `Auto power off: ${min} min`);
      } else {
        toast(min === 0 ? 'Auto power off: Never (when connected)'
          : `Auto power off: ${min} min (when connected)`);
      }
      refreshPrinterList();
    });
}

function refreshPrinterList() {
  const list = $('#printer-list');
  if (!list) return;
  list.replaceChildren();

  const addRow = (name, sub, onClick, badge) => {
    list.append(h('div', { class: 'pr-row', onclick: onClick },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, name),
        h('div', { class: 'sub' }, sub)),
      badge || null));
  };

  if (printer.connected) {
    // Battery is always shown.  Vendor firmware answers `10 FF 50 F1`; any
    // printer that exposes the standard Bluetooth Battery Service
    // (180F/2A19) is read over plain GATT.  Only the *vendor* query is
    // gated on the name, so an unknown printer never receives shutdown
    // bytes.
    const batteryKnown = printer.batteryPercent >= 0;
    const batterySub = batteryKnown
      ? `${printer.batteryPercent}%`
      : (printer.batteryPending
        ? 'Querying…'
        : printer.hasBatterySource ? 'Tap to read' : 'Not reported by this printer');
    addRow('Printer battery', batterySub,
      async () => {
        const ok = await printer.refreshBattery();
        if (!ok && !batteryKnown) toast('This printer does not report a battery level');
      },
      h('span', { class: 'val' }, batteryKnown ? `${printer.batteryPercent}%` : '—'));
    if (printer.isVendorPrinter) {
      addRow('Auto power off', shutLabel(state.settings.autoShutMin), pickAutoShut,
        h('span', { class: 'val' }, 'Set'));
      addRow('Print self test', 'Vendor test page', () => printer.selfTest());
    } else {
      addRow('Printer', printer.deviceName,
        'Standard ESC/POS — vendor controls are not available for this printer');
    }
    addRow('Disconnect', printer.deviceName, () => printer.disconnect());
  } else {
    const rem = printer.remembered;
    if (rem) {
      const transportLabel = rem.transport === 'serial' ? 'USB bridge'
        : rem.transport === 'spp' ? 'Classic Bluetooth' : 'Bluetooth LE';
      addRow(rem.name,
        `Last used · ${transportLabel}`,
        () => printer.reconnectRemembered().catch(e => toast(e.message)),
        h('span', { class: 'val' }, 'Reconnect'));
    }
    if (hasWebBluetooth()) {
      // On the native iOS build the scan is NOT service-filtered: iOS
      // only reports peripherals that advertise the requested service, so
      // filtering by ff00 hid every printer that uses a different service
      // UUID (such as the Seznik Nexa Pocket).  The native picker shows
      // every nearby device instead.
      const native = isNativeApp();
      addRow('Scan for printers',
        native ? 'Bluetooth LE · all nearby devices' : 'Bluetooth LE · service ff00',
        async () => {
          try { await printer.connectBle(); } catch (err) { toast(err.message); }
        }, h('span', { class: 'val' }, 'BLE'));
      if (!native) {
        addRow('Show all Bluetooth devices', 'Use this if your printer is not listed above', async () => {
          try { await printer.connectBle({ acceptAll: true }); } catch (err) { toast(err.message); }
        }, h('span', { class: 'val' }, 'All'));
      }
    } else {
      addRow('Bluetooth printing unavailable',
        isNativeApp()
          ? 'Bluetooth is not available on this device'
          : isIosDevice() ? 'Open this page in Bluefy to print' : 'This browser has no Web Bluetooth',
        openIosPrintingGuide,
        h('span', { class: 'val' }, 'Help'));
    }
    if ('serial' in navigator) {
      addRow('USB / serial bridge', 'For classic SPP printers', async () => {
        try { await printer.connectSerial(); } catch (err) { toast(err.message); }
      }, h('span', { class: 'val' }, 'USB'));
    }
    if (isSppAvailable()) {
      // Android native build: classic Bluetooth prints at 512-byte speed,
      // ~15× faster than this printer's credit-paced BLE firmware.
      addRow('Classic Bluetooth (fast)', 'Paired printers · full speed', async () => {
        try { await openSppChooser(); } catch (err) { toast(err.message); }
      }, h('span', { class: 'val' }, 'SPP'));
    }
    if (!hasWebBluetooth()) {
      list.append(h('div', { class: 'printer-hint', style: 'color:var(--gold)' },
        isIosDevice()
          ? 'Safari on iPhone and iPad cannot access Bluetooth. Tap “Bluetooth printing unavailable” above for the Bluefy setup steps.'
          : 'This browser does not expose Web Bluetooth. Use Chrome or Edge on desktop, or Bluefy on iPhone/iPad.'));
    } else {
      list.append(h('div', { class: 'printer-hint' },
        isNativeApp()
          ? 'Tap “Scan for printers” and pick your printer from the list of nearby devices. ' +
            'Any Bluetooth LE thermal printer works, whatever name it advertises.'
          : 'Tap a device to connect · L2 / L3 / L11 / A80 style printers. ' +
            'Classic-Bluetooth-only printers need a USB or serial bridge — Safari does ' +
            'not expose SPP.'));
    }
  }
  refreshPrinterStatus();
}

$('#printer-close').addEventListener('click', () => {
  const back = state.printerReturn || 'home';
  state.printerReturn = null;
  show(back);
});
$('#printer-scan').addEventListener('click', () => printer.connectBle().catch(e => toast(e.message)));

/** Lets the user pick one of the phone's paired (bonded) printers for the fast SPP path. */
async function openSppChooser() {
  const devices = await listBonded();
  if (!devices.length) {
    toast('No paired Bluetooth devices — pair the printer in Android settings first');
    return;
  }
  const body = h('div', {});
  for (const d of devices) {
    body.append(h('button', {
      class: 'set-row tappable', style: 'width:100%;text-align:left;border-radius:0',
      onclick: () => {
        closeModal();
        printer.connectSppDevice(d).then(
          () => toast(`Connected to ${d.name || d.address}`),
          (e) => toast(e.message));
      }
    },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, d.name || d.address),
        h('div', { class: 'val' }, 'Classic Bluetooth · fast')),
      h('div', { class: 'val' }, '→')));
  }
  modal({ title: 'Paired printers', body, confirmText: null, cancelText: 'Close' });
}
/* ═══ Home wiring ═══════════════════════════════════════════ */

$('#btn-list').addEventListener('click', () => { buildTemplates(); show('templates'); });
$('#btn-phone').addEventListener('click', openPrinter);
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-lock').addEventListener('click', () => {
  modal({
    title: 'Lock',
    body: h('div', {},
      h('p', {}, 'Hide the app behind a passcode so the screen cannot be seen during a routine.'),
      h('p', { class: 'hint' }, 'This build uses a temporary screen blur, not a native passcode lock. ' +
        'The screen stays obscured until you tap to reveal.')),
    confirmText: 'Hide', cancelText: 'Cancel',
    onConfirm: () => { document.documentElement.style.filter = 'blur(28px)'; setTimeout(() => document.documentElement.style.filter = '', 1500); }
  });
});

/* ═══ Boot ═══════════════════════════════════════════════════ */

function boot() {
  buildHome();
  buildSettings();
  state.activeTemplateId = enabledTemplates()[0]?.id || null;
  printer.printWidthDots = state.settings.printWidthDots;
  printer.protocol = state.settings.protocol;
  printer.jobFraming = state.settings.jobFraming || 'auto';
  printer.density = Math.max(0, Math.min(2, (state.settings.density ?? 2) - 1));
  printer.printShading = state.settings.printShading || 'auto';
  printer.cutPaper = state.settings.cutPaper === true;
  printer.autoShutMinutes = state.settings.autoShutMin;
  printer.printChunkBytes = Number(state.settings.printSpeedBytes) || 40;

  // One listener for the whole app, so printer state is refreshed once.
  printer.on((ev, payload) => {
    if (ev === 'state') {
      refreshPrinterStatus();
      refreshPrinterList();
      refreshHomePrinter();
      buildSettings();
    }
    if (ev === 'battery') {
      refreshPrinterStatus();
      refreshPrinterList();
      refreshHomePrinter();
    }
    if (ev === 'error') toast(payload || 'Printer error');
  });

  // Test/deep-link hooks: ?nosplash=1&screen=settings|templates|mode&mode=notes
  const params = new URLSearchParams(location.search);
  const deepScreen = params.get('screen');
  const deepMode = params.get('mode');

  const enter = () => {
    $('#splash').hidden = true;
    show('home');
    if (deepScreen === 'templates') { buildTemplates(); show('templates'); }
    if (deepScreen === 'settings') show('settings');
    if (deepScreen === 'printer') openPrinter();
    if (deepScreen === 'hand') openCapture(null, null, params.get('start') === '1');
    if (deepScreen === 'picker') { show('settings'); openHandPicker(buildSettings); }
    if (deepScreen === 'mode' && deepMode) openMode(deepMode);
  };

  if (params.get('nosplash') === '1') { enter(); return; }

  setTimeout(() => {
    $('#splash').classList.add('out');
    setTimeout(enter, 500);
  }, 1100);
}

// PWA install hint
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__installPrompt = e;
});

// The built-in Wonderfool Hand is the bundled Jr Hand face; fetch it before
// the first handwriting preview so canvas measures real glyph widths.
ensureHandwritingFont();

boot();
