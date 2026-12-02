#!/usr/bin/env python3
"""
Apply the iOS privacy usage descriptions and fullscreen settings to the
Capacitor-generated Info.plist.

Usage:  python3 ios/apply_permissions.py ios/App/App/Info.plist

The existing plist is modified in place; nothing is overwritten, so the
Capacitor defaults (bundle identifier, version, launch screen, ...) survive.
"""

import plistlib
import sys

# Usage descriptions iOS shows in its permission prompts.
STRINGS = {
    "NSBluetoothAlwaysUsageDescription":
        "Connect to the thermal printer.",
    "NSBluetoothPeripheralUsageDescription":
        "Connect to the thermal printer.",
    "NSCameraUsageDescription":
        "Scan and capture images.",
    "NSMicrophoneUsageDescription":
        "Voice input and audio recording.",
    "NSSpeechRecognitionUsageDescription":
        "Dictate predictions.",
    "NSPhotoLibraryUsageDescription":
        "Select images to print.",
    "NSPhotoLibraryAddUsageDescription":
        "Save printed images.",
    "NSLocalNetworkUsageDescription":
        "Discover and connect to printers on the local network.",
}

# Non-string entries.
BOOLEANS = {
    "UIRequiresFullScreen": True,
    "UIStatusBarHidden": True,
    "UIViewControllerBasedStatusBarAppearance": False,
}


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: apply_permissions.py <Info.plist>", file=sys.stderr)
        return 2

    path = sys.argv[1]

    try:
        with open(path, "rb") as handle:
            plist = plistlib.load(handle)
    except FileNotFoundError:
        print(f"error: {path} not found", file=sys.stderr)
        return 1
    except Exception as exc:  # malformed plist
        print(f"error: could not parse {path}: {exc}", file=sys.stderr)
        return 1

    added = []
    for key, value in STRINGS.items():
        if key not in plist:
            plist[key] = value
            added.append(key)

    for key, value in BOOLEANS.items():
        if key not in plist:
            plist[key] = value
            added.append(key)

    with open(path, "wb") as handle:
        plistlib.dump(plist, handle)

    if added:
        print("Added keys: " + ", ".join(added))
    else:
        print("All permission keys already present.")

    # Verify the result is still readable.
    with open(path, "rb") as handle:
        plistlib.load(handle)
    print(f"OK: {path} is valid.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
