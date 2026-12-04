#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════
   Builds src/js/preloaded-handwriting.js from a recorded hand.

   Usage:
     node tools/make-preload.mjs my-hand.hand.json
     node tools/make-preload.mjs export.json --hand "My handwriting"
     node tools/make-preload.mjs export.json --out src/js/preloaded-handwriting.js
     node tools/make-preload.mjs my-hand.hand.json --variants 3

   Add only the glyphs you re-recorded, filling the rest from the
   hand that is currently bundled:
     node tools/make-preload.mjs new-takes.hand.json \
       --base hands/current.hand.json --merge

   The input may be either a single exported hand or the full
   `{ hands: [...], activeId }` blob from localStorage.  Strokes
   are down-sampled so the bundled module stays small.

   Every real take recorded with "Add another way to write this"
   is kept (up to `--variants`, default 3).  Only when a glyph has
   a single take does the generator synthesise a second variant,
   so repeated letters still differ.  Pass `--no-synth` to disable
   that and bundle only the recorded takes.
   ═══════════════════════════════════════════════════════════ */

import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
let input = null;
let outPath = path.resolve('src/js/preloaded-handwriting.js');
let wanted = null;
let basePath = null;
let baseWanted = null;
let merge = false;
let maxVariants = 3;
let synthesise = true;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--hand') { wanted = args[++i] ?? null; continue; }
  if (a === '--out') { outPath = path.resolve(args[++i] ?? outPath); continue; }
  if (a === '--base') { basePath = args[++i] ?? null; continue; }
  if (a === '--base-hand') { baseWanted = args[++i] ?? null; continue; }
  if (a === '--merge') { merge = true; continue; }
  if (a === '--variants') {
    const n = Number(args[++i]);
    if (!Number.isFinite(n) || n < 1) {
      console.error('--variants needs a positive number');
      process.exit(1);
    }
    maxVariants = Math.floor(n);
    continue;
  }
  if (a === '--no-synth') { synthesise = false; continue; }
  if (!a.startsWith('--') && !input) input = a;
}
if (!input) {
  console.error('Usage: node tools/make-preload.mjs <hand.json> [--hand NAME] [--variants N] [--no-synth] [--base FILE] [--merge] [--out FILE]');
  process.exit(1);
}

const round = (v, n) => Number(Number(v).toFixed(n));

function selectHand(data, name) {
  if (Array.isArray(data?.hands)) {
    return name
      ? data.hands.find(h => h.name === name || h.id === name)
      : data.hands.find(h => h.id === data.activeId) || data.hands[0];
  }
  return data?.chars ? data : null;
}

async function readHand(file, name) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  const hand = selectHand(data, name);
  if (!hand || !hand.chars || !Object.keys(hand.chars).length) {
    throw new Error(`No usable hand with glyphs found in ${file}`);
  }
  return hand;
}

