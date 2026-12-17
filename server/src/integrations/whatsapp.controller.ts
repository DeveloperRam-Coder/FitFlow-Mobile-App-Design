import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { AuthUser } from '../auth/jwt.strategy';
import { WhatsAppService } from './whatsapp.service';

type AuthRequest = Request & { user: AuthUser };

@Controller('whatsapp')
@UseGuards(AuthGuard('jwt'))
export class WhatsAppController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get('status')
  status(@Req() req: AuthRequest) {
    return this.whatsapp.status(req.user.gymId);
  }
}
