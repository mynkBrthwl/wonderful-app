/**
 * navigator.bluetooth polyfill for Capacitor on iOS.
 *
 * Safari / WKWebView does not expose the Web Bluetooth API, so the printer
 * transport is mapped onto the @capacitor-community/bluetooth-le plugin,
 * which talks to CoreBluetooth natively.
 *
 * Only the subset used by src/js/printer.js is implemented:
 *   requestDevice(), getDevices()
 *   device.gatt.connect() -> server.getPrimaryService() / getPrimaryServices()
 *   service.getCharacteristics() / service.getCharacteristic()
 *   characteristic.startNotifications() / addEventListener('characteristicvaluechanged')
 *   characteristic.writeValue / writeValueWithoutResponse / writeValueWithResponse
 *   device.addEventListener('gattserverdisconnected')
 *
 * The polyfill is installed only when running inside Capacitor, so the plain
 * web build keeps using the real Web Bluetooth API.
 */

/**
 * The app ships without a bundler, so WKWebView cannot resolve a bare module
 * specifier such as `@capacitor-community/bluetooth-le`. The native plugin is
 * reached through the Capacitor bridge instead, which is injected by the
 * native runtime before any app code runs.
 */
function nativePlugin() {
  const plugin = window.Capacitor?.Plugins?.BluetoothLe;
  if (!plugin) throw new Error('Bluetooth plugin is not available');
  return plugin;
}

/**
 * CoreBluetooth canonicalises every UUID that matches the Bluetooth base
 * pattern to its short form: `CBUUID(string: "0000ff03-0000-…").uuidString`
 * is "FF03".  The native layer emits notification events keyed on
 * `uuidString.lowercased()`, so the listener key must use the same short
 * form — a long-form key would never match and no notification (battery
 * reply, printer status) would ever reach printer.js on iOS.
 */
function shortUuid(uuid) {
  const hex = String(uuid).replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (hex.length === 32) {
    let m = hex.match(/^0000([0-9a-f]{4})00001000800000805f9b34fb$/);
    if (m) return m[1];
    m = hex.match(/^([0-9a-f]{8})00001000800000805f9b34fb$/);
    if (m) return m[1];
  }
  return hex;
}

/**
 * Minimal adapter over the native plugin. It mirrors the BleClient calls used
 * by this file, but talks to the registered plugin directly and subscribes to
 * the exact event keys the native layer emits.
 */
const BleBridge = {
  async initialize() {
    await nativePlugin().initialize();
  },
  async requestDevice(options) {
    return nativePlugin().requestDevice(options);
  },
  async connect({ deviceId }) {
    await nativePlugin().connect({ deviceId });
  },
  async getServices({ deviceId }) {
    return nativePlugin().getServices({ deviceId });
  },
  /**
   * Triggers CoreBluetooth's service discovery.
   *
   * This is REQUIRED on iOS: `peripheral.services` stays empty after
   * `connect()` until `discoverServices(nil)` has run.  Without it the
   * whole GATT tree comes back empty and the app finds no writable
   * characteristic at all — the printer appears to connect but never
   * prints.
   */
  async discoverServices({ deviceId, timeout = 10 }) {
    return nativePlugin().discoverServices({ deviceId, timeout });
  },
  async write(options) {
    await nativePlugin().write({ ...options, value: dataViewToHex(options.value) });
  },
  /**
   * GATT read (battery level 2A19 and similar).  The native layer answers
   * with a hex string; printer.js expects a DataView like Web Bluetooth's
   * readValue().
   */
  async read(options) {
    const result = await nativePlugin().read(options);
    return hexToDataView(result?.value ?? '');
  },
  async writeWithoutResponse(options) {
    await nativePlugin().writeWithoutResponse({ ...options, value: dataViewToHex(options.value) });
  },
  /**
   * Negotiated ATT MTU.  The native plugin reports the maximum *write*
   * value plus the 3-byte ATT header, so subtracting 3 gives the largest
   * payload a characteristic write can carry.  Without this the web layer
   * assumes 512 and either overruns a small MTU or crawls at 20 bytes.
   */
  async getMtu({ deviceId }) {
    const result = await nativePlugin().getMtu({ deviceId });
    return Number(result?.value) || 23;
  },
  async getConnectedDevices(options) {
    return nativePlugin().getConnectedDevices(options);
  },
  /**
   * Native notifications arrive on
   * `notification|<device>|<service>|<characteristic>` with `{ value }`.
   */
  async startNotifications({ deviceId, service, characteristic }, callback) {
    const plugin = nativePlugin();
    // The native emitter keys events on `uuidString.lowercased()`, which is
    // CoreBluetooth's SHORT canonical form for Bluetooth-base UUIDs — match
    // it exactly or the event never reaches the listener.
    const key = `notification|${deviceId}|${shortUuid(service)}|${shortUuid(characteristic)}`;
    const handle = await plugin.addListener(key, (event) => callback(event?.value));
    await plugin.startNotifications({ deviceId, service, characteristic });
    return handle;
  },
  async stopNotifications({ deviceId, service, characteristic }) {
    await nativePlugin().stopNotifications({ deviceId, service, characteristic });
  },
  /** Native disconnects arrive on `disconnected|<device>` with no payload. */
  async onDisconnect(deviceId, callback) {
    return nativePlugin().addListener(`disconnected|${deviceId}`, () => callback(deviceId));
  }
};

