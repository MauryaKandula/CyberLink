# CYBERDECK 2077 — Wireless Mouse & Remote Deck

An open-source, cyberpunk-themed **Wi-Fi Mouse, Keyboard, Gamepad, Media Deck, QR-to-PC Scanner, and Remote Screen Controller** Progressive Web App (PWA) with a Node.js WebSocket bridge and a standalone Python desktop receiver.

Built to run in any modern desktop or mobile browser, installable directly to Android/iOS home screens, and ready to self-host or deploy via Docker / Cloud Run / Node.js.

---

## Features

Six dedicated controller modes in one responsive interface:

1. **01. Trackpad** — Multi-touch glass trackpad with particle trail canvas, 1F/2F/3F tap click actions, Drag Hold lock, edge scroll bar (with natural direction toggle), ballistic acceleration, sensitivity presets, and Air Mouse IMU gyroscope support.
2. **02. Keyboard** — Full QWERTY layout with `F1`–`F12`, persistent modifier keys (`CTRL`, `ALT`, `SHIFT`, `WIN`, `CAPS`), switchable Numpad & Navigation island, 1-touch shortcuts (`Ctrl+C`, `Ctrl+V`, `Ctrl+Z`, `Ctrl+A`, `Win+D`, `Alt+Tab`, `Task Mgr`, `Win+L`, `Snip`, `Alt+F4`), direct `utf8text` injection, and Web Speech dictation.
3. **03. Live RDP** — Remote workstation viewport (`1920×1080`) with **Direct Touch** and **Trackpad Cursor** modes, `1.0x`/`1.5x`/`2.0x` zoom, collapsible keyboard drawer, and live browser screen capture (`getDisplayMedia`) mirroring.
4. **04. Media Deck** — Interactive rotary volume dial (`media volup`/`voldown`), playback transport controls, browser navigation matrix (`back`/`forward`/`refresh`/`home`/`newtab`/`closetab`), and quick app launchers.
5. **05. Gamepad** — Landscape controller with shoulder bumpers/triggers (`L1`/`L2`/`R1`/`R2`), 8-way D-Pad, neon `A`/`B`/`X`/`Y` action diamond, and gyroscope steering.
6. **06. Power & QR** — Safety-interlocked power controls (`sleep`/`reboot`/`shutdown`/`hibernate`/`logoff`/`altf4`) and an optical camera QR/barcode scanner (`BarcodeDetector` with graceful fallback) that sends decoded text to the PC via `utf8text`.

Extras:
- Zero-asset procedural **Web Audio** synth feedback + haptic vibration toggle.
- Live **Wire Protocol Inspector** showing outgoing/incoming frames across all 4 channels.
- Installable **PWA / Android WebAPK** manifest + downloadable **Flutter `main.dart`** starter snippet.
- Standalone cross-platform **Python desktop receiver** (`companion/wifi_mouse_server.py`).

---

## 4-Channel Protocol Map

| Port | Transport | Purpose | Example Payload |
| :--- | :--- | :--- | :--- |
| `2008` | UDP | Auto-Discovery | `mouse server search` → `BC  2<hostname>` |
| `1980` | UDP | Low-Latency Pointer | `m <dx> <dy>\n` / `mos m <dx> <dy>\n` |
| `1978` | TCP | Control & Keystrokes | `mos  1c\n`, `mos  5R r d\n`, `mos  3w 1\n`, `key [R] RTN d\n`, `utf8text <text>\n`, `media play\n`, `system sleep\n` |
| `1979` | HTTP/WS | Screen Info & Touch | `/api/screen/info`, `/api/screen/stream` (companion), `/api/touch/action` |

---

## Quick Start

### Requirements
- **Node.js `>= 22`** (native TypeScript execution for `server.ts`)
- **Python `3.9+`** (optional, only needed to control a real desktop PC via `companion/wifi_mouse_server.py`)

### 1. Run the Web App & Bridge Locally

```bash
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>

cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3000` on your PC or `http://<YOUR_LAN_IP>:3000` from your phone on the same Wi-Fi network.

### 2. Run the PC Companion Receiver (Optional — Real PC Control)

```bash
pip install pyautogui
python companion/wifi_mouse_server.py --tcp-port 1978
```

To enable live MJPEG screen streaming on HTTP port `1979` (optional):

```bash
pip install pyautogui mss pillow
python companion/wifi_mouse_server.py --enable-screen
```

Remote OS power commands (`shutdown`, `reboot`, `sleep`, `hibernate`, `logoff`) are **disabled by default** in the companion server for safety. Pass `--allow-power` explicitly only on a trusted private home network.

---

## Environment Variables

See `.env.example` for all supported variables:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP and WebSocket listening port. |
| `APP_URL` | `http://localhost:3000` | Public URL reported by `/api/health`. |
| `ALLOW_LAN_BRIDGE` | `true` | Enables forwarding validated UDP/TCP packets to LAN IPv4 targets. Set to `false` on public internet deployments. |
| `CORS_ORIGIN` | *(empty)* | Optional comma-separated list of allowed cross-origin browser URLs. |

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
docker build -t cyberdeck-wifi-mouse .
docker run -p 3000:3000 -e ALLOW_LAN_BRIDGE=false cyberdeck-wifi-mouse
```

Set `ALLOW_LAN_BRIDGE=true` only when running inside your trusted private LAN where the server needs to reach desktop receivers directly.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start development server (Express + WebSocket + Vite middleware). |
| `npm run build` | Build production frontend bundle and PWA assets into `dist/`. |
| `npm start` | Start production server (`node server.ts`). |
| `npm run lint` | Type-check TypeScript (`tsc --noEmit`). |
| `npm test` | Run unit tests (`tsx --test src/utils/mouseEngine.test.ts`). |

---

## Project Structure

```text
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug & feature request templates
│   └── workflows/ci.yml        # GitHub Actions CI (lint, test, build, python check)
├── companion/
│   └── wifi_mouse_server.py    # Standalone 4-port Python desktop receiver
├── public/                     # PWA icons and vector brand mark
├── src/
│   ├── components/             # 6 mode views, host viewport, install/setup modal
│   ├── utils/                  # Protocol encoders, cursor/keyboard engine, tests, audio, PWA hook
│   ├── App.tsx                 # Main Cyberdeck shell & WebSocket client
│   ├── index.css               # Tailwind v4 styles & CRT grid effects
│   └── main.tsx                # React entry point
├── Dockerfile                  # Production Node 22 container image
├── server.ts                   # Express + WebSocket + validated UDP/TCP bridge
└── vite.config.ts              # Vite + PWA service worker configuration
```

---

## Security Notes

- Designed for **trusted local Wi-Fi networks** only — the legacy WiFi Mouse UDP/TCP protocol has no built-in encryption or authentication.
- Do **not** expose ports `1978`, `1979`, `1980`, or `2008` directly to the public internet.
- For public web demos, deploy with `ALLOW_LAN_BRIDGE=false`.
- See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

---

## License

Released under the [MIT License](LICENSE). This project is an independent open-source interoperability client and is not affiliated with or endorsed by Necta or CD Projekt Red.
