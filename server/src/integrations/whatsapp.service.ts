import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { buildWhatsAppTemplatePayload, normalizeWhatsAppPhone } from './provider-helpers';

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 25;

type QueueMessageInput = {
  gymId: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  gymName: string;
  type: string;
  dedupeKey: string;
  parameters: string[];
};

@Injectable()
export class WhatsAppService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppService.name);
  private worker?: NodeJS.Timeout;
  private lastReminderDate?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.worker = setInterval(() => {
      void this.runScheduledWork().catch((error: unknown) => {
        this.logger.error(`WhatsApp background work failed: ${errorMessage(error)}`);
      });
    }, 60_000);
    this.worker.unref();
    void this.runScheduledWork().catch((error: unknown) => {
      this.logger.error(`WhatsApp initial work failed: ${errorMessage(error)}`);
    });
  }

  onModuleDestroy() {
    if (this.worker) clearInterval(this.worker);
  }

  async enqueue(transaction: Prisma.TransactionClient, input: QueueMessageInput) {
    const member = await transaction.member.findFirst({
      where: { id: input.memberId, gymId: input.gymId, whatsappConsent: true },
      select: { id: true },
    });
    if (!member) return;

    const templateName = this.templateName(input.type);
    await transaction.whatsAppMessage.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: {
        gymId: input.gymId,
        memberId: input.memberId,
        type: input.type,
        dedupeKey: input.dedupeKey,
        recipient: input.memberPhone,
        templateName,
        languageCode: this.config.get<string>('WHATSAPP_TEMPLATE_LANGUAGE', 'en'),
        parameters: JSON.stringify(input.parameters),
      },
      update: {},
    });
  }

  async status(gymId: string) {
    const [pending, failed, sent] = await Promise.all([
      this.prisma.whatsAppMessage.count({ where: { gymId, status: { in: ['PENDING', 'SENDING'] } } }),
      this.prisma.whatsAppMessage.count({ where: { gymId, status: 'FAILED' } }),
      this.prisma.whatsAppMessage.count({ where: { gymId, status: 'SENT' } }),
    ]);
    return { configured: this.isConfigured(), pending, failed, sent };
  }

  private async runScheduledWork() {
    try {
      await this.queueExpiryRemindersWhenDue();
    } catch (error) {
      this.logger.error(`Could not queue membership expiry reminders: ${errorMessage(error)}`);
    }
    if (this.isConfigured()) await this.deliverPendingMessages();
  }

  private isConfigured() {
    return Boolean(
      this.config.get<string>('WHATSAPP_ACCESS_TOKEN')?.trim()
      && this.config.get<string>('WHATSAPP_PHONE_NUMBER_ID')?.trim(),
    );
  }

  private templateName(type: string) {
    const map: Record<string, string> = {
      PAYMENT_RECEIPT: this.config.get<string>('WHATSAPP_PAYMENT_TEMPLATE', 'fitflow_payment_receipt'),
      MEMBERSHIP_EXPIRY: this.config.get<string>('WHATSAPP_EXPIRY_TEMPLATE', 'fitflow_membership_expiry'),
      ATTENDANCE_CONFIRMATION: this.config.get<string>('WHATSAPP_ATTENDANCE_TEMPLATE', 'fitflow_attendance_confirmation'),
    };
    return (map[type] ?? 'fitflow_payment_receipt').trim();
  }

  private async queueExpiryRemindersWhenDue() {
    const timeZone = this.config.get<string>('WHATSAPP_TIME_ZONE', 'Asia/Kolkata');
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const reminderHour = Number(this.config.get<string>('WHATSAPP_REMINDER_HOUR', '9'));
    const localDate = `${values.year}-${values.month}-${values.day}`;
    if (Number(values.hour) !== reminderHour || this.lastReminderDate === localDate) return;

    const offsets = this.config.get<string>('WHATSAPP_EXPIRY_REMINDER_DAYS', '7,1,0')
      .split(',')
      .map((value) => Number(value.trim()));
    if (offsets.some((value) => !Number.isInteger(value) || value < 0 || value > 30)) {
      throw new Error('WHATSAPP_EXPIRY_REMINDER_DAYS must contain whole days from 0 to 30');
    }
    const [year, month, day] = localDate.split('-').map(Number);
    const today = new Date(Date.UTC(year, month - 1, day));
    for (const daysRemaining of new Set(offsets)) {
      const targetDate = new Date(today);
      targetDate.setUTCDate(targetDate.getUTCDate() + daysRemaining);
      const nextDate = new Date(targetDate);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      const memberships = await this.prisma.membership.findMany({
        where: {
          status: 'ACTIVE',
          endDate: { gte: targetDate, lt: nextDate },
          member: { is: { status: 'ACTIVE', whatsappConsent: true } },
        },
        include: {
          member: { select: { id: true, fullName: true, phone: true } },
          plan: { select: { name: true } },
          gym: { select: { id: true, name: true } },
        },
      });
      if (!memberships.length) continue;

      await Promise.all(memberships.map((membership) => this.prisma.whatsAppMessage.upsert({
        where: { dedupeKey: `expiry:${membership.id}:${daysRemaining}` },
        create: {
          gymId: membership.gym.id,
          memberId: membership.member.id,
          type: 'MEMBERSHIP_EXPIRY',
          dedupeKey: `expiry:${membership.id}:${daysRemaining}`,
          recipient: membership.member.phone,
          templateName: this.templateName('MEMBERSHIP_EXPIRY'),
          languageCode: this.config.get<string>('WHATSAPP_TEMPLATE_LANGUAGE', 'en'),
          parameters: JSON.stringify([
            membership.member.fullName,
            membership.gym.name,
            membership.plan.name,
            membership.endDate.toLocaleDateString('en-IN', { timeZone }),
            String(daysRemaining),
          ]),
        },
        update: {},
      })));
    }
    this.lastReminderDate = localDate;
  }

  private async deliverPendingMessages() {
    const now = new Date();
    const staleSendingBefore = new Date(now.getTime() - 10 * 60_000);
    const messages = await this.prisma.whatsAppMessage.findMany({
      where: {
        attempts: { lt: MAX_ATTEMPTS },
        OR: [
          { status: 'PENDING', nextAttemptAt: { lte: now } },
          { status: 'FAILED', nextAttemptAt: { lte: now } },
          { status: 'SENDING', updatedAt: { lt: staleSendingBefore } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });

    for (const message of messages) {
      const lockWhere = message.status === 'SENDING'
        ? { id: message.id, status: 'SENDING' as const, updatedAt: message.updatedAt }
        : { id: message.id, status: message.status, attempts: message.attempts };
      const claim = await this.prisma.whatsAppMessage.updateMany({
        where: lockWhere,
        data: { status: 'SENDING', attempts: { increment: 1 } },
      });
      if (claim.count === 0) continue;

      try {
        const member = await this.prisma.member.findFirst({
          where: { id: message.memberId, gymId: message.gymId },
          select: { whatsappConsent: true },
        });
        if (!member?.whatsappConsent) {
          await this.prisma.whatsAppMessage.update({
            where: { id: message.id },
            data: { status: 'CANCELLED', lastError: 'Member has not opted in or has withdrawn consent.' },
          });
          continue;
        }

        const countryCode = this.config.get<string>('WHATSAPP_DEFAULT_COUNTRY_CODE', '91');
        const recipient = normalizeWhatsAppPhone(message.recipient, countryCode);
        if (!recipient) {
          await this.prisma.whatsAppMessage.update({
            where: { id: message.id },
            data: {
              status: 'FAILED',
              attempts: MAX_ATTEMPTS,
              lastError: 'Member phone number is not a valid international phone number.',
            },
          });
          continue;
        }

        const parameters = JSON.parse(message.parameters) as string[];
        const messageId = await this.sendTemplate(message.templateName, message.languageCode, recipient, parameters);
        await this.prisma.whatsAppMessage.update({
          where: { id: message.id },
          data: { status: 'SENT', providerMessageId: messageId, sentAt: new Date(), lastError: null },
        });
      } catch (error) {
        const attempts = message.attempts + 1;
        const delayMinutes = Math.min(60, 2 ** (attempts - 1));
        const lastError = errorMessage(error).slice(0, 500);
        await this.prisma.whatsAppMessage.update({
          where: { id: message.id },
          data: {
            status: 'FAILED',
            attempts: attempts >= MAX_ATTEMPTS ? MAX_ATTEMPTS : attempts,
            nextAttemptAt: new Date(Date.now() + delayMinutes * 60_000),
            lastError,
          },
        });
        this.logger.warn(`WhatsApp message ${message.id} failed: ${lastError}`);
      }
    }
  }

  private async sendTemplate(templateName: string, languageCode: string, recipient: string, parameters: string[]) {
    const accessToken = this.config.getOrThrow<string>('WHATSAPP_ACCESS_TOKEN');
    const phoneNumberId = this.config.getOrThrow<string>('WHATSAPP_PHONE_NUMBER_ID');
    const version = this.config.get<string>('WHATSAPP_GRAPH_API_VERSION', 'v27.0');
    if (!/^v\d+\.\d+$/.test(version)) throw new Error('WHATSAPP_GRAPH_API_VERSION must look like v27.0');
    if (!/^[a-z0-9_]{1,512}$/.test(templateName)) throw new Error('Invalid WhatsApp template name configured');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildWhatsAppTemplatePayload(recipient, templateName, languageCode, parameters)),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const responseText = await response.text();
    let body: { messages?: { id?: string }[]; error?: { message?: string } };
    try {
      body = JSON.parse(responseText) as typeof body;
    } catch {
      throw new Error(`WhatsApp API returned invalid JSON (${response.status})`);
    }
    if (!response.ok) {
      throw new Error(`WhatsApp API returned ${response.status}: ${body.error?.message ?? 'request rejected'}`);
    }
    const id = body.messages?.[0]?.id;
    if (!id) throw new Error('WhatsApp API did not return a message ID');
    return id;
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unknown provider error';
}
