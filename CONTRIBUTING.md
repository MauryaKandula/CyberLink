# Contributing to CYBERDECK 2077

Thank you for helping improve this open-source project!

## Development Setup

```bash
npm install
npm run dev
```

## Before Opening a Pull Request

Please make sure all checks pass locally:

```bash
npm run lint
npm test
npm run build
python3 -m py_compile companion/wifi_mouse_server.py
```

## Guidelines

- Keep protocol encoding/parsing and coordinate math in pure modules under `src/utils/` with unit tests in `*.test.ts`.
- Never commit secrets, `.env` files, or generated build outputs (`dist/`, `dev-dist/`).
- Validate all untrusted network inputs on the server side (`server.ts` and `companion/wifi_mouse_server.py`).
- Keep UI controls accessible with clear labels and keyboard/touch-friendly hit targets.
