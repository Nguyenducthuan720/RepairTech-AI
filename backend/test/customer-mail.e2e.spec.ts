import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { CustomerMailService } from '../src/modules/mail/customer-mail.service';
import { Mailer, Message } from '../src/modules/mail/mailer.service';
import { PrismaService } from '../src/prisma/prisma.module';

describe('Customer email (BR-085)', () => {
  let app: INestApplication, db: PrismaService, mail: CustomerMailService, mailer: Mailer;
  let box: Message[] = [];
  const working = { sendMail: async (m: Message) => { box.push(m); } };
  const failing = (code: string) => ({ sendMail: async () => { throw Object.assign(new Error('x'), { code }); } });
  const only = (...ids: string[]) => jest.spyOn(mail, 'waiting').mockResolvedValue(ids.map(id => ({ id })) as never);

  const user = async (extra: object = {}) => (await db.users.create({ data: {
    email: `${randomUUID()}@truong-hoc.edu.vn`, password_hash: 'x', full_name: 'Khách Bí Mật', phone: '0900000009',
    status: 'active', email_verified_at: new Date(), ...extra,
  } })).id;
  const tell = (user_id: string, kind: string, resource_id: string = randomUUID(), extra: object = {}) => db.notifications.create({
    data: { user_id, kind, resource_id, body: 'Khách Bí Mật trả 900.000 đ', ...extra } });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes('repairtech_test')) throw new Error('Use the test database');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.init();
    [db, mail, mailer] = [app.get(PrismaService), app.get(CustomerMailService), app.get(Mailer)];
  }, 40000);
  beforeEach(() => { box = []; mailer.use(working, 'gui-thu@example.invalid'); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app?.close(); });

  it.each([
    ['inspection_completed', 'Có báo giá chờ bạn duyệt', 'muc=repairs'], ['ready_for_acceptance', 'Máy của bạn đã sửa xong', 'muc=repairs'],
    ['order_completed', 'Đơn hàng đã giao', 'muc=orders'], ['warranty_issued', 'Đã cấp phiếu bảo hành', 'muc=warranties'],
  ])('sends %s once, to any provider, without personal details', async (kind, subject, link) => {
    const id = await user(), ref = randomUUID();
    await tell(id, kind, ref);
    expect(await mail.sendTo(id)).toBe(true);
    expect(await mail.sendTo(id)).toBe(false);
    expect(box).toHaveLength(1);
    expect(box[0].to).toMatch(/@truong-hoc\.edu\.vn$/);
    expect(box[0].subject).toBe(subject);
    expect(box[0].text).toContain(ref.slice(0, 8).toUpperCase());
    expect(box[0].text).toContain(link);
    expect(box[0].text + box[0].html).not.toMatch(/Khách Bí Mật|0900000009|900\.000/);
  });

  it('names the repair when the notice points at extra work', async () => {
    const order = await db.repair_orders.findFirstOrThrow({ select: { id: true, request_id: true, provider_id: true } });
    const work = await db.quotations.findFirst({ where: { kind: 'change' } }) ?? await db.quotations.create({ data: {
      request_id: order.request_id, repair_order_id: order.id, provider_id: order.provider_id, version: 99, kind: 'change', status: 'sent',
      items: [], terms: 'Thử', warranty_terms: '3 tháng', duration_minutes: 30, expires_at: new Date(Date.now() + 86_400_000) } });
    const id = await user();
    await tell(id, 'change_request_created', work.id);
    await mail.sendTo(id);
    expect(box[0].text).toContain('#' + work.repair_order_id!.slice(0, 8).toUpperCase());
  });

  it('confirms an order, naming the parts but no amounts (BR-096)', async () => {
    const order = await db.orders.findFirstOrThrow({ where: { order_items: { some: {} } }, include: { order_items: true } });
    const id = order.customer_id, code = '#' + order.id.slice(0, 8).toUpperCase(), part = order.order_items[0].product_name;
    await db.notifications.updateMany({ where: { user_id: id, emailed_at: null }, data: { emailed_at: new Date() } });
    await tell(id, 'order_created', order.id);
    expect(await mail.sendTo(id)).toBe(true);
    expect(box[0].subject).toContain('Đặt hàng thành công');
    expect(box[0].text).toContain(code);
    expect(box[0].text).toContain(part);
    expect(box[0].text).not.toMatch(/900\.000|₫/);
    // An order of someone else is never described.
    const stranger = await user();
    await tell(stranger, 'order_created', order.id);
    await mail.sendTo(stranger);
    expect(box[1].text).not.toContain(part);
  });

  it.each([['cancelled', 'đã hủy'], ['confirmed', 'đã được cửa hàng xác nhận'], ['processing', null]])('reports a step to %s only when it matters', async (status, words) => {
    // Its own order: a fresh database has none in every status.
    const customer_id = await user();
    const { id: provider_id } = await db.providers.findFirstOrThrow({ select: { id: true } });
    const group = await db.checkout_groups.create({ data: { customer_id, shipping_address: {} } });
    const order = await db.orders.create({ data: { checkout_group_id: group.id, customer_id, provider_id, status } });
    await tell(order.customer_id, 'order_status', order.id);
    expect(await mail.sendTo(order.customer_id)).toBe(Boolean(words));
    if (words) expect(box[0].text).toContain(words);
    expect(await db.notifications.count({ where: { user_id: order.customer_id, kind: 'order_status', emailed_at: null } })).toBe(0);
  });

  it('puts simultaneous news in one email, also when two processes try together', async () => {
    const id = await user();
    await tell(id, 'order_completed');
    await tell(id, 'warranty_issued');
    expect((await Promise.all([mail.sendTo(id), mail.sendTo(id)])).sort()).toEqual([false, true]);
    expect(box).toHaveLength(1);
    expect(box[0].subject).toBe('Đơn của bạn có cập nhật mới');
  });

  it('chooses only fresh news of customers with a working mailbox', async () => {
    const [good, walkIn, unverified, old, other, done] = await Promise.all([user(), user({ is_walk_in: true }), user({ email_verified_at: null }), user(), user(), user()]);
    await Promise.all([good, walkIn, unverified].map(id => tell(id, 'order_completed')));
    await tell(old, 'order_completed', undefined, { created_at: new Date(Date.now() - 25 * 3600_000) });
    await tell(other, 'payment_succeeded');
    await tell(done, 'order_completed', undefined, { emailed_at: new Date() });
    // The shared test database may hold many waiting customers from other suites.
    await db.notifications.updateMany({ where: { user_id: { notIn: [good, walkIn, unverified, old, other, done] }, emailed_at: null }, data: { emailed_at: new Date() } });
    expect((await mail.waiting()).map(r => r.id)).toEqual([good]);
  });

  it('keeps the news and waits 15 minutes when Gmail is down', async () => {
    const id = await user(), start = Date.now();
    await tell(id, 'order_completed');
    only(id);
    mailer.use(failing('ETIMEDOUT'), 'x');
    expect(await mail.run(start)).toBe(0);
    mailer.use(working, 'gui-thu@example.invalid');
    expect(await mail.run(start + 14 * 60_000)).toBe(0);
    expect(await mail.run(start + 16 * 60_000)).toBe(1);
  });

  it('gives up on a refused address without holding back the others', async () => {
    const [bad, good] = [await user(), await user()], later = Date.now() + 3600_000;
    await tell(bad, 'order_completed');
    await tell(good, 'order_completed');
    only(bad, good);
    const badEmail = (await db.users.findUniqueOrThrow({ where: { id: bad } })).email;
    mailer.use({ sendMail: async m => { if (m.to === badEmail) throw Object.assign(new Error('x'), { code: 'EENVELOPE' }); box.push(m); } }, 'x');
    expect(await mail.run(later)).toBe(1);
    expect(await mail.sendTo(bad)).toBe(false);
  });
});
