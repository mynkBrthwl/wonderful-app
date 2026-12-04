# Handwriting in Wonderful App

The app ships with a **preloaded personal alphabet** so the web build, the
Android build and the iOS build all write in the recorded handwriting
immediately — there is no per-device recording step and no import needed.

* Bundled data: `src/js/preloaded-handwriting.js`
* Engine: `src/js/handwriting.js`
* Preload generator: `tools/make-preload.mjs`

`npm run build` copies `src/` into `www/`, and `npx cap sync ios` (or
`npx cap sync android`) copies `www/` into the native project, so the same
alphabet is present in every target.

---

## 1. Recording a replacement alphabet with a pentab

You need a pen tablet / pentab that reports **position** and, ideally,
**pressure**. A mouse works but pressure variation is lost.

### 1.1 Connect the tablet

Linux (X11/Wayland):

```bash
# Wacom
sudo apt install xserver-xorg-input-wacom
# Other tablets (Huion, XP-Pen, Gaomon, …)
sudo apt install digimend-dkms
xinput list          # confirm the tablet is detected
```

macOS and Windows normally recognise the tablet with the vendor driver. In
the browser, pressure arrives through the Pointer Events API
(`pointerdown` / `pointermove` / `pointerup`), so no extra software is needed.

### 1.2 Open the recorder

```bash
cd /home/barthwal/wonderful-app
npm run build
node serve.js
```

Open <http://localhost:8080>, then:

**Settings → Handwriting → Record my handwriting**

or jump straight into the recorder with:

<http://localhost:8080/?screen=hand&start=1>

The recorder walks through tiered character sets:

| Set | Contents |
| --- | --- |
| Quick | lowercase + digits, enough to try the app |
| Standard | upper/lowercase, digits and common punctuation |
| Full | the complete printable set |

### 1.3 Write each glyph

* Write **inside the box**, sitting on the baseline.
* Keep letters roughly the same size; the app normalises x-height to `1.0`.
* Use the same pen, grip and speed you use for real notes.
* Pressure matters: press harder on down-strokes and lighter on joins.
* For letters with more than one stroke (A, E, F, H, i, j, k, t, x, …),
  lift the pen between strokes so the recorder stores separate strokes.
* Record **2–3 takes per character** with the “Add another way to write
  this” button. Different takes become real variants that the renderer picks
  from at random on every print.

### 1.4 Save and select

Tap **Save handwriting**, then choose it under **Settings → Handwriting
style**. The selected hand is used for predictions, the Magic Square and the
Clock.

### 1.5 Export the recording

**Settings → Manage hands → Export** downloads a `.hand.json` file containing
the alphabet and all recorded variants. Use this file with the preload
generator below.

> The app stores hands in `localStorage` under
> `wonderfulapp.hands.v1`. The export file is the portable form — keep a copy
> in the repository if you want the preload to be reproducible.

---

## 2. How the preloaded hand works

`src/js/preloaded-handwriting.js` exports one `PRELOADED_HAND`:

* It is returned by `listHands()` on every platform.
* On a fresh install it is the **default active hand**
  (`DEFAULT_HAND_ID`), so text is handwritten from the first launch.
* Each glyph keeps every recorded take (up to 3). A glyph recorded only once
  gets one deterministic variant generated at load time, so repeated letters
  are not identical.
* A hand recorded on the device (stored in `localStorage`) with the same id
  takes precedence, so new takes recorded in the app are not hidden by the
  bundled copy.
* The preloaded hand cannot be deleted or renamed from **Manage hands**; it
  is part of the build. Record a new hand to override it.

---

## 3. Regenerating the preloaded file

```bash
# from a single exported hand
node tools/make-preload.mjs my-hand.hand.json

# or choose one hand from a full localStorage export
node tools/make-preload.mjs export.json --hand "My handwriting"

# add new takes only, keeping every glyph you did not re-record
# from the hand that is currently bundled
node tools/make-preload.mjs new-takes.hand.json \
  --base hands/current.hand.json --merge

# write somewhere else first, to inspect it
node tools/make-preload.mjs my-hand.hand.json --out /tmp/preload.js
```

`--base` fills glyphs missing from the new recording; with `--merge` the new
takes are placed first and the older takes are kept as extra variants (up to
`--variants N`, default 3). Without `--merge`, a glyph present in the new
file replaces the older one.

Then rebuild and resync the native projects:

```bash
npm run build
npx cap sync ios
# npx cap sync android
```

The generator down-samples each stroke to at most 44 points (the renderer
smooths them anyway), so the bundled module stays small.

**Real takes are kept.** Every take recorded with “Add another way to write
this” is bundled as a genuine variant (up to 3 per glyph). Only a glyph with
a single take gets one synthesised variant, so repeated letters still differ.
Use `--variants N` to change the limit, or `--no-synth` to bundle only the
takes you actually recorded.

After the app is rebuilt, the new hand appears in **Settings → Handwriting
style** as the preloaded hand and is selected by default on a fresh install.

---

## 4. Handwriting file format

```json
{
  "id": "hand_example",
  "name": "My handwriting",
  "spaceAdv": 0.42,
  "chars": {
    "A": [
      {
        "adv": 1.15,
        "strokes": [
          [[0.05, -1.40, 0.5], [0.35, -0.05, 0.7], [0.70, -1.40, 0.5]],
          [[0.18, -1.00, 0.5], [0.58, -1.00, 0.5]]
        ]
      }
    ],
    "a": [
      {
        "adv": 0.95,
        "strokes": [
          [[0.38, -1.00, 0.9], [0.10, -0.45, 0.8], [0.40, 0.00, 0.9]]
        ]
      }
    ]
  }
}
```

* `chars` maps a character to an **array of variants**.
* Each variant has `adv` (advance width in glyph units) and `strokes`.
* Each stroke is an array of `[x, y, pressure]` points.
* `pressure` is `0.0 … 1.0` (`0.5` is a normal line).
* Glyph units: baseline `y = 0`, x-height `1.0`, up is negative, cap height
  ≈ `1.4`, descenders go positive (≈ `+0.5`).
* `spaceAdv` is the space width in glyph units.

An exported `.hand.json` already uses this shape. The older guide showed
`"A": [[[x,y],…]]` (strokes directly under the character); that is **not**
valid — each character needs an array of `{ adv, strokes }` objects.

---

## 5. Tuning the result

Settings → Handwriting:

| Control | Effect |
| --- | --- |
| Neatness | `0` = mechanical and even, `100` = loose, wobbly, human |
| Slant | forward lean in degrees |
| Pen | stroke width |
| Weight | multiplier on pen width |
| Smoothing | `0` keeps the pentab tremor; `4` gives a clean, calm line |
| Size | overall glyph scale |

A **live sample** below the sliders re-renders while you drag, so you can
judge Neatness and Smoothing without printing.

For a natural result, try Neatness `60–75`, Smoothing `2–3`, Pen `9–11`.

---

## 6. Troubleshooting

**The tablet draws but pressure is always the same**
The browser or driver is not forwarding pressure. Check with
<https://pressurejs.com/> or the tablet vendor utility; on Linux verify the
device appears in `xinput list --long` with a pressure axis.

**Strokes look shaky**
Raise **Smoothing** to `3` or `4`. This is intentional: Smoothing `0` keeps
the raw pentab tremor, which is useful for a deliberately rough style.

**A glyph is missing or wrong**
Record that character again. The newest takes are used first; the renderer
falls back to the built-in alphabet for characters you have not recorded.

**The preloaded hand is not showing after a native build**
Run `npm run build` first, then `npx cap sync ios` / `npx cap sync android`.
The native project loads `www/index.html`, which imports
`src/js/preloaded-handwriting.js`. Confirm the file exists in
`www/src/js/` after the build.

**I recorded a hand but the bundle still uses the old one**
The bundled copy only changes when you regenerate
`src/js/preloaded-handwriting.js` and rebuild. Until then your device copy
lives in `localStorage` and is used on that device only.

**Can I remove the preloaded hand?**
It is compiled into the app. Delete its glyphs by recording and selecting a
different hand, or regenerate the preload file from another export.
