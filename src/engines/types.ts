export type SupportedFormat = 'pdf' | 'jpeg' | 'png' | 'webp' | 'avif'

export type EngineCategory = 'pdf' | 'image'

export type CompressionErrorCode =
  | 'EMPTY_FILE'
  | 'UNSUPPORTED_TYPE'
  | 'UNSUPPORTED_COMPATIBILITY'
  | 'CORRUPTED_FILE'
  | 'ENCRYPTED_PDF'
  | 'FILE_TOO_LARGE'
  | 'DIMENSION_TOO_LARGE'
  | 'TARGET_INVALID'
  | 'INSUFFICIENT_MEMORY'
  | 'WASM_LOAD_FAILED'
  | 'COMPRESSION_FAILED'
  | 'CANCELLED'

export type CompressionErrorCategory =
  | 'validation'
  | 'resource'
  | 'compatibility'
  | 'processing'
  | 'cancelled'

export class CompressionError extends Error {
  readonly code: CompressionErrorCode
  readonly userMessage: string
  readonly category: CompressionErrorCategory

  constructor(
    code: CompressionErrorCode,
    userMessage: string,
    category: CompressionErrorCategory,
  ) {
    super(userMessage)
    this.name = 'CompressionError'
    this.code = code
    this.userMessage = userMessage
    this.category = category
  }
}

/** 100 MB ceiling to avoid browser tab OOM on mobile and desktop. */
export const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024

/** 64 megapixels ceiling (~256 MB uncompressed RGBA in memory). */
export const MAX_IMAGE_PIXELS = 64_000_000

/** 16,384 px per side ceiling matching common browser Canvas/GPU limits. */
export const MAX_IMAGE_DIMENSION = 16_384

export interface DetectedFileType {
  format: SupportedFormat
  category: EngineCategory
  mimeType: string
  label: string
}

export interface CompressionProgress {
  stage: string
  percent: number
  detail?: string
}

export interface CompressionMetadata {
  pages?: number
  imagesOptimized?: number
  imagesSkipped?: number
  resized?: boolean
  width?: number
  height?: number
  originalWidth?: number
  originalHeight?: number
}

export interface CompressionResult {
  data: ArrayBuffer
  mimeType: string
  format: SupportedFormat
  category: EngineCategory
  originalBytes: number
  compressedBytes: number
  targetBytes: number
  reductionPercent: number
  targetAchieved: boolean
  explanation?: string
  strategy: string
  metadata?: CompressionMetadata
}

export type ProgressCallback = (progress: CompressionProgress) => void
