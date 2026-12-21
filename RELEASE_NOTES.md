# CyberLink v1.0.0 — Release Notes

Release date: `2026-12-21`  
Repository: `https://github.com/MauryaKandula/CyberLink`

## Verified Release Highlights

- **Zero-Configuration Secure Defaults**: Starts, builds, and runs with zero manually supplied environment variables (`REQUIRE_PAIRING_AUTH=true`, `ALLOW_LAN_BRIDGE=false`, strict same-origin CORS, Google public STUN default, `TURN_TTL_SECONDS=3600`). Optional secret declarations were removed from `.env.example`.
- **Authorized Device Pairing & QR Wizard**: Single-use 6-digit pairing codes with URL-fragment QR codes (`#pair=...&code=...`), SHA-256 hashed opaque session tokens (`crypto.timingSafeEqual`), in-memory client storage, scoped permissions (`input`, `screen`, `clipboard`, `files`, `power`), per-device revocation (propagating immediately over WebSocket), and **End All Sessions**.
- **3-Mode Connection Diagnostics**: Live `/api/diagnostics` evaluating **Secure Local Network**, **Direct Internet P2P (STUN)**, and **Authenticated TURN Relay** with honest graceful degradation when TURN or LAN bridge are unset.
- **Real WebRTC & Streaming Pipeline**: Fixed async host screen-share startup (`handleStartWebRtcWithStream` now awaits `getDisplayMedia` and loads `/api/ice-servers` before starting `RTCPeerConnection`), unreliable `input` & reliable `control` DataChannels, adaptive quality profiles, and real `getStats()` readout.
- **Full Controller Matrix**: Trackpad (multi-touch, drag hold, scroll, air mouse), Keyboard (full QWERTY, modifiers, Unicode, shortcuts, dictation), Live RDP (Direct Touch & Cursor, zoom, mirror), Media Deck, Gamepad (virtual + physical `navigator.getGamepads()`), Power & QR Scanner (`BarcodeDetector`), and **Deck & Sync** (customizable Command Deck with working `power` macros, Clipboard Sync, bounded 2 MB File Transfer, and real host telemetry).
- **OBSIDIAN Visual System**: **STEALTH**, **OVERDRIVE**, and **GHOST** modes, dual-ring active Wi-Fi radar animation (disabled in GHOST mode), safe-area mobile layout, `prefers-reduced-motion` support, and refined focus states.
- **Windows Companion & Packaging**: Hardened `companion/wifi_mouse_server.py` (UDP/TCP/HTTP token auth, `/api/health`, `POST /api/touch/action`, runtime `POST /api/monitor/select`, `--scale`/`--quality`, `--selftest`), Private-profile firewall option in `companion/install_windows.ps1`, Capacitor config (`android/capacitor.config.json`), and fixed production `Dockerfile` (includes `src/utils/networkConfig.ts` and secure ENV defaults).

## Security Gate Fixes Applied in v1.0.0

- Fixed production `Dockerfile` missing `src/utils/networkConfig.ts` boot module.
- Fixed WebSocket `cursor:move` UDP forwarding auth bypass under `REQUIRE_PAIRING_AUTH=true`.
- Fixed individual device revocation not clearing the client session token immediately.
- Removed fabricated LAN discovery host entries when `ALLOW_LAN_BRIDGE=false`.
- Upgraded WebSocket reconnection to bounded exponential backoff with browser `online` recovery.

## Hardware & External Infrastructure Requirements (Not Simulated)

- **Windows DXGI / NVENC H.264 1080p60+ capture**: Requires running a native Windows encoder on host GPU hardware; `companion/wifi_mouse_server.py --enable-screen` provides an optional MJPEG fallback.
- **Native Android APK binary**: Not compiled in this container (no Android SDK/Gradle); install immediately as a PWA or build locally using `android/capacitor.config.json` and `android/README.md`.
- **Cross-network TURN relay**: Optional; requires external coturn server configuration (`TURN_URLS` + `TURN_SHARED_SECRET`).
- **Physical multi-network latency & RTX hardware benchmarks**: Require real external Windows + mobile hardware testing.
