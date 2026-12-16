import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class DirectStockSetLineDto {
  @ApiProperty({ description: 'Target StockLocation UUID' })
  @IsUUID('4')
  @IsNotEmpty()
  locationId!: string;

  @ApiProperty({ description: 'Approved Product UUID' })
  @IsUUID('4')
  @IsNotEmpty()
  productId!: string;

  @ApiProperty({
    example: 100,
    description: 'Target usable stock quantity in the specified unit (or product base unit)',
  })
  @IsNumber()
  @Min(0)
  targetUsableQty!: number;

  @ApiPropertyOptional({
    example: 'PCS',
    description: 'Active product unit name for targetUsableQty; defaults to product base unit',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  unitName?: string;

  @ApiPropertyOptional({
    example: 'Initial stock onboarding count',
    description: 'Per-row audit reason overriding defaultReason',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DirectStockSetDto {
  @ApiPropertyOptional({ enum: ['INITIAL_SETUP', 'DIRECT_EDIT'], default: 'INITIAL_SETUP' })
  @IsOptional()
  @IsIn(['INITIAL_SETUP', 'DIRECT_EDIT'])
  mode?: 'INITIAL_SETUP' | 'DIRECT_EDIT';

  @ApiPropertyOptional({
    example: 'Initial stock onboarding',
    description: 'Default audit reason applied to lines without a row-level reason',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  defaultReason?: string;

  @ApiProperty({ description: 'Client-generated idempotency key to prevent duplicate posting' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({ type: [DirectStockSetLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DirectStockSetLineDto)
  lines!: DirectStockSetLineDto[];
}
