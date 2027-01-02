import { Fragment, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CheckCircle2, Code2, Gamepad2, GraduationCap, Layers, ShoppingBag, Sparkles } from 'lucide-react'
import { ApiError, money, servicesApi } from '@/lib/shop-api'
import type { PcBuildSuggestionResponse, PcBuildTier, PcSwapOptions } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'
import { SwapPart } from '@/components/pc-build/SwapPart'

const purposes = {
  gaming: { name: 'Chơi game', icon: Gamepad2, budget: 40000000, hint: 'Chơi game 1440p, ưu tiên FPS ổn định' },
  coding: { name: 'Lập trình', icon: Code2, budget: 25000000, hint: 'Chạy Docker, IDE và nhiều máy ảo' },
  office: { name: 'Văn phòng', icon: GraduationCap, budget: 15000000, hint: 'Excel, học trực tuyến và hai màn hình' },
  workstation: { name: 'Đồ họa & AI', icon: Layers, budget: 125000000, hint: 'Render 3D, chạy mô hình AI cục bộ cần nhiều VRAM' },
}
const names: Record<string, string> = {
  CPU: 'Bộ xử lý', MAINBOARD: 'Bo mạch chủ', GPU: 'Card đồ họa', RAM: 'Bộ nhớ RAM', SSD: 'Ổ SSD',
  PSU: 'Bộ nguồn', CASE: 'Vỏ máy', FAN: 'Tản nhiệt CPU', HDD: 'Ổ HDD', SCREEN: 'Màn hình', KEYBOARD: 'Bàn phím',
}
const inText = (code: string) => names[code][0].toLowerCase() + names[code].slice(1)
const field = 'w-full min-w-0 rounded-lg border border-slate-300 bg-white p-3 text-base font-normal text-on-surface focus:ring-1 focus:ring-primary'

/** What a build holds and what is checked for each part, shown before there is a result. */
const SLOTS = [
  ['CPU', 'Hợp nhu cầu'], ['MAINBOARD', 'Đúng socket với CPU'], ['RAM', 'Đúng loại DDR4 hoặc DDR5'], ['GPU', 'Khi chơi game, đồ họa'],
  ['SSD', 'Đủ dung lượng'], ['PSU', 'Đủ công suất'], ['FAN', 'Theo mức tỏa nhiệt của CPU'], ['CASE', 'Vừa mainboard và tản nhiệt'],
]

function shortPartName(cat: string, name: string) {
  if (cat === 'CPU') {
    const m = name.match(/(Ryzen\s+\d\s+\w+|Core\s+i\d-\w+)/i)
    return m ? m[1] : name.split(' ').slice(0, 4).join(' ')
  }
  if (cat === 'GPU') {
    const m = name.match(/(RTX\s+\d{4}(?:\s+Ti)?|RX\s+\d{4}(?:\s+XT)?)/i)
    return m ? m[1] : name.split(' ').slice(0, 3).join(' ')
  }
  if (cat === 'RAM') {
    const m = name.match(/(\d+\s*GB).*?(DDR[45])/i)
    return m ? `${m[1]} ${m[2]}` : name.split(' ').slice(0, 3).join(' ')
  }
  if (cat === 'SSD') {
    const m = name.match(/(\d+\s*(?:GB|TB))/i)
    return m ? `SSD ${m[1]}` : name.split(' ').slice(0, 3).join(' ')
  }
  return name.replace(/\s*\([^)]*\)\s*$/, '').split(' ').slice(0, 4).join(' ')
}

function tierSummaryLine(tier: PcBuildTier) {
  const by = Object.fromEntries(tier.items.map(i => [i.categoryCode, i]))
  const bits: string[] = []
  if (by.CPU) bits.push(shortPartName('CPU', by.CPU.name))
  if (by.GPU) bits.push(shortPartName('GPU', by.GPU.name))
  if (by.RAM) bits.push(shortPartName('RAM', by.RAM.name))
  if (by.SSD) bits.push(shortPartName('SSD', by.SSD.name))
  return bits.join(', ')
}

export function PcBuildPage({ shop, preset, onOpenCart, tabs }: {
  tabs: ReactNode
  shop: ShopController
  preset?: { purpose: string; budget: number }
  onOpenCart: () => void
}) {
  const [purpose, setPurpose] = useState<keyof typeof purposes>((preset?.purpose as keyof typeof purposes) ?? 'gaming')
  const [budget, setBudget] = useState(String(preset?.budget ?? 40000000))
  const [task, setTask] = useState('')
  const [modernOnly, setModernOnly] = useState(false)
  const [memoryType, setMemoryType] = useState<'any' | 'DDR4' | 'DDR5'>('any')
  const [psuFormFactor, setPsuFormFactor] = useState<'any' | 'ATX' | 'SFX'>('any')
  const [needStorageHdd, setNeedStorageHdd] = useState(false)
  const [includePeripherals, setIncludePeripherals] = useState(false)
  const [city, setCity] = useState('')
  const [result, setResult] = useState<PcBuildSuggestionResponse>()
  /** The builds as suggested, to undo swapped parts. */
  const [suggested, setSuggested] = useState<PcBuildTier[]>([])
  const [swapping, setSwapping] = useState<string>()
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState<'build' | 'cart'>()
  const [error, setError] = useState('')
  const inputForm = useRef<HTMLFormElement>(null)
  const output = useRef<HTMLDivElement>(null)
  const build = result?.builds[active] ?? result?.builds[0]
  const budgetVnd = Number(budget)
  const original = suggested.find(b => b.tier === build?.tier)
  const changed = build?.items.filter(i => !original?.items.some(o => o.productId === i.productId)) ?? []

  function invalidate() {
    setResult(undefined)
    setError('')
    setActive(0)
    setSwapping(undefined)
  }

  async function suggest(budgetVnd: number) {
    if (busy) return
    setBudget(String(budgetVnd))
    invalidate()
    setBusy('build')
    try {
      const res = await servicesApi.suggestPcBuild({
        purpose, budgetVnd, memoryType, psuFormFactor, needStorageHdd, includePeripherals, modernOnly,
        task: task.trim() || undefined, city: city.trim() || undefined,
      })
      setResult(res)
      setSuggested(res.builds)
      const initialIdx = typeof res.recommendedIndex === 'number' && res.builds[res.recommendedIndex]
        ? res.recommendedIndex
        : Math.max(0, res.builds.findIndex(b => b.recommended))
      setActive(initialIdx >= 0 ? initialIdx : 0)
      requestAnimationFrame(() => {
        if (window.innerWidth < 1024) output.current?.scrollIntoView({ block: 'start' })
      })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể tải cấu hình. Vui lòng thử lại.')
    } finally {
      setBusy(undefined)
    }
  }

  function setBuild(next: PcBuildTier) {
    setResult(r => r && { ...r, builds: r.builds.map(b => b.tier === next.tier ? next : b) })
  }
  function swap(from: PcBuildTier, oldId: string, { psuWatts, ...part }: PcSwapOptions['options'][number]) {
    const items = from.items.map(i => i.productId === oldId ? part : i)
    const partsTotal = items.reduce((sum, i) => sum + i.unitPrice, 0)
    const remainingBudget = result!.budgetVnd - partsTotal
    setBuild({
      ...from, items, partsTotal, remainingBudget, withinBudget: remainingBudget >= 0, psuWatts: psuWatts ?? from.psuWatts,
      sellerCount: new Set(items.map(i => i.seller)).size,
      addToCartPayload: { items: items.map(i => ({ productId: i.productId, quantity: 1, price: i.unitPrice })) },
    })
    closeSwap(part.categoryCode)
  }
  function closeSwap(code: string) {
    setSwapping(undefined)
    requestAnimationFrame(() => document.getElementById('swap-' + code)?.focus())
  }

  async function handleAddBuild(selected: PcBuildTier) {
    if (!shop.profile) return shop.open('login')
    setBusy('cart')
    setError('')
    try {
      shop.syncCart(await servicesApi.addBuildToCart(selected.addToCartPayload.items))
      onOpenCart()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể thêm cấu hình vào giỏ.')
    } finally {
      setBusy(undefined)
    }
  }

  // Track which categories actually differ across the 3 tiers to highlight swapped parts
  const variedCategories = new Set<string>()
  if (result && result.builds.length > 1) {
    const allCats = new Set(result.builds.flatMap(b => b.items.map(i => i.categoryCode)))
    for (const cat of allCats) {
      const uniqueIds = new Set(result.builds.map(b => b.items.find(i => i.categoryCode === cat)?.productId ?? ''))
      if (uniqueIds.size > 1) variedCategories.add(cat)
    }
  }

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-9">
      {tabs}
      <h1 className="shop-title">Build PC theo ngân sách</h1>
      <p className="mt-2 mb-6 text-on-surface-variant max-w-[70ch]">Chọn việc cần làm và mức chi. Hệ thống lọc hàng còn trong kho, ghép từng món cho khớp rồi đưa ba bộ tốt nhất trong ngân sách.</p>
      <div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        <form ref={inputForm} onSubmit={(e: FormEvent) => { e.preventDefault(); void suggest(budgetVnd) }} onChange={invalidate}
          className="min-w-0 rounded-xl bg-white p-5 border border-outline-variant">
          <fieldset disabled={!!busy} className="min-w-0 flex flex-col gap-5 text-sm font-semibold">
            <legend className="mb-3 text-base">Bạn dùng PC để làm gì?</legend>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(purposes) as (keyof typeof purposes)[]).map(key => {
                const Icon = purposes[key].icon
                return <button type="button" key={key} aria-pressed={key === purpose}
                  onClick={() => {
                    if (key === purpose) return
                    invalidate()
                    if (budgetVnd === purposes[purpose].budget) setBudget(String(purposes[key].budget))
                    setPurpose(key)
                    setTask('')
                  }}
                  className="flex gap-2 items-center justify-center py-3 rounded-md border border-outline-variant text-sm hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary">
                  <Icon size={17} />{purposes[key].name}
                </button>
              })}
            </div>
            <label className="grid gap-2">Ngân sách tối đa (VND)
              <input className={field + ' tabular-nums'} type="number" required min={500000} step={1}
                value={budget} onChange={e => setBudget(e.target.value)} />
              <span className="font-normal text-xs text-primary">{money(budgetVnd)}</span>
            </label>
            <label className="grid gap-2">Nhu cầu cụ thể (tùy chọn)
              <textarea className={field} rows={3} maxLength={350} placeholder={purposes[purpose].hint}
                value={task} onChange={e => setTask(e.target.value)} />
              <span className="text-xs text-on-surface-variant font-normal">Ghi rõ RAM, SSD hoặc độ phân giải nếu cần. Tránh nhập thông tin cá nhân.</span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-2 min-w-0">Chuẩn RAM
                <select className={field} value={memoryType} onChange={e => {
                  setMemoryType(e.target.value as typeof memoryType)
                  if (e.target.value === 'DDR4') setModernOnly(false)
                }}>
                  <option value="any">Tự chọn</option><option>DDR5</option><option>DDR4</option>
                </select>
              </label>
              <label className="grid gap-2 min-w-0">Nguồn
                <select className={field} value={psuFormFactor} onChange={e => setPsuFormFactor(e.target.value as typeof psuFormFactor)}>
                  <option value="any">Tự chọn</option><option>ATX</option><option>SFX</option>
                </select>
              </label>
            </div>
            <div className="flex flex-col gap-2.5 font-normal">
              <label className="flex gap-2 items-start">
                <input type="checkbox" className="mt-1 shrink-0" checked={modernOnly} onChange={e => {
                  setModernOnly(e.target.checked)
                  if (e.target.checked) setMemoryType('DDR5')
                }} />
                <span>Chỉ dùng Ryzen 9000 + DDR5{purpose === 'gaming' || purpose === 'workstation' ? ' + RTX 50' : ''}</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={needStorageHdd} onChange={e => setNeedStorageHdd(e.target.checked)} />
                Thêm ổ HDD 2 TB lưu trữ dữ liệu
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={includePeripherals} onChange={e => setIncludePeripherals(e.target.checked)} />
                Thêm màn hình và bàn phím
              </label>
            </div>
            <details>
              <summary className="cursor-pointer text-primary">Tìm nơi lắp ráp</summary>
              <input aria-label="Khu vực lắp ráp" placeholder="Tỉnh, thành phố" className={field + ' mt-2'} minLength={2}
                maxLength={80} value={city} onChange={e => setCity(e.target.value)} />
            </details>
            <Button type="submit" className="w-full h-12 text-base" disabled={!!busy}><Sparkles size={17} />
              {busy === 'build' ? 'Đang chọn linh kiện…' : 'Gợi ý cấu hình'}
            </Button>
          </fieldset>
        </form>

        <div aria-live="polite" ref={output} className="min-w-0 flex flex-col gap-4 scroll-mt-36">
          {error && <div role="alert" className="rounded-md bg-error-container text-on-error-container p-4 text-sm">{error}</div>}
          {busy === 'build' ? <div role="status" className="rounded-xl p-6 border border-outline-variant bg-white">
            <h2 className="font-bold">Đang so sánh các cấu hình phù hợp…</h2>
            <p className="text-sm mt-2 text-on-surface-variant">Kiểm tra socket, RAM, công suất nguồn, tản nhiệt và tổng chi phí.</p>
            {[1, 2, 3, 4].map(n => <div key={n} className="mt-5 h-16 rounded-md bg-surface-container-low motion-safe:animate-pulse" />)}
          </div> : !result ? <section className="rounded-xl border border-outline-variant bg-white p-5 sm:p-7">
            <h2 className="text-lg sm:text-xl font-bold">Chọn nhu cầu, nhập ngân sách rồi bấm Gợi ý cấu hình</h2>
            <p className="mt-2 text-on-surface-variant">Bạn nhận tối đa ba bộ để so sánh. Mỗi bộ gồm:</p>
            <ul className="mt-4 grid gap-x-8 sm:grid-cols-2">
              {SLOTS.map(([part, check]) => <li key={part} className="flex justify-between gap-4 border-t border-outline-variant/60 py-3">
                <span className="font-semibold">{names[part]}</span><span className="text-right text-on-surface-variant">{check}</span></li>)}
            </ul>
          </section> : <>
            <section className="rounded-xl border border-outline-variant bg-white overflow-hidden">
              <header className="p-5 border-b border-outline-variant">
                <p className="text-xs font-semibold text-primary">{result.mode === 'gemini' ? 'Gemini AI đã xếp hạng' : 'Ghép từ kho linh kiện'}</p>
                <h2 className="font-bold text-xl mt-1">{result.purposeLabel}, ngân sách {money(result.budgetVnd)}</h2>
                <p className="mt-2 text-sm text-on-surface-variant">{result.summary}</p>
                {result.minimumBudget != null && result.minimumBudget > budgetVnd &&
                  <div className="mt-2 text-sm font-semibold">
                    <p>Bộ máy rẻ nhất tìm được có giá {money(result.minimumBudget)}. Cần thêm {money(result.minimumBudget - budgetVnd)}.</p>
                    <Button type="button" className="mt-3 h-11" onClick={() => suggest(result.minimumBudget!)}>Xem bộ {money(result.minimumBudget)}</Button>
                    {modernOnly && <button type="button" className="mt-2 text-primary underline" onClick={() => {
                      setModernOnly(false)
                      requestAnimationFrame(() => inputForm.current?.requestSubmit())
                    }}>Mở rộng thêm thế hệ Intel / Ryzen 5000–7000 & RTX 30/40</button>}
                  </div>}
              </header>
              {build && <>
                <div className="grid gap-2.5 p-3 sm:p-5 sm:grid-cols-3 bg-surface">
                  {result.builds.map((b, i) => {
                    const isSelected = i === active
                    const isRecommended = Boolean(b.recommended)
                    return (
                      <button
                        type="button"
                        key={b.tier}
                        aria-pressed={isSelected}
                        disabled={!!busy}
                        onClick={() => { setActive(i); setError(''); setSwapping(undefined) }}
                        className={`text-left flex flex-col gap-1 rounded-lg border p-3 transition-colors ${
                          isSelected
                            ? 'border-primary bg-primary/[0.06] ring-1 ring-primary'
                            : 'border-outline-variant bg-white hover:border-primary/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold ${isSelected ? 'text-primary' : 'text-on-surface'}`}>
                            {b.label}
                          </span>
                          {isRecommended && b.complete && (
                            <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-primary text-on-primary">
                              Khuyên dùng
                            </span>
                          )}
                        </div>
                        <strong className={`text-base sm:text-lg tabular-nums ${isSelected ? 'text-primary' : 'text-on-surface'}`}>
                          {money(b.partsTotal)}
                        </strong>
                        <span className="text-xs leading-4 text-on-surface-variant line-clamp-2">
                          {tierSummaryLine(b)}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <div className="px-4 sm:px-5">
                  <div className="py-3 flex flex-wrap justify-between items-center gap-2 text-sm font-medium border-b border-outline-variant/60">
                    <span>
                      Đang xem: <strong className="text-primary">{build.label}</strong>, {build.items.length} linh kiện, {build.sellerCount} nhà bán
                    </span>
                    <span className={'tabular-nums ' + (build.withinBudget ? 'text-on-surface-variant' : 'text-error')}>
                      {build.withinBudget ? `Còn dư ${money(build.remainingBudget)}` : `Vượt ngân sách ${money(-build.remainingBudget)}`}</span>
                  </div>
                  {original && original !== build && <p className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    Bạn đã đổi {changed.length ? changed.map(i => inText(i.categoryCode)).join(', ') : 'linh kiện'}.
                    <button type="button" className="min-h-11 font-semibold text-primary underline" onClick={() => { setBuild(original); setSwapping(undefined) }}>Trả về bộ gợi ý</button></p>}
                  {build.integrated && <p className="text-sm py-3 text-on-surface-variant">CPU có đồ họa tích hợp, nên bộ này không cần card rời.</p>}
                  {!build.complete && <p className="text-sm p-3 my-2 rounded bg-tertiary-container text-on-tertiary-container">
                    Chưa đủ bộ. Còn thiếu {build.missingCategories.map(c => names[c] || c).join(', ')}.
                  </p>}
                  {build.items.map(p => {
                    const isChanged = variedCategories.has(p.categoryCode)
                    return (
                      <Fragment key={`${build.tier}-${p.categoryCode}`}>
                      <div className="flex items-center gap-3 py-3 border-t border-outline-variant/70 first:border-t-0">
                        <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="size-14 sm:size-20 shrink-0 object-contain" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs text-primary font-semibold">{names[p.categoryCode] || p.category}</p>
                            {isChanged && (
                              <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-secondary-container text-on-secondary-container">
                                Thay đổi theo gói
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-semibold break-words my-1">{p.name}</h3>
                          <p className="text-xs leading-5 text-on-surface-variant">{p.reason}{p.categoryCode === 'PSU' && `. Cả máy cần từ ${build.psuWatts} W`}</p>
                          <p className="sm:hidden text-sm font-semibold tabular-nums mt-1">{money(p.unitPrice)}</p>
                        </div>
                        <strong className="hidden sm:block text-sm tabular-nums whitespace-nowrap">{money(p.unitPrice)}</strong>
                        <Button id={'swap-' + p.categoryCode} type="button" variant="outline" className="h-11 shrink-0" disabled={!!busy} aria-expanded={swapping === p.categoryCode}
                          aria-label={`Đổi ${inText(p.categoryCode)}`} onClick={() => setSwapping(swapping === p.categoryCode ? undefined : p.categoryCode)}>Đổi</Button>
                      </div>
                      {swapping === p.categoryCode && <SwapPart build={build} part={p} label={inText(p.categoryCode)}
                        onPick={option => swap(build, p.productId, option)} onClose={() => closeSwap(p.categoryCode)} />}
                      </Fragment>
                    )
                  })}
                  <div className="border-t border-outline-variant py-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs text-on-surface-variant">Tổng giá linh kiện ({build.items.length} món)</div>
                      <strong className="text-xl text-primary tabular-nums">{money(build.partsTotal)}</strong>
                    </div>
                    <Button disabled={!!busy} onClick={() => handleAddBuild(build)}>
                      <ShoppingBag size={16} />{build.complete ? `Thêm gói ${build.label} vào giỏ` : 'Thêm các món đã liệt kê'}
                    </Button>
                  </div>
                </div>
              </>}
            </section>

            {result.builds.length > 1 && (
              <section tabIndex={0} aria-label="So sánh các gói" className="rounded-xl border border-outline-variant bg-white p-4 sm:p-5 overflow-x-auto">
                <h3 className="font-semibold text-sm mb-3">So sánh nhanh {result.builds.length} gói cấu hình</h3>
                <table className="w-full text-xs border-collapse min-w-[560px]">
                  <thead>
                    <tr className="border-b border-outline-variant text-left text-on-surface-variant">
                      <th className="py-2 pr-3 font-semibold">Linh kiện</th>
                      {result.builds.map((b, i) => (
                        <th key={b.tier} className={`py-2 px-2 font-semibold ${i === active ? 'text-primary' : ''}`}>
                          {b.label} ({money(b.partsTotal)})
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/60">
                    {['CPU', 'MAINBOARD', 'GPU', 'RAM', 'SSD', 'PSU', 'FAN', 'CASE', 'HDD', 'SCREEN', 'KEYBOARD'].map(cat => {
                      const hasAny = result.builds.some(b => b.items.some(i => i.categoryCode === cat))
                      if (!hasAny) return null
                      return (
                        <tr key={cat}>
                          <td className="py-2 pr-3 font-medium text-on-surface-variant whitespace-nowrap">{names[cat] || cat}</td>
                          {result.builds.map((b, i) => {
                            const part = b.items.find(it => it.categoryCode === cat)
                            return (
                              <td key={b.tier} className={`py-2 px-2 ${i === active ? 'bg-primary/[0.04] font-medium text-on-surface' : 'text-on-surface-variant'}`}>
                                {part ? `${shortPartName(cat, part.name)} (${money(part.unitPrice)})` : '—'}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </section>
            )}

            <div className="text-sm bg-white p-5 border border-outline-variant rounded-xl">
              <h3 className="font-semibold mb-2">Trước khi lắp máy</h3>
              <p className="mb-3 text-on-surface-variant">{result.scopeNote}</p>
              {result.checklist.map(step => <p key={step} className="flex items-start gap-2 mt-2">
                <CheckCircle2 size={16} className="text-primary shrink-0 mt-0.5" />{step}
              </p>)}
              {city && !result.assemblyServices.length && <p className="mt-3">Chưa có báo giá lắp ráp được duyệt tại {city}.</p>}
              {result.assemblyServices.map(s => <p key={s.servicePriceId} className="mt-3">{s.providerName}, {s.city}, {money(s.totalMin)} – {money(s.totalMax)}{s.isDemo && ', giá demo'}</p>)}
            </div>
          </>}
        </div>
      </div>
    </section>
  )
}
