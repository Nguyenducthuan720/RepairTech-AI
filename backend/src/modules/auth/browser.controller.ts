import {
  Body, Controller, ForbiddenException, HttpCode, Post, Req, Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { ConfirmEmailDto, GoogleLoginDto, LoginDto } from './auth.dto';

const cookie = 'rt_refresh';
const options = {
  httpOnly: true, sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production', path: '/api/v1/auth/browser',
};

// Same-origin web endpoints keep refresh tokens out of JavaScript and browser storage.
@ApiExcludeController()
@Controller('auth/browser')
export class BrowserController {
  constructor(private readonly auth: AuthService) {}

  private token(req: Request) {
    if (req.get('X-RepairTech') !== 'web') throw new ForbiddenException();
    return req.headers.cookie?.match(/(?:^|;\s*)rt_refresh=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
  }

  private session(res: Response, pair: { accessToken: string; refreshToken: string }) {
    res.cookie(cookie, pair.refreshToken, { ...options, maxAge: 30 * 86400000 });
    res.set('Cache-Control', 'no-store');
    return { accessToken: pair.accessToken };
  }

  @Post('login') @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() input: LoginDto) {
    const old = this.token(req);
    const pair = await this.auth.login(input);
    if (old) await this.auth.logout(old);
    return this.session(res, pair);
  }

  @Post('confirm-email') @HttpCode(200)
  async confirmEmail(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() input: ConfirmEmailDto) {
    const old = this.token(req);
    const pair = await this.auth.confirmEmail(input);
    if (old) await this.auth.logout(old);
    return this.session(res, pair);
  }

  @Post('google') @HttpCode(200)
  async google(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() input: GoogleLoginDto) {
    const old = this.token(req);
    const pair = await this.auth.loginWithGoogle(input.credential);
    if (old) await this.auth.logout(old);
    return this.session(res, pair);
  }

  @Post('refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.token(req);
    if (!token) return { accessToken: null };
    return this.session(res, await this.auth.refresh(token));
  }

  @Post('logout') @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.token(req);
    if (token) await this.auth.logout(token);
    res.clearCookie(cookie, options);
  }
}
