import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { CustomerMailService } from '../src/modules/mail/customer-mail.service';
import { DailyMailService } from '../src/modules/mail/daily-mail.service';
import { Mailer, Message } from '../src/modules/mail/mailer.service';
import { StaffMailService } from '../src/modules/mail/staff-mail.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { vietnamSlot } from './slots';

type User = { id: string; email: string; auth: { Authorization: string } };

describe('New orders and bookings reach admins and the staff who take them (BR-108)', () => {
  let app: INestApplication, db: PrismaService, mail: StaffMailService;
  let [admin, owner, clerk, tech, idle, customer]: User[] = [];
  let shopId: string, shopName: string, box: Message[] = [];
  const api = () => request(app.getHttpServer());

  async function user(fullName: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`, password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }
  const told = async (resource_id: string, kind: string) =>
    new Map((await db.notifications.findMany({ where: { resource_id, kind } })).map(n => [n.user_id, n.body]));
  const book = (who: User, day: number, extra: object = {}) => api().post('/api/v1/services/book').set(who.auth).send({
    serviceType: 'REPAIR', deviceDescription: 'Dell của Bí Mật', notes: 'Không lên nguồn', contactPhone: '0912345678', providerId: shopId,
    visitAt: vietnamSlot(day, 30, 9).startAt.toISOString(), ...extra });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    [db, mail] = [app.get(PrismaService), app.get(StaffMailService)];
    // The timers must not send what the tests are about to check.
    for (const kind of [CustomerMailService, DailyMailService, StaffMailService]) jest.spyOn(app.get<{ run(): Promise<number> }>(kind), 'run').mockResolvedValue(0);
    app.get(Mailer).use({ sendMail: async m => { box.push(m); } }, 'gui-thu@example.invalid');
    [admin, owner, clerk, tech, idle, customer] = await Promise.all(['QT', 'Chủ', 'NV', 'Thợ', 'Thợ rảnh', 'Khách Bí Mật'].map(user));
    await db.users.update({ where: { id: admin.id }, data: { roles: ['customer', 'admin'] } });
    await db.users.updateMany({ where: { id: { in: [admin, owner, clerk, tech, idle].map(p => p.id) } }, data: { email_verified_at: new Date() } });
    shopName = 'Báo đơn ' + randomUUID().slice(0, 6);
    shopId = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: shopName, city: 'Hà Nội', addressLine: '10 Cầu Giấy', isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shopId}/verify`).set(admin.auth).expect(200);
    for (const member of [clerk, tech]) {
      await api().post(`/api/v1/providers/${shopId}/members`).set(owner.auth).send({ email: member.email, memberRole: 'staff' }).expect(201);
    }
    await api().post(`/api/v1/providers/${shopId}/technicians`).set(owner.auth).send({ userId: tech.id, skills: ['Nguồn'] }).expect(201);
  }, 30000);
  beforeEach(() => { box = []; });
  afterAll(() => app.close());

  it('tells admins, owner, clerk and the chosen technician about a visit, and emails all but the technician once', async () => {
    const { body } = await book(customer, 1).expect(201);
    const id = body.visit.repairOrderId, seen = await told(id, 'technician_assigned');
    for (const who of [admin, owner, clerk, tech]) expect(seen.has(who.id)).toBe(true);
    expect(seen.has(customer.id) || seen.has(idle.id)).toBe(false);
    expect(seen.get(admin.id)).toContain(shopName);
    // The shared test database holds many admins from other suites.
    await db.notifications.updateMany({ where: { user_id: { notIn: [admin, owner, clerk, tech].map(p => p.id) }, emailed_at: null }, data: { emailed_at: new Date() } });
    const waiting = (await mail.waiting()).map(w => w.id);
    expect([admin, owner, clerk, tech].filter(p => waiting.includes(p.id)).map(p => p.id).sort()).toEqual([admin, owner, clerk].map(p => p.id).sort());
    expect([await mail.sendTo(admin.id), await mail.sendTo(clerk.id), await mail.sendTo(clerk.id)]).toEqual([true, true, false]);
    expect(box[0].subject).toContain('Có lịch sửa máy mới');
    expect(box[0].text).toContain(shopName);
    expect(box[0].text).toContain('/quan-tri?muc=orders');
    expect(box[1].text).toContain('/dieu-hanh?muc=repairs');
    expect(box[1].text + box[1].html).toContain('#' + id.slice(0, 8).toUpperCase());
    expect(box.map(m => m.text + m.html).join()).not.toMatch(/Bí Mật|0912345678/);
  }, 30000);

  it('tells them about a pickup, without the address', async () => {
    await db.providers.update({ where: { id: shopId }, data: { pickup_areas: ['Cầu Giấy'] } });
    const date = vietnamSlot(2, 30, 9).startAt.toISOString().slice(0, 10);
    const from = (await api().get(`/api/v1/providers/${shopId}/collect-windows?date=${date}`).expect(200)).body.windows[0].from;
    const { body } = await book(customer, 2, { visitAt: from, pickup: { area: 'Cầu Giấy', address: '12 Phố Kín' } }).expect(201);
    const seen = await told(body.visit.repairOrderId, 'pickup_requested');
    for (const who of [admin, owner, clerk]) expect(seen.has(who.id)).toBe(true);
    await mail.sendTo(clerk.id);
    expect(box[0].subject).toContain('Lịch lấy máy');
    expect(box[0].text).toContain('/dieu-hanh?muc=trips');
    expect(box[0].text).not.toMatch(/Phố Kín|Bí Mật|0912345678/);
  }, 30000);

  it('tells them about a parts order', async () => {
    const [part] = await db.$queryRaw<{ id: string; price: bigint; provider_id: string }[]>`
      SELECT p.id, p.price, p.provider_id FROM products p JOIN catalog c ON c.id=p.id WHERE c.available > 0 ORDER BY p.id LIMIT 1`;
    await db.provider_members.create({ data: { provider_id: part.provider_id, user_id: idle.id, member_role: 'staff' } });
    const cart = (await api().post('/api/v1/cart/items').set(customer.auth).send({ productId: part.id, quantity: 1, price: Number(part.price) }).expect(201)).body;
    const { body } = await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID()).send({
      recipient: 'Khách Bí Mật', phone: '0912345678', address: '12 Phố Kín, Hà Nội', version: cart.version,
    }).expect(201);
    const id = body.orders[0].id, seen = await told(id, 'order_new');
    expect(seen.has(admin.id) && seen.has(idle.id)).toBe(true);
    await mail.sendTo(idle.id);
    expect(box[0].subject).toContain('Có đơn linh kiện mới');
    expect(box[0].text).toContain('/dieu-hanh?muc=orders');
    expect(box[0].text).not.toMatch(/Phố Kín|Bí Mật|0912345678/);
  }, 30000);

  it('stays silent about a booking that was cancelled before the email left', async () => {
    const other = await user('Khách khác');
    const { body } = await book(other, 3).expect(201);
    await api().post(`/api/v1/appointments/${body.visit.repairOrderId}/cancel`).set(other.auth).send({ reason: 'Bận' }).expect(200);
    expect(await mail.sendTo(owner.id)).toBe(true); // the earlier visit and pickup
    expect(box[0].text).not.toContain(body.visit.code);
    expect(await mail.sendTo(owner.id)).toBe(false);
  }, 30000);

  it('does not email an owner that a device already at the counter is still coming', async () => {
    const { body } = await book(await user('Khách tới quầy'), 4).expect(201);
    await db.notifications.updateMany({ where: { user_id: owner.id, resource_id: { not: body.visit.repairOrderId } }, data: { emailed_at: new Date() } });
    await db.repair_orders.update({ where: { id: body.visit.repairOrderId }, data: { visit_status: 'in_progress' } });
    expect(await mail.sendTo(owner.id)).toBe(false);
    expect(box).toHaveLength(0);
  }, 30000);
});
