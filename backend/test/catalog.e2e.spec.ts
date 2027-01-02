import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';

describe('PostgreSQL demo API', () => {
  let app: INestApplication;
  let db: PrismaService;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
  }, 15000);

  afterAll(async () => { await app?.close(); });

  it('serves only fixed illustrations for missing product images', async () => {
    for (const code of ['SSD', 'RAM', 'FAN', 'HDD', 'PSU']) {
      await api().get('/api/v1/part-illustrations/' + code).expect('Content-Type', /image\/svg/).expect(200);
    }
    await api().get('/api/v1/part-illustrations/unknown').expect(404);
  });

  it('serves health, metrics and OpenAPI', async () => {
    await api().get('/health').expect(200, { status: 'ok' });
    await api().get('/metrics').expect(200, /repairtech_/);
    await api().get('/docs-json').expect(200, /api\/v1\/products/);
  });

  it('reads price, availability, pagination and detail', async () => {
    const { body } = await api().get('/api/v1/products?q=bat-45&pageSize=1').expect(200);
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({ price: 650000, available: 1, isDemo: true });
    await api().get('/api/v1/products/' + body.items[0].id).expect(200, body.items[0]);
    await api().get('/api/v1/products/' + randomUUID()).expect(404);
  });

  it('searches without accents and reports a corrected spelling', async () => {
    const search = async (q: string) => (await api().get('/api/v1/products').query({ q, sort: 'relevance' }).expect(200)).body;
    const [{ sku, name }] = (await search('BAT-45')).items;
    const word = name.split(/\s+/).find((w: string) => /^[a-z]{5,}$/i.test(w));
    if (word) {
      const typo = word[1] + word[0] + word.slice(2);
      const { correctedQuery, items } = await search(typo);
      expect(correctedQuery).toBe(word.toLowerCase());
      expect(items.length).toBeGreaterThan(0);
    }
    expect((await search(sku.toLowerCase())).correctedQuery).toBeUndefined();
    expect(await search('zzqqxx')).toMatchObject({ total: 0, items: [] });
  });

  it('filters by verified device model', async () => {
    const { body } = await api().get('/api/v1/device-models').expect(200);
    const model = body.find((d: { model: string }) => d.model === 'Tower X');
    await api().get('/api/v1/device-models/' + model.id + '/compatible-parts?q=BAT').expect(200)
      .expect(({ body }) => { expect(body.total).toBe(0); });
  });

  it('filters by several specifications at once', async () => {
    const find = async (specs: object) => (await api().get('/api/v1/products').query({ specs: JSON.stringify(specs), pageSize: 100 }).expect(200)).body.total;
    const db = app.get(PrismaService);
    const [product] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM catalog LIMIT 1`;
    const { specifications } = await db.products.findUniqueOrThrow({ where: { id: product.id }, select: { specifications: true } });
    const set = (value: object) => db.products.update({ where: { id: product.id }, data: { specifications: value } });
    const mark = randomUUID();
    try {
      await set({ 'Memory Type': 'DDR5', Capacity: mark });
      expect(await find({ Capacity: mark })).toBe(1);
      expect(await find({ Capacity: mark, 'Memory Type': 'DDR5' })).toBe(1);
      expect(await find({ Capacity: mark, 'Memory Type': 'DDR4' })).toBe(0);
    } finally {
      await set(specifications as object);
    }
    for (const specs of ['[]', '{', '{"a":"\\u0000"}']) await api().get('/api/v1/products').query({ specs }).expect(400);
  });

  it('requires authentication before AI requests', async () => {
    await api().post('/api/v1/ai/preview')
      .send({ deviceModel: 'Laptop', symptoms: 'Pin không sạc' }).expect(401);
  });

  it.each(['?page=-1', '?pageSize=101', '?unknown=true', '/abc'])('rejects invalid input %s', async input => {
    await api().get('/api/v1/products' + input).expect(400);
  });

  it('registers a customer, rotates exactly once, then logs out', async () => {
    const login = { email: randomUUID() + '@demo.invalid', password: randomUUID() };
    const registration = { ...login, fullName: 'Test customer' };
    await api().post('/api/v1/auth/register').send({ ...registration, role: 'admin' }).expect(400);
    await api().post('/api/v1/auth/register').send(registration).expect(201);
    await api().post('/api/v1/auth/register').send(registration).expect(409);
    const { body } = await api().post('/api/v1/auth/login').send(login).expect(200);
    await api().get('/api/v1/auth/me').expect(401);
    await api().get('/api/v1/auth/me').set('Authorization', 'Bearer ' + body.accessToken).expect(200)
      .expect(({ body }) => { expect(body.roles).toEqual(['customer']); });
    const refresh = (refreshToken: string) => api().post('/api/v1/auth/refresh').send({ refreshToken });
    const rotations = await Promise.all([refresh(body.refreshToken), refresh(body.refreshToken)]);
    // Two reloads in a row both keep the session, but a replaced token stops working after 10 seconds.
    expect(rotations.map(r => r.status)).toEqual([200, 200]);
    const [fresh, sibling] = rotations.map(r => r.body);
    const token_hash = createHash('sha256').update(body.refreshToken).digest('hex');
    await db.user_tokens.update({ where: { token_hash }, data: { revoked_at: new Date(Date.now() - 11_000) } });
    await refresh(body.refreshToken).expect(401);
    const { body: last } = await refresh(fresh.refreshToken).expect(200);
    await api().post('/api/v1/auth/logout').send({ refreshToken: last.refreshToken }).expect(204);
    for (const token of [last, sibling, fresh]) await refresh(token.refreshToken).expect(401);
    const browser = request.agent(app.getHttpServer());
    const web = '/api/v1/auth/browser/';
    await browser.post(web + 'login').send(login).expect(403);
    const session = await browser.post(web + 'login').set('X-RepairTech', 'web').send(login).expect(200);
    expect(session.body.refreshToken).toBeUndefined();
    expect(session.headers['set-cookie'][0]).toContain('HttpOnly');
    await browser.post(web + 'refresh').set('X-RepairTech', 'web').expect(200)
      .expect(({ body }) => { expect(body.accessToken).toBeTruthy(); });
    await browser.post(web + 'logout').set('X-RepairTech', 'web').expect(204);
    await browser.post(web + 'refresh').set('X-RepairTech', 'web').expect(200, { accessToken: null });
  }, 15000);

  it('owns cart lines, validates prices and serializes competing COD checkouts', async () => {
    const root = '/api/v1';
    async function customer() {
      const login = { email: randomUUID() + '@demo.invalid', password: randomUUID() };
      await api().post(root + '/auth/register').send({ ...login, fullName: 'Test Buyer' }).expect(201);
      const { body } = await api().post(root + '/auth/login').send(login).expect(200);
      return { Authorization: 'Bearer ' + body.accessToken };
    }
    const users = await Promise.all([customer(), customer()]);
    const lookup = async () => (await api().get(root + '/products?q=BAT-45')).body.items[0];
    const product = await lookup();
    expect(product.available).toBe(1);
    const line = { productId: product.id, quantity: 1, price: product.price };
    const url = root + '/cart/items';
    await api().get(root + '/cart').expect(401);
    await api().post(url).set(users[0]).send({ ...line, price: 1 }).expect(409);
    await api().post(url).set(users[0]).send({ ...line, quantity: 0 }).expect(400);
    const carts = await Promise.all(users.map(u => api().post(url).set(u).send(line).expect(201)));
    const item = url + '/' + carts[0].body.items[0].id;
    await api().delete(item).set(users[1]).expect(404);
    await api().patch(item).set(users[0]).send({ quantity: 2, price: line.price }).expect(409);
    const address = { recipient: 'Test Buyer', phone: '0900000000', address: 'Demo address' };
    const keys = users.map(() => randomUUID());
    const submit = (i: number, body = address) => api().post(root + '/checkouts')
      .set(users[i]).set('Idempotency-Key', keys[i]).send({ ...body, version: carts[i].body.version });
    await api().post(root + '/checkouts').set(users[0]).send({ ...address, version: carts[0].body.version }).expect(400);
    await api().post(root + '/checkouts').set(users[0]).set('Idempotency-Key', keys[0])
      .send({ ...address, version: '0'.repeat(64) }).expect(409);
    const results = await Promise.all([submit(0), submit(1)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const winner = results.findIndex(r => r.status === 201);
    const other = 1 - winner;
    const order = results[winner].body.orders[0];
    expect(order.total).toBe(650000);
    expect((await lookup()).available).toBe(0);
    expect((await submit(winner).expect(201)).body.checkoutId).toBe(order.checkoutId);
    await submit(winner, { ...address, address: 'Changed address' }).expect(409);
    const orderUrl = root + '/orders/' + order.id;
    await api().get(orderUrl).set(users[other]).expect(404);
    await api().post(orderUrl + '/cancel').set(users[other]).expect(404);
    expect((await api().get(root + '/cart').set(users[winner])).body.items).toHaveLength(0);
    const remaining = (await api().get(root + '/cart').set(users[other])).body;
    expect(remaining.items).toHaveLength(1);
    expect(remaining.canCheckout).toBe(false);
    await api().post(orderUrl + '/cancel').set(users[winner]).expect(200);
    await api().post(orderUrl + '/cancel').set(users[winner]).expect(200);
    expect((await lookup()).available).toBe(1);
    await api().delete(url + '/' + remaining.items[0].id).set(users[other]).expect(200);
  }, 30000);
});
