import type { FormEvent } from 'react'
import { Cpu, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type QuickPresetKey = 'battery' | 'fan' | 'memory'

export interface DiagnosticDraft {
  deviceType: 'laptop' | 'pc'
  model: string
  symptom: string
}

export const DIAGNOSTIC_PRESETS: Record<
  QuickPresetKey,
  {
    chipLabel: string
    draft: DiagnosticDraft
    preview: {
      code: string
      title: string
      device: string
      priority: string
      partCategory: string
      partLabel: string
      note: string
      advice: string
    }
  }
> = {
  battery: {
    chipLabel: 'Pin tụt nhanh / không sạc',
    draft: {
      deviceType: 'laptop',
      model: 'Dell Inspiron 15 3511',
      symptom: 'Cắm sạc không vào pin, rút sạc ra là máy tắt ngay, máy báo pin 0%.',
    },
    preview: {
      code: 'GỢI Ý · PIN & NGUỒN',
      title: 'Cần ưu tiên kiểm tra pin & mạch sạc laptop',
      device: 'Dell Inspiron 15 3511',
      priority: 'Ưu tiên cao',
      partCategory: 'LAPTOP_BATTERY',
      partLabel: 'Nhóm linh kiện: Pin laptop (cần xác minh model)',
      note: 'Giá bán và tình trạng tồn kho được đối chiếu trực tiếp sau khi xác nhận đúng mã máy.',
      advice: 'Loại trừ đồng thời lỗi bộ sạc (CHARGER) và mạch nạp trên bo mạch chủ.',
    },
  },
  fan: {
    chipLabel: 'Quạt kêu to, quá nhiệt',
    draft: {
      deviceType: 'laptop',
      model: 'Dell XPS 15 9520',
      symptom: 'Quạt kêu rè liên tục, nhiệt độ CPU lên cao khi mở ứng dụng nặng hoặc chạy IDE.',
    },
    preview: {
      code: 'GỢI Ý · TẢN NHIỆT',
      title: 'Cần kiểm tra quạt tản nhiệt & keo tản nhiệt',
      device: 'Dell XPS 15 9520',
      priority: 'Ưu tiên cao',
      partCategory: 'FAN',
      partLabel: 'Nhóm linh kiện: Quạt tản nhiệt / Bảo dưỡng định kỳ',
      note: 'Có thể chỉ cần vệ sinh & thay keo tản nhiệt trước khi quyết định thay quạt.',
      advice: 'Kỹ thuật viên đo nhiệt độ thực tế trước và sau vệ sinh để xác nhận.',
    },
  },
  memory: {
    chipLabel: 'Máy chậm / lỗi RAM, SSD',
    draft: {
      deviceType: 'pc',
      model: 'PC Desktop ATX',
      symptom: 'Khởi động chậm, hay bị treo hoặc màn hình xanh BSOD khi mở nhiều tác vụ.',
    },
    preview: {
      code: 'GỢI Ý · RAM & Ổ CỨNG',
      title: 'Cần kiểm tra RAM (DIMM) & tình trạng ổ SSD',
      device: 'PC Desktop ATX',
      priority: 'Ưu tiên trung bình',
      partCategory: 'RAM',
      partLabel: 'Nhóm linh kiện: RAM Desktop / Ổ SSD NVMe',
      note: 'Kiểm tra chỉ số SMART ổ cứng và chạy MemTest trước khi thay mới.',
      advice: 'Hỗ trợ tư vấn nâng cấp trọn gói kèm kiểm tra tương thích khe cắm.',
    },
  },
}

export function DiagnosticQuickForm({
  activePreset,
  draft,
  onChange,
  onSelectPreset,
  onSubmitToAi,
  onOpenPcBuild,
}: {
  activePreset: QuickPresetKey
  draft: DiagnosticDraft
  onChange: (next: DiagnosticDraft) => void
  onSelectPreset: (key: QuickPresetKey) => void
  onSubmitToAi: () => void
  onOpenPcBuild: () => void
}) {
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    onSubmitToAi()
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col gap-4"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Loại thiết bị</span>
          <select
            value={draft.deviceType}
            onChange={e => onChange({ ...draft, deviceType: e.target.value as 'laptop' | 'pc' })}
            className="w-full h-10 rounded border border-outline-variant bg-surface-container-lowest px-3 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="laptop">Laptop &amp; MacBook</option>
            <option value="pc">Máy tính để bàn (PC)</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Hãng &amp; Model thiết bị</span>
          <input
            type="text"
            maxLength={190}
            value={draft.model}
            onChange={e => onChange({ ...draft, model: e.target.value })}
            placeholder="Ví dụ: Dell Inspiron 3511, ThinkPad T14..."
            className="w-full h-10 rounded border border-outline-variant bg-surface-container-lowest px-3 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="font-label text-sm font-semibold text-on-surface">Mô tả triệu chứng bằng văn bản</span>
        <textarea
          required minLength={2} maxLength={4000}
          rows={2}
          value={draft.symptom}
          onChange={e => onChange({ ...draft, symptom: e.target.value })}
          placeholder="Mô tả biểu hiện lỗi, thời điểm xảy ra, mã lỗi hoặc đèn báo..."
          className="w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </label>

      <div className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {(Object.keys(DIAGNOSTIC_PRESETS) as QuickPresetKey[]).map(key => {
            const active = activePreset === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectPreset(key)}
                className={
                  active
                    ? 'px-3 py-1.5 rounded-full bg-surface-container-low border border-primary text-primary font-label text-xs font-semibold transition-colors'
                    : 'px-3 py-1.5 rounded-full bg-surface border border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary font-label text-xs font-medium transition-colors'
                }
              >
                {DIAGNOSTIC_PRESETS[key].chipLabel}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-outline-variant/70">
          <Button type="button" variant="secondary" onClick={onOpenPcBuild}>
            <Cpu size={16} aria-hidden="true" />
            <span>Gợi ý Build PC</span>
          </Button>
          <Button type="submit" size="default">
            <Sparkles size={16} aria-hidden="true" />
            <span>Phân tích sự cố ngay</span>
          </Button>
        </div>
      </div>
    </form>
  )
}
