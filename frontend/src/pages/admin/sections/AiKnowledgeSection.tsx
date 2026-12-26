import { useEffect, useState, type FormEvent } from 'react'
import { Archive, CheckCircle2, ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { adminApi, type AdminKnowledgeDetail, type AdminKnowledgeDoc } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, FilterChips, formatDate, SkeletonRows, StatusBadge,
} from '@/pages/admin/components/AdminPrimitives'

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
  const [chunksText, setChunksText] = useState('')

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
      setNotice(action === 'approve' ? `Đã duyệt tài liệu "${doc.title}" vào kho RAG.${searchable ? '' : ' Chưa tạo được vector nên tìm theo ngữ nghĩa chưa thấy bài này; hãy bật dịch vụ AI và Gemini rồi duyệt lại.'}` : `Đã lưu trữ tài liệu "${doc.title}".`)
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
    const chunks = chunksText
      .split(/\n\s*\n/)
      .map(s => s.trim())
      .filter(Boolean)
    if (chunks.length === 0) {
      setErr('Cần nhập ít nhất một đoạn nội dung tri thức.')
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
        chunks,
      })
      setCode('')
      setTitle('')
      setSourceUrl('')
      setChunksText('')
      setShowCreate(false)
      setStatus('draft')
      setPage(1)
      setNotice('Đã thêm tài liệu tri thức mới ở trạng thái nháp. Bạn có thể kiểm tra và duyệt ngay.')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không tạo được tài liệu tri thức.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Kho tri thức AI (RAG)"
        description="Kiểm duyệt nội dung hướng dẫn chẩn đoán, xem từng đoạn embedding và bổ sung tài liệu kỹ thuật mới."
        actions={
          <Button size="sm" onClick={() => setShowCreate(v => !v)}>
            <Plus size={14} /> {showCreate ? 'Đóng biểu mẫu' : 'Thêm tài liệu mới'}
          </Button>
        }
      />

      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      {showCreate && (
        <AdminPanel title="Tạo tài liệu tri thức mới (trạng thái nháp)" subtitle="Phân tách nhiều đoạn bằng một dòng trống để tự động cắt chunk.">
          <form onSubmit={handleCreate} className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-4">
            <label className="sm:col-span-3 flex flex-col gap-1.5 text-xs font-semibold">
              Mã tài liệu (code)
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
              Đường dẫn nguồn tham chiếu (URL hãng / tài liệu gốc)
              <input required type="url" value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} placeholder="https://support.microsoft.com/..."
                className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal" />
            </label>
            <label className="sm:col-span-12 flex flex-col gap-1.5 text-xs font-semibold">
              Nội dung các đoạn tri thức (ngăn cách mỗi đoạn bằng 1 dòng trống)
              <textarea required rows={5} value={chunksText} onChange={e => setChunksText(e.target.value)}
                placeholder="Đoạn 1: Triệu chứng và bước kiểm tra an toàn ban đầu...&#10;&#10;Đoạn 2: Các nguyên nhân gốc cần loại trừ trước khi thay linh kiện..."
                className="rounded-lg border border-outline-variant bg-white p-3 text-sm font-normal" />
            </label>
            <div className="sm:col-span-12 flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowCreate(false)}>Hủy</Button>
              <Button type="submit" size="sm" disabled={busyId === 'create-doc'}>Lưu tài liệu nháp</Button>
            </div>
          </form>
        </AdminPanel>
      )}

      <AdminPanel
        title={`Danh sách tài liệu (${docs.length} mục trang ${page})`}
        subtitle="Chỉ các tài liệu đã duyệt (approved) mới được FastAPI RAG truy xuất khi tư vấn khách hàng."
        toolbar={
          <FilterChips
            value={status}
            onChange={v => { setStatus(v); setPage(1); setExpandedId('') }}
            options={[
              { value: 'approved', label: 'Đã duyệt (RAG)' },
              { value: 'draft', label: 'Bản nháp' },
              { value: 'archived', label: 'Đã lưu trữ' },
            ]}
          />
        }
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : docs.length === 0 ? (
          <EmptyState title="Không có tài liệu ở trạng thái này" hint="Chuyển tab trạng thái hoặc thêm tài liệu kỹ thuật mới ở nút phía trên." />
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
                      className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                    >
                      <span className="mt-0.5 text-outline shrink-0">
                        {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-on-surface">{doc.title}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-on-surface-variant">
                          <span className="font-mono">{doc.code}</span>
                          <span>· v{doc.version}</span>
                          <span>· {doc.chunkCount} đoạn</span>
                          {doc.reviewedAt && <span>· Duyệt {formatDate(doc.reviewedAt)}</span>}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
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
                        <p className="text-xs text-on-surface-variant">Đang tải nội dung các đoạn tri thức…</p>
                      ) : detail ? (
                        <div className="space-y-2">
                          {detail.knowledge_chunks.map(c => (
                            <div key={c.chunk_no} className="rounded-lg bg-white border border-outline-variant p-3.5 text-xs">
                              <div className="flex items-center justify-between text-on-surface-variant mb-1.5">
                                <span className="font-mono font-semibold text-primary">Chunk #{c.chunk_no + 1}</span>
                                <span className="font-mono">
                                  {c.embedding_model ? `Embedding: ${c.embedding_model}` : 'Chưa tạo vector'}
                                </span>
                              </div>
                              <p className="text-on-surface leading-relaxed whitespace-pre-wrap">{c.content}</p>
                            </div>
                          ))}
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
      </AdminPanel>
    </div>
  )
}
