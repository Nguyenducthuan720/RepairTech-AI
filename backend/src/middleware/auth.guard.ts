import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AuthService } from '../modules/auth/auth.service';

export type RoleCode = 'customer' | 'seller' | 'service_provider' | 'technician' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
}

export type AuthenticatedRequest = Request & { user: AuthUser };

export const ROLES_KEY = 'repairtech:roles';
export const Roles = (...roles: RoleCode[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const profile = await this.auth.profile(req.headers.authorization);
    const required = this.reflector.getAllAndOverride<RoleCode[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required?.length && !required.some(r => profile.roles.includes(r))) {
      throw new ForbiddenException('Không có quyền thực hiện thao tác này');
    }
    req.user = profile;
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
