# Glyphs Web — Feature Guide & Parity Notes

This document explains how every feature in `glyphs-web` behaves, how to configure
the API endpoint, and where the web build differs from the native **Glyphs Pro**
iOS app (Create Miracles / Illusionary, v1.4.1).

> **Scope:** `glyphs-web` is an independent web reimplementation. It is compared
> here against the public App Store feature list and reference screenshots, not
> against the native binary. “Exact parity” is therefore not claimed where the
> browser platform or an unimplemented native feature prevents it. The parity
> matrix below is the authoritative status.

---

## Quick start

1. Start the dev server: `node serve.js` → <http://localhost:8080/>.
2. Open **Templates** (top-right list icon on Home). Switch on at least one template.
3. Choose an input mode on Home.
4. Enter the prediction. Template-based modes show a live **Print preview**.
5. Tap **Print**. Pair the printer first with the phone icon (top-left on Home).

Direct routes used for screenshots and testing:

| Route | Screen |
| --- | --- |
| `/?nosplash=1` | Home |
| `/?nosplash=1&screen=templates` | Templates |
| `/?nosplash=1&screen=settings` | Settings |
| `/?nosplash=1&screen=printer` | Printer |
| `/?nosplash=1&screen=mode&mode=notes` | Any mode (`notes`, `api`, `swipe`, …) |
| `/?nosplash=1&screen=hand` | Handwriting recorder |
| `/?nosplash=1&screen=picker` | Handwriting picker |
| `/src/js/selftest.html` | Handwriting/print self-test |
| `/src/js/capturetest.html` | Synthetic pen-capture test |

---

## Screens

| Screen | What it does | How to open |
| --- | --- | --- |
| Home | Mode grid, printer status, template shortcut | Boot |
| Templates | List, enable/disable, edit, duplicate, import templates | Top-right list icon |
| Settings | Printer, appearance, mode visibility, API, handwriting, help | Bottom-left gear |
| Mode | Input UI, handwriting controls, live preview, template chooser | Mode tile |
| Printer | Scan/connect BLE, USB/serial bridge, battery, self-test, auto-off | Top-left phone icon |
| Handwriting | Guided glyph recorder with undo/skip/save | Settings or any mode card |

---

## Templates: what “off” means

The switch on each row of the **Templates** screen is a visibility switch.

* **On** — the template appears in every mode’s template chooser and can be
  selected for printing.
* **Off** — the template stays in the Templates list (dimmed) so it can still be
  edited, but it is **removed from all mode/feature template choosers** and cannot
  be selected for a print.
* If **every** template is off, opening a mode shows “Enable a template in
  Templates first” and no preview/print is produced.
* Turning off the currently selected template makes the next enabled template the
  active one automatically.
* The setting is persisted in `localStorage` (`glyphs.templates.v1`).

This matches the intent of the native Templates screen. The native app also uses
the switch to control which templates participate in playlist/automation flows;
the web build does not yet implement playlist auto-advance.

---

## Input modes

| Mode | Web behaviour | Native Glyphs Pro | Parity |
| --- | --- | --- | --- |
| **Image Print** | Pick an image file, preview it, print it directly at print-head width. | Print images directly. | Functional |
| **Observing** | Print a photo from the library directly, or reveal a typed prediction manually / with a 3-second auto-trigger. | Print images directly from the photo library. | Functional |
| **Notes** | Multi-line text area; each non-empty line becomes one template field. | Notes-style capture. | Functional |
| **Draw** | Freehand canvas with Clear / Reset pen / Pencil, printed directly. | Converts sketches to printed predictions. | Functional |
| **Swipe** | Ink-free black-screen gesture input: draw capital letters/digits, auto-print after a configurable 5–10 s delay. 3-finger tap exits. | Touch/swipe-remote input. | Functional (touch/pointer in web) |
| **Keyboard** | Discreet text field; works with a paired Bluetooth keyboard. | Same. | Functional |
| **Swami** | Digital nail-writer keypad with confirm; prints on ✓. | Same. | Functional |
| **API** | Configurable HTTP endpoint polling + deep link + `postMessage`. | Portal API / background receive from supported apps. | Web-native equivalent |
| **Voice** | Web Speech API dictation. | Voice-controlled input. | Browser-limited |
| **Eyes** | Camera OCR using `TextDetector`. | Front/rear camera OCR. | Browser-limited |
| **Magic Square** | Enter a visible total (27+); live hand-drawn 4×4 square, Shuffle, Print. | Dedicated Magic Square feature. | Functional |
| **Clock** | Enter a visible time (or Use current time); live hand-sketched analog clock, Print. | Dedicated Analog Clock feature. | Functional |

