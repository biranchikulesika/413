import * as React from 'react'
import {
  type SizeUnit,
  type TargetValidation,
} from '@/engines/target-presets'
import { cn } from '@/lib/utils'

interface TargetSizeControlProps {
  value: string
  unit: SizeUnit
  onValueChange: (val: string) => void
  onUnitChange: (unit: SizeUnit) => void
  validation: TargetValidation
  onSubmit?: () => void
  onInputFocus?: () => void
  onInputBlur?: () => void
  disabled?: boolean
}

export function TargetSizeControl({
  value,
  unit,
  onValueChange,
  onUnitChange,
  validation,
  onSubmit,
  onInputFocus,
  onInputBlur,
  disabled = false,
}: TargetSizeControlProps) {
  const [isFocused, setIsFocused] = React.useState(false)

  const hasValue = value.trim().length > 0
  const isFloating = isFocused || hasValue
  const showError = hasValue && !validation.valid && Boolean(validation.error)

  return (
    <div className="flex flex-col items-center space-y-2 text-center">
      <div
        className={cn(
          'flex h-12 w-full max-w-[300px] items-center gap-2 rounded-full border bg-white p-1.5 pl-4 transition-colors dark:bg-black',
          showError
            ? 'border-red-500 dark:border-[#ff453a]'
            : 'border-zinc-200 focus-within:border-zinc-400 dark:border-white/[0.14] dark:focus-within:border-white/35',
          disabled && 'opacity-50',
        )}
      >
        <div className="relative flex h-full min-w-0 flex-1 items-center">
          <label
            htmlFor="target-size-input"
            className={cn(
              'pointer-events-none absolute left-0 max-w-full truncate transition-all duration-150 ease-out',
              isFloating
                ? 'top-0.5 text-[10px] leading-none font-medium text-zinc-500 dark:text-zinc-400'
                : 'top-1/2 -translate-y-1/2 text-[13px] text-zinc-400 dark:text-zinc-500',
            )}
          >
            {isFloating ? 'Target file size' : 'Enter the target file size'}
          </label>

          <input
            id="target-size-input"
            type="number"
            inputMode="decimal"
            min={unit === 'MB' ? '0.01' : '1'}
            step={unit === 'MB' ? '0.01' : '1'}
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            onFocus={() => {
              setIsFocused(true)
              onInputFocus?.()
            }}
            onBlur={() => {
              setIsFocused(false)
              onInputBlur?.()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onSubmit) {
                e.preventDefault()
                onSubmit()
              }
            }}
            disabled={disabled}
            aria-invalid={showError}
            className="h-full w-full min-w-0 bg-transparent pt-3.5 font-mono text-sm tabular-nums text-zinc-950 focus:outline-none disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none dark:text-white"
          />
        </div>

        <div
          role="group"
          aria-label="Size unit"
          className="inline-flex h-9 shrink-0 items-center rounded-full bg-zinc-100 p-0.5 dark:bg-[#121212]"
        >
          {(['KB', 'MB'] as const).map((u) => (
            <button
              key={u}
              type="button"
              disabled={disabled}
              onClick={() => onUnitChange(u)}
              aria-pressed={unit === u}
              className={cn(
                'h-8 rounded-full px-3 font-mono text-xs font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                unit === u
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-[#222224] dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white',
              )}
            >
              {u}
            </button>
          ))}
        </div>
      </div>

      {showError && (
        <p role="alert" className="text-xs text-red-600 dark:text-[#ff453a]">
          {validation.error}
        </p>
      )}
    </div>
  )
}
