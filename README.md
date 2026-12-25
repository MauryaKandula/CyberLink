<div align="center">

# CYBERLINK

**Open-source, end-to-end authenticated remote desktop & PC control for Windows 10/11, Android & Web.**

Pair once. Tap once. Control your Windows PC from anywhere in your home over Wi-Fi — **zero internet required** — or securely over mobile data with optional relay & TURN.

[![Version](https://img.shields.io/badge/release-v1.2.0-00E5FF?style=flat-square)](https://github.com/MauryaKandula/CyberLink/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20Android%20%7C%20Web-0E1116?style=flat-square)](#downloads)
[![Security](https://img.shields.io/badge/crypto-HMAC--SHA256%20%2B%20XChaCha20--Poly1305%20%2B%20DPAPI%20%2B%20Keystore-FFB020?style=flat-square)](SECURITY.md)

</div>

---

## Why CyberLink?

Most remote-desktop tools make you choose between **latency**, **privacy**, or **annoying approval prompts**. CyberLink combines:

- **Pair Once, Trust Per Device:** One-time 80-bit QR pairing with explicit **Trust & Allow** opt-in — close the app, take a break, come back later, tap your PC, and control it immediately with fresh mutual HMAC auth (no repeated approval prompts, no global bypass).
- **Connection Immortality:** Sub-5s half-open Wi-Fi drop detection via application-level `ping`/`pong` + watchdog, automatic ICE restart, immortal backoff reconnect (never permanently dies after 60 seconds offline!), automatic **DHCP IP healing** via native Android UDP discovery, and automatic **Relay → Direct LAN** upgrade when you walk back home.
- **Zero-Blurry-Video Engine (`OPERATION HYPERDRIVE`):** Fixes portrait-phone resolution crushing, tunes WebRTC SDP (`b=AS`, `b=TIAS`, `x-google-start-bitrate`, Opus `minptime=10`), uses `contentHint: 'detail'` for crisp IDE/desktop text, and runs **VFR-safe** adaptive quality so a still desktop never triggers false downgrades.
- **250 Hz Zero-Reflow Input:** Cached `ResizeObserver` coordinate mapping (zero DOM layout thrash in `pointermove`), 4 ms pointer coalescing, pre-allocated Win32 `SendInput` hot-path buffers, cached virtual desktop bounds, and automatic `releaseAll()` on drop.
- **Android Native Hyper-Optimization:** 120 Hz display mode unlock (Galaxy S24 Ultra ready), `RENDERER_PRIORITY_IMPORTANT` WebView priority, **AndroidKeyStore AES-256-GCM** credential vault (`SecureVaultPlugin`), and background-thread **UDP LAN discovery** (`LanDiscoveryPlugin`).
- **Built-in Control Deck:** Precision trackpad, direct touch, S Pen hover & barrel button, Bluetooth/Samsung DeX keyboard & mouse, virtual & physical gamepad, multi-monitor switching, customizable shortcut deck, media controls, clipboard sync, and safe inbound file transfer.

---

## Architecture

```mermaid
flowchart LR
    A["Android / Web Client\n(React + Capacitor 9)"] -- "1. Direct LAN WS :47800\n+ UDP Discovery :47801" --> H["Windows Host\n(Electron 35 + Win32 SendInput)"]
    A -. "2. Optional Away Fallback\n(WSS E2E-Authenticated Relay)" .-> R["server.ts / Docker\n(+ optional coturn TURN)"]
    R -. "HMAC-sealed SDP/ICE" .-> H
    A <== "3. DTLS-SRTP Video/Audio\n+ DTLS-SCTP input/ctrl/file" ==> H
```

Every post-auth SDP and ICE message is wrapped in a direction-separated HMAC-SHA256 envelope (`SecureSignalChannel`) derived from your per-device secret, so even a compromised relay **cannot impersonate a device or hijack DTLS fingerprints**.

---

## Downloads

Grab prebuilt binaries from **[GitHub Releases](https://github.com/MauryaKandula/CyberLink/releases/latest)**:

| Platform | Artifact | Notes |
| :--- | :--- | :--- |
| **Windows 10/11 (x64)** | `CyberLink-Host-Setup-1.2.0.exe` | NSIS installer — system tray host, WGC/DXGI capture, `SendInput`, UDP LAN discovery |
| **Android (APK)** | `CyberLink-1.2.0-release.apk` | Signed release APK (`minSdk 26`, `targetSdk 36`, 120 Hz, `SecureVault`, S Pen & DeX) |
| **Android (Debug APK)** | `CyberLink-1.2.0-debug.apk` | Local sideload build when testing unsigned forks |
| **Android (Play Bundle)** | `CyberLink-1.2.0-release.aab` | Signed Android App Bundle |
| **Web / PWA** | `CyberLink-web-1.2.0.zip` | Static web bundle (also served directly by CyberLink Host) |
| **Checksums** | `SHA256SUMS.txt` | SHA-256 verification hashes for every release artifact |

---

## Stream Quality Profiles

| Profile | Target | Bitrate (Start / Max) | Best For |
| :--- | :--- | :--- | :--- |
| **AUTO** | Dynamic up to 1080p60 | 8 / 20 Mbps | Everyday Wi-Fi (VFR-safe hysteresis) |
| **GHOST** | 720p60 | 3.5 / 6 Mbps | Minimum latency & battery |
| **BALANCED** | 1080p60 (native 16:10 up to 1920×1200) | 10 / 20 Mbps | Crisp IDE & desktop text on home Wi-Fi |
| **HYPERDRIVE** | 1080p120 | 18 / 35 Mbps | High-refresh displays (e.g. S24 Ultra) |
| **ULTRA** | 1440p60 | 22 / 45 Mbps | Maximum detail on strong LAN |
| **MOBILE DATA** | 720p30 | 1.2 / 2.5 Mbps | Cellular & variable connections |

---

## Quick Start (60 Seconds)

### 1. Start CyberLink Host on Windows
1. Install and launch **`CyberLink-Host-Setup-1.2.0.exe`** (lives in your Windows system tray on `TCP 47800` / `UDP 47801`).
2. Allow **Private networks** when Windows Firewall prompts (or click **Add Private Firewall Rule** in **Settings**).
3. Open **Pair Device** to view the QR code and 16-character one-time code.

### 2. Pair Your Phone Once
- **Android App:** Install the APK → **Pair PC** → scan the QR code (or enter your PC IP + 16-char code).
- **Web / PWA:** Open `http://<PC-IP>:47800/#pair=...` on the same Wi-Fi.
- On your Windows PC, click **`Trust & Allow`** to save persistent unattended access for *that specific device* — or **`Allow Once`** for a one-time session.

### 3. Optional Outside-Home (Mobile Data) Access
1. Self-host `server.ts` (or use `Dockerfile` + `docker-compose.example.yml` with optional `coturn`) behind HTTPS/WSS.
2. Enable **Internet Access (Relay)** in **Host Dashboard → Settings** and paste `wss://<your-server>/relay`.
3. Add the same URL via the **Globe** button on your saved PC card. See [docs/MOBILE_DATA.md](docs/MOBILE_DATA.md).

### 4. Emergency Disconnect & Revocation
- Press **`Ctrl+Alt+Shift+X`** on your PC, click **Disconnect** on the always-on-top session pill, or use **Tray → Disconnect All**.
- Revoke any paired device immediately in **Host Dashboard → Devices**.

---

## Verified Local Benchmarks (Intel Core Ultra 5 226V / Intel Arc 130V)

Measured honestly on local development hardware via automated test harnesses (`100-cycle loopback` + Electron 35.7.5 real desktop capture loopback):

- **100-cycle Auth + Negotiate Latency (Loopback):** `min=1.44 ms` · `median=2.10 ms` · `p95=4.97 ms` · `max=22.78 ms`
- **Win32 `SendInput` Hot Path (`200× relMove`):** `0.175 ms` total (~`0.875 µs`/call)
- **Desktop Capture (`balanced`, native 1920×1200):** `58 fps`, `0` dropped frames, `D3D11VideoDecoder` HW decode (`0.54 ms`), `jitterBufferMs=8.71 ms`
- **Desktop Capture (`overdrive`/HYPERDRIVE, native 1920×1200):** `74 fps` (on 60 Hz panel), `0` dropped frames, `encodeMs=2.41 ms`, `decodeMs=0.54 ms`

> **Hardware Validation Note:** Local development ran on an Intel Arc 130V laptop (software `OpenH264` reported by Chromium `outbound-rtp` stats). Hardware NVENC (RTX 3060 12GB) and physical Samsung Galaxy S24 Ultra 120 Hz `MediaCodec` end-to-end latency validation remain owner-verified physical checks — see [docs/hyperdrive/HYPERDRIVE_REPORT.md](docs/hyperdrive/HYPERDRIVE_REPORT.md).

---

## Security Highlights

- **80-bit Ephemeral Pairing Secret:** Single-use Crockford base32 (`XXXX-XXXX-XXXX-XXXX`), 5-min TTL, auto-rotates after 5 bad attempts.
- **At-Rest Encryption:** Windows DPAPI (`safeStorage`) on host; **AndroidKeyStore AES-256-GCM** (`SecureVault`) on Android (`allowBackup="false"`).
- **Least-Privilege Defaults:** `['view', 'input', 'audio']` only — clipboard, files, power actions, and unattended trust are explicitly opt-in per device.
- **Mutual Auth & Replay Protection:** Fresh challenge-response HMAC-SHA256 on every connection + monotonic sequence-checked sealed signaling.
- **Safe File Transfers:** Sanitizes names, blocks executable/script extensions (`BLOCKED_FILE_EXT`), enforces 512 MiB cap, never executes.
- **Respects OS Boundaries:** Never bypasses Windows lock screen, UAC, or secure desktop.

Full policy: [SECURITY.md](SECURITY.md) · Engineering report: [docs/hyperdrive/HYPERDRIVE_REPORT.md](docs/hyperdrive/HYPERDRIVE_REPORT.md)

---

## Building from Source

```bash
# Web Client & Relay (Node >= 22)
npm install
npm run lint
npm test
npm run build

# Windows Host & NSIS Installer
cd host
npm install
npm run lint
npm test
npx tsx --test src/main/input/input.test.ts
npm run build
npm run dist

# Android APK / AAB (Node >= 24 for Capacitor 9 CLI, JDK 21, Android SDK)
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant release
```

---

## License

MIT — see [LICENSE](LICENSE).
