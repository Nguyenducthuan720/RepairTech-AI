import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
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
      const { id } = await db.roles.findUniqueOrThrow({ where: { code: role } });
      await db.user_roles.create({ data: { user_id: body.id, role_id: id } });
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
    const brand = await db.brands.findFirstOrThrow();
    const created = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: shopId, categoryId: category.id, brandId: brand.id, sku: 'TR-' + randomUUID().slice(0, 8),
      name: 'SSD trends', description: 'SSD', price: 730000, warrantyMonths: 12, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${created.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${created.id}/inventory`).set(owner.auth).send({ onHand: 9 }).expect(200);
    product = { id: created.id, price: 730000 };
  }, 30000);

  afterAll(async () => { await app?.close(); });

  it('counts an order on the day it is placed and its revenue on the day it is completed', async () => {
    await api().get('/api/v1/admin/trends').set(owner.auth).expect(403);
    await api().get('/api/v1/admin/trends?days=12').set(admin.auth).expect(400);
    const before = await trends();
    expect(before.daily).toHaveLength(7);
    const id = await delivered();
    const placed = await trends();
    expect(placed.totals.orders).toBe(before.totals.orders + 1);
    expect(placed.totals.revenue).toBe(before.totals.revenue);
    await api().post(`/api/v1/orders/${id}/confirm-delivery`).set(customer.auth).expect(200);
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

  it('names the part and the customer on a warranty claim and on a dispute', async () => {
    const id = await delivered();
    await api().post(`/api/v1/orders/${id}/confirm-delivery`).set(customer.auth).expect(200);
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
    const model = await db.device_models.findFirstOrThrow({ include: { device_types: true } });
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
