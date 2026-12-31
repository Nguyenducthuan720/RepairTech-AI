import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GoogleService } from '../src/modules/auth/google.service';
import { PrismaService } from '../src/prisma/prisma.module';
import { configureApp } from '../src/setup';

describe('Signing in with Google (BR-097)', () => {
  let app: INestApplication, db: PrismaService;
  const client = 'thu-nghiem.apps.googleusercontent.com', kid = 'khoa-1';
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }), stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const before = process.env.GOOGLE_CLIENT_ID;
  const gmail = () => `${randomUUID()}@gmail.com`;
  const sign = (claims: object, { key = pair.privateKey, ...options }: { key?: typeof pair.privateKey; keyid?: string; expiresIn?: number; audience?: string; issuer?: string } = {}) =>
    new JwtService({}).sign({ email_verified: true, name: 'Khách Google', ...claims }, {
      algorithm: 'RS256', privateKey: key.export({ type: 'pkcs8', format: 'pem' }) as string,
      keyid: kid, expiresIn: 3600, audience: client, issuer: 'https://accounts.google.com', ...options,
    });
  const api = () => request(app.getHttpServer());
  const enter = (credential: string) => api().post('/api/v1/auth/browser/google').set('X-RepairTech', 'web').send({ credential });
  const me = async (token: string) => (await api().get('/api/v1/auth/me').set('Authorization', 'Bearer ' + token).expect(200)).body;

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes('repairtech_test')) throw new Error('Use the test database');
    process.env.GOOGLE_CLIENT_ID = client;
    jest.spyOn(GoogleService.prototype as unknown as { fetchKeys: () => Promise<unknown> }, 'fetchKeys')
      .mockResolvedValue([{ ...pair.publicKey.export({ format: 'jwk' }), kid }]);
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
  }, 40000);
  afterAll(async () => {
    await app?.close();
    if (before === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = before;
  });

  it('creates a customer once and finds the same one next time', async () => {
    const email = gmail();
    const first = await enter(sign({ email: email.toUpperCase() })).expect(200);
    expect(first.headers['set-cookie'][0]).toContain('HttpOnly');
    const user = await me(first.body.accessToken);
    expect(user).toMatchObject({ email, fullName: 'Khách Google', roles: ['customer'] });
    expect(user.emailVerifiedAt).toBeTruthy();
    expect((await me((await enter(sign({ email })).expect(200)).body.accessToken)).id).toBe(user.id);
    // No password was chosen, so none works.
    await api().post('/api/v1/auth/login').send({ email, password: 'bat-ky-mat-khau' }).expect(401);
  }, 20000);

  it('creates one account when two tabs sign up together', async () => {
    const email = gmail();
    const [a, b] = await Promise.all([enter(sign({ email })), enter(sign({ email }))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await db.users.count({ where: { email } })).toBe(1);
  }, 20000);

  it('opens the account that already uses this email, and keeps its password', async () => {
    const who = { email: gmail(), password: randomUUID() };
    const { body } = await api().post('/api/v1/auth/register').send({ ...who, fullName: 'Tên cũ' }).expect(201);
    expect(await me((await enter(sign({ email: who.email })).expect(200)).body.accessToken)).toMatchObject({ id: body.id, fullName: 'Tên cũ' });
    await api().post('/api/v1/auth/login').send(who).expect(200);
  }, 20000);

  it('drops the password of whoever typed the address without proving it', async () => {
    const email = gmail();
    const { id } = await db.users.create({ data: { email, full_name: 'Người lạ', password_hash: 'x', status: 'pending', roles: ['customer'] } });
    expect((await me((await enter(sign({ email })).expect(200)).body.accessToken)).id).toBe(id);
    expect(await db.users.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'active', password_hash: null });
  }, 20000);

  it('keeps a locked account out', async () => {
    const email = gmail();
    await db.users.create({ data: { email, full_name: 'Bị khóa', status: 'locked', roles: ['customer'] } });
    await enter(sign({ email })).expect(403);
  });

  it('refuses anything Google did not sign for this website', async () => {
    const email = gmail();
    const bad = [
      sign({ email }, { key: stranger.privateKey }), sign({ email }, { keyid: 'khoa-la' }),
      sign({ email }, { audience: 'web-khac.apps.googleusercontent.com' }), sign({ email }, { issuer: 'https://gia-mao.example' }),
      sign({ email }, { expiresIn: -10 }), sign({ email, email_verified: false }), sign({ email: `${randomUUID()}@truong-hoc.edu.vn` }),
      new JwtService({ secret: process.env.JWT_SECRET }).sign({ email, email_verified: true }, { keyid: kid, audience: client, issuer: 'https://accounts.google.com' }),
      'khong-phai-la-mot-token-nao-ca',
    ];
    for (const credential of bad) await enter(credential).expect(401);
    expect(await db.users.count({ where: { email } })).toBe(0);
    await api().post('/api/v1/auth/browser/google').send({ credential: sign({ email }) }).expect(403);
  }, 20000);

  it('is off without a client id', async () => {
    expect((await api().get('/api/v1/auth/options').expect(200)).body).toEqual({ googleClientId: client });
    process.env.GOOGLE_CLIENT_ID = '';
    try {
      expect((await api().get('/api/v1/auth/options').expect(200)).body).toEqual({ googleClientId: null });
      await enter(sign({ email: gmail() })).expect(401);
      // The client secret pasted by mistake must not reach the page
      process.env.GOOGLE_CLIENT_ID = 'GOCSPX-khong-phai-client-id';
      expect((await api().get('/api/v1/auth/options').expect(200)).body).toEqual({ googleClientId: null });
    } finally { process.env.GOOGLE_CLIENT_ID = client; }
  });
});
