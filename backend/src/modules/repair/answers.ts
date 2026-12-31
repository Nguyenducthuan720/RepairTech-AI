import { Prisma } from '@prisma/client';
import { Line, linesOf, linesTotal, toLines } from '../../middleware/lines';
import { asMoney, Tx } from '../../middleware/transaction.helper';
import { withTrips } from './trips';

/** A price waits this long for the customer's answer. Silence never counts as a yes (BR-092). */
export const REMIND_AFTER_HOURS = 24;
export const CALL_AFTER_HOURS = 48;
export const ANSWER_DAYS = 7;
/** The customer still has this long after the shop was asked to call, even if this server was off for a while. */
const DAYS_AFTER_CALL = 5;

export interface Unanswered {
  id: string; status: string; provider_id: string; technician_user_id: string; customer_id: string;
  device: string; shop: string; bundle: boolean; on_site: boolean; next: 'remind' | 'call' | 'close';
}

/** Repairs waiting for the customer's answer, with when the current question was asked and what was already sent about it. */
const waiting = Prisma.sql`
  SELECT o.id, o.status, o.provider_id, o.technician_user_id, o.customer_id, o.request_id, a.asked_at, n.reminded_at, n.called_at
  FROM repair_orders o
  CROSS JOIN LATERAL (SELECT coalesce(max(l.created_at), o.created_at) AS asked_at FROM audit_logs l
    WHERE l.entity='repair_orders' AND l.after_values->>'id'=o.id::text AND l.after_values->>'status'=o.status
      AND l.before_values->>'status' IS DISTINCT FROM o.status) a
  CROSS JOIN LATERAL (SELECT max(m.created_at) FILTER (WHERE m.kind='approval_reminder') AS reminded_at,
      max(m.created_at) FILTER (WHERE m.kind='approval_call') AS called_at
    FROM notifications m WHERE m.resource_id=o.id AND m.kind IN ('approval_reminder','approval_call') AND m.created_at >= a.asked_at) n
  WHERE o.status IN ('awaiting_approval','awaiting_additional_approval')`;

/** The next thing to do about each unanswered price, when its time has come. */
export const dueAnswers = (tx: Tx, now: Date) => tx.$queryRaw<Unanswered[]>`
  SELECT * FROM (
    SELECT w.id, w.status, w.provider_id, w.technician_user_id, w.customer_id, r.device_description AS device, p.name AS shop, r.service_mode='on_site' AS on_site,
      EXISTS (SELECT FROM orders b WHERE b.repair_order_id=w.id) AS bundle,
      CASE WHEN w.reminded_at IS NULL THEN CASE WHEN w.asked_at + make_interval(hours => ${REMIND_AFTER_HOURS}::int) <= ${now} THEN 'remind' END
        WHEN w.called_at IS NULL THEN CASE WHEN greatest(w.asked_at + make_interval(hours => ${CALL_AFTER_HOURS}::int),
          w.reminded_at + make_interval(hours => ${CALL_AFTER_HOURS - REMIND_AFTER_HOURS}::int)) <= ${now} THEN 'call' END
        WHEN greatest(w.asked_at + make_interval(days => ${ANSWER_DAYS}::int),
          w.called_at + make_interval(days => ${DAYS_AFTER_CALL}::int)) <= ${now} THEN 'close' END AS next
    FROM (${waiting}) w JOIN repair_requests r ON r.id=w.request_id JOIN providers p ON p.id=w.provider_id) d
  WHERE d.next IS NOT NULL AND NOT (d.next='close' AND d.bundle AND d.status='awaiting_approval')
  LIMIT 200`;

/** Customers the shop phones about a price, and whether the shop has already been told that the answer is late (BR-093). */
export async function customersToCall(tx: Tx, orderIds: string[]) {
  const rows = orderIds.length ? await tx.$queryRaw<{ id: string; name: string; phone: string | null; late: boolean }[]>`
    SELECT o.id, u.full_name AS name, coalesce(r.contact_phone, nullif(u.phone,'')) AS phone, coalesce(w.called_at IS NOT NULL, false) AS late
    FROM repair_orders o JOIN users u ON u.id=o.customer_id JOIN repair_requests r ON r.id=o.request_id LEFT JOIN (${waiting}) w ON w.id=o.id
    WHERE o.id=ANY(${orderIds}::uuid[]) AND o.status IN ('inspecting','awaiting_approval','awaiting_additional_approval')` : [];
  return new Map(rows.map(({ id, ...customer }) => [id, customer]));
}

/** Quoted lines are kept at zero price as a record. Purchased parts and approved changes stay untouched. */
export const voidQuoted = (lines: Line[], note: string) => lines.map(l => l.purchased_item_id || l.change_id || !l.unit_price ? l
  : { ...l, unit_price: 0, description: l.description + note });

/** Ends a repair early. What the customer already approved stays payable. */
export async function closeVisit(tx: Tx, orderId: string, lines: Line[]) {
  const trip = await tx.repair_orders.findUniqueOrThrow({ where: { id: orderId }, select: { trip_fee: true, trip_free_from: true, return_home: true } });
  if (trip.trip_fee !== null) {
    // The shop fetched this device, so it still has to be handed back, and the trips are owed (BR-105).
    const items = toLines(withTrips(lines, trip));
    await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'awaiting_acceptance', items } });
    return { status: 'awaiting_acceptance', total: asMoney(linesTotal(items as Prisma.JsonValue)) ?? 0, paymentId: null };
  }
  const items = lines as unknown as Prisma.InputJsonValue;
  const total = linesTotal(items as Prisma.JsonValue);
  const status = total > 0n ? 'awaiting_settlement' : 'cancelled';
  await tx.repair_orders.update({
    where: { id: orderId }, data: { status, visit_status: total > 0n ? 'completed' : 'cancelled', items },
  });
  let paymentId: string | null = null;
  if (total > 0n) {
    const payment = await tx.payments.create({
      data: { repair_order_id: orderId, method: 'cash', amount: total, status: 'unpaid' },
    });
    paymentId = payment.id;
  }
  return { status, total: asMoney(total) ?? 0, paymentId };
}

/** The customer does not want the repair. Work approved in an earlier round stays payable, otherwise the inspection is free (BR-026). */
export function declineRepair(tx: Tx, order: { id: string; items: Prisma.JsonValue; official_quotation_id: string | null }) {
  const lines = linesOf(order.items);
  return closeVisit(tx, order.id, order.official_quotation_id ? lines : voidQuoted(lines, ' (khách không duyệt)'));
}
