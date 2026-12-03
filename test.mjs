#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('🔍 Running Wonderful App tests...');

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
  'src/js/handwriting.js',
  'src/js/hand-alphabet.js',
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
  if (response.includes('Wonderful App')) {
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
  console.log(page.includes('Wonderful App API mock') && page.includes('name="value"')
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
    ? '✅ swipe mode has a dark gesture surface and configurable auto-print'
    : '❌ swipe dark-screen wiring missing');

  // The dark surface must never paint the user's stroke: the screen has to
  // look switched off, not like a drawing pad.
  const swipeStart = modesSrc.indexOf('function mountSwipeDarkScreen');
  const swipeEnd = modesSrc.indexOf('/* ═══ 6. Keyboard', swipeStart);
  const swipeBody = swipeStart >= 0 && swipeEnd > swipeStart
    ? modesSrc.slice(swipeStart, swipeEnd) : '';
  const inkFree = swipeBody.includes('clearRect') &&
    !/strokeStyle/.test(swipeBody) && !/beginPath/.test(swipeBody);
  console.log(inkFree
    ? '✅ swipe black screen never paints ink while drawing'
    : '❌ swipe screen still renders visible strokes');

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
  console.log(squareOk && timeOk
    ? '✅ magic-square sums and secret time parsing'
    : `❌ secret reveal math failed: ${JSON.stringify(sums)}`);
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
  const framingOK = bytes[0] === 0x1b && bytes[1] === 0x40 &&
    bytes[2] === 0x1d && bytes[3] === 0x76 &&
    bytes.length === 10 + bpr * h + 7 &&
    bytes[bytes.length - 4] === 0x1d && bytes[bytes.length - 3] === 0x56;
  console.log(framingOK ? '✅ ESC/POS raster framing (GS v 0 + GS V)' : '❌ ESC/POS raster framing');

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

  const synth = (ch) => {
    const glyph = BUILTIN_CHARS[ch];
    const raw = glyph.strokes.map(s => s.map(([x, y]) => [x, y]));
    const all = raw.flat();
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const size = 260 / Math.max(w, h, 0.2);
    const angle = (rand() * 2 - 1) * 0.07;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const sx = size * (1 + (rand() * 2 - 1) * 0.12);
    const sy = size * (1 + (rand() * 2 - 1) * 0.12);
    const ox = 120 + rand() * 300, oy = 120 + rand() * 300;
    return raw.map(stroke => stroke.map(([x, y]) => {
      const px = x * sx + (rand() * 2 - 1) * 1.2;
      const py = y * sy + (rand() * 2 - 1) * 1.2;
      return [ox + px * ca - py * sa, oy + px * sa + py * ca];
    }));
  };

  let ok = 0, total = 0;
  const misses = [];
  for (const ch of GESTURE_CHARS) {
    for (let i = 0; i < 8; i++) {
      const result = recognizeGesture(synth(ch), { minSwipe: 10000 });
      total++;
      if (result?.char === ch) ok++;
      else if (misses.length < 8) misses.push(`${ch}→${result?.char}`);
    }
  }
  const rate = ok / total;
  console.log(rate >= 0.95
    ? `✅ ${(rate * 100).toFixed(0)}% of synthetic letters/digits recognised`
    : `❌ gesture recall too low (${(rate * 100).toFixed(0)}%): ${misses.join(', ')}`);

  // Harsher, more realistic input: hand tilt, slanted strokes, reversed
  // stroke order and a pen lift mid-stroke.  This guards the template
  // variants and the pen-lift/endpoint hints.
  let hok = 0, htotal = 0;
  const hmisses = [];
  for (const ch of GESTURE_CHARS) {
    for (let i = 0; i < 4; i++) {
      let raw = BUILTIN_CHARS[ch].strokes.map(s => s.map(([x, y]) => [x, y]));
      const angle = (rand() * 2 - 1) * 0.24;
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const shear = (rand() * 2 - 1) * 0.26;
      const sx = 180 * (1 + (rand() * 2 - 1) * 0.24);
      const sy = 180 * (1 + (rand() * 2 - 1) * 0.24);
      if (rand() < 0.35) {
        const k = Math.floor(rand() * raw.length);
        if (raw[k].length > 3) raw[k] = raw[k].slice().reverse();
      }
      if (rand() < 0.4) {
        const k = Math.floor(rand() * raw.length);
        const s = raw[k];
        if (s.length > 6) {
          const cut = 2 + Math.floor(rand() * (s.length - 4));
          raw.splice(k, 1, s.slice(0, cut + 1), s.slice(cut));
        }
      }
      if (rand() < 0.5) raw.reverse();
      const points = raw.map(stroke => stroke.map(([x, y]) => {
        const px = x * sx + y * sy * shear + (rand() * 2 - 1) * 2;
        const py = y * sy + (rand() * 2 - 1) * 2;
        return [220 + px * ca - py * sa, 250 + px * sa + py * ca];
      }));
      const result = recognizeGesture(points, { minSwipe: 10000 });
      htotal++;
      if (result?.char === ch) hok++;
      else if (hmisses.length < 8) hmisses.push(`${ch}→${result?.char}`);
    }
  }
  const hrate = hok / htotal;
  console.log(hrate >= 0.9
    ? `✅ ${(hrate * 100).toFixed(0)}% recognised under harsh tilt/slant/reordered strokes`
    : `❌ harsh gesture recall too low (${(hrate * 100).toFixed(0)}%): ${hmisses.join(', ')}`);

  const line = (x0, x1) => [[[x0, 300], [x1, 300]]];
  const space = recognizeGesture(line(40, 260), { minSwipe: 100 });
  const back = recognizeGesture(line(260, 40), { minSwipe: 100 });
  console.log(space?.char === ' ' && back?.char === '\b'
    ? '✅ horizontal swipes map to space / backspace'
    : '❌ swipe shortcuts are not recognised');
} catch (e) {
  console.log('❌ Swipe gesture test failed:', e.message);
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
    p.PRINT_WIDTH_CHOICES.length === 2 &&
    p.PRINT_WIDTH_CHOICES[0] === 576 && p.PRINT_WIDTH_CHOICES[1] === 608;
  console.log(widthOk
    ? '✅ print widths stay inside the 2-inch head (576 / 608 dots)'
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

  const fast = makePrinter(180);
  fast.svc.printImage(blank(576, 40));
  await new Promise(r => setTimeout(r, 120));
  const sentBytes = fast.chunks.reduce((a, b) => a + b, 0);
  const wideChunks = Math.max(...fast.chunks, 0);
  console.log(wideChunks === 180 && sentBytes > 180
    ? `✅ BLE writes use negotiated chunks (${wideChunks} B, ${fast.chunks.length} writes)`
    : `❌ BLE writes still capped at ${wideChunks} B`);

  const clamp = makePrinter(120);
  clamp.svc.printWidthDots = 960;             // stale setting from V1.5.0
  const clampBytes = [];
  clamp.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    clampBytes.push(Uint8Array.from(bytes));
  };
  clamp.svc.printImage(blank(1152, 10));
  await new Promise(r => setTimeout(r, 120));
  const firstChunk = clampBytes[0];
  // ESC @ GS v 0 then bytes-per-row (low, high) at offsets 6-7.
  const bpr = firstChunk ? firstChunk[6] | (firstChunk[7] << 8) : 0;
  console.log(bpr === 76
    ? '✅ a saved 960-dot width is clamped to the 608-dot head'
    : `❌ width clamp wrong (${bpr * 8} dots)`);

  const dedup = makePrinter(180);
  const img = blank(576, 8);
  dedup.svc.printImage(img);
  await new Promise(r => setTimeout(r, 80));
  const writesAfterFirst = dedup.chunks.length;
  // Fresh handwriting jitter changes the bytes but not the page layout.
  const jittered = blank(576, 8);
  for (let i = (2 * 576 + 10) * 4; i < (2 * 576 + 14) * 4; i += 4) {
    jittered.data[i] = jittered.data[i + 1] = jittered.data[i + 2] = 0;
  }
  const accepted = dedup.svc.printImage(jittered);
  await new Promise(r => setTimeout(r, 80));
  console.log(accepted === true && dedup.chunks.length === writesAfterFirst
    ? '✅ duplicate iOS print triggers are ignored (jitter-tolerant)'
    : '❌ duplicate print was sent again');

  const keyed = makePrinter(180);
  const pageA = blank(576, 8);
  keyed.svc.printImage(pageA, { key: 'tpl:A' });
  await new Promise(r => setTimeout(r, 80));
  const keyedWrites = keyed.chunks.length;
  const blocked = keyed.svc.printImage(blank(576, 8), { key: 'tpl:A' });
  await new Promise(r => setTimeout(r, 80));
  console.log(blocked === true && keyed.chunks.length === keyedWrites
    ? '✅ page key suppresses a repeated print even with a fresh render'
    : '❌ page key did not suppress the repeat');

  const other = blank(576, 8);
  for (let i = (2 * 576 + 100) * 4; i < (4 * 576 + 400) * 4; i += 4) {
    other.data[i] = other.data[i + 1] = other.data[i + 2] = 0;
  }
  const changed = keyed.svc.printImage(other, { key: 'tpl:B' });
  await new Promise(r => setTimeout(r, 80));
  console.log(changed === true && keyed.chunks.length > keyedWrites
    ? '✅ a different prediction still prints immediately'
    : '❌ a different page was wrongly suppressed');

  const retry = makePrinter(120);
  retry.svc._writeChar.writeValueWithoutResponse = async (bytes) => {
    if (bytes.length > 20) throw new Error('GATT value exceeds MTU');
    retry.chunks.push(bytes.length);
  };
  retry.svc.printImage(blank(576, 8));
  await new Promise(r => setTimeout(r, 500));
  console.log(retry.chunks.length > 0 && Math.max(...retry.chunks) <= 20 &&
      retry.svc._bleChunkSize === 20 && retry.svc.state === 'connected'
    ? '✅ a rejected large write retries at 20 B instead of dropping the job'
    : '❌ large-write fallback failed');

  const pace = makePrinter(180).svc;
  pace.transport = 'ble';
  pace._writeDelayMs = 2;
  pace._degradePacing();
  console.log(pace._bleChunkSize === 90 && pace._writeDelayMs === 4
    ? '✅ dropped link backs off to safer pacing (90 B / 4 ms)'
    : `❌ pacing backoff wrong (${pace._bleChunkSize} B / ${pace._writeDelayMs} ms)`);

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