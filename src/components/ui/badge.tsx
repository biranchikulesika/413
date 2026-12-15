import { type VariantProps, cva } from 'class-variance-authority'
import * as React from 'react'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider transition-colors',
  {
    variants: {
      variant: {
        default:
          'border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-white/[0.12] dark:bg-[#121212] dark:text-zinc-200',
        success:
          'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-[#30d158]/30 dark:bg-[#30d158]/10 dark:text-[#30d158]',
        warning:
          'border-amber-200 bg-amber-50 text-amber-800 dark:border-[#ffd60a]/30 dark:bg-[#ffd60a]/10 dark:text-[#ffd60a]',
        destructive:
          'border-red-200 bg-red-50 text-red-800 dark:border-[#ff453a]/30 dark:bg-[#ff453a]/10 dark:text-[#ff453a]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}
