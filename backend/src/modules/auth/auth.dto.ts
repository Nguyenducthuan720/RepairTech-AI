import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty() @IsEmail() @MaxLength(254)
  email!: string;

  @ApiProperty({ format: 'password' }) @IsString() @Length(8, 72)
  password!: string;
}

export class RegisterDto extends LoginDto {
  @ApiProperty() @IsString() @Length(1, 100) @Matches(/\S/)
  fullName!: string;
}

export class RefreshDto {
  @ApiProperty() @IsString() @Length(43, 43)
  refreshToken!: string;
}

export class VerifyEmailDto {
  @ApiProperty() @IsString() @Length(32, 128)
  token!: string;
}

export class ForgotPasswordDto {
  @ApiProperty() @IsEmail() @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty() @IsString() @Length(32, 128)
  token!: string;

  @ApiProperty({ format: 'password' }) @IsString() @Length(8, 72)
  newPassword!: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) @Matches(/\S/)
  fullName?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone?: string;
}
