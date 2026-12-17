import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { IsIn, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthUser } from '../auth/jwt.strategy';
import { WorkflowsService } from './workflows.service';

const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'NET_BANKING', 'WALLET', 'EMI', 'OTHER'] as const;

class CreatePaymentDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(1)
  memberId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsIn(PAYMENT_METHODS)
  method!: string;
}

class UpdatePaymentDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  method?: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('payments')
@UseGuards(AuthGuard('jwt'))
export class PaymentsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Req() req: AuthRequest) {
    return this.workflows.payments(req.user.gymId);
  }

  @Post()
  create(@Req() req: AuthRequest, @Body() body: CreatePaymentDto) {
    return this.workflows.createPayment(req.user.gymId, body);
  }

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') paymentId: string, @Body() body: UpdatePaymentDto) {
    return this.workflows.updatePayment(req.user.gymId, paymentId, body);
  }

  @Delete(':id')
  void(@Req() req: AuthRequest, @Param('id') paymentId: string) {
    return this.workflows.voidPayment(req.user.gymId, paymentId);
  }
}
