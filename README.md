# Wonderfool

A web-based app for creative predictions and printing.

## Features

- **Handwritten Predictions**: every prediction is drawn from real pen strokes — a built-in single-stroke alphabet, or your own handwriting recorded stroke-by-stroke
- **11 Input Modes**: Image Print, Observing, Notes, Draw, Keyboard, Swami, API, Voice, Eyes, Magic Square, Clock — plus the black-screen gesture input, available as a switch inside the modes that support it
- **Thermal Printer Support**: ESC/POS and TSPL protocols via CoreBluetooth on iOS, or Web Bluetooth / Web Serial in a browser
- **Template System**: Multiple paper types, per-template fields and glyphs, enable/disable switches, import/export
- **Configurable API Mode**: HTTP endpoint polling plus deep-link and `postMessage` input
- **Magic Square & Clock**: separate handwritten features for a 4×4 magic square and an analog clock, with visible inputs and live previews
- **iOS Native Design**: Black background with gold accents

The complete behaviour of every screen, the API contract, and template on/off
semantics are documented in **[docs/FEATURES.md](docs/FEATURES.md)**.

## Project Structure

```
wonderful-app/
├── index.html          # Main app shell
├── manifest.webmanifest # PWA manifest
├── assets/             # App icons and images
├── src/
│   ├── css/           # Design system (app.css)
│   ├── js/
│   │   ├── app.js     # Main app controller
│   │   ├── modes.js   # All input modes
│   │   ├── gesture-recognizer.js # black-screen character recogniser
│   │   ├── printer.js # ESC/POS + TSPL, halftoning, BLE/SPP transport
│   │   ├── templates.js # Template model and rendering
│   │   ├── handwriting.js # Stroke engine, hand storage, layout
│   │   ├── hand-alphabet.js # Built-in "Wonderfool Hand" alphabet
│   │   ├── hand-capture.js # Guided handwriting recorder
│   │   ├── ble-capacitor.js # Web Bluetooth polyfill for the native build
│   │   ├── speech.js  # Native speech recognition + Web Speech fallback
│   │   ├── ocr.js     # OCR abstraction (TextDetector / native Vision)
│   │   └── selftest.html # Browser integration tests (handwriting + print)
│   └── icons/         # SVG icons
├── scripts/
│   ├── apply_permissions.py # Adds iOS privacy strings to Info.plist
│   └── create_scheme.py     # Writes the shared Xcode scheme CI needs
├── tools/             # Build tools (icon generator)
├── serve.js           # Local dev server
└── capacitor.config.json # Capacitor (native iOS wrapper) configuration
```

## iOS App

The same codebase ships as a native iOS app. GitHub Actions builds an unsigned
`WonderfulApp.ipa` on a macOS runner — no Mac required.

- **Build**: push to `main`, then download the `WonderfulApp-ipa` artifact from
  the Actions run page. The build is a real native app: Capacitor's runtime
  and both plugins are linked into the binary, and the app runs fullscreen
  without browser chrome.
- **BLE printing**: Safari has no Web Bluetooth, so `src/js/ble-capacitor.js`
  maps the printer transport onto the `@capacitor-community/bluetooth-le`
  plugin (CoreBluetooth) in the native build.
- **Install**: sign the IPA with a free Apple ID via SideStore / AltStore.
  The signature expires every 7 days and must be refreshed.
- **Needs Node 22+** locally — Capacitor 8's CLI refuses to start on older
  versions.

Full details in **[README-CAPACITOR.md](README-CAPACITOR.md)** and
**[sideload-guide.md](sideload-guide.md)**.

## Development

### Start the Dev Server

```bash
cd wonderful-app
node serve.js
```

The server binds to `127.0.0.1` by default. Set `HOST=0.0.0.0` only when you
need to reach it from another device on your network.

The app will be available at:
- Main app: http://localhost:8080/
- Direct screens (used for screenshots and testing):
  - Home: http://localhost:8080/?nosplash=1
  - Settings: http://localhost:8080/?nosplash=1&screen=settings
  - Templates: http://localhost:8080/?nosplash=1&screen=templates
  - A mode: http://localhost:8080/?nosplash=1&screen=mode&mode=notes
  - Handwriting recorder: http://localhost:8080/?nosplash=1&screen=hand
  - Recorder, straight to the writing box: http://localhost:8080/?nosplash=1&screen=hand&start=1
  - Recorder, ready-to-save screen: http://localhost:8080/?nosplash=1&screen=hand&start=1&finish=1
