# Security Policy

## Supported Versions

Only the latest release (`v1.2.0`) on the release/default branch receives security fixes.

## Reporting a Vulnerability

Please do **not** open a public issue for security vulnerabilities. Report them privately via GitHub Security Advisories or contact the repository maintainer directly.

Include:
- Steps to reproduce
- Affected component (`host/`, `shared/`, `src/`, `server.ts`, or `android/`)
- Potential impact and any suggested remediation

## CyberLink v1.2.0 Security Architecture

- **One-Time 80-Bit Pairing Secret:** Crockford base32 (`XXXX-XXXX-XXXX-XXXX`), single-use, 5-minute TTL, auto-rotates after 5 failed attempts. QR pairing links carry secrets only in the URL fragment (`#pair=...`), which browsers omit from HTTP requests, access logs, and `Referer` headers.
- **Sealed Device Secrets & DPAPI Storage:** Pairing derives an ephemeral sealing key via HKDF and encrypts a fresh 256-bit device secret with XChaCha20-Poly1305. On Windows, device secrets are encrypted at rest via Electron `safeStorage` (Windows DPAPI).
- **Least-Privilege Defaults:** Newly paired devices receive `DEFAULT_PERMISSIONS = ['view', 'input', 'audio']`. Clipboard sync, file transfers, and power actions (`lock`, `sleep`, `restart`, `shutdown`) are **not** granted by default and must be explicitly enabled per device by the PC owner.
- **Opt-In Persistent Unattended Access:** Disabled by default. The PC owner can explicitly opt in per device during pairing or in **Host Dashboard → Devices**. Every connection still performs fresh mutual HMAC authentication and can be revoked immediately.
- **Replay Protection & Session Expiration:** Every post-auth signaling envelope (`SDP` / `ICE`) is authenticated with direction-separated HMAC-SHA256 and strictly increasing sequence numbers (`SecureSignalChannel`), protecting DTLS fingerprints end-to-end even over an untrusted relay. Authenticated sessions enforce a server-side TTL (default 24 hours).
- **CORS & Origin Hardening:** Host HTTP endpoints (`/api/host`, `/api/ice`) and WebSocket `/signal` reject untrusted public origins with `403`, allowing only same-origin, `capacitor://localhost`, and private RFC1918 LAN origins (no wildcard `*`).
- **Rendezvous Relay Isolation (`server.ts`):** Enforces TOFU `hostKey` registration (preventing host impersonation), 64 KiB frame limits, per-IP connection/message rate limits, idle timeouts, and RFC 5766 HMAC-SHA1 ephemeral TURN credentials (`TURN_SHARED_SECRET`). A compromised relay cannot impersonate an authorized device or terminate E2E session authentication.
- **Safe File Transfers:** Inbound `file` channel sanitizes filenames, blocks executable/script extensions (`BLOCKED_FILE_EXT`), enforces a 512 MiB cap, writes atomically to `Downloads\CyberLink`, and never executes received files.
- **Android Hardening:** `android:allowBackup="false"`, `webContentsDebuggingEnabled: false`, and `AndroidKeyStore` AES-256-GCM credential encryption via the native `SecureVault` plugin (`SecureVaultPlugin.java`). See [docs/SECURITY.md](docs/SECURITY.md) for the WebView mixed-content LAN WebSocket model.
- **OS Security Boundaries:** CyberLink does **not** bypass Windows lock screens, UAC prompts, or secure desktops. Emergency disconnect is always available via `Ctrl+Alt+Shift+X`, the always-on-top `setContentProtection(true)` overlay pill, or the system tray menu.
