import { useState } from 'react'
import { Button } from '@/components/ui/button'

/** A button that asks once, in place, before it runs. */
export function ConfirmAction({ label, question, confirmLabel, busy, onConfirm, tone = 'danger' }: {
  label: string; question: string; confirmLabel: string; busy: boolean; onConfirm: () => void; tone?: 'danger' | 'default'
}) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <Button type="button" variant={tone === 'danger' ? 'ghost' : 'default'}
    className={'h-auto min-h-12 whitespace-normal text-base' + (tone === 'danger' ? ' text-error hover:bg-error-container hover:text-error' : '')}
    disabled={busy} onClick={() => setAsking(true)}>{label}</Button>
  return <div role="group" aria-label={label} className={'w-full rounded-xl p-4 ' + (tone === 'danger' ? 'bg-error-container' : 'bg-surface-container-low')}>
    <p>{question}</p>
    <div className="flex flex-wrap gap-3 mt-3">
      <Button type="button" variant={tone} className="h-12 text-base" disabled={busy} onClick={() => { setAsking(false); onConfirm() }}>{confirmLabel}</Button>
      <Button type="button" variant="outline" className="h-12 text-base" onClick={() => setAsking(false)}>Quay lại</Button>
    </div>
  </div>
}