- Integration tests: http://localhost:8080/src/js/selftest.html
- Recorder capture test: http://localhost:8080/src/js/capturetest.html

### Tests

```bash
npm test           # file layout, routes, icons, ESC/POS framing, dithering, gestures
npm run test:ble   # Web Bluetooth polyfill (native build)
npm run test:all   # both
```

`node test.mjs` checks file layout, routes, icons, ESC/POS framing, the
dithering stage and swipe gesture recognition.
The browser test pages at `/src/js/selftest.html` and `/src/js/capturetest.html`
cover handwriting storage, import/export, partial-hand fallback, hand/typeface
switching, dithered ink coverage, TSPL framing, and a synthetic pointer
recording that exercises capture → normalise → save → render.

`test-ble-polyfill.mjs` stubs the Capacitor BLE plugin and verifies that the
polyfill exposes the Web Bluetooth surface `printer.js` depends on, that
writes reach the native layer with the right write type, that notifications
arrive as `DataView` values, and that disconnect events are bridged.

### Generate Icons

```bash
node tools/make-icons.mjs
```

### Testing with REA

For reverse engineering analysis and screenshot comparison:
1. Visit the test routes above
2. Use REA's browser capture functionality to analyze the UI
3. Compare screenshots across builds for design verification

## Technical Details

### Printer Protocol

- **ESC/POS**: Standard thermal printer protocol
- **TSPL**: Label printer protocol
- **Transport**: CoreBluetooth in the native iOS app; Web Bluetooth (BLE) and Web Serial (USB/Serial bridge) in a browser
- **Connectivity**: BLE GATT and classic SPP transports:
  - BLE service UUID `0000ff00-0000-1000-8000-00805f9b34fb` (the write
    characteristic is located by its properties, so a printer on a different
    service UUID — such as the Seznik Nexa Pocket — is found too)
  - Notify characteristics `ff03` and `ff01` for battery replies
  - Transport routing by device name prefix: `A50`, `A80`, `A81`, `L11`, `L12`, `L2`, `L3`, `L4`, `L50`, `L80`, `L90` → BLE; others → classic SPP (via Web Serial bridge)
  - The native iOS scan is **not** filtered by service: CoreBluetooth only
    reports peripherals that advertise the requested service, so filtering by
    `ff00` hid every printer on a different service UUID. The native picker
    now lists every nearby device.
  - **iOS write/read/notify fix**: the `@capacitor-community/bluetooth-le`
    iOS plugin (v8.4.0 and upstream main) stored write/read/notify callbacks
    under keys built from `CBUUID.uuidString` — which CoreBluetooth
    canonicalises to the *short* form (`FF02`) — but resolved them in its
    delegate callbacks through the *long expanded* uppercase form. For
    16-bit-aliasable UUIDs (the whole `ff00` printer profile and the `180F`
    battery service) the keys never matched, so on iOS every ACKed write
    hung for the 5 s plugin timeout and then failed even though the bytes
    had reached the printer: jobs were dropped, the printer marked
    disconnected, and no page ever printed. Battery reads and notification
    replies failed the same way. `tools/patch-ble-ios.mjs` (a postinstall
    hook; node_modules is what the SwiftPM build compiles) rewrites those
    keys to the `getKey()` form so ACKed writes, reads and notifications
    resolve. The JS-side notification listener is likewise registered under
    the native emitter's canonical short-UUID key.
  - Write pacing: the native iOS bridge reports the negotiated ATT MTU,
    so ACKed writes use the full 182-byte payload (~17 writes for a page
    instead of ~150). No-response links use the reference LuckPrinter
    driver's 128-byte payload with a 6 ms gap. A failed large write
    automatically steps down 182 → 91 → 45 → 20 and re-sends the same
    offset, so nothing is lost. Up to 512 B over serial.
  - **The job is sent in protocol segments, not one burst**: job enable
    (300 ms), wake (300 ms), density (200 ms), raster, 2 s drain, feed
    (300 ms), job close (1 s). The reference app pauses at exactly these
    boundaries; concatenating the whole page into a single BLE stream
    overruns the firmware's session state machine and looks like the
    printer switching itself off. The ACKed iOS writes are also paced to
    the reference throughput (182 B / 10 ms); the old 2 ms gap pushed a
    65 KB page at ~90 KB/s, which printed a few lines before the printer
    cut power. See
    [`docs/LUCKPRINTER-PROTOCOL.md`](docs/LUCKPRINTER-PROTOCOL.md).
  - **Replies are observed, never answered**: a `02 <percent>` packet is
    the battery level and a `01 <flags>` packet is printer status. There is
    no credit handshake in the verified protocol. An earlier build answered
    a 3-byte `02 …` packet with `0xF0`, which injected a stray byte into the
    raster and shifted every following row.
  - **Density is the firmware's 0–2 range**: the Settings UI's
    Light/Medium/Dark (1/2/3) is mapped down before it reaches the wire, so
    "Dark" no longer sends the out-of-range value 3.
  - **Job framing**: known vendor families get the `10 FF F1` wrapper
    (job open + wake + density, then job close). Every other printer gets a
    bare ESC/POS page, because those vendor bytes are read as a shutdown
    command by some firmware. Settings → **Job framing** can force either
    mode if a particular printer needs it.
  - Drops mid-print double the gap before the quiet automatic reconnect,
    so a slow iOS controller is not overflowed again
  - The `GS V` cut command is **opt-in** and off by default: pocket printers
    have no cutter, and some firmware treats those bytes as a reset when a
    page is sent.
  - Duplicate print suppression keys each page by template + values + hand
    settings (with a coarse image fallback for freehand/photo prints), so
    iOS/Bluefy cannot reprint the same prediction
  - Auto-reconnect to remembered printer (Chrome only, via `navigator.bluetooth.getDevices()`)
  - **Vendor control commands** (`10 FF xx`: auto-shutdown, density, battery,
    self-test) are only sent to printers whose *name* identifies one of the
    reference families. Those bytes are read by other printers as a shutdown
    command — which is why the Seznik Nexa Pocket used to switch itself off on
    connect. The auto-shutdown timer is never written on connect, and every
    vendor control is refused for an unknown printer.
  - Battery on connect and via notifications: vendor printers answer
    `10 FF 50 F1`, and **any** printer that exposes the standard Bluetooth
    Battery Service (`180F` / `2A19`) is read without sending vendor bytes.
    Every notifying characteristic is subscribed, so a rebrand that emits the
    reply on a different handle still reports its level.  The level is shown
    for every connected printer and re-polled while connected; the row says
    "Not reported by this printer" instead of sitting on "Querying…" when no
    level ever arrives.
  - The page is sent as **one continuous raster command**.  Splitting it into
    bands made the motor stop and restart, which printed as fragments/gaps.
    On the native iOS link the write payload is paced at a configurable
    20–120 bytes (default 40 B): larger writes print faster, while 20 B is the
    proven-safe fallback and a failed/dropped link drops back to it
    automatically.  A 182-byte burst is what made the first print after
    power-on overrun the printer's RX buffer and switch it off.
  - Classic SPP pages are paced at 512 B / 16 ms (≈32 KB/s): the previous
    8 ms burst could overrun a pocket printer's raster buffer, which showed
    up as one line printing and then the printer switching itself off
  - Common 58 mm / 203 dpi pocket families are detected by name and driven at
    their 384-dot head width instead of the 576-dot default.  **An unknown
    printer keeps the 576-dot width**: falling back to 384 made the printed
    font visibly small on 2-inch / 304 dpi heads.
  - A very dense page is printed at Normal instead of Dark density. Large
    handwriting puts many more heated dots on the head than small text, and
    the Dark setting on a dense page is what tripped the printer's
    over-current protection partway down the page.

