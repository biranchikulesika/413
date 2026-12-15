import UPNG from 'upng-js'
import { describe, expect, it } from 'vitest'
import { detectFileSignature } from '../src/engines/file-signature'
import {
  compressImage,
  readImageDimensionsFromHeader,
} from '../src/engines/image/image-compressor'
import { CompressionError } from '../src/engines/types'
import { buildCompressedFilename } from '../src/lib/utils'
import { getNodeImageCodecs } from './node-codecs'

function makeRichTestImageData(
  width: number,
  height: number,
  withAlpha = false,
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4)
  let seed = 0x12345678
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      // Deterministic xorshift32 + smooth gradient for realistic high-entropy image data
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const n = seed >>> 0
      data[idx] = Math.min(255, Math.round((x / width) * 180) + (n & 0x3f))
      data[idx + 1] = Math.min(255, Math.round((y / height) * 170) + ((n >> 6) & 0x3f))
      data[idx + 2] = Math.min(255, Math.round(((x + y) / (width + height)) * 160) + ((n >> 12) & 0x3f))
      data[idx + 3] = withAlpha && x > width * 0.7 && y > height * 0.7 ? 128 : 255
    }
  }
  return new ImageData(data, width, height)
}

describe('image compression engine (real WASM codecs)', () => {
  it('compresses JPEG to meet an achievable target size and outputs valid decodable JPEG', async () => {
    const codecs = await getNodeImageCodecs()
    const raw = makeRichTestImageData(640, 480)
    const highQualityJpeg = await codecs.encodeJpeg(raw, 96)
    const targetBytes = Math.round(highQualityJpeg.byteLength * 0.45)

    const result = await compressImage(
      highQualityJpeg,
      targetBytes,
      undefined,
      codecs,
    )

    expect(result.format).toBe('jpeg')
    expect(detectFileSignature(result.data).format).toBe('jpeg')
    expect(result.targetBytes).toBe(targetBytes)
    expect(result.compressedBytes).toBeLessThanOrEqual(
      Math.round(targetBytes * 0.9),
    )
    expect(result.targetAchieved).toBe(true)
    expect(result.reductionPercent).toBeGreaterThan(50)

    const decoded = await codecs.decodeJpeg(result.data)
    expect(decoded.width).toBeGreaterThan(0)
    expect(decoded.height).toBeGreaterThan(0)
  })

  it('compresses PNG losslessly and via palette quantization while preserving alpha', async () => {
    const codecs = await getNodeImageCodecs()
    const raw = makeRichTestImageData(400, 300, true)
    const rgbaCopy = raw.data.slice().buffer
    const largePng = UPNG.encode([rgbaCopy], 400, 300, 0) // lossless unoptimized RGBA PNG

    const tightTarget = Math.round(largePng.byteLength * 0.3)
    const result = await compressImage(largePng, tightTarget, undefined, codecs)

    expect(result.format).toBe('png')
    expect(detectFileSignature(result.data).format).toBe('png')
    expect(result.compressedBytes).toBeLessThanOrEqual(tightTarget)
    expect(result.targetAchieved).toBe(true)

    const decoded = await codecs.decodePng(result.data)
    expect(decoded.width).toBeGreaterThan(0)
    // Verify translucent corner still has alpha < 255
    const cornerX = Math.floor(decoded.width * 0.85)
    const cornerY = Math.floor(decoded.height * 0.85)
    const cornerAlpha = decoded.data[(cornerY * decoded.width + cornerX) * 4 + 3]
    expect(cornerAlpha).toBeLessThan(200)
  })

  it('compresses WebP to target size and preserves valid WebP output', async () => {
    const codecs = await getNodeImageCodecs()
    const raw = makeRichTestImageData(560, 400)
    const largeWebp = await codecs.encodeWebp(raw, 96)
    const targetBytes = Math.round(largeWebp.byteLength * 0.4)

    const result = await compressImage(largeWebp, targetBytes, undefined, codecs)

    expect(result.format).toBe('webp')
    expect(detectFileSignature(result.data).format).toBe('webp')
    expect(result.compressedBytes).toBeLessThanOrEqual(targetBytes)
    expect(result.targetAchieved).toBe(true)

    const decoded = await codecs.decodeWebp(result.data)
    expect(decoded.width).toBeGreaterThan(0)
  })

  it('embeds site, developer, and timestamp metadata into JPEG, PNG, and WebP outputs and formats _compressed filenames', async () => {
    expect(buildCompressedFilename('vacation.jpg', 'jpeg')).toBe(
      'vacation_compressed.jpg',
    )
    expect(buildCompressedFilename('vacation.jpeg', 'jpeg')).toBe(
      'vacation_compressed.jpeg',
    )
    expect(buildCompressedFilename('vacation_compressed.png', 'png')).toBe(
      'vacation_compressed.png',
    )
    expect(buildCompressedFilename('report.pdf', 'pdf')).toBe(
      'report_compressed.pdf',
    )

    const codecs = await getNodeImageCodecs()
    const raw = makeRichTestImageData(480, 360)

    const jpeg = await codecs.encodeJpeg(raw, 94)
    const jpegOut = await compressImage(
      jpeg,
      Math.round(jpeg.byteLength * 0.5),
      undefined,
      codecs,
    )
    const jpegText = new TextDecoder('latin1').decode(jpegOut.data)
    expect(jpegText).toContain('413: Make it fit')
    expect(jpegText).toContain('https://413.kulesika.in')
    expect(jpegText).toContain('Biranchi Kulesika')

    const rgbaCopy = makeRichTestImageData(320, 240, true).data.slice().buffer
    const png = UPNG.encode([rgbaCopy], 320, 240, 0)
    const pngOut = await compressImage(
      png,
      Math.round(png.byteLength * 0.4),
      undefined,
      codecs,
    )
    const pngText = new TextDecoder('latin1').decode(pngOut.data)
    expect(pngText).toContain('413: Make it fit')
    expect(pngText).toContain('https://413.kulesika.in')
    expect(pngText).toContain('Biranchi Kulesika')

    const webp = await codecs.encodeWebp(raw, 94)
    const webpOut = await compressImage(
      webp,
      Math.round(webp.byteLength * 0.5),
      undefined,
      codecs,
    )
    const webpText = new TextDecoder('latin1').decode(webpOut.data)
    expect(webpText).toContain('413: Make it fit')
    expect(webpText).toContain('https://413.kulesika.in')
    expect(webpText).toContain('Biranchi Kulesika')
    expect((await codecs.decodeWebp(webpOut.data)).width).toBeGreaterThan(0)
  })

  it('explains gracefully when target size is below the quality floor', async () => {
    const codecs = await getNodeImageCodecs()
    const raw = makeRichTestImageData(480, 360)
    const jpeg = await codecs.encodeJpeg(raw, 90)

    const impossibleTarget = 1024 // 1 KB is well below quality/resolution floor for 480x360 noisy photo
    const result = await compressImage(
      jpeg,
      impossibleTarget,
      undefined,
      codecs,
    )

    expect(result.targetAchieved).toBe(false)
    expect(result.compressedBytes).toBeLessThan(jpeg.byteLength)
    expect(result.explanation).toBeTruthy()
    expect(detectFileSignature(result.data).format).toBe('jpeg')
  })

  it('rejects corrupted JPEG bytes cleanly with CompressionError', async () => {
    const codecs = await getNodeImageCodecs()
    const corrupt = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xde, 0xad,
      0xbe, 0xef,
    ]).buffer

    await expect(
      compressImage(corrupt, 1024, undefined, codecs),
    ).rejects.toMatchObject({
      code: 'CORRUPTED_FILE',
    })
  })

  it('blocks decompression-bomb PNG headers before allocating RGBA memory', async () => {
    const codecs = await getNodeImageCodecs()
    // Valid PNG signature + IHDR chunk claiming 30000 x 30000 pixels
    const pngBomb = new Uint8Array(33)
    pngBomb.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    const view = new DataView(pngBomb.buffer)
    view.setUint32(8, 13, false)
    pngBomb.set([0x49, 0x48, 0x44, 0x52], 12) // IHDR
    view.setUint32(16, 30000, false)
    view.setUint32(20, 30000, false)

    expect(readImageDimensionsFromHeader(pngBomb.buffer, 'png')).toEqual({
      width: 30000,
      height: 30000,
    })

    try {
      await compressImage(pngBomb.buffer, 50_000, undefined, codecs)
      expect.unreachable('Expected dimension guard to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(CompressionError)
      expect((err as CompressionError).category).toBe('resource')
    }
  })
})
