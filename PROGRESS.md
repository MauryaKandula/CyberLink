# OPERATION ASTRA — CyberLink Progress Checkpoint

Branch: `astra/release-engineering` (base: `main@5b5e509`)
Last updated: `2026-12-22`

## Completed Milestones
- **Audit & Baseline Fix**: Resolved `esbuild` / `vite` 8 `ERESOLVE` conflict; removed unused `@google/genai` dependency.
- **Secure Wire Protocol (`shared/`)**:
  - `shared/protocol.ts`: Wire Protocol v1 (`STREAM_PROFILES`, `SHORTCUTS`, `MEDIA_ACTIONS`, `POWER_ACTIONS`, binary `input` frames, strict `validateCtrlClientMsg`, `sanitizeFileName`, `BLOCKED_FILE_EXT`).
  - `shared/secureChannel.ts`: 80-bit Crockford base32 pairing secret, HKDF + XChaCha20-Poly1305 sealed device secret, mutual HMAC auth, monotonic `seq` + direction-separated `SecureSignalChannel`.
- **Windows Host (`host/`)**:
  - `host/src/main/input/`: `koffi` `SendInput` (`sizeof(INPUT) === 40`), virtual-desktop `absMove` (negative-origin support), full `KeyboardEvent.code` scancodes, Unicode surrogate pairs, `SHORTCUTS` chords, `releaseAll()`, `LockWorkStation`, `keyboard-map` gamepad mapper.
  - `host/src/main/`: HTTP + WS `/signal` server (`0.0.0.0:47800`), DPAPI `safeStorage` device secret store, always-visible tray + `Ctrl+Alt+Shift+X` emergency disconnect + `setContentProtection(true)` active-session pill, owner approval gating, capability-gated power/clipboard/files/telemetry, outbound `RelayClient`.
  - `host/src/capture/` & `host/src/dashboard/`: `desktopCapturer` + loopback audio, H.264 WebRTC offerer, `input`/`ctrl`/`file` data channels, Obsidian dashboard.
  - Packaged NSIS installer: `host/release/CyberLink Host Setup 1.0.0.exe`.
- **Client Networking & Relay (`src/net/`, `server.ts`)**:
  - `hostStore`, `pairLink` (`#pair=` & `cyberlink://pair`), `pairWithHost`, `CyberLinkSession` (direct -> relay fallback, MITM/revoked abort, rAF coalesced input, `jitterBufferTarget=0`, 1s `getStats()`, `file` backpressure, ICE restart + bounded backoff).
  - `server.ts`: E2E rendezvous relay (`/relay` with TOFU `hostKey`, 64 KiB cap, rate limits), `/api/ice`, `/api/health`, static `dist/` SPA.
- **Obsidian Client UI (`src/`)**:
  - Onboarding, Devices, QR/Manual Pair (`BarcodeDetector` + `jsqr`), Connecting, full-bleed `<video>` SessionView (Trackpad, Direct Touch, S Pen hover/barrel, pinch-zoom/pan, lazy Keyboard/Shortcuts/Media/Gamepad/Tools/Settings, 1 Hz `StatsHud`, `STEALTH`/`OVERDRIVE`/`GHOST` themes).
- **Android & Packaging (`android/`, `.github/workflows/`, `Dockerfile`)**:
  - Capacitor 9 Android project (`dev.cyberlink.remote`), DeX multi-window, `cyberlink://pair` deep link, adaptive icons, signed release APK + AAB + debug APK, verified with `apksigner` & `aapt2`.
  - `Dockerfile`, `docker-compose.example.yml`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/build-android.ps1`, `scripts/checksums.ps1`.
- **ORACLE Independent Review & Fixes**:
  - Fixed relay wire format mismatch between `server.ts` and `host/src/main/relay.ts`.
  - Fixed HTML escaping in `host/src/dashboard/renderer.ts` (`escHtml`).
  - Added stale-IP pruning to `ipRates` in `host/src/main/signaling.ts`.

## Verification Summary
- `npm run lint` (`tsc --noEmit`): 0 errors
- `npm test` (`shared/*.test.ts src/**/*.test.ts`): 19/19 passed
- `npx tsx --test host/src/main/input/input.test.ts`: 9/9 passed
- `npx tsx host/src/main/input/smoke.ts --yes`: `SendInput` cursor movement verified via `GetCursorPos`
- `cd host && npm test`: 1/1 passed (`SignalingCore` security suite)
- `electron.exe .` & `--smoke-capture`: `/api/host` 200 OK, `1920x1080 @ 60fps` capture, `H264=true` SDP offer
- `node server.ts` (`PORT=3999`): `/api/health` & `/api/ice` 200 OK
- `apksigner.bat verify --print-certs`: release APK verified