Print quality is handled by a dedicated halftone stage: previews render at 2×
and printed pages at 3×, then an exact area-average filter downsamples to the
2-inch print head (576 or 608 dots at 304 dpi) and an unsharp pass restores
edge contrast. Shading is chosen per page (Settings → **Print shading**,
default **Auto**): text, handwriting and the reveal drawings binarise through
a contrast/gamma tone map plus a hard threshold — solid black strokes with no
dither speckle, which is what makes 304 dpi output look sharp — while photo
prints keep serpentine Floyd–Steinberg dithering, because thresholding a photo
plugs its mid-tones into black blobs. The crisp path softens the
print-resolution edge by a fraction of a dot before the hard threshold, so a
diagonal arrives as a smooth contour rather than a staircase, while interiors
stay solid. The handwriting engine draws each stroke as
one smooth variable-width outline rather than a chain of round-capped segments,
so curves print as a continuous pen line instead of a zigzag. It also modulates
width by recorded pressure and pen speed, adds a slight nib angle, start/end
ink pooling and a low-frequency centre-line wander. Settings → Handwriting
exposes four pen thicknesses, a text-height slider and a Smoothness control
(2–4 Chaikin passes); the Draw pad paints at 3× and is downsampled, so freehand
strokes print as smoothly as the template handwriting.

### Handwritten predictions

