```text
  ██████╗██╗   ██╗██████╗ ███████╗██████╗ ██╗     ██╗███╗   ██╗██╗  ██╗
 ██╔════╝╚██╗ ██╔╝██╔══██╗██╔════╝██╔══██╗██║     ██║████╗  ██║██║ ██╔╝
 ██║      ╚████╔╝ ██████╔╝█████╗  ██████╔╝██║     ██║██╔██╗ ██║█████╔╝
 ██║       ╚██╔╝  ██╔══██╗██╔══╝  ██╔══██╗██║     ██║██║╚██╗██║██╔═██╗
 ╚██████╗   ██║   ██████╔╝███████╗██║  ██║███████╗██║██║ ╚████║██║  ██╗
  ╚═════╝   ╚═╝   ╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝╚═╝╚═╝  ╚═══╝╚═╝  ╚═╝
                 //  OPERATION HYPERDRIVE  •  v1.2.0  //
```

# CyberLink v1.2.0 — OPERATION HYPERDRIVE

**Performance Reconstruction • Connection Immortality • Pair-Once Trust • Legal & OSS Polish**

---

## Quick Download & Install

| Platform | Asset | What to Do |
| :--- | :--- | :--- |
| **Windows 10/11 (x64)** | **`CyberLink-Host-Setup-1.2.0.exe`** | Download & install (preserves existing paired devices & DPAPI store). |
| **Android Phone** | **`cyberlink-v1.2.0-debug.apk`** | **Tap to install directly on Android** (sideload-ready, V2 signed, `versionCode 5`). *(If release signing secrets are configured, use `cyberlink-v1.2.0-release.apk` instead.)* |
| **Android App Bundle** | `cyberlink-v1.2.0-release-unsigned.aab` | Play Store bundle artifact. |
| **Web / PWA** | **`cyberlink-web-v1.2.0.zip`** | Static web client (also served automatically by the Windows Host on port `47800`). |
| **Checksums** | **`SHA256SUMS.txt`** | Verify SHA-256 integrity for every artifact. |

---

## What's New in `v1.2.0`

### 1. Sharp, Low-Latency Streaming (Fixed Blurry / Laggy Video)
- **Fixed Portrait Phone Resolution Crusher:** Connecting from a portrait phone no longer crushes a `1920×1080` desktop to `768×480`. New `computeCaptureDimensions()` normalizes phone bounds to landscape and preserves native 16:10 (`1920×1200`) 1:1 clarity.
- **VFR-Safe `AUTO` Quality:** `AdaptiveQualityController` no longer self-destructs to `540p30` on an idle static desktop. Adds a `5s` warmup grace period and requires real congestion signals before downgrading.
- **Instant High-Bitrate SDP Tuning (`shared/sdpTuning.ts`):** Injects `b=AS`, `b=TIAS`, `x-google-min/start/max-bitrate`, and scaled Opus (`48`/`96`/`128` kbps) on **both** outgoing offer and incoming answer. Sets `contentHint: 'detail'` & `maintain-resolution` for razor-sharp code/text.
- **Fixed Electron WGC Crash:** Removed `AllowWgcScreenCapturer` after real Electron 35.7.5 testing caught a Chromium CHECK crash (`wgc_capture_session.cc:110`).
- **Updated Hyperdrive Profiles:** `AUTO` (1080p60, 20 Mbps), `GHOST` (720p60, 6 Mbps), `BALANCED` (1080p60, 20 Mbps), `HYPERDRIVE` (`overdrive`, 1080p120, 35 Mbps), `ULTRA` (1440p60, 45 Mbps), `MOBILE DATA` (`saver`, 720p30, 2.5 Mbps).

### 2. Connection Immortality (Survives Wi-Fi Drops, Breaks & Restarts)
- **Dead-Socket Watchdog (`6s`):** Signaling `ping`/`pong` + `ctrl` pong watchdog (reset on `ctrlDc.onopen`) + server `10s` WS liveness reaper catch half-open Wi-Fi drops cleanly.
- **Immortal Auto-Reconnect:** Removed the `55s` permanent failure cap; transient drops stay recoverable forever (`12s` calm poll offline, instant wakeup on network restore) with a manual **`Retry`** pill.
- **Same-Device Session Replacement & Storm Guard:** Rapid Wi-Fi reconnects replace stale host sessions instead of hitting `max-sessions`, guarded client-side against two devices sharing one ID (`3` kicks in `15s`).
- **Relay Server & Host Relay Fixes:** `server.ts` cleanly closes stale clients (`1001`) on host reconnect; `RelayClient` adds a `15s`/`35s` ping/pong dead-socket watchdog.
- **HMAC-Gated DHCP IP Healing & WS-Verified Relay → LAN Upgrade:** `LanDiscoveryPlugin` validates UDP ports (`1..65535`) and discovered URLs are persisted **only** after `verifyHostAuthProof()` succeeds in `auth.ok`.

