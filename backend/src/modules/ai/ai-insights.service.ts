import {
  BadRequestException, Injectable, NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { serviceRates, supportsDevice } from '../services/service-pricing';
import { asMoney } from '../../middleware/transaction.helper';

// Complementary category recommendations for smart cross-sell / preventive maintenance suggestions.
const COMPLEMENTARY_CATEGORIES: Record<string, { categoryCode: string; reason: string }[]> = {
  RAM: [{ categoryCode: 'SSD', reason: 'Nâng cấp đồng thời SSD giúp giảm nghẽn khởi động và tối ưu hiệu năng tổng thể.' }],
  SSD: [{ categoryCode: 'RAM', reason: 'Kiểm tra thêm dung lượng RAM giúp đa nhiệm mượt hơn sau khi nâng cấp ổ cứng.' }],
  HDD: [{ categoryCode: 'SSD', reason: 'Cân nhắc dùng SSD làm ổ hệ điều hành để tăng tốc độ truy xuất đáng kể.' }],
  LAPTOP_BATTERY: [{ categoryCode: 'CHARGER', reason: 'Nên kiểm tra bộ sạc để tránh dòng sạc không ổn định làm chai pin mới.' }],
  CHARGER: [{ categoryCode: 'LAPTOP_BATTERY', reason: 'Kiểm tra độ chai pin đi kèm để đảm bảo ổn định nguồn cho laptop.' }],
  FAN: [{ categoryCode: 'PSU', reason: 'Đảm bảo nguồn điện ổn định khi khắc phục sự cố nhiệt độ trên PC.' }],
};

// These parts are made for particular machines. Sharing a category does not make them interchangeable (BR-019).
const DEVICE_SPECIFIC = ['LAPTOP_BATTERY', 'CHARGER', 'SCREEN', 'KEYBOARD'];

@Injectable()
export class AiInsightsService {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** FR-050: Verified alternative products for a given SKU (and optional device model). */
  async alternatives(productId: string, deviceModelId?: string) {
    const base = await this.db.products.findUnique({
      where: { id: productId },
      include: { categories: true, brands: true },
    });
    if (!base) throw new NotFoundException('Không tìm thấy sản phẩm gốc');

    const basePrice = asMoney(base.price);
    const compatClause = deviceModelId
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM public.product_compatibility pc
          WHERE pc.product_id = c.id AND pc.device_model_id = ${deviceModelId}::uuid AND pc.status = 'verified'
        )`
      : DEVICE_SPECIFIC.includes(base.categories.code) ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM public.product_compatibility own
          JOIN public.product_compatibility other ON other.device_model_id = own.device_model_id
          WHERE own.product_id = ${productId}::uuid AND own.status = 'verified'
            AND other.product_id = c.id AND other.status = 'verified'
        )` : Prisma.empty;

    const rows = await this.db.$queryRaw<{
      id: string; sku: string; name: string; brand: string; seller: string;
      price: bigint | null; available: number; warrantyMonths: number; isDemo: boolean;
    }[]>`
      SELECT c.id, c.sku, c.name, c.brand, c.seller, c.price, c.available,
             c.warranty_months AS "warrantyMonths", c.is_demo AS "isDemo"
      FROM public.catalog c
      WHERE c.id <> ${productId}::uuid
        AND c.category_code = ${base.categories.code}
        ${compatClause}
      ORDER BY (c.available > 0) DESC, c.price ASC NULLS LAST
      LIMIT 6`;

    return {
      sourceProduct: {
        id: base.id, sku: base.sku, name: base.name,
        categoryCode: base.categories.code, price: basePrice, warrantyMonths: base.warranty_months,
      },
      compatibilityScopedToModel: Boolean(deviceModelId),
      alternatives: rows.map(r => {
        const p = asMoney(r.price);
        const reasons: string[] = [];
        if (deviceModelId) reasons.push('Đã xác minh tương thích với model thiết bị');
        else if (DEVICE_SPECIFIC.includes(base.categories.code)) reasons.push('Đã xác minh cho ít nhất một dòng máy dùng chung');
        if (r.available > 0) reasons.push(`Còn hàng ngay (${r.available} sản phẩm)`);
        if (basePrice !== null && p !== null && p < basePrice) {
          reasons.push(`Tiết kiệm hơn ${(basePrice - p).toLocaleString('vi-VN')} đ`);
        }
        if (r.warrantyMonths > base.warranty_months) {
          reasons.push(`Bảo hành dài hơn (${r.warrantyMonths} tháng)`);
        }
        if (r.brand === base.brands.name) reasons.push('Cùng thương hiệu');
        return {
          id: r.id, sku: r.sku, name: r.name, brand: r.brand, seller: r.seller,
          price: p, available: r.available, warrantyMonths: r.warrantyMonths,
          isDemo: r.isDemo, reasons,
        };
      }),
    };
  }

  /** Context-aware AI suggestions based on recent analyses, cart items, device model & city. */
  async smartSuggestions(userId: string, deviceModelId?: string, city?: string) {
    const [latestAnalysis, cartItems] = await Promise.all([
      this.db.ai_analyses.findFirst({
        where: { user_id: userId },
        orderBy: { created_at: 'desc' },
      }),
      this.db.cart_items.findMany({
        where: { carts: { customer_id: userId } },
        include: { products: { include: { categories: true } } },
      }),
    ]);

    const effectiveModelId = deviceModelId ?? latestAnalysis?.device_model_id ?? null;
    const cartCategories = new Set(cartItems.map(i => i.products.categories.code));
    const suggestedCategories = new Map<string, string>();

    if (latestAnalysis) {
      const recs = await this.db.ai_recommendations.findMany({
        where: { analysis_id: latestAnalysis.id },
        include: { categories: true },
      });
      for (const r of recs) {
        if (r.categories?.code) {
          suggestedCategories.set(r.categories.code, 'Liên quan trực tiếp tới chẩn đoán AI gần nhất của bạn');
        }
      }
    }
    for (const code of cartCategories) {
      for (const comp of COMPLEMENTARY_CATEGORIES[code] ?? []) {
        if (!cartCategories.has(comp.categoryCode) && !suggestedCategories.has(comp.categoryCode)) {
          suggestedCategories.set(comp.categoryCode, comp.reason);
        }
      }
    }

    const categoryCodes = [...suggestedCategories.keys()]
      .filter(code => effectiveModelId || !DEVICE_SPECIFIC.includes(code));
    const productSuggestions = categoryCodes.length
      ? await this.db.$queryRaw<{
          id: string; sku: string; name: string; categoryCode: string; brand: string;
          seller: string; price: bigint | null; available: number; warrantyMonths: number;
        }[]>`
          SELECT c.id, c.sku, c.name, c.category_code AS "categoryCode", c.brand, c.seller,
                 c.price, c.available, c.warranty_months AS "warrantyMonths"
          FROM public.catalog c
          WHERE c.category_code = ANY(${categoryCodes}::text[])
            AND c.available > 0
            ${effectiveModelId ? Prisma.sql`AND EXISTS (
              SELECT 1 FROM public.product_compatibility pc
              WHERE pc.product_id = c.id AND pc.device_model_id = ${effectiveModelId}::uuid AND pc.status = 'verified'
            )` : Prisma.empty}
          ORDER BY c.price ASC NULLS LAST
          LIMIT 8`
      : [];

    const serviceProviders = await this.db.providers.findMany({
      where: {
        status: 'verified',
        service_profiles: { isNot: null },
        ...(city ? { city: { contains: city.trim(), mode: 'insensitive' } } : {}),
      },
      include: { service_profiles: { include: { service_prices: { where: { approved_at: { not: null } }, take: 3 } } } },
      take: 4,
    });

    return {
      context: {
        deviceModelId: effectiveModelId,
        basedOnAnalysisId: latestAnalysis?.id ?? null,
        cartCategoryCodes: [...cartCategories],
      },
      recommendedParts: productSuggestions.map(p => ({
        id: p.id, sku: p.sku, name: p.name, categoryCode: p.categoryCode,
        brand: p.brand, seller: p.seller, price: asMoney(p.price),
        available: p.available, warrantyMonths: p.warrantyMonths,
        reason: suggestedCategories.get(p.categoryCode) ?? 'Phù hợp với nhu cầu hiện tại',
      })),
      recommendedServices: serviceProviders.map(sp => ({
        providerId: sp.id, name: sp.name, city: sp.city, addressLine: sp.address_line,
        specialties: sp.service_profiles?.specialties ?? [],
        samplePrices: (sp.service_profiles?.service_prices ?? []).map(s => ({
          serviceName: s.service_name, laborMin: asMoney(s.labor_min), laborMax: asMoney(s.labor_max),
        })),
      })),
    };
  }

  /** AI Quotation Comparator: compares quotes against DB service_prices and flags anomalies. */
  async compareQuotations(userId: string, requestId: string) {
    const req = await this.db.repair_requests.findFirst({
      where: { id: requestId, customer_id: userId },
      include: {
        device_models: { include: { device_types: true } },
        request_recipients: {
          include: {
            service_profiles: { include: { providers: { select: { name: true } } } },
            quotations: {
              // An expired offer can no longer be accepted (BR-009).
              where: { OR: [{ status: 'accepted' }, { status: 'sent', expires_at: { gt: new Date() } }] },
              include: { quotation_items: { include: { products: { select: { category_id: true } } } } },
              orderBy: { version: 'desc' },
            },
          },
        },
      },
    });
    if (!req) throw new NotFoundException('Không tìm thấy yêu cầu sửa chữa');

    const quotes = req.request_recipients.flatMap(rec =>
      rec.quotations.map(q => {
        const items = q.quotation_items.map(i => ({
          kind: i.kind, description: i.description,
          unitPrice: asMoney(i.unit_price) ?? 0, quantity: i.quantity,
        }));
        const totalVnd = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
        return {
          quotation_id: q.id,
          provider_name: rec.service_profiles.providers.name,
          total_vnd: totalVnd,
          duration_minutes: q.duration_minutes,
          warranty_terms: q.warranty_terms,
          items,
        };
      }),
    );
    if (!quotes.length) throw new BadRequestException('Yêu cầu sửa chữa chưa có báo giá còn hiệu lực để so sánh');

    // Compare labor only with tariffs for the same kind of work. A range across every
    // service, from a charger check to a mainboard swap, would say nothing.
    const categoryIds = [...new Set([
      ...req.request_recipients.flatMap(r => r.quotations.flatMap(q => q.quotation_items.map(i => i.products?.category_id))),
      ...(req.analysis_id ? await this.db.ai_recommendations.findMany({
        where: { analysis_id: req.analysis_id }, select: { category_id: true },
      }) : []).map(r => r.category_id),
    ].filter((id): id is string => Boolean(id)))];
    const refPrices = categoryIds.length ? (await this.db.service_prices.findMany({
      where: { approved_at: { not: null }, category_id: { in: categoryIds },
        service_profiles: { providers: { status: 'verified' } } },
    })).filter(r => supportsDevice(r.service_name, req.device_models?.device_types.code)) : [];
    const reference_prices = refPrices.map(r => ({
      serviceName: r.service_name,
      laborMin: asMoney(r.labor_min) ?? 0,
      laborMax: asMoney(r.labor_max) ?? 0,
    }));

    const aiUrl = this.config.get<string>('AI_SERVICE_URL');
    const token = this.config.get<string>('AI_INTERNAL_TOKEN');
    if (aiUrl && token) {
      try {
        const res = await fetch(aiUrl + '/internal/compare-quotations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
          body: JSON.stringify({
            device_description: req.device_description,
            symptoms: req.symptoms,
            quotations: quotes,
            reference_prices,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return await res.json();
      } catch {
        // Fallback to local deterministic comparison below so feature remains resilient.
      }
    }

    const byPrice = [...quotes].sort((a, b) => a.total_vnd - b.total_vnd);
    const byTime = [...quotes].sort((a, b) => a.duration_minutes - b.duration_minutes);
    const laborMins = reference_prices.map(r => r.laborMin).filter(n => n > 0);
    const laborMaxs = reference_prices.map(r => r.laborMax).filter(n => n > 0);
    const refMin = laborMins.length ? Math.min(...laborMins) : null;
    const refMax = laborMaxs.length ? Math.max(...laborMaxs) : null;

    return {
      bestValueQuotationId: byPrice[0].quotation_id,
      fastestQuotationId: byTime[0].quotation_id,
      referenceLaborRange: refMin !== null && refMax !== null ? { min: refMin, max: refMax } : null,
      evaluations: quotes.map(q => {
        const highlights: string[] = [];
        if (q.quotation_id === byPrice[0].quotation_id) highlights.push('Mức tổng chi phí thấp nhất.');
        if (q.quotation_id === byTime[0].quotation_id) highlights.push('Thời gian thực hiện nhanh nhất.');
        const labor = q.items.filter(i => i.kind === 'labor').reduce((s, i) => s + i.unitPrice * i.quantity, 0);
        if (refMax !== null && labor > refMax * 1.4) {
          highlights.push(`Phí nhân công (${labor.toLocaleString('vi-VN')} đ) cao hơn khung tham chiếu.`);
        }
        return {
          quotationId: q.quotation_id, providerName: q.provider_name,
          totalVnd: q.total_vnd, durationMinutes: q.duration_minutes,
          warrantyTerms: q.warranty_terms, highlights,
        };
      }),
      summary: `Đã so sánh ${quotes.length} báo giá. Chi phí thấp nhất: ${byPrice[0].provider_name} (${byPrice[0].total_vnd.toLocaleString('vi-VN')} đ).`,
      disclaimer: 'Phân tích so sánh mang tính tham khảo dựa trên dữ liệu báo giá; khách hàng tự quyết định lựa chọn.',
    };
  }

  /** FR-049: Record customer helpfulness feedback for an AI analysis (append-only audit log). */
  async submitFeedback(userId: string, analysisId: string, helpful: boolean, comment?: string) {
    const analysis = await this.db.ai_analyses.findFirst({ where: { id: analysisId, user_id: userId } });
    if (!analysis) throw new NotFoundException('Không tìm thấy kết quả phân tích AI');
    const entry = await this.db.audit_logs.create({
      data: {
        actor_id: userId,
        entity: 'ai_feedback',
        action: helpful ? 'HELPFUL' : 'NOT_HELPFUL',
        after_values: {
          analysisId,
          helpful,
          comment: comment?.trim() ?? null,
        } as Prisma.InputJsonValue,
      },
    });
    return { id: entry.id, analysisId, helpful, comment: comment?.trim() ?? null, createdAt: entry.created_at };
  }

  /** Thesis Evaluation Dashboard Metrics for Admin (SRS Section 1.3 & 9.5). */
  async adminMetrics() {
    const [
      conversations, analyses, recommendations, verifiedRecs, linkedRepairs, feedbacks, latencies,
    ] = await Promise.all([
      this.db.ai_conversations.count(),
      this.db.ai_analyses.count(),
      this.db.ai_recommendations.count(),
      this.db.ai_recommendations.count({ where: { compatibility_status: 'verified' } }),
      this.db.repair_requests.count({ where: { analysis_id: { not: null } } }),
      // Feedback is append-only. A customer who changes their mind counts once, with the latest answer.
      this.db.$queryRaw<{ action: string }[]>`
        SELECT DISTINCT ON (actor_id, after_values->>'analysisId') action FROM audit_logs
        WHERE entity='ai_feedback' ORDER BY actor_id, after_values->>'analysisId', created_at DESC, id DESC`,
      this.db.ai_analyses.findMany({ where: { latency_ms: { not: null } }, select: { latency_ms: true } }),
    ]);

    const sortedLat = latencies.map(l => l.latency_ms ?? 0).sort((a, b) => a - b);
    const p50 = sortedLat.length ? sortedLat[Math.floor(sortedLat.length * 0.5)] : null;
    const p95 = sortedLat.length ? sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] : null;
    const helpfulCount = feedbacks.filter(f => f.action === 'HELPFUL').length;

    return {
      conversations,
      analyses,
      recommendations: {
        total: recommendations,
        verifiedCompatible: verifiedRecs,
        verifiedRate: recommendations ? Number((verifiedRecs / recommendations).toFixed(4)) : null,
      },
      repairConversion: {
        repairRequestsFromAi: linkedRepairs,
        rate: analyses ? Number((linkedRepairs / analyses).toFixed(4)) : null,
      },
      feedback: {
        total: feedbacks.length,
        helpful: helpfulCount,
        helpfulRate: feedbacks.length ? Number((helpfulCount / feedbacks.length).toFixed(4)) : null,
      },
      latencyMs: { p50, p95 },
    };
  }

  /** AI Upgrade Advisor: recommends verified compatible upgrade packages (parts + installation labor) within budget. */
  async upgradeAdvisor(input: {
    deviceModelId: string;
    goal: 'office' | 'coding' | 'gaming' | 'design' | 'battery_life';
    budgetVnd?: number;
    city?: string;
  }) {
    const model = await this.db.device_models.findUnique({
      where: { id: input.deviceModelId },
      include: { brands: true, device_types: true },
    });
    if (!model) throw new NotFoundException('Không tìm thấy model thiết bị');

    const goalPlan: Record<string, { categories: string[]; summary: string; extraServices: string[] }> = {
      office: {
        categories: ['SSD', 'RAM'],
        summary: 'Ưu tiên nâng cấp SSD và RAM giúp mở máy và xử lý ứng dụng văn phòng nhanh mượt.',
        extraServices: ['Vệ sinh máy & tra keo tản nhiệt', 'Cài đặt/clone hệ điều hành Windows sang SSD'],
      },
      coding: {
        categories: ['RAM', 'SSD', 'FAN'],
        summary: 'Ưu tiên nâng cấp RAM dung lượng cao và SSD NVMe tốc độ cao cho IDE, Docker và máy ảo.',
        extraServices: ['Vệ sinh tản nhiệt định kỳ', 'Cài đặt/di chuyển hệ điều hành'],
      },
      gaming: {
        categories: ['RAM', 'SSD', 'FAN', 'PSU'],
        summary: 'Tối ưu đa nhiệm, tốc độ tải game, khả năng tản nhiệt và nguồn điện ổn định khi tải nặng.',
        extraServices: ['Vệ sinh & tra keo tản nhiệt hiệu năng cao', 'Kiểm tra công suất & độ ổn định nguồn'],
      },
      design: {
        categories: ['RAM', 'SSD', 'SCREEN', 'FAN'],
        summary: 'Ưu tiên RAM lớn cho render/đồ họa, SSD tốc độ cao và màn hình chuẩn màu.',
        extraServices: ['Cân chỉnh & kiểm tra hệ thống tản nhiệt', 'Sao lưu & chuyển dữ liệu dự án'],
      },
      battery_life: {
        categories: ['LAPTOP_BATTERY', 'CHARGER'],
        summary: 'Khôi phục thời lượng dùng pin và kiểm tra độ ổn định mạch/bộ sạc.',
        extraServices: ['Kiểm tra sức khỏe pin & mạch sạc', 'Tối ưu cấu hình tiết kiệm năng lượng'],
      },
    };
    const plan = goalPlan[input.goal];

    const compatibleParts = await this.db.$queryRaw<{
      id: string; sku: string; name: string; categoryCode: string; category: string;
      source: string; note: string | null; isDemo: boolean;
      brand: string; seller: string; price: bigint | null; available: number; warrantyMonths: number;
    }[]>`
      SELECT pc.source_ref AS source, pc.requirements->>'note' AS note, c.is_demo AS "isDemo",
             c.id, c.sku, c.name, c.category_code AS "categoryCode", c.category,
             c.brand, c.seller, c.price, c.available, c.warranty_months AS "warrantyMonths"
      FROM public.catalog c
      JOIN public.product_compatibility pc ON pc.product_id = c.id
      WHERE pc.device_model_id = ${input.deviceModelId}::uuid
        AND pc.status = 'verified'
        AND c.category_code = ANY(${plan.categories}::text[])
        AND c.available > 0 AND c.price > 0
      ORDER BY c.price, c.id`;

    const rates = await serviceRates(this.db, {
      categories: plan.categories, city: input.city, device: model.device_types.code,
    });

    let minimum = 0, maximum = 0, partsSubtotal = 0;
    let complete = true;
    const selectedOptions = [];
    for (const catCode of plan.categories) {
      const match = compatibleParts.find(p => p.categoryCode === catCode);
      if (!match) continue;
      const unitPrice = asMoney(match.price);
      const labor = rates[catCode]?.[0] ?? null;
      if (unitPrice === null) continue;
      const estMin = labor ? unitPrice + labor.min + labor.fee : null;
      const estMax = labor ? unitPrice + labor.max + labor.fee : null;
      if (input.budgetVnd && maximum + (estMax ?? unitPrice) > input.budgetVnd) continue;
      partsSubtotal += unitPrice;
      minimum += estMin ?? unitPrice;
      maximum += estMax ?? unitPrice;
      if (!labor) complete = false;
      selectedOptions.push({
        categoryCode: catCode,
        categoryName: match.category,
        product: {
          id: match.id, sku: match.sku, name: match.name, brand: match.brand,
          seller: match.seller, unitPrice, available: match.available, warrantyMonths: match.warrantyMonths,
        },
        compatibilityStatus: 'verified',
        compatibilitySource: match.source,
        compatibilityNote: match.note,
        isDemo: match.isDemo,
        installationLaborRange: labor,
        serviceOptions: rates[catCode] ?? [],
        estimatedTotalMin: estMin,
        estimatedTotalMax: estMax,
      });
    }

    return {
      device: { id: model.id, brand: model.brands.name, model: model.model, type: model.device_types.code },
      goal: input.goal,
      budgetVnd: input.budgetVnd ?? null,
      summary: plan.summary,
      upgradeOptions: selectedOptions,
      partsSubtotal,
      needsQuote: !complete || !selectedOptions.length,
      estimatedPackageTotalMin: complete && selectedOptions.length ? minimum : null,
      estimatedPackageTotalMax: complete && selectedOptions.length ? maximum : null,
      recommendedMaintenanceServices: plan.extraServices,
      disclaimer: 'Chỉ hiển thị các linh kiện đã xác minh tương thích với model thiết bị trong hệ thống. Cần kiểm tra khe cắm/tình trạng thực tế trước khi nâng cấp.',
    };
  }
}
