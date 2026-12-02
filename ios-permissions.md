# iOS Permissions for Capacitor Build

Add these to `ios/App/App/Info.plist` after running `npx cap add ios`:

```xml
<!-- Bluetooth -->
<key>NSBluetoothAlwaysUsageDescription</key>
<string>Connect to the thermal printer.</string>

<!-- Camera (for Eyes mode) -->
<key>NSCameraUsageDescription</key>
<string>Scan and capture images.</string>

<!-- Microphone (for Voice mode) -->
<key>NSMicrophoneUsageDescription</key>
<string>Voice input and audio recording.</string>

<!-- Speech recognition -->
<key>NSSpeechRecognitionUsageDescription</key>
<string>Dictate predictions.</string>

<!-- Photo library (for Image Print/Observing) -->
<key>NSPhotoLibraryUsageDescription</key>
<string>Select images to print.</string>

<!-- Fullscreen -->
<key>UIViewControllerBasedStatusBarAppearance</key>
<false/>
<key>UIStatusBarHidden</key>
<true/>
```

To edit Info.plist:

1. Run `npx cap sync ios` (in CI)
2. Open `ios/App/App.xcworkspace` in Xcode
3. Select the `App` target → `Info` tab
4. Add the permissions under "Custom iOS Target Properties"
5. Or edit `ios/App/App/Info.plist` directly

Note: These are only needed for the features you use. Since Eyes is disabled, you can skip camera permissions for now.