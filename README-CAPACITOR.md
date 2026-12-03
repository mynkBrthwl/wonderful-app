# iOS Build (Capacitor)

The native iOS app is built automatically by GitHub Actions on a macOS runner.
No Mac is needed locally.

## Requirements

- **Node.js 22 or newer.** Capacitor 8's CLI checks `process.version` against
  its own `engines` field before it runs anything and exits with
  *"The Capacitor CLI requires NodeJS >=22.0.0"* on older versions. The CI
  workflow pins Node 22 for the same reason.

## How it works

```
src/  ──copy:www──>  www/  ──cap sync──>  ios/  ──xcodebuild──>  App.app  ──zip──>  WonderfulApp.ipa
```

- `src/` is the source of truth. `www/` is a generated copy (git-ignored).
- `ios/` is **committed**, so CI never has to generate the Xcode project. That
  keeps the build reproducible and avoids `cap add ios` behaving differently on
  a runner than on a workstation.
- The build is **unsigned**. It is signed later with a free Apple ID through
  SideStore / AltStore / Sideloadly, which also handles the weekly refresh.

## Workflow

`.github/workflows/build.yml` runs on every push to `main`:

| Step | Purpose |
| --- | --- |
| Select Xcode | Pin the toolchain to Xcode 16.4 |
| Setup Node.js | Node 22 (the minimum Capacitor 8 accepts) |
| Install dependencies | `npm ci` (plugins included) |
| Copy web assets | `npm run copy:www` populates `www/` |
| Apply permissions | `scripts/apply_permissions.py` patches `Info.plist` |
| Sync Capacitor | `npx cap sync ios` copies the web assets into the app |
| Ensure scheme | `scripts/create_scheme.py` writes the shared Xcode scheme |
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

### Why the shared scheme is created explicitly

Capacitor's generated project ships without a shared scheme. Xcode creates one
when a developer opens the project, but a headless CI build never does, so
`xcodebuild -scheme App` fails with *"scheme App not found"*.
`scripts/create_scheme.py` writes `App.xcscheme` into
`ios/App/App.xcodeproj/xcshareddata/xcschemes/` so `xcodebuild` can see it.

## Permissions

`scripts/apply_permissions.py` adds these to `Info.plist` without overwriting
anything Capacitor already set:

- `NSBluetoothAlwaysUsageDescription` — thermal printer
- `NSCameraUsageDescription` — Eyes mode
- `NSMicrophoneUsageDescription` — voice input
- `NSSpeechRecognitionUsageDescription` — dictation
- `NSPhotoLibraryUsageDescription` — image printing
- `NSLocalNetworkUsageDescription` — LAN printers
- `UIStatusBarHidden` / `UIRequiresFullScreen` — fullscreen presentation

The script is idempotent, so it can run on every build.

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
browser build keeps using the real Web Bluetooth API. The plugin is reached
through `window.Capacitor.Plugins.BluetoothLe` rather than a bare ES import,
because the app has no bundler and WKWebView cannot resolve package names.

## Voice on iOS

`src/js/speech.js` chooses the native speech plugin when it is registered and
falls back to the Web Speech API in a browser. The native path requests the
microphone and speech-recognition permissions, starts partial-result
recognition, and streams the transcript into Voice Mode.

Run the polyfill tests with:

```bash
npm run test:ble
```

## Local development

```bash
npm install
npm run build       # populate www/
npm run cap:sync    # copy web assets into the native project
npm run serve       # or: node serve.js
```

To regenerate the native project from scratch (rarely needed):

```bash
rm -rf ios
npx cap add ios
python3 scripts/create_scheme.py ios/App/App.xcodeproj App
python3 scripts/apply_permissions.py ios/App/App/Info.plist
```

## Installing on the iPhone

1. Download `WonderfulApp.ipa` from the Actions run page.
2. Install it with SideStore, AltStore, or Sideloadly using a free Apple ID.
3. Enable **Settings → Privacy & Security → Developer Mode**.
4. Re-sign every 7 days — the free Apple ID certificate expires weekly.

See `sideload-guide.md` for the detailed steps.
