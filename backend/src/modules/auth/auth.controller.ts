import { Body, Controller, Get, Headers, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ConfirmEmailDto, ForgotPasswordDto, LoginDto, RefreshDto, RegisterDto, ResendCodeDto, ResetPasswordDto, UpdateProfileDto, VerifyEmailDto,
} from './auth.dto';
import { AuthService } from './auth.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** What the sign-in window may offer. The client id is public. */
  @Get('options')
  options() { return this.auth.options(); }

  @Post('register')
  register(@Body() dto: RegisterDto) { return this.auth.register(dto); }

  @Post('verify-email') @HttpCode(200)
  verifyEmail(@Body() dto: VerifyEmailDto) { return this.auth.verifyEmail(dto); }

  /** Activates a new account with the code sent to its mailbox, and signs in. */
  @Post('confirm-email') @HttpCode(200)
  confirmEmail(@Body() dto: ConfirmEmailDto) { return this.auth.confirmEmail(dto); }

  @Post('resend-code') @HttpCode(200)
  resendCode(@Body() dto: ResendCodeDto) { return this.auth.resendCode(dto.email); }

  @Post('forgot-password') @HttpCode(200)
  forgotPassword(@Body() dto: ForgotPasswordDto) { return this.auth.forgotPassword(dto); }

  @Post('reset-password') @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto) { return this.auth.resetPassword(dto); }

  @Post('login') @HttpCode(200)
  login(@Body() dto: LoginDto) { return this.auth.login(dto); }

  @Post('refresh') @HttpCode(200)
  refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refreshToken); }

  @Post('logout') @HttpCode(204)
  logout(@Body() dto: RefreshDto) { return this.auth.logout(dto.refreshToken); }

  @Get('me') @ApiBearerAuth()
  profile(@Headers('authorization') header?: string) { return this.auth.profile(header); }

  @Patch('me') @ApiBearerAuth()
  updateProfile(@Headers('authorization') header: string | undefined, @Body() dto: UpdateProfileDto) {
    return this.auth.updateProfile(header, dto);
  }
}
