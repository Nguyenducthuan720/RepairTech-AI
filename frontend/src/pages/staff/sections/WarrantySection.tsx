import { ClaimDesk } from '@/components/warranty/ClaimDesk'
import { IssuedList } from '@/components/warranty/IssuedList'

export function WarrantySection({ providerId, manager, onChanged }: { providerId: string; manager: boolean; onChanged: () => void }) {
  return <div className="grid gap-5">
    <ClaimDesk providerId={providerId} canApprove={manager} onChanged={onChanged}/>
    <IssuedList providerId={providerId}/>
  </div>
}
