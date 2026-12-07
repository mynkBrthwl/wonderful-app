/**
 * Test harness for the Capacitor BLE polyfill.
 *
 * Stubs the @capacitor-community/bluetooth-le plugin with the exact API
 * surface of v8.x and verifies that the polyfill exposes the Web Bluetooth
 * surface printer.js relies on, and that it routes writes and notifications
 * correctly.
 *
 * Run with:  node --experimental-vm-modules test-ble-polyfill.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const polyfillPath = path.join(here, 'src/js/ble-capacitor.js');

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ' -> ' + extra : ''}`);
  }
}

/* ── Fake native plugin (mirrors @capacitor-community/bluetooth-le v8) ── */

const BLE_SERVICE = '0000ff00-0000-1000-8000-00805f9b34fb';
const BLE_WRITE = '0000ff02-0000-1000-8000-00805f9b34fb';
const BLE_NOTIFY = '0000ff03-0000-1000-8000-00805f9b34fb';

const calls = [];
let notificationCb = null;
let pickedDevice = { deviceId: 'dev-1', name: 'A50-printer' };

const FakeBleClient = {
  async initialize() { calls.push(['initialize']); },
  async requestDevice(req) { calls.push(['requestDevice', req]); return pickedDevice; },
  async connect({ deviceId }) { calls.push(['connect', deviceId]); },
  async getServices({ deviceId }) {
    calls.push(['getServices', deviceId]);
    return {
      services: [{
        uuid: BLE_SERVICE,
        characteristics: [          {
            uuid: BLE_WRITE,
            properties: {
              broadcast: false, read: false, write: true, writeWithoutResponse: true,
              notify: false, indicate: false, authenticatedSignedWrites: false
            },
            descriptors: []
          },
          {
            uuid: BLE_NOTIFY,
            properties: {
              broadcast: false, read: false, write: false, writeWithoutResponse: false,
              notify: true, indicate: false, authenticatedSignedWrites: false
            },
            descriptors: []
          }
        ]
      }]
    };
  },
  async startNotifications(opts) {
    calls.push(['startNotifications', opts]);
  },
  async discoverServices(opts) {
    calls.push(['discoverServices', opts]);
  },
  // CoreBluetooth reports maximumWriteValueLength + 3 (the ATT header),
  // so an MTU of 185 means a 182-byte payload.
  async getMtu(opts) {
    calls.push(['getMtu', opts]);
    return { value: 185 };
  },
  async stopNotifications(opts) { calls.push(['stopNotifications', opts]); },
  async write(opts) {
    calls.push(['write', opts]);
  },
  async writeWithoutResponse(opts) {
    calls.push(['writeWithoutResponse', opts]);
  },
  async getConnectedDevices(opts) {
    calls.push(['getConnectedDevices', opts]);
    return { devices: [{ deviceId: 'dev-1', name: 'A50-printer' }] };
  },
  async addListener(event, cb) {
    calls.push(['addListener', event]);
    FakeBleClient._listeners[event] = cb;
    return { remove: async () => { calls.push(['removeListener', event]); } };
  }
};
FakeBleClient._listeners = {};

/* ── Load the polyfill with the plugin stubbed ───────────────── */

const source = fs.readFileSync(polyfillPath, 'utf8');

const context = vm.createContext({
  globalThis: {},
  window: {},
  console,
  DataView,
  Uint8Array,
  ArrayBuffer,
  navigator: {},
  CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
  __FakeBleClient: FakeBleClient
});
context.globalThis = context;
context.window.Capacitor = {
  isNativePlatform: () => true,
  Plugins: { BluetoothLe: FakeBleClient }
};
context.window.navigator = context.navigator;

const mod = new vm.SourceTextModule(source, {
  context,
  identifier: polyfillPath
});
await mod.link(() => { throw new Error('unexpected import'); });
await mod.evaluate();

const { installBluetoothPolyfill } = mod.namespace;
const installed = installBluetoothPolyfill();

console.log('\nBluetooth polyfill tests');

check('polyfill installs', installed === true);
check('navigator.bluetooth exposed', !!context.navigator?.bluetooth);
check('availability getter reports true', context.navigator.bluetooth.availability?.value === true);

/* ── requestDevice + connect + service/characteristic access ─── */

