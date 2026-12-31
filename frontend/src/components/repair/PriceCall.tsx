import { repairApi, type CallAnswer } from '@/lib/shop-api'
import { QuoteForm } from '@/components/repair/QuoteForm'

const DONE: Record<CallAnswer, string> = {
  agreed: 'Đã gửi giá và giờ trả máy cho khách. Bắt đầu sửa được.',
  declined: 'Đã ghi khách không sửa, không thu phí kiểm tra. Hãy trả máy cho khách.',
  unreached: 'Đã gửi giá. Khách trả lời trên web, hoặc bạn gọi lại sau.',
}

/** After the inspection the shop phones the customer and writes down what was said (BR-093). */
export function PriceCall({ orderId, customer, priced, onSite, returnHome, busy, act, onClose }: {
  orderId: string; customer: { name: string; phone: string | null } | null; priced: boolean; onSite: boolean; busy: boolean
  /** Set only when the shop fetched this device: whether it also brings it back. */
  returnHome?: boolean
  act: (work: () => Promise<unknown>, done: string) => Promise<boolean>; onClose: () => void
}) {
  return <QuoteForm mode="inspection" mustPrice={!priced} customer={customer} onSite={onSite} returnHome={returnHome} busy={busy} onCancel={onClose}
    onSubmit={({ note, quote, answer, pickupAt, calledAt, returnHome: home }) => void (answer && act(
      () => repairApi.priceCall(orderId, { inspectionResult: note, officialQuote: quote, answer, pickupAt, calledAt, returnHome: home }), DONE[answer],
    ).then(ok => { if (ok) onClose() }))}/>
}
