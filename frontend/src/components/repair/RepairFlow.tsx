import { REPAIR_FLOW } from '@/lib/repair-flow'

export function RepairFlow() {
  return (
    <ol className="grid lg:grid-cols-5 gap-x-6 gap-y-7">
      {REPAIR_FLOW.map(({ name, detail }, i) => <li key={name} className="trace-step">
        <h3 className="font-semibold text-lg"><span className="text-primary tabular-nums">{i + 1}.</span> {name}</h3>
        <p className="mt-1.5 text-[15px] leading-relaxed text-on-surface-variant">{detail}</p>
      </li>)}
    </ol>
  )
}
