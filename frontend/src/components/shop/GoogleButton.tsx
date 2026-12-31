import { useEffect, useRef, useState } from 'react'
import { call } from '@/lib/shop-api'

type GoogleId = {
  initialize: (options: { client_id: string; callback: (answer: { credential: string }) => void }) => void
  renderButton: (parent: HTMLElement, options: Record<string, string | number>) => void
}
declare global { interface Window { google?: { accounts: { id: GoogleId } } } }

let script: Promise<void> | undefined
const loadScript = () => script ??= new Promise<void>((done, fail) => {
  const tag = document.createElement('script')
  tag.src = 'https://accounts.google.com/gsi/client?hl=vi'
  tag.async = true
  tag.onload = () => done()
  tag.onerror = () => { script = undefined; tag.remove(); fail(new Error('google')) }
  document.head.append(tag)
})

/** Google's own button. It stays hidden when sign-in with Google is not set up or cannot be reached. */
export function GoogleButton({ onCredential }: { onCredential: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const handler = useRef(onCredential)
  handler.current = onCredential
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let left = false
    void (async () => {
      const { googleClientId } = await call<{ googleClientId: string | null }>('auth/options')
      // Google accepts plain http only on localhost itself, not on names under it.
      if (!googleClientId || left || location.hostname.endsWith('.localhost')) return
      await loadScript()
      if (left || !box.current || !window.google) return
      const { id } = window.google.accounts
      id.initialize({ client_id: googleClientId, callback: answer => handler.current(answer.credential) })
      id.renderButton(box.current, { theme: 'outline', size: 'large', text: 'continue_with', locale: 'vi', width: Math.min(400, box.current.parentElement!.clientWidth) })
      setShown(true)
    })().catch(() => {})
    return () => { left = true }
  }, [])

  return (
    <div className={shown ? 'mb-5 grid gap-4' : ''}>
      <div ref={box} className="flex justify-center" />
      {shown && <p className="flex items-center gap-3 text-sm text-on-surface-variant before:h-px before:flex-1 before:bg-outline-variant after:h-px after:flex-1 after:bg-outline-variant">hoặc dùng email và mật khẩu</p>}
    </div>
  )
}
