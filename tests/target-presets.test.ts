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

  it('suggests the nearest lower standard upload limit in KB below 5 MB and MB at/above 5 MB', () => {
    expect(suggestDefaultTarget(76 * BYTES_PER_KB)).toEqual({
      value: '50',
      unit: 'KB',
    })
    expect(suggestDefaultTarget(500 * BYTES_PER_KB)).toEqual({
      value: '100',
      unit: 'KB',
    })
    expect(suggestDefaultTarget(2 * BYTES_PER_MB)).toEqual({
      value: '1024',
      unit: 'KB',
    })
    expect(suggestDefaultTarget(5 * BYTES_PER_MB)).toEqual({
      value: '1',
      unit: 'MB',
    })
    expect(suggestDefaultTarget(10 * BYTES_PER_MB)).toEqual({
      value: '1',
      unit: 'MB',
    })
    expect(suggestDefaultTarget(25 * BYTES_PER_MB)).toEqual({
      value: '10',
      unit: 'MB',
    })
    expect(suggestDefaultTarget(40 * BYTES_PER_KB)).toEqual({
      value: '20',
      unit: 'KB',
    })
    expect(suggestDefaultTarget(2 * BYTES_PER_KB)).toEqual({
      value: '1',
      unit: 'KB',
    })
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
