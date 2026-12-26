# Contributing to CyberLink

Thank you for helping improve **CyberLink**! Contributions for performance, reliability, security, Android/Windows ergonomics, and documentation are warmly welcomed.

## Development Setup

### Web Client & Relay Server (Node.js >= 22)
```bash
npm install
npm run dev
```

### Windows Host (Electron 35 + Win32 `SendInput`)
```bash
cd host
npm install
npm run build
npm start
```

### Android Client (Capacitor 9)
- Requires **Node.js >= 24** for `@capacitor/cli` v9, **JDK 21**, and **Android SDK**.
```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-android.ps1 -Variant debug
```

## Before Opening a Pull Request

Ensure all checks pass locally:

```bash
# Root client, shared protocol & relay
npm run lint
npm test
npm run build

# Windows host
cd host
npm run lint
npm test
npx tsx --test src/main/input/input.test.ts
npm run build
```

## Engineering Guidelines

- **Preserve the Obsidian UI:** Keep visual changes focused on clarity, responsiveness, and ergonomics.
- **Security First:** Never commit secrets, keystores, `.env` files, or build artifacts (`dist/`, `release-*/`). Maintain least-privilege defaults (`['view', 'input', 'audio']`), fresh mutual HMAC auth, and OS security boundaries (no lock-screen/UAC bypass).
- **Validate All Untrusted Input:** Check every signaling, `ctrl`, `file`, and UDP discovery message strictly at the boundary.
- **Honest Benchmarks Only:** Never fabricate latency, FPS, or hardware-acceleration numbers. Note the exact CPU/GPU/phone used when sharing measurements.
- **Code of Conduct:** By participating, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).
