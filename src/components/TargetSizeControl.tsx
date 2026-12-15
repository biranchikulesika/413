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
  onInputBlur,
  disabled = false,
}: TargetSizeControlProps) {

  const hasValue = value.trim().length > 0
  const showError = hasValue && !validation.valid && Boolean(validation.error)

  return (
    <div className="flex flex-col items-center space-y-2.5 text-center">
      <div className="flex w-full flex-col items-center gap-2">
        <label
          htmlFor="target-size-input"
          className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
        >
          Target file size
        </label>

        <div
          className={cn(
            'flex h-10 w-full max-w-[260px] items-center gap-2 rounded-full border bg-white p-1 pl-4 transition-colors dark:bg-black',
            showError
              ? 'border-red-500 dark:border-[#ff453a]'
              : 'border-zinc-200 focus-within:border-zinc-400 dark:border-white/[0.14] dark:focus-within:border-white/35',
            disabled && 'opacity-50',
          )}
        >
          <input
            id="target-size-input"
            type="number"
            inputMode="decimal"
            min={unit === 'MB' ? '0.01' : '1'}
            step={unit === 'MB' ? '0.01' : '1'}
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            onBlur={onInputBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onSubmit) {
                e.preventDefault()
                onSubmit()
              }
            }}
            disabled={disabled}
            aria-invalid={showError}
            placeholder="Enter size"
            className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums text-zinc-950 placeholder:font-sans placeholder:text-zinc-400 focus:outline-none disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none dark:text-white dark:placeholder:text-zinc-500"
          />

          <div
            role="group"
            aria-label="Size unit"
            className="inline-flex h-8 shrink-0 items-center rounded-full bg-zinc-100 p-0.5 dark:bg-[#121212]"
          >
            {(['KB', 'MB'] as const).map((u) => (
              <button
                key={u}
                type="button"
                disabled={disabled}
                onClick={() => onUnitChange(u)}
                aria-pressed={unit === u}
                className={cn(
                  'h-7 rounded-full px-2.5 font-mono text-xs font-medium transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-50',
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
      </div>

      {showError && (
        <p role="alert" className="text-xs text-red-600 dark:text-[#ff453a]">
          {validation.error}
        </p>
      )}
      {validation.valid && validation.warning && (
        <p className="text-xs text-amber-700 dark:text-[#ffd60a]">
          {validation.warning}
        </p>
      )}
    </div>
  )
}
