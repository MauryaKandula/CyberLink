# CyberLink Native Android Packaging & Architecture (SPECTRE)

This directory holds the native Android packaging configuration and build instructions. **No prebuilt `.apk` binary is generated inside the web-only container**, because the Android SDK / Gradle toolchain is not installed here.

## Option A — Immediate Install (Verified Today)
CyberLink ships as an installable **Progressive Web App (PWA)** with offline shell caching, safe-area inset handling, portrait/landscape resilience, and standalone display mode.

1. Open your deployed HTTPS CyberLink URL in Chrome on Android.
2. Tap **Menu → Install app** to generate a signed WebAPK directly on the device.

## Option B — Native Android APK via Capacitor (Recommended Local Build)
A starter config is provided at `android/capacitor.config.json` (`appId: dev.cyberlink.remotedeck`, HTTPS scheme, Obsidian `#05080F` background, mixed content disabled). On a machine with **Node 22 + JDK 17 + Android Studio / SDK**:

```bash
npm ci
npm run build
npm install -D @capacitor/cli @capacitor/core @capacitor/android
npx cap init CyberLink dev.cyberlink.remotedeck --web-dir dist
npx cap add android
npx cap sync android
npx cap open android
```

From Android Studio, choose **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or `./gradlew assembleRelease` inside `android/` with your signing keystore).

## Option C — Trusted Web Activity (TWA) via Bubblewrap
For a lightweight wrapper pointing directly at your deployed HTTPS origin:

```bash
npm install -g @bubblewrap/cli
bubblewrap init --manifest=https://<YOUR_DEPLOYED_DOMAIN>/manifest.webmanifest
bubblewrap build
```

## Option D — Future Native Kotlin Streaming Client (Target Architecture)
For sub-30 ms LAN 1080p60 / 120 FPS streaming on Snapdragon / high-Hz OLED hardware:
- **Video**: `MediaCodec` hardware H.264/HEVC/AV1 decoder paired with `libwebrtc` or DXGI/NVENC-compatible RTP sink rendering to `SurfaceView`.
- **Input**: Unreliable `RTCDataChannel` (`ordered=false, maxRetransmits=0`) for pointer deltas + Android `GameController` / `MotionEvent` capture.
- **Security**: Android Keystore / `EncryptedSharedPreferences` for device credentials and owner-approved pairing tokens.

