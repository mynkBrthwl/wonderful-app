# Wonderful App — Project Summary

## What this is

`wonderful-app` is an independent app for creating and printing physical
predictions. It runs as a native iOS app (Capacitor) and as a PWA, and prints to
real thermal printers through the hardware APIs available on each platform.

The authoritative, feature-by-feature behaviour and parity documentation is
**[docs/FEATURES.md](docs/FEATURES.md)**. This file is a short project status
summary; it intentionally does not claim exact native parity.

## Implemented

### Core application
- **App shell** (`index.html`): iOS-style black/gold PWA layout
- **App controller** (`app.js`): Home, Templates, Settings, mode navigation,
  deep links, API settings, feature guide, About
- **Templates** (`templates.js`): template model, paper sizes, renderer,
  enable/disable flag, playlist rank storage, import/export
- **Input modes** (`modes.js`): Image Print, Observing, Notes, Draw, Keyboard,
  Swami, API, Voice, Eyes, Magic Square, Clock, plus the black-screen gesture
  input offered as a per-mode switch inside Notes, Eyes, Magic Square and Clock
- **Handwriting** (`handwriting.js`, `hand-alphabet.js`, `hand-capture.js`):
  stroke renderer, built-in alphabet, guided recorder, hand management
- **Magic Square and Clock** (`reveals.js`): separate Home features with visible
  total/time inputs, live previews, imperfect pencil grids and hand-sketched
  clock strokes

### Templates and modes
- Template on/off switch: off templates remain editable in the Templates list
  but are removed from every mode chooser and cannot be printed
- If every template is off, modes explain that a template must be enabled
- Mode visibility switches under Settings → Modes hide Home tiles immediately
- All twelve tiles are present (the original ten modes plus Magic Square and
  Clock); Voice works in the native iOS app and in browsers with the Web Speech
  API, and Eyes shows a clear warning when no detector is available

### API Mode
- Endpoint configurable in **Settings → API endpoint** or **API Mode**
- GET polling every 5 seconds while API Mode is open, plus **Fetch now**
- Accepts plain text or JSON keys `value`, `prediction`, `text`, `peek`,
  `value`
- Deep-link (`?screen=mode&mode=api&value=…`) and `window.postMessage` input
- `serve.js` provides a local mock at `/api?value=…` and an interactive input
  form when `/api` is opened in a browser
- CORS requirement and request contract documented in `docs/FEATURES.md`

### Printing and quality
- ESC/POS raster and TSPL framing
- Web Bluetooth BLE transport (the write characteristic is found by its
  properties, so a printer on any service UUID works) and Web Serial bridge
  for classic SPP printers
- Native iOS scan is not service-filtered, so printers on a non-`ff00` service
  (such as the Seznik Nexa Pocket) appear in the device list
- The proprietary `10 FF` control commands are gated on the printer *name*:
  on an unknown printer they are read as a shutdown and the printer turns
  itself off
- Battery query, vendor self-test, auto-shutdown sync, reconnect of the last
  BLE printer (vendor families only)
- Gamma-corrected serpentine Floyd–Steinberg dithering for 1-bit thermal output

### Development and tests
- `serve.js`: local dev server with screen routes and the `/api` mock
- `test.mjs`: file layout, route, icon, ESC/POS, dithering and export checks
- `src/js/selftest.html`: handwriting and print integration checks
- `src/js/capturetest.html`: synthetic pointer capture test

## Known gaps

These are the known gaps; they are documented rather than silently claimed as
implemented:

- **Observing** prints a library photo or reveals a typed prediction; it does not
  replicate any native camera/scene automation beyond the optional timed trigger
- **URL Scheme** is represented by a web deep link and `postMessage`, because a
  browser cannot register a custom `wonderfulapp://` handler
- **Multiple simultaneous printers** and per-printer template assignment are
  not implemented; one printer is active at a time
- **Playlist mode** stores, edits and displays rank but does not auto-advance
  templates or trigger sequential prints
- **Native template designer** (multiple boxes, fonts/strokes/rotation/spacing,
  alignment, line height, flip print, extra feed, lottery/dictionary/Pi/celebrity
  switches, API button) is not reproduced; the web editor covers name, glyph,
  paper and fields
- **Logos/graphics/image layers** can be rendered by the template engine but
  there is no editor UI to add them
- **Passcode lock** is a temporary screen blur, not a native lock
- **Voice** uses the native speech plugin on iOS; in a browser it requires Web
  Speech. **Eyes** requires `TextDetector` in the web build; native OCR is a
  planned seam
- Classic SPP Bluetooth printers need a USB/serial bridge in Safari
- **In a browser on iPhone/iPad, BLE printing requires Bluefy**: Safari does
  not expose Web Bluetooth. The native app uses CoreBluetooth and needs no
  browser; setup steps are under Settings → Printing on iPhone / iPad.

## Next steps

1. Test on real iOS Safari and hardware printers.
2. Add native-style template editing (boxes, fonts, image/logo layers, feed).
3. Add multiple-printer management and playlist auto-advance.
4. Expand `test.mjs`/browser tests around template filtering and API polling.
5. Replace the local API mock with a documented production endpoint if needed.

## Dependencies

- Client: vanilla JavaScript, HTML5 Canvas, Web Bluetooth/Serial, Web Speech
- Server: Node.js dev server only
- Protocols: ESC/POS, TSPL
