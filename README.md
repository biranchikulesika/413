# 413: Make it fit...bcz size matters.

**413** (*Four Thirteen*, named after HTTP `413 Content Too Large`) is a minimal, privacy-first, 100% client-side PDF and image compressor.

Target domain: `413.kulesika.in`

## What 413 Does

1. **Compress PDF files** to approach a target size while preserving selectable text, fonts, vector graphics, and document structure.
2. **Compress images** (`JPEG`, `PNG`, `WebP`, and `AVIF` where natively supported by the browser) to approach a target size.

Workflow: **Select file → Set target size → Compress → Download.**

## Engine Evaluation & Choices

### Image Processing

- **JPEG (`@jsquash/jpeg`, MozJPEG · Apache-2.0 / IJG / BSD-3-Clause)**: Superior compression-to-quality ratio over browser Canvas `toBlob('image/jpeg')`, with progressive scans, trellis quantization, and EXIF auto-orientation on decode.
- **PNG (`@jsquash/oxipng` single-threaded + `upng-js` + `@jsquash/png` · Apache-2.0 / MIT)**:
  - Runs OxiPNG lossless optimization first (`squoosh_oxipng` single-threaded WASM, requiring no `SharedArrayBuffer` / COOP-COEP headers).
  - Falls back to `upng-js` palette quantization + OxiPNG when a tighter target size is requested, preserving alpha transparency.
- **WebP (`@jsquash/webp`, libwebp · Apache-2.0 / BSD-3-Clause)**: Consistent quality-controlled WebP encoding across desktop and mobile browsers (with SIMD detection).
- **Resizing (`@jsquash/resize`, Lanczos3 · Apache-2.0)**: Used only when quality/palette optimization hits its perceptual floor.
- **AVIF & HEIC**:
  - **AVIF**: Uses native `createImageBitmap` + `OffscreenCanvas.convertToBlob({ type: 'image/avif' })` when supported by the browser, avoiding an ~8.4 MB WASM binary. Browsers without native AVIF encoding display a clear compatibility notice.
  - **HEIC**: Intentionally unsupported; most browsers lack native HEIC decode/encode, and bundling a `libheif` WASM codec introduces multi-megabyte downloads and LGPL/HEVC licensing caveats.

### PDF Processing

- **Ghostscript WASM / MuPDF WASM**: Evaluated and **excluded** due to **AGPL-3.0** copyleft licensing obligations and ~14–16 MB WASM bundle sizes.
- **QPDF WASM (`@neslinesli93/qpdf-wasm` · ISC / Apache-2.0)** + **`pdf-lib` (MIT)** + **MozJPEG (`@jsquash/jpeg`)**:
  1. **Stage 1 (Lossless structural pass)**: QPDF compacts object streams (`--object-streams=generate`), recompresses Flate streams (`--compression-level=9 --recompress-flate`), and strips redundant data with zero quality loss.
  2. **Stage 2 (Non-destructive embedded image pass)**: If Stage 1 still exceeds the target size, `pdf-lib` extracts eligible embedded `/DCTDecode` and `/FlateDecode` RGB/Gray images (preserving `/SMask` alpha masks, text, fonts, and vector graphics) and re-encodes them with MozJPEG, followed by a QPDF repack pass.
  3. **Quality & functionality preservation**: If a text/vector-heavy PDF cannot reach the target size without rasterizing pages and destroying selectable text, 413 stops at the best valid non-destructive result and explains why.

## Architecture & Privacy

- **Zero backend, zero network uploads**: All file reading, magic-byte signature detection, compression, and downloading run inside the browser.
- **UI-independent engines**: `src/engines/` has zero React dependencies; `image/` and `pdf/` are separate modules.
- **Session orchestration hook**: `src/hooks/useCompressionSession.ts` isolates worker lifecycle, caching, debounced speculative pre-compression, and file inspection from `src/App.tsx`.
- **Dedicated Web Worker + lazy WASM loading**: Initial page load downloads ~286 kB JS (no WASM). Each WASM module is loaded on demand inside the Web Worker.
- **Cancellation & memory cleanup**: Cancelling an active job terminates the Web Worker immediately (`worker.terminate()`), releasing WASM heap memory at once; Emscripten virtual files and `blob:` object URLs are explicitly cleaned up.
- **Strict Content Security Policy**: Configured in `index.html` with `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' blob:`, `object-src 'none'`, `form-action 'none'`.

## Development & Verification

```bash
npm install
npm run dev      # Local dev server
npm run build    # Type-check + static production build in dist/
npm run lint     # oxlint
npm test         # Vitest unit, real-WASM integration, PDF.js text-retention & privacy audit
```

## Static Hosting Deployment

`npm run build` outputs a self-contained static site in `dist/` with no provider-specific SDKs. It deploys directly to Cloudflare Pages, Vercel, Netlify, Render, Railway, or Nginx.

Ensure your web server serves `.wasm` files with `Content-Type: application/wasm`. For Nginx:

```nginx
server {
  listen 80;
  server_name 413.kulesika.in;
  root /var/www/413/dist;
  index index.html;

  include /etc/nginx/mime.types;
  types {
    application/wasm wasm;
  }

  location / {
    try_files $uri $uri/ /index.html;
  }
}
```
