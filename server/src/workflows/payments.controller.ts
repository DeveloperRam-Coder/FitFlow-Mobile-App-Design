import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthUser } from '../auth/jwt.strategy';
import { GymGuard } from '../auth/gym.guard';
import { WorkflowsService } from './workflows.service';

const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'NET_BANKING', 'WALLET', 'EMI', 'OTHER', 'RAZORPAY'] as const;

class CreatePaymentDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(1)
  memberId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsIn(PAYMENT_METHODS)
  method!: string;

  @IsOptional()
  @IsString()
  invoiceId?: string;

  @IsOptional()
  @IsString()
  membershipId?: string;

  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  allowAdvance?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

}

class UpdatePaymentDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  method?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

class CreateRefundDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}

class RazorpayOrderDto {
  @IsString()
  @MinLength(1)
  memberId!: string;

  @IsString()
  @MinLength(1)
  invoiceId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

class RazorpayVerifyDto {
  @IsString()
  @MinLength(1)
  paymentRecordId!: string;

  @IsString()
  @MinLength(1)
  razorpay_order_id!: string;

  @IsString()
  @MinLength(1)
  razorpay_payment_id!: string;

  @IsString()
  @MinLength(1)
  razorpay_signature!: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('payments')
@UseGuards(AuthGuard('jwt'), GymGuard)
export class PaymentsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Req() req: AuthRequest) {
    return this.workflows.payments(req.user.gymId);
  }

  @Get('history')
  history(
    @Req() req: AuthRequest,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('method') method?: string,
    @Query('status') status?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.workflows.paymentHistory(req.user.gymId, {
      search, from, to, method, status, sort, page, limit,
    });
  }

  @Get('stats')
  stats(@Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return this.workflows.paymentStats(req.user.gymId, from, to);
  }

  @Get('pending')
  pending(@Req() req: AuthRequest) {
    return this.workflows.pendingPayments(req.user.gymId);
  }

  @Post('pending/:invoiceId/reminder')
  reminder(@Req() req: AuthRequest, @Param('invoiceId') invoiceId: string) {
    return this.workflows.sendPaymentReminder(req.user.gymId, invoiceId);
  }

  @Get('reports')
  reports(@Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return this.workflows.paymentReports(req.user.gymId, from, to);
  }

  @Post()
  create(@Req() req: AuthRequest, @Body() body: CreatePaymentDto) {
    return this.workflows.createPayment(req.user.gymId, body);
  }

  @Post('razorpay/order')
  createRazorpayOrder(@Req() req: AuthRequest, @Body() body: RazorpayOrderDto) {
    return this.workflows.createRazorpayOrder(req.user.gymId, body);
  }

  @Post('razorpay/verify')
  verifyRazorpayPayment(@Req() req: AuthRequest, @Body() body: RazorpayVerifyDto) {
    return this.workflows.verifyRazorpayPayment(req.user.gymId, body);
  }

  @Get(':id/receipt')
  receipt(@Req() req: AuthRequest, @Param('id') paymentId: string) {
    return this.workflows.paymentReceipt(req.user.gymId, paymentId);
  }

  @Get(':id')
  get(@Req() req: AuthRequest, @Param('id') paymentId: string) {
    return this.workflows.paymentDetails(req.user.gymId, paymentId);
  }

  @Post(':id/refunds')
  refund(@Req() req: AuthRequest, @Param('id') paymentId: string, @Body() body: CreateRefundDto) {
    return this.workflows.refundPayment(req.user.gymId, paymentId, body);
  }

  @Post(':id/confirmation')
  sendConfirmation(@Req() req: AuthRequest, @Param('id') paymentId: string) {
    return this.workflows.sendPaymentConfirmation(req.user.gymId, paymentId);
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

@Controller('payments/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Post('webhook')
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string,
  ) {
    return this.workflows.handleRazorpayWebhook(req.rawBody, signature);
  }
}
