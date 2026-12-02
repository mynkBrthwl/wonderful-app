# Capacitor iOS Setup

This adds a native iOS wrapper around the Wonderful App for BLE printing and fullscreen.

## Quick Start

1. **Install dependencies**: `npm ci`
2. **Build web assets**: `npm run copy:www`
3. **Sync with iOS**: `npx cap sync ios` (run this in CI)
4. **Build IPA**: GitHub Actions will build an unsigned `Glyphs.ipa`
5. **Install**: Use SideStore/AltStore to sign with your free Apple ID

## What's Changed

- `package.json` - Capacitor dependencies
- `capacitor.config.json` - App config
- `src/js/ble-capacitor.js` - Web Bluetooth → Capacitor BLE plugin bridge
- `src/js/ocr.js` - OCR abstraction for future Eyes mode
- `src/js/app.js` - Loads polyfill when Capacitor detected
- `src/js/modes.js` - Uses OCR abstraction
- `.github/workflows/build-ios.yml` - CI to build unsigned IPA
- `ios-permissions.md` - Required iOS permissions
- `sideload-guide.md` - How to install on iPhone

## Features Working

- ✅ BLE thermal printing (via Capacitor plugin)
- ✅ Fullscreen native app
- ✅ Camera (file picker for Image Print/Observing)
- ✅ Voice dictation (via Capacitor plugin)
- ✅ All other modes unchanged

## Features Needing Work

- ⚠️ Eyes OCR - needs Vision plugin later
- ⚠️ Voice mode - uses Capacitor plugin, not Web Speech

## Distribution

The free path uses weekly sideloading with a free Apple ID. The paid path ($99/yr) allows 1-year certificates and TestFlight.

## Rebuilding

After code changes:
1. Push to main/master
2. GitHub Actions builds new IPA
3. Reinstall with SideStore/AltStore

Note: The free certificate expires every 7 days, so you'll need to refresh weekly.