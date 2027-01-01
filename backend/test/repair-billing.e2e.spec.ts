import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';
import { oldRequest } from './quotes';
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
      await db.users.update({ where: { id: body.id }, data: { roles: ['customer', role] } });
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
    const { quotationId } = await oldRequest(db, customer.id, [shopA.id], items);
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

  it('shows each shop only its own part of an old request (BR-022)', async () => {
    const { requestId, quotationId } = await oldRequest(db, customer.id, [shopA.id, shopB.id], [labor]);
    const seen = async (viewer: User) => (await api().get(`/api/v1/repair-requests/${requestId}`).set(viewer.auth).expect(200)).body;
    const ids = (r: { quotations: { id: string }[] }) => r.quotations.map(q => q.id);
    expect(ids(await seen(customer))).toEqual([quotationId]);
    expect(ids(await seen(shopA.owner))).toEqual([quotationId]);
    const rival = await seen(shopB.owner);
    expect(ids(rival)).toEqual([]);
    expect(rival.recipients.map((r: { providerId: string }) => r.providerId)).toEqual([shopB.id]);
  }, 20000);

  it('has no way to ask for, send, choose or compare a price before the visit (BR-094)', async () => {
    const { requestId, quotationId } = await oldRequest(db, customer.id, [shopA.id], [labor]);
    await api().post('/api/v1/repair-requests').set(customer.auth).send({}).expect(404);
    await api().post(`/api/v1/repair-requests/${requestId}/quotations`).set(shopA.owner.auth).send({}).expect(404);
    for (const answer of ['accept', 'reject']) await api().post(`/api/v1/quotations/${quotationId}/${answer}`).set(customer.auth).expect(404);
    await api().post(`/api/v1/ai/repair-requests/${requestId}/compare-quotations`).set(customer.auth).expect(404);
  }, 20000);

  it('rejects slots outside the quote, the working day or the future', async () => {
    const { quotationId } = await oldRequest(db, customer.id, [shopA.id], [labor]);
    await book(quotationId, { startAt: '2020-01-01T02:00:00Z', endAt: '2035-01-01T02:00:00Z' }).expect(400);
    const { startAt } = vietnamSlot(60);
    await book(quotationId, {
      startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 86_400_000).toISOString(),
    }).expect(400);
    const night = vietnamSlot(60, 60, 22);
    await book(quotationId, { startAt: night.startAt.toISOString(), endAt: night.endAt.toISOString() }).expect(400);
    await book(quotationId, slot()).expect(201);
  }, 20000);

  it('keeps a cancelled request closed to booking', async () => {
    const { requestId, quotationId } = await oldRequest(db, customer.id, [shopA.id], [labor]);
    await api().post(`/api/v1/repair-requests/${requestId}/cancel`).set(customer.auth).expect(200);
    await book(quotationId, slot()).expect(409);
    expect(await db.repair_requests.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: 'cancelled' });
  }, 20000);

  it('charges nothing, not even a published fee, when the customer declines after inspection (BR-026)', async () => {
    const visit = await booked([labor, fee]);
    await inspect(visit.orderId, [{ ...labor, unitPrice: 900000 }]);
    const { body } = await decide(visit.orderId, { approved: false }).expect(200);
    expect(body).toMatchObject({ status: 'cancelled', total: 0, paymentId: null });
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id: visit.orderId } })).toMatchObject({ visit_status: 'cancelled' });
    // Nothing was repaired, so nothing is under warranty.
    expect(await db.warranties.count({ where: { repair_order_id: visit.orderId } })).toBe(0);
  }, 20000);

  it('cancels and frees the technician when a declined quote had no fee (BR-026)', async () => {
    const visit = await booked([labor]);
    await inspect(visit.orderId);
    expect((await decide(visit.orderId, { approved: false }).expect(200)).body)
      .toMatchObject({ status: 'cancelled', total: 0, paymentId: null });
    const old = await db.repair_orders.findUniqueOrThrow({ where: { id: visit.orderId } });
    expect(old.visit_status).toBe('cancelled');
    const next = await oldRequest(db, customer.id, [shopA.id], [labor]);
    await book(next.quotationId, { startAt: old.start_at.toISOString(), endAt: old.end_at.toISOString() }).expect(201);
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
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id: visit.orderId } })).toMatchObject({ visit_status: 'completed' });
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

  it('lets the customer rebook after the shop cancels a visit, and tells them (BR-046)', async () => {
    const visit = await booked([labor]);
    await api().post(`/api/v1/appointments/${visit.appointmentId}/cancel`).set(shopA.owner.auth).expect(200);
    expect(await db.notifications.count({ where: { user_id: customer.id, kind: 'appointment_cancelled', resource_id: visit.appointmentId } })).toBe(1);
    expect(await db.notifications.count({ where: { user_id: shopA.techUser.id, kind: 'appointment_cancelled', resource_id: visit.appointmentId } })).toBe(1);
    await book(visit.quotationId, slot()).expect(201);
  }, 20000);

  it('asks what is still wrong, then warrants the period the quote promised (BR-048, BR-049)', async () => {
    const visit = await booked([labor]);
    await api().post(`/api/v1/repair-orders/${visit.orderId}/inspect`).set(shopA.techUser.auth).send({
      inspectionResult: 'Hỏng nguồn', officialQuote: {
        terms: 'Báo giá chính thức', warrantyTerms: '6 tháng cho phần đã sửa', durationMinutes: 60, expiresAt: tomorrow(), items: [labor],
      },
    }).expect(200);
    await decide(visit.orderId, { approved: true }).expect(200);
    const ready = () => api().post(`/api/v1/repair-orders/${visit.orderId}/ready-for-acceptance`).set(shopA.techUser.auth)
      .send({ testResult: 'Chạy ổn' }).expect(200);
    const finish = (body: object) => api().post(`/api/v1/repair-orders/${visit.orderId}/complete`).set(customer.auth).send(body);
    await ready();
    await finish({ accepted: false }).expect(400);
    await finish({ accepted: true, warrantyMonths: 60 }).expect(400);
    await finish({ accepted: false, reason: 'Máy vẫn tự tắt' }).expect(200);
    const jobs = (await api().get('/api/v1/technician/dashboard').set(shopA.techUser.auth).expect(200)).body.appointments;
    expect(jobs.find((a: { repairOrderId: string }) => a.repairOrderId === visit.orderId).reworkNote).toContain('Máy vẫn tự tắt');
    await ready();
    const { body } = await finish({ accepted: true }).expect(200);
    await api().post(`/api/v1/payments/${body.paymentId}/confirm-cash`).set(shopA.owner.auth).send({}).expect(200);
    const warranty = await db.warranties.findFirstOrThrow({ where: { repair_order_id: visit.orderId } });
    const ends = new Date(warranty.starts_at);
    ends.setMonth(ends.getMonth() + 6);
    expect(warranty.ends_at).toEqual(ends);
  }, 20000);

  it('lets the shop hand the device back and take the cash in one step (BR-091)', async () => {
    const visit = await booked([labor]);
    const handOver = (who: User) => api().post(`/api/v1/repair-orders/${visit.orderId}/hand-over`).set(who.auth);
    await api().post(`/api/v1/repair-orders/${visit.orderId}/inspect`).set(shopA.techUser.auth).send({
      inspectionResult: 'Hỏng nguồn', officialQuote: {
        terms: 'Báo giá chính thức', warrantyTerms: '6 tháng', durationMinutes: 60, expiresAt: tomorrow(), items: [labor],
      },
    }).expect(200);
    await decide(visit.orderId, { approved: true }).expect(200);
    await handOver(shopA.owner).expect(409); // still being repaired
    // Finishing needs no separate "testing" step.
    await api().post(`/api/v1/repair-orders/${visit.orderId}/ready-for-acceptance`).set(shopA.techUser.auth).send({ testResult: 'Chạy ổn' }).expect(200);
    await handOver(customer).expect(403);
    await handOver(shopB.owner).expect(403);
    await handOver(shopA.techUser).expect(403); // staff do not record cash
    expect(await db.payments.count({ where: { repair_order_id: visit.orderId } })).toBe(0);

    const codes = (await Promise.all([handOver(shopA.owner), handOver(shopA.owner)])).map(r => r.status).sort();
    expect(codes).toEqual([200, 409]);
    const order = await db.repair_orders.findUniqueOrThrow({ where: { id: visit.orderId } });
    expect(order).toMatchObject({ status: 'completed', visit_status: 'completed', accepted_at: expect.any(Date) });
    const payments = await db.payments.findMany({ where: { repair_order_id: visit.orderId } });
    expect(payments).toEqual([expect.objectContaining({ method: 'cash', status: 'paid', amount: BigInt(labor.unitPrice * labor.quantity) })]);
    expect(await db.payment_transactions.count({ where: { payment_id: payments[0].id, status: 'succeeded' } })).toBe(1);
    expect(await db.warranties.count({ where: { repair_order_id: visit.orderId } })).toBe(1);
    const told = await db.notifications.findFirstOrThrow({ where: { user_id: customer.id, kind: 'repair_handed_over', resource_id: visit.orderId } });
    expect(told.body).toContain('tiền mặt');
  }, 20000);

  it('shows each position only its own part of the work (BR-073, BR-074)', async () => {
    const visit = await booked([labor]);
    const board = async (who: User) => (await api().get('/api/v1/technician/dashboard').set(who.auth).expect(200)).body;
    const find = (jobs: { repairOrderId: string }[]) => jobs.find(j => j.repairOrderId === visit.orderId);
    expect(find((await board(shopA.techUser)).appointments)).toMatchObject({
      device: 'Dell XPS 13', symptoms: 'Không lên nguồn', customer: { name: expect.any(String) },
      work: [{ description: labor.description, quantity: 1 }],
    });
    expect(find((await board(shopB.techUser)).appointments)).toBeUndefined();

    const clerk = await user('Nhân viên quầy');
    await api().get(`/api/v1/providers/${shopA.id}/dashboard`).set(clerk.auth).expect(403);
    await api().post(`/api/v1/providers/${shopA.id}/members`).set(shopA.owner.auth)
      .send({ email: clerk.email, memberRole: 'staff' }).expect(201);
    const place = async (who: User) => (await api().get('/api/v1/providers/mine').set(who.auth).expect(200)).body[0];
    expect(await place(clerk)).toMatchObject({ memberRole: 'staff', isTechnician: false });
    expect(await place(shopA.techUser)).toMatchObject({ memberRole: 'staff', isTechnician: true });
    const shopBoard = async (who: User) => (await api().get(`/api/v1/providers/${shopA.id}/dashboard`).set(who.auth).expect(200)).body;
    expect((await shopBoard(clerk)).repairs).toMatchObject({ total: expect.any(Number), completedRevenueVnd: null });
    expect((await shopBoard(shopA.owner)).repairs.completedRevenueVnd).toEqual(expect.any(Number));
    // The counter works on orders and warranties, not on prices or people.
    await api().get('/api/v1/seller/orders').set(clerk.auth).expect(200);
    await api().get(`/api/v1/providers/${shopA.id}/warranties`).set(clerk.auth).expect(200);
    await api().get(`/api/v1/providers/${shopA.id}/members`).set(clerk.auth).expect(403);
  }, 20000);

  it('offers and accepts only the hours the shop is open (BR-047)', async () => {
    const save = (openingHours: object) => api().patch(`/api/v1/providers/${shopB.id}`).set(shopB.owner.auth).send({ openingHours });
    await save({ start: '19:00', end: '08:00' }).expect(400);
    await save({ start: '08:00', end: '18:00', days: 'mỗi ngày' }).expect(400);
    const { startAt } = vietnamSlot(5);
    const date = startAt.toISOString().slice(0, 10);
    const weekday = startAt.getUTCDay();
    const name = (d: number) => d === 0 ? 'CN' : `T${d + 1}`;
    const slots = async () => (await api().get(`/api/v1/providers/${shopB.id}/slots?date=${date}&durationMinutes=60`).expect(200)).body;
    await save({ start: '10:00', end: '20:00', days: name(weekday) }).expect(200);
    const open = await slots();
    expect([open.slots[0].startAt, open.slots.at(-1).endAt]).toEqual([
      new Date(date + 'T10:00:00+07:00').toISOString(), new Date(date + 'T20:00:00+07:00').toISOString()]);
    await save({ start: '10:00', end: '20:00', days: name((weekday + 1) % 7) }).expect(200);
    expect(await slots()).toMatchObject({ closed: true, slots: [] });
  }, 20000);

  it('ends a colleague\'s access, but not while visits are booked with them (BR-052)', async () => {
    const team = await shop('Shop C');
    const members = async () => (await api().get(`/api/v1/providers/${team.id}/members`).set(team.owner.auth).expect(200)).body;
    expect(await members()).toMatchObject([{ memberRole: 'owner' }, { userId: team.techUser.id, isTechnician: true }]);
    const remove = (id: string, by = team.owner) => api().delete(`/api/v1/providers/${team.id}/members/${id}`).set(by.auth);
    await remove(team.owner.id).expect(409);
    await remove(team.techUser.id, team.techUser).expect(403);
    await api().post(`/api/v1/providers/${team.id}/members`).set(team.owner.auth)
      .send({ email: team.owner.email, memberRole: 'staff' }).expect(409);
    const busy = await oldRequest(db, customer.id, [team.id], [labor]);
    const time = slot();
    const visit = (await api().post('/api/v1/appointments').set(customer.auth)
      .send({ quotationId: busy.quotationId, technicianId: team.technicianId, ...time }).expect(201)).body;
    await remove(team.techUser.id).expect(409);
    await api().post(`/api/v1/appointments/${visit.appointmentId}/cancel`).set(customer.auth).expect(200);
    await remove(team.techUser.id).expect(200);
    expect(await members()).toHaveLength(1);
    await api().get(`/api/v1/providers/${team.id}/members`).set(team.techUser.auth).expect(403);
  }, 20000);

  it('does not send a request to the customer\'s own shop (BR-050)', async () => {
    await api().post('/api/v1/services/book').set(shopA.owner.auth).send({
      serviceType: 'REPAIR', deviceDescription: 'Dell XPS 13', providerId: shopA.id, visitAt: vietnamSlot(20, 30).startAt.toISOString(),
    }).expect(409);
  });

  describe('installation bundle', () => {
    let payload: Record<string, unknown>;

    beforeAll(async () => {
      const code = async (path: string, value: string) =>
        (await api().get(path).expect(200)).body.find((c: { code: string }) => c.code === value).id;
      const categoryId = await code('/api/v1/categories', 'SSD');
      const post = async (path: string, by: User, body: object, status = 201) =>
        (await api().post('/api/v1/' + path).set(by.auth).send(body).expect(status)).body;
      const brand = 'Billing-' + randomUUID().slice(0, 8);
      const model = await post('admin/device-models', admin, {
        deviceType: 'laptop', brand, model: 'B' + randomUUID().slice(0, 6), sourceRef: 'OEM-SPEC',
      });
      const product = await post('products', shopA.owner, {
        providerId: shopA.id, categoryId, brand, sku: 'SSD-BILL-' + randomUUID().slice(0, 6),
        name: 'SSD NVMe 512GB', price: 1100000, warrantyMonths: 12, status: 'pending',
      });
      await post(`admin/products/${product.id}/approve`, admin, {}, 200);
      await api().patch(`/api/v1/products/${product.id}/inventory`).set(shopA.owner.auth).send({ onHand: 20 }).expect(200);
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

    it('waives the inspection fee when declined', async () => {
      const orderId = await inspected();
      expect((await decide(orderId, { approved: false }).expect(200)).body)
        .toMatchObject({ status: 'cancelled', total: 0 });
    }, 20000);

    const confirm = (key: string, body: object) =>
      api().post('/api/v1/ai/workflows/confirm-bundle').set(customer.auth).set('Idempotency-Key', key).send(body);
    const sellerStatus = (orderId: string, status: string) =>
      api().post(`/api/v1/seller/orders/${orderId}/status`).set(shopA.owner.auth).send({ status });
    const stock = async () => (await db.products.findUniqueOrThrow({
      where: { id: payload.productId as string } }));

    it('accepts a VNPay payment for a bundle, replays it, and can cancel only after a full refund', async () => {
      const before = await stock();
      const key = randomUUID();
      const body = { ...payload, ...slot(), paymentMethod: 'vnpay_sandbox' };
      const first = (await confirm(key, body).expect(201)).body;
      expect(first.paymentUrl).toContain('sandbox.vnpayment.vn');
      const told = () => db.notifications.count({ where: { user_id: shopA.owner.id, kind: 'order_new', resource_id: first.orderId } });
      expect(await told()).toBe(0); // nothing to prepare until the money arrives
      const replay = (await confirm(key, body).expect(201)).body;
      expect(replay).toMatchObject({ replay: true, repairOrderId: first.repairOrderId, orderId: first.orderId, partTotal: 1100000 });
      expect(replay.paymentUrl).toContain('sandbox.vnpayment.vn');
      await confirm(key, { ...body, paymentMethod: 'cod' }).expect(409);

      // The gateway link must belong to a payment the callback accepts.
      const paymentId = new URL(first.paymentUrl).searchParams.get('vnp_TxnRef')!;
      expect((await ipn(paymentId, 1100000)).body.RspCode).toBe('00');
      expect(await db.payments.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({ method: 'vnpay_sandbox', status: 'paid' });
      expect(await db.orders.findUniqueOrThrow({ where: { id: first.orderId } })).toMatchObject({ status: 'confirmed' });
      expect(await told()).toBe(1);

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

    it('completes the fitted part with the accepted work (BR-051)', async () => {
      const orderId = await inspected();
      await decide(orderId, { approved: true }).expect(200);
      await api().post(`/api/v1/repair-orders/${orderId}/ready-for-acceptance`).set(shopA.techUser.auth).send({ testResult: 'Nhận ổ' }).expect(200);
      await api().post(`/api/v1/repair-orders/${orderId}/complete`).set(customer.auth).send({ accepted: true }).expect(200);
      const part = await db.orders.findFirstOrThrow({ where: { repair_order_id: orderId } });
      expect(part.status).toBe('completed');
      expect(await db.warranties.count({ where: { order_items: { order_id: part.id } } })).toBe(1);
    }, 20000);

    it('lets the shop close a confirmed COD bundle when the customer never came', async () => {
      const before = await stock();
      const { body } = await api().post('/api/v1/bundles/purchase-and-install').set(customer.auth)
        .set('Idempotency-Key', randomUUID()).send({ ...payload, ...slot() }).expect(201);
      await sellerStatus(body.orderId, 'confirmed').expect(200);
      await api().post(`/api/v1/appointments/${body.appointmentId}/cancel`).set(customer.auth).expect(409);
      await sellerStatus(body.orderId, 'cancelled').expect(200);
      expect((await detail(body.repairOrderId)).status).toBe('cancelled');
      expect(await stock()).toMatchObject({ on_hand: before.on_hand, reserved: before.reserved });
    }, 20000);

    it('rejects a slot in the past', async () => {
      await api().post('/api/v1/bundles/purchase-and-install').set(customer.auth).set('Idempotency-Key', randomUUID())
        .send({ ...payload, startAt: '2020-01-01T02:00:00Z', endAt: '2020-01-01T03:00:00Z' }).expect(400);
    });
  });
});
