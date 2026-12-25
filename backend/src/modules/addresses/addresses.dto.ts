import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

export class CreateAddressDto {
  @ApiProperty() @IsString() @Length(2, 100) @Matches(/\S/)
  recipient!: string;

  @ApiProperty() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone!: string;

  @ApiProperty() @IsString() @Length(5, 300) @Matches(/\S/)
  addressLine!: string;

  @ApiProperty() @IsString() @Length(2, 80) @Matches(/\S/)
  city!: string;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  isDefault?: boolean;
}

export class UpdateAddressDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 100) @Matches(/\S/)
  recipient?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(5, 300) @Matches(/\S/)
  addressLine?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 80) @Matches(/\S/)
  city?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  isDefault?: boolean;
}
