import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { ServicesCatalogService } from '../src/modules/services/services.service';
import { AppModule } from '../src/app.module';
import { parseShopping } from '../src/modules/catalog/shopping-query';
import { configureApp } from '../src/setup';
import { vietnamSlot } from './slots';
import { PrismaService } from '../src/prisma/prisma.module';

describe('Deep API Audit & New Services E2E', () => {
  let app: INestApplication;
  let db: PrismaService;
  const api = () => request(app.getHttpServer());
  const vnpSecret = 'test-vnpay-hash-secret-32chars-00';

  function signVnpayParams(params: Record<string, string>) {
    const sortedKeys = Object.keys(params).sort();
    const qs = sortedKeys
      .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`)
      .join('&');
    const hash = createHmac('sha512', vnpSecret).update(Buffer.from(qs, 'utf-8')).digest('hex');
    return `${qs}&vnp_SecureHash=${hash}`;
  }

  async function registerAndLogin(fullName: string) {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const reg = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return {
      id: reg.body.id as string,
      email,
      password,
      refreshToken: login.body.refreshToken as string,
      auth: { Authorization: `Bearer ${login.body.accessToken}` },
    };
  }

  async function grantRole(userId: string, roleCode: string) {
    const role = await db.roles.findUniqueOrThrow({ where: { code: roleCode } });
    await db.user_roles.upsert({
      where: { user_id_role_id: { user_id: userId, role_id: role.id } },
      update: {},
      create: { user_id: userId, role_id: role.id },
    });
  }

  beforeAll(async () => {
    process.env.VNPAY_TMN_CODE = 'TESTTMN';
    process.env.VNPAY_HASH_SECRET = vnpSecret;
    process.env.VNPAY_RETURN_URL = 'http://127.0.0.1:5173/payment-result';
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
  }, 20000);

  afterAll(async () => {
    await app?.close();
  });

  it('checks hardware compatibility and budget constraints across 1,536 PC build requests', async () => {
    // Deliberately include cheaper incompatible options. No dependence on demo stock or external AI.
    const part = (categoryCode: string, name: string, specs: Record<string,string> = {}, price = 1000000n) => ({
      id: name, categoryCode, name, price, specs, available: 2, providerId: 'fixture', warrantyMonths: 12,
    });
    const parts = [
      part('RAM', '16 GB (2 x 8 GB) DDR5-5600 SO-DIMM', {}, 100n),
      part('PSU', 'ATX 400 W Gold VERTEX GX', {}, 200n),
      part('CPU', 'Ryzen 5 9600X', { socket: 'AM5', coreCount: '6' }),
      part('MAINBOARD', 'B850 TOMAHAWK MAX WIFI', { socket: 'AM5', 'Memory Type': 'DDR5' }),
      part('CPU', 'Ryzen 7 5800X', { socket: 'AM4', coreCount: '8' }),
      part('MAINBOARD', 'B550-A PRO', { socket: 'AM4', 'Memory Type': 'DDR4' }),
      part('GPU', 'RTX 5070 Founders Edition', { VRAM: '12' }),
      part('GPU', 'RTX 5080 Founders Edition', { VRAM: '16' }, 1500000n),
      part('RAM', '32 GB (2 x 16 GB) DDR4-3200'),
      part('RAM', '32 GB (2 x 16 GB) DDR5-6000'),
      part('PSU', 'ATX 850 W Gold VERTEX GX'),
      part('PSU', 'SFX 850 W Platinum'),
      part('SSD', '1 TB M.2-2280 NVME PCIe 4.0'),
      part('SSD', '1 TB M.2-2280 NVME PCIe 5.0'),
      part('FAN', 'Peerless Assassin 120 SE 66'),
      part('CASE', 'Fractal Design Pop Air ATX'),
      part('HDD', 'Barracuda Compute 2 TB 3.5" 7200 RPM'),
      part('SCREEN', 'Desktop monitor'),
      part('KEYBOARD', 'Bàn phím USB'),
    ];
    const service = app.get(ServicesCatalogService);
    const query = jest.spyOn(db, '$queryRaw').mockResolvedValue(parts);
    const labor = jest.spyOn(db.service_prices, 'findMany').mockResolvedValue([]);
    const oldUrl = process.env.AI_SERVICE_URL;
    delete process.env.AI_SERVICE_URL;
    let tested = 0;
    try {
      for (const purpose of ['gaming', 'coding', 'office', 'workstation'] as const)
      for (const memoryType of ['any', 'DDR4', 'DDR5'] as const)
      for (const psuFormFactor of ['ATX', 'SFX'] as const)
      for (const modernOnly of [true, false])
      for (const needStorageHdd of [true, false])
      for (const includePeripherals of [true, false])
      for (const budgetVnd of [500000, 5000000, 6999999, 7000000, 8000000, 8500000, 10000000, 15000000]) {
        tested++;
        const dto = { purpose, memoryType, psuFormFactor, modernOnly, needStorageHdd, includePeripherals, budgetVnd };
        if (modernOnly && memoryType === 'DDR4') {
          await expect(service.suggestPcBuild(dto)).rejects.toThrow('DDR5');
          continue;
        }
        const result = await service.suggestPcBuild(dto);
        const seen = new Set<string>();
        for (const build of result.builds) {
          const by = Object.fromEntries(build.items.map(i => [i.categoryCode, i]));
          const key = build.items.map(i => i.productId).sort().join('|');
          expect(seen.has(key)).toBe(false);
          seen.add(key);
          expect(build.partsTotal).toBeLessThanOrEqual(budgetVnd);
          expect(build.addToCartPayload.items.reduce((n, i) => n + i.price * i.quantity, 0)).toBe(build.partsTotal);
          expect(build.remainingBudget).toBe(budgetVnd - build.partsTotal);
          expect(build.complete).toBe(build.missingCategories.length === 0);
          if (by.RAM) expect(by.RAM.name).not.toContain('SO-DIMM');
          if (by.PSU) expect(by.PSU.name).toContain(psuFormFactor + ' 850 W');
          if (!build.complete) continue;
          expect(by.CPU.specs.socket).toBe(by.MAINBOARD.specs.socket);
          expect(by.RAM.name).toContain(by.MAINBOARD.specs['Memory Type']);
          if (memoryType !== 'any') expect(by.RAM.name).toContain(memoryType);
          if (modernOnly) expect(by.CPU.specs.socket).toBe('AM5');
          expect(Boolean(by.HDD)).toBe(needStorageHdd);
          expect(Boolean(by.SCREEN && by.KEYBOARD)).toBe(includePeripherals);
          expect(Boolean(by.GPU)).toBe(!build.integrated);
          if (purpose === 'gaming' || purpose === 'workstation') expect(by.GPU).toBeDefined();
          if (purpose === 'workstation') expect(Number(by.GPU.specs.VRAM)).toBeGreaterThanOrEqual(16);
        }
        if (budgetVnd === 15000000 && memoryType !== 'DDR4') expect(result.builds[0]?.complete).toBe(true);
      }
      expect(tested).toBe(1536);
      query.mockResolvedValueOnce([]);
      expect((await service.suggestPcBuild({ purpose: 'gaming', budgetVnd: 20000000 })).builds).toEqual([]);
    } finally {
      query.mockRestore();
      labor.mockRestore();
      if (oldUrl !== undefined) process.env.AI_SERVICE_URL = oldUrl;
    }
  }, 30000);

  it('parses shopping constraints without swallowing repair or hazard reports', () => {
    expect(parseShopping('Shop có RAM DDR5 32GB dưới 3 triệu, còn hàng không?')).toMatchObject({
      category: 'RAM', terms: ['ddr5'], max: 2999999, capacityGB: 32,
    });
    expect(parseShopping('Shop có bán màn hình Dell 24 inch từ 2 đến 3 triệu không?')).toMatchObject({
      category: 'SCREEN', terms: ['dell', '24'], min: 2000000, max: 3000000,
    });
    expect(parseShopping('Tìm SSD 1TB dưới 1tr5')).toMatchObject({ capacityGB: 1000, max: 1499999 });
    expect(parseShopping('Có màn hình Dell 24inch không?')).toMatchObject({ category: 'SCREEN', terms: ['dell','24'] });
    expect(parseShopping('Tìm RAM từ 2 triệu đến 1 triệu')?.clarify).toBeTruthy();
    for (const prompt of ['Pin phồng, shop có pin mới không?', 'Sạc có mùi khét giá bao nhiêu?',
      'Shop có pin cho swollen battery?', 'Giá thay màn hình lỗi?', 'Máy ko sạc, mua gì?', 'PC build RAM 32GB giá rẻ']) {
      expect(parseShopping(prompt)).toBeNull();
    }
  });

  it('keeps diagnosis private, rejects unapproved evidence and preserves the conversation during outages', async () => {
    const user = await registerAndLogin('Diagnosis owner');
    const other = await registerAndLogin('Other customer');
    const admin = await registerAndLogin('Knowledge reviewer');
    await grantRole(admin.id, 'admin');
    const docs = '/api/v1/admin/knowledge-documents';
    const doc = (await api().post(docs).set(admin.auth).send({
      code: 'KB-DX-' + randomUUID().slice(0, 6), title: 'Kiểm tra bộ nhớ',
      version: '1', sourceUrl: 'https://example.invalid/memory', chunks: ['Kiểm tra tình trạng bộ nhớ.'],
    }).expect(201)).body;
    const chunk = (await db.knowledge_chunks.findFirstOrThrow({ where: { doc_id: doc.id } })).id;
    const base = '/api/v1/ai/conversations';
    await api().post(base).send({}).expect(401);
    const conv = (await api().post(base).set(user.auth).send({ deviceDescription: 'Laptop · QA' }).expect(201)).body;
    const path = base + '/' + conv.id + '/messages';
    const ask = (content: string) => api().post(path).set(user.auth).send({ content });
    await api().post(path).set(other.auth).send({ content: 'máy chậm' }).expect(404);
    await ask('   ').expect(400);
    await ask('Trả lời "Máy bị gì?": ').expect(400);
    await ask('a'.repeat(4001)).expect(400);
    await api().get('/api/v1/ai/admin/metrics').set(user.auth).expect(403);

    const oldUrl = process.env.AI_SERVICE_URL;
    const oldToken = process.env.AI_INTERNAL_TOKEN;
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:8000';
    process.env.AI_INTERNAL_TOKEN = 'test-only';
    const remote = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      const clarification = (await ask('Tìm RAM tương thích với máy mình').expect(201)).body;
      expect(clarification).toMatchObject({ intent: 'shopping', needMoreInformation: true, products: [] });
      expect(remote).not.toHaveBeenCalled();
      await ask('Thiếu RAM khi chạy nhiều ứng dụng').expect(503);
      const reply = {
        modelVersion: 'test', promptVersion: 'test', summary: 'Kiểm tra RAM', needMoreInformation: false,
        sources: [{ id: chunk, url: 'https://example.invalid/memory' }], questions: [], symptoms: ['thiếu RAM'],
        possibleFaults: [{ faultCode: 'MEMORY_FAILURE', partCategoryCode: 'RAM', priority: 'MEDIUM',
          description: 'Kiểm tra dung lượng', sourceIds: [chunk] }],
      };
      remote.mockResolvedValueOnce(Response.json({ ...reply, possibleFaults: [] }));
      await ask('Máy vẫn chậm').expect(503);
      remote.mockResolvedValueOnce(Response.json(reply));
      await ask('RAM đầy').expect(503);
      expect(await db.ai_analyses.count({ where: { conversation_id: conv.id } })).toBe(0);
      await api().post(docs + '/' + doc.id + '/approve').set(admin.auth).expect(200);
      remote.mockResolvedValueOnce(Response.json(reply));
      const answer = (await ask('RAM LPDDR5').expect(201)).body;
      const body = JSON.parse(String(remote.mock.calls.at(-1)?.[1]?.body));
      expect(body.device_kind).toBe('laptop');
      expect(body.messages[0].content).toContain('Thiếu RAM');
      expect(answer.sourceReferences[0].chunkId).toBe(chunk);
      expect(answer.referenceParts).toEqual([]);
      const rec = answer.recommendations[0];
      expect(rec.product).toBeNull();
      expect(rec.compatibilityStatus).toBe('unknown');
      const analysis = '/api/v1/ai/analyses/' + answer.analysisId;
      await api().get(analysis).set(other.auth).expect(404);
      await api().post(analysis + '/feedback').set(other.auth).send({ helpful: false }).expect(404);
      await api().post(analysis + '/feedback').set(user.auth).send({ helpful: true }).expect(200);
      await api().post(analysis + '/to-cart').set(user.auth).send({ recommendationId: rec.id }).expect(409);
      await api().post(analysis + '/to-cart').set(other.auth).send({ recommendationId: rec.id }).expect(404);
    } finally {
      remote.mockRestore();
      if (oldUrl === undefined) delete process.env.AI_SERVICE_URL;
      else process.env.AI_SERVICE_URL = oldUrl;
      if (oldToken === undefined) delete process.env.AI_INTERNAL_TOKEN;
      else process.env.AI_INTERNAL_TOKEN = oldToken;
    }
  }, 30000);

  it('verifies Problem Details, X-Request-Id, query validation fixes, and inStock=false behavior', async () => {
    const cust = await registerAndLogin('Query Tester');

    // Invalid UUID query param returns 400 with Problem Details & X-Request-Id
    const badAlt = await api().get(`/api/v1/ai/recommendations/alternatives/${randomUUID()}?deviceModelId=not-a-uuid`).expect(400);
    expect(badAlt.headers['x-request-id']).toBeTruthy();
    expect(badAlt.body.status).toBe(400);
    expect(badAlt.body.instance).toContain('/alternatives/');

    // Invalid review kind returns 400
    await api().patch(`/api/v1/reviews/invalid/${randomUUID()}`).set(cust.auth)
      .send({ rating: 5 }).expect(400);

    // inStock=false must NOT hide out-of-stock products (LCD-156 in fixtures has available=0)
    const allLcd = (await api().get('/api/v1/products?q=LCD-156&inStock=false').expect(200)).body;
    expect(allLcd.total).toBeGreaterThanOrEqual(1);
    const inStockLcd = (await api().get('/api/v1/products?q=LCD-156&inStock=true').expect(200)).body;
    expect(inStockLcd.total).toBe(0);

    // Price sorting & range filters
    const sorted = (await api().get('/api/v1/products?sort=price_asc&minPrice=100000&maxPrice=900000').expect(200)).body;
    for (let i = 1; i < sorted.items.length; i++) {
      expect(sorted.items[i].price).toBeGreaterThanOrEqual(sorted.items[i - 1].price);
    }
  }, 20000);

  it('verifies VNPay IPN signature, amount check, idempotency (TC-07), late callback reconciliation, and refund RBAC', async () => {
    const admin = await registerAndLogin('Admin Pay');
    await grantRole(admin.id, 'admin');
    const sellerA = await registerAndLogin('Seller Pay A');
    const sellerB = await registerAndLogin('Seller Pay B');
    const buyer = await registerAndLogin('Buyer Pay');

    // Create two verified providers for multi-seller checkout (TC-13)
    const provA = (await api().post('/api/v1/providers').set(sellerA.auth).send({
      name: 'Shop Pay A ' + randomUUID().slice(0, 5), city: 'Da Nang', addressLine: '10 Bach Dang', isSeller: true,
    }).expect(201)).body;
    const provB = (await api().post('/api/v1/providers').set(sellerB.auth).send({
      name: 'Shop Pay B ' + randomUUID().slice(0, 5), city: 'Da Nang', addressLine: '20 Le Duan', isSeller: true,
    }).expect(201)).body;
    await api().post(`/api/v1/admin/providers/${provA.id}/verify`).set(admin.auth).expect(200);
    await api().post(`/api/v1/admin/providers/${provB.id}/verify`).set(admin.auth).expect(200);

    const cats = (await api().get('/api/v1/categories').expect(200)).body;
    const ramCat = cats.find((c: { code: string }) => c.code === 'RAM');
    const brand = (await api().post('/api/v1/admin/brands').set(admin.auth)
      .send({ name: 'PayBrand-' + randomUUID().slice(0, 5) }).expect(201)).body;

    const pA = (await api().post('/api/v1/products').set(sellerA.auth).send({
      providerId: provA.id, categoryId: ramCat.id, brandId: brand.id,
      sku: 'PAY-A-' + randomUUID().slice(0, 5), name: 'RAM A 8GB', price: 500000, status: 'pending',
    }).expect(201)).body;
    const pB = (await api().post('/api/v1/products').set(sellerB.auth).send({
      providerId: provB.id, categoryId: ramCat.id, brandId: brand.id,
      sku: 'PAY-B-' + randomUUID().slice(0, 5), name: 'RAM B 16GB', price: 800000, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${pA.id}/approve`).set(admin.auth).expect(200);
    await api().post(`/api/v1/admin/products/${pB.id}/approve`).set(admin.auth).expect(200);
    await api().patch(`/api/v1/products/${pA.id}/inventory`).set(sellerA.auth).send({ onHand: 5 }).expect(200);
    await api().patch(`/api/v1/products/${pB.id}/inventory`).set(sellerB.auth).send({ onHand: 5 }).expect(200);

    // Buyer adds both sellers to cart -> single checkout splits into 2 orders (TC-13)
    await api().post('/api/v1/cart/items').set(buyer.auth).send({ productId: pA.id, quantity: 1, price: 500000 }).expect(201);
    const cart = (await api().post('/api/v1/cart/items').set(buyer.auth).send({ productId: pB.id, quantity: 1, price: 800000 }).expect(201)).body;
    const checkout = (await api().post('/api/v1/checkouts').set(buyer.auth)
      .set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Buyer Pay', phone: '0905123456', address: '99 Nguyen Van Linh', version: cart.version })
      .expect(201)).body;
    expect(checkout.orders).toHaveLength(2);
    expect(checkout.orders[0].payment).toMatchObject({ method: 'cod', status: 'unpaid' });

    // Order audit timeline works for buyer
    const timeline = (await api().get(`/api/v1/orders/${checkout.orders[0].id}/timeline`).set(buyer.auth).expect(200)).body;
    expect(timeline.length).toBeGreaterThanOrEqual(1);

    // Initiate VNPay Sandbox payment for the checkout group (1,300,000 VND)
    const pay = (await api().post('/api/v1/payments').set(buyer.auth)
      .set('Idempotency-Key', randomUUID())
      .send({ checkoutGroupId: checkout.checkoutId, method: 'vnpay_sandbox' }).expect(201)).body;
    expect(pay.amount).toBe(1300000);
    const repeat = await Promise.all([1, 2].map(() => api().post('/api/v1/payments').set(buyer.auth)
      .send({ checkoutGroupId: checkout.checkoutId, method: 'vnpay_sandbox' }).expect(201)));
    expect(repeat.map(r => r.body.id)).toEqual([pay.id, pay.id]);
    const cod = await db.payments.findFirstOrThrow({ where: { checkout_group_id: checkout.checkoutId, method: 'cod' } });
    expect(cod.status).toBe('expired');
    await api().post(`/api/v1/payments/${cod.id}/confirm-cash`).set(sellerA.auth).send({}).expect(403);
    expect(pay.paymentUrl).toContain('sandbox.vnpayment.vn');

    // Invalid signature rejected
    await api().get(`/api/v1/payments/vnpay/ipn?vnp_TxnRef=${pay.id}&vnp_Amount=130000000&vnp_ResponseCode=00&vnp_SecureHash=bad`)
      .expect(200).expect(({ body }) => expect(body.RspCode).toBe('97'));

    // Tampered amount rejected (RspCode 04)
    const wrongAmtQs = signVnpayParams({
      vnp_TmnCode: 'TESTTMN', vnp_TxnRef: pay.id, vnp_Amount: '100000',
      vnp_ResponseCode: '00', vnp_TransactionNo: 'TX-WRONG-1', vnp_PayDate: '20261221202500',
    });
    await api().get(`/api/v1/payments/vnpay/ipn?${wrongAmtQs}`).expect(200)
      .expect(({ body }) => expect(body.RspCode).toBe('04'));

    // Valid IPN confirms payment once; replay returns RspCode 02 (TC-07)
    const validQs = signVnpayParams({
      vnp_TmnCode: 'TESTTMN', vnp_TxnRef: pay.id, vnp_Amount: String(1300000 * 100),
      vnp_ResponseCode: '00', vnp_TransactionNo: 'TX-OK-' + randomUUID().slice(0, 6), vnp_PayDate: '20261221202600',
    });
    await api().get(`/api/v1/payments/vnpay/ipn?${validQs}`).expect(200)
      .expect(({ body }) => expect(body.RspCode).toBe('00'));
    await api().get(`/api/v1/payments/vnpay/ipn?${validQs}`).expect(200)
      .expect(({ body }) => expect(body.RspCode).toBe('02'));

    expect(await db.orders.count({ where: { checkout_group_id: checkout.checkoutId, status: 'confirmed' } })).toBe(2);
    expect(await db.inventories.findUniqueOrThrow({ where: { product_id: pA.id } })).toMatchObject({ on_hand: 4, reserved: 0 });
    await api().post(`/api/v1/orders/${checkout.orders[0].id}/cancel`).set(buyer.auth).expect(409);
    await api().post('/api/v1/payments').set(buyer.auth).send({ checkoutGroupId: checkout.checkoutId, method: 'cod' }).expect(409);
    await api().post(`/api/v1/payments/${pay.id}/refunds`).set(sellerA.auth)
      .send({ amount: 100000, reason: 'Multi-seller refund', reference: 'REF-CROSS-' + randomUUID().slice(0, 5) }).expect(403);

    // Unrelated seller CANNOT create a refund on this payment (Bug #1 fix!)
    const strangerSeller = await registerAndLogin('Stranger Seller');
    await grantRole(strangerSeller.id, 'seller');
    await api().post(`/api/v1/payments/${pay.id}/refunds`).set(strangerSeller.auth)
      .send({ amount: 100000, reason: 'Unauthorized attempt', reference: 'REF-BAD-' + randomUUID().slice(0, 5) })
      .expect(403);

    // Admin creates & resolves partial refund, over-refund rejected
    const ref = (await api().post(`/api/v1/payments/${pay.id}/refunds`).set(admin.auth)
      .send({ amount: 500000, reason: 'Hoàn tiền một phần', reference: 'REF-OK-' + randomUUID().slice(0, 5) })
      .expect(201)).body;
    await api().post(`/api/v1/payments/refunds/${ref.id}/resolve`).set(admin.auth)
      .send({ status: 'succeeded' }).expect(200);
    await api().post(`/api/v1/payments/${pay.id}/refunds`).set(admin.auth)
      .send({ amount: 900000, reason: 'Vượt hạn mức', reference: 'REF-OVER-' + randomUUID().slice(0, 5) })
      .expect(409);

    // Late VNPay IPN after order cancelled -> reconciliation_required (UC-02)
    const c2 = (await api().post('/api/v1/cart/items').set(buyer.auth).send({ productId: pA.id, quantity: 1, price: 500000 }).expect(201)).body;
    const ch2 = (await api().post('/api/v1/checkouts').set(buyer.auth).set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Buyer Late', phone: '0905123456', address: '99 Nguyen Van Linh', version: c2.version }).expect(201)).body;
    const p2 = (await api().post('/api/v1/payments').set(buyer.auth).set('Idempotency-Key', randomUUID())
      .send({ checkoutGroupId: ch2.checkoutId, method: 'vnpay_sandbox' }).expect(201)).body;
    await api().post(`/api/v1/orders/${ch2.orders[0].id}/cancel`).set(buyer.auth).expect(200);

    const lateQs = signVnpayParams({
      vnp_TmnCode: 'TESTTMN', vnp_TxnRef: p2.id, vnp_Amount: String(500000 * 100),
      vnp_ResponseCode: '00', vnp_TransactionNo: 'TX-LATE-' + randomUUID().slice(0, 6), vnp_PayDate: '20261221202800',
    });
    await api().get(`/api/v1/payments/vnpay/ipn?${lateQs}`).expect(200)
      .expect(({ body }) => expect(body.Message).toContain('reconciliation'));
    const lateDetail = (await api().get(`/api/v1/payments/${p2.id}`).set(buyer.auth).expect(200)).body;
    expect(lateDetail.transactions[0].status).toBe('reconciliation_required');

    // Two simultaneous cancellation requests may restore a consumed item only once.
    const c3 = (await api().post('/api/v1/cart/items').set(buyer.auth)
      .send({ productId: pA.id, quantity: 1, price: 500000 }).expect(201)).body;
    const ch3 = (await api().post('/api/v1/checkouts').set(buyer.auth).set('Idempotency-Key', randomUUID())
      .send({ recipient: 'Buyer COD', phone: '0905123456', address: '99 Nguyen Van Linh', version: c3.version }).expect(201)).body;
    const path = `/api/v1/seller/orders/${ch3.orders[0].id}/status`;
    await api().post(path).set(sellerA.auth).send({ status: 'confirmed' }).expect(200);
    const cancellations = await Promise.all([1, 2].map(() => api().post(path).set(sellerA.auth).send({ status: 'cancelled' })));
    expect(cancellations.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await db.inventories.findUniqueOrThrow({ where: { product_id: pA.id } })).toMatchObject({ on_hand: 4, reserved: 0 });
    expect(await db.payments.findFirstOrThrow({ where: { checkout_group_id: ch3.checkoutId } })).toMatchObject({ status: 'expired' });
  }, 35000);

  it('verifies Service Catalog, Upgrade Advisor, Quotation Comparator, Provider Dashboard, Disputes, and User Lock', async () => {
    const admin = await registerAndLogin('Admin Deep');
    await grantRole(admin.id, 'admin');
    const owner = await registerAndLogin('Provider Deep');
    const cust = await registerAndLogin('Customer Deep');

    const prov = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'CareCenter ' + randomUUID().slice(0, 5), city: 'Can Tho', addressLine: '15 Hoa Binh',
      isSeller: true, isServiceProvider: true, specialties: ['Laptop', 'Maintenance'],
    }).expect(201)).body;
    await api().post(`/api/v1/admin/providers/${prov.id}/verify`).set(admin.auth).expect(200);

    const cats = (await api().get('/api/v1/categories').expect(200)).body;
    const ramCat = cats.find((c: { code: string }) => c.code === 'RAM');
    const ssdCat = cats.find((c: { code: string }) => c.code === 'SSD');
    const types = (await api().get('/api/v1/device-types').expect(200)).body;
    const laptopType = types.find((t: { code: string }) => t.code === 'laptop');
    const brand = (await api().post('/api/v1/admin/brands').set(admin.auth)
      .send({ name: 'UpgBrand-' + randomUUID().slice(0, 5) }).expect(201)).body;
    const model = (await api().post('/api/v1/admin/device-models').set(admin.auth).send({
      deviceTypeId: laptopType.id, brandId: brand.id,
      model: 'ThinkPad T14 ' + randomUUID().slice(0, 4), sourceRef: 'LENOVO-PSREF',
    }).expect(201)).body;

    // Publish compatible RAM + SSD and service prices (including maintenance service!)
    const ram = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: ramCat.id, brandId: brand.id,
      sku: 'UPG-RAM-' + randomUUID().slice(0, 5), name: 'RAM 16GB DDR4 SO-DIMM', price: 850000, status: 'pending',
    }).expect(201)).body;
    const ssd = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: ssdCat.id, brandId: brand.id,
      sku: 'UPG-SSD-' + randomUUID().slice(0, 5), name: 'SSD 1TB NVMe Gen4', price: 1650000, status: 'pending',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/products/${ram.id}/approve`).set(admin.auth).expect(200);
    await api().post(`/api/v1/admin/products/${ssd.id}/approve`).set(admin.auth).expect(200);
    const lookup = (await api().post('/api/v1/ai/conversations').set(cust.auth)
      .send({ deviceDescription: 'Laptop' }).expect(201)).body;
    const stockQuery = (deviceModelId?: string) => api().post('/api/v1/ai/conversations/' + lookup.id + '/messages')
      .set(cust.auth).send({ content: 'Giá SKU ' + ram.sku, deviceModelId }).expect(201);
    expect((await stockQuery()).body.products).toEqual([]);
    await api().patch(`/api/v1/products/${ram.id}/inventory`).set(owner.auth).send({ onHand: 2 }).expect(200);
    expect((await stockQuery()).body.products[0]).toMatchObject({ id: ram.id, available: 2 });
    expect((await stockQuery(model.id)).body.products).toEqual([]);
    await api().patch(`/api/v1/products/${ssd.id}/inventory`).set(owner.auth).send({ onHand: 5 }).expect(200);
    await api().post('/api/v1/admin/compatibility').set(admin.auth).send({
      productId: ram.id, deviceModelId: model.id, status: 'verified', sourceRef: 'LENOVO-PSREF',
    }).expect(201);
    await api().post('/api/v1/admin/compatibility').set(admin.auth).send({
      productId: ssd.id, deviceModelId: model.id, status: 'verified', sourceRef: 'LENOVO-PSREF',
    }).expect(201);

    const svc = (await api().post(`/api/v1/providers/${prov.id}/service-prices`).set(owner.auth).send({
      categoryId: ramCat.id, serviceName: 'Nâng cấp RAM & vệ sinh tản nhiệt',
      laborMin: 150000, laborMax: 250000, inspectionFee: 0, sourceRef: 'PRICE-2026',
    }).expect(201)).body;
    await api().patch(`/api/v1/providers/${prov.id}/service-prices/${svc.id}`).set(owner.auth)
      .send({ laborMin: 120000, laborMax: 220000 }).expect(200);

    // Public Service Catalog search
    const svcList = (await api().get('/api/v1/services?city=Can%20Tho&q=v%E1%BB%87%20sinh').expect(200)).body;
    expect(svcList.total).toBeGreaterThanOrEqual(1);
    expect(svcList.items[0].laborMin).toBe(120000);

    // AI Upgrade Advisor returns verified compatible RAM + SSD within budget
    const upg = (await api().post('/api/v1/ai/upgrade-advisor').send({
      deviceModelId: model.id, goal: 'coding', budgetVnd: 3000000, city: 'Can Tho',
    }).expect(200)).body;
    expect(upg.upgradeOptions.length).toBe(2);
    expect(upg.partsSubtotal).toBe(2500000);
    if (upg.needsQuote) {
      expect(upg.estimatedPackageTotalMin).toBeNull();
      expect(upg.estimatedPackageTotalMax).toBeNull();
    } else {
      expect(upg.estimatedPackageTotalMax).toBeLessThanOrEqual(3000000);
    }
    const noRates = (await api().post('/api/v1/ai/upgrade-advisor').send({
      deviceModelId: model.id, goal: 'coding', budgetVnd: 3000000, city: 'NoSuchCityQA',
    }).expect(200)).body;
    expect(noRates.needsQuote).toBe(true);
    expect(noRates.estimatedPackageTotalMin).toBeNull();
    expect(noRates.upgradeOptions[0].estimatedTotalMax).toBeNull();

    // Quotation comparison & Provider Dashboard
    const rReq = (await api().post('/api/v1/repair-requests').set(cust.auth).send({
      deviceModelId: model.id, deviceDescription: 'ThinkPad T14', symptoms: 'Máy nóng và chậm',
      city: 'Can Tho', providerIds: [prov.id],
    }).expect(201)).body;
    await api().post(`/api/v1/repair-requests/${rReq.id}/quotations`).set(owner.auth).send({
      providerId: prov.id, terms: 'Bảo dưỡng định kỳ', warrantyTerms: '3 tháng', durationMinutes: 45,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      items: [{ kind: 'labor', description: 'Vệ sinh tra keo tản nhiệt', unitPrice: 180000, quantity: 1 }],
    }).expect(201);
    const cmpQ = (await api().post(`/api/v1/ai/repair-requests/${rReq.id}/compare-quotations`).set(cust.auth).expect(200)).body;
    expect(cmpQ.bestValueQuotationId).toBeTruthy();

    const dash = (await api().get(`/api/v1/providers/${prov.id}/dashboard`).set(owner.auth).expect(200)).body;
    await api().get(`/api/v1/providers/${prov.id}/dashboard`).set(cust.auth).expect(403);
    await api().get('/api/v1/admin/stats').set(owner.auth).expect(403);
    await api().get('/api/v1/admin/stats').set(admin.auth).expect(200)
      .expect(({ body }) => expect(body.products.published).toBeGreaterThanOrEqual(2));
    expect(dash.lowStockAlerts.some((a: { id: string }) => a.id === ram.id)).toBe(true);

    // Admin knowledge doc approval + user lock revoking refresh token
    const doc = (await api().post('/api/v1/admin/knowledge-documents').set(admin.auth).send({
      code: 'KB-E2E-' + randomUUID().slice(0, 6), title: 'Hướng dẫn chẩn đoán quá nhiệt',
      version: '1', sourceUrl: 'https://example.invalid/thermal', chunks: ['Kiểm tra quạt và keo tản nhiệt'],
    }).expect(201)).body;
    await api().get(`/api/v1/admin/knowledge-documents/${doc.id}`).set(admin.auth).expect(200)
      .expect(({ body }) => expect(body.knowledge_chunks[0].content.length).toBeGreaterThan(0));
    await api().get('/api/v1/admin/knowledge-documents?page=0').set(admin.auth).expect(400);
    await api().post(`/api/v1/admin/knowledge-documents/${doc.id}/approve`).set(admin.auth).expect(200);

    // Verify the whole approved price row is snapshotted together, even when
    // the lowest labor and lowest inspection fee belong to different rows.
    for (const [laborMin, laborMax, inspectionFee] of [[5000, 10000, 40000], [12000, 20000, 3000]]) {
      await api().post(`/api/v1/providers/${prov.id}/service-prices`).set(owner.auth).send({
        categoryId: ssdCat.id, serviceName: 'Test SSD ' + laborMin,
        laborMin, laborMax, inspectionFee, sourceRef: 'PRICE-QA',
      }).expect(201);
    }
    const rates = await db.service_prices.findMany({
      where: { category_id: ssdCat.id, approved_at: { not: null },
        service_profiles: { providers: { status: 'verified' } } },
    });
    const best = rates.sort((a, b) => Number(a.labor_max + a.inspection_fee - b.labor_max - b.inspection_fee)
      || Number(a.labor_min + a.inspection_fee - b.labor_min - b.inspection_fee))[0];
    const chunk = (await db.knowledge_chunks.findFirstOrThrow({ where: { doc_id: doc.id } })).id;
    const previousUrl = process.env.AI_SERVICE_URL;
    const previousToken = process.env.AI_INTERNAL_TOKEN;
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:8000';
    process.env.AI_INTERNAL_TOKEN = 'fixture';
    const ai = jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json({
      needMoreInformation: false, summary: 'Kiểm tra ổ lưu trữ', questions: [],
      modelVersion: 'test', sources: [{ id: chunk, url: 'https://example.invalid' }],
      possibleFaults: [{ faultCode: 'STORAGE_FAILURE', partCategoryCode: 'SSD',
        priority: 'MEDIUM', description: 'Đối chiếu ổ', sourceIds: [chunk] }],
    }));
    try {
      const base = '/api/v1/ai/conversations';
      const convo = (await api().post(base).set(cust.auth).send({ deviceModelId: model.id }).expect(201)).body;
      const send = (content: string) => api().post(base + '/' + convo.id + '/messages').set(cust.auth).send({ content });
      const quote = (await send('Tìm RAM laptop DDR4 16 GB tối đa 850k').expect(201)).body;
      expect((await send('Tìm RAM PC DDR4').expect(201)).body).toMatchObject({ needMoreInformation: true, products: [] });
      expect(quote.intent).toBe('shopping');
      expect(quote.products).toContainEqual(expect.objectContaining({ id: ram.id, price: 850000, available: 2 }));
      expect(quote.analysisId).toBeUndefined();
      expect((await send('Tìm RAM DDR4 16GB dưới 850.000').expect(201)).body.products).toEqual([]);
      expect((await send('Tìm SSD NVMe 1TB dưới 2 triệu').expect(201)).body.products[0].id).toBe(ssd.id);
      expect(ai).not.toHaveBeenCalled();
      const option = (await send('Ổ SSD NVMe báo lỗi').expect(201)).body.recommendations[0];
      expect(JSON.parse(String(ai.mock.calls[0][1]?.body)).messages).toEqual([{ sender: 'user', content: 'Ổ SSD NVMe báo lỗi' }]);
      expect(option.product.id).toBe(ssd.id);
      expect(option.fees).toBe(Number(best.inspection_fee));
      expect(option.totalEstimateMin).toBe(1650000 + Number(best.labor_min + best.inspection_fee));
      expect(option.totalEstimateMax).toBe(1650000 + Number(best.labor_max + best.inspection_fee));
      expect(option.serviceOptions[0]).toMatchObject({ fee: Number(best.inspection_fee), max: Number(best.labor_max) });
      const noRegion = (await api().post(base + '/' + convo.id + '/messages').set(cust.auth)
        .send({ content: 'SSD vẫn báo lỗi', city: 'Vùng chưa có dịch vụ' }).expect(201)).body;
      expect(noRegion.recommendations[0]).toMatchObject({
        serviceOptions: [], fees: null, laborEstimateMin: null, totalEstimateMax: null,
      });
      const exact = (await api().post(base).set(cust.auth)
        .send({ deviceDescription: 'Laptop · ' + brand.name + ' ' + model.model }).expect(201)).body;
      const resolved = (await api().post(base + '/' + exact.id + '/messages').set(cust.auth)
        .send({ content: 'Tìm RAM tương thích với máy mình' }).expect(201)).body;
      expect(resolved.deviceModelId).toBe(model.id);
      expect(resolved.products[0].id).toBe(ram.id);
      const mismatch = (await send('Máy thực ra dùng ổ SATA').expect(201)).body.recommendations[0];
      expect(mismatch.product).toBeNull();
      expect(mismatch.totalEstimateMin).toBeNull();
      expect(mismatch.laborEstimateMin).toBe(Number(best.labor_min));
      const screenCat = cats.find((c: { code: string }) => c.code === 'SCREEN');
      for (const scope of ['Laptop', 'PC']) {
        const screen = (await api().post('/api/v1/products').set(owner.auth).send({
          providerId: prov.id, categoryId: screenCat.id, brandId: brand.id,
          sku: 'SCR-' + randomUUID().slice(0, 8), name: scope === 'Laptop' ? 'Laptop 14″ FHD 30 pin' : 'PC HDMI',
          price: scope === 'Laptop' ? 1450000 : 2690000, status: 'pending',
          specifications: [{ name: 'Thiết bị', value: scope }],
        }).expect(201)).body;
        await api().post(`/api/v1/admin/products/${screen.id}/approve`).set(admin.auth).expect(200);
        await api().patch(`/api/v1/products/${screen.id}/inventory`).set(owner.auth).send({ onHand: 3 }).expect(200);
      }
      await api().post(`/api/v1/providers/${prov.id}/service-prices`).set(owner.auth).send({
        categoryId: screenCat.id, serviceName: 'Thay màn hình laptop',
        laborMin: 250000, laborMax: 400000, inspectionFee: 0, sourceRef: 'SCREEN-QA',
      }).expect(201);
      ai.mockImplementation(async () => Response.json({
        needMoreInformation: false, summary: 'Kiểm tra màn hình', questions: [],
        modelVersion: 'test', sources: [{ id: chunk, url: 'https://example.invalid' }],
        possibleFaults: [{ faultCode: 'DISPLAY_FAILURE', partCategoryCode: null,
          priority: 'MEDIUM', description: 'Chưa kết luận phải thay', sourceIds: [chunk] }],
      }));
      for (const scope of ['Laptop', 'PC']) {
        const active = (await api().post(base).set(cust.auth).send({ deviceDescription: scope }).expect(201)).body;
        const message = (content: string) => api().post(base + '/' + active.id + '/messages').set(cust.auth).send({ content });
        const report = (await message('Màn hình đen').expect(201)).body;
        expect(report.referenceParts.length).toBeGreaterThan(0);
        expect(report.recommendations[0].product).toBeNull();
        expect(report.recommendations[0].totalEstimateMin).toBeNull();
        for (const item of report.referenceParts) {
          expect(item.name.startsWith(scope)).toBe(true);
          expect(item.available).toBeGreaterThan(0);
          expect(item.estimateMin).toBe(scope === 'Laptop' ? 1700000 : null);
          expect(item.estimateMax).toBe(scope === 'Laptop' ? 1850000 : null);
        }
        await api().post('/api/v1/ai/analyses/' + report.analysisId + '/to-cart').set(cust.auth)
          .send({ recommendationId: report.recommendations[0].id }).expect(409);
        if (scope === 'Laptop') {
          expect((await message('Cáp 40 pin').expect(201)).body.referenceParts).toEqual([]);
        }
      }
    } finally {
      ai.mockRestore();
      if (previousUrl === undefined) delete process.env.AI_SERVICE_URL;
      else process.env.AI_SERVICE_URL = previousUrl;
      if (previousToken === undefined) delete process.env.AI_INTERNAL_TOKEN;
      else process.env.AI_INTERNAL_TOKEN = previousToken;
    }

    const targetUser = await registerAndLogin('Lock Me');
    await api().patch(`/api/v1/admin/users/${targetUser.id}/status`).set(admin.auth)
      .send({ status: 'locked' }).expect(200);
    await api().post('/api/v1/auth/refresh').send({ refreshToken: targetUser.refreshToken }).expect(401);
    await api().post('/api/v1/auth/login').send({ email: targetUser.email, password: targetUser.password }).expect(401);

    // OpenAPI spec exposes all new paths
    const spec = (await api().get('/docs-json').expect(200)).body;
    expect(spec.paths['/api/v1/services']).toBeTruthy();
    expect(spec.paths['/api/v1/services/types']).toBeTruthy();
    expect(spec.paths['/api/v1/services/book']).toBeTruthy();
    expect(spec.paths['/api/v1/services/pc-build/plan']).toBeTruthy();
    expect(spec.paths['/api/v1/ai/upgrade-advisor']).toBeTruthy();
    expect(spec.paths['/api/v1/ai/workflows/confirm-order']).toBeTruthy();

    // Service types catalog, direct service booking, PC build planner, structured inspection report & maintenance advisor
    const typesList = (await api().get('/api/v1/services/types').expect(200)).body;
    expect(typesList.some((t: { code: string }) => t.code === 'PRE_PURCHASE_INSPECTION')).toBe(true);
    expect(typesList.some((t: { code: string }) => t.code === 'PC_BUILD')).toBe(true);

    const buildPlan = (await api().post('/api/v1/services/pc-build/plan').send({
      items: [{ productId: ram.id, quantity: 1 }, { productId: ssd.id, quantity: 1 }],
      city: 'Can Tho',
    }).expect(200)).body;
    expect(buildPlan.partsTotal).toBe(850000 + 1650000);
    expect(buildPlan.warnings.some((w: string) => w.includes('PSU'))).toBe(true);

    // Book Pre-Purchase Inspection directly -> quote -> accept -> book appointment -> submit structured report!
    const techUser = await registerAndLogin('Inspect Tech');
    await api().post(`/api/v1/providers/${prov.id}/members`).set(owner.auth)
      .send({ email: techUser.email, memberRole: 'staff' }).expect(201);
    const tech = (await api().post(`/api/v1/providers/${prov.id}/technicians`).set(owner.auth)
      .send({ userId: techUser.id, skills: ['Inspection'] }).expect(201)).body;

    const bookedSvc = (await api().post('/api/v1/services/book').set(cust.auth).send({
      serviceType: 'PRE_PURCHASE_INSPECTION',
      servicePriceId: svc.id,
      deviceModelId: model.id,
      deviceDescription: 'ThinkPad T14 Gen 2 cũ',
      city: 'Can Tho',
      notes: 'Kiểm tra trước khi mua lại',
    }).expect(201)).body;
    expect(bookedSvc.serviceType).toBe('PRE_PURCHASE_INSPECTION');
    expect(bookedSvc.checklist.length).toBeGreaterThanOrEqual(4);

    const inspQuote = (await api().post(`/api/v1/repair-requests/${bookedSvc.id}/quotations`).set(owner.auth).send({
      providerId: prov.id, terms: 'Thẩm định 5 hạng mục', warrantyTerms: 'Cam kết biên bản trung thực',
      durationMinutes: 45, expiresAt: new Date(Date.now() + 86400000).toISOString(),
      items: [{ kind: 'fee', description: 'Phí thẩm định máy cũ', unitPrice: 150000, quantity: 1 }],
    }).expect(201)).body;
    await api().post(`/api/v1/quotations/${inspQuote.id}/accept`).set(cust.auth).expect(200);
    const slot = vietnamSlot(4, 45);
    const appt = (await api().post('/api/v1/appointments').set(cust.auth).send({
      quotationId: inspQuote.id, technicianId: tech.id,
      startAt: slot.startAt.toISOString(), endAt: slot.endAt.toISOString(),
    }).expect(201)).body;

    const report = (await api().post(`/api/v1/repair-orders/${appt.repairOrderId}/inspection-report`).set(techUser.auth).send({
      reportType: 'PRE_PURCHASE_INSPECTION',
      overallVerdict: 'RECOMMENDED',
      summary: 'Máy nguyên bản, pin còn 88%, SSD sức khỏe 96%',
      checks: [
        { subsystem: 'screen', status: 'PASS', finding: 'Không điểm chết, màu chuẩn' },
        { subsystem: 'battery', status: 'PASS', finding: 'Độ chai 12%, 140 chu kỳ sạc' },
        { subsystem: 'storage', status: 'PASS', finding: 'SMART OK, sức khỏe 96%' },
      ],
    }).expect(200)).body;
    expect(report.status).toBe('awaiting_acceptance');
    expect(report.report.overallVerdict).toBe('RECOMMENDED');

    // Repair order audit timeline & maintenance advisor
    const roTimeline = (await api().get(`/api/v1/repair-orders/${appt.repairOrderId}/timeline`).set(cust.auth).expect(200)).body;
    expect(roTimeline.length).toBeGreaterThanOrEqual(2);

    const maint = (await api().get('/api/v1/services/maintenance-advisor?city=Can%20Tho').set(cust.auth).expect(200)).body;
    expect(Array.isArray(maint.availableMaintenanceServices)).toBe(true);

    // PC Build Suggester: excludes laptop SO-DIMM RAM, selects Desktop DIMM + SSD + PSU + FAN within budget, transfers to cart
    const psuCat = cats.find((c: { code: string }) => c.code === 'PSU');
    const fanCat = cats.find((c: { code: string }) => c.code === 'FAN');
    const pcRam = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: ramCat.id, brandId: brand.id,
      sku: 'PC-DIMM-' + randomUUID().slice(0, 5), name: 'RAM Desktop 16GB DDR4 DIMM 3200MHz',
      price: 900000, warrantyMonths: 36, status: 'pending',
      specifications: [{ name: 'Form Factor', value: 'DIMM' }, { name: 'Memory Type', value: 'DDR4' }],
    }).expect(201)).body;
    const pcPsu = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: psuCat.id, brandId: brand.id,
      sku: 'PC-PSU-' + randomUUID().slice(0, 5), name: 'Nguồn PC 650W 80+ Gold ATX',
      price: 1450000, warrantyMonths: 60, status: 'pending',
      specifications: [{ name: 'Form Factor', value: 'ATX' }, { name: 'Wattage', value: '650 W' }],
    }).expect(201)).body;
    const pcFan = (await api().post('/api/v1/products').set(owner.auth).send({
      providerId: prov.id, categoryId: fanCat.id, brandId: brand.id,
      sku: 'PC-FAN-' + randomUUID().slice(0, 5), name: 'Quạt tản nhiệt khí PC 120mm PWM',
      price: 250000, warrantyMonths: 12, status: 'pending',
    }).expect(201)).body;
    for (const p of [pcRam, pcPsu, pcFan]) {
      await api().post(`/api/v1/admin/products/${p.id}/approve`).set(admin.auth).expect(200);
      await api().patch(`/api/v1/products/${p.id}/inventory`).set(owner.auth).send({ onHand: 4 }).expect(200);
    }

    await api().post('/api/v1/services/pc-build/suggest').send({
      purpose: 'gaming', budgetVnd: 40000000, memoryType: 'DDR4', modernOnly: true,
    }).expect(400);
    await api().post('/api/v1/ai/pc-build-suggest').send({
      purpose: 'gaming', budgetVnd: 40000000, task: 'a'.repeat(351),
    }).expect(400);
    const suggested = (await api().post('/api/v1/services/pc-build/suggest').send({
      purpose: 'gaming', budgetVnd: 5000000, memoryType: 'DDR4', psuFormFactor: 'ATX', city: 'Can Tho',
    }).expect(200)).body;
    expect(suggested.builds.length).toBeGreaterThanOrEqual(1);
    const primaryBuild = suggested.builds[0];
    expect(primaryBuild.withinBudget).toBe(true);
    expect(primaryBuild.partsTotal).toBeLessThanOrEqual(5000000);
    // Must NEVER pick laptop SO-DIMM RAM (ram.id was SO-DIMM!)
    expect(primaryBuild.items.some((i: { productId: string }) => i.productId === ram.id)).toBe(false);
    expect(primaryBuild.items.some((i: { categoryCode: string }) => i.categoryCode === 'RAM')).toBe(true);
    expect(primaryBuild.items.some((i: { categoryCode: string }) => i.categoryCode === 'PSU')).toBe(true);

    // Alias under /ai/pc-build-suggest works identically
    await api().post('/api/v1/ai/pc-build-suggest').send({ purpose: 'coding', budgetVnd: 4500000 }).expect(200);

    // One-click add entire suggested build to customer cart
    const buildBuyer = await registerAndLogin('PC Build Buyer');
    // All items must be added together, even when the last price becomes stale.
    const invalidLines = primaryBuild.addToCartPayload.items.map((item: { price: number }) => ({ ...item }));
    invalidLines[invalidLines.length - 1].price += 1;
    await api().post('/api/v1/services/pc-build/add-to-cart').set(buildBuyer.auth)
      .send({ items: invalidLines }).expect(409);
    const untouched = (await api().get('/api/v1/cart').set(buildBuyer.auth).expect(200)).body;
    expect(untouched.items).toHaveLength(0);
    expect(primaryBuild.complete).toBe(false);
    expect(primaryBuild.missingCategories).toContain('CPU');
    expect(primaryBuild.partsTotal).toBe(primaryBuild.items.reduce(
      (sum: number, item: { unitPrice: number }) => sum + item.unitPrice, 0));

    const cartRes = (await api().post('/api/v1/services/pc-build/add-to-cart').set(buildBuyer.auth)
      .send(primaryBuild.addToCartPayload).expect(200)).body;
    expect(cartRes.items.length).toBe(primaryBuild.items.length);
    expect(cartRes.canCheckout).toBe(true);
  }, 45000);
});
