import { WifiOff } from 'lucide-react'
import * as React from 'react'
import logoUrl from '@/assets/logo.png'
import { DropZone, type SelectedFileItem } from '@/components/DropZone'
import { TargetSizeControl } from '@/components/TargetSizeControl'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useMobileKeyboardVisible } from '@/lib/mobile-keyboard'
import { useOfflineReadiness } from '@/lib/offline-ready'
import { cn } from '@/lib/utils'
import { detectBlobSignature } from '@/engines/file-signature'
import { readPdfPageCount } from '@/engines/pdf/pdf-page-count'
import {
  fromBytes,
  type SizeUnit,
  suggestDefaultTarget,
  toBytes,
  validateTargetSize,
} from '@/engines/target-presets'
import {
  CompressionError,
  type CompressionResult,
} from '@/engines/types'
import { CompressionClient } from '@/engines/workers/compression-client'

const PRECOMPRESS_DEBOUNCE_MS = 450
const MAX_CACHED_RESULTS = 6

interface BackgroundJob {
  jobId: string
  itemId: string
  targetBytes: number
  mode: 'silent' | 'foreground'
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function revokeItemUrls(item: SelectedFileItem | null): void {
  if (!item) return
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  if (item.downloadUrl) URL.revokeObjectURL(item.downloadUrl)
}

function makeCacheKey(itemId: string, targetBytes: number): string {
  return `${itemId}:${targetBytes}`
}

async function inspectSelectedFile(
  file: File,
): Promise<SelectedFileItem | null> {
  const id = createId()
  try {
    const detected = await detectBlobSignature(file)
    const previewUrl =
      detected.category === 'image' ? URL.createObjectURL(file) : null
    return {
      id,
      file,
      detected,
      previewUrl,
      pageCount: null,
      status: 'ready',
      progress: null,
      result: null,
      downloadUrl: null,
    }
  } catch {
    return null
  }
}

export function App() {
  const [item, setItem] = React.useState<SelectedFileItem | null>(null)
  const [targetValue, setTargetValue] = React.useState('')
  const [targetUnit, setTargetUnit] = React.useState<SizeUnit>('KB')
  const [isTargetInputFocused, setIsTargetInputFocused] = React.useState(false)

  const clientRef = React.useRef<CompressionClient | null>(null)
  const itemRef = React.useRef<SelectedFileItem | null>(item)
  const selectionSeqRef = React.useRef(0)
  const bgJobRef = React.useRef<BackgroundJob | null>(null)
  const cacheRef = React.useRef<Map<string, CompressionResult>>(new Map())
  const debounceTimerRef = React.useRef<number | null>(null)
  const cancelledTargetBytesRef = React.useRef<number | null>(null)

  const { showOfflineOverlay } = useOfflineReadiness()
  const hideMobileHeader = useMobileKeyboardVisible(isTargetInputFocused)

  React.useEffect(() => {
    itemRef.current = item
  }, [item])

  const getClient = React.useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new CompressionClient()
    }
    return clientRef.current
  }, [])

  const clearDebounceTimer = React.useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  const cancelActiveJob = React.useCallback(() => {
    const active = bgJobRef.current
    if (!active) return
    bgJobRef.current = null
    clientRef.current?.cancel(active.jobId)
  }, [])

  // Cleanup worker, timers & object URLs on unmount
  React.useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current)
      }
      clientRef.current?.dispose()
      revokeItemUrls(itemRef.current)
    }
  }, [])

  const targetBytes = React.useMemo(
    () => toBytes(Number(targetValue), targetUnit),
    [targetValue, targetUnit],
  )

  const targetValidation = React.useMemo(() => {
    if (item && item.detected !== null) {
      return validateTargetSize(targetBytes, item.file.size)
    }
    return validateTargetSize(targetBytes, 0)
  }, [targetBytes, item])

  const isBusy = item?.status === 'compressing'

  const canCompress = Boolean(
    item &&
      item.detected !== null &&
      !isBusy &&
      targetValidation.valid &&
      targetBytes > 0 &&
      targetBytes <= item.file.size,
  )

  const promoteResultToDone = React.useCallback(
    (itemId: string, result: CompressionResult) => {
      const blob = new Blob([result.data], { type: result.mimeType })
      const downloadUrl = URL.createObjectURL(blob)

      setItem((prev) => {
        if (!prev || prev.id !== itemId) {
          URL.revokeObjectURL(downloadUrl)
          return prev
        }
        if (prev.downloadUrl) {
          URL.revokeObjectURL(prev.downloadUrl)
        }
        return {
          ...prev,
          status: 'done',
          progress: { stage: 'Complete', percent: 100 },
          result,
          downloadUrl,
        }
      })
    },
    [],
  )

  const startCompressionJob = React.useCallback(
    (
      targetItem: SelectedFileItem,
      desiredBytes: number,
      mode: 'silent' | 'foreground',
    ) => {
      if (
        !targetItem.detected ||
        desiredBytes < 1024 ||
        desiredBytes > targetItem.file.size
      ) {
        return
      }

      const key = makeCacheKey(targetItem.id, desiredBytes)
      const cached = cacheRef.current.get(key)
      if (cached) {
        if (mode === 'foreground') {
          promoteResultToDone(targetItem.id, cached)
        }
        return
      }

      const currentJob = bgJobRef.current
      if (
        currentJob &&
        currentJob.itemId === targetItem.id &&
        currentJob.targetBytes === desiredBytes
      ) {
        if (mode === 'foreground' && currentJob.mode === 'silent') {
          currentJob.mode = 'foreground'
          setItem((prev) => {
            if (!prev || prev.id !== targetItem.id) return prev
            if (prev.downloadUrl) {
              URL.revokeObjectURL(prev.downloadUrl)
            }
            return {
              ...prev,
              status: 'compressing',
              progress: null,
              result: null,
              downloadUrl: null,
            }
          })
        }
        return
      }

      if (currentJob) {
        bgJobRef.current = null
        clientRef.current?.cancel(currentJob.jobId)
      }

      const jobId = createId()
      const job: BackgroundJob = {
        jobId,
        itemId: targetItem.id,
        targetBytes: desiredBytes,
        mode,
      }
      bgJobRef.current = job

      if (mode === 'foreground') {
        setItem((prev) => {
          if (!prev || prev.id !== targetItem.id) return prev
          if (prev.downloadUrl) {
            URL.revokeObjectURL(prev.downloadUrl)
          }
          return {
            ...prev,
            status: 'compressing',
            progress: null,
            result: null,
            downloadUrl: null,
          }
        })
      }

      void getClient()
        .compress(jobId, targetItem.file, desiredBytes)
        .then((result) => {
          if (itemRef.current?.id === targetItem.id) {
            if (cacheRef.current.size >= MAX_CACHED_RESULTS) {
              const oldestKey = cacheRef.current.keys().next().value
              if (oldestKey !== undefined) {
                cacheRef.current.delete(oldestKey)
              }
            }
            cacheRef.current.set(key, result)
          }

          if (bgJobRef.current?.jobId !== jobId) return
          bgJobRef.current = null

          if (job.mode === 'foreground') {
            promoteResultToDone(targetItem.id, result)
          }
        })
        .catch((err: unknown) => {
          if (bgJobRef.current?.jobId !== jobId) return
          bgJobRef.current = null

          // Do not surface background speculative failures before user action
          if (job.mode === 'silent') return

          const isCancelled =
            err instanceof CompressionError && err.code === 'CANCELLED'

          setItem((prev) => {
            if (!prev || prev.id !== targetItem.id) return prev
            if (isCancelled) {
              cancelledTargetBytesRef.current = job.targetBytes
              return {
                ...prev,
                status: 'cancelled',
                progress: null,
              }
            }
            return {
              ...prev,
              status: 'ready',
              progress: null,
            }
          })
        })
    },
    [getClient, promoteResultToDone],
  )

  const handleFileSelected = React.useCallback(
    async (file: File) => {
      const seq = ++selectionSeqRef.current
      const inspected = await inspectSelectedFile(file)
      if (!inspected) {
        return
      }
      if (seq !== selectionSeqRef.current) {
        revokeItemUrls(inspected)
        return
      }

      clearDebounceTimer()
      cancelActiveJob()
      cacheRef.current.clear()
      cancelledTargetBytesRef.current = null

      itemRef.current = inspected
      setItem((prev) => {
        revokeItemUrls(prev)
        return inspected
      })

      if (inspected.detected?.category === 'pdf') {
        void readPdfPageCount(file).then((pageCount) => {
          if (pageCount === null || seq !== selectionSeqRef.current) return
          setItem((prev) =>
            prev && prev.id === inspected.id ? { ...prev, pageCount } : prev,
          )
        })
      }

      if (inspected.detected !== null) {
        const suggested = suggestDefaultTarget(inspected.file.size)
        setTargetValue(suggested.value)
        setTargetUnit(suggested.unit)
        const initialBytes = toBytes(Number(suggested.value), suggested.unit)
        startCompressionJob(inspected, initialBytes, 'silent')
      }
    },
    [cancelActiveJob, clearDebounceTimer, startCompressionJob],
  )

  const handleClear = React.useCallback(() => {
    selectionSeqRef.current += 1
    clearDebounceTimer()
    cancelActiveJob()
    cacheRef.current.clear()
    cancelledTargetBytesRef.current = null
    revokeItemUrls(itemRef.current)
    itemRef.current = null
    setItem(null)
    setTargetValue('')
    setTargetUnit('KB')
  }, [cancelActiveJob, clearDebounceTimer])

  // Debounce silent pre-compression whenever targetBytes changes for the current file
  React.useEffect(() => {
    clearDebounceTimer()

    const current = itemRef.current
    if (!current || !current.detected) return

    // Clear stale done/cancelled state when targetBytes changes for a valid file
    if (
      (current.status === 'done' &&
        current.result &&
        current.result.targetBytes !== targetBytes) ||
      (current.status === 'cancelled' &&
        cancelledTargetBytesRef.current !== targetBytes)
    ) {
      if (cancelledTargetBytesRef.current !== targetBytes) {
        cancelledTargetBytesRef.current = null
      }
      setItem((prev) => {
        if (!prev || prev.id !== current.id) return prev
        if (prev.status !== 'done' && prev.status !== 'cancelled') {
          return prev
        }
        if (prev.downloadUrl) {
          URL.revokeObjectURL(prev.downloadUrl)
        }
        return {
          ...prev,
          status: 'ready',
          progress: null,
          result: null,
          downloadUrl: null,
        }
      })
    }

    const activeJob = bgJobRef.current
    if (
      activeJob &&
      activeJob.mode === 'silent' &&
      (activeJob.itemId !== current.id || activeJob.targetBytes !== targetBytes)
    ) {
      cancelActiveJob()
    }

    if (
      current.status === 'compressing' ||
      (current.status === 'cancelled' &&
        cancelledTargetBytesRef.current === targetBytes) ||
      !targetValidation.valid ||
      targetBytes < 1024 ||
      targetBytes > current.file.size
    ) {
      return
    }

    const key = makeCacheKey(current.id, targetBytes)
    if (cacheRef.current.has(key)) return

    if (
      bgJobRef.current?.itemId === current.id &&
      bgJobRef.current.targetBytes === targetBytes
    ) {
      return
    }

    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null
      const latest = itemRef.current
      if (!latest || latest.id !== current.id || latest.status === 'compressing') {
        return
      }
      startCompressionJob(latest, targetBytes, 'silent')
    }, PRECOMPRESS_DEBOUNCE_MS)

    return () => {
      clearDebounceTimer()
    }
  }, [
    item?.id,
    item?.status,
    targetBytes,
    targetValidation.valid,
    cancelActiveJob,
    clearDebounceTimer,
    startCompressionJob,
  ])

  const handleTargetInputFocus = React.useCallback(() => {
    setIsTargetInputFocused(true)
  }, [])

  const handleTargetInputBlur = React.useCallback(() => {
    setIsTargetInputFocused(false)
    if (debounceTimerRef.current === null) return
    clearDebounceTimer()
    const current = itemRef.current
    if (
      current &&
      current.detected &&
      current.status !== 'compressing' &&
      current.status !== 'cancelled' &&
      targetValidation.valid &&
      targetBytes >= 1024 &&
      targetBytes <= current.file.size
    ) {
      startCompressionJob(current, targetBytes, 'silent')
    }
  }, [
    clearDebounceTimer,
    startCompressionJob,
    targetBytes,
    targetValidation.valid,
  ])

  const handleUnitChange = React.useCallback(
    (nextUnit: SizeUnit) => {
      if (nextUnit === targetUnit) return
      const parsed = Number(targetValue)
      if (Number.isFinite(parsed) && parsed > 0) {
        const bytes = toBytes(parsed, targetUnit)
        const converted = fromBytes(bytes, nextUnit)
        setTargetValue(String(converted))
      }
      setTargetUnit(nextUnit)
    },
    [targetUnit, targetValue],
  )

  const handleCompress = React.useCallback(() => {
    if (!item || !canCompress) return
    cancelledTargetBytesRef.current = null
    clearDebounceTimer()
    if (item.status === 'done') {
      cacheRef.current.delete(
        makeCacheKey(item.id, targetValidation.targetBytes),
      )
    }
    startCompressionJob(item, targetValidation.targetBytes, 'foreground')
  }, [
    item,
    canCompress,
    clearDebounceTimer,
    startCompressionJob,
    targetValidation.targetBytes,
  ])

  return (
    <div
      className="h-dvh overflow-hidden bg-zinc-50 text-zinc-950 antialiased dark:bg-black dark:text-white"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <main
        className={cn(
          'mx-auto h-full w-full max-w-2xl overflow-hidden px-4 sm:grid sm:grid-rows-[1fr_auto_1fr] sm:gap-4 sm:px-6 sm:py-6',
          hideMobileHeader
            ? 'flex flex-col items-center justify-start pt-2.5 pb-2'
            : 'grid grid-rows-[1fr_auto_1fr] gap-4 py-4',
        )}
      >
        {/* Header */}
        <header
          className={cn(
            'flex-col items-center justify-center gap-1.5 self-start text-center',
            hideMobileHeader ? 'hidden sm:flex' : 'flex',
          )}
        >
          <h1 className="flex items-center justify-center">
            <img
              src={logoUrl}
              alt="413"
              className="h-10 w-10 object-contain dark:invert"
            />
            <span className="sr-only">413: Make it fit.</span>
          </h1>
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            Make it fit.
          </span>
        </header>

        {/* Primary Workflow Surface */}
        <Card className="w-full space-y-4 p-4 sm:p-5">
          <DropZone
            item={item}
            onFileSelected={(file) => void handleFileSelected(file)}
            onClear={handleClear}
            onRetry={handleCompress}
            canRetry={canCompress}
          />

          <TargetSizeControl
            value={targetValue}
            unit={targetUnit}
            onValueChange={setTargetValue}
            onUnitChange={handleUnitChange}
            validation={targetValidation}
            onSubmit={handleCompress}
            onInputFocus={handleTargetInputFocus}
            onInputBlur={handleTargetInputBlur}
            disabled={isBusy}
          />

          <div className="flex items-center justify-center pt-1">
            <Button
              type="button"
              size="lg"
              disabled={!canCompress}
              onClick={handleCompress}
            >
              {isBusy ? 'Compressing…' : 'Compress'}
            </Button>
          </div>
        </Card>

        <div
          aria-hidden="true"
          className={hideMobileHeader ? 'hidden sm:block' : undefined}
        />

        <footer className="pb-4 pt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
          Made by{' '}
          <a
            href="https://biranchikulesika.com"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-zinc-700 underline-offset-4 hover:underline dark:text-zinc-300"
          >
            Biranchi Kulesika
          </a>
        </footer>
      </main>

      {showOfflineOverlay && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="offline-overlay-title"
          aria-describedby="offline-overlay-desc"
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-50/85 px-4 backdrop-blur-md dark:bg-black/85"
        >
          <Card className="w-full max-w-sm space-y-3 p-6 text-center sm:p-7">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-800 ring-1 ring-black/[0.05] dark:bg-[#141414] dark:text-white dark:ring-white/[0.12]">
              <WifiOff className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h2
              id="offline-overlay-title"
              className="text-lg font-semibold tracking-[-0.02em] text-zinc-950 dark:text-white"
            >
              You’re offline.
            </h2>
            <p
              id="offline-overlay-desc"
              className="text-sm leading-relaxed text-zinc-500 dark:text-zinc-400"
            >
              Connect to the internet to finish loading the app. Once loaded, it
              works completely offline.
            </p>
          </Card>
        </div>
      )}
    </div>
  )
}

export default App
