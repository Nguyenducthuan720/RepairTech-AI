import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';

type User = { id: string; email: string; auth: { Authorization: string } };

describe('Repairs at the counter, on site and by serial number', () => {
  let app: INestApplication;
  let db: PrismaService;
  let admin: User;
  let owner: User;
  let clerk: User;
  let outsider: User;
  let shopId: string;
  const api = () => request(app.getHttpServer());
  const phone = () => '09' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

  async function user(fullName: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }
  const intake = (body: object = {}, who = clerk) => api().post(`/api/v1/providers/${shopId}/intakes`).set(who.auth).send({
    fullName: 'Khách Quầy', phone: phone(), deviceDescription: 'Dell XPS 13', symptoms: 'Không lên nguồn',
    customerGroup: 'bought_elsewhere', ...body,
  });
  const decide = (orderId: string, body: object, who = clerk) =>
    api().post(`/api/v1/repair-orders/${orderId}/counter-decision`).set(who.auth).send(body);
  const inspect = (orderId: string, unitPrice = 350000) => api().post(`/api/v1/repair-orders/${orderId}/inspect`).set(owner.auth).send({
    inspectionResult: 'Hỏng mạch nguồn', officialQuote: { terms: 'Thay IC nguồn', warrantyTerms: '6 tháng', durationMinutes: 60,
      expiresAt: tomorrow(), items: [{ kind: 'labor', description: 'Thay IC nguồn', unitPrice, quantity: 1 }] },
  });
  const lookup = (body: object) => api().post('/api/v1/lookup').send(body);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    [admin, owner, clerk, outsider] = [await user('QT'), await user('Chủ'), await user('NV'), await user('Người lạ')];
    await db.users.update({ where: { id: admin.id }, data: { roles: ['customer', 'admin'] } });
    shopId = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Quầy ' + randomUUID().slice(0, 6), city: 'Hà Nội', addressLine: '10 Cầu Giấy', isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shopId}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email: clerk.email, memberRole: 'staff' }).expect(201);
  }, 30000);
  afterAll(() => app.close());

  it('refuses outsiders and shops without a technician', async () => {
    await intake({}, outsider).expect(403);
    await intake().expect(409);
    await api().post(`/api/v1/providers/${shopId}/technicians`).set(owner.auth).send({ userId: owner.id, skills: ['Nguồn'] }).expect(201);
  }, 20000);

  it('takes a walk-in from intake to a warranty found by phone and by serial number', async () => {
    const number = phone();
    const serial = 'sn ' + randomUUID().slice(0, 8);
    const { body } = await intake({ phone: number, serialNumber: serial, condition: 'Xước nắp, kèm sạc' }).expect(201);
    expect(body).toMatchObject({ queued: false, waiting: 0 });
    const customer = await db.users.findFirstOrThrow({ where: { phone: number } });
    expect(customer).toMatchObject({ is_walk_in: true, password_hash: null, status: 'pending' });
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id: body.repairOrderId } })).toMatchObject({ status: 'inspecting', customer_id: customer.id });

    // A counter visit starts at zero, so the technician has to name a price.
    await api().post(`/api/v1/repair-orders/${body.repairOrderId}/inspect`).set(owner.auth).send({ inspectionResult: 'Hỏng nguồn' }).expect(400);
    await inspect(body.repairOrderId).expect(200);
    await decide(body.repairOrderId, { action: 'approve' }, outsider).expect(403);
    await decide(body.repairOrderId, { action: 'approve' }).expect(200);
    const logged = await db.audit_logs.findFirstOrThrow({ where: { entity: 'repair_orders', actor_id: clerk.id,
      after_values: { path: ['status'], equals: 'repairing' } }, orderBy: { created_at: 'desc' } });
    expect((logged.after_values as { id: string }).id).toBe(body.repairOrderId);
    await api().post(`/api/v1/repair-orders/${body.repairOrderId}/ready-for-acceptance`).set(owner.auth).send({ testResult: 'Chạy ổn' }).expect(200);
    await decide(body.repairOrderId, { action: 'rework' }).expect(400);
    const done = await decide(body.repairOrderId, { action: 'accept' }).expect(200);
    expect(done.body).toMatchObject({ status: 'awaiting_settlement', total: 350000 });
    await api().post(`/api/v1/payments/${done.body.paymentId}/confirm-cash`).set(owner.auth).send({}).expect(200);

    const [byPhone] = (await lookup({ phone: number }).expect(200)).body;
    const [bySerial] = (await lookup({ serial: serial.toUpperCase() }).expect(200)).body;
    expect(byPhone).toMatchObject({ kind: 'repair', subject: 'Dell XPS 13', active: true });
    expect(bySerial).toEqual(byPhone);
    expect(JSON.stringify(bySerial)).not.toMatch(/Khách Quầy|350000/);
    // The same person comes back: one record, not two.
    await intake({ phone: number }).expect(201);
    expect(await db.users.count({ where: { phone: number } })).toBe(1);
  }, 30000);

  it('charges nothing when a walk-in declines the price', async () => {
    const { body } = await intake().expect(201);
    await inspect(body.repairOrderId).expect(200);
    expect((await decide(body.repairOrderId, { action: 'decline' }).expect(200)).body).toMatchObject({ status: 'cancelled', total: 0 });
  }, 20000);

  it('hands out a slip once ten devices wait, and serves it later', async () => {
    let last: any;
    for (let i = 0; i < 12; i++) { last = (await intake().expect(201)).body; if (last.queued) break; }
    expect(last).toMatchObject({ queued: true, waiting: 10, repairOrderId: null });
    const { body: list } = await api().get('/api/v1/repair-requests').set(owner.auth).expect(200);
    expect(list.find((r: { id: string }) => r.id === last.requestId)).toMatchObject({
      awaitingCallback: true, origin: 'counter', contact: { name: 'Khách Quầy' },
    });
    const path = `/api/v1/providers/${shopId}/intakes/${last.requestId}`;
    expect((await api().post(path + '/receive').set(clerk.auth).expect(200)).body.repairOrderId).toBeTruthy();
    await api().post(path + '/receive').set(clerk.auth).expect(404);
    await api().post(path + '/close').set(clerk.auth).expect(404);
  }, 40000);

  it('sends a home visit to shops in range, hides the street until the customer chooses, and never lets staff decide', async () => {
    await api().patch(`/api/v1/providers/${shopId}`).set(owner.auth)
      .send({ hotline: '1900 1234', position: { latitude: 21.03, longitude: 105.8 } }).expect(200);
    expect((await api().get(`/api/v1/providers/${shopId}`).expect(200)).body.hotline).toBe('1900 1234');
    const book = (body: object) => api().post('/api/v1/services/book').set(outsider.auth).send({
      serviceType: 'MAINTENANCE', deviceDescription: 'PC văn phòng', city: 'Hà Nội', providerIds: [shopId],
      serviceMode: 'on_site', customerGroup: 'on_site_care', ...body,
    });
    await book({}).expect(400);
    const visitAddress = '25 Phố Huế, Hai Bà Trưng';
    const { body } = await book({ visitAddress, position: { latitude: 21.02, longitude: 105.85 } }).expect(201);
    expect(body).toMatchObject({ serviceMode: 'on_site', needsConsult: false });
    expect(body.distanceKm).toBeGreaterThan(4);
    expect((await book({ visitAddress, position: { latitude: 20.4, longitude: 106.2 } }).expect(201)).body.needsConsult).toBe(true);

    const seen = () => api().get(`/api/v1/repair-requests/${body.id}`).set(owner.auth).expect(200);
    expect((await seen()).body).toMatchObject({ visitAddress: null, contact: null });
    const quote = await api().post(`/api/v1/repair-requests/${body.id}/quotations`).set(owner.auth).send({
      providerId: shopId, terms: 'Tới tận nơi', warrantyTerms: '1 tháng', durationMinutes: 60, expiresAt: tomorrow(),
      items: [{ kind: 'labor', description: 'Vệ sinh máy', unitPrice: 200000, quantity: 1 }],
    }).expect(201);
    await api().post(`/api/v1/quotations/${quote.body.id}/accept`).set(outsider.auth).expect(200);
    expect((await seen()).body.visitAddress).toBe(visitAddress);
    const { body: { slots } } = await api().get(`/api/v1/providers/${shopId}/slots?date=${new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)}&durationMinutes=60`).expect(200);
    const visit = await api().post('/api/v1/appointments').set(outsider.auth).send({
      quotationId: quote.body.id, technicianId: slots[0].technicianId, startAt: slots[0].startAt, endAt: slots[0].endAt,
    }).expect(201);
    await decide(visit.body.repairOrderId, { action: 'approve' }).expect(403);
  }, 30000);

  it('needs a phone or a serial number, and limits guesses', async () => {
    await lookup({}).expect(400);
    await lookup({ serial: 'ab' }).expect(400);
    const serial = 'GUESS' + randomUUID().slice(0, 8);
    for (let i = 0; i < 10; i++) await lookup({ serial }).expect(404);
    await lookup({ serial }).expect(429);
  }, 20000);
});
