import { Body, Controller, Delete, Get, Patch, Post, Req, UseGuards, Param } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { IsBoolean, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthUser } from '../auth/jwt.strategy';
import { GymGuard } from '../auth/gym.guard';
import { WorkflowsService } from './workflows.service';

class CreatePlanDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  description?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  durationDays!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  price!: number;
}

class UpdatePlanDto {
  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  description?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  durationDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  price?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('plans')
@UseGuards(AuthGuard('jwt'), GymGuard)
export class PlansController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Req() req: AuthRequest) {
    return this.workflows.plans(req.user.gymId);
  }

  @Post()
  create(@Req() req: AuthRequest, @Body() body: CreatePlanDto) {
    return this.workflows.createPlan(req.user.gymId, body);
  }

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') planId: string, @Body() body: UpdatePlanDto) {
    return this.workflows.updatePlan(req.user.gymId, planId, body);
  }

  @Delete(':id')
  deactivate(@Req() req: AuthRequest, @Param('id') planId: string) {
    return this.workflows.deactivatePlan(req.user.gymId, planId);
  }
}
