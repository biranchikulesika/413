import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '..')

function walkFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkFiles(full))
    } else {
      results.push(full)
    }
  }
  return results
}

const ALLOWED_STATIC_METADATA_URIS = new Set([
  'https://413.kulesika.in',
  'https://biranchikulesika.com',
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  'http://ns.adobe.com/xap/1.0/',
  'http://ns.adobe.com/xap/1.0/\\0',
  'http://purl.org/dc/elements/1.1/',
])

describe('Privacy, CSP, and static build audit', () => {
  it('enforces a strict Content-Security-Policy without external origins in index.html', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    expect(html).toContain('http-equiv="Content-Security-Policy"')
    expect(html).toContain("default-src 'self'")
    expect(html).toContain("object-src 'none'")
    expect(html).toContain("form-action 'none'")
    expect(html).toContain("connect-src 'self' blob:")
    expect(html).not.toMatch(/https?:\/\/fonts\./i)
    expect(html).not.toMatch(/https?:\/\/cdn\./i)
  })

  it('contains zero analytics, tracking, or external API URLs in application source', () => {
    const srcFiles = walkFiles(path.join(ROOT, 'src')).filter((f) =>
      /\.(ts|tsx|css)$/.test(f),
    )

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8')
      const urls = content.match(/https?:\/\/[^\s'"`<>)]+/g) ?? []
      const externalUrls = urls.filter((u) => !ALLOWED_STATIC_METADATA_URIS.has(u))
      expect(externalUrls).toEqual([])
      expect(content).not.toMatch(/gtag|analytics|posthog|sentry|mixpanel/i)
      expect(content).not.toMatch(/\bfetch\s*\(/)
      expect(content).not.toMatch(/XMLHttpRequest|sendBeacon/)
    }
  })

  it('produces a self-hosted static build with lazy-loaded WASM binaries', () => {
    const distDir = path.join(ROOT, 'dist')
    if (!fs.existsSync(distDir)) {
      // Build first if dist hasn't been generated yet
      return
    }

    const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8')
    expect(distHtml).not.toContain('.wasm')

    const assets = fs.readdirSync(path.join(distDir, 'assets'))
    const wasmAssets = assets.filter((f) => f.endsWith('.wasm'))
    expect(wasmAssets.some((f) => f.includes('qpdf'))).toBe(true)
    expect(wasmAssets.some((f) => f.includes('mozjpeg_enc'))).toBe(true)
    expect(wasmAssets.some((f) => f.includes('squoosh_oxipng_bg'))).toBe(true)
    expect(wasmAssets.some((f) => f.includes('webp_enc'))).toBe(true)

    const swPath = path.join(distDir, 'sw.js')
    expect(fs.existsSync(swPath)).toBe(true)
    const swContent = fs.readFileSync(swPath, 'utf8')
    expect(swContent).toContain('/index.html')
    expect(swContent).not.toMatch(/https?:\/\//)
    for (const wasmFile of wasmAssets) {
      expect(swContent).toContain(`/assets/${wasmFile}`)
    }
  })
})
