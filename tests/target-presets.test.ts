import { describe, expect, it } from 'vitest'
import {
  BYTES_PER_KB,
  BYTES_PER_MB,
  computeEffectiveTargetBytes,
  fromBytes,
  suggestDefaultTarget,
  toBytes,
  validateTargetSize,
} from '../src/engines/target-presets'
import { formatBytes } from '../src/lib/utils'

describe('target-presets', () => {
  it('converts KB and MB consistently using 1024 base', () => {
    expect(toBytes(500, 'KB')).toBe(500 * BYTES_PER_KB)
    expect(toBytes(1.5, 'MB')).toBe(Math.round(1.5 * BYTES_PER_MB))
    expect(fromBytes(2 * BYTES_PER_MB, 'MB')).toBe(2)
  })

  it('validates target size against original size and only emits an error when exceeding original size', () => {
    const orig = 1 * BYTES_PER_MB
    const zero = validateTargetSize(0, orig)
    expect(zero.valid).toBe(false)
    expect(zero.error).toBeUndefined()

    const tooSmall = validateTargetSize(512, orig)
    expect(tooSmall.valid).toBe(false)
    expect(tooSmall.error).toBeUndefined()

    expect(validateTargetSize(orig, orig).valid).toBe(true)

    const tooLarge = validateTargetSize(orig + 1, orig)
    expect(tooLarge.valid).toBe(false)
    expect(tooLarge.error).toBe(
      'Target size must be less than the original file size.',
    )

    const valid = validateTargetSize(500 * BYTES_PER_KB, orig)
    expect(valid.valid).toBe(true)

    const aggressive = validateTargetSize(30 * BYTES_PER_KB, orig)
    expect(aggressive.valid).toBe(true)
    expect(aggressive.error).toBeUndefined()
  })

  it('suggests default targets 20% below original size and picks KB/MB from reduced size', () => {
    const small = suggestDefaultTarget(400 * BYTES_PER_KB)
    expect(small.unit).toBe('KB')
    expect(Number(small.value)).toBe(320)

    // 1.1 MB -> 0.88 MB (< 1 MB), so it switches to KB
    const crossesToKb = suggestDefaultTarget(Math.round(1.1 * BYTES_PER_MB))
    expect(crossesToKb.unit).toBe('KB')
    expect(Number(crossesToKb.value)).toBe(901)

    const tiny = suggestDefaultTarget(2 * BYTES_PER_KB)
    expect(tiny.unit).toBe('KB')
    expect(Number(tiny.value)).toBe(1)

    const large = suggestDefaultTarget(5 * BYTES_PER_MB)
    expect(large.unit).toBe('MB')
    expect(Number(large.value)).toBe(4)

    const fractionalMb = suggestDefaultTarget(Math.round(1.4 * BYTES_PER_MB))
    expect(fractionalMb.unit).toBe('MB')
    expect(Number(fractionalMb.value)).toBe(1.12)
  })

  it('computes a silent 10% smaller internal target and handles tiny/invalid edges', () => {
    expect(computeEffectiveTargetBytes(50 * BYTES_PER_KB)).toBe(45 * BYTES_PER_KB)
    expect(computeEffectiveTargetBytes(1024)).toBe(922)
    expect(computeEffectiveTargetBytes(1)).toBe(1)
    expect(computeEffectiveTargetBytes(0)).toBe(0)
    expect(computeEffectiveTargetBytes(-500)).toBe(0)
    expect(computeEffectiveTargetBytes(Number.NaN)).toBe(0)
  })

  it('formats file sizes up to 2 decimal places cleanly across B, KB, and MB', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(45 * BYTES_PER_KB)).toBe('45 KB')
    expect(formatBytes(Math.round(45.5 * BYTES_PER_KB))).toBe('45.5 KB')
    expect(formatBytes(52009)).toBe('50.79 KB')
    expect(formatBytes(BYTES_PER_MB - 1)).toBe('1 MB')
    expect(formatBytes(1 * BYTES_PER_MB)).toBe('1 MB')
    expect(formatBytes(Math.round(1.5 * BYTES_PER_MB))).toBe('1.5 MB')
    expect(formatBytes(Math.round(15.24 * BYTES_PER_MB))).toBe('15.24 MB')
  })
})
