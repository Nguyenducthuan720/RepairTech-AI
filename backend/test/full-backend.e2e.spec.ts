import { linesOf } from '../src/middleware/lines';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { oldRequest } from './quotes';
import { vietnamSlot } from './slots';
import { Mailer } from '../src/modules/mail/mailer.service';
import { PrismaService } from '../src/prisma/prisma.module';

describe('Full RepairTech Backend E2E (SRS TC-01..TC-14)', () => {
  let app: INestApplication;
  let db: PrismaService;
  const api = () => request(app.getHttpServer());

  async function registerAndLogin(fullName: string) {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const reg = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return {
      id: reg.body.id as string,
      email,
      password,
      auth: { Authorization: `Bearer ${login.body.accessToken}` },
    };
  }

  async function grantRole(userId: string, roleCode: string) {
    const { roles } = await db.users.findUniqueOrThrow({ where: { id: userId } });
    if (!roles.includes(roleCode)) await db.users.update({ where: { id: userId }, data: { roles: { push: roleCode } } });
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
  }, 20000);

  afterAll(async () => {
    await app?.close();
  });

  it('supports profile update, password reset, and addresses CRUD', async () => {
    const user = await registerAndLogin('Nguyen Van A');
    await api().patch('/api/v1/auth/me').set(user.auth)
      .send({ fullName: 'Nguyen Van A Updated', phone: '0912345678' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.fullName).toBe('Nguyen Van A Updated');
        expect(body.phone).toBe('0912345678');
      });

    const addr = await api().post('/api/v1/addresses').set(user.auth)
      .send({ recipient: 'Nguyen A', phone: '0912345678', addressLine: '123 Le Loi', city: 'TP. Ho Chi Minh', isDefault: true })
      .expect(201);
    await api().get('/api/v1/addresses').set(user.auth).expect(200)
      .expect(({ body }) => expect(body.some((a: { id: string }) => a.id === addr.body.id)).toBe(true));
    await api().delete(`/api/v1/addresses/${addr.body.id}`).set(user.auth).expect(200);

    let code = '';
    const mailer = app.get(Mailer);
    mailer.use({ sendMail: async m => { code = / (\d{6}) là mã đặt lại/.exec(m.subject)![1]; } }, 'gui-thu@example.invalid');
    try { await api().post('/api/v1/auth/forgot-password').send({ email: user.email }).expect(200); }
    finally { mailer.use(undefined, ''); }
    const newPassword = randomUUID();
    await api().post('/api/v1/auth/reset-password')
      .send({ email: user.email, code, newPassword })
      .expect(200);
    await api().post('/api/v1/auth/login').send({ email: user.email, password: newPassword }).expect(200);
  }, 20000);

  it('enforces RBAC, seller SKU moderation, seller order fulfillment, warranties, and reviews', async () => {
    const admin = await registerAndLogin('Admin E2E');
    await grantRole(admin.id, 'admin');
    const sellerOwner = await registerAndLogin('Seller Owner');
    const buyer = await registerAndLogin('Buyer E2E');
    const otherSeller = await registerAndLogin('Other Seller');
    await grantRole(otherSeller.id, 'seller');

    // Register dual provider (seller + service) and verify via admin
    const prov = await api().post('/api/v1/providers').set(sellerOwner.auth).send({
      name: 'Shop E2E ' + randomUUID().slice(0, 6),
      city: 'TP. Ho Chi Minh',
      addressLine: '456 Nguyen Hue, Quan 1',
      isSeller: true,
      isServiceProvider: true,
      specialties: ['Laptop', 'PC'],
    }).expect(201);

    // Non-admin cannot verify
    await api().post(`/api/v1/admin/providers/${prov.body.id}/verify`).set(buyer.auth).expect(403);
    await api().post(`/api/v1/admin/providers/${prov.body.id}/verify`).set(admin.auth).expect(200);

    // Fetch categories & brands
    const cats = (await api().get('/api/v1/categories').expect(200)).body;
    const ramCat = cats.find((c: { code: string }) => c.code === 'RAM');
    const brand = 'BrandE2E-' + randomUUID().slice(0, 6);

    // Buyer cannot create SKU (TC-02)
    await api().post('/api/v1/products').set(buyer.auth).send({
      providerId: prov.body.id, categoryId: ramCat.id, brand,
      sku: 'FAIL-SKU', name: 'Unauthorized SKU', price: 100000,
    }).expect(403);

    // Seller creates SKU in pending -> admin approves -> seller adds inventory
    const sku = 'RAM-E2E-' + randomUUID().slice(0, 6);
    const prod = (await api().post('/api/v1/products').set(sellerOwner.auth).send({
      providerId: prov.body.id, categoryId: ramCat.id, brand,
      sku, name: 'RAM DDR4 16GB E2E', price: 950000, warrantyMonths: 24, status: 'pending',
      specifications: [{ name: 'Bus', value: '3200 MHz' }],
    }).expect(201)).body;

    await api().post(`/api/v1/admin/products/${prod.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${prod.id}/inventory`).set(sellerOwner.auth)
      .send({ onHand: 5, reason: 'initial_stock' }).expect(200)
      .expect(({ body }) => expect(body.available).toBe(5));

    // Seller uploads valid PNG product image and static /images/ route serves it
    const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const uploaded = (await api().post(`/api/v1/products/${prod.id}/image`).set(sellerOwner.auth)
      .attach('file', tinyPng, 'ram.png').expect(201)).body;
    expect(uploaded.imageUrl).toMatch(/^\/images\/products\/.*\.png$/);
    await api().get(uploaded.imageUrl).expect(200);

    // Buyer checks out product
    const cart = (await api().post('/api/v1/cart/items').set(buyer.auth)
      .send({ productId: prod.id, quantity: 1, price: 950000 }).expect(201)).body;
    const checkout = (await api().post('/api/v1/checkouts').set(buyer.auth)
      .set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Buyer E2E', phone: '0901234567', address: '123 Duong E2E, HCM', version: cart.version })
      .expect(201)).body;
    const orderId = checkout.orders[0].id;
    const orderItem = await db.order_items.findFirstOrThrow({ where: { order_id: orderId } });

    // Other seller cannot see this order (TC-08)
    await api().get(`/api/v1/seller/orders/${orderId}`).set(otherSeller.auth).expect(404);

    // Review before completion is rejected (BR-012)
    await api().post('/api/v1/reviews').set(buyer.auth)
      .send({ orderItemId: orderItem.id, rating: 5, comment: 'Too early' }).expect(409);

    // Seller fulfills order: pending -> confirmed -> processing -> shipping -> delivered
    for (const status of ['confirmed', 'processing', 'shipping', 'delivered']) {
      await api().post(`/api/v1/seller/orders/${orderId}/status`).set(sellerOwner.auth)
        .send({ status }).expect(200);
    }
    // Delivery completes the order and issues the warranty by itself (BR-042, TC-14)

    const warranties = (await api().get('/api/v1/warranties').set(buyer.auth).expect(200)).body;
    const warranty = warranties.find((w: { orderItemId: string }) => w.orderItemId === orderItem.id);
    expect(warranty).toBeTruthy();
    expect(warranty.active).toBe(true);

    // Submit warranty claim + review
    await api().post('/api/v1/warranty-requests').set(buyer.auth)
      .send({ warrantyId: warranty.id, description: 'RAM bị lỗi sau 1 tuần sử dụng' }).expect(201);
    await api().post('/api/v1/reviews').set(buyer.auth)
      .send({ orderItemId: orderItem.id, rating: 5, comment: 'Sản phẩm tốt' }).expect(201);

    // Check notifications
    const notif = (await api().get('/api/v1/notifications').set(buyer.auth).expect(200)).body;
    expect(notif.items.length).toBeGreaterThan(0);
  }, 30000);

  it('runs complete repair lifecycle, prevents competing double-booking (TC-06), and supports change requests (TC-10)', async () => {
    const admin = await registerAndLogin('Admin Repair');
    await grantRole(admin.id, 'admin');
    const owner = await registerAndLogin('Service Owner');
    const techUser = await registerAndLogin('Technician E2E');
    const cust1 = await registerAndLogin('Customer Repair 1');
    const cust2 = await registerAndLogin('Customer Repair 2');

    const prov = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Repair Center ' + randomUUID().slice(0, 6),
      city: 'Ha Noi',
      addressLine: '10 Cau Giay',
      isServiceProvider: true,
      specialties: ['Laptop'],
    }).expect(201)).body;
    await api().post(`/api/v1/admin/providers/${prov.id}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/providers/${prov.id}/members`).set(owner.auth)
      .send({ email: techUser.email, memberRole: 'staff' }).expect(201);
    const tech = (await api().post(`/api/v1/providers/${prov.id}/technicians`).set(owner.auth)
      .send({ userId: techUser.id, skills: ['Battery', 'Mainboard'] }).expect(201)).body;

    // Two customers with an accepted quote from the same provider
    const labor = (description: string, unitPrice: number) => [{ kind: 'labor', description, unitPrice, quantity: 1 }];
    const q1 = await oldRequest(db, cust1.id, [prov.id], labor('Công kiểm tra & thay pin', 150000));
    const q2 = await oldRequest(db, cust2.id, [prov.id], labor('Vệ sinh tra keo', 200000));
    const futureExpiry = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

    // Both race for the exact same technician slot -> exactly 1 succeeds (201) and 1 fails (409)! (TC-06)
    const { startAt, endAt } = vietnamSlot(2);
    const [b1, b2] = await Promise.all([
      api().post('/api/v1/appointments').set(cust1.auth).send({
        quotationId: q1.quotationId, technicianId: tech.id, startAt: startAt.toISOString(), endAt: endAt.toISOString(),
      }),
      api().post('/api/v1/appointments').set(cust2.auth).send({
        quotationId: q2.quotationId, technicianId: tech.id, startAt: startAt.toISOString(), endAt: endAt.toISOString(),
      }),
    ]);
    expect([b1.status, b2.status].sort()).toEqual([201, 409]);

    const winner = b1.status === 201 ? { cust: cust1, body: b1.body } : { cust: cust2, body: b2.body };
    const roId = winner.body.repairOrderId as string;
    await api().get('/api/v1/technician/dashboard').set(winner.cust.auth).expect(403);
    await api().get('/api/v1/technician/dashboard').set(techUser.auth).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ scheduled: 1, appointments: [{ repairOrderId: roId }] }));

    // Technician inspects and issues official quotation
    await api().post(`/api/v1/repair-orders/${roId}/inspect`).set(techUser.auth).send({
      inspectionResult: 'Pin chai còn 20%, mạch sạc bình thường',
      officialQuote: {
        terms: 'Thay pin mới chính hãng', warrantyTerms: '6 tháng', durationMinutes: 60,
        expiresAt: futureExpiry,
        items: [{ kind: 'labor', description: 'Công thay pin', unitPrice: 150000, quantity: 1 }],
      },
    }).expect(200);

    // Customer approves official quote -> repairing
    await api().post(`/api/v1/repair-orders/${roId}/approve-official`).set(winner.cust.auth)
      .send({ approved: true }).expect(200);

    // Technician creates change request -> customer approves
    const cr = (await api().post(`/api/v1/repair-orders/${roId}/change-requests`).set(techUser.auth).send({
      reason: 'Phát hiện quạt bám bụi cần vệ sinh thêm',
      items: [{ description: 'Vệ sinh quạt tản nhiệt', unitPrice: 100000, quantity: 1 }],
    }).expect(201)).body;
    await api().post(`/api/v1/change-requests/${cr.id}/approve`).set(winner.cust.auth)
      .send({ approved: true }).expect(200);

    // Testing -> Ready for acceptance -> Customer accepts -> Cash payment confirmed -> Completed + Warranty
    await api().post(`/api/v1/repair-orders/${roId}/ready-for-acceptance`).set(techUser.auth)
      .send({ testResult: 'Sạc đầy 100%, nhiệt độ ổn định' }).expect(200);
    const completed = (await api().post(`/api/v1/repair-orders/${roId}/complete`).set(winner.cust.auth)
      .send({ accepted: true }).expect(200)).body;
    expect(completed.total).toBe(250000);
    expect(completed.paymentId).toBeTruthy();

    await api().post(`/api/v1/payments/${completed.paymentId}/confirm-cash`).set(owner.auth)
      .send({ reference: 'CASH-' + randomUUID().slice(0, 8) }).expect(200);

    const finalOrder = (await api().get(`/api/v1/repair-orders/${roId}`).set(winner.cust.auth).expect(200)).body;
    expect(finalOrder.status).toBe('completed');

    // Service review succeeds after completion
    await api().post('/api/v1/reviews').set(winner.cust.auth)
      .send({ repairOrderId: roId, rating: 5, comment: 'Sửa nhanh, minh bạch' }).expect(201);
  }, 30000);

  it('supports atomic purchase+install bundle (UC-06/TC-12) and AI conversation ownership (BR-021)', async () => {
    const admin = await registerAndLogin('Admin Bundle');
    await grantRole(admin.id, 'admin');
    const owner = await registerAndLogin('Bundle Owner');
    const techUser = await registerAndLogin('Bundle Tech');
    const cust1 = await registerAndLogin('Bundle Cust 1');
    const cust2 = await registerAndLogin('Bundle Cust 2');

    // Dual seller + service provider
    const prov = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Dual Shop ' + randomUUID().slice(0, 6),
      city: 'TP. Ho Chi Minh',
      addressLine: '99 Vo Van Tan',
      isSeller: true,
      isServiceProvider: true,
      specialties: ['Laptop'],
    }).expect(201)).body;
    await api().post(`/api/v1/admin/providers/${prov.id}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/providers/${prov.id}/members`).set(owner.auth)
      .send({ email: techUser.email, memberRole: 'staff' }).expect(201);
    const tech = (await api().post(`/api/v1/providers/${prov.id}/technicians`).set(owner.auth)
      .send({ userId: techUser.id, skills: ['SSD'] }).expect(201)).body;

    const cats = (await api().get('/api/v1/categories').expect(200)).body;
    const ssdCat = cats.find((c: { code: string }) => c.code === 'SSD');
    const brand = 'DellBundle-' + randomUUID().slice(0, 6);
    const model = (await api().post('/api/v1/admin/device-models').set(admin.auth).send({
      deviceType: 'laptop', brand,
      model: 'Latitude 5420 ' + randomUUID().slice(0, 4), sourceRef: 'OEM-SPEC-5420',
    }).expect(201)).body;

    const prod = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: ssdCat.id, brand,
      sku: 'SSD-BND-' + randomUUID().slice(0, 6), name: 'SSD NVMe 512GB Bundle',
      price: 1100000, warrantyMonths: 36, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${prod.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${prod.id}/inventory`).set(owner.auth).send({ onHand: 2 }).expect(200);
    await api().post('/api/v1/admin/compatibility').set(admin.auth).send({
      productId: prod.id, deviceModelId: model.id, status: 'verified', sourceRef: 'OEM-SPEC-5420',
    }).expect(201);
    await api().post(`/api/v1/providers/${prov.id}/service-prices`).set(owner.auth).send({
      categoryId: ssdCat.id, serviceName: 'Lắp SSD NVMe', laborMin: 120000, laborMax: 150000, inspectionFee: 15000, sourceRef: 'SHOP-PRICE',
    }).expect(201);

    const { startAt, endAt } = vietnamSlot(3);
    const payload = {
      productId: prod.id, deviceModelId: model.id, quantity: 1, seenPrice: 1100000, laborFee: 120000, inspectionFee: 15000,
      technicianId: tech.id, startAt: startAt.toISOString(), endAt: endAt.toISOString(),
      recipient: 'Bundle Buyer', phone: '0909888777', address: '88 Tran Hung Dao', city: 'TP. Ho Chi Minh',
    };

    for (const change of [{ laborFee: 1 }, { inspectionFee: 0 }]) {
      await api().post('/api/v1/bundles/purchase-and-install').set(cust1.auth)
        .set('Idempotency-Key', randomUUID()).send({ ...payload, ...change }).expect(409);
    }
    // Rejected previews must not hold inventory or book the slot.
    const b1 = (await api().post('/api/v1/bundles/purchase-and-install').set(cust1.auth)
      .set('Idempotency-Key', randomUUID()).send(payload).expect(201)).body;
    expect(b1.partTotal).toBe(1100000);
    expect(b1.laborTotal).toBe(120000);
    expect(b1.inspectionFee).toBe(15000);
    expect(b1.grandTotal).toBe(1235000);
    const billed = linesOf((await db.repair_orders.findUniqueOrThrow({ where: { id: b1.repairOrderId } })).items);
    expect(billed.map(item => item.unit_price).sort((a,b) => a-b)).toEqual([0, 15000, 120000]);

    // Second bundle on exact same slot MUST fail (409) AND NOT hold the remaining 1 unit of stock (TC-12)!
    await api().post('/api/v1/bundles/purchase-and-install').set(cust2.auth)
      .set('Idempotency-Key', randomUUID()).send(payload).expect(409);
    const liveProd = (await api().get(`/api/v1/products/${prod.id}`).expect(200)).body;
    expect(liveProd.available).toBe(1);
    await api().post(`/api/v1/appointments/${b1.appointmentId}/cancel`).set(cust1.auth).expect(200);
    await api().get(`/api/v1/products/${prod.id}`).expect(200)
      .expect(({ body }) => expect(body.available).toBe(2));
    expect(await db.payments.findFirstOrThrow({ where: { checkout_group_id: b1.checkoutId } }))
      .toMatchObject({ status: 'expired' });

    // AI conversation isolation (BR-021)
    const conv = (await api().post('/api/v1/ai/conversations').set(cust1.auth)
      .send({ deviceModelId: model.id, deviceDescription: 'Laptop không nhận SSD' }).expect(201)).body;
    await api().get(`/api/v1/ai/conversations/${conv.id}`).set(cust1.auth).expect(200);
    await api().get(`/api/v1/ai/conversations/${conv.id}`).set(cust2.auth).expect(404);

    // AI guided mini-order workflow (Human-in-the-Loop preview -> confirm with receipt in conversation)
    const preview = (await api().post('/api/v1/ai/workflows/preview-order').set(cust2.auth).send({
      productId: prod.id, quantity: 1, paymentMethod: 'cod',
      recipient: 'AI Buyer', phone: '0901112233', address: '12 Nguyen Trai, Q1, HCM',
    }).expect(200)).body;
    expect(preview.requiresUserConfirmation).toBe(true);
    expect(preview.total).toBe(1100000);
    expect(preview.confirmationHash).toMatch(/^[a-f0-9]{64}$/);

    // Rejects stale/mismatched confirmationHash
    await api().post('/api/v1/ai/workflows/confirm-order').set(cust2.auth)
      .set('Idempotency-Key', randomUUID()).send({
        productId: prod.id, quantity: 1, paymentMethod: 'cod',
        recipient: 'AI Buyer', phone: '0901112233', address: '12 Nguyen Trai, Q1, HCM',
        confirmationHash: '0'.repeat(64),
      }).expect(409);

    // Valid confirm creates order + payment + idempotent replay
    const aiConv2 = (await api().post('/api/v1/ai/conversations').set(cust2.auth)
      .send({ deviceModelId: model.id }).expect(201)).body;
    const orderKey = randomUUID();
    const confirmed = (await api().post('/api/v1/ai/workflows/confirm-order').set(cust2.auth)
      .set('Idempotency-Key', orderKey).send({
        productId: prod.id, quantity: 1, paymentMethod: 'cod',
        recipient: 'AI Buyer', phone: '0901112233', address: '12 Nguyen Trai, Q1, HCM',
        confirmationHash: preview.confirmationHash, conversationId: aiConv2.id,
      }).expect(201)).body;
    expect(confirmed.amount).toBe(1100000);
    expect(confirmed.orderId).toBeTruthy();

    // The shop hears about a cash order at once, and about an online one only when it is paid.
    const told = (resource_id: string) => db.notifications.count({ where: { kind: 'order_new', resource_id } });
    expect(await told(confirmed.orderId)).toBeGreaterThan(0);
    const online = { productId: prod.id, quantity: 1, paymentMethod: 'vnpay_sandbox', recipient: 'AI Buyer', phone: '0901112233', address: '12 Nguyen Trai, Q1, HCM' };
    const seen = (await api().post('/api/v1/ai/workflows/preview-order').set(cust2.auth).send(online).expect(200)).body;
    const unpaid = (await api().post('/api/v1/ai/workflows/confirm-order').set(cust2.auth).set('Idempotency-Key', randomUUID())
      .send({ ...online, confirmationHash: seen.confirmationHash }).expect(201)).body;
    expect(await told(unpaid.orderId)).toBe(0);

    // Replay returns same checkoutId without double-charging
    const replayed = (await api().post('/api/v1/ai/workflows/confirm-order').set(cust2.auth)
      .set('Idempotency-Key', orderKey).send({
        productId: prod.id, quantity: 1, paymentMethod: 'cod',
        recipient: 'AI Buyer', phone: '0901112233', address: '12 Nguyen Trai, Q1, HCM',
        confirmationHash: preview.confirmationHash, conversationId: aiConv2.id,
      }).expect(201)).body;
    expect(replayed.checkoutId).toBe(confirmed.checkoutId);
    expect(replayed.replay).toBe(true);

    // Conversation logged the confirmed mini-order receipt
    const thread = (await api().get(`/api/v1/ai/conversations/${aiConv2.id}`).set(cust2.auth).expect(200)).body;
    expect(thread.messages.some((m: { content: string }) => m.content.includes('Đã tạo đơn #'))).toBe(true);

    // Product comparison (FR-017), alternatives (FR-050), smart suggestions & admin AI metrics
    const prod2 = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: ssdCat.id, brand,
      sku: 'SSD-ALT-' + randomUUID().slice(0, 6), name: 'SSD NVMe 512GB Value',
      price: 980000, warrantyMonths: 60, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${prod2.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${prod2.id}/inventory`).set(owner.auth).send({ onHand: 4 }).expect(200);
    await api().post('/api/v1/admin/compatibility').set(admin.auth).send({
      productId: prod2.id, deviceModelId: model.id, status: 'verified', sourceRef: 'OEM-SPEC-5420',
    }).expect(201);

    const alts = (await api().get(`/api/v1/ai/recommendations/alternatives/${prod.id}?deviceModelId=${model.id}`).expect(200)).body;
    expect(alts.alternatives.some((a: { id: string }) => a.id === prod2.id)).toBe(true);

    const cmp = (await api().get(`/api/v1/products/compare?ids=${prod.id},${prod2.id}`).expect(200)).body;
    expect(cmp.products).toHaveLength(2);

    const bundlePrev = (await api().post('/api/v1/ai/workflows/preview-bundle').set(cust2.auth).send({
      productId: prod2.id, deviceModelId: model.id, quantity: 1,
    }).expect(200)).body;
    expect(bundlePrev.grandTotal).toBe(980000 + 120000 + 15000);
    expect(bundlePrev.estimatedGrandTotalMax).toBe(980000 + 150000 + 15000);

    await api().get(`/api/v1/ai/suggestions/smart?deviceModelId=${model.id}&city=Ho%20Chi%20Minh`)
      .set(cust2.auth).expect(200);

    const metrics = (await api().get('/api/v1/ai/admin/metrics').set(admin.auth).expect(200)).body;
    expect(metrics.conversations).toBeGreaterThanOrEqual(2);
  }, 35000);
});
