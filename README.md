# CYBERLINK — Remote Deck & Wireless PC Controller

An open-source, mobile-first **Wireless Mouse, Keyboard, Live Screen Stream, Command Deck, Gamepad, Media Controller, and QR-to-PC Scanner** Progressive Web App (PWA) with an authorized pairing Node.js bridge, WebRTC signaling, and a hardened cross-platform Python desktop companion.

Built to run in modern desktop and mobile browsers, installable as a PWA, and ready to self-host or deploy via Docker / Node.js.

---

## Features

Seven controller modes inside one responsive, Project Obsidian interface:

1. **Trackpad** — Multi-touch glass trackpad with particle trail canvas, 1F/2F/3F tap clicks, Drag Hold lock, edge scroll bar (natural direction toggle), ballistic acceleration, sensitivity presets, and Air Mouse IMU gyroscope support.
2. **Keyboard** — Full QWERTY layout with `F1`–`F12`, sticky modifier keys (`CTRL`, `ALT`, `SHIFT`, `WIN`, `CAPS`), switchable Numpad & Navigation island, 1-touch shortcuts (`Ctrl+C`, `Ctrl+V`, `Ctrl+Z`, `Ctrl+A`, `Win+D`, `Alt+Tab`, `Task Mgr`, `Win+L`, `Snip`, `Alt+F4`), direct `utf8text` injection, and Web Speech dictation.
3. **Live RDP** — Remote display viewport with **Direct Touch** and **Trackpad Cursor** modes, `1.0x`/`1.5x`/`2.0x` zoom, collapsible keyboard drawer, live browser screen capture (`getDisplayMedia`) mirroring, and WebRTC P2P signaling (`RTCPeerConnection` with unreliable `input` and reliable `control` DataChannels).
4. **Media Deck** — Interactive rotary volume dial (`media volup`/`voldown`), playback transport controls, browser navigation matrix (`back`/`forward`/`refresh`/`home`/`newtab`/`closetab`), and quick app launchers.
5. **Gamepad** — Virtual controller (`L1`/`L2`/`R1`/`R2`, 8-way D-Pad, `A`/`B`/`X`/`Y` diamond, gyroscope steering) plus physical USB/Bluetooth controller polling via the browser `navigator.getGamepads()` API.
6. **Power & QR** — Safety-interlocked power controls (`sleep`/`reboot`/`shutdown`/`hibernate`/`logoff`/`altf4`) and optical camera QR/barcode scanning (`BarcodeDetector` with graceful fallback) sending decoded text via `utf8text`.
7. **Deck & Sync** — Customizable Stream Deck-style macro grid (persisted locally), authorized Clipboard Sync, bounded File Transfer (max 2 MB, in-memory relay), and real measured host/link telemetry (`/api/system/telemetry`, WS RTT, and WebRTC `getStats()`).

### Visual Modes (Project Obsidian)
- **STEALTH** — Minimal matte obsidian dark surface with crisp contrast.
- **OVERDRIVE** — Enhanced neon accents and tactical glow.
- **GHOST** — Zero blur/shadows/grid effects for maximum battery life and 60/120 FPS performance.

---

## Security & Pairing Model

CyberLink replaces unauthenticated remote input with an explicit pairing flow on the bridge:

- **Single-use ephemeral 6-digit pairing codes** (`POST /api/pairing/code` → `POST /api/pairing/approve`).
- **Scoped permissions** per paired device (e.g. pointer, keyboard, screen, clipboard, file, power) with explicit owner consent required for extended unattended access.
- **Opaque session tokens** stored in browser memory only (never in `localStorage`) and hashed with SHA-256 on the server using constant-time comparison (`crypto.timingSafeEqual`).
- **Session management**: List active paired devices (`GET /api/pairing/devices`) and revoke individual or all sessions (`POST /api/pairing/revoke`).
- **Rate limiting** on pairing/API routes, strict IPv4/port/room/filename validation, and bounded 2 MB file transfer limits.
- **Public demo safety**: Deploy with `ALLOW_LAN_BRIDGE=false` so the public web server never forwards UDP/TCP packets to private LAN targets.

