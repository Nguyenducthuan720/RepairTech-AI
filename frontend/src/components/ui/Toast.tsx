import { CheckCircle2, ShoppingBag, X } from 'lucide-react'

interface CartToastProps {
  message: string
  onOpenCart: () => void
  onDismiss: () => void
}

export function CartToast({ message, onOpenCart, onDismiss }: CartToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl bg-inverse-surface text-inverse-on-surface px-4 py-3.5 shadow-xl flex items-center gap-3 animate-toast-enter"
    >
      <CheckCircle2 size={18} className="text-secondary-container shrink-0" aria-hidden="true" />
      <p className="text-sm font-medium flex-1 leading-snug">{message}</p>
      <button
        type="button"
        onClick={() => {
          onDismiss()
          onOpenCart()
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary text-on-primary hover:bg-primary-container text-xs font-semibold shrink-0 transition-colors"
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
