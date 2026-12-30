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

describe('Booking an hour, and the same device at the counter', () => {
  let app: INestApplication;
  let db: PrismaService;
  let [admin, owner, tech, clerk, outsider]: User[] = [];
  let shopId: string;
  const api = () => request(app.getHttpServer());
  const phone = () => '09' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

  async function user(fullName: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }
  const slot = (day: number, hour = 9) => vietnamSlot(day, 30, hour).startAt.toISOString();
  const book = (who: User, body: object = {}) => api().post('/api/v1/services/book').set(who.auth).send({
    serviceType: 'REPAIR', deviceDescription: 'Dell XPS 13', city: 'Hà Nội', notes: 'Không lên nguồn', providerIds: [shopId], ...body,
  });
  const find = (query: string, who = clerk) => api().post(`/api/v1/providers/${shopId}/intakes/find`).set(who.auth).send({ query });
  const receive = (orderId: string, who = clerk, body: object = {}) =>
    api().post(`/api/v1/providers/${shopId}/visits/${orderId}/receive`).set(who.auth).send(body);
  const intake = (body: object) => api().post(`/api/v1/providers/${shopId}/intakes`).set(clerk.auth).send({
    fullName: 'Khách Quầy', deviceDescription: 'Dell XPS 13', symptoms: 'Không lên nguồn', customerGroup: 'bought_elsewhere', ...body,
  });
  const notices = (kind: string, resourceId: string) => db.notifications.count({ where: { kind, resource_id: resourceId } });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    [admin, owner, tech, clerk, outsider] = await Promise.all(['QT', 'Chủ', 'Thợ', 'NV', 'Người lạ'].map(user));
    await db.users.update({ where: { id: admin.id }, data: { roles: ['customer', 'admin'] } });
    shopId = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Hẹn ' + randomUUID().slice(0, 6), city: 'Hà Nội', addressLine: '10 Cầu Giấy', isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shopId}/verify`).set(admin.auth).expect(200);
    for (const member of [clerk, tech]) {
      await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email: member.email, memberRole: 'staff' }).expect(201);
    }
    await api().post(`/api/v1/providers/${shopId}/technicians`).set(owner.auth).send({ userId: tech.id, skills: ['Nguồn'] }).expect(201);
  }, 30000);
  afterAll(() => app.close());

  it('books an hour at once, and only one that is really free', async () => {
    const [customer, other] = [await user('Khách A'), await user('Khách B')];
    await book(customer, { visitAt: slot(1), providerIds: undefined }).expect(400);
    await book(customer, { visitAt: slot(1), serviceMode: 'on_site', visitAddress: '5 Lý Thường Kiệt' }).expect(400);
    await book(customer, { visitAt: slot(1, 3) }).expect(400);
    const { body } = await book(customer, { visitAt: slot(1) }).expect(201);
    expect(body).toMatchObject({ status: 'scheduled', visit: { code: expect.stringMatching(/^#[0-9A-F]{8}$/) } });
    const quote = await db.quotations.findFirstOrThrow({ where: { request_id: body.id } });
    expect(quote).toMatchObject({ kind: 'preliminary', status: 'accepted', duration_minutes: 30 });
    await book(customer, { visitAt: slot(1) }).expect(409);
    await book(other, { visitAt: slot(1) }).expect(409); // the only technician is taken
    expect(await db.repair_requests.count({ where: { customer_id: other.id } })).toBe(0);
    const times = (await api().get(`/api/v1/providers/${shopId}/slots?date=${slot(1).slice(0, 10)}&durationMinutes=30`).expect(200)).body.slots;
    expect(times.some((s: { startAt: string }) => s.startAt === slot(1))).toBe(false);
  }, 30000);

  it('lets a clerk find the booking by phone or code, take the device and print the receipt', async () => {
    const [customer, number] = [await user('Khách C'), phone()];
    const { body } = await book(customer, { visitAt: slot(2), contactPhone: number }).expect(201);
    const orderId = body.visit.repairOrderId;
    await find(number, outsider).expect(403);
    await find('abc').expect(400);
    for (const query of [number, '+84' + number.slice(1), body.visit.code]) {
      expect((await find(query).expect(200)).body).toEqual([expect.objectContaining({ repairOrderId: orderId, next: 'receive', symptoms: expect.not.stringContaining('[REPAIR]') })]);
    }
    await intake({ phone: number }).expect(409); // would be the same device twice
    await api().get(`/api/v1/repair-orders/${orderId}/receipt`).set(clerk.auth).expect(409);
    await receive(orderId, outsider).expect(403);
    await receive(orderId, clerk, { condition: 'Xước nắp. Phụ kiện: sạc', serialNumber: 'sn12345' }).expect(200);
    await receive(orderId).expect(409);
    expect((await find(number).expect(200)).body[0]).toMatchObject({ next: 'in_shop', status: 'inspecting' });
    const receipt = (await api().get(`/api/v1/repair-orders/${orderId}/receipt`).set(clerk.auth).expect(200)).body;
    expect(receipt).toMatchObject({ code: body.visit.code, receivedBy: 'NV', technician: 'Thợ', serialNumber: 'SN12345',
      condition: 'Xước nắp. Phụ kiện: sạc', customer: { name: 'Khách C', phone: number } });
    await api().get(`/api/v1/repair-orders/${orderId}/receipt`).set(customer.auth).expect(200);
    await api().get(`/api/v1/repair-orders/${orderId}/receipt`).set(outsider.auth).expect(403);
    // The inspection was free, so the technician has to name a price; a web customer still decides alone.
    await api().post(`/api/v1/repair-orders/${orderId}/inspect`).set(tech.auth).send({ inspectionResult: 'Hỏng nguồn' }).expect(400);
    await intake({ phone: number, deviceDescription: 'Máy thứ hai' }).expect(201);
  }, 30000);

  it('turns a web request without an hour into the same order at the counter', async () => {
    const [customer, number] = [await user('Khách D'), phone()];
    const { body } = await book(customer, { contactPhone: number }).expect(201);
    const [match] = (await find(number).expect(200)).body;
    expect(match).toMatchObject({ requestId: body.id, next: 'convert', repairOrderId: null });
    await intake({ phone: number }).expect(409);
    const { body: taken } = await api().post(`/api/v1/providers/${shopId}/intakes/${body.id}/receive`).set(clerk.auth).send({ condition: 'Kèm sạc' }).expect(200);
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id: taken.repairOrderId } })).toMatchObject({ request_id: body.id, status: 'inspecting' });
    expect(await db.repair_requests.count({ where: { customer_id: customer.id } })).toBe(1);
    await intake({ phone: number, deviceDescription: 'PC', anotherDevice: true }).expect(201);
  }, 30000);

  it('reminds once, tells the shop when nobody came, and gives the hour back', async () => {
    const customer = await user('Khách E');
    const { body } = await book(customer, { visitAt: slot(3) }).expect(201);
    const id = body.visit.repairOrderId;
    const start = new Date(slot(3)).getTime();
    const expiry = app.get(ExpiryService);
    const at = (minutes: number) => expiry.followVisits(new Date(start + minutes * 60_000));
    await at(-26 * 60);
    expect(await notices('visit_reminder', id)).toBe(0);
    await at(-23 * 60); await at(-22 * 60);
    expect(await notices('visit_reminder', id)).toBe(1);
    await api().post(`/api/v1/appointments/${id}/missed`).set(clerk.auth).expect(409); // the hour has not come
    await at(31); await at(60);
    expect(await notices('visit_late', id)).toBeGreaterThan(0);
    expect((await db.repair_orders.findUniqueOrThrow({ where: { id } })).status).toBe('scheduled');
    await at(24 * 60);
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'cancelled', visit_status: 'cancelled', missed_at: expect.any(Date) });
    const quote = await db.quotations.findFirstOrThrow({ where: { request_id: body.id } });
    const technicianId = (await db.repair_orders.findUniqueOrThrow({ where: { id } })).technician_id;
    const again = vietnamSlot(4, 30);
    await api().post('/api/v1/appointments').set(customer.auth).send({ quotationId: quote.id, technicianId,
      startAt: again.startAt.toISOString(), endAt: again.endAt.toISOString() }).expect(201);
  }, 60000);

  it('never closes a home visit by itself', async () => {
    const customer = await user('Khách F');
    const { body } = await book(customer, { visitAt: slot(5) }).expect(201);
    await db.repair_requests.update({ where: { id: body.id }, data: { service_mode: 'on_site', visit_address: '5 Lý Thường Kiệt' } });
    await app.get(ExpiryService).followVisits(new Date(new Date(slot(5)).getTime() + 48 * 3600_000));
    expect((await db.repair_orders.findUniqueOrThrow({ where: { id: body.visit.repairOrderId } })).status).toBe('scheduled');
    await receive(body.visit.repairOrderId).expect(409);
  }, 60000);
});
