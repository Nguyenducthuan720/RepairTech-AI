import { useEffect, useRef } from 'react'

/** Keeps the current item of a sideways-scrolling tab row visible, however it was opened. */
export function useCurrentInView<T extends HTMLElement>(current: unknown) {
  const row = useRef<T>(null)
  useEffect(() => {
    const el = row.current
    const item = el?.querySelector<HTMLElement>('[aria-current=page], [aria-pressed=true]')
    if (el && item) el.scrollLeft += item.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - item.offsetWidth) / 2
  }, [current])
  return row
}
