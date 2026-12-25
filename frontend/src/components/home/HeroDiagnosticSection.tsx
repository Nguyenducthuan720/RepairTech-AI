import { useState } from 'react'
import {
  DIAGNOSTIC_PRESETS, DiagnosticQuickForm, type DiagnosticDraft, type QuickPresetKey,
} from './DiagnosticQuickForm'
import { DiagnosticPreviewCard } from './DiagnosticPreviewCard'

export function HeroDiagnosticSection({
  onStartAiWithDraft,
  onBrowseCategory,
  onOpenPcBuild,
  onBookRepair,
}: {
  onStartAiWithDraft: (draft: DiagnosticDraft) => void
  onBrowseCategory: (categoryCode: string) => void
  onOpenPcBuild: () => void
  onBookRepair: () => void
}) {
  const [presetKey, setPresetKey] = useState<QuickPresetKey>('memory')
  const [draft, setDraft] = useState<DiagnosticDraft>(DIAGNOSTIC_PRESETS.memory.draft)

  const selectPreset = (key: QuickPresetKey) => {
    setPresetKey(key)
    setDraft(DIAGNOSTIC_PRESETS[key].draft)
  }

  return (
    <section className="bg-surface border-b border-outline-variant">
      <div className="max-w-[1280px] mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        <div className="lg:col-span-7 flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h1 className="font-headline text-3xl sm:text-[42px] sm:leading-[48px] font-bold tracking-[-0.025em] text-on-surface text-balance">
              Chẩn đoán sự cố laptop, PC và đối chiếu linh kiện tương thích
            </h1>
            <p className="text-base leading-relaxed text-on-surface-variant max-w-prose">
              Mô tả lỗi và model máy để AI tra cứu tài liệu kỹ thuật, gợi ý hướng kiểm tra và tìm linh kiện tương thích phù hợp.
            </p>
          </div>

          <DiagnosticQuickForm
            activePreset={presetKey}
            draft={draft}
            onChange={setDraft}
            onSelectPreset={selectPreset}
            onSubmitToAi={() => onStartAiWithDraft(draft)}
            onOpenPcBuild={onOpenPcBuild}
          />
        </div>

        <div className="lg:col-span-5">
          <DiagnosticPreviewCard
            presetKey={presetKey}
            onBrowseParts={onBrowseCategory}
            onBookRepair={onBookRepair}
          />
        </div>
      </div>
    </section>
  )
}
