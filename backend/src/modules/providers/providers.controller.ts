import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser } from '../../middleware/auth.guard';
import {
  AddMemberDto, AddTechnicianDto, CreateServicePriceDto, ProviderQueryDto,
  RegisterProviderDto, SlotsQueryDto, UpdateProviderDto, UpdateServicePriceDto,
} from './providers.dto';
import { ProvidersService } from './providers.service';

@ApiTags('Providers')
@Controller('providers')
export class ProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @Get()
  list(@Query() query: ProviderQueryDto) { return this.providers.listPublic(query); }

  @Get('mine') @ApiBearerAuth() @UseGuards(AuthGuard)
  mine(@CurrentUser() user: AuthUser) { return this.providers.mine(user.id); }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) { return this.providers.detail(id); }

  @Get(':id/dashboard') @ApiBearerAuth() @UseGuards(AuthGuard)
  dashboard(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.providers.dashboard(user.id, id);
  }

  @Get(':id/slots')
  slots(@Param('id', ParseUUIDPipe) id: string, @Query() query: SlotsQueryDto) {
    return this.providers.slots(id, query);
  }

  @Post() @ApiBearerAuth() @UseGuards(AuthGuard)
  register(@CurrentUser() user: AuthUser, @Body() dto: RegisterProviderDto) {
    return this.providers.register(user.id, dto);
  }

  @Patch(':id') @ApiBearerAuth() @UseGuards(AuthGuard)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProviderDto) {
    return this.providers.update(user.id, id, dto);
  }

  @Post(':id/members') @ApiBearerAuth() @UseGuards(AuthGuard)
  addMember(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddMemberDto) {
    return this.providers.addMember(user.id, id, dto);
  }

  @Get(':id/members') @ApiBearerAuth() @UseGuards(AuthGuard)
  members(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.providers.listMembers(user.id, id);
  }

  @Delete(':id/members/:userId') @ApiBearerAuth() @UseGuards(AuthGuard)
  removeMember(
    @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) member: string,
  ) {
    return this.providers.removeMember(user.id, id, member);
  }

  @Post(':id/technicians') @ApiBearerAuth() @UseGuards(AuthGuard)
  addTechnician(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddTechnicianDto) {
    return this.providers.addTechnician(user.id, id, dto);
  }

  @Post(':id/service-prices') @ApiBearerAuth() @UseGuards(AuthGuard)
  addServicePrice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateServicePriceDto) {
    return this.providers.createServicePrice(user.id, id, dto);
  }

  @Patch(':id/service-prices/:priceId') @ApiBearerAuth() @UseGuards(AuthGuard)
  updateServicePrice(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('priceId', ParseUUIDPipe) priceId: string,
    @Body() dto: UpdateServicePriceDto,
  ) {
    return this.providers.updateServicePrice(user.id, id, priceId, dto);
  }
}
