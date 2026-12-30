import { CheckCircle2, CircleAlert, ShoppingBag, X } from 'lucide-react'

interface CartToastProps {
  message: string
  failed?: boolean
  onOpenCart: () => void
  onDismiss: () => void
}

export function CartToast({ message, failed, onOpenCart, onDismiss }: CartToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 right-5 max-sm:left-5 z-50 sm:max-w-sm rounded-xl bg-inverse-surface text-inverse-on-surface px-4 py-3.5 shadow-xl flex items-center gap-3 animate-toast-enter"
    >
      {failed ? <CircleAlert size={18} className="text-tag shrink-0" aria-hidden="true" />
        : <CheckCircle2 size={18} className="text-tag shrink-0" aria-hidden="true" />}
      <p className="text-sm font-medium flex-1 leading-snug">{message}</p>
      <button
        type="button"
        onClick={() => {
          onDismiss()
          onOpenCart()
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-tag text-on-tag text-xs font-semibold shrink-0 transition-colors"
      >
        <ShoppingBag size={13} aria-hidden="true" />
        <span>Giỏ hàng</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Đóng thông báo"
        className="text-inverse-on-surface/70 hover:text-inverse-on-surface p-0.5 transition-colors"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  )
}
