import { CompressionError } from '../types'

export interface QpdfRunResult {
  data: ArrayBuffer
  warnings: string[]
}

export interface QpdfEngine {
  optimize(
    inputBuffer: ArrayBuffer,
    options?: { linearize?: boolean },
  ): Promise<QpdfRunResult>
}

interface QpdfRuntimeModule {
  callMain(args: string[]): number
  FS: {
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string): Uint8Array
    unlink(path: string): void
  }
}

type QpdfModuleFactory = (opts: {
  locateFile: () => string
  print?: (text: string) => void
  printErr?: (text: string) => void
  noInitialRun?: boolean
}) => Promise<QpdfRuntimeModule>

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer
  }
  return bytes.slice().buffer as ArrayBuffer
}

function classifyQpdfError(
  logs: string[],
  err: unknown,
): CompressionError {
  const combined = `${logs.join('\n')} ${err instanceof Error ? err.message : String(err)}`
  if (/password|encrypt|incorrect password|cannot decrypt/i.test(combined)) {
    return new CompressionError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Remove the password before compressing.',
      'validation',
    )
  }
  if (/memory|out of bounds|abort|oom/i.test(combined)) {
    return new CompressionError(
      'INSUFFICIENT_MEMORY',
      'Browser ran out of memory while optimizing this PDF. Try a smaller document or close other tabs.',
      'resource',
    )
  }
  if (
    /damaged|corrupt|not a pdf|xref|startxref|trailer|unexpected eof|syntax/i.test(
      combined,
    )
  ) {
    return new CompressionError(
      'CORRUPTED_FILE',
      'This PDF appears damaged or malformed and could not be parsed safely.',
      'validation',
    )
  }
  return new CompressionError(
    'COMPRESSION_FAILED',
    'Could not optimize this PDF structure. The file may use unsupported PDF features.',
    'processing',
  )
}

function resolveQpdfFactory(mod: unknown): QpdfModuleFactory | null {
  if (typeof mod === 'function') return mod as QpdfModuleFactory
  if (mod && typeof mod === 'object') {
    const rec = mod as { default?: unknown }
    if (typeof rec.default === 'function') {
      return rec.default as QpdfModuleFactory
    }
    if (rec.default && typeof rec.default === 'object') {
      const inner = rec.default as { default?: unknown }
      if (typeof inner.default === 'function') {
        return inner.default as QpdfModuleFactory
      }
    }
  }
  return null
}

let cachedQpdfFactory: Promise<{
  createModule: QpdfModuleFactory
  wasmUrl: string
}> | null = null

async function loadQpdfFactory() {
  if (!cachedQpdfFactory) {
    cachedQpdfFactory = (async () => {
      try {
        const [qpdfMod, { default: wasmUrl }] = await Promise.all([
          import('@neslinesli93/qpdf-wasm'),
          import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'),
        ])
        const createModule = resolveQpdfFactory(qpdfMod)
        if (!createModule) {
          throw new Error('QPDF module factory export not found')
        }
        return {
          createModule,
          wasmUrl,
        }
      } catch (err) {
        cachedQpdfFactory = null
        const detail = err instanceof Error ? err.message : String(err)
        throw new CompressionError(
          'WASM_LOAD_FAILED',
          `Failed to load the local PDF compression module (${detail}). Refresh and try again.`,
          'processing',
        )
      }
    })()
  }
  return cachedQpdfFactory
}

export function createBrowserQpdfEngine(wasmUrlOverride?: string): QpdfEngine {
  return {
    async optimize(inputBuffer, options = {}) {
      let createModule: QpdfModuleFactory
      let wasmUrl: string
      if (wasmUrlOverride) {
        const mod = await import('@neslinesli93/qpdf-wasm')
        const resolved = resolveQpdfFactory(mod)
        if (!resolved) {
          throw new CompressionError(
            'WASM_LOAD_FAILED',
            'Failed to initialize the local QPDF WebAssembly engine.',
            'processing',
          )
        }
        createModule = resolved
        wasmUrl = wasmUrlOverride
      } else {
        const loaded = await loadQpdfFactory()
        createModule = loaded.createModule
        wasmUrl = loaded.wasmUrl
      }
      const stdout: string[] = []
      const stderr: string[] = []

      let qpdf: QpdfRuntimeModule
      try {
        qpdf = await createModule({
          locateFile: () => wasmUrl,
          noInitialRun: true,
          print: (text) => stdout.push(text),
          printErr: (text) => stderr.push(text),
        })
      } catch (err) {
        throw new CompressionError(
          'WASM_LOAD_FAILED',
          `Failed to initialize the local QPDF WebAssembly engine (${err instanceof Error ? err.message : String(err)}).`,
          'processing',
        )
      }

      const inputPath = '/input.pdf'
      const outputPath = '/output.pdf'

      try {
        qpdf.FS.writeFile(inputPath, new Uint8Array(inputBuffer))

        const args = [
          inputPath,
          outputPath,
          '--object-streams=generate',
          '--compression-level=9',
          '--recompress-flate',
        ]
        if (options.linearize) {
          args.push('--linearize')
        }

        let exitCode = 0
        try {
          exitCode = qpdf.callMain(args)
        } catch (err) {
          throw classifyQpdfError(stderr, err)
        }

        // QPDF exit codes: 0 = success, 3 = success with warnings, 2 = error
        if (exitCode !== 0 && exitCode !== 3) {
          throw classifyQpdfError(stderr, new Error(`qpdf exit code ${exitCode}`))
        }

        const outBytes = qpdf.FS.readFile(outputPath)
        if (!outBytes || outBytes.byteLength === 0) {
          throw classifyQpdfError(
            stderr,
            new Error('qpdf produced an empty output file'),
          )
        }

        return {
          data: toExactArrayBuffer(outBytes),
          warnings: stderr,
        }
      } finally {
        try {
          qpdf.FS.unlink(inputPath)
        } catch {
          // ignore cleanup failure
        }
        try {
          qpdf.FS.unlink(outputPath)
        } catch {
          // ignore cleanup failure
        }
      }
    },
  }
}
