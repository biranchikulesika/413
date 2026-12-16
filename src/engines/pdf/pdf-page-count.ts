/**
 * Lazily reads PDF page count in the browser without bloating the initial bundle.
 */
export async function readPdfPageCount(file: Blob): Promise<number | null> {
  try {
    const [{ PDFDocument }, buffer] = await Promise.all([
      import('pdf-lib'),
      file.arrayBuffer(),
    ])
    const doc = await PDFDocument.load(buffer, {
      ignoreEncryption: true,
      updateMetadata: false,
    })
    const count = doc.getPageCount()
    return count > 0 ? count : null
  } catch {
    return null
  }
}
