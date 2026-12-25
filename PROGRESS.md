# OPERATION PHANTOM — CyberLink v1.1.0 Progress Checkpoint

Branch: `release/v1.1.0-phantom` (checkpoint tag: `checkpoint/pre-phantom` at `feat/mobile-data-relay-turn@450e9ea`)
Last updated: `2026-12-26`

## Completed Changes
- **Checkpoint & Branch**: Created annotated tag `checkpoint/pre-phantom` and branch `release/v1.1.0-phantom`. Updated `.gitignore` for `release-*/` and `*.bak.*`.
- **Protocol & Security (`shared/protocol.ts`, `host/src/main/`)**:
  - Reduced `DEFAULT_PERMISSIONS` to `['view', 'input', 'audio']` (no default clipboard/files/power).
  - Added `auto` and `ultra` profiles to `STREAM_PROFILES` and `DISCOVERY_UDP_PORT = 47801`.
  - Fixed `host/tsconfig.json` (`allowImportingTsExtensions`) and `host/src/overlay/renderer.ts` (`export {}`); `host` `npm run lint` now exits 0.
  - Added `internetAccessEnabled`, `keepAwake` (`powerSaveBlocker` `prevent-app-suspension`), opt-in `grantUnattended` pairing approval, server-side session TTL expiration (`session-expired`), and hardened CORS on `/api/host` and `/api/ice`.
  - Added `host/src/main/discovery.ts` (`LanDiscoveryResponder`, UDP `47801`).
  - Added `Copy Pairing Link`, `Internet Access`, `Keep PC Awake`, `AUTO`/`ULTRA` profile options, HTML escaping fix on `lanList`, and honest `encodeMs` / `qualityLimitationReason` stats in Host Dashboard.
- **Streaming & Client Networking (`host/src/capture/`, `src/net/`, `src/components/`)**:
  - Ranked H.264 profiles (`42e0`, `4d00`, `6400`), added `encodeMs`, `qualityLimitationReason`, `framesDropped`, and `videoTrack.onended`.
  - Added `src/net/adaptiveQuality.ts` (`AdaptiveQualityController` with hysteresis & cooldown) and integrated into `CyberLinkSession` (`auto` mode).
  - Added `src/net/discovery.ts` (`probeHostEndpoint`, `resolveConnectionBadge`, `diagnoseSessionError`).
  - Fixed `normalizeManualHostUrl` not forcing `:47800` on `wss://` URLs.
  - Added pre-click coordinate flush in `CyberLinkSession`, `owner-denied` → `denied` mapping, `allowRelay` toggle, and `navigator.connection` change recovery.
  - Added live `ONLINE`/`OFFLINE` probing + inline LAN IP & Relay URL editing in `DevicesView`, configurable trackpad double-tap (`Double-Click` default vs `Right-Click`) in `SessionView`/`SettingsView`, and `backdrop-filter` suppression while streaming in `src/index.css`.
- **Android, Versions & CI/CD**:
  - Set `android:allowBackup="false"`, bumped `versionCode 4` / `versionName "1.1.0"`, updated `scripts/build-android.ps1` auto-detection, bumped `package.json` and `host/package.json` to `1.1.0`.
  - Fixed `.github/workflows/ci.yml` (`host` lint + `input.test.ts`) and `.github/workflows/release.yml` (build root `dist/` before `host` `npm run dist`).

## Verification Results
- Root `npm run lint`: PASS (0 errors)
- Root `npm test`: PASS (**24/24** — includes `adaptiveQuality.test.ts` and `lifecycleStress.test.ts` 100-cycle benchmark: `min=1.53ms`, `median=2.29ms`, `p95=3.64ms`, `max=18.42ms`)
- Root `npm run build`: PASS (`vite build` 4.32s + PWA SW precache)
- Host `npm run lint`: PASS (0 errors)
- Host `npm test`: PASS (**3/3** — SignalingCore security, `DEFAULT_PERMISSIONS`, opt-in unattended, TTL expiry, `LanDiscoveryResponder`)
- Host `input.test.ts`: PASS (**9/9**)
- Host `npm run build`: PASS
- Electron `--smoke-capture` (temp port `47899`): PASS (`1920x1080 @ 60fps`, `H264=true`, `sdpLen=4826`)
- Relay `server.ts` smoke (`PORT=3998`): PASS (`/api/health` & `/api/ice` 200 OK)
- `npx cap sync android`: BLOCKED locally (`@capacitor/cli` v9 requires Node >=24.0.0; local machine has Node v22.24.0)

## Remaining Items
- Android APK/AAB binary compilation requires Node 24+, JDK 21, Android SDK, and the authorized v1.0.0 signing keystore (use `.github/workflows/release.yml` or install locally).
- Physical-device testing on `RTX 3060 12GB` (NVENC verification) + `Samsung Galaxy S24 Ultra` + 24-hour soak test.
- Do NOT push to GitHub or publish public release without owner approval.
