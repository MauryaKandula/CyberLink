# CyberLink v1.2.0 — OPERATION HYPERDRIVE

**Performance Reconstruction • Connection Immortality • Pair-Once Trust**

---

## Major Fixes & Improvements

### 1. Sharp, Crisp, High-FPS Video (Fixed v1.1.0 Blurry/Laggy Stream)
- **Fixed Portrait Phone Resolution Crusher:** Connecting from a portrait phone previously sent `maxWidth ≈ 768`, crushing a 1920×1080 desktop down to `768×480`. New `computeCaptureDimensions()` normalizes phone bounds to landscape and preserves native 16:9 / 16:10 (`1920×1200`) resolution 1:1.
- **Fixed Static Desktop Self-Destruct (`AUTO` mode):** `AdaptiveQualityController` no longer downgrades on low VFR idle-desktop FPS. Added a 5-second warmup grace period and requires genuine congestion (packet loss, RTT spike, decode stall, jitter buffer buildup, or dropped frames) before stepping down.
- **Instant High-Bitrate WebRTC Ramp-Up (`shared/sdpTuning.ts`):** Injects `b=AS`, `b=TIAS`, `x-google-min-bitrate`, `x-google-start-bitrate`, `x-google-max-bitrate`, and low-latency Opus (`minptime=10;useinbandfec=1`) on **both** outgoing offer and incoming answer. Sets `scaleResolutionDownBy: 1`, `networkPriority: 'high'`, and `contentHint: 'detail'` for crisp IDE/browser text.
- **Fixed Electron WGC Crash:** Removed `AllowWgcScreenCapturer` after real Electron 35.7.5 runtime testing caught a fatal Chromium CHECK crash (`wgc_capture_session.cc:110`).
- **Updated Hyperdrive Profiles:** `AUTO` (up to 1080p60, 20 Mbps), `GHOST` (720p60, 6 Mbps), `BALANCED` (1080p60, 20 Mbps), `HYPERDRIVE` (`overdrive`, 1080p120, 35 Mbps), `ULTRA` (1440p60, 45 Mbps), `MOBILE DATA` (`saver`, 720p30, 2.5 Mbps).

### 2. Connection Immortality (Survives Wi-Fi Drops, Breaks & Restarts)
- **Dead-Socket Watchdog (<4.5s Detection):** Added application-level signaling `ping`/`pong` + `ctrl` pong watchdog + server-side 10s WS ping liveness reaper so half-open Wi-Fi drops never hang for 60 seconds.
- **Immortal Auto-Reconnect:** Removed the 55-second permanent death cap (`MAX_RECONNECT_ATTEMPTS = 10`). Transient drops now stay in recoverable `reconnecting` state (fast backoff → calm 12s poll) with permanent `online`/`offline`/`visibilitychange`/`appStateChange` listeners and a manual **`Retry`** pill.
- **Same-Device Session Replacement:** Rapid Wi-Fi reconnects now replace any stale session from the same authenticated `deviceId` instead of exhausting `MAX_CONCURRENT_SESSIONS`.
- **Automatic DHCP IP Healing:** Native Android `LanDiscoveryPlugin` broadcasts on UDP `47801` to automatically relocate your PC if its local IP changed.
- **Automatic Relay → Direct LAN Upgrade:** Returning from mobile data to home Wi-Fi probes Direct LAN and transparently upgrades off the relay.

### 3. Pair Once, Connect Anytime (Fixed Repeated Approval Loop)
- **Fixed Host Approval Modal Trap:** Previously, if a phone paired without checking unattended trust, every subsequent `session` approval hid the checkbox and ignored `grantUnattended`. Both `pair` and `session` prompts now offer **`Trust & Allow`**, **`Allow Once`**, and **`Deny`** (still opt-in, disabled by default, immediately revocable).
- **AndroidKeyStore Encrypted Vault (`SecureVaultPlugin`):** Device secrets are now encrypted at rest using hardware-backed `AES-256-GCM` with seamless one-way migration from `@capacitor/preferences` and automatic `deviceId` recovery.
- **Windows Approval Notifications & Foreground Focus:** Incoming requests trigger a native Windows notification and reliably bring the approval modal forward.

### 4. Zero-Lag Input & Native Android Optimizations
- **Zero-Reflow `pointermove`:** `SessionView` caches video & surface rects via `ResizeObserver` instead of calling `getBoundingClientRect()` on every pointer move.
- **250 Hz Coalescing:** Lowered pointer coalescing window to `4 ms` and tightened SCTP file buffer high-water mark (`64 KiB`) so bulk transfers never starve mouse/keyboard input.
- **Win32 `SendInput` Hot Path:** Reuses pre-allocated single-event buffers and caches `GetSystemMetrics` virtual desktop bounds (invalidated on `display-metrics-changed`).
- **Stopped 2s Tray Rebuild Storm & `nvidia-smi` Loop:** Stats ticks no longer rebuild the native Win32 Tray menu every 2 seconds; `telemetry.ts` caches `ENOENT` permanently on non-NVIDIA systems and rate-limits `nvidia-smi` to 5s.
- **Android 120 Hz & WebView Priority:** `MainActivity` unlocks peak refresh rate matching panel resolution (e.g. 120 Hz on Galaxy S24 Ultra), enables short-edge cutout fullscreen, and sets `RENDERER_PRIORITY_IMPORTANT`.

### 5. Additional Fixes
- Fixed HTTP `HEAD` support for static files served by CyberLink Host (e.g. sideload APK downloads).
- Added honest host encoder (`ENC`, HW/SW, `encodeMs`, `Limit`) alongside Android decoder (`DEC`) in the Stats HUD.
- Fixed stale `1.0.0` APK reference in `README.md`.

---

## Upgrade Notes
- **Preserves Paired Devices & Config:** Upgrading from `v1.1.0` keeps your Windows host identity, DPAPI-encrypted devices, settings, and Android saved hosts intact (`SecureVault` migrates automatically).
- **Security:** `DEFAULT_PERMISSIONS` remains least-privilege `['view', 'input', 'audio']`; unattended access remains opt-in per device.
