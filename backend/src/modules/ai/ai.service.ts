import {
  BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Recommendation, recommendationsOf } from '../../middleware/lines';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, Tx, withActor } from '../../middleware/transaction.helper';
import { CartService } from '../commerce/cart.service';
import { RepairService } from '../repair/repair.service';
import { AiWorkflowService } from './ai-workflow.service';
import { serviceRates, ServiceRate } from '../services/service-pricing';
import { CatalogService } from '../catalog/catalog.service';
import { fold, parseShopping, requiresSafetyCheck } from '../catalog/shopping-query';
import { BuildRequest, parseBuildRequest } from '../services/build-request';
import { ServicesCatalogService } from '../services/services.service';
import { AttemptLimiter } from '../auth/attempt-limiter';
import { HELP, HELP_PREFIX, HelpAction, HelpAnswer, HelpTopic, parseHelp, TASK_ACTIONS } from './sales-help';
import type { BookAnalysisDto } from './ai.dto';
import { type ChatTask, parseTask, TASK_ASK } from './chat-task';

const SHOP_PREFIX = 'Tra cứu kho · ';
const BUILD_ASK = SHOP_PREFIX + 'Build PC. ';
/** Shopping and sales-help turns say nothing about the fault, so they stay out of the diagnosis. */
const isSideTurn = (content: string) => content.startsWith(SHOP_PREFIX) || content.startsWith(HELP_PREFIX);

const ORDER_STATUS: Record<string, string> = {
  pending: 'chờ cửa hàng xác nhận', confirmed: 'đã xác nhận', processing: 'đang đóng gói', shipping: 'đang giao',
  delivered: 'đã giao, chờ bạn xác nhận', delivery_failed: 'giao chưa thành công', return_requested: 'đang chờ trả hàng',
  returned: 'đã trả hàng', completed: 'hoàn tất', cancelled: 'đã hủy',
};
const REPAIR_STATUS: Record<string, string> = {
  scheduled: 'đã xếp lịch', collected: 'đã lấy máy, đang mang về cửa hàng', inspecting: 'đang kiểm tra', awaiting_approval: 'chờ bạn duyệt giá', repairing: 'đang sửa',
  awaiting_additional_approval: 'chờ bạn duyệt phát sinh', testing: 'đang chạy thử', awaiting_acceptance: 'chờ bạn nhận máy',
  awaiting_settlement: 'chờ thanh toán', completed: 'hoàn tất', cancelled: 'đã hủy',
};
const SAFETY_VI = 'Nếu máy có khói, mùi khét, pin phồng, rò điện hoặc dính nước: ngừng dùng, tắt máy và rút sạc nếu làm được an toàn, '
  + 'không tự tháo máy và mang tới cửa hàng kiểm tra.';

const DISCLAIMER_VI =
  'Kết quả tư vấn từ AI chỉ mang tính phân tích sơ bộ, không phải kết luận chắc chắn hay báo giá chính thức. ' +
  'Cần kỹ thuật viên kiểm tra trực tiếp thiết bị trước khi thay thế linh kiện hoặc sửa chữa.';

interface AiDiagnoseResponse {
  needMoreInformation: boolean;
  questions: string[];
  deviceModel: string | null;
  symptoms: string[];
  possibleFaults: {
    faultCode: string | null;
    priority: 'HIGH' | 'MEDIUM' | 'LOW';
    description: string;
    partCategoryCode: string | null;
    sourceIds: string[];
  }[];
  summary: string;
  sources: { id: string; url: string }[];
  safetyWarning: string | null;
  requiresPhysicalInspection: boolean;
  serviceRates?: Record<string, ServiceRate[]>;
  serviceCity?: string;
  hardwareHints?: { memory: string | null; storage: string | null; laptop: boolean;
    panel?: { pins: string | null; size: string | null; resolution: string | null; touch: boolean } };
  modelVersion: string;
  promptVersion: string;
  latencyMs: number;
  /** The customer tried the suggested checks and the fault remains. */
  unresolved?: boolean;
  resolved?: boolean;
  topicFault?: string | null;
  ruledOut?: string[];
  suspected?: string;
}

const LAPTOP_ONLY = ['CHARGER', 'LAPTOP_BATTERY'];
const PC_ONLY = ['PSU', 'GPU', 'MAINBOARD', 'CASE', 'CPU'];
/** "Đã mua sạc mới mà vẫn không được" is a failed fix, not a shopping request. */
const failedFix = (text: string) => /\bda\b.*\bvan (?:khong|ko|k|chua|bi|con|loi|the|vay|nhu|y)\b/.test(fold(text));

const isText = (value: unknown): value is string => typeof value === 'string';

/** The assistant is another service. Reject a malformed reply before any of it is stored. */
function validDiagnosis(r: AiDiagnoseResponse | null): r is AiDiagnoseResponse {
  return !!r && typeof r.needMoreInformation === 'boolean' && isText(r.summary)
    && Array.isArray(r.questions) && r.questions.every(isText)
    && Array.isArray(r.sources) && r.sources.every(s => !!s && isText(s.id) && isText(s.url))
    && Array.isArray(r.possibleFaults)
    && r.possibleFaults.every(f => !!f && isText(f.description) && ['HIGH', 'MEDIUM', 'LOW'].includes(f.priority))
    && (r.needMoreInformation || (r.possibleFaults.length > 0 && !r.safetyWarning));
}

// A shop receives this text before the customer has chosen it. Contact details stay out.
const withoutContacts = (text: string) => text
  .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, '[đã ẩn email]')
  .replace(/(?<!\d)(?:\+?84|0)(?:[\s.()-]*\d){9,10}(?!\d)/g, '[đã ẩn số điện thoại]');