let hand;
let baseHand = null;
try {
  hand = await readHand(input, wanted);
  if (basePath) baseHand = await readHand(basePath, baseWanted);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

function downsample(pts, max = 44) {
  if (pts.length <= max) return pts;
  const out = [];
  let last = -1;
  for (let i = 0; i < max; i++) {
    const idx = Math.round((i * (pts.length - 1)) / (max - 1));
    if (idx === last) continue;
    last = idx;
    out.push(pts[idx]);
  }
  return out;
}

/** Flattens one recorded take to the compact [x,y,p, x,y,p, …] form. */
function encodeVariant(v) {
  const strokes = [];
  for (const stroke of v?.strokes || []) {
    if (!stroke?.length) continue;
    const flat = [];
    for (const p of downsample(stroke)) {
      flat.push(round(p[0], 4), round(p[1], 4),
        round(Number.isFinite(+p[2]) ? +p[2] : 0.5, 3));
    }
    if (flat.length) strokes.push(flat);
  }
  if (!strokes.length) return null;
  return {
    adv: round(Number.isFinite(+v.adv) ? +v.adv : 0.62, 4),
    strokes
  };
}

function takesOf(source, ch) {
  const variants = source?.chars?.[ch];
  if (!variants) return [];
  return (Array.isArray(variants) ? variants : [variants])
    .filter(v => v?.strokes?.length)
    .map(encodeVariant)
    .filter(Boolean);
}

const chars = {};
let realTakes = 0;
let bundledTakes = 0;
const allChars = new Set([
  ...Object.keys(hand.chars),
  ...Object.keys(baseHand?.chars || {})
]);
for (const ch of allChars) {
  const fresh = takesOf(hand, ch);
  const old = takesOf(baseHand, ch);
  let encoded;
  if (fresh.length) {
    encoded = merge ? [...fresh, ...old].slice(0, maxVariants) : fresh.slice(0, maxVariants);
    realTakes += fresh.length;
  } else {
    encoded = old.slice(0, maxVariants);
    realTakes += old.length;
  }
  if (!encoded.length) continue;
  chars[ch] = encoded;
  bundledTakes += encoded.length;
}

if (!Object.keys(chars).length) {
  console.error('No usable glyph strokes found in', input);
  process.exit(1);
}

const variantCounts = Object.values(chars).map(v => v.length);
const multi = variantCounts.filter(n => n > 1).length;

const payload = {
  id: hand.id || 'preloaded',
  name: hand.name || 'My handwriting',
  spaceAdv: round(Number.isFinite(+hand.spaceAdv) ? +hand.spaceAdv
    : Number.isFinite(+baseHand?.spaceAdv) ? +baseHand.spaceAdv : 0.42, 4),
  chars
};
const raw = JSON.stringify(payload);

const template = `/* ═══════════════════════════════════════════════════════════
   PRELOADED HANDWRITING

   Generated by tools/make-preload.mjs from a recorded alphabet.
   The stroke table is bundled with the app so the personal hand is
   present on web, Android and iOS without any recording step.
   Do not hand-edit; re-run the generator instead.

   Format (compact):
     chars[char] = [ { adv, strokes: [ [x,y,pressure, …], … ] }, … ]
     x/y are glyph units (baseline 0, x-height 1, up = negative).
     Each entry in chars[char] is one real take from the recorder.

   buildPreloadedHand() decodes the table.  Glyphs with a single
   take get one synthesised variant so repeated letters differ;
   glyphs recorded with "Add another way to write this" keep all of
   their real takes.  See HANDWRITING_GUIDE.md.
   ═══════════════════════════════════════════════════════════ */

const RAW = ${raw};
const SYNTHESISE_MISSING = ${synthesise};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function decodeStroke(flat) {
  const pts = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    pts.push([flat[i], flat[i + 1], flat[i + 2]]);
  }
  return pts;
}

function decodeVariant(v) {
  return { adv: v.adv, strokes: (v.strokes || []).map(decodeStroke) };
}

/** Small deterministic transform so a synthetic take is visibly different. */
function makeVariant(glyph, seed) {
  const rnd = mulberry32(seed);
  const rot = (rnd() - 0.5) * 0.05;
  const sx = 1 + (rnd() - 0.5) * 0.07;
  const sy = 1 + (rnd() - 0.5) * 0.09;
  const shear = (rnd() - 0.5) * 0.05;
  const dx = (rnd() - 0.5) * 0.03;
  const dy = (rnd() - 0.5) * 0.03;
  const ct = Math.cos(rot), st = Math.sin(rot);
  return {
    adv: glyph.adv * (1 + (rnd() - 0.5) * 0.05),
    strokes: glyph.strokes.map(stroke => stroke.map(([x, y, p]) => {
      const X = x * sx + shear * y;
      const Y = y * sy;
      return [
        X * ct - Y * st + dx + (rnd() - 0.5) * 0.006,
        X * st + Y * ct + dy + (rnd() - 0.5) * 0.006,
        Math.max(0, Math.min(1, p + (rnd() - 0.5) * 0.05))
      ];
    }))
  };
}

function buildPreloadedHand() {
  const chars = {};
  let seed = 0x9E3779B1;
  for (const [ch, rawVariants] of Object.entries(RAW.chars)) {
    const list = (Array.isArray(rawVariants) ? rawVariants : [rawVariants])
      .map(decodeVariant)
      .filter(v => v.strokes.length);
    if (!list.length) continue;
    if (SYNTHESISE_MISSING && list.length === 1) {
      list.push(makeVariant(list[0], seed + ch.charCodeAt(0) * 2654435761));
    }
    chars[ch] = list;
    seed = (seed + 0x6D2B79F5) | 0;
  }
  return {
    id: RAW.id,
    name: RAW.name,
    preloaded: true,
    chars,
    spaceAdv: RAW.spaceAdv
  };
}

export const PRELOADED_HAND = buildPreloadedHand();
`;

await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, template, 'utf8');
console.log(
  `Wrote ${outPath} (${Object.keys(chars).length} glyphs, ` +
  `${bundledTakes} takes from ${realTakes} recorded, ` +
  `${multi} glyphs with real variation, ${Buffer.byteLength(template)} bytes)`
);
