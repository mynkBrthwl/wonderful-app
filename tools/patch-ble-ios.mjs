/*
 * Patches the @capacitor-community/bluetooth-le iOS plugin so ACKed writes,
 * reads and notifications resolve for 16-bit (Bluetooth base) UUIDs.
 *
 * THE BUG (v8.4.0, still in upstream main):
 *   Device.write/read/readDescriptor/writeDescriptor/setNotifications store
 *   their callbacks under keys built from `CBUUID.uuidString`.  CoreBluetooth
 *   canonicalises every UUID that matches the Bluetooth base pattern to its
 *   SHORT form, so the printer profile (ff00/ff02/ff03) and the battery
 *   service (180F/2A19) produce keys like `write|FF00|FF02`.
 *   The CoreBluetooth delegate callbacks (didWriteValueFor, didUpdateValueFor,
 *   didUpdateNotificationStateFor) resolve those callbacks through getKey(),
 *   which uses cbuuidToStringUppercase() — the LONG expanded form
 *   (`write|0000FF02-0000-1000-8000-00805F9B34FB|…`).
 *   The keys never match, so on iOS:
 *     • every with-response write hangs for the 5 s plugin timeout and then
 *       rejects ("Write timeout.") even though the bytes reached the printer
 *       — the print job is dropped, the printer marked disconnected, and no
 *       page ever comes out;
 *     • every read (battery level) times out the same way;
 *     • notification values never reach the JS listener (no battery replies).
 *   writeWithoutResponse resolves immediately and is unaffected, which is why
 *   the printer still "connects fine" on iOS.
 *
 * THE FIX: build all callback keys with the same helper getKey() uses, so
 * both sides produce the long uppercase form and the callbacks resolve.
 *
 * This runs as a postinstall hook: node_modules is the source the iOS
 * (SwiftPM) build compiles from, and `npm ci` in CI reinstalls it fresh.
 * The patch is idempotent; an unexpected plugin layout fails the install so
 * the drift is visible instead of silently reintroducing the bug.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(
  root, 'node_modules', '@capacitor-community', 'bluetooth-le',
  'ios', 'Sources', 'BluetoothLe', 'Device.swift');

if (!fs.existsSync(target)) {
  console.log(`[patch-ble-ios] ${path.relative(root, target)} not found — plugin not installed, nothing to do`);
  process.exit(0);
}

/**
 * Every callbackMap key that a delegate callback later resolves through
 * getKey() must be built the same way getKey() builds it (long, uppercase).
 * `\\(` in these single-quoted strings emits Swift's `\(` interpolation.
 */
const replacements = [
  {
    name: 'read',
    from: 'let key = "read|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)"',
    to: 'let key = "read|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))"'
  },
  {
    name: 'readDescriptor',
    from: 'let key = "readDescriptor|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)|\\(descriptorUUID.uuidString)"',
    to: 'let key = "readDescriptor|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))|\\(cbuuidToStringUppercase(descriptorUUID))"'
  },
  {
    name: 'write',
    from: 'let key = "write|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)"',
    to: 'let key = "write|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))"'
  },
  {
    name: 'writeDescriptor',
    from: 'let key = "writeDescriptor|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)|\\(descriptorUUID.uuidString)"',
    to: 'let key = "writeDescriptor|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))|\\(cbuuidToStringUppercase(descriptorUUID))"'
  },
  {
    name: 'setNotifications completion',
    from: 'let key = "setNotifications|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)"',
    to: 'let key = "setNotifications|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))"'
  },
  {
    name: 'setNotifications value key',
    from: 'let notifyKey = "notification|\\(serviceUUID.uuidString)|\\(characteristicUUID.uuidString)"',
    to: 'let notifyKey = "notification|\\(cbuuidToStringUppercase(serviceUUID))|\\(cbuuidToStringUppercase(characteristicUUID))"'
  }
];

let source = fs.readFileSync(target, 'utf8');
const problems = [];

for (const r of replacements) {
  if (source.includes(r.to)) continue;          // already patched
  if (source.includes(r.from)) {
    source = source.replace(r.from, r.to);
    console.log(`[patch-ble-ios] patched ${r.name} key`);
  } else {
    problems.push(r.name);
  }
}

if (problems.length) {
  console.error(
    `[patch-ble-ios] ERROR: Device.swift exists but the expected key patterns ` +
    `were missing for: ${problems.join(', ')}. The plugin version may have changed — ` +
    `update tools/patch-ble-ios.mjs to match it.`);
  process.exit(1);
}

fs.writeFileSync(target, source);
console.log('[patch-ble-ios] iOS BLE callback keys now match getKey() (ACKed writes, reads and notifications resolve)');
