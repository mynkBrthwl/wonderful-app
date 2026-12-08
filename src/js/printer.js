/* ═══════════════════════════════════════════════════════════
   Thermal printer transport.
   ESC/POS raster + TSPL fallback, vendor battery/shutdown commands,
   BLE ff00 service, classic SPP (Android native) and Web Serial.

   Browser mapping (iOS Safari / iPadOS):
     • Web Bluetooth  -> BLE GATT (ff00 service, ff02/ff03 notify)
     • Web Serial     -> USB / RFCOMM-classic bridges
     • Bluetooth LE RFCOMM (SPP) is NOT exposed by Safari, so classic
       SPP needs the native Android build or a hardware bridge.

   Android native build:
     • Web Bluetooth  -> BLE GATT via the bluetooth-le plugin
     • Classic SPP    -> RFCOMM socket via SppPrinterPlugin (fast path:
       512-byte writes, like the reference Android apps)

   Command bytes follow the published ESC/POS and TSPL command sets and
   the conventions these printer families use in the field.
   ═══════════════════════════════════════════════════════════ */

import * as spp from './spp-capacitor.js';

/* ── BLE UUIDs (vendor ff00 profile) ──────────────────────── */
export const BLE_SERVICE = '0000ff00-0000-1000-8000-00805f9b34fb';
export const BLE_NOTIFY_A = '0000ff03-0000-1000-8000-00805f9b34fb';
export const BLE_NOTIFY_B = '0000ff01-0000-1000-8000-00805f9b34fb';
export const BLE_WRITE   = '0000ff02-0000-1000-8000-00805f9b34fb';
/**
 * Standard Bluetooth SIG Battery Service.  Many printers expose this even
 * when their vendor control protocol is not the `10 FF` family, which is the
 * only safe way to show their charge level.
 */
export const BLE_BATTERY_SERVICE = '0000180f-0000-1000-8000-00805f9b34fb';
export const BLE_BATTERY_LEVEL = '00002a19-0000-1000-8000-00805f9b34fb';

/**
 * Printer families known to expose the ff00 BLE profile. Everything else
 * (unknown names included) is treated as a classic SPP printer, which a
 * browser cannot reach directly — those go through the serial bridge.
 */
export const BLE_NAME_PREFIXES = [
  'A50', 'A80', 'A81', 'L11', 'L12', 'L2', 'L3', 'L4', 'L50', 'L80', 'L90'
];

export function isBlePrinterName(name = '') {
  const up = String(name).toUpperCase();
  return BLE_NAME_PREFIXES.some(p => up.startsWith(p));
}

/**
 * Printers that understand the vendor `10 FF xx` control protocol
 * (density, battery, self-test) and the job framing (`10 FF F1`).
 *
 * Matched on the *device name only*, never on the GATT service UUID —
 * plenty of unrelated printers reuse the `ff00` service UUID.  The
 * Seznik/Nexa family is included: the reference implementation queried
 * the battery over `10 FF 50 F1` on a Seznik Nexa_7CA2 in hardware and
 * printed with the same job framing this app now sends.
 */
export const VENDOR_COMMAND_NAMES = [
  'A50', 'A80', 'A81', 'L11', 'L12', 'L2', 'L3', 'L4', 'L50', 'L80', 'L90',
  'SEZNIK', 'NEXA',
  // Other names used by the LuckPrinter / Lujiang SDK family (the same
  // firmware the reference app drives): DP-/LuckP-/MiniPocketPrinter and
  // the rebrands sold as C&Co, Crafts, Tronic and Lidl.  They all speak
  // the `10 FF` job wrapper; leaving them out gave them a bare raster that
  // the firmware ignored.
  'DP-', 'LUCK', 'LJ', 'C&CO', 'CRAFTS', 'TRONIC', 'LIDL', '3128', 'L1S'
];

/**
 * True when the device speaks the vendor `10 FF` control protocol.
 *
 * @param {string} name the advertised Bluetooth name
 */
export function isVendorCommandPrinter(name = '') {
  const up = String(name).toUpperCase();
  return VENDOR_COMMAND_NAMES.some(p => up.startsWith(p));
}

/** 'ble' for the ff00 BLE families, else 'serial' (SPP bridge). */
export function transportForName(name = '') {
  return isBlePrinterName(name) ? 'ble' : 'serial';
}

/**
 * Print-head widths in dots.
 *
 * Most 58 mm pocket printers use a 203 dpi head with 384 usable dots.  The
 * 2-inch, 304 dpi heads used by some receipt printers expose 576 dots, and
 * 608 dots is the full 2-inch head.  Sending a 576-dot raster to a 384-dot
 * printer overruns its line buffer; cheap firmware reacts by resetting (the
 * printer appears to switch itself off), so 384 is offered and is selected
 * automatically for known compact models.
 */
export const PRINT_WIDTH_CHOICES = [384, 576, 608];
export const DEFAULT_PRINT_WIDTH = 576;
export const MAX_PRINT_WIDTH = 608;
export const COMPACT_PRINT_WIDTH = 384;

/**
 * Pocket printers with a 203 dpi / 384-dot head.  The 576-dot default is
 * wider than their line buffer, so they must be driven at 384 dots.
 *
 * Seznik/Nexa Pocket models are deliberately NOT listed: they have a
 * 304 dpi, 2-inch head with 576 usable dots, so capping them at 384 would
 * throw away a third of the page.
 */
export const COMPACT_HEAD_NAMES = [
  'MXW', 'PERIPAGE', 'PAPERANG', 'PHOMEMO',
  // Common 58 mm / 203 dpi pocket families.  A 576-dot raster overruns
  // their 384-dot line buffer, which presents as "prints one line, then the
  // printer switches itself off".  Matching is by advertised name only.
  'PT-', 'MTP', 'GOOJPRT', 'GT01', 'GB01', 'HM-', 'PJ-', '58MM', 'MINI',
  'THERMAL PRINTER', 'BLUETOOTH PRINTER'
];

/** True when the advertised name is a 384-dot pocket printer family. */
export function isCompactHeadPrinter(name = '') {
  const up = String(name).toUpperCase();
  return COMPACT_HEAD_NAMES.some(p => up.includes(p));
}

/** Raster threshold used when dithering is disabled. */
const RASTER_THRESHOLD = 150;

/** Rows fed after a page.  ~17 mm at 304 dpi, enough to clear the roller. */
export const PRINT_FEED_DOTS = 200;

/**
 * Largest single BLE write the app will negotiate.
 *
 * A 304 dpi / 576-dot page is ~65 KB of raster.  Sending it 20 bytes at a
 * time (the old default) is ~3,250 GATT round-trips; on iOS that is the
 * 30-60 second "slow printing" complaint.  BLE 4.2+ negotiates an ATT MTU
 * of 185 on these printers, giving 182 usable payload bytes.  With-response
 * writes of that size are ACKed by the link layer, so they are both fast
 * and reliable — no dropped chunks, no corrupt raster.
 */
export const BLE_MAX_CHUNK = 182;

/** Conservative payload for the vendor BLE firmware after a bad link. */
export const BLE_SAFE_CHUNK = 20;

/**
 * Native iOS payload for a healthy link.
 *
 * A 182-byte burst overran this firmware's RX buffer, but 20 bytes was
 * unnecessarily slow.  40 bytes is exactly double the safe payload: it halves
 * the number of GATT round-trips (roughly doubling the page rate) while
 * staying far below the size that resets the printer.
 */
export const BLE_NATIVE_CHUNK = 40;

/**
 * Payload sizes offered by the in-app "Print speed" setting.
 *
 * The print stream is sent in fixed-size BLE writes.  A larger payload means
 * fewer GATT round-trips (faster pages) but a bigger burst into the printer's
 * small RX buffer.  20 B is the proven-safe fallback and 120 B is still well
 * below the 182-byte ATT MTU, so every step stays inside the negotiated link.
 */
export const PRINT_SPEED_CHOICES = [20, 40, 60, 80, 100, 120];

/**
 * No-response payload and inter-chunk gap used by the reference
 * LuckPrinter driver (128 B / 6 ms over CoreBluetooth).  ACK-free writes
 * are what make a page print in seconds instead of tens of seconds, but
 * the printer's RX buffer is small, so the gap is not optional.
 */
export const BLE_NO_RESP_CHUNK = 128;
export const BLE_NO_RESP_DELAY = 6;

/**
 * Gap for ACKed writes on iOS.  182 B every 10 ms is ~18 KB/s, close to the
 * reference driver's 128 B / 6 ms (~21 KB/s).  The ATT ack only proves the
 * packet reached the printer's BLE stack, not that its raster buffer has
 * drained; 2 ms (~90 KB/s) overran the firmware after a few lines and the
 * printer cut power.  Matching the reference throughput is what keeps a
 * full 576-dot page accepted.
 */
export const BLE_ACK_DELAY = 10;

/**
 * Firmware settle times between the protocol's command groups, in ms.
 * The reference implementation pauses after enable, after the wake burst,
 * after the raster and before closing the job.  Concatenating the whole
 * sequence into one non-stop BLE stream makes the firmware's session
 * state machine reset under load — the "printer switches off on Print"
 * failure.  These gaps cost ~1 s per page and make the job reliable.
 */
export const JOB_GAPS = {
  enable: 300,
  wake: 300,
  density: 200,
  // The reference app waits 2 s after the whole raster before it feeds and
  // closes the job.  A 576-dot page is 65 KB; the printer is still printing
  // out of its buffer when the last BLE byte is acknowledged, so feeding
  // earlier pushes paper through the mechanism mid-image and can trip the
  // firmware's protection.
  raster: 2000,
  feed: 300,
  stop: 1000
};

/**
 * Chooses the GATT write type for a link.
 *
 * iOS CoreBluetooth *silently drops* write-without-response calls when the
 * peripheral's buffer fills — no error, no backpressure.  One dropped
 * chunk mid-raster shifts the byte stream, the raster dimensions arrive
 * corrupt, and cheap firmware resets: the printer switches itself off
 * mid-page.  Write-with-response is ACKed by the link layer, so it cannot
 * drop and it paces itself; the native (CoreBluetooth) build therefore
 * prefers it whenever the characteristic supports it.  Android/browser
 * stacks queue no-response writes reliably, so they keep the faster path.
 *
 * @param {object} o { noResp, withResp, native }
 * @returns {'noresp'|'withresp'|'fallback'}
 */
export function chooseWriteType({ noResp, withResp, native }) {
  if (noResp && !(native && withResp)) return 'noresp';
  if (withResp) return 'withresp';
  return 'fallback';
}

/**
 * Resolves the print shading for a page.
 *
 * 'auto' (the default) prints text, handwriting and the reveal drawings
 * through the crisp threshold path — the Android reference app's speed and
 * solidity, minus its aliasing, thanks to the 3× supersample — and reserves
 * Floyd–Steinberg for photo prints, where dot noise is the point.
 * 'crisp' and 'dither' force one pipeline for every page.
 *
 * @param {string} shading 'auto' | 'crisp' | 'dither'
 * @param {boolean} photo  true when the page is a photo import
 * @returns {'crisp'|'dither'}
 */
export function resolveShading(shading, photo = false) {
  const s = String(shading || 'auto');
  if (s === 'dither') return 'dither';
  if (s === 'crisp') return 'crisp';
  return photo ? 'dither' : 'crisp';
}

/* ═══ Halftone pipeline ═══════════════════════════════════════
   Thermal heads are 1-bit. A hard threshold destroys anti-aliased
   pen strokes (they either vanish or go jagged). We instead render
   at head resolution, composite the alpha onto white paper, apply a
   tone curve that keeps light ink, and dither with Floyd–Steinberg.
   Result: continuous-looking handwriting on paper.
   ═══════════════════════════════════════════════════════════ */

/** Luminance (0..255) with transparency composited onto white paper. */
export function toGrayscale(img) {
  const { width, height, data } = img;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const a = data[i + 3] / 255;
    const r = data[i] * a + 255 * (1 - a);
    const g = data[i + 1] * a + 255 * (1 - a);
    const b = data[i + 2] * a + 255 * (1 - a);
    out[p] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return out;
}

/**
 * Shared tone pipeline: unsharp mask, contrast curve, gamma.  Both the
 * dithered (photo) and the crisp (line art) paths run their luminance
 * through this before quantising, so a stroke looks the same weight in
 * either mode.
 */
function toneMap(gray, width, height, opts = {}) {
  const gamma = opts.gamma ?? 1.15;       // >1 deepens light ink
  const contrast = opts.contrast ?? 1.25; // crisp ink, clean paper
  const sharpen = opts.sharpen ?? 0.45;   // 0..1, edge crispness
  const n = width * height;

  // A small unsharp pass before tone mapping restores the edge contrast
  // lost when the supersampled render is downsampled to the 304 dpi head.
  // Without it, anti-aliased strokes binarise into a grey fringe.
  let source = gray;
  if (sharpen > 0) {
    const s = new Float32Array(n);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const c = gray[i];
        const l = x > 0 ? gray[i - 1] : c;
        const r = x + 1 < width ? gray[i + 1] : c;
        const u = y > 0 ? gray[i - width] : c;
        const d = y + 1 < height ? gray[i + width] : c;
        const blur = (l + r + u + d) * 0.25;
        s[i] = Math.max(0, Math.min(255, c + (c - blur) * sharpen));
      }
    }
    source = s;
  }

  // Tone-map into the 0..1 space the quantiser consumes.
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = Math.max(0, Math.min(255, source[i])) / 255;
    v = Math.max(0, Math.min(1, 0.5 + (v - 0.5) * contrast));
    buf[i] = Math.pow(v, gamma);
  }
  return buf;
}

/**
 * Serpentine Floyd–Steinberg dithering.
 * @param {Float32Array|Uint8ClampedArray} gray  0..255 luminance
 * @returns {Uint8Array} 1 = black dot, 0 = paper
 */
export function ditherFS(gray, width, height, opts = {}) {
  const threshold = opts.threshold ?? 0.5;
  const n = width * height;
  const buf = toneMap(gray, width, height, opts);
  const out = new Uint8Array(n);

  for (let y = 0; y < height; y++) {
    const ltr = (y & 1) === 0;
    for (let k = 0; k < width; k++) {
      const x = ltr ? k : width - 1 - k;
      const i = y * width + x;
      const v = buf[i];
      const white = v >= threshold;
      out[i] = white ? 0 : 1;
      const err = v - (white ? 1 : 0);       // brightness error, 0..1
      const dir = ltr ? 1 : -1;
      const add = (xx, yy, w) => {
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) return;
        buf[yy * width + xx] += err * w;
      };
      add(x + dir, y, 7 / 16);
      add(x - dir, y + 1, 3 / 16);
      add(x, y + 1, 5 / 16);
      add(x + dir, y + 1, 1 / 16);
    }
  }
  return out;
}

/** Packs dithered luminance into 1-bpp, MSB first. */
export function packRasterDithered(img, opts = {}) {
  const gray = toGrayscale(img);
  const mask = ditherFS(gray, img.width, img.height, opts);
  return packMask(mask, img.width, img.height);
}

/**
 * Crisp line-art binarisation: tone-mapped hard threshold, no dot noise.
 *
 * The Android reference prints everything through a bare threshold, which
 * is why its pages look fast and solid; its quality ceiling is the single
 * bilinear scale, which aliases thin strokes.  This path keeps the web
 * app's 3× supersample + exact box-average edges and only replaces the
 * Floyd–Steinberg pass — whose scattered dots are what made handwriting
 * look grey and grainy on paper.  Anti-aliased edge pixels resolve to
 * stroke or paper at 304 dpi, which reads as sharp print, not fringe.
 * @returns {Uint8Array} 1-bpp packed raster, MSB first
 */
export function packRasterCrisp(img, opts = {}) {
  const gray = toGrayscale(img);
  // Line art leaves the 3× render already box-filtered, so the only job left
  // is a clean threshold.  An unsharp mask at head resolution adds an
  // overshoot ring to every edge; after binarising, that ring is exactly the
  // jagged/wavy edge seen on thin text and pencil lines.  Keep only a trace
  // (or none) for the crisp path; photos on the dither path can still sharpen.
  const buf = toneMap(gray, img.width, img.height, {
    ...opts,
    sharpen: Math.min(0.06, opts.sharpen ?? 0)
  });
  // 0.42 rather than 0.5: at 304 dpi a 50 % edge pixel is the difference
  // between a solid 2-dot stroke and a broken one.  The slight ink bias
  // keeps handwriting weight without fattening the paper.
  const threshold = opts.threshold ?? 0.42;
  // No threshold noise by default.  Even a small random field makes long
  // straight edges and diagonal font strokes break into isolated pixels at
  // 304 dpi; the 3× render plus the sub-dot soften below already keeps the
  // result from looking mechanically perfect.  Callers that want paper grain
  // can still pass `edgeNoise`.
  const edgeNoise = opts.edgeNoise ?? 0;
  // Before the hard threshold, blend the print-resolution edge with a tiny
  // 3×3 binomial blur.  The supersampled render is already box-filtered, but
  // this final sub-dot softening rounds the corners where a diagonal crosses
  // the dot grid — the difference between a staircase and a pen line.
  const soften = Math.max(0, Math.min(1, opts.soften ?? 0.5));
  let field = buf;
  if (soften > 0) {
    const blurred = blur3(buf, img.width, img.height);
    field = new Float32Array(buf.length);
    const keep = 1 - soften;
    for (let i = 0; i < buf.length; i++) {
      field[i] = buf[i] * keep + blurred[i] * soften;
    }
  }
  const width = img.width;
  const mask = new Uint8Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    let n = 0;
    if (edgeNoise > 0) {
      const x = i % width;
      const y = (i / width) | 0;
      let h = Math.imul(x + 1, 0x27d4eb2d) ^ Math.imul(y + 1, 0x165667b1);
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
      h ^= h >>> 13;
      n = (((h >>> 0) / 4294967296) - 0.5) * edgeNoise;
    }
    mask[i] = field[i] + n < threshold ? 1 : 0;
  }
  return packMask(mask, img.width, img.height);
}

/** 3×3 binomial blur over a 0..1 field. */
function blur3(src, width, height) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const l = x > 0 ? src[i - 1] : src[i];
      const r = x + 1 < width ? src[i + 1] : src[i];
      tmp[i] = (l + 2 * src[i] + r) * 0.25;
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const up = y > 0 ? row - width : row;
    const dn = y + 1 < height ? row + width : row;
    for (let x = 0; x < width; x++) {
      out[row + x] = (tmp[up + x] + 2 * tmp[row + x] + tmp[dn + x]) * 0.25;
    }
  }
  return out;
}

