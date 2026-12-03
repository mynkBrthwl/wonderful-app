# Installing on your iPhone (free, no Mac needed)

The GitHub Actions build produces an **unsigned** `WonderfulApp.ipa`. It must be
signed with your Apple ID before it can run. A free Apple ID works, but the
signature expires every **7 days** and the app must be re-signed.

## Getting the IPA

1. Open the **Actions** tab of <https://github.com/mynkBrthwl/wonderful-app>.
2. Pick the latest green **Build iOS IPA** run.
3. Scroll to **Artifacts** at the bottom of the run page and download
   **WonderfulApp-ipa**.
4. Unzip it — you get `WonderfulApp.ipa`. That is the file you install.

The build is unsigned on purpose, so it installs only after you sign it with
your own Apple ID using one of the tools below.

## Option 1 — SideStore (recommended)

SideStore can refresh apps on-device, which is the closest thing to a permanent
install for free.

1. Install SideStore on the iPhone from [sidestore.io](https://sidestore.io).
2. Create a pairing file. This normally needs a computer:
   - **Windows/macOS**: use SideStore's built-in pairing helper, or
     [jitterbugpair](https://github.com/jitterbugpair/jitterbugpair).
   - **Linux**: build jitterbugpair from source, or use an online helper you
     trust with an Apple ID you do not mind exposing to a third party.
3. Transfer the `.pair` file to the phone (AirDrop, email, Files).
4. In SideStore: **Settings → Pairing File** → select it.
5. **My Apps → +** → pick the downloaded `WonderfulApp.ipa`.
6. Turn on **Settings → Privacy & Security → Developer Mode**, then restart.

SideStore keeps the app alive by refreshing it over a local VPN while it is
running. Keep the VPN refresh active if you want fewer manual steps.

## Option 2 — AltStore (needs a Windows or Mac computer)

1. Install [AltServer](https://altstore.io) on the computer.
2. Install AltStore on the iPhone from altstore.io.
3. Connect the iPhone by USB and run AltServer, then install AltStore.
4. Download `WonderfulApp.ipa` from the GitHub Actions run page.
5. Open the IPA on the phone → **Share → Copy to AltStore**.
6. Every 7 days: open AltStore → **My Apps → Refresh All** with the computer
   running AltServer on the same network.

## Option 3 — Sideloadly (Windows or macOS)

1. Download [Sideloadly](https://sideloadly.io).
2. Connect the iPhone by USB and enter your Apple ID.
3. Drag in `WonderfulApp.ipa` and start the install.

## Limits of the free Apple ID

| Limit | Value |
| --- | --- |
| Signature lifetime | 7 days |
| Sideloaded apps | 3 |
| App IDs per week | 10 |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "App verification failed" | Developer Mode is off, or the certificate expired. Re-sign and enable Developer Mode. |
| "Unable to install" | Free Apple ID limit reached, or a signing error. Re-sign; check the installer's log. |
| Bluetooth does not scan | The app needs the Bluetooth permission, and iOS 13+ requires a physical confirmation to grant it. |
| Printer never appears | Tap **Scan for printers** — the native scan lists every nearby Bluetooth device, whatever name it advertises. Make sure the printer is switched on and in BLE mode (not classic Bluetooth only). |
| Printer connects but switches itself off | The printer was sent the vendor `10 FF` control commands. Those are now only sent to printers whose name identifies a known family; if it still happens, check that the device name is not one of `A50/A80/A81/L11/L12/L2/L3/L4/L50/L80/L90`. |
| Printer connects but never prints | The GATT tree was read before iOS finished discovering it. The app now discovers the services first; if it still fails, disconnect and reconnect the printer. |

## Keeping it permanent

A paid Apple Developer Program membership ($99/year) signs builds for one year
and allows ad-hoc distribution to your own registered device. The App Store is
not required: this app is intended for personal use on your own devices.
