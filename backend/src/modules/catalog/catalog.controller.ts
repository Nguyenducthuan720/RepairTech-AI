import {
  Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { AuthGuard, AuthUser, CurrentUser, Roles } from '../../middleware/auth.guard';
import { AdjustInventoryDto, CatalogQuery, CreateProductDto, UpdateProductDto } from './catalog.dto';
import { CatalogService } from './catalog.service';
import { partIllustration } from './part-illustrations';

@ApiTags('Catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('part-illustrations/:category')
  @Header('Content-Type', 'image/svg+xml')
  @Header('Cache-Control', 'public, max-age=86400')
  illustration(@Param('category') category: string) { return partIllustration(category); }

  @Get('categories')
  categories() { return this.catalog.categories(); }

  @Get('brands')
  brands() { return this.catalog.brands(); }

  @Get('device-types')
  deviceTypes() { return this.catalog.deviceTypes(); }

  @Get('products')
  list(@Query() query: CatalogQuery) { return this.catalog.list(query); }

  @Get('products/filters')
  filters(@Query('categoryCode') category?: string) { return this.catalog.filters(category); }

  @Get('products/compare')
  compare(@Query('ids') ids = '') { return this.catalog.compare(ids); }

  @Get('products/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.detail(id); }

  @Get('products/:id/specifications')
  specifications(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.specifications(id); }

  @Get('products/:id/compatibility')
  compatibility(@Param('id', ParseUUIDPipe) id: string) { return this.catalog.compatibility(id); }

  @Get('device-models')
  models() { return this.catalog.models(); }

  @Get('device-models/:id/compatible-parts')
  parts(@Param('id', ParseUUIDPipe) id: string, @Query() query: CatalogQuery) {
    return this.catalog.list(query, id);
  }

  @Get('favorites')
  @ApiBearerAuth() @UseGuards(AuthGuard)
  favorites(@CurrentUser() user: AuthUser) { return this.catalog.favorites(user.id); }

  @Put('favorites/:id') @HttpCode(204)
  @ApiBearerAuth() @UseGuards(AuthGuard)
  addFavorite(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.catalog.addFavorite(user.id, id); }

  @Delete('favorites/:id') @HttpCode(204)
  @ApiBearerAuth() @UseGuards(AuthGuard)
  removeFavorite(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.catalog.removeFavorite(user.id, id); }

  @Get('seller/products')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller')
  sellerProducts(
    @CurrentUser() user: AuthUser,
    @Query('providerId', new ParseUUIDPipe({ optional: true })) providerId?: string,
  ) {
    return this.catalog.listSellerProducts(user.id, providerId);
  }

  @Post('products')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller')
  createProduct(@CurrentUser() user: AuthUser, @Body() dto: CreateProductDto) {
    return this.catalog.createProduct(user.id, dto);
  }

  @Patch('products/:id')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller')
  updateProduct(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.catalog.updateProduct(user.id, id, dto);
  }

  @Patch('products/:id/inventory')
  @ApiBearerAuth() @UseGuards(AuthGuard) @Roles('seller')
  adjustInventory(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustInventoryDto,
  ) {
    return this.catalog.adjustInventory(user.id, id, dto);
  }

  @Post('products/:id/image')
  @ApiBearerAuth() @ApiConsumes('multipart/form-data')
  @UseGuards(AuthGuard) @Roles('seller')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  uploadImage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string; size: number },
  ) {
    return this.catalog.uploadProductImage(user.id, id, file);
  }
}
