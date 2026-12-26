import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { aiApi, type ConversationDetail, type ConversationSummary } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Message } from '@/components/ui/Field'

export function ConversationHistory({ onPick, onClose }: { onPick: (detail: ConversationDetail) => void; onClose: () => void }) {
  const [rows, setRows] = useState<ConversationSummary[]>()
  const ref = useRef<HTMLDialogElement>(null)
  const { busy, error, run } = useAction()
  useEffect(() => {
    ref.current?.showModal()
    void run(async () => setRows((await aiApi.conversations()).filter(c => c.messageCount > 0)))
  }, [])
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="history-title" className="m-auto w-[min(94vw,560px)] max-h-[80vh] rounded-2xl bg-white p-0 text-on-surface">
      <div className="sticky top-0 bg-white flex items-center justify-between p-5 border-b border-outline-variant">
        <h2 id="history-title" className="shop-heading">Lịch sử tư vấn</h2>
        <button type="button" aria-label="Đóng" className="grid place-items-center size-11 rounded-lg hover:bg-surface-container-low" onClick={() => ref.current?.close()}><X size={20} /></button>
      </div>
      <div className="p-3">
        <Message error={error} />
        {!rows ? !error && <p role="status" className="p-5">Đang tải…</p> : !rows.length ? <p className="p-5 text-on-surface-variant">Bạn chưa có cuộc tư vấn nào.</p>
          : <ul>{rows.map(c => <li key={c.id}>
            <button type="button" disabled={busy} className="w-full text-left rounded-lg px-4 py-3 hover:bg-surface-container-low"
              onClick={() => void run(async () => { onPick(await aiApi.conversation(c.id)); ref.current?.close() })}>
              <span className="block font-medium">{c.deviceModel ?? (c.deviceDescription || 'Máy chưa rõ model')}</span>
              <span className="text-sm text-on-surface-variant">{new Date(c.createdAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })} · {c.messageCount} tin nhắn</span>
            </button></li>)}</ul>}
      </div>
    </dialog>
  )
}
