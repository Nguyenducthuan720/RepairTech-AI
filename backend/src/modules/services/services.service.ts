import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildNeeds } from './build-request';
import { createBuilder, matchesWords, readCpu, readGpu, spread, swapOptions, threeBuilds, type Part, type PcBuild } from './pc-builder';
import { AttemptLimiter } from '../auth/attempt-limiter';
import { recommendationsOf } from '../../middleware/lines';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, mapDbError, withActor } from '../../middleware/transaction.helper';
import { NotificationsService } from '../notifications/notifications.service';
import { RepairService } from '../repair/repair.service';
import { ASSEMBLY_TERMS, assemblyRates, serviceRates, supportsDevice } from './service-pricing';
import { CartService } from '../commerce/cart.service';
import {
  BookServiceDto, PcBuildAddToCartDto, PcBuildPlanDto, PcBuildPurpose, PcBuildSuggestDto, PcBuildSwapDto,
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

const PC_EXTRAS: Record<string, { fits: RegExp; reason: string }> = {
  HDD: { fits: /2 TB.*3\.5".*7200 RPM/i, reason: 'Ổ dữ liệu SATA 3,5 inch' },
  SCREEN: { fits: /desktop|monitor|màn hình rời/i, reason: 'Phụ kiện máy bàn' },
  KEYBOARD: { fits: /desktop|bàn phím usb/i, reason: 'Phụ kiện máy bàn' },
};
const gpuUse = (speed: number) => speed >= 230 ? 'hợp chơi game 4K' : speed >= 130 ? 'hợp chơi game 1440p' : speed >= 90 ? 'hợp chơi game 1080p' : 'game nhẹ, 1080p mức thấp';
/** One line on why a part is in the machine. */
function partReason(p: Part, integrated: boolean): string {
  const { name, specs } = p;
  switch (p.categoryCode) {
    case 'CPU': return `${specs.socket}, ${readCpu(name, specs)!.cores} nhân${integrated ? ', có đồ họa tích hợp nên không cần card rời' : ''}`;
    case 'MAINBOARD': return `${specs.socket}, ${/\bD4\b/.test(name) ? 'DDR4' : name.match(/DDR[45]/i)?.[0] ?? specs['Memory Type']}. Kiểm tra BIOS trước khi lắp`;
    case 'GPU': { const gpu = readGpu(name, specs)!; return `${gpu.vram} GB VRAM, ${gpuUse(gpu.speed)}`; }
    case 'RAM': return `${name.match(/\d+ GB/i)![0]} ${name.match(/DDR[45]/i)![0]}, bộ 2 thanh chạy kênh đôi`;
    case 'SSD': return `${name.match(/\d+(?:\.\d+)? [GT]B/i)![0]}, M.2 NVMe PCIe ${name.match(/PCIe (\d)/i)![1]}.0`;
    case 'PSU': return `${name.match(/\d{3,4}\s*W\b/i)?.[0] ?? specs.Wattage}, 80+ ${name.match(/Bronze|Silver|Gold|Platinum|Titanium/i)![0]}${/\bSFX\b/i.test(name + specs['Form Factor']) ? '. Cần khung chuyển sang ATX' : ''}`;
    case 'FAN': return /Liquid/i.test(name) ? 'Tản nước 360 mm cho CPU tải nặng' : 'Tản khí, lắp vừa socket của CPU';
    default: return /Full Tower|XL/i.test(name) ? 'Vỏ lớn, đủ chỗ cho tản nước 360 mm' : 'Vừa cỡ mainboard';
  }
}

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
      providers: {
        status: 'verified',
        ...(query.city ? { city: { contains: query.city.trim(), mode: 'insensitive' } } : {}),
      },
      ...(query.q ? { service_name: { contains: query.q.trim(), mode: 'insensitive' } } : {}),
      ...(query.categoryCode ? { categories: { code: { equals: query.categoryCode.trim(), mode: 'insensitive' } } } : {}),
      ...(query.maxPrice !== undefined ? { labor_min: { lte: BigInt(query.maxPrice) } } : {}),
      ...keywordFilter,
    };

    if (query.productId) {
      const [part] = await this.db.$queryRaw<{ category: string; device?: string; providerId: string }[]>`
        SELECT p.category_code AS category, lower(p.specifications->>'Thiết bị') AS device, o.provider_id AS "providerId"
        FROM catalog p JOIN products o ON o.id=p.id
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
          providers: { select: { id: true, name: true, city: true, address_line: true, is_demo: true } },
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
          id: s.providers.id,
          name: s.providers.name,
          city: s.providers.city,
          addressLine: s.providers.address_line,
          isDemo: s.providers.is_demo,
        },
      })),
    };
  }

  /** What the purchase+install bundle would charge, chosen the same way as the bundle itself. */
  async installOffer(productId: string, deviceModelId: string) {
    const [product, model, fit] = await Promise.all([
      this.db.products.findFirst({
        where: { id: productId, status: 'published' },
        include: { categories: true, providers: { include: {
          provider_members: { where: { technician_active: true }, select: { user_id: true }, take: 1 },
        } } },
      }),
      this.db.device_models.findUnique({ where: { id: deviceModelId } }),
      this.db.product_compatibility.findUnique({
        where: { product_id_device_model_id: { product_id: productId, device_model_id: deviceModelId } },
      }),
    ]);
    if (!product || !model) throw new NotFoundException('Không tìm thấy linh kiện hoặc model thiết bị');
    const shop = product.providers;
    const none = (reason: string) => ({ available: false as const, reason });
    if (fit?.status !== 'verified') return none('Linh kiện chưa được xác minh tương thích với máy này. Hãy gửi yêu cầu để thợ kiểm tra trước.');
    if (shop.status !== 'verified' || !shop.is_service || !shop.provider_members.length) {
      return none('Cửa hàng bán linh kiện này chưa nhận lắp đặt.');
    }
    const code = product.categories.code;
    const rate = (await serviceRates(this.db, {
      providerId: shop.id, categories: [code], device: model.device_type,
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

    let providerId = dto.providerId;
    let serviceLabel = typeDef.name;
    let estimatedRange: { laborMin: number; laborMax: number; inspectionFee: number } | null = null;

    if (dto.servicePriceId) {
      const sp = await this.db.service_prices.findUnique({
        where: { id: dto.servicePriceId },
        include: { providers: true },
      });
      if (!sp?.approved_at || sp.providers.status !== 'verified') {
        throw new NotFoundException('Không tìm thấy gói dịch vụ từ đơn vị đã xác minh');
      }
      if (dto.deviceModelId) {
        const model = await this.db.device_models.findUnique({ where: { id: dto.deviceModelId } });
        if (!model || !supportsDevice(sp.service_name, model.device_type)) {
          throw new BadRequestException('Gói dịch vụ không phù hợp với loại thiết bị đã chọn');
        }
      }
      providerId = sp.provider_id;
      serviceLabel = `${typeDef.name}: ${sp.service_name}`;
      estimatedRange = {
        laborMin: asMoney(sp.labor_min) ?? 0,
        laborMax: asMoney(sp.labor_max) ?? 0,
        inspectionFee: asMoney(sp.inspection_fee) ?? 0,
      };
    }

    if (!providerId) throw new BadRequestException('Hãy chọn cửa hàng');

    const notes = dto.notes?.trim();
    // A repair is described by the customer's own words; the other services also need their name.
    const symptoms = `[${dto.serviceType}] ${notes && dto.serviceType === 'REPAIR' && !dto.servicePriceId ? notes : serviceLabel + (notes ? ` — ${notes}` : '')}`;
    const created = await this.repair.bookRepair(customerId, {
      deviceModelId: dto.deviceModelId,
      deviceDescription: dto.deviceDescription,
      symptoms: symptoms.slice(0, 2000),
      providerId,
      contactPhone: dto.contactPhone,
      customerGroup: dto.customerGroup, serialNumber: dto.serialNumber, visitAt: dto.visitAt, pickup: dto.pickup,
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

  private pcStock(categories: string[], ids: string[] = []) {
    type Row = {
      id: string; sku: string; name: string; imageUrl: string | null; categoryCode: string;
      category: string; brand: string; seller: string; providerId: string; price: bigint;
      available: number; warrantyMonths: number; isDemo: boolean; specs: Record<string, string>;
    };
    // No global lowest-price limit: that drops entire categories from a large store.
    return this.db.$queryRaw<Row[]>`
      SELECT c.id,c.sku,c.name,c.image_url AS "imageUrl",c.category_code AS "categoryCode",
        c.category,c.brand,c.seller,p.provider_id AS "providerId",c.price,c.available,
        c.warranty_months AS "warrantyMonths",c.is_demo AS "isDemo",
        coalesce((SELECT jsonb_object_agg(s.key,s.value) FROM jsonb_each_text(c.specifications) s
          WHERE s.key IN ('socket','Memory Type','Form Factor','Capacity','Wattage','Efficiency',
            'VRAM','Minimum PSU','Length','size','Cooling Type','coreCount','power','Nguồn')), '{}'::jsonb) AS specs
      FROM catalog c JOIN products p ON c.id=p.id
      WHERE (c.category_code=ANY(${categories}::text[]) OR c.id=ANY(${ids}::uuid[])) AND c.price>0 AND c.available>0
      ORDER BY c.price,c.warranty_months DESC,c.sku,c.id`;
  }

  /** Parts that can replace one part of a suggested PC while the others stay (BR-113). */
  async swapPcPart(dto: PcBuildSwapDto) {
    const rows = await this.pcStock([dto.categoryCode], dto.productIds);
    const parts = rows.map(r => ({ ...r, price: asMoney(r.price)! }));
    const current = dto.productIds.flatMap(id => parts.find(p => p.id === id) ?? []);
    if (current.length !== dto.productIds.length) throw new ConflictException('Một món trong bộ vừa hết hàng hoặc đổi giá. Hãy bấm Gợi ý cấu hình lại.');
    const old = current.find(p => p.categoryCode === dto.categoryCode);
    if (!old) throw new BadRequestException('Bộ máy không có món này');
    const extra = PC_EXTRAS[dto.categoryCode];
    const fitting = extra
      ? parts.filter(p => p.categoryCode === dto.categoryCode && p.id !== old.id && extra.fits.test(p.name)).map(part => ({ part, psuWatts: null }))
      : swapOptions(parts, current, dto.categoryCode);
    const found = fitting.filter(({ part }) => {
      const { name, sku, brand } = part as (typeof parts)[number];
      return matchesWords(`${name} ${sku} ${brand}`, dto.q);
    });
    return {
      total: found.length,
      options: spread(found, 20).map(({ part, psuWatts }) => {
        const { price, ...details } = part as (typeof parts)[number];
        return { ...details, productId: part.id, quantity: 1, unitPrice: price, reason: extra?.reason ?? partReason(part, !current.some(p => p.categoryCode === 'GPU')), psuWatts };
      }),
    };
  }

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
    const categories = ['CPU', 'MAINBOARD', 'GPU', 'RAM', 'SSD', 'PSU', 'CASE', 'FAN'];
    if (dto.needStorageHdd) categories.push('HDD');
    if (dto.includePeripherals) categories.push('SCREEN', 'KEYBOARD');

    const rows = await this.pcStock(categories);
    const stock = new Map(rows.map(r => [r.id, r]));
    const parts = rows.map(r => ({ ...r, price: asMoney(r.price)! }));
    const item = (p: Part, reason: string) => {
      const { id, price: _, ...details } = stock.get(p.id)!;
      return { ...details, productId: id, reason, quantity: 1, unitPrice: p.price };
    };
    // Extras take their share of the budget before the PC itself is chosen.
    const extras: ReturnType<typeof item>[] = [];
    const missingCategories: string[] = [];
    for (const [code, { fits, reason }] of Object.entries(PC_EXTRAS)) {
      if (!categories.includes(code)) continue;
      const extra = parts.find(p => p.categoryCode === code && fits.test(p.name));
      if (extra) extras.push(item(extra, reason)); else missingCategories.push(code);
    }
    const extrasTotal = extras.reduce((total, p) => total + p.unitPrice, 0);
    const builderFor = (wanted: typeof needs) => createBuilder(parts, {
      purpose, needs: wanted, memoryType: dto.memoryType, modernOnly: dto.modernOnly, psuForm: dto.psuFormFactor === 'SFX' ? 'SFX' : 'ATX',
    });
    const wanted = builderFor(needs);
    const plain = needs.labels.length ? builderFor(buildNeeds()) : wanted;
    let chosen = threeBuilds(wanted, budgetVnd - extrasTotal);
    // A build that misses the stated need is still shown, but never described as meeting it.
    const needsMet = !!chosen.fastest;
    if (!needsMet && plain !== wanted) chosen = threeBuilds(plain, budgetVnd - extrasTotal);
    const lowest = (from: typeof wanted) => { const pc = from.cheapest(); return pc && pc.total + extrasTotal; };
    const minimumBudget = lowest(plain);
    const needsBudget = needsMet || plain === wanted ? null : lowest(wanted);

    const bundle = (tier: 'PERFORMANCE' | 'BALANCED' | 'BUDGET_SAVER', label: string, pc: PcBuild) => {
      const { gpu } = pc;
      const items = [
        ...[pc.cpu, pc.board, gpu, pc.ram, pc.ssd, pc.psu, pc.cooler, pc.pcCase].flatMap(p => p ? [item(p, partReason(p, !gpu))] : []),
        ...extras,
      ];
      const partsTotal = pc.total + extrasTotal;
      return {
        tier, label, complete: !missingCategories.length, integrated: !gpu, psuWatts: pc.psuWatts, recommended: false, missingCategories, partsTotal, items,
        withinBudget: true, remainingBudget: budgetVnd - partsTotal,
        sellerCount: new Set(items.map(p => p.providerId)).size,
        addToCartPayload: { items: items.map(p => ({ productId: p.productId, quantity: 1, price: p.unitPrice })) },
      };
    };
    // Dearest first, so the three columns always read from fast to cheap.
    const builds = [
      ...(chosen.fastest ? [bundle('PERFORMANCE', 'Hiệu năng cao', chosen.fastest)] : []),
      ...(chosen.balanced ? [bundle('BALANCED', 'Cân bằng', chosen.balanced)] : []),
      ...(chosen.saver ? [bundle('BUDGET_SAVER', 'Tiết kiệm', chosen.saver)] : []),
    ];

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
    const needsText = !needs.labels.length || !builds.length && !needsBudget ? '' : needsMet ? ` Đáp ứng: ${needs.labels.join(', ')}.`
      : ` Chưa đáp ứng được: ${needs.labels.join(', ')}.` + (needsBudget
        ? ` Cần khoảng ${needsBudget.toLocaleString('vi-VN')} đ trở lên.` : ' Kho chưa có linh kiện phù hợp.');
    const summary = (!builds.length
      ? minimumBudget ? 'Ngân sách này chưa đủ cho một bộ máy chạy được.'
        : 'Chưa có bộ linh kiện đủ thông số cho lựa chọn này. Hãy thử đổi chuẩn RAM hoặc nguồn.'
      : !builds[0].complete ? 'Còn thiếu phụ kiện đã yêu cầu. Xem các nhóm chưa có hàng bên dưới.'
      : priorities.length ? `Gemini khuyên dùng gói ${builds[recommendedIndex].label} — ưu tiên ${priorities.join(', ')}.`
      : `Ghép từ ${rows.length.toLocaleString('vi-VN')} linh kiện còn hàng và chấm điểm theo nhu cầu ${labels[purpose].toLowerCase()}.`) + needsText;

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
      const order = await tx.repair_orders.findUnique({ where: { id: repairOrderId } });
      if (!order) throw new NotFoundException('Không tìm thấy đơn dịch vụ');
      const isTech = order.technician_user_id === userId;
      const member = await tx.provider_members.findFirst({
        where: { provider_id: order.provider_id, user_id: userId, active: true, member_role: { in: ['owner', 'manager'] } },
      });
      if (!isTech && !member) {
        throw new ForbiddenException('Chỉ kỹ thuật viên được phân công hoặc quản lý đơn vị được lập biên bản kiểm tra');
      }
      if (!['scheduled', 'inspecting', 'repairing', 'testing'].includes(order.status)) {
        throw new ConflictException(`Không thể lập biên bản kiểm tra ở trạng thái ${order.status}`);
      }

      if (order.status === 'scheduled' && order.collect_from) throw new ConflictException('Máy chưa được lấy về cửa hàng');

      const reportPayload = {
        reportType: dto.reportType,
        overallVerdict: dto.overallVerdict,
        summary: dto.summary.trim(),
        checks: dto.checks,
        submittedAt: new Date().toISOString(),
        submittedBy: userId,
      };
      const nextStatus = dto.reportType === 'PRE_PURCHASE_INSPECTION' ? 'awaiting_acceptance' : 'awaiting_approval';
      await tx.repair_orders.update({
        where: { id: repairOrderId },
        data: {
          inspection_result: JSON.stringify(reportPayload),
          ...(order.status === 'scheduled' ? { visit_status: 'in_progress' } : {}),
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
        include: { device_models: true },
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
      const thermalOrBattery = await this.db.faults.findFirst({ where: {
        id: { in: recommendationsOf(a).flatMap(r => r.fault_id ?? []) }, code: { in: ['THERMAL_OVERHEATING', 'BATTERY_FAILURE'] },
      } });
      if (thermalOrBattery) {
        const devName = a.device_models ? `${a.device_models.brand} ${a.device_models.model}` : 'Thiết bị từ phiên tư vấn AI';
        reminders.push({
          device: devName,
          reason: `Phiên tư vấn AI gần đây ghi nhận dấu hiệu ${thermalOrBattery.name}; nên đặt lịch bảo dưỡng/kiểm tra sớm.`,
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
