import { randomUUID } from 'node:crypto';
import { toLines } from '../src/middleware/lines';
import { withActor } from '../src/middleware/transaction.helper';
import type { PrismaService } from '../src/prisma/prisma.module';

type Item = { kind: string; description: string; unitPrice: number; quantity: number; productId?: string };

/**
 * An older request without an hour, with the quote the customer had accepted. The site no longer creates these (BR-094),
 * but it still has to book, cancel and repair the ones on record.
 */
export function oldRequest(db: PrismaService, customerId: string, shopIds: string[], items?: Item[], request: object = {}) {
  return withActor(db, customerId, async tx => {
    const { id: requestId } = await tx.repair_requests.create({ data: {
      id: randomUUID(), customer_id: customerId, device_description: 'Dell XPS 13', symptoms: 'Không lên nguồn', city: 'Ha Noi',
      status: items ? 'quoted' : 'requested', recipient_ids: shopIds, ...request,
    } });
    if (!items) return { requestId, quotationId: '' };
    const { id: quotationId } = await tx.quotations.create({ data: {
      request_id: requestId, provider_id: shopIds[0], version: 1, kind: 'preliminary', status: 'accepted',
      items: toLines(items.map(i => ({ kind: i.kind, description: i.description, product_id: i.productId ?? null, unit_price: i.unitPrice, quantity: i.quantity }))),
      terms: 'Kiểm tra trực tiếp', warranty_terms: '3 tháng', duration_minutes: 60, expires_at: new Date(Date.now() + 86_400_000),
    } });
    return { requestId, quotationId };
  });
}
