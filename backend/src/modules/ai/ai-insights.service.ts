import {
  Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { recommendationsOf } from '../../middleware/lines';
import { PrismaService } from '../../prisma/prisma.module';
import { serviceRates } from '../services/service-pricing';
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
  ) {}

  /** FR-050: Verified alternative products for a given SKU (and optional device model). */
  async alternatives(productId: string, deviceModelId?: string) {
    const base = await this.db.products.findUnique({
      where: { id: productId },
      include: { categories: true },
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
        if (r.brand === base.brand) reasons.push('Cùng thương hiệu');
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
        where: { customer_id: userId },
        include: { products: { include: { categories: true } } },
      }),
    ]);

    const effectiveModelId = deviceModelId ?? latestAnalysis?.device_model_id ?? null;
    const cartCategories = new Set(cartItems.map(i => i.products.categories.code));
    const suggestedCategories = new Map<string, string>();

    if (latestAnalysis) {
      const linked = await this.db.categories.findMany({
        where: { id: { in: recommendationsOf(latestAnalysis).flatMap(r => r.category_id ?? []) } },
      });
      for (const c of linked) suggestedCategories.set(c.code, 'Liên quan trực tiếp tới chẩn đoán AI gần nhất của bạn');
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
        is_service: true,
        ...(city ? { city: { contains: city.trim(), mode: 'insensitive' } } : {}),
      },
      include: { service_prices: { where: { approved_at: { not: null } }, take: 3 } },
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
        specialties: sp.specialties,
        samplePrices: sp.service_prices.map(s => ({
          serviceName: s.service_name, laborMin: asMoney(s.labor_min), laborMax: asMoney(s.labor_max),
        })),
      })),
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
      conversations, analyses, [{ recommendations, verified: verifiedRecs }], linkedRepairs, feedbacks, latencies,
    ] = await Promise.all([
      this.db.ai_conversations.count(),
      this.db.ai_analyses.count(),
      this.db.$queryRaw<{ recommendations: number; verified: number }[]>`
        SELECT count(r)::int AS recommendations, count(r) FILTER (WHERE r->>'compatibility_status'='verified')::int AS verified
        FROM ai_analyses a, jsonb_array_elements(a.recommendations) r`,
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
      categories: plan.categories, city: input.city, device: model.device_type,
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
      device: { id: model.id, brand: model.brand, model: model.model, type: model.device_type },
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
