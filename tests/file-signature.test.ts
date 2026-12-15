import { describe, expect, it } from 'vitest'
import { detectFileSignature } from '../src/engines/file-signature'
import { CompressionError, MAX_FILE_SIZE_BYTES } from '../src/engines/types'

function bytesToArrayBuffer(bytes: number[]): ArrayBuffer {
  return new Uint8Array(bytes).buffer
}

describe('detectFileSignature', () => {
  it('detects JPEG, PNG, WebP, AVIF, and PDF by magic bytes', () => {
    expect(detectFileSignature(bytesToArrayBuffer([0xff, 0xd8, 0xff, 0xe0])).format).toBe('jpeg')
    expect(
      detectFileSignature(
        bytesToArrayBuffer([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ).format,
    ).toBe('png')
    expect(
      detectFileSignature(
        bytesToArrayBuffer([
          0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
        ]),
      ).format,
    ).toBe('webp')
    expect(
      detectFileSignature(
        new TextEncoder().encode('\x00\x00\x00\x1cftypavif\x00\x00\x00\x00avif').buffer,
      ).format,
    ).toBe('avif')
    expect(
      detectFileSignature(new TextEncoder().encode('  \n%PDF-1.7\n').buffer).format,
    ).toBe('pdf')
  })

  it('rejects empty buffers', () => {
    expect(() => detectFileSignature(new ArrayBuffer(0))).toThrowError(
      CompressionError,
    )
    try {
      detectFileSignature(new ArrayBuffer(0))
    } catch (err) {
      expect((err as CompressionError).code).toBe('EMPTY_FILE')
    }
  })

  it('rejects HEIC with a clear browser compatibility error', () => {
    const heicHeader = new TextEncoder().encode(
      '\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1',
    ).buffer
    try {
      detectFileSignature(heicHeader)
      expect.unreachable('Expected HEIC to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(CompressionError)
      expect((err as CompressionError).code).toBe('UNSUPPORTED_COMPATIBILITY')
      expect((err as CompressionError).category).toBe('compatibility')
    }
  })

  it('rejects spoofed/plain-text files', () => {
    const fakePdf = new TextEncoder().encode('Hello, this is not a PDF').buffer
    try {
      detectFileSignature(fakePdf)
      expect.unreachable('Expected fake PDF to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(CompressionError)
      expect((err as CompressionError).code).toBe('UNSUPPORTED_TYPE')
    }
  })

  it('rejects files exceeding the 100 MB safety ceiling', () => {
    const huge = new ArrayBuffer(MAX_FILE_SIZE_BYTES + 1)
    try {
      detectFileSignature(huge)
      expect.unreachable('Expected oversized buffer to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(CompressionError)
      expect((err as CompressionError).code).toBe('FILE_TOO_LARGE')
      expect((err as CompressionError).category).toBe('resource')
    }
  })
})
