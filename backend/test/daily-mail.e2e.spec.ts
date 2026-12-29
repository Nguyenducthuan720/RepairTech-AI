import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { DAILY_KIND, DailyMailService } from '../src/modules/mail/daily-mail.service';
import { Mailer, Message } from '../src/modules/mail/mailer.service';
import { PrismaService } from '../src/prisma/prisma.module';

const SENDER = 'gui-thu@example.invalid';
const at = (time: string) => new Date(`2031-05-20T${time}:00+07:00`);

describe('Daily Gmail summary (BR-083)', () => {
  let app: INestApplication, db: PrismaService, mail: DailyMailService, mailer: Mailer;
  let admin: string, owner: string, clerk: string, technician: string, customer: string, orderId: string;
  let box: Message[] = [];
  const working = { sendMail: async (m: Message) => { box.push(m); } };

  const user = async (roles: string[], email = `${randomUUID()}@demo.invalid`) => (await db.users.create({
    data: { email, password_hash: 'x', full_name: 'Người thử', status: 'active', email_verified_at: new Date(), roles },
  })).id;
  const notices = (id: string) => db.notifications.findMany({ where: { user_id: id, kind: DAILY_KIND } });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes('repairtech_test')) throw new Error('Use the test database');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(PrismaService);
    mail = app.get(DailyMailService);
    mailer = app.get(Mailer);
    admin = await user(['customer', 'admin']);
    [owner, clerk, technician, customer] = [await user(['customer']), await user(['customer'], `${randomUUID()}@mail.repairtech-thesis.io`), await user(['customer']), await user(['customer'])];
    const shop = (await db.providers.create({ data: {
      name: 'Tiệm <b>Thư</b>', city: 'Hà Nội', address_line: '1 Phố', is_seller: true, is_service: true,
      status: 'verified', verified_at: new Date(), verified_by: admin,
    } })).id;
    await db.provider_members.createMany({ data: [
      { provider_id: shop, user_id: owner, member_role: 'owner' },
      { provider_id: shop, user_id: clerk, member_role: 'staff' },
      { provider_id: shop, user_id: technician, member_role: 'staff', technician_active: true, technician_id: randomUUID() },
    ] });
    const group = await db.checkout_groups.create({ data: { customer_id: customer, shipping_address: { recipient: 'Khách Bí Mật', phone: '0900000001', address: 'x' } } });
    orderId = (await db.orders.create({ data: { checkout_group_id: group.id, customer_id: customer, provider_id: shop } })).id;
    await db.payments.create({ data: { checkout_group_id: group.id, method: 'cod', amount: 0n, status: 'unpaid' } });
  }, 40000);
  beforeEach(() => { box = []; mailer.use(working, SENDER); });
  afterAll(async () => { await app?.close(); });

  it('goes to admins and the staff who take orders, never to technicians or customers', async () => {
    const ids = (await mail.recipients(at('07:00'))).map(r => r.id);
    expect(ids).toEqual(expect.arrayContaining([admin, owner, clerk]));
    expect(ids).not.toContain(technician);
    expect(ids).not.toContain(customer);
    await db.users.update({ where: { id: clerk }, data: { status: 'locked' } });
    expect((await mail.recipients(at('07:00'))).map(r => r.id)).not.toContain(clerk);
    await db.users.update({ where: { id: clerk }, data: { status: 'active' } });
  });

  it('waits for 7:00 in Vietnam', async () => {
    const recipients = jest.spyOn(mail, 'recipients').mockResolvedValue([{ id: owner }]);
    expect(await mail.run(at('06:59'))).toBe(0);
    expect(box).toHaveLength(0);
    recipients.mockRestore();
  });

  it('keeps nothing and tries again later when Gmail refuses', async () => {
    const recipients = jest.spyOn(mail, 'recipients').mockResolvedValue([{ id: owner }]);
    mailer.use({ sendMail: async () => { throw Object.assign(new Error('x'), { code: 'EAUTH' }); } }, SENDER);
    expect(await mail.run(at('07:00'))).toBe(0);
    expect(await notices(owner)).toHaveLength(0);
    mailer.use(working, SENDER);
    expect(await mail.run(at('07:10'))).toBe(0);
    expect(await mail.run(at('07:16'))).toBe(1);
    expect(await mail.run(at('09:00'))).toBe(0);
    expect(box).toHaveLength(1);
    expect(await notices(owner)).toHaveLength(1);
    recipients.mockRestore();
  });

  it('sends each person one email a day, also when two processes try together', async () => {
    const results = await Promise.all([mail.sendTo(clerk, at('07:00')), mail.sendTo(clerk, at('07:00'))]);
    expect(results.sort()).toEqual([false, true]);
    expect(await mail.sendTo(clerk, at('23:00'))).toBe(false);
    expect(await mail.sendTo(clerk, new Date('2031-05-21T07:00:00+07:00'))).toBe(true);
    expect(box).toHaveLength(2);
  });

  it('lists the waiting order without customer details, and escapes the shop name', async () => {
    await mail.sendTo(clerk, new Date('2031-05-22T07:00:00+07:00'));
    const [m] = box;
    expect(m.to).toMatch(/@mail\.repairtech-thesis\.io$/);
    expect(m.subject).toBe('Việc hôm nay 22/05/2031');
    expect(m.text).toContain('- 1 đơn chờ xác nhận');
    expect(m.text).toContain('#' + orderId.slice(0, 8).toUpperCase());
    expect(m.text).toContain('/dieu-hanh');
    expect(m.text + m.html).not.toMatch(/Khách Bí Mật|0900000001/);
    expect(m.html).not.toContain('<b>Thư</b>');
    if (process.env.MAIL_PREVIEW) require('node:fs').writeFileSync(process.env.MAIL_PREVIEW, m.html);
  });

  it('sends a sample account\'s email to the sender\'s own mailbox', async () => {
    await mail.sendTo(admin, at('08:00'));
    expect(box[0].to).toBe(SENDER);
    expect(box[0].subject).toContain('[Tài khoản mẫu ');
    expect(box[0].text).toContain('đơn mới hôm qua');
    expect(box[0].text).toContain('/quan-tri');
  });
});
