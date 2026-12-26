import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildNeeds } from './build-request';
import { AttemptLimiter } from '../auth/attempt-limiter';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, mapDbError, withActor } from '../../middleware/transaction.helper';
import { NotificationsService } from '../notifications/notifications.service';
import { RepairService } from '../repair/repair.service';
import { ASSEMBLY_TERMS, assemblyRates, serviceRates, supportsDevice } from './service-pricing';
import { CartService } from '../commerce/cart.service';
import {
  BookServiceDto, PcBuildAddToCartDto, PcBuildPlanDto, PcBuildPurpose, PcBuildSuggestDto,
  SERVICE_TYPES, ServiceTypeCode, ServicesCatalogQueryDto, StructuredInspectionReportDto,
} from './services.dto';

export interface ServiceTypeDefinition {
  code: ServiceTypeCode;
  name: string;
  description: string;
  keywords: string[];
  recommendedChecklist: string[];
}

const SERVICE_TYPE_CATALOG: ServiceTypeDefinition[] = [
  {
    code: 'MAINTENANCE',
    name: 'Bảo dưỡng & vệ sinh định kỳ',
    description: 'Vệ sinh bụi quạt/heatsink, thay keo tản nhiệt CPU/GPU, kiểm tra sức khỏe pin và ổ cứng.',
    keywords: ['vệ sinh', 'bảo dưỡng', 'keo tản nhiệt', 'tản nhiệt', 'maintenance', 'thermal'],
    recommendedChecklist: [
      'Đo nhiệt độ CPU/GPU trước và sau vệ sinh',
      'Làm sạch quạt, khe gió và heatsink',
      'Thay keo tản nhiệt / thermal pad',
      'Kiểm tra độ chai pin & tình trạng SMART ổ SSD/HDD',
    ],
  },
  {
    code: 'UPGRADE',
    name: 'Nâng cấp cấu hình trọn gói',
    description: 'Tư vấn tương thích RAM/SSD/PSU/Pin theo model, lắp đặt, clone/cài lại hệ điều hành và kiểm thử ổn định.',
    keywords: ['nâng cấp', 'lắp ram', 'lắp ssd', 'lắp đặt', 'upgrade', 'clone'],
    recommendedChecklist: [
      'Xác minh chuẩn khe cắm, bus, kích thước vật lý',
      'Lắp đặt linh kiện an toàn tĩnh điện',
      'Kiểm tra nhận đủ dung lượng trong BIOS/OS',
      'Clone hoặc cài đặt hệ điều hành (nếu khách yêu cầu)',
    ],
  },
  {
    code: 'SOFTWARE_DATA',
    name: 'Cài đặt hệ điều hành, sửa lỗi phần mềm & cứu dữ liệu',
    description: 'Xử lý lỗi khởi động, BSOD, cập nhật BIOS/driver, cài đặt OS sạch và phục hồi dữ liệu ổ lỗi.',
    keywords: ['cài win', 'hệ điều hành', 'driver', 'cứu dữ liệu', 'phần mềm', 'bios', 'os', 'recovery'],
    recommendedChecklist: [
      'Sao lưu phân vùng/dữ liệu quan trọng trước khi thao tác',
      'Kiểm tra lỗi boot, hệ thống tệp và bad sector',
      'Cài đặt hệ điều hành và driver chuẩn hãng',
      'Kiểm tra ổn định mạng, âm thanh, đồ họa',
    ],
  },
  {
    code: 'PRE_PURCHASE_INSPECTION',
    name: 'Thẩm định & kiểm tra laptop/PC cũ trước khi mua',
    description: 'Kiểm tra toàn diện phần cứng, màn hình, pin, ổ cứng, nhiệt độ và bo mạch kèm biên bản đánh giá minh bạch.',
    keywords: ['thẩm định', 'kiểm tra máy cũ', 'test máy', 'inspection', 'pre-purchase'],
    recommendedChecklist: [
      'Kiểm tra ngoại hình, bản lề, số seri và dấu hiệu từng sửa main',
      'Test điểm chết/ám màu màn hình và độ sáng',
      'Kiểm tra số chu kỳ sạc & độ chai pin (Battery Wear)',
      'Đọc chỉ số SMART & giờ chạy của ổ cứng',
      'Stress test nhiệt độ CPU/GPU, test toàn bộ phím, touchpad và cổng I/O',
    ],
  },
  {
    code: 'PC_BUILD',
    name: 'Lắp ráp PC theo cấu hình & tối ưu tản nhiệt',
    description: 'Lắp ráp linh kiện PC, đi dây gọn, cấu hình BIOS/XMP, kiểm tra tương thích nguồn và stress test.',
    keywords: ASSEMBLY_TERMS,
    recommendedChecklist: [
      'Kiểm tra tương thích socket, RAM, nguồn PSU và kích thước vỏ case',
      'Lắp ráp, đi dây gọn luồng gió (airflow)',
      'Cập nhật BIOS, bật XMP/EXPO và kiểm tra tốc độ quạt',
      'Stress test CPU/GPU/RAM và theo dõi nhiệt độ ổn định',
    ],
  },
  {
    code: 'REPAIR',
    name: 'Sửa chữa phần cứng chuyên sâu',
    description: 'Kiểm tra, chẩn đoán và sửa chữa/thay thế linh kiện hư hỏng trên laptop và PC.',
    keywords: ['sửa', 'thay pin', 'thay màn', 'thay bàn phím', 'repair'],
    recommendedChecklist: [
      'Tiếp nhận & xác nhận tình trạng ban đầu với khách hàng',
      'Kiểm tra đo đạc xác định nguyên nhân thực tế',
      'Lập báo giá chính thức chờ khách duyệt trước khi sửa',
      'Kiểm thử toàn diện trước khi nghiệm thu & cấp bảo hành',
    ],
  },
];

@Injectable()
export class ServicesCatalogService {
  constructor(
    private readonly db: PrismaService,
    private readonly repair: RepairService,
    private readonly notifications: NotificationsService,
    private readonly cart: CartService,
  ) {}

  listServiceTypes() {
    return SERVICE_TYPE_CATALOG;
  }

