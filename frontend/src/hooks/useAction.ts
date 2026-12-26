import { useRef, useState } from 'react'
import { ApiError } from '@/lib/shop-api'

/** Runs one request at a time and keeps its message for the page. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const running = useRef(false)

  async function run(work: () => Promise<unknown>, done = '') {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
      setNotice(done)
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Mất kết nối. Hãy kiểm tra mạng và thử lại.')
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, notice, run }
}
