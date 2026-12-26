import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { aiApi, catalogApi, money, type UpgradeAdvice } from '@/lib/shop-api'
import type { DeviceModel, Product } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { ModelPicker } from '@/components/ui/ModelPicker'
import { PartImage } from '@/components/ui/PartImage'

const GOALS = { office: 'Văn phòng', coding: 'Lập trình', gaming: 'Chơi game', design: 'Đồ họa', battery_life: 'Pin và sạc' }
type Goal = keyof typeof GOALS

export const UPGRADE_TAB = 'nang-cap'
export function BuildTabs({ upgrade = false, onChange }: { upgrade?: boolean; onChange: (tab?: string) => void }) {
  return <div role="group" aria-label="Loại tư vấn" className="mb-6 flex gap-6 border-b border-outline-variant">
    {([[false, 'Ráp PC mới'], [true, 'Nâng cấp máy đang dùng']] as const).map(([value, label]) =>
      <button key={label} type="button" aria-pressed={upgrade === value} onClick={() => { if (upgrade !== value) onChange(value ? UPGRADE_TAB : undefined) }}
        className="min-h-12 border-b-[3px] border-transparent font-semibold text-on-surface-variant hover:text-primary aria-pressed:border-primary aria-pressed:text-primary">{label}</button>)}
  </div>
}

export function UpgradeAdvisor({ models, tabs, onSelectProduct, onNavigateRepair }: {
  tabs: ReactNode
  models: DeviceModel[]
  onSelectProduct: (product: Product) => void
  onNavigateRepair: () => void
}) {
  const [modelId, setModelId] = useState('')
  const [goal, setGoal] = useState<Goal>('office')
  const [budget, setBudget] = useState('')
  const [advice, setAdvice] = useState<UpgradeAdvice>()
  const { busy, error, run } = useAction()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (modelId) void run(async () => setAdvice(await aiApi.upgradeAdvice({ deviceModelId: modelId, goal, ...(budget ? { budgetVnd: Number(budget) } : {}) })))
  }
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setAdvice(undefined) }

  return <section className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 sm:py-9">
    {tabs}
    <h1 className="shop-title">Nâng cấp máy đang dùng</h1>
    <p className="mt-2 mb-6 max-w-[70ch] text-on-surface-variant">Chọn đúng model và việc bạn cần làm. Hệ thống tìm linh kiện lắp vừa máy, còn hàng, kèm tiền công của cửa hàng.</p>
    <div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
    <form onSubmit={submit} className="grid min-w-0 gap-5 rounded-xl border border-outline-variant bg-white p-5">
      <div className="shop-label"><span>Máy đang dùng</span>
        <ModelPicker models={models} value={modelId} onChange={change(setModelId)} label="Chọn model máy đang dùng" placeholder="Tìm model laptop hoặc PC" className="shop-input"/></div>
      <fieldset className="min-w-0"><legend className="mb-2 font-semibold">Bạn cần máy tốt hơn cho việc gì?</legend>
        <div className="grid grid-cols-2 gap-2">{(Object.keys(GOALS) as Goal[]).map(g => <button key={g} type="button" aria-pressed={goal === g} onClick={() => change(setGoal)(g)}
          className="min-h-11 rounded-lg border border-outline-variant px-3 font-medium hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary">{GOALS[g]}</button>)}</div></fieldset>
      <Field label="Ngân sách (không bắt buộc)" type="number" min={100000} step={1000} placeholder="Ví dụ 2000000" value={budget} hint={budget ? money(Number(budget)) : undefined} onChange={e => change(setBudget)(e.target.value)}/>
      <Button className="h-12 text-base" disabled={busy || !modelId}>{busy ? 'Đang tìm linh kiện…' : 'Xem gợi ý nâng cấp'}</Button>
      <Message error={error}/>
    </form>

    <section aria-live="polite" className="min-w-0 rounded-xl border border-outline-variant bg-white">
      {!advice ? <div className="p-6 sm:p-8"><h2 className="shop-heading">Gợi ý sẽ hiện ở đây</h2>
        <p className="mt-2 max-w-[60ch] text-on-surface-variant">Hệ thống chỉ gợi ý linh kiện đã xác minh lắp được cho đúng model của bạn và còn hàng, kèm tiền công lắp.</p></div>
        : <><header className="border-b border-outline-variant p-5 sm:p-6"><h2 className="shop-heading">{advice.device.brand} {advice.device.model}</h2><p className="mt-2 text-on-surface-variant">{advice.summary}</p></header>
          {!advice.upgradeOptions.length ? <div className="p-5 sm:p-6"><p>{budget ? 'Không có linh kiện đã xác minh cho model này trong ngân sách. Thử tăng ngân sách hoặc gửi yêu cầu để thợ kiểm tra máy.' : 'Chưa có linh kiện nào được xác minh cho model này. Gửi yêu cầu để thợ kiểm tra máy và báo giá.'}</p>
            <Button className="mt-4 h-12 text-base" onClick={onNavigateRepair}>Gửi yêu cầu</Button></div>
            : <><ul className="divide-y divide-outline-variant">{advice.upgradeOptions.map(o => <li key={o.product.id} className="flex flex-wrap items-center gap-4 p-5 sm:px-6">
              <PartImage categoryCode={o.categoryCode} alt="" className="size-20 shrink-0 object-contain"/>
              <div className="min-w-0 flex-1 basis-56"><p className="text-sm text-on-surface-variant">{o.categoryName}</p><h3 className="font-semibold">{o.product.name}</h3>
                <p className="mt-1 text-on-surface-variant">Linh kiện {money(o.product.unitPrice)} · {o.installationLaborRange ? 'Công lắp từ ' + money(o.installationLaborRange.min + o.installationLaborRange.fee) : 'Công lắp cần báo giá'}</p>
                {o.compatibilityNote && <p className="mt-1">Lưu ý: {o.compatibilityNote}</p>}</div>
              <Button variant="outline" className="h-12 text-base" disabled={busy} onClick={() => void run(async () => onSelectProduct(await catalogApi.productDetail(o.product.id)))}>Xem và mua<ArrowRight size={18}/></Button>
            </li>)}</ul>
              <footer className="grid gap-2 border-t border-outline-variant p-5 sm:p-6">
                <p className="flex flex-wrap justify-between gap-3 text-lg"><span>{advice.estimatedPackageTotalMin != null ? 'Tổng cả lắp đặt' : 'Tổng linh kiện, chưa gồm công lắp'}</span>
                  <strong>{advice.estimatedPackageTotalMin != null ? money(advice.estimatedPackageTotalMin) + (advice.estimatedPackageTotalMax !== advice.estimatedPackageTotalMin ? ' – ' + money(advice.estimatedPackageTotalMax) : '') : money(advice.partsSubtotal)}</strong></p>
                <p className="text-on-surface-variant">Nên làm cùng lúc: {advice.recommendedMaintenanceServices.join(', ')}.</p>
                <p className="text-sm text-on-surface-variant">{advice.disclaimer}</p></footer></>}</>}
    </section>
  </div></section>
}
