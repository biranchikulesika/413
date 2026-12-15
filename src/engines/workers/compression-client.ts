import {
  CompressionError,
  type CompressionResult,
  type ProgressCallback,
} from '../types'
import type {
  WorkerRequestMessage,
  WorkerResponseMessage,
} from './compression.worker'

interface QueuedJob {
  jobId: string
  file: Blob
  targetBytes: number
  onProgress?: ProgressCallback
  resolve: (result: CompressionResult) => void
  reject: (error: CompressionError) => void
}

export class CompressionClient {
  private worker: Worker | null = null
  private activeJob: QueuedJob | null = null
  private queue: QueuedJob[] = []

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('./compression.worker.ts', import.meta.url),
        { type: 'module' },
      )
      this.worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
        this.handleWorkerMessage(event.data)
      }
      this.worker.onerror = () => {
        if (this.activeJob) {
          const failed = this.activeJob
          this.activeJob = null
          this.resetWorker()
          failed.reject(
            new CompressionError(
              'INSUFFICIENT_MEMORY',
              'The local compression worker stopped unexpectedly. The file may exceed available browser memory.',
              'resource',
            ),
          )
          this.pumpQueue()
        }
      }
    }
    return this.worker
  }

  private resetWorker(): void {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
  }

  private handleWorkerMessage(msg: WorkerResponseMessage): void {
    const job = this.activeJob
    if (!job || job.jobId !== msg.jobId) return

    if (msg.type === 'progress') {
      job.onProgress?.(msg.progress)
      return
    }

    this.activeJob = null

    if (msg.type === 'result') {
      job.resolve(msg.result)
    } else {
      job.reject(
        new CompressionError(
          msg.error.code,
          msg.error.userMessage,
          msg.error.category,
        ),
      )
    }

    this.pumpQueue()
  }

  private async pumpQueue(): Promise<void> {
    if (this.activeJob || this.queue.length === 0) return

    const next = this.queue.shift()!
    this.activeJob = next

    try {
      next.onProgress?.({ stage: 'Reading local file', percent: 2 })
      const buffer = await next.file.arrayBuffer()
      // Check if cancelled while reading File buffer
      if (this.activeJob?.jobId !== next.jobId) return

      const worker = this.ensureWorker()
      const request: WorkerRequestMessage = {
        type: 'compress',
        jobId: next.jobId,
        buffer,
        targetBytes: next.targetBytes,
      }
      worker.postMessage(request, [buffer])
    } catch {
      if (this.activeJob?.jobId === next.jobId) {
        this.activeJob = null
        next.reject(
          new CompressionError(
            'COMPRESSION_FAILED',
            'Could not read the selected file from your device.',
            'processing',
          ),
        )
        this.pumpQueue()
      }
    }
  }

  compress(
    jobId: string,
    file: Blob,
    targetBytes: number,
    onProgress?: ProgressCallback,
  ): Promise<CompressionResult> {
    return new Promise((resolve, reject) => {
      this.queue.push({
        jobId,
        file,
        targetBytes,
        onProgress,
        resolve,
        reject,
      })
      void this.pumpQueue()
    })
  }

  cancel(jobId: string): void {
    const queuedIdx = this.queue.findIndex((j) => j.jobId === jobId)
    if (queuedIdx !== -1) {
      const [removed] = this.queue.splice(queuedIdx, 1)
      removed.reject(
        new CompressionError(
          'CANCELLED',
          'Compression cancelled.',
          'cancelled',
        ),
      )
      return
    }

    if (this.activeJob?.jobId === jobId) {
      const aborted = this.activeJob
      this.activeJob = null
      // Terminating the worker stops synchronous WASM work and frees heap immediately
      this.resetWorker()
      aborted.reject(
        new CompressionError(
          'CANCELLED',
          'Compression cancelled.',
          'cancelled',
        ),
      )
      void this.pumpQueue()
    }
  }

  dispose(): void {
    const cancelErr = new CompressionError(
      'CANCELLED',
      'Compression cancelled.',
      'cancelled',
    )
    if (this.activeJob) {
      const active = this.activeJob
      this.activeJob = null
      active.reject(cancelErr)
    }
    while (this.queue.length > 0) {
      const q = this.queue.shift()!
      q.reject(cancelErr)
    }
    this.resetWorker()
  }
}
