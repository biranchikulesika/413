import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  }
  const mb = kb / 1024
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`
}

export function buildCompressedFilename(
  originalName: string,
  format: 'pdf' | 'jpeg' | 'png' | 'webp' | 'avif',
): string {
  const dotIndex = originalName.lastIndexOf('.')
  const rawBase = dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName
  const base = rawBase.replace(/_compressed$/i, '') || rawBase
  const extMap: Record<typeof format, string> = {
    pdf: 'pdf',
    jpeg: 'jpg',
    png: 'png',
    webp: 'webp',
    avif: 'avif',
  }
  const originalExt =
    dotIndex > 0 ? originalName.slice(dotIndex + 1).toLowerCase() : ''
  const ext =
    format === 'jpeg' && originalExt === 'jpeg' ? 'jpeg' : extMap[format]
  return `${base}_compressed.${ext}`
}

export function splitFilenameMiddle(name: string): [string, string] {
  if (name.length <= 16) return [name, '']
  const dotIndex = name.lastIndexOf('.')
  const extLen =
    dotIndex > 0 && name.length - dotIndex <= 8 ? name.length - dotIndex : 0
  const tailLen = Math.min(name.length - 6, Math.max(8, extLen + 5))
  if (tailLen <= 0) return [name, '']
  const splitAt = name.length - tailLen
  return [name.slice(0, splitAt), name.slice(splitAt)]
}
