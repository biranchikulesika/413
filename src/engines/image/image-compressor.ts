import { detectFileSignature } from '../file-signature'
import { applyImageOutputMetadata } from '../metadata'
import { computeEffectiveTargetBytes } from '../target-presets'
import {
  CompressionError,
  type CompressionResult,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  type ProgressCallback,
  type SupportedFormat,
} from '../types'
import { createBrowserImageCodecs, type ImageCodecs } from './codecs'

export interface ImageDimensions {
  width: number
  height: number
}

/**
 * Reads image dimensions from container headers before allocating RGBA buffers,
 * protecting browser memory against decompression-bomb dimensions.
 */
export function readImageDimensionsFromHeader(
  buffer: ArrayBuffer,
  format: SupportedFormat,
): ImageDimensions | null {
  const bytes = new Uint8Array(buffer)
  if (format === 'png' && bytes.length >= 24) {
    const view = new DataView(buffer)
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    if (width > 0 && height > 0) return { width, height }
  }

  if (format === 'jpeg') {
    let offset = 2
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++
        continue
      }
      const marker = bytes[offset + 1]
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) {
        offset += 2
        continue
      }
      const segmentLen = (bytes[offset + 2] << 8) | bytes[offset + 3]
      if (segmentLen < 2) break
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && offset + 9 <= bytes.length) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6]
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8]
        if (width > 0 && height > 0) return { width, height }
      }
      offset += 2 + segmentLen
    }
  }

  if (format === 'webp' && bytes.length >= 30) {
    const chunk = String.fromCharCode(
      bytes[12],
      bytes[13],
      bytes[14],
      bytes[15],
    )
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      return { width, height }
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff
      if (width > 0 && height > 0) return { width, height }
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const b0 = bytes[21]
      const b1 = bytes[22]
      const b2 = bytes[23]
      const b3 = bytes[24]
      const width = 1 + (((b1 & 0x3f) << 8) | b0)
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
      return { width, height }
    }
  }

  return null
}

function assertSafeDimensions(width: number, height: number): void {
  if (width <= 0 || height <= 0) {
    throw new CompressionError(
      'CORRUPTED_FILE',
      'Image dimensions are invalid or corrupted.',
      'validation',
    )
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new CompressionError(
      'DIMENSION_TOO_LARGE',
      `Image dimensions (${width}×${height}) exceed the ${MAX_IMAGE_DIMENSION}px browser processing limit.`,
      'resource',
    )
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new CompressionError(
      'INSUFFICIENT_MEMORY',
      `Image resolution (${width}×${height}, ${Math.round((width * height) / 1_000_000)} MP) exceeds the 64 MP browser memory safety limit.`,
      'resource',
    )
  }
}

function calcReduction(originalBytes: number, compressedBytes: number): number {
  if (originalBytes <= 0) return 0
  return Math.max(
    0,
    Number((((originalBytes - compressedBytes) / originalBytes) * 100).toFixed(1)),
  )
}

interface Candidate {
  buffer: ArrayBuffer
  width: number
  height: number
  resized: boolean
  strategy: string
}

async function binarySearchLossyQuality(
  encodeFn: (quality: number) => Promise<ArrayBuffer>,
  targetBytes: number,
  minQuality: number,
  maxQuality: number,
  initialProbeQuality: number,
  onStep?: (stepIndex: number) => void,
): Promise<{ bestFitting: ArrayBuffer | null; smallest: ArrayBuffer }> {
  const probe = await encodeFn(initialProbeQuality)
  let smallest = probe
  let bestFitting: ArrayBuffer | null =
    probe.byteLength <= targetBytes ? probe : null

  let low =
    probe.byteLength <= targetBytes ? initialProbeQuality + 1 : minQuality
  let high =
    probe.byteLength <= targetBytes ? maxQuality : initialProbeQuality - 1

  let step = 0
  while (low <= high && step < 6) {
    step++
    onStep?.(step)
    const mid = Math.round((low + high) / 2)
    const candidate = await encodeFn(mid)
    if (candidate.byteLength < smallest.byteLength) {
      smallest = candidate
    }
    if (candidate.byteLength <= targetBytes) {
      bestFitting = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return { bestFitting, smallest }
}

const SCALE_STEPS = [0.82, 0.66, 0.52, 0.4] as const
const DEEP_SCALE_STEPS = [0.4, 0.3, 0.22, 0.15, 0.1] as const
const DEEP_MIN_LOSSY_QUALITY = 8
const DEEP_MIN_DIMENSION = 64

async function optimizeLossyImage(
  decoded: ImageData,
  targetBytes: number,
  encodeFn: (data: ImageData, quality: number) => Promise<ArrayBuffer>,
  resizeFn: (data: ImageData, w: number, h: number) => Promise<ImageData>,
  strategy: string,
  minQuality: number,
  onProgress?: ProgressCallback,
): Promise<Candidate> {
  onProgress?.({
    stage: 'Optimizing image quality',
    percent: 32,
  })

  const fullRes = await binarySearchLossyQuality(
    (q) => encodeFn(decoded, q),
    targetBytes,
    minQuality,
    95,
    84,
    (step) =>
      onProgress?.({
        stage: 'Tuning compression quality',
        percent: Math.min(72, 32 + step * 6),
      }),
  )

  if (fullRes.bestFitting) {
    return {
      buffer: fullRes.bestFitting,
      width: decoded.width,
      height: decoded.height,
      resized: false,
      strategy,
    }
  }

  let overallSmallest: Candidate = {
    buffer: fullRes.smallest,
    width: decoded.width,
    height: decoded.height,
    resized: false,
    strategy,
  }

  const maxSide = Math.max(decoded.width, decoded.height)
  if (maxSide > 240) {
    for (let i = 0; i < SCALE_STEPS.length; i++) {
      const scale = SCALE_STEPS[i]
      const nextW = Math.max(1, Math.round(decoded.width * scale))
      const nextH = Math.max(1, Math.round(decoded.height * scale))
      if (Math.max(nextW, nextH) < 200) break

      onProgress?.({
        stage: `Scaling dimensions (${nextW}×${nextH})`,
        percent: 74 + i * 5,
      })

      const scaled = await resizeFn(decoded, nextW, nextH)
      const scaledSearch = await binarySearchLossyQuality(
        (q) => encodeFn(scaled, q),
        targetBytes,
        minQuality,
        86,
        70,
      )

      if (scaledSearch.bestFitting) {
        return {
          buffer: scaledSearch.bestFitting,
          width: nextW,
          height: nextH,
          resized: true,
          strategy: `${strategy}-resized`,
        }
      }

      if (scaledSearch.smallest.byteLength < overallSmallest.buffer.byteLength) {
        overallSmallest = {
          buffer: scaledSearch.smallest,
          width: nextW,
          height: nextH,
          resized: true,
          strategy: `${strategy}-resized`,
        }
      }
    }
  }

  // Deep fallback: push quality and dimensions further to satisfy strict target limits
  const fullResDeep = await binarySearchLossyQuality(
    (q) => encodeFn(decoded, q),
    targetBytes,
    DEEP_MIN_LOSSY_QUALITY,
    Math.max(DEEP_MIN_LOSSY_QUALITY, minQuality - 1),
    Math.round((DEEP_MIN_LOSSY_QUALITY + minQuality) / 2),
  )

  if (fullResDeep.bestFitting) {
    return {
      buffer: fullResDeep.bestFitting,
      width: decoded.width,
      height: decoded.height,
      resized: false,
      strategy,
    }
  }

  if (fullResDeep.smallest.byteLength < overallSmallest.buffer.byteLength) {
    overallSmallest = {
      buffer: fullResDeep.smallest,
      width: decoded.width,
      height: decoded.height,
      resized: false,
      strategy,
    }
  }

  for (let i = 0; i < DEEP_SCALE_STEPS.length; i++) {
    const scale = DEEP_SCALE_STEPS[i]
    const nextW = Math.max(1, Math.round(decoded.width * scale))
    const nextH = Math.max(1, Math.round(decoded.height * scale))
    if (Math.max(nextW, nextH) < DEEP_MIN_DIMENSION) break

    const scaled = await resizeFn(decoded, nextW, nextH)
    const scaledDeep = await binarySearchLossyQuality(
      (q) => encodeFn(scaled, q),
      targetBytes,
      DEEP_MIN_LOSSY_QUALITY,
      50,
      26,
    )

    if (scaledDeep.bestFitting) {
      return {
        buffer: scaledDeep.bestFitting,
        width: nextW,
        height: nextH,
        resized: true,
        strategy: `${strategy}-resized`,
      }
    }

    if (scaledDeep.smallest.byteLength < overallSmallest.buffer.byteLength) {
      overallSmallest = {
        buffer: scaledDeep.smallest,
        width: nextW,
        height: nextH,
        resized: true,
        strategy: `${strategy}-resized`,
      }
    }
  }

  return overallSmallest
}

const PNG_PALETTE_STEPS = [256, 160, 96, 64, 32, 16] as const

async function maybeTightenPng(
  quantized: ArrayBuffer,
  targetBytes: number,
  codecs: ImageCodecs,
): Promise<ArrayBuffer> {
  if (quantized.byteLength > targetBytes * 1.25) {
    return quantized
  }
  const tightened = await codecs.optimisePng(quantized, 2)
  return tightened.byteLength < quantized.byteLength ? tightened : quantized
}

async function optimizePngImage(
  originalBuffer: ArrayBuffer,
  targetBytes: number,
  codecs: ImageCodecs,
  onProgress?: ProgressCallback,
): Promise<{
  candidate: Candidate
  originalWidth: number
  originalHeight: number
}> {
  const decoded = await codecs.decodePng(originalBuffer)
  assertSafeDimensions(decoded.width, decoded.height)

  // Lossless OxiPNG rarely saves >33%; skip it when far above target
  const lossless =
    originalBuffer.byteLength <= targetBytes * 1.5
      ? await codecs.optimisePng(originalBuffer, 2)
      : originalBuffer

  if (lossless.byteLength <= targetBytes) {
    return {
      candidate: {
        buffer: lossless,
        width: decoded.width,
        height: decoded.height,
        resized: false,
        strategy: 'oxipng-lossless',
      },
      originalWidth: decoded.width,
      originalHeight: decoded.height,
    }
  }

  let best: Candidate = {
    buffer: lossless.byteLength < originalBuffer.byteLength
      ? lossless
      : originalBuffer,
    width: decoded.width,
    height: decoded.height,
    resized: false,
    strategy: 'oxipng-lossless',
  }

  if (originalBuffer.byteLength <= targetBytes * 6) {
    onProgress?.({
      stage: 'Quantizing PNG palette',
      percent: 40,
    })

    for (let i = 0; i < PNG_PALETTE_STEPS.length; i++) {
      const colors = PNG_PALETTE_STEPS[i]
      onProgress?.({
        stage: `Quantizing PNG (${colors} colors)`,
        percent: 42 + i * 6,
      })
      const quantized = await codecs.quantizePng(decoded, colors)
      const chosen = await maybeTightenPng(quantized, targetBytes, codecs)

      if (chosen.byteLength < best.buffer.byteLength) {
        best = {
          buffer: chosen,
          width: decoded.width,
          height: decoded.height,
          resized: false,
          strategy: 'png-palette',
        }
      }

      if (chosen.byteLength <= targetBytes) {
        return {
          candidate: best,
          originalWidth: decoded.width,
          originalHeight: decoded.height,
        }
      }
    }
  }

  // Progressive dimension scaling + palette quantization if still over target
  const maxSide = Math.max(decoded.width, decoded.height)
  if (maxSide > 240) {
    for (let i = 0; i < SCALE_STEPS.length; i++) {
      const scale = SCALE_STEPS[i]
      const nextW = Math.max(1, Math.round(decoded.width * scale))
      const nextH = Math.max(1, Math.round(decoded.height * scale))
      if (Math.max(nextW, nextH) < 200) break

      onProgress?.({
        stage: `Scaling PNG (${nextW}×${nextH})`,
        percent: 78 + i * 5,
      })

      const scaled = await codecs.resizeImage(decoded, nextW, nextH)
      for (const colors of [256, 64, 24] as const) {
        const quantized = await codecs.quantizePng(scaled, colors)
        const chosen = await maybeTightenPng(quantized, targetBytes, codecs)

        if (chosen.byteLength < best.buffer.byteLength) {
          best = {
            buffer: chosen,
            width: nextW,
            height: nextH,
            resized: true,
            strategy: 'png-palette-resized',
          }
        }
        if (chosen.byteLength <= targetBytes) {
          return {
            candidate: best,
            originalWidth: decoded.width,
            originalHeight: decoded.height,
          }
        }
        // If 256 colors at this scale is still >2.5x target, jump to next smaller scale
        if (colors === 256 && chosen.byteLength > targetBytes * 2.5) {
          break
        }
      }
    }
    for (let i = 0; i < DEEP_SCALE_STEPS.length; i++) {
      const scale = DEEP_SCALE_STEPS[i]
      const nextW = Math.max(1, Math.round(decoded.width * scale))
      const nextH = Math.max(1, Math.round(decoded.height * scale))
      if (Math.max(nextW, nextH) < DEEP_MIN_DIMENSION) break

      const scaled = await codecs.resizeImage(decoded, nextW, nextH)
      for (const colors of [64, 16, 8] as const) {
        const quantized = await codecs.quantizePng(scaled, colors)
        const chosen = await maybeTightenPng(quantized, targetBytes, codecs)

        if (chosen.byteLength < best.buffer.byteLength) {
          best = {
            buffer: chosen,
            width: nextW,
            height: nextH,
            resized: true,
            strategy: 'png-palette-resized',
          }
        }
        if (chosen.byteLength <= targetBytes) {
          return {
            candidate: best,
            originalWidth: decoded.width,
            originalHeight: decoded.height,
          }
        }
      }
    }
  }

  return {
    candidate: best,
    originalWidth: decoded.width,
    originalHeight: decoded.height,
  }
}

export async function compressImage(
  buffer: ArrayBuffer,
  targetBytes: number,
  onProgress?: ProgressCallback,
  customCodecs?: ImageCodecs,
): Promise<CompressionResult> {
  const detected = detectFileSignature(buffer)
  if (detected.category !== 'image') {
    throw new CompressionError(
      'UNSUPPORTED_TYPE',
      'Selected file is not a supported image format.',
      'validation',
    )
  }

  const headerDims = readImageDimensionsFromHeader(buffer, detected.format)
  if (headerDims) {
    assertSafeDimensions(headerDims.width, headerDims.height)
  }

  const codecs = customCodecs ?? createBrowserImageCodecs(onProgress)
  const originalBytes = buffer.byteLength
  const effectiveTarget = computeEffectiveTargetBytes(targetBytes)
  const encodingTarget =
    detected.format !== 'avif' && effectiveTarget > 4096
      ? effectiveTarget - 850
      : effectiveTarget

  let resultCandidate: Candidate
  let originalWidth = headerDims?.width ?? 0
  let originalHeight = headerDims?.height ?? 0

  try {
    if (detected.format === 'png') {
      const out = await optimizePngImage(buffer, encodingTarget, codecs, onProgress)
      resultCandidate = out.candidate
      originalWidth = out.originalWidth
      originalHeight = out.originalHeight
    } else {
      let decoded: ImageData
      if (detected.format === 'jpeg') {
        decoded = await codecs.decodeJpeg(buffer)
      } else if (detected.format === 'webp') {
        decoded = await codecs.decodeWebp(buffer)
      } else {
        decoded = await codecs.decodeAvif(buffer)
      }

      assertSafeDimensions(decoded.width, decoded.height)
      originalWidth = decoded.width
      originalHeight = decoded.height

      if (detected.format === 'jpeg') {
        resultCandidate = await optimizeLossyImage(
          decoded,
          encodingTarget,
          (d, q) => codecs.encodeJpeg(d, q),
          (d, w, h) => codecs.resizeImage(d, w, h),
          'mozjpeg',
          38,
          onProgress,
        )
      } else if (detected.format === 'webp') {
        resultCandidate = await optimizeLossyImage(
          decoded,
          encodingTarget,
          (d, q) => codecs.encodeWebp(d, q),
          (d, w, h) => codecs.resizeImage(d, w, h),
          'webp',
          36,
          onProgress,
        )
      } else {
        resultCandidate = await optimizeLossyImage(
          decoded,
          encodingTarget,
          (d, q) => codecs.encodeAvif(d, q),
          (d, w, h) => codecs.resizeImage(d, w, h),
          'avif-native',
          35,
          onProgress,
        )
      }
    }
  } catch (err) {
    if (err instanceof CompressionError) throw err
    const msg = err instanceof Error ? err.message : String(err)
    if (/memory|alloc|out of bounds/i.test(msg)) {
      throw new CompressionError(
        'INSUFFICIENT_MEMORY',
        'Browser ran out of memory while decoding or compressing this image. Try a smaller image or close other tabs.',
        'resource',
      )
    }
    throw new CompressionError(
      'CORRUPTED_FILE',
      'This image file appears corrupted or uses an unsupported variant that could not be decoded.',
      'processing',
    )
  }

  onProgress?.({ stage: 'Finalizing output', percent: 96 })

  // Never emit a file larger than the original!
  let finalBuffer = resultCandidate.buffer
  let finalWidth = resultCandidate.width
  let finalHeight = resultCandidate.height
  let finalResized = resultCandidate.resized
  let finalStrategy = resultCandidate.strategy

  if (finalBuffer.byteLength >= originalBytes) {
    finalBuffer = buffer.slice(0)
    finalWidth = originalWidth
    finalHeight = originalHeight
    finalResized = false
    finalStrategy = 'already-optimal'
  }

  finalBuffer = applyImageOutputMetadata(
    finalBuffer,
    {
      originalBytes,
      compressedBytes: finalBuffer.byteLength,
      format: detected.format,
    },
    targetBytes,
  )

  const compressedBytes = finalBuffer.byteLength
  const targetAchieved = compressedBytes <= targetBytes

  let explanation: string | undefined
  if (!targetAchieved) {
    if (finalStrategy === 'already-optimal') {
      explanation =
        'This image is already tightly compressed. Re-encoding it would either increase file size or visibly degrade quality.'
    } else if (detected.format === 'png') {
      explanation =
        'Stopped at the minimum acceptable PNG palette and resolution floor to preserve sharp edges and transparency without destroying legibility.'
    } else {
      explanation =
        'Stopped at the minimum acceptable quality and dimension floor to avoid severe compression artifacts and loss of detail.'
    }
  }

  onProgress?.({ stage: 'Complete', percent: 100 })

  return {
    data: finalBuffer,
    mimeType: detected.mimeType,
    format: detected.format,
    category: 'image',
    originalBytes,
    compressedBytes,
    targetBytes,
    reductionPercent: calcReduction(originalBytes, compressedBytes),
    targetAchieved,
    explanation,
    strategy: finalStrategy,
    metadata: {
      width: finalWidth,
      height: finalHeight,
      originalWidth,
      originalHeight,
      resized: finalResized,
    },
  }
}
