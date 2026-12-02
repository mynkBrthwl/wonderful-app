#!/bin/bash
set -e

echo "Testing workflow steps..."

# Step 1: Install dependencies
echo "=== Step 1: Install dependencies ==="
npm ci
npm install @capacitor-community/bluetooth-le @capacitor-community/speech-recognition

# Step 2: Install CocoaPods
echo "=== Step 2: Install CocoaPods ==="
sudo gem install cocoapods
pod --version

# Step 3: Copy web assets
echo "=== Step 3: Copy web assets ==="
mkdir -p www
cp -r index.html manifest.webmanifest assets src www/
ls -la www/

# Step 4: Install Capacitor iOS
echo "=== Step 4: Install Capacitor iOS ==="
npx cap add ios

# Step 5: Add iOS permissions
echo "=== Step 5: Add iOS permissions ==="
mkdir -p ios/App/App
cat > ios/App/App/Info.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSRequiresIPhoneOS</key>
  <true/>
  <key>UILaunchStoryboardName</key>
  <string>LaunchScreen</string>
  <key>UIRequiredDeviceCapabilities</key>
  <array>
    <string>armv7</string>
  </array>
  <key>UISupportedInterfaceOrientations</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
  </array>
  <key>UISupportedInterfaceOrientations~ipad</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
  </array>
  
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
</dict>
</plist>
EOF

# Step 6: Sync Capacitor
echo "=== Step 6: Sync Capacitor ==="
npx cap sync ios

# Step 7: Install Pods
echo "=== Step 7: Install Pods ==="
cd ios/App
pod install || pod repo update && pod install

# Step 8: Build iOS archive
echo "=== Step 8: Build iOS archive ==="
cd ../..
xcodebuild -workspace ios/App/App.xcworkspace \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -archivePath build/App.xcarchive archive \
  CODE_SIGNING_ALLOWED=NO

echo "Workflow test completed successfully!"