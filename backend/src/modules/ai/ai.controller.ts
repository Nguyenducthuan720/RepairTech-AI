import {
  Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import { AuthService } from '../auth/auth.service';
import {
  AiConfirmBundleDto, AiConfirmOrderDto, AiFeedbackDto, AiPreviewBundleDto,
  AiPreviewOrderDto, CreateConversationDto, HelpDto, PreviewDto, SendMessageDto, ToCartDto, ToRepairRequestDto,
  UpgradeAdvisorDto,
} from './ai.dto';
import { AiInsightsService } from './ai-insights.service';
import { AiService } from './ai.service';
import { AiWorkflowService } from './ai-workflow.service';
import { PcBuildSuggestDto } from '../services/services.dto';
import { ServicesCatalogService } from '../services/services.service';

@ApiTags('AI')
@ApiBearerAuth()
@Controller('ai')
export class AiController {
  constructor(
    private readonly auth: AuthService,
    private readonly ai: AiService,
    private readonly workflow: AiWorkflowService,
    private readonly insights: AiInsightsService,
    private readonly services: ServicesCatalogService,
  ) {}

  @Post('preview') @HttpCode(200)
  async preview(@Headers('authorization') header: string | undefined, @Body() dto: PreviewDto) {
    await this.auth.profile(header);
    return this.ai.preview(dto.deviceModel, dto.symptoms);
  }

  @Post('help') @HttpCode(200)
  help(@Body() dto: HelpDto) {
    return this.ai.help(dto.content);
  }

  @Post('conversations') @UseGuards(AuthGuard) @Roles('customer')
  createConversation(@CurrentUser() user: AuthUser, @Body() dto: CreateConversationDto) {
    return this.ai.createConversation(user.id, dto.deviceModelId, dto.deviceDescription);
  }

  @Get('conversations') @UseGuards(AuthGuard) @Roles('customer')
  listConversations(@CurrentUser() user: AuthUser) {
    return this.ai.listConversations(user.id);
  }

  @Get('conversations/:id') @UseGuards(AuthGuard) @Roles('customer')
  getConversation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.getConversation(user.id, id);
  }

  @Post('conversations/:id/messages') @UseGuards(AuthGuard) @Roles('customer')
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.ai.sendMessage(user.id, id, dto.content, dto.deviceModelId, dto.city);
  }

  @Get('analyses/:id') @UseGuards(AuthGuard) @Roles('customer')
  getAnalysis(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.getAnalysis(user.id, id);
  }

  @Post('analyses/:id/feedback') @HttpCode(200) @UseGuards(AuthGuard) @Roles('customer')
  submitFeedback(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiFeedbackDto,
  ) {
    return this.insights.submitFeedback(user.id, id, dto.helpful, dto.comment);
  }

  @Post('analyses/:id/to-cart') @HttpCode(200) @UseGuards(AuthGuard) @Roles('customer')
  toCart(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ToCartDto,
  ) {
    return this.ai.addRecommendationToCart(user.id, id, dto.recommendationId);
  }

  @Post('analyses/:id/to-repair-request') @UseGuards(AuthGuard) @Roles('customer')
  toRepairRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ToRepairRequestDto,
  ) {
    return this.ai.toRepairRequest(user.id, id, dto.city, dto.providerIds);
  }

  // --- Human-in-the-Loop AI Mini-Workflows (Order, Payment & Bundle) ---

  @Post('workflows/preview-order') @HttpCode(200) @UseGuards(AuthGuard) @Roles('customer')
  previewOrder(@CurrentUser() user: AuthUser, @Body() dto: AiPreviewOrderDto) {
    return this.workflow.previewOrder(user.id, dto);
  }

  @Post('workflows/confirm-order') @UseGuards(AuthGuard) @Roles('customer')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  confirmOrder(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string,
    @Body() dto: AiConfirmOrderDto,
    @Req() req: Request,
  ) {
    return this.workflow.confirmOrder(user.id, key, dto, req.ip || '127.0.0.1');
  }

  @Post('workflows/preview-bundle') @HttpCode(200) @UseGuards(AuthGuard) @Roles('customer')
  previewBundle(@Body() dto: AiPreviewBundleDto) {
    return this.workflow.previewBundle(dto);
  }

  @Post('workflows/confirm-bundle') @UseGuards(AuthGuard) @Roles('customer')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  confirmBundle(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key: string,
    @Body() dto: AiConfirmBundleDto,
    @Req() req: Request,
  ) {
    return this.workflow.confirmBundle(user.id, key, dto, req.ip || '127.0.0.1');
  }

  // --- Beyond-Chatbot AI Intelligence ---

  @Get('recommendations/alternatives/:productId')
  alternatives(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query('deviceModelId', new ParseUUIDPipe({ optional: true })) deviceModelId?: string,
  ) {
    return this.insights.alternatives(productId, deviceModelId);
  }

  @Get('suggestions/smart') @UseGuards(AuthGuard) @Roles('customer')
  smartSuggestions(
    @CurrentUser() user: AuthUser,
    @Query('deviceModelId', new ParseUUIDPipe({ optional: true })) deviceModelId?: string,
    @Query('city') city?: string,
  ) {
    return this.insights.smartSuggestions(user.id, deviceModelId, city);
  }

  @Post('upgrade-advisor') @HttpCode(200)
  upgradeAdvisor(@Body() dto: UpgradeAdvisorDto) {
    return this.insights.upgradeAdvisor(dto);
  }

  @Post('pc-build-suggest') @HttpCode(200)
  pcBuildSuggest(@Body() dto: PcBuildSuggestDto) {
    return this.services.suggestPcBuild(dto);
  }

  @Post('repair-requests/:id/compare-quotations') @HttpCode(200) @UseGuards(AuthGuard) @Roles('customer')
  compareQuotations(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.insights.compareQuotations(user.id, id);
  }

  @Get('admin/metrics') @UseGuards(AuthGuard) @Roles('admin')
  adminMetrics() {
    return this.insights.adminMetrics();
  }
}
