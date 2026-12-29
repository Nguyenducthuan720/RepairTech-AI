import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/setup';
import { PrismaService } from '../src/prisma/prisma.module';

type User = { id: string; auth: { Authorization: string } };

// The assistant is replaced by canned replies. These tests cover what the API does with them.
describe('AI assistant cases', () => {
  let app: INestApplication;
  let db: PrismaService;
  let admin: User;
  let owner: User;
  let shopId: string;
  let chunk: string;
  let categories: { id: string; code: string }[];
  let remote: jest.SpyInstance;
  const city = 'Thành phố QA' + randomUUID().slice(0, 6);
  const saved = { url: process.env.AI_SERVICE_URL, token: process.env.AI_INTERNAL_TOKEN };
  const api = () => request(app.getHttpServer());

  async function user(fullName: string, role?: string): Promise<User> {
    const email = `${randomUUID()}@demo.invalid`;
    const password = randomUUID();
    const { body } = await api().post('/api/v1/auth/register').send({ email, password, fullName }).expect(201);
    const login = await api().post('/api/v1/auth/login').send({ email, password }).expect(200);
    if (role) {
      await db.users.update({ where: { id: body.id }, data: { roles: ['customer', role] } });
    }
    return { id: body.id, auth: { Authorization: `Bearer ${login.body.accessToken}` } };
  }

  const reply = (change: object = {}) => ({
    modelVersion: 'test', promptVersion: 'test', latencyMs: 5, summary: 'Kiểm tra bộ nhớ', needMoreInformation: false,
    sources: [{ id: chunk, url: 'https://example.invalid/kb' }], questions: [], symptoms: [], safetyWarning: null,
    possibleFaults: [{ faultCode: 'MEMORY_FAILURE', partCategoryCode: 'RAM', priority: 'MEDIUM',
      description: 'Kiểm tra RAM', sourceIds: [chunk] }], ...change,
  });
  const answers = (body: unknown) => remote.mockImplementation(async () => Response.json(body));
  const sent = () => JSON.parse(String(remote.mock.calls.at(-1)?.[1]?.body)) as { messages: { sender: string; content: string }[] };
  const talk = async (who: User, deviceDescription = 'Laptop') => {
    const { id } = (await api().post('/api/v1/ai/conversations').set(who.auth).send({ deviceDescription }).expect(201)).body;
    return (content: string, inCity = city) =>
      api().post(`/api/v1/ai/conversations/${id}/messages`).set(who.auth).send({ content, city: inCity });
  };
  const toRequest = (who: User, analysisId: string, inCity: string) =>
    api().post(`/api/v1/ai/analyses/${analysisId}/to-repair-request`).set(who.auth).send({ city: inCity });

  beforeAll(async () => {
    if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL || process.env.DEV_AUTO_ACTIVATE !== 'true') {
      throw new Error('Use a disposable seeded DB with NODE_ENV=test, DATABASE_URL and DEV_AUTO_ACTIVATE=true');
    }
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:8000';
    process.env.AI_INTERNAL_TOKEN = 'test-only';
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    remote = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    admin = await user('Admin AI', 'admin');
    owner = await user('Shop AI');
    shopId = (await api().post('/api/v1/providers').set(owner.auth).send({
      name: 'Shop AI ' + randomUUID().slice(0, 6), city, addressLine: '10 Cau Giay',
      isSeller: true, isServiceProvider: true, specialties: ['Laptop'],
    }).expect(201)).body.id;
    await api().post(`/api/v1/admin/providers/${shopId}/verify`).set(admin.auth).expect(200);
    categories = (await api().get('/api/v1/categories').expect(200)).body;
    const priced = async (code: string, serviceName: string, laborMin: number, laborMax: number) =>
      api().post(`/api/v1/providers/${shopId}/service-prices`).set(owner.auth).send({
        categoryId: categories.find(c => c.code === code)!.id, serviceName, laborMin, laborMax, inspectionFee: 0, sourceRef: 'QA',
      }).expect(201);
    await priced('LAPTOP_BATTERY', 'Thay pin laptop QA', 160000, 240000);
    const doc = (await api().post('/api/v1/admin/knowledge-documents').set(admin.auth).send({
      code: 'KB-AI-' + randomUUID().slice(0, 6), title: 'Bộ nhớ', version: '1',
      sourceUrl: 'https://example.invalid/kb', content: 'Kiểm tra bộ nhớ.',
    }).expect(201)).body;
    await api().post(`/api/v1/admin/knowledge-documents/${doc.id}/approve`).set(admin.auth).expect(200);
    chunk = doc.id;
  }, 40000);

  beforeEach(() => { remote.mockReset().mockRejectedValue(new Error('offline')); });

  afterAll(async () => {
    remote?.mockRestore();
    for (const [name, value] of [['AI_SERVICE_URL', saved.url], ['AI_INTERNAL_TOKEN', saved.token]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await app?.close();
  });

  it('quotes replacement labor from shop tariffs without asking the model', async () => {
    const say = await talk(await user('Hỏi giá công'));
    const { body } = await say('Thay pin giá bao nhiêu?').expect(201);
    expect(body.intent).toBe('shopping');
    expect(body.summary).toContain('Thay pin laptop QA · 160.000–240.000 ₫');
    const elsewhere = (await say('Thay pin giá bao nhiêu?', 'Nơi chưa có dịch vụ').expect(201)).body;
    expect(elsewhere.summary).toContain('Chưa có bảng công');
    expect(elsewhere.summary).not.toContain('160.000');
    expect(remote).not.toHaveBeenCalled();
  }, 20000);

  it('keeps "văn phòng" and "phù hợp" out of the hazard route', async () => {
    const say = await talk(await user('Khách văn phòng'));
    expect((await say('Mua SSD cho máy văn phòng').expect(201)).body.intent).toBe('shopping');
    // One harmless word must not disable price lookups for the rest of the conversation.
    expect((await say('Giá RAM DDR4').expect(201)).body.intent).toBe('shopping');
    expect(remote).not.toHaveBeenCalled();
  }, 20000);

  it('remembers a hazard after it leaves the recent context', async () => {
    const say = await talk(await user('Pin phồng'));
    const warning = reply({ needMoreInformation: true, safetyWarning: 'CẢNH BÁO', summary: 'CẢNH BÁO', possibleFaults: [], sources: [] });
    answers(warning);
    await say('Pin laptop bị phồng').expect(201);
    for (let i = 0; i < 7; i++) await say('Máy vẫn chậm lần ' + i).expect(201);
    expect(sent().messages[0]).toEqual({ sender: 'user', content: 'Pin laptop bị phồng' });
    expect(sent().messages.length).toBeLessThanOrEqual(30);
    // Prices are not offered for a device that was reported as dangerous.
    expect((await say('Mua pin laptop').expect(201)).body.safetyWarning).toBe('CẢNH BÁO');
  }, 30000);

  it.each([
    ['null', null],
    ['unknown priority', { possibleFaults: [{ faultCode: null, partCategoryCode: null, priority: 'URGENT', description: 'x', sourceIds: [] }] }],
    ['fault without a description', { possibleFaults: [{ faultCode: null, priority: 'LOW', sourceIds: [] }] }],
    ['null source', { sources: [null] }],
    ['question that is not text', { needMoreInformation: true, questions: [{ a: 1 }] }],
    ['diagnosis together with a warning', { safetyWarning: 'Nguy hiểm' }],
  ])('answers 503 and stores nothing when the assistant returns a %s', async (_name, change) => {
    const who = await user('Phản hồi hỏng');
    answers(change === null ? null : reply(change));
    await (await talk(who))('Máy thiếu RAM').expect(503);
    expect(await db.ai_analyses.count({ where: { user_id: who.id } })).toBe(0);
    expect(await db.ai_messages.count({ where: { ai_conversations: { user_id: who.id } } })).toBe(1);
  }, 20000);

  const unresolved = (change: object = {}) => ({ ...reply({ modelVersion: 'local-followup', needMoreInformation: true,
    possibleFaults: [], sources: [], summary: 'x' }), unresolved: true, topicFault: null, ruledOut: [], ...change });
  const fault = (faultCode: string | null, partCategoryCode: string | null = null) =>
    reply({ possibleFaults: [{ faultCode, partCategoryCode, priority: 'HIGH', description: 'Kiểm tra', sourceIds: [chunk] }] });
  const codes = (body: { recommendations: { categoryCode: string | null }[] }) => body.recommendations.map(r => r.categoryCode).sort();

  it('offers a new part or a repair when the suggested checks failed', async () => {
    const who = await user('Đã thử vẫn lỗi');
    const say = await talk(who);
    answers(fault('CHARGING_ISSUE'));
    await say('Laptop không nhận sạc').expect(201);
    answers(unresolved());
    const { body } = await say('Đã thử hết mà vẫn không được').expect(201);
    expect(sent()).toMatchObject({ suggested_faults: ['CHARGING_ISSUE'] });
    expect(body).toMatchObject({ unresolved: true, needMoreInformation: false, inspectionItems: [] });
    expect(codes(body)).toEqual(['CHARGER', 'LAPTOP_BATTERY']);
    expect(body.summary).toMatch(/1\. Thay mới: [\s\S]*2\. Đặt lịch sửa chữa/);
    const battery = body.recommendations.find((r: { categoryCode: string }) => r.categoryCode === 'LAPTOP_BATTERY');
    expect(battery).toMatchObject({ laborEstimateMin: 160000, laborEstimateMax: 240000, product: null, totalEstimateMin: null });

    // The customer then swaps the charger. It must not be offered again, even in later turns.
    answers(unresolved({ ruledOut: ['CHARGER'] }));
    expect(codes((await say('Đã mua sạc mới mà vẫn không được').expect(201)).body)).toEqual(['LAPTOP_BATTERY']);
    answers(unresolved());
    const last = (await say('Vẫn không được').expect(201)).body;
    expect(codes(last)).toEqual(['LAPTOP_BATTERY']);

    const { body: created } = await toRequest(who, last.analysisId, city).expect(201);
    const saved = await db.repair_requests.findUniqueOrThrow({ where: { id: created.id } });
    expect(saved.symptoms).toContain('Khách đã tự kiểm tra nhưng chưa khắc phục được');
    expect(saved.symptoms).toContain('Đã mua sạc mới mà vẫn không được');
  }, 30000);

  it('offers only a repair when no part is linked to the fault or every part was swapped', async () => {
    for (const [code, ruledOut] of [['WIFI_CONNECTIVITY', []], ['MEMORY_FAILURE', ['RAM']]] as const) {
      const say = await talk(await user('Chỉ đặt lịch'));
      answers(fault(code));
      await say('Máy bị lỗi').expect(201);
      answers(unresolved({ ruledOut }));
      const { body } = await say('Vẫn không được').expect(201);
      expect(codes(body)).toEqual([null]);
      expect(body.summary).toContain('Đặt lịch sửa chữa');
      expect(body.summary).not.toContain('Thay mới');
      expect(body.referenceParts).toEqual([]);
      expect(body.analysisId).toBeTruthy();
    }
  }, 30000);

  it('never offers desktop parts for a laptop or laptop parts for a PC', async () => {
    for (const [device, code] of [['Laptop', 'CHARGER'], ['PC', 'PSU']]) {
      const say = await talk(await user('Đúng loại máy'), device);
      answers(fault('PSU_POWER_FAILURE'));
      await say('Máy không lên nguồn').expect(201);
      answers(unresolved());
      expect(codes((await say('Vẫn không được').expect(201)).body)).toEqual([code]);
    }
  }, 30000);

  it('closes politely when the customer reports success', async () => {
    const who = await user('Đã sửa được');
    const say = await talk(who);
    answers(fault('CHARGING_ISSUE'));
    await say('Laptop không nhận sạc').expect(201);
    answers({ ...unresolved({ summary: 'Mừng là máy đã hoạt động lại.' }), unresolved: undefined, resolved: true });
    expect((await say('Sạc được rồi').expect(201)).body).toMatchObject({ resolved: true, needMoreInformation: false });
    expect(await db.ai_analyses.count({ where: { user_id: who.id } })).toBe(1);
  }, 20000);

  it('suggests a booking when earlier turns only asked questions', async () => {
    const who = await user('Chưa có phân tích');
    const say = await talk(who);
    answers(reply({ needMoreInformation: true, possibleFaults: [], sources: [], questions: ['Model nào?'] }));
    await say('Máy lạ lắm').expect(201);
    expect(sent()).not.toHaveProperty('suggested_faults');
    answers(unresolved());
    const { body } = await say('Đã thử hết mà vẫn không được').expect(201);
    expect(sent()).toMatchObject({ suggested_faults: [] });
    expect(body).toMatchObject({ unresolved: true });
    expect(body.analysisId).toBeUndefined();
    expect(await db.ai_analyses.count({ where: { user_id: who.id } })).toBe(0);
  }, 20000);

  it('sends the technician the customer\'s words once, without contact details', async () => {
    const who = await user('Khách gửi yêu cầu');
    const say = await talk(who);
    await say('Giá RAM DDR4').expect(201);
    answers(reply());
    const { body } = await say('Máy treo khi mở Excel, gọi 0912345678 hoặc a.b@mail.com').expect(201);
    // Written differently from the shop's own address on purpose.
    const tries = await Promise.all([1, 2].map(() => toRequest(who, body.analysisId, city.replace('Thành phố', 'TP.').toUpperCase())));
    expect(tries.map(t => t.status).sort()).toEqual([201, 409]);
    const created = tries.find(t => t.status === 201)!.body;
    expect(created.recipientCount).toBe(1);
    expect(created.symptoms).toContain('Máy treo khi mở Excel');
    expect(created.symptoms).toContain('Gợi ý AI: Kiểm tra bộ nhớ');
    for (const hidden of ['0912345678', 'a.b@mail.com', 'Giá RAM']) expect(created.symptoms).not.toContain(hidden);
    await api().post(`/api/v1/repair-requests/${created.id}/cancel`).set(who.auth).expect(200);
    expect((await toRequest(who, body.analysisId, 'Nơi không có ai').expect(201)).body.recipientCount).toBe(0);
    await toRequest(await user('Người khác'), body.analysisId, city).expect(404);
  }, 30000);

  it('compares only live quotes and matching labor tariffs', async () => {
    const who = await user('So sánh báo giá');
    const requestId = (await api().post('/api/v1/repair-requests').set(who.auth).send({
      deviceDescription: 'Laptop', symptoms: 'Máy chậm', city, providerIds: [shopId],
    }).expect(201)).body.id;
    const compare = (status: number) => api().post(`/api/v1/ai/repair-requests/${requestId}/compare-quotations`).set(who.auth).expect(status);
    await compare(400);
    await api().post(`/api/v1/repair-requests/${requestId}/quotations`).set(owner.auth).send({
      providerId: shopId, terms: 'QA', warrantyTerms: '3 tháng', durationMinutes: 60,
      expiresAt: new Date(Date.now() + 2500).toISOString(),
      items: [{ kind: 'labor', description: 'Công', unitPrice: 5_000_000, quantity: 1 }],
    }).expect(201);
    const { body } = await compare(200);
    // No known part or category: there is no honest reference range to compare with.
    expect(body.referenceLaborRange).toBeNull();
    await new Promise(done => setTimeout(done, 2600));
    await compare(400);
  }, 30000);

  it('never offers another machine\'s battery as a replacement (BR-019)', async () => {
    const brand = 'AI-' + randomUUID().slice(0, 6);
    const model = async () => (await api().post('/api/v1/admin/device-models').set(admin.auth).send({
      deviceType: 'laptop', brand,
      model: 'M' + randomUUID().slice(0, 6), sourceRef: 'QA',
    }).expect(201)).body.id as string;
    const battery = async (deviceModelId: string) => {
      const { id } = (await api().post('/api/v1/products').set(owner.auth).send({
        providerId: shopId, categoryId: categories.find(c => c.code === 'LAPTOP_BATTERY')!.id, brand,
        sku: 'PIN-' + randomUUID().slice(0, 8), name: 'Pin QA', price: 900000, status: 'pending',
      }).expect(201)).body;
      await api().post(`/api/v1/admin/products/${id}/approve`).set(admin.auth).expect(200);
      await api().post('/api/v1/admin/compatibility').set(admin.auth)
        .send({ productId: id, deviceModelId, status: 'verified', sourceRef: 'QA' }).expect(201);
      return id as string;
    };
    const [first, second] = [await model(), await model()];
    const original = await battery(first);
    const same = await battery(first);
    await battery(second);
    const { body } = await api().get(`/api/v1/ai/recommendations/alternatives/${original}`).expect(200);
    expect(body.alternatives.map((a: { id: string }) => a.id)).toEqual([same]);
  }, 20000);

  it('counts the latest feedback once per analysis', async () => {
    const who = await user('Đổi ý');
    answers(reply());
    const { analysisId } = (await (await talk(who))('Máy thiếu RAM').expect(201)).body;
    const total = async () => (await api().get('/api/v1/ai/admin/metrics').set(admin.auth).expect(200)).body.feedback;
    const before = await total();
    for (const helpful of [true, true, false]) {
      await api().post(`/api/v1/ai/analyses/${analysisId}/feedback`).set(who.auth).send({ helpful }).expect(200);
    }
    const after = await total();
    expect(after.total - before.total).toBe(1);
    expect(after.helpful).toBe(before.helpful);
  }, 20000);

  it('limits how fast one account can spend assistant quota', async () => {
    const who = await user('Gửi dồn dập');
    const say = await talk(who);
    for (let i = 0; i < 30; i++) await say('Giá RAM DDR4').expect(201);
    await say('Giá RAM DDR4').expect(429);
    await (await talk(await user('Khách khác')))('Giá RAM DDR4').expect(201);
  }, 40000);

  it('answers a whole-PC request from live stock without calling the diagnosis service', async () => {
    const say = await talk(await user('Khách build'));
    const asked = (await say('build PC chơi game').expect(201)).body;
    expect(asked).toMatchObject({ intent: 'shopping', topic: 'pc_build', needMoreInformation: true, products: [] });
    expect(asked.summary).toContain('ngân sách');
    const built = (await say('90 triệu').expect(201)).body;
    expect(built).toMatchObject({ intent: 'shopping', topic: 'pc_build', needMoreInformation: false });
    for (const item of built.products) {
      const product = await db.products.findUniqueOrThrow({ where: { id: item.id } });
      expect(Number(product.price)).toBe(item.price);
    }
    expect(built.products.reduce((sum: number, p: { price: number }) => sum + p.price, 0)).toBeLessThanOrEqual(90_000_000);
    expect(remote.mock.calls.some(([url]) => String(url).includes('/internal/diagnose'))).toBe(false);
  });

  it('answers buying questions from the rules and keeps them out of the diagnosis (BR-076)', async () => {
    const who = await user('Khach hoi mua');
    const say = await talk(who);
    const calls = () => remote.mock.calls.filter(([url]) => String(url).includes('/internal/diagnose')).length;
    const before = calls();
    const order = (await say('Quy trình đặt hàng như thế nào?').expect(201)).body;
    expect(order).toMatchObject({ intent: 'help', topic: 'order', needMoreInformation: false });
    expect(order.actions).toContainEqual(expect.objectContaining({ route: 'store' }));
    expect((await say('đơn hàng của tôi tới đâu rồi').expect(201)).body.summary).toContain('chưa có đơn hàng');
    expect(calls()).toBe(before);

    answers(reply());
    await say('Máy còn bảo hành mà bật không lên').expect(201);
    expect(sent().messages.map(m => m.content)).toEqual(['Máy còn bảo hành mà bật không lên']);
  });

  it('lets visitors ask how to buy, but never shows an order (BR-076)', async () => {
    const help = (content: string) => api().post('/api/v1/ai/help').send({ content });
    expect((await help('cách đặt hàng').expect(200)).body).toMatchObject({ matched: true, topic: 'order' });
    expect((await help('đơn hàng của tôi tới đâu rồi').expect(200)).body.summary).toContain('Đăng nhập');
    expect((await help('pin laptop bị phồng').expect(200)).body.summary).toContain('ngừng dùng');
    expect((await help('laptop chạy chậm').expect(200)).body).toEqual({ matched: false });
    await help(' ').expect(400);
  });

  it('starts a guided order or booking on request, without creating anything (BR-084)', async () => {
    const help = async (content: string) => (await api().post('/api/v1/ai/help').send({ content }).expect(200)).body;
    const before = await Promise.all([db.orders.count(), db.repair_requests.count()]);
    expect(await help('mua giúp tôi ram 16gb')).toMatchObject({ matched: true, task: { kind: 'order' }, products: expect.any(Array) });
    expect(await help('đặt lịch giúp tôi, máy không lên nguồn')).toMatchObject({ task: { kind: 'book', prefill: { symptoms: 'máy không lên nguồn' } } });
    expect((await help('lười quá đặt hộ đi')).actions).toHaveLength(2);
    // A danger is answered before the request.
    const danger = await help('đặt lịch giúp tôi, pin bị phồng');
    expect(danger.summary).toContain('ngừng dùng');
    expect(danger.task).toBeUndefined();
    expect(await Promise.all([db.orders.count(), db.repair_requests.count()])).toEqual(before);
  });

  it('makes an approved document searchable, and still approves when embedding fails', async () => {
    const create = async () => (await api().post('/api/v1/admin/knowledge-documents').set(admin.auth).send({
      code: 'KB-EMB-' + randomUUID().slice(0, 6), title: 'Vector', version: '1',
      sourceUrl: 'https://example.invalid/kb', content: 'Nội dung thử.',
    }).expect(201)).body.id as string;
    const approve = async (id: string) => (await api().post(`/api/v1/admin/knowledge-documents/${id}/approve`).set(admin.auth).expect(200)).body;
    const model = async (id: string) => (await db.knowledge_documents.findUniqueOrThrow({ where: { id } })).embedding_model;
    const id = await create();
    expect(await approve(id)).toMatchObject({ status: 'approved', searchable: false });
    expect(await model(id)).toBeNull();
    answers({ model: 'test-embed', dimensions: 768, embeddings: [Array(768).fill(0.1)] });
    expect(await approve(id)).toMatchObject({ searchable: true });
    expect(await model(id)).toBe('test-embed');
    const broken = await create();
    answers({ model: 'test-embed', embeddings: [[0.1], [0.2]] });
    expect(await approve(broken)).toMatchObject({ status: 'approved', searchable: false });
    await db.knowledge_documents.updateMany({ where: { id: { in: [id, broken] } }, data: { status: 'archived' } });
  });
});
