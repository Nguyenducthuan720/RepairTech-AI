import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { ExpiryService } from '../src/modules/platform/expiry.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { oldRequest } from './quotes';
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
    serviceType: 'REPAIR', deviceDescription: 'Dell XPS 13', notes: 'Không lên nguồn', providerId: shopId, ...body,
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
    await book(customer).expect(400); // a price is never asked before the visit (BR-094)
    await book(customer, { visitAt: slot(1), providerId: undefined }).expect(400);
    await book(customer, { visitAt: slot(1), serviceMode: 'on_site', visitAddress: '5 Lý Thường Kiệt' }).expect(400);
    await book(customer, { visitAt: slot(1, 3) }).expect(400);
    await book(customer, { visitAt: slot(1).replace(':00:00.', ':07:00.') }).expect(400); // not an offered hour
    await book(customer, { visitAt: slot(1), deviceModelId: randomUUID() }).expect(400);
    const { body } = await book(customer, { visitAt: slot(1) }).expect(201);
    expect(body).toMatchObject({ status: 'scheduled', visit: { code: expect.stringMatching(/^#[0-9A-F]{8}$/) } });
    const quote = await db.quotations.findFirstOrThrow({ where: { request_id: body.id } });
    expect(quote).toMatchObject({ kind: 'preliminary', status: 'accepted', duration_minutes: 30 });
    // The shop can call the customer it expects; the customer's own list carries no contact block.
    const seen = async (who: User) => (await api().get('/api/v1/repair-orders').set(who.auth).expect(200)).body
      .find((o: { requestId: string }) => o.requestId === body.id);
    expect((await seen(owner)).customer).toMatchObject({ name: 'Khách A' });
    expect((await seen(customer)).customer).toBeNull();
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
    // The inspection was free, so the technician has to name a price.
    await api().post(`/api/v1/repair-orders/${orderId}/inspect`).set(tech.auth).send({ inspectionResult: 'Hỏng nguồn' }).expect(400);
    await intake({ phone: number, deviceDescription: 'Máy thứ hai' }).expect(201);
  }, 30000);

  it('turns a web request without an hour into the same order at the counter', async () => {
    const [customer, number] = [await user('Khách D'), phone()];
    await db.users.update({ where: { id: customer.id }, data: { phone: number } });
    const { requestId } = await oldRequest(db, customer.id, [shopId]);
    const [match] = (await find(number).expect(200)).body;
    expect(match).toMatchObject({ requestId: requestId, next: 'convert', repairOrderId: null });
    await intake({ phone: number }).expect(409);
    const { body: taken } = await api().post(`/api/v1/providers/${shopId}/intakes/${requestId}/receive`).set(clerk.auth).send({ condition: 'Kèm sạc' }).expect(200);
    expect(await db.repair_orders.findUniqueOrThrow({ where: { id: taken.repairOrderId } })).toMatchObject({ request_id: requestId, status: 'inspecting' });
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

  describe('when the customer does not answer a price (BR-092)', () => {
    const HOUR = 3600_000;
    const after = (hours: number) => app.get(ExpiryService).followAnswers(new Date(Date.now() + hours * HOUR));
    const order = (id: string) => db.repair_orders.findUniqueOrThrow({ where: { id } });
    const answer = (id: string, action: string, who = clerk) =>
      api().post(`/api/v1/repair-orders/${id}/counter-decision`).set(who.auth).send({ action });
    const listed = async (id: string, who: User) =>
      (await api().get('/api/v1/repair-orders').set(who.auth).expect(200)).body.find((o: { id: string }) => o.id === id);
    async function priced(day: number, contact?: string) {
      const customer = await user('Khách im lặng');
      if (contact) await db.users.update({ where: { id: customer.id }, data: { phone: contact } });
      const { body } = await book(customer, { visitAt: slot(day) }).expect(201);
      const id = body.visit.repairOrderId as string;
      await receive(id).expect(200);
      await api().post(`/api/v1/repair-orders/${id}/inspect`).set(tech.auth).send({ inspectionResult: 'Hỏng nguồn', officialQuote: {
        terms: 'Giá', warrantyTerms: '3 tháng', durationMinutes: 60, expiresAt: new Date(Date.now() + 24 * HOUR).toISOString(),
        items: [{ kind: 'labor', description: 'Thay nguồn', unitPrice: 300000, quantity: 1 }],
      } }).expect(200);
      return { id, customer, requestId: body.id as string };
    }

    it('reminds once, asks the shop to call, then stops without charging', async () => {
      const { id, customer, requestId } = await priced(6, phone());
      const quote = await db.quotations.findFirstOrThrow({ where: { request_id: requestId, kind: 'official' } });
      expect(quote.expires_at.getTime()).toBeGreaterThan(Date.now() + 6.9 * 24 * HOUR);
      await after(23);
      expect(await notices('approval_reminder', id)).toBe(0);
      await after(25); await after(26);
      expect(await notices('approval_reminder', id)).toBe(1);
      expect(await notices('approval_call', id)).toBe(0);
      expect((await listed(id, clerk)).callCustomer).toMatchObject({ late: false });
      await after(49); await after(50);
      const asked = await notices('approval_call', id);
      expect(asked).toBeGreaterThan(0);
      expect((await listed(id, clerk)).callCustomer).toMatchObject({ name: 'Khách im lặng', phone: expect.any(String), late: true });
      expect((await listed(id, customer)).callCustomer).toBeNull();
      expect((await order(id)).status).toBe('awaiting_approval');
      await after(6 * 24);
      expect((await order(id)).status).toBe('awaiting_approval');
      await after(7 * 24 + 1);
      expect(await order(id)).toMatchObject({ status: 'cancelled', official_quotation_id: null });
      expect(await db.payments.count({ where: { repair_order_id: id } })).toBe(0);
      expect(await db.notifications.count({ where: { user_id: customer.id, kind: 'approval_closed', resource_id: id } })).toBe(1);
    }, 60000);

    it('records an answer given by phone, naming the staff member and telling the customer', async () => {
      const { id, customer } = await priced(7, phone());
      const silent = await priced(8);
      await answer(silent.id, 'approve').expect(409); // no phone number, so nobody can have called
      await answer(id, 'approve', outsider).expect(403);
      await answer(id, 'accept').expect(403); // handing over has its own step
      await answer(id, 'approve').expect(200);
      expect((await order(id)).status).toBe('repairing');
      const told = await db.notifications.findFirstOrThrow({ where: { user_id: customer.id, kind: 'phone_decision', resource_id: id } });
      expect(told.body).toContain('qua điện thoại');
      const logs = await db.audit_logs.findMany({ where: { entity: 'repair_orders', actor_id: clerk.id, after_values: { path: ['id'], equals: id } } });
      expect(logs.some(l => (l.after_values as { status: string }).status === 'repairing')).toBe(true);

      // Extra work starts its own wait, and lapses back to the agreed price.
      await api().post(`/api/v1/repair-orders/${id}/change-requests`).set(tech.auth)
        .send({ reason: 'Cần thay thêm quạt', items: [{ description: 'Quạt', unitPrice: 200000, quantity: 1 }] }).expect(201);
      await after(25); await after(49); await after(7 * 24 + 1);
      expect((await order(id)).status).toBe('repairing');
      expect((await listed(id, customer)).total).toBe(300000);
      expect(await db.quotations.count({ where: { repair_order_id: id, kind: 'change', status: 'rejected' } })).toBe(1);
      expect(await db.notifications.count({ where: { user_id: customer.id, kind: 'change_lapsed', resource_id: id } })).toBe(1);
    }, 60000);
  });

  describe('when the shop phones the customer about the price (BR-093)', () => {
    async function received(day: number, contact: string | null = phone()) {
      const customer = await user('Khách nghe máy');
      if (contact) await db.users.update({ where: { id: customer.id }, data: { phone: contact } });
      const { body } = await book(customer, { visitAt: slot(day) }).expect(201);
      await receive(body.visit.repairOrderId).expect(200);
      return { id: body.visit.repairOrderId as string, customer };
    }
    const pickupAt = vietnamSlot(20, 30, 16).startAt.toISOString();
    const officialQuote = { terms: 'Giá', warrantyTerms: '3 tháng', durationMinutes: 60, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      items: [{ kind: 'labor', description: 'Thay nguồn', unitPrice: 300000, quantity: 1 }] };
    const phoned = (id: string, body: { answer?: string; [field: string]: unknown } = {}, who = clerk) => api().post(`/api/v1/repair-orders/${id}/price-call`).set(who.auth)
      .send({ inspectionResult: 'Hỏng nguồn', officialQuote, pickupAt, answer: 'agreed', ...(body.answer === 'unreached' ? {} : { calledAt: new Date().toISOString() }), ...body });
    const order = (id: string) => db.repair_orders.findUniqueOrThrow({ where: { id } });
    const told = (customer: User, kind: string, id: string) => db.notifications.findMany({ where: { user_id: customer.id, kind, resource_id: id } });

    it('starts the repair at once and sends the customer the price and pick-up time', async () => {
      const { id, customer } = await received(9);
      await phoned(id, {}, outsider).expect(403);
      await phoned(id, {}, customer).expect(403);
      await phoned(id, { officialQuote: undefined }).expect(400);
      await phoned(id, { pickupAt: undefined }).expect(400);
      await phoned(id, { pickupAt: '2020-01-01T09:00:00Z' }).expect(400);
      await phoned(id, { pickupAt: vietnamSlot(20, 30, 3).startAt.toISOString() }).expect(400); // the shop is shut at three in the morning
      expect(await order(id)).toMatchObject({ status: 'inspecting', inspection_result: null, pickup_at: null });
      await phoned(id).expect(200);
      expect(await order(id)).toMatchObject({ status: 'repairing', inspection_result: 'Hỏng nguồn', pickup_at: new Date(pickupAt), official_quotation_id: expect.any(String) });
      const seen = (await api().get('/api/v1/repair-orders').set(customer.auth).expect(200)).body[0];
      expect(seen).toMatchObject({ total: 300000, pickupAt, status: 'repairing' });
      const [notice, ...more] = await told(customer, 'price_agreed', id);
      expect(more).toHaveLength(0);
      expect(notice.body).toMatch(/300\.000 đ, hẹn lấy máy/);
      expect(await told(customer, 'inspection_completed', id)).toHaveLength(0);
      const logs = await db.audit_logs.findMany({ where: { entity: 'repair_orders', actor_id: clerk.id, after_values: { path: ['id'], equals: id } } });
      expect(logs.some(l => (l.after_values as { status: string }).status === 'repairing')).toBe(true);
      await phoned(id).expect(409);
    }, 60000);

    it('gives the device back free when the customer says no', async () => {
      const { id, customer } = await received(10);
      await phoned(id, { answer: 'declined', officialQuote: undefined, pickupAt: undefined }).expect(200);
      expect(await order(id)).toMatchObject({ status: 'cancelled', inspection_result: 'Hỏng nguồn', pickup_at: null });
      expect(await db.payments.count({ where: { repair_order_id: id } })).toBe(0);
      expect(await told(customer, 'price_declined', id)).toHaveLength(1);
    }, 60000);

    it('waits when nobody picks up, for the web or a later call', async () => {
      const web = await received(11, null);
      await phoned(web.id).expect(409); // no number to have called
      await phoned(web.id, { answer: 'unreached' }).expect(200);
      expect((await order(web.id)).status).toBe('awaiting_approval');
      expect(await told(web.customer, 'inspection_completed', web.id)).toHaveLength(1);
      await api().post(`/api/v1/repair-orders/${web.id}/approve-official`).set(web.customer.auth).send({ approved: true }).expect(200);
      expect(await order(web.id)).toMatchObject({ status: 'repairing', pickup_at: new Date(pickupAt) });

      const later = await received(12);
      await phoned(later.id, { answer: 'unreached' }).expect(200);
      await api().post(`/api/v1/repair-orders/${later.id}/counter-decision`).set(clerk.auth).send({ action: 'approve' }).expect(200);
      expect((await order(later.id)).status).toBe('repairing');
      expect(await told(later.customer, 'phone_decision', later.id)).toHaveLength(1);
    }, 60000);

    it('gives cleaning no warranty, and covers repairs the customer adds to it (BR-100)', async () => {
      const cleaning = { ...officialQuote, items: [{ kind: 'labor', description: 'Vệ sinh máy, thay keo tản nhiệt', unitPrice: 200000, quantity: 1 }] };
      const finish = async (id: string) => {
        await api().post(`/api/v1/repair-orders/${id}/ready-for-acceptance`).set(owner.auth).send({ testResult: 'Chạy mát' }).expect(200);
        await api().post(`/api/v1/repair-orders/${id}/hand-over`).set(owner.auth).expect(200);
        return db.warranties.findMany({ where: { repair_order_id: id } });
      };
      const clean = await received(13);
      await phoned(clean.id, { officialQuote: cleaning }).expect(200);
      const quote = await db.quotations.findUniqueOrThrow({ where: { id: (await order(clean.id)).official_quotation_id! } });
      expect(quote.warranty_terms).toBe('Không bảo hành phần vệ sinh, bảo dưỡng');
      expect((await told(clean.customer, 'price_agreed', clean.id))[0].body).toContain('Không bảo hành phần vệ sinh');
      expect(await finish(clean.id)).toHaveLength(0);
      expect(await db.notifications.count({ where: { user_id: clean.customer.id, kind: 'warranty_issued' } })).toBe(0);

      const more = await received(14);
      await phoned(more.id, { officialQuote: cleaning }).expect(200);
      const { body: extra } = await api().post(`/api/v1/repair-orders/${more.id}/change-requests`).set(owner.auth)
        .send({ reason: 'Quạt hỏng', items: [{ description: 'Thay quạt', unitPrice: 300000, quantity: 1 }] }).expect(201);
      await api().post(`/api/v1/change-requests/${extra.id}/approve`).set(more.customer.auth).send({ approved: true }).expect(200);
      const [warranty] = await finish(more.id);
      expect(warranty.terms).toMatch(/trong 3 tháng.*phần sửa phát sinh/);
    }, 60000);
  });
});
