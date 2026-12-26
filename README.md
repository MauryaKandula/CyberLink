<div align="center">

```text
 ██████╗██╗   ██╗██████╗ ███████╗██████╗ ██╗     ██╗███╗   ██╗██╗  ██╗
██╔════╝╚██╗ ██╔╝██╔══██╗██╔════╝██╔══██╗██║     ██║████╗  ██║██║ ██╔╝
██║      ╚████╔╝ ██████╔╝█████╗  ██████╔╝██║     ██║██╔██╗ ██║█████╔╝ 
██║       ╚██╔╝  ██╔══██╗██╔══╝  ██╔══██╗██║     ██║██║╚██╗██║██╔═██╗ 
╚██████╗   ██║   ██████╔╝███████╗██║  ██║███████╗██║██║ ╚████║██║  ██╗
 ╚═════╝   ╚═╝   ╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝╚═╝╚═╝  ╚═══╝╚═╝  ╚═╝
                 //  OPERATION HYPERDRIVE  •  v1.2.0  //
```

**Your PC in your pocket. Zero lag. Zero internet required at home. Zero approval-prompt fatigue.**

Open-source, end-to-end authenticated remote desktop & PC control platform for **Windows 10/11**, **Android**, and **Web**.

[![Release](https://img.shields.io/badge/release-v1.2.0-00E5FF?style=for-the-badge)](https://github.com/MauryaKandula/CyberLink/releases/tag/v1.2.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/Windows%2010%2F11%20%7C%20Android%20%7C%20Web-0E1116?style=for-the-badge)](#downloads)
[![Security](https://img.shields.io/badge/HMAC--SHA256%20%2B%20DPAPI%20%2B%20Keystore-FFB020?style=for-the-badge)](SECURITY.md)

[Downloads](#downloads) · [Quick Start](#quick-start-60-seconds) · [Architecture](#architecture) · [Benchmarks](#measured-local-benchmarks) · [Security](#security--legal) · [Contributing](CONTRIBUTING.md)

</div>

---

## What Makes CyberLink Different?

Most remote-desktop tools force a trade-off between **latency**, **privacy**, and **walking back to your PC to click "Allow"**. CyberLink delivers all three without compromise:

| Capability | What You Get in `v1.2.0` (HYPERDRIVE) |
| :--- | :--- |
| **Pair Once, Tap Anytime** | One-time 80-bit QR pairing with explicit per-device **`Trust & Allow`**. Close the app, take a break, reopen later, tap your PC — fresh mutual HMAC auth, zero repeated prompts. |
| **Connection Immortality** | `6s` dead-socket heartbeat watchdog, immortal reconnect backoff (`12s` calm poll when offline, instant wakeup on network restore), HMAC-gated **DHCP IP healing** (`UDP 47801`), and WS-verified **Relay → Direct LAN** upgrade. |
| **Razor-Sharp Video Engine** | Portrait-phone resolution crusher fixed (preserves native `1920×1080` / `1920×1200`), `tuneVideoSdp()` (`b=AS`, `b=TIAS`, `x-google-*-bitrate`, scaled Opus) on **both** offer & answer, `contentHint: 'detail'` for crisp code/text, and **VFR-safe** `AUTO` quality. |
| **250 Hz Zero-Reflow Input** | Cached `ResizeObserver` coordinate mapping + mathematical pinch/pan rect projection, `4 ms` coalescing, `64 KiB` file buffer cap, pre-allocated Win32 `SendInput` buffers, and automatic `releaseAll()` on drop. |
| **Native Android 120 Hz** | Display mode refresh-rate unlock (Galaxy S24 Ultra ready), `RENDERER_PRIORITY_IMPORTANT`, **AndroidKeyStore AES-256-GCM** credential vault (`SecureVaultPlugin`), and background **UDP LAN discovery** (`LanDiscoveryPlugin`). |
| **Full Control Deck** | Precision trackpad, direct touch, S Pen hover & barrel button, Bluetooth/Samsung DeX mouse & keyboard, virtual & physical gamepad, multi-monitor switch, customizable shortcuts, media controls, clipboard sync, and safe file transfers. |

---

## Architecture

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │                        CYBERLINK v1.2.0                            │
  │                                                                     │
  │   [ Android / Web ]                               [ Windows Host ]  │
  │   React 19 + Cap 9      1. Direct LAN :47800      Electron 35 +     │
  │   • SecureVault    ◄─────────────────────────►    • Win32 SendInput │
  │   • LanDiscovery        + UDP Discover :47801     • DPAPI Store     │
  │   • 120Hz Unlock                                  • sdpTuning (H264)│
  │          │                                               │          │
  │          └─ ─ ─ ─ ─ ─  2. Optional Away Relay  ─ ─ ─ ─ ─ ┘          │
  │                       server.ts WSS + coturn TURN                   │
  │                  (E2E HMAC-sealed SDP & ICE envelopes)              │
  └─────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart LR
    A["Android / Web Client\n(React 19 + Capacitor 9)"] -- "1. Direct LAN WS :47800\n+ UDP Discovery :47801" --> H["Windows Host\n(Electron 35 + Win32 SendInput)"]
    A -. "2. Optional Away Fallback\n(WSS E2E-Authenticated Relay)" .-> R["server.ts / Docker\n(+ optional coturn TURN)"]
    R -. "HMAC-sealed SDP/ICE" .-> H
    A <== "3. DTLS-SRTP Video/Audio\n+ DTLS-SCTP input / ctrl / file" ==> H
```

Even if a third-party relay server is compromised, it **cannot impersonate a paired device or tamper with WebRTC DTLS fingerprints** — every post-auth envelope is verified with direction-separated HMAC-SHA256 and monotonic sequence numbers.

---

## Downloads

Get the official binaries from **[GitHub Releases (`v1.2.0`)](https://github.com/MauryaKandula/CyberLink/releases/tag/v1.2.0)**:

| Platform | File | Notes |
| :--- | :--- | :--- |
| **Windows 10/11 (x64)** | **`CyberLink-Host-Setup-1.2.0.exe`** | NSIS installer — system tray host, WebRTC capture, Win32 `SendInput`, UDP discovery |
| **Android (Ready to Install)** | **`cyberlink-v1.2.0-debug.apk`** | Installable APK (`minSdk 26`, `targetSdk 36`, 120 Hz, `SecureVault`, S Pen & DeX) |
| **Android (Signed Release)** | `cyberlink-v1.2.0-release.apk` / `.aab` | Published when repository signing secrets are configured (otherwise unsigned variants are attached) |
| **Web / PWA** | **`cyberlink-web-v1.2.0.zip`** | Static web bundle (also served directly by CyberLink Host at `http://<PC-IP>:47800`) |
| **Integrity Checksums** | **`SHA256SUMS.txt`** | SHA-256 hashes for verifying every downloaded binary |

---

## Stream Quality Profiles

| Profile | Target | Bitrate (Start / Max) | Audio | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **AUTO** | Dynamic up to 1080p60 | 8 / 20 Mbps | 128 kbps | Everyday Wi-Fi (VFR-safe hysteresis) |
| **GHOST** | 720p60 | 3.5 / 6 Mbps | 96 kbps | Lowest latency & battery |
| **BALANCED** | 1080p60 (native 16:10 up to 1920×1200) | 10 / 20 Mbps | 128 kbps | Crisp IDE & browser text on home Wi-Fi |
| **HYPERDRIVE** | 1080p120 | 18 / 35 Mbps | 128 kbps | High-refresh displays (e.g. Galaxy S24 Ultra) |
| **ULTRA** | 1440p60 | 22 / 45 Mbps | 128 kbps | Maximum detail on strong LAN |
| **MOBILE DATA** | 720p30 | 1.2 / 2.5 Mbps | 48 kbps | Cellular & variable connections |

---

## Quick Start (60 Seconds)

### 1. Install CyberLink Host on Windows
1. Download and run **`CyberLink-Host-Setup-1.2.0.exe`**.
2. CyberLink Host runs in your Windows system tray (`TCP 47800`, `UDP 47801`). Allow **Private networks** when Windows Firewall prompts (or click **Add Private Firewall Rule** in **Settings**).
3. Open **Pair Device** to show your QR code and 16-character pairing code.

### 2. Pair Your Phone Once
- **Android:** Install **`cyberlink-v1.2.0-debug.apk`** → tap **Pair PC** → scan the QR code (or type your PC IP + 16-char code).
- **Web / PWA:** Open `http://<PC-IP>:47800/#pair=...` on the same Wi-Fi.
- On your Windows PC, click **`Trust & Allow`** for persistent one-tap reconnects — or **`Allow Once`** for a single session.

### 3. Optional Outside-Home (Mobile Data) Access
1. Self-host `server.ts` (or deploy `Dockerfile` + `docker-compose.example.yml` with optional `coturn`) behind HTTPS/WSS.
2. Enable **Internet Access (Relay)** in **Host Dashboard → Settings** and paste `wss://<your-server>/relay`.
3. Tap the **Globe** button on your saved PC card and save the same relay URL. Full guide: [docs/MOBILE_DATA.md](docs/MOBILE_DATA.md).

### 4. Emergency Disconnect & Revocation
- Press **`Ctrl+Alt+Shift+X`** on your PC, tap **Disconnect** on the always-on-top session pill, or use **Tray → Disconnect All**.
- Revoke any paired device immediately in **Host Dashboard → Devices**.

---

## Measured Local Benchmarks

Measured honestly on local development hardware (**Intel Core Ultra 5 226V · Intel Arc 130V GPU · 1920×1200 @ 60 Hz panel**):

| Benchmark | Measured Result |
| :--- | :--- |
| **100-Cycle Auth + Negotiate Loopback** | `min=1.39 ms` · `median=1.79 ms` · `p95=3.33 ms` · `max=19.56 ms` |
| **Win32 `SendInput` Hot Path (`200× relMove`)** | `0.175 ms` total (~`0.875 µs`/call) |
| **Electron 35.7.5 Loopback — `balanced` (15s, 1920×1200)** | `47 fps` (VFR idle desktop), `0` dropped (`751`/`748`), `OpenH264` (`10.19 ms`), `D3D11VideoDecoder` HW (`0.56 ms`), `rtt=0 ms` |
| **Electron 35.7.5 Loopback — `overdrive`/HYPERDRIVE (15s, 1920×1200)** | **`86–89 fps`**, `0` dropped (`1087`/`1087`), `OpenH264` (`2.66 ms`), `D3D11VideoDecoder` HW (`0.60 ms`), `rtt=1 ms` |

> **Hardware Validation Note:** Local development ran on an Intel Arc 130V laptop (software `OpenH264` reported by Chromium `outbound-rtp`). Hardware **NVENC (RTX 3060 12GB)**, physical **Samsung Galaxy S24 Ultra 120 Hz `MediaCodec`** end-to-end latency, and a 24-hour physical soak test remain owner-side hardware checks — see [docs/hyperdrive/HYPERDRIVE_REPORT.md](docs/hyperdrive/HYPERDRIVE_REPORT.md).

---

## Security & Legal

- **Authorized Personal Access Only:** Strictly for devices you own or are authorized to administer. Never bypasses Windows lock screens, UAC, or secure desktops.
- **Cryptography & At-Rest Storage:** 80-bit ephemeral pairing codes, XChaCha20-Poly1305 sealed key exchange, mutual HMAC-SHA256 auth, Windows DPAPI (`safeStorage`), and **AndroidKeyStore AES-256-GCM** (`allowBackup="false"`).
- **Least-Privilege Defaults:** Newly paired devices receive `['view', 'input', 'audio']` only; clipboard, file transfers, power actions, and unattended access are explicitly opt-in.
- **Safe File Transfers:** Sanitizes filenames, blocks executable/script extensions (`BLOCKED_FILE_EXT`), enforces a `512 MiB` cap, and cleans aborted `.part` files cleanly on Windows.
- **Open-Source Governance & Trademarks:**
  - [LICENSE](LICENSE) (MIT — © 2026 Maurya Kandula and CyberLink Contributors)
  - [NOTICE](NOTICE) (Third-party attributions, trademark disclaimers & authorized-use notice)
  - [SECURITY.md](SECURITY.md) & [docs/SECURITY.md](docs/SECURITY.md)
  - [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) & [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Building from Source

```bash
# Web Client, Shared Protocol & Relay Server (Node >= 22)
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
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant debug
```

---

<div align="center">

Built by **[Maurya Kandula](https://github.com/MauryaKandula)** · Star the repo if CyberLink saves you a walk back to your desk!

</div>
