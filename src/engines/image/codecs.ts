import type { ProgressCallback } from '../types'
import { CompressionError } from '../types'

export interface ImageCodecs {
  decodeJpeg(buffer: ArrayBuffer): Promise<ImageData>
  encodeJpeg(data: ImageData, quality: number): Promise<ArrayBuffer>
  decodePng(buffer: ArrayBuffer): Promise<ImageData>
  optimisePng(buffer: ArrayBuffer, level?: number): Promise<ArrayBuffer>
  quantizePng(data: ImageData, colors: number): Promise<ArrayBuffer>
  decodeWebp(buffer: ArrayBuffer): Promise<ImageData>
  encodeWebp(data: ImageData, quality: number): Promise<ArrayBuffer>
  resizeImage(
    data: ImageData,
    width: number,
    height: number,
  ): Promise<ImageData>
  decodeAvif(buffer: ArrayBuffer): Promise<ImageData>
  encodeAvif(data: ImageData, quality: number): Promise<ArrayBuffer>
}

function toExactArrayBuffer(view: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (view instanceof ArrayBuffer) return view
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
    return view.buffer as ArrayBuffer
  }
  return view.slice().buffer as ArrayBuffer
}

function ensureImageDataClass(): void {
  if (typeof globalThis.ImageData === 'undefined') {
    ;(globalThis as Record<string, unknown>).ImageData = class ImageDataPolyfill {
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

function wrapWasmLoadError(codecName: string, err: unknown): CompressionError {
  const detail = err instanceof Error ? err.message : String(err)
  return new CompressionError(
    'WASM_LOAD_FAILED',
    `Failed to load the local ${codecName} compression module (${detail}). Refresh and try again.`,
    'processing',
  )
}

let mozjpegDecodeReady: Promise<
  (buffer: ArrayBuffer, opts?: { preserveOrientation?: boolean }) => Promise<ImageData>
> | null = null

let mozjpegEncodeReady: Promise<
  (data: ImageData, opts?: Record<string, unknown>) => Promise<ArrayBuffer>
> | null = null

let pngDecodeReady: Promise<(bytes: Uint8Array) => ImageData> | null = null
let oxipngReady: Promise<
  (
    data: Uint8Array,
    level: number,
    interlace: boolean,
    optimizeAlpha: boolean,
  ) => Uint8Array
> | null = null

let webpDecodeReady: Promise<(buffer: ArrayBuffer) => Promise<ImageData>> | null =
  null
let webpEncodeReady: Promise<
  (data: ImageData, opts?: Record<string, unknown>) => Promise<ArrayBuffer>
> | null = null

let resizeReady: Promise<
  (
    input: Uint8Array,
    inW: number,
    inH: number,
    outW: number,
    outH: number,
    typIdx: number,
    premultiply: boolean,
    linearRGB: boolean,
  ) => Uint8ClampedArray
> | null = null

let upngReady: Promise<typeof import('upng-js')> | null = null

async function getMozjpegDecoder() {
  if (!mozjpegDecodeReady) {
    mozjpegDecodeReady = (async () => {
      try {
        ensureImageDataClass()
        const [{ default: decode, init }, { default: wasmUrl }] =
          await Promise.all([
            import('@jsquash/jpeg/decode'),
            import('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm?url'),
          ])
        await init({ locateFile: () => wasmUrl })
        return decode
      } catch (err) {
        mozjpegDecodeReady = null
        throw wrapWasmLoadError('JPEG decoder', err)
      }
    })()
  }
  return mozjpegDecodeReady
}

async function getMozjpegEncoder() {
  if (!mozjpegEncodeReady) {
    mozjpegEncodeReady = (async () => {
      try {
        ensureImageDataClass()
        const [{ default: encode, init }, { default: wasmUrl }] =
          await Promise.all([
            import('@jsquash/jpeg/encode'),
            import('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url'),
          ])
        await init({ locateFile: () => wasmUrl })
        return encode
      } catch (err) {
        mozjpegEncodeReady = null
        throw wrapWasmLoadError('JPEG encoder', err)
      }
    })()
  }
  return mozjpegEncodeReady
}

async function getPngDecoder() {
  if (!pngDecodeReady) {
    pngDecodeReady = (async () => {
      try {
        ensureImageDataClass()
        const [pkg, { default: wasmUrl }] = await Promise.all([
          import('@jsquash/png/codec/pkg/squoosh_png.js'),
          import('@jsquash/png/codec/pkg/squoosh_png_bg.wasm?url'),
        ])
        await pkg.default(wasmUrl)
        return pkg.decode
      } catch (err) {
        pngDecodeReady = null
        throw wrapWasmLoadError('PNG decoder', err)
      }
    })()
  }
  return pngDecodeReady
}

async function getOxipngOptimiser() {
  if (!oxipngReady) {
    oxipngReady = (async () => {
      try {
        // Always load the single-threaded OxiPNG WASM module so static hosts
        // never need COOP/COEP SharedArrayBuffer headers.
        const [pkg, { default: wasmUrl }] = await Promise.all([
          import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js'),
          import('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url'),
        ])
        await pkg.default(wasmUrl)
        return pkg.optimise
      } catch (err) {
        oxipngReady = null
        throw wrapWasmLoadError('OxiPNG optimizer', err)
      }
    })()
  }
  return oxipngReady
}

async function getWebpDecoder() {
  if (!webpDecodeReady) {
    webpDecodeReady = (async () => {
      try {
        ensureImageDataClass()
        const [{ default: decode, init }, { default: wasmUrl }] =
          await Promise.all([
            import('@jsquash/webp/decode'),
            import('@jsquash/webp/codec/dec/webp_dec.wasm?url'),
          ])
        await init({ locateFile: () => wasmUrl })
        return decode
      } catch (err) {
        webpDecodeReady = null
        throw wrapWasmLoadError('WebP decoder', err)
      }
    })()
  }
  return webpDecodeReady
}

async function getWebpEncoder() {
  if (!webpEncodeReady) {
    webpEncodeReady = (async () => {
      try {
        ensureImageDataClass()
        const [{ simd }, webpEncodeMod] = await Promise.all([
          import('wasm-feature-detect'),
          import('@jsquash/webp/encode'),
        ])
        const useSimd = await simd()
        if (useSimd) {
          const { default: wasmUrl } = await import(
            '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url'
          )
          await webpEncodeMod.init({ locateFile: () => wasmUrl })
        } else {
          const { default: wasmUrl } = await import(
            '@jsquash/webp/codec/enc/webp_enc.wasm?url'
          )
          await webpEncodeMod.init({ locateFile: () => wasmUrl })
        }
        return webpEncodeMod.default
      } catch (err) {
        webpEncodeReady = null
        throw wrapWasmLoadError('WebP encoder', err)
      }
    })()
  }
  return webpEncodeReady
}

async function getResizer() {
  if (!resizeReady) {
    resizeReady = (async () => {
      try {
        ensureImageDataClass()
        const [pkg, { default: wasmUrl }] = await Promise.all([
          import('@jsquash/resize/lib/resize/pkg/squoosh_resize.js'),
          import('@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm?url'),
        ])
        await pkg.default(wasmUrl)
        return pkg.resize
      } catch (err) {
        resizeReady = null
        throw wrapWasmLoadError('image resizer', err)
      }
    })()
  }
  return resizeReady
}

async function getUpng() {
  if (!upngReady) {
    upngReady = import('upng-js')
  }
  return upngReady
}

let avifEncodeSupport: Promise<boolean> | null = null

export async function supportsNativeAvifEncode(): Promise<boolean> {
  if (!avifEncodeSupport) {
    avifEncodeSupport = (async () => {
      if (
        typeof OffscreenCanvas === 'undefined' ||
        typeof OffscreenCanvas.prototype.convertToBlob !== 'function'
      ) {
        return false
      }
      try {
        const canvas = new OffscreenCanvas(2, 2)
        const ctx = canvas.getContext('2d')
        if (!ctx) return false
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, 2, 2)
        const blob = await canvas.convertToBlob({
          type: 'image/avif',
          quality: 0.5,
        })
        return blob.type === 'image/avif'
      } catch {
        return false
      }
    })()
  }
  return avifEncodeSupport
}

export function createBrowserImageCodecs(
  onProgress?: ProgressCallback,
): ImageCodecs {
  return {
    async decodeJpeg(buffer) {
      onProgress?.({ stage: 'Loading JPEG engine', percent: 8 })
      const decode = await getMozjpegDecoder()
      return decode(buffer, { preserveOrientation: false })
    },
    async encodeJpeg(data, quality) {
      const encode = await getMozjpegEncoder()
      const encoded = await encode(data, {
        quality,
        progressive: true,
        optimize_coding: true,
        quant_table: 3,
        auto_subsample: true,
      })
      return toExactArrayBuffer(new Uint8Array(encoded))
    },
    async decodePng(buffer) {
      onProgress?.({ stage: 'Loading PNG engine', percent: 8 })
      const decode = await getPngDecoder()
      return decode(new Uint8Array(buffer))
    },
    async optimisePng(buffer, level = 2) {
      onProgress?.({ stage: 'Optimizing PNG structure', percent: 18 })
      const optimise = await getOxipngOptimiser()
      const out = optimise(new Uint8Array(buffer), level, false, true)
      return toExactArrayBuffer(out)
    },
    async quantizePng(data, colors) {
      const upngMod = await getUpng()
      const UPNG = upngMod.default ?? upngMod
      const rgbaBuffer = toExactArrayBuffer(
        new Uint8Array(
          data.data.buffer,
          data.data.byteOffset,
          data.data.byteLength,
        ),
      )
      const encoded = UPNG.encode([rgbaBuffer], data.width, data.height, colors)
      return toExactArrayBuffer(new Uint8Array(encoded))
    },
    async decodeWebp(buffer) {
      onProgress?.({ stage: 'Loading WebP engine', percent: 8 })
      const decode = await getWebpDecoder()
      return decode(buffer)
    },
    async encodeWebp(data, quality) {
      const encode = await getWebpEncoder()
      const encoded = await encode(data, {
        quality,
        method: 4,
        alpha_quality: 90,
      })
      return toExactArrayBuffer(new Uint8Array(encoded))
    },
    async resizeImage(data, width, height) {
      const resize = await getResizer()
      // typIdx 3 = lanczos3
      const resized = resize(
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
      ensureImageDataClass()
      return new ImageData(new Uint8ClampedArray(resized), width, height)
    },
    async decodeAvif(buffer) {
      if (
        typeof createImageBitmap !== 'function' ||
        typeof OffscreenCanvas === 'undefined'
      ) {
        throw new CompressionError(
          'UNSUPPORTED_COMPATIBILITY',
          'Your browser does not support off-thread AVIF image decoding.',
          'compatibility',
        )
      }
      const blob = new Blob([buffer], { type: 'image/avif' })
      const bitmap = await createImageBitmap(blob)
      try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          throw new CompressionError(
            'COMPRESSION_FAILED',
            'Could not initialize a 2D canvas context to decode this AVIF image.',
            'processing',
          )
        }
        ctx.drawImage(bitmap, 0, 0)
        const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
        canvas.width = 0
        canvas.height = 0
        return imageData
      } finally {
        bitmap.close()
      }
    },
    async encodeAvif(data, quality) {
      const supported = await supportsNativeAvifEncode()
      if (!supported) {
        throw new CompressionError(
          'UNSUPPORTED_COMPATIBILITY',
          'Your browser can read AVIF images but does not support encoding AVIF locally. Convert to WebP or JPEG instead.',
          'compatibility',
        )
      }
      const canvas = new OffscreenCanvas(data.width, data.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new CompressionError(
          'COMPRESSION_FAILED',
          'Could not initialize a 2D canvas context to encode AVIF.',
          'processing',
        )
      }
      ctx.putImageData(data, 0, 0)
      try {
        const blob = await canvas.convertToBlob({
          type: 'image/avif',
          quality: quality / 100,
        })
        if (blob.type !== 'image/avif') {
          throw new CompressionError(
            'UNSUPPORTED_COMPATIBILITY',
            'Browser AVIF encoding fell back to another format and is unavailable here.',
            'compatibility',
          )
        }
        return await blob.arrayBuffer()
      } finally {
        canvas.width = 0
        canvas.height = 0
      }
    },
  }
}
