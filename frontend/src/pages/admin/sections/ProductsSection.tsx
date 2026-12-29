import { useEffect, useState, type FormEvent } from 'react'
import { Check, Search, X } from 'lucide-react'
import { adminApi, type AdminPendingProduct } from '@/lib/admin-api'
import { ApiError, catalogApi, money, partImageUrl } from '@/lib/shop-api'
import type { Product } from '@/types/domain'
import { Button } from '@/components/ui/button'
import {
  Alert, Panel, SectionHeader, EmptyState, FilterChips, SkeletonRows, StatusBadge, partLabel,
} from '@/components/portal/Primitives'

type ProductTab = 'pending' | 'published'

export function ProductsSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [tab, setTab] = useState<ProductTab>('pending')
  const [queryInput, setQueryInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pendingRows, setPendingRows] = useState<AdminPendingProduct[]>([])
  const [publishedRows, setPublishedRows] = useState<Product[]>([])
  const [publishedTotal, setPublishedTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    if (tab === 'pending') {
      adminApi.pendingProducts(page, appliedQuery)
        .then(rows => { if (active) setPendingRows(rows) })
        .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được sản phẩm chờ duyệt.') })
        .finally(() => { if (active) setLoading(false) })
    } else {
      const params = new URLSearchParams({ page: String(page), pageSize: '24' })
      if (appliedQuery) params.set('q', appliedQuery)
      catalogApi.products(params)
        .then(res => {
          if (!active) return
          setPublishedRows(res.items)
          setPublishedTotal(res.total)
        })
        .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được danh mục mở bán.') })
        .finally(() => { if (active) setLoading(false) })
    }
    return () => { active = false }
  }, [tab, page, appliedQuery, refreshKey])

  function submitSearch(e: FormEvent) {
    e.preventDefault()
    setPage(1)
    setAppliedQuery(queryInput.trim())
  }

  async function moderate(item: AdminPendingProduct, action: 'approve' | 'reject') {
    setBusyId(item.id)
    setNotice('')
    setErr('')
    try {
      await adminApi.moderateProduct(item.id, action)
      setNotice(action === 'approve' ? `Đã duyệt mở bán "${item.name}".` : `Đã từ chối sản phẩm "${item.name}".`)
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không xử lý được kiểm duyệt sản phẩm.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Kiểm duyệt & Danh mục linh kiện"
        description="Rà soát sản phẩm mới/bản nháp trước khi mở bán và kiểm tra danh mục đang hiển thị ngoài cửa hàng."
      />

      <Alert kind="success" message={notice} />
      <Alert kind="error" message={err} />

      <Panel
        title={tab === 'pending' ? `Sản phẩm chờ duyệt & nháp (${pendingRows.length})` : `Danh mục đang mở bán (${publishedTotal.toLocaleString('vi-VN')} sản phẩm)`}
        toolbar={
          <>
            <FilterChips
              value={tab}
              onChange={v => { setTab(v); setPage(1) }}
              options={[
                { value: 'pending', label: 'Chờ duyệt / Nháp' },
                { value: 'published', label: 'Đang mở bán' },
              ]}
            />
            <form onSubmit={submitSearch} className="flex items-center gap-1.5">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" />
                <input
                  type="search"
                  value={queryInput}
                  onChange={e => setQueryInput(e.target.value)}
                  placeholder="Tìm mã hàng hoặc tên linh kiện…"
                  className="h-9 w-56 rounded-lg border border-outline-variant bg-white pl-8 pr-3 text-xs focus:border-primary focus:outline-none"
                />
              </div>
              <Button size="sm" variant="outline" type="submit">Tìm</Button>
            </form>
          </>
        }
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : tab === 'pending' ? (
          pendingRows.length === 0 ? (
            <EmptyState
              title="Không có sản phẩm chờ duyệt"
              hint="Tất cả linh kiện hợp lệ đã được xử lý hoặc không khớp từ khóa tìm kiếm."
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="admin-table w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                    <th className="py-2.5 px-5 font-semibold">Linh kiện</th>
                    <th className="py-2.5 px-4 font-semibold">Nhóm · Hãng</th>
                    <th className="py-2.5 px-4 font-semibold">Nhà bán</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Đơn giá</th>
                    <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                    <th className="py-2.5 px-5 font-semibold text-right">Kiểm duyệt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {pendingRows.map(p => (
                    <tr key={p.id} className="hover:bg-surface-container-low/40">
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={partImageUrl({ imageUrl: p.imageUrl, categoryCode: p.category })}
                            alt=""
                            className="w-10 h-10 rounded-lg border border-outline-variant object-cover bg-white shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-on-surface truncate max-w-xs">{p.name}</p>
                            <p className="font-mono text-xs text-on-surface-variant">{p.sku} · BH {p.warrantyMonths}T</p>
                          </div>
                        </div>
                      </td>
                      <td data-label="Nhóm · Hãng" className="py-3 px-4 whitespace-nowrap text-xs">
                        <span className="font-semibold text-primary">{partLabel(p.category)}</span>
                        <span className="text-on-surface-variant"> · {p.brand}</span>
                      </td>
                      <td data-label="Nhà bán" className="py-3 px-4 text-xs">
                        <p className="font-medium text-on-surface">{p.seller}</p>
                        <p className="text-on-surface-variant">{p.sellerStatus}</p>
                      </td>
                      <td data-label="Đơn giá" className="py-3 px-4 text-right font-semibold tabular-nums whitespace-nowrap">
                        {p.price ? money(p.price) : <span className="text-error text-xs">Chưa có giá</span>}
                      </td>
                      <td data-label="Trạng thái" className="py-3 px-4"><StatusBadge status={p.status} /></td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            disabled={busyId === p.id || !p.price}
                            title={!p.price ? 'Cần có đơn giá hợp lệ trước khi duyệt' : 'Duyệt mở bán'}
                            onClick={() => moderate(p, 'approve')}
                          >
                            <Check size={13} /> Duyệt
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busyId === p.id} onClick={() => moderate(p, 'reject')}>
                            <X size={13} /> Từ chối
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : publishedRows.length === 0 ? (
          <EmptyState title="Không tìm thấy linh kiện đang bán" hint="Thử tìm theo mã hàng hoặc tên dòng sản phẩm khác." />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table w-full text-sm border-collapse">
              <thead>
                <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2.5 px-5 font-semibold">Linh kiện</th>
                  <th className="py-2.5 px-4 font-semibold">Nhóm · Hãng</th>
                  <th className="py-2.5 px-4 font-semibold">Nhà bán</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Đơn giá</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Tồn khả dụng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {publishedRows.map(p => (
                  <tr key={p.id} className="hover:bg-surface-container-low/40">
                    <td className="py-2.5 px-5">
                      <div className="flex items-center gap-3">
                        <img
                          src={partImageUrl(p)}
                          alt=""
                          className="w-9 h-11 rounded-lg border border-outline-variant object-cover bg-white shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-on-surface truncate max-w-sm">{p.name}</p>
                          <p className="font-mono text-xs text-on-surface-variant">{p.sku}</p>
                        </div>
                      </div>
                    </td>
                    <td data-label="Nhóm · Hãng" className="py-2.5 px-4 text-xs whitespace-nowrap">
                      <span className="font-semibold text-primary">{partLabel(p.categoryCode)}</span>
                      <span className="text-on-surface-variant"> · {p.brand}</span>
                    </td>
                    <td data-label="Nhà bán" className="py-2.5 px-4 text-xs text-on-surface-variant">{p.seller}</td>
                    <td data-label="Đơn giá" className="py-2.5 px-4 text-right font-semibold text-primary tabular-nums whitespace-nowrap">{money(p.price)}</td>
                    <td data-label="Tồn khả dụng" className="py-2.5 px-5 text-right font-semibold tabular-nums">
                      <span className={p.available <= 2 ? 'text-error' : 'text-on-surface'}>{p.available}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-5 py-3 border-t border-outline-variant bg-surface-container-low flex items-center justify-between text-xs text-on-surface-variant">
          <span>Trang {page}</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
              Trang trước
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={tab === 'pending' ? pendingRows.length < 100 : page * 24 >= publishedTotal}
              onClick={() => setPage(p => p + 1)}
            >
              Trang sau
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  )
}
