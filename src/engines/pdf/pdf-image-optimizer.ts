import { inflate } from 'pako'
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib'
import { APP_DEVELOPER, APP_NAME, APP_URL } from '../metadata'
import { CompressionError } from '../types'
import type { QpdfEngine } from './qpdf-runner'

export interface PdfImageReencoder {
  decodeJpeg(buffer: ArrayBuffer): Promise<ImageData>
  encodeJpeg(data: ImageData, quality: number): Promise<ArrayBuffer>
  resizeImage(
    data: ImageData,
    width: number,
    height: number,
  ): Promise<ImageData>
}

export interface PdfInspectionSummary {
  pageCount: number
  totalImageCount: number
  compressibleImageCount: number
  compressibleImageBytes: number
  nonImageOverheadBytes: number
}

export interface PdfImageOptimizationPassResult {
  pdfBytes: ArrayBuffer
  pageCount: number
  imagesOptimized: number
  imagesSkipped: number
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

function getNumeric(dict: PDFDict, key: string): number | null {
  const val = dict.lookup(PDFName.of(key))
  if (val instanceof PDFNumber) return val.asNumber()
  return null
}

function getFilterNames(dict: PDFDict): string[] {
  const filter = dict.lookup(PDFName.of('Filter'))
  if (filter instanceof PDFName) return [filter.decodeText()]
  if (filter instanceof PDFArray) {
    const names: string[] = []
    for (let i = 0; i < filter.size(); i++) {
      const item = filter.lookup(i)
      if (item instanceof PDFName) {
        names.push(item.decodeText())
      }
    }
    return names
  }
  return []
}

function getColorChannels(
  dict: PDFDict,
  doc: PDFDocument,
): { channels: 1 | 3; isSafe: boolean } {
  const cs = dict.lookup(PDFName.of('ColorSpace'))
  if (cs instanceof PDFName) {
    const name = cs.decodeText()
    if (name === 'DeviceRGB') return { channels: 3, isSafe: true }
    if (name === 'DeviceGray') return { channels: 1, isSafe: true }
    return { channels: 3, isSafe: false }
  }
  if (cs instanceof PDFArray && cs.size() >= 2) {
    const first = cs.lookup(0)
    if (first instanceof PDFName && first.decodeText() === 'ICCBased') {
      const profile = cs.lookup(1)
      if (profile instanceof PDFRawStream) {
        const n = getNumeric(profile.dict, 'N')
        if (n === 3) return { channels: 3, isSafe: true }
        if (n === 1) return { channels: 1, isSafe: true }
      }
      // Look up via context if profile is a PDFRef
      const rawRef = cs.get(1)
      if (rawRef instanceof PDFRef) {
        const resolved = doc.context.lookup(rawRef)
        if (resolved instanceof PDFRawStream) {
          const n = getNumeric(resolved.dict, 'N')
          if (n === 3) return { channels: 3, isSafe: true }
          if (n === 1) return { channels: 1, isSafe: true }
        }
      }
    }
  }
  return { channels: 3, isSafe: false }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function unfilterPngPredictor(
  raw: Uint8Array,
  width: number,
  height: number,
  colors: number,
): Uint8Array | null {
  const bpp = colors // 8-bit per component only
  const rowBytes = width * bpp
  const stride = rowBytes + 1
  if (raw.length < stride * height) return null

  const out = new Uint8Array(rowBytes * height)
  let prevRowOffset = -1

  for (let y = 0; y < height; y++) {
    const srcRow = y * stride
    const filterType = raw[srcRow]
    const dstRow = y * rowBytes

    for (let x = 0; x < rowBytes; x++) {
      const val = raw[srcRow + 1 + x]
      const a = x >= bpp ? out[dstRow + x - bpp] : 0
      const b = prevRowOffset >= 0 ? out[prevRowOffset + x] : 0
      const c =
        prevRowOffset >= 0 && x >= bpp ? out[prevRowOffset + x - bpp] : 0

      let decoded: number
      switch (filterType) {
        case 0:
          decoded = val
          break
        case 1:
          decoded = (val + a) & 0xff
          break
        case 2:
          decoded = (val + b) & 0xff
          break
        case 3:
          decoded = (val + ((a + b) >> 1)) & 0xff
          break
        case 4:
          decoded = (val + paethPredictor(a, b, c)) & 0xff
          break
        default:
          return null
      }
      out[dstRow + x] = decoded
    }
    prevRowOffset = dstRow
  }

  return out
}

function pixelsToImageData(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3,
): ImageData | null {
  const expected = width * height * channels
  if (pixels.length < expected) return null

  ensureImageDataClass()
  const rgba = new Uint8ClampedArray(width * height * 4)
  if (channels === 3) {
    for (let i = 0, p = 0; i < width * height; i++, p += 3) {
      const d = i * 4
      rgba[d] = pixels[p]
      rgba[d + 1] = pixels[p + 1]
      rgba[d + 2] = pixels[p + 2]
      rgba[d + 3] = 255
    }
  } else {
    for (let i = 0; i < width * height; i++) {
      const v = pixels[i]
      const d = i * 4
      rgba[d] = v
      rgba[d + 1] = v
      rgba[d + 2] = v
      rgba[d + 3] = 255
    }
  }
  return new ImageData(rgba, width, height)
}

interface CandidateImageStream {
  ref: PDFRef
  stream: PDFRawStream
  width: number
  height: number
  channels: 1 | 3
  kind: 'dct' | 'flate'
  predictor: number
  originalBytes: number
}

function collectCompressibleImages(
  doc: PDFDocument,
  options?: { aggressive?: boolean },
): {
  totalImages: number
  candidates: CandidateImageStream[]
  skippedCount: number
} {
  const aggressive = Boolean(options?.aggressive)
  const minDimension = aggressive ? 32 : 64
  const minBytes = aggressive ? 1536 : 6 * 1024
  const smaskRefs = new Set<string>()
  const indirectObjects = doc.context.enumerateIndirectObjects()

  for (const [, obj] of indirectObjects) {
    if (!(obj instanceof PDFRawStream)) continue
    const subtype = obj.dict.lookup(PDFName.of('Subtype'))
    if (subtype !== PDFName.of('Image')) continue

    const smask = obj.dict.get(PDFName.of('SMask'))
    if (smask instanceof PDFRef) smaskRefs.add(smask.toString())
    const mask = obj.dict.get(PDFName.of('Mask'))
    if (mask instanceof PDFRef) smaskRefs.add(mask.toString())
  }

  let totalImages = 0
  let skippedCount = 0
  const candidates: CandidateImageStream[] = []

  for (const [ref, obj] of indirectObjects) {
    if (!(obj instanceof PDFRawStream)) continue
    const dict = obj.dict
    if (dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) continue

    totalImages++

    // Keep alpha masks / stencil masks untouched so transparency never gets JPEG halos
    if (
      smaskRefs.has(ref.toString()) ||
      dict.lookup(PDFName.of('ImageMask')) === PDFBool.True
    ) {
      skippedCount++
      continue
    }

    const width = getNumeric(dict, 'Width') ?? 0
    const height = getNumeric(dict, 'Height') ?? 0
    const bpc = getNumeric(dict, 'BitsPerComponent') ?? 8

    // Skip tiny icons or non-8-bit images
    if (
      width < minDimension ||
      height < minDimension ||
      bpc !== 8 ||
      obj.contents.length < minBytes ||
      width * height > 32_000_000
    ) {
      skippedCount++
      continue
    }

    // Skip custom /Decode arrays to avoid color inversion
    if (dict.has(PDFName.of('Decode'))) {
      skippedCount++
      continue
    }

    const colorInfo = getColorChannels(dict, doc)
    if (!colorInfo.isSafe) {
      skippedCount++
      continue
    }

    const filters = getFilterNames(dict)
    if (filters.length === 1 && filters[0] === 'DCTDecode') {
      candidates.push({
        ref,
        stream: obj,
        width,
        height,
        channels: colorInfo.channels,
        kind: 'dct',
        predictor: 1,
        originalBytes: obj.contents.length,
      })
    } else if (
      (filters.length === 1 && filters[0] === 'FlateDecode') ||
      filters.length === 0
    ) {
      const parms = dict.lookup(PDFName.of('DecodeParms'))
      let predictor = 1
      if (parms instanceof PDFDict) {
        predictor = getNumeric(parms, 'Predictor') ?? 1
        const parmColors = getNumeric(parms, 'Colors')
        const parmCols = getNumeric(parms, 'Columns')
        if (
          (parmColors !== null && parmColors !== colorInfo.channels) ||
          (parmCols !== null && parmCols !== width)
        ) {
          skippedCount++
          continue
        }
      }
      if (predictor !== 1 && (predictor < 10 || predictor > 15)) {
        skippedCount++
        continue
      }
      candidates.push({
        ref,
        stream: obj,
        width,
        height,
        channels: colorInfo.channels,
        kind: 'flate',
        predictor,
        originalBytes: obj.contents.length,
      })
    } else {
      skippedCount++
    }
  }

  return { totalImages, candidates, skippedCount }
}

async function decodeCandidateImage(
  candidate: CandidateImageStream,
  reencoder: PdfImageReencoder,
): Promise<ImageData | null> {
  if (candidate.kind === 'dct') {
    const copy = candidate.stream.contents.slice().buffer as ArrayBuffer
    const decoded = await reencoder.decodeJpeg(copy)
    if (decoded.width !== candidate.width || decoded.height !== candidate.height) {
      return null
    }
    return decoded
  }

  let rawPixels: Uint8Array
  const filters = getFilterNames(candidate.stream.dict)
  if (filters.length === 1 && filters[0] === 'FlateDecode') {
    rawPixels = inflate(candidate.stream.contents)
  } else {
    rawPixels = candidate.stream.contents
  }

  if (candidate.predictor >= 10) {
    const unfiltered = unfilterPngPredictor(
      rawPixels,
      candidate.width,
      candidate.height,
      candidate.channels,
    )
    if (!unfiltered) return null
    rawPixels = unfiltered
  }

  return pixelsToImageData(
    rawPixels,
    candidate.width,
    candidate.height,
    candidate.channels,
  )
}

export async function inspectPdfStructure(
  pdfBuffer: ArrayBuffer,
): Promise<PdfInspectionSummary> {
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(pdfBuffer, {
      ignoreEncryption: false,
      updateMetadata: false,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/encrypt|password/i.test(msg)) {
      throw new CompressionError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it before compressing.',
        'validation',
      )
    }
    throw new CompressionError(
      'CORRUPTED_FILE',
      'This PDF could not be parsed cleanly.',
      'validation',
    )
  }

  const { totalImages, candidates } = collectCompressibleImages(doc)
  const compressibleImageBytes = candidates.reduce(
    (sum, c) => sum + c.originalBytes,
    0,
  )
  return {
    pageCount: doc.getPageCount(),
    totalImageCount: totalImages,
    compressibleImageCount: candidates.length,
    compressibleImageBytes,
    nonImageOverheadBytes: Math.max(
      0,
      pdfBuffer.byteLength - compressibleImageBytes,
    ),
  }
}

export async function optimizePdfEmbeddedImages(
  pdfBuffer: ArrayBuffer,
  options: {
    jpegQuality: number
    maxDimension: number
    aggressive?: boolean
  },
  reencoder: PdfImageReencoder,
): Promise<PdfImageOptimizationPassResult> {
  const aggressive = Boolean(options.aggressive)
  const doc = await PDFDocument.load(pdfBuffer, {
    ignoreEncryption: false,
    updateMetadata: false,
  })
  const pageCount = doc.getPageCount()
  const { candidates, skippedCount } = collectCompressibleImages(doc, {
    aggressive,
  })

  if (candidates.length === 0) {
    return {
      pdfBytes: pdfBuffer,
      pageCount,
      imagesOptimized: 0,
      imagesSkipped: skippedCount,
    }
  }

  let imagesOptimized = 0
  let imagesSkipped = skippedCount

  for (const candidate of candidates) {
    try {
      const decoded = await decodeCandidateImage(candidate, reencoder)
      if (!decoded) {
        imagesSkipped++
        continue
      }

      let working = decoded
      let targetW = decoded.width
      let targetH = decoded.height
      const longest = Math.max(decoded.width, decoded.height)

      const minDim = aggressive ? 32 : 64
      if (options.maxDimension > 0 && longest > options.maxDimension) {
        const scale = options.maxDimension / longest
        targetW = Math.max(minDim, Math.round(decoded.width * scale))
        targetH = Math.max(minDim, Math.round(decoded.height * scale))
        working = await reencoder.resizeImage(decoded, targetW, targetH)
      }

      const encodedBuf = await reencoder.encodeJpeg(working, options.jpegQuality)
      const encodedBytes = new Uint8Array(encodedBuf)

      const minSavingsRatio = aggressive ? 1 : 0.96
      if (encodedBytes.length >= candidate.originalBytes * minSavingsRatio) {
        imagesSkipped++
        continue
      }

      const newDict = candidate.stream.dict.clone(doc.context)
      newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'))
      newDict.set(PDFName.of('Width'), PDFNumber.of(targetW))
      newDict.set(PDFName.of('Height'), PDFNumber.of(targetH))
      newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'))
      newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
      newDict.set(PDFName.of('Length'), PDFNumber.of(encodedBytes.length))
      newDict.delete(PDFName.of('DecodeParms'))

      const replacement = PDFRawStream.of(newDict, encodedBytes)
      doc.context.assign(candidate.ref, replacement)
      imagesOptimized++
    } catch {
      imagesSkipped++
    }
  }

  if (imagesOptimized === 0) {
    return {
      pdfBytes: pdfBuffer,
      pageCount,
      imagesOptimized: 0,
      imagesSkipped,
    }
  }

  const saved = await doc.save({ useObjectStreams: false })
  return {
    pdfBytes: saved.slice().buffer as ArrayBuffer,
    pageCount,
    imagesOptimized,
    imagesSkipped,
  }
}

/**
 * Writes tool, site, developer, and timestamp metadata into the PDF Info
 * dictionary without exceeding originalBytes or breaking an achieved target.
 */
export async function applyPdfOutputMetadata(
  pdfBuffer: ArrayBuffer,
  originalBytes: number,
  targetBytes: number,
  qpdf?: QpdfEngine,
): Promise<ArrayBuffer> {
  const wasUnderTarget = pdfBuffer.byteLength <= targetBytes
  try {
    const doc = await PDFDocument.load(pdfBuffer, {
      ignoreEncryption: false,
      updateMetadata: false,
    })
    const now = new Date()
    doc.setProducer(`${APP_NAME} (${APP_URL})`)
    doc.setCreator(`${APP_NAME} | Developer: ${APP_DEVELOPER} | ${APP_URL}`)
    if (!doc.getSubject()) {
      doc.setSubject(`Compressed locally with ${APP_NAME} (${APP_URL})`)
    }
    const existingKeywords = (doc.getKeywords() ?? '')
      .split(/[,;]\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
    const mergedKeywords = Array.from(
      new Set([...existingKeywords, APP_NAME, APP_URL, APP_DEVELOPER]),
    )
    doc.setKeywords(mergedKeywords)
    if (!doc.getCreationDate()) {
      doc.setCreationDate(now)
    }
    doc.setModificationDate(now)

    const saved = await doc.save({ useObjectStreams: true })
    let candidate = saved.slice().buffer as ArrayBuffer
    if (qpdf) {
      try {
        const repacked = await qpdf.optimize(candidate)
        if (repacked.data.byteLength < candidate.byteLength) {
          candidate = repacked.data
        }
      } catch {
        // Keep pdf-lib object-stream output if qpdf repack fails
      }
    }

    if (candidate.byteLength > originalBytes) return pdfBuffer
    if (wasUnderTarget && candidate.byteLength > targetBytes) return pdfBuffer
    return candidate
  } catch {
    return pdfBuffer
  }
}
