# Dual-Path Connectivity: Wi-Fi LAN + Mobile Data

CyberLink keeps your **direct Wi-Fi LAN path** (`ws://<PC-IP>:47800/signal`) untouched and always tries it first. Mobile data works purely **additively** via an E2E-authenticated Rendezvous Relay and optional TURN server.

---

## How Automatic Failover Works

1. **At home (same Wi-Fi):** `CyberLinkSession` connects directly to `ws://192.168.1.x:47800/signal` in milliseconds with zero relay overhead.
2. **Away (mobile data / different Wi-Fi):** Direct LAN times out and CyberLink automatically falls back to your saved **Relay URL** (`wss://<your-relay>/relay`).
3. **Strict carrier CGNAT (Airtel / Jio / 5G):** If signaling connects but WebRTC video stalls, configure an optional **TURN server** in **Host Dashboard → Settings**.

---

## Option A — Permanent Free Relay (`server.ts` / Docker)

1. Deploy this repository's `Dockerfile` (or `node server.ts`) to **Render**, **Fly.io**, **Railway**, or a small VPS with HTTPS/WSS.
2. Copy your public WebSocket relay URL: `wss://<your-app-domain>/relay`.
3. **On your Windows PC:** Open **CyberLink Host → Settings → Rendezvous Relay URL**, paste `wss://<your-app-domain>/relay`, and click **Save Network Settings**.
4. **On your Android phone / Web app:** On your paired PC card in **Devices**, tap the **Globe** icon and paste the exact same `wss://<your-app-domain>/relay` URL. The card badge updates from `LAN ONLY` to `LAN + RELAY`.

---

## Option B — Optional TURN Server (for Mobile Carrier CGNAT)

If WebRTC video fails to connect on cellular networks:
1. Obtain a TURN credential (e.g. self-hosted `coturn` via `docker-compose.example.yml`, Cloudflare Calls TURN, or Metered OpenRelay).
2. Open **CyberLink Host → Settings** and fill in:
   - **TURN Server URL:** `turn:<host>:3478` (or `turns:<host>:5349`)
   - **TURN Username**
   - **TURN Credential**
3. Click **Save Network Settings**. `/api/ice` updates dynamically with zero restart required. When left blank, CyberLink uses the default Google STUN servers unchanged.

---

## Option C — Zero-Server Alternative (Tailscale)

Install **Tailscale** on both your Windows PC and Android phone, then pair using your PC's `100.x.y.z` Tailscale IP. No public relay or TURN server is required.
