import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/modules/auth/auth.service';
import { CustomerMailService } from '../src/modules/mail/customer-mail.service';
import { StaffMailService } from '../src/modules/mail/staff-mail.service';
import { Mailer, Message } from '../src/modules/mail/mailer.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { configureApp } from '../src/setup';

describe('Signing up with a mailbox (BR-095)', () => {
  let app: INestApplication, db: PrismaService, mailer: Mailer, box: Message[] = [];
  const working = { sendMail: async (m: Message) => { box.push(m); } };
  const api = () => request(app.getHttpServer());
  const post = (path: string, body: object) => api().post('/api/v1/auth/' + path).set('X-RepairTech', 'web').send(body);
  const person = () => ({ email: `${randomUUID()}@truong-hoc.edu.vn`, password: randomUUID() });
  const sentTo = (email: string) => box.filter(m => m.to === email);
  const codeOf = (email: string) => sentTo(email).at(-1)!.subject.slice(0, 6);
  const other = (code: string) => code === '000000' ? '111111' : '000000';
  const register = (who: { email: string; password: string }) => post('register', { ...who, fullName: 'Khách Bí Mật' });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes('repairtech_test')) throw new Error('Use the test database');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    [db, mailer] = [app.get(PrismaService), app.get(Mailer)];
    // Only what this file sends itself.
    for (const kind of [CustomerMailService, StaffMailService]) jest.spyOn(app.get<{ run(): Promise<number> }>(kind), 'run').mockResolvedValue(0);
  }, 40000);
  beforeEach(() => { box = []; mailer.use(working, 'gui-thu@example.invalid'); });
  afterAll(async () => { await app?.close(); });

  it('opens the account only with the mailed code, once, and signs in', async () => {
    const who = person();
    const { body } = await register(who).expect(201);
    expect(body).toMatchObject({ status: 'pending', codeSent: true });
    expect(JSON.stringify(body)).not.toContain(codeOf(who.email));
    expect(sentTo(who.email)[0].text).not.toContain('Khách Bí Mật');
    await post('login', who).expect(403);
    await post('login', { ...who, password: 'sai-mat-khau' }).expect(401);
    await post('confirm-email', { ...who, code: other(codeOf(who.email)) }).expect(400);
    const done = await post('browser/confirm-email', { ...who, code: codeOf(who.email) }).expect(200);
    expect(done.headers['set-cookie'][0]).toContain('rt_refresh=');
    const me = await api().get('/api/v1/auth/me').set('Authorization', 'Bearer ' + done.body.accessToken).expect(200);
    expect(me.body.emailVerifiedAt).toBeTruthy();
    await post('confirm-email', { ...who, code: codeOf(who.email) }).expect(400);
    await post('login', who).expect(200);
    await register(who).expect(409);
  }, 30000);

  it('does not hand an account to someone who typed the address first', async () => {
    const owner = person(), stranger = { ...owner, password: randomUUID() };
    await register(stranger).expect(201);
    const first = codeOf(owner.email);
    await register(owner).expect(201);
    const code = codeOf(owner.email);
    if (first !== code) await post('confirm-email', { ...owner, code: first }).expect(400);
    await post('confirm-email', { ...stranger, code }).expect(400);
    await post('confirm-email', { ...owner, code }).expect(200);
    await post('login', stranger).expect(401);
  }, 30000);

  it('replaces the code when a new one is asked for, and refuses an old one', async () => {
    const who = person();
    await register(who).expect(201);
    await post('resend-code', { email: who.email.toUpperCase() }).expect(200);
    expect(sentTo(who.email)).toHaveLength(2);
    const { id } = await db.users.findFirstOrThrow({ where: { email: who.email } });
    expect(await db.user_tokens.count({ where: { user_id: id, purpose: 'verify_email', revoked_at: null } })).toBe(1);
    const [first, second] = sentTo(who.email).map(m => m.subject.slice(0, 6));
    if (first !== second) await post('confirm-email', { ...who, code: first }).expect(400);
    const later = Date.now() + 16 * 60_000, real = Date;
    // Expiry is compared with the API's own clock.
    global.Date = class extends real { constructor(...a: []) { super(...(a.length ? a : [later] as never)); } } as DateConstructor;
    try { await expect(app.get(AuthService).confirmEmail({ ...who, code: second })).rejects.toThrow('hết hạn'); } finally { global.Date = real; }
    await post('confirm-email', { ...who, code: second }).expect(200);
  }, 30000);

  it('stops guessing and stops flooding a mailbox', async () => {
    const who = person();
    await register(who).expect(201);
    const code = codeOf(who.email);
    for (let i = 0; i < 5; i++) await post('confirm-email', { ...who, code: other(code) }).expect(400);
    await post('confirm-email', { ...who, code }).expect(429);
    for (let i = 0; i < 4; i++) await post('resend-code', { email: who.email }).expect(200);
    await post('resend-code', { email: who.email }).expect(429);
    await register(who).expect(429);
    expect(sentTo(who.email)).toHaveLength(5);
  }, 30000);

  it('says so when Gmail is down, and lets the customer try again', async () => {
    const who = person();
    mailer.use({ sendMail: async () => { throw Object.assign(new Error('x'), { code: 'ETIMEDOUT' }); } }, 'x');
    await register(who).expect(503);
    mailer.use(working, 'gui-thu@example.invalid');
    await register(who).expect(201);
    await post('confirm-email', { ...who, code: codeOf(who.email) }).expect(200);
  }, 30000);

  it('keeps sample accounts working without a mailbox', async () => {
    const who = { email: `${randomUUID()}@example.com`, password: randomUUID() };
    expect((await register(who).expect(201)).body.status).toBe('active');
    expect(box).toHaveLength(0);
  });

  describe('forgetting the password (BR-098)', () => {
    const forgot = (email: string) => post('forgot-password', { email });
    const reset = (email: string, code: string, newPassword: string = randomUUID()) => post('reset-password', { email, code, newPassword });
    const member = async () => {
      const who = person();
      await register(who).expect(201);
      const { body } = await post('confirm-email', { ...who, code: codeOf(who.email) }).expect(200);
      box = [];
      return { ...who, refreshToken: body.refreshToken as string };
    };

    it('changes the password only with the mailed code, once, and signs other devices out', async () => {
      const who = await member(), newPassword = randomUUID();
      const { body } = await forgot(who.email.toUpperCase()).expect(200);
      expect(body).toEqual({ sent: true });
      expect(sentTo(who.email)).toHaveLength(1);
      const code = codeOf(who.email);
      await reset(who.email, other(code)).expect(400);
      await post('login', { email: who.email, password: who.password }).expect(200);
      await reset(who.email, code, newPassword).expect(200);
      await reset(who.email, code).expect(400);
      await post('login', { email: who.email, password: who.password }).expect(401);
      await post('login', { email: who.email, password: newPassword }).expect(200);
      await post('refresh', { refreshToken: who.refreshToken }).expect(401);
    }, 30000);

    it('answers the same for an unknown address and mails nobody', async () => {
      const email = person().email;
      expect((await forgot(email).expect(200)).body).toEqual({ sent: true });
      expect(box).toHaveLength(0);
      await reset(email, '123456').expect(400);
    });

    it('stops guesses, even after asking for a new code', async () => {
      const who = await member();
      await forgot(who.email).expect(200);
      for (let i = 0; i < 5; i++) await reset(who.email, other(codeOf(who.email))).expect(400);
      await forgot(who.email).expect(200);
      await reset(who.email, codeOf(who.email)).expect(429);
      await post('login', { email: who.email, password: who.password }).expect(200);
    }, 30000);

    it('takes neither an older code, a cancelled one, a sign-up code nor another account\'s', async () => {
      const [who, neighbour] = [await member(), await member()];
      await forgot(who.email).expect(200);
      const first = codeOf(who.email);
      await forgot(who.email).expect(200);
      const second = codeOf(who.email);
      if (first !== second) await reset(who.email, first).expect(400);
      await reset(neighbour.email, second).expect(400);
      const user = await db.users.findFirstOrThrow({ where: { email: who.email } });
      await db.user_tokens.updateMany({ where: { user_id: user.id, purpose: 'reset_password', revoked_at: null }, data: { revoked_at: new Date() } });
      await reset(who.email, second).expect(400);
      const pending = person();
      await register(pending).expect(201);
      await reset(pending.email, codeOf(pending.email)).expect(400);
    }, 30000);

    it('sends a sample account\'s code to the sender, not to the page', async () => {
      const email = `${randomUUID()}@demo.invalid`;
      await register({ email, password: randomUUID() }).expect(201);
      expect((await forgot(email).expect(200)).body).toEqual({ sent: true });
      expect(box).toHaveLength(1);
      expect(box[0]).toMatchObject({ to: 'gui-thu@example.invalid' });
      expect(box[0].subject).toContain(email);
    });

    it('says so when the email cannot be sent, and prints no code to the page without Gmail', async () => {
      const who = await member();
      mailer.use({ sendMail: async () => { throw Object.assign(new Error('x'), { code: 'EAUTH' }); } }, 'gui-thu@example.invalid');
      expect(JSON.stringify((await forgot(who.email).expect(503)).body)).not.toMatch(/\b\d{6}\b/);
      mailer.use(undefined, '');
      expect((await forgot(who.email).expect(200)).body).toEqual({ sent: true });
    }, 30000);
  });
});
