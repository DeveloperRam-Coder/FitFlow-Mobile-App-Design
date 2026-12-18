import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { AuthUser } from './jwt.strategy';

type AuthenticatedRequest = Request & { user: AuthUser };

@Injectable()
export class GymGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.user.role !== 'OWNER') {
      throw new ForbiddenException('This account cannot access gym management');
    }
    if (!request.user.gymId) {
      throw new ForbiddenException('Set up your gym before accessing gym data');
    }
    return true;
  }
}
