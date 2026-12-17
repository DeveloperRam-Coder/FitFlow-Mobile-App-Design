import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { mapRazorpayMethod, normalizeWhatsAppPhone, verifyPaymentLinkSignature, verifyRazorpayWebhookSignature } from './provider-helpers';
import { WhatsAppService } from './whatsapp.service';

type RazorpayPaymentLink = {
  id: string;
  reference_id: string;
  status: string;
  amount: number;
  amount_paid: number;
  currency: string;
  short_url?: string;
  payments?: {
    amount: number;
    method: string;
    payment_id: string;
    status: string;
  }[] | null;
};

type PaymentLinkCallback = {
  razorpay_payment_id: string;
  razorpay_payment_link_id: string;
  razorpay_payment_link_reference_id: string;
  razorpay_payment_link_status: string;
  razorpay_signature: string;
};

@Injectable()
export class RazorpayService {
  private readonly logger = new Logger(RazorpayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  async createPaymentLink(gymId: string, memberId: string, planId: string) {
    const [member, plan] = await Promise.all([
      this.prisma.member.findFirst({
        where: { id: memberId, gymId, status: 'ACTIVE' },
        include: { gym: { select: { name: true } } },
      }),
      this.prisma.plan.findFirst({ where: { id: planId, gymId, isActive: true } }),
    ]);
    if (!member) throw new NotFoundException('Active member not found');
    if (!plan) throw new NotFoundException('Active membership plan not found');

    const amountPaise = Math.round(plan.price.toNumber() * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
      throw new BadRequestException('The membership price must be at least ₹1.00 for online payment');
    }
    this.credentials();
    const callbackUrl = this.config.get<string>('RAZORPAY_CALLBACK_URL')?.trim();
    if (callbackUrl) {
      let parsed: URL;
      try {
        parsed = new URL(callbackUrl);
      } catch {
        throw new ServiceUnavailableException('RAZORPAY_CALLBACK_URL must be a valid public HTTPS URL');
      }
      if (parsed.protocol !== 'https:') {
        throw new ServiceUnavailableException('RAZORPAY_CALLBACK_URL must use HTTPS');
      }
    }

    const order = await this.prisma.paymentOrder.create({
      data: {
        gymId,
        memberId,
        planId,
        referenceId: randomUUID(),
        amount: plan.price,
        currency: 'INR',
      },
    });

    const payload: Record<string, unknown> = {
      amount: amountPaise,
      currency: 'INR',
      accept_partial: false,
      reference_id: order.referenceId,
      description: `Membership ${plan.name} at ${member.gym.name}`.slice(0, 255),
      customer: {
        name: member.fullName,
        ...(member.email ? { email: member.email } : {}),
        ...this.paymentContact(member.phone),
      },
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { fitflow_payment_order_id: order.id, fitflow_gym_id: gymId },
      ...(callbackUrl ? { callback_url: callbackUrl, callback_method: 'get' } : {}),
    };

    try {
      const link = await this.requestProvider<RazorpayPaymentLink>('/payment_links/', 'POST', payload);
      if (!link.id || !link.short_url || link.reference_id !== order.referenceId) {
        throw new BadGatewayException('Razorpay returned an incomplete payment link');
      }
      const saved = await this.prisma.paymentOrder.update({
        where: { id: order.id },
        data: { providerLinkId: link.id, checkoutUrl: link.short_url },
      });
      return this.toSummary(saved, member.fullName, plan.name);
    } catch (error) {
      await this.prisma.paymentOrder.update({
        where: { id: order.id },
        data: {
          status: 'FAILED',
          failureReason: errorMessage(error).slice(0, 500),
        },
      });
      throw error;
    }
  }

  async getPaymentStatus(gymId: string, orderId: string) {
    const order = await this.prisma.paymentOrder.findFirst({
      where: { id: orderId, gymId },
      include: { member: { select: { fullName: true } }, plan: { select: { name: true } } },
    });
    if (!order) throw new NotFoundException('Payment order not found');

    const updated = order.status === 'PENDING' && order.providerLinkId
      ? await this.syncFromRazorpay(order.providerLinkId)
      : order;
    return this.toSummary(updated, order.member.fullName, order.plan.name);
  }

  async handleCallback(input: PaymentLinkCallback) {
    const { keySecret } = this.credentials();
    if (!verifyPaymentLinkSignature({
      paymentLinkId: input.razorpay_payment_link_id,
      referenceId: input.razorpay_payment_link_reference_id,
      status: input.razorpay_payment_link_status,
      paymentId: input.razorpay_payment_id,
      signature: input.razorpay_signature,
    }, keySecret)) {
      throw new UnauthorizedException('Razorpay callback signature is invalid');
    }
    const order = await this.prisma.paymentOrder.findFirst({
      where: {
        referenceId: input.razorpay_payment_link_reference_id,
        providerLinkId: input.razorpay_payment_link_id,
      },
    });
    if (!order) throw new NotFoundException('Payment order not found');
    return this.syncFromRazorpay(input.razorpay_payment_link_id);
  }

  async handleWebhook(rawBody: Buffer, signature: string) {
    const webhookSecret = this.config.get<string>('RAZORPAY_WEBHOOK_SECRET')?.trim();
    if (!webhookSecret) throw new ServiceUnavailableException('Razorpay webhook secret is not configured');
    if (!signature || !verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
      throw new UnauthorizedException('Razorpay webhook signature is invalid');
    }

    let event: {
      event?: string;
      payload?: { payment_link?: { entity?: { id?: string } } };
    };
    try {
      event = JSON.parse(rawBody.toString('utf8')) as typeof event;
    } catch {
      throw new BadRequestException('Razorpay webhook payload is invalid JSON');
    }
    if (event.event !== 'payment_link.paid') return { received: true };
    const linkId = event.payload?.payment_link?.entity?.id;
    if (!linkId) throw new BadRequestException('Razorpay paid event is missing its payment link ID');

    try {
      await this.syncFromRazorpay(linkId);
    } catch (error) {
      if (error instanceof NotFoundException) {
        this.logger.warn(`Ignoring a verified Razorpay event for an unknown payment link`);
        return { received: true, ignored: true };
      }
      throw error;
    }
    return { received: true };
  }

  private async syncFromRazorpay(linkId: string) {
    const order = await this.prisma.paymentOrder.findFirst({
      where: { providerLinkId: linkId },
      include: {
        member: { select: { id: true, fullName: true, phone: true, whatsappConsent: true } },
        plan: { select: { id: true, name: true, durationDays: true } },
        gym: { select: { id: true, name: true } },
      },
    });
    if (!order) throw new NotFoundException('Payment order not found');
    if (order.status === 'PAID') return order;

    const link = await this.requestProvider<RazorpayPaymentLink>(`/payment_links/${encodeURIComponent(linkId)}`, 'GET');
    if (
      link.id !== order.providerLinkId
      || link.reference_id !== order.referenceId
      || link.currency !== order.currency
      || link.amount !== Math.round(order.amount.toNumber() * 100)
    ) {
      throw new BadGatewayException('Razorpay payment link does not match the saved payment order');
    }
    if (link.status === 'expired' || link.status === 'cancelled') {
      return this.prisma.paymentOrder.update({
        where: { id: order.id },
        data: { status: link.status === 'expired' ? 'EXPIRED' : 'CANCELLED' },
      });
    }
    if (link.status !== 'paid') return order;

    const paidAmount = Math.round(order.amount.toNumber() * 100);
    const capturedPayment = link.payments?.find((payment) => (
      payment.status === 'captured'
      && payment.amount === paidAmount
      && payment.payment_id.length > 0
    ));
    if (link.amount_paid !== paidAmount || !capturedPayment) {
      throw new BadGatewayException('Razorpay reports a paid link without a matching captured payment');
    }

    return this.settleOrder(order.id, capturedPayment.payment_id, capturedPayment.method);
  }

  private async settleOrder(orderId: string, providerPaymentId: string, providerMethod: string) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const order = await transaction.paymentOrder.findUnique({
          where: { id: orderId },
          include: {
            member: { select: { id: true, fullName: true, phone: true, whatsappConsent: true } },
            plan: { select: { id: true, name: true, durationDays: true } },
            gym: { select: { id: true, name: true } },
          },
        });
        if (!order) throw new NotFoundException('Payment order not found');
        if (order.status === 'PAID') return order;

        const now = new Date();
        const activeMembership = await transaction.membership.findFirst({
          where: {
            gymId: order.gymId,
            memberId: order.memberId,
            status: 'ACTIVE',
            endDate: { gte: now },
          },
          orderBy: { endDate: 'desc' },
        });
        const startDate = activeMembership ? new Date(activeMembership.endDate) : now;
        if (activeMembership) startDate.setUTCDate(startDate.getUTCDate() + 1);
        const endDate = new Date(startDate);
        endDate.setUTCDate(endDate.getUTCDate() + order.plan.durationDays);
        const membership = await transaction.membership.create({
          data: {
            gymId: order.gymId,
            memberId: order.memberId,
            planId: order.planId,
            startDate,
            endDate,
          },
        });
        const payment = await transaction.payment.create({
          data: {
            gymId: order.gymId,
            memberId: order.memberId,
            membershipId: membership.id,
            paymentOrderId: order.id,
            amount: new Prisma.Decimal(order.amount.toString()),
            method: mapRazorpayMethod(providerMethod) as string,
          },
        });
        const settledOrder = await transaction.paymentOrder.update({
          where: { id: order.id },
          data: {
            status: 'PAID',
            providerPaymentId,
            providerMethod,
            paidAt: now,
            failureReason: null,
          },
          include: {
            member: { select: { id: true, fullName: true, phone: true, whatsappConsent: true } },
            plan: { select: { id: true, name: true, durationDays: true } },
            gym: { select: { id: true, name: true } },
          },
        });

        await this.whatsapp.enqueue(transaction, {
          gymId: order.gymId,
          memberId: order.member.id,
          memberName: order.member.fullName,
          memberPhone: order.member.phone,
          gymName: order.gym.name,
          type: 'PAYMENT_RECEIPT',
          dedupeKey: `payment:${payment.id}`,
          parameters: [
            order.member.fullName,
            order.gym.name,
            formatRupees(order.amount.toNumber()),
            now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
            order.plan.name,
          ],
        });
        return settledOrder;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.paymentOrder.findUnique({ where: { id: orderId } });
        if (existing?.status === 'PAID') return existing;
      }
      throw error;
    }
  }

  private async requestProvider<T>(path: string, method: 'GET' | 'POST', body?: Record<string, unknown>) {
    const { keyId, keySecret } = this.credentials();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
    } catch (error) {
      this.logger.error(`Razorpay request failed: ${errorMessage(error)}`);
      throw new ServiceUnavailableException('Could not reach Razorpay. Check the provider connection and retry.');
    } finally {
      clearTimeout(timeout);
    }

    const text = await response.text();
    let responseBody: unknown;
    try {
      responseBody = text ? JSON.parse(text) : {};
    } catch {
      throw new BadGatewayException(`Razorpay returned invalid JSON (${response.status})`);
    }
    if (!response.ok) {
      const description = getProviderError(responseBody);
      this.logger.warn(`Razorpay returned ${response.status}: ${description}`);
      throw new BadGatewayException(`Razorpay rejected the request: ${description}`);
    }
    return responseBody as T;
  }

  private credentials() {
    const keyId = this.config.get<string>('RAZORPAY_KEY_ID')?.trim();
    const keySecret = this.config.get<string>('RAZORPAY_KEY_SECRET')?.trim();
    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException('Razorpay test credentials are not configured on the server');
    }
    const mode = this.config.get<string>('RAZORPAY_MODE', 'test');
    if (
      (mode === 'test' && !keyId.startsWith('rzp_test_'))
      || (mode === 'live' && !keyId.startsWith('rzp_live_'))
      || !['test', 'live'].includes(mode)
    ) {
      throw new ServiceUnavailableException('Razorpay key does not match RAZORPAY_MODE');
    }
    return { keyId, keySecret };
  }

  private paymentContact(phone: string) {
    const countryCode = this.config.get<string>('WHATSAPP_DEFAULT_COUNTRY_CODE', '91');
    const normalized = normalizeWhatsAppPhone(phone, countryCode);
    return normalized ? { contact: `+${normalized}` } : {};
  }

  private toSummary(order: {
    id: string;
    status: string;
    checkoutUrl: string | null;
    amount: Prisma.Decimal;
    currency: string;
    paidAt: Date | null;
  }, memberName: string, planName: string) {
    return {
      id: order.id,
      status: order.status,
      checkoutUrl: order.checkoutUrl,
      amount: order.amount.toNumber(),
      currency: order.currency,
      memberName,
      planName,
      paidAt: order.paidAt,
    };
  }
}

function formatRupees(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

function getProviderError(body: unknown) {
  if (typeof body !== 'object' || body === null || !('error' in body)) return 'unknown provider error';
  const error = body.error;
  if (typeof error !== 'object' || error === null || !('description' in error)) return 'request rejected';
  return typeof error.description === 'string' ? error.description.slice(0, 200) : 'request rejected';
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unknown provider error';
}
