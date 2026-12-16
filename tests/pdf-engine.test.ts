import path from 'node:path'
import { deflate } from 'pako'
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  StandardFonts,
} from 'pdf-lib'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { detectFileSignature } from '../src/engines/file-signature'
import { compressPdf } from '../src/engines/pdf/pdf-compressor'
import { readPdfPageCount } from '../src/engines/pdf/pdf-page-count'
import { createBrowserQpdfEngine } from '../src/engines/pdf/qpdf-runner'
import { CompressionError } from '../src/engines/types'
import { getNodeImageCodecs } from './node-codecs'

const QPDF_WASM_PATH = path.resolve(
  import.meta.dirname,
  '../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm',
)

async function extractPdfTextWithPdfJs(pdfBuffer: ArrayBuffer): Promise<{
  pageCount: number
  text: string
}> {
  const standardFontDataUrl =
    path.resolve(
      import.meta.dirname,
      '../node_modules/pdfjs-dist/standard_fonts',
    ) + '/'

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBuffer.slice(0)),
    useWorkerFetch: false,
    isEvalSupported: false,
    standardFontDataUrl,
    verbosity: 0,
  })
  const pdf = await loadingTask.promise
  const texts: string[] = []
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const content = await page.getTextContent()
    const pageText = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
    texts.push(pageText)
  }
  await loadingTask.destroy()
  return {
    pageCount: pdf.numPages,
    text: texts.join('\n'),
  }
}

async function createPdfWithEmbeddedPhotoAndText(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)

  const page1 = doc.addPage([612, 792])
  page1.drawText('413 Privacy Verification Document', {
    x: 48,
    y: 720,
    size: 18,
    font,
  })

  // Embed a large 900x600 noisy Flate RGB image inside the PDF
  const width = 900
  const height = 600
  const rgb = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      const noise = ((x * 2654435761) ^ (y * 2246822519)) & 0x3f
      rgb[idx] = Math.min(255, Math.round((x / width) * 190) + noise)
      rgb[idx + 1] = Math.min(255, Math.round((y / height) * 190) + noise)
      rgb[idx + 2] = Math.min(255, 100 + noise)
    }
  }
  const flateBytes = deflate(rgb)
  const imgDict = doc.context.obj({
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    Width: PDFNumber.of(width),
    Height: PDFNumber.of(height),
    ColorSpace: PDFName.of('DeviceRGB'),
    BitsPerComponent: PDFNumber.of(8),
    Filter: PDFName.of('FlateDecode'),
    Length: PDFNumber.of(flateBytes.length),
  })
  const imgStream = PDFRawStream.of(imgDict, flateBytes)
  const imgRef = doc.context.register(imgStream)

  page1.node.setXObject(PDFName.of('Im1'), imgRef)

  const page2 = doc.addPage([612, 792])
  page2.drawText('Second page text remains selectable', {
    x: 48,
    y: 720,
    size: 14,
    font,
  })

  const bytes = await doc.save({ useObjectStreams: false })
  return bytes.slice().buffer as ArrayBuffer
}

