export type SizeUnit = 'KB' | 'MB'

export const BYTES_PER_KB = 1024
export const BYTES_PER_MB = 1024 * 1024

export interface TargetValidation {
  valid: boolean
  error?: string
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

const STANDARD_TARGET_BYTES: readonly number[] = [
  1 * BYTES_PER_KB,
  5 * BYTES_PER_KB,
  10 * BYTES_PER_KB,
  20 * BYTES_PER_KB,
  50 * BYTES_PER_KB,
  100 * BYTES_PER_KB,
  1 * BYTES_PER_MB,
  10 * BYTES_PER_MB,
]

const KB_UNIT_THRESHOLD_BYTES = 5 * BYTES_PER_MB

export function suggestDefaultTarget(originalBytes: number): {
  value: string
  unit: SizeUnit
} {
  if (!Number.isFinite(originalBytes) || originalBytes <= 0) {
    return { value: '', unit: 'KB' }
  }

  let chosenBytes = STANDARD_TARGET_BYTES[0]
  for (let i = STANDARD_TARGET_BYTES.length - 1; i >= 0; i--) {
    if (STANDARD_TARGET_BYTES[i] < originalBytes) {
      chosenBytes = STANDARD_TARGET_BYTES[i]
      break
    }
  }

  const unit: SizeUnit = originalBytes < KB_UNIT_THRESHOLD_BYTES ? 'KB' : 'MB'
  return {
    value: String(fromBytes(chosenBytes, unit)),
    unit,
  }
}

export function validateTargetSize(
  targetBytes: number,
  originalBytes: number,
): TargetValidation {
  if (!Number.isFinite(targetBytes) || targetBytes <= 0) {
    return {
      valid: false,
      targetBytes: 0,
    }
  }

  if (targetBytes < 1024) {
    return {
      valid: false,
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

  return {
    valid: true,
    targetBytes,
  }
}
