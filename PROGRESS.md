# OPERATION ASTRA — CYBERLINK Progress Checkpoint

Repository: `https://github.com/MauryaKandula/CyberLink`  
Last updated: `2026-12-21`

## Completed Milestones
- **AUDIT & SECURE CORE (`SENTINEL`)**
  - Server-side pairing code generation (6-digit ephemeral TTL), owner approval/revocation, scoped permissions (`input`, `screen`, `clipboard`, `files`, `power`), session expiration, rate limiting (sliding-window HTTP + WS), bounded room/socket pools, `ALLOW_LAN_BRIDGE` safe separation, and strict IPv4/data-URL validation.
  - Ephemeral session bearer tokens kept strictly in memory (never written to `localStorage`).
- **REAL CONNECTIVITY & WEBRTC (`NEXUS` / `PHANTOM`)**
  - WebSocket signaling relay (`rtc:offer`, `rtc:answer`, `rtc:ice-candidate`) + real `CyberLinkWebRtcClient` with unreliable `input` DataChannel, reliable `control` DataChannel, ICE restart, adaptive bitrate profiles (`Auto`, `720p30`, `1080p60`, `1080p120`), and live `getStats()` readout.
  - Real WS `ping`/`pong` RTT measurement and automatic transport selector (`WebRTC P2P`, `LAN Bridge`, `WS Relay`, `Local Mode`).
  - Real `/api/system/telemetry` reporting live Node.js host OS CPU, memory, load average, and uptime (no fabricated GPU/temperature metrics).
  - Real authorized room clipboard sync and bounded file transfer (up to 2 MB per file).
- **INPUT & MOBILE UX (`VECTOR` / `SPECTRE`)**
  - Physical controller support via browser Gamepad API (`navigator.getGamepads()`) alongside virtual D-Pad, triggers, action diamond, and gyro steering.
  - Live `BarcodeDetector` camera scanning with unmount cleanup.
  - Mobile safe-area support (`env(safe-area-inset-*)`), portrait/landscape layout resilience, installable PWA shell.
- **PROJECT OBSIDIAN DESIGN (`OBSIDIAN` / `PULSE`)**
  - Three true visual modes via CSS custom properties: `STEALTH`, `OVERDRIVE`, and `GHOST` (zero blur/scanline overhead for battery & high-Hz streaming).
  - Customizable Command Deck (Stream Deck-style macro grid persisted in `localStorage`).
- **WINDOWS COMPANION & PACKAGING (`TITAN` / `FORGE`)**
  - Upgraded `companion/wifi_mouse_server.py` with UDP 1980 & TCP 1978 & HTTP 1979 token auth, `/api/health`, `POST /api/touch/action`, runtime `POST /api/monitor/select`, `--scale`/`--quality`/`--allowed-origin`/`--selftest`, optional `psutil` telemetry, `nvidia-smi` GPU capability probe, and safe-mode power controls (`--allow-power`).
  - Upgraded `companion/install_windows.ps1` with Private-profile firewall rule switch, monitor/scale/quality flags, and one-click `start_cyberlink_companion.bat` generator.
  - Added `android/capacitor.config.json`, updated `android/README.md` (PWA WebAPK + Capacitor APK + Bubblewrap TWA), and `docs/ARCHITECTURE.md`.
- **ZERO-PROMPT NETWORKING, QR WIZARD & TURN (`NEXUS` / `SENTINEL`)**
  - Enforced secure zero-config defaults: `REQUIRE_PAIRING_AUTH=true`, `ALLOW_LAN_BRIDGE=false`, optional `CORS_ORIGIN` (same-origin default, wildcard rejected), optional `ICE_SERVERS` (Google public STUN fallback), `TURN_TTL_SECONDS=3600`, and remaining TURN vars optional/unset.
  - Removed optional secret declarations (`CORS_ORIGIN`, `ICE_SERVERS`, `TURN_*`, unused `GEMINI_API_KEY`) from `.env.example` so the platform stops prompting for optional secrets while server-side production overrides remain supported when explicitly supplied.
  - Closed WebSocket `cursor:move` UDP forwarding auth gap and removed simulated LAN discovery hosts when `ALLOW_LAN_BRIDGE=false`.
  - Added `GET /api/diagnostics` and `evaluateConnectionModes()` for 3 explicit connection modes (`Secure Local Network`, `Direct Internet P2P`, `Authenticated TURN Relay`) with graceful degradation when TURN is unset.
  - Upgraded `PairDeviceModal` into a 3-tab wizard (**Pair & QR** with real scannable URL-fragment QR codes via `qrcode`, **Diagnostics**, and **Win & Android** with copyable PowerShell/Capacitor setup commands).

## Requires External Hardware / Tooling (Documented, Not Faked)
- Native Windows desktop DXGI/NVENC H.264 1080p60/120 hardware encoder and native input driver (requires Windows PC + NVIDIA RTX GPU).
- Native Android APK / Gradle compilation (requires Android Studio / SDK; WebAPK/PWA is live today, and `android/capacitor.config.json` + `android/README.md` provide the Capacitor/TWA build path).
- External coturn TURN relay infrastructure for strict symmetric NAT internet traversal (`TURN_URLS` + `TURN_SHARED_SECRET` or `ICE_SERVERS` supported).

## Verification Status & Release Gate (v1.0.0)
- **Fixed in Final Release Pass**:
  - `Dockerfile`: copied `src/utils/networkConfig.ts` into runner stage (fixed critical production boot crash) and set explicit `ENV ALLOW_LAN_BRIDGE=false` / `ENV REQUIRE_PAIRING_AUTH=true`.
  - `.github/workflows/ci.yml`: added `python3 companion/wifi_mouse_server.py --selftest`.
  - `src/App.tsx`: fixed async WebRTC host broadcast startup (awaits `getDisplayMedia`, loads `/api/ice-servers`, unified all 3 mirror triggers), fixed per-device revocation clearing `sessionToken`, wired `power` macros in Custom Command Deck, and upgraded WS reconnect to bounded exponential backoff + browser `online` listener.
  - Added `QUICKSTART.md` and `RELEASE_NOTES.md`.
- **Verdict**: `CONDITIONAL` (all web/server/security/test/build checks passing; external Windows DXGI/NVENC GPU testing, native Android APK compilation, and optional coturn TURN relay testing require external hardware/toolchains).
