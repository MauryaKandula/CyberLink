## Summary
<!-- Briefly describe what this PR changes and why. -->

## Type of Change
- [ ] Bug fix
- [ ] Performance / latency optimization
- [ ] Connection reliability / reconnect
- [ ] Security hardening
- [ ] Android / Windows host enhancement
- [ ] Documentation / legal / CI

## Verification Checklist
- [ ] `npm run lint` passes (root)
- [ ] `npm test` passes (root)
- [ ] `npm run build` passes (root)
- [ ] `cd host && npm run lint && npm test && npm run build` passes (if touching `host/` or `shared/`)
- [ ] Android APK builds cleanly (if touching `android/` or Capacitor plugins)
- [ ] No secrets, keystores, or build outputs committed
- [ ] Security boundaries preserved (explicit pairing, revocable trust, no OS bypass)
