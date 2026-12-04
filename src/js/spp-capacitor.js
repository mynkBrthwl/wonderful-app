/* ═══════════════════════════════════════════════════════════
   Classic Bluetooth (SPP / RFCOMM) printing bridge — Android only.

   The BLE firmware of the Seznik/Nexa family is credit-paced at 20
   bytes, so a page takes ~30 s over LE.  Over classic Bluetooth the
   same printer takes 512-byte chunks at full speed — this is how the
   Android reference apps print "flawlessly".  iOS cannot open RFCOMM
   sockets, so everything here is gated on the Android native shell.

   The plugin (SppPrinterPlugin.java) exchanges bytes as hex strings
   and mirrors the events the BLE polyfill uses:
     sppData         ← printer → host bytes (status / battery)
     sppDisconnected ← socket dropped
   ═══════════════════════════════════════════════════════════ */

function plugin() {
  return window.Capacitor?.Plugins?.SppPrinter || null;
}

/** True only inside the Android native build with the plugin present. */
export function isSppAvailable() {
  try {
    return !!window.Capacitor?.isNativePlatform?.() &&
      window.Capacitor?.getPlatform?.() === 'android' && !!plugin();
  } catch (_) {
    return false;
  }
}

/** Bonded (already-paired) devices — printers are normally bonded once. */
export async function listBonded() {
  const p = plugin();
  if (!p) return [];
  try {
    const result = await p.listBonded();
    return result?.devices || [];
  } catch (_) {
    return [];
  }
}

/** Opens the RFCOMM socket; resolves when connected. */
export async function connect(address) {
  const p = plugin();
  if (!p) throw new Error('Classic Bluetooth is unavailable');
  await p.connect({ address });
}

/** Writes hex-encoded bytes to the socket. */
export async function writeHex(hex) {
  const p = plugin();
  if (!p) throw new Error('Classic Bluetooth is unavailable');
  await p.write({ value: hex });
}

export async function disconnect() {
  const p = plugin();
  if (!p) return;
  try { await p.disconnect(); } catch (_) {}
}

/** data → hex string (Uint8Array or DataView). */
export function toHex(value) {
  let bytes;
  if (value instanceof Uint8Array) bytes = value;
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  else if (value?.buffer) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  else return '';
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** hex → Uint8Array. */
export function fromHex(hex) {
  const clean = String(hex || '').replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Subscribes to printer → host traffic. Returns an unsubscribe fn. */
export function onData(callback) {
  const p = plugin();
  if (!p) return () => {};
  let handle = null;
  p.addListener('sppData', (event) => {
    try { callback(fromHex(event?.value)); } catch (_) {}
  }).then(h => { handle = h; }).catch(() => {});
  return () => { try { handle?.remove?.(); } catch (_) {} };
}

/** Subscribes to socket drops. Returns an unsubscribe fn. */
export function onDisconnect(callback) {
  const p = plugin();
  if (!p) return () => {};
  let handle = null;
  p.addListener('sppDisconnected', () => {
    try { callback(); } catch (_) {}
  }).then(h => { handle = h; }).catch(() => {});
  return () => { try { handle?.remove?.(); } catch (_) {} };
}
