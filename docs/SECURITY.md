# CyberLink Android Security Model

## WebView Mixed Content & LAN Cleartext WebSocket (`ws://<LAN-PC>:47800`)

The CyberLink Android app serves its bundled web assets from an `https://localhost` secure context (`server.androidScheme: 'https'`) so that browser APIs requiring a secure context — specifically `navigator.mediaDevices.getUserMedia` (for QR code camera scanning), `navigator.clipboard`, and WebRTC `RTCPeerConnection` — remain fully functional.

Because the CyberLink Windows host on the user's local network listens on a plain LAN WebSocket (`ws://<LAN-PC>:47800`) without a publicly trusted CA certificate, the Android WebView is configured with:

- `android.allowMixedContent: true` and `server.cleartext: true` in `capacitor.config.ts`
- `android:usesCleartextTraffic="true"` in `android/app/src/main/AndroidManifest.xml`

### Why This Is Safe

1. **Application-layer HMAC authentication**: All control and pairing messages over the LAN WebSocket are authenticated using scoped pairing tokens and HMAC verification rather than relying on transport-layer TLS alone.
2. **WebRTC DTLS-SRTP encryption**: Remote screen video, audio, and low-latency input data channels are end-to-end encrypted by WebRTC DTLS/SRTP after signaling completes.
3. **No unauthenticated LAN bridge**: The remote relay server keeps `ALLOW_LAN_BRIDGE=false` and never proxies arbitrary LAN traffic.
4. **Release hardening**: `android.webContentsDebuggingEnabled` is set to `false` for release builds.
