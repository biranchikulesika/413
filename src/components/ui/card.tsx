import * as React from 'react'
import { cn } from '@/lib/utils'

export const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'rounded-[32px] border border-zinc-200 bg-white text-zinc-950 dark:border-white/[0.14] dark:bg-black dark:text-white',
      className,
    )}
    {...props}
  />
))
Card.displayName = 'Card'
