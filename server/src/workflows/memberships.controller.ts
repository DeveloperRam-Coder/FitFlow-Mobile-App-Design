import { Body, Controller, Delete, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { IsDate, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthUser } from '../auth/jwt.strategy';
import { GymGuard } from '../auth/gym.guard';
import { WorkflowsService } from './workflows.service';

class UpdateMembershipDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  planId?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startDate?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endDate?: Date;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsIn(['ACTIVE', 'CANCELLED'])
  status?: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('memberships')
@UseGuards(AuthGuard('jwt'), GymGuard)
export class MembershipsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') membershipId: string, @Body() body: UpdateMembershipDto) {
    return this.workflows.updateMembership(req.user.gymId, membershipId, body);
  }

  @Delete(':id')
  cancel(@Req() req: AuthRequest, @Param('id') membershipId: string) {
    return this.workflows.cancelMembership(req.user.gymId, membershipId);
  }
}
