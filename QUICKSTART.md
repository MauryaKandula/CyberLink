# CyberLink — Quick Start

## 1. Install & Run Windows Host (PC)
1. Run `CyberLink-Host-Setup-1.0.0.exe` (or from source: `cd host && npm install && npm run build && npm start`).
2. CyberLink Host starts in the system tray and listens on `0.0.0.0:47800`. Allow Private Network access when Windows Firewall prompts.
3. Open the CyberLink Host dashboard from the tray icon → **Pair Device** to display the QR code and 16-character pairing code (`XXXX-XXXX-XXXX-XXXX`).

## 2. Connect from Phone / Browser
- **Android APK**: Install `CyberLink-1.0.0-release.apk` (or `debug.apk`), tap **Pair New PC**, and scan the host QR code (or enter IP + code).
- **Mobile / Desktop Browser (PWA)**: Scan the QR code with your phone camera (opens `http://<LAN-IP>:47800/#pair=...`) or open `http://<LAN-IP>:47800` directly.
- Approve the pairing request in the Host dashboard within 60 seconds.

## 3. Internet / Relay Mode (Optional)
1. Deploy `server.ts` (or the `Dockerfile`) on a host with HTTPS/WSS (and optionally `coturn` via `docker-compose.example.yml`).
2. Paste your relay WebSocket URL (`wss://<your-server>/relay`) into **Host Dashboard → Settings → Relay URL**.

## 4. Emergency Disconnect
- Press `Ctrl+Alt+Shift+X` on the host PC, click **Disconnect** on the always-on-top session pill, or use **Tray → Disconnect all**.