const bt = context.navigator.bluetooth;
const device = await bt.requestDevice({
  filters: [{ services: [BLE_SERVICE] }, { namePrefix: 'A50' }],
  optionalServices: [BLE_SERVICE]
});

check('requestDevice returns a device', !!device?.id);
check('device id preserved', device.id === 'dev-1');
check('device name preserved', device.name === 'A50-printer');

const reqCall = calls.find((c) => c[0] === 'requestDevice');
// The native scan must NOT be filtered by service: CoreBluetooth's
// scanForPeripherals(withServices:) only reports peripherals that
// advertise that service, so a printer on a different service UUID
// (such as the Seznik Nexa Pocket) would never appear in the list.
check('native request carries no service filter',
  !reqCall[1].services,
  JSON.stringify(reqCall[1]));
check('native request uses the device list mode',
  reqCall[1].displayMode === 'list',
  JSON.stringify(reqCall[1]));
check('native request carries the name prefix', reqCall[1].namePrefix === 'A50');

const server = await device.gatt.connect();
check('gatt.connect returns a server', !!server);

const getServicesCall = calls.find((c) => c[0] === 'getServices');
check('getServices uses the object form',
  getServicesCall && getServicesCall[1] === 'dev-1', JSON.stringify(getServicesCall));

// On iOS the GATT tree is only populated after an explicit service
// discovery, so the polyfill has to ask for it before reading the tree.
const discoverCall = calls.find((c) => c[0] === 'discoverServices');
check('services are discovered before they are read',
  !!discoverCall &&
  calls.findIndex((c) => c[0] === 'discoverServices') <
  calls.findIndex((c) => c[0] === 'getServices'),
  JSON.stringify(calls.map((c) => c[0])));

const service = await server.getPrimaryService(BLE_SERVICE);
check('getPrimaryService resolves the ff00 service', service.uuid === BLE_SERVICE);

const chars = await service.getCharacteristics();
check('getCharacteristics returns 2 entries', chars.length === 2, `got ${chars.length}`);

const writeChar = chars.find((c) => c.uuid === BLE_WRITE);
const notifyChar = chars.find((c) => c.uuid === BLE_NOTIFY);
check('write characteristic found', !!writeChar);
check('notify characteristic found', !!notifyChar);
check('writeWithoutResponse property exposed', writeChar.properties.writeWithoutResponse === true);
check('write property exposed', writeChar.properties.write === true);
check('notify property exposed', notifyChar.properties.notify === true);

// The negotiated MTU drives the chunk size.  A 185-byte MTU must surface
// as a 182-byte payload, otherwise the iOS path falls back to 20-byte writes.
const mtuCall = calls.find((c) => c[0] === 'getMtu');
check('negotiated MTU is queried after connect', !!mtuCall && mtuCall[1].deviceId === 'dev-1',
  JSON.stringify(calls.map((c) => c[0])));
check('characteristic exposes the negotiated payload', writeChar.maxValueLength === 182,
  String(writeChar.maxValueLength));

/* ── Writes ──────────────────────────────────────────────────── */

await writeChar.writeValueWithoutResponse(new Uint8Array([1, 2, 3]));
let w = calls.filter((c) => c[0] === 'writeWithoutResponse').pop();
check('writeValueWithoutResponse calls writeWithoutResponse',
  !!w, JSON.stringify(calls.map((c) => c[0])));
check('write options carry the device id', w && w[1].deviceId === 'dev-1');
check('write options carry the service', w && w[1].service === BLE_SERVICE);
check('write options carry the characteristic', w && w[1].characteristic === BLE_WRITE);
check('write value is a native hex string', w && typeof w[1].value === 'string');
const readBytes = (call) => {
  if (!call) return 'none';
  const value = call[1].value;
  if (typeof value === 'string') {
    return (value.match(/.{2}/g) || []).map((h) => parseInt(h, 16)).join(',');
  }
  return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).join(',');
};
check('write bytes are intact', readBytes(w) === '1,2,3', readBytes(w));

await writeChar.writeValueWithResponse(new Uint8Array([9]));
w = calls.filter((c) => c[0] === 'write').pop();
check('writeValueWithResponse calls write', !!w);
check('with-response write bytes are intact', readBytes(w) === '9', readBytes(w));