function packMask(mask, width, height) {
  const bpr = (width + 7) >> 3;
  const out = new Uint8Array(bpr * height);
  for (let y = 0; y < height; y++) {
    const row = y * bpr;
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) out[row + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/* ═══ Protocol builders ═══════════════════════════════════════ */

/**
 * ESC/POS raster: GS v 0 raster data, then feed + cut.
 * @param {ImageData|{data:Uint8ClampedArray,width:number,height:number}} img
 * @param {object|number} [opts] { dither, threshold } or a legacy threshold
 */
export function escposRaster(img, opts = {}) {
  const o = typeof opts === 'number' ? { threshold: opts, dither: false } : opts;
  const { width, height } = img;
  const bytesPerRow = (width + 7) >> 3;
  const out = new Uint8Array(width * height / 4 + 128);
  let p = 0;

  // No ESC @ here — byte-verified from the vendor SDK's printBitmap(): it
  // emits `GS v 0` + raster only.  A buffer reset (1B 40) inside an open
  // vendor job aborts the job and swallows the page: the printer stays on
  // but prints nothing.
  out[p++] = 0x1D; out[p++] = 0x76; out[p++] = 0x30; out[p++] = 0x00; // GS v 0
  out[p++] = bytesPerRow & 0xFF;
  out[p++] = (bytesPerRow >> 8) & 0xFF;
  out[p++] = height & 0xFF;
  out[p++] = (height >> 8) & 0xFF;

  // Shading selection: `crisp` = tone-mapped hard threshold (line art),
  // `dither: false` = legacy raw threshold, otherwise Floyd–Steinberg
  // (photos and gradients).
  const raster = o.crisp
    ? packRasterCrisp(img, o)
    : o.dither === false
      ? packRaster(img, o.threshold ?? RASTER_THRESHOLD)
      : packRasterDithered(img, o);
  out.set(raster, p);
  p += raster.length;

  // Trail the page with enough feed to clear the head AND push the paper
  // past the tear bar: three line feeds, then ESC J 200 (~17 mm at 304 dpi).
  // A 120-dot tail left the last lines stuck under the roller.  The print
  // path asks for `feed: false` and sends paperFeed() as its own protocol
  // segment, so the firmware can drain the raster before the feed arrives.
  if (o.feed !== false) {
    out[p++] = 0x0A; out[p++] = 0x0A; out[p++] = 0x0A;   // 3 lines
    out[p++] = 0x1B; out[p++] = 0x4A; out[p++] = 200;   // ESC J 200
  }
  // A cut command is meaningless on a pocket printer without a cutter and
  // some firmware mis-reads GS V as a reset/shutdown.  It is therefore
  // opt-in: the default is feed-only so the page can be torn off by hand.
  if (o.cut) {
    out[p++] = 0x1D; out[p++] = 0x56; out[p++] = 66; out[p++] = 3; // GS V 66 3
  }
  return out.subarray(0, p);
}

/**
 * Fraction of ink (0..1) on a horizontal slice of the page.
 *
 * Sampled rather than exhaustive: a strided pass is enough to tell "sparse
 * text" from "a page full of solid glyphs".
 */
export function inkCoverage(img, fromY = 0, toY = img?.height || 0) {
  if (!img?.width || !img.data) return 0;
  const y0 = Math.max(0, Math.min(img.height, Math.floor(fromY)));
  const y1 = Math.max(y0, Math.min(img.height, Math.ceil(toY)));
  const xStep = Math.max(1, Math.floor(img.width / 288));
  let dark = 0, total = 0;
  for (let y = y0; y < y1; y += 2) {
    const base = y * img.width * 4;
    for (let x = 0; x < img.width; x += xStep) {
      const i = base + x * 4;
      if (img.data[i + 3] < 32) continue;
      total++;
      if ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 < 110) dark++;
    }
  }
  return total ? dark / total : 0;
}

/**
 * Density for one page, reduced when the page is very dense.
 *
 * Large handwriting puts far more dots on the head than small text, and at
 * the "Dark" setting every one of those dots is burned harder.  The
 * combination is what makes a pocket printer's protection cut the motor
 * partway down a page.  Dropping a very dense page to Normal keeps the same
 * pixels black (they are still burned) while drawing much less current.
 *
 * @param {number} density 0 light / 1 normal / 2 dark
 * @param {number} coverage ink fraction 0..1
 * @returns {number}
 */
export function safeDensity(density, coverage) {
  const d = Math.max(0, Math.min(2, Math.round(Number(density) || 0)));
  if (coverage >= 0.30) return Math.min(d, 1);
  return d;
}

/**
 * TSPL bitmap (label printers): SIZE / GAP / DIRECTION / CLS / BITMAP / PRINT.
 */
export function tsplBitmap(img, labelWidthMm = 58, opts = {}) {
  const o = typeof opts === 'number' ? { threshold: opts, dither: false } : opts;
  const { width, height } = img;
  const bytesPerRow = (width + 7) >> 3;
  const labelHeightMm = Math.max(20, Math.round(labelWidthMm * height / Math.max(1, width)));
  const raster = o.crisp
    ? packRasterCrisp(img, o)
    : o.dither === false
      ? packRaster(img, o.threshold ?? 128)
      : packRasterDithered(img, o);
  const compressed = codeTSPL(raster);

  const head = `SIZE ${labelWidthMm} mm,${labelHeightMm} mm\r\n` +
               `GAP 2 mm,0\r\n` +
               `DIRECTION 1\r\n` +
               `CLS\r\n` +
               `BITMAP 0,0,${bytesPerRow},${height},3,${compressed.length},`;
  const tail = `\r\nPRINT 1,1\r\n`;

  const hb = new TextEncoder().encode(head);
  const tb = new TextEncoder().encode(tail);
  const out = new Uint8Array(hb.length + compressed.length + tb.length);
  out.set(hb, 0);
  out.set(compressed, hb.length);
  out.set(tb, hb.length + compressed.length);
  return out;
}

/** Vendor query: printer battery level. Reply's last byte is the percentage. */
export function batteryQuery() { return new Uint8Array([0x10, 0xFF, 0x50, 0xF1]); }

/**
 * Vendor job protocol — byte-verified from the reference printer SDK
 * (`PrinterPort_MiniBase` → `printerCommand` a.smali), which prints on the
 * Seznik Nexa family.  Every page travels wrapped in a print job:
 *
 *   setDensity(n)      `10 FF 10 00 n`
 *   printerWakeup()    twelve NUL bytes — wakes the head
 *   startPrintJob()    `10 FF F1 03`  — opens the job BEFORE the raster
 *   …ESC/POS page…
 *   stopPrintJob()     `10 FF F1 45`  — closes the job after the page
 *
 * On the BLE firmware a bare raster sent outside an open job lands in an
 * unhandled session state: the printer resets, which presents as the
 * printer switching itself off the moment Print is pressed.
 */
export function printerWakeup() { return new Uint8Array(12); }
export function startPrintJob() { return new Uint8Array([0x10, 0xFF, 0xF1, 0x03]); }

/** Feed `dots` rows (ESC J), the reference SDK's endLineDot default. */
export function paperFeed(dots = 80) {
  return new Uint8Array([0x1B, 0x4A, Math.max(1, Math.min(255, Math.round(dots) || 80))]);
}
export function stopPrintJob() { return new Uint8Array([0x10, 0xFF, 0xF1, 0x45]); }

/** Vendor command: auto power-off after `minutes` (0 = never). */
export function setShutTime(minutes) {
  return new Uint8Array([0x10, 0xFF, 0x12, (minutes >> 8) & 0xFF, minutes & 0xFF]);
}

export function getShutTime() { return new Uint8Array([0x10, 0xFF, 0x13]); }
export function printerStatus() { return new Uint8Array([0x10, 0xFF, 0x40]); }
export function selfTest() { return new Uint8Array([0x10, 0xFF, 0xF4]); }

/**
 * Vendor command: set print density.
 *
 * The firmware only accepts 0..2 (light / normal / dark).  The Settings UI
 * uses 1..3, so the app maps it down before it gets here; clamping again
 * protects callers from writing an out-of-range value, which some heads
 * treat as maximum heat (excessive current draw and a brown-out reset).
 */
export function setDensity(density) {
  const n = Math.max(0, Math.min(2, Math.round(Number(density)) || 0));
  return new Uint8Array([0x10, 0xFF, 0x10, 0x00, n]);
}

/**
 * Packs an image to 1-bpp, MSB first; black when the average channel
 * is below `threshold`.
 */
export function packRaster(img, threshold = RASTER_THRESHOLD) {
  const { width, height, data } = img;
  const bytesPerRow = (width + 7) >> 3;
  const out = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    const base = y * bytesPerRow;
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowStart + x * 4;
      if (data[i + 3] < 32) continue;                 // transparent → paper
      const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
      if (avg < threshold) out[base + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/**
 * TSPL bit compression: repeat-count encoding over bytes (mode 3).
 * A native implementation used a zlib wrapper; browsers have no raw-deflate
 * for this framing, so the documented TSPL "3" encoding is used.
 */
function codeTSPL(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const b = src[i];
    let run = 1;
    while (i + run < src.length && src[i + run] === b && run < 4096) run++;
    if (run >= 4) {
      out.push(0xF0 | (run >> 8), run & 0xFF, b);
      i += run;
    } else {
      for (let k = 0; k < run; k++) out.push(b);
      i += run;
    }
  }
  return new Uint8Array(out);
}

/**
 * Wraps a rendered page in the vendor job protocol: `10 FF F1 03`, 12-NUL
 * wake, density before it, `10 FF F1 45` after it.  The wrap travels as one
 * job so the chunker paces the whole sequence.
 * @param {Uint8Array} page  escposRaster()/tsplBitmap() output
 * @param {number} [density] print density for the `10 FF 10` pre-command
 */
export function wrapJob(page, density = 2) {
  const head = new Uint8Array(4 + 12 + 5);
  head.set(startPrintJob(), 0);          // 0..3  10 FF F1 03 job open
  head.set(printerWakeup(), 4);          // 4..15 wake burst
  head.set(setDensity(density), 16);     // 16..20 10 FF 10 00 n
  const out = new Uint8Array(head.length + page.length + 4);
  out.set(head, 0);
  out.set(page, head.length);
  out.set(stopPrintJob(), out.length - 4);
  return out;
}

/* ═══ Transports ═══════════════════════════════════════════ */

class Emitter {
  constructor() { this._l = new Set(); }
  on(fn) { this._l.add(fn); return () => this._l.delete(fn); }
  emit(ev, payload) {
    for (const fn of this._l) { try { fn(ev, payload); } catch (_) {} }
  }
}

const REMEMBER_KEY = 'wonderfulapp.printer.v1';

function readRemembered() {
  try {
    const p = JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null');
    if (!p || typeof p.name !== 'string') return null;
    return {
      name: p.name,
      id: typeof p.id === 'string' ? p.id : '',
      transport: p.transport === 'serial' ? 'serial' : 'ble',
      at: Number(p.at) || 0
    };
  } catch (_) { return null; }
}

function writeRemembered(value) {
  try {
    if (value) localStorage.setItem(REMEMBER_KEY, JSON.stringify(value));
    else localStorage.removeItem(REMEMBER_KEY);
  } catch (_) {}
}

/**
 * Coarse 16×16 luminance signature.  A byte hash cannot detect a repeated
 * print because handwriting is re-jittered on every render (different bytes,
 * same page).  Comparing a small block average tolerates that jitter while
 * still telling pages apart.
 */
function contentSignature(img) {
  const N = 16;
  const out = new Uint8Array(N * N);
  const { width, height, data } = img;
  for (let gy = 0; gy < N; gy++) {
    const y0 = Math.floor((gy * height) / N);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / N));
    for (let gx = 0; gx < N; gx++) {
      const x0 = Math.floor((gx * width) / N);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / N));
      let sum = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          count++;
        }
      }
      // 0 (black) … 16 (paper) in 16 steps keeps the comparison stable.
      out[gy * N + gx] = Math.round((sum / Math.max(1, count)) / 16);
    }
  }
  return out;
}

function signaturesMatch(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let total = 0, changed = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    total += d;
    if (d > 2) changed++;
  }
  return changed <= Math.max(8, a.length * 0.08) && total / a.length <= 1.5;
}

/**
 * Printer manager: one active connection at a time. A remembered device list
 * lets a printer be re-selected without scanning again; the name-prefix
 * routing table above decides which transport to use.
 */
export class PrinterService extends Emitter {
  constructor() {
    super();
    this.state = 'disconnected';       // disconnected | connecting | connected | printing
    this.deviceName = '';
    this.batteryPercent = -1;
    this.transport = null;             // 'ble' | 'serial'
    // True only for the vendor ff00 printer families. The 10 FF xx control
    // commands (auto power-off, density, battery) are proprietary to those
    // printers; sending them to any other BLE device can be read as a
    // shutdown and switch the printer off, so they are gated on this flag.
    this.isVendorPrinter = false;
    this.printWidthDots = DEFAULT_PRINT_WIDTH;
    // BLE write payload, in bytes.  Larger is faster (fewer round-trips) but
    // a bigger burst; the Settings "Print speed" row controls this.
    this.printChunkBytes = BLE_NATIVE_CHUNK;
    this.protocol = 'escpos';          // 'escpos' | 'tspl'
    this.labelWidthMm = 58;
    // Cutting is opt-in.  A pocket printer has no cutter, and some firmware
    // treats the GS V cut bytes as a reset (the printer powers off the moment
    // a page is sent), so the default job is feed-only.
    this.cutPaper = false;
    // Protocol density: 0 light / 1 normal / 2 dark.  The Settings UI
    // shows 1..3 and is mapped down before it reaches this field.
    this.density = 1;
    /**
     * Job framing for the page: 'auto' uses the vendor `10 FF F1` job only
     * for recognised printer families, 'standard' always sends a bare
     * ESC/POS page, and 'vendor' forces the vendor wrapper.  Sending the
     * vendor job to an unknown printer is what made some printers switch
     * themselves off the moment Print was pressed.
     */
    this.jobFraming = 'auto';
    /** 'auto' | 'crisp' | 'dither' — see resolveShading(). */
    this.printShading = 'auto';
    this.printContrast = 1.2;
    this.printGamma = 1.12;
    this.printSharpen = 0.32;
    /** 0..1 edge smoothing before the 1-bit threshold (crisp line art). */
    this.printSoften = 0.5;
    /** Sent on every connect to restore the configured auto power-off. */
    this.autoShutMinutes = 0;
    this.remembered = readRemembered();

    this._gatt = null;
    this._device = null;
    this._writeChar = null;
    this._batteryTimer = null;
    // Standard Bluetooth Battery Service characteristics (180F/2A19) found
    // during discovery.  They are re-read by the battery poll, so a level
    // that failed to arrive on the first attempt still reaches the UI.
    this._batteryChars = [];
    // Readable vendor characteristics that might return the battery reply
    // when the firmware answers a read rather than a notification.
    this._probeChars = [];
    // True while a vendor battery query is waiting for its reply.  The UI
    // shows "Querying…" during that window and "Not available" afterwards,
    // instead of waiting forever.
    this._batteryPending = false;
    this._batteryAskedAt = 0;
    this._batteryPendingTimer = null;
    this._shutTimer = null;
    this._port = null;
    this._writer = null;
    this._reader = null;
    this._keepReading = false;

    // Outgoing jobs are kept whole and sliced by _pump().  Slicing late lets
    // the chunk size adapt (20 B → 182 B) without re-splitting already queued
    // data, which is what makes BLE printing so slow on iOS.
    this._queue = [];
    this._job = null;
    this._jobOffset = 0;
    this._jobGap = 0;
    this._pumping = false;

    this._bleChunkSize = 20;
    this._writeDelayMs = 0;
    this._preferNoResponse = true;
    this._paceAdapted = false;
    // A BLE notification can split a 2-byte battery reply into two packets;
    // remember a leading 0x02 so the percentage in the next packet is not
    // thrown away.
    this._awaitBatteryValue = false;

    // Guards against a repeated trigger (iOS/Bluefy quirk) re-sending the
    // same page over and over.
    this._lastPrintSig = null;
    this._lastPrintKey = '';
    this._lastPrintAt = 0;

    // Recover from the connection drops iOS sees during long writes.
    this.autoReconnect = true;
    this._reconnectTimer = 0;
    this._reconnectAttempts = 0;
    this._userDisconnect = false;
  }

  get connected() { return this.state === 'connected' || this.state === 'printing'; }

  /** iPhone/iPad detection, including iPadOS reporting itself as a Mac. */
  _isIos() {
    try {
      const ua = navigator.userAgent || '';
      return /iPad|iPhone|iPod/.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    } catch (_) { return false; }
  }

  /** True when running inside the native Capacitor (CoreBluetooth) shell. */
  _isNative() {
    try { return !!window.Capacitor?.isNativePlatform?.(); }
    catch (_) { return false; }
  }

  /* ── Web Bluetooth ─────────────────────────────────────── */

  /**
   * Scans and connects over BLE.
   *
   * On the web the chooser is filtered by the vendor ff00 service plus the
   * known printer name families.  On iOS the scan is deliberately *not*
   * service-filtered: CoreBluetooth only reports peripherals that
   * advertise the requested service, so a printer on a different service
   * UUID (such as the Seznik Nexa Pocket) would never appear in the list.
   * The native build therefore offers every nearby device and picks the
   * printer from that list.
   *
   * Pass `{ acceptAll: true }` to show every nearby BLE device instead of
   * the filtered list.
   * @param {object} [opts]
   */
  async connectBle(opts = {}) {
    if (!('bluetooth' in navigator)) {
      throw new Error(
        'Bluetooth is not available in this browser. On iOS open the app in Bluefy ' +
        '(Safari does not support Web Bluetooth); on Android/desktop use Chrome or Edge over HTTPS.'
      );
    }
    // A fresh, user-initiated connection starts at full speed again.
    this._paceAdapted = false;
    this._setState('connecting', 'Scanning for printers…');
    let request;
    if (opts.acceptAll) {
      request = {
        acceptAllDevices: true,
        optionalServices: [BLE_SERVICE, BLE_BATTERY_SERVICE]
      };
    } else {
      request = {
        filters: opts.filters || [
          { services: [BLE_SERVICE] },
          { services: [BLE_BATTERY_SERVICE] },
          ...BLE_NAME_PREFIXES.map(p => ({ namePrefix: p }))
        ],
        optionalServices: [BLE_SERVICE, BLE_BATTERY_SERVICE]
      };
    }
    const device = await navigator.bluetooth.requestDevice(request);
    await this._attachGatt(device);
  }

  /** Connects to an already-paired device selected from the remembered list. */
  async connectBleDevice(device) {
    this._setState('connecting', `Connecting to ${device.name || 'printer'}…`);
    await this._attachGatt(device);
  }

  /**
   * Reconnects the remembered printer without showing the browser chooser.
   * Chrome exposes previously permitted devices through getDevices().
   */
  async reconnectRemembered() {
    const r = this.remembered;
    if (!r) throw new Error('No printer remembered yet');
    if (r.transport === 'spp') {
      if (!spp.isSppAvailable()) {
        throw new Error('Classic Bluetooth printing works in the Android app');
      }
      await this.connectSppDevice({ name: r.name, address: r.id });
      return;
    }
    if (r.transport === 'serial') {
      throw new Error('Use the USB / serial bridge to reconnect');
    }
    if (!navigator.bluetooth?.getDevices) {
      this._setState('disconnected', 'Reconnect unavailable in this browser');
      throw new Error('This browser cannot reconnect automatically — scan again');
    }
    this._setState('connecting', `Reconnecting to ${r.name}…`);
    try {
      const devices = await navigator.bluetooth.getDevices();
      const dev = devices.find(d =>
        (r.id && d.id === r.id) || (!r.id && d.name === r.name));
      if (!dev) throw new Error(`${r.name} is not available — scan again`);
      await this._attachGatt(dev);
    } catch (err) {
      if (this.state === 'connecting') this._setState('disconnected', err.message);
      throw err;
    }
  }

  forgetRemembered() {
    this.remembered = null;
    writeRemembered(null);
    this.emit('state', this.snapshot());
  }

  _remember(id = '', transport = this.transport || 'ble') {
    this.remembered = {
      name: this.deviceName || 'Printer',
      id: id || '',
      transport,
      at: Date.now()
    };
    writeRemembered(this.remembered);
  }

  _watchDisconnect(device) {
    this._disconnectHandler = () => {
      if (this._device !== device) return;
      this._gatt = null;
      this._writeChar = null;
      this._queue.length = 0;
      this._job = null;
      this._jobOffset = 0;
      this.batteryPercent = -1;
      this._batteryChars = [];
      this._probeChars = [];
      if (this._shutTimer) { clearTimeout(this._shutTimer); this._shutTimer = null; }
      // A drop mid-transfer means the link could not keep up: slow down.
      if (this._pumping) {
        this._degradePacing();
        this._lastPrintKey = '';
        this._lastPrintSig = null;
      }
      this._setState('disconnected', 'Printer disconnected');
      // iOS drops the link during long writes; reconnect quietly instead of
      // making the user scan again.
      if (this.autoReconnect && !this._userDisconnect) this._scheduleReconnect();
    };
    try { device.addEventListener('gattserverdisconnected', this._disconnectHandler); } catch (_) {}
  }

  _clearGatt() {
    if (this._device && this._disconnectHandler) {
      try { this._device.removeEventListener('gattserverdisconnected', this._disconnectHandler); } catch (_) {}
    }
    if (this._shutTimer) { clearTimeout(this._shutTimer); this._shutTimer = null; }
    this._device = null;
    this._gatt = null;
    this._writeChar = null;
    this._queue.length = 0;
    this._job = null;
    this._jobOffset = 0;
    this._jobGap = 0;
    this._batteryChars = [];
    this._probeChars = [];
  }

  /**
   * After a mid-print drop, go back to the vendor chunk and double the
   * gap.  iOS controllers silently overflow on long no-response streams,
   * so backing off is what keeps the reconnected link stable.
   */
  _degradePacing() {
    if (this.transport !== 'ble') return;
    this._bleChunkSize = BLE_SAFE_CHUNK;
    this._writeDelayMs = Math.min(15, Math.max(4, Math.round((this._writeDelayMs || 2) * 2)));
    this._paceAdapted = true;
  }

  /** Retries a dropped BLE link with exponential backoff (max 4 tries). */
  _scheduleReconnect() {
    if (this._reconnectTimer || this._userDisconnect) return;
    const device = this._device;
    if (!device || this._reconnectAttempts >= 4) return;
    const attempt = this._reconnectAttempts++;
    const wait = Math.min(8000, 800 * Math.pow(2, attempt));
    this._reconnectTimer = setTimeout(async () => {
      this._reconnectTimer = 0;
      if (this.connected || this._userDisconnect || this._device !== device) return;
      try {
        this._setState('connecting', `Reconnecting (${attempt + 1}/4)…`);
        await this._attachGatt(device);
        this._reconnectAttempts = 0;
      } catch (_) {
        this._scheduleReconnect();
      }
    }, wait);
  }

  async _attachGatt(device) {
    this.deviceName = device.name || 'Printer';
    this.transport = 'ble';
    this._device = device;
    this._userDisconnect = false;
    // The vendor flag is decided from the advertised name *before* any
    // characteristic is touched, so that a reply that arrives while the
    // service is being set up is interpreted correctly.
    //
    // The proprietary 10 FF control commands are sent ONLY when the name
    // identifies one of the reference printer families.  The ff00 service
    // UUID is deliberately NOT enough: many unrelated printers reuse it,
    // and the 10 FF bytes are read by those as a shutdown command — the
    // printer turns itself off the moment it is connected.
    this.isVendorPrinter = isVendorCommandPrinter(this.deviceName);
    try {
      const server = await device.gatt.connect();
      this._gatt = server;
      this._watchDisconnect(device);

      let writeChar = null;
      let vendorWrite = null;
      const services = [];
      // The ff00 service is fetched first (it holds the write
      // characteristic on the reference printers), but its presence does
      // NOT mean the printer understands the 10 FF control commands.
      try { services.push(await server.getPrimaryService(BLE_SERVICE)); } catch (_) {}
      try { services.push(...await server.getPrimaryServices()); } catch (_) {}

      // Web Bluetooth exposes characteristics through the async
      // getCharacteristics() method.  `service.characteristics` is NOT part of
      // the spec; on Android Chrome it is undefined, so iterating it throws
      // "service.characteristics is not iterable".  Keep the property only as a
      // fallback for implementations that still provide an iterable.
      const characteristicsOf = async (service) => {
        try {
          const list = await service.getCharacteristics?.();
          if (list && typeof list[Symbol.iterator] === 'function') return [...list];
        } catch (_) {}
        const direct = service.characteristics;
        if (direct && typeof direct[Symbol.iterator] === 'function') return [...direct];
        return [];
      };

      const seen = new Set();
      for (const service of services) {
        if (!service || seen.has(service.uuid)) continue;
        seen.add(service.uuid);
        const serviceUuid = String(service.uuid || '').toLowerCase();
        const inVendorService = serviceUuid === BLE_SERVICE ||
          serviceUuid === '0000ff00' || serviceUuid === 'ff00';
        const characteristics = await characteristicsOf(service);
        for (const ch of characteristics) {
          // Guard against sparsely-filled discovery results.
          if (!ch || !ch.properties) continue;
          const props = ch.properties || {};
          const writable = props.write || props.writeWithoutResponse;
          const uuid = String(ch.uuid || '').toLowerCase();
          // Prefer the vendor write characteristic (ff02) over any other
          // writable characteristic the printer happens to expose.
          //
          // The UUID is compared in its short form as well: CoreBluetooth
          // reports 16-bit UUIDs as "ff02", while the Web Bluetooth spec
          // uses the expanded 128-bit form.  Comparing the long form only
          // never matched on iOS, so the preferred characteristic was
          // silently ignored and a different writable characteristic
          // could be picked instead.
          const isVendorWrite = uuid === BLE_WRITE ||
            uuid === '0000ff02' || uuid === 'ff02';
          const isBatteryLevel = uuid === BLE_BATTERY_LEVEL ||
            uuid === '00002a19' || uuid === '2a19';
          if (writable && isVendorWrite) vendorWrite = ch;
          else if (writable && !writeChar) writeChar = ch;
          if (isBatteryLevel) {
            // Standard Battery Level: safe on every printer, unlike the
            // vendor `10 FF` query.  Read once immediately and subscribe if
            // the characteristic supports notifications.
            await this._readBatteryCharacteristic(ch, props);
          }
          if (inVendorService && props.read && !writable && !isBatteryLevel &&
              !this._probeChars.includes(ch)) {
            // Keep readable non-write handles: some firmware answers the
            // battery query with a read instead of a notification.
            if (this._probeChars.length < 4) this._probeChars.push(ch);
          }
          if (!isBatteryLevel && inVendorService && (props.notify || props.indicate)) {
            // Subscribe to *every* notifying characteristic, not just
            // ff01/ff03.  Some firmwares emit the battery/status reply on a
            // different handle, and a missed subscription was why the UI sat
            // on "Querying…" forever.  Values are routed by meaning below.
            try {
              await ch.startNotifications();
              ch.addEventListener('characteristicvaluechanged', (e) => {
                const value = e.target.value;
                if (isBatteryLevel) {
                  const len = value?.byteLength ?? value?.length ?? 0;
                  if (len >= 1) {
                    this._setBattery(value.getUint8 ? value.getUint8(0) : value[0]);
                  }
                } else {
                  this._onVendorData(value);
                }
              });
            } catch (_) {}
          }
        }
      }

      // Last resort for stacks where enumeration yields nothing but direct
      // UUID lookup still works (some iOS / Bluefy builds).  Both the
      // long and the short form of ff02 are tried, because CoreBluetooth
      // reports the short one.
      if (!writeChar && !vendorWrite) {
        for (const service of services) {
          for (const uuid of [BLE_WRITE, 'ff02']) {
            try {
              const ch = await service?.getCharacteristic?.(uuid);
              if (ch) { vendorWrite = ch; break; }
            } catch (_) {}
          }
          if (vendorWrite) break;
        }
      }

      writeChar = vendorWrite || writeChar;
      if (!writeChar) {
        // Nothing writable was found.  On iOS this usually means the GATT
        // tree was read before the discovery finished, so the services are
        // fetched once more before giving up.
        try {
          const retry = await server.getPrimaryServices();
          for (const service of retry) {
            const characteristics = await characteristicsOf(service);
            for (const ch of characteristics) {
              const props = ch?.properties || {};
              if (props.write || props.writeWithoutResponse) {
                writeChar = ch;
                break;
              }
            }
            if (writeChar) break;
          }
        } catch (_) {}
      }
      if (!writeChar) throw new Error('No writable characteristic found');

      // Pick the write style and chunk size.
      //
      // There is no credit handshake: the reference protocol only replies to
      // status/battery queries.  The ACKed (with-response) path is used on
      // native iOS so a dropped packet is never silent; the no-response
      // path follows the reference driver's own pacing.
      const noResp = !!(writeChar.properties?.writeWithoutResponse &&
        writeChar.writeValueWithoutResponse);
      const withResp = !!(writeChar.properties?.write && writeChar.writeValueWithResponse);
      const writeType = chooseWriteType({
        noResp, withResp, native: this._isNative()
      });
      this._preferNoResponse = writeType === 'noresp';

      // Respect the characteristic's maximum value length to prevent printer crashes.
      //
      // The native iOS bridge now exposes the negotiated ATT MTU (the stock
      // Web Bluetooth property `maxValueLength` is not part of the spec and
      // used to default to 512, which was both unsafe and pointless because
      // every write was then capped at 20 anyway).
      const maxCharLength = Math.max(
        BLE_SAFE_CHUNK,
        Math.min(Number(writeChar.maxValueLength) || 512, BLE_MAX_CHUNK)
      );

      // Payload chosen by the in-app "Print speed" setting, clamped to the
      // characteristic's usable length so a low-MTU link can never receive
      // more than it can take.
      const wantedChunk = Math.max(BLE_SAFE_CHUNK, Math.min(
        PRINT_SPEED_CHOICES[PRINT_SPEED_CHOICES.length - 1],
        Number(this.printChunkBytes) || BLE_NATIVE_CHUNK
      ));
      const nativeChunk = Math.min(maxCharLength, wantedChunk);

      if (writeType === 'noresp') {
        if (!this._paceAdapted) {
          // Reference driver values (CoreBluetooth / Web Bluetooth):
          // 128-byte ACK-free writes with a 6 ms gap.  On the native iOS
          // link the pocket firmware's RX buffer is smaller, so it is driven
          // at the user-selected payload (40 B by default).
          this._bleChunkSize = this._isNative()
            ? nativeChunk
            : Math.min(maxCharLength, BLE_NO_RESP_CHUNK);
          this._writeDelayMs = BLE_NO_RESP_DELAY;
        }
      } else {
        // With-response: an ATT ack only proves the packet reached the
        // printer's BLE stack, not that its raster buffer drained.  A
        // 182-byte stream made this printer cut power on the first job, so
        // the native path uses the configured payload (40 B by default):
        // double the proven-safe 20 bytes, and capped at 120.
        this._bleChunkSize = this._isNative()
          ? nativeChunk
          : maxCharLength;
        // The ACKed write already blocks until the packet is accepted, so
        // the explicit gap is only a guard against a firmware that acks
        // faster than it drains.  4 ms keeps the page from crawling without
        // letting the RX buffer overrun.
        this._writeDelayMs = this._isNative() ? 4 : BLE_ACK_DELAY;
      }

      this._reconnectAttempts = 0;
      this._writeChar = writeChar;
      this._remember(device.id, 'ble');
      this._setState('connected', `Connected to ${this.deviceName}`);
      if (!this.isVendorPrinter) {
        this.emit('status', 'Connected — vendor control commands skipped');
      }
      this._afterConnect();
    } catch (err) {
      // Keep _device so automatic reconnection can retry, but drop the link.
      this._gatt = null;
      this._writeChar = null;
      this._queue.length = 0;
      this._job = null;
      this._jobOffset = 0;
      this._jobGap = 0;
      this._setState('disconnected', err.message || 'Connection failed');
      throw err;
    }
  }

  /**
   * Runs the printer's own housekeeping after a connect.
   *
   * Nothing here may switch the printer off, so no *state-changing* vendor
   * `10 FF` command (auto power-off, density, self-test) is sent on connect.
   * Those bytes are proprietary to the reference firmware; on a printer that
   * does not know the protocol they are read as a shutdown.  The battery
   * query is a read and is gated on the vendor name; the standard battery
   * service is read over plain GATT for every printer.
   */
  _afterConnect() {
    // Battery is read on connect for every printer: the vendor `10 FF 50 F1`
    // query is only sent to known vendor firmware, while the standard
    // Bluetooth Battery Service (180F/2A19) is read for anyone who exposes
    // it.  State-changing vendor commands stay gated on the vendor name.
    this._startBatteryPoll();
    // The firmware forgets the configured auto-shutdown time when it is
    // powered off, and falls back to its own (much shorter) default.  Restore
    // the saved value for known vendor firmware once the link has settled.
    // 0 means "never": writing it is both pointless and risky on some
    // firmware, so only a real timer is re-sent.
    if (this.isVendorPrinter && Number(this.autoShutMinutes) > 0) {
      if (this._shutTimer) clearTimeout(this._shutTimer);
      this._shutTimer = setTimeout(() => {
        this._shutTimer = null;
        if (this.connected && this.isVendorPrinter && this.autoShutMinutes > 0) {
          this.setShutTime(this.autoShutMinutes);
        }
      }, 2500);
    }
    this.emit('status', this.isVendorPrinter
      ? 'Connected — ready to print'
      : 'Connected — standard ESC/POS, vendor controls skipped');
  }

  /** True when a standard 180F battery characteristic was discovered. */
  get hasBatterySource() { return this._batteryChars.length > 0; }

  /** True while a vendor battery query is waiting for its reply. */
  get batteryPending() { return this._batteryPending === true; }

  /**
   * Polls every available battery source while connected so the UI shows a
   * level.  The vendor query is still gated on the printer name; the
   * standard GATT read is safe on any printer.
   */
  _startBatteryPoll() {
    this._stopBatteryPoll();
    const ask = () => {
      if (!this.connected) return;
      if (this.isVendorPrinter) this.queryBattery();
      this._pollStandardBattery();
    };
    // The first reply is easy to lose: the SPP socket or the BLE
    // notification subscription may still be settling right after connect.
    // Ask once at 250 ms, once at 1.5 s, then every minute.
    this._batteryTimers = [
      setTimeout(ask, 250),
      setTimeout(ask, 1500)
    ];
    this._batteryTimer = setInterval(ask, 60000);
  }

  _stopBatteryPoll() {
    if (this._batteryTimer) { clearInterval(this._batteryTimer); this._batteryTimer = null; }
    if (this._batteryTimers) {
      for (const t of this._batteryTimers) clearTimeout(t);
      this._batteryTimers = null;
    }
    if (this._batteryPendingTimer) {
      clearTimeout(this._batteryPendingTimer);
      this._batteryPendingTimer = null;
    }
    this._batteryPending = false;
  }

  /* ── Classic Bluetooth SPP (Android native, fast path) ── */

  /**
   * Connects a bonded classic-Bluetooth printer over RFCOMM.  BLE still
   * needs per-chunk pacing; classic SPP takes 512-byte chunks with no GATT
   * round-trips — the fast path the Android reference apps use.  iOS cannot
   * open RFCOMM sockets.
   * @param {{name?: string, address: string}} device a bonded device
   */
  async connectSppDevice(device) {
    if (!device?.address) throw new Error('No printer address given');
    this.deviceName = device.name || 'Classic printer';
    this.transport = 'spp';
    this._sppAddress = device.address;
    this._userDisconnect = false;
    this.isVendorPrinter = isVendorCommandPrinter(this.deviceName);
    try {
      await spp.connect(device.address);
      if (this._sppUnsub) for (const fn of this._sppUnsub) { try { fn(); } catch (_) {} }
      this._sppUnsub = [
        spp.onData((bytes) => this._onVendorData(bytes)),
        spp.onDisconnect(() => this._handleSppDrop())
      ];
      this._bleChunkSize = 512;
      // 512 B / 16 ms ≈ 32 KB/s.  The old 8 ms (64 KB/s) could overrun a
      // pocket printer's raster buffer on a long page: the first few lines
      // printed, then the firmware reset (seen as the printer switching off).
      // This stays far faster than the BLE path while leaving headroom.
      this._writeDelayMs = 16;
      this._preferNoResponse = true;
      this._reconnectAttempts = 0;
      this._remember(device.address, 'spp');
      this._setState('connected', `Connected to ${this.deviceName}`);
      this._afterConnect();
    } catch (err) {
      this._sppAddress = null;
      this._setState('disconnected', err.message || 'Connection failed');
      throw err;
    }
  }

  _handleSppDrop() {
    if (this._userDisconnect || this.transport !== 'spp') return;
    this.transport = null;
    this._sppAddress = null;
    this._stopBatteryPoll();
    if (this._sppUnsub) for (const fn of this._sppUnsub) { try { fn(); } catch (_) {} }
    this._sppUnsub = null;
    this._queue.length = 0;
    this._job = null;
    this._jobOffset = 0;
    this._setState('disconnected', 'Printer disconnected');
    this.emit('status', 'Classic Bluetooth connection dropped — tap Reconnect');
  }

  /** Single socket write, overridable in tests. */
  async _writeSpp(chunk) {
    await spp.writeHex(spp.toHex(chunk));
  }

  /* ── Web Serial (USB / classic bridges) ─────────────────── */

  async connectSerial() {
    if (!('serial' in navigator)) {
      throw new Error('Web Serial is not available on this browser.');
    }
    this._setState('connecting', 'Requesting serial device…');
    let port;
    try {
      port = await navigator.serial.requestPort();
    } catch (err) {
      this._setState('disconnected', 'Serial device not selected');
      throw err;
    }
    try {
      await port.open({ baudRate: 9600 });
    } catch (err) {
      this._setState('disconnected', `Could not open port: ${err.message}`);
      throw err;
    }
    this._port = port;
    this._writer = port.writable.getWriter();
    this.transport = 'serial';
    // Web Serial does not expose a product name.  Keep the remembered name
    // when there is one so model detection (e.g. a 384-dot pocket head)
    // still works over the SPP bridge.
    const rememberedName = this.remembered?.name;
    this.deviceName = rememberedName && rememberedName !== 'Printer'
      ? rememberedName
      : 'Serial printer';
    // A serial/SPP bridge is an explicit printer link, but the device
    // behind it is still unknown, so the proprietary 10 FF commands stay
    // off.  Printing itself (ESC/POS / TSPL) works without them.
    this.isVendorPrinter = false;
    this._remember('', 'serial');
    this._setState('connected', 'Connected to serial printer');
    this._startSerialRead();
    this._afterConnect();
  }

  async _startSerialRead() {
    if (!this._port?.readable) return;
    this._keepReading = true;
    const decoder = new TextDecoder();
    (async () => {
      try {
        this._reader = this._port.readable.getReader();
        while (this._keepReading) {
          const { value, done } = await this._reader.read();
          if (done) break;
          if (value?.length) this._onVendorData(value);
        }
      } catch (_) {}
    })();
  }

  /* ── Vendor replies ────────────────────────────────────── */

  /**
   * Reads the standard Bluetooth Battery Service characteristic (180F/2A19)
   * and subscribes to it when the printer notifies.  This is safe on every
   * firmware: it is a plain GATT read, not a vendor `10 FF` command.
   */
  async _readBatteryCharacteristic(ch, props = ch?.properties || {}) {
    if (!ch) return false;
    // Keep the characteristic so the poll can retry a read that failed while
    // the link was still settling after connect.
    if (!this._batteryChars.includes(ch)) this._batteryChars.push(ch);
    let read = false;
    try {
      const value = await ch.readValue?.();
      if (value && (value.byteLength ?? value.length) >= 1) {
        this._setBattery(value.getUint8 ? value.getUint8(0) : value[0]);
        read = true;
      }
    } catch (_) {}
    if (props.notify || props.indicate) {
      try {
        await ch.startNotifications();
        ch.addEventListener('characteristicvaluechanged', (e) => {
          const v = e.target.value;
          if (!v || (v.byteLength ?? v.length) < 1) return;
          this._setBattery(v.getUint8 ? v.getUint8(0) : v[0]);
        });
        read = true;
      } catch (_) {}
    }
    return read;
  }

  /**
   * Re-reads every standard battery characteristic.  Returns the number of
   * values that came back, so the UI can tell "no battery source" apart from
   * "reading right now".
   */
  async _pollStandardBattery() {
    if (!this.connected) return 0;
    let count = 0;
    for (const ch of this._batteryChars || []) {
      try {
        const value = await ch.readValue?.();
        if (value && (value.byteLength ?? value.length) >= 1) {
          this._setBattery(value.getUint8 ? value.getUint8(0) : value[0]);
          count++;
        }
      } catch (_) {}
    }
    return count;
  }

  /**
   * Public battery refresh for the Printer screen.  Works for both vendor
   * firmware and the standard 180F service.
   */
  async refreshBattery() {
    if (!this.connected) return false;
    let available = false;
    if (this.batteryPercent < 0) this._markBatteryPending();
    if (this.isVendorPrinter) {
      this.queryBattery();
      available = true;
    }
    if (await this._pollStandardBattery()) available = true;
    return available;
  }

  /**
   * Handles a reply from the printer.
   *
   * The verified LuckPrinter protocol has no credit-byte handshake: the
   * printer sends `02 <percent>` for a battery query and `01 <flags>` for a
   * status query.  An earlier build treated a 3-byte `02 …` packet as a
   * request and injected `0xF0` into the stream; in the middle of a raster
   * that stray byte shifts every following row and can make the firmware
   * abort the page.  Replies are therefore observed, never answered.
   *
   * The battery percentage is the last byte of the `10 FF 50 F1` reply.
   * It is only interpreted for a known vendor printer, because an unknown
   * printer's notification is not a battery level.
   */
  _onVendorData(data) {
    if (!data) return;
    // Web Bluetooth delivers a DataView here, the serial reader a Uint8Array.
    const len = data.byteLength ?? data.length;
    if (!len) return;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = data.getUint8 ? data.getUint8(i) : (data[i] & 0xFF);
    }
    if (!this.isVendorPrinter) return;
    const first = bytes[0];

    // Continuation of a battery reply whose 0x02 header arrived alone.
    if (this._awaitBatteryValue) {
      this._awaitBatteryValue = false;
      if (first <= 100) {
        this._setBattery(first);
        return;
      }
    }
    // 0xAA / "OK" is the job-close acknowledgement.  There is nothing to
    // send back; it only confirms the page was accepted.
    if (first === 0xAA) return;

