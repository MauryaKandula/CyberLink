# CyberLink Architecture, Streaming Engine & Deployment Operations

## 1. Real-Time Streaming Evaluation (PHANTOM)

| Architecture | Target Latency (LAN) | Codec / Hardware Path | Status in Repo |
| :--- | :--- | :--- | :--- |
| **MJPEG over HTTP (`1979`)** | ~60–150 ms | CPU JPEG encode/decode | Optional fallback in `companion/wifi_mouse_server.py --enable-screen` |
| **WebRTC (`RTCPeerConnection` + `RTCDataChannel`)** | **15–45 ms** | Browser hardware H.264/VP9/AV1 where supported; STUN/TURN via `ICE_SERVERS` | Implemented in `src/utils/webrtcClient.ts` + `/ws` signaling in `server.ts` |
| **Native Windows Capture (DXGI + NVENC H.264/HEVC)** | **< 20–30 ms** | NVIDIA RTX NVENC → RTP/WebRTC → Android `MediaCodec` | Target native architecture (requires Windows host + RTX GPU; not built in Linux container) |

### Adaptive Quality Profiles (`src/utils/astraEngine.ts`)
- **Auto Adaptive**: Switches between `720p30 Saver` (high RTT > 120 ms or > 4% loss), `1080p60 Crisp` (normal LAN/Wi-Fi), and `1080p120 High-Hz` (RTT <= 20 ms & < 0.5% loss).
- All stats shown in **Deck & Sync** come directly from `RTCPeerConnection.getStats()` and WS `ping`/`pong` RTT — zero simulated benchmarks.

## 2. Security Architecture (SENTINEL)
- **Ephemeral Pairing**: 6-digit single-use codes (`crypto.randomInt`) with 5-minute TTL.
- **Opaque Session Tokens**: `crypto.randomBytes(24)` hashed with SHA-256 on the server (`crypto.timingSafeEqual` verification), held strictly in browser JS memory (never `localStorage`).
- **Scoped Permissions**: `input`, `screen`, `clipboard`, `files`, `power`.
- **Revocation**: Single-device revoke and **End All Sessions** panic control broadcast `session:revoked` to active rooms.
- **Rate Limiting**: Sliding-window per-IP rate limiting on pairing code and approval routes.
- **Public Demo Isolation**: Set `ALLOW_LAN_BRIDGE=false` on public internet deployments so UDP/TCP forwarding is completely disabled.

## 3. Rollback & Recovery Procedure (FORGE)
1. **Container / Cloud Run**: Roll back immediately to the previous immutable image digest / revision via your cloud console or CLI.
2. **Git**: Revert to the last tagged release (`git revert <commit>` or `git checkout <tag>`), run `npm ci && npm run lint && npm test && npm run build`, and redeploy.
3. **Health Verification**: Confirm `GET /api/health` returns `{"status":"ok",...}` and `lanBridgeEnabled: false` for public internet deployments.
