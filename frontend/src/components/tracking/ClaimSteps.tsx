import type { ClaimStep } from '@/types/domain'
import { claimLabels, showDay } from '@/lib/warranty'

/** History of one warranty claim, oldest first. */
export function ClaimSteps({ createdAt, steps }: { createdAt: string; steps: ClaimStep[] }) {
  return <ol className="mt-3 grid gap-3 border-l-2 border-outline-variant pl-4 text-sm">
    <li><strong>Gửi yêu cầu</strong> · {showDay(createdAt)}</li>
    {steps.map((step, i) => <li key={step.at}>
      <strong>{step.status === 'accepted' && steps[i - 1]?.status === 'accepted' ? 'Dời ngày hẹn' : claimLabels[step.status] ?? step.status}</strong> · {showDay(step.at)}{step.by === 'admin' && ' · Quản trị viên RepairTech'}
      {step.dueOn && <> · Hẹn trả {showDay(step.dueOn)}</>}
      <p className="text-on-surface-variant">{step.note}</p>
    </li>)}
  </ol>
}
