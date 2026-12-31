import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import {
  CreateDisputeDto, CreateReviewDto, CreateWarrantyRequestDto, IssuedWarrantiesQuery, LookupDto,
  ResolveDisputeDto, ResolveWarrantyDto, UpdateReviewDto, WarrantySerialDto,
} from './after-sales.dto';
import { AfterSalesService } from './after-sales.service';

@ApiTags('After-Sales')
@Controller()
export class AfterSalesController {
  constructor(private readonly service: AfterSalesService) {}

  @Get('warranties') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  warranties(@CurrentUser() user: AuthUser) {
    return this.service.listWarranties(user.id);
  }

  @Post('lookup') @HttpCode(200)
  lookup(@Body() dto: LookupDto) {
    if (dto.phone && dto.code) return this.service.lookup(dto.code, dto.phone);
    return dto.phone ? this.service.warrantiesByPhone(dto.phone) : this.service.warrantiesBySerial(dto.serial!);
  }

  @Patch('providers/:id/warranties/:warrantyId') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller', 'service_provider')
  setSerial(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('warrantyId', ParseUUIDPipe) warrantyId: string, @Body() dto: WarrantySerialDto) {
    return this.service.setSerial(user.id, id, warrantyId, dto.serialNumber);
  }

  @Get('providers/:id/warranties') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller', 'service_provider')
  issuedWarranties(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: IssuedWarrantiesQuery) {
    return this.service.issuedWarranties(user.id, id, query);
  }

  @Get('admin/warranties') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('admin')
  allWarranties(@Query() query: IssuedWarrantiesQuery) {
    return this.service.allWarranties(query);
  }

  @Patch('admin/warranties/:id') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('admin')
  setSerialAsAdmin(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WarrantySerialDto) {
    return this.service.setSerialAsAdmin(user.id, id, dto.serialNumber);
  }

  @Post('warranty-requests') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  createWarrantyRequest(@CurrentUser() user: AuthUser, @Body() dto: CreateWarrantyRequestDto) {
    return this.service.createWarrantyRequest(user.id, dto.warrantyId, dto.description);
  }

  @Get('warranty-requests') @ApiBearerAuth() @UseGuards(AuthGuard)
  listWarrantyRequests(@CurrentUser() user: AuthUser) {
    return this.service.listWarrantyRequests(user.id, user.roles);
  }

  @Patch('warranty-requests/:id') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller', 'service_provider', 'admin')
  resolveWarrantyRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveWarrantyDto,
  ) {
    return this.service.resolveWarrantyRequest(user.id, id, dto);
  }

  @Post('reviews') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  createReview(@CurrentUser() user: AuthUser, @Body() dto: CreateReviewDto) {
    return this.service.createReview(user.id, dto);
  }

  @Patch('reviews/:kind/:id') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  updateReview(
    @CurrentUser() user: AuthUser,
    @Param('kind') kind: 'product' | 'service',
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReviewDto,
  ) {
    return this.service.updateReview(user.id, kind, id, dto.rating, dto.comment);
  }

  @Get('products/:id/reviews')
  productReviews(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.productReviews(id);
  }

  @Get('providers/:id/reviews')
  providerReviews(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.providerReviews(id);
  }

  @Post('disputes') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  createDispute(@CurrentUser() user: AuthUser, @Body() dto: CreateDisputeDto) {
    return this.service.createDispute(user.id, dto);
  }

  @Get('disputes') @ApiBearerAuth() @UseGuards(AuthGuard)
  listDisputes(@CurrentUser() user: AuthUser) {
    return this.service.listDisputes(user.id, user.roles);
  }

  @Patch('disputes/:id') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('admin')
  resolveDispute(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.service.resolveDispute(user.id, id, dto.status, dto.resolution);
  }
}
