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

export class ConfirmEmailDto extends LoginDto {
  @ApiProperty({ example: '012345' }) @Matches(/^\d{6}$/, { message: 'Mã xác nhận gồm 6 chữ số' })
  code!: string;
}

export class GoogleLoginDto {
  @ApiProperty() @IsString() @Length(20, 4096)
  credential!: string;
}

export class ResendCodeDto {
  @ApiProperty() @IsEmail() @MaxLength(254)
  email!: string;
}

export class ForgotPasswordDto {
  @ApiProperty() @IsEmail() @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty() @IsEmail() @MaxLength(254)
  email!: string;

  @ApiProperty({ example: '012345' }) @Matches(/^\d{6}$/, { message: 'Mã đặt lại gồm 6 chữ số' })
  code!: string;

  @ApiProperty({ format: 'password' }) @IsString() @Length(8, 72)
  newPassword!: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) @Matches(/\S/)
  fullName?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(/^(?:0|\+84)\d{9,10}$/)
  phone?: string;
}
