# OPERATION ASTRA — CyberLink Progress Checkpoint

Branch: `astra/release-engineering` (base: `main@5b5e509`)
Last updated: 2026-12-22

## Audit findings (baseline `main@5b5e509`)
| Area | Finding | Action |
|---|---|---|
| Build | `npm install` failed (ERESOLVE: esbuild ^0.25 vs vite 8 peer) → CI was red | Fixed (esbuild ^0.28). lint/test/build pass. |
| Host | No real Windows host. "Host" = browser tab `getDisplayMedia` + Python `pyautogui` companion speaking legacy WiFi-Mouse UDP/TCP (1978/1980) with MJPEG fallback | Replace with Electron host (`host/`) — WGC/DXGI capture via Chromium, HW H.264 via Chromium WebRTC, SendInput via koffi. Python companion kept as legacy fallback only. |
| Client | `HostWorkstationViewport` renders a **simulated desktop** (fake terminal/editor/windows); many controls drive simulated state | Replace with real remote video surface + overlays. |
| Security | Server pairing/token logic exists, but signaling is unauthenticated plaintext relay; SDP not authenticated; tokens over cleartext WS on LAN | New protocol: one-time 80-bit pairing secret (QR/code), sealed device secret, mutual HMAC auth, HMAC-sealed signaling (authenticated DTLS fingerprints). `shared/secureChannel.ts` + tests. |
| Android | Only `android/capacitor.config.json`; no native project; no JDK 17+ | Capacitor project + Gradle build with verified Microsoft OpenJDK 21 (portable, `scratch/tools`). |
| Deps | `@google/genai` unused | Removed. |

## Architecture (v2)
```
Phone (Capacitor APK / PWA / browser)              Windows PC (Electron "CyberLink Host")
  src/net  ── ws://PC:47800/signal ───────────────▶  host signaling server (pairing, auth, approval)
           ── or wss://relay/relay (server.ts) ───▶  (host keeps outbound relay socket, optional)
  WebRTC   ◀═ H.264/VP9 video + Opus audio ═══════  capture renderer (desktopCapturer, loopback audio)
           ═▶ "input" (unreliable binary) ════════▶  koffi SendInput injector
           ═▶ "ctrl" (reliable JSON) / "file" ════▶  clipboard, media keys, shortcuts, power (opt-in), files
```
Contracts: `shared/protocol.ts`, `shared/secureChannel.ts`, `src/net/types.ts` (orchestrator-owned).

## Worker ownership (atomic)
| Worker | Owns |
|---|---|
| TITAN/PHANTOM | `host/**` except `host/src/main/input/**` |
| VECTOR | `host/src/main/input/**` |
| NEXUS | `src/net/**` (except types.ts), `server.ts`, `src/utils/networkConfig.ts` |
| OBSIDIAN/SPECTRE | `src/App.tsx`, `src/components/**`, `src/index.css`, `src/styles/**`, `src/ui/**`, `index.html`, `public/**` |
| FORGE | `android/**`, `vite.config.ts`, `Dockerfile`, `.github/**`, `scripts/**`, `.env.example`, package.json `scripts` |
| Orchestrator | `shared/**`, `src/net/types.ts`, `PROGRESS.md`, final integration |

## Verified
- [x] Baseline lint/test/build after dependency fix (15/15 legacy tests)
- [x] `shared/secureChannel.test.ts` 7/7 (pairing, sealing, mutual auth, replay/tamper/reflection, codec, validation, file names)
- [x] Microsoft OpenJDK 21.0.13 downloaded, SHA-256 verified against Microsoft checksum

## Active
- Workers launched for host, input, client net + relay, UI, Android/CI.

## Continuation
1. `git checkout astra/release-engineering && npm install`
2. Check this file's Active list; each worker area is independently buildable.
