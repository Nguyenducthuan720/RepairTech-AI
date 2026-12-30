import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { SellerOrdersService } from '../src/modules/commerce/seller-orders.service';
import { ExpiryService } from '../src/modules/platform/expiry.service';
import { nextOpening, shopHours } from '../src/modules/repair/booking-window';
import { PrismaService } from '../src/prisma/prisma.module';

type User = { id: string; email: string; auth: { Authorization: string } };

describe('Admin trends, returns, claims and install offers', () => {
  let app: INestApplication;
  let db: PrismaService;
  let admin: User;
  let owner: User;
  let customer: User;
  let shopId: string;
  let product: { id: string; price: number };
  const api = () => request(app.getHttpServer());
  const trends = async (days = 7) => (await api().get(`/api/v1/admin/trends?days=${days}`).set(admin.auth).expect(200)).body;

  async function user(fullName: string, role?: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    if (role) {
      await db.users.update({ where: { id: body.id }, data: { roles: ['customer', role] } });
    }
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }

  async function delivered() {
    await api().post('/api/v1/cart/items').set(customer.auth)
      .send({ productId: product.id, quantity: 1, price: product.price }).expect(201);
    const cart = (await api().get('/api/v1/cart').set(customer.auth).expect(200)).body;
    const placed = (await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID()).send({
      recipient: 'Khach Test', phone: '0912345678', address: '12 Tran Phu, Ha Noi', version: cart.version,
    }).expect(201)).body;
    const id = placed.orders[0].id as string;
    for (const status of ['confirmed', 'processing', 'shipping', 'delivered']) {
      await api().post(`/api/v1/seller/orders/${id}/status`).set(owner.auth).send({ status }).expect(({ status: s }) => {
        if (s >= 300) throw new Error(`${status}: ${s}`);
      });
    }
    return id;
  }

  async function collect(orderId: string) {
    const { checkout_group_id } = await db.orders.findUniqueOrThrow({ where: { id: orderId } });
    const { id } = await db.payments.findFirstOrThrow({ where: { checkout_group_id, status: 'unpaid' } });
    await api().post(`/api/v1/payments/${id}/confirm-cash`).set(owner.auth).send({}).expect(200);
  }
  const statusOf = async (id: string) => (await db.orders.findUniqueOrThrow({ where: { id } })).status;
  const told = (user: User, kind: string, resource_id: string) => db.notifications.count({ where: { user_id: user.id, kind, resource_id } });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    admin = await user('Admin trends', 'admin');
    owner = await user('Chu tiem trends');
    customer = await user('Khach trends');
    shopId = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Tiem ' + randomUUID().slice(0, 6), city: 'Ha Noi', addressLine: '10 Cau Giay',
      isSeller: true, isServiceProvider: true,
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shopId}/verify`).set(admin.auth).expect(200);
    const category = await db.categories.findFirstOrThrow({ where: { code: 'SSD' } });
    const created = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: shopId, categoryId: category.id, brand: 'QA', sku: 'TR-' + randomUUID().slice(0, 8),
      name: 'SSD trends', description: 'SSD', price: 730000, warrantyMonths: 12, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${created.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${created.id}/inventory`).set(owner.auth).send({ onHand: 30 }).expect(200);
    product = { id: created.id, price: 730000 };
  }, 30000);

  afterAll(async () => { await app?.close(); });

  it('describes audit entries without table names, column names or raw record ids', async () => {
    const logs = async (kind = '') => (await api().get('/api/v1/admin/audit-logs?limit=200' + (kind && '&kind=' + kind)).set(admin.auth).expect(200)).body;
    const stock = (await logs('product')).find((l: { subject: string; changes: { label: string }[] }) =>
      l.subject === 'SSD trends' && l.changes.some(c => c.label === 'Tồn kho'));
    expect(stock).toMatchObject({ kind: 'product', actor: 'Chu tiem trends' });
    expect(stock.changes).toContainEqual({ label: 'Tồn kho', format: 'number', before: 0, after: 30 });
    const role = (await logs('account')).find((l: { subject: string; action: string }) => l.subject === 'Admin trends' && l.action === 'UPDATE');
    expect(role.changes).toContainEqual({ label: 'Vai trò', format: 'role', before: null, after: 'admin' });

    const all = await logs();
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((l: { kind: string }) => l.kind !== 'other')).toBe(true);
    for (const l of all) expect(Object.keys(l).sort()).toEqual(['action', 'actor', 'changes', 'createdAt', 'id', 'kind', 'subject']);
    expect(JSON.stringify(all)).not.toMatch(/provider_id|product_id|on_hand|user_roles|repair_orders|payment_transactions/);
    await api().get('/api/v1/admin/audit-logs?kind=users').set(admin.auth).expect(400);
    await api().get('/api/v1/admin/audit-logs').set(customer.auth).expect(403);
  });

  it('lets an administrator grant and withdraw access by account (BR-057, BR-058)', async () => {
    const [person, second] = [await user('Nguoi duoc cap'), await user('Admin hai', 'admin')];
    const path = `/api/v1/admin/users/${person.id}`;
    const roles = async () => (await api().get('/api/v1/auth/me').set(person.auth).expect(200)).body.roles.sort();
    const assign = (position: string, by = admin) => api().post(path + '/shops').set(by.auth).send({ providerId: shopId, position });
    const grant = (id: string, enabled: boolean, by = admin) => api().put(`/api/v1/admin/users/${id}/admin`).set(by.auth).send({ enabled });

    await assign('manager', customer).expect(403);
    await assign('manager', owner).expect(403);
    await grant(person.id, true, person).expect(403);
    await assign('owner').expect(400);

    await assign('technician').expect(200);
    expect(await roles()).toEqual(['customer', 'technician']);
    await api().get('/api/v1/technician/dashboard').set(person.auth).expect(200);
    await assign('manager').expect(200);
    expect(await roles()).toEqual(['customer', 'seller', 'service_provider']);
    await api().get('/api/v1/seller/orders').set(person.auth).expect(200);
    const found = (await api().get('/api/v1/admin/users').query({ q: person.email }).set(admin.auth).expect(200)).body;
    expect(found).toMatchObject([{ id: person.id, shops: [{ providerId: shopId, position: 'manager' }] }]);
    await assign('staff').expect(200);
    expect((await api().get('/api/v1/providers/mine').set(person.auth).expect(200)).body[0]).toMatchObject({ memberRole: 'staff', isTechnician: false });
    await assign('manager').expect(200);

    await grant(person.id, true).expect(409);
    await api().delete(`${path}/shops/${shopId}`).set(admin.auth).expect(200);
    expect(await roles()).toEqual(['customer']);
    await api().get('/api/v1/seller/orders').set(person.auth).expect(403);
    await api().delete(`/api/v1/admin/users/${owner.id}/shops/${shopId}`).set(admin.auth).expect(409);

    await grant(person.id, true).expect(200);
    await api().get('/api/v1/admin/stats').set(person.auth).expect(200);
    await assign('manager').expect(409);
    await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email: person.email, memberRole: 'manager' }).expect(409);
    await api().patch(path + '/status').set(admin.auth).send({ status: 'locked' }).expect(409);
    await grant(admin.id, false).expect(409);
    await grant(person.id, false).expect(200);
    await api().get('/api/v1/admin/stats').set(person.auth).expect(403);

    // Two administrators withdrawing each other at once must leave one of them.
    const third = await user('Admin ba', 'admin');
    const results = await Promise.all([grant(third.id, false, second), grant(second.id, false, third)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 403]);
  }, 20000);

  it('gives a manager added by the shop owner the roles the shop needs (BR-058)', async () => {
    const manager = await user('Quan ly moi');
    await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email: manager.email, memberRole: 'manager' }).expect(201);
    await api().get('/api/v1/seller/orders').set(manager.auth).expect(200);
  });

  it('lets a shop decline a request once, tells the customer, and blocks a later quote (BR-059)', async () => {
    const request = (await api().post('/api/v1/repair-requests').set(customer.auth).send({
      deviceDescription: 'Dell tu choi', symptoms: 'Không lên nguồn', city: 'Ha Noi', providerIds: [shopId],
    }).expect(201)).body;
    const decline = (by = owner) => api().post(`/api/v1/repair-requests/${request.id}/recipients/respond`).set(by.auth)
      .send({ providerId: shopId, status: 'declined' });
    await decline(customer).expect(403);
    await decline().expect(200);
    await decline().expect(404);
    const mine = (await api().get('/api/v1/repair-requests').set(customer.auth).expect(200)).body.find((r: { id: string }) => r.id === request.id);
    expect(mine.recipients).toMatchObject([{ providerId: shopId, status: 'declined' }]);
    const notes = (await api().get('/api/v1/notifications?limit=20').set(customer.auth).expect(200)).body.items;
    expect(notes.some((n: { body: string }) => n.body.includes('không nhận sửa Dell tu choi'))).toBe(true);
    await api().post(`/api/v1/repair-requests/${request.id}/quotations`).set(owner.auth).send({
      providerId: shopId, durationMinutes: 60, warrantyTerms: '3 tháng', terms: 'Báo giá thử', expiresAt: new Date(Date.now() + 864e5).toISOString(),
      items: [{ kind: 'labor', description: 'Công', unitPrice: 100000, quantity: 1 }],
    }).expect(409);
  });

  it('keeps a pair\'s requirements when its conclusion changes, and links parts to a fault (BR-060)', async () => {
    const model = await db.device_models.findFirstOrThrow();
    const save = (body: object) => api().post('/api/v1/admin/compatibility').set(admin.auth).send({ productId: product.id, deviceModelId: model.id, ...body });
    const before = await db.product_compatibility.findUnique({ where: { product_id_device_model_id: { product_id: product.id, device_model_id: model.id } } });
    expect(before).toBeNull();
    await save({ status: 'verified' }).expect(400);
    await save({ status: 'verified', sourceRef: 'Trang hãng', requirements: { slot: 'M.2' } }).expect(201);
    await save({ status: 'incompatible', sourceRef: 'Thử thực tế' }).expect(201);
    expect(await db.product_compatibility.findUnique({ where: { product_id_device_model_id: { product_id: product.id, device_model_id: model.id } } }))
      .toMatchObject({ status: 'incompatible', source_ref: 'Thử thực tế', requirements: { slot: 'M.2' } });

    const code = 'T_' + randomUUID().slice(0, 8).toUpperCase();
    const fault = (await api().post('/api/v1/admin/faults').set(admin.auth).send({ category: 'Nhóm thử', code, name: 'Loi thu' }).expect(201)).body;
    const { id: categoryId } = await db.categories.findFirstOrThrow({ where: { code: 'SSD' } });
    const parts = async () => (await api().get('/api/v1/admin/faults').set(admin.auth).expect(200)).body.find((f: { code: string }) => f.code === code).partCategories;
    await api().post('/api/v1/admin/fault-part-mappings').set(admin.auth).send({ faultId: fault.id, categoryId, sourceRef: 'QA' }).expect(201);
    expect(await parts()).toMatchObject([{ code: 'SSD' }]);
    await api().delete(`/api/v1/admin/fault-part-mappings/${fault.id}/${categoryId}`).set(customer.auth).expect(403);
    await api().delete(`/api/v1/admin/fault-part-mappings/${fault.id}/${categoryId}`).set(admin.auth).expect(200);
    expect(await parts()).toEqual([]);
    await db.faults.delete({ where: { id: fault.id } });
  });

  it('counts an order on the day it is placed and its revenue on the day it is completed', async () => {
    await api().get('/api/v1/admin/trends').set(owner.auth).expect(403);
    await api().get('/api/v1/admin/trends?days=12').set(admin.auth).expect(400);
    const before = await trends();
    expect(before.daily).toHaveLength(7);
    const id = await delivered();
    const placed = await trends();
    expect(placed.totals.orders).toBe(before.totals.orders + 1);
    expect(placed.totals.revenue).toBe(before.totals.revenue);
    // COD goods are handed over, but the shop has not recorded the cash yet.
    expect((await trends()).totals.revenue).toBe(before.totals.revenue);
    const shopRevenue = async () => (await api().get(`/api/v1/providers/${shopId}/dashboard`).set(owner.auth).expect(200)).body.orders.completedRevenueVnd;
    const unpaid = await shopRevenue();
    await collect(id);
    expect(await shopRevenue()).toBe(unpaid + 730000);
    const { totals, daily, statuses } = await trends();
    expect(totals.revenue).toBe(before.totals.revenue + 730000);
    expect(daily[6].partsRevenue).toBe(before.daily[6].partsRevenue + 730000);
    expect(statuses.orders.reduce((n: number, s: { count: number }) => n + s.count, 0)).toBe(totals.orders);
    expect((await trends(30)).daily).toHaveLength(30);
  }, 20000);

  it('sends the return reason to the shop, then collects and refunds the money', async () => {
    const id = await delivered();
    await api().post(`/api/v1/orders/${id}/return-request`).set(customer.auth).send({ reason: 'Hàng bị móp góc' }).expect(200);
    const order = (await api().get('/api/v1/seller/orders').set(owner.auth).expect(200)).body
      .find((o: { id: string }) => o.id === id);
    expect(order.returnNote).toContain('Hàng bị móp góc');
    await api().post(`/api/v1/seller/orders/${id}/status`).set(owner.auth).send({ status: 'returned' });
    const notices = (await api().get('/api/v1/notifications?limit=1').set(customer.auth).expect(200)).body.items;
    expect(notices[0].body).toContain('Đã trả hàng');
    const payment = order.payment.id as string;
    await api().post(`/api/v1/payments/${payment}/refunds`).set(owner.auth)
      .send({ amount: 730000, reason: 'Hàng trả lại', reference: 'RF-' + randomUUID().slice(0, 8) }).expect(409);
    await api().post(`/api/v1/payments/${payment}/confirm-cash`).set(owner.auth).send({}).expect(200);
    const refund = (await api().post(`/api/v1/payments/${payment}/refunds`).set(owner.auth)
      .send({ amount: 730000, reason: 'Hàng trả lại', reference: 'RF-' + randomUUID().slice(0, 8) }).expect(201)).body;
    const listed = (await api().get('/api/v1/admin/refunds').set(admin.auth).expect(200)).body
      .find((r: { id: string }) => r.id === refund.id);
    expect(listed).toMatchObject({ amount: 730000, status: 'pending', orderIds: [id] });
    await api().post(`/api/v1/payments/refunds/${refund.id}/resolve`).set(admin.auth).send({ status: 'succeeded' })
      .expect(200).expect(({ body }) => expect(body.paymentStatus).toBe('refunded'));
    await api().get('/api/v1/admin/refunds').set(owner.auth).expect(403);
  }, 20000);

  it('completes an order on delivery, and lets the customer return it once within 7 days (BR-042)', async () => {
    const id = await delivered();
    expect(await told(owner, 'order_new', id)).toBe(1);
    expect(await statusOf(id)).toBe('completed');
    expect(await told(customer, 'order_completed', id)).toBe(1);
    const cover = () => db.warranties.findMany({ where: { order_items: { order_id: id } } });
    expect((await cover()).map(w => w.ends_at > new Date())).toEqual([true]);
    const mine = async () => (await api().get('/api/v1/orders').set(customer.auth).expect(200)).body.find((o: { id: string }) => o.id === id);
    const askBack = () => api().post(`/api/v1/orders/${id}/return-request`).set(customer.auth).send({ reason: 'Hàng bị lỗi' });
    const move = (status: string, reason?: string) => api().post(`/api/v1/seller/orders/${id}/status`).set(owner.auth).send({ status, reason });
    const days = (new Date((await mine()).returnUntil).getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    // An open warranty claim and a return cannot run side by side.
    const [{ id: warrantyId }] = await cover();
    const claim = () => api().post('/api/v1/warranty-requests').set(customer.auth).send({ warrantyId, description: 'Ổ không nhận' });
    const claimId = (await claim().expect(201)).body.id as string;
    await askBack().expect(409);
    await db.claims.update({ where: { id: claimId }, data: { status: 'rejected' } });
    await askBack().expect(200);
    await claim().expect(409);
    expect((await mine()).returnUntil).toBeNull();

    await move('returned').expect(200);
    const [ended] = await cover();
    expect(ended.ends_at.getTime()).toBeLessThanOrEqual(Date.now());
    await claim().expect(409);
    await askBack().expect(409);
  }, 20000);

  it('refuses a return after 7 days or a second time, and closes orders left at delivered (BR-042)', async () => {
    const refused = await delivered();
    const askBack = (id: string) => api().post(`/api/v1/orders/${id}/return-request`).set(customer.auth).send({ reason: 'Hàng bị lỗi' });
    await askBack(refused).expect(200);
    await api().post(`/api/v1/seller/orders/${refused}/status`).set(owner.auth).send({ status: 'completed', reason: 'Hàng trầy xước' }).expect(200);
    await askBack(refused).expect(409);
    expect((await db.warranties.findFirstOrThrow({ where: { order_items: { order_id: refused } } })).ends_at > new Date()).toBe(true);

    const late = await delivered();
    // Only a request that thinks it is eight days later can show the window closing, since the audit log cannot be rewritten.
    const real = Date;
    const later = class extends real { constructor(...a: []) { super(...(a.length ? a : [real.now() + 8 * 86400_000] as never)); } };
    global.Date = later as DateConstructor;
    try {
      await expect(app.get(SellerOrdersService).customerRequestReturn(customer.id, late)).rejects.toThrow('7 ngày');
    } finally { global.Date = real; }

    await db.orders.update({ where: { id: late }, data: { status: 'delivered' } });
    await app.get(ExpiryService).completeDelivered();
    expect(await statusOf(late)).toBe('completed');
    expect(await db.warranties.count({ where: { order_items: { order_id: late } } })).toBe(1);
  }, 20000);

  it('reminds the shop of a night order once it opens, then tells the admin and the customer (BR-063)', async () => {
    // Opening hours that are never now, whenever this test runs.
    const opening_hours = new Date(Date.now() + 7 * 36e5).getUTCHours() < 12 ? { start: '13:00', end: '20:00' } : { start: '05:00', end: '11:00' };
    await db.providers.update({ where: { id: shopId }, data: { opening_hours } });
    await api().post('/api/v1/cart/items').set(customer.auth)
      .send({ productId: product.id, quantity: 1, price: product.price }).expect(201);
    const cart = (await api().get('/api/v1/cart').set(customer.auth).expect(200)).body;
    const { orders } = (await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID()).send({
      recipient: 'Khach Dem', phone: '0912345678', address: '12 Tran Phu, Ha Noi', version: cart.version,
    }).expect(201)).body;
    const id = orders[0].id as string;
    const opens = nextOpening(new Date(), shopHours(opening_hours));
    expect(new Date(orders[0].expiresAt).getTime()).toBeGreaterThanOrEqual(opens.getTime() + 4 * 36e5);
    // The customer orders at any hour and hears the same thing as during the day.
    const placed = await db.notifications.findMany({ where: { user_id: customer.id, resource_id: id } });
    expect(placed.map(n => n.kind)).toEqual(['order_created']);
    expect(placed[0].body).toContain('Đặt hàng thành công');
    expect(placed[0].body).not.toMatch(/ngoài giờ|mở lại/);
    const expiry = app.get(ExpiryService);
    const at = (hours: number) => expiry.remindShops(new Date(opens.getTime() + hours * 36e5));
    const counts = async () => [await told(owner, 'order_reminder', id), await told(owner, 'order_overdue', id),
      await told(admin, 'order_overdue', id), await told(customer, 'order_overdue', id)];
    await at(-0.1);
    expect(await counts()).toEqual([0, 0, 0, 0]);
    await at(0.1);
    await at(0.2);
    expect(await counts()).toEqual([1, 0, 0, 0]);
    await at(2.1);
    await at(3);
    expect(await counts()).toEqual([1, 1, 1, 1]);
    await api().post(`/api/v1/seller/orders/${id}/status`).set(owner.auth).send({ status: 'confirmed' }).expect(200);
    await db.providers.update({ where: { id: shopId }, data: { opening_hours: {} } });
  }, 20000);

  it('needs a reason to refuse a return, and passes it to the customer (BR-049)', async () => {
    const id = await delivered();
    await api().post(`/api/v1/orders/${id}/return-request`).set(customer.auth).send({ reason: 'Không vừa máy' }).expect(200);
    const refuse = (body: object) => api().post(`/api/v1/seller/orders/${id}/status`).set(owner.auth).send({ status: 'completed', ...body });
    await refuse({}).expect(400);
    await refuse({ reason: 'Hàng đã trầy xước.' }).expect(200);
    const notice = await db.notifications.findFirstOrThrow({ where: { user_id: customer.id, resource_id: id }, orderBy: { created_at: 'desc' } });
    expect(notice.body).toContain('Hàng đã trầy xước.');
  }, 20000);

  it('walks a warranty claim forward one step at a time (BR-043)', async () => {
    const id = await delivered();
    const warranty = await db.warranties.findFirstOrThrow({ where: { order_items: { order_id: id } } });
    const claim = () => api().post('/api/v1/warranty-requests').set(customer.auth).send({ warrantyId: warranty.id, description: 'Ổ không nhận' });
    const first = (await claim().expect(201)).body.id as string;
    expect(await told(owner, 'warranty_requested', first)).toBe(1);
    await claim().expect(409);
    const answer = (claimId: string, status: string, resolution?: string) =>
      api().patch(`/api/v1/warranty-requests/${claimId}`).set(owner.auth)
        .send({ status, resolution, ...(status === 'resolved' ? { outcome: 'replaced' } : {}) });
    await answer(first, 'resolved', 'Đã đổi').expect(409);
    await answer(first, 'accepted').expect(400);
    await answer(first, 'accepted', 'Mang ổ tới cửa hàng').expect(200);
    await answer(first, 'rejected', 'Đổi ý').expect(409);
    await answer(first, 'resolved', 'Đã đổi ổ mới').expect(200);
    const second = (await claim().expect(201)).body.id as string;
    await answer(second, 'rejected', 'Máy bị rơi vỡ').expect(200);
    await answer(second, 'resolved', 'Sửa lại kết quả').expect(409);
  }, 20000);

  it('opens one dispute per accepted order and never rewrites its outcome (BR-044)', async () => {
    const id = await delivered();
    const open = () => api().post('/api/v1/disputes').set(customer.auth).send({ orderId: id, description: 'Giao sai mã' });
    const dispute = (await open().expect(201)).body.id as string;
    await open().expect(409);
    expect([await told(owner, 'dispute_opened', dispute), await told(admin, 'dispute_opened', dispute)]).toEqual([1, 1]);
    const resolve = (status: string, resolution?: string) =>
      api().patch(`/api/v1/disputes/${dispute}`).set(admin.auth).send({ status, resolution });
    await resolve('resolved').expect(400);
    await resolve('investigating', 'Đang gọi cửa hàng').expect(200);
    await resolve('resolved', 'Cửa hàng đổi đúng mã').expect(200);
    await resolve('investigating', 'Mở lại').expect(409);
    expect(await told(owner, 'dispute_updated', dispute)).toBe(1);

    await api().post('/api/v1/cart/items').set(customer.auth).send({ productId: product.id, quantity: 1, price: product.price }).expect(201);
    const { version } = (await api().get('/api/v1/cart').set(customer.auth).expect(200)).body;
    const waiting = (await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID()).send({
      recipient: 'Khach Test', phone: '0912345678', address: '12 Tran Phu, Ha Noi', version,
    }).expect(201)).body.orders[0].id;
    await api().post('/api/v1/disputes').set(customer.auth).send({ orderId: waiting, description: 'Chưa giao hàng' }).expect(409);
    await api().post(`/api/v1/orders/${waiting}/cancel`).set(customer.auth).expect(200);
    expect(await told(owner, 'order_cancelled', waiting)).toBe(1);
  }, 20000);

  it('keeps shop people from buying from their own shop (BR-050)', async () => {
    await api().post('/api/v1/cart/items').set(owner.auth).send({ productId: product.id, quantity: 1, price: product.price }).expect(409);
  });

  it('names the part and the customer on a warranty claim and on a dispute', async () => {
    const id = await delivered();
    const warranties = (await api().get('/api/v1/warranties').set(customer.auth).expect(200)).body;
    const claim = (await api().post('/api/v1/warranty-requests').set(customer.auth)
      .send({ warrantyId: warranties[0].id, description: 'Ổ không nhận' }).expect(201)).body;
    const seen = (await api().get('/api/v1/warranty-requests').set(owner.auth).expect(200)).body
      .find((r: { id: string }) => r.id === claim.id);
    expect(seen).toMatchObject({ providerId: shopId, subject: 'SSD trends', customerName: 'Khach trends' });
    await api().post('/api/v1/disputes').set(customer.auth).send({ orderId: id, description: 'Giao sai mã' }).expect(201);
    const dispute = (await api().get('/api/v1/disputes').set(admin.auth).expect(200)).body
      .find((d: { orderId: string }) => d.orderId === id);
    expect(dispute.customerName).toBe('Khach trends');
    expect((await api().get('/api/v1/disputes').set(customer.auth).expect(200)).body[0].customerName).toBeUndefined();
  }, 20000);

  it('quotes installation only for a verified fit at a shop that installs', async () => {
    const model = await db.device_models.findFirstOrThrow();
    const offer = async () => (await api()
      .get(`/api/v1/services/install-offer?productId=${product.id}&deviceModelId=${model.id}`).expect(200)).body;
    expect(await offer()).toMatchObject({ available: false });
    await api().post('/api/v1/admin/compatibility').set(admin.auth)
      .send({ productId: product.id, deviceModelId: model.id, status: 'verified', sourceRef: 'QA' }).expect(201);
    expect((await offer()).available).toBe(false);
    await api().post(`/api/v1/providers/${shopId}/technicians`).set(owner.auth).send({ userId: owner.id }).expect(201);
    const category = await db.categories.findFirstOrThrow({ where: { code: 'SSD' } });
    await api().post(`/api/v1/providers/${shopId}/service-prices`).set(owner.auth).send({
      categoryId: category.id, serviceName: 'Lắp SSD', laborMin: 90000, laborMax: 120000, inspectionFee: 10000, sourceRef: 'QA',
    }).expect(201);
    expect(await offer()).toMatchObject({ available: true, providerId: shopId, laborFee: 90000, inspectionFee: 10000 });
  });
});
