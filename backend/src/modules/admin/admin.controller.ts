import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import {
  AssignShopDto, AuditQueryDto, CreateBrandDto, CreateDeviceModelDto, CreateFaultCategoryDto,
  CreateFaultDto, CreateFaultPartMappingDto, CreateKnowledgeDocumentDto,
  SetAdminDto, TrendsQueryDto, UpdateUserStatusDto, UpsertCompatibilityDto, UserQueryDto,
} from './admin.dto';
import { AdminService } from './admin.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Roles('admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  stats() { return this.admin.stats(); }

  @Get('trends')
  trends(@Query() query: TrendsQueryDto) { return this.admin.trends(query.days); }

  @Get('refunds')
  refunds() { return this.admin.listRefunds(); }

  @Get('providers')
  providers(@Query('status') status?: string) { return this.admin.listProviders(status); }

  @Post('providers/:id/verify') @HttpCode(200)
  verifyProvider(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateProvider(admin.id, id, 'verified');
  }

  @Post('providers/:id/reject') @HttpCode(200)
  rejectProvider(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateProvider(admin.id, id, 'rejected');
  }

  @Post('providers/:id/suspend') @HttpCode(200)
  suspendProvider(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateProvider(admin.id, id, 'suspended');
  }

  @Get('users')
  users(@Query() query: UserQueryDto) { return this.admin.listUsers(query); }

  @Put('users/:id/admin')
  setAdmin(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetAdminDto) {
    return this.admin.setAdmin(admin.id, id, dto.enabled);
  }

  @Post('users/:id/shops') @HttpCode(200)
  assignShop(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignShopDto) {
    return this.admin.assignShop(admin.id, id, dto);
  }

  @Delete('users/:id/shops/:providerId')
  removeFromShop(
    @CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('providerId', ParseUUIDPipe) providerId: string,
  ) {
    return this.admin.removeFromShop(admin.id, id, providerId);
  }

  @Patch('users/:id/status')
  updateUserStatus(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.admin.updateUserStatus(admin.id, id, dto);
  }

  @Get('products/pending')
  pendingProducts(@Query('page') page = '1', @Query('q') q = '') {
    return this.admin.listPendingProducts(Number(page), q);
  }

  @Post('products/:id/approve') @HttpCode(200)
  approveProduct(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateProduct(admin.id, id, 'published');
  }

  @Post('products/:id/reject') @HttpCode(200)
  rejectProduct(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateProduct(admin.id, id, 'rejected');
  }

  @Post('brands')
  createBrand(@CurrentUser() admin: AuthUser, @Body() dto: CreateBrandDto) {
    return this.admin.createBrand(admin.id, dto);
  }

  @Post('device-models')
  createDeviceModel(@CurrentUser() admin: AuthUser, @Body() dto: CreateDeviceModelDto) {
    return this.admin.createDeviceModel(admin.id, dto);
  }

  @Post('compatibility')
  upsertCompatibility(@CurrentUser() admin: AuthUser, @Body() dto: UpsertCompatibilityDto) {
    return this.admin.upsertCompatibility(admin.id, dto);
  }

  @Get('faults')
  listFaults() { return this.admin.listFaults(); }

  @Get('fault-categories')
  listFaultCategories() { return this.admin.listFaultCategories(); }

  @Get('compatibility')
  listCompatibility(
    @Query('page') page = '1',
    @Query('q') q = '',
    @Query('status') status?: string,
  ) {
    return this.admin.listCompatibility(Number(page), q, status);
  }

  @Get('orders')
  listOrders(@Query('status') status?: string, @Query('limit') limit = '50') {
    return this.admin.listOrders(status, Number(limit));
  }

  @Get('repair-orders')
  listRepairOrders(@Query('status') status?: string, @Query('limit') limit = '50') {
    return this.admin.listRepairOrders(status, Number(limit));
  }

  @Get('service-prices')
  listServicePrices(@Query('providerId') providerId?: string) {
    return this.admin.listServicePrices(providerId);
  }

  @Post('fault-categories')
  createFaultCategory(@CurrentUser() admin: AuthUser, @Body() dto: CreateFaultCategoryDto) {
    return this.admin.createFaultCategory(admin.id, dto);
  }

  @Post('faults')
  createFault(@CurrentUser() admin: AuthUser, @Body() dto: CreateFaultDto) {
    return this.admin.createFault(admin.id, dto);
  }

  @Post('fault-part-mappings')
  createFaultPartMapping(@CurrentUser() admin: AuthUser, @Body() dto: CreateFaultPartMappingDto) {
    return this.admin.createFaultPartMapping(admin.id, dto);
  }

  @Delete('fault-part-mappings/:faultId/:categoryId')
  removeFaultPartMapping(
    @CurrentUser() admin: AuthUser,
    @Param('faultId', ParseUUIDPipe) faultId: string, @Param('categoryId', ParseUUIDPipe) categoryId: string,
  ) {
    return this.admin.removeFaultPartMapping(admin.id, faultId, categoryId);
  }

  @Get('knowledge-documents')
  knowledgeDocuments(@Query('status') status?: string, @Query('page') page = '1') {
    return this.admin.listKnowledgeDocuments(status, Number(page));
  }

  @Get('knowledge-documents/:id')
  knowledgeDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.knowledgeDetail(id);
  }

  @Post('knowledge-documents')
  createKnowledgeDocument(@CurrentUser() admin: AuthUser, @Body() dto: CreateKnowledgeDocumentDto) {
    return this.admin.createKnowledgeDocument(admin.id, dto);
  }

  @Post('knowledge-documents/:id/approve') @HttpCode(200)
  approveKnowledgeDocument(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateKnowledgeDocument(admin.id, id, 'approved');
  }

  @Post('knowledge-documents/:id/archive') @HttpCode(200)
  archiveKnowledgeDocument(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.moderateKnowledgeDocument(admin.id, id, 'archived');
  }

  @Get('audit-logs')
  auditLogs(@Query() query: AuditQueryDto) { return this.admin.auditLogs(query); }
}
