import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { AuthUser } from '../auth/jwt.strategy';
import { WorkflowsService } from './workflows.service';

type AuthRequest = Request & { user: AuthUser };

@Controller('dashboard')
@UseGuards(AuthGuard('jwt'))
export class DashboardController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  get(@Req() req: AuthRequest) {
    return this.workflows.dashboard(req.user.gymId);
  }
}
