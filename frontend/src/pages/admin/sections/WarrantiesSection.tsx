import { ClaimDesk } from '@/components/warranty/ClaimDesk'
import { IssuedList } from '@/components/warranty/IssuedList'
import { SectionHeader } from '@/components/portal/Primitives'

/** Every shop's claims and certificates. The shop answers first; the administrator can step in (BR-090). */
export function WarrantiesSection({ refreshKey }: { refreshKey: number }) {
  return <div className="space-y-6">
    <SectionHeader title="Bảo hành" description="Kiểm tra, duyệt yêu cầu và tra phiếu của mọi cửa hàng. Khi bạn xử lý thay, cửa hàng và khách đều được báo."/>
    <ClaimDesk canApprove refreshKey={refreshKey}/>
    <IssuedList/>
  </div>
}
