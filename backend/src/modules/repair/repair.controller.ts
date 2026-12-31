import {
  Body, Controller, Get, Header, Headers, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFiles, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import {
  ApproveOfficialDto, BundlePurchaseInstallDto, CompleteRepairDto, CreateAppointmentDto,
  CreateChangeRequestDto, DecideChangeRequestDto,
  CounterDecisionDto, FindIntakeDto, InspectRepairOrderDto, IntakeDto, PriceCallDto, ReceiveDeviceDto, SubmitTestResultDto,
  AssignCourierDto, CollectDeviceDto, CollectTimeDto, CollectWindowsQueryDto, DeliverDeviceDto, ReturnModeDto,
} from './repair.dto';
import { Photo, pictureType, TripsService } from './trips.service';
import { RepairService } from './repair.service';
import { IntakeService } from './intake.service';

/** Free windows are shown before signing in, like the free hours of a shop. */
@ApiTags('Repair')
@Controller()
export class CollectWindowsController {
  constructor(private readonly trips: TripsService) {}

  @Get('providers/:id/collect-windows')
  windows(@Param('id', ParseUUIDPipe) id: string, @Query() query: CollectWindowsQueryDto) {
    return this.trips.windows(id, query.date);
  }
}

@ApiTags('Repair')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class RepairController {
  constructor(private readonly repair: RepairService, private readonly intake: IntakeService, private readonly trips: TripsService) {}

  @Get('providers/:id/couriers') @Roles('service_provider')
  couriers(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.trips.couriers(user.id, id);
  }

  @Post('repair-orders/:id/courier') @HttpCode(200) @Roles('service_provider')
  assignCourier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignCourierDto) {
    return this.trips.assign(user.id, id, dto.userId);
  }

  @Post('repair-orders/:id/collect-time') @HttpCode(200)
  collectTime(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CollectTimeDto) {
    return this.trips.changeWindow(user.id, id, new Date(dto.collectFrom));
  }

  @Post('repair-orders/:id/collect') @HttpCode(200) @Roles('service_provider') @ApiConsumes('multipart/form-data')
  @UseInterceptors(FilesInterceptor('photos', 4, { limits: { fileSize: 2 * 1024 * 1024 } }))
  collect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CollectDeviceDto, @UploadedFiles() photos?: Photo[]) {
    return this.trips.collect(user.id, id, dto, photos);
  }

  @Post('repair-orders/:id/trip-missed') @HttpCode(200) @Roles('service_provider')
  tripMissed(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.trips.notMet(user.id, id);
  }

  @Post('repair-orders/:id/return-mode') @HttpCode(200)
  returnMode(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnModeDto) {
    return this.trips.returnMode(user.id, id, dto.home);
  }

  @Post('repair-orders/:id/deliver') @HttpCode(200) @Roles('service_provider')
  deliver(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeliverDeviceDto) {
    return this.trips.deliver(user.id, id, dto);
  }

  @Get('repair-orders/:id/photos/:index') @Header('Cache-Control', 'private, no-store')
  async photo(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('index', ParseIntPipe) index: number) {
    const file = await this.trips.photo(user.id, id, index);
    return new StreamableFile(file, { type: pictureType(file) });
  }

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

  @Get('repair-requests/:id/quotations')
  listQuotations(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.listQuotations(user.id, id);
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

  @Post('repair-orders/:id/price-call') @HttpCode(200) @Roles('service_provider', 'technician')
  priceCall(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PriceCallDto) {
    return this.repair.priceCall(user.id, id, dto);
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

  @Post('repair-orders/:id/hand-over') @HttpCode(200) @Roles('service_provider')
  handOver(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.repair.handOver(user.id, id);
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
