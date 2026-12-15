import fs from 'node:fs'
import path from 'node:path'
import UPNG from 'upng-js'
import type { ImageCodecs } from '../src/engines/image/codecs'
import type { QpdfEngine } from '../src/engines/pdf/qpdf-runner'

function ensureImageData(): void {
  if (typeof globalThis.ImageData === 'undefined') {
    ;(globalThis as Record<string, unknown>).ImageData = class ImageDataNode {
      readonly data: Uint8ClampedArray
      readonly width: number
      readonly height: number
      constructor(
        dataOrWidth: Uint8ClampedArray | number,
        widthOrHeight: number,
        heightMaybe?: number,
      ) {
        if (typeof dataOrWidth === 'number') {
          this.width = dataOrWidth
          this.height = widthOrHeight
          this.data = new Uint8ClampedArray(this.width * this.height * 4)
        } else {
          this.data = dataOrWidth
          this.width = widthOrHeight
          this.height =
            heightMaybe ?? Math.round(dataOrWidth.length / 4 / widthOrHeight)
        }
      }
    }
  }
}

function readNodeModuleBytes(relPath: string): Uint8Array<ArrayBuffer> {
  const full = path.resolve(import.meta.dirname, '../node_modules', relPath)
  const buf = fs.readFileSync(full)
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

function toExactArrayBuffer(view: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (view instanceof ArrayBuffer) return view
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
    return view.buffer as ArrayBuffer
  }
  return view.slice().buffer as ArrayBuffer
}

let cachedImageCodecs: Promise<ImageCodecs> | null = null

export async function getNodeImageCodecs(): Promise<ImageCodecs> {
  if (!cachedImageCodecs) {
    cachedImageCodecs = (async () => {
      ensureImageData()

      const [
        jpegDecMod,
        jpegEncMod,
        pngPkg,
        oxipngPkg,
        webpDecMod,
        webpEncMod,
        resizePkg,
      ] = await Promise.all([
        import('@jsquash/jpeg/decode'),
        import('@jsquash/jpeg/encode'),
        import('@jsquash/png/codec/pkg/squoosh_png.js'),
        import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js'),
        import('@jsquash/webp/decode'),
        import('@jsquash/webp/encode'),
        import('@jsquash/resize/lib/resize/pkg/squoosh_resize.js'),
      ])

      const [
        jpegDecWasm,
        jpegEncWasm,
        pngWasm,
        oxipngWasm,
        webpDecWasm,
        webpEncWasm,
        resizeWasm,
      ] = await Promise.all([
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/png/codec/pkg/squoosh_png_bg.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/webp/codec/dec/webp_dec.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes('@jsquash/webp/codec/enc/webp_enc.wasm'),
        ),
        WebAssembly.compile(
          readNodeModuleBytes(
            '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm',
          ),
        ),
      ])

      await Promise.all([
        jpegDecMod.init(jpegDecWasm),
        jpegEncMod.init(jpegEncWasm),
        pngPkg.default(pngWasm),
        oxipngPkg.default(oxipngWasm),
        webpDecMod.init(webpDecWasm),
        webpEncMod.init(webpEncWasm),
        resizePkg.default(resizeWasm),
      ])

      return {
        decodeJpeg: (buf) =>
          jpegDecMod.default(buf, { preserveOrientation: false }),
        encodeJpeg: async (data, quality) => {
          const out = await jpegEncMod.default(data, {
            quality,
            progressive: true,
            optimize_coding: true,
            quant_table: 3,
            auto_subsample: true,
          })
          return toExactArrayBuffer(new Uint8Array(out))
        },
        decodePng: async (buf) => pngPkg.decode(new Uint8Array(buf)),
        optimisePng: async (buf, level = 2) => {
          const out = oxipngPkg.optimise(
            new Uint8Array(buf),
            level,
            false,
            true,
          )
          return toExactArrayBuffer(out)
        },
        quantizePng: async (data, colors) => {
          const rgba = toExactArrayBuffer(
            new Uint8Array(
              data.data.buffer,
              data.data.byteOffset,
              data.data.byteLength,
            ),
          )
          return toExactArrayBuffer(
            new Uint8Array(UPNG.encode([rgba], data.width, data.height, colors)),
          )
        },
        decodeWebp: (buf) => webpDecMod.default(buf),
        encodeWebp: async (data, quality) => {
          const out = await webpEncMod.default(data, {
            quality,
            method: 4,
            alpha_quality: 90,
          })
          return toExactArrayBuffer(new Uint8Array(out))
        },
        resizeImage: async (data, width, height) => {
          const resized = resizePkg.resize(
            new Uint8Array(
              data.data.buffer,
              data.data.byteOffset,
              data.data.byteLength,
            ),
            data.width,
            data.height,
            width,
            height,
            3,
            true,
            false,
          )
          return new ImageData(new Uint8ClampedArray(resized), width, height)
        },
        decodeAvif: async () => {
          throw new Error('AVIF native Canvas decode not available in Node test')
        },
        encodeAvif: async () => {
          throw new Error('AVIF native Canvas encode not available in Node test')
        },
      }
    })()
  }
  return cachedImageCodecs
}

export function getNodeQpdfEngine(): QpdfEngine {
  const wasmPath = path.resolve(
    import.meta.dirname,
    '../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm',
  )

  return {
    async optimize(inputBuffer, options = {}) {
      const { default: createModule } = await import('@neslinesli93/qpdf-wasm')
      const stderr: string[] = []

      const qpdf = await (
        createModule as unknown as (opts: {
          locateFile: () => string
          noInitialRun?: boolean
          print?: (t: string) => void
          printErr?: (t: string) => void
        }) => Promise<{
          callMain: (args: string[]) => number
          FS: {
            writeFile: (p: string, d: Uint8Array) => void
            readFile: (p: string) => Uint8Array
            unlink: (p: string) => void
          }
        }>
      )({
        locateFile: () => wasmPath,
        noInitialRun: true,
        printErr: (t) => stderr.push(t),
      })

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
        if (options.linearize) args.push('--linearize')
        const code = qpdf.callMain(args)
        if (code !== 0 && code !== 3) {
          throw new Error(`qpdf exited with ${code}: ${stderr.join(' ')}`)
        }
        const out = qpdf.FS.readFile(outputPath)
        return {
          data: toExactArrayBuffer(out),
          warnings: stderr,
        }
      } finally {
        try {
          qpdf.FS.unlink(inputPath)
        } catch {}
        try {
          qpdf.FS.unlink(outputPath)
        } catch {}
      }
    },
  }
}
