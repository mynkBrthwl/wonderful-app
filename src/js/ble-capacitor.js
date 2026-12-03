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

/** Expands a 16/32-bit UUID to the 128-bit form used in native event keys. */
function normalizeUuid(uuid) {
  const hex = String(uuid).replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (hex.length === 4) return `0000${hex}-0000-1000-8000-00805f9b34fb`;
  if (hex.length === 8) return `${hex}-0000-1000-8000-00805f9b34fb`;
  return String(uuid).toLowerCase();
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
  async write(options) {
    await nativePlugin().write({ ...options, value: dataViewToHex(options.value) });
  },
  async writeWithoutResponse(options) {
    await nativePlugin().writeWithoutResponse({ ...options, value: dataViewToHex(options.value) });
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
    const key = `notification|${deviceId}|${normalizeUuid(service)}|${normalizeUuid(characteristic)}`;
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

function dataViewToHex(value) {
  const view = toDataView(value);
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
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
  constructor(deviceId, serviceUuid, raw) {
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
  constructor(deviceId, raw) {
    this.deviceId = deviceId;
    this.uuid = raw.uuid;
    this._raw = raw;
  }

  async getCharacteristics() {
    // The plugin returns the full GATT tree from getServices(); each service
    // already carries its characteristics.
    const list = this._raw.characteristics || [];
    return list.map((c) => new NativeCharacteristic(this.deviceId, this.uuid, c));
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
    const result = await client.getServices({ deviceId: this.id });
    const services = result?.services || [];
    const serviceObjects = services.map((s) => new NativeService(this.id, s));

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
    // The native chooser filters by service list and a single name prefix,
    // so the widest set of names is requested and filtered in JS afterwards.
    const filters = options.filters || [];
    const services = [];
    const namePrefixes = [];
    for (const f of filters) {
      if (f.services) {
        for (const s of f.services) {
          if (s && !services.some((x) => sameUuid(x, s))) services.push(s);
        }
      }
      if (f.namePrefix) namePrefixes.push(f.namePrefix);
    }

    const request = {};
    if (services.length) request.services = services;
    // The native chooser honours a single name prefix. With several families
    // requested, filter by service instead and validate the pick below.
    if (!options.acceptAllDevices && namePrefixes.length === 1) {
      request.namePrefix = namePrefixes[0];
    }

    const device = await client.requestDevice(request);
    if (!device?.deviceId) throw new Error('No Bluetooth device selected');

    // If several name prefixes are wanted, the native chooser only honours one.
    // Accept the picked device when it matches any requested prefix.
    if (namePrefixes.length && device.name &&
        !namePrefixes.some((p) => device.name.startsWith(p))) {
      throw new Error(`"${device.name}" does not match this printer type`);
    }

    const btDevice = new NativeBluetoothDevice(device.deviceId, device.name);
    knownDevices.set(device.deviceId, btDevice);
    return btDevice;
  },

  async getDevices() {
    const client = await loadBleClient();
    await client.initialize();
    try {
      // iOS only returns peripherals that advertise a requested service, so
      // ask for the printer profile rather than an empty filter.
      const result = await client.getConnectedDevices({
        services: ['0000ff00-0000-1000-8000-00805f9b34fb']
      });
      const devices = result?.devices || [];
      return devices.map((d) => {
        if (!knownDevices.has(d.deviceId)) {
          knownDevices.set(d.deviceId, new NativeBluetoothDevice(d.deviceId, d.name));
        }
        return knownDevices.get(d.deviceId);
      });
    } catch (_) {
      return [];
    }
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