/** Loads the native BLE bridge (native builds only). */
async function loadBleClient() {
  return BleBridge;
}

/** UUIDs are compared case-insensitively and may arrive in short or long form. */
function sameUuid(a, b) {
  if (!a || !b) return false;
  const norm = (u) => String(u).replace(/[^0-9a-f]/gi, '').toLowerCase();
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // A 16-bit UUID (ff00) is the short form of 0000ff00-0000-1000-8000-00805f9b34fb.
  // The short value sits in the first 8 hex digits of the long form, so the
  // long form is matched by its prefix rather than its suffix.
  if (x.length === 4 && y.length === 32) return y.startsWith(`0000${x}`);
  if (y.length === 4 && x.length === 32) return x.startsWith(`0000${y}`);
  return false;
}

/**
 * The native plugin exchanges characteristic values as hex strings. Convert
 * both ways so printer.js can keep working with DataViews.
 */
function hexToDataView(hex) {
  const clean = String(hex).replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return new DataView(bytes.buffer);
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function dataViewToHex(value) {
  const view = toDataView(value);
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  // A 65 KB page is converted to hex on every chunk; a looked-up table is
  // several times faster than per-byte toString/padStart on the iOS WebView.
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += HEX[bytes[i]];
  return hex;
}

/**
 * The plugin accepts a DataView or a string as a write value. The printer
 * sends raw bytes, so they are handed over as a DataView.
 *
 * A DataView must only expose the requested range: the printer slices its
 * job with subarray(), and reading the whole backing buffer would send
 * bytes that belong to a different chunk.
 */
function toDataView(value) {
  if (value instanceof DataView) return value;
  if (value instanceof ArrayBuffer) return new DataView(value);
  if (ArrayBuffer.isView(value)) {
    return new DataView(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value === 'string') return hexToDataView(value);
  if (Array.isArray(value)) {
    const bytes = Uint8Array.from(value);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  throw new TypeError('Unsupported BLE value type');
}

/**
 * A characteristic exposed by the native plugin, shaped like the Web Bluetooth
 * BluetoothRemoteGATTCharacteristic that printer.js expects.
 */
class NativeCharacteristic {
  constructor(deviceId, serviceUuid, raw, maxValueLength = 0) {
    this.deviceId = deviceId;
    this.serviceUuid = serviceUuid;
    this.uuid = raw.uuid;
    const p = raw.properties || {};
    this.properties = {
      read: !!p.read,
      write: !!p.write,
      writeWithoutResponse: !!p.writeWithoutResponse,
      notify: !!p.notify,
      indicate: !!p.indicate,
      broadcast: !!p.broadcast
    };
    // The negotiated payload size, not a hard-coded 512.  A 23-byte MTU
    // (20-byte payload) is common on cheap printer firmware; writing 182
    // bytes to it fails, while always writing 20 bytes makes pages crawl.
    this.maxValueLength = Math.max(
      20,
      Number(maxValueLength) || Number(raw.maxValueLength) || 512
    );
    this._listeners = new Set();
    this._notifying = false;
  }

  async startNotifications() {
    if (this._notifying) return;
    const client = await loadBleClient();
    this._listenerHandle = await client.startNotifications(
      { deviceId: this.deviceId, service: this.serviceUuid, characteristic: this.uuid },
      (value) => {
        const view = toDataView(value);
        const event = { target: { value: view } };
        for (const cb of this._listeners) {
          try { cb(event); } catch (_) {}
        }
      }
    );
    this._notifying = true;
  }

  async stopNotifications() {
    if (!this._notifying) return;
    try {
      const client = await loadBleClient();
      await client.stopNotifications({
        deviceId: this.deviceId,
        service: this.serviceUuid,
        characteristic: this.uuid
      });
      if (this._listenerHandle?.remove) await this._listenerHandle.remove();
    } catch (_) {}
    this._listenerHandle = null;
    this._notifying = false;
  }

  addEventListener(type, callback) {
    if (type === 'characteristicvaluechanged') this._listeners.add(callback);
  }

  removeEventListener(type, callback) {
    if (type === 'characteristicvaluechanged') this._listeners.delete(callback);
  }

  /**
   * Web Bluetooth readValue().  Used for the standard Battery Service level
   * (180F/2A19); on the native bridge it maps to the plugin's read, which
   * resolves with a hex string that is converted back to bytes.
   */
  async readValue() {
    const client = await loadBleClient();
    return client.read({
      deviceId: this.deviceId,
      service: this.serviceUuid,
      characteristic: this.uuid
    });
  }

  async writeValueWithoutResponse(value) {
    const client = await loadBleClient();
    await client.writeWithoutResponse({
      deviceId: this.deviceId,
      service: this.serviceUuid,
      characteristic: this.uuid,
      value: toDataView(value)
    });
  }

  async writeValueWithResponse(value) {
    const client = await loadBleClient();
    await client.write({
      deviceId: this.deviceId,
      service: this.serviceUuid,
      characteristic: this.uuid,
      value: toDataView(value)
    });
  }

  async writeValue(value) {
    const client = await loadBleClient();
    await client.write({
      deviceId: this.deviceId,
      service: this.serviceUuid,
      characteristic: this.uuid,
      value: toDataView(value)
    });
  }
}

/** A GATT service exposing characteristics through the native plugin. */
class NativeService {
  constructor(deviceId, raw, maxValueLength = 0) {
    this.deviceId = deviceId;
    this.uuid = raw.uuid;
    this._raw = raw;
    this._maxValueLength = maxValueLength;
  }

  async getCharacteristics() {
    // The plugin returns the full GATT tree from getServices(); each service
    // already carries its characteristics.
    let list = this._raw.characteristics || [];
    // If the tree came back without characteristics (the service was
    // discovered but its characteristics were not yet), ask the native
    // layer to finish the discovery and read the tree again.
    if (!list.length) {
      try {
        const client = await loadBleClient();
        await client.discoverServices({ deviceId: this.deviceId });
        const result = await client.getServices({ deviceId: this.deviceId });
        const found = (result?.services || [])
          .find((s) => sameUuid(s.uuid, this.uuid));
        if (found) {
          this._raw = found;
          list = found.characteristics || [];
        }
      } catch (_) {}
    }
    return list.map((c) =>
      new NativeCharacteristic(this.deviceId, this.uuid, c, this._maxValueLength));
  }

  async getCharacteristic(uuid) {
    const list = await this.getCharacteristics();
    const found = list.find((c) => sameUuid(c.uuid, uuid));
    if (!found) throw new Error(`Characteristic ${uuid} not found`);
    return found;
  }
}

/** A connected peripheral, shaped like a Web Bluetooth BluetoothDevice. */
class NativeBluetoothDevice {
  constructor(deviceId, name) {
    this.id = deviceId;
    this.name = name || '';
    this._listeners = new Set();
    this._disconnectHandle = null;
    this.gatt = {
      connect: async () => {
        const client = await loadBleClient();
        if (!this._disconnectHandle) {
          this._disconnectHandle = await client.onDisconnect(this.id, () => this._notifyDisconnected());
        }
        await client.connect({ deviceId: this.id });
        return this._server();
      }
    };
  }

  async _server() {
    const client = await loadBleClient();
    // On iOS the GATT tree is only populated after an explicit service
    // discovery.  Without this step `getServices` can come back empty
    // and no writable characteristic is found, so the printer connects
    // but never receives a byte.
    try {
      await client.discoverServices({ deviceId: this.id });
    } catch (_) {}
    // Ask CoreBluetooth for the negotiated MTU so the writer can use the
    // full 182-byte payload instead of the old 20-byte crawl.
    let payload = 20;
    try {
      const mtu = await client.getMtu({ deviceId: this.id });
      if (mtu >= 23) payload = Math.min(512, mtu - 3);
    } catch (_) {}
    const result = await client.getServices({ deviceId: this.id });
    const services = result?.services || [];
    const serviceObjects = services.map((s) => new NativeService(this.id, s, payload));

    return {
      connected: true,
      device: this,
      getPrimaryService: async (uuid) => {
        const found = serviceObjects.find((s) => sameUuid(s.uuid, uuid));
        if (!found) throw new Error(`Service ${uuid} not found`);
        return found;
      },
      getPrimaryServices: async () => serviceObjects
    };
  }

  addEventListener(type, callback) {
    if (type === 'gattserverdisconnected') this._listeners.add(callback);
  }

  removeEventListener(type, callback) {
    if (type === 'gattserverdisconnected') this._listeners.delete(callback);
  }

  /** Lets the native disconnect event drive the Web Bluetooth-style callback. */
  _notifyDisconnected() {
    for (const cb of this._listeners) {
      try { cb({ type: 'gattserverdisconnected', target: this }); } catch (_) {}
    }
  }
}

/** Devices already known to the native layer, keyed by device id. */
const knownDevices = new Map();

const bluetoothPolyfill = {
  get availability() {
    return { value: true };
  },

  async requestDevice(options = {}) {
    const client = await loadBleClient();
    await client.initialize();

    // Web Bluetooth filters accept either service UUIDs or a name prefix.
    const filters = options.filters || [];
    const namePrefixes = [];
    for (const f of filters) {
      if (f.namePrefix) namePrefixes.push(f.namePrefix);
    }

    /*
     * The native scan is the critical part.
     *
     * CoreBluetooth's `scanForPeripherals(withServices:)` only reports
     * peripherals that *advertise* the given service.  The app asks for
     * the ff00 printer profile, so any printer that uses a different
     * service UUID — such as the Seznik Nexa Pocket — never shows up in
     * the chooser at all.  That is why "Scan for printers" came up empty.
     *
     * The scan is therefore run *without* a service filter, so every
     * nearby peripheral is offered, and the name/service matching is
     * done afterwards in JavaScript.  The native picker shows the
     * device list itself, so the user can pick the printer they see.
     */
    const request = {};
    // A single name prefix is honoured natively and keeps the list short.
    if (!options.acceptAllDevices && namePrefixes.length === 1) {
      request.namePrefix = namePrefixes[0];
    }
    // `displayMode: 'list'` shows the native device list rather than an
    // alert, which is what lets the user pick from several peripherals.
    request.displayMode = 'list';

    const device = await client.requestDevice(request);
    if (!device?.deviceId) throw new Error('No Bluetooth device selected');

    // If several name prefixes were wanted, the native chooser only
    // honours one, so the pick is validated here.  A device that does
    // not match any known family is still accepted: printers are rarely
    // named after the reference families.
    const name = device.name || '';
    if (namePrefixes.length && name &&
        !namePrefixes.some((p) => name.toUpperCase().startsWith(p.toUpperCase()))) {
      // Not one of the reference families — allow it, but make sure the
      // caller knows it is treated as a standard ESC/POS printer.
      device.isStandardPrinter = true;
    }

    const btDevice = new NativeBluetoothDevice(device.deviceId, device.name);
    knownDevices.set(device.deviceId, btDevice);
    return btDevice;
  },

  async getDevices() {
    const client = await loadBleClient();
    await client.initialize();
    const devices = [];
    // Ask for the ff00 profile first, then for peripherals with no
    // service filter.  iOS only reports peripherals that advertise the
    // requested services, so a printer on a different service UUID (such
    // as the Seznik Nexa Pocket) would be missed by the first query.
    // The second query has no service list and therefore returns every
    // peripheral the system already knows about.
    for (const services of [
      ['0000ff00-0000-1000-8000-00805f9b34fb'],
      []
    ]) {
      try {
        const result = await client.getConnectedDevices({ services });
        for (const d of result?.devices || []) {
          if (!devices.some((x) => x.deviceId === d.deviceId)) devices.push(d);
        }
      } catch (_) {}
    }
    return devices.map((d) => {
      if (!knownDevices.has(d.deviceId)) {
        knownDevices.set(d.deviceId, new NativeBluetoothDevice(d.deviceId, d.name));
      }
      return knownDevices.get(d.deviceId);
    });
  },

  async forgetDevice(deviceId) {
    knownDevices.delete(deviceId);
  }
};

/**
 * Installs the polyfill. Called by app.js when Capacitor is present.
 * `navigator.bluetooth` is a read-only getter on some engines, so the
 * property is redefined defensively.
 */
export function installBluetoothPolyfill() {
  if (!window.Capacitor) return false;
  try {
    Object.defineProperty(window.navigator, 'bluetooth', {
      configurable: true,
      enumerable: true,
      get: () => bluetoothPolyfill
    });
    return true;
  } catch (_) {
    try {
      window.navigator.bluetooth = bluetoothPolyfill;
      return true;
    } catch (__) {
      return false;
    }
  }
}

/** True when the running app is the native build. */
export function isNativeApp() {
  return !!window.Capacitor?.isNativePlatform?.();
}

export { bluetoothPolyfill };
