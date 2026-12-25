import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Variant = 'success' | 'warning' | 'neutral' | 'primary' | 'danger'

const styles: Record<Variant, string> = {
  success: 'bg-secondary-container text-on-secondary-container',
  warning: 'bg-tertiary-container text-on-tertiary-container',
  neutral: 'bg-surface-container text-on-surface-variant',
  primary: 'bg-primary text-on-primary',
  danger: 'bg-error-container text-on-error-container',
}

export function Badge({
  variant = 'neutral',
  className,
  children,
}: {
  variant?: Variant
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-label text-xs font-medium',
        styles[variant],
        className,
      )}
    >
      {children}
    </span>
  )
}
