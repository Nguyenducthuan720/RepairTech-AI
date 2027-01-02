import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import {
  BookServiceDto, InstallOfferQueryDto, PcBuildAddToCartDto, PcBuildPlanDto, PcBuildSuggestDto, PcBuildSwapDto,
  ServicesCatalogQueryDto, StructuredInspectionReportDto,
} from './services.dto';
import { ServicesCatalogService } from './services.service';

@ApiTags('Services')
@Controller()
export class ServicesController {
  constructor(private readonly services: ServicesCatalogService) {}

  @Get('services/types')
  types() {
    return this.services.listServiceTypes();
  }

  @Get('services')
  list(@Query() query: ServicesCatalogQueryDto) {
    return this.services.listServices(query);
  }

  @Get('services/install-offer')
  installOffer(@Query() query: InstallOfferQueryDto) {
    return this.services.installOffer(query.productId, query.deviceModelId);
  }

  @Post('services/book')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  book(@CurrentUser() user: AuthUser, @Body() dto: BookServiceDto) {
    return this.services.bookService(user.id, dto);
  }

  @Post('services/pc-build/suggest') @HttpCode(200)
  suggestPcBuild(@Body() dto: PcBuildSuggestDto) {
    return this.services.suggestPcBuild(dto);
  }

  @Post('services/pc-build/swap') @HttpCode(200)
  swapPcPart(@Body() dto: PcBuildSwapDto) {
    return this.services.swapPcPart(dto);
  }

  @Post('services/pc-build/plan') @HttpCode(200)
  planPcBuild(@Body() dto: PcBuildPlanDto) {
    return this.services.planPcBuild(dto);
  }

  @Post('services/pc-build/add-to-cart') @HttpCode(200)
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  addBuildToCart(@CurrentUser() user: AuthUser, @Body() dto: PcBuildAddToCartDto) {
    return this.services.addBuildToCart(user.id, dto);
  }

  @Get('services/maintenance-advisor')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  maintenanceAdvisor(@CurrentUser() user: AuthUser, @Query('city') city?: string) {
    return this.services.maintenanceAdvisor(user.id, city);
  }

  @Post('repair-orders/:id/inspection-report') @HttpCode(200)
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('service_provider', 'technician')
  inspectionReport(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StructuredInspectionReportDto,
  ) {
    return this.services.submitStructuredInspectionReport(user.id, id, dto);
  }
}
