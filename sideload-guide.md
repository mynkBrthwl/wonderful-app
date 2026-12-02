# Free iOS Sideloading Guide

## Option 1: SideStore (recommended for Linux)

1. **Install SideStore on your iPhone** from [SideStore.io](https://sidestore.io)
2. **Generate pairing file** on Linux:
   - Install `jitterbugpair` (check for Linux builds on GitHub)
   - Run: `jitterbugpair --generate`
   - Transfer the `.pair` file to your phone
3. **In SideStore**: Settings → Pairing File → select the `.pair` file
4. **Install the IPA**: SideStore → My Apps → "+" → select the `Glyphs.ipa` from GitHub Actions artifact
5. **Enable Developer Mode**: Settings → Privacy & Security → Developer Mode → toggle on
6. **Auto-refresh**: SideStore uses a local VPN to refresh apps in the background

## Option 2: AltStore (needs Windows/Mac)

1. **Install AltServer** on a Windows/Mac computer
2. **Install AltStore** on your iPhone from altstore.io
3. **Download the IPA** from GitHub Actions
4. **Open in AltStore**: Share → "Copy to AltStore"
5. **Weekly refresh**: Open AltStore → My Apps → tap "Refresh All"

## Option 3: Sideloadly (Windows/Mac)

1. Download Sideloadly
2. Connect iPhone
3. Drag IPA into Sideloadly
4. Enter your free Apple ID
5. Install

## Notes
- Free Apple ID allows 3 sideloaded apps max
- Certificates expire every 7 days
- SideStore can auto-refresh; others require manual weekly refresh
- First install may require trusting the developer in Settings → General → Device Management