import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';

describe('Sign-in limits and one-time codes', () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const account = async () => {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    await api().post('/api/v1/auth/register').send({ email, password, fullName: 'Limit' }).expect(201);
    return { email, password };
  };
  const login = (email: string, password: string) => api().post('/api/v1/auth/login').send({ email, password });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
  }, 20000);
  afterAll(async () => { await app?.close(); });

  it('blocks guessing one account, on both login routes, without affecting others', async () => {
    const victim = await account();
    const other = await account();
    for (let i = 0; i < 10; i++) await login(victim.email.toUpperCase(), 'wrong-password').expect(401);
    await login(victim.email, victim.password).expect(429);
    await api().post('/api/v1/auth/browser/login').set('X-RepairTech', 'web').send(victim).expect(429);
    await login(other.email, other.password).expect(200);
  }, 30000);

  it('forgets earlier mistakes after a correct login', async () => {
    const user = await account();
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 6; i++) await login(user.email, 'wrong-password').expect(401);
      await login(user.email, user.password).expect(200);
    }
  }, 30000);

  it('limits reset requests and returns codes only in demo mode', async () => {
    const user = await account();
    const forgot = () => api().post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect((await forgot().expect(200)).body.devResetToken).toBeTruthy();
    const mode = process.env.DEV_AUTO_ACTIVATE;
    process.env.DEV_AUTO_ACTIVATE = 'false';
    try {
      expect((await forgot().expect(200)).body).toEqual({ sent: true });
      const { body } = await api().post('/api/v1/auth/register')
        .send({ email: `${randomUUID()}@demo.invalid`, password: randomUUID(), fullName: 'Pending' }).expect(201);
      expect(body.status).toBe('pending');
      expect(body).not.toHaveProperty('devVerificationToken');
    } finally { process.env.DEV_AUTO_ACTIVATE = mode; }
    for (let i = 0; i < 3; i++) await forgot().expect(200);
    await forgot().expect(429);
  }, 30000);
});
