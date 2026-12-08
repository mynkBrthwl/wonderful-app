# Wonderfool — Feature Guide

This document explains how every feature in this app behaves and how to configure
the API endpoint.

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
| `/?nosplash=1&screen=mode&mode=notes` | Any mode (`notes`, `api`, `draw`, …) |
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
* The setting is persisted in `localStorage` (`wonderfulapp.templates.v1`).

The template editor stacks each label above its control so long paper names do
not distort the modal. **Page length (dots)** overrides the selected paper's
height while the 576-dot width stays fixed; leave it blank to use the paper
default (Receipt 576×900, Folded ticket 576×420, Note 576×360, Slip 576×240,
Image 576×800, Drawing 576×560).

This matches the intent of the native Templates screen. The native app also uses
the switch to control which templates participate in playlist/automation flows;
the web build does not yet implement playlist auto-advance.

---

## Input modes

| Mode | Web behaviour | Native baseline | Parity |
| --- | --- | --- | --- |
| **Image Print** | Pick an image file, preview it, print it directly at print-head width. | Print images directly. | Functional |
| **Observing** | Print a photo from the library directly, or reveal a typed prediction manually / with a 3-second auto-trigger. | Print images directly from the photo library. | Functional |
| **Notes** | Multi-line text area; each non-empty line becomes one template field. | Notes-style capture. | Functional |
| **Draw** | Freehand canvas with Clear / Reset pen / Pencil, printed directly. | Converts sketches to printed predictions. | Functional |
| **Keyboard** | Discreet text field; works with a paired Bluetooth keyboard. | Same. | Functional |
| **Swami** | Digital nail-writer keypad with confirm; prints on ✓. | Same. | Functional |
| **API** | Configurable HTTP endpoint polling + deep link + `postMessage`. | Portal API / background receive from supported apps. | Web-native equivalent |
| **Voice** | Native speech recognition in the iOS app; Web Speech API dictation in browsers. | Voice-controlled input. | Functional (native) / browser-limited |
| **Eyes** | Camera OCR using `TextDetector`. | Front/rear camera OCR. | Browser-limited |
| **Magic Square** | Enter a visible total (27+); live hand-drawn 4×4 square, Shuffle, Print. | Dedicated Magic Square feature. | Functional |
| **Clock** | Enter a visible time (or Use current time); live hand-sketched analog clock, Print. | Dedicated Analog Clock feature. | Functional |

### Platform limitations

* **Voice** uses the native speech plugin in the iOS app. In a plain browser it
  needs `SpeechRecognition`/`webkitSpeechRecognition`, which iOS Safari does not
  expose; use the native app, Keyboard, Notes or Swami there.
* **Eyes** needs `TextDetector`. It is unavailable in Safari and Firefox; the
  screen shows a warning instead of failing silently.
* macOS/Chrome are the best browser targets for Voice/Eyes.
* The native **URL Scheme Mode** is represented in the web build by a deep link
  (`?screen=mode&mode=api&value=…`) and `postMessage` inside API Mode. Browsers
  cannot register a custom URL scheme handler the way a native app can.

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
  adaptive cells use `total − 21` … `total − 18` in a fixed layout.
  **Shuffle** rotates/mirrors the square; Print uses the orientation shown.
  Each grid line uses the same thick pen weight as the digits, and every line
  has its own slight slope and corner overhang, so the grid looks ruled by
  hand rather than rotated as one rigid block. Every number is drawn at one
  uniform size and weight. The "PREDICTION" caption is not printed.
* **Clock** — enter a time (`9:30`, `0930` or `2130`), or tap **Use current
  time**. The preview is a hand-sketched analog clock: one thick, smooth ring
  at the same weight as the digits, with a slight ellipse/radius drift and a
  short finishing stroke that crosses the starting point. One of four
  hand-drawn shape profiles is chosen per print. Hour ticks cross the ring and
  vary in length; 12/3/6/9 and the hands use the same pen, and the centre is
  an irregular pooled-ink blob.

