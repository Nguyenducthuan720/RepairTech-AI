import { CanActivate, ExecutionContext, ForbiddenException, Injectable, createParamDecorator } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from '../auth/auth.service';

type CustomerRequest = Request & { customerId: string };

@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<CustomerRequest>();
    const profile = await this.auth.profile(req.headers.authorization);
    if (!profile.roles.includes('customer')) throw new ForbiddenException('Cần tài khoản khách hàng');
    req.customerId = profile.id;
    return true;
  }
}

export const CustomerId = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<CustomerRequest>().customerId,
);
