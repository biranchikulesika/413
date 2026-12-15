import type { EngineCategory } from './types'

export type SizeUnit = 'KB' | 'MB'

export const BYTES_PER_KB = 1024
export const BYTES_PER_MB = 1024 * 1024

export interface TargetValidation {
  valid: boolean
  error?: string
  warning?: string
  targetBytes: number
}

export function toBytes(value: number, unit: SizeUnit): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const multiplier = unit === 'MB' ? BYTES_PER_MB : BYTES_PER_KB
  return Math.round(value * multiplier)
}

/**
 * Applies a silent 10% extra reduction to the target byte budget so outputs stay
 * comfortably below the user's target across metadata and 1000/1024 unit views.
 */
export function computeEffectiveTargetBytes(userTargetBytes: number): number {
  if (!Number.isFinite(userTargetBytes) || userTargetBytes <= 0) return 0
  return Math.max(1, Math.round(userTargetBytes * 0.9))
}

export function fromBytes(bytes: number, unit: SizeUnit): number {
  const multiplier = unit === 'MB' ? BYTES_PER_MB : BYTES_PER_KB
  const raw = bytes / multiplier
  return Number(raw.toFixed(unit === 'MB' ? 2 : 0))
}

export function suggestDefaultTarget(originalBytes: number): {
  value: string
  unit: SizeUnit
} {
  if (!Number.isFinite(originalBytes) || originalBytes <= 0) {
    return { value: '', unit: 'KB' }
  }
  // Aim for 20% reduction (80% of original size) using MB when >= 1 MB, else KB
  const ideal = Math.round(originalBytes * 0.8)
  if (ideal >= BYTES_PER_MB) {
    const rawMb = ideal / BYTES_PER_MB
    const mb = Math.max(0.1, Number(rawMb.toFixed(rawMb < 10 ? 2 : 1)))
    if (toBytes(mb, 'MB') <= originalBytes) {
      return { value: String(mb), unit: 'MB' }
    }
  }
  const maxKb = Math.max(1, Math.floor(originalBytes / BYTES_PER_KB))
  let kb = Math.max(1, Math.min(maxKb, Math.round(ideal / BYTES_PER_KB)))
  if (kb === maxKb && maxKb > 1) {
    kb = maxKb - 1
  }
  return { value: String(kb), unit: 'KB' }
}

export function validateTargetSize(
  targetBytes: number,
  originalBytes: number,
  category?: EngineCategory,
): TargetValidation {
  if (!Number.isFinite(targetBytes) || targetBytes <= 0) {
    return {
      valid: false,
      error: 'Enter a target size greater than zero.',
      targetBytes: 0,
    }
  }

  if (targetBytes < 1024) {
    return {
      valid: false,
      error: 'Target size must be at least 1 KB.',
      targetBytes,
    }
  }

  if (originalBytes > 0 && targetBytes > originalBytes) {
    return {
      valid: false,
      error: 'Target size must be less than the original file size.',
      targetBytes,
    }
  }

  let warning: string | undefined
  if (originalBytes > 0) {
    const ratio = targetBytes / originalBytes
    if (category === 'pdf' && ratio < 0.15) {
      warning =
        'Very aggressive PDF target. Text and vectors will be preserved, so the file may stop above target if images cannot be compressed further.'
    }
  }

  return {
    valid: true,
    warning,
    targetBytes,
  }
}
