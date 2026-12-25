import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';
import { vietnamSlot } from './slots';

type User = { id: string; email: string; auth: { Authorization: string } };
type Shop = { id: string; owner: User; techUser: User; technicianId: string };
type Item = { kind: 'part' | 'labor' | 'fee'; description: string; unitPrice: number; quantity: number };

describe('Repair billing, privacy and booking rules', () => {
  let app: INestApplication;
  let db: PrismaService;
  let admin: User;
  let customer: User;
  let shopA: Shop;
  let shopB: Shop;
  let nextDay = 2;
  const vnpSecret = 'test-vnpay-hash-secret-32chars-00';
  const ipn = (paymentId: string, amount: number) => {
    const params: Record<string, string> = {
      vnp_Amount: String(amount * 100), vnp_PayDate: '20261225100000', vnp_ResponseCode: '00',
      vnp_TmnCode: 'TESTTMN', vnp_TransactionNo: 'TX-' + randomUUID().slice(0, 8), vnp_TxnRef: paymentId,
    };
    const qs = Object.keys(params).sort().map(k => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const hash = createHmac('sha512', vnpSecret).update(qs, 'utf8').digest('hex');
    return api().get(`/api/v1/payments/vnpay/ipn?${qs}&vnp_SecureHash=${hash}`).expect(200);
  };
  const api = () => request(app.getHttpServer());
  const labor: Item = { kind: 'labor', description: 'Công sửa', unitPrice: 150000, quantity: 1 };
  const fee: Item = { kind: 'fee', description: 'Phí kiểm tra', unitPrice: 50000, quantity: 1 };
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
  const slot = () => {
    const { startAt, endAt } = vietnamSlot(nextDay++);
    return { startAt: startAt.toISOString(), endAt: endAt.toISOString() };
  };

  async function user(fullName: string, role?: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    if (role) {
      const { id } = await db.roles.findUniqueOrThrow({ where: { code: role } });
      await db.user_roles.create({ data: { user_id: body.id, role_id: id } });
    }
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }

  async function shop(name: string): Promise<Shop> {
    const owner = await user(name);
    const techUser = await user(name + ' KTV');
    const { id } = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: `${name} ${randomUUID().slice(0, 6)}`, city: 'Ha Noi', addressLine: '10 Cau Giay',
      isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body;
    await api().post(`/api/v1/admin/providers/${id}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/providers/${id}/members`).set(owner.auth)
      .send({ email: techUser.email, memberRole: 'staff' }).expect(201);
    const tech = (await api().post(`/api/v1/providers/${id}/technicians`).set(owner.auth)
      .send({ userId: techUser.id, skills: ['SSD'] }).expect(201)).body;
    return { id, owner, techUser, technicianId: tech.id };
  }

  const newRequest = async (...shops: Shop[]) => (await api().post('/api/v1/repair-requests').set(customer.auth).send({
    deviceDescription: 'Dell XPS 13', symptoms: 'Không lên nguồn', city: 'Ha Noi', providerIds: shops.map(s => s.id),
  }).expect(201)).body.id as string;

  const quote = async (from: Shop, requestId: string, items: Item[]) =>
    (await api().post(`/api/v1/repair-requests/${requestId}/quotations`).set(from.owner.auth).send({
      providerId: from.id, terms: 'Kiểm tra trực tiếp', warrantyTerms: '3 tháng', durationMinutes: 60,
      expiresAt: tomorrow(), items,
    }).expect(201)).body.id as string;

  const accept = (id: string, status = 200) =>
    api().post(`/api/v1/quotations/${id}/accept`).set(customer.auth).expect(status);
  const book = (quotationId: string, time: { startAt: string; endAt: string }) =>
    api().post('/api/v1/appointments').set(customer.auth).send({ quotationId, technicianId: shopA.technicianId, ...time });
  const decide = (orderId: string, body: object) =>
    api().post(`/api/v1/repair-orders/${orderId}/approve-official`).set(customer.auth).send(body);
  const detail = async (orderId: string) =>
    (await api().get(`/api/v1/repair-orders/${orderId}`).set(customer.auth).expect(200)).body;
  const inspect = (orderId: string, items?: Item[]) =>
    api().post(`/api/v1/repair-orders/${orderId}/inspect`).set(shopA.techUser.auth).send({
      inspectionResult: 'Hỏng nguồn',
      ...(items ? { officialQuote: {
        terms: 'Báo giá chính thức', warrantyTerms: '3 tháng', durationMinutes: 60, expiresAt: tomorrow(), items,
      } } : {}),
    }).expect(200);

  async function booked(items: Item[]) {
    const quotationId = await quote(shopA, await newRequest(shopA), items);
    await accept(quotationId);
    const { body } = await book(quotationId, slot()).expect(201);
    return { quotationId, orderId: body.repairOrderId as string, appointmentId: body.appointmentId as string };
  }

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    process.env.VNPAY_TMN_CODE = 'TESTTMN';
    process.env.VNPAY_HASH_SECRET = vnpSecret;
    process.env.VNPAY_RETURN_URL = 'http://127.0.0.1:5173/payment-result';
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    admin = await user('Admin Billing', 'admin');
    customer = await user('Customer Billing');
    shopA = await shop('Shop A');
    shopB = await shop('Shop B');
  }, 40000);

  afterAll(async () => { await app?.close(); });

  it('shows every quote to the customer but hides competitors from each shop (BR-022)', async () => {
    const requestId = await newRequest(shopA, shopB);
    const a = await quote(shopA, requestId, [labor]);
    const b = await quote(shopB, requestId, [labor]);
    const ids = async (viewer: User) =>
      (await api().get(`/api/v1/repair-requests/${requestId}/quotations`).set(viewer.auth).expect(200)).body
        .map((q: { id: string }) => q.id).sort();
    expect(await ids(customer)).toEqual([a, b].sort());
    expect(await ids(shopA.owner)).toEqual([a]);
    expect(await ids(shopB.owner)).toEqual([b]);

    const list = (await api().get('/api/v1/repair-requests').set(shopB.owner.auth).expect(200)).body;
    const row = list.find((r: { id: string }) => r.id === requestId);
    expect(row.recipients.map((r: { providerId: string }) => r.providerId)).toEqual([shopB.id]);
    expect(row.quotations.map((q: { id: string }) => q.id)).toEqual([b]);
  }, 20000);

  it('rejects slots outside the quote, the working day or the future', async () => {
    const quotationId = await quote(shopA, await newRequest(shopA), [labor]);
    await accept(quotationId);
    await book(quotationId, { startAt: '2020-01-01T02:00:00Z', endAt: '2035-01-01T02:00:00Z' }).expect(400);
    const { startAt } = vietnamSlot(60);
    await book(quotationId, {
      startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 86_400_000).toISOString(),
    }).expect(400);
    const night = vietnamSlot(60, 60, 22);
    await book(quotationId, { startAt: night.startAt.toISOString(), endAt: night.endAt.toISOString() }).expect(400);
    await book(quotationId, slot()).expect(201);
  }, 20000);

  it('keeps a cancelled request closed to quoting, accepting and booking', async () => {
    const requestId = await newRequest(shopA, shopB);
    const accepted = await quote(shopA, requestId, [labor]);
    const pending = await quote(shopB, requestId, [labor]);
    await accept(accepted);
    await api().post(`/api/v1/repair-requests/${requestId}/cancel`).set(customer.auth).expect(200);
    await book(accepted, slot()).expect(409);
    await accept(pending, 409);
    await api().post(`/api/v1/repair-requests/${requestId}/quotations`).set(shopB.owner.auth).send({
      providerId: shopB.id, terms: 'Muộn', warrantyTerms: '3 tháng', durationMinutes: 60, expiresAt: tomorrow(), items: [labor],
    }).expect(409);
    expect(await db.repair_requests.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'cancelled' });
  }, 20000);

  it('charges only the published fee when the customer declines after inspection (BR-026)', async () => {
    const visit = await booked([labor, fee]);
    await inspect(visit.orderId, [{ ...labor, unitPrice: 900000 }]);
    const { body } = await decide(visit.orderId, { approved: false }).expect(200);
    expect(body).toMatchObject({ status: 'awaiting_settlement', total: 50000 });
    expect(await db.appointments.findUniqueOrThrow({ where: { id: visit.appointmentId } })).toMatchObject({ status: 'completed' });

    await api().post(`/api/v1/payments/${body.paymentId}/confirm-cash`).set(shopA.owner.auth).send({}).expect(200);
    expect(await detail(visit.orderId)).toMatchObject({ status: 'completed', total: 50000 });
    // Nothing was repaired, so nothing is under warranty.
    expect(await db.warranties.count({ where: { repair_order_id: visit.orderId } })).toBe(0);
  }, 20000);

  it('cancels and frees the technician when a declined quote had no fee (BR-026)', async () => {
    const visit = await booked([labor]);
    await inspect(visit.orderId);
    expect((await decide(visit.orderId, { approved: false }).expect(200)).body)
      .toMatchObject({ status: 'cancelled', total: 0, paymentId: null });
    const old = await db.appointments.findUniqueOrThrow({ where: { id: visit.appointmentId } });
    expect(old.status).toBe('cancelled');
    const next = await quote(shopA, await newRequest(shopA), [labor]);
    await accept(next);
    await book(next, { startAt: old.start_at.toISOString(), endAt: old.end_at.toISOString() }).expect(201);
  }, 20000);

  it('settles approved work and frees the technician when a change request stops the repair', async () => {
    const visit = await booked([labor]);
    await inspect(visit.orderId);
    await decide(visit.orderId, { approved: true }).expect(200);
    const change = (await api().post(`/api/v1/repair-orders/${visit.orderId}/change-requests`).set(shopA.techUser.auth)
      .send({ reason: 'Hỏng thêm mainboard', items: [{ description: 'Mainboard', unitPrice: 2000000, quantity: 1 }] })
      .expect(201)).body;
    const { body } = await api().post(`/api/v1/change-requests/${change.id}/approve`).set(customer.auth)
      .send({ approved: false, stopRepair: true }).expect(200);
    expect(body).toMatchObject({ repairOrderStatus: 'awaiting_settlement', total: 150000 });
    expect(body.paymentId).toBeTruthy();
    expect(await db.appointments.findUniqueOrThrow({ where: { id: visit.appointmentId } })).toMatchObject({ status: 'completed' });
  }, 20000);

  it('bills the agreed amount once under concurrent approval and repeated inspection', async () => {
    const visit = await booked([labor]);
    await inspect(visit.orderId);
    const statuses = (await Promise.all(Array.from({ length: 5 }, () => decide(visit.orderId, { approved: true }))))
      .map(r => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    expect((await detail(visit.orderId)).total).toBe(150000);

    // A maintenance report during repair asks for approval again without a new quote.
    await api().post(`/api/v1/repair-orders/${visit.orderId}/inspection-report`).set(shopA.techUser.auth).send({
      reportType: 'MAINTENANCE', overallVerdict: 'RECOMMENDED', summary: 'Đã vệ sinh máy',
      checks: [{ subsystem: 'screen', status: 'PASS', finding: 'Hiển thị tốt' }],
    }).expect(200);
    await decide(visit.orderId, { approved: true, quotationId: randomUUID() }).expect(409);
    await decide(visit.orderId, { approved: true }).expect(200);
    expect((await detail(visit.orderId)).total).toBe(150000);
  }, 20000);

  describe('installation bundle', () => {
    let payload: Record<string, unknown>;

    beforeAll(async () => {
      const code = async (path: string, value: string) =>
        (await api().get(path).expect(200)).body.find((c: { code: string }) => c.code === value).id;
      const categoryId = await code('/api/v1/categories', 'SSD');
      const deviceTypeId = await code('/api/v1/device-types', 'laptop');
      const post = async (path: string, by: User, body: object, status = 201) =>
        (await api().post('/api/v1/' + path).set(by.auth).send(body).expect(status)).body;
      const brand = await post('admin/brands', admin, { name: 'Billing-' + randomUUID().slice(0, 8) });
      const model = await post('admin/device-models', admin, {
        deviceTypeId, brandId: brand.id, model: 'B' + randomUUID().slice(0, 6), sourceRef: 'OEM-SPEC',
      });
      const product = await post('products', shopA.owner, {
        providerId: shopA.id, categoryId, brandId: brand.id, sku: 'SSD-BILL-' + randomUUID().slice(0, 6),
        name: 'SSD NVMe 512GB', price: 1100000, warrantyMonths: 12, status: 'pending',
      });
      await post(`admin/products/${product.id}/approve`, admin, {}, 200);
      await api().patch(`/api/v1/products/${product.id}/inventory`).set(shopA.owner.auth).send({ onHand: 5 }).expect(200);
      await post('admin/compatibility', admin, {
        productId: product.id, deviceModelId: model.id, status: 'verified', sourceRef: 'OEM-SPEC',
      });
      await post(`providers/${shopA.id}/service-prices`, shopA.owner, {
        categoryId, serviceName: 'Lắp SSD NVMe', laborMin: 120000, laborMax: 150000, inspectionFee: 15000, sourceRef: 'SHOP-PRICE',
      });
      payload = {
        productId: product.id, deviceModelId: model.id, quantity: 1, seenPrice: 1100000, laborFee: 120000, inspectionFee: 15000,
        technicianId: shopA.technicianId, recipient: 'Bundle Buyer', phone: '0909888777',
        address: '88 Tran Hung Dao', city: 'Ha Noi',
      };
    }, 30000);

    async function inspected(items?: Item[]) {
      const { body } = await api().post('/api/v1/bundles/purchase-and-install').set(customer.auth)
        .set('Idempotency-Key', randomUUID()).send({ ...payload, ...slot() }).expect(201);
      await api().post(`/api/v1/seller/orders/${body.orderId}/status`).set(shopA.owner.auth).send({ status: 'confirmed' }).expect(200);
      expect((await detail(body.repairOrderId)).total).toBe(135000);
      await inspect(body.repairOrderId, items);
      return body.repairOrderId as string;
    }

    it('does not add labor and fee twice when approved without a new quote', async () => {
      const orderId = await inspected();
      await decide(orderId, { approved: true }).expect(200);
      expect((await detail(orderId)).total).toBe(135000);
    }, 20000);

    it('replaces the booked price with the official quote', async () => {
      const orderId = await inspected([{ ...labor, unitPrice: 200000 }]);
      await decide(orderId, { approved: true }).expect(200);
      expect((await detail(orderId)).total).toBe(200000);
    }, 20000);

    it('keeps only the inspection fee when declined', async () => {
      const orderId = await inspected();
      expect((await decide(orderId, { approved: false }).expect(200)).body)
        .toMatchObject({ status: 'awaiting_settlement', total: 15000 });
    }, 20000);

    const confirm = (key: string, body: object) =>
      api().post('/api/v1/ai/workflows/confirm-bundle').set(customer.auth).set('Idempotency-Key', key).send(body);
    const sellerStatus = (orderId: string, status: string) =>
      api().post(`/api/v1/seller/orders/${orderId}/status`).set(shopA.owner.auth).send({ status });
    const stock = async () => (await db.inventories.findUniqueOrThrow({
      where: { product_id: payload.productId as string } }));

    it('accepts a VNPay payment for a bundle, replays it, and can cancel only after a full refund', async () => {
      const before = await stock();
      const key = randomUUID();
      const body = { ...payload, ...slot(), paymentMethod: 'vnpay_sandbox' };
      const first = (await confirm(key, body).expect(201)).body;
      expect(first.paymentUrl).toContain('sandbox.vnpayment.vn');
      const replay = (await confirm(key, body).expect(201)).body;
      expect(replay).toMatchObject({ replay: true, repairOrderId: first.repairOrderId, orderId: first.orderId, partTotal: 1100000 });
      expect(replay.paymentUrl).toContain('sandbox.vnpayment.vn');
      await confirm(key, { ...body, paymentMethod: 'cod' }).expect(409);

      // The gateway link must belong to a payment the callback accepts.
      const paymentId = new URL(first.paymentUrl).searchParams.get('vnp_TxnRef')!;
      expect((await ipn(paymentId, 1100000)).body.RspCode).toBe('00');
      expect(await db.payments.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({ method: 'vnpay_sandbox', status: 'paid' });
      expect(await db.orders.findUniqueOrThrow({ where: { id: first.orderId } })).toMatchObject({ status: 'confirmed' });

      await sellerStatus(first.orderId, 'cancelled').expect(409);
      const refund = async (amount: number) => {
        const { id } = (await api().post(`/api/v1/payments/${paymentId}/refunds`).set(shopA.owner.auth)
          .send({ amount, reason: 'Khách đổi ý', reference: 'REF-' + randomUUID().slice(0, 8) }).expect(201)).body;
        await api().post(`/api/v1/payments/refunds/${id}/resolve`).set(admin.auth).send({ status: 'succeeded' }).expect(200);
      };
      await refund(100000);
      await sellerStatus(first.orderId, 'cancelled').expect(409);
      await refund(1000000);
      await sellerStatus(first.orderId, 'cancelled').expect(200);
      expect(await stock()).toMatchObject({ on_hand: before.on_hand, reserved: before.reserved });
      expect((await detail(first.repairOrderId)).status).toBe('cancelled');
      expect(await db.payments.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({ status: 'refunded' });
    }, 30000);

    it('writes one chat note per bundle and keeps COD as the default', async () => {
      const { id: conversationId } = (await api().post('/api/v1/ai/conversations').set(customer.auth)
        .send({ deviceDescription: 'Laptop' }).expect(201)).body;
      const key = randomUUID();
      const body = { ...payload, ...slot(), conversationId };
      const first = (await confirm(key, body).expect(201)).body;
      expect(first.paymentUrl).toBeNull();
      await confirm(key, body).expect(201);
      expect(await db.ai_messages.count({ where: { conversation_id: conversationId } })).toBe(1);
      expect(await db.payments.findFirstOrThrow({ where: { checkout_group_id: first.checkoutId } })).toMatchObject({ method: 'cod' });
    }, 20000);

    it('rejects a slot in the past', async () => {
      await api().post('/api/v1/bundles/purchase-and-install').set(customer.auth).set('Idempotency-Key', randomUUID())
        .send({ ...payload, startAt: '2020-01-01T02:00:00Z', endAt: '2020-01-01T03:00:00Z' }).expect(400);
    });
  });
});
