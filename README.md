# CYBERLINK

**Open-source, end-to-end authenticated remote desktop & PC control platform for Windows 10/11, Android, and Web.**

CyberLink delivers low-latency WebRTC screen streaming, system audio, precision trackpad & direct-touch input, S Pen support, customizable shortcuts, media controls, virtual & Bluetooth gamepad support, clipboard sync, authorized file transfer, and multi-monitor switching inside an Obsidian dark interface.

---

## Downloads (Latest Release)

Grab prebuilt binaries from **[GitHub Releases](https://github.com/MauryaKandula/CyberLink/releases/latest)**:

| Platform | Artifact | Notes |
| :--- | :--- | :--- |
| **Windows 10/11 (x64)** | `CyberLink-Host-Setup-1.1.0.exe` | NSIS installer — system tray host, WGC/DXGI capture, `SendInput`, UDP LAN discovery |
| **Android (APK)** | `CyberLink-1.1.0-release.apk` | Release APK (`minSdk 26`, `targetSdk 36`, `allowBackup=false`, Samsung DeX & S Pen ready) |
| **Android (Play Bundle)** | `CyberLink-1.1.0-release.aab` | Signed Android App Bundle |
| **Web / PWA** | `CyberLink-web-1.1.0.zip` | Static web bundle (also served automatically by the Windows Host) |
| **Checksums** | `SHA256SUMS.txt` | SHA-256 verification hashes for all release artifacts |

---

## Step-by-Step Quick Start

### 1. Install & Start CyberLink Host on Your Windows PC
1. Download and run **`CyberLink-Host-Setup-1.1.0.exe`**.
2. Launch **CyberLink Host** — it runs in your Windows system tray (`TCP 0.0.0.0:47800`, `UDP 47801` LAN discovery).
3. When Windows Firewall prompts, allow access on **Private networks** (or click **Add Private Firewall Rule** in **Host Dashboard → Settings**).
4. Open **Host Dashboard → Pair Device** to display your QR code and 16-character pairing code (`XXXX-XXXX-XXXX-XXXX`).

### 2. Connect from Your Phone or Browser
- **Android APK:** Install **`CyberLink-1.0.0-release.apk`**, open **Pair New PC**, and scan the Host QR code (or type your PC's IP + the 16-character code).
- **Mobile / Desktop Browser (PWA):** Make sure both devices are on the same Wi-Fi, then scan the Host QR code with your phone camera (opens `http://<PC-IP>:47800/#pair=...`).
- Click **Allow** on your Windows PC approval prompt within **60 seconds**.

### 3. Control Your PC
- **Trackpad Mode (default):** 1-finger move, tap = left-click, 2-finger tap = right-click, 3-finger tap = middle-click, tap-and-hold = drag, 2-finger swipe = scroll, pinch = zoom video.
- **Direct Touch & S Pen:** Switch mode in the bottom dock to tap directly on screen. S Pen supports hover cursor movement and barrel-button right-click.
- **Floating Dock:** Auto-hides after 3 seconds; **swipe up from the bottom edge** (or 3-finger long press) to open **Keyboard**, **Shortcuts**, **Media**, **Gamepad**, **Monitors**, **Quality Profile**, **Stats HUD**, or **Tools** (Clipboard / Files / Power).
- **Physical Keyboards & Controllers:** Bluetooth/DeX keyboards and USB/Bluetooth gamepads work automatically.

### 4. Optional Away-from-Home (Internet) Access
1. Deploy `server.ts` (or the included `Dockerfile` + `docker-compose.example.yml` with optional `coturn`) on a server with HTTPS/WSS.
2. Paste `wss://<your-server>/relay` into **Host Dashboard → Settings → Relay URL**. CyberLink automatically falls back to the E2E-authenticated relay when away from home Wi-Fi.

### 5. Emergency Disconnect & Device Management
- Press **`Ctrl+Alt+Shift+X`** on your PC, click **Disconnect** on the always-on-top session pill, or use **Tray → Disconnect all**.
- Revoke any paired device anytime in **Host Dashboard → Devices**.

---

## Features & Visual Profiles

- **Stream Profiles (`shared/protocol.ts`):** `AUTO` (dynamic 540p–1080p60 with hysteresis), `GHOST` (720p60 low-bandwidth), `BALANCED` (1080p60), `OVERDRIVE` (1440p120), `ULTRA` (4K60), `MOBILE DATA` (540p30).
- **Three Obsidian UI Profiles:** `STEALTH` (minimal professional), `OVERDRIVE` (cinematic command deck), and `GHOST` (zero blur/shadows/animations for maximum battery & Hz).
- **Capability Gating:** Every device has per-device permissions (`view`, `input`, `audio`, `clipboard`, `files`, `power`). Newly paired devices default to `['view', 'input', 'audio']`; unattended access, clipboard, files, and power actions (`lock`, `sleep`, `restart`, `shutdown`) are **explicitly opt-in**.

---

## Security Architecture

- **80-bit Ephemeral Pairing Secret:** Crockford base32 (`XXXX-XXXX-XXXX-XXXX`), single-use, 5-minute TTL, rotates automatically after 5 failed attempts.
- **Sealed Device Secrets:** 256-bit device secrets encrypted with XChaCha20-Poly1305 during pairing and protected at rest on Windows via Electron `safeStorage` (DPAPI).
- **Mutual HMAC Auth & Authenticated Signaling:** Every post-auth SDP/ICE message is wrapped in `SecureSignalChannel` with strictly increasing sequence numbers and direction-separated HMAC-SHA256 tags — protecting WebRTC DTLS fingerprints even over an untrusted relay.
- **Safe File Transfers:** Inbound `file` channel sanitizes filenames, blocks executable/script extensions (`BLOCKED_FILE_EXT`), enforces size caps (`512 MiB`), and writes to `Downloads\CyberLink` without executing.

See [SECURITY.md](SECURITY.md) and [docs/SECURITY.md](docs/SECURITY.md) for full details.

---

## Building from Source

### Prerequisites
- **Node.js `>= 22`**
- **JDK 21 + Android SDK** (only for Android APK/AAB builds)

### Web Client & Relay Server
```bash
npm install
npm run lint
npm test
npm run build
# Optional: run rendezvous relay + static web server
node server.ts
```

### Windows Host & NSIS Installer
```bash
cd host
npm install
npm test
npm run build
npm run dist   # outputs host/release/CyberLink Host Setup 1.0.0.exe
```

### Android APK / AAB
```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant release
```

---

## License

MIT — see [LICENSE](LICENSE).
