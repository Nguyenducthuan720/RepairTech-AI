import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { FixedAdminService } from '../src/modules/auth/fixed-admin.service';
import { PrismaService } from '../src/prisma/prisma.module';

describe('The admin account kept by configuration (BR-109)', () => {
  let app: INestApplication, db: PrismaService, fixed: FixedAdminService;
  const email = `${randomUUID()}@demo.invalid`, password = randomUUID();
  const login = (secret: string) => request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: secret });
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes('repairtech_test')) throw new Error('Use the test database');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    [db, fixed] = [app.get(PrismaService), app.get(FixedAdminService)];
  }, 30000);
  afterAll(async () => {
    await db.users.updateMany({ where: { email }, data: { status: 'archived', roles: ['customer'] } });
    await app.close();
  });

  it('creates it, then repairs a changed password, a lost role and a lock without touching a correct one', async () => {
    expect(await fixed.ensure(email.toUpperCase(), password)).toBe(true);
    await login(password).expect(200);
    const before = await db.users.findFirstOrThrow({ where: { email } });
    expect(before.roles).toContain('admin');
    await fixed.ensure(email, password);
    expect((await db.users.findFirstOrThrow({ where: { email } })).password_hash).toBe(before.password_hash);
    await db.users.update({ where: { id: before.id }, data: { password_hash: 'x', roles: ['customer'], status: 'locked' } });
    await login(password).expect(401);
    await fixed.ensure(email, password);
    const { body } = await login(password).expect(200);
    await request(app.getHttpServer()).get('/api/v1/admin/trends?days=7').set('Authorization', `Bearer ${body.accessToken}`).expect(200);
  }, 30000);

  it('does nothing without a usable setting', async () => {
    const other = `${randomUUID()}@demo.invalid`;
    for (const [a, p] of [[other, ''], ['', password], [other, 'ngan'], ['khong-phai-email', password], [undefined, undefined]]) {
      expect(await fixed.ensure(a, p)).toBe(false);
    }
    expect(await db.users.count({ where: { email: other } })).toBe(0);
  });
});
