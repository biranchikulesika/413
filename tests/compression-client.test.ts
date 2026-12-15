import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CompressionError } from '../src/engines/types'
import { CompressionClient } from '../src/engines/workers/compression-client'
import type { WorkerResponseMessage } from '../src/engines/workers/compression.worker'

class MockWorker {
  static instances: MockWorker[] = []
  onmessage: ((event: MessageEvent<WorkerResponseMessage>) => void) | null =
    null
  onerror: ((event: Event) => void) | null = null
  terminated = false
  posted: unknown[] = []

  constructor() {
    MockWorker.instances.push(this)
  }

  postMessage(data: unknown): void {
    this.posted.push(data)
  }

  emitMessage(msg: WorkerResponseMessage): void {
    this.onmessage?.({ data: msg } as MessageEvent<WorkerResponseMessage>)
  }

  terminate(): void {
    this.terminated = true
  }
}

describe('CompressionClient worker orchestration', () => {
  const originalWorker = globalThis.Worker

  beforeEach(() => {
    MockWorker.instances = []
    ;(globalThis as Record<string, unknown>).Worker = MockWorker
  })

  afterEach(() => {
    ;(globalThis as Record<string, unknown>).Worker = originalWorker
    vi.restoreAllMocks()
  })

  it('lazily spawns worker only when compressing and handles sequential completion', async () => {
    const client = new CompressionClient()
    expect(MockWorker.instances.length).toBe(0)

    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])])
    const promise = client.compress('job-1', blob, 1024)

    // Allow file.arrayBuffer() microtask to resolve
    await vi.waitFor(() => expect(MockWorker.instances.length).toBe(1))
    const worker = MockWorker.instances[0]
    expect(worker.posted.length).toBe(1)

    const outBuf = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer
    worker.emitMessage({
      type: 'result',
      jobId: 'job-1',
      result: {
        data: outBuf,
        mimeType: 'image/jpeg',
        format: 'jpeg',
        category: 'image',
        originalBytes: 4,
        compressedBytes: 4,
        targetBytes: 1024,
        reductionPercent: 0,
        targetAchieved: true,
        strategy: 'mozjpeg',
      },
    })

    const res = await promise
    expect(res.targetAchieved).toBe(true)
    client.dispose()
    expect(worker.terminated).toBe(true)
  })

  it('terminates active worker immediately on cancel and continues queued jobs on a fresh worker', async () => {
    const client = new CompressionClient()
    const blob1 = new Blob([new Uint8Array(16)])
    const blob2 = new Blob([new Uint8Array(16)])

    const p1 = client.compress('job-1', blob1, 1024)
    const p2 = client.compress('job-2', blob2, 1024)

    await vi.waitFor(() => expect(MockWorker.instances.length).toBe(1))
    const firstWorker = MockWorker.instances[0]

    client.cancel('job-1')
    await expect(p1).rejects.toMatchObject<Partial<CompressionError>>({
      code: 'CANCELLED',
    })
    expect(firstWorker.terminated).toBe(true)

    await vi.waitFor(() => expect(MockWorker.instances.length).toBe(2))
    const secondWorker = MockWorker.instances[1]
    expect(secondWorker.terminated).toBe(false)

    secondWorker.emitMessage({
      type: 'result',
      jobId: 'job-2',
      result: {
        data: new ArrayBuffer(8),
        mimeType: 'application/pdf',
        format: 'pdf',
        category: 'pdf',
        originalBytes: 16,
        compressedBytes: 8,
        targetBytes: 1024,
        reductionPercent: 50,
        targetAchieved: true,
        strategy: 'qpdf-lossless',
      },
    })

    const res2 = await p2
    expect(res2.compressedBytes).toBe(8)
    client.dispose()
  })
})