Both modes show a live preview and print from the **Print** button at the
top-right. They are always drawn in the active handwriting style, even if
**Handwritten predictions** is switched off. They are also listed under
**Settings → Modes** so they can be hidden from Home like the other features.

---

## Black screen input — dark gesture input

The black screen is an **input method, not a mode of its own**. It is offered as
a switch inside the modes where writing a prediction by hand makes sense:
**Notes, Eyes, Magic Square and Clock**. It is not offered in Image Print,
Observing, Draw, API, Swami, Keyboard and Voice, because those modes either own
the whole screen, have their own input device, or receive their value from
somewhere else. The switch is remembered per mode, so the black screen can be
kept only where it is used.

It is designed to look like a phone that is switched off.

* Turning **Black screen input** on inside a mode adds an **Enter black screen**
  button. Tapping it shows a **fully black screen** — no status bar, no clock,
  nothing.
* Draw each capital letter or digit with one or more strokes. A short pause after
  the last stroke (about 1.2 seconds) recognises the character and appends it to
  the prediction. Multi-stroke letters (A, E, H, T…) work because the recogniser
  compares point clouds, not stroke order.
* After the last character the app waits **5–10 seconds** (default 7) and then
  prints automatically. The delay is configurable in
  **Settings → Black screen input → Swipe auto-print delay**, and per mode in
  **Settings → Black screen input**.
* Any new character restarts the countdown.
* **3-finger tap** exits the black screen (Escape on desktop). The mode UI
  behind it is then revealed, with the editable prediction.
* **2-finger tap** (or Backspace) removes the last character.
* A long **swipe right** inserts a space; a long **swipe left** deletes. A single
  short tap inserts a full stop.

In **Magic Square** and **Clock** the black screen reads a *number* and prints
the matching reveal instead of a plain template: write the magic total (27 or
more) and the 4×4 magic square is printed, or write the time (`9:30`, or `2130`
for 21:30) and the analog clock is printed. An invalid number is rejected, the
input is kept so it can be corrected, and nothing is printed.

The surface is pure black **while drawing as well** — no ink or trace is ever
painted, so it reads as a switched-off phone even close up. Strokes are still
captured invisibly and input is confirmed by haptics. Recognition runs entirely
locally in `src/js/gesture-recognizer.js`; no network or machine-learning model
is required. Templates cover natural width, slant and hand-tilt variation, each
glyph is also stored in a single-stroke form, and pen-lift/endpoint hints
separate similar shapes (B/8, D/0, U/0) without punishing an extra pen lift —
people write E as four lines and B in one motion, and both have to work.

If the printer is not connected when the countdown ends, the prediction is kept
and a toast reports the problem, so nothing is lost.

---

## API Mode — how the endpoint works

### Where to set it

Two equivalent places:

1. **Settings → API endpoint** (gear → API group → API endpoint), or
2. **API Mode → API endpoint** field → **Save**.

The value is stored in `localStorage` under `wonderfulapp.settings.v1`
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
{ "value": "Moustapha" }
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
form; API Mode (`Accept: application/json`) gets JSON. The form's **Open in
Wonderfool API Mode** button opens the app with that value already loaded.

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

and accepts `prediction`, `text`, `peek` and `value` in either form.

### Replacing the mock with a real API

Return one of the JSON shapes above from any HTTPS endpoint that allows CORS.
Example Node/Express handler:

```js
app.get('/wonderful-api', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.json({ value: latestPrediction });
});
```

Then set `https://your-domain.example/wonderful-api` in Settings → API endpoint.

---

## Printing

* **ESC/POS** (`GS v 0` raster + feed; the `GS V` cut is opt-in and off by
  default) for receipt printers.
