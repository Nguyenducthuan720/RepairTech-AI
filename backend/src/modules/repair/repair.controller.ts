import {
  Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import {
  ApproveOfficialDto, BundlePurchaseInstallDto, CompleteRepairDto, CreateAppointmentDto,
  CreateChangeRequestDto, CreateQuotationDto, CreateRepairRequestDto, DecideChangeRequestDto,
  CounterDecisionDto, FindIntakeDto, InspectRepairOrderDto, IntakeDto, ReceiveDeviceDto, RespondRecipientDto, SubmitTestResultDto,
} from './repair.dto';
import { RepairService } from './repair.service';
import { IntakeService } from './intake.service';

@ApiTags('Repair')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class RepairController {
  constructor(private readonly repair: RepairService, private readonly intake: IntakeService) {}

  @Post('providers/:id/intakes') @Roles('service_provider')
  receiveAtCounter(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IntakeDto) {
    return this.intake.receive(user.id, id, dto);
  }

  @Post('providers/:id/intakes/:requestId/receive') @HttpCode(200) @Roles('service_provider')
  receiveTicket(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string, @Body() dto: ReceiveDeviceDto) {
    return this.intake.receiveTicket(user.id, id, requestId, dto);
  }

  // POST keeps the phone number out of addresses and server logs.
  @Post('providers/:id/intakes/find') @HttpCode(200) @Roles('service_provider')
  findAtCounter(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FindIntakeDto) {
    return this.intake.find(user.id, id, dto.query);
  }

  @Post('providers/:id/visits/:orderId/receive') @HttpCode(200) @Roles('service_provider')
  receiveBooked(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('orderId', ParseUUIDPipe) orderId: string, @Body() dto: ReceiveDeviceDto) {
    return this.intake.receiveBooked(user.id, id, orderId, dto);
  }

  @Post('appointments/:id/missed') @HttpCode(200) @Roles('service_provider')
  reportMissed(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.reportMissed(user.id, id);
  }

  @Get('repair-orders/:id/receipt')
  receipt(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.receipt(user.id, id);
  }

  @Post('providers/:id/intakes/:requestId/close') @HttpCode(200) @Roles('service_provider')
  closeTicket(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.intake.closeTicket(user.id, id, requestId);
  }

  @Post('repair-orders/:id/counter-decision') @HttpCode(200) @Roles('service_provider')
  counterDecision(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CounterDecisionDto) {
    return this.intake.decide(user.id, id, dto);
  }

  @Get('technician/dashboard') @Roles('technician')
  technicianDashboard(@CurrentUser() user: AuthUser) {
    return this.repair.technicianDashboard(user.id);
  }

  @Post('repair-requests') @Roles('customer')
  createRequest(@CurrentUser() user: AuthUser, @Body() dto: CreateRepairRequestDto) {
    return this.repair.createRequest(user.id, dto);
  }

  @Get('repair-requests')
  listRequests(@CurrentUser() user: AuthUser) {
    return this.repair.listRequests(user.id, user.roles);
  }

  @Get('repair-requests/:id')
  detailRequest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.detailRequest(user.id, id);
  }

  @Post('repair-requests/:id/cancel') @HttpCode(200) @Roles('customer')
  cancelRequest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.cancelRequest(user.id, id);
  }

  @Post('repair-requests/:id/recipients/respond') @HttpCode(200) @Roles('service_provider')
  respondRecipient(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RespondRecipientDto,
  ) {
    return this.repair.respondRecipient(user.id, id, dto);
  }

  @Post('repair-requests/:id/quotations') @Roles('service_provider')
  createQuotation(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateQuotationDto,
  ) {
    return this.repair.createQuotation(user.id, id, dto);
  }

  @Get('repair-requests/:id/quotations')
  listQuotations(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.listQuotations(user.id, id);
  }

  @Post('quotations/:id/accept') @HttpCode(200) @Roles('customer')
  acceptQuotation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.acceptQuotation(user.id, id);
  }

  @Post('quotations/:id/reject') @HttpCode(200) @Roles('customer')
  rejectQuotation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.rejectQuotation(user.id, id);
  }

  @Post('appointments') @Roles('customer')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  bookAppointment(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateAppointmentDto,
  ) {
    return this.repair.bookAppointment(user.id, key, dto);
  }

  @Post('appointments/:id/cancel') @HttpCode(200)
  cancelAppointment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.cancelAppointment(user.id, id);
  }

  @Get('repair-orders')
  listRepairOrders(@CurrentUser() user: AuthUser) {
    return this.repair.listRepairOrders(user.id);
  }

  @Get('repair-orders/:id')
  detailRepairOrder(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.detailRepairOrder(user.id, id);
  }

  @Get('repair-orders/:id/timeline')
  repairOrderTimeline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.repairOrderTimeline(user.id, id);
  }

  @Post('repair-orders/:id/start-inspection') @HttpCode(200) @Roles('service_provider', 'technician')
  startInspection(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReceiveDeviceDto) {
    return this.repair.startInspection(user.id, id, dto);
  }

  @Post('repair-orders/:id/inspect') @HttpCode(200) @Roles('service_provider', 'technician')
  inspect(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InspectRepairOrderDto,
  ) {
    return this.repair.submitInspection(user.id, id, dto);
  }

  @Post('repair-orders/:id/approve-official') @HttpCode(200) @Roles('customer')
  approveOfficial(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveOfficialDto,
  ) {
    return this.repair.approveOfficial(user.id, id, dto);
  }

  @Post('repair-orders/:id/change-requests') @Roles('service_provider', 'technician')
  createChangeRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateChangeRequestDto,
  ) {
    return this.repair.createChangeRequest(user.id, id, dto);
  }

  @Post('change-requests/:id/approve') @HttpCode(200) @Roles('customer')
  decideChangeRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideChangeRequestDto,
  ) {
    return this.repair.decideChangeRequest(user.id, id, dto);
  }

  @Post('repair-orders/:id/testing') @HttpCode(200) @Roles('service_provider', 'technician')
  startTesting(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.startTesting(user.id, id);
  }

  @Post('repair-orders/:id/ready-for-acceptance') @HttpCode(200) @Roles('service_provider', 'technician')
  submitTestResult(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitTestResultDto,
  ) {
    return this.repair.submitTestResult(user.id, id, dto);
  }

  @Post('repair-orders/:id/complete') @HttpCode(200) @Roles('customer')
  complete(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteRepairDto,
  ) {
    return this.repair.completeByCustomer(user.id, id, dto);
  }

  @Post('bundles/purchase-and-install') @Roles('customer')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  bundle(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string,
    @Body() dto: BundlePurchaseInstallDto,
  ) {
    return this.repair.bundlePurchaseAndInstall(user.id, key, dto);
  }
}
