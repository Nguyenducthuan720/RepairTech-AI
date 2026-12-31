import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { ExpiryService } from '../src/modules/platform/expiry.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { vietnamSlot } from './slots';

type User = { id: string; auth: { Authorization: string } };
const DAY = 86400_000;
const PHONE = '09' + String(Date.now()).slice(-8);
const dayFromNow = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * DAY).toISOString().slice(0, 10);

describe('Warranty management, public lookup and favorites', () => {
  let app: INestApplication;
  let db: PrismaService;
  let admin: User, owner: User, stranger: User, customer: User;
  let shopId: string, productId: string, orderId: string, warrantyId: string;
  const api = () => request(app.getHttpServer());

  async function user(fullName: string, role?: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    if (role) {
      await db.users.update({ where: { id: body.id }, data: { roles: ['customer', role] } });
    }
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }
  async function shop(boss: User, name: string) {
    const { body } = await api().post('/api/v1/providers').set(boss.auth)
      .send({ name, city: 'Ha Noi', addressLine: '10 Cau Giay', isSeller: true, isServiceProvider: true }).expect(201);
    await api().post(`/api/v1/admin/providers/${body.id}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/providers/${body.id}/technicians`).set(boss.auth).send({ userId: boss.id, skills: ['Laptop'] }).expect(201);
    return body.id as string;
  }
  const claim = (id = warrantyId) => api().post('/api/v1/warranty-requests').set(customer.auth).send({ warrantyId: id, description: 'Ổ không nhận' });
  const step = (id: string, body: object, as = owner) => api().patch(`/api/v1/warranty-requests/${id}`).set(as.auth).send({ resolution: 'Ghi chú', ...body });
  const lookup = (code: string, phone: string) => api().post('/api/v1/lookup').send({ code, phone });
  const told = (who: User, kind: string, id: string) => db.notifications.count({ where: { user_id: who.id, kind, resource_id: id } });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    [admin, owner, stranger, customer] = [await user('Admin BH', 'admin'), await user('Chu tiem BH'), await user('Tiem khac'), await user('Khach Bao Hanh')];
    shopId = await shop(owner, 'Tiem bao hanh');
    await shop(stranger, 'Tiem khac');
    const category = await db.categories.findFirstOrThrow({ where: { code: 'SSD' } });
    productId = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: shopId, categoryId: category.id, brand: 'QA', sku: 'BH-' + randomUUID().slice(0, 8),
      name: 'SSD bao hanh', description: 'SSD', price: 500000, warrantyMonths: 12, status: 'pending',
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/products/${productId}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${productId}/inventory`).set(owner.auth).send({ onHand: 9 }).expect(200);
    await api().post('/api/v1/cart/items').set(customer.auth).send({ productId, quantity: 1, price: 500000 }).expect(201);
    const { version } = (await api().get('/api/v1/cart').set(customer.auth)).body;
    orderId = (await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Khach', phone: PHONE, address: '12 Tran Phu, Ha Noi', version }).expect(201)).body.orders[0].id;
    for (const status of ['confirmed', 'processing', 'shipping', 'delivered']) {
      await api().post(`/api/v1/seller/orders/${orderId}/status`).set(owner.auth).send({ status }).expect(200);
    }
    warrantyId = (await db.warranties.findFirstOrThrow({ where: { order_items: { order_id: orderId } } })).id;
  }, 40000);
  afterAll(async () => { await app?.close(); });

  it('names the product and shop on the certificate, and keeps every step of a claim (BR-068)', async () => {
    const id = (await claim().expect(201)).body.id as string;
    await step(id, { status: 'accepted', dueOn: dayFromNow(-1) }).expect(400);
    await step(id, { status: 'accepted', dueOn: '2027-02-31' }).expect(400);
    await step(id, { status: 'accepted', dueOn: dayFromNow(3) }, stranger).expect(403);
    await step(id, { status: 'accepted', dueOn: dayFromNow(3) }).expect(200);
    await step(id, { status: 'accepted' }).expect(400);
    await step(id, { status: 'accepted', dueOn: dayFromNow(5) }).expect(200);
    await step(id, { status: 'ready' }).expect(400);
    await step(id, { status: 'ready', outcome: 'replaced' }).expect(200);
    await claim().expect(409);
    await step(id, { status: 'resolved' }).expect(200).expect(({ body }) => expect(body.outcome).toBe('replaced'));

    const [card] = (await api().get('/api/v1/warranties').set(customer.auth).expect(200)).body;
    expect(card).toMatchObject({ code: 'BH-' + warrantyId.slice(0, 8).toUpperCase(), subject: 'SSD bao hanh', shop: { name: 'Tiem bao hanh', address: '10 Cau Giay, Ha Noi' } });
    expect(card.requests[0].steps.map((s: { status: string; dueOn: string | null }) => [s.status, s.dueOn]))
      .toEqual([['accepted', dayFromNow(3)], ['accepted', dayFromNow(5)], ['ready', null], ['resolved', null]]);
    const notices = await db.notifications.findMany({ where: { user_id: customer.id, kind: 'warranty_updated' }, orderBy: { created_at: 'asc' } });
    expect(notices.map(n => n.body).join()).toMatch(/Hẹn trả ngày.*dời ngày hẹn.*mời bạn nhận lại.*Đổi mới/s);
  }, 20000);

  it('leaves approval to managers and administrators, and lets administrators search every shop (BR-090)', async () => {
    const clerk = await user('Nhan vien quay');
    const { email } = await db.users.findUniqueOrThrow({ where: { id: clerk.id } });
    await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email, memberRole: 'staff' }).expect(201);
    const id = (await claim().expect(201)).body.id as string;
    await step(id, { status: 'accepted', dueOn: dayFromNow(2) }, clerk).expect(403);
    await step(id, { status: 'rejected' }, clerk).expect(403);
    const seen = (await api().get('/api/v1/warranty-requests').set(admin.auth).expect(200)).body.find((r: { id: string }) => r.id === id);
    expect(seen).toMatchObject({ shopName: 'Tiem bao hanh', terms: expect.any(String), otherClaims: 1, startsAt: expect.any(String) });
    await step(id, { status: 'accepted', dueOn: dayFromNow(5) }, admin).expect(200);
    expect(await told(owner, 'warranty_by_admin', id)).toBe(1);
    await step(id, { status: 'ready', outcome: 'repaired' }, clerk).expect(200);
    await step(id, { status: 'resolved' }, clerk).expect(200);
    const { events } = await db.claims.findUniqueOrThrow({ where: { id } });
    expect((events as { by: string }[]).map(s => s.by)).toEqual(['admin', 'shop', 'shop']);

    const all = (as: User) => api().get(`/api/v1/admin/warranties?q=BH-${warrantyId.slice(0, 8)}`).set(as.auth);
    await all(owner).expect(403);
    expect((await all(admin).expect(200)).body.items).toEqual([expect.objectContaining({ id: warrantyId, shopName: 'Tiem bao hanh', customerPhone: PHONE })]);
    await api().patch(`/api/v1/admin/warranties/${warrantyId}`).set(owner.auth).send({ serialNumber: 'SN-90001' }).expect(403);
    await api().patch(`/api/v1/admin/warranties/${warrantyId}`).set(admin.auth).send({ serialNumber: 'sn-90001' }).expect(200);
  }, 20000);

  it('lets a shop search only the certificates it issued (FR-096)', async () => {
    const list = (query: string, as = owner) => api().get(`/api/v1/providers/${shopId}/warranties${query}`).set(as.auth);
    await list('', stranger).expect(403);
    await list('', customer).expect(403);
    const code = 'BH-' + warrantyId.slice(0, 8).toUpperCase();
    for (const q of [code, '%23' + code, 'ssd bao', 'khach bao hanh', PHONE]) {
      const { body } = await list('?q=' + q).expect(200);
      expect(body.items).toEqual([expect.objectContaining({ id: warrantyId, code, customerPhone: PHONE, active: true })]);
    }
    expect((await list("?q=%25'").expect(200)).body.items).toEqual([]);
    expect((await list('?state=expired').expect(200)).body).toMatchObject({ total: 0, counts: { all: 1, active: 1, expiring: 0, expired: 0 } });
  }, 20000);

  it('looks up by code and phone together, without personal data (BR-069)', async () => {
    const code = 'BH-' + warrantyId.slice(0, 8).toUpperCase();
    const { body } = await lookup(' ' + code.toLowerCase(), '+84' + PHONE.slice(1)).expect(200);
    expect(body).toEqual([expect.objectContaining({ type: 'warranty', code, subject: 'SSD bao hanh', active: true, claim: { status: 'resolved', dueOn: dayFromNow(5) } })]);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`Khach|Tran Phu|500000|${PHONE}`));
    const order = (await lookup('DH-' + orderId.slice(0, 8), PHONE).expect(200)).body;
    expect(order).toEqual([expect.objectContaining({ type: 'order', status: 'completed', items: ['SSD bao hanh × 1'] })]);
    expect(JSON.stringify(order)).not.toMatch(/Khach|Tran Phu|500000/);
    await lookup("BH-1' OR 1", PHONE).expect(400);
    await lookup('DH-' + warrantyId.slice(0, 8), PHONE).expect(404);

    const other = randomUUID().slice(0, 8);
    for (let i = 0; i < 10; i++) await lookup(other, '0911' + String(100000 + i)).expect(404);
    await lookup(other, '0911999999').expect(429);
    await lookup(code, PHONE).expect(200); // others are not locked out
  }, 20000);

  it('lists certificates by phone alone, masked and limited (BR-075)', async () => {
    const byPhone = (phone: string) => api().post('/api/v1/lookup').send({ phone });
    const { body } = await byPhone('+84 ' + PHONE.slice(1)).expect(200);
    expect(body).toEqual([expect.objectContaining({ type: 'warranty', kind: 'part', subject: 'SSD bao hanh', active: true,
      code: 'BH-' + warrantyId.slice(0, 4).toUpperCase() + '••••', shop: { name: 'Tiem bao hanh', address: '10 Cau Giay, Ha Noi' } })]);
    expect(body[0]).not.toHaveProperty('terms');
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`Khach|Tran Phu|500000|${PHONE}|${warrantyId.slice(0, 8)}`, 'i'));
    await byPhone('abc').expect(400);
    const unknown = '0922' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    for (let i = 0; i < 10; i++) await byPhone(unknown).expect(404);
    await byPhone(unknown).expect(429);
    await byPhone(PHONE).expect(200);
  }, 20000);

  it('keeps the booking phone for later lookups without replacing a saved one (BR-077)', async () => {
    const guest = await user('Khach dat lich');
    let day = 10;
    const book = (contactPhone: string) => api().post('/api/v1/services/book').set(guest.auth)
      .send({ serviceType: 'REPAIR', deviceDescription: 'Dell XPS', notes: 'Pin nhanh hết', providerId: shopId, visitAt: vietnamSlot(day++, 30).startAt.toISOString(), contactPhone });
    const phone = async () => (await db.users.findUniqueOrThrow({ where: { id: guest.id } })).phone;
    await book('12').expect(400);
    await book('0933111222').expect(201);
    expect(await phone()).toBe('0933111222');
    await book('0933111333').expect(201);
    expect(await phone()).toBe('0933111222');
  }, 20000);

  it('warns once before cover ends and chases late claims once (BR-070)', async () => {
    const run = () => app.get(ExpiryService).remindWarranties();
    // The API role cannot backdate rows, so a certificate near its end is inserted instead.
    const { order_item_id } = await db.warranties.findUniqueOrThrow({ where: { id: warrantyId } });
    const near = await db.warranties.create({ data: { customer_id: customer.id, order_item_id, terms: 'QA',
      starts_at: new Date(Date.now() - 60 * DAY), ends_at: new Date(Date.now() + 5 * DAY) } });
    const waiting = (await claim(near.id).expect(201)).body.id as string;
    await run();
    await run();
    expect(await told(customer, 'warranty_expiring', near.id)).toBe(1);
    expect(await told(customer, 'warranty_expiring', warrantyId)).toBe(0);
    expect(await told(owner, 'warranty_waiting', waiting)).toBe(0);

    await step(waiting, { status: 'accepted', dueOn: dayFromNow(0) }).expect(200);
    await run();
    expect(await told(owner, 'warranty_late', waiting)).toBe(0);
    await db.claims.update({ where: { id: waiting }, data: { due_on: new Date(dayFromNow(-1)) } });
    await run();
    await run();
    expect([await told(owner, 'warranty_late', waiting), await told(admin, 'warranty_late', waiting)]).toEqual([1, 1]);
    const seen = (await api().get('/api/v1/warranty-requests').set(admin.auth).expect(200)).body.find((r: { id: string }) => r.id === waiting);
    expect(seen).toMatchObject({ late: true, shopName: 'Tiem bao hanh' });
  }, 20000);

  it('keeps favorites per customer and hides products no longer on sale (BR-071)', async () => {
    const mine = async (who = customer) => (await api().get('/api/v1/favorites').set(who.auth).expect(200)).body.map((p: { id: string }) => p.id);
    await api().get('/api/v1/favorites').expect(401);
    await api().put(`/api/v1/favorites/${randomUUID()}`).set(customer.auth).expect(404);
    for (let i = 0; i < 2; i++) await api().put(`/api/v1/favorites/${productId}`).set(customer.auth).expect(204);
    expect(await mine()).toEqual([productId]);
    expect(await mine(stranger)).toEqual([]);
    await db.products.update({ where: { id: productId }, data: { status: 'archived' } });
    expect(await mine()).toEqual([]);
    await db.products.update({ where: { id: productId }, data: { status: 'published' } });
    await api().delete(`/api/v1/favorites/${productId}`).set(customer.auth).expect(204);
    expect(await mine()).toEqual([]);
  }, 20000);
});