### Platform limitations

* **Voice** needs `SpeechRecognition`/`webkitSpeechRecognition`. iOS Safari does
  not expose it; use Keyboard, Notes or Swami there.
* **Eyes** needs `TextDetector`. It is unavailable in Safari and Firefox; the
  screen shows a warning instead of failing silently.
* macOS/Chrome are the best targets for Voice/Eyes.
* The native **URL Scheme Mode** is represented in the web build by a deep link
  (`?screen=mode&mode=api&value=…`) and `postMessage` inside API Mode. Browsers
  cannot register a custom `glyphs://` handler the way a native app can.

---

## Magic Square and Clock — separate features

Magic Square and Clock are their own tiles on Home, not extras inside the other
modes. Both use the active handwriting hand and render on a compact drawing
sheet, so they do not depend on the selected template. Their values are visible
in a normal text field (no password masking). On print, blank paper above and
below the drawing is cropped automatically, so the motor only feeds the
drawing plus a small margin.

* **Magic Square** — enter a total of `27` or more. The live preview is a 4×4
  square whose rows, columns and diagonals all sum to that total. The four
  adaptive cells use `total − 21` … `total − 18`, matching the reference layout.
  **Shuffle** rotates/mirrors the square; Print uses the orientation shown.
  Each grid line is a single pencil stroke drawn at the same width as the
  digits (pen width × digit size), overhanging the grid a little past the outer
  corners so the ruled lines look hand-drawn. The "PREDICTION" caption is not
  printed; the numbers get per-cell size and angle drift.
* **Clock** — enter a time (`9:30`, `0930` or `2130`), or tap **Use current
  time**. The preview is a hand-sketched analog clock: a single pencil circle at
  the same width as the digits, with a small gap/overlap, uneven ticks, 12/3/6/9
  written at slightly different sizes and angles, tapered three-segment hands
  with a tail behind the centre, and an irregular ink blob in the middle.

Both modes show a live preview and print from the **Print** button at the
top-right. They are always drawn in the active handwriting style, even if
**Handwritten predictions** is switched off. They are also listed under
**Settings → Modes** so they can be hidden from Home like the other features.

---

## Swipe Mode — dark gesture input

Swipe Mode is designed to look like a phone that is switched off.

* Opening the mode immediately shows a **fully black screen**.
* Draw each capital letter or digit with one or more strokes. A short pause after
  the last stroke (about 1.2 seconds) recognises the character and appends it to
  the prediction. Multi-stroke letters (A, E, H, T…) work because the recogniser
  compares point clouds, not stroke order.
* After the last character the app waits **5–10 seconds** (default 7) and then
  prints automatically. The delay is configurable in
  **Settings → Swipe mode → Swipe auto-print delay**, and in the mode UI.
* Any new character restarts the countdown.
* **3-finger tap** exits the black screen (Escape on desktop). The editable
  prediction, last printed value and a button to re-enter the black screen are
  then revealed.
* **2-finger tap** (or Backspace) removes the last character.
* A long **swipe right** inserts a space; a long **swipe left** deletes. A single
  short tap inserts a full stop.

The surface is pure black **while drawing as well** — no ink or trace is ever
painted, so it reads as a switched-off phone even close up. Strokes are still
captured invisibly and input is confirmed by haptics. Recognition runs entirely
locally in `src/js/gesture-recognizer.js`; no network or machine-learning model
is required. Templates cover natural width, slant and hand-tilt variation, and
pen-lift/endpoint hints separate similar shapes (B/8, D/0, U/0).

If the printer is not connected when the countdown ends, the prediction is kept
and a toast reports the problem, so nothing is lost.

---

## API Mode — how the endpoint works

### Where to set it

Two equivalent places:

1. **Settings → API endpoint** (gear → API group → API endpoint), or
2. **API Mode → API endpoint** field → **Save**.

The value is stored in `localStorage` under `glyphs.settings.v1`
(`apiEndpoint`, `apiAutoPoll`, `apiPollSeconds`).

On `localhost`/`127.0.0.1` the default endpoint is `http://localhost:8080/api`,
which `serve.js` mocks. A deployed build starts with no endpoint so it never
fetches from an unknown server until you set one.

### Request contract

While API Mode is open and **Auto-fetch** is on, the app sends:

```http
GET <your-endpoint>
Accept: application/json, text/plain
Cache-Control: no-store
```

every 5 seconds (configurable in code via `apiPollSeconds`). It also fetches
immediately when the mode opens and when you tap **Fetch now**.

The response may be plain text or JSON. These JSON keys are accepted, in order:

```json
{ "value": "Moustapha" }
{ "prediction": "Moustapha" }
{ "text": "Moustapha" }
{ "peek": "Moustapha" }
{ "glyphsPeek": "Moustapha" }
```

Nested values and arrays are flattened; the first non-empty value wins. A
successful value updates **Last received**, the log, and the print preview.

### CORS requirement

The browser fetches the endpoint directly, so the server must allow this origin:

```http
Access-Control-Allow-Origin: *
```

Without CORS the request fails and the API log explains it. A server-side proxy or
same-origin endpoint avoids CORS entirely.

### Local mock

`serve.js` exposes:

```bash
# returns {"value":"HELLO"}
curl 'http://localhost:8080/api?value=HELLO'

# returns {"value":null} and leaves the app quiet
curl 'http://localhost:8080/api'
```

Open **`http://localhost:8080/api` in a browser** to get an input form: type a
value, press **Send value**, then copy the endpoint URL it shows. Browsers get the
form; API Mode (`Accept: application/json`) gets JSON. The form's **Open in Glyphs
API Mode** button opens the app with that value already loaded.

Open API Mode, leave the default endpoint, then run the first `curl` in another
terminal. The app picks up `HELLO` on the next poll.

### Deep link / URL scheme equivalent

```text
https://your-host/?screen=mode&mode=api&value=YOUR_VALUE
```

The app also listens for:

```js
window.postMessage({ value: 'YOUR_VALUE' }, '*')
```

and accepts `prediction`, `text`, `peek` and `glyphsPeek` in either form.

### Replacing the mock with a real API

Return one of the JSON shapes above from any HTTPS endpoint that allows CORS.
Example Node/Express handler:

```js
app.get('/glyphs-api', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.json({ value: latestPrediction });
});
```

Then set `https://your-domain.example/glyphs-api` in Settings → API endpoint.

---

## Printing

* **ESC/POS** (`GS v 0` raster + feed/cut) for receipt printers.
* **TSPL** (`SIZE/GAP/DIRECTION/CLS/BITMAP/PRINT`) for label printers.
* Print widths: **576 / 608 dots** (default 576), matching a 2-inch, 304 dpi
  head. 576 dots is the printable area of standard 58 mm paper; 608 dots uses
  the full 2-inch head. Pages are resampled to the exact selected width and
  can never exceed the 608-dot head.
* Print darkness: **Light / Medium / Dark** (vendor density command, applied on
  connect and when changed).
* Transport:
  * Web Bluetooth for the BLE families (`A50/A80/A81/L11/L12/L2/L3/L4/L50/L80/L90`,
    service `ff00`, write `ff02`, notify `ff03`/`ff01`).
  * Web Serial bridge for classic SPP printers; Safari does not expose SPP.
* **iPhone/iPad BLE printing:** Safari has no Web Bluetooth API. Open the same
  HTTPS page in the free **Bluefy** browser
  (`https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055`), then use
  Printer → Scan for printers. The in-app **Settings → Printing on iPhone / iPad**
  guide includes a copy-link button. This is a browser limitation, not an app
  setting; a native iOS build or a local Bluetooth bridge is required for
  printing directly inside Safari.
* Battery query, vendor self-test, auto-shutdown sync and reconnect of the last
  BLE printer are implemented. A drop during a print triggers a quiet reconnect;
  the write size is halved and the gap doubled first to keep iOS links stable.
* Duplicate print triggers are suppressed by a page key (template + values +
  hand settings), with a coarse image signature fallback for freehand/photo
  prints.  A deliberately different prediction still prints immediately.
