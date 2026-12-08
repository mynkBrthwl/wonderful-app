#!/usr/bin/env node

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('🔍 Running Wonderfool tests...');

// Check if all required files exist
const requiredFiles = [
  'index.html',
  'manifest.webmanifest',
  'src/css/app.css',
  'src/js/app.js',
  'src/js/modes.js',
  'src/js/printer.js',
  'src/js/templates.js',
  'src/js/reveals.js',
  'src/js/gesture-recognizer.js',
  'src/js/digital-ink.js',
  'src/js/handwriting.js',
  'src/js/hand-alphabet.js',
  'src/js/preloaded-handwriting.js',
  'src/js/hand-capture.js',
  'src/js/ble-capacitor.js',
  'src/js/speech.js',
  'src/js/ocr.js',
  'src/js/selftest.html',
  'src/js/capturetest.html',
  'assets/icon-512.png',
  'docs/FEATURES.md',
  'capacitor.config.json',
  'package.json',
  'LICENSE',
  'scripts/apply_permissions.py',
  'scripts/create_scheme.py',
  'ios/App/App.xcodeproj/project.pbxproj',
  'ios/App/App/Info.plist',
  'ios/App/CapApp-SPM/Package.swift',
  'ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme',
  '.github/workflows/build.yml'
];

const missingFiles = [];
for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(__dirname, file))) {
    missingFiles.push(file);
  }
}

if (missingFiles.length > 0) {
  console.log('❌ Missing files:');
  missingFiles.forEach(f => console.log(`   - ${f}`));
  process.exit(1);
} else {
  console.log('✅ All required files exist');
}

// Check if dev server is running
try {
  const response = execSync('curl -s http://localhost:8080/', { timeout: 2000 });
  if (response.includes('Wonderfool')) {
    console.log('✅ Dev server is running');
  } else {
    console.log('❌ Dev server not responding correctly');
  }
} catch (e) {
  console.log('❌ Dev server not running (start with: node serve.js)');
}

// Check test routes
const testRoutes = [
  { url: '/', name: 'Home' },
  { url: '/#/home', name: 'Home (hash)' },
  { url: '/#/templates', name: 'Templates' },
  { url: '/#/preview', name: 'Preview' },
  { url: '/#/settings', name: 'Settings' }
];

console.log('\n📱 Testing app routes:');
for (const route of testRoutes) {
  try {
    const response = execSync(`curl -s "http://localhost:8080${route.url}"`, { timeout: 3000 });
    if (response.length > 100) {
      console.log(`✅ ${route.name}: OK`);
    } else {
      console.log(`❌ ${route.name}: Empty response`);
    }
  } catch (e) {
    console.log(`❌ ${route.name}: Error - ${e.message}`);
  }
}

// Check the local API mock used by API Mode
console.log('\n🔌 Testing API mock:');
try {
  const api = execSync(`curl -s "http://localhost:8080/api?value=HELLO"`, { timeout: 3000 }).toString();
  const parsed = JSON.parse(api);
  console.log(parsed.value === 'HELLO'
    ? '✅ /api?value=HELLO returns the value'
    : `❌ /api returned unexpected payload: ${api.slice(0, 120)}`);
  const empty = JSON.parse(execSync('curl -s "http://localhost:8080/api"', { timeout: 3000 }).toString());
  console.log(empty.value === null
    ? '✅ /api without a value stays quiet'
    : '❌ /api should return null when no value is supplied');
  const page = execSync(
    `curl -s -H 'Accept: text/html' "http://localhost:8080/api?value=HELLO"`,
    { timeout: 3000 }
  ).toString();
  console.log(page.includes('Wonderfool API mock') && page.includes('name="value"')
    ? '✅ /api shows an input form in a browser'
    : '❌ /api browser form missing');
} catch (e) {
  console.log('❌ API mock test failed:', e.message);
}