`handwriting.js` is a stroke engine, not a font substitution:

- Glyphs are polylines in glyph units (baseline `0`, x-height `1.0`, y negative up).
- Strokes are smoothed with Chaikin subdivision and drawn with pressure-varying width.
- Each render applies fresh per-glyph variant choice, slant, letter jitter and baseline drift,
  so no two printed predictions are identical.
- The built-in **Glyphs Hand** alphabet covers a–z, A–Z, digits and punctuation.
- **Record my handwriting** (Settings → Handwriting, or the card on any mode screen)
  walks through a guided box with ascender / cap / x-height / baseline / descender guides,
  captures pressure-aware strokes, normalises them and stores up to three variants per glyph.
  Skipped glyphs fall back to the built-in alphabet.
- Hands are stored locally (`localStorage`), can be renamed, deleted, and exported/imported
  as `.hand.json` for backup or moving between devices.

### Template System

- Supports receipt, folded ticket, note, slip, and image paper types
- Customizable fields and glyphs
- Per-template on/off switch; switched-off templates stay editable but disappear
  from every mode's chooser and cannot be printed
- Playlist rank is stored and displayed, but automatic playlist advance is not
  implemented in this web build
- Import/export template JSON

### API Mode

Set the endpoint in **Settings → API endpoint** or directly in **API Mode**.
While API Mode is open the app polls the endpoint every 5 seconds (toggle
Auto-fetch) and also offers **Fetch now**. The response may be plain text or
JSON using `value`, `prediction`, `text`, or `peek`. The endpoint
must allow CORS.

The dev server mocks an endpoint for local testing:

```bash
curl 'http://localhost:8080/api?value=HELLO'   # {"value":"HELLO"}
curl 'http://localhost:8080/api'                # {"value":null}
```

Opening **http://localhost:8080/api in a browser** shows an input form. Type a
value, press **Send value**, then copy the endpoint URL into API Mode. Browsers
get the form; API Mode requests JSON.

A deep link also works:
`/?screen=mode&mode=api&value=HELLO`. See
[docs/FEATURES.md](docs/FEATURES.md#api-mode--how-the-endpoint-works) for the
full request/response contract.

### Magic Square and Clock

These are separate tiles on Home, not extras inside the other modes. Both use
the active handwriting hand, show a live preview, and print from the top-right
**Print** button.

- **Magic Square** — enter a visible total of 27 or more. Every row, column and
  diagonal sums to it. **Shuffle** rotates/mirrors the square. The grid is
  ruled with the same thick pen weight as the numbers — nearly straight,
  slightly slanted and overhanging the corners — and every number uses one
  uniform size and weight. No "PREDICTION" caption is printed.
- **Clock** — enter a visible time such as `9:30` or `2130`, or tap **Use
  current time**. The analog clock has one thick, smooth, near-circular ring at
  the same weight as the digits; one of four slightly different hand-drawn
  shapes is chosen per print, so two prints of the same time differ. Ticks,
  handwritten 12/3/6/9 and hands use the same pen, with an irregular centre.

Both can be hidden from Home under **Settings → Modes**.

### Input Modes

The mode tiles match the published feature list plus the Magic Square
and Clock features. Modes can be hidden individually under Settings → Modes;
hidden modes are removed from Home immediately.

1. Image Print - Pick an image and print it directly
2. Observing - Print a library photo directly, or reveal a typed prediction
3. Notes - One template field per line
4. Draw - Freehand sketch pad printed directly
5. Keyboard - Typed predictions, including a paired Bluetooth keyboard
6. Swami - Digital nail-writer keypad
7. API - Configurable HTTP endpoint, deep link, and `postMessage`
8. Voice - Native speech recognition on iOS; Web Speech dictation in browsers that expose it
9. Eyes - Camera OCR via `TextDetector` (browser dependent; native OCR is a planned seam)
10. Magic Square - Handwritten 4×4 square from a visible total
11. Clock - Hand-sketched analog clock from a visible time

Observing, Voice, Eyes, the native URL scheme, playlist auto-advance, multiple
simultaneous printers and the native template designer are the areas where the
web build is not identical to the iOS app. See
[docs/FEATURES.md](docs/FEATURES.md) for the per-feature parity matrix.

### Black screen input (dark gesture input)

The black screen is an **input method, not a mode of its own**. It is offered
as a switch inside the modes where writing a prediction by hand makes sense:
**Notes, Eyes, Magic Square and Clock**. It is deliberately not offered in
Image Print, Observing, Draw, API, Swami, Keyboard and Voice, because those
already own the whole screen, have their own input device, or receive their
value from somewhere else.

Turn the switch on inside the mode, then tap **Enter black screen**. The
display turns **completely black**, like a phone that is switched off — no
status bar, no clock, nothing. Draw each capital letter or digit with one or
more strokes; after a short pause the character is recognised and appended to
the prediction. Once the last character has been drawn, the prediction prints
automatically after the delay set in **Settings → Black screen input**
(5–10 seconds, default 7).

- **3-finger tap** (or `Escape` on desktop) leaves the black screen.
- **2-finger tap** (or `Backspace`) removes the last character.
- **Swipe right** inserts a space; **swipe left** deletes.
- A single short tap inserts a full stop.

In **Magic Square** and **Clock** the black screen reads a *number* and prints
the matching reveal rather than a plain template: write the magic total (27 or
more) and the 4×4 magic square is printed, or write the time (`9:30`, or `2130`
for 21:30) and the analog clock is printed. An invalid number is rejected, the
input is kept so it can be corrected, and nothing is printed.

The surface stays **completely black the whole time** — no ink, cursor or trace
is drawn while a character is being written, so it looks like a phone that is
off. Input is confirmed by haptics only. The switch is remembered per mode, so
the black screen can be kept only where it is actually used.

On both **native builds** the black screen uses **ML Kit Digital Ink** —
`DigitalInkPlugin.java` on Android and `DigitalInkPlugin.swift` on iOS, both
driven by `src/js/digital-ink.js`. This is the same recogniser as the
reference app's DIGITAL INK screen. The en-US model is downloaded once (needs
a network connection the first time) and then runs on-device; stroke timing is
passed through, and the text already written is sent as *pre-context* along
with the writing-area size — the two accuracy levers ML Kit documents. Letters
written continuously are recognised as a whole word, which is where the
reference app's accuracy comes from. If the model is unavailable, the app
falls back to the bundled matcher automatically (Settings shows which engine
is active under each black-screen card).

