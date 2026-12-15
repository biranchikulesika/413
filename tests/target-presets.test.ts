import { describe, expect, it } from 'vitest'
import {
  BYTES_PER_KB,
  BYTES_PER_MB,
  fromBytes,
  suggestDefaultTarget,
  toBytes,
  validateTargetSize,
} from '../src/engines/target-presets'

describe('target-presets', () => {
  it('converts KB and MB consistently using 1024 base', () => {
    expect(toBytes(500, 'KB')).toBe(500 * BYTES_PER_KB)
    expect(toBytes(1.5, 'MB')).toBe(Math.round(1.5 * BYTES_PER_MB))
    expect(fromBytes(2 * BYTES_PER_MB, 'MB')).toBe(2)
  })

  it('validates target size against original size (<= original allowed)', () => {
    const orig = 1 * BYTES_PER_MB
    expect(validateTargetSize(0, orig).valid).toBe(false)
    expect(validateTargetSize(512, orig).valid).toBe(false)
    expect(validateTargetSize(orig, orig).valid).toBe(true)
    expect(validateTargetSize(orig + 1, orig).valid).toBe(false)

    const valid = validateTargetSize(500 * BYTES_PER_KB, orig)
    expect(valid.valid).toBe(true)
    expect(valid.warning).toBeUndefined()

    const aggressive = validateTargetSize(30 * BYTES_PER_KB, orig, 'pdf')
    expect(aggressive.valid).toBe(true)
    expect(aggressive.warning).toBeTruthy()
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
})
