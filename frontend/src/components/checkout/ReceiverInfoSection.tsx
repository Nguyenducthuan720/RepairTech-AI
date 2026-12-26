import { MapPin } from 'lucide-react'
import type { Address } from '@/lib/shop-api'

interface ReceiverInfoSectionProps {
  saved: Address[]
  onPick: (address: Address) => void
  recipient: string
  onRecipientChange: (value: string) => void
  phone: string
  onPhoneChange: (value: string) => void
  address: string
  onAddressChange: (value: string) => void
  needInvoice: boolean
  onNeedInvoiceChange: (value: boolean) => void
}

export function ReceiverInfoSection({
  saved, onPick, recipient, onRecipientChange, phone, onPhoneChange, address, onAddressChange, needInvoice, onNeedInvoiceChange,
}: ReceiverInfoSectionProps) {
  return (
    <section className="shop-sheet">
      <h2 className="shop-heading mb-5 flex items-center gap-3"><MapPin className="text-primary" size={25}/>Thông tin nhận hàng</h2>
      <div className="grid gap-5 sm:grid-cols-2">
        {saved.length > 1 && <label className="shop-label sm:col-span-2">Địa chỉ đã lưu
          <select className="shop-input" defaultValue={saved[0].id} onChange={e => onPick(saved.find(a => a.id === e.target.value)!)}>
            {saved.map(a => <option key={a.id} value={a.id}>{a.recipient}, {a.addressLine}, {a.city}</option>)}
          </select></label>}
        <label className="shop-label">Họ và tên
          <input className="shop-input" name="recipient" autoComplete="name" required minLength={2} maxLength={100}
            value={recipient} onChange={e => onRecipientChange(e.target.value)} placeholder="Tên người nhận"/>
        </label>
        <label className="shop-label">Số điện thoại
          <input className="shop-input" type="tel" name="phone" autoComplete="tel" required
            pattern="(0|\+84)[0-9]{9,10}" title="Nhập số điện thoại bắt đầu bằng 0 hoặc +84, theo sau là 9 đến 10 chữ số"
            value={phone} onChange={e => onPhoneChange(e.target.value)} placeholder="0901 234 567"
            onBlur={() => onPhoneChange(phone.replace(/[\s.-]/g,''))}/>
        </label>
        <label className="shop-label sm:col-span-2">Địa chỉ giao hàng
          <textarea className="shop-input resize-y" rows={2} name="address" autoComplete="street-address" required minLength={8}
            maxLength={needInvoice ? 270 : 300} value={address} onChange={e => onAddressChange(e.target.value)}
            placeholder="Số nhà, tên đường, phường hoặc xã, tỉnh hoặc thành phố"/>
        </label>
        <label className="flex items-center gap-3 cursor-pointer sm:col-span-2">
          <input type="checkbox" className="size-5 accent-primary" checked={needInvoice} onChange={e => onNeedInvoiceChange(e.target.checked)}/>
          Yêu cầu xuất hóa đơn điện tử
        </label>
      </div>
    </section>
  )
}
