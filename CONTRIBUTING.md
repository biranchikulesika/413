# Contributing to 413

Thank you for your interest in contributing to **413**!

## Getting Started

1. Fork the repository and create a branch from `main`.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the development server:
   ```bash
   npm run dev
   ```

## Quality & CI Checks

Before opening a pull request, please ensure all checks pass locally:

```bash
npm run lint     # oxlint
npm run build    # TypeScript type-check + Vite production build
npm test         # Vitest unit, WASM integration, and privacy/CSP audit
```

## Guidelines

- Keep `src/engines/` UI-independent (no React imports).
- Preserve the zero-backend, zero-telemetry privacy guarantee (verified by `tests/privacy-build-audit.test.ts`).
- Keep changes focused and well-tested.

## Contact

For questions or security-related matters, reach out at [413@kulesika.in](mailto:413@kulesika.in).
