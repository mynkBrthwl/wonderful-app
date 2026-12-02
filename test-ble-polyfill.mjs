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
        characteristics: [
          {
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

const source = fs.readFileSync(polyfillPath, 'utf8')
  .replace(
    /await import\('@capacitor-community\/bluetooth-le'\)/,
    "await import('data:text/javascript,export const BleClient=globalThis.__FakeBleClient')"
  );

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
context.window.Capacitor = { isNativePlatform: () => true };
context.window.navigator = context.navigator;

/* Serves the stubbed plugin for the dynamic import inside the polyfill. */
const pluginModule = new vm.SyntheticModule(
  ['BleClient'],
  function () { this.setExport('BleClient', FakeBleClient); },
  { context, identifier: 'plugin-stub' }
);
await pluginModule.evaluate();

const mod = new vm.SourceTextModule(source, {
  context,
  identifier: polyfillPath,
  importModuleDynamically: async (specifier) => {
    if (specifier.startsWith('data:text/javascript')) return pluginModule;
    throw new Error(`unexpected import of ${specifier}`);
  }
});
await mod.link(() => { throw new Error('unexpected static import'); });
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
check('native request carries the service filter',
  JSON.stringify(reqCall[1].services || []).includes('ff00'),
  JSON.stringify(reqCall[1]));
check('native request carries the name prefix', reqCall[1].namePrefix === 'A50');

const server = await device.gatt.connect();
check('gatt.connect returns a server', !!server);

const getServicesCall = calls.find((c) => c[0] === 'getServices');
check('getServices uses the object form',
  getServicesCall && getServicesCall[1] === 'dev-1', JSON.stringify(getServicesCall));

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

/* ── Writes ──────────────────────────────────────────────────── */

await writeChar.writeValueWithoutResponse(new Uint8Array([1, 2, 3]));
let w = calls.filter((c) => c[0] === 'writeWithoutResponse').pop();
check('writeValueWithoutResponse calls writeWithoutResponse',
  !!w, JSON.stringify(calls.map((c) => c[0])));
check('write options carry the device id', w && w[1].deviceId === 'dev-1');
check('write options carry the service', w && w[1].service === BLE_SERVICE);
check('write options carry the characteristic', w && w[1].characteristic === BLE_WRITE);
check('write value is a DataView', w && w[1].value instanceof DataView);
const readBytes = (call) => call
  ? Array.from(new Uint8Array(call[1].value.buffer, call[1].value.byteOffset, call[1].value.byteLength)).join(',')
  : 'none';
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
check('a read listener is registered', calls.some((c) => c[0] === 'addListener' && c[1] === 'read'));

/* The plugin emits notifications through the 'read' listener. */
notificationCb = FakeBleClient._listeners.read;
check('read listener is installed', typeof notificationCb === 'function');

notificationCb({
  deviceId: 'dev-1',
  service: BLE_SERVICE,
  characteristic: BLE_NOTIFY,
  value: new DataView(Uint8Array.from([88]).buffer)
});
check('notification callback fires', received !== null);
check('notification value is a DataView', received instanceof DataView);
check('notification byte value correct', received && received.getUint8(0) === 88,
  received ? String(received.getUint8(0)) : 'none');

/* Notifications for another device must not leak into this one. */
received = null;
notificationCb({
  deviceId: 'other-device',
  service: BLE_SERVICE,
  characteristic: BLE_NOTIFY,
  value: new DataView(Uint8Array.from([99]).buffer)
});
check('notifications for other devices are ignored', received === null);

/* ── Disconnect bridging ─────────────────────────────────────── */

let disconnected = false;
device.addEventListener('gattserverdisconnected', () => { disconnected = true; });
FakeBleClient._listeners.disconnected({ deviceId: 'dev-1' });
check('disconnect event reaches the device listener', disconnected === true);

/* ── getDevices ──────────────────────────────────────────────── */

const devices = await bt.getDevices();
check('getDevices returns the known device', devices.length === 1 && devices[0].id === 'dev-1');

/* ── UUID matching across short/long forms ───────────────────── */

const short = await server.getPrimaryService('ff00');
check('short UUID ff00 resolves the long form', short.uuid === BLE_SERVICE);

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}\n`);
process.exit(failures === 0 ? 0 : 1);
