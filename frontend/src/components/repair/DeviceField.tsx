import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import type { DeviceModel } from '@/types/domain'

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** One field for the device: any name is fine, and a known model can be picked from the suggestions. */
export function DeviceField({ models, value, onChange }: {
  models: DeviceModel[]; value: string; onChange: (text: string, modelId: string) => void
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const indexed = useMemo(() => models.map(m => ({ id: m.id, name: `${m.brand} ${m.model}`, text: plain(`${m.brand} ${m.model}`) })), [models])
  const words = plain(value).split(' ').filter(Boolean)
  const shown = open && plain(value).length >= 2 ? indexed.filter(m => words.every(w => m.text.includes(w))).slice(0, 6) : []
  const choose = (m: { id: string; name: string }) => { onChange(m.name, m.id); setOpen(false); setActive(-1) }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') setOpen(false)
    else if (shown.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setActive(i => (i + (e.key === 'ArrowDown' ? 1 : shown.length + (i < 0 ? 1 : 0) - 1)) % shown.length)
    } else if (e.key === 'Enter' && shown[active]) {
      e.preventDefault()
      choose(shown[active])
    }
  }

  return <div className="relative">
    <label className="shop-label">Tên máy
      <input className="shop-input" required minLength={2} maxLength={200} value={value} autoComplete="off" placeholder="Dell Inspiron 15 3511"
        role="combobox" aria-expanded={shown.length > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
        onChange={e => { onChange(e.target.value, ''); setOpen(true); setActive(-1) }}/>
      <span className="text-sm font-normal text-on-surface-variant">Không rõ tên thì ghi "Laptop Dell" hoặc "PC để bàn".</span></label>
    {shown.length > 0 && <ul id={listId} role="listbox" aria-label="Gợi ý tên máy"
      className="absolute z-30 top-[5.25rem] w-full overflow-hidden rounded-xl border border-outline-variant bg-white shadow-lg">
      {shown.map((m, i) => <li key={m.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
        onMouseDown={e => { e.preventDefault(); choose(m) }}
        className={cn('min-h-11 cursor-pointer px-4 py-2.5 hover:bg-surface-container-low', i === active && 'bg-surface-container-low text-primary')}>{m.name}</li>)}
    </ul>}
  </div>
}
