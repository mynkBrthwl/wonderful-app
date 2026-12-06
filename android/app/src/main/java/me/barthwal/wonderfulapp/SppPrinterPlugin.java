package me.barthwal.wonderfulapp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.pm.PackageManager;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Classic Bluetooth (SPP / RFCOMM) printing for Android.
 *
 * The BLE firmware of the Seznik/Nexa family is credit-paced at 20 bytes,
 * which makes iOS pages take ~30 s.  Over classic Bluetooth the same
 * printers take 512-byte chunks at full speed — that is how the Android
 * reference apps (Luck Jingle et al) print "flawlessly".  iOS cannot open
 * an RFCOMM socket at all, so this plugin is Android-only.
 *
 * Protocol notes, from the hardware-verified reference implementation:
 *   - SPP UUID 00001101-0000-1000-8000-00805F9B34FB
 *   - 512-byte writes with an 8 ms gap
 *   - the page framing (density + wake + 10 FF F1 03 + GS v 0 raster +
 *     feed + 10 FF F1 45) is byte-identical to the BLE path and lives in
 *     src/js/printer.js — this plugin is just the transport.
 */
@CapacitorPlugin(name = "SppPrinter", permissions = {
    @Permission(
        alias = "bluetooth",
        strings = {
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.BLUETOOTH_SCAN
        }
    )
})
public class SppPrinterPlugin extends Plugin {

    private static final UUID SPP_UUID =
        UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");

    private BluetoothSocket socket;
    private OutputStream out;
    private InputStream in;
    private volatile boolean reading = false;
    private Thread readThread;

    private boolean hasBluetoothPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;  // legacy install-time BLUETOOTH permission
        }
        return getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
            == PackageManager.PERMISSION_GRANTED;
    }

    private BluetoothAdapter adapter() {
        return BluetoothAdapter.getDefaultAdapter();
    }

    @PluginMethod
    public void listBonded(PluginCall call) {
        if (!hasBluetoothPermission()) {
            requestAllPermissions(call, "permissionCallback");
            return;
        }
        BluetoothAdapter adapter = adapter();
        if (adapter == null) {
            call.reject("Bluetooth is not available on this device");
            return;
        }
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        JSArray list = new JSArray();
        if (bonded != null) {
            for (BluetoothDevice d : bonded) {
                try {
                    JSObject o = new JSObject();
                    o.put("name", d.getName() == null ? "" : d.getName());
                    o.put("address", d.getAddress());
                    // 2 = classic-only, 3 = dual mode; both can print over SPP.
                    o.put("type", d.getType());
                    list.put(o);
                } catch (SecurityException ignored) {
                }
            }
        }
        JSObject result = new JSObject();
        result.put("devices", list);
        call.resolve(result);
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        if (getPermissionStates().get("bluetooth") == PermissionState.GRANTED
                || hasBluetoothPermission()) {
            if ("listBonded".equals(call.getMethodName())) {
                listBonded(call);
            } else {
                openSocket(call);
            }
        } else {
            call.reject("Bluetooth permission denied");
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address", "");
        if (address.isEmpty()) {
            call.reject("No device address given");
            return;
        }
        if (!hasBluetoothPermission()) {
            requestAllPermissions(call, "permissionCallback");
            return;
        }
        openSocket(call);
    }

    @SuppressLint("MissingPermission")
    private void openSocket(PluginCall call) {
        String address = call.getString("address", "");
        BluetoothAdapter adapter = adapter();
        if (adapter == null) {
            call.reject("Bluetooth is not available on this device");
            return;
        }
        closeSocket();
        try {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            // The RFCOMM connect blocks for seconds; keep it off the bridge thread.
            final PluginCall pending = call;
            Thread t = new Thread(() -> {
                try {
                    BluetoothSocket s = device
                        .createRfcommSocketToServiceRecord(SPP_UUID);
                    adapter.cancelDiscovery();
                    s.connect();
                    socket = s;
                    out = s.getOutputStream();
                    in = s.getInputStream();
                    startReadThread();
                    pending.resolve();
                } catch (Exception e) {
                    closeSocket();
                    pending.reject("Could not connect: " + e.getMessage());
                }
            });
            t.start();
        } catch (Exception e) {
            call.reject("Could not connect: " + e.getMessage());
        }
    }

    private void startReadThread() {
        reading = true;
        readThread = new Thread(() -> {
            byte[] buf = new byte[512];
            while (reading) {
                try {
                    int n = in.read(buf);
                    if (n < 0) break;
                    StringBuilder hex = new StringBuilder(n * 2);
                    for (int i = 0; i < n; i++) {
                        hex.append(String.format("%02x", buf[i]));
                    }
                    JSObject data = new JSObject();
                    data.put("value", hex.toString());
                    notifyListeners("sppData", data);
                } catch (Exception e) {
                    if (reading) {
                        notifyListeners("sppDisconnected", new JSObject());
                    }
                    break;
                }
            }
        });
        readThread.start();
    }

    @PluginMethod
    public void write(PluginCall call) {
        String value = call.getString("value", "");
        OutputStream stream = out;
        if (stream == null) {
            call.reject("Printer not connected");
            return;
        }
        try {
            byte[] bytes = hexToBytes(value);
            stream.write(bytes);
            stream.flush();
            call.resolve();
        } catch (Exception e) {
            call.reject("Write failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeSocket();
        if (call != null) call.resolve();
    }

    private void closeSocket() {
        reading = false;
        try { if (socket != null) socket.close(); } catch (Exception ignored) {}
        socket = null;
        out = null;
        in = null;
    }

    private static byte[] hexToBytes(String hex) {
        String clean = hex.replaceAll("[^0-9a-fA-F]", "");
        int n = clean.length() >> 1;
        byte[] out = new byte[n];
        for (int i = 0; i < n; i++) {
            out[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }
}