* Previews render at 2× and printed pages at 3×, then an exact area-average
  filter downsamples to the head width. An unsharp pass restores edge contrast
  before gamma/contrast correction and serpentine Floyd–Steinberg dithering to
  1 bit, so thick strokes stay smooth and thin handwriting survives on 304 dpi
  thermal paper.

**Native-only in this area:** multiple simultaneous printers with per-printer
template assignment, and per-template paper-feed/flip-print options. The web
build exposes print width, protocol, darkness and auto-shutdown.

---

## Handwriting

* Built-in stroke alphabet covers a–z, A–Z, 0–9 and punctuation.
* **Record my handwriting** walks through a guide box (ascender/cap/x-height/
  baseline/descender), captures pressure-aware strokes, normalises them and stores
  up to three variants per glyph.
* Skipped glyphs fall back to the built-in alphabet.
* Hands can be renamed, deleted, exported to `.hand.json` and imported.
* Settings: Handwritten on/off, style, Neatness, Slant, Pen, Weight (stroke
  thickness multiplier), Smoothing (0–4 Chaikin passes) and Size.
* Every render chooses a fresh variant, slant, jitter and baseline drift, so no two
  prints are identical.

---

## Settings and storage

| Key | Contents |
| --- | --- |
| `glyphs.settings.v1` | Font, handwriting, hand id, print width, protocol, density/darkness, pen/weight/smoothing/slant/neatness, API endpoint, mode visibility, Swipe auto-print delay, secret-reveal switches, etc. |
| `glyphs.templates.v1` | Template list, including `enabled` and `playlistRank` |
| `glyphs.printer.v1` | Last remembered printer |
| `glyphs.hands.v1` (see `handwriting.js`) | Recorded hands |

Mode visibility toggles (Notes, Eyes, Keyboard, Swipe, Swami, Voice, API) hide the
tile on Home when off. Templates have their own independent on/off switch.

---

## Parity matrix vs Glyphs Pro 1.4.1

| Native feature | Web status |
| --- | --- |
| 10 input modes (Image Print, Observing, Notes, Draw, Swipe, Keyboard, Swami, API, Voice, Eyes) | Tiles and basic flows present; Observing also prints a library photo; Voice/Eyes browser-limited |
| URL Scheme Mode | Deep link + `postMessage` inside API Mode, not a separate native scheme |
| Templates list, create, duplicate, import, enable/disable, playlist rank | Implemented |
| Rich native template designer (multiple boxes, font/stroke/rotation/spacing, alignment, line height, flip print, extra feed, lottery/dictionary/Pi/celebrity switches, API button) | **Not implemented** — web editor supports name, glyph type, paper, playlist rank and fields only |
| Logos/graphics/image layers in templates | Renderer supports an image layer, but no editor UI to add one |
| Multiple printers + per-printer template assignment | **Not implemented** (single active printer) |
| Playlist mode / automatic template switching | **Not implemented** (rank is stored/edited/displayed only) |
| Handwriting recorder and stroke rendering | Implemented |
| Handwritten magic square and analog clock | Implemented as separate Home features with visible total/time inputs, live previews and Print |
| Real thermal printing (ESC/POS, TSPL, BLE/serial, dithering) | Implemented; iPhone/iPad BLE printing needs Bluefy because Safari has no Web Bluetooth |
| Auto-shutdown, battery, self-test, reconnect, darkness | Implemented |
| Custom paper feed / flip print | **Not implemented** |
| Native passcode lock | Cosmetic blur only |
| Portal API (`peek`, `glyphsPeek`, `pi`, `dictionary`) | Generic HTTP endpoint + deep link; Portal API itself is proprietary |
| Template sharing/backup via Portal API | **Not implemented** (local import/export only) |

---

## Tests

```bash
node test.mjs                 # file layout, ESC/POS framing, dithering, exports
```

Browser tests:

* `/src/js/selftest.html` — handwriting storage, import/export, partial hands,
  hand switching, dithered ink coverage, TSPL framing.
* `/src/js/capturetest.html` — synthetic pointer capture → normalise → save → render.

The `test.mjs` route checks use hash routes for historical reasons; the app’s
actual routes are the query-string routes listed at the top of this document.