> See [SECURITY.md](SECURITY.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full details.

---

## 4-Channel Protocol Map

| Port | Transport | Purpose | Example Payload |
| :--- | :--- | :--- | :--- |
| `2008` | UDP | Auto-Discovery | `mouse server search` → `BC  2<hostname>` |
| `1980` | UDP | Low-Latency Pointer | `m <dx> <dy>\n` / `mos m <dx> <dy>\n` |
| `1978` | TCP | Control & Keystrokes | `mos  1c\n`, `mos  5R r d\n`, `mos  3w 1\n`, `key [R] RTN d\n`, `utf8text <text>\n`, `media play\n`, `system sleep\n` |
| `1979` | HTTP/WS | Screen Info & Fallback | `/api/screen/info`, `/api/monitors`, `/api/screen/stream` (optional), `/api/touch/action` |

---

## Quick Start

### Requirements
- **Node.js `>= 22`** (native TypeScript execution for `server.ts`)
- **Python `3.9+`** (optional, only needed to control a real desktop PC via `companion/wifi_mouse_server.py`)

### 1. Run the Web App & Bridge Locally

```bash
git clone https://github.com/MauryaKandula/CyberLink.git
cd CyberLink

cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3000` on your PC or `http://<YOUR_LAN_IP>:3000` from your phone on the same Wi-Fi network.

### 2. Run the PC Companion Receiver (Optional — Real PC Control)

On Windows (PowerShell):

```powershell
.\companion\install_windows.ps1
```

Or manually on Windows/macOS/Linux:

```bash
pip install -r companion/requirements.txt
python companion/wifi_mouse_server.py --tcp-port 1978 --require-token --pairing-token <YOUR_TOKEN>
```

Optional flags:
- `--enable-screen`: Enables optional MJPEG screen fallback on HTTP port `1979`.
- `--monitor <index>`: Selects the capture monitor reported by `/api/monitors`.
- `--allow-power`: Explicitly enables OS power commands (`shutdown`, `reboot`, `sleep`, `hibernate`, `logoff`) on trusted private networks only (disabled by default).

---

## Environment Variables

See `.env.example` for all supported variables:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP and WebSocket listening port. |
| `APP_URL` | `http://localhost:3000` | Public URL reported by `/api/health`. |
| `ALLOW_LAN_BRIDGE` | `false` | Fail-closed by default for public deployments. Set to `true` only on a trusted private LAN. |
| `REQUIRE_PAIRING_AUTH` | `true` | Requires valid scoped pairing tokens on WS LAN dispatch, cursor forwarding, clipboard, screen, and file messages. |
| `CORS_ORIGIN` | *(empty)* | Optional comma-separated allowlist. Empty uses secure same-origin defaults (wildcards ignored). |
| `ICE_SERVERS` | *(empty)* | Optional JSON array of `RTCIceServer` objects. Defaults to Google public STUN servers when unset. |
| `TURN_URLS` | *(empty)* | Optional comma-separated `turn:`/`turns:` URLs for production relay traversal. |
| `TURN_SHARED_SECRET` | *(empty)* | Preferred HMAC-SHA1 secret for ephemeral time-limited coturn credentials (`TURN_TTL_SECONDS`, default `3600`). |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | *(empty)* | Optional static TURN credentials (used only if `TURN_SHARED_SECRET` is unset). |

---

## Deployment

### Production Node.js

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

### Docker (Cloud Run / Railway / Fly.io / Self-Host)

```bash
docker build -t cyberlink-remote-deck .
docker run -p 3000:3000 -e ALLOW_LAN_BRIDGE=false cyberlink-remote-deck
```

Set `ALLOW_LAN_BRIDGE=true` only when running inside your trusted private LAN.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start development server (Express + WebSocket + Vite middleware). |
| `npm run build` | Build production frontend bundle and PWA assets into `dist/`. |
| `npm start` | Start production server (`node server.ts`). |
| `npm run lint` | Type-check TypeScript (`tsc --noEmit`). |
| `npm test` | Run unit tests (`mouseEngine.test.ts` and `astra.test.ts`). |

---

## Project Structure

```text
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug & feature request templates
│   └── workflows/ci.yml        # GitHub Actions CI (lint, test, build, python check)
├── android/
│   └── README.md               # Native Android architecture notes (no prebuilt APK)
├── companion/
│   ├── install_windows.ps1     # Windows companion installer script
│   ├── requirements.txt        # Companion Python dependencies
│   └── wifi_mouse_server.py    # Hardened 4-port desktop receiver & telemetry endpoint
├── docs/
│   └── ARCHITECTURE.md         # Networking, WebRTC, pairing, and security architecture
├── public/                     # PWA icons and vector brand mark
├── src/
│   ├── components/             # 7 mode views, preview viewport, pairing/install modal
│   ├── utils/                  # Protocol encoders, Astra engine, WebRTC client, tests, audio, PWA hook
│   ├── App.tsx                 # Main CyberLink shell, pairing & WS/WebRTC controller
│   ├── index.css               # Tailwind v4 + Project Obsidian visual modes
│   └── main.tsx                # React entry point
├── Dockerfile                  # Production Node 22 container image
├── PROGRESS.md                 # Persistent engineering checkpoint log
├── server.ts                   # Express + WS bridge, pairing auth, telemetry & signaling relay
└── vite.config.ts              # Vite + PWA service worker configuration
```

---

## Known Limitations & External Setup

- **No prebuilt native APK** is shipped in this repository; see `android/README.md` for native Android Gradle wrapper architecture notes, or install the web app directly as a PWA.
- **Hardware-accelerated DXGI/NVENC screen capture** requires running a native Windows encoder on host RTX/GPU hardware; the Python companion provides an optional MJPEG fallback.
- **Cross-network WebRTC TURN relay** requires configuring your own coturn/TURN server via `ICE_SERVERS`.
- Do **not** expose ports `1978`, `1979`, `1980`, or `2008` directly to the public internet.

---

## License

Released under the [MIT License](LICENSE). This project is an independent open-source interoperability client and is not affiliated with or endorsed by Necta or CD Projekt Red.
