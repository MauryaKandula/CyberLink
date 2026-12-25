# CyberLink v1.1.0 Release Notes (Operation Phantom)

## Highlights
- **Pair Once, Connect Anytime (Opt-In Trusted Access):** Explicit per-device "Trust this device for persistent unattended access" checkbox on the Windows pairing approval modal (unchecked by default). Paired devices reconnect with one tap after fresh mutual HMAC authentication.
- **Least-Privilege Defaults:** Newly paired devices now default to `['view', 'input', 'audio']` — clipboard, files, and power actions require explicit owner opt-in.
- **Session TTL & CORS Hardening:** Enforced server-side session expiration (`session-expired`, default 24h) and replaced wildcard `*` CORS on `/api/host` and `/api/ice` with strict origin validation (same-origin, `capacitor://localhost`, and private RFC1918 LAN origins).
- **LAN Discovery & Recovery:** Added `LanDiscoveryResponder` (UDP `47801`, secret-free unicast `cl.announce`), live `ONLINE` / `OFFLINE` host probing with RTT on `DevicesView`, and inline editing for **both** direct LAN IP/URL and optional Relay URL.
- **Optional Outside-Home Internet Access:** Added owner-controlled **Internet Access (Relay)** and **Keep PC Awake** (`powerSaveBlocker`) toggles in Host Dashboard and client Settings. QR pairing codes automatically include the configured relay URL when Internet Access is enabled.
- **Streaming & Adaptive Quality:** Added `AUTO` and `ULTRA` profiles (`auto`, `ghost`, `balanced`, `overdrive`, `ultra`, `saver`), hysteresis-based `AdaptiveQualityController`, H.264 Constrained Baseline profile ranking, real `encodeMs` / `qualityLimitationReason` / `framesDropped` host telemetry, and clean `videoTrack.onended` handling.
- **Mobile Input & Battery Polish:** Pre-click coordinate flush before mouse button dispatch, configurable trackpad double-tap (`Double-Click` default with 0 ms delay vs `Right-Click` resolver), `backdrop-filter` suppression during active streaming, and `owner-denied` / `session-expired` error diagnostics.
- **Bug & CI/CD Fixes:** Fixed `normalizeManualHostUrl` appending `:47800` to `wss://` URLs, fixed `host` `npm run lint` (`tsc --noEmit`) errors, escaped LAN URLs in host dashboard, fixed `.github/workflows/release.yml` Windows job to build root `dist/` before `host`, set `android:allowBackup="false"`, and removed hardcoded JDK path in `scripts/build-android.ps1`.

## Benchmarks (Loopback Simulation)
- **100-cycle auth + negotiate stress test:** 100/100 passed — `min=1.53ms`, `median=2.29ms`, `p95=3.64ms`, `max=18.42ms`.
- **Electron desktop capture smoke test (Intel Core Ultra 5 226V / Intel Arc 130V):** `1920x1080 @ 60fps`, `H264=true`, `sdpLen=4826`.

## Known Limitations & Remaining Validation
- **Android APK/AAB Build:** Not rebuilt on this workstation because Node 24 (`@capacitor/cli` v9 requirement), JDK 21, Android SDK, and the authorized v1.0.0 signing keystore are not installed locally. Android sources are bumped to `versionCode 4` / `versionName "1.1.0"` and hardened for CI/release builds.
- **Physical Device Testing:** Full 24-hour soak testing and physical end-to-end validation on the user's `RTX 3060 12GB` desktop (NVENC verification) + `Samsung Galaxy S24 Ultra` (S Pen, DeX, Wi-Fi ↔ mobile data handoff) remain pending.
- **Code Signing:** Windows installer is unsigned unless a valid Authenticode certificate is supplied.
- **UIPI / Secure Desktop:** `SendInput` cannot control elevated windows, UAC prompts, or the Windows lock screen.
