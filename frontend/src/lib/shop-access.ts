import type { Profile } from '@/lib/shop-api'
import type { ManagedStore } from '@/types/domain'

export const isTechnician = (profile: Profile) => Boolean(profile.roles?.includes('technician'))
/** Who has a working area; everyone else is only a customer. */
export const worksAtShop = (profile: Profile) => isTechnician(profile) || Boolean(profile.stores?.length)
/** Prices, quotes, money and people belong to the owner and managers (BR-073). */
export const canManage = (store: ManagedStore) => store.memberRole !== 'staff'