    // Battery replies are not framed identically by every firmware.  The
    // common one is `02 <percent>`, but rebrands answer `10 FF 50 F1 <pct>`
    // or a single raw byte.  While a query is in flight, take the first
    // plausible percentage after a 0x02 marker, then fall back to the last
    // byte of a short vendor reply.  A status reply (`01 <flags>`) is
    // explicitly excluded so its bit flags are never read as a percentage.
    const batteryWindow = this._batteryPending &&
      Date.now() - this._batteryAskedAt < 5000;
    if (first === 0x02 || (batteryWindow && bytes.indexOf(0x02) >= 0)) {
      const marker = first === 0x02 ? 0 : bytes.indexOf(0x02);
      for (let i = marker + 1; i < len; i++) {
        if (bytes[i] === 0x02) continue;
        if (bytes[i] <= 100) {
          this._setBattery(bytes[i]);
          return;
        }
      }
      if (len === 1) this._awaitBatteryValue = true;
      return;
    }
    if (batteryWindow && first !== 0x01 && len <= 8) {
      // `10 FF 50 F1 <pct>` / `10 FF 50 <pct>`, or one raw percentage byte.
      const last = bytes[len - 1];
      if (last <= 100) this._setBattery(last);
    }
  }

  /** Records a charge level (0..100) and refreshes the UI subscribers. */
  _setBattery(pct) {
    const n = Math.round(Number(pct));
    if (!Number.isFinite(n) || n < 0 || n > 100) return;
    this._batteryPending = false;
    if (this._batteryPendingTimer) {
      clearTimeout(this._batteryPendingTimer);
      this._batteryPendingTimer = null;
    }
    if (n === this.batteryPercent) return;
    this.batteryPercent = n;
    this.emit('battery', n);
    this.emit('state', this.snapshot());
  }

  /* ── Sending ───────────────────────────────────────────── */

  /**
   * Queues bytes for the printer. Jobs are kept whole; _pump() slices them
   * with the negotiated chunk size (20 B … 182 B for BLE, 512 B serial).
   */
  send(bytes) {
    return this.sendSegments([{ bytes }]);
  }

  /**
   * Queues a job as ordered segments with a firmware settle gap after each
   * one.  The printer processes the vendor job as a state machine; the
   * pauses keep a burst of raster data from overrunning the command stage.
   *
   * @param {Array<{bytes: Uint8Array, gap?: number}>} segments
   */
  sendSegments(segments) {
    if (!this.connected) {
      this.emit('error', 'Printer not connected');
      return false;
    }
    let queued = false;
    for (const seg of segments || []) {
      if (!seg?.bytes?.length) continue;
      this._queue.push({ bytes: seg.bytes, gap: Math.max(0, Number(seg.gap) || 0) });
      queued = true;
    }
    if (!queued) return true;
    this._pump();
    return true;
  }

  _chunkSize() {
    if (this.transport === 'serial' || this.transport === 'spp') return 512;

    // BLE payload is negotiated at connect: the full ACKed MTU on the
    // with-response path (native iOS), or 128 bytes on the paced
    // no-response path.  `_degradePacing()` lowers this after a bad link.
    // The characteristic limit is still honoured so an older 23-byte MTU
    // can never receive a 182-byte write.
    const maxCharLength = Math.max(
      BLE_SAFE_CHUNK,
      Math.min(Number(this._writeChar?.maxValueLength) || 512, BLE_MAX_CHUNK)
    );
    return Math.max(
      BLE_SAFE_CHUNK,
      Math.min(maxCharLength, Number(this._bleChunkSize) || BLE_SAFE_CHUNK)
    );
  }

  async _pump() {
    if (this._pumping) return;
    this._pumping = true;
    this._setState('printing', 'Printing…');
    try {
      while (true) {
        if (!this._job) {
          const entry = this._queue.shift();
          this._job = entry?.bytes || null;
          this._jobGap = entry?.gap || 0;
          this._jobOffset = 0;
          if (!this._job) break;
        }
        const step = this._chunkSize();
        const end = Math.min(this._job.length, this._jobOffset + step);
        const chunk = this._job.subarray(this._jobOffset, end);

        if (this.transport === 'serial') {
          await this._writer.write(chunk);
        } else if (this.transport === 'spp') {
          await this._writeSpp(chunk);
        } else {
          try {
            await this._writeGatt(chunk);
          } catch (err) {
            // Whether the link rejected the size or its buffer filled up,
            // halve the payload and retry this chunk.  A failed 182-byte
            // write steps down to 91, then 45, then the firmware-safe 20;
            // each retry re-sends the same offset, so no bytes are lost or
            // duplicated.  Only after 20 bytes fails is the link broken.
            if (step > BLE_SAFE_CHUNK) {
              this._bleChunkSize = Math.max(BLE_SAFE_CHUNK, Math.floor(step / 2));
              this._writeDelayMs = Math.max(this._writeDelayMs || 0, 4);
              continue;
            }
            throw err;
          }
        }

        this._jobOffset = end;
        if (this._jobOffset >= this._job.length) {
          const gap = this._jobGap;
          this._job = null;
          this._jobOffset = 0;
          this._jobGap = 0;
          if (gap > 0) await new Promise(r => setTimeout(r, gap));
        }
        const delay = this.transport === 'serial' ? 8 : this._writeDelayMs;
        if (delay > 0) await new Promise(r => setTimeout(r, delay));
      }
      this._setState('connected', 'Print sent');
    } catch (err) {
      // Never replay a half-sent page: stale chunks would print again after
      // a reconnect, which is what made iOS repeat the same text.
      this._queue.length = 0;
      this._job = null;
      this._jobOffset = 0;
      this._jobGap = 0;
      // The failed page never printed, so a retry must not be mistaken for
      // the iOS double-trigger and silently suppressed.
      this._lastPrintKey = '';
      this._lastPrintSig = null;
      this._lastPrintAt = 0;
      this._degradePacing();
      this._setState('disconnected', `Write failed: ${err.message}`);
      this.emit('error', err.message);
      if (this.autoReconnect && !this._userDisconnect && this._device) {
        this._scheduleReconnect();
      }
    } finally {
      this._pumping = false;
    }
  }

  /** Chooses the GATT write type from the characteristic's properties. */
  async _writeGatt(chunk) {
    const ch = this._writeChar;
    if (!ch) throw new Error('Printer not connected');
    if (this._preferNoResponse &&
        ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse) {
      await ch.writeValueWithoutResponse(chunk);
    } else if (ch.properties?.write && ch.writeValueWithResponse) {
      await ch.writeValueWithResponse(chunk);
    } else if (ch.writeValueWithoutResponse && ch.properties?.writeWithoutResponse) {
      await ch.writeValueWithoutResponse(chunk);
    } else {
      await ch.writeValue(chunk);
    }
  }

  /* ── High-level print ──────────────────────────────────── */

  /**
   * True when the page should travel inside the vendor `10 FF F1` job.
   *
   * The vendor wrapper is only safe on firmware that understands it.  On a
   * standard ESC/POS printer those bytes can be interpreted as a reset or
   * shutdown (the printer turns itself off the moment Print is pressed).
   * `auto` keeps the wrapper for the known vendor families and sends a
   * plain page everywhere else; the Settings choice can override it.
   */
  usesVendorJob() {
    if (this.jobFraming === 'vendor') return true;
    if (this.jobFraming === 'standard') return false;
    return this.isVendorPrinter;
  }

  /**
   * Builds the ordered wire segments for one page.
   *
   * `page` contains only the raster (or text body); the feed is a separate
   * segment so the firmware can finish the bitmap before it is asked to
   * advance.  Each segment carries the settle gap from JOB_GAPS.
   *
   * The order is the verified SDK order: enable, wake, density, raster.
   * Sending density before the job is enabled leaves some firmware with a
   * stale head setting and a job that starts in the wrong mode.
   */
  _frameSegments(page, { feedDots = 0, density = null } = {}) {
    const vendor = this.usesVendorJob();
    const segments = [];
    if (vendor) {
      segments.push({ bytes: startPrintJob(), gap: JOB_GAPS.enable });
      segments.push({ bytes: printerWakeup(), gap: JOB_GAPS.wake });
      segments.push({
        bytes: setDensity(density == null ? this.density : density),
        gap: JOB_GAPS.density
      });
    }
    // The whole page is one GS v 0 raster.  Only one command is sent, so the
    // motor never has to stop and restart in the middle of the image (which
    // is what printed as fragments/gaps).
    if (page?.length) {
      segments.push({
        bytes: page,
        gap: vendor && feedDots > 0 ? JOB_GAPS.raster : 0
      });
    }
    if (feedDots > 0) {
      segments.push({ bytes: paperFeed(feedDots), gap: JOB_GAPS.feed });
    }
    if (vendor) segments.push({ bytes: stopPrintJob(), gap: JOB_GAPS.stop });
    return segments;
  }

  /** Concatenated job (used by callers that need the raw byte stream). */
  _framePage(page) {
    const parts = this._frameSegments(page).map(s => s.bytes);
    const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let o = 0;
    for (const b of parts) { out.set(b, o); o += b.length; }
    return out;
  }

  /**
   * Prints an image, scaling it to the configured head width first.
   * Uses gamma-corrected Floyd–Steinberg halftoning so thin pen
   * strokes survive on 1-bit thermal paper.
   * @param {ImageData} img
   */
  printImage(img, meta = {}) {
    if (!this.connected) { this.emit('error', 'Printer not connected'); return false; }
    // Known 203 dpi pocket printers are capped at 384 dots (their line
    // buffer is 48 bytes/row).  Every other printer keeps the configured
    // width with a 576-dot floor: a 384-dot fallback here printed the page
    // two-thirds wide on a 2-inch / 304 dpi head, which read as "the font
    // is small".  The 608-dot maximum still protects the head.
    const compact = isCompactHeadPrinter(this.deviceName);
    const headMax = compact ? COMPACT_PRINT_WIDTH : MAX_PRINT_WIDTH;
    const widthFloor = compact ? 320 : DEFAULT_PRINT_WIDTH;
    const width = Math.min(headMax,
      Math.max(widthFloor, Number(this.printWidthDots) || DEFAULT_PRINT_WIDTH));

    // Resample the high-resolution (3×) page down to the exact head width.
    // The box filter here is what turns supersampled strokes into clean
    // edges instead of stair-steps.
    let source = img;
    if (img.width !== width) {
      const targetH = Math.max(1, Math.round(img.height * (width / img.width)));
      source = scaleImageData(img, width, targetH);
    }

    const dither = resolveShading(this.printShading, meta?.photo === true) === 'dither';
    const halftone = {
      dither,
      crisp: !dither,
      contrast: this.printContrast ?? 1.2,
      gamma: this.printGamma ?? 1.12,
      sharpen: this.printSharpen ?? 0.32,
      soften: this.printSoften ?? 0.5,
      cut: this.cutPaper === true
    };
    // TSPL is a label language, not an ESC/POS raster, so it never travels
    // inside the vendor job wrapper.
    const isTspl = this.protocol === 'tspl';
    // One raster command per page.  Splitting the page into bands made the
    // motor stop and restart every few millimetres, which printed as
    // fragments/gaps on the target hardware.  The small native write pace
    // (40 bytes per ACKed write, backing off to 20) keeps the printer's RX
    // buffer from overrunning, which was the real cause of the first-print
    // shutdown.
    const page = isTspl ? null : escposRaster(source, { ...halftone, feed: false });
    // A page that is mostly ink (large handwriting) must not also be burned
    // at the Dark setting: that combination is what trips the printer's
    // over-current protection partway down the page.
    const density = safeDensity(this.density, inkCoverage(source));

    // iOS/Bluefy can fire the same print twice.  A caller-supplied key
    // (template + values + hand settings) catches that reliably even when
    // the re-render jitters the strokes; a coarse pixel signature is the
    // fallback for freehand/image prints.  Both are suppressed only while
    // the first job is in flight or within a very short cooldown, so a
    // deliberate second print of the same page still works.
    const sig = contentSignature(source);
    const key = meta?.key || '';
    const now = Date.now();
    const keyRepeat = key && key === this._lastPrintKey &&
      (this._pumping || now - this._lastPrintAt < 2500);
    // Pixel comparison only for unkeyed prints (freehand/image), and never
    // across a keyed page: two different short predictions can look alike.
    const pixelRepeat = !key && !this._lastPrintKey &&
      signaturesMatch(sig, this._lastPrintSig) &&
      (this._pumping || now - this._lastPrintAt < 1200);
    if (keyRepeat || pixelRepeat) {
      this.emit('status', 'Duplicate print ignored');
      return true;
    }
    this._lastPrintKey = key;
    this._lastPrintSig = sig;
    this._lastPrintAt = now;

    // Known vendor firmware needs the job wrapper (job open, wake, density,
    // job close); a standard ESC/POS printer gets a bare page.  The feed is
    // its own segment, after the raster has had time to drain.
    return this.sendSegments(isTspl
      ? [{ bytes: tsplBitmap(source, this.labelWidthMm, halftone) }]
      : this._frameSegments(page, { feedDots: PRINT_FEED_DOTS, density }));
  }

  /** Prints a canvas (template preview, drawing, photo) at head width. */
  printCanvas(canvas, meta = {}) {
    if (!canvas) { this.emit('error', 'Nothing to print'); return false; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return this.printImage(img, meta);
  }

  printText(text) {
    const body = new TextEncoder().encode(`${text}\n\n\n`);
    const cut = this.cutPaper === true;
    // No ESC @: inside a vendor job a buffer reset aborts the job.
    const out = new Uint8Array(body.length + 8);
    out.set(body, 0);
    let n = body.length;
    if (cut) { out[n++] = 0x1D; out[n++] = 0x56; out[n++] = 66; out[n++] = 3; }
    // Text is tiny and already ends in newlines, so one contiguous job is
    // fine here (and keeps the plain-text path trivial to test).
    return this.send(this._framePage(out.subarray(0, n)));
  }

  /**
   * Vendor control commands.
   *
   * Every one of these is refused for a printer that is not known to
   * speak the `10 FF` protocol.  Writing them to an unknown printer can
   * switch it off, so the app never sends them speculatively.
   */
  queryBattery() {
    if (!this.isVendorPrinter) return false;
    if (this.batteryPercent < 0) this._markBatteryPending();
    return this.send(batteryQuery());
  }

  /**
   * Marks a vendor battery query as in flight.  If no reply arrives within
   * four seconds the UI stops saying "Querying…" and reports that the
   * printer does not return a level; the minute-long poll still retries.
   */
  _markBatteryPending() {
    this._batteryPending = true;
    this._batteryAskedAt = Date.now();
    this.emit('state', this.snapshot());
    if (this._batteryPendingTimer) clearTimeout(this._batteryPendingTimer);
    // A notification is the normal reply path, but some firmware answers a
    // read on its status handle instead.  Probe once, shortly after the
    // query, before giving up on the level.
    setTimeout(() => { this._probeVendorReads(); }, 800);
    this._batteryPendingTimer = setTimeout(() => {
      this._batteryPendingTimer = null;
      if (this.connected && this.batteryPercent < 0) {
        this._batteryPending = false;
        this.emit('state', this.snapshot());
      }
    }, 4000);
  }
  /**
   * Tries reading the vendor status handles while a battery query is
   * pending.  Harmless when they do not exist: every read is guarded and the
   * response is parsed by the same reply handler as a notification.
   */
  async _probeVendorReads() {
    if (!this.connected || !this._batteryPending || this.batteryPercent >= 0) return;
    for (const ch of this._probeChars || []) {
      try {
        const value = await ch.readValue?.();
        if (value && (value.byteLength ?? value.length) >= 1) {
          this._onVendorData(value);
          if (this.batteryPercent >= 0) return;
        }
      } catch (_) {}
    }
  }

  /**
   * Sets the BLE write payload from the Settings "Print speed" row.
   * Applied immediately on a live link and used on the next connect.
   * @param {number} bytes 20..120
   */
  setPrintSpeed(bytes) {
    const n = Math.max(BLE_SAFE_CHUNK, Math.min(
      PRINT_SPEED_CHOICES[PRINT_SPEED_CHOICES.length - 1],
      Math.round(Number(bytes) || BLE_NATIVE_CHUNK)
    ));
    this.printChunkBytes = n;
    if (this.transport === 'ble' && this._writeChar) {
      const maxLen = Math.max(BLE_SAFE_CHUNK,
        Math.min(Number(this._writeChar.maxValueLength) || 512, BLE_MAX_CHUNK));
      this._bleChunkSize = Math.min(maxLen, n);
      this._paceAdapted = true;
    }
    this.emit('state', this.snapshot());
    return n;
  }

  setShutTime(minutes) {
    if (!this.isVendorPrinter) return false;
    const m = Math.max(0, Math.min(255, Math.round(Number(minutes) || 0)));
    return this.send(setShutTime(m));
  }
  requestStatus() { if (!this.isVendorPrinter) return false; return this.send(printerStatus()); }
  selfTest() { if (!this.isVendorPrinter) return false; return this.send(selfTest()); }
  setDensity(d) {
    this.density = Math.max(0, Math.min(2, Math.round(Number(d)) || 0));
    if (!this.isVendorPrinter) return false;
    return this.send(setDensity(this.density));
  }

  async disconnect() {
    this._userDisconnect = true;
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = 0; }
    this._reconnectAttempts = 0;
    this._keepReading = false;
    this._stopBatteryPoll();
    if (this._shutTimer) { clearTimeout(this._shutTimer); this._shutTimer = null; }
    if (this.transport === 'spp') {
      try { await spp.disconnect(); } catch (_) {}
      if (this._sppUnsub) for (const fn of this._sppUnsub) { try { fn(); } catch (_) {} }
      this._sppUnsub = null;
      this._sppAddress = null;
    }
    try { this._reader?.cancel(); } catch (_) {}
    try { this._writer?.releaseLock(); } catch (_) {}
    try { await this._port?.close(); } catch (_) {}
    try { this._gatt?.disconnect(); } catch (_) {}
    this._clearGatt();
    this._port = null; this._writer = null; this._reader = null;
    this.batteryPercent = -1;
    this._setState('disconnected', 'Disconnected');
  }

  _setState(state, message) {
    this.state = state;
    this.emit('state', this.snapshot());
    if (message) this.emit('status', message);
  }

  snapshot() {
    return {
      state: this.state,
      connected: this.connected,
      deviceName: this.deviceName,
      batteryPercent: this.batteryPercent,
      batteryPending: this.batteryPending,
      hasBatterySource: this.hasBatterySource,
      transport: this.transport,
      isVendorPrinter: this.isVendorPrinter,
      printWidthDots: this.printWidthDots,
      printShading: this.printShading,
      protocol: this.protocol,
      remembered: this.remembered,
      cutPaper: this.cutPaper,
      jobFraming: this.jobFraming,
      autoShutMinutes: this.autoShutMinutes
    };
  }
}

