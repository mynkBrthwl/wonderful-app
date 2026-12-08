# LuckPrinter / Lujiang BLE protocol

This is the wire protocol used by the printer family behind the Luck Jingle
reference app. The iOS build does not have a separate protocol: it drives the
same **LuckPrinter SDK** (`com.luckprinter.sdk_new`, Lujiang firmware) over
CoreBluetooth, so the bytes on the GATT link are the same as the Android APK.

Sources used to establish the facts below:

- the vendor SDK classes (`BaseDevice` → `BaseNormalDevice` → `DP_L1S`) as
  recovered by the public JADX decompilation of the companion app;
- two independent open-source reimplementations that verified the sequence
  against hardware
  ([tronic-lidl-thermal-printer](https://github.com/EloiGattet/tronic-lidl-thermal-printer),
  [thermal-pocket-printer-basic](https://github.com/ChiaraCannolee/thermal-pocket-printer-basic));
- our own hardware notes for the Seznik Nexa Pocket (304 dpi, 576 dots).

No application source code is copied. Only the observable protocol is
implemented here.

> App Store IPAs are FairPlay-encrypted, so the iOS binary is not directly
> analysable without a decrypted dump or a runtime hook. That is not a
> blocker for printing: the GATT protocol below is shared by the iOS and
> Android SDKs. If an iOS-only timing quirk ever appears, a Bluetooth packet
> capture is enough to see it — the command bytes are identical.

## Link

| Item | Value |
|---|---|
| Service | `0000ff00-0000-1000-8000-00805f9b34fb` |
| Write characteristic | `0000ff02-…` |
| Notify characteristics | `0000ff01-…`, `0000ff03-…` |
| Write type | write-without-response is what the reference driver uses; ACKed writes are also accepted |
| Payload | 182 B with an ATT MTU of 185; the reference driver uses 128 B with a 6 ms gap |

The printer is a dual-mode Bluetooth device in some rebrands: a classic
BR/EDR identity and a `_BLE` identity. Connect to the LE/GATT one.

## Commands

All control commands are `10 FF <cmd> …` (DLE, `0xFF`, command).

| Bytes | Meaning |
|---|---|
| `10 FF F1 03` | enable printer / open job (Lujiang mode 3) |
| `12 × 00` | wake the print head |
| `10 FF 10 00 n` | density, `n` = 0 light, 1 normal, 2 dark |
| `1D 76 30 00 wL wH hL hH` | GS v 0 raster header |
| `1B 4A n` | feed `n` dots |
| `10 FF F1 45` | close job; reply `AA` or `OK` |
| `10 FF 40` | status; reply `01 <flags>` |
| `10 FF 50 F1` | battery; reply `02 <percent>` |
| `10 FF 20 F0` | model name |
| `10 FF 20 F1` | firmware version |
| `10 FF 12 hi lo` | auto-shutdown minutes |
| `10 FF 15 lo hi` | print width in pixels |
| `10 FF C0 n` | print speed |

Status flags (`01 <flags>`): bit 0 printing, bit 1 cover open, bit 2 no paper,
bit 3 low battery, bits 4–6 overheat, bit 5 charging.

## Print sequence

```
10 FF F1 03          enable printer / open job (mode 3)
12 × 00              wake the print head
10 FF 10 00 n        density (0..2)
1D 76 30 00 …        raster header + MSB-first 1-bpp data
1B 4A n              feed (SDK default 80; this app uses 200 at 304 dpi
                     so the last lines clear the roller)
10 FF F1 45          close job, wait for AA/OK
```

The enable command comes **before** density.  The SDK's `enablePrinter`
sets the job mode the later commands run in; sending density while the job
is still closed leaves some firmware with a stale head setting.

The reference implementation inserts short pauses between these groups:

| Boundary | Pause |
|---|---|
| after enable | 300 ms |
| after wake | 300 ms |
| after density | 200 ms |
| after raster | ~2 s (let the firmware drain) |
| after feed | 300 ms |
| after close | ~3 s / wait for `AA` |

This is not cosmetic. Sending the concatenated sequence as one continuous
BLE burst makes the firmware's session state machine reset under load; the
printer appears to switch itself off the moment Print is pressed.  The same
happens if the raster is pushed much faster than the reference driver
(~21 KB/s): the ATT acknowledgement only means the packet reached the BLE
stack, not that the print buffer drained, and a full 576-dot page at
~90 KB/s printed a few lines and then cut power.

## Raster

- 1 bit per pixel, 8 pixels per byte, **MSB first**.
- Heat = 1 (black), paper = 0.
- Width is in **bytes** (`wL`, `wH`), height in **pixels** (`hL`, `hH`).
- 576 dots = 72 bytes per row (304 dpi, 2-inch head).
- 384 dots = 48 bytes per row (203 dpi pocket head).
- Uncompressed `GS v 0` is accepted; the SDK's optional `1F 10` compressed
  format and native `libcompress.so` are not required.

## What went wrong in this app

| Symptom | Cause | Fix |
|---|---|---|
| 30–60 s per page on iPhone | every BLE write was capped at 20 B, so a page took ~3,000 round-trips | use the negotiated MTU (182 B ACKed) or the reference 128 B / 6 ms no-response pacing — **except** on this app's native iOS link, where the firmware's RX buffer reset on 182 B bursts; there a 40 B payload is used (double the safe 20 B), falling back to 20 B after a drop |
| printer powers off after a few lines | raster pushed at ~90 KB/s; ATT acks only prove the BLE stack received each packet, so the print buffer overran and the firmware reset | ACKed writes paced at the reference ~21 KB/s (182 B / 10 ms) |
| nothing prints, printer stays on | bare raster sent outside the vendor job, or the stop/feed raced the raster | vendor framing for LuckPrinter families; explicit raster → drain → feed → close order |
| unknown printers powered off on connect | `10 FF` commands sent by name guess to firmware that reads them as shutdown | `10 FF` controls only for known families; standard ESC/POS page otherwise; Settings override |
| battery never updated | a 2-byte `02 <pct>` battery reply was mistaken for a status/credit request | read the percentage from byte 1, never answer a reply |

## iOS specifics

- CoreBluetooth reports the negotiated MTU; `ble-capacitor.js` subtracts the
  3-byte ATT header and exposes it as `maxValueLength`.
- The native plugin resolves `writeWithoutResponse` immediately, so the
  app must pace the stream itself: 128 B / 6 ms on that path, or ~21 KB/s
  on the ACKed path.  The traffic is never answered with credit bytes.
- On the native iOS link this app writes the raster at a configurable
  payload (20 / 40 / 60 / 80 / 100 / 120 B, default 40 B).  Larger writes
  roughly double the page rate per step; 20 B is the firmware-safe fallback
  and a dropped link steps back to it.  A 182-byte ACKed burst overran the
  pocket printer's RX buffer and reset the firmware on the first print after
  power-on.
- The link must stay up until the raster has drained. The app keeps the
  connection open through the feed/close segments; it does not disconnect
  after queueing the page.
