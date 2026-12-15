import {
  AlertCircle,
  ArrowUpFromLine,
  Download,
  FileText,
  Loader2,
  X,
} from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  CompressionErrorCategory,
  CompressionProgress,
  CompressionResult,
  DetectedFileType,
} from '@/engines/types'
import {
  buildCompressedFilename,
  cn,
  formatBytes,
  splitFilenameMiddle,
} from '@/lib/utils'

export type QueueItemStatus =
  | 'ready'
  | 'compressing'
  | 'done'
  | 'error'
  | 'cancelled'

export interface SelectedFileItem {
  id: string
  file: File
  detected: DetectedFileType | null
  previewUrl: string | null
  status: QueueItemStatus
  progress: CompressionProgress | null
  result: CompressionResult | null
  downloadUrl: string | null
  errorMessage: string | null
  errorCategory: CompressionErrorCategory | null
}

interface DropZoneProps {
  item: SelectedFileItem | null
  onFileSelected: (file: File) => void
  onClear: () => void
  onRetry: () => void
  canRetry: boolean
  disabled?: boolean
}

const ACCEPTED_TYPES =
  '.pdf,application/pdf,image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif'

function getCategoryLabel(category: CompressionErrorCategory | null): string {
  switch (category) {
    case 'validation':
      return 'File check'
    case 'resource':
      return 'Memory limit'
    case 'compatibility':
      return 'Compatibility'
    case 'processing':
      return 'Processing'
    default:
      return 'Notice'
  }
}

export function DropZone({
  item,
  onFileSelected,
  onClear,
  onRetry,
  canRetry,
  disabled = false,
}: DropZoneProps) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = React.useState(false)
  const dragDepth = React.useRef(0)

  const isBusy = item?.status === 'compressing'
  const pickerDisabled = disabled || isBusy
  const [nameHead, nameTail] = item ? splitFilenameMiddle(item.file.name) : ['', '']

  const handleOpenPicker = () => {
    if (pickerDisabled) return
    inputRef.current?.click()
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      onFileSelected(file)
    }
    // Reset so re-selecting the exact same file works cleanly
    e.target.value = ''
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (disabled) return
    dragDepth.current += 1
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) {
      setIsDragging(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = 0
    setIsDragging(false)
    if (disabled) return
    const dropped = e.dataTransfer.files[0]
    if (dropped) {
      onFileSelected(dropped)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (item) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleOpenPicker()
    }
  }

  return (
    <div
      role={item ? undefined : 'button'}
      tabIndex={item || pickerDisabled ? -1 : 0}
      aria-label={
        item
          ? 'Uploaded file preview and drop area'
          : 'Select a PDF or image file to compress'
      }
      aria-disabled={pickerDisabled}
      onClick={item ? undefined : handleOpenPicker}
      onKeyDown={handleKeyDown}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className={cn(
        'group relative flex min-h-[268px] sm:min-h-[296px] select-none flex-col items-center justify-center rounded-[20px] border px-5 text-center transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] focus-visible:ring-offset-2 dark:focus-visible:ring-[#2997ff]',
        item ? 'pt-12 pb-4' : 'py-4',
        !item && 'cursor-pointer',
        isDragging
          ? 'border-[#0071e3] bg-[#0071e3]/[0.06] ring-4 ring-[#0071e3]/15 dark:border-[#0a84ff] dark:bg-[#0a84ff]/[0.12] dark:ring-[#0a84ff]/25'
          : item
            ? 'border-zinc-200/80 bg-[#f5f5f7] dark:border-white/[0.1] dark:bg-[#0a0a0a]'
            : 'border-zinc-200/80 bg-[#f5f5f7] hover:border-zinc-300 hover:bg-[#efeff2] dark:border-white/[0.1] dark:bg-[#0a0a0a] dark:hover:border-white/[0.2] dark:hover:bg-[#111111]',
        disabled && 'pointer-events-none opacity-60',
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES}
        onChange={handleInputChange}
        className="sr-only"
        tabIndex={-1}
      />

      {!item ? (
        <>
          <div
            className={cn(
              'mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] transition-transform duration-200 group-hover:-translate-y-0.5 dark:bg-[#141414] dark:shadow-none dark:ring-white/[0.12]',
              isDragging
                ? 'scale-105 text-[#0071e3] dark:text-[#0a84ff]'
                : 'text-zinc-800 dark:text-white',
            )}
          >
            <ArrowUpFromLine
              className="h-5 w-5"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </div>

          <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-zinc-950 sm:text-[21px] dark:text-white">
            {isDragging ? 'Release to add your file.' : 'Drop a file here.'}
          </h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
            Drag in a PDF or image, or choose directly from your device.
          </p>

          <span className="mt-4 inline-flex items-center rounded-full bg-[#0071e3] px-5 py-2 text-[13px] font-medium tracking-[-0.01em] text-white shadow-xs transition-all duration-150 group-hover:bg-[#0077ed] group-active:scale-[0.98] dark:bg-[#0a84ff] dark:group-hover:bg-[#2997ff]">
            Choose File
          </span>
        </>
      ) : (
        <>
          {/* Top-right Clear action */}
          <div className="absolute top-3 right-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClear}
              aria-label="Clear file"
              className="h-7 bg-white px-3 text-xs dark:border-white/[0.14] dark:bg-[#141414] dark:hover:bg-[#1c1c1e]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              Clear
            </Button>
          </div>

          <div className="flex w-full max-w-md flex-col items-center">
            {/* Preview */}
            <div className="relative inline-flex items-center justify-center">
              {item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  onClick={handleOpenPicker}
                  className={cn(
                    'h-36 max-w-full rounded-2xl object-contain shadow-[0_4px_16px_rgba(0,0,0,0.08)] sm:h-40',
                    !pickerDisabled && 'cursor-pointer',
                  )}
                />
              ) : item.detected?.category === 'pdf' ? (
                <div
                  onClick={handleOpenPicker}
                  className={cn(
                    'flex h-36 w-28 flex-col items-center justify-center gap-2 rounded-2xl bg-white px-4 shadow-[0_4px_16px_rgba(0,0,0,0.06)] sm:h-40 sm:w-32 dark:bg-[#141414] dark:shadow-none dark:ring-1 dark:ring-white/[0.1]',
                    !pickerDisabled && 'cursor-pointer',
                  )}
                >
                  <FileText
                    className="h-10 w-10 text-zinc-700 dark:text-zinc-200"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <div className="w-full space-y-1.5 opacity-35">
                    <div className="h-1 w-full rounded-full bg-zinc-400 dark:bg-zinc-500" />
                    <div className="h-1 w-4/5 rounded-full bg-zinc-400 dark:bg-zinc-500" />
                    <div className="h-1 w-3/5 rounded-full bg-zinc-400 dark:bg-zinc-500" />
                  </div>
                </div>
              ) : (
                <div
                  onClick={handleOpenPicker}
                  className={cn(
                    'flex h-36 w-36 items-center justify-center sm:h-40 sm:w-40',
                    !pickerDisabled && 'cursor-pointer',
                  )}
                >
                  <AlertCircle
                    className="h-10 w-10 text-red-500 dark:text-red-400"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </div>
              )}

              {isBusy && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-2xl bg-black/50 backdrop-blur-[2px]"
                >
                  <Loader2
                    className="h-6 w-6 animate-spin text-white"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-medium tracking-tight text-white">
                    Processing
                  </span>
                </div>
              )}
            </div>

            {/* File name & size */}
            <p
              className="mt-2.5 flex max-w-[260px] items-center justify-center text-sm font-semibold tracking-[-0.01em] text-zinc-950 sm:max-w-[340px] dark:text-white"
              title={item.file.name}
              aria-label={item.file.name}
            >
              <span className="min-w-0 truncate">{nameHead}</span>
              {nameTail && <span className="shrink-0 whitespace-pre">{nameTail}</span>}
            </p>

            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              <span>{formatBytes(item.file.size)}</span>
              {item.result && (
                <>
                  <span>→</span>
                  <span className="font-semibold text-zinc-900 dark:text-white">
                    {formatBytes(item.result.compressedBytes)}
                  </span>
                  <span className="text-emerald-700 dark:text-[#30d158]">
                    (−{item.result.reductionPercent}%)
                  </span>
                </>
              )}
            </div>

            {/* Completed result */}
            {item.status === 'done' && item.result && (
              <div className="mt-3 flex flex-col items-center gap-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {!item.result.targetAchieved && (
                    <Badge variant="warning">Quality floor reached</Badge>
                  )}

                  {item.result.metadata?.resized &&
                    item.result.metadata.width &&
                    item.result.metadata.height && (
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {item.result.metadata.width}×
                        {item.result.metadata.height}px
                      </span>
                    )}
                  {typeof item.result.metadata?.pages === 'number' && (
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {item.result.metadata.pages}{' '}
                      {item.result.metadata.pages === 1 ? 'page' : 'pages'}
                    </span>
                  )}

                  {item.downloadUrl && (
                    <Button
                      asChild
                      size="sm"
                      className="h-7 bg-[#0071e3] px-3.5 text-xs text-white hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:text-white dark:hover:bg-[#2997ff]"
                    >
                      <a
                        href={item.downloadUrl}
                        download={buildCompressedFilename(
                          item.file.name,
                          item.result.format,
                        )}
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        Download
                      </a>
                    </Button>
                  )}
                </div>

                {!item.result.targetAchieved && item.result.explanation && (
                  <p
                    title={item.result.explanation}
                    className="line-clamp-2 max-w-md rounded-2xl border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-[11px] leading-snug text-amber-900 dark:border-[#ffd60a]/30 dark:bg-[#ffd60a]/10 dark:text-[#ffd60a]"
                  >
                    {item.result.explanation}
                  </p>
                )}
              </div>
            )}

            {/* Cancelled state */}
            {item.status === 'cancelled' && (
              <div className="mt-3 flex items-center justify-center gap-2.5 text-xs text-zinc-500 dark:text-zinc-400">
                <span>Compression cancelled.</span>
                {canRetry && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 bg-white text-xs dark:border-white/[0.14] dark:bg-[#141414] dark:hover:bg-[#1c1c1e]"
                    onClick={onRetry}
                  >
                    Retry
                  </Button>
                )}
              </div>
            )}

            {/* Error state */}
            {item.status === 'error' && item.errorMessage && (
              <div
                role="alert"
                className="mt-3 flex max-w-md items-start gap-2 rounded-2xl border border-red-200 bg-red-50/80 px-3 py-2 text-left text-[11px] text-red-900 dark:border-[#ff453a]/30 dark:bg-[#ff453a]/10 dark:text-[#ff453a]"
              >
                <AlertCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-red-700 dark:text-[#ff6961]">
                    {getCategoryLabel(item.errorCategory)}
                  </span>
                  <p className="leading-snug">{item.errorMessage}</p>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
