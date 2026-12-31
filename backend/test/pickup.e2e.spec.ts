import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { ExpiryService } from '../src/modules/platform/expiry.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { vietnamSlot } from './slots';

type User = { id: string; email: string; auth: { Authorization: string } };
const AREA = 'Cầu Giấy';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);

describe('The shop fetches the device and brings it back', () => {
  let app: INestApplication;
  let db: PrismaService;
  let [admin, owner, tech, clerk, outsider]: User[] = [];
  let shopId: string;
  const api = () => request(app.getHttpServer());
  const post = (path: string, who: User, body: object = {}) => api().post(`/api/v1/${path}`).set(who.auth).send(body);

  async function user(fullName: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }
  const settings = (body: object) => api().patch(`/api/v1/providers/${shopId}`).set(owner.auth).send(body);
  const windows = async (day: number) => (await api().get(`/api/v1/providers/${shopId}/collect-windows?date=${date(day)}`).expect(200)).body.windows as { from: string; to: string }[];
  const date = (day: number) => vietnamSlot(day, 30, 12).startAt.toISOString().slice(0, 10);
  const book = (who: User, visitAt: string, body: object = {}) => post('services/book', who, {
    serviceType: 'REPAIR', deviceDescription: 'Dell XPS 13', notes: 'Không lên nguồn', providerId: shopId, contactPhone: '0912345678',
    visitAt, pickup: { area: AREA, address: '12 Trần Thái Tông' }, ...body,
  });
  const collect = (id: string, who: User, photos = 1, file = JPEG) => {
    const req = api().post(`/api/v1/repair-orders/${id}/collect`).set(who.auth).field('condition', 'Xước nắp. Phụ kiện: sạc').field('serialNumber', 'sn-777');
    for (let i = 0; i < photos; i++) req.attach('photos', file, { filename: 'may.jpg', contentType: 'image/jpeg' });
    return req;
  };
  const row = (id: string) => db.repair_orders.findUniqueOrThrow({ where: { id } });
  const fees = async (id: string) => ((await row(id)).items as { trip?: string; unit_price: number }[]).filter(l => l.trip).map(l => [l.trip, l.unit_price]);
  const quote = (unitPrice: number) => ({
    items: [{ kind: 'labor', description: 'Thay IC nguồn', unitPrice, quantity: 1 }], terms: 'Giá sau kiểm tra', warrantyTerms: '3 tháng',
    durationMinutes: 60, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const call = (id: string, answer: string, unitPrice = 500_000, body: object = {}) => post(`repair-orders/${id}/price-call`, clerk, {
    inspectionResult: 'Hỏng nguồn', answer, ...(answer === 'unreached' ? {} : { calledAt: new Date().toISOString() }),
    ...(answer === 'declined' ? {} : { officialQuote: quote(unitPrice), pickupAt: vietnamSlot(25, 30, 10).startAt.toISOString() }), ...body,
  });
  /** Books, sends the clerk and takes the device to the shop. */
  async function inShop(day: number) {
    const customer = await user('Khách');
    const [first] = await windows(day);
    const id = (await book(customer, first.from).expect(201)).body.visit.repairOrderId as string;
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(200);
    await collect(id, clerk).expect(200);
    await post(`repair-orders/${id}/start-inspection`, tech).expect(200);
    return { customer, id };
  }
  const fixed = async (id: string) => {
    await post(`repair-orders/${id}/ready-for-acceptance`, tech, { testResult: 'Chạy tốt' }).expect(200);
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(200);
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    [admin, owner, tech, clerk, outsider] = await Promise.all(['QT', 'Chủ', 'Thợ', 'NV', 'Người lạ'].map(user));
    await db.users.update({ where: { id: admin.id }, data: { roles: ['customer', 'admin'] } });
    shopId = (await post('providers', owner, {
      name: 'Lấy máy ' + randomUUID().slice(0, 6), city: 'Hà Nội', addressLine: '10 Cầu Giấy', isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body.id;
    await post(`admin/providers/${shopId}/verify`, admin).expect(200);
    for (const member of [clerk, tech]) await post(`providers/${shopId}/members`, owner, { email: member.email, memberRole: 'staff' }).expect(201);
    await post(`providers/${shopId}/technicians`, owner, { userId: tech.id, skills: ['Nguồn'] }).expect(201);
  }, 30000);
  afterAll(() => app.close());

  it('is offered only where the shop travels, with its fee shown', async () => {
    const customer = await user('Khách A');
    expect(await windows(1)).toEqual([]);
    await book(customer, vietnamSlot(1, 30, 9).startAt.toISOString()).expect(400);
    await settings({ pickupAreas: [AREA, ' ' + AREA], pickupFee: 30_000, pickupFreeFrom: 1_000_000 }).expect(200);
    const { body } = await api().get(`/api/v1/providers/${shopId}`).expect(200);
    expect(body.pickup).toEqual({ areas: [AREA], fee: 30_000, freeFrom: 1_000_000 });
    const [first] = await windows(1);
    expect(new Date(first.to).getTime() - new Date(first.from).getTime()).toBe(120 * 60_000);
    await book(customer, first.from, { pickup: { area: 'Sóc Sơn', address: '12 Trần Thái Tông' } }).expect(400);
    await book(customer, first.from, { contactPhone: undefined }).expect(400);
    await book(customer, new Date(new Date(first.from).getTime() + 30 * 60_000).toISOString()).expect(400);
    const booked = (await book(customer, first.from).expect(201)).body;
    expect(await db.repair_requests.findUniqueOrThrow({ where: { id: booked.id } })).toMatchObject({
      service_mode: 'pickup', visit_address: '12 Trần Thái Tông, Cầu Giấy, Hà Nội', contact_phone: '0912345678' });
    await book(customer, first.from).expect(409);
    for (const name of ['B', 'C']) await book(await user(name), first.from).expect(201);
    expect((await windows(1)).some(w => w.from === first.from)).toBe(false); // three trips fill a window
    await book(await user('D'), first.from).expect(409);
  }, 30000);

  it('records who took the device, its condition and photos', async () => {
    const customer = await user('Khách E');
    const [first] = await windows(2);
    const id = (await book(customer, first.from).expect(201)).body.visit.repairOrderId;
    await collect(id, clerk).expect(409); // nobody was sent
    await post(`repair-orders/${id}/courier`, outsider, { userId: outsider.id }).expect(403);
    for (const wrong of [outsider, tech]) await post(`repair-orders/${id}/courier`, clerk, { userId: wrong.id }).expect(400);
    const { body: couriers } = await api().get(`/api/v1/providers/${shopId}/couriers`).set(clerk.auth).expect(200);
    expect(couriers.map((c: { fullName: string }) => c.fullName).sort()).toEqual(['Chủ', 'NV']);
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(200);
    await collect(id, tech).expect(403);
    await collect(id, clerk, 0).expect(400);
    await collect(id, clerk, 1, Buffer.from('<script>alert(1)</script>')).expect(400);
    await collect(id, clerk, 2).expect(200);
    await collect(id, clerk).expect(409);
    expect(await row(id)).toMatchObject({ status: 'collected', visit_status: 'in_progress', courier_id: clerk.id });
    const receipt = (await api().get(`/api/v1/repair-orders/${id}/receipt`).set(customer.auth).expect(200)).body;
    expect(receipt).toMatchObject({ receivedBy: 'NV', photos: 2, serialNumber: 'SN-777', collectedFrom: '12 Trần Thái Tông, Cầu Giấy, Hà Nội' });
    const photo = await api().get(`/api/v1/repair-orders/${id}/photos/1`).set(customer.auth).expect(200);
    expect(photo.headers['content-type']).toContain('image/jpeg');
    expect(Buffer.compare(photo.body, JPEG)).toBe(0);
    await api().get(`/api/v1/repair-orders/${id}/photos/1`).set(outsider.auth).expect(403);
    await api().get(`/api/v1/repair-orders/${id}/photos/9`).set(customer.auth).expect(404);
    await post(`appointments/${id}/cancel`, customer).expect(409); // the device is already with the shop
    await post(`providers/${shopId}/visits/${id}/receive`, clerk).expect(200); // back at the shop
    expect(await row(id)).toMatchObject({ status: 'inspecting', courier_id: null });
  }, 30000);

  it('charges both trips, and a manager confirms the cash a clerk took', async () => {
    const { customer, id } = await inShop(3);
    await call(id, 'agreed', 500_000, { calledAt: undefined }).expect(400);
    await call(id, 'agreed', 500_000, { calledAt: '2030-01-01T00:00:00Z' }).expect(400);
    await call(id, 'agreed').expect(200);
    expect((await row(id)).called_at).toBeInstanceOf(Date);
    expect(await fees(id)).toEqual([['collect', 30_000], ['return', 30_000]]);
    await fixed(id);
    await post(`repair-orders/${id}/complete`, customer, { accepted: true }).expect(409);
    await post(`repair-orders/${id}/deliver`, tech, { payment: 'cash' }).expect(403);
    expect((await post(`repair-orders/${id}/deliver`, clerk, { payment: 'cash' }).expect(200)).body.status).toBe('awaiting_settlement');
    const payment = await db.payments.findFirstOrThrow({ where: { repair_order_id: id } });
    expect(payment).toMatchObject({ amount: 560_000n, taken_by: clerk.id, taken_at: expect.any(Date) });
    expect(await db.warranties.count({ where: { repair_order_id: id } })).toBe(0);
    await post(`payments/${payment.id}/confirm-cash`, clerk).expect(403);
    await post(`payments/${payment.id}/confirm-cash`, owner).expect(200);
    expect((await row(id)).status).toBe('completed');
    expect(await db.warranties.count({ where: { repair_order_id: id } })).toBe(1);
  }, 30000);

  it('makes the trips free for a large repair, and lets the customer collect it instead', async () => {
    const { customer, id } = await inShop(4);
    await call(id, 'agreed', 1_200_000).expect(200);
    expect(await fees(id)).toEqual([['collect', 0], ['return', 0]]);
    await post(`repair-orders/${id}/return-mode`, outsider, { home: false }).expect(403);
    await post(`repair-orders/${id}/return-mode`, customer, { home: false }).expect(200);
    expect(await fees(id)).toEqual([['collect', 0]]);
    await post(`repair-orders/${id}/ready-for-acceptance`, tech, { testResult: 'Chạy tốt' }).expect(200);
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(409);
    await post(`repair-orders/${id}/hand-over`, owner).expect(200);
    expect((await row(id)).status).toBe('completed');
  }, 30000);

  it('charges only the trips when the customer turns the repair down', async () => {
    const { customer, id } = await inShop(5);
    await call(id, 'declined').expect(200);
    expect(await row(id)).toMatchObject({ status: 'awaiting_acceptance', return_home: true });
    expect(await fees(id)).toEqual([['collect', 30_000], ['return', 30_000]]);
    await post(`repair-orders/${id}/complete`, customer, { accepted: false, reason: 'Còn lỗi' }).expect(409);
    await post(`repair-orders/${id}/courier`, owner, { userId: owner.id }).expect(200);
    await post(`repair-orders/${id}/deliver`, owner, { payment: 'cash' }).expect(200);
    expect(await db.payments.findFirstOrThrow({ where: { repair_order_id: id } })).toMatchObject({ amount: 60_000n, status: 'paid' });
    expect((await row(id)).status).toBe('completed');
    expect(await db.warranties.count({ where: { repair_order_id: id } })).toBe(0);
  }, 30000);

  it('leaves the bill for online payment when the customer wants that', async () => {
    const { customer, id } = await inShop(6);
    await call(id, 'unreached').expect(200);
    await post(`repair-orders/${id}/approve-official`, customer, { approved: true }).expect(200);
    await fixed(id);
    await post(`repair-orders/${id}/deliver`, clerk, { payment: 'online' }).expect(200);
    const payment = await db.payments.findFirstOrThrow({ where: { repair_order_id: id } });
    expect(payment).toMatchObject({ status: 'unpaid', taken_by: null, amount: 560_000n });
    expect((await row(id)).status).toBe('awaiting_settlement');
  }, 30000);

  it('records a missed trip without a charge and books another window', async () => {
    const customer = await user('Khách F');
    const [first, second] = await windows(7);
    const id = (await book(customer, first.from).expect(201)).body.visit.repairOrderId;
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(200);
    await post(`repair-orders/${id}/trip-missed`, clerk).expect(409); // the window has not begun
    const past = new Date(Date.now() - 3 * 3_600_000);
    await db.repair_orders.update({ where: { id }, data: { collect_from: past } });
    await app.get(ExpiryService).followVisits(new Date());
    await app.get(ExpiryService).followVisits(new Date());
    expect(await db.notifications.count({ where: { kind: 'visit_late', resource_id: id, user_id: owner.id } })).toBe(1);
    expect((await row(id)).status).toBe('scheduled'); // never closed by itself
    await post(`repair-orders/${id}/trip-missed`, clerk).expect(200);
    expect(await row(id)).toMatchObject({ status: 'scheduled', courier_id: null, missed_at: expect.any(Date) });
    await post(`repair-orders/${id}/courier`, clerk, { userId: clerk.id }).expect(409);
    await post(`repair-orders/${id}/collect-time`, outsider, { collectFrom: second.from }).expect(403);
    await post(`repair-orders/${id}/collect-time`, customer, { collectFrom: second.from }).expect(200);
    expect(await row(id)).toMatchObject({ missed_at: null, collect_from: new Date(second.from) });
    expect(await fees(id)).toEqual([]);
    await post(`appointments/${id}/cancel`, customer).expect(200);
    expect(await db.repair_requests.findUniqueOrThrow({ where: { id: (await row(id)).request_id } })).toMatchObject({ status: 'cancelled' });
  }, 30000);

  it('drops the trips when the customer brings the device in after all', async () => {
    const customer = await user('Khách G');
    const [first] = await windows(8);
    const id = (await book(customer, first.from).expect(201)).body.visit.repairOrderId;
    await post(`providers/${shopId}/visits/${id}/receive`, clerk, { condition: 'Tốt' }).expect(200);
    expect(await row(id)).toMatchObject({ status: 'inspecting', trip_fee: null, collect_from: null });
    await call(id, 'agreed').expect(200);
    expect(await fees(id)).toEqual([]);
  }, 30000);

  it('ends an unanswered price without asking the customer to wait at home', async () => {
    const { id } = await inShop(9);
    await call(id, 'unreached').expect(200);
    for (const day of [1.1, 2.1, 8]) await app.get(ExpiryService).followAnswers(new Date(Date.now() + day * 86_400_000));
    expect(await row(id)).toMatchObject({ status: 'awaiting_acceptance', return_home: false });
    expect(await fees(id)).toEqual([['collect', 30_000]]);
  }, 30000);
});
