import {
  Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import { ConfirmCashDto, CreateRefundDto, InitiatePaymentDto, ResolveRefundDto } from './payments.dto';
import { PaymentsService } from './payments.service';
import { VnpaySandboxService } from './vnpay.service';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly vnpay: VnpaySandboxService,
  ) {}

  @Post() @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('customer')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  initiate(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: InitiatePaymentDto,
    @Req() req: Request,
  ) {
    return this.payments.initiate(user.id, key, dto, req.ip || '127.0.0.1');
  }

  @Get('vnpay/ipn')
  vnpayIpn(@Query() query: Record<string, string>) {
    return this.payments.handleVnpayIpn(query);
  }

  @Get('vnpay/return')
  vnpayReturn(@Query() query: Record<string, string>) {
    try {
      const verified = this.vnpay.verifyIpn(query as any);
      return {
        isVerified: verified.isVerified,
        isSuccess: verified.isSuccess,
        paymentId: verified.vnp_TxnRef,
        amount: verified.vnp_Amount,
      };
    } catch {
      return { isVerified: false, isSuccess: false };
    }
  }

  @Get(':id') @ApiBearerAuth() @UseGuards(AuthGuard)
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.detail(user.id, user.roles, id);
  }

  @Post(':id/confirm-cash') @HttpCode(200) @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller', 'service_provider', 'admin')
  confirmCash(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmCashDto,
  ) {
    return this.payments.confirmCash(user.id, id, dto.reference, user.roles.includes('admin'));
  }

  @Post(':id/refunds') @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('admin', 'seller', 'service_provider')
  createRefund(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRefundDto,
  ) {
    return this.payments.createRefund(user.id, user.roles, id, dto.amount, dto.reason, dto.reference);
  }

  @Post('refunds/:refundId/resolve') @HttpCode(200) @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('admin')
  resolveRefund(
    @CurrentUser() user: AuthUser,
    @Param('refundId', ParseUUIDPipe) refundId: string,
    @Body() dto: ResolveRefundDto,
  ) {
    return this.payments.resolveRefund(user.id, refundId, dto.status);
  }
}
