import { repairApi } from '@/lib/shop-api'
import type { BookingSlot, RepairShop } from '@/types/domain'

/** Length of the free inspection, which is what a customer books when bringing a device in (BR-086). */
export const INSPECTION_MINUTES = 30

const zone = { timeZone: 'Asia/Ho_Chi_Minh' } as const
const HOUR = new Intl.DateTimeFormat('vi-VN', { ...zone, timeStyle: 'short' })
const DAY = new Intl.DateTimeFormat('vi-VN', { ...zone, weekday: 'long', day: '2-digit', month: '2-digit' })
export const hourOf = (iso: string) => HOUR.format(new Date(iso))
/** The shop fetches a device within two hours of the start of the window (BR-103). */
export const windowOf = (from: string) => `${hourOf(from)}–${hourOf(new Date(new Date(from).getTime() + 2 * 3_600_000).toISOString())}`
export const dayOf = (iso: string) => { const text = DAY.format(new Date(iso)); return text[0].toUpperCase() + text.slice(1) }
export const vietnamDay = (daysAhead: number) => new Date(Date.now() + 7 * 3_600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10)

/** Several technicians may be free at the same hour. The customer picks the hour, the shop's system picks the person. */
export const hoursOf = (slots: BookingSlot[]) => [...new Set(slots.map(s => s.startAt))].sort()

const cityKey = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
  .replace(/thanh pho|tp\.?|tinh/g, '').replace(/\bhcm\b|sai gon/g, 'ho chi minh').replace(/[^a-z]/g, '')
export const shopIn = (shops: RepairShop[], city: string) => shops.find(s => cityKey(city) && cityKey(s.city) === cityKey(city))

/** A few hours over the next open days, enough to choose from in the chat. */
export async function nextHours(providerId: string, pickup = false) {
  if (pickup) {
    const days = await Promise.all([0, 1, 2].map(d => repairApi.collectWindows(providerId, vietnamDay(d)).then(r => r.windows.map(w => w.from)).catch(() => [])))
    return days.flat().slice(0, 6)
  }
  const days = await Promise.all([1, 2, 3].map(d => repairApi.slots(providerId, vietnamDay(d), INSPECTION_MINUTES).then(r => hoursOf(r.slots)).catch(() => [])))
  return days.filter(d => d.length).slice(0, 2).flatMap(hours => [...new Set([0, 0.5, 0.85].map(p => hours[Math.floor(p * hours.length)]))])
}
