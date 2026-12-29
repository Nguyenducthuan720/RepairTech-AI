import type { WarrantyClaim } from '@/lib/shop-api'
import { claimLabels } from '@/lib/warranty'
import { StatusBadge } from '@/components/portal/Primitives'

const TONE: Record<string, string> = { ready: 'verified' }

export const ClaimBadge = ({ claim }: { claim: WarrantyClaim }) => <>
  <StatusBadge status={TONE[claim.status] ?? claim.status} label={claim.status === 'ready' ? 'Chờ khách nhận' : claimLabels[claim.status]}/>
  {claim.late && <StatusBadge status="rejected" label={claim.status === 'pending' ? 'Chờ quá 2 ngày' : 'Quá ngày hẹn'}/>}
</>