@Injectable()
export class AiService {
  // Every diagnosis may spend Gemini quota.
  private readonly messages = new AttemptLimiter(30, 60_000);

  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    private readonly cart: CartService,
    private readonly repair: RepairService,
    private readonly workflow: AiWorkflowService,
    private readonly catalog: CatalogService,
    private readonly services: ServicesCatalogService,
  ) {}

  async preview(deviceModel: string, symptoms: string) {
    const url = this.config.get<string>('AI_SERVICE_URL');
    const token = this.config.get<string>('AI_INTERNAL_TOKEN');
    if (!url || !token) throw new ServiceUnavailableException('Dịch vụ AI chưa cấu hình');
    try {
      const response = await fetch(url + '/internal/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
        body: JSON.stringify({ device_model: deviceModel, symptoms }),
        signal: AbortSignal.timeout(31000),
      });
      if (!response.ok) throw new Error();
      const data = await response.json() as { summary: string; sources: { id: string; url: string }[] };
      if (typeof data.summary !== 'string' || !Array.isArray(data.sources)) throw new Error();
      const sources = data.sources.map(({ id, url: srcUrl }) => {
        if (typeof id !== 'string' || typeof srcUrl !== 'string') throw new Error();
        return { id, url: srcUrl };
      });
      return { summary: data.summary, sources, requiresPhysicalInspection: true };
    } catch {
      throw new ServiceUnavailableException('Dịch vụ AI chưa sẵn sàng');
    }
  }

  /** The first turn of a guided order or booking (BR-084): products to choose from, or what is already known. */
  private async startTask(task: ChatTask) {
    const { shopping } = task.kind === 'order' ? task : { shopping: null };
    const products = shopping && !shopping.clarify && !shopping.needsModel ? await this.catalog.shopping(shopping, null) : [];
    const summary = products.length ? 'Các mẫu còn hàng, giá thấp trước. Bạn chọn mẫu nào?'
      : shopping?.needsModel ? 'Để chọn đúng linh kiện lắp vừa máy, hãy hỏi trong mục Linh kiện theo dòng máy, hoặc ghi rõ thông số. Ví dụ: RAM DDR4 16GB.'
        : shopping?.clarify ?? (shopping ? 'Chưa có mẫu còn hàng đúng yêu cầu. Bạn thử đổi thông số hoặc mức giá.' : TASK_ASK[task.kind]);
    return { summary, products, task: { kind: task.kind, prefill: task.kind === 'book' ? task.prefill : undefined },
      actions: task.kind === 'choose' ? [TASK_ACTIONS.order, TASK_ACTIONS.book] : [] };
  }

  /** For visitors: the buying and repair rules and public products, without an account or Gemini (BR-076). */
  async help(content: string): Promise<{ matched: boolean; topic?: HelpTopic } & Partial<HelpAnswer>> {
    if (requiresSafetyCheck(content)) return { matched: true, summary: SAFETY_VI, actions: [TASK_ACTIONS.book, { label: 'Đặt lịch sửa', route: 'repair' }] };
    const task = parseTask(content);
    if (task) return { matched: true, ...await this.startTask(task) };
    const topic = parseHelp(content);
    if (!topic) return { matched: false };
    if (topic !== 'status') return { matched: true, topic, ...HELP[topic] };
    return { matched: true, topic, summary: 'Đăng nhập để xem tình trạng đơn của bạn. Nếu có mã đơn, bạn có thể tra cứu bằng mã và số điện thoại.',
      actions: [{ label: 'Tra cứu bằng mã', route: 'lookup' }, { label: 'Đơn hàng của tôi', route: 'tracking' }] };
  }

  private async replyWithHelp(userId: string, conversationId: string, userMessageId: string, topic: HelpTopic, text: string) {
    const answer = topic === 'status' ? await this.orderStatus(userId, text) : HELP[topic];
    const summary = HELP_PREFIX + answer.summary;
    const assistant = await this.db.ai_messages.create({
      data: { conversation_id: conversationId, sender: 'assistant', content: summary },
    });
    return {
      conversationId, userMessageId, assistantMessageId: assistant.id, intent: 'help', topic, modelVersion: 'rules',
      summary, actions: answer.actions, needMoreInformation: false, disclaimer: '',
    };
  }

  private async replyWithTask(conversationId: string, userMessageId: string, task: ChatTask, hazard: boolean) {
    const started = await this.startTask(task);
    const summary = HELP_PREFIX + (hazard ? SAFETY_VI + '\n' : '') + started.summary;
    const assistant = await this.db.ai_messages.create({
      data: { conversation_id: conversationId, sender: 'assistant', content: summary },
    });
    return {
      ...started, conversationId, userMessageId, assistantMessageId: assistant.id, intent: 'help', modelVersion: 'rules',
      summary, needMoreInformation: false, disclaimer: '',
    };
  }

  /** The latest orders and repairs of this customer only. */
  private async orderStatus(userId: string, text: string): Promise<HelpAnswer> {
    const wanted = text.toLowerCase().match(/\b(?:dh|sc)-([0-9a-f]{8})\b/)?.[1];
    const query = { where: { customer_id: userId }, orderBy: { created_at: 'desc' as const }, take: wanted ? 200 : 3 };
    const [orders, repairs] = await Promise.all([
      this.db.orders.findMany({ ...query, select: { id: true, status: true, order_items: { select: { product_name: true }, take: 1 } } }),
      this.db.repair_orders.findMany({ ...query, select: { id: true, status: true, repair_requests: { select: { device_description: true } } } }),
    ]);
    const mine = (id: string) => !wanted || id.startsWith(wanted);
    const line = (kind: string, id: string, name: string, status: string) => `${kind}-${id.slice(0, 8).toUpperCase()} · ${name}: ${status}`;
    const parts = orders.filter(o => mine(o.id)).map(o => line('DH', o.id, o.order_items[0]?.product_name ?? 'Linh kiện', ORDER_STATUS[o.status] ?? o.status));
    const visits = repairs.filter(r => mine(r.id)).map(r => line('SC', r.id, r.repair_requests.device_description, REPAIR_STATUS[r.status] ?? r.status));
    const actions: HelpAction[] = [
      ...(parts.length || !visits.length ? [{ label: 'Mở đơn linh kiện', route: 'tracking', tab: 'orders' }] : []),
      ...(visits.length ? [{ label: 'Mở đơn sửa chữa', route: 'tracking', tab: 'repairs' }] : []),
    ];
    const found = [...parts, ...visits];
    return { actions, summary: found.length ? (wanted ? '' : 'Các đơn gần nhất của bạn:\n') + found.join('\n')
      : wanted ? 'Không tìm thấy mã này trong các đơn của bạn.' : 'Bạn chưa có đơn hàng hoặc đơn sửa chữa nào.' };
  }

  async createConversation(userId: string, deviceModelId?: string, deviceDescription?: string) {
    if (deviceModelId) {
      const exists = await this.db.device_models.findUnique({ where: { id: deviceModelId } });
      if (!exists) throw new BadRequestException('Không tìm thấy model thiết bị');
    }
    const conv = await this.db.ai_conversations.create({
      data: {
        user_id: userId,
        device_model_id: deviceModelId ?? null,
        device_description: deviceDescription?.trim() ?? null,
      },
    });
    return {
      id: conv.id, deviceModelId: conv.device_model_id,
      deviceDescription: conv.device_description, createdAt: conv.created_at,
    };
  }

  async listConversations(userId: string) {
    const rows = await this.db.ai_conversations.findMany({
      where: { user_id: userId, archived_at: null },
      include: {
        device_models: true,
        _count: { select: { ai_messages: true, ai_analyses: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    return rows.map(c => ({
      id: c.id,
      deviceModelId: c.device_model_id,
      deviceModel: c.device_models ? `${c.device_models.brand} ${c.device_models.model}` : null,
      deviceDescription: c.device_description,
      messageCount: c._count.ai_messages,
      analysisCount: c._count.ai_analyses,
      createdAt: c.created_at,
    }));
  }

  async getConversation(userId: string, conversationId: string) {
    const conv = await this.db.ai_conversations.findFirst({
      where: { id: conversationId, user_id: userId },
      include: {
        device_models: true,
        ai_messages: { orderBy: { created_at: 'asc' } },
        ai_analyses: { orderBy: { created_at: 'desc' }, take: 5 },
      },
    });
    if (!conv) throw new NotFoundException('Không tìm thấy phiên hội thoại');
    return {
      id: conv.id,
      deviceModelId: conv.device_model_id,
      deviceModel: conv.device_models ? `${conv.device_models.brand} ${conv.device_models.model}` : null,
      deviceDescription: conv.device_description,
      createdAt: conv.created_at,
      messages: conv.ai_messages.map(m => ({
        id: m.id, sender: m.sender, content: m.content, createdAt: m.created_at,
      })),
      analyses: conv.ai_analyses.map(a => ({
        id: a.id, modelVersion: a.model_version, promptVersion: a.prompt_version,
        latencyMs: a.latency_ms, disclaimer: a.disclaimer, createdAt: a.created_at,
      })),
    };
  }

  async sendMessage(userId: string, conversationId: string, content: string, deviceModelId?: string, city?: string) {
    const text = content.trim();
    if (!text || /^Trả lời "[\s\S]+":\s*$/.test(text)) {
      throw new BadRequestException('Hãy nhập câu trả lời hoặc mô tả thêm triệu chứng.');
    }
    const conv = await this.db.ai_conversations.findFirst({
      where: { id: conversationId, user_id: userId },
      include: {
        device_models: true,
        ai_messages: { orderBy: { created_at: 'desc' }, take: 11 },
      },
    });
    if (!conv) throw new NotFoundException('Không tìm thấy phiên hội thoại');

    const explicitKind = conv.device_description?.match(/^(laptop|pc)(?:$| · )/i)?.[1].toLowerCase();
    let deviceKind = conv.device_models?.device_type ?? explicitKind;
    let effectiveModelId = deviceModelId ?? conv.device_model_id;
    let deviceModelLabel = conv.device_models ? `${conv.device_models.brand} ${conv.device_models.model}` : null;
    if (deviceModelId && deviceModelId !== conv.device_model_id) {
      const m = await this.db.device_models.findUnique({ where: { id: deviceModelId } });
      if (!m) throw new BadRequestException('Model thiết bị không tồn tại');
      await this.db.ai_conversations.update({ where: { id: conversationId }, data: { device_model_id: deviceModelId } });
      deviceKind = m.device_type;
      deviceModelLabel = `${m.brand} ${m.model}`;
    }

    // Resolve only a unique, explicit product family and generation supplied by the customer.
    if (!effectiveModelId && conv.device_description) {
      const label = conv.device_description.replace(/^(?:Laptop|PC) · /i, '').trim().replace(/\s+/g, ' ');
      const matches = await this.db.$queryRaw<{ id: string; label: string; kind: string }[]>`
        SELECT id, brand || ' ' || model AS label, device_type AS kind
        FROM device_models
        WHERE (${explicitKind ?? null}::text IS NULL OR device_type=${explicitKind ?? null})
          AND (lower(model)=lower(${label}) OR lower(brand || ' ' || model)=lower(${label})) LIMIT 2`;
      if (matches.length === 1) {
        effectiveModelId = matches[0].id;
        deviceKind = matches[0].kind;
        deviceModelLabel = matches[0].label;
        await this.db.ai_conversations.update({ where: { id: conversationId }, data: { device_model_id: effectiveModelId } });
      }
    }

    if (this.messages.blocked(userId)) {
      throw new HttpException('Bạn gửi quá nhanh. Vui lòng chờ một phút rồi thử lại.', 429);
    }
    this.messages.add(userId);

    // Persist user message immediately so conversation history is preserved even if AI fails (UC-01).
    const userMsg = await this.db.ai_messages.create({
      data: { conversation_id: conversationId, sender: 'user', content: content.trim() },
    });

    // A reported hazard stays relevant after it scrolls out of the recent context.
    const reported = await this.db.ai_messages.findMany({
      where: { conversation_id: conversationId, sender: 'user', id: { not: userMsg.id } },
      select: { id: true, content: true }, orderBy: { created_at: 'desc' }, take: 500,
    });
    const hazards = reported.filter(m => requiresSafetyCheck(m.content));
    const safetyContext = requiresSafetyCheck(conv.device_description ?? '') || hazards.length > 0;
    // The history is newest first: an unanswered build question, then what the customer said before it.
    let earlier = '';
    for (let i = 0; conv.ai_messages[i]?.content.startsWith(BUILD_ASK) && conv.ai_messages[i + 1]?.sender === 'user'; i += 2) {
      earlier = conv.ai_messages[i + 1].content + ' ' + earlier;
    }
    const failed = failedFix(text);
    const build = safetyContext || failed || requiresSafetyCheck(text) ? null : parseBuildRequest(text, earlier);
    if (build) return this.replyWithBuild(conversationId, userMsg.id, build, city);
    const task = failed || requiresSafetyCheck(text) ? null : parseTask(text);
    // After a reported hazard, a booking is still the right next step. Buying a part is not.
    if (task && (!safetyContext || task.kind === 'book')) return this.replyWithTask(conversationId, userMsg.id, task, safetyContext);
    const help = safetyContext || failed || requiresSafetyCheck(text) ? null : parseHelp(text);
    if (help) return this.replyWithHelp(userId, conversationId, userMsg.id, help, text);
    const shopping = safetyContext || failed ? null : parseShopping(text);
    if (shopping) {
      let clarify = shopping.clarify;
      if (shopping.needsModel && !effectiveModelId) {
        clarify = 'Bạn hãy chọn model trong danh sách thiết bị để kiểm tra tương thích.';
      } else if (effectiveModelId && shopping.device && deviceKind !== shopping.device) {
        clarify = 'Loại máy trong câu hỏi khác với model đã chọn. Bạn hãy đổi model hoặc bỏ chọn để tìm trong toàn kho.';
      }
      const products = clarify ? [] : await this.catalog.shopping(shopping, effectiveModelId);
      // Replacement labor comes from approved shop tariffs, never from the model.
      const labor = shopping.service && shopping.category && !(clarify && !shopping.needsModel)
        ? (await serviceRates(this.db, { categories: [shopping.category], device: deviceKind ?? shopping.device, city }))[shopping.category]
        : undefined;
      const laborText = !shopping.service || !shopping.category ? '' : labor?.length
        ? 'Công thực hiện, chưa gồm linh kiện\n' + labor.slice(0, 3).map(rate => rate.providerName + ' · ' + rate.serviceName + ' · ' +
          (rate.min === rate.max ? '' : rate.min.toLocaleString('vi-VN') + '–') + rate.max.toLocaleString('vi-VN') + ' ₫' +
          (rate.fee ? ' + phí kiểm tra ' + rate.fee.toLocaleString('vi-VN') + ' ₫' : '') + (rate.isDemo ? ' (demo)' : '')).join('\n') + '\n'
        : 'Chưa có bảng công cho dịch vụ này ở khu vực đã chọn. Hãy gửi yêu cầu để nhận báo giá.\n';
      const summary = SHOP_PREFIX + laborText + (clarify ?? (products.length
        ? 'Các mẫu còn hàng theo giá tăng dần' + (effectiveModelId ? ' đã xác minh cho ' + deviceModelLabel : '') +
          '.\n' + products.map(p => p.sku + ' · ' + p.price!.toLocaleString('vi-VN') + ' ₫ · còn ' + p.available + (p.isDemo ? ' (demo)' : '')).join('\n')
        : effectiveModelId ? 'Chưa tìm thấy sản phẩm còn hàng, đúng yêu cầu và đã xác minh cho model này.'
          : 'Chưa tìm thấy sản phẩm còn hàng phù hợp. Bạn có thể đổi thông số hoặc mức giá.'));
      const assistant = await this.db.ai_messages.create({
        data: { conversation_id: conversationId, sender: 'assistant', content: summary },
      });
      return {
        conversationId, userMessageId: userMsg.id, assistantMessageId: assistant.id,
        intent: 'shopping', modelVersion: 'catalog', summary, products, categoryCode: shopping.category,
        deviceModelId: effectiveModelId, deviceModel: deviceModelLabel, needMoreInformation: Boolean(clarify),
        disclaimer: 'Giá và tồn kho tại thời điểm tra cứu. Kiểm tra lại khi đặt hàng.',
      };
    }

    // Keep shopping turns out of the diagnostic prompt and hardware hint extraction.
    conv.ai_messages = conv.ai_messages.filter((m, i, history) => m.sender === 'assistant'
      ? !isSideTurn(m.content)
      : !(history[i - 1]?.sender === 'assistant' && isSideTurn(history[i - 1].content)));

    const url = this.config.get<string>('AI_SERVICE_URL');
    const token = this.config.get<string>('AI_INTERNAL_TOKEN');
    if (!url || !token) throw new ServiceUnavailableException('Dịch vụ AI chưa cấu hình');

    const knownFaults = await (await this.db.faults.findMany({ select: { id: true, code: true, name: true, parts: true } }))
      .map(({ parts, ...f }) => ({ ...f, parts: Object.keys(parts as object) }));

    // Read before the call: an unresolved fault continues from the last analysis of this conversation.
    const last = await this.db.ai_analyses.findFirst({
      where: { conversation_id: conversationId, user_id: userId }, orderBy: { created_at: 'desc' }, select: { result: true },
    });
    const previous = last?.result as unknown as AiDiagnoseResponse | undefined;
    // A question alone suggested nothing, so "vẫn không được" only counts after advice was given.
    const advised = previous || conv.ai_messages.some(m => m.sender === 'assistant');

    let aiResult: AiDiagnoseResponse;
    try {
      const response = await fetch(url + '/internal/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
        body: JSON.stringify({
          messages: [
            ...hazards.filter(m => !conv.ai_messages.some(recent => recent.id === m.id)).slice(0, 5)
              .map(m => ({ sender: 'user', content: m.content.slice(0, 4000) })),
            ...conv.ai_messages.reverse().map(m => ({ sender: m.sender, content: m.content.slice(0, 4000) })),
            { sender: 'user', content: userMsg.content },
          ],
          device_kind: deviceKind === 'pc' || deviceKind === 'laptop' ? deviceKind : undefined,
          device_model: deviceModelLabel,
          device_description: conv.device_description,
          suggested_faults: advised ? (previous?.possibleFaults ?? []).map(f => f.faultCode ?? 'UNKNOWN').slice(0, 10) : undefined,
          known_faults: knownFaults.map(f => ({
            code: f.code,
            name: f.name,
            part_categories: f.parts,
          })),
        }),
        signal: AbortSignal.timeout(31000),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException(response.status === 401
          ? 'Hai dịch vụ chưa đồng bộ cấu hình xác thực AI.'
          : response.status === 422 ? 'Thông tin thiết bị hoặc tin nhắn vượt giới hạn của AI.'
          : 'AI chưa truy xuất được tài liệu. Vui lòng thử lại sau.');
      }
      aiResult = await response.json() as AiDiagnoseResponse;
      if (!validDiagnosis(aiResult)) {
        throw new ServiceUnavailableException('Phản hồi chẩn đoán chưa hợp lệ. Hãy thử lại.');
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('Dịch vụ AI tạm thời không khả dụng. Hội thoại của bạn đã được lưu, vui lòng thử lại.');
    }

    if (aiResult.unresolved) {
      const next = previous && await this.replacementOptions(previous, aiResult, knownFaults, deviceKind);
      if (!next) {
        const summary = 'Các bước kiểm tra chưa khắc phục được lỗi, mà hiện chưa đủ căn cứ để chọn linh kiện thay thế.\n'
          + 'Bạn nên đặt lịch sửa chữa để kỹ thuật viên kiểm tra trực tiếp và báo giá trước khi sửa.';
        const assistant = await this.db.ai_messages.create({
          data: { conversation_id: conversationId, sender: 'assistant', content: summary },
        });
        return {
          conversationId, userMessageId: userMsg.id, assistantMessageId: assistant.id, unresolved: true,
          needMoreInformation: false, deviceModel: deviceModelLabel ?? conv.device_description,
          modelVersion: aiResult.modelVersion, summary, disclaimer: DISCLAIMER_VI,
        };
      }
      aiResult = next;
    }

    // If AI needs more info, store clarifying questions and return without creating an analysis snapshot.
    if (aiResult.needMoreInformation) {
      const replyText = [aiResult.summary, ...aiResult.sources.map(s => s.url),
        ...aiResult.questions.map(q => `- ${q}`)].filter(Boolean).join('\n');
      const assistantMsg = await this.db.ai_messages.create({
        data: { conversation_id: conversationId, sender: 'assistant', content: replyText.slice(0, 16000) },
      });
      return {
        conversationId,
        userMessageId: userMsg.id,
        assistantMessageId: assistantMsg.id,
        needMoreInformation: !aiResult.resolved,
        resolved: aiResult.resolved ?? false,
        deviceModel: deviceModelLabel ?? conv.device_description ?? aiResult.deviceModel,
        modelVersion: aiResult.modelVersion,
        sources: aiResult.sources,
        questions: aiResult.questions,
        summary: aiResult.summary,
        safetyWarning: aiResult.safetyWarning,
        disclaimer: DISCLAIMER_VI,
      };
    }

    // Keep only technical hints from the customer's wording, independent of the generated summary.
    const hardwareText = [conv.device_description, ...conv.ai_messages.filter(m => m.sender === 'user')
      .map(m => m.content), userMsg.content].join(' ');
    const memory = hardwareText.match(/\b(?:LP)?DDR[ -]?[2345]\b/gi)?.at(-1)?.replace(/[ -]/g, '').toUpperCase() ?? null;
    const storage = hardwareText.match(/\b(?:NVMe|SATA)\b/gi)?.at(-1)?.toUpperCase() ?? null;
    const m2 = /\bM\.?2\b/i.test(hardwareText);
    const pins = hardwareText.match(/\b(30|40)\s*(?:pin|chân)\b/iu)?.[1]
    const size = hardwareText.match(/\b(1[2-7](?:[,.]\d)?)\s*(?:inch|["″])/i)?.[1]
    const panel = {
      pins: pins ? pins + ' pin' : null,
      size: size ? size.replace('.', ',') + '″' : null,
      resolution: /4K|3840\s*[x×]\s*2160/i.test(hardwareText) ? '4K'
        : /QHD|2560\s*[x×]\s*1440/i.test(hardwareText) ? 'QHD'
        : /FHD|full hd|1920\s*[x×]\s*1080/i.test(hardwareText) ? 'FHD' : null,
      touch: /cảm ứng|touchscreen/i.test(hardwareText) && !/không cảm ứng|non.touch/i.test(hardwareText),
    }
    aiResult.hardwareHints = { memory, storage, panel, laptop: deviceKind ? deviceKind === 'laptop'
      : /\blaptop\b|notebook|macbook|SO[- ]?DIMM/i.test(hardwareText) };

    // Persist analysis, verified sources, and DB-grounded recommendations (BR-015, BR-017, BR-025).
    const analysisId = await withActor(this.db, userId, async tx => {
      // Preserve the exact offers used in this analysis even if a shop changes its rates later.
      const codes = aiResult.possibleFaults.flatMap(pf => knownFaults.find(f => f.code === pf.faultCode)
        ?.parts ?? []);
      aiResult.serviceCity = city?.trim() ?? '';
      aiResult.serviceRates = await serviceRates(tx, {
        categories: [...new Set(codes)], device: deviceKind, city: aiResult.serviceCity,
      });

      // Every cited document must still be approved.
      const sourceIds = await this.approvedSources(aiResult.sources, tx);
      if (!sourceIds.length || !aiResult.possibleFaults.every(f => Array.isArray(f.sourceIds)
        && f.sourceIds.length && f.sourceIds.every(id => sourceIds.includes(id)))) {
        throw new ServiceUnavailableException('Nguồn tư vấn đã thay đổi. Hãy phân tích lại.');
      }

      const faultByCode = new Map(knownFaults.map(f => [f.code, f]));
      const allCategories = await tx.categories.findMany();
      const catByCode = new Map(allCategories.map(c => [c.code, c]));

      const recommendations: Partial<Recommendation>[] = [];
      for (const pf of aiResult.possibleFaults) {
        const fault = pf.faultCode ? faultByCode.get(pf.faultCode) : undefined;
        const allowed = fault?.parts ?? [];
        // A symptom can warrant a price comparison even when no part was recommended.
        const suggested = pf.partCategoryCode ?? (aiResult.unresolved ? null : fault?.code === 'DISPLAY_FAILURE' ? 'SCREEN'
          : fault?.code === 'KEYBOARD_FAILURE' ? 'KEYBOARD' : null);
        const catCode = suggested && allowed.includes(suggested) ? suggested : null;
        const category = catCode ? catByCode.get(catCode) : undefined;

        // Only link a product when BOTH device_model_id AND verified compatibility exist in live catalog!
        let verifiedProductId: string | null = null;
        if (effectiveModelId && category && pf.partCategoryCode && !aiResult.safetyWarning) {
          const [matched] = await tx.$queryRaw<{ id: string }[]>`
            SELECT p.id FROM public.catalog p
            JOIN public.product_compatibility c ON c.product_id = p.id
            WHERE c.device_model_id = ${effectiveModelId}::uuid
              AND c.status = 'verified'
              AND p.category_code = ${category.code} AND p.available > 0 AND p.price > 0
              AND (p.category_code <> 'SSD' OR (
                (${storage}::text IS NULL OR c.requirements->>'interface' = ${storage}::text
                  OR (NOT (c.requirements ? 'interface') AND strpos(upper(p.name),${storage}::text)>0))
                AND (NOT ${m2} OR strpos(upper(p.name),'M.2')>0)))
              AND (p.category_code <> 'RAM' OR ${memory}::text IS NULL OR
                (NOT ${memory?.startsWith('LP') ?? false} AND strpos(upper(p.name),${memory}::text)>0))
            ORDER BY p.price, p.warranty_months DESC, p.id
            LIMIT 1`;
          verifiedProductId = matched?.id ?? null;
        }

        const svc = category ? aiResult.serviceRates[category.code]?.[0] : null;
        const prio = pf.priority.toLowerCase() as 'high' | 'medium' | 'low';
        // The database adds the price, stock and price date of a linked product.
        recommendations.push({
          id: randomUUID(),
          option_no: recommendations.length + 1,
          fault_id: fault?.id ?? null,
          priority: prio,
          category_id: category?.id ?? null,
          product_id: verifiedProductId,
          compatibility_status: verifiedProductId ? 'verified' : 'unknown',
          quantity: 1,
          labor_min: svc?.min ?? null,
          labor_max: svc?.max ?? null,
          fees: svc?.fee ?? null,
          advice: pf.description,
        });
      }
      const analysis = await tx.ai_analyses.create({
        data: {
          conversation_id: conversationId,
          user_id: userId,
          device_model_id: effectiveModelId ?? null,
          model_version: aiResult.modelVersion || 'unknown',
          prompt_version: aiResult.promptVersion || 'v2',
          latency_ms: Math.max(0, Math.round(aiResult.latencyMs || 0)),
          result: aiResult as unknown as Prisma.InputJsonValue,
          disclaimer: DISCLAIMER_VI,
          sources: sourceIds.map(doc_id => ({ doc_id })),
          recommendations: recommendations as Prisma.InputJsonValue,
        },
      });

      await tx.ai_messages.create({
        data: { conversation_id: conversationId, sender: 'assistant', content: aiResult.summary.slice(0, 16000) },
      });
      return analysis.id;
    });

    return this.getAnalysis(userId, analysisId);
  }

  private async approvedSources(sources: { id: string }[], tx: Tx = this.db) {
    const ids = sources.map(s => s.id).filter(id => /^[0-9a-f-]{36}$/i.test(id));
    return (await tx.knowledge_documents.findMany({
      where: { id: { in: ids }, status: 'approved', is_demo: false }, select: { id: true },
    })).map(d => d.id);
  }

  /**
   * After the suggested checks failed: one option per part linked to the suspected faults, or none when a part
   * is not the likely cause. Prices, stock and compatibility are filled in like any other analysis.
   */
  private async replacementOptions(previous: AiDiagnoseResponse, reply: AiDiagnoseResponse, known: {
    code: string; name: string; parts: string[];
  }[], deviceKind?: string): Promise<AiDiagnoseResponse | null> {
    // The advice must still rest on approved documents.
    const approved = new Set(await this.approvedSources(previous.sources));
    const faults = previous.possibleFaults
      .map(f => ({ ...f, faultCode: f.faultCode ?? reply.topicFault ?? null, sourceIds: f.sourceIds.filter(id => approved.has(id)) }))
      .filter(f => f.sourceIds.length);
    if (!faults.length) return null;

    const ruledOut = [...new Set([...(previous.ruledOut ?? []), ...(reply.ruledOut ?? [])])];
    const wrongDevice = deviceKind === 'laptop' ? PC_ONLY : deviceKind === 'pc' ? LAPTOP_ONLY : [];
    const names = new Map((await this.db.categories.findMany({ select: { code: true, name: true } })).map(c => [c.code, c.name]));
    const options = new Map<string, AiDiagnoseResponse['possibleFaults'][number]>();
    for (const fault of faults) {
      const linked = known.find(k => k.code === fault.faultCode)?.parts ?? [];
      const usable = linked.filter(c => !ruledOut.includes(c) && !wrongDevice.includes(c));
      const named = fault.partCategoryCode;
      const parts = named && usable.includes(named) ? [named]
        // One new drive is enough. HDD is offered only when it was the drive in question.
        : usable.includes('SSD') ? usable.filter(c => c !== 'HDD') : usable;
      for (const code of parts) {
        if (!options.has(code)) options.set(code, { ...fault, partCategoryCode: code,
          description: `Thay ${names.get(code) ?? code} mới nếu kiểm tra xác nhận bộ phận này hỏng.` });
      }
    }
    const replace = [...options.values()].slice(0, 3);
    const parts = replace.map(f => names.get(f.partCategoryCode!) ?? f.partCategoryCode).join(', ');
    const excluded = ruledOut.map(c => names.get(c) ?? c).join(', ');
    const repair = 'Đặt lịch sửa chữa: kỹ thuật viên kiểm tra trực tiếp và báo giá trước khi sửa.';
    const summary = (excluded ? `Bạn đã thử món khác cho: ${excluded}. Mình không đề xuất thay lại.\n` : '')
      + (replace.length
        ? `Đã làm các bước kiểm tra mà máy vẫn lỗi, bạn có hai hướng:\n1. Thay mới: ${parts}.`
          + (replace.length > 1 ? ' Chưa chắc món nào hỏng, đừng mua tất cả cùng lúc.' : ' Chỉ mua khi đã chắc bộ phận này hỏng.')
          + `\n2. ${repair}` + (replace.length > 1 ? ' Nên chọn cách này nếu bạn chưa thử được linh kiện khác.' : '')
        : (excluded ? 'Các linh kiện thường gây lỗi này đều đã thử, nên bạn chưa cần mua thêm gì.\n'
          : 'Đã làm các bước kiểm tra mà máy vẫn lỗi. Lỗi này chưa chỉ ra linh kiện nào cần thay, nên bạn chưa cần mua gì.\n') + repair);
    const kept = replace.length ? replace : faults.map(f => ({ ...f, partCategoryCode: null,
      description: 'Cần kỹ thuật viên kiểm tra trực tiếp để xác định nguyên nhân.' }));
    const used = new Set(kept.flatMap(f => f.sourceIds));
    return {
      ...previous, needMoreInformation: false, questions: [], safetyWarning: null, possibleFaults: kept, summary, ruledOut,
      sources: previous.sources.filter(s => used.has(s.id)), unresolved: true,
      suspected: [...new Set(faults.map(f => known.find(k => k.code === f.faultCode)?.name).filter(Boolean))].join('; ')
        + (excluded ? `. Đã thử thay: ${excluded}` : ''),
      modelVersion: reply.modelVersion, promptVersion: reply.promptVersion, latencyMs: reply.latencyMs,
    };
  }

  /** Whole-PC requests are assembled from live stock by the same rules as the Build PC page. */
  private async replyWithBuild(conversationId: string, userMessageId: string, request: BuildRequest, city?: string) {
    const missing = [
      !request.purpose && 'dùng để làm gì (văn phòng, lập trình, chơi game hay đồ họa)',
      !request.budgetVnd && 'ngân sách khoảng bao nhiêu triệu',
    ].filter(Boolean);
    let summary: string;
    let products: object[] = [];
    if (missing.length) summary = BUILD_ASK + 'Bạn cho biết ' + missing.join(' và ') + ' nhé.';
    else if (request.budgetVnd! < 500_000) summary = BUILD_ASK + 'Ngân sách cần từ 500.000 đ. Bạn nhập lại giúp mình nhé.';
    else {
      const plan = await this.services.suggestPcBuild({
        purpose: request.purpose!, budgetVnd: request.budgetVnd!, task: request.task, city: city?.trim() || undefined,
      });
      const best = plan.builds[plan.recommendedIndex];
      summary = SHOP_PREFIX + plan.summary + (best?.complete
        ? `\nGói ${best.label}: ${best.partsTotal.toLocaleString('vi-VN')} đ, chưa gồm công lắp.\n`
          + best.items.map(i => `${i.category}: ${i.name} · ${i.unitPrice.toLocaleString('vi-VN')} đ`).join('\n')
          + '\nMở mục Build PC để so sánh các gói và thêm cả bộ vào giỏ.'
        : plan.minimumBudget ? `\nBộ rẻ nhất hiện có: ${plan.minimumBudget.toLocaleString('vi-VN')} đ.` : '');
      if (best?.complete) {
        products = best.items.map(({ productId, unitPrice, specs: _specs, quantity: _quantity, reason, ...item }) =>
          ({ ...item, id: productId, price: unitPrice, description: reason }));
      }
    }
    const assistant = await this.db.ai_messages.create({
      data: { conversation_id: conversationId, sender: 'assistant', content: summary.slice(0, 16000) },
    });
    return {
      conversationId, userMessageId, assistantMessageId: assistant.id, intent: 'shopping', topic: 'pc_build',
      modelVersion: 'catalog', summary, products, deviceModelId: null, deviceModel: null,
      needMoreInformation: missing.length > 0,
      disclaimer: 'Giá và tồn kho tại thời điểm tra cứu. Kiểm tra lại khi đặt hàng.',
    };
  }

  async getAnalysis(userId: string, analysisId: string) {
    const analysis = await this.db.ai_analyses.findFirst({
      where: { id: analysisId, user_id: userId },
      include: {
        device_models: true,
        ai_conversations: { select: { device_description: true } },
      },
    });
    if (!analysis) throw new NotFoundException('Không tìm thấy kết quả phân tích AI');

    const options = recommendationsOf(analysis);
    const productIds = options.flatMap(r => r.product_id ?? []);
    const cited = (analysis.sources as { doc_id: string }[]).map(s => s.doc_id);
    const [faultRows, categoryRows, fits, productRows, documents] = await Promise.all([
      this.db.faults.findMany({ where: { id: { in: options.flatMap(r => r.fault_id ?? []) } } }),
      this.db.categories.findMany({ where: { id: { in: options.flatMap(r => r.category_id ?? []) } } }),
      this.db.product_compatibility.findMany({
        where: { product_id: { in: productIds }, device_model_id: { in: options.flatMap(r => r.device_model_id ?? []) } },
      }),
      this.db.products.findMany({ where: { id: { in: productIds } }, select: {
        id: true, sku: true, name: true, warranty_months: true, image_url: true, providers: { select: { is_demo: true } },
      } }),
      this.db.knowledge_documents.findMany({ where: { id: { in: cited } }, select: { id: true, code: true, title: true, source_url: true } }),
    ]);
    const recRows = options.map(r => ({
      ...r, faults: faultRows.find(f => f.id === r.fault_id), categories: categoryRows.find(c => c.id === r.category_id),
      products: productRows.find(p => p.id === r.product_id),
      product_compatibility: fits.find(f => f.product_id === r.product_id && f.device_model_id === r.device_model_id),
    }));

    const raw = analysis.result as Partial<AiDiagnoseResponse>;
    const recommendations = recRows.map(rec => {
      const unitPrice = rec.unit_price;
      const laborMin = rec.labor_min;
      const laborMax = rec.labor_max;
      const fees = rec.fees;
      const verified = rec.product_compatibility?.status === 'verified' && rec.compatibility_status === 'verified';
      const rules = rec.product_compatibility?.requirements as { note?: string } | null;
      const partCost = unitPrice !== null ? unitPrice * rec.quantity : null;
      const totalEstimateMin = verified && partCost !== null && laborMin !== null && fees !== null ? partCost + laborMin + fees : null;
      const totalEstimateMax = verified && partCost !== null && laborMax !== null && fees !== null ? partCost + laborMax + fees : null;
      return {
        id: rec.id,
        optionNo: rec.option_no,
        faultCode: rec.faults?.code ?? null,
        faultName: rec.faults?.name ?? null,
        priority: rec.priority,
        categoryCode: rec.categories?.code ?? null,
        categoryName: rec.categories?.name ?? null,
        compatibilityStatus: verified ? 'verified' : 'unknown',
        compatibilitySource: verified ? rec.product_compatibility?.source_ref : null,
        compatibilityNote: verified && typeof rules?.note === 'string' ? rules.note : null,
        product: verified && rec.products ? {
          id: rec.products.id, sku: rec.products.sku, name: rec.products.name,
          warrantyMonths: rec.products.warranty_months, imageUrl: rec.products.image_url,
        } : null,
        quantity: rec.quantity,
        unitPrice: verified ? unitPrice : null,
        priceAsOf: rec.price_as_of ?? null,
        availableStock: rec.available_stock ?? null,
        serviceOptions: rec.categories ? raw.serviceRates?.[rec.categories.code] ?? [] : [],
        laborEstimateMin: laborMin,
        laborEstimateMax: laborMax,
        fees,
        totalEstimateMin,
        totalEstimateMax,
        priceNote: !verified || unitPrice === null ? 'Cần báo giá hoặc xác minh model trước khi đặt linh kiện'
          : rec.products?.providers.is_demo ? 'Giá mẫu phục vụ đồ án' : null,
        advice: rec.advice,
      };
    });

    const deviceLabel = analysis.device_models
      ? `${analysis.device_models.brand} ${analysis.device_models.model}`
      : analysis.ai_conversations.device_description || raw.deviceModel || null;
    const laptop = analysis.device_models ? analysis.device_models.device_type === 'laptop'
      : !/^PC(?:$| · )/i.test(deviceLabel ?? '') && (!!raw.hardwareHints?.laptop ||
        /laptop|notebook|thinkpad|macbook|asus tuf|xps|latitude|inspiron|vivobook|ideapad|pavilion|aspire|legion|nitro/i.test(deviceLabel ?? ''));
    const checks: Record<string, string[]> = {
      PSU_POWER_FAILURE: ['Ổ điện và dây nguồn', 'Công tắc nguồn ngoài nếu có', 'Đèn báo và quạt khi nhấn nút nguồn'],
      DRIVER_ISSUE: ['Trạng thái trình điều khiển trong Device Manager'],
      WIFI_CONNECTIVITY: [laptop ? 'Bộ điều hợp Wi-Fi trong Device Manager' : 'Wi-Fi tích hợp trên mainboard, card PCIe hoặc USB Wi-Fi', 'Trình điều khiển WLAN đúng model', 'Thiết bị khác để thử cùng mạng'],
      GPU_ISSUE: laptop ? ['Màn hình tích hợp và màn hình ngoài để thử', 'Trình điều khiển đồ họa']
        : ['Màn hình rời và cáp tín hiệu', 'Cổng xuất hình của card đồ họa'],
      DISPLAY_FAILURE: laptop ? ['Màn hình laptop và màn hình ngoài', 'Cáp xuất hình đúng cổng máy']
        : ['Nguồn màn hình và cáp HDMI hoặc DisplayPort', 'Cổng xuất hình trên card đồ họa hoặc bo mạch chủ'],
      CHARGING_ISSUE: ['Bộ sạc đúng công suất', 'Cáp và cổng sạc', 'Tình trạng pin'],
      BATTERY_FAILURE: ['Tình trạng pin', 'Bộ sạc đúng thông số'],
      THERMAL_OVERHEATING: ['Quạt và khe thoát nhiệt', 'Nhiệt độ CPU khi có tải'],
      SYSTEM_STABILITY: ['Mã dừng của Windows', 'Bộ nhớ RAM và ổ lưu trữ'],
      MEMORY_FAILURE: [laptop ? 'RAM hàn hay khe SO-DIMM và giới hạn nâng cấp' : 'Khe DIMM và chuẩn RAM trên bo mạch chủ'],
      PERFORMANCE_DEGRADATION: ['Mức sử dụng RAM, CPU và ổ đĩa trong Task Manager'],
      STORAGE_FAILURE: ['Sức khỏe ổ lưu trữ', 'Chuẩn kết nối và kích thước khe ổ'],
    };
    // The customer has already done these checks.
    const inspectionItems = raw.unresolved ? [] : [...new Set(recommendations.flatMap(r =>
      checks[r.faultCode ?? ''] ?? (r.categoryName ? [r.categoryName] : [])))];
    // Suggestions for browsing only. Never store unverified products as orderable recommendations.
    const categories = [...new Set(recommendations.flatMap(r => {
      if (r.product) return [];
      if (r.categoryCode) return [r.categoryCode];
      if (raw.unresolved) return [];
      if (r.faultCode === 'DISPLAY_FAILURE') return ['SCREEN'];
      if (r.faultCode === 'KEYBOARD_FAILURE') return ['KEYBOARD'];
      return [];
    }))];
    const userSpecs = [analysis.ai_conversations.device_description, ...(raw.symptoms ?? [])].join(' ');
    const memoryType = raw.hardwareHints?.memory ?? userSpecs.match(/\bDDR[345]\b/i)?.[0].toUpperCase() ?? null;
    const storage = raw.hardwareHints?.storage ?? userSpecs.match(/NVMe|SATA/i)?.[0].toUpperCase() ?? null;
    const fixedMemory = /macbook/i.test(deviceLabel ?? '') || !!memoryType?.startsWith('LP');
    const panel = raw.hardwareHints?.panel
    const scope = laptop ? 'Laptop' : 'PC'
    const candidates = !raw.safetyWarning && categories.length ? await this.db.$queryRaw<{
      id: string; name: string; sku: string; imageUrl: string | null; price: bigint; categoryCode: string;
      isDemo: boolean; description: string | null; available: number; modelMatch: boolean;
      brand: string; seller: string; category: string; warrantyMonths: number;
    }[]>`
      WITH choices AS (
        SELECT p.id, p.name, p.sku, p.image_url AS "imageUrl", p.price, p.category_code AS "categoryCode",
          p.is_demo AS "isDemo", p.description, p.available, (fit.product_id IS NOT NULL) AS "modelMatch",
          p.brand,p.seller,p.category,p.warranty_months AS "warrantyMonths",
          row_number() OVER (PARTITION BY p.category_code ORDER BY
            (fit.product_id IS NOT NULL) DESC,
            CASE WHEN p.category_code='RAM' THEN
              CASE WHEN p.name ~* ' (16|32) GB .*DDR[45]' THEN 0 WHEN p.name ~* ' (8|16|32) GB ' THEN 1 ELSE 2 END
              WHEN p.category_code='SSD' AND p.name ~* ' (500 GB|512 GB|1 TB) ' THEN 0
              WHEN p.category_code='SCREEN' AND p.name ~* 'FHD' THEN 0 ELSE 1 END,
            p.price, p.id) AS pos
        FROM catalog p
        LEFT JOIN product_compatibility fit ON fit.product_id=p.id AND fit.device_model_id=${analysis.device_model_id}::uuid
        CROSS JOIN LATERAL (SELECT p.specifications->>'Thiết bị' AS value) scope
        CROSS JOIN LATERAL (SELECT p.specifications->>'Dòng máy' AS value) family
        WHERE p.available>0 AND p.price>0 AND p.category_code=ANY(${categories}::text[])
          AND fit.status IS DISTINCT FROM 'incompatible'
          AND (scope.value IS NULL OR scope.value=${scope})
          AND (family.value IS NULL OR fit.product_id IS NOT NULL OR
            (${analysis.device_model_id}::uuid IS NULL AND (
              strpos(lower(${deviceLabel ?? ''}), lower(family.value))>0 OR
              (${!deviceLabel || /^laptop$/i.test(deviceLabel)} AND p.category_code <> 'SCREEN'))))
          AND (p.category_code <> 'SCREEN' OR family.value IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM product_compatibility exact JOIN catalog panel_part ON panel_part.id=exact.product_id
            WHERE exact.device_model_id=${analysis.device_model_id}::uuid AND panel_part.category_code='SCREEN'
              AND exact.status<>'incompatible'))
          AND (p.category_code NOT IN ('SCREEN','KEYBOARD') OR scope.value=${scope})
          AND (${laptop} OR p.category_code NOT IN ('CHARGER','LAPTOP_BATTERY'))
          AND (NOT ${laptop} OR p.category_code NOT IN ('PSU','GPU','MAINBOARD','CASE','CPU'))
          AND (p.category_code <> 'FAN' OR NOT ${laptop} OR scope.value='Laptop')
          AND (p.category_code <> 'SCREEN' OR NOT ${laptop} OR (
            (${panel?.pins ?? null}::text IS NULL OR strpos(p.name,${panel?.pins ?? null}::text)>0)
            AND (${panel?.resolution ?? null}::text IS NULL OR strpos(p.name,${panel?.resolution ?? null}::text)>0)
            AND (${panel?.size ?? null}::text IS NULL OR strpos(p.name,${panel?.size ?? null}::text)>0)
            AND NOT ${panel?.touch ?? false}))
          AND (p.category_code <> 'HDD' OR NOT ${laptop} OR p.name LIKE '%2.5"%')
          AND (p.category_code <> 'SSD' OR ${storage}::text IS NULL OR strpos(upper(p.name),${storage}::text)>0)
          AND (p.category_code <> 'RAM' OR (NOT ${fixedMemory} AND
            (p.name ~* 'SO[- ]?DIMM' OR p.specifications @> '{"Form Factor":"SO-DIMM"}') = ${laptop}
            AND (${memoryType}::text IS NULL OR strpos(upper(p.name),${memoryType}::text)>0)))
      )
      SELECT id,name,sku,"imageUrl",price,"categoryCode","isDemo",description,available,"modelMatch",
             brand,seller,category,"warrantyMonths"
      FROM choices WHERE pos<=3 ORDER BY pos, array_position(${categories}::text[],"categoryCode") LIMIT 6` : [];
    const actionProposals = await this.workflow.buildActionProposals(
      userId,
      analysis.id,
      analysis.device_model_id,
      recommendations,
    );

    return {
      analysisId: analysis.id,
      conversationId: analysis.conversation_id,
      deviceModelId: analysis.device_model_id,
      deviceModel: deviceLabel,
      inspectionItems,
      serviceCity: raw.serviceCity,
      referenceDevice: laptop ? 'laptop' : 'pc',
      referenceParts: candidates.map(p => {
        const option = recommendations.find(r => r.categoryCode === p.categoryCode);
        const price = asMoney(p.price)!;
        const labor = option && option.laborEstimateMin != null && option.laborEstimateMax != null
          && option.fees != null ? option : null;
        return { ...p, price, estimateMin: labor ? price + labor.laborEstimateMin! + labor.fees! : null,
          estimateMax: labor ? price + labor.laborEstimateMax! + labor.fees! : null };
      }),
      needMoreInformation: false,
      unresolved: raw.unresolved ?? false,
      summary: raw.summary ?? '',
      symptoms: raw.symptoms ?? [],
      safetyWarning: raw.safetyWarning ?? null,
      requiresPhysicalInspection: true,
      modelVersion: analysis.model_version,
      promptVersion: analysis.prompt_version,
      latencyMs: analysis.latency_ms,
      disclaimer: analysis.disclaimer,
      recommendations,
      actionProposals,
      sourceReferences: documents.map(d => ({ documentId: d.id, documentCode: d.code, title: d.title, sourceUrl: d.source_url })),
      createdAt: analysis.created_at,
    };
  }

  // FR-047: Transfer verified AI recommendation option to shopping cart using live DB price.
  async addRecommendationToCart(userId: string, analysisId: string, recommendationId: string) {
    const analysis = await this.db.ai_analyses.findFirst({
      where: { id: analysisId, user_id: userId },
      select: { recommendations: true },
    });
    if (!analysis) throw new NotFoundException('Không tìm thấy kết quả phân tích AI');
    const rec = recommendationsOf(analysis).find(r => r.id === recommendationId);
    if (!rec) throw new NotFoundException('Không tìm thấy phương án đề xuất');
    if (!rec.product_id || rec.compatibility_status !== 'verified') {
      throw new ConflictException('Phương án này chưa có linh kiện được xác minh tương thích để thêm vào giỏ');
    }
    const [live] = await this.db.$queryRaw<{ price: bigint | null; available: number }[]>`
      SELECT p.price, p.available FROM public.catalog p JOIN product_compatibility c ON p.id=c.product_id
      WHERE p.id = ${rec.product_id}::uuid AND c.device_model_id=${rec.device_model_id}::uuid
        AND c.status='verified'`;
    if (!live || live.price === null || live.available < rec.quantity) {
      throw new ConflictException('Linh kiện hiện chưa có giá hoặc đã hết hàng');
    }
    return this.cart.add(userId, { productId: rec.product_id, quantity: rec.quantity, price: Number(live.price) });
  }

  // FR-048: Book a repair from an AI analysis, so the technician reads what the customer already told the assistant.
  async bookRepair(userId: string, analysisId: string, dto: BookAnalysisDto) {
    const analysis = await this.db.ai_analyses.findFirst({
      where: { id: analysisId, user_id: userId },
      include: {
        ai_conversations: { include: { ai_messages: { orderBy: { created_at: 'asc' } } } },
        device_models: true,
      },
    });
    if (!analysis) throw new NotFoundException('Không tìm thấy kết quả phân tích AI');
    const raw = analysis.result as Partial<AiDiagnoseResponse>;
    const deviceDescription = analysis.device_models
      ? `${analysis.device_models.brand} ${analysis.device_models.model}`
      : (analysis.ai_conversations.device_description || raw.deviceModel || 'Thiết bị cần kiểm tra');
    // Technicians need the customer's own words, not only the title of the matched document.
    const history = analysis.ai_conversations.ai_messages.filter(m => m.created_at <= analysis.created_at);
    const reported = history
      .filter((m, i) => m.sender === 'user'
        && !(history[i + 1]?.sender === 'assistant' && isSideTurn(history[i + 1].content)))
      .map(m => withoutContacts(m.content.replace(/^Trả lời "([\s\S]*?)":\s*/, '$1 → ').trim()));
    // The summary in the chat lets the customer correct the description before booking.
    const note = withoutContacts(dto.notes ?? '').trim();
    if (note && !reported.some(r => r.includes(note))) reported.push(note);
    const finding = raw.unresolved ? 'Khách đã tự kiểm tra nhưng chưa khắc phục được. Nghi ngờ: ' + (raw.suspected || 'chưa rõ').slice(0, 400)
      : 'Gợi ý AI: ' + (raw.symptoms?.length ? raw.symptoms.join('; ') : raw.summary || 'cần kiểm tra trực tiếp').slice(0, 400);
    const symptoms = 'Khách mô tả: ' + (reported.join('\n').slice(-1500) || 'chưa có') + '\n' + finding;
    return this.repair.bookRepair(userId, {
      deviceModelId: analysis.device_model_id ?? undefined,
      deviceDescription: (dto.deviceDescription ?? deviceDescription).slice(0, 200),
      symptoms: symptoms.slice(0, 2000),
      analysisId: analysis.id,
      providerId: dto.providerId, visitAt: dto.visitAt, contactPhone: dto.contactPhone, pickup: dto.pickup,
    });
  }
}
