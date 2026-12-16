# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **413**, please report it privately rather than opening a public issue.

- **Email:** [413@kulesika.in](mailto:413@kulesika.in)
- **What to include:**
  - Description of the vulnerability and its potential impact
  - Steps to reproduce or a minimal proof of concept
  - Affected browser/environment details, if applicable

We will acknowledge receipt within 48 hours and work to address confirmed issues promptly.

## Security Architecture

- **100% Client-Side Processing:** Files never leave the user's browser; there is no backend, telemetry, or analytics.
- **Strict Content Security Policy (CSP):** Configured in `index.html` with `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' blob:`, `object-src 'none'`, and `form-action 'none'`.
- **Isolated Execution:** Compression runs in a dedicated Web Worker with lazy-loaded, self-hosted WASM binaries.
