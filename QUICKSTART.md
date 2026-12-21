# CyberLink v1.0 — Quick Start Guide

Run CyberLink with **zero mandatory environment variables**.

## 1. Web App & Bridge (Local Development)

```bash
git clone https://github.com/MauryaKandula/CyberLink.git
cd CyberLink
npm install
npm run dev
```

Open `http://localhost:3000` (or deploy straight to production — `REQUIRE_PAIRING_AUTH=true` and `ALLOW_LAN_BRIDGE=false` are enabled by default).

## 2. Pair a Smartphone (QR / 6-Digit Code)

1. Click **Pair & Install** in the top navigation bar.
2. Under **1. Pair & QR**, click **Generate Code & QR**.
3. Scan the QR code with your phone (uses URL fragment `#pair=...` so single-use codes never hit HTTP logs) or enter the 6-digit code manually.
4. Select permission scopes (`input`, `screen`, `clipboard`, `files`, `power`) and tap **Approve & Pair Device**.
5. Use **Revoke** or **End All Sessions** at any time to terminate access immediately.

## 3. Windows PC Companion (Real Desktop Control)

Run in PowerShell on your Windows PC inside the repository root:

```powershell
.\companion\install_windows.ps1 -EnableScreen -RequireToken -ConfigureFirewall
```

- Creates `.venv-companion`, installs dependencies, enables token auth across TCP `1978`, UDP `1980`, and HTTP `1979`, adds **Private-profile-only** Windows Defender Firewall rules, and writes `start_cyberlink_companion.bat`.
- Remote OS power actions stay disabled unless you explicitly pass `-AllowPower`.
- Repair: rerun the installer script. Uninstall: delete `.venv-companion`, `start_cyberlink_companion.bat`, and remove the three `CyberLink` inbound rules from Windows Defender Firewall.

## 4. Android Installation

- **Immediate (PWA WebAPK)**: Open your deployed HTTPS URL in Chrome on Android and choose **Menu → Install app**.
- **Native APK (local build)**: On a machine with Node 22 + JDK 17 + Android Studio, follow `android/README.md` using `android/capacitor.config.json`.

## 5. Production Docker Deployment & Rollback

```bash
docker build -t cyberlink:1.0.0 .
docker run -d --name cyberlink -p 3000:3000 cyberlink:1.0.0
curl -sS http://localhost:3000/api/health
```

- Public deployments automatically keep `ALLOW_LAN_BRIDGE=false`, `REQUIRE_PAIRING_AUTH=true`, same-origin CORS, and Google public STUN defaults.
- Optional production TURN relay: pass `-e TURN_URLS="turns:turn.example.com:5349?transport=tcp" -e TURN_SHARED_SECRET="<your-secret>"` when running your own coturn instance.
- **Rollback**: Stop the container, run the previous immutable image tag/digest, and verify `GET /api/health` returns `{"status":"ok",...}`.
