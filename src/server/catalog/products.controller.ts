import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ProductsService } from './products.service';
import { CreateProductDto, ProposeProductVersionDto } from './dto/create-product.dto';
import { CreateBulkProductsDto } from './dto/create-bulk-products.dto';
import { ApproveProductDto } from './dto/approve-product.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { UserRole, ProductStatus } from '@prisma/client';

@ApiTags('Products Catalog')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Post()
  @Roles(UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN)
  @ApiOperation({
    summary: 'Create product in catalog',
    description:
      'Super Admin creates company raw materials. Project Admin creates manufactured products in their own project catalog and category scope; those products require approval. Store Admin forbidden. Enforces deterministic duplicate prevention (D-003).',
  })
  @ApiResponse({ status: 201, description: 'Product created' })
  @ApiResponse({ status: 409, description: 'Duplicate product detected' })
  create(@Body() dto: CreateProductDto, @CurrentUser() user: AuthenticatedUser) {
    return this.productsService.create(dto, user);
  }


  @Post('bulk')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN)
  @ApiOperation({ summary: 'Bulk create catalog products and project products' })
  @ApiResponse({ status: 201, description: 'Products bulk created successfully' })
  createBulk(@Body() dto: CreateBulkProductsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.productsService.createBulk(dto, user);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN)
  @ApiOperation({ summary: 'Propose a new product specification version for approval' })
  @ApiResponse({ status: 200, description: 'Product change submitted for review' })
  proposeVersion(
    @Param('id') id: string,
    @Body() dto: ProposeProductVersionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.productsService.proposeVersion(id, dto, user);
  }

  @Get()
  @ApiOperation({ summary: 'List catalog products within caller scope' })
  @ApiQuery({ name: 'status', enum: ProductStatus, required: false })
  @ApiQuery({ name: 'categoryId', required: false })
  @ApiQuery({ name: 'search', required: false })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: ProductStatus,
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
  ) {
    return this.productsService.findAll(user, { status, categoryId, search });
  }

  @Get('manufacturing-options')
  @Roles(UserRole.PROJECT_ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'List this project’s stocked raw materials and approved manufactured products' })
  manufacturingOptions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
  ) {
    return this.productsService.getManufacturingOptions(user, projectId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get product details by ID' })
  findById(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.productsService.findById(id, user);
  }

  @Post(':id/review')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve or reject a pending project product (Super Admin only)',
  })
  @ApiResponse({ status: 200, description: 'Product decision recorded' })
  review(
    @Param('id') id: string,
    @Body() dto: ApproveProductDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.productsService.reviewProduct(id, dto, user);
  }

  @Post(':id/versions/:versionId/review')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a proposed product version (Super Admin only)' })
  @ApiResponse({ status: 200, description: 'Product version decision recorded' })
  reviewVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() dto: ApproveProductDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.productsService.reviewVersion(id, versionId, dto, user);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN)
  @ApiOperation({ summary: 'Delete a product if no active stock is present in any warehouse' })
  @ApiResponse({ status: 200, description: 'Product deleted successfully' })
  @ApiResponse({ status: 409, description: 'Product has active stock or historical ledger/transaction records' })
  delete(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.productsService.delete(id, user);
  }
}
