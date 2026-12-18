import { Body, Controller, Delete, Get, Patch, Post, Query, Req, UseGuards, Param } from '@nestjs/common';
import { IsBoolean, IsEmail, IsIn, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { AuthUser } from '../auth/jwt.strategy';
import { GymGuard } from '../auth/gym.guard';
import { WorkflowsService } from './workflows.service';

const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'NET_BANKING', 'WALLET', 'EMI', 'OTHER'] as const;

class CreateMemberDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(2)
  fullName!: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(7)
  phone!: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsBoolean()
  whatsappConsent?: boolean;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  paidAmount?: number;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: string;
}

class UpdateMemberDto {
  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(2)
  fullName?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(7)
  phone?: string;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsBoolean()
  whatsappConsent?: boolean;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: string;
}

class CreateMembershipDto {
  @IsString()
  @MinLength(1)
  planId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  paidAmount?: number;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('members')
@UseGuards(AuthGuard('jwt'), GymGuard)
export class MembersController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Req() req: AuthRequest, @Query('search') search?: string) {
    return this.workflows.members(req.user.gymId, search);
  }

  @Post()
  create(@Req() req: AuthRequest, @Body() body: CreateMemberDto) {
    return this.workflows.createMember(req.user.gymId, body);
  }

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') memberId: string, @Body() body: UpdateMemberDto) {
    return this.workflows.updateMember(req.user.gymId, memberId, body);
  }

  @Get(':id/memberships')
  memberships(@Req() req: AuthRequest, @Param('id') memberId: string) {
    return this.workflows.memberships(req.user.gymId, memberId);
  }

  @Post(':id/memberships')
  createMembership(
    @Req() req: AuthRequest,
    @Param('id') memberId: string,
    @Body() body: CreateMembershipDto,
  ) {
    return this.workflows.createMembership(req.user.gymId, memberId, body);
  }

  @Delete(':id/permanent')
  permanentlyDelete(@Req() req: AuthRequest, @Param('id') memberId: string) {
    return this.workflows.permanentlyDeleteMember(req.user.gymId, memberId);
  }

  @Delete(':id')
  deactivate(@Req() req: AuthRequest, @Param('id') memberId: string) {
    return this.workflows.deactivateMember(req.user.gymId, memberId);
  }

}
