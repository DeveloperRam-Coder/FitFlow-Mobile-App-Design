import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  RawBodyRequest,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response } from 'express';
import { IsHexadecimal, IsString, MinLength } from 'class-validator';
import { AuthUser } from '../auth/jwt.strategy';
import { RazorpayService } from './razorpay.service';

class CreatePaymentLinkDto {
  @IsString()
  @MinLength(1)
  memberId!: string;

  @IsString()
  @MinLength(1)
  planId!: string;
}

class PaymentLinkCallbackDto {
  @IsString()
  @MinLength(1)
  razorpay_payment_id!: string;

  @IsString()
  @MinLength(1)
  razorpay_payment_link_id!: string;

  @IsString()
  @MinLength(1)
  razorpay_payment_link_reference_id!: string;

  @IsString()
  @MinLength(1)
  razorpay_payment_link_status!: string;

  @IsString()
  @IsHexadecimal()
  razorpay_signature!: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('payments')
export class RazorpayController {
  constructor(private readonly razorpay: RazorpayService) {}

  @Post('razorpay')
  @UseGuards(AuthGuard('jwt'))
  createPaymentLink(@Req() req: AuthRequest, @Body() body: CreatePaymentLinkDto) {
    return this.razorpay.createPaymentLink(req.user.gymId, body.memberId, body.planId);
  }

  @Get('razorpay/callback')
  async callback(@Query() query: PaymentLinkCallbackDto, @Res() response: Response) {
    await this.razorpay.handleCallback(query);
    response.status(200).type('html').send(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
      + '<body style="font-family:sans-serif;padding:32px;text-align:center">'
      + '<h2>Payment status received</h2><p>Return to FitFlow to refresh the membership and receipt.</p></body></html>',
    );
  }

  @Get('razorpay/:orderId')
  @UseGuards(AuthGuard('jwt'))
  getPaymentStatus(@Req() req: AuthRequest, @Param('orderId') orderId: string) {
    return this.razorpay.getPaymentStatus(req.user.gymId, orderId);
  }

  @Post('razorpay/webhook')
  @HttpCode(200)
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature?: string,
  ) {
    if (!req.rawBody) throw new BadRequestException('Razorpay webhook requires the raw request body');
    return this.razorpay.handleWebhook(req.rawBody, signature ?? '');
  }
}
