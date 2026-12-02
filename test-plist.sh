#!/bin/bash

# Test PlistBuddy commands
cat > test.plist << 'EOF'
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
</dict>
</plist>
EOF

# Test adding permissions
/usr/libexec/PlistBuddy -c "Add :NSBluetoothAlwaysUsageDescription string 'Connect to thermal printer'" test.plist
/usr/libexec/PlistBuddy -c "Add :NSCameraUsageDescription string 'Scan and capture images'" test.plist
/usr/libexec/PlistBuddy -c "Add :NSMicrophoneUsageDescription string 'Voice input and audio recording'" test.plist
/usr/libexec/PlistBuddy -c "Add :NSSpeechRecognitionUsageDescription string 'Dictate predictions'" test.plist
/usr/libexec/PlistBuddy -c "Add :NSPhotoLibraryUsageDescription string 'Select images to print'" test.plist
/usr/libexec/PlistBuddy -c "Add :UIViewControllerBasedStatusBarAppearance bool false" test.plist
/usr/libexec/PlistBuddy -c "Add :UIStatusBarHidden bool true" test.plist

echo "Final plist:"
cat test.plist

# Cleanup
rm test.plist