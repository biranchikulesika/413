import { detectFileSignature } from '../file-signature'
import { createBrowserImageCodecs } from '../image/codecs'
import { computeEffectiveTargetBytes } from '../target-presets'
import {
  CompressionError,
  type CompressionResult,
  type ProgressCallback,
} from '../types'
import type { PdfImageReencoder } from './pdf-image-optimizer'
import { createBrowserQpdfEngine, type QpdfEngine } from './qpdf-runner'

export interface PdfCompressorDependencies {
  qpdf: QpdfEngine
  imageReencoder: PdfImageReencoder
}

function createDefaultPdfDeps(
  onProgress?: ProgressCallback,
): PdfCompressorDependencies {
  const imageCodecs = createBrowserImageCodecs(onProgress)
  return {
    qpdf: createBrowserQpdfEngine(),
    imageReencoder: {
      decodeJpeg: (buf) => imageCodecs.decodeJpeg(buf),
      encodeJpeg: (data, q) => imageCodecs.encodeJpeg(data, q),
      resizeImage: (data, w, h) => imageCodecs.resizeImage(data, w, h),
    },
  }
}

function calcReduction(originalBytes: number, compressedBytes: number): number {
  if (originalBytes <= 0) return 0
  return Math.max(
    0,
    Number(
      (((originalBytes - compressedBytes) / originalBytes) * 100).toFixed(1),
    ),
  )
}

const IMAGE_PASS_PROFILES: ReadonlyArray<{
  jpegQuality: number
  maxDimension: number
  label: string
  aggressive?: boolean
}> = [
  { jpegQuality: 80, maxDimension: 2200, label: 'Balanced image optimization' },
  { jpegQuality: 62, maxDimension: 1600, label: 'Compact image optimization' },
  { jpegQuality: 46, maxDimension: 1200, label: 'Aggressive image optimization' },
  {
    jpegQuality: 34,
    maxDimension: 960,
    label: 'Deep image optimization',
    aggressive: true,
  },
  {
    jpegQuality: 24,
    maxDimension: 720,
    label: 'Deep image optimization',
    aggressive: true,
  },
  {
    jpegQuality: 16,
    maxDimension: 520,
    label: 'Maximum compression',
    aggressive: true,
  },
  {
    jpegQuality: 10,
    maxDimension: 360,
    label: 'Maximum compression',
    aggressive: true,
  },
  {
    jpegQuality: 5,
    maxDimension: 200,
    label: 'Maximum compression',
    aggressive: true,
  },
]

export async function compressPdf(
  buffer: ArrayBuffer,
  targetBytes: number,
  onProgress?: ProgressCallback,
  customDeps?: PdfCompressorDependencies,
): Promise<CompressionResult> {
  const detected = detectFileSignature(buffer)
  if (detected.format !== 'pdf') {
    throw new CompressionError(
      'UNSUPPORTED_TYPE',
      'Selected file is not a valid PDF document.',
      'validation',
    )
  }

  const deps = customDeps ?? createDefaultPdfDeps(onProgress)
  const originalBytes = buffer.byteLength
  const effectiveTarget = computeEffectiveTargetBytes(targetBytes)

  onProgress?.({
    stage: 'Loading PDF optimization engine',
    percent: 12,
  })

  // Stage 1: Lossless structural optimization via QPDF WASM
  const stage1 = await deps.qpdf.optimize(buffer)
  let bestBuffer =
    stage1.data.byteLength < originalBytes ? stage1.data : buffer.slice(0)
  let bestStrategy =
    stage1.data.byteLength < originalBytes
      ? 'qpdf-lossless'
      : 'already-optimal'

  const {
    applyPdfOutputMetadata,
    inspectPdfStructure,
    optimizePdfEmbeddedImages,
  } = await import('./pdf-image-optimizer')

  if (bestBuffer.byteLength <= effectiveTarget) {
    bestBuffer = await applyPdfOutputMetadata(
      bestBuffer,
      originalBytes,
      targetBytes,
      deps.qpdf,
    )
    onProgress?.({ stage: 'Complete', percent: 100 })

    const compressedBytes = bestBuffer.byteLength
    return {
      data: bestBuffer,
      mimeType: 'application/pdf',
      format: 'pdf',
      category: 'pdf',
      originalBytes,
      compressedBytes,
      targetBytes,
      reductionPercent: calcReduction(originalBytes, compressedBytes),
      targetAchieved: compressedBytes <= targetBytes,
      strategy: bestStrategy,
    }
  }

  onProgress?.({
    stage: 'Inspecting PDF structure',
    percent: 30,
  })

  let inspection: Awaited<ReturnType<typeof inspectPdfStructure>> | null = null
  try {
    inspection = await inspectPdfStructure(bestBuffer)
  } catch (err) {
    if (err instanceof CompressionError && err.code === 'ENCRYPTED_PDF') {
      throw err
    }
    inspection = null
  }

  // Stage 2: Non-destructive embedded image optimization preserving text, fonts, and vectors
  let imagesOptimized = 0
  let imagesSkipped = inspection?.totalImageCount ?? 0
  const pageCount = inspection?.pageCount

  if (inspection && inspection.compressibleImageCount > 0) {
    const imageBaseInput = bestBuffer
    const startIndex = effectiveTarget < bestBuffer.byteLength * 0.35 ? 1 : 0
    for (let i = startIndex; i < IMAGE_PASS_PROFILES.length; i++) {
      const profile = IMAGE_PASS_PROFILES[i]
      const progressPercent = Math.min(
        92,
        36 + Math.round(((i + 1) / IMAGE_PASS_PROFILES.length) * 56),
      )
      onProgress?.({
        stage: profile.label,
        percent: progressPercent,
      })

      try {
        const imgPass = await optimizePdfEmbeddedImages(
          imageBaseInput,
          {
            jpegQuality: profile.jpegQuality,
            maxDimension: profile.maxDimension,
            aggressive: profile.aggressive,
          },
          deps.imageReencoder,
        )

        if (imgPass.imagesOptimized > 0) {
          onProgress?.({
            stage: 'Repacking PDF streams',
            percent: Math.min(95, progressPercent + 3),
          })
          const repacked = await deps.qpdf.optimize(imgPass.pdfBytes)
          if (repacked.data.byteLength < bestBuffer.byteLength) {
            bestBuffer = repacked.data
            bestStrategy = 'qpdf-image-recompression'
            imagesOptimized = imgPass.imagesOptimized
            imagesSkipped = imgPass.imagesSkipped
          }
          if (bestBuffer.byteLength <= effectiveTarget) {
            break
          }
        }
      } catch {
        // Keep best valid Stage 1 output if an exotic PDF stream fails pdf-lib rewriting
        break
      }
    }
  }

  bestBuffer = await applyPdfOutputMetadata(
    bestBuffer,
    originalBytes,
    targetBytes,
    deps.qpdf,
  )

  const compressedBytes = bestBuffer.byteLength
  const targetAchieved = compressedBytes <= targetBytes

  let explanation: string | undefined
  if (!targetAchieved) {
    if (!inspection || inspection.compressibleImageCount === 0) {
      explanation =
        'This PDF contains mostly text, embedded fonts, or vector graphics without large raster images. Reaching the target would require rasterizing pages into blurry images and removing selectable text.'
    } else {
      explanation =
        'Stopped at the minimum acceptable image quality and resolution floor so text, embedded graphics, and document functionality remain readable and intact.'
    }
  }

  onProgress?.({ stage: 'Complete', percent: 100 })

  return {
    data: bestBuffer,
    mimeType: 'application/pdf',
    format: 'pdf',
    category: 'pdf',
    originalBytes,
    compressedBytes,
    targetBytes,
    reductionPercent: calcReduction(originalBytes, compressedBytes),
    targetAchieved,
    explanation,
    strategy: bestStrategy,
    metadata: {
      pages: pageCount,
      imagesOptimized,
      imagesSkipped,
    },
  }
}
