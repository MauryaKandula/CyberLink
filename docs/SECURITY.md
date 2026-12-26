# CyberLink Android Security Model (`v1.2.0`)

## WebView Mixed Content & LAN Cleartext WebSocket (`ws://<LAN-PC>:47800`)

The CyberLink Android app serves its bundled web assets from an `https://localhost` secure context (`server.androidScheme: 'https'`) so that browser APIs requiring a secure context — specifically `navigator.mediaDevices.getUserMedia` (for QR code camera scanning), `navigator.clipboard`, and WebRTC `RTCPeerConnection` — remain fully functional.

Because the CyberLink Windows host on the user's local network listens on a plain LAN WebSocket (`ws://<LAN-PC>:47800`) without a publicly trusted CA certificate, the Android WebView is configured with:

- `android.allowMixedContent: true` and `server.cleartext: true` in `capacitor.config.ts`
- `android:usesCleartextTraffic="true"` in `android/app/src/main/AndroidManifest.xml`

### Security Protections in Place
1. **End-to-End Authenticated Signaling:** All post-auth SDP/ICE messages over LAN or relay WebSockets are wrapped in `SecureSignalChannel` (monotonic sequence + direction-separated HMAC-SHA256) keyed from the paired device secret.
2. **WebRTC DTLS-SRTP Encryption:** Remote screen video, audio, and low-latency data channels are encrypted end-to-end by DTLS/SRTP.
3. **Hardware-Backed Credential Storage (`SecureVaultPlugin`):** Device secrets are encrypted at rest with `AndroidKeyStore` AES-256-GCM (`android:allowBackup="false"`). Legacy plaintext keys are wiped once encrypted migration completes.
4. **Post-Auth DHCP Discovery Persistence:** UDP `47801` discovery announcements are validated (`port 1..65535`) and never persisted to saved hosts until mutual HMAC host authentication (`auth.ok`) succeeds.
5. **Release Hardening:** `android.webContentsDebuggingEnabled` is `false`.
