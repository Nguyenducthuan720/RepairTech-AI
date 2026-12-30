import { ChevronRight } from 'lucide-react'

export function Breadcrumbs({ items }: { items: { label: string; onClick?: () => void }[] }) {
  return (
    <nav aria-label="Vị trí trang">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm text-on-surface-variant">
        {items.map((item, i) => <li key={item.label} className="flex min-w-0 items-center gap-1">
          {i > 0 && <ChevronRight size={14} className="shrink-0" aria-hidden="true" />}
          {item.onClick ? <button type="button" onClick={item.onClick} className="min-h-10 px-0.5 hover:text-primary hover:underline">{item.label}</button>
            : <span aria-current="page" className="line-clamp-1 font-medium text-on-surface">{item.label}</span>}
        </li>)}
      </ol>
    </nav>
  )
}
