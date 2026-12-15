import { formatBytes } from '../lib/utils'

export const APP_NAME = '413: Make it fit'
export const APP_URL = 'https://413.kulesika.in'
export const APP_DEVELOPER = 'Biranchi Kulesika'

export interface OutputMetadataContext {
  originalBytes: number
  compressedBytes: number
  format: 'pdf' | 'jpeg' | 'png' | 'webp' | 'avif'
  timestamp?: Date
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function toAsciiBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length)
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    bytes[i] = code >= 0x20 && code <= 0x7e ? code : 0x3f
  }
  return bytes
}

function formatExifTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function buildDescription(ctx: OutputMetadataContext, iso: string): string {
  return `Compressed locally with ${APP_NAME} (${APP_URL}) | Developer: ${APP_DEVELOPER} | ${formatBytes(ctx.originalBytes)} -> ${formatBytes(ctx.compressedBytes)} | ${iso}`
}

function buildXmpXml(ctx: OutputMetadataContext, date: Date): Uint8Array {
  const iso = date.toISOString()
  const desc = buildDescription(ctx, iso)
  const xml = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><xmp:CreatorTool>${escapeXml(APP_NAME)}</xmp:CreatorTool><xmp:ModifyDate>${escapeXml(iso)}</xmp:ModifyDate><dc:source>${escapeXml(APP_URL)}</dc:source><dc:contributor><rdf:Bag><rdf:li>${escapeXml(APP_DEVELOPER)}</rdf:li></rdf:Bag></dc:contributor><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(desc)}</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="r"?>`
  return new TextEncoder().encode(xml)
}

/**
 * Builds a minimal, valid little-endian TIFF IFD0 block containing
 * ImageDescription (0x010E), Software (0x0131), and DateTime (0x0132).
 */
function buildExifTiffBytes(ctx: OutputMetadataContext, date: Date): Uint8Array {
  const iso = date.toISOString()
  const entries: Array<{ tag: number; bytes: Uint8Array }> = [
    {
      tag: 0x010e, // ImageDescription
      bytes: toAsciiBytes(`${buildDescription(ctx, iso)}\0`),
    },
    {
      tag: 0x0131, // Software
      bytes: toAsciiBytes(`${APP_NAME} (${APP_URL})\0`),
    },
    {
      tag: 0x0132, // DateTime
      bytes: toAsciiBytes(`${formatExifTimestamp(date)}\0`),
    },
  ]

  const ifdOffset = 8
  const ifdSize = 2 + entries.length * 12 + 4
  let dataOffset = ifdOffset + ifdSize
  const totalStringBytes = entries.reduce((sum, e) => sum + e.bytes.length, 0)
  const out = new Uint8Array(dataOffset + totalStringBytes)
  const view = new DataView(out.buffer)

  // TIFF Header: Little-endian 'II', magic 42, IFD0 offset = 8
  out[0] = 0x49
  out[1] = 0x49
  view.setUint16(2, 42, true)
  view.setUint32(4, ifdOffset, true)

  // IFD0 entry count
  view.setUint16(ifdOffset, entries.length, true)

  let cursor = ifdOffset + 2
  for (const entry of entries) {
    view.setUint16(cursor, entry.tag, true)
    view.setUint16(cursor + 2, 2, true) // ASCII
    view.setUint32(cursor + 4, entry.bytes.length, true)
    view.setUint32(cursor + 8, dataOffset, true)
    out.set(entry.bytes, dataOffset)
    dataOffset += entry.bytes.length
    cursor += 12
  }

  // Next IFD offset = 0
  view.setUint32(cursor, 0, true)
  return out
}

// ---------------------------------------------------------------------------
// PNG (W3C PNG tEXt chunks inserted before IEND)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngTextChunk(keyword: string, text: string): Uint8Array {
  const keyBytes = toAsciiBytes(keyword)
  const textBytes = toAsciiBytes(text)
  const dataLen = keyBytes.length + 1 + textBytes.length
  const chunk = new Uint8Array(12 + dataLen)
  const view = new DataView(chunk.buffer)

  view.setUint32(0, dataLen, false)
  chunk[4] = 0x74 // 't'
  chunk[5] = 0x45 // 'E'
  chunk[6] = 0x58 // 'X'
  chunk[7] = 0x74 // 't'
  chunk.set(keyBytes, 8)
  chunk[8 + keyBytes.length] = 0
  chunk.set(textBytes, 8 + keyBytes.length + 1)

  const crc = crc32(chunk.subarray(4, 8 + dataLen))
  view.setUint32(8 + dataLen, crc, false)
  return chunk
}

function embedPngMetadata(
  buffer: ArrayBuffer,
  ctx: OutputMetadataContext,
  date: Date,
): ArrayBuffer {
  const src = new Uint8Array(buffer)
  // Verify PNG signature
  if (
    src.length < 20 ||
    src[0] !== 0x89 ||
    src[1] !== 0x50 ||
    src[2] !== 0x4e ||
    src[3] !== 0x47
  ) {
    return buffer
  }

  const view = new DataView(buffer)
  let offset = 8
  let iendOffset = -1
  while (offset + 12 <= src.length) {
    const len = view.getUint32(offset, false)
    const type = String.fromCharCode(
      src[offset + 4],
      src[offset + 5],
      src[offset + 6],
      src[offset + 7],
    )
    if (type === 'IEND') {
      iendOffset = offset
      break
    }
    offset += 12 + len
  }
  if (iendOffset === -1) return buffer

  const iso = date.toISOString()
  const chunks = [
    makePngTextChunk('Software', APP_NAME),
    makePngTextChunk('Source', APP_URL),
    makePngTextChunk('Author', APP_DEVELOPER),
    makePngTextChunk('Creation Time', iso),
    makePngTextChunk('Comment', buildDescription(ctx, iso)),
  ]
  const extraLen = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(src.length + extraLen)
  out.set(src.subarray(0, iendOffset), 0)
  let writePos = iendOffset
  for (const chunk of chunks) {
    out.set(chunk, writePos)
    writePos += chunk.length
  }
  out.set(src.subarray(iendOffset), writePos)
  return out.buffer
}

// ---------------------------------------------------------------------------
// JPEG (APP1 Exif + APP1 XMP segments)
// ---------------------------------------------------------------------------

function makeJpegApp1Segment(header: Uint8Array, payload: Uint8Array): Uint8Array {
  const segmentDataLen = header.length + payload.length
  const out = new Uint8Array(4 + segmentDataLen)
  out[0] = 0xff
  out[1] = 0xe1
  out[2] = ((segmentDataLen + 2) >> 8) & 0xff
  out[3] = (segmentDataLen + 2) & 0xff
  out.set(header, 4)
  out.set(payload, 4 + header.length)
  return out
}

function embedJpegMetadata(
  buffer: ArrayBuffer,
  ctx: OutputMetadataContext,
  date: Date,
  includeXmp: boolean,
): ArrayBuffer {
  const src = new Uint8Array(buffer)
  if (src.length < 4 || src[0] !== 0xff || src[1] !== 0xd8) {
    return buffer
  }

  let insertPos = 2
  let hasExif = false
  let hasXmp = false
  let offset = 2
  while (offset + 4 <= src.length && src[offset] === 0xff) {
    const marker = src[offset + 1]
    if (marker === 0xda || marker === 0xd9) break
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    const segLen = (src[offset + 2] << 8) | src[offset + 3]
    if (segLen < 2 || offset + 2 + segLen > src.length) break

    // Keep JFIF APP0 right after SOI
    if (marker === 0xe0 && offset === 2) {
      insertPos = offset + 2 + segLen
    }
    if (marker === 0xe1) {
      const segHead = String.fromCharCode(
        ...src.subarray(offset + 4, Math.min(offset + 34, offset + 2 + segLen)),
      )
      if (segHead.startsWith('Exif\0\0')) hasExif = true
      if (segHead.startsWith('http://ns.adobe.com/xap/1.0/\0')) hasXmp = true
    }
    offset += 2 + segLen
  }

  const segments: Uint8Array[] = []
  if (!hasExif) {
    segments.push(
      makeJpegApp1Segment(
        toAsciiBytes('Exif\0\0'),
        buildExifTiffBytes(ctx, date),
      ),
    )
  }
  if (includeXmp && !hasXmp) {
    segments.push(
      makeJpegApp1Segment(
        toAsciiBytes('http://ns.adobe.com/xap/1.0/\0'),
        buildXmpXml(ctx, date),
      ),
    )
  }

  if (segments.length === 0) return buffer
  const extraLen = segments.reduce((sum, s) => sum + s.length, 0)
  const out = new Uint8Array(src.length + extraLen)
  out.set(src.subarray(0, insertPos), 0)
  let pos = insertPos
  for (const seg of segments) {
    out.set(seg, pos)
    pos += seg.length
  }
  out.set(src.subarray(insertPos), pos)
  return out.buffer
}

// ---------------------------------------------------------------------------
// WebP (RIFF EXIF + XMP chunks, upgrading simple VP8/VP8L to VP8X if needed)
// ---------------------------------------------------------------------------

function makeRiffChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const paddedLen = payload.length + (payload.length & 1)
  const chunk = new Uint8Array(8 + paddedLen)
  const view = new DataView(chunk.buffer)
  chunk.set(toAsciiBytes(fourCC), 0)
  view.setUint32(4, payload.length, true)
  chunk.set(payload, 8)
  return chunk
}

function parseWebpDimensionsFromChunks(
  src: Uint8Array,
): { width: number; height: number; hasAlpha: boolean } | null {
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength)
  let offset = 12
  let width = 0
  let height = 0
  let hasAlpha = false
  while (offset + 8 <= src.length) {
    const fourCC = String.fromCharCode(
      src[offset],
      src[offset + 1],
      src[offset + 2],
      src[offset + 3],
    )
    const len = view.getUint32(offset + 4, true)
    const p = offset + 8
    if (p + len > src.length) break
    if (fourCC === 'ALPH') hasAlpha = true
    if (fourCC === 'VP8 ' && len >= 10) {
      width = (src[p + 6] | (src[p + 7] << 8)) & 0x3fff
      height = (src[p + 8] | (src[p + 9] << 8)) & 0x3fff
    } else if (fourCC === 'VP8L' && len >= 5) {
      const b0 = src[p + 1]
      const b1 = src[p + 2]
      const b2 = src[p + 3]
      const b3 = src[p + 4]
      width = 1 + (((b1 & 0x3f) << 8) | b0)
      height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
      if ((b3 & 0x10) !== 0) hasAlpha = true
    }
    offset += 8 + len + (len & 1)
  }
  return width > 0 && height > 0 ? { width, height, hasAlpha } : null
}

function embedWebpMetadata(
  buffer: ArrayBuffer,
  ctx: OutputMetadataContext,
  date: Date,
  includeXmp: boolean,
): ArrayBuffer {
  const src = new Uint8Array(buffer)
  if (src.length < 20) return buffer
  const riffHead = String.fromCharCode(src[0], src[1], src[2], src[3])
  const webpHead = String.fromCharCode(src[8], src[9], src[10], src[11])
  if (riffHead !== 'RIFF' || webpHead !== 'WEBP') return buffer

  const view = new DataView(buffer)
  const existingChunks: Array<{ fourCC: string; raw: Uint8Array }> = []
  let hasVp8x = false
  let hasExif = false
  let hasXmp = false
  let offset = 12

  while (offset + 8 <= src.length) {
    const fourCC = String.fromCharCode(
      src[offset],
      src[offset + 1],
      src[offset + 2],
      src[offset + 3],
    )
    const len = view.getUint32(offset + 4, true)
    const totalChunkLen = 8 + len + (len & 1)
    if (offset + totalChunkLen > src.length) return buffer
    if (fourCC === 'VP8X') hasVp8x = true
    if (fourCC === 'EXIF') hasExif = true
    if (fourCC === 'XMP ') hasXmp = true
    existingChunks.push({
      fourCC,
      raw: src.slice(offset, offset + totalChunkLen),
    })
    offset += totalChunkLen
  }

  const extraChunks: Uint8Array[] = []
  if (!hasExif) {
    extraChunks.push(makeRiffChunk('EXIF', buildExifTiffBytes(ctx, date)))
  }
  if (includeXmp && !hasXmp) {
    extraChunks.push(makeRiffChunk('XMP ', buildXmpXml(ctx, date)))
  }
  if (extraChunks.length === 0) return buffer

  const addingExif = !hasExif
  const addingXmp = includeXmp && !hasXmp

  const outChunks: Uint8Array[] = []
  if (hasVp8x) {
    for (const c of existingChunks) {
      if (c.fourCC === 'VP8X' && c.raw.length >= 18) {
        if (addingExif) c.raw[8] |= 0x08
        if (addingXmp) c.raw[8] |= 0x04
      }
      outChunks.push(c.raw)
    }
  } else {
    const dims = parseWebpDimensionsFromChunks(src)
    if (!dims) return buffer
    const vp8xPayload = new Uint8Array(10)
    vp8xPayload[0] =
      (dims.hasAlpha ? 0x10 : 0) |
      (addingExif ? 0x08 : 0) |
      (addingXmp ? 0x04 : 0)
    const w = dims.width - 1
    const h = dims.height - 1
    vp8xPayload[4] = w & 0xff
    vp8xPayload[5] = (w >> 8) & 0xff
    vp8xPayload[6] = (w >> 16) & 0xff
    vp8xPayload[7] = h & 0xff
    vp8xPayload[8] = (h >> 8) & 0xff
    vp8xPayload[9] = (h >> 16) & 0xff
    outChunks.push(makeRiffChunk('VP8X', vp8xPayload))
    for (const c of existingChunks) {
      outChunks.push(c.raw)
    }
  }

  outChunks.push(...extraChunks)
  const bodyLen = 4 + outChunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(8 + bodyLen)
  const outView = new DataView(out.buffer)
  out.set(toAsciiBytes('RIFF'), 0)
  outView.setUint32(4, bodyLen, true)
  out.set(toAsciiBytes('WEBP'), 8)

  let writePos = 12
  for (const chunk of outChunks) {
    out.set(chunk, writePos)
    writePos += chunk.length
  }
  return out.buffer
}

// ---------------------------------------------------------------------------
// Public Entry Points
// ---------------------------------------------------------------------------

/**
 * Embeds tool, site, developer, and timestamp metadata into supported image
 * formats without exceeding the original byte size (or breaking a met target).
 */
export function applyImageOutputMetadata(
  buffer: ArrayBuffer,
  ctx: OutputMetadataContext,
  targetBytes: number,
): ArrayBuffer {
  const date = ctx.timestamp ?? new Date()
  const wasUnderTarget = buffer.byteLength <= targetBytes

  const fits = (candidate: ArrayBuffer): boolean => {
    if (candidate.byteLength > ctx.originalBytes) return false
    if (wasUnderTarget && candidate.byteLength > targetBytes) return false
    return true
  }

  if (ctx.format === 'png') {
    const tagged = embedPngMetadata(buffer, ctx, date)
    return fits(tagged) ? tagged : buffer
  }

  if (ctx.format === 'jpeg') {
    const withXmp = embedJpegMetadata(buffer, ctx, date, true)
    if (fits(withXmp)) return withXmp
    const exifOnly = embedJpegMetadata(buffer, ctx, date, false)
    return fits(exifOnly) ? exifOnly : buffer
  }

  if (ctx.format === 'webp') {
    const withXmp = embedWebpMetadata(buffer, ctx, date, true)
    if (fits(withXmp)) return withXmp
    const exifOnly = embedWebpMetadata(buffer, ctx, date, false)
    return fits(exifOnly) ? exifOnly : buffer
  }

  // AVIF ISOBMFF offsets are left unmodified to preserve container integrity
  return buffer
}
