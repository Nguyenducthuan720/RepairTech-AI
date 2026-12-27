import { useEffect, useState, type FormEvent } from 'react'
import { Plus, Search } from 'lucide-react'
import {
  adminApi, type AdminCompatibilityRow, type AdminFault, type AdminFaultCategory, type BrandRef, type DeviceTypeRef,
} from '@/lib/admin-api'
import { ApiError, catalogApi } from '@/lib/shop-api'
import type { Category, DeviceModel } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { CompatibilityForm } from '@/pages/admin/sections/CompatibilityForm'
import { FaultParts } from '@/pages/admin/sections/FaultParts'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, FilterChips, SkeletonRows, StatusBadge, partLabel,
} from '@/pages/admin/components/AdminPrimitives'

type SubTab = 'compatibility' | 'models' | 'faults'

export function CatalogCompatSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [subTab, setSubTab] = useState<SubTab>('compatibility')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')

  // Compatibility state
  const [compatSearch, setCompatSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [compatStatus, setCompatStatus] = useState('all')
  const [compatPage, setCompatPage] = useState(1)
  const [compatRows, setCompatRows] = useState<AdminCompatibilityRow[]>([])
  const [compatTotal, setCompatTotal] = useState(0)
  const [editing, setEditing] = useState<AdminCompatibilityRow | 'new'>()

  // Master data state
  const [models, setModels] = useState<DeviceModel[]>([])
  const [brands, setBrands] = useState<BrandRef[]>([])
  const [deviceTypes, setDeviceTypes] = useState<DeviceTypeRef[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [faults, setFaults] = useState<AdminFault[]>([])
  const [faultCats, setFaultCats] = useState<AdminFaultCategory[]>([])

  // Forms
  const [brandName, setBrandName] = useState('')
  const [newModelTypeId, setNewModelTypeId] = useState('')
  const [newModelBrandId, setNewModelBrandId] = useState('')
  const [newModelName, setNewModelName] = useState('')
  const [newModelSource, setNewModelSource] = useState('')

  const [newFaultCatId, setNewFaultCatId] = useState('')
  const [newFaultCode, setNewFaultCode] = useState('')
  const [newFaultName, setNewFaultName] = useState('')
  const [newFaultCatName, setNewFaultCatName] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    Promise.all([
      adminApi.compatibility(compatPage, appliedSearch, compatStatus === 'all' ? undefined : compatStatus),
      catalogApi.deviceModels(),
      adminApi.brands(),
      adminApi.deviceTypes(),
      catalogApi.categories(),
      adminApi.faults(),
      adminApi.faultCategories(),
    ])
      .then(([compat, m, b, dt, cats, f, fc]) => {
        if (!active) return
        setCompatRows(compat.items)
        setCompatTotal(compat.total)
        setModels(m)
        setBrands(b)
        setDeviceTypes(dt)
        setCategories(cats)
        setFaults(f)
        setFaultCats(fc)
        setNewModelTypeId(prev => prev || dt[0]?.id || '')
        setNewModelBrandId(prev => prev || b[0]?.id || '')
        setNewFaultCatId(prev => prev || fc[0]?.id || '')
      })
      .catch(e => {
        if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được dữ liệu thiết bị và tương thích.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [compatPage, appliedSearch, compatStatus, refreshKey])

  function done(text: string) {
    setEditing(undefined)
    setErr('')
    setNotice(text)
    onGlobalRefresh()
  }

  async function handleAddFaultCategory() {
    const name = newFaultCatName.trim()
    if (!name) return
    setBusy('category')
    try {
      const created = await adminApi.createFaultCategory(name)
      setNewFaultCatName('')
      setNewFaultCatId(created.id)
      done('Đã thêm nhóm lỗi.')
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thêm được nhóm lỗi.')
    } finally {
      setBusy('')
    }
  }

  async function handleAddBrand(e: FormEvent) {
    e.preventDefault()
    if (!brandName.trim()) return
    setBusy('brand')
    setNotice('')
    setErr('')
    try {
      await adminApi.createBrand(brandName.trim())
      setBrandName('')
      setNotice('Đã thêm thương hiệu mới.')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thêm được thương hiệu.')
    } finally {
      setBusy('')
    }
  }

  async function handleAddModel(e: FormEvent) {
    e.preventDefault()
    setBusy('model')
    setNotice('')
    setErr('')
    try {
      await adminApi.createDeviceModel({
        deviceTypeId: newModelTypeId,
        brandId: newModelBrandId,
        model: newModelName.trim(),
        sourceRef: newModelSource.trim(),
      })
      setNewModelName('')
      setNewModelSource('')
      setNotice('Đã thêm dòng máy mới.')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thêm được dòng máy.')
    } finally {
      setBusy('')
    }
  }

  async function handleAddFault(e: FormEvent) {
    e.preventDefault()
    setBusy('fault')
    setNotice('')
    setErr('')
    try {
      await adminApi.createFault({
        faultCategoryId: newFaultCatId,
        code: newFaultCode.trim().toUpperCase(),
        name: newFaultName.trim(),
      })
      setNewFaultCode('')
      setNewFaultName('')
      setNotice('Đã thêm mã lỗi chẩn đoán mới.')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thêm được mã lỗi.')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Thiết bị & Tương thích"
        description="Các dòng máy được hỗ trợ, linh kiện tương thích với từng máy và các lỗi AI nhận biết."
      />

      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      <FilterChips
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'compatibility', label: 'Tương thích linh kiện', count: compatTotal },
          { value: 'models', label: 'Dòng máy & thương hiệu', count: models.length },
          { value: 'faults', label: 'Lỗi & linh kiện liên quan', count: faults.length },
        ]}
      />

      {subTab === 'compatibility' && (
        <AdminPanel
          title={`Tương thích linh kiện (${compatTotal.toLocaleString('vi-VN')})`}
          toolbar={
            <>
              <select
                aria-label="Lọc trạng thái tương thích"
                value={compatStatus}
                onChange={e => { setCompatStatus(e.target.value); setCompatPage(1) }}
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-medium"
              >
                <option value="all">Mọi trạng thái</option>
                <option value="verified">Đã xác minh</option>
                <option value="unknown">Chưa xác minh</option>
                <option value="incompatible">Không tương thích</option>
              </select>
              <form
                onSubmit={e => { e.preventDefault(); setCompatPage(1); setAppliedSearch(compatSearch.trim()) }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" />
                  <input
                    type="search"
                    value={compatSearch}
                    onChange={e => setCompatSearch(e.target.value)}
                    placeholder="Tìm dòng máy, hãng, mã hàng…"
                    className="h-11 w-56 rounded-lg border border-outline-variant bg-white pl-8 pr-3 text-xs focus:border-primary focus:outline-none"
                  />
                </div>
                <Button size="sm" variant="outline" type="submit">Tìm</Button>
              </form>
              <Button className="h-11" onClick={() => setEditing(editing === 'new' ? undefined : 'new')}><Plus size={14} /> Thêm</Button>
            </>
          }
        >
          {editing && <CompatibilityForm key={editing === 'new' ? 'new' : editing.productId + editing.deviceModelId} models={models}
            row={editing === 'new' ? undefined : editing} onDone={done} onCancel={() => setEditing(undefined)} />}
          {loading && !compatRows.length ? (
            <SkeletonRows rows={6} />
          ) : compatRows.length === 0 ? (
            <EmptyState title="Không tìm thấy kết quả" hint="Thử tìm theo tên dòng máy (ThinkPad, OptiPlex, MacBook, Inspiron...)." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                    <th className="py-2.5 px-5 font-semibold">Thiết bị</th>
                    <th className="py-2.5 px-4 font-semibold">Linh kiện</th>
                    <th className="py-2.5 px-4 font-semibold">Nhóm</th>
                    <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                    <th className="py-2.5 px-5 font-semibold">Nguồn đối chiếu</th>
                    <th className="py-2.5 px-4"><span className="sr-only">Sửa</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {compatRows.map(r => (
                    <tr key={`${r.deviceModelId}:${r.productId}`} className="hover:bg-surface-container-low/40">
                      <td className="py-2.5 px-5">
                        <p className="font-semibold text-on-surface">{r.deviceBrand} {r.deviceModel}</p>
                        <p className="text-xs text-on-surface-variant uppercase">{r.deviceType}</p>
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-on-surface truncate max-w-xs">{r.productName}</p>
                        <p className="font-mono text-xs text-on-surface-variant">{r.productSku}</p>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">{partLabel(r.categoryCode)}</td>
                      <td className="py-2.5 px-4"><StatusBadge status={r.status} /></td>
                      <td className="py-2.5 px-5 text-xs text-on-surface-variant max-w-xs truncate">
                        {r.sourceRef ? (
                          r.sourceRef.startsWith('http') ? (
                            <a href={r.sourceRef} target="_blank" rel="noreferrer" className="text-primary underline">{r.sourceRef}</a>
                          ) : r.sourceRef
                        ) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right"><Button size="sm" variant="outline" onClick={() => { setEditing(r); window.scrollTo({ top: 0 }) }}>Sửa</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="px-5 py-3 border-t border-outline-variant bg-surface-container-low flex items-center justify-between text-xs text-on-surface-variant">
            <span>Trang {compatPage} · Tổng {compatTotal.toLocaleString('vi-VN')} kết quả</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={compatPage <= 1} onClick={() => setCompatPage(p => Math.max(1, p - 1))}>Trang trước</Button>
              <Button size="sm" variant="outline" disabled={compatPage * 50 >= compatTotal} onClick={() => setCompatPage(p => p + 1)}>Trang sau</Button>
            </div>
          </div>
        </AdminPanel>
      )}

      {subTab === 'models' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-6">
            <AdminPanel title="Thêm dòng máy">
              <form onSubmit={handleAddModel} className="p-5 space-y-3.5">
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  Loại thiết bị
                  <select value={newModelTypeId} onChange={e => setNewModelTypeId(e.target.value)}
                    className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal">
                    {deviceTypes.map(dt => <option key={dt.id} value={dt.id}>{dt.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  Thương hiệu
                  <select value={newModelBrandId} onChange={e => setNewModelBrandId(e.target.value)}
                    className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal">
                    {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  Tên dòng máy
                  <input required value={newModelName} onChange={e => setNewModelName(e.target.value)} placeholder="VD: ThinkPad T14 Gen 4"
                    className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  Trang thông số của hãng
                  <input required value={newModelSource} onChange={e => setNewModelSource(e.target.value)} placeholder="https://psref.lenovo.com/..."
                    className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
                </label>
                <Button type="submit" size="sm" className="w-full" disabled={busy === 'model'}>
                  <Plus size={14} /> Thêm dòng máy
                </Button>
              </form>
            </AdminPanel>

            <AdminPanel title={`Thêm thương hiệu (${brands.length} hiện có)`}>
              <form onSubmit={handleAddBrand} className="p-5 flex items-center gap-2">
                <input required value={brandName} onChange={e => setBrandName(e.target.value)} placeholder="Tên thương hiệu mới…"
                  className="h-11 flex-1 rounded-lg border border-outline-variant bg-white px-3 text-sm" />
                <Button type="submit" size="sm" disabled={busy === 'brand'}>Thêm</Button>
              </form>
            </AdminPanel>
          </div>

          <AdminPanel className="lg:col-span-7" title={`Dòng máy được hỗ trợ (${models.length.toLocaleString('vi-VN')})`}>
            <div className="max-h-[540px] overflow-y-auto divide-y divide-outline-variant/60">
              {models.map(m => (
                <div key={m.id} className="px-5 py-3 flex items-center justify-between gap-3 text-sm hover:bg-surface-container-low/40">
                  <div>
                    <p className="font-semibold text-on-surface">{m.brand} {m.model}</p>
                    <p className="text-xs text-on-surface-variant uppercase">{m.type}</p>
                  </div>
                  <span className="font-mono text-xs text-on-surface-variant">
                    {m.type === 'laptop' ? 'Laptop' : 'PC'}
                  </span>
                </div>
              ))}
            </div>
          </AdminPanel>
        </div>
      )}

      {subTab === 'faults' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <AdminPanel className="lg:col-span-4" title="Thêm lỗi">
            <form onSubmit={handleAddFault} className="p-5 space-y-3.5">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                Nhóm lỗi
                <select value={newFaultCatId} onChange={e => setNewFaultCatId(e.target.value)}
                  className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal">
                  {faultCats.map(fc => <option key={fc.id} value={fc.id}>{fc.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                Mã lỗi (chữ in hoa, nối bằng dấu _)
                <input required pattern="^[A-Z0-9_]+$" value={newFaultCode} onChange={e => setNewFaultCode(e.target.value.toUpperCase())} placeholder="VD: HINGE_DAMAGE"
                  className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-mono font-normal" />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                Tên mô tả lỗi
                <input required value={newFaultName} onChange={e => setNewFaultName(e.target.value)} placeholder="Hỏng bản lề / gãy trục gập màn hình"
                  className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
              </label>
              <Button type="submit" size="sm" className="w-full" disabled={busy === 'fault'}>
                <Plus size={14} /> Thêm mã lỗi
              </Button>
            </form>
            <form className="flex items-end gap-2 border-t border-outline-variant p-5" onSubmit={e => { e.preventDefault(); void handleAddFaultCategory() }}>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold">Thêm nhóm lỗi
                <input required maxLength={80} value={newFaultCatName} onChange={e => setNewFaultCatName(e.target.value)} placeholder="Ví dụ: Âm thanh"
                  className="h-11 w-full rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" /></label>
              <Button className="h-11" variant="outline" disabled={busy === 'category'}>Thêm</Button>
            </form>
            <div className="px-5 py-3 border-t border-outline-variant bg-surface-container-low text-xs text-on-surface-variant">
              Nhóm linh kiện đang có: {categories.map(c => partLabel(c.code)).join(', ')}.
            </div>
          </AdminPanel>

          <AdminPanel className="lg:col-span-8" title={`Lỗi AI nhận biết (${faults.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                    <th className="py-2.5 px-5 font-semibold">Mã lỗi</th>
                    <th className="py-2.5 px-4 font-semibold">Tên lỗi / Nhóm</th>
                    <th className="py-2.5 px-5 font-semibold">Linh kiện liên quan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {faults.map(f => (
                    <tr key={f.id} className="hover:bg-surface-container-low/40">
                      <td className="py-2.5 px-5 font-mono text-xs font-semibold text-primary whitespace-nowrap">{f.code}</td>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-on-surface">{f.name}</p>
                        <p className="text-xs text-on-surface-variant">{f.category}</p>
                      </td>
                      <td className="py-2.5 px-5">
                        <FaultParts fault={f} categories={categories} onDone={done} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AdminPanel>
        </div>
      )}
    </div>
  )
}