* **TSPL** (`SIZE/GAP/DIRECTION/CLS/BITMAP/PRINT`) for label printers.
* Print widths: **384 / 576 / 608 dots** (default 576), matching a 2-inch,
  304 dpi head. 576 dots is the printable area of standard 58 mm paper at
  304 dpi; 608 dots uses the full 2-inch head. 384 is for genuine 203 dpi /
  384-dot pocket printers and is selected automatically only for those model
  families.  **An unrecognised printer name keeps 576 dots** — a 384-dot
  fallback made the printed font visibly small on 2-inch heads.  Pages are
  resampled to the exact selected width and can never exceed the 608-dot
  head.
* Print darkness: **Light / Medium / Dark** (vendor density command, sent only
  to known vendor printers when the setting changes; never on connect).
* Transport:
  * Web Bluetooth for the BLE families (`A50/A80/A81/L11/L12/L2/L3/L4/L50/L80/L90`,
    service `ff00`, write `ff02`, notify `ff03`/`ff01`).
  * Web Serial bridge for classic SPP printers; Safari does not expose SPP.
* **Any BLE thermal printer works**, whatever name it advertises.  The service
  UUID is *not* used to identify a printer: `ff00` is shared by many unrelated
  devices (the Seznik Nexa Pocket among them), and the write characteristic is
  located by its properties instead.
* **The proprietary `10 FF xx` control commands** (auto power-off, density,
  battery, self-test) are only sent to printers whose *name* identifies one of
  the reference families above.  Those bytes are read by other printers as a
  shutdown command, which is why the Seznik Nexa Pocket used to switch itself
  off the moment it was connected.  The auto power-off timer is never written
  on connect, and every vendor control is refused for an unknown printer.
* **Job framing** follows the same rule: known vendor families get the
  `10 FF F1` job wrapper, every other printer gets a bare ESC/POS page.
  Settings → Printer → **Job framing** can force *Standard* or *Vendor* if a
  particular printer needs the other mode.
* **iPhone/iPad BLE printing:**
  * In the **native iOS app** (see `README-CAPACITOR.md`), BLE works directly.
    Safari and WKWebView expose no Web Bluetooth API, so
    `src/js/ble-capacitor.js` implements the subset the printer transport uses
    and routes it through the `@capacitor-community/bluetooth-le` plugin
    (CoreBluetooth): device selection, service/characteristic discovery,
    notifications for battery replies, and both write styles.
  * The native scan is deliberately **not filtered by service**: CoreBluetooth
    only reports peripherals that advertise the requested service, so filtering
    by `ff00` hid every printer on a different service UUID.  The native picker
    now lists every nearby device, and the GATT tree is discovered before it
    is read.
  * In the **browser**, Safari still has no Web Bluetooth API. Open the same
    HTTPS page in the free **Bluefy** browser
    (`https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055`), then use
    Printer → Scan for printers. The in-app **Settings → Printing on iPhone / iPad**
    guide includes a copy-link button.
* Battery status is shown for every connected printer: known vendor firmware
  answers `10 FF 50 F1`, and any printer exposing the standard Bluetooth
  Battery Service (`180F`/`2A19`) is read over plain GATT and re-polled while
  connected.  Every notifying characteristic is subscribed, so a rebrand that
  emits the reply on a different handle still reports its level; when no level
  arrives the row says so instead of staying on "Querying…".  Vendor
  self-test, auto-shutdown sync and reconnect are implemented for the known
  vendor families. A drop during a print triggers a quiet reconnect and the
  write size steps back to the safe 20-byte payload.
* The native iOS bridge reads the negotiated ATT MTU, but the print stream is
  paced at a user-selectable payload (Settings → Printer → Print speed):
  20, 40, 60, 80, 100 or 120 bytes, default 40 B.  Larger writes mean fewer
  GATT round-trips and a faster page while staying far below the burst size
  that overran this printer's RX buffer and reset the firmware; a dropped
  link falls back to the safe 20-byte payload. No-response links use the
  reference driver's 128-byte / 6 ms pacing.
