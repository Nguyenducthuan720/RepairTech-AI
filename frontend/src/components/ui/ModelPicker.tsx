import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DeviceModel } from '@/types/domain'

const LIMIT = 30
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
// HP prints 15-fd0467TU on the machine. The catalog stores the series, 15-fd0xxx.
const hpSeries = (text: string) => text.replace(/(\d{2}[a-z]?-[a-z]{1,2}\d)\d{2,3}[a-z]{2}\b/gi, '$1xxx')

/** Searchable model selector. The catalog holds about two thousand models, too many for a native select. */
export function ModelPicker({ models, value, onChange, label, placeholder, className, disabled }: {
  models: DeviceModel[]
  value: string
  onChange: (id: string) => void
  label: string
  placeholder: string
  className?: string
  disabled?: boolean
}) {
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selected = models.find(m => m.id === value)
  const indexed = useMemo(() => models.map(m => ({ model: m, text: plain(`${m.brand} ${m.model}`) })), [models])
  const words = plain(hpSeries(query)).split(' ').filter(Boolean)
  const matches = open ? indexed.filter(m => words.every(w => m.text.includes(w))) : []
  const shown = matches.slice(0, LIMIT)

  function choose(id: string) {
    onChange(id)
    setQuery('')
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      if (shown.length) setActive(i => (i + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length)
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      if (shown[active]) choose(shown[active].model.id)
    }
  }

  return (
    <div className="relative min-w-0 w-full text-on-surface">
      <input ref={input} type="text" role="combobox" autoComplete="off" disabled={disabled}
        aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        placeholder={placeholder}
        value={open ? query : selected ? `${selected.brand} ${selected.model}` : ''}
        onFocus={() => { setOpen(true); setActive(0) }}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setQuery('') }}
        onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0) }}
        onKeyDown={onKeyDown}
        className={cn('w-full pr-9', className)}/>
      {value && !disabled && <button type="button" aria-label="Bỏ chọn model" onClick={() => { choose(''); input.current?.blur() }}
        className="absolute right-1 top-1/2 -translate-y-1/2 grid place-items-center size-8 text-on-surface-variant hover:text-primary">
        <X size={16}/>
      </button>}
      {open && <ul id={listId} role="listbox" aria-label={label}
        className="absolute z-30 mt-1 w-full min-w-60 max-h-72 overflow-y-auto rounded-lg border border-outline-variant bg-white shadow-lg text-sm">
        {shown.map(({ model }, i) => <li key={model.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
          onMouseDown={e => { e.preventDefault(); choose(model.id); input.current?.blur() }} onMouseEnter={() => setActive(i)}
          className={cn('px-3 py-2 cursor-pointer', i === active && 'bg-surface-container-low text-primary')}>
          {model.brand} {model.model}{model.type === 'pc' ? ' (PC)' : ''}
        </li>)}
        {!shown.length && <li className="px-3 py-3 text-on-surface-variant">Không có model này. Bạn có thể tự nhập tên máy.</li>}
        {matches.length > LIMIT && <li className="px-3 py-2 text-xs text-on-surface-variant border-t border-outline-variant">
          Còn {(matches.length - LIMIT).toLocaleString('vi-VN')} model. Gõ thêm mã máy để thu hẹp.</li>}
      </ul>}
    </div>
  )
}
