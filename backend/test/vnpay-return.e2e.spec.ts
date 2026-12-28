import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';

const SECRET = 'test-only-secret';
type User = { id: string; email: string; auth: { Authorization: string } };

describe('VNPay return address', () => {
  let app: INestApplication;
  let db: PrismaService;
  let customer: User;
  let owner: User;
  let productId: string;
  const settings: Record<string, string> = {
    VNPAY_TMN_CODE: 'TESTCODE', VNPAY_HASH_SECRET: SECRET, WEB_URL: 'http://localhost:5173', VNPAY_RETURN_URL: '',
  };
  const api = () => request(app.getHttpServer());

  async function user(fullName: string, role?: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    if (role) {
      const { id } = await db.roles.findUniqueOrThrow({ where: { code: role } });
      await db.user_roles.create({ data: { user_id: body.id, role_id: id } });
    }
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return { id: body.id, email, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    const config = app.get(ConfigService);
    const real = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string) => key in settings ? settings[key] : real(key)) as never);
    const admin = await user('Admin vnpay', 'admin');
    owner = await user('Chu tiem vnpay');
    customer = await user('Khach vnpay');
    const shop = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Tiem vnpay', city: 'Ha Noi', addressLine: '10 Cau Giay', isSeller: true, isServiceProvider: true,
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shop}/verify`).set(admin.auth).expect(200);
    const category = await db.categories.findFirstOrThrow({ where: { code: 'SSD' } });
    const brand = await db.brands.findFirstOrThrow();
    productId = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: shop, categoryId: category.id, brandId: brand.id, sku: 'VP-' + randomUUID().slice(0, 8),
      name: 'SSD vnpay', description: 'SSD', price: 500000, warrantyMonths: 12, status: 'pending',
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/products/${productId}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${productId}/inventory`).set(owner.auth).send({ onHand: 30 }).expect(200);
  }, 30000);
  afterAll(async () => { await app?.close(); });

  async function order() {
    await api().post('/api/v1/cart/items').set(customer.auth).send({ productId, quantity: 1, price: 500000 }).expect(201);
    const cart = (await api().get('/api/v1/cart').set(customer.auth).expect(200)).body;
    const { body } = await api().post('/api/v1/checkouts').set(customer.auth).set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Khach Vnpay', phone: '0912345678', address: '12 Tran Phu, Ha Noi', version: cart.version }).expect(201);
    return { id: body.orders[0].id as string, checkoutId: body.checkoutId as string };
  }
  async function pay(checkoutId: string, method = 'vnpay_sandbox') {
    return (await api().post('/api/v1/payments').set(customer.auth).send({ checkoutGroupId: checkoutId, method }).expect(201)).body;
  }
  function returned(paymentId: string, code: string, transaction: string, amount = 500000, secret = SECRET) {
    const query = new URLSearchParams(Object.entries({
      vnp_Amount: String(amount * 100), vnp_BankCode: 'NCB', vnp_OrderInfo: 'RepairTech', vnp_PayDate: '20261228200000', vnp_ResponseCode: code,
      vnp_TmnCode: 'TESTCODE', vnp_TransactionNo: transaction, vnp_TransactionStatus: code, vnp_TxnRef: paymentId,
    }).sort(([a], [b]) => a < b ? -1 : 1));
    query.set('vnp_SecureHash', createHmac('sha512', secret).update(query.toString()).digest('hex'));
    return api().get('/api/v1/payments/vnpay/return?' + query);
  }
  const statusOf = async (id: string) => (await db.orders.findUniqueOrThrow({ where: { id } })).status;
  const number = () => String(Date.now()) + Math.floor(Math.random() * 1000);

  it('settles once from the signed return address (BR-067)', async () => {
    await api().get('/api/v1/payments/methods').expect(200).expect(({ body }) => expect(body).toEqual({ vnpay: true }));
    const { id, checkoutId } = await order();
    const payment = await pay(checkoutId);
    expect(new URL(payment.paymentUrl).searchParams.get('vnp_ReturnUrl')).toBe('http://localhost:5173/thanh-toan');
    const tx = number();
    await returned(payment.id, '00', tx, 500000, 'forged').expect(200).expect(({ body }) => expect(body).toEqual({ status: 'invalid' }));
    await returned(payment.id, '00', tx, 1000).expect(200).expect(({ body }) => expect(body).toEqual({ status: 'invalid' }));
    expect(await statusOf(id)).toBe('pending');
    for (let i = 0; i < 2; i++) {
      await returned(payment.id, '00', tx).expect(200).expect(({ body }) => expect(body).toMatchObject({ status: 'paid', orderId: id, amount: 500000 }));
    }
    expect(await statusOf(id)).toBe('confirmed');
    expect(await db.payment_transactions.count({ where: { payment_id: payment.id } })).toBe(1);
  }, 20000);

  it('lets the customer try again after leaving the gateway, or switch to cash', async () => {
    const [first, second] = [await order(), await order()];
    // Both carry transaction number 0, as VNPay sends when nothing was paid.
    for (const { id, checkoutId } of [first, second]) {
      const payment = await pay(checkoutId);
      await returned(payment.id, '24', '0').expect(200).expect(({ body }) => expect(body.status).toBe('failed'));
      expect(await db.payments.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: 'failed' });
      expect(await statusOf(id)).toBe('pending');
    }
    const again = await pay(first.checkoutId);
    await returned(again.id, '00', number()).expect(200).expect(({ body }) => expect(body.status).toBe('paid'));
    await pay(second.checkoutId, 'cod');
    await api().post(`/api/v1/seller/orders/${second.id}/status`).set(owner.auth).send({ status: 'confirmed' }).expect(200);
  }, 20000);
});