  private inferType(serviceName: string): ServiceTypeCode {
    const lower = serviceName.toLowerCase();
    for (const def of SERVICE_TYPE_CATALOG) {
      if (def.code === 'REPAIR') continue;
      if (def.keywords.some(k => lower.includes(k))) return def.code;
    }
    return 'REPAIR';
  }

  async listServices(query: ServicesCatalogQueryDto) {
    const typeDef = query.serviceType
      ? SERVICE_TYPE_CATALOG.find(t => t.code === query.serviceType)
      : undefined;

    const keywordFilter: Prisma.service_pricesWhereInput = typeDef && typeDef.code !== 'REPAIR'
      ? { OR: typeDef.keywords.map(k => ({ service_name: { contains: k, mode: 'insensitive' as const } })) }
      : {};

    const where: Prisma.service_pricesWhereInput = {
      approved_at: { not: null },
      service_profiles: {
        providers: {
          status: 'verified',
          ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
        },
      },
      ...(query.q ? { service_name: { contains: query.q.trim(), mode: 'insensitive' } } : {}),
      ...(query.categoryCode ? { categories: { code: { equals: query.categoryCode.trim(), mode: 'insensitive' } } } : {}),
      ...(query.maxPrice !== undefined ? { labor_min: { lte: BigInt(query.maxPrice) } } : {}),
      ...keywordFilter,
    };

    if (query.productId) {
      const [part] = await this.db.$queryRaw<{ category: string; device?: string; providerId: string }[]>`
        SELECT p.category_code AS category, lower(s.value) AS device, o.provider_id AS "providerId"
        FROM catalog p JOIN products o ON o.id=p.id LEFT JOIN product_specifications s ON s.product_id=p.id AND s.name='Thiết bị'
        WHERE p.id=${query.productId}::uuid`;
      if (!part) throw new NotFoundException('Không tìm thấy sản phẩm trong kho');
      // Only the shop that sells the part can fit it in one order, so other shops' prices would mislead.
      const rates = await serviceRates(this.db, {
        providerId: part.providerId, categories: [part.category], device: part.device, city: query.city,
      });
      where.id = { in: (rates[part.category] ?? []).map(r => r.servicePriceId) };
    }
    const [rows, total] = await Promise.all([
      this.db.service_prices.findMany({
        where,
        include: {
          categories: true,
          service_profiles: {
            include: {
              providers: { select: { id: true, name: true, city: true, address_line: true, is_demo: true } },
            },
          },
        },
        orderBy: [{ labor_min: 'asc' }, { service_name: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.service_prices.count({ where }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map(s => ({
        id: s.id,
        serviceType: this.inferType(s.service_name),
        serviceName: s.service_name,
        categoryCode: s.categories?.code ?? null,
        categoryName: s.categories?.name ?? 'Dịch vụ kỹ thuật tổng hợp',
        laborMin: asMoney(s.labor_min) ?? 0,
        laborMax: asMoney(s.labor_max) ?? 0,
        inspectionFee: asMoney(s.inspection_fee) ?? 0,
        sourceRef: s.source_ref,
        updatedAt: s.updated_at,
        provider: {
          id: s.service_profiles.providers.id,
          name: s.service_profiles.providers.name,
          city: s.service_profiles.providers.city,
          addressLine: s.service_profiles.providers.address_line,
          isDemo: s.service_profiles.providers.is_demo,
        },
      })),
    };
  }

  /** What the purchase+install bundle would charge, chosen the same way as the bundle itself. */
  async installOffer(productId: string, deviceModelId: string) {
    const [product, model, fit] = await Promise.all([
      this.db.products.findFirst({
        where: { id: productId, status: 'published' },
        include: { categories: true, seller_profiles: { include: { providers: { include: { service_profiles: {
          include: { technicians: { where: { active: true }, select: { id: true }, take: 1 } },
        } } } } } },
      }),
      this.db.device_models.findUnique({ where: { id: deviceModelId }, include: { device_types: true } }),
      this.db.product_compatibility.findUnique({
        where: { product_id_device_model_id: { product_id: productId, device_model_id: deviceModelId } },
      }),
    ]);
    if (!product || !model) throw new NotFoundException('Không tìm thấy linh kiện hoặc model thiết bị');
    const shop = product.seller_profiles.providers;
    const none = (reason: string) => ({ available: false as const, reason });
    if (fit?.status !== 'verified') return none('Linh kiện chưa được xác minh tương thích với máy này. Hãy gửi yêu cầu để thợ kiểm tra trước.');
    if (shop.status !== 'verified' || !shop.service_profiles?.technicians.length) {
      return none('Cửa hàng bán linh kiện này chưa nhận lắp đặt.');
    }
    const code = product.categories.code;
    const rate = (await serviceRates(this.db, {
      providerId: shop.id, categories: [code], device: model.device_types.code,
    }))[code]?.[0];
    if (!rate) return none('Cửa hàng chưa có giá lắp cho loại máy này. Hãy gửi yêu cầu để nhận báo giá.');
    return {
      available: true as const, providerId: shop.id, providerName: shop.name, city: shop.city, addressLine: shop.address_line,
      serviceName: rate.serviceName, laborFee: rate.min, inspectionFee: rate.fee,
    };
  }

  /** Book any supported service (maintenance, upgrade, OS/data recovery, pre-purchase inspection, PC build). */
  async bookService(customerId: string, dto: BookServiceDto) {
    const typeDef = SERVICE_TYPE_CATALOG.find(t => t.code === dto.serviceType);
    if (!typeDef) throw new BadRequestException('Loại dịch vụ không hợp lệ');

    let targetProviderIds = dto.providerIds;
    let serviceLabel = typeDef.name;
    let estimatedRange: { laborMin: number; laborMax: number; inspectionFee: number } | null = null;

    if (dto.servicePriceId) {
      const sp = await this.db.service_prices.findUnique({
        where: { id: dto.servicePriceId },
        include: { service_profiles: { include: { providers: true } } },
      });
      if (!sp?.approved_at || sp.service_profiles.providers.status !== 'verified') {
        throw new NotFoundException('Không tìm thấy gói dịch vụ từ đơn vị đã xác minh');
      }
      if (dto.deviceModelId) {
        const model = await this.db.device_models.findUnique({
          where: { id: dto.deviceModelId }, include: { device_types: true },
        });
        if (!model || !supportsDevice(sp.service_name, model.device_types.code)) {
          throw new BadRequestException('Gói dịch vụ không phù hợp với loại thiết bị đã chọn');
        }
      }
      targetProviderIds = [sp.provider_id];
      serviceLabel = `${typeDef.name}: ${sp.service_name}`;
      estimatedRange = {
        laborMin: asMoney(sp.labor_min) ?? 0,
        laborMax: asMoney(sp.labor_max) ?? 0,
        inspectionFee: asMoney(sp.inspection_fee) ?? 0,
      };
    }

    const symptoms = `[${dto.serviceType}] ${serviceLabel}${dto.notes?.trim() ? ` — ${dto.notes.trim()}` : ''}`;
    const created = await this.repair.createRequest(customerId, {
      deviceModelId: dto.deviceModelId,
      deviceDescription: dto.deviceDescription,
      symptoms: symptoms.slice(0, 2000),
      city: dto.city,
      providerIds: targetProviderIds,
    });

    return {
      ...created,
      serviceType: dto.serviceType,
      checklist: typeDef.recommendedChecklist,
      estimatedServicePrice: estimatedRange,
    };
  }

  /** Plan a Custom PC Build from real catalog SKUs + real assembly service prices (zero fake data). */
  async planPcBuild(dto: PcBuildPlanDto) {
    const productIds = [...new Set(dto.items.map(i => i.productId))];
    const rows = await this.db.$queryRaw<{
      id: string; sku: string; name: string; categoryCode: string; category: string;
      brand: string; seller: string; providerId: string; price: bigint | null; available: number; warrantyMonths: number;
    }[]>`
      SELECT c.id, c.sku, c.name, c.category_code AS "categoryCode", c.category,
             c.brand, c.seller, p.provider_id AS "providerId", c.price, c.available,
             c.warranty_months AS "warrantyMonths"
      FROM public.catalog c JOIN public.products p ON p.id = c.id
      WHERE c.id = ANY(${productIds}::uuid[])`;

    const byId = new Map(rows.map(r => [r.id, r]));
    if (byId.size !== productIds.length) {
      throw new NotFoundException('Một hoặc nhiều linh kiện trong cấu hình không tồn tại hoặc chưa mở bán');
    }

    let partsTotal = 0;
    let hasUnpricedPart = false;
    const warnings: string[] = [];
    const sellerIds = new Set<string>();
    const categoryCodes = new Set<string>();

    const resolvedItems = dto.items.map(item => {
      const p = byId.get(item.productId)!;
      sellerIds.add(p.providerId);
      categoryCodes.add(p.categoryCode);
      const unitPrice = asMoney(p.price);
      if (unitPrice === null) hasUnpricedPart = true;
      else partsTotal += unitPrice * item.quantity;
      if (item.quantity > p.available) {
        warnings.push(`Linh kiện "${p.name}" chỉ còn ${p.available} sản phẩm (yêu cầu ${item.quantity}).`);
      }
      return {
        productId: p.id, sku: p.sku, name: p.name, categoryCode: p.categoryCode,
        brand: p.brand, seller: p.seller, providerId: p.providerId,
        quantity: item.quantity, unitPrice,
        subtotal: unitPrice !== null ? unitPrice * item.quantity : null,
        available: p.available, warrantyMonths: p.warrantyMonths,
      };
    });

    if (sellerIds.size > 1) {
      warnings.push(`Cấu hình gồm linh kiện từ ${sellerIds.size} nhà bán khác nhau; hệ thống sẽ tách đơn theo từng nhà bán khi checkout.`);
    }
    if (!categoryCodes.has('PSU')) {
      warnings.push('Cấu hình chưa có Bộ nguồn (PSU) — hãy kiểm tra xem bạn đã có sẵn nguồn đủ công suất chưa.');
    }
    if (!categoryCodes.has('SSD') && !categoryCodes.has('HDD')) {
      warnings.push('Cấu hình chưa có ổ lưu trữ (SSD/HDD).');
    }

    const assemblyServices = await assemblyRates(this.db, dto.city, dto.assemblyProviderId);
    const assemblyMin = assemblyServices[0]?.totalMin ?? null;
    const assemblyMax = assemblyServices[0]?.totalMax ?? null;

    return {
      items: resolvedItems,
      sellerCount: sellerIds.size,
      partsTotal: hasUnpricedPart ? null : partsTotal,
      assemblyOptions: assemblyServices,
      estimatedGrandTotalMin: !hasUnpricedPart && assemblyMin !== null ? partsTotal + assemblyMin : null,
      estimatedGrandTotalMax: !hasUnpricedPart && assemblyMax !== null ? partsTotal + assemblyMax : null,
      warnings,
      checklist: SERVICE_TYPE_CATALOG.find(t => t.code === 'PC_BUILD')!.recommendedChecklist,
    };
  }

  // This route is public. Past the limit it still answers, without spending Gemini quota.
  private readonly rankings = new AttemptLimiter(20, 60_000);

  /** Build only from catalog stock. Choose complete combinations before considering upgrades. */
  async suggestPcBuild(dto: PcBuildSuggestDto) {
    const labels: Record<PcBuildPurpose, string> = {
      gaming: 'Chơi game', office: 'Văn phòng và học tập', coding: 'Lập trình', workstation: 'Đồ họa, render và AI',
    };
    const { purpose, budgetVnd } = dto;
    if (dto.modernOnly && dto.memoryType === 'DDR4') {
      throw new BadRequestException('Ryzen 9000 yêu cầu DDR5. Bỏ bộ lọc đời mới để chọn DDR4.');
    }
    const needs = buildNeeds(dto.task, purpose);
    const discrete = purpose === 'gaming' || purpose === 'workstation' || needs.vramGb > 0 || needs.gpuRank > 0 || needs.nvidia;
    const minRam = purpose === 'workstation' ? 32 : 16;
    const minWatts = purpose === 'workstation' ? 750 : discrete ? 650 : 550;
    const form = dto.psuFormFactor === 'SFX' ? 'SFX' : 'ATX';
    const categories = ['CPU', 'MAINBOARD', 'GPU', 'RAM', 'SSD', 'PSU', 'CASE', 'FAN'];
    if (dto.needStorageHdd) categories.push('HDD');
    if (dto.includePeripherals) categories.push('SCREEN', 'KEYBOARD');

    type Row = {
      id: string; sku: string; name: string; imageUrl: string | null; categoryCode: string;
      category: string; brand: string; seller: string; providerId: string; price: bigint;
      available: number; warrantyMonths: number; isDemo: boolean; specs: Record<string, string>;
    };
    // No global lowest-price limit: that drops entire categories from a large store.
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT c.id,c.sku,c.name,c.image_url AS "imageUrl",c.category_code AS "categoryCode",
        c.category,c.brand,c.seller,p.provider_id AS "providerId",c.price,c.available,
        c.warranty_months AS "warrantyMonths",c.is_demo AS "isDemo",
        coalesce((SELECT jsonb_object_agg(s.name,s.value) FROM product_specifications s
          WHERE s.product_id=c.id AND s.name IN ('socket','Memory Type','Form Factor','Capacity','Wattage','Efficiency',
            'VRAM','Minimum PSU','Length','size','Cooling Type','coreCount','power','Nguồn')), '{}'::jsonb) AS specs
      FROM catalog c JOIN products p ON c.id=p.id
      WHERE c.category_code=ANY(${categories}::text[]) AND c.price>0 AND c.available>0
        AND (c.category_code <> 'FAN' OR c.name ~* 'Peerless Assassin 120 SE|Liquid Freezer II (240|360)|A40PRO|Hyper 212|AK400|AK620')
        AND (c.category_code <> 'HDD' OR c.name ~* 'Barracuda Compute 2 TB')
      ORDER BY c.price,c.warranty_months DESC,c.sku,c.id`;
    const group = new Map<string, Row[]>();
    for (const row of rows) {
      if (!group.has(row.categoryCode)) group.set(row.categoryCode, []);
      group.get(row.categoryCode)!.push(row);
    }
    const parts = (category: string) => group.get(category) ?? [];
    const capacity = (p: Row) => {
      const m = (p.specs.Capacity || p.name).match(/(\d+)\s*(GB|TB)\b/i);
      return m ? Number(m[1]) * (m[2].toUpperCase() === 'TB' ? 1000 : 1) : 0;
    };
    const watts = (p: Row) => Number((p.specs.Wattage || p.name).match(/(\d{3,4})\s*W\b/i)?.[1] ?? 0);
    const desktopRam = parts('RAM').filter(p => !/so[- ]?dimm|laptop|notebook|registered|\bECC\b/i.test(
      [p.name, p.specs['Form Factor']].join(' ')) && capacity(p) >= minRam);
    const memory = (p: Row) => p.specs['Memory Type'] || p.name.match(/DDR[45]/i)?.[0]?.toUpperCase();
    const psus = parts('PSU').filter(p => (p.specs['Form Factor'] ?? p.name.match(/\b(ATX|SFX)\b/i)?.[0]) === form);
    const drives = parts('SSD').filter(p => /M\.2-2280/i.test(p.name) && /NVME/i.test(p.name)
      && /PCIe [45]\./i.test(p.name) && !/heatsink/i.test(p.name));
    const hdd = parts('HDD').find(p => /3\.5".*7200 RPM/i.test(p.name));
    const select = (cat: string, pattern: RegExp) => parts(cat).find(p => pattern.test(p.name));
    const cooler = select('FAN', /Peerless Assassin 120 SE 66/i) ?? select('FAN', /Peerless Assassin 120/i);
    const entryCooler = select('FAN', /A40PRO|Hyper 212|AK400/i) ?? cooler;
    const aio240 = select('FAN', /Liquid Freezer II 240\b/i) ?? cooler;
    const aio = select('FAN', /Liquid Freezer II 360 56/i) ?? aio240 ?? cooler;
    const tower = select('CASE', /Fractal Design Pop Air ATX/i);
    const entryTower = select('CASE', /Montech X3 Mesh|Nova Mesh SE|Eclipse P300/i) ?? tower;
    const midTower = select('CASE', /Fractal Design North|PC-O11 Dynamic|iCUE 5000X/i) ?? tower;
    const largeTower = select('CASE', /Fractal Design Meshify 2 XL ATX/i) ?? midTower ?? tower;
    const price = (p: Row) => asMoney(p.price)!;
    const item = (p: Row, reason: string) => {
      const { id, price: _, ...details } = p;
      return { ...details, productId: id, reason, quantity: 1, unitPrice: price(p) };
    };
    type Item = ReturnType<typeof item>;
    type Tier = 'BALANCED' | 'PERFORMANCE' | 'BUDGET_SAVER';
    function bundle(tier: Tier, items: Item[], missingCategories: string[], integrated = false, recommended = false) {
      const partsTotal = items.reduce((total, p) => total + p.unitPrice, 0);
      const complete = missingCategories.length === 0;
      return {
        tier, complete, integrated, recommended, missingCategories, partsTotal, items,
        label: !complete ? 'Gói nâng cấp' : tier === 'BALANCED' ? 'Cân bằng' :
          tier === 'PERFORMANCE' ? 'Hiệu năng cao' : 'Tiết kiệm',
        withinBudget: partsTotal <= budgetVnd, remainingBudget: budgetVnd - partsTotal,
        sellerCount: new Set(items.map(p => p.providerId)).size,
        addToCartPayload: { items: items.map(p => ({ productId: p.productId, quantity: 1, price: p.unitPrice })) },
      };
    }
    type Build = ReturnType<typeof bundle>;
    type Candidate = {
      build: Build; score: number; platformRank: number; gpuRank: number; ramGb: number; ssdGb: number;
    };
    const all: Candidate[] = [];
    // Explicit verified platform pairs across Intel LGA 1700, AMD AM4, and AMD AM5 (Ryzen 7000 & 9000).
    const platforms = [
      { cpu: /Core i3-12100\b/i, board: /B660M D2H DDR4/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 1, modern: false, iGpu: true },
      { cpu: /Core i5-12400\b(?!F)/i, board: /PRO B660M-A WIFI DDR4/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 2, modern: false, iGpu: true },
      { cpu: /Core i5-12400F\b/i, board: /PRO B660M-A WIFI DDR4/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 2, modern: false, iGpu: false },
      { cpu: /Ryzen 7 5800X\b(?!3D)/i, board: /B550-A PRO/i, socket: 'AM4', ddr: 'DDR4', rank: 2, modern: false, iGpu: false },
      { cpu: /Core i5-13500\b/i, board: /MAG B660 TOMAHAWK/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 3, modern: false, iGpu: true },
      { cpu: /Core i5-13600K\b/i, board: /PRIME Z690-P/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 4, modern: false, iGpu: true },
      { cpu: /Ryzen 7 5800X3D\b/i, board: /MPG X570 GAMING PLUS/i, socket: 'AM4', ddr: 'DDR4', rank: 4, modern: false, iGpu: false },
      { cpu: /Core i7-13700\b(?!K)/i, board: /PRIME Z690-P/i, socket: 'LGA 1700', ddr: 'DDR4', rank: 5, modern: false, iGpu: true },
      { cpu: /Ryzen 5 7600X\b/i, board: /PRIME B650M-A AX II/i, socket: 'AM5', ddr: 'DDR5', rank: 3, modern: false, iGpu: true },
      { cpu: /Ryzen 7 7700X\b/i, board: /B650 TOMAHAWK WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 5, modern: false, iGpu: true },
      { cpu: /Ryzen 7 7800X3D\b/i, board: /B650E PG RIPTIDE WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 6, modern: false, iGpu: true },
      { cpu: /Ryzen 9 7900X\b/i, board: /B650E PG RIPTIDE WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 6, modern: false, iGpu: true },
      { cpu: /Core i7-13700K\b/i, board: /ROG STRIX Z790-E/i, socket: 'LGA 1700', ddr: 'DDR5', rank: 6, modern: false, iGpu: true },
      { cpu: /Ryzen 9 7950X3D\b/i, board: /X870 TOMAHAWK WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 7, modern: false, iGpu: true },
      { cpu: /Ryzen 5 9600X\b/i, board: /PRIME B650M-A AX II/i, socket: 'AM5', ddr: 'DDR5', rank: 4, modern: true, iGpu: true },
      { cpu: /Ryzen 5 9600X\b/i, board: /B850 TOMAHAWK MAX WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 4, modern: true, iGpu: true },
      { cpu: /Ryzen 7 9700X\b/i, board: /B650 TOMAHAWK WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 5, modern: true, iGpu: true },
      { cpu: /Ryzen 7 9700X\b/i, board: /B850 TOMAHAWK MAX WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 5, modern: true, iGpu: true },
      { cpu: /Ryzen 7 9850X3D\b/i, board: /B850 TOMAHAWK MAX WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 7, modern: true, iGpu: true },
      { cpu: /Ryzen 7 9850X3D\b/i, board: /X870 TOMAHAWK WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 7, modern: true, iGpu: true },
      { cpu: /Ryzen 9 9950X3D2\b/i, board: /X870 TOMAHAWK WIFI/i, socket: 'AM5', ddr: 'DDR5', rank: 8, modern: true, iGpu: true },
    ];
    const cards = [
      { pattern: /RTX 3060 12GB/i, min: 550, rank: 1, modern: false },
      { pattern: /RTX 3060 Ti/i, min: 600, rank: 2, modern: false },
      { pattern: /RTX 3070\b(?! Ti)/i, min: 650, rank: 3, modern: false },
      { pattern: /ProArt OC GeForce RTX 4060 Ti 16 GB/i, min: 650, rank: 4, modern: false },
      { pattern: /RTX 4070\b(?! Ti)/i, min: 650, rank: 5, modern: false },
      { pattern: /RTX 5070 Founders Edition/i, min: 650, rank: 6, modern: true },
      { pattern: /EAGLE GeForce RTX 4070 Ti/i, min: 750, rank: 7, modern: false },
      { pattern: /RX 7900 XT/i, min: 750, rank: 8, modern: false },
      { pattern: /RTX 4080 16 GB/i, min: 850, rank: 9, modern: false },
      { pattern: /RTX 5080 Founders Edition/i, min: 850, rank: 10, modern: true },
      { pattern: /RTX 4090 24 GB/i, min: 1000, rank: 11, modern: false },
      { pattern: /RTX 5090 Founders Edition/i, min: 1000, rank: 12, modern: true },
    ];
    for (const platform of platforms) {
      if (dto.modernOnly && !platform.modern) continue;
      const cpu = select('CPU', platform.cpu);
      const board = select('MAINBOARD', platform.board);
      const { socket, ddr } = platform;
      if (dto.memoryType && dto.memoryType !== 'any' && dto.memoryType !== ddr) continue;
      if (!cpu || !board || cpu.specs.socket !== socket || board.specs.socket !== socket) continue;
      if (board.specs['Memory Type'] && board.specs['Memory Type'] !== ddr) continue;
      const integrated = !discrete && platform.iGpu;
      if (purpose === 'office' && platform.rank > 5) continue;
      if (purpose === 'gaming' && platform.rank === 8) continue;
      for (const card of integrated ? [null] : cards) {
        if (dto.modernOnly && card && !card.modern) continue;
        const gpu = card ? select('GPU', card.pattern) : null;
        if (card && !gpu) continue;
        const gpuRank = card?.rank ?? 0;
        if ((gpuRank >= 7 && platform.rank < 3) || (gpuRank >= 10 && platform.rank < 4) || (gpuRank === 12 && platform.rank < 7)) continue;
        if (purpose === 'workstation' && card && Number(gpu?.specs.VRAM) < 16) continue;
        const highEnd = platform.rank >= 7 || gpuRank >= 10;
        const midHigh = platform.rank >= 5 || gpuRank >= 6;
        const entryTier = platform.rank <= 2 && gpuRank <= 3;
        const cooling = highEnd ? aio : midHigh ? (platform.rank >= 6 ? aio240 : cooler) : entryTier ? entryCooler : cooler;
        const pcCase = highEnd ? largeTower : midHigh ? midTower : entryTier ? entryTower : tower;
        if (!cooling || !pcCase) continue;
        const required = Math.max(minWatts, card?.min ?? 0, card && highEnd && gpuRank >= 11 ? 1200 : 0);
        const psu = psus.find(p => watts(p) >= required && /Gold|Platinum|Titanium/i.test(p.name)
          && (form === 'SFX' || /VERTEX GX|RM\d+[ex]|FOCUS|Straight Power|Hydro|MEG Ai1300P/i.test(p.name)));
        if (!psu) continue;
        for (const gb of [16, 32, 64]) {
          if (gb < minRam || (gb > 32 && purpose === 'office')) continue;
          const ram = desktopRam.find(p => memory(p) === ddr && capacity(p) === gb && /\(2 x /i.test(p.name)
            && (ddr === 'DDR5' ? /DDR5-(5600|6000)/i : /DDR4-(3000|3200|3600)/i).test(p.name));
          if (!ram) continue;
          for (const size of [500, 1000, 2000]) {
            if ((purpose === 'workstation' && size < 1000) || (purpose === 'office' && size > 1000)) continue;
            const gen = platform.modern && size >= 1000 && (highEnd || midHigh) ? 5 : 4;
            const ssd = drives.find(p => capacity(p) === size && p.name.includes('PCIe ' + gen + '.'))
              ?? drives.find(p => capacity(p) === size && p.name.includes('PCIe 4.'));
            if (!ssd) continue;
            const isLiquid = /Liquid|AIO|Freezer/i.test(cooling.name);
            const chosen = [
              item(cpu, socket + (integrated ? ' · Đồ họa tích hợp, không cần card rời' : ' · ' + (cpu.specs.coreCount || 'đa') + ' nhân')),
              item(board, socket + ' · ' + ddr + ' · Kiểm tra BIOS trước khi lắp'),
              ...(gpu ? [item(gpu, gpu.specs.VRAM + ' GB VRAM · Khuyến nghị nguồn từ ' + required + ' W')] : []),
              item(ram, gb + ' GB ' + ddr + ' · Bộ 2 thanh chạy Dual-Channel'),
              item(ssd, (size >= 1000 ? size / 1000 + ' TB' : size + ' GB') + ' · M.2 NVMe PCIe ' + (ssd.name.includes('PCIe 5.') ? '5.0' : '4.0')),
              item(psu, watts(psu) + ' W · ' + form + (form === 'SFX' ? ' · Cần khung chuyển sang ATX' : ' · Chuẩn 80+ Gold/Platinum')),
              item(cooling, isLiquid ? 'Tản nước AIO · Tối ưu cho CPU tải nặng' : 'Tản khí tháp cho socket ' + socket),
              item(pcCase, highEnd ? 'Full tower rộng rãi · Hỗ trợ rad 360 mm & GPU dài' : 'Mid tower mặt lưới thoáng khí'),
            ];
            const missing: string[] = [];
            if (dto.needStorageHdd) {
              if (hdd) chosen.push(item(hdd, 'Ổ dữ liệu SATA 3,5 inch'));
              else missing.push('HDD');
            }
            if (dto.includePeripherals) {
              for (const code of ['SCREEN', 'KEYBOARD']) {
                const external = parts(code).find(p => /desktop|monitor|màn hình rời|bàn phím usb/i.test(p.name));
                if (external) chosen.push(item(external, 'Phụ kiện máy bàn'));
                else missing.push(code);
              }
            }
            const build = bundle('BALANCED', chosen, missing, integrated);
            const underSpecPenalty = budgetVnd >= 30_000_000 && (gb < 32 || size < 1000) ? 18 : 0;
            const score = platform.rank * (purpose === 'gaming' ? 9 : 15)
              + gpuRank * (purpose === 'gaming' ? 18 : 16)
              + (platform.modern ? 4 : 0)
              + (gb >= 32 ? 12 : 0) + (gb >= 64 ? (purpose === 'gaming' ? 1 : 7) : 0)
              + (size >= 1000 ? 9 : 0) + (size >= 2000 ? 4 : 0)
              - underSpecPenalty
              - (dto.preferSingleSeller === false ? 0 : 2 * (build.sellerCount - 1));
            all.push({ build, score, platformRank: platform.rank, gpuRank, ramGb: gb, ssdGb: size });
          }
        }
      }
    }
    all.sort((a, b) => a.build.partsTotal - b.build.partsTotal || b.score - a.score);
    const meetsNeeds = (x: Candidate) => {
      const gpu = x.build.items.find(i => i.categoryCode === 'GPU');
      return x.ramGb >= needs.ramGb && x.ssdGb >= needs.ssdGb && x.gpuRank >= needs.gpuRank
        && Number(gpu?.specs.VRAM ?? 0) >= needs.vramGb && (!needs.nvidia || /\b(?:geforce|rtx|nvidia|quadro)\b/i.test(gpu?.name ?? ''));
    };
    const inBudget = all.filter(x => x.build.withinBudget);
    const suitable = inBudget.filter(meetsNeeds);
    // A build that misses the stated need is still shown, but never described as meeting it.
    const affordable = suitable.length ? suitable : inBudget;
    const needsMet = !needs.labels.length || suitable.length > 0;
    const needsBudget = needsMet ? null : all.find(meetsNeeds)?.build.partsTotal ?? null;
    const diffCount = (a: Build, b: Build) => {
      const ids = new Set(b.items.map(i => i.productId));
      return a.items.filter(i => !ids.has(i.productId)).length;
    };
    const coreDiff = (a: Build, b: Build) => {
      const byA = Object.fromEntries(a.items.map(i => [i.categoryCode, i.productId]));
      const byB = Object.fromEntries(b.items.map(i => [i.categoryCode, i.productId]));
      return (byA.CPU !== byB.CPU ? 2 : 0) + (byA.GPU !== byB.GPU ? 3 : 0)
        + (byA.MAINBOARD !== byB.MAINBOARD ? 1.5 : 0) + (byA.CASE !== byB.CASE ? 1 : 0)
        + (byA.FAN !== byB.FAN ? 1 : 0) + (byA.PSU !== byB.PSU ? 1 : 0);
    };
    const pickPerf = [...affordable].sort((a, b) => b.score - a.score || b.build.partsTotal - a.build.partsTotal)[0];
    const pickBal = pickPerf ? affordable
      .filter(x => x.build.partsTotal < pickPerf.build.partsTotal
        && x.gpuRank <= pickPerf.gpuRank
        && x.ramGb <= Math.max(pickPerf.ramGb, 32)
        && x.build.partsTotal <= Math.round(pickPerf.build.partsTotal * 0.92))
      .sort((a, b) => {
        const target = pickPerf.build.partsTotal * 0.80;
        const valA = a.score + diffCount(a.build, pickPerf.build) * 4 + coreDiff(a.build, pickPerf.build) * 3
          - Math.abs(a.build.partsTotal - target) / 1_200_000;
        const valB = b.score + diffCount(b.build, pickPerf.build) * 4 + coreDiff(b.build, pickPerf.build) * 3
          - Math.abs(b.build.partsTotal - target) / 1_200_000;
        return valB - valA;
      })[0] : undefined;
    const upperForBudget = pickBal ?? pickPerf;
    const saverPool = upperForBudget ? affordable
      .filter(x => x.build.partsTotal < upperForBudget.build.partsTotal
        && x.gpuRank <= upperForBudget.gpuRank
        && x.build.partsTotal <= Math.round(upperForBudget.build.partsTotal * 0.90)) : [];
    const saverLean = saverPool.filter(x => (purpose === 'workstation' ? true : x.ramGb <= 32 && x.ssdGb <= 1000));
    const pickSaver = upperForBudget ? (saverLean.length ? saverLean : saverPool)
      .sort((a, b) => {
        const target = (pickPerf?.build.partsTotal ?? budgetVnd) * 0.60;
        const valA = diffCount(a.build, upperForBudget.build) * 5 + coreDiff(a.build, upperForBudget.build) * 4
          + a.score * 0.4 - Math.abs(a.build.partsTotal - target) / 900_000;
        const valB = diffCount(b.build, upperForBudget.build) * 5 + coreDiff(b.build, upperForBudget.build) * 4
          + b.score * 0.4 - Math.abs(b.build.partsTotal - target) / 900_000;
        return valB - valA;
      })[0] ?? affordable.find(x => x.build.partsTotal < upperForBudget.build.partsTotal) : undefined;

    const builds: Build[] = [];
    const add = (tier: Tier, cand?: Candidate) => {
      if (!cand) return;
      const sig = cand.build.items.map(p => p.productId).sort().join('|');
      if (builds.some(prev => prev.items.map(p => p.productId).sort().join('|') === sig)) return;
      builds.push(bundle(tier, cand.build.items, cand.build.missingCategories, cand.build.integrated, false));
    };
    // Always keep consistent visual & price hierarchy: PERFORMANCE > BALANCED > BUDGET_SAVER
    add('PERFORMANCE', pickPerf);
    add('BALANCED', pickBal);
    add('BUDGET_SAVER', pickSaver);
    if (!builds.length) {
      // An upgrade kit is explicitly partial and does not claim to be a bootable machine.
      const chosen: Item[] = [];
      for (const candidate of [
        desktopRam.find(p => (dto.memoryType && dto.memoryType !== 'any' ? memory(p) === dto.memoryType : memory(p) === 'DDR5')),
        psus.find(p => watts(p) >= minWatts && /Gold|Platinum|Titanium/i.test(p.name)),
        drives.find(p => capacity(p) >= 500),
        cooler,
        dto.needStorageHdd ? hdd : undefined,
      ]) {
        if (candidate && chosen.reduce((n, p) => n + p.unitPrice, 0) + price(candidate) <= budgetVnd) {
          chosen.push(item(candidate, 'Kiểm tra thông số máy hiện tại trước khi nâng cấp'));
        }
      }
      const missing = categories.filter(code => !chosen.some(i => i.categoryCode === code));
      if (chosen.length) builds.push(bundle('BUDGET_SAVER', chosen, missing, false, true));
    }

    let mode: 'gemini' | 'catalog' = 'catalog';
    let priorities: string[] = [];
    let recommendedIndex = builds.length > 1 && purpose === 'office' ? builds.length - 1
      : builds.length >= 2 && purpose === 'coding' ? 1 : 0;
    const aiUrl = process.env.AI_SERVICE_URL;
    const token = process.env.AI_INTERNAL_TOKEN;
    if (aiUrl && token && builds[0]?.complete && !this.rankings.blocked('all')) {
      this.rankings.add('all');
      try {
        const response = await fetch(aiUrl + '/internal/pc-build', {
          method: 'POST', signal: AbortSignal.timeout(17500),
          headers: { 'Content-Type': 'application/json', 'X-Service-Token': token },
          body: JSON.stringify({ purpose, budget: budgetVnd, task: dto.task?.trim() ?? '',
            options: builds.map(b => [b.label, b.partsTotal + ' VND', ...b.items.map(i => i.name)].join(' | ')) }),
        });
        if (response.ok) {
          const ranking = await response.json() as { mode: string; index: number; priorities: string[] };
          const reasons: Record<string, string> = {
            cpu: 'hiệu năng CPU', gpu: 'xử lý đồ họa và VRAM', memory: 'dung lượng RAM',
            storage: 'tốc độ và dung lượng SSD', saving: 'tiết kiệm chi phí', platform: 'khả năng nâng cấp nền tảng',
          };
          if (ranking.mode === 'gemini' && Number.isInteger(ranking.index) && builds[ranking.index]
            && Array.isArray(ranking.priorities)) {
            priorities = ranking.priorities.map(key => reasons[key]).filter(v => typeof v === 'string');
            recommendedIndex = ranking.index;
            mode = 'gemini';
          }
        }
      } catch { /* The validated options remain usable during an AI outage. */ }
    }
    if (builds[recommendedIndex]) {
      builds[recommendedIndex].recommended = true;
    } else if (builds[0]) {
      recommendedIndex = 0;
      builds[0].recommended = true;
    }
    const minimumBudget = all[0]?.build.partsTotal ?? null;
    const needsText = !needs.labels.length ? '' : needsMet ? ` Đáp ứng: ${needs.labels.join(', ')}.`
      : ` Chưa đáp ứng được: ${needs.labels.join(', ')}.` + (needsBudget
        ? ` Cần khoảng ${needsBudget.toLocaleString('vi-VN')} đ trở lên.` : ' Kho chưa có linh kiện phù hợp.');
    const summary = (!affordable.length
      ? minimumBudget ? 'Cấu hình rẻ nhất tìm được vượt ngân sách. Linh kiện lẻ chỉ dùng để tham khảo khi nâng cấp.'
        : 'Chưa có bộ linh kiện đủ thông số cho lựa chọn này. Hãy thử đổi chuẩn RAM hoặc nguồn.'
      : !builds[0].complete ? 'Còn thiếu phụ kiện đã yêu cầu. Xem các nhóm chưa có hàng bên dưới.'
      : priorities.length ? `Gemini khuyên dùng gói ${builds[recommendedIndex].label} — ưu tiên ${priorities.join(', ')}.`
      : `Đã sắp xếp ${builds.length} gói (${builds.map(b => b.label).join(', ')}) theo ngân sách, nền tảng CPU, GPU và tồn kho thực tế.`) + needsText;

    const assemblyServices = await assemblyRates(this.db, dto.city);

    return {
      purpose: dto.purpose,
      purposeLabel: labels[purpose],
      mode,
      minimumBudget,
      needs: { labels: needs.labels, met: needsMet, requiredBudget: needsBudget },
      budgetVnd: dto.budgetVnd,
      recommendedIndex,
      summary,
      builds,
      assemblyServices,
      scopeNote: 'Giá linh kiện chưa gồm công lắp ráp. Cần đối chiếu BIOS, bộ gá tản nhiệt, kích thước, đầu cấp điện và danh sách RAM được bo mạch hỗ trợ trước khi mua.',
      checklist: SERVICE_TYPE_CATALOG.find(t => t.code === 'PC_BUILD')!.recommendedChecklist,
    };
  }

  /** Transfer a suggested or planned PC build into the logged-in customer's cart at live DB prices. */
  async addBuildToCart(customerId: string, dto: PcBuildAddToCartDto) {
    return this.cart.addMany(customerId, dto.items);
  }

  /** Technician submits a structured inspection report (e.g. Pre-Purchase Inspection or Maintenance report). */
  async submitStructuredInspectionReport(userId: string, repairOrderId: string, dto: StructuredInspectionReportDto) {
    return withActor(this.db, userId, async tx => {
      const order = await tx.repair_orders.findUnique({
        where: { id: repairOrderId },
        include: { appointments: true },
      });
      if (!order) throw new NotFoundException('Không tìm thấy đơn dịch vụ');
      const isTech = order.appointments.technician_user_id === userId;
      const member = await tx.provider_members.findFirst({
        where: { provider_id: order.provider_id, user_id: userId, active: true, member_role: { in: ['owner', 'manager'] } },
      });
      if (!isTech && !member) {
        throw new ForbiddenException('Chỉ kỹ thuật viên được phân công hoặc quản lý đơn vị được lập biên bản kiểm tra');
      }
      if (!['scheduled', 'inspecting', 'repairing', 'testing'].includes(order.status)) {
        throw new ConflictException(`Không thể lập biên bản kiểm tra ở trạng thái ${order.status}`);
      }

      const reportPayload = {
        reportType: dto.reportType,
        overallVerdict: dto.overallVerdict,
        summary: dto.summary.trim(),
        checks: dto.checks,
        submittedAt: new Date().toISOString(),
        submittedBy: userId,
      };
      const nextStatus = dto.reportType === 'PRE_PURCHASE_INSPECTION' ? 'awaiting_acceptance' : 'awaiting_approval';
      if (order.status === 'scheduled') {
        await tx.appointments.update({ where: { id: order.appointment_id }, data: { status: 'in_progress' } });
      }
      await tx.repair_orders.update({
        where: { id: repairOrderId },
        data: {
          inspection_result: JSON.stringify(reportPayload),
          ...(nextStatus === 'awaiting_acceptance' ? { test_result: dto.summary.trim() } : {}),
          status: nextStatus,
        },
      });
      await this.notifications.notify(
        order.customer_id,
        'inspection_report_ready',
        `Biên bản kiểm tra (${dto.reportType}) đã sẵn sàng — Kết luận: ${dto.overallVerdict}.`,
        repairOrderId,
        tx,
      );
      return { repairOrderId, status: nextStatus, report: reportPayload };
    }).catch(e => mapDbError(e, 'Không thể lưu biên bản kiểm tra'));
  }

  /** Preventive Maintenance Advisor based strictly on customer's real history in DB. */
  async maintenanceAdvisor(userId: string, city?: string) {
    const [completedRepairs, recentAnalyses] = await Promise.all([
      this.db.repair_orders.findMany({
        where: { customer_id: userId, status: 'completed' },
        include: { repair_requests: { select: { device_description: true, device_model_id: true } } },
        orderBy: { created_at: 'desc' },
        take: 10,
      }),
      this.db.ai_analyses.findMany({
        where: { user_id: userId },
        include: { device_models: { include: { brands: true } } },
        orderBy: { created_at: 'desc' },
        take: 5,
      }),
    ]);

    const reminders: { device: string; reason: string; suggestedServiceType: ServiceTypeCode }[] = [];
    const sixMonthsAgo = Date.now() - 180 * 24 * 60 * 60 * 1000;

    for (const ro of completedRepairs) {
      if (ro.created_at.getTime() < sixMonthsAgo) {
        reminders.push({
          device: ro.repair_requests.device_description,
          reason: 'Đã hơn 6 tháng kể từ lần dịch vụ gần nhất; nên vệ sinh tản nhiệt và kiểm tra pin/ổ cứng định kỳ.',
          suggestedServiceType: 'MAINTENANCE',
        });
      }
    }
    for (const a of recentAnalyses) {
      const recs = await this.db.ai_recommendations.findMany({
        where: { analysis_id: a.id },
        include: { faults: true },
      });
      const thermalOrBattery = recs.find(r =>
        r.faults?.code === 'THERMAL_OVERHEATING' || r.faults?.code === 'BATTERY_FAILURE',
      );
      if (thermalOrBattery) {
        const devName = a.device_models ? `${a.device_models.brands.name} ${a.device_models.model}` : 'Thiết bị từ phiên tư vấn AI';
        reminders.push({
          device: devName,
          reason: `Phiên tư vấn AI gần đây ghi nhận dấu hiệu ${thermalOrBattery.faults?.name}; nên đặt lịch bảo dưỡng/kiểm tra sớm.`,
          suggestedServiceType: 'MAINTENANCE',
        });
      }
    }

    const availableMaintenance = await this.listServices({
      serviceType: 'MAINTENANCE',
      city,
      page: 1,
      pageSize: 5,
    });

    return {
      reminders,
      availableMaintenanceServices: availableMaintenance.items,
    };
  }
}