// Feature guards: disabled templates must be filtered out of modes, not lists
console.log('\n🧩 Feature guards:');
try {
  const appSrc = fs.readFileSync(path.join(__dirname, 'src/js/app.js'), 'utf8');
  const modesSrc = fs.readFileSync(path.join(__dirname, 'src/js/modes.js'), 'utf8');
  const listAll = appSrc.includes('for (const t of state.templates)');
  const filterModes = appSrc.includes('function enabledTemplates()') &&
    appSrc.includes('for (const t of enabledTemplates())');
  console.log(listAll && filterModes
    ? '✅ templates list all entries, modes only enabled ones'
    : '❌ template filtering guards missing');
  const apiConfig = modesSrc.includes('apiAutoPoll') && modesSrc.includes('fetchNow');
  console.log(apiConfig ? '✅ API mode has configurable polling' : '❌ API polling missing');

  const settingsKeyAt = appSrc.indexOf("const SETTINGS_KEY");
  const stateAt = appSrc.indexOf('const state = {');
  const settingsOrderOk = settingsKeyAt >= 0 && stateAt > settingsKeyAt;
  console.log(settingsOrderOk
    ? '✅ settings storage key initialised before state loads it'
    : '❌ settings key is declared after state (refresh would wipe settings)');

  const swipeDark = modesSrc.includes('mountSwipeDarkScreen') &&
    modesSrc.includes('swipeAutoPrintSeconds') &&
    appSrc.includes('swipeAutoPrintSeconds');
  console.log(swipeDark
    ? '✅ black-screen input has a dark gesture surface and configurable auto-print'
    : '❌ black-screen wiring missing');

  // The black screen is an input method, not a mode of its own.
  const swipeIsNotAMode = !modesSrc.includes("id: 'swipe'") &&
    !modesSrc.includes('swipe: swipeMode') &&
    !appSrc.includes("'swipe',");
  console.log(swipeIsNotAMode
    ? '✅ black-screen input is not a mode of its own'
    : '❌ black-screen input is still registered as a mode');

  // It must be available as a toggle in every mode except the ones that
  // have their own input, own the whole screen, or get their value from
  // somewhere else.
  // Eyes mode deliberately has no black-screen input: the camera is the
  // input, so a dark overlay would fight the viewfinder.
  const excluded = ['image', 'observing', 'draw', 'api', 'swami', 'keyboard', 'voice', 'eyes'];
  const expected = ['notes', 'magic', 'clock'];
  const listMatch = modesSrc.match(/SWIPE_TOGGLE_MODES\s*=\s*\[([^\]]*)\]/);
  const listed = listMatch
    ? listMatch[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    : [];
  const exactlyTheModes = listed.length === expected.length &&
    expected.every(id => listed.includes(id)) &&
    excluded.every(id => !listed.includes(id));
  const wiredIntoModes = expected.every(id =>
    new RegExp(`attachSwipeToggle\\(\\s*\\{[\\s\\S]{0,600}?\\}\\s*,\\s*['"]${id}['"]`).test(modesSrc));
  console.log(exactlyTheModes && wiredIntoModes
    ? `✅ black-screen toggle offered in ${expected.join(', ')} (not in ${excluded.join(', ')})`
    : `❌ black-screen toggle modes wrong (listed: ${listed.join(', ') || 'none'})`);

  // Magic Square and Clock must print their own reveal when the number
  // comes from the black screen, not a plain template print.
  const magicPrint = modesSrc.match(/const printMagic\s*=\s*\(value\)\s*=>\s*\{([\s\S]*?)\n  \};/);
  const clockPrint = modesSrc.match(/const printClock\s*=\s*\(value\)\s*=>\s*\{([\s\S]*?)\n  \};/);
  const magicBody = magicPrint ? magicPrint[1] : '';
  const clockBody = clockPrint ? clockPrint[1] : '';
  const magicPrintsReveal = magicBody.includes('renderMagicSquare') &&
    magicBody.includes('printReveal') && magicBody.includes('return false');
  const clockPrintsReveal = clockBody.includes('parseTime') &&
    clockBody.includes('renderClock') && clockBody.includes('printReveal') &&
    clockBody.includes('return false');
  const magicWired = /attachSwipeToggle\([\s\S]{0,900}?'magic'[\s\S]{0,400}?printMagic\(text\)/.test(modesSrc);
  const clockWired = /attachSwipeToggle\([\s\S]{0,900}?'clock'[\s\S]{0,400}?printClock\(text\)/.test(modesSrc);
  console.log(magicPrintsReveal && clockPrintsReveal && magicWired && clockWired
    ? '✅ magic square and clock print their reveal from black-screen numbers'
    : '❌ magic square and clock do not read numbers from the black screen');

  // The dark surface must never paint the user's stroke: the screen has to
  // look switched off, not like a drawing pad.
  const swipeStart = modesSrc.indexOf('export function mountSwipeDarkScreen');
  const swipeEnd = modesSrc.indexOf('/* ═══ 6. Keyboard', swipeStart);
  const swipeBody = swipeStart >= 0 && swipeEnd > swipeStart
    ? modesSrc.slice(swipeStart, swipeEnd) : '';
  const inkFree = swipeBody.includes('clearRect') &&
    !/strokeStyle/.test(swipeBody) && !/beginPath/.test(swipeBody);
  console.log(inkFree
    ? '✅ black screen never paints ink while drawing'
    : '❌ black screen still renders visible strokes');

  // ── A Clear control for the output ─────────────────────────
  //
  // Every mode must offer a way to wipe its output, and the button has
  // to be in the mode header next to Print.
  const htmlSrc = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const clearButton = /id="mode-clear"[^>]*>\s*Clear\s*</.test(htmlSrc);
  const clearHook = /\$\('#mode-clear'\)[\s\S]{0,900}?mode\.onClear/.test(appSrc);
  // The black screen itself deliberately has no on-surface Clear button any
  // more (it used to sit in the corner); clearing is done from the mode
  // header.  The `clear` action still exists for the Delete key.
  const darkClear = swipeBody.includes('const clear = () =>');
  console.log(clearButton && clearHook && darkClear
    ? '✅ every mode offers a Clear button for the output'
    : '❌ the output cannot be cleared');

  // The black screen has to hand the recognised text to the mode's own
  // print handler instead of the plain template print.
  const darkScreenTakesOverPrint = swipeBody.includes('if (print)') &&
    swipeBody.includes('print(value)');
  console.log(darkScreenTakesOverPrint
    ? '✅ the black screen can hand the text to the mode’s own printer'
    : '❌ the black screen always prints the plain template');

  // The black screen must cover the whole display, including the safe
  // areas, so no clock or status text shows through.
  const cssSrc = fs.readFileSync(path.join(__dirname, 'src/css/app.css'), 'utf8');
  const darkStart = cssSrc.indexOf('.swipe-dark {');
  const darkEnd = cssSrc.indexOf('}', darkStart);
  const darkCss = darkStart >= 0 ? cssSrc.slice(darkStart, darkEnd) : '';
  const coversSafeArea = darkCss.includes('safe-area-inset-top') &&
    darkCss.includes('safe-area-inset-bottom');
  console.log(coversSafeArea
    ? '✅ black screen covers the safe areas (no clock or status text)'
    : '❌ black screen leaves the safe areas visible');

  // The bottom of the screen must be covered as well.  A fixed `height`
  // (100vh) fought the negative bottom offset, so the home-indicator
  // strip stayed uncovered: the layer has to be sized by its offsets
  // with an automatic height, plus a dynamic-viewport minimum.
  const darkCssFull = cssSrc.slice(darkStart, cssSrc.indexOf('.swipe-dark-canvas', darkStart));
  const darkCoversBottom = !/^\s*height:\s*100vh/m.test(darkCssFull) &&
    /^\s*height:\s*auto/m.test(darkCssFull) &&
    /min-height:\s*100dvh/.test(darkCssFull);
  // The canvas is measured from the layer, not from window.innerHeight
  // (the small viewport on iOS).
  const canvasFromLayer = modesSrc.includes('const rect = layer.getBoundingClientRect()');
  console.log(darkCoversBottom && canvasFromLayer
    ? '✅ black screen covers the bottom of the display too'
    : '❌ black screen leaves the bottom of the display uncovered');

  // The black screen must not restore a stale prediction: the mode's
  // text is read when the screen opens, not cached when the toggle was
  // built.
  const toggleStart = modesSrc.indexOf('export function swipeToggle');
  const toggleEnd = modesSrc.indexOf('function vibrate', toggleStart);
  const toggleBody = toggleStart >= 0 && toggleEnd > toggleStart
    ? modesSrc.slice(toggleStart, toggleEnd) : '';
  const readsTextOnOpen = /const text = currentText\?\.\(\) \?\? ''/.test(toggleBody) &&
    toggleBody.includes('initialText: text');
  console.log(readsTextOnOpen
    ? '✅ the black screen reads the current text when it opens'
    : '❌ the black screen restores a stale prediction');

  // The iOS status bar must stay hidden app-wide.  The view-controller
  // switch overrides UIStatusBarHidden, so it has to be false.
  const plistPath = path.join(__dirname, 'ios/App/App/Info.plist');
  if (fs.existsSync(plistPath)) {
    const plist = fs.readFileSync(plistPath, 'utf8');
    const hidden = /<key>UIStatusBarHidden<\/key>\s*<true\/>/.test(plist);
    const controllerBased = /<key>UIViewControllerBasedStatusBarAppearance<\/key>\s*<false\/>/.test(plist);
    console.log(hidden && controllerBased
      ? '✅ iOS status bar is hidden app-wide'
      : '❌ iOS status bar can reappear over the black screen');
  }

  const revealSrc = fs.readFileSync(path.join(__dirname, 'src/js/reveals.js'), 'utf8');
  const separateModes = modesSrc.includes("id: 'magic'") &&
    modesSrc.includes("id: 'clock'") &&
    modesSrc.includes('magic: magicMode') &&
    modesSrc.includes('clock: clockMode') &&
    !appSrc.includes('secretRevealCard');
  const revealAlgorithms = revealSrc.includes('MAGIC_SLOTS') &&
    revealSrc.includes('export function renderMagicSquare') &&
    revealSrc.includes('export function renderClock');
  const visibleInputs = modesSrc.includes('class: \'field reveal-input\'') &&
    !modesSrc.includes("type: 'password'");
  console.log(separateModes && revealAlgorithms && visibleInputs
    ? '✅ magic square + clock are separate modes with visible inputs'
    : '❌ magic/clock mode wiring missing');

  const { magicSquare, parseTime } = await import('./src/js/reveals.js');
  const g = magicSquare(42, 0);
  const sums = [
    ...g.map(row => row.reduce((a, b) => a + b, 0)),
    ...[0, 1, 2, 3].map(c => g.reduce((a, row) => a + row[c], 0)),
    g.reduce((a, row, i) => a + row[i], 0),
    g.reduce((a, row, i) => a + row[3 - i], 0)
  ];
  const squareOk = sums.every(v => v === 42);
  const timeOk = JSON.stringify(parseTime('9:30')) === '{"hour":9,"minute":30}' &&
    parseTime('2130')?.hour === 21 && parseTime('24:00') === null;
  console.log(squareOk && timeOk    ? '✅ magic-square sums and secret time parsing'
    : `❌ secret reveal math failed: ${JSON.stringify(sums)}`);

  // Every text field must opt out of the iOS predictive bar.  While that
  // bar is up, the system keyboard plays a tick on every keystroke, which
  // is very audible when the app is used in the dark.
  const quietAttrs = ['autocomplete', 'autocorrect', 'autocapitalize', 'spellcheck'];
  const handSrc = fs.readFileSync(path.join(__dirname, 'src/js/hand-capture.js'), 'utf8');
  const quietOk = quietAttrs.every(a =>
    modesSrc.includes(`${a}: `) && appSrc.includes(`${a}: `) && handSrc.includes(`${a}: `));
  const quietInputs =
    (modesSrc.match(/quietField\('/g) || []).length +
    (appSrc.match(/quietField\('/g) || []).length +
    (handSrc.match(/quietField\('/g) || []).length;
  // A text field that is still created with the bare helper would keep the
  // predictive bar (and its tick) alive.
  const bareTextFields = ['modesSrc', 'appSrc', 'handSrc']
    .map(k => {
      const src = { modesSrc, appSrc, handSrc }[k];
      return (src.match(/h\('(?:input|textarea)'\s*,\s*\{[^}]*type:\s*'(?:text|url|search)'/g) || []).length;
    })
    .reduce((a, b) => a + b, 0);
  console.log(quietOk && bareTextFields === 0
    ? `✅ text fields disable the iOS keyboard sounds (${quietInputs} quiet fields)`
    : `❌ text fields still trigger the iOS keyboard sounds (${quietInputs} quiet, ${bareTextFields} bare)`);

  // ── Template field labels (the "i" icon editor) ───────────
  //
  // A label must sit above its own value, must never overlap it, and must
  // never reach into the neighbouring field.  `labelPlacement` is a pure
  // function, so the whole rule set can be checked without a canvas.
  const { labelPlacement } = await import('./src/js/templates.js');
  const labelRules = [];
  for (const cellH of [40, 80, 120, 200, 400, 820]) {
    for (const valueInkH of [12, 32, 60, 120]) {
      for (const valueCapTop of [0, 20, 60, 120, 300]) {
        const cellTop = 40;
        const place = labelPlacement({
          cellTop, cellH,
          valueCapTop: cellTop + valueCapTop,
          valueInkH,
          labelCap: 13, gap: 3,
          minLabelCap: 7
        });
        if (!place) continue;              // a dropped label is safe
        const labelBottom = place.labelBaseline;               // baseline ≈ ink bottom
        const labelTop = place.labelBaseline - place.labelCap;
        const valueTop = cellTop + valueCapTop + place.valueShift;
        const valueBottom = valueTop + valueInkH;
        if (labelBottom > valueTop + 0.01) {
          labelRules.push(`label overlaps value (cellH=${cellH}, ink=${valueInkH})`);
        }
        if (labelTop < cellTop - 0.01) {
          labelRules.push(`label above the cell (cellH=${cellH}, ink=${valueInkH})`);
        }
        if (labelBottom > cellTop + cellH + 0.01) {
          labelRules.push(`label below the cell (cellH=${cellH}, ink=${valueInkH})`);
        }
        if (valueBottom > cellTop + cellH + 0.01) {
          labelRules.push(`value pushed out of the cell (cellH=${cellH}, ink=${valueInkH})`);
        }
        if (place.labelCap < 7 - 0.01) {
          labelRules.push(`label too small to read (${place.labelCap})`);
        }
      }
    }
  }
  console.log(labelRules.length === 0
    ? '✅ template field labels never overlap their value or their cell'
    : `❌ template label placement is wrong: ${labelRules.slice(0, 4).join('; ')}`);

  // The renderer must measure the value's real ink box (not assume the
  // canvas' `middle` baseline is the middle of the ink), or the label
  // ends up on top of the value.
  const tplSrc = fs.readFileSync(path.join(__dirname, 'src/js/templates.js'), 'utf8');
  const measuresInk = tplSrc.includes('function inkBounds') &&
    tplSrc.includes('function valueBaseline') &&
    tplSrc.includes('ink = { capTop: inkBox.top, inkH: inkBox.bottom - inkBox.top }');
  const clipsToCell = tplSrc.includes('ctx.rect(0, cellTop, W, blockH)') &&
    tplSrc.includes('ctx.clip()');
  console.log(measuresInk && clipsToCell
    ? '✅ the renderer measures the value ink and clips the label to its cell'
    : '❌ the renderer does not measure the value ink / clip the label');
} catch (e) {
  console.log('❌ Feature guard check failed:', e.message);
}

// Check if icons were generated
const iconFiles = [
  'assets/icon-192.png',
  'assets/icon-512.png',
  'assets/icon-maskable-512.png'
];

console.log('\n🎨 Checking icons:');
for (const icon of iconFiles) {
  if (fs.existsSync(path.join(__dirname, icon))) {
    const stats = fs.statSync(path.join(__dirname, icon));
    console.log(`✅ ${icon}: ${stats.size} bytes`);
  } else {
    console.log(`❌ ${icon}: Missing`);
  }
}

console.log('\n🖋  Handwriting + thermal pipeline:');
try {
  const { escposRaster, ditherFS, packRasterDithered } = await import('./src/js/printer.js');
  const { CHAR_SETS, BUILTIN_CHARS } = await import('./src/js/hand-alphabet.js');
  const hw = await import('./src/js/handwriting.js');

  // 1-bit framing
  const w = 32, h = 8;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 2; y < 6; y++) for (let x = 4; x < 12; x++) {
    const i = (y * w + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 0;
  }
  const bytes = escposRaster({ width: w, height: h, data });
  const bpr = (w + 7) >> 3;
  // The vendor printBitmap() emits GS v 0 + raster only — no ESC @.  A
  // buffer reset inside an open vendor job aborts the job and swallows
  // the page (connected, but nothing prints).
  const framingOK = bytes[0] === 0x1d && bytes[1] === 0x76 && bytes[2] === 0x30 &&
    bytes.length === 14 + bpr * h &&
    bytes[bytes.length - 1] === 200;
  console.log(framingOK
    ? '✅ ESC/POS raster framing (GS v 0 + deep feed, no reset, no cut)'
    : '❌ ESC/POS raster framing');
  const cutBytes = escposRaster({ width: w, height: h, data }, { cut: true });
  const cutOK = cutBytes.length === 18 + bpr * h &&
    cutBytes[cutBytes.length - 4] === 0x1d && cutBytes[cutBytes.length - 3] === 0x56;
  console.log(cutOK
    ? '✅ the cut command is opt-in (pocket printers cannot cut)'
    : '❌ the cut command is not gated');

  // dithering: paper stays clean, ink is present
  const white = new Float32Array(w * h).fill(255);
  const gray = new Float32Array(w * h).fill(128);
  const blackOf = (mask) => mask.reduce((a, b) => a + b, 0);
  const paperClean = blackOf(ditherFS(white, w, h)) === 0;
  const half = blackOf(ditherFS(gray, w, h)) / (w * h);
  console.log(paperClean ? '✅ white paper dithers to no dots' : '❌ white paper produces speckle');
  console.log(Math.abs(half - 0.5) < 0.2
    ? `✅ mid-gray dithers to ~50% (${(half * 100).toFixed(0)}%)`
    : `❌ mid-gray dither density wrong (${(half * 100).toFixed(0)}%)`);

  // ── Crisp line-art path (304 dpi quality) ──────────────────
  //
  // The Android reference prints through a bare threshold: fast and solid,
  // but aliased.  The web app keeps its supersampled edges and replaces
  // Floyd–Steinberg with a tone-mapped threshold for text/drawings — no
  // dot noise around strokes, which is what made 304 dpi output grainy.
  const { packRasterCrisp, resolveShading, PrinterService } = await import('./src/js/printer.js');
  const crispWhite = packRasterCrisp({ width: 32, height: 8, data: new Uint8ClampedArray(32 * 8 * 4).fill(255) });
  console.log(crispWhite.every(b => b === 0)
    ? '✅ crisp path keeps paper clean (no dither speckle)'
    : '❌ crisp path speckles the paper');

  // Dark gray is solid ink on the crisp path (photos are the dither path).
  const grayData = new Uint8ClampedArray(32 * 8 * 4);
  for (let i = 0; i < grayData.length; i += 4) {
    grayData[i] = grayData[i + 1] = grayData[i + 2] = 100;
    grayData[i + 3] = 255;
  }
  const crispGray = packRasterCrisp({ width: 32, height: 8, data: grayData });
  console.log(crispGray.every(b => b === 0xFF)
    ? '✅ crisp path renders ink tones as solid black'
    : '❌ crisp path drops ink tones');

  // A drawn rectangle stays a clean rectangle: no scattered dots outside it.
  const rectData = new Uint8ClampedArray(576 * 8 * 4).fill(255);
  for (let y = 2; y < 6; y++) for (let x = 10; x < 42; x++) {
    const i = (y * 576 + x) * 4;
    rectData[i] = rectData[i + 1] = rectData[i + 2] = 0;
  }
  const rectPacked = packRasterCrisp({ width: 576, height: 8, data: rectData });
  const bpr576 = 72;
  const rowClean = (y) => {
    for (let b = 0; b < bpr576; b++) {
      const v = rectPacked[y * bpr576 + b];
      const inBlock = y >= 2 && y < 6 && b >= 1 && b <= 5;
      if (inBlock ? v === 0 : v !== 0) return false;
    }
    return true;
  };
  console.log([0, 1, 2, 3, 4, 5, 6, 7].every(rowClean)
    ? '✅ crisp output has solid strokes with no dot fringe'
    : '❌ crisp output is missing stroke mass or fringed');

  // Shading selection: auto = crisp for line art, dither for photos.
  const shadingOk = resolveShading('auto', false) === 'crisp' &&
    resolveShading('auto', true) === 'dither' &&
    resolveShading('crisp', true) === 'crisp' &&
    resolveShading('dither', false) === 'dither' &&
    resolveShading(undefined, false) === 'crisp';
  console.log(shadingOk
    ? '✅ print shading resolves auto/crisp/dither correctly'
    : '❌ print shading resolution wrong');

  const shadingSvc = new PrinterService();
  console.log(shadingSvc.printShading === 'auto' && shadingSvc.snapshot().printShading === 'auto'
    ? '✅ PrinterService defaults to auto shading'
    : '❌ PrinterService shading default wrong');

  // alphabet + engine surface
  const lower = [...'abcdefghijklmnopqrstuvwxyz'].every(c => BUILTIN_CHARS[c]?.strokes?.length);
  console.log(lower ? '✅ built-in alphabet covers a–z' : '❌ built-in alphabet incomplete');
  const api = ['drawHandText', 'measureHand', 'fitHandSize', 'layoutHand', 'saveHand',
    'getHand', 'listHands', 'deleteHand', 'renameHand', 'exportHand', 'importHand',
    'handCoverage', 'renderHandSample'];
  const missing = api.filter(k => typeof hw[k] !== 'function');
  console.log(missing.length === 0
    ? '✅ handwriting engine exports complete'
    : `❌ missing engine exports: ${missing.join(', ')}`);
  const setsProgressive = new Set(CHAR_SETS.quick).size <
    new Set(CHAR_SETS.standard).size &&
    new Set(CHAR_SETS.standard).size <= new Set(CHAR_SETS.full).size;
  console.log(setsProgressive
    ? `✅ character sets tiered (${new Set(CHAR_SETS.quick).size} / ${new Set(CHAR_SETS.standard).size} / ${new Set(CHAR_SETS.full).size})`
    : '❌ character sets are not tiered');

  // The recorded personal hand must ship with the app so web, Android and
  // iOS all write in it without a recording step.  Every glyph keeps the
  // real takes recorded with "Add another way to write this".
  const pre = hw.PRELOADED_HAND;
  const preOK = pre && typeof pre.id === 'string' && pre.chars &&
    Object.keys(pre.chars).length >= 70 &&
    Object.values(pre.chars).every(v => Array.isArray(v) && v.length >= 2 &&
      v.every(g => g.strokes?.length));
  const preVariants = pre?.chars
    ? Math.min(...Object.values(pre.chars).map(v => v.length))
    : 0;
  const preLoaded = hw.listHands().some(h => h.id === hw.PRELOADED_HAND.id);
  const defaultPreloaded = hw.getActiveHandId() === hw.DEFAULT_HAND_ID &&
    hw.DEFAULT_HAND_ID === hw.PRELOADED_HAND.id;
  console.log(preOK && preLoaded && defaultPreloaded
    ? `✅ recorded handwriting is preloaded on every build (${Object.keys(pre.chars).length} glyphs, ${preVariants}+ variants each)`
    : '❌ preloaded handwriting is missing or incomplete');

  // The preload generator must keep every real take recorded with
  // "Add another way to write this", not just the first one.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wonderful-preload-'));
  try {
    const fixture = path.join(tmpDir, 'takes.hand.json');
    const take = (adv, y) => ({
      adv,
      strokes: [[[0, 0, 0.5], [0.5, y, 0.7], [1, 0, 0.5]]]
    });
    fs.writeFileSync(fixture, JSON.stringify({
      id: 'hand_takes_test',
      name: 'Takes Test',
      chars: { A: [take(1.0, -1), take(1.1, -1.1), take(1.2, -0.9)] }
    }));
    const genOut = path.join(tmpDir, 'preload.mjs');
    execSync(`node ${path.join(__dirname, 'tools/make-preload.mjs')} ${fixture} --out ${genOut}`, {
      cwd: __dirname, stdio: 'pipe'
    });
    const genSrc = fs.readFileSync(genOut, 'utf8');
    const rawMatch = genSrc.match(/const RAW = (\{.*\});/);
    const raw = rawMatch ? JSON.parse(rawMatch[1]) : null;
    const keptTakes = raw?.chars?.A?.length === 3;
    console.log(keptTakes
      ? '✅ preload generator keeps all 3 recorded takes as real variants'
      : '❌ preload generator dropped recorded variants');
  } catch (err) {
    console.log('❌ preload generator test failed:', err.message);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
} catch (e) {
  console.log('❌ Handwriting pipeline test failed:', e.message);
}

/* ── Swipe gesture recognition (dark-screen input) ────────── */
console.log('\n✍️  Swipe gesture recognition:');
try {
  const { GESTURE_CHARS, recognizeGesture } = await import('./src/js/gesture-recognizer.js');
  const { BUILTIN_CHARS } = await import('./src/js/hand-alphabet.js');

  let seed = 123456789;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  /**
   * Draws a glyph the way a finger would.
   *
   * The stroke is subdivided into several segments and each segment is
   * displaced perpendicular to its own direction, so corners and tips
   * survive but the path wobbles.  Every noise magnitude is given as a
   * percentage of the glyph height, because the built-in glyph space is
   * only 1.4 units tall — absolute offsets would be meaningless.
   */
  const drawStroke = (points, wobble, jitter) => {
    if (points.length < 2) return points.map(p => [p[0], p[1]]);
    const out = [[points[0][0], points[0][1]]];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const nx = -(b[1] - a[1]), ny = (b[0] - a[0]);
      const nl = Math.hypot(nx, ny) || 1;
      const off = (rand() * 2 - 1) * wobble;
      const jx = (rand() * 2 - 1) * jitter;
      const jy = (rand() * 2 - 1) * jitter;
      out.push([
        (a[0] + b[0]) / 2 + nx / nl * off + jx,
        (a[1] + b[1]) / 2 + ny / nl * off + jy
      ]);
      // the segment endpoint must survive, or the glyph loses its tips
      out.push([b[0], b[1]]);
    }
    return out;
  };

  const glyphHeight = (ch) => {
    const ys = BUILTIN_CHARS[ch].strokes.flat().map(p => p[1]);
    return Math.max(...ys) - Math.min(...ys) || 1;
  };

  /**
   * @param {string} ch
   * @param {object} cfg noise levels as a fraction of the glyph height
   */
  const synth = (ch, cfg = {}) => {
    const {
      wobblePct = 0, jitterPct = 0, rotPct = 0,
      xScalePct = 0, yScalePct = 0, split = 0, rev = 0, merge = false
    } = cfg;

    const H = glyphHeight(ch);
    const wobble = wobblePct * H;
    const jitter = jitterPct * H;

    let raw = BUILTIN_CHARS[ch].strokes.map(s => drawStroke(s, wobble, jitter));
    if (merge) raw = [raw.flat()];
    if (rand() < rev) raw = raw.slice().reverse();
    if (rand() < split) {
      const k = Math.floor(rand() * raw.length);
      const s = raw[k];
      if (s.length > 4) {
        const cut = 2 + Math.floor(rand() * (s.length - 2));
        raw.splice(k, 1, s.slice(0, cut), s.slice(cut));
      }
    }

    const flat = raw.flat();
    const xs = flat.map(p => p[0]), ys = flat.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const size = 220 / Math.max(w, h, 0.05);
    const angle = (rand() * 2 - 1) * rotPct;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const sx = size * (1 + (rand() * 2 - 1) * xScalePct);
    const sy = size * (1 + (rand() * 2 - 1) * yScalePct);
    const ox = 80 + rand() * 120, oy = 300 + rand() * 200;
    return raw.map(stroke => stroke.map(([x, y]) => {
      const px = x * sx, py = y * sy;
      return [ox + px * ca - py * sa, oy + px * sa + py * ca];
    }));
  };

  /** Runs a profile and returns { rate, misses }. */
  const profile = (label, cfg, iterations, threshold, minRate) => {
    let ok = 0, total = 0;
    const misses = [];
    for (const ch of GESTURE_CHARS) {
      for (let i = 0; i < iterations; i++) {
        const result = recognizeGesture(synth(ch, cfg), { minSwipe: 10000 });
        total++;
        if (result?.char === ch) ok++;
        else if (misses.length < 8) misses.push(`${ch}→${result?.char}`);
      }
    }
    const rate = ok / total;
    console.log(rate >= minRate
      ? `✅ ${(rate * 100).toFixed(0)}% ${label}`
      : `❌ ${label} recall too low (${(rate * 100).toFixed(0)}%): ${misses.join(', ')}`);
    return rate;
  };

  // Clean, but with the same subdivision a finger produces: the tips and
  // corners of every glyph must survive.
  profile('of cleanly drawn letters recognised',
    {}, 8, 0.98, 0.98);

  // Ordinary handwriting: a few percent of wobble, a slight tilt and a
  // squashed or stretched shape.
  profile('of ordinary handwriting recognised',
    { wobblePct: 0.05, jitterPct: 0.015, rotPct: 0.08, xScalePct: 0.12, yScalePct: 0.12 },
    8, 0.95, 0.95);

  // Sloppy drawing on a moving bus: heavy wobble and a wide tilt.
  profile('of sloppy drawing recognised',
    { wobblePct: 0.12, jitterPct: 0.04, rotPct: 0.18, xScalePct: 0.22, yScalePct: 0.22 },
    8, 0.88, 0.88);

  // An extra pen lift anywhere in the glyph must not break the match:
  // people write E as four lines and B in one flowing motion.
  profile('of letters with an extra pen lift recognised',
    { wobblePct: 0.05, jitterPct: 0.015, rotPct: 0.08, xScalePct: 0.12, yScalePct: 0.12, split: 1 },
    8, 0.9, 0.9);

  // The stroke order must not matter: the matcher compares point clouds.
  profile('of letters with the strokes reordered recognised',
    { wobblePct: 0.05, jitterPct: 0.015, rotPct: 0.08, rev: 1 },
    8, 0.95, 0.95);

  const line = (x0, x1) => [[[x0, 300], [x1, 300]]];
  const space = recognizeGesture(line(40, 260), { minSwipe: 100 });
  const back = recognizeGesture(line(260, 40), { minSwipe: 100 });
  console.log(space?.char === ' ' && back?.char === '\b'
    ? '✅ horizontal swipes map to space / backspace'
    : '❌ swipe shortcuts are not recognised');
} catch (e) {
  console.log('❌ Swipe gesture test failed:', e.message);
}

/* ── Digital ink fallback (ML Kit bridge on Android) ──────── */
console.log('\n🖊  Digital ink recognition:');
try {
  const ink = await import('./src/js/digital-ink.js');
  const src = await (await import('node:fs/promises')).readFile('./src/js/digital-ink.js', 'utf8');
  const nativeReady = /DigitalInk/.test(src) && /recognizeInk/.test(src) &&
    /prepareDigitalInk/.test(src);
  console.log(nativeReady
    ? '✅ digital ink exposes the ML Kit bridge and the local fallback'
    : '❌ digital ink bridge missing');

  // No Capacitor bridge in Node: recognition must fall back to the bundled
  // template matcher instead of throwing.
  const fallback = await ink.recognizeInk([[[100, 300], [140, 180], [180, 300]]]);
  console.log(fallback?.char && fallback.source === 'gesture'
    ? '✅ digital ink falls back to the local recogniser on the web/iOS build'
    : '❌ digital ink did not fall back to the local recogniser');

  // When the native bridge is present, ML Kit may answer with a whole word.
  // That word must be kept (that context is what makes the reference app
  // accurate) and only filtered by the mode's alphabet.
  const realWindow = globalThis.window;
  globalThis.window = {
    Capacitor: {
      Plugins: {
        DigitalInk: {
          recognize: async ({ strokes }) => {
            const wide = JSON.stringify(strokes);
            return { candidates: [{ text: wide.includes('9') ? '9:30' : 'HELLO' }] };
          }
        }
      }
    }
  };
  let seen = null;
  globalThis.window = {
    Capacitor: {
      Plugins: {
        DigitalInk: {
          recognize: async (payload) => {
            seen = payload;
            // Two ranked candidates: the digits-only caller must skip past
            // the word and take "930".
            return { candidates: [{ text: 'HELLO' }, { text: '9:30' }] };
          }
        }
      }
    }
  };
  const word = await ink.recognizeInk(
    [[[10, 300], [20, 180], [30, 300]]],
    { preContext: 'the quick fox 0123456789', writingWidth: 390, writingHeight: 844 }
  );
  const contextOk = seen &&
    seen.preContext === 'quick fox 0123456789' &&    // capped to 20 chars
    seen.writingWidth === 390 && seen.writingHeight === 844;
  const digits = await ink.recognizeInk(
    [[[10, 300], [11, 299], [12, 300], [13, 301], [14, 300], [15, 299], [16, 300], [17, 301], [18, 300], [19, 300]]],
    { alphabet: '0123456789' }
  );
  globalThis.window = realWindow;
  console.log(word?.source === 'mlkit' && word.text === 'HELLO'
    ? '✅ ML Kit word results are preserved instead of cut to one letter'
    : `❌ ML Kit word result lost (${word?.text})`);
  console.log(contextOk && digits?.text === '930'
    ? '✅ pre-context and writing area reach ML Kit; alphabets filter word results'
    : `❌ ML Kit context wrong (ctx=${!!contextOk}, digits=${digits?.text})`);
} catch (e) {
  console.log('❌ Digital ink test failed:', e.message);
}

/* ── Printer connectivity (ff00 BLE profile / SPP routing) ── */
try {
  const p = await import('./src/js/printer.js');
  const needed = [
    'PrinterService', 'BLE_SERVICE', 'BLE_NOTIFY_A', 'BLE_NOTIFY_B',
    'BLE_NAME_PREFIXES', 'isBlePrinterName', 'transportForName',
    'batteryQuery', 'setShutTime', 'printerStatus', 'selfTest',
    'escposRaster', 'tsplBitmap'
  ];
  const missingExports = needed.filter(k => !(k in p));
  console.log(missingExports.length === 0
    ? '✅ printer connectivity exports complete'
    : `❌ missing printer exports: ${missingExports.join(', ')}`);

  const uuidOk = p.BLE_SERVICE === '0000ff00-0000-1000-8000-00805f9b34fb' &&
    p.BLE_NOTIFY_A === '0000ff03-0000-1000-8000-00805f9b34fb' &&
    p.BLE_NOTIFY_B === '0000ff01-0000-1000-8000-00805f9b34fb';
  console.log(uuidOk ? '✅ BLE UUIDs match the ff00 profile (ff00 / ff03 / ff01)'
    : '❌ BLE UUIDs do not match the ff00 profile');

  const routeOk = p.isBlePrinterName('L2_0099123') && p.isBlePrinterName('A80_5F3A') &&
    !p.isBlePrinterName('Nexa_7CA2') &&
    p.transportForName('L11_BT') === 'ble' &&
    p.transportForName('Nexa_7CA2') === 'serial';
  console.log(routeOk ? '✅ transport routing splits BLE families from SPP'
    : '❌ transport routing is inconsistent');

  // ── The vendor 10 FF commands must never reach an unknown printer ──
  //
  // The `10 FF xx` bytes (auto power-off, density, battery) are
  // proprietary to the reference printer families.  On any other printer
  // they are read as a shutdown command and the printer switches itself
  // off the moment it is connected — which is what happened to the
  // Seznik Nexa Pocket.
  const vendorGateOk = typeof p.isVendorCommandPrinter === 'function' &&
    p.isVendorCommandPrinter('SEZNIK NEXA POCKET') === true &&
    p.isVendorCommandPrinter('Seznik Nexa') === true &&
    p.isVendorCommandPrinter('MXW') === false &&
    p.isVendorCommandPrinter('A80') === true &&
    p.isVendorCommandPrinter('L2') === true;
  console.log(vendorGateOk
    ? '✅ the 10 FF control commands are gated on the printer name'
    : '❌ the 10 FF commands may be sent to a printer that reads them as a shutdown');

  // The battery query was hardware-verified on a Seznik Nexa_7CA2 by the
  // reference implementation, so the family speaks the 10 FF protocol.
  console.log(p.isVendorCommandPrinter('Nexa_7CA2') === true
    ? '✅ the Seznik/Nexa family is on the vendor list'
    : '❌ the Seznik/Nexa family is missing from the vendor list');

  // The gate must be the NAME only — the ff00 service UUID is shared by
  // many unrelated printers and proves nothing.
  const vendorSrc = await (await import('node:fs/promises')).readFile('./src/js/printer.js', 'utf8');
  const nameOnlyGate = /this\.isVendorPrinter = isVendorCommandPrinter\(this\.deviceName\)/.test(vendorSrc) &&
    !/isVendorPrinter\s*=\s*hasVendorService/.test(vendorSrc);
  console.log(nameOnlyGate
    ? '✅ the vendor gate ignores the shared ff00 service UUID'
    : '❌ the vendor gate still trusts the ff00 service UUID');

  // The auto power-off timer must never be written on connect: writing
  // it is what powered the printer off.
  const noAutoShutOnConnect =
    !/this\.send\(setShutTime\(this\.autoShutMinutes\)\)/.test(
      vendorSrc.slice(vendorSrc.indexOf('_afterConnect()'), vendorSrc.indexOf('_afterConnect()') + 1400)) ||
    /autoShutMinutes > 0/.test(vendorSrc);
  console.log(noAutoShutOnConnect
    ? '✅ the auto power-off timer is not written on connect'
    : '❌ the app still writes the auto power-off timer on connect');

  const svc = new p.PrinterService();
  const shutOk = svc.autoShutMinutes === 0 && svc.remembered === null;
  console.log(shutOk ? '✅ PrinterService starts disconnected with clean state'
    : '❌ PrinterService initial state wrong');

  // Android Chrome has no `service.characteristics`; enumerating it throws
  // "service.characteristics is not iterable".  The code must use the async
  // standard API instead.
  const printerSrc = await (await import('node:fs/promises')).readFile('./src/js/printer.js', 'utf8');
  const charsApiOk = printerSrc.includes('getCharacteristics') &&
    !/for\s*\(\s*const\s+\w+\s+of\s+service\.characteristics\s*\)/.test(printerSrc);
  console.log(charsApiOk
    ? '✅ BLE discovery uses getCharacteristics() (Android-safe)'
    : '❌ BLE discovery iterates service.characteristics (throws on Android)');

  // ── The native iOS scan must not be service-filtered ───────
  //
  // CoreBluetooth's scanForPeripherals(withServices:) only reports
  // peripherals that advertise the given service.  Filtering by ff00 hid
  // every printer on a different service UUID, so "Scan for printers"
  // came up empty and the Seznik Nexa Pocket was never listed.
  const bleSrc = await (await import('node:fs/promises')).readFile('./src/js/ble-capacitor.js', 'utf8');
  const reqMatch = bleSrc.match(/async requestDevice\(options = \{\}\) \{([\s\S]*?)\n  \},/);
  const reqBody = reqMatch ? reqMatch[1] : '';
  const noServiceFilter = !/request\.services\s*=/.test(reqBody);
  const listMode = /request\.displayMode\s*=\s*'list'/.test(reqBody);
  console.log(noServiceFilter && listMode
    ? '✅ the native scan shows every nearby device (no service filter)'
    : '❌ the native scan is still filtered by service');

  // The GATT tree is only complete after an explicit discovery on iOS.
  const discovers = bleSrc.includes('discoverServices') &&
    bleSrc.includes('await client.discoverServices');
  console.log(discovers
    ? '✅ the native build discovers the GATT tree before reading it'
    : '❌ the native build reads the GATT tree without discovering it');

  // CoreBluetooth reports 16-bit UUIDs short ("ff02"), so the write
  // characteristic must be matched in both forms.
  const shortUuidOk = printerSrc.includes("'ff02'") && printerSrc.includes("'0000ff02'");
  console.log(shortUuidOk
    ? '✅ the write characteristic is matched in short and long UUID form'
    : '❌ the write characteristic is only matched in the long UUID form');

  // iOS CoreBluetooth silently drops write-without-response calls when the
  // peripheral's buffer fills; one dropped chunk corrupts the raster and
  // resets the printer.  The native build must prefer ACKed writes.
  const wt = p.chooseWriteType;
  const writeTypeOk = typeof wt === 'function' &&
    wt({ noResp: true, withResp: true, native: true }) === 'withresp' &&
    wt({ noResp: true, withResp: true, native: false }) === 'noresp' &&
    wt({ noResp: true, withResp: false, native: true }) === 'noresp' &&
    wt({ noResp: false, withResp: true, native: false }) === 'withresp' &&
    wt({ noResp: false, withResp: false, native: false }) === 'fallback';
  console.log(writeTypeOk
    ? '✅ the native build prefers ACKed (with-response) writes to avoid drops'
    : '❌ write-type choice wrong for the native iOS link');
} catch (e) {
  console.log('❌ Printer connectivity test failed:', e.message);
}

/* ── Print transport quality (speed, dedup, paper length) ─── */
console.log('\n🖨  Print transport quality:');
try {
  const p = await import('./src/js/printer.js');
  const { PAPER } = await import('./src/js/templates.js');
  const compact = PAPER.reveal &&
    PAPER.reveal.h <= PAPER.receipt.h * 0.7;
  console.log(compact
    ? `✅ reveal paper is compact (${PAPER.reveal.w}×${PAPER.reveal.h} vs receipt ${PAPER.receipt.h})`
    : '❌ reveal paper still full receipt length');

  const widthOk = p.MAX_PRINT_WIDTH === 608 &&
    p.PRINT_WIDTH_CHOICES.length === 3 &&
    p.PRINT_WIDTH_CHOICES[0] === 384 &&
    p.PRINT_WIDTH_CHOICES[1] === 576 && p.PRINT_WIDTH_CHOICES[2] === 608 &&
    typeof p.isCompactHeadPrinter === 'function';
  console.log(widthOk
    ? '✅ print widths stay inside the head (384 pocket / 576 / 608 dots)'
    : '❌ print width choices exceed the 2-inch head');

  // Downscale must be an exact area average, not a nearest-neighbour resize.
  const four = new Uint8ClampedArray(4 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const i = (y * 4 + x) * 4;
      const v = x < 2 ? 0 : 255;
      four[i] = four[i + 1] = four[i + 2] = v;
      four[i + 3] = 255;
    }
  }
  const halved = p.scaleImageData({ width: 4, height: 4, data: four }, 2, 2);
  const px = (x, y) => halved.data[(y * 2 + x) * 4];
  console.log(px(0, 0) === 0 && px(1, 0) === 255
    ? '✅ 304 dpi downscale uses a clean area-average filter'
    : `❌ downscale produced ${px(0, 0)} / ${px(1, 0)} instead of 0 / 255`);

  const blank = (w, h) => ({
    width: w, height: h,
    data: new Uint8ClampedArray(w * h * 4).fill(255)
  });
  const makePrinter = (chunk) => {
    const svc = new p.PrinterService();
    svc.state = 'connected';
    svc.printWidthDots = 576;
    svc._bleChunkSize = chunk;
    svc._writeDelayMs = 0;
    svc._preferNoResponse = true;
    const chunks = [];
    svc._writeChar = {
      properties: { writeWithoutResponse: true },
      writeValueWithoutResponse: async (bytes) => { chunks.push(bytes.length); }
    };
    return { svc, chunks };
  };

  // Vendor jobs are now sent in protocol segments with firmware settle
  // gaps, so a fixed 100-400 ms sleep only captures the first segment.
  // Wait until the queue has actually drained instead.
  const idle = async (svc, ms = 6000) => {
    const start = Date.now();
    while ((svc._pumping || svc._queue.length) && Date.now() - start < ms) {
      await new Promise(r => setTimeout(r, 10));
    }
    await new Promise(r => setTimeout(r, 20));
  };

  const fast = makePrinter(180);
  fast.svc.printImage(blank(576, 40));
  await new Promise(r => setTimeout(r, 400));
  const sentBytes = fast.chunks.reduce((a, b) => a + b, 0);
  const wideChunks = Math.max(...fast.chunks, 0);
  // A 576-dot, 40-row page is ~2.9 KB.  At the negotiated 180-byte payload
  // it takes ~17 writes instead of 146 twenty-byte writes on iOS.
  console.log(wideChunks === 180 && sentBytes > 2000 && fast.chunks.length <= 20
    ? `✅ BLE uses the negotiated 180-byte payload (${fast.chunks.length} writes)`
    : `❌ BLE chunking wrong (${wideChunks} B, ${fast.chunks.length} writes)`);

  // The negotiated MTU is respected: a 20-byte payload must never receive
  // a 180-byte write, even if a stale setting says otherwise.
  const smallMtu = makePrinter(180);
  smallMtu.svc._writeChar.maxValueLength = 20;
  const smallChunks = [];
  smallMtu.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    smallChunks.push(bytes.length);
  };
  smallMtu.svc.printImage(blank(576, 8));
  await new Promise(r => setTimeout(r, 200));
  console.log(smallChunks.length > 0 && Math.max(...smallChunks) <= 20
    ? `✅ a 20-byte MTU payload caps writes at 20 bytes (${Math.max(...smallChunks)} B)`
    : `❌ MTU cap ignored (${Math.max(...smallChunks, 0)} B)`);

  const clamp = makePrinter(120);
  clamp.svc.printWidthDots = 960;             // stale setting from V1.5.0
  const clampBytes = [];
  clamp.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    clampBytes.push(Uint8Array.from(bytes));
  };
  clamp.svc.printImage(blank(1152, 10));
  await new Promise(r => setTimeout(r, 120));
  // An unknown printer gets a bare ESC/POS page: GS v 0 at 0-3, then
  // bytes-per-row (low, high) at offsets 4-5.
  const clampJob = new Uint8Array(clampBytes.reduce((a, w) => a + w.length, 0));
  let co = 0;
  for (const w of clampBytes) { clampJob.set(w, co); co += w.length; }
  const bpr = clampJob.length > 5 ? (clampJob[4] | (clampJob[5] << 8)) : 0;
  console.log(bpr === 76
    ? '✅ a saved 960-dot width is clamped to the 608-dot head'
    : `❌ width clamp wrong (${bpr * 8} dots)`);

  // An unknown printer must not receive the vendor 10 FF job wrapper: those
  // bytes are read as a shutdown by some firmware.
  const hasVendorFrame = clampJob.some((b, i) =>
    b === 0x10 && clampJob[i + 1] === 0xFF && clampJob[i + 2] === 0xF1);
  console.log(!hasVendorFrame
    ? '✅ unknown printers get a bare ESC/POS page (no 10 FF shutdown bytes)'
    : '❌ unknown printer still receives the vendor job wrapper');

  // A page is one raster command.  Splitting it into bands made the motor
  // stop and restart every few millimetres and printed as fragments/gaps.
  const whole = makePrinter(120);
  const wholeWrites = [];
  whole.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    wholeWrites.push(Uint8Array.from(bytes));
  };
  whole.svc.printImage(blank(576, 300));
  await idle(whole.svc);
  const wholeJob = new Uint8Array(wholeWrites.reduce((a, w) => a + w.length, 0));
  let wo = 0;
  for (const w of wholeWrites) { wholeJob.set(w, wo); wo += w.length; }
  let rasterHeaders = 0;
  for (let i = 0; i + 4 <= wholeJob.length; i++) {
    if (wholeJob[i] === 0x1D && wholeJob[i + 1] === 0x76 &&
        wholeJob[i + 2] === 0x30 && wholeJob[i + 3] === 0x00) rasterHeaders++;
  }
  const feedCount = (wholeJob.reduce((n, b, i) =>
    n + (b === 0x1B && wholeJob[i + 1] === 0x4A ? 1 : 0), 0));
  console.log(rasterHeaders === 1 && feedCount === 1
    ? '✅ a page is sent as one continuous raster (no fragment bands)'
    : `❌ raster framing wrong (${rasterHeaders} headers, feed=${feedCount})`);

  // The Settings override must be able to force either framing.
  const frameSvc = new p.PrinterService();
  frameSvc.jobFraming = 'vendor';
  const forcedVendor = frameSvc.usesVendorJob();
  frameSvc.jobFraming = 'standard';
  frameSvc.isVendorPrinter = true;
  const forcedStandard = frameSvc.usesVendorJob();
  frameSvc.jobFraming = 'auto';
  const autoVendor = frameSvc.usesVendorJob();
  console.log(forcedVendor && !forcedStandard && autoVendor
    ? '✅ Job framing override can force vendor or standard pages'
    : `❌ job framing override wrong (${forcedVendor}/${forcedStandard}/${autoVendor})`);

  // Seznik Nexa Pocket is a 304 dpi, 2-inch head: it must keep the full
  // 576-dot page (72 bytes/row), not be treated as a 203 dpi 384-dot device.
  const nexa = makePrinter(120);
  nexa.svc.deviceName = 'SEZNIK NEXA POCKET';
  nexa.svc.isVendorPrinter = true;
  nexa.svc.printWidthDots = 576;
  const nexaBytes = [];
  nexa.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    nexaBytes.push(Uint8Array.from(bytes));
  };
  nexa.svc.printImage(blank(576, 10));
  await idle(nexa.svc);
  const nexaJob = new Uint8Array(nexaBytes.reduce((a, w) => a + w.length, 0));
  let no = 0;
  for (const w of nexaBytes) { nexaJob.set(w, no); no += w.length; }
  const nbpr = nexaJob.length > 26 ? (nexaJob[25] | (nexaJob[26] << 8)) : 0;
  const nexaNotCompact = typeof p.isCompactHeadPrinter === 'function' &&
    !p.isCompactHeadPrinter('SEZNIK NEXA POCKET') &&
    !p.isCompactHeadPrinter('Nexa_7CA2');
  console.log(nexaNotCompact && nbpr === 72
    ? '✅ Seznik Nexa Pocket keeps its 576-dot / 304 dpi page (72 bytes/row)'
    : `❌ Seznik Nexa width handling wrong (${nbpr * 8} dots)`);

  // Only genuine 384-dot 203 dpi families are clamped.
  const compactPrinter = makePrinter(120);
  compactPrinter.svc.deviceName = 'PERIPAGE_A6';
  compactPrinter.svc.printWidthDots = 576;
  const compactBytes = [];
  compactPrinter.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    compactBytes.push(Uint8Array.from(bytes));
  };
  compactPrinter.svc.printImage(blank(576, 10));
  await idle(compactPrinter.svc);
  const compactJob = new Uint8Array(compactBytes.reduce((a, w) => a + w.length, 0));
  let po = 0;
  for (const w of compactBytes) { compactJob.set(w, po); po += w.length; }
  const cbpr = compactJob.length > 5 ? (compactJob[4] | (compactJob[5] << 8)) : 0;
  const compactFlag = p.isCompactHeadPrinter('PERIPAGE_A6') &&
    p.isCompactHeadPrinter('MXW_Pocket') &&
    !p.isCompactHeadPrinter('A80');
  console.log(compactFlag && cbpr === 48
    ? '✅ known 203 dpi pocket printers are driven at 384 dots (48 bytes/row)'
    : `❌ compact head handling wrong (${cbpr * 8} dots)`);

  // A generic 58 mm printer rarely advertises a recognisable vendor name.
  // These common families must still get the 384-dot page; a 576-dot raster
  // overruns their line buffer and the printer resets after the first line.
  const genericPocket = ['GOOJPRT PT-210', 'MTP-II', 'HM-10', 'PJ-58']
    .every(n => p.isCompactHeadPrinter(n));
  console.log(genericPocket
    ? '✅ generic 58 mm families are driven at the 384-dot head'
    : '❌ generic 58 mm printer names are not detected');

  // An unrecognised 2-inch printer must keep the full 576-dot page.  Falling
  // back to 384 made the printed text visibly small.
  const unknownName = makePrinter(120);
  unknownName.svc.deviceName = 'M02';
  unknownName.svc.printWidthDots = 576;
  const unknownBytes = [];
  unknownName.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    unknownBytes.push(Uint8Array.from(bytes));
  };
  unknownName.svc.printImage(blank(576, 10));
  await idle(unknownName.svc);
  const unknownJob = new Uint8Array(unknownBytes.reduce((a, w) => a + w.length, 0));
  let uo = 0;
  for (const w of unknownBytes) { unknownJob.set(w, uo); uo += w.length; }
  const ubpr = unknownJob.length > 5 ? (unknownJob[4] | (unknownJob[5] << 8)) : 0;
  console.log(ubpr === 72
    ? '✅ an unknown printer keeps the full 576-dot page (no tiny font)'
    : `❌ unknown printer width wrong (${ubpr * 8} dots)`);

  // ── Vendor job framing ───────────────────────────────────
  //
  // The vendor SDK wraps every page: setDensity, a 12-NUL wake burst,
  // `10 FF F1 03` job open before the raster and `10 FF F1 45` after it.
  // A bare raster outside an open job resets the BLE firmware — the
  // printer switches itself off the moment Print is pressed.
  const frame = makePrinter(20);
  frame.svc.deviceName = 'SEZNIK NEXA POCKET';
  frame.svc.isVendorPrinter = true;
  frame.svc.printWidthDots = 576;
  const jobWrites = [];
  frame.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    jobWrites.push(Uint8Array.from(bytes));
  };
  frame.svc.printImage(blank(576, 8));
  await idle(frame.svc);
  const job = new Uint8Array(jobWrites.reduce((a, w) => a + w.length, 0));
  let o = 0;
  for (const w of jobWrites) { job.set(w, o); o += w.length; }
  const jobHead = job[0] === 0x10 && job[1] === 0xFF &&
    job[2] === 0xF1 && job[3] === 0x03 &&                 // job open first
    job[4] === 0 && job[15] === 0 &&                      // 12 NUL wake
    job[16] === 0x10 && job[17] === 0xFF && job[18] === 0x10 &&
    job[19] === 0x00 && job[20] >= 0 && job[20] <= 2;     // density last
  const jobTail = job.length >= 7 &&
    job[job.length - 7] === 0x1B && job[job.length - 6] === 0x4A &&
    job[job.length - 5] === 200 &&
    job[job.length - 4] === 0x10 && job[job.length - 3] === 0xFF &&
    job[job.length - 2] === 0xF1 && job[job.length - 1] === 0x45;
  const rasterAt = job[21] === 0x1D && job[22] === 0x76 &&
    job[23] === 0x30 && job[24] === 0x00;
  console.log(jobHead && jobTail && rasterAt
    ? '✅ every page is wrapped: job open + wake + density, GS v 0 page, feed, job close'
    : `❌ job framing wrong (head=${jobHead}, tail=${jobTail}, raster=${rasterAt})`);

  // The firmware density range is 0..2; the Settings UI's "Dark" (3) must
  // be mapped to 2, never sent as the out-of-range 3.
  const dLight = p.setDensity(0), dNormal = p.setDensity(1), dDark = p.setDensity(3);
  console.log(dLight[4] === 0 && dNormal[4] === 1 && dDark[4] === 2
    ? '✅ print density is mapped to the firmware range (0 light … 2 dark)'
    : `❌ density range wrong (${dLight[4]}/${dNormal[4]}/${dDark[4]})`);
  const feed = p.paperFeed(80);
  console.log(p.PRINT_FEED_DOTS === 200 && feed.length === 3 &&
      feed[0] === 0x1B && feed[1] === 0x4A && feed[2] === 80
    ? '✅ the raster and the paper feed are separate protocol segments'
    : '❌ paper feed builder wrong');

  const gapCfg = p.JOB_GAPS || {};
  console.log(p.BLE_NO_RESP_CHUNK === 128 && p.BLE_NO_RESP_DELAY === 6 &&
      p.BLE_ACK_DELAY >= 8 && gapCfg.raster >= 1500 &&
      gapCfg.wake >= 200 && gapCfg.enable >= 200 && gapCfg.density >= 150
    ? '✅ reference pacing: 128 B / 6 ms, ACKed 10 ms, 2 s raster drain'
    : '❌ reference pacing constants missing');

  // printText must also avoid the cut bytes unless the user opts in.
  const textSvc = new p.PrinterService();
  textSvc.state = 'connected';
  textSvc.cutPaper = false;
  let textBytes = null;
  textSvc.send = (b) => { textBytes = Uint8Array.from(b); return true; };
  textSvc.printText('hi');
  const hasEscV = textBytes && textBytes.some((b, i) =>
    b === 0x1d && textBytes[i + 1] === 0x56);
  console.log(!hasEscV
    ? '✅ plain text printing does not send a cut command'
    : '❌ plain text printing still sends GS V');

  const dedup = makePrinter(180);
  const img = blank(576, 8);
  dedup.svc.printImage(img);
  await idle(dedup.svc);
  const writesAfterFirst = dedup.chunks.length;
  // Fresh handwriting jitter changes the bytes but not the page layout.
  const jittered = blank(576, 8);
  for (let i = (2 * 576 + 10) * 4; i < (2 * 576 + 14) * 4; i += 4) {
    jittered.data[i] = jittered.data[i + 1] = jittered.data[i + 2] = 0;
  }
  const accepted = dedup.svc.printImage(jittered);
  // The real duplicate fires while the first page is still in flight.
  await new Promise(r => setTimeout(r, 80));
  console.log(accepted === true && dedup.chunks.length === writesAfterFirst
    ? '✅ duplicate iOS print triggers are ignored (jitter-tolerant)'
    : '❌ duplicate print was sent again');
  await idle(dedup.svc);

  const keyed = makePrinter(180);
  const pageA = blank(576, 8);
  keyed.svc.printImage(pageA, { key: 'tpl:A' });
  await idle(keyed.svc);
  const keyedWrites = keyed.chunks.length;
  const blocked = keyed.svc.printImage(blank(576, 8), { key: 'tpl:A' });
  await idle(keyed.svc);
  console.log(blocked === true && keyed.chunks.length === keyedWrites
    ? '✅ page key suppresses a repeated print even with a fresh render'
    : '❌ page key did not suppress the repeat');

  const other = blank(576, 8);
  for (let i = (2 * 576 + 100) * 4; i < (4 * 576 + 400) * 4; i += 4) {
    other.data[i] = other.data[i + 1] = other.data[i + 2] = 0;
  }
  const changed = keyed.svc.printImage(other, { key: 'tpl:B' });
  await idle(keyed.svc);
  console.log(changed === true && keyed.chunks.length > keyedWrites
    ? '✅ a different prediction still prints immediately'
    : '❌ a different page was wrongly suppressed');

  // The negotiated payload is honoured even when a stale larger chunk is
  // cached from an earlier connection.
  const retry = makePrinter(120);
  retry.svc.printImage(blank(576, 8));
  await idle(retry.svc);
  console.log(retry.chunks.length > 0 && Math.max(...retry.chunks) <= 120 &&
      retry.svc.state === 'connected'
    ? '✅ writes honour the negotiated chunk size'
    : `❌ oversized write slipped through (${Math.max(...retry.chunks, 0)} B)`);

  const pace = makePrinter(180).svc;
  pace.transport = 'ble';
  pace._writeDelayMs = 2;
  pace._degradePacing();
  console.log(pace._bleChunkSize === 20 && pace._writeDelayMs === 4
    ? '✅ dropped link backs off to safer pacing (20 B / 4 ms)'
    : `❌ pacing backoff wrong (${pace._bleChunkSize} B / ${pace._writeDelayMs} ms)`);

  // The auto-shutdown timer lives in RAM and is lost when the printer is
  // powered off, so the firmware falls back to its own (much shorter)
  // default.  It must be re-sent on every connect or the printer shuts down
  // before the time the user chose.
  const shut = new p.PrinterService();
  shut.state = 'connected';
  shut.deviceName = 'SEZNIK NEXA POCKET';
  shut.isVendorPrinter = true;
  shut.autoShutMinutes = 30;
  const shutBytes = [];
  shut._writeChar = {
    properties: { writeWithoutResponse: true },
    writeValueWithoutResponse: async (b) => { shutBytes.push(Uint8Array.from(b)); }
  };
  shut._afterConnect();
  await new Promise(r => setTimeout(r, 2700));
  const shutCmd = shutBytes.find(b => b[0] === 0x10 && b[1] === 0xFF && b[2] === 0x12);
  shut._stopBatteryPoll();
  if (shut._shutTimer) { clearTimeout(shut._shutTimer); shut._shutTimer = null; }
  console.log(shutCmd && shutCmd[3] === 0 && shutCmd[4] === 30
    ? '✅ auto-shutdown timer is restored on connect (30 min)'
    : `❌ auto-shutdown not restored (${shutCmd ? [...shutCmd].join(' ') : 'missing'})`);

  // The in-app print-speed setting selects the BLE write payload from
  // 20 B up to 120 B.  It must clamp to that range and apply live.
  const speed = new p.PrinterService();
  speed.transport = 'ble';
  speed._writeChar = {
    properties: { writeWithoutResponse: true },
    maxValueLength: 182
  };
  speed.setPrintSpeed(120);
  const speedHigh = speed._bleChunkSize;
  speed.setPrintSpeed(999);
  const speedClampHigh = speed.printChunkBytes;
  speed.setPrintSpeed(5);
  const speedClampLow = speed.printChunkBytes;
  console.log(speedHigh === 120 && speedClampHigh === 120 && speedClampLow === 20
    ? '✅ print speed is configurable 20–120 B and clamped'
    : `❌ print speed wrong (${speedHigh}/${speedClampHigh}/${speedClampLow})`);

  // ── Replies are observed, never answered ─────────────────
  //
  // The verified protocol has no 0xF0 credit handshake.  A 0x02 reply is
  // the battery level; injecting a credit byte into the raster shifts the
  // bitmap and can abort the page.
  const flow = makePrinter(20).svc;
  flow.transport = 'ble';
  flow.deviceName = 'SEZNIK NEXA POCKET';
  flow.isVendorPrinter = true;
  const strayWrites = [];
  flow._writeChar.writeValueWithoutResponse = async (bytes) => {
    strayWrites.push(Uint8Array.from(bytes));
  };
  flow._onVendorData(new DataView(new Uint8Array([0x02, 0x51, 0x78]).buffer));
  await new Promise(r => setTimeout(r, 60));
  const injectedCredit = strayWrites.find(w => w.length === 1 && w[0] === 0xF0);
  console.log(!injectedCredit && flow.batteryPercent === 0x51
    ? '✅ a 0x02 reply is read as battery, not answered with a stray 0xF0'
    : `❌ reply handling injected bytes (credit=${!!injectedCredit}, ` +
      `battery=${flow.batteryPercent})`);

  // A dense page can brown out the head if the host pushes it faster than
  // the reference driver: the printer has drained at most an ATT ack's worth
  // of buffer, not the raster.  The ACKed gap must therefore be at least
  // the reference's effective throughput, and the raster must drain before
  // feed/close.
  const ackRate = 182 / (p.BLE_ACK_DELAY / 1000);
  const noRespRate = p.BLE_NO_RESP_CHUNK / (p.BLE_NO_RESP_DELAY / 1000);
  console.log(ackRate <= noRespRate * 1.1
    ? `✅ ACKed pacing (${(ackRate / 1024).toFixed(1)} KB/s) is no faster than the reference (${(noRespRate / 1024).toFixed(1)} KB/s)`
    : `❌ ACKed pacing is too fast (${(ackRate / 1024).toFixed(1)} KB/s)`);

  // The two-segment reply model: 3-byte status and 2-byte battery are
  // different replies, and neither is a credit request.
  const replySvc = new p.PrinterService();
  replySvc.transport = 'ble';
  replySvc.isVendorPrinter = true;
  const replyWrites = [];
  replySvc._writeChar = {
    properties: { writeWithoutResponse: true },
    writeValueWithoutResponse: async (b) => { replyWrites.push(Uint8Array.from(b)); }
  };
  replySvc._onVendorData(new DataView(new Uint8Array([0x02, 0x37, 0x00]).buffer));
  console.log(replySvc.batteryPercent === 0x37 && replyWrites.length === 0
    ? '✅ a reply is observed, never answered with stray bytes'
    : `❌ reply handler wrote to the link (battery=${replySvc.batteryPercent}, writes=${replyWrites.length})`);

  // Standard Bluetooth Battery Service (180F / 2A19): safe to read on any
  // printer and the only battery source for non-vendor firmware.
  const battSvc = new p.PrinterService();
  battSvc.transport = 'ble';
  battSvc.isVendorPrinter = false;
  battSvc.state = 'connected';
  const battChar = {
    properties: { read: true },
    readValue: async () => new DataView(new Uint8Array([0x52]).buffer)
  };
  await battSvc._readBatteryCharacteristic?.(battChar);
  const battConstOk = p.BLE_BATTERY_SERVICE === '0000180f-0000-1000-8000-00805f9b34fb' &&
    p.BLE_BATTERY_LEVEL === '00002a19-0000-1000-8000-00805f9b34fb';
  console.log(battConstOk && battSvc.batteryPercent === 0x52
    ? '✅ standard 180F battery level is read without vendor bytes'
    : `❌ standard battery service missing (${battSvc.batteryPercent})`);

  // Some rebrands answer the battery query with the full command echoed back
  // (`10 FF 50 F1 <pct>`) instead of the bare `02 <pct>`.  While a query is
  // in flight the trailing percentage must still be recognised.
  const prefixed = new p.PrinterService();
  prefixed.isVendorPrinter = true;
  prefixed._batteryPending = true;
  prefixed._batteryAskedAt = Date.now();
  prefixed._onVendorData(new DataView(new Uint8Array([0x10, 0xFF, 0x50, 0xF1, 0x4B]).buffer));
  // A status reply (`01 <flags>`) must never be read as a level.
  prefixed._onVendorData(new DataView(new Uint8Array([0x01, 0x0B]).buffer));
  console.log(prefixed.batteryPercent === 0x4B
    ? '✅ a prefixed battery reply is decoded (and status flags are not)'
    : `❌ prefixed battery reply not decoded (${prefixed.batteryPercent})`);

  // A query that gets no reply must stop saying "Querying…" after a timeout.
  const quiet = new p.PrinterService();
  quiet.isVendorPrinter = true;
  quiet.state = 'connected';
  quiet._markBatteryPending();
  const pendingWasSet = quiet.batteryPending === true;
  await new Promise(r => setTimeout(r, 4200));
  console.log(pendingWasSet && quiet.batteryPending === false
    ? '✅ a silent battery query stops showing "Querying…"'
    : '❌ battery query stays pending forever');

  const modesSrc = await (await import('node:fs/promises'))
    .readFile('./src/js/modes.js', 'utf8');
  const printScaleOk = /function printOpts\(/.test(modesSrc) && /scale:\s*3/.test(modesSrc);
  console.log(printScaleOk
    ? '✅ printed pages render at 3× for the 304 dpi head'
    : '❌ print path is not supersampled');

  const transportSrc = await (await import('node:fs/promises'))
    .readFile('./src/js/printer.js', 'utf8');
  const reconnectWired = transportSrc.includes('_scheduleReconnect') &&
    transportSrc.includes('gattserverdisconnected');
  console.log(reconnectWired
    ? '✅ BLE drops trigger a quiet reconnect'
    : '❌ no automatic reconnect after gattserverdisconnected');

  // ── Classic Bluetooth SPP (Android fast path) ────────────
  //
  // The BLE firmware is credit-paced at 20 bytes; the classic SPP stack
  // takes 512-byte chunks — this is what makes the Android reference apps
  // print at full speed.  iOS cannot open RFCOMM sockets.
  const sppSvc = new p.PrinterService();
  sppSvc.transport = 'spp';
  sppSvc.state = 'connected';
  sppSvc.deviceName = 'SEZNIK NEXA POCKET';
  sppSvc.isVendorPrinter = true;
  sppSvc._writeDelayMs = 0;
  const sppWrites = [];
  sppSvc._writeSpp = async (chunk) => { sppWrites.push(Uint8Array.from(chunk)); };
  sppSvc.printImage(blank(576, 40));
  await idle(sppSvc);
  const sppMax = Math.max(...sppWrites.map(w => w.length), 0);
  console.log(sppMax === 512 && sppWrites.length === 11
    ? `✅ classic SPP prints at 512-byte chunks (${sppWrites.length} writes)`
    : `❌ SPP chunking wrong (${sppMax} B, ${sppWrites.length} writes)`);

  const sppJob = new Uint8Array(sppWrites.reduce((a, w) => a + w.length, 0));
  let so = 0;
  for (const w of sppWrites) { sppJob.set(w, so); so += w.length; }
  const sppFramed = sppJob[0] === 0x10 && sppJob[1] === 0xFF &&
    sppJob[2] === 0xF1 && sppJob[3] === 0x03 &&
    sppJob[16] === 0x10 && sppJob[17] === 0xFF && sppJob[18] === 0x10 &&
    sppJob[sppJob.length - 1] === 0x45;
  console.log(sppFramed
    ? '✅ the SPP fast path uses the same vendor job framing as BLE'
    : '❌ SPP path is missing the vendor job framing');
} catch (e) {
  console.log('❌ Print transport test failed:', e.message);
}

/* ── Native speech seam ─────────────────────────────────────── */
try {
  const calls = [];
  let resultCb = null;
  let stateCb = null;
  const plugin = {
    async available() { return { available: true }; },
    async checkPermissions() { return { speechRecognition: 'granted' }; },
    async requestPermissions() { return { speechRecognition: 'granted' }; },
    async addListener(event, cb) {
      if (event === 'partialResults') resultCb = cb;
      if (event === 'listeningState') stateCb = cb;
      return { remove: async () => {} };
    },
    async start(opts) { calls.push(['start', opts]); },
    async stop() { calls.push(['stop']); }
  };
  globalThis.window = { Capacitor: { Plugins: { SpeechRecognition: plugin } } };

  const speech = await import('./src/js/speech.js');
  let heard = '';
  let ended = 0;
  const rec = speech.createRecognizer({
    onResult: (text) => { heard = text; },
    onEnd: () => { ended++; }
  });
  await rec.start();
  resultCb({ matches: ['hello world'] });
  await rec.stop();
  stateCb({ status: 'stopped' });

  const startOpts = calls.find((c) => c[0] === 'start')?.[1] || {};
  const ok = speech.hasNativeSpeech() && speech.hasSpeech() &&
    heard === 'hello world' && ended === 1 &&
    startOpts.partialResults === true && startOpts.language === 'en-US' &&
    calls.some((c) => c[0] === 'stop');
  console.log(ok
    ? '✅ native speech recognizer is wired (partial results + stop)'
    : '❌ native speech recognizer is not wired');
  if (!ok) process.exitCode = 1;
  delete globalThis.window;
} catch (e) {
  console.log('❌ Speech test failed:', e.message);
  process.exitCode = 1;
}

console.log('\n🚀 Test complete!');
console.log('\n📸 For REA analysis:');
console.log('1. Visit http://localhost:8080/');
console.log('2. Use browser capture in REA to analyze each screen');
console.log('3. Compare screenshots across builds for verification');