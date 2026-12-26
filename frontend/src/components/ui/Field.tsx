import type { InputHTMLAttributes, ReactNode } from 'react'

export function Field({ label, hint, className = '', ...input }: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={'shop-label ' + className}>{label}
      <input className="shop-input" {...input} />
      {hint && <span className="text-sm font-normal text-on-surface-variant">{hint}</span>}
    </label>
  )
}

export function Message({ error, notice }: { error?: string; notice?: string }) {
  if (error) return <p role="alert" className="rounded-xl bg-error-container text-on-error-container p-4">{error}</p>
  if (notice) return <p role="status" className="rounded-xl bg-secondary-container text-on-secondary-container p-4">{notice}</p>
  return null
}
