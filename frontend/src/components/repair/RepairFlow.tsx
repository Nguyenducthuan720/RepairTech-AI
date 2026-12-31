import { REPAIR_FLOW } from '@/lib/repair-flow'

export function RepairFlow() {
  return (
    <ol className="grid sm:grid-cols-2 lg:grid-cols-5 gap-x-6 gap-y-7">
      {REPAIR_FLOW.map(({ name, detail }, i) => <li key={name} className="border-t-[3px] border-primary pt-4">
        <h3 className="font-semibold text-lg"><span className="text-primary tabular-nums">{i + 1}.</span> {name}</h3>
        <p className="mt-1.5 text-[15px] leading-relaxed text-on-surface-variant">{detail}</p>
      </li>)}
    </ol>
  )
}
