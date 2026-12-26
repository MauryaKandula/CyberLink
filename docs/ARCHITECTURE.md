# CyberLink Architecture (`v1.2.0` — OPERATION HYPERDRIVE)

```
+----------------------------------+          +-----------------------------------+
|      Android / Web Client        |          |           Windows Host            |
|  React 19 + Vite + Capacitor 9   |          |  Electron 35 + Win32 SendInput    |
|----------------------------------|          |-----------------------------------|
| - SecureVaultPlugin (Keystore)   |   LAN    | - FileHostStore (Windows DPAPI)   |
| - LanDiscoveryPlugin (UDP 47801) | <------> | - LanDiscoveryResponder (47801)   |
| - 120 Hz Display Mode Unlock     |  :47800  | - SignalingCore (WS + HTTP/HEAD)  |
| - CyberLinkSession (Immortal SM) |          | - Capture Window (WebRTC Offerer) |
| - AdaptiveQualityController(VFR) |          | - sdpTuning (b=AS / x-google-*)   |
| - Zero-Reflow SessionView (250Hz)|          | - Pre-allocated Win32 SendInput   |
+----------------------------------+          +-----------------------------------+
                 :                                             :
                 :      Optional Away Fallback (WSS)           :
                 +------> server.ts Rendezvous Relay <---------+
                          (+ optional coturn TURN)
```

## 1. Transport & Signaling Layers
- **Primary (Home Wi-Fi, zero internet required):** Direct WebSocket signaling on `TCP 47800` (`/signal`) paired with UDP subnet discovery on `UDP 47801`.
- **Optional (Mobile Data / Away):** `server.ts` rendezvous relay (`/relay`) using TOFU `hostKey` registration and `15s`/`35s` liveness heartbeats. Every post-auth SDP and ICE frame is sealed by `SecureSignalChannel` (monotonic sequence + direction-separated HMAC-SHA256) so a compromised relay cannot impersonate a device or alter DTLS fingerprints.
- **Media & Data Channels (WebRTC DTLS-SRTP / DTLS-SCTP):**
  - Video: H.264 prioritized with `sdpTuning.ts` (`b=AS`, `b=TIAS`, `x-google-min/start/max-bitrate`) applied to **both** outgoing offer and incoming answer; `computeCaptureDimensions()` normalizes portrait phones to landscape and preserves native 16:10 (`1920×1200`).
  - Audio: Opus with `minptime=10;useinbandfec=1` and profile-scaled bitrate (`48`/`96`/`128` kbps).
  - `input` DC: unordered, `maxRetransmits: 0`, binary frames (`relMove`, `absMove`, `gamepad`).
  - `ctrl` DC: reliable ordered JSON (buttons, keys, text, wheel, media, shortcuts, clipboard, monitor/profile switching, `streamStats`, `ping`/`pong`).
  - `file` DC: reliable ordered binary chunks (`64 KiB` high-water mark so transfers cannot starve input).

## 2. Connection Immortality State Machine (`src/net/CyberLinkSession.ts`)
- States: `idle → connecting → authenticating → awaiting-approval → negotiating → streaming ↔ degraded → reconnecting → streaming` (`failed`/`ended` reserved strictly for permanent auth/policy errors or explicit user disconnect).
- `6s` heartbeat timeout watchdog (`ping`/`pong` on WS + `ctrl` DC, reset on `ctrlDc.onopen`).
- Immortal retry cadence (fast backoff → `12s` calm poll when offline; instant wakeup on `online`, `visibilitychange`, `connection.change`, and Capacitor `appStateChange`).
- Same-device reconnect replaces stale host sessions (preventing `max-sessions` exhaustion), guarded client-side by a `replaced-by-reconnect` storm limiter (3 kicks in 15s).
- DHCP IP healing via `LanDiscoveryPlugin` (persisted strictly **after** `verifyHostAuthProof()` succeeds in `auth.ok`).
- WS-verified Relay → Direct LAN upgrade when returning home.

## 3. Security Architecture
- **Pairing:** One-time 80-bit Crockford base32 code (`XXXX-XXXX-XXXX-XXXX`), 5-minute TTL, rotates after 5 failed attempts; QR codes carry secrets only in `#pair=...`.
- **Storage:** Windows DPAPI (`safeStorage`) on host; `AndroidKeyStore` AES-256-GCM (`SecureVaultPlugin`) on Android (`allowBackup="false"`). Legacy plaintext keys are deleted strictly after `{ encrypted: true }` migration.
- **Authorization:** Least-privilege defaults `['view', 'input', 'audio']`; unattended access is opt-in per device (`Trust & Allow` / `Allow Once` / `Deny`) and immediately revocable.
- **File Transfer:** Path sanitization, executable extension blocklist (`BLOCKED_FILE_EXT`), `512 MiB` cap, atomic `.part` writes cleaned on close/abort.
- **OS Boundaries:** Never bypasses Windows lock screens, UAC, or secure desktops. Emergency disconnect via `Ctrl+Alt+Shift+X`, overlay pill, or tray menu.