describe('PDF compression engine (real QPDF WASM + pdf-lib + MozJPEG + PDF.js verification)', () => {
  it('optimizes PDFs with embedded images to hit target size while preserving selectable text and page count', async () => {
    const codecs = await getNodeImageCodecs()
    const qpdf = createBrowserQpdfEngine(QPDF_WASM_PATH)
    const samplePdf = await createPdfWithEmbeddedPhotoAndText()

    // Target 35% of original size (impossible with structural QPDF alone!)
    const targetBytes = Math.round(samplePdf.byteLength * 0.35)

    const result = await compressPdf(samplePdf, targetBytes, undefined, {
      qpdf,
      imageReencoder: {
        decodeJpeg: codecs.decodeJpeg,
        encodeJpeg: codecs.encodeJpeg,
        resizeImage: codecs.resizeImage,
      },
    })

    expect(result.format).toBe('pdf')
    expect(detectFileSignature(result.data).format).toBe('pdf')
    expect(result.compressedBytes).toBeLessThanOrEqual(targetBytes)
    expect(result.targetAchieved).toBe(true)
    expect(result.strategy).toBe('qpdf-image-recompression')
    expect(result.metadata?.imagesOptimized).toBe(1)

    // Verify with PDF.js that compressed PDF parses, keeps all pages, and retains text!
    const verified = await extractPdfTextWithPdfJs(result.data)
    expect(verified.pageCount).toBe(2)
    expect(verified.text).toContain('413 Privacy Verification Document')
    expect(verified.text).toContain('Second page text remains selectable')

    const taggedDoc = await PDFDocument.load(result.data, {
      updateMetadata: false,
    })
    expect(taggedDoc.getProducer()).toContain('413: Make it fit')
    expect(taggedDoc.getProducer()).toContain('https://413.kulesika.in')
    expect(taggedDoc.getCreator()).toContain('Biranchi Kulesika')
    expect(taggedDoc.getKeywords()).toContain('https://413.kulesika.in')
    expect(taggedDoc.getModificationDate()).toBeInstanceOf(Date)
  })

  it('preserves text-only PDFs and explains when an impossible target cannot be reached without rasterization', async () => {
    const codecs = await getNodeImageCodecs()
    const qpdf = createBrowserQpdfEngine(QPDF_WASM_PATH)

    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    for (let p = 0; p < 8; p++) {
      const page = doc.addPage([612, 792])
      for (let line = 0; line < 20; line++) {
        page.drawText(
          `Page ${p + 1} Line ${line + 1}: Pure vector text PDF that should never be rasterized (${(p * 17 + line * 31) % 97})`,
          {
            x: 42,
            y: 740 - line * 30,
            size: 11,
            font,
          },
        )
      }
    }
    const bytes = (await doc.save({ useObjectStreams: false })).slice()
      .buffer as ArrayBuffer

    const result = await compressPdf(bytes, 512, undefined, {
      qpdf,
      imageReencoder: {
        decodeJpeg: codecs.decodeJpeg,
        encodeJpeg: codecs.encodeJpeg,
        resizeImage: codecs.resizeImage,
      },
    })

    expect(result.targetAchieved).toBe(false)
    expect(result.explanation).toContain('text')
    const verified = await extractPdfTextWithPdfJs(result.data)
    expect(verified.pageCount).toBe(8)
    expect(verified.text).toContain(
      'Pure vector text PDF that should never be rasterized',
    )
  })

  it('rejects corrupted PDF files with a clear CompressionError', async () => {
    const codecs = await getNodeImageCodecs()
    const qpdf = createBrowserQpdfEngine(QPDF_WASM_PATH)
    const corrupt = new TextEncoder().encode(
      '%PDF-1.7\n%corrupt payload without valid xref or trailer',
    ).buffer

    await expect(
      compressPdf(corrupt, 1024, undefined, {
        qpdf,
        imageReencoder: {
          decodeJpeg: codecs.decodeJpeg,
          encodeJpeg: codecs.encodeJpeg,
          resizeImage: codecs.resizeImage,
        },
      }),
    ).rejects.toBeInstanceOf(CompressionError)
  })

  it('reads PDF page count before compression and returns null on invalid bytes', async () => {
    const samplePdf = await createPdfWithEmbeddedPhotoAndText()
    expect(await readPdfPageCount(new Blob([samplePdf]))).toBe(2)
    expect(await readPdfPageCount(new Blob([new Uint8Array([1, 2, 3])]))).toBeNull()
  })

  it('escalates image compression aggressively to meet very tight PDF target sizes', async () => {
    const codecs = await getNodeImageCodecs()
    const qpdf = createBrowserQpdfEngine(QPDF_WASM_PATH)
    const samplePdf = await createPdfWithEmbeddedPhotoAndText()

    // Extreme target (~4% of original size) requiring passes deeper than q=46 / 1200px
    const tightTarget = Math.max(8 * 1024, Math.round(samplePdf.byteLength * 0.04))

    const result = await compressPdf(samplePdf, tightTarget, undefined, {
      qpdf,
      imageReencoder: {
        decodeJpeg: codecs.decodeJpeg,
        encodeJpeg: codecs.encodeJpeg,
        resizeImage: codecs.resizeImage,
      },
    })

    expect(result.targetAchieved).toBe(true)
    expect(result.compressedBytes).toBeLessThanOrEqual(tightTarget)
    const verified = await extractPdfTextWithPdfJs(result.data)
    expect(verified.pageCount).toBe(2)
    expect(verified.text).toContain('413 Privacy Verification Document')
  })
})