/* ── Canvas helpers ─────────────────────────────────────── */

/**
 * Scales an ImageData.  Downscales use an exact area-average (box) filter,
 * which is deterministic across Chrome, Bluefy and other WebViews and gives
 * cleaner 304 dpi edges than relying on the canvas resampler.  Upscales fall
 * back to the browser's high-quality smoothing.
 */
export function scaleImageData(img, targetW, targetH) {
  const { width: sw, height: sh, data } = img;
  if (targetW === sw && targetH === sh) return img;

  if (targetW <= sw && targetH <= sh) {
    const out = new Uint8ClampedArray(targetW * targetH * 4);
    for (let ty = 0; ty < targetH; ty++) {
      const sy0 = (ty * sh) / targetH;
      const sy1 = ((ty + 1) * sh) / targetH;
      const y0 = Math.floor(sy0);
      const y1 = Math.ceil(sy1);
      for (let tx = 0; tx < targetW; tx++) {
        const sx0 = (tx * sw) / targetW;
        const sx1 = ((tx + 1) * sw) / targetW;
        const x0 = Math.floor(sx0);
        const x1 = Math.ceil(sx1);
        let r = 0, g = 0, b = 0, a = 0, total = 0;
        for (let sy = y0; sy < y1; sy++) {
          const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
          if (wy <= 0) continue;
          for (let sx = x0; sx < x1; sx++) {
            const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
            if (wx <= 0) continue;
            const w = wx * wy;
            const i = (sy * sw + sx) * 4;
            const alpha = data[i + 3] / 255;
            r += data[i] * alpha * w;
            g += data[i + 1] * alpha * w;
            b += data[i + 2] * alpha * w;
            a += data[i + 3] * w;
            total += w;
          }
        }
        const o = (ty * targetW + tx) * 4;
        if (total > 0) {
          const alpha255 = a / total;          // 0..255
          const alpha = alpha255 / 255;        // 0..1
          const paper = 255 * (1 - alpha);     // composite over white paper
          out[o] = r / total + paper;
          out[o + 1] = g / total + paper;
          out[o + 2] = b / total + paper;
          out[o + 3] = alpha255;
        } else {
          out[o] = out[o + 1] = out[o + 2] = 255;
          out[o + 3] = 255;
        }
      }
    }
    return { width: targetW, height: targetH, data: out };
  }

  const c = document.createElement('canvas');
  c.width = targetW; c.height = targetH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const src = document.createElement('canvas');
  src.width = sw; src.height = sh;
  src.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, targetW, targetH);
  return ctx.getImageData(0, 0, targetW, targetH);
}

/** Rasterises an SVG markup string to ImageData at the given width. */
export async function rasterizeSvg(svgMarkup, width, height) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('SVG raster failed'));
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const printer = new PrinterService();