* A vendor page is transmitted in protocol segments — job enable, wake,
  density, raster, 2 s drain, feed, job close — with the same settle times
  as the reference SDK. Concatenating the sequence into one burst could
  reset the firmware's session state.  The raster itself is a **single**
  `GS v 0` command: banding made the motor stop and restart and printed as
  fragments/gaps.
* The ACKed iOS path is paced to the reference driver's throughput
  (182 B / 10 ms ≈ 18 KB/s). Faster writes filled the print buffer and the
  printer cut power after a few lines, even though every ATT write was
  acknowledged.
* Print darkness is exposed as Light/Medium/Dark (1/2/3) but written as the
  firmware's 0/1/2 range; value 3 (previously "Dark") was out of range and
  could drive the head at maximum heat.
* The protocol and the exact connection/print sequence are documented in
  [`LUCKPRINTER-PROTOCOL.md`](LUCKPRINTER-PROTOCOL.md).
* Duplicate print triggers are suppressed by a page key (template + values +
  hand settings), with a coarse image signature fallback for freehand/photo
  prints.  A deliberately different prediction still prints immediately.
* Previews render at 2× and printed pages at 3×, then an exact area-average
  filter downsamples to the head width. A small binomial softening pass at the
  print resolution rounds diagonal stair-steps before the hard threshold; line
  art (text, handwriting, magic square, clock) therefore prints as solid,
  smooth strokes with no dot fringe at 304 dpi, while photos keep serpentine
  Floyd–Steinberg dithering (Settings → Print shading, default Auto). The Draw
  pad also paints at 3× and is downsampled on print.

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
  **Manage hands** can delete a recorded hand, or reset the bundled hand and
  drop the glyphs recorded on this device.
* Settings: Handwritten on/off, style, four pen-thickness presets (matching
  Draw mode), Text height and Smoothness (2–4 Chaikin passes).
* Recording previews and saved strokes use the same midpoint-quadratic
  smoothing as the printed hand, so capture has no zigzag edges.
* Every render chooses a fresh variant, slant, jitter and baseline drift, so no two
  prints are identical.

---

## Settings and storage

| Key | Contents |
| --- | --- |
| `wonderfulapp.settings.v1` | Font, handwriting, hand id, print width, protocol, density/darkness, pen/weight/smoothing/slant/neatness, API endpoint, mode visibility, black-screen auto-print delay and per-mode black-screen switches, secret-reveal switches, etc. |
| `wonderfulapp.templates.v1` | Template list, including `enabled` and `playlistRank` |
| `wonderfulapp.printer.v1` | Last remembered printer |
| `wonderfulapp.hands.v1` (see `handwriting.js`) | Recorded hands |

Mode visibility toggles (Notes, Eyes, Keyboard, Swami, Voice, API) hide the
tile on Home when off. Templates have their own independent on/off switch. The
black-screen input is not a mode, so it has no tile; it has one switch per
supporting mode (`swipeToggle_<mode>`).

---

## Feature Status

| Feature | Status |
| --- | --- |
| 11 input modes (Image Print, Observing, Notes, Draw, Keyboard, Swami, API, Voice, Eyes, Magic Square, Clock) | Tiles and basic flows present; Observing also prints a library photo; Voice native in the iOS app; Eyes browser-limited |
| Black-screen gesture input | Implemented as a per-mode switch inside Notes, Eyes, Magic Square and Clock; the screen is completely black and recognition runs locally |
| Templates list, create, duplicate, import, enable/disable, playlist rank | Implemented |
| Handwriting recorder and stroke rendering | Implemented |
| Handwritten magic square and analog clock | Implemented as separate Home features with visible total/time inputs, live previews and Print |
| Real thermal printing (ESC/POS, TSPL, BLE/serial, dithering) | Implemented; native iOS build prints over BLE via the CoreBluetooth polyfill, the browser build needs Chrome or Bluefy |
| Auto-shutdown, battery, self-test, reconnect, darkness | Implemented |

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