iOS wiring notes (ML Kit ships through the
[`google-mlkit-swiftpm`](https://github.com/d-date/google-mlkit-swiftpm)
package, since Google publishes it CocoaPods-only):

- the app target links `MLKitDigitalInkRecognition` (needs iOS 15.5+)
- the target's *Other Linker Flags* must keep `-ObjC -all_load`; ML Kit is
  built from static archives that register through ObjC categories, and
  without them the recogniser fails at runtime, not at build time
- `MLKitDigitalInkRecognition_resource.bundle` is committed under
  `ios/App/App/` and copied into the app bundle — SwiftPM cannot carry
  resources inside a binary target, and a missing bundle fails recognition
  rather than the build

The fallback recogniser (`src/js/gesture-recognizer.js`) is a multi-stroke
`$1`-style matcher: gestures are normalised, resampled by arc length and
compared with block-letter templates using a symmetric chamfer distance, so
stroke order and multi-stroke letters are handled naturally. Templates cover a
range of natural widths, slants and hand tilts, and each glyph is also stored
in a single-stroke form, so a letter written in one flowing motion is
recognised just as well as one written in several. Pen-lift and endpoint hints
separate otherwise similar shapes such as B and 8 or D and 0, but an *extra*
pen lift never counts against a match — people write E as four lines and B in
one motion, and both have to work.

### Design System

- Black background with gold accents (#C9A227)
- iOS native controls and interactions
- Responsive layout for mobile devices

## Platform Support

| Target | Bluetooth | Voice | Eyes (OCR) | Notes |
| --- | --- | --- | --- | --- |
| Chrome / Edge (desktop, Android) | Web Bluetooth | Web Speech | `TextDetector` | Full feature set |
| Safari (iOS/macOS web) | none | none | none | Use the native app or Bluefy |
| **Native iOS app** | CoreBluetooth via plugin | native speech plugin | pending Vision plugin | Fullscreen, no browser chrome |
| Bluefy on iOS | Web Bluetooth | limited | none | Free browser fallback |

Known web limitations: classic Bluetooth SPP printers need a USB/serial bridge
because Safari does not expose SPP; in the web build, Voice and Eyes depend on browser APIs; the
native passcode lock, multiple simultaneous printers, playlist auto-advance and
the full native template designer are not replicated. **In the native iOS app,
BLE printing works directly** — the polyfill maps the Web Bluetooth calls onto
CoreBluetooth. Details are in [README-CAPACITOR.md](README-CAPACITOR.md) and
[docs/FEATURES.md](docs/FEATURES.md).

## Note

This is an independent web implementation for creative purposes.