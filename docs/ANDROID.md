# CyberLink Native Android Packaging & Architecture (`v1.2.0`)

The native Android project lives in `android/` and is configured via `capacitor.config.ts` (`appId: dev.cyberlink.remote`, `appName: CyberLink`, `webDir: dist`, `versionCode 5`, `versionName "1.2.0"`, HTTPS scheme with mixed-content & LAN cleartext enabled for `ws://<LAN-PC>:47800` — see [docs/SECURITY.md](SECURITY.md)).

## Native Plugins Included
- **`SecureVaultPlugin.java`:** Hardware-backed `AndroidKeyStore` AES-256-GCM credential vault with seamless migration from `@capacitor/preferences`.
- **`LanDiscoveryPlugin.java`:** Background-thread UDP `47801` broadcast discovery client for automatic DHCP IP recovery.
- **`MainActivity.java`:** Unlocks peak display refresh rate (e.g. 120 Hz on Galaxy S24 Ultra), short-edge cutout fullscreen, and `WebView.RENDERER_PRIORITY_IMPORTANT`.

## Prerequisites
- **Node.js `>= 24`** for `@capacitor/cli` v9 (`npx cap sync android`)
- **JDK 21** (`JAVA_HOME`)
- **Android SDK** (`compileSdk 37`, `targetSdk 36`, `minSdk 26`, `build-tools 36.0.0` / `37.0.0`)

## Build Commands
```powershell
# Build debug APK (auto-detects JDK 21 & Android SDK)
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant debug

# Build release APK + AAB (requires android/keystore.properties or ANDROID_KEYSTORE_* env vars)
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant release
```

## Signing Configuration
`android/app/build.gradle` reads release signing credentials from either:
1. `android/keystore.properties` (gitignored): `storeFile`, `storePassword`, `keyAlias`, `keyPassword`
2. Environment variables: `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

If neither is present, `assembleRelease` / `bundleRelease` produce unsigned artifacts (and `assembleDebug` produces a sideloadable debug-signed APK).
