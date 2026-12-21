# CyberLink v1.0.0 Release Notes (Operation Astra)

## Highlights
- **Native Windows Host (`host/`)**: Electron-based host with `koffi` `SendInput` input injection, `desktopCapturer` + loopback audio, H.264-preferred WebRTC streaming, DPAPI `safeStorage` device secrets, always-visible tray icon, `Ctrl+Alt+Shift+X` emergency kill switch, and `setContentProtection(true)` active-session overlay pill.
- **End-to-End Authenticated Signaling (`shared/secureChannel.ts`)**: 80-bit Crockford base32 pairing secret, XChaCha20-Poly1305 sealed device secrets, mutual HMAC authentication, and replay-protected `SecureSignalChannel` envelopes.
- **Android Native App (`android/`)**: Capacitor 9 APK & AAB (`dev.cyberlink.remote`, `minSdk 26`, `targetSdk 36`) with Samsung DeX multi-window metadata, `cyberlink://pair` deep links, `BarcodeDetector`/`jsqr` QR scanning, S Pen hover/barrel support, and hardware gamepad + gyro support.
- **Obsidian Client UI (`src/`)**: Full-bleed WebRTC remote desktop with Trackpad & Direct Touch modes, pinch-zoom/pan, floating OS keyboard + modifier bar, customizable Shortcuts deck, Media deck, Virtual/Physical Gamepad, 1 Hz `LiveStats` HUD, and `STEALTH` / `OVERDRIVE` / `GHOST` profiles.
- **Rendezvous Relay (`server.ts`)**: Clean E2E relay (`/relay`) with TOFU `hostKey` enforcement, 64 KiB frame cap, rate limiting, and `/api/ice` STUN/TURN configuration.

## Known Limitations
- **UIPI / Secure Desktop**: `SendInput` cannot inject into elevated (Administrator) windows or UAC/lock-screen secure desktops unless the host itself runs elevated.
- **Gamepad**: Uses `keyboard-map` translation mode (`WASD`/mouse/actions); ViGEmBus XInput emulation is not bundled.
- **Live End-to-End Two-Device Stream**: All unit/integration suites and local capture/server smoke checks passed; live two-device LAN/WAN video streaming and physical Samsung S24 Ultra APK installation require manual device testing.
