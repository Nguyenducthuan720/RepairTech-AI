import { useEffect, useState, type FormEvent } from 'react'
import { Archive, CheckCircle2, ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { adminApi, type AdminKnowledgeDetail, type AdminKnowledgeDoc } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import {
  Alert, Panel, SectionHeader, EmptyState, FilterChips, formatDate, SkeletonRows, StatusBadge,
} from '@/components/portal/Primitives'

type DocStatus = 'approved' | 'draft' | 'archived'

export function AiKnowledgeSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [status, setStatus] = useState<DocStatus>('approved')
  const [page, setPage] = useState(1)
  const [docs, setDocs] = useState<AdminKnowledgeDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState('')
  const [detail, setDetail] = useState<AdminKnowledgeDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  // Create form state
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [version, setVersion] = useState('1.0')
  const [sourceUrl, setSourceUrl] = useState('')
  const [content, setContent] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    adminApi.knowledgeDocuments(status, page)
      .then(rows => { if (active) setDocs(rows) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được kho tri thức AI.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [status, page, refreshKey])

  async function toggleExpand(id: string) {
    if (expandedId === id) {
      setExpandedId('')
      setDetail(null)
      return
    }
    setExpandedId(id)
    setDetail(null)
    setDetailLoading(true)
    try {
      const res = await adminApi.knowledgeDetail(id)
      setDetail(res)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không tải được nội dung chi tiết tài liệu.')
    } finally {
      setDetailLoading(false)
    }
  }

  async function moderate(doc: AdminKnowledgeDoc, action: 'approve' | 'archive') {
    setBusyId(doc.id)
    setNotice('')
    setErr('')
    try {
      const { searchable } = await adminApi.moderateKnowledge(doc.id, action)
      setNotice(action === 'approve' ? `Đã duyệt tài liệu "${doc.title}" .${searchable ? '' : ' AI chưa tìm được bài này theo ý nghĩa. Hãy kiểm tra dịch vụ AI rồi duyệt lại.'}` : `Đã lưu trữ tài liệu "${doc.title}".`)
      if (expandedId === doc.id) {
        setExpandedId('')
        setDetail(null)
      }
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không cập nhật được trạng thái tài liệu.')
    } finally {
      setBusyId('')
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!content.trim()) {
      setErr('Cần nhập nội dung tài liệu.')
      return
    }
    setBusyId('create-doc')
    setNotice('')
    setErr('')
    try {
      await adminApi.createKnowledgeDocument({
        code: code.trim(),
        title: title.trim(),
        version: version.trim() || '1.0',
        sourceUrl: sourceUrl.trim(),
        content: content.trim(),
      })
      setCode('')
      setTitle('')
      setSourceUrl('')
      setContent('')
      setShowCreate(false)
      setStatus('draft')
      setPage(1)
      setNotice('Đã lưu bản nháp. Hãy đọc lại rồi duyệt.')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không lưu được tài liệu.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Kho tri thức AI"
        description="Đọc và duyệt tài liệu hướng dẫn mà AI được dùng khi tư vấn cho khách."
        actions={
          <Button size="sm" onClick={() => setShowCreate(v => !v)}>
            <Plus size={14} /> {showCreate ? 'Đóng biểu mẫu' : 'Thêm tài liệu mới'}
          </Button>
        }
      />

      <Alert kind="success" message={notice} />
      <Alert kind="error" message={err} />

      {showCreate && (
        <Panel title="Thêm tài liệu mới" subtitle="Tài liệu được lưu ở dạng bản nháp. AI chỉ dùng sau khi bạn duyệt.">
          <form onSubmit={handleCreate} className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-4">
            <label className="sm:col-span-3 flex flex-col gap-1.5 text-xs font-semibold">
              Mã tài liệu
              <input required pattern="^[A-Za-z0-9._-]+$" value={code} onChange={e => setCode(e.target.value)} placeholder="vd: kb-laptop-charging-01"
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-mono font-normal" />
            </label>
            <label className="sm:col-span-7 flex flex-col gap-1.5 text-xs font-semibold">
              Tiêu đề tài liệu
              <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Hướng dẫn kiểm tra lỗi không nhận sạc USB-C trên Laptop"
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
            </label>
            <label className="sm:col-span-2 flex flex-col gap-1.5 text-xs font-semibold">
              Phiên bản
              <input required value={version} onChange={e => setVersion(e.target.value)} placeholder="1.0"
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-mono font-normal" />
            </label>
            <label className="sm:col-span-12 flex flex-col gap-1.5 text-xs font-semibold">
              Đường dẫn tới tài liệu gốc
              <input required type="url" value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} placeholder="https://support.microsoft.com/..."
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
            </label>
            <label className="sm:col-span-12 flex flex-col gap-1.5 text-xs font-semibold">
              Nội dung
              <textarea required rows={8} maxLength={60000} value={content} onChange={e => setContent(e.target.value)}
                placeholder="Triệu chứng và bước kiểm tra an toàn ban đầu...&#10;&#10;Các nguyên nhân cần loại trừ trước khi thay linh kiện..."
                className="rounded-lg border border-outline-variant bg-white p-3 text-sm font-normal" />
            </label>
            <div className="sm:col-span-12 flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>Hủy</Button>
              <Button type="submit" size="sm" disabled={busyId === 'create-doc'}>Lưu tài liệu nháp</Button>
            </div>
          </form>
        </Panel>
      )}

      <Panel
        title={`Danh sách tài liệu (${docs.length})`}
        subtitle="AI chỉ trả lời khách dựa trên tài liệu đã duyệt."
        toolbar={
          <FilterChips
            value={status}
            onChange={v => { setStatus(v); setPage(1); setExpandedId('') }}
            options={[
              { value: 'approved', label: 'Đã duyệt' },
              { value: 'draft', label: 'Bản nháp' },
              { value: 'archived', label: 'Đã lưu trữ' },
            ]}
          />
        }
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : docs.length === 0 ? (
          <EmptyState title="Không có tài liệu ở trạng thái này" hint="Chọn trạng thái khác hoặc bấm Thêm tài liệu mới." />
        ) : (
          <div className="divide-y divide-outline-variant/60">
            {docs.map(doc => {
              const isOpen = expandedId === doc.id
              return (
                <div key={doc.id} className="bg-surface-container-lowest">
                  <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-surface-container-low/40">
                    <button
                      type="button"
                      onClick={() => toggleExpand(doc.id)}
                      className="flex items-start gap-2.5 text-left min-w-0 flex-1 max-sm:basis-full"
                    >
                      <span className="mt-0.5 text-outline shrink-0">
                        {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-on-surface">{doc.title}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-on-surface-variant">
                          <span className="font-mono">{doc.code}</span>
                          <span>· v{doc.version}</span>
                          {doc.reviewedAt && <span>· Duyệt {formatDate(doc.reviewedAt)}</span>}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0 max-sm:pl-6">
                      <StatusBadge status={doc.status} />
                      {doc.status !== 'approved' && (
                        <Button size="sm" disabled={busyId === doc.id} onClick={() => moderate(doc, 'approve')}>
                          <CheckCircle2 size={13} /> Duyệt
                        </Button>
                      )}
                      {doc.status !== 'archived' && (
                        <Button size="sm" variant="outline" disabled={busyId === doc.id} onClick={() => moderate(doc, 'archive')}>
                          <Archive size={13} /> Lưu trữ
                        </Button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="px-5 pb-4 pt-2 bg-surface-container-low border-t border-outline-variant/60 space-y-3">
                      <div className="text-xs text-on-surface-variant flex flex-wrap items-center justify-between gap-2">
                        <span>Nguồn: <a href={doc.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline break-all">{doc.sourceUrl}</a></span>
                      </div>
                      {detailLoading ? (
                        <p className="text-xs text-on-surface-variant">Đang tải nội dung…</p>
                      ) : detail ? (
                        <div className="rounded-lg bg-white border border-outline-variant p-3.5 text-xs">
                          {doc.status === 'approved' && !detail.embedding_model && <p className="mb-1.5 text-on-surface-variant">AI chưa tìm được tài liệu này theo ý nghĩa</p>}
                          <p className="text-on-surface leading-relaxed whitespace-pre-wrap">{detail.content}</p>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div className="px-5 py-3 border-t border-outline-variant bg-surface-container-low flex items-center justify-between text-xs text-on-surface-variant">
          <span>Trang {page}</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Trang trước</Button>
            <Button size="sm" variant="outline" disabled={docs.length < 200} onClick={() => setPage(p => p + 1)}>Trang sau</Button>
          </div>
        </div>
      </Panel>
    </div>
  )
}
