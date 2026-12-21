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

- The Node.js bridge (`server.ts`) validates IPv4 target addresses, restricts UDP/TCP forwarding to approved protocol ports, blocks loopback and cloud metadata addresses (`127.0.0.0/8`, `169.254.169.254`, `0.0.0.0`), caps room/socket counts, enforces WebSocket payload limits, and verifies `screen:frame` image data URLs.
- When deploying publicly on the internet, set `ALLOW_LAN_BRIDGE=false`.
- The optional Python receiver (`companion/wifi_mouse_server.py`) should only be run on trusted private LANs and disables remote OS power commands unless `--allow-power` is explicitly supplied.
