import * as React from 'react'
import { cn } from '@/lib/utils'

interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number
}

export function Progress({ value, className, ...props }: ProgressProps) {
  const clamped = Math.max(0, Math.min(100, value))
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className={cn(
        'relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-[#1c1c1e]',
        className,
      )}
      {...props}
    >
      <div
        className="h-full bg-zinc-900 transition-[width] duration-200 ease-out dark:bg-[#0a84ff]"
        style={{ width: `${clamped}%` }}
      />
    </div>
  )
}
