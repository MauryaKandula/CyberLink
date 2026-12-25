# CyberLink Engineering Progress — OPERATION HYPERDRIVE (`v1.2.0`)

Branch: `hyperdrive/engine-reconstruction` (reversible checkpoint tag: `checkpoint/pre-hyperdrive` at `294ff29` / v1.1.0)
Last updated: `2026-12-26`

## Completed Changes
- **Protocol & SDP Engine (`shared/protocol.ts`, `shared/sdpTuning.ts`):**
  - Hyperdrive stream profiles with `startBitrateKbps`, signaling `ping`/`pong`, and `HostStreamStats` over `ctrl`.
  - Idempotent `tuneVideoSdp()` (`b=AS`, `b=TIAS`, `x-google-*-bitrate`, scaled Opus) and `computeCaptureDimensions()` (fixes portrait-phone crusher bug, preserves native 16:10 `1920×1200`).
- **Windows Host Reconstruction (`host/`):**
  - Removed crashing `AllowWgcScreenCapturer` flag after real Electron 35.7.5 runtime check (`wgc_capture_session.cc:110`).
  - Applied `tuneVideoSdp` on both offer & answer; added `sessionGen` cancellation guard, `needsRenegotiate` deferred flush, `attachVideoTrackEnded()` on monitor switch, and monotonic `stat.timestamp`.
  - Pre-allocated Win32 `SendInput` single-event buffers + cached virtual desktop metrics invalidated on display changes.
  - Stopped 2s native Win32 Tray rebuild storm; throttled `nvidia-smi` to 5s, cached `ENOENT`, and cleared stale cache after 3 consecutive failures.
  - Fixed repeated approval loop: both `pair` and `session` prompts expose `Trust & Allow` / `Allow Once` / `Deny`; same-device reconnects replace stale sessions; HTTP `HEAD` static file support; server 10s WS ping/pong reaper; `--user-data-dir` gated to ephemeral test mode.
- **Native Android Plugins (`android/`):**
  - `SecureVaultPlugin.java`: AndroidKeyStore AES-256-GCM credential vault with opportunistic `raw:` re-encryption.
  - `LanDiscoveryPlugin.java`: background-thread UDP `47801` broadcast discovery, port validation (`1..65535`), clean socket close on destroy.
  - `MainActivity.java`: 120 Hz display mode unlock, short-edge cutout fullscreen, `RENDERER_PRIORITY_IMPORTANT`.
  - Bumped `versionCode 5`, `versionName "1.2.0"`.
- **Client Immortality & Zero-Lag UI (`src/`):**
  - Reconstructed `CyberLinkSession.ts`: 6s dead-socket watchdog (`ctrlDc.onopen` reset), immortal reconnect backoff, instant wakeup, `replaced-by-reconnect` storm guard, HMAC-gated DHCP IP healing, WS-verified Relay → Direct LAN upgrade, 4ms pointer coalescing, 64 KiB file high-water mark, backpressure timer cleanup.
  - VFR-safe `AdaptiveQualityController` (5s warmup, never downgrades on idle desktop low FPS).
  - Zero-reflow `SessionView` (`ResizeObserver` + mathematical rect projection on pinch/pan), portrait-crusher fix in `App.tsx`, `DEGRADED` + `ENC`/`DEC` in `StatsHud.tsx`.
  - `hostStore.ts` migrates to `SecureVault` and deletes legacy plaintext keys only after `{ encrypted: true }`.
- **Docs & Grand Jury:**
  - Two independent Grand Jury cycles completed; Cycle 2 verdict: **APPROVED (`9.3/10`, 16/16 findings verified resolved)**.
  - Full report: `docs/hyperdrive/HYPERDRIVE_REPORT.md`; updated `README.md`, `RELEASE_NOTES.md`, `SECURITY.md`.

## Verification Results
- Root `npm run lint`: PASS (0 errors)
- Root `npm test`: PASS (**34/34**; 100-cycle auth+negotiate loopback: `min=1.39ms median=1.79ms p95=3.33ms max=19.56ms`)
- Root `npm run build`: PASS (283 ms + PWA SW)
- Host `npm run lint`: PASS (0 errors)
- Host `npm test`: PASS (**4/4**)
- Host `input.test.ts`: PASS (**9/9**)
- Host `npm run build`: PASS
- Relay `server.ts` smoke: `/api/health` & `/api/ice` 200 OK
- Electron 35.7.5 `--bench-loopback --bench-sec=15`: `balanced` 1920×1200 (0 dropped, `D3D11VideoDecoder` HW decode `0.56ms`); `overdrive` 1920×1200 (86–89 fps, 0 dropped, `encodeMs=2.66ms`, `D3D11VideoDecoder` HW decode `0.60ms`).

## Remaining Items
- Finish verifying Android APK/AAB packaging (`task-971`) + local live host v1.2.0 upgrade.
- Physical validation on owner's `RTX 3060 12GB` (NVENC) and `Samsung Galaxy S24 Ultra` (120 Hz, Wi-Fi drop/reopen tests) + 24-hour soak test.
- Do NOT push to GitHub or publish public release without owner approval.