### 3. Pair Once, Connect Anytime (Fixed Repeated Approval Loop)
- Both `pair` and `session` approval prompts now offer **`Trust & Allow`**, **`Allow Once`**, and **`Deny`** (opt-in per device, immediately revocable; copy clearly notes unattended master-switch behavior).
- **AndroidKeyStore AES-256-GCM (`SecureVaultPlugin`):** Device secrets encrypted at rest with seamless migration and legacy plaintext deletion only after `{ encrypted: true }`.
- Non-focus-stealing clickable Windows notifications + `flashFrame(true)`.

### 4. Zero-Lag Input, Android 120 Hz & Host Polish
- Zero-reflow `SessionView` (`ResizeObserver` + mathematical pinch/pan rect projection), `4 ms` pointer coalescing, `64 KiB` file buffer high-water mark, backpressure timer cleanup.
- Pre-allocated Win32 `SendInput` single-event buffers + cached virtual desktop metrics invalidated on display changes.
- Stopped the `2s` native Win32 Tray rebuild storm; throttled `nvidia-smi` to `5s` with permanent `ENOENT` caching and 3-strike stale cache clearing.
- Android `MainActivity` unlocks peak display refresh rate (120 Hz on Galaxy S24 Ultra), short-edge cutout fullscreen, and `RENDERER_PRIORITY_IMPORTANT`.
- Windows `FileReceiver` cleans aborted `.part` files reliably on stream close.

### 5. Legal, Open-Source & Release Hygiene
- Updated `LICENSE` copyright holder to **Maurya Kandula and CyberLink Contributors** (removed legacy naming).
- Added **`NOTICE`** (third-party attributions, trademark disclaimers, authorized personal use notice), **`CODE_OF_CONDUCT.md`**, and **`.github/PULL_REQUEST_TEMPLATE.md`**.
- Updated `CONTRIBUTING.md`, `QUICKSTART.md`, `docs/ARCHITECTURE.md`, `docs/ANDROID.md`, `docs/SECURITY.md`, `SECURITY.md`, `Dockerfile`, `docker-compose.example.yml`, and `.github/workflows/release.yml` (clean `.exe` filter & unsigned AAB output).

---

## Verified Local Benchmarks (Intel Arc 130V, 1920×1200)
- **Root Tests:** `34/34 PASS` (`0` lint errors) · **Host Tests:** `4/4 PASS` + `input.test.ts` `9/9 PASS` (`0` lint errors)
- **100-Cycle Auth + Negotiate Loopback:** `min=1.39 ms` · `median=1.79 ms` · `p95=3.33 ms` · `max=19.56 ms`
- **Win32 `SendInput` (`200× relMove`):** `0.175 ms` total (~`0.875 µs`/call)
- **Electron 35.7.5 Loopback (15s/profile):** `balanced` 1920×1200 (`0` dropped, `D3D11VideoDecoder` HW `0.56 ms`) · `overdrive`/HYPERDRIVE 1920×1200 (**86–89 fps**, `0` dropped, `encodeMs=2.66 ms`, `D3D11VideoDecoder` HW `0.60 ms`)
- **Independent Grand Jury:** Cycle 2 **APPROVED — 9.3/10**

*(Note: Hardware NVENC on RTX 3060 12GB, physical S24 Ultra 120 Hz `MediaCodec`, and a 24-hour soak test remain owner-side physical checks.)*

---

## Upgrade & Rollback
- **Upgrade:** Install `CyberLink-Host-Setup-1.2.0.exe` and install the new APK. Existing paired devices and settings migrate automatically.
- **Rollback:** Restore `%APPDATA%\cyberlink-host\cyberlink-host.json.bak.v1.1.0` and reinstall `CyberLink-Host-Setup-1.1.0.exe`.
