# CyberLink — Quick Start (v1.1.0)

## 1. Install & Run Windows Host (PC)
1. Run `CyberLink-Host-Setup-1.1.0.exe` (or from source: `cd host && npm install && npm run build && npm start`).
2. CyberLink Host runs in the system tray and listens on TCP `0.0.0.0:47800` (signaling + web app) and UDP `47801` (LAN discovery). Allow **Private networks** in Windows Firewall (or click **Add Private Firewall Rule** in **Settings**).
3. Open **Host Dashboard → Pair Device** to display the QR code, 16-character pairing code (`XXXX-XXXX-XXXX-XXXX`), and **Copy Pairing Link** button.

## 2. Pair Once & Connect Anytime (Home Wi-Fi)
- **Android APK / Web PWA:** Scan the QR code (opens `http://<LAN-IP>:47800/#pair=...`) or enter the IP + 16-character code.
- **Owner Approval:** On your PC, click **Allow**. Optionally check **Trust this device for persistent unattended access** so that device can reconnect later with one tap (still authenticated via mutual HMAC on every session).
- **Least Privilege:** Clipboard, file transfer, and power actions are off by default — enable them per device in **Host Dashboard → Devices**.

## 3. Optional Outside-Home Access (Mobile Data)
1. Deploy `server.ts` (or `Dockerfile` + `docker-compose.example.yml` with `coturn`) to a host with HTTPS/WSS.
2. In **Host Dashboard → Settings**, enable **Internet Access (Relay)**, paste `wss://<your-server>/relay`, and optionally add TURN credentials for carrier CGNAT (Airtel/Jio).
3. In the client **Devices** card, tap the **Globe** icon to confirm or edit both the **Direct LAN URL** and **Relay URL**.

## 4. Emergency Disconnect & Rollback
- Press `Ctrl+Alt+Shift+X` on your PC, click **Disconnect** on the always-on-top session pill, or use **Tray → Disconnect All**.
- To roll back a host upgrade, restore `%APPDATA%\cyberlink-host\cyberlink-host.json.bak.v1.0.0` (with host stopped) and reinstall `CyberLink-Host-Setup-1.0.0.exe`.
