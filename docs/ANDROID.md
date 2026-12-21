# CyberLink Native Android Packaging & Architecture

The native Android project lives in `android/` and is configured via `capacitor.config.ts` (`appId: dev.cyberlink.remote`, `appName: CyberLink`, `webDir: dist`, HTTPS scheme with mixed-content & LAN cleartext enabled for `ws://<LAN-PC>:47800` — see `docs/SECURITY.md`).

> Note: `package-lock.json` is the canonical lockfile for `npm ci` and CI/CD workflows (replacing legacy `bun.lock`).

## Prerequisites

- **Node.js 22+** (or 24) with `npm ci`
- **JDK 21** (`JAVA_HOME` pointing to OpenJDK 21)
- **Android SDK** (`compileSdk 36`, `targetSdk 36`, `minSdk 26`, `build-tools 36.x`)

## Build Commands

```powershell
# Sync web dist into android/
npm run android:sync

# Build debug APK (sets JAVA_HOME automatically via scripts/build-android.ps1)
npm run android:apk

# Build signed release APK + AAB (requires android/keystore.properties or ANDROID_KEYSTORE_* env vars)
npm run android:release
```

Direct Gradle usage:

```powershell
cd android
.\gradlew.bat assembleDebug
.\gradlew.bat assembleRelease bundleRelease
```

## Signing Configuration

`android/app/build.gradle` reads release signing credentials from either:
1. `android/keystore.properties` (gitignored): `storeFile`, `storePassword`, `keyAlias`, `keyPassword`
2. Environment variables: `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

If neither is present, `assembleRelease` produces an unsigned APK.
