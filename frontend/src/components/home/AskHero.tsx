import { useState, type FormEvent } from 'react'
import { ArrowRight, Laptop, Monitor } from 'lucide-react'
import type { Category, DiagnosticDraft } from '@/types/domain'
import { PartsBoard } from './PartsBoard'

const EXAMPLES: { text: string; device: DiagnosticDraft['deviceType'] }[] = [
  { text: 'Laptop cắm sạc không vào pin', device: 'laptop' },
  { text: 'RAM DDR5 32GB dưới 5 triệu', device: 'pc' },
  { text: 'Build PC 25 triệu chơi game', device: 'pc' },
  { text: 'Thay pin laptop giá bao nhiêu', device: 'laptop' },
]

/** One box for faults, prices and whole builds: the assistant tells them apart. */
export function AskHero({ categories, onAsk, onBrowse }: {
  categories: Category[]
  onAsk: (draft: DiagnosticDraft) => void
  onBrowse: (code: string) => void
}) {
  const [device, setDevice] = useState<DiagnosticDraft['deviceType']>('laptop')
  const [text, setText] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onAsk({ deviceType: device, model: '', symptom: text.trim() })
  }

  return (
    <section className="bg-board text-white overflow-hidden">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-12 lg:pt-14 lg:pb-16 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-10 lg:gap-14 items-center">
        <div>
          <h1 className="text-[34px] sm:text-5xl lg:text-[54px] leading-[1.12] font-extrabold tracking-tight text-balance">
            Máy bạn đang gặp chuyện gì?
          </h1>
          <p className="mt-4 text-base sm:text-lg leading-relaxed text-white/80 max-w-[52ch]">
            Tả lỗi, hỏi giá linh kiện hoặc nêu ngân sách build PC. AI trả lời từ tài liệu kỹ thuật và hàng đang có trong kho.
          </p>

          <form onSubmit={submit} className="mt-7 rounded-2xl bg-white text-on-surface p-2 focus-within:outline-3 focus-within:outline-tag">
            <label className="sr-only" htmlFor="ask">Câu hỏi của bạn</label>
            <textarea id="ask" required minLength={2} maxLength={4000} rows={3} value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
              placeholder="Ví dụ: laptop Dell mở lên quạt kêu to, chạy 10 phút thì tắt"
              className="block w-full resize-none bg-transparent px-3 pt-2.5 text-base sm:text-lg leading-relaxed placeholder:text-on-surface-variant focus:outline-none" />
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div role="group" aria-label="Loại máy" className="flex">
                {([['laptop', 'Laptop', Laptop], ['pc', 'PC', Monitor]] as const).map(([id, label, Icon]) =>
                  <button key={id} type="button" aria-pressed={device === id} onClick={() => setDevice(id)}
                    className="inline-flex items-center gap-2 h-11 px-3.5 rounded-lg text-sm font-medium text-on-surface-variant aria-pressed:bg-secondary-container aria-pressed:text-on-secondary-container aria-pressed:font-semibold">
                    <Icon size={18} aria-hidden="true" />{label}
                  </button>)}
              </div>
              <button className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl bg-tag text-on-tag text-base font-bold hover:brightness-95 active:translate-y-px transition">
                Hỏi AI<ArrowRight size={19} aria-hidden="true" />
              </button>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap gap-2">
            {EXAMPLES.map(ex => <button key={ex.text} type="button"
              onClick={() => { setText(ex.text); setDevice(ex.device); document.getElementById('ask')?.focus() }}
              className="rounded-lg border border-board-line px-3 py-2 text-sm text-white/85 hover:border-white/60 hover:text-white transition-colors focus-visible:outline-tag">{ex.text}</button>)}
          </div>
        </div>
        <PartsBoard categories={categories} onBrowse={onBrowse} />
      </div>
    </section>
  )
}
