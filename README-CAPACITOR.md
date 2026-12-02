# iOS Build (Capacitor)

The native iOS app is built automatically by GitHub Actions on a macOS runner.
No Mac is needed locally.

## How it works

```
src/  ──copy:www──>  www/  ──cap add ios──>  ios/  ──xcodebuild──>  App.app  ──zip──>  WonderfulApp.ipa
```

- `src/` is the source of truth. `www/` is a generated copy (git-ignored).
- `npx cap add ios` generates the Xcode project on the runner, so the `ios/`
  folder is not committed.
- The build is **unsigned**. It is signed later with a free Apple ID through
  SideStore / AltStore / Sideloadly, which also handles the weekly refresh.

## Workflow

`.github/workflows/build.yml` runs on every push to `main`:

| Step | Purpose |
| --- | --- |
| Select Xcode | Pin the toolchain to Xcode 16.4 |
| Install dependencies | `npm ci` (plugins included) |
| Copy web assets | `npm run copy:www` populates `www/` |
| Add iOS platform | `npx cap add ios` |
| Apply permissions | `scripts/apply_permissions.py` patches `Info.plist` |
| Sync Capacitor | `npx cap sync ios` |
| Resolve packages | `xcodebuild -resolvePackageDependencies` (Swift Package Manager) |
| Build | `xcodebuild` against `App.xcodeproj` with `CODE_SIGNING_ALLOWED=NO` |
| Package | Zips `Payload/App.app` into `WonderfulApp.ipa` |
| Upload | Artifact `WonderfulApp-ipa` on the run page |

The artifact is downloadable from the run summary page in the Actions tab.

### Notes on the toolchain

Capacitor 8 resolves plugins through **Swift Package Manager**, not CocoaPods.
There is no `App.xcworkspace` and no `Podfile` — the build targets
`ios/App/App.xcodeproj` directly, and the plugin dependencies are declared in
`ios/App/CapApp-SPM/Package.swift`. The deployment target is iOS 15.0.

## Permissions

`scripts/apply_permissions.py` adds these to the generated `Info.plist` without
overwriting anything Capacitor already set:

- `NSBluetoothAlwaysUsageDescription` — thermal printer
- `NSCameraUsageDescription` — Eyes mode
- `NSMicrophoneUsageDescription` — voice input
- `NSSpeechRecognitionUsageDescription` — dictation
- `NSPhotoLibraryUsageDescription` — image printing
- `NSLocalNetworkUsageDescription` — LAN printers
- `UIStatusBarHidden` / `UIRequiresFullScreen` — fullscreen presentation

## BLE on iOS

Safari and WKWebView do not expose Web Bluetooth. `src/js/ble-capacitor.js`
implements the subset of the Web Bluetooth API that `printer.js` uses, backed by
the `@capacitor-community/bluetooth-le` plugin (CoreBluetooth):

- `requestDevice()` / `getDevices()`
- `device.gatt.connect()` → `getPrimaryService()` / `getPrimaryServices()`
- `service.getCharacteristics()` / `getCharacteristic()`
- `startNotifications()` + `characteristicvaluechanged` events
- `writeValue()` / `writeValueWithoutResponse()` / `writeValueWithResponse()`
- `gattserverdisconnected` events

The polyfill is installed only when `window.Capacitor` is present, so the
browser build keeps using the real Web Bluetooth API.

Run the polyfill tests with:

```bash
npm run test:ble
```

## Local development

```bash
npm install
npm run build       # populate www/
npm run cap:sync    # requires macOS + Xcode
npm run serve       # or: node serve.js
```

## Installing on the iPhone

1. Download `WonderfulApp.ipa` from the Actions run page.
2. Install it with SideStore, AltStore, or Sideloadly using a free Apple ID.
3. Enable **Settings → Privacy & Security → Developer Mode**.
4. Re-sign every 7 days — the free Apple ID certificate expires weekly.

See `sideload-guide.md` for the detailed steps.
