import {
  CompressionError,
  type DetectedFileType,
  MAX_FILE_SIZE_BYTES,
} from './types'

const FORMAT_METADATA: Record<
  DetectedFileType['format'],
  Omit<DetectedFileType, 'format'>
> = {
  pdf: {
    category: 'pdf',
    mimeType: 'application/pdf',
    label: 'PDF',
  },
  jpeg: {
    category: 'image',
    mimeType: 'image/jpeg',
    label: 'JPEG',
  },
  png: {
    category: 'image',
    mimeType: 'image/png',
    label: 'PNG',
  },
  webp: {
    category: 'image',
    mimeType: 'image/webp',
    label: 'WebP',
  },
  avif: {
    category: 'image',
    mimeType: 'image/avif',
    label: 'AVIF',
  },
}

function matchesBytes(
  bytes: Uint8Array,
  offset: number,
  expected: readonly number[],
): boolean {
  if (bytes.length < offset + expected.length) return false
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) return false
  }
  return true
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return ''
  let out = ''
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i])
  }
  return out
}

function findPdfHeaderOffset(bytes: Uint8Array): number {
  const limit = Math.min(bytes.length, 1024)
  for (let i = 0; i <= limit - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return i
    }
  }
  return -1
}

function inspectIsoBmffBrands(bytes: Uint8Array): string[] {
  if (bytes.length < 16 || readAscii(bytes, 4, 4) !== 'ftyp') return []
  const boxSize =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0
  const maxOffset = Math.min(bytes.length, Math.max(16, Math.min(boxSize, 128)))
  const brands: string[] = [readAscii(bytes, 8, 4)]
  for (let offset = 16; offset + 4 <= maxOffset; offset += 4) {
    brands.push(readAscii(bytes, offset, 4))
  }
  return brands
}

/**
 * Inspects actual file magic bytes rather than trusting MIME type or extension.
 */
export function detectFileSignature(buffer: ArrayBuffer): DetectedFileType {
  if (buffer.byteLength === 0) {
    throw new CompressionError(
      'EMPTY_FILE',
      'This file is empty (0 bytes) and cannot be compressed.',
      'validation',
    )
  }

  if (buffer.byteLength > MAX_FILE_SIZE_BYTES) {
    throw new CompressionError(
      'FILE_TOO_LARGE',
      'This file exceeds the 100 MB browser safety limit. Processing larger files locally can exhaust device memory.',
      'resource',
    )
  }

  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024))

  // JPEG: FF D8 FF
  if (matchesBytes(head, 0, [0xff, 0xd8, 0xff])) {
    return { format: 'jpeg', ...FORMAT_METADATA.jpeg }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    matchesBytes(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    return { format: 'png', ...FORMAT_METADATA.png }
  }

  // WebP: RIFF....WEBP
  if (
    matchesBytes(head, 0, [0x52, 0x49, 0x46, 0x46]) &&
    matchesBytes(head, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return { format: 'webp', ...FORMAT_METADATA.webp }
  }

  // PDF: %PDF- within first 1024 bytes
  if (findPdfHeaderOffset(head) !== -1) {
    return { format: 'pdf', ...FORMAT_METADATA.pdf }
  }

  // ISO BMFF containers: AVIF vs unsupported HEIC/HEIF
  const brands = inspectIsoBmffBrands(head)
  if (brands.length > 0) {
    if (brands.some((b) => b === 'avif' || b === 'avis')) {
      return { format: 'avif', ...FORMAT_METADATA.avif }
    }
    if (
      brands.some((b) =>
        ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(b),
      )
    ) {
      throw new CompressionError(
        'UNSUPPORTED_COMPATIBILITY',
        'HEIC/HEIF images are not supported because most browsers cannot decode or re-encode HEIC natively. Please export or convert to JPEG, PNG, or WebP first.',
        'compatibility',
      )
    }
  }

  throw new CompressionError(
    'UNSUPPORTED_TYPE',
    'Unsupported file format. 413 supports PDF, JPEG, PNG, WebP, and AVIF files.',
    'validation',
  )
}

export async function detectBlobSignature(
  file: Blob,
): Promise<DetectedFileType> {
  if (file.size === 0) {
    throw new CompressionError(
      'EMPTY_FILE',
      'This file is empty (0 bytes) and cannot be compressed.',
      'validation',
    )
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new CompressionError(
      'FILE_TOO_LARGE',
      'This file exceeds the 100 MB browser safety limit. Processing larger files locally can exhaust device memory.',
      'resource',
    )
  }

  const slice = await file.slice(0, 1024).arrayBuffer()
  return detectFileSignature(slice)
}
