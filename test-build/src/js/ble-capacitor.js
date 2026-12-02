/**
 * navigator.bluetooth polyfill for Capacitor using @capacitor-community/bluetooth-le
 * Load this only when window.Capacitor exists
 */

import { BleClient } from '@capacitor-community/bluetooth-le';

const connectedDevices = new Map();

class BluetoothDevice {
  constructor(deviceId, name) {
    this.id = deviceId;
    this.name = name;
    this.gatt = {
      connect: async () => {
        await BleClient.connect({ deviceId });
        return { getPrimaryService: this._getPrimaryService.bind(this) };
      }
    };
    this.addEventListener = (event, callback) => {
      if (event === 'gattserverdisconnected') {
        BleClient.addListener('disconnected', (data) => {
          if (data.deviceId === deviceId) callback();
        });
      }
    };
  }

  async _getPrimaryService(uuid) {
    const services = await BleClient.getServices(this.id);
    const service = services.find(s => s.uuid.toLowerCase() === uuid.toLowerCase());
    if (!service) throw new Error(`Service ${uuid} not found`);
    
    return {
      getCharacteristic: async (charUuid) => {
        const characteristics = await BleClient.getCharacteristics(this.id, service.uuid);
        const characteristic = characteristics.find(c => c.uuid.toLowerCase() === charUuid.toLowerCase());
        if (!characteristic) throw new Error(`Characteristic ${charUuid} not found`);
        
        return {
          startNotifications: async () => {
            await BleClient.startNotifications(this.id, service.uuid, characteristic.uuid, 
              (value) => {
                const event = new CustomEvent('characteristicvaluechanged', { 
                  detail: { target: { value: new DataView(value.buffer) } } 
                });
                characteristic._notifyCallback?.(event);
              }
            );
          },
          addEventListener: (event, callback) => {
            if (event === 'characteristicvaluechanged') {
              characteristic._notifyCallback = callback;
            }
          },
          writeValueWithoutResponse: async (value) => {
            await BleClient.write(this.id, service.uuid, characteristic.uuid, 
              new Uint8Array(value), { writeType: 'withoutResponse' });
          },
          writeValueWithResponse: async (value) => {
            await BleClient.write(this.id, service.uuid, characteristic.uuid, 
              new Uint8Array(value), { writeType: 'withResponse' });
          },
          writeValue: async (value) => {
            await BleClient.write(this.id, service.uuid, characteristic.uuid, 
              new Uint8Array(value));
          },
          properties: {
            writeWithoutResponse: characteristic.properties?.writeWithoutResponse,
            write: characteristic.properties?.write
          }
        };
      }
    };
  }
}

const bluetoothPolyfill = {
  requestDevice: async (options) => {
    await BleClient.initialize();
    
    const request = {
      services: options.filters?.map(f => f.services).flat() || [],
      name: options.filters?.find(f => f.namePrefix)?.namePrefix
    };
    
    const device = await BleClient.requestDevice(request);
    const bluetoothDevice = new BluetoothDevice(device.deviceId, device.name);
    connectedDevices.set(device.deviceId, bluetoothDevice);
    return bluetoothDevice;
  },
  
  getDevices: async () => {
    await BleClient.initialize();
    const devices = await BleClient.getConnectedDevices();
    return devices.map(d => new BluetoothDevice(d.deviceId, d.name));
  }
};

// Install the polyfill if Capacitor is detected
if (window.Capacitor) {
  window.navigator.bluetooth = bluetoothPolyfill;
}