import { detectFileSignature } from '../file-signature'
import {
  CompressionError,
  type CompressionErrorCategory,
  type CompressionErrorCode,
  type CompressionProgress,
  type CompressionResult,
} from '../types'

export interface WorkerRequestMessage {
  type: 'compress'
  jobId: string
  buffer: ArrayBuffer
  targetBytes: number
}

export type WorkerResponseMessage =
  | {
      type: 'progress'
      jobId: string
      progress: CompressionProgress
    }
  | {
      type: 'result'
      jobId: string
      result: CompressionResult
    }
  | {
      type: 'error'
      jobId: string
      error: {
        code: CompressionErrorCode
        userMessage: string
        category: CompressionErrorCategory
      }
    }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async (event: MessageEvent<WorkerRequestMessage>) => {
  const { type, jobId, buffer, targetBytes } = event.data
  if (type !== 'compress') return

  const emitProgress = (progress: CompressionProgress) => {
    const msg: WorkerResponseMessage = { type: 'progress', jobId, progress }
    scope.postMessage(msg)
  }

  try {
    emitProgress({ stage: 'Validating file signature', percent: 4 })
    const detected = detectFileSignature(buffer)

    let result: CompressionResult
    if (detected.category === 'pdf') {
      const { compressPdf } = await import('../pdf/pdf-compressor')
      result = await compressPdf(buffer, targetBytes, emitProgress)
    } else {
      const { compressImage } = await import('../image/image-compressor')
      result = await compressImage(buffer, targetBytes, emitProgress)
    }

    const msg: WorkerResponseMessage = { type: 'result', jobId, result }
    scope.postMessage(msg, [result.data])
  } catch (err) {
    const normalized =
      err instanceof CompressionError
        ? err
        : new CompressionError(
            'COMPRESSION_FAILED',
            'Compression failed unexpectedly for this file.',
            'processing',
          )

    const msg: WorkerResponseMessage = {
      type: 'error',
      jobId,
      error: {
        code: normalized.code,
        userMessage: normalized.userMessage,
        category: normalized.category,
      },
    }
    scope.postMessage(msg)
  }
}
