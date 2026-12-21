# Security Policy

## Supported Versions

Only the latest release on the default branch receives security fixes.

## Reporting a Vulnerability

Please do **not** open a public issue for security vulnerabilities. Instead, report them privately via GitHub Security Advisories or contact the repository maintainer directly.

Include:
- Steps to reproduce
- Affected component (`server.ts`, frontend, or `companion/wifi_mouse_server.py`)
- Potential impact and any suggested remediation

## Operational Security Model

- **Pairing authentication is enabled by default (`REQUIRE_PAIRING_AUTH=true`)**: Real LAN dispatch (`protocol:dispatch`, UDP `cursor:move`), `clipboard:sync`, `file:transfer`, and `screen:frame` require a valid SHA-256-hashed opaque pairing token checked via `crypto.timingSafeEqual` with scoped permissions (`input`, `screen`, `clipboard`, `files`, `power`).
- **QR Pairing Privacy**: Generated QR links place single-use 6-digit pairing codes in the URL fragment (`#pair=...&code=...`), which browsers do not transmit in HTTP requests, access logs, or `Referer` headers. The client strips the fragment immediately upon parsing.
- **Public Deployment Isolation (`ALLOW_LAN_BRIDGE=false`)**: Disabled by default so public servers never forward UDP/TCP packets to LAN IPv4 targets and never return fabricated LAN discovery results.
- **Same-Origin CORS Default**: When `CORS_ORIGIN` is unset, only same-origin requests are accepted; wildcards (`*`) are ignored and unlisted cross-origin `/api/*` requests receive `403`.
- **Optional TURN Relay**: No fake credentials are generated. Use `TURN_URLS` + `TURN_SHARED_SECRET` (RFC 5766 HMAC-SHA1 time-limited credentials, `TURN_TTL_SECONDS=3600`) when deploying coturn.
- **Target Validation**: The Node.js bridge validates IPv4 target addresses, restricts UDP/TCP forwarding to approved protocol ports, blocks loopback and cloud metadata addresses (`127.0.0.0/8`, `169.254.169.254`, `0.0.0.0`), caps room/socket counts, enforces WebSocket payload limits, rate-limits pairing/discovery/touch routes, and verifies `screen:frame` image data URLs.
- **Companion Receiver**: `companion/wifi_mouse_server.py` enforces optional pairing tokens across TCP `1978`, UDP `1980`, and HTTP `1979`, disables remote OS power commands unless `--allow-power` is explicitly supplied, and scopes CORS strictly to `--allowed-origin` when set.

