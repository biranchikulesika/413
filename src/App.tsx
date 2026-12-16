import { WifiOff } from 'lucide-react'
import logoUrl from '@/assets/logo.png'
import { DropZone } from '@/components/DropZone'
import { TargetSizeControl } from '@/components/TargetSizeControl'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useCompressionSession } from '@/hooks/useCompressionSession'
import { useMobileKeyboardVisible } from '@/lib/mobile-keyboard'
import { useOfflineReadiness } from '@/lib/offline-ready'
import { cn } from '@/lib/utils'

export function App() {
  const {
    item,
    targetValue,
    setTargetValue,
    targetUnit,
    isTargetInputFocused,
    targetValidation,
    isBusy,
    canCompress,
    handleFileSelected,
    handleClear,
    handleTargetInputFocus,
    handleTargetInputBlur,
    handleUnitChange,
    handleCompress,
  } = useCompressionSession()

  const { showOfflineOverlay } = useOfflineReadiness()
  const hideMobileHeader = useMobileKeyboardVisible(isTargetInputFocused)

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