/* A subarray chunk must be written intact, since printer.js slices jobs. */
await writeChar.writeValueWithoutResponse(new Uint8Array([1, 2, 3, 4]).subarray(1, 3));
w = calls.filter((c) => c[0] === 'writeWithoutResponse').pop();
check('subarray chunk is written intact', readBytes(w) === '2,3', readBytes(w));

/* ── Notifications ───────────────────────────────────────────── */

let received = null;
notifyChar.addEventListener('characteristicvaluechanged', (e) => { received = e.target.value; });
await notifyChar.startNotifications();

const startCall = calls.find((c) => c[0] === 'startNotifications');
check('startNotifications uses the object form',
  startCall && startCall[1].deviceId === 'dev-1' && startCall[1].characteristic === BLE_NOTIFY,
  JSON.stringify(startCall));

/*
 * The native iOS plugin emits notifications keyed on
 * `notification|<device>|<service uuidString>|<characteristic uuidString>`
 * — uuidString lowercased, which CoreBluetooth canonicalises to the SHORT
 * form for Bluetooth-base UUIDs.  The polyfill must register the listener
 * under exactly that key.
 */
const shortKey = `notification|dev-1|ff00|ff03`;
check('a per-characteristic notification listener is registered under the short UUID key',
  calls.some((c) => c[0] === 'addListener' && c[1] === shortKey),
  JSON.stringify(calls.filter((c) => c[0] === 'addListener')));

check('the long-form UUID key is not used (it would never match the native emitter)',
  !calls.some((c) => c[0] === 'addListener' &&
    c[1] === `notification|dev-1|${BLE_SERVICE}|${BLE_NOTIFY}`));

/* The native plugin emits notifications through the per-characteristic key. */
notificationCb = FakeBleClient._listeners[shortKey];
check('notification listener is installed', typeof notificationCb === 'function');

notificationCb({ value: '58' });
check('notification callback fires', received !== null);
check('notification value is a DataView', received instanceof DataView);
check('notification byte value correct', received && received.getUint8(0) === 88,
  received ? String(received.getUint8(0)) : 'none');

/* A listener for another device must not share this characteristic's key. */
check('notification key is scoped to the device',
  !Object.keys(FakeBleClient._listeners).includes(
    `notification|other-device|ff00|ff03`));

/* ── readValue (Battery Service 180F/2A19) ───────────────────── */

FakeBleClient.read = async (opts) => { calls.push(['read', opts]); return { value: '52' }; };
const batteryValue = await writeChar.readValue();
check('readValue maps to the native read with device/service/characteristic',
  calls.some((c) => c[0] === 'read' && c[1].deviceId === 'dev-1' &&
    c[1].service === BLE_SERVICE && c[1].characteristic === BLE_WRITE),
  JSON.stringify(calls.filter((c) => c[0] === 'read')));
check('readValue returns the bytes as a DataView', batteryValue instanceof DataView &&
  batteryValue.getUint8(0) === 0x52);

/* ── Disconnect bridging ─────────────────────────────────────── */

let disconnected = false;
device.addEventListener('gattserverdisconnected', () => { disconnected = true; });
const disconnectCb = FakeBleClient._listeners['disconnected|dev-1'];
check('disconnect listener is registered', typeof disconnectCb === 'function');
disconnectCb();
check('disconnect event reaches the device listener', disconnected === true);

/* ── getDevices ──────────────────────────────────────────────── */

const devices = await bt.getDevices();
check('getDevices returns the known device', devices.length === 1 && devices[0].id === 'dev-1');

// A printer on a service UUID other than ff00 would be missed by a
// service-filtered query, so the unfiltered query has to be made too.
const connectedCalls = calls.filter((c) => c[0] === 'getConnectedDevices');
check('getDevices also queries without a service list',
  connectedCalls.some((c) => Array.isArray(c[1].services) && c[1].services.length === 0),
  JSON.stringify(connectedCalls.map((c) => c[1])));

/* ── UUID matching across short/long forms ───────────────────── */

const short = await server.getPrimaryService('ff00');
check('short UUID ff00 resolves the long form', short.uuid === BLE_SERVICE);

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}\n`);
process.exit(failures === 0 ? 0 : 1);
