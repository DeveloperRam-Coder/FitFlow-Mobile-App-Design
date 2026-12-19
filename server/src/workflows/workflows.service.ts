import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class WorkflowsService {
  constructor(private readonly prisma: PrismaService) {}

  members(gymId: string, search?: string) {
    const term = search?.trim();
    const today = this.today();
    const now = new Date();
    return this.prisma.member.findMany({
      where: {
        gymId,
        ...(term ? {
          OR: [
            { fullName: { contains: term } },
            { phone: { contains: term } },
          ],
        } : {}),
      },
      include: {
        memberships: {
          where: { status: 'ACTIVE', startDate: { lte: now }, endDate: { gte: today } },
          orderBy: { startDate: 'desc' },
          take: 1,
          include: { plan: { select: { name: true } } },
        },
      },
      orderBy: { fullName: 'asc' },
    });
  }

  async createMember(gymId: string, input: {
    fullName: string; phone: string; email?: string; whatsappConsent?: boolean;
    planId?: string; paidAmount?: number; paymentMethod?: string;
  }) {
    if (input.paidAmount !== undefined && !input.planId) {
      throw new BadRequestException('Select a membership plan before recording its payment');
    }
    const plan = input.planId
      ? await this.prisma.plan.findFirst({ where: { id: input.planId, gymId, isActive: true } })
      : null;
    if (input.planId && !plan) throw new NotFoundException('Active membership plan not found');
    if (plan && input.paidAmount !== undefined && input.paidAmount > Number(plan.price)) {
      throw new BadRequestException('Payment cannot exceed the membership fee');
    }

    return this.prisma.$transaction(async (transaction) => {
      const member = await transaction.member.create({
        data: {
          gymId,
          fullName: input.fullName.trim(),
          phone: input.phone.trim(),
          email: input.email?.trim() || null,
          whatsappConsent: input.whatsappConsent ?? false,
        },
      });
      if (plan) {
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setUTCDate(endDate.getUTCDate() + plan.durationDays);
        const membership = await transaction.membership.create({
          data: { gymId, memberId: member.id, planId: plan.id, startDate, endDate },
        });
        const invoice = await transaction.invoice.create({
          data: {
            gymId,
            memberId: member.id,
            membershipId: membership.id,
            amount: plan.price,
            dueDate: startDate,
          },
        });
        if (input.paidAmount !== undefined) {
          await transaction.payment.create({
            data: {
              gymId,
              memberId: member.id,
              membershipId: membership.id,
              invoiceId: invoice.id,
              memberName: member.fullName,
              amount: new Prisma.Decimal(input.paidAmount),
              method: input.paymentMethod ?? 'UPI',
            },
            select: { id: true },
          });
        }
      }
      const createdMember = await transaction.member.findUnique({
        where: { id: member.id },
        include: {
          memberships: {
            orderBy: { startDate: 'desc' },
            take: 1,
            include: { plan: { select: { name: true } } },
          },
        },
      });
      if (!createdMember) throw new NotFoundException('Member could not be loaded after creation');
      return createdMember;
    });
  }

  async updateMember(gymId: string, memberId: string, input: {
    fullName?: string; phone?: string; email?: string | null; status?: string; whatsappConsent?: boolean;
  }) {
    const member = await this.prisma.member.findFirst({ where: { id: memberId, gymId }, select: { id: true } });
    if (!member) throw new NotFoundException('Member not found');
    return this.prisma.member.update({
      where: { id: memberId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
        ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.whatsappConsent !== undefined ? { whatsappConsent: input.whatsappConsent } : {}),
      },
    });
  }

  async memberships(gymId: string, memberId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, gymId },
      select: { id: true },
    });
    if (!member) throw new NotFoundException('Member not found');
    const today = this.today();
    return this.prisma.membership.findMany({
      where: { gymId, memberId },
      include: { plan: { select: { name: true, price: true } } },
      orderBy: { createdAt: 'desc' },
    }).then((memberships) => memberships.map((membership) => ({
      ...membership,
      status: membership.status === 'ACTIVE' && membership.endDate < today
        ? 'EXPIRED'
        : membership.status,
      plan: { ...membership.plan, price: Number(membership.plan.price) },
    })));
  }

  async createMembership(gymId: string, memberId: string, input: {
    planId: string; paidAmount?: number; paymentMethod?: string;
  }) {
    const [member, plan] = await Promise.all([
      this.prisma.member.findFirst({
        where: { id: memberId, gymId, status: 'ACTIVE' },
      }),
      this.prisma.plan.findFirst({ where: { id: input.planId, gymId, isActive: true } }),
    ]);
    if (!member) throw new NotFoundException('Active member not found');
    if (!plan) throw new NotFoundException('Active membership plan not found');
    if (input.paidAmount !== undefined && input.paidAmount > Number(plan.price)) {
      throw new BadRequestException('Payment cannot exceed the membership fee');
    }

    const latestActiveMembership = await this.prisma.membership.findFirst({
      where: { gymId, memberId, status: 'ACTIVE', endDate: { gte: this.today() } },
      orderBy: { endDate: 'desc' },
    });
    const startDate = latestActiveMembership
      ? new Date(latestActiveMembership.endDate)
      : new Date();
    if (latestActiveMembership) startDate.setUTCDate(startDate.getUTCDate() + 1);
    const endDate = new Date(startDate);
    endDate.setUTCDate(endDate.getUTCDate() + plan.durationDays);

    return this.prisma.$transaction(async (transaction) => {
      const membership = await transaction.membership.create({
        data: { gymId, memberId, planId: plan.id, startDate, endDate },
        include: { plan: { select: { name: true, price: true } } },
      });
      const invoice = await transaction.invoice.create({
        data: {
          gymId,
          memberId,
          membershipId: membership.id,
          amount: plan.price,
          dueDate: startDate,
        },
      });
      if (input.paidAmount !== undefined) {
        await transaction.payment.create({
          data: {
            gymId,
            memberId,
            membershipId: membership.id,
            invoiceId: invoice.id,
            memberName: member.fullName,
            amount: new Prisma.Decimal(input.paidAmount),
            method: input.paymentMethod ?? 'UPI',
          },
        });
      }
      return {
        ...membership,
        plan: { ...membership.plan, price: Number(membership.plan.price) },
      };
    });
  }

  async updateMembership(gymId: string, membershipId: string, input: {
    planId?: string; startDate?: Date; endDate?: Date; status?: string;
  }) {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, gymId },
      include: { invoice: { include: { payments: { include: { refunds: true } } } } },
    });
    if (!membership) throw new NotFoundException('Membership not found');
    const plan = input.planId
      ? await this.prisma.plan.findFirst({ where: { id: input.planId, gymId, isActive: true } })
      : null;
    if (input.planId && !plan) throw new NotFoundException('Active membership plan not found');
    const startDate = input.startDate ?? membership.startDate;
    const endDate = input.endDate ?? (
      plan
        ? new Date(startDate.getTime() + plan.durationDays * 86_400_000)
        : membership.endDate
    );
    if (endDate <= startDate) {
      throw new BadRequestException('Membership end date must be after its start date');
    }

    const updated = await this.prisma.$transaction(async (transaction) => {
      if (plan && membership.invoice) {
        const paidAmount = membership.invoice.payments
          .filter((payment) => payment.status === 'RECORDED')
          .reduce((sum, payment) =>
            sum + Number(payment.amount) - payment.refunds.reduce(
              (refundSum, refund) => refundSum + Number(refund.amount),
              0,
            ),
          0);
        if (Number(plan.price) < Math.max(0, paidAmount)) {
          throw new BadRequestException('The plan fee cannot be lower than the amount already paid');
        }
        await transaction.invoice.update({
          where: { id: membership.invoice.id },
          data: { amount: plan.price },
        });
      }
      return transaction.membership.update({
        where: { id: membershipId },
        data: {
          ...(input.planId ? { planId: input.planId } : {}),
          startDate,
          endDate,
          ...(input.status ? { status: input.status } : {}),
        },
        include: { plan: { select: { name: true, price: true } } },
      });
    });
    return {
      ...updated,
      plan: { ...updated.plan, price: Number(updated.plan.price) },
    };
  }

  cancelMembership(gymId: string, membershipId: string) {
    return this.updateMembership(gymId, membershipId, { status: 'CANCELLED' });
  }

  deactivateMember(gymId: string, memberId: string) {
    return this.updateMember(gymId, memberId, { status: 'INACTIVE' });
  }

  async permanentlyDeleteMember(gymId: string, memberId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, gymId },
      select: { id: true },
    });
    if (!member) throw new NotFoundException('Member not found');
    return this.prisma.member.delete({ where: { id: memberId } });
  }

  plans(gymId: string) {
    return this.prisma.plan.findMany({ where: { gymId }, orderBy: { createdAt: 'desc' } })
      .then((plans) => plans.map((plan) => ({ ...plan, price: Number(plan.price) })));
  }

  createPlan(gymId: string, input: {
    name: string; description?: string; durationDays: number; price: number;
  }) {
    return this.prisma.plan.create({
      data: {
        gymId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        durationDays: input.durationDays,
        price: new Prisma.Decimal(input.price),
      },
    }).then((plan) => ({ ...plan, price: Number(plan.price) })).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A plan with this name already exists');
      }
      throw error;
    });
  }

  async updatePlan(gymId: string, planId: string, input: {
    name?: string; description?: string | null; durationDays?: number; price?: number; isActive?: boolean;
  }) {
    const plan = await this.prisma.plan.findFirst({ where: { id: planId, gymId } });
    if (!plan) throw new NotFoundException('Plan not found');
    try {
      const updated = await this.prisma.plan.update({
        where: { id: planId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
          ...(input.durationDays !== undefined ? { durationDays: input.durationDays } : {}),
          ...(input.price !== undefined ? { price: new Prisma.Decimal(input.price) } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      return { ...updated, price: Number(updated.price) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A plan with this name already exists');
      }
      throw error;
    }
  }

  deactivatePlan(gymId: string, planId: string) {
    return this.updatePlan(gymId, planId, { isActive: false });
  }

  async payments(gymId: string) {
    const rows = await this.prisma.payment.findMany({
      where: { gymId },
      include: { member: { select: { fullName: true } }, refunds: true },
      orderBy: { paidAt: 'desc' },
    });
    return rows.map((row) => this.formatPayment(row));
  }

  async paymentHistory(gymId: string, filters: {
    search?: string; from?: string; to?: string; method?: string; status?: string;
    sort?: string; page?: string; limit?: string;
  }) {
    const page = Math.max(1, Number.parseInt(filters.page ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(filters.limit ?? '20', 10) || 20));
    const from = filters.from ? this.parseDate(filters.from, 'from') : undefined;
    const to = filters.to ? this.parseDate(filters.to, 'to', true) : undefined;
    const where: Prisma.PaymentWhereInput = {
      gymId,
      ...(filters.method && filters.method !== 'ALL' ? { method: filters.method } : {}),
      ...(filters.search ? {
        OR: [
          { id: { contains: filters.search } },
          { memberName: { contains: filters.search } },
          { member: { is: { fullName: { contains: filters.search } } } },
          { transactionReference: { contains: filters.search } },
        ],
      } : {}),
      ...(from || to ? {
        paidAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
      } : {}),
      ...(filters.status === 'REFUNDED' ? { refunds: { some: {} } } : {}),
      ...(filters.status && ['RECORDED', 'VOID', 'PENDING', 'FAILED'].includes(filters.status)
        ? { status: filters.status }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: { member: { select: { fullName: true } }, refunds: true },
        orderBy: { paidAt: filters.sort === 'oldest' ? 'asc' : 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { data: rows.map((row) => this.formatPayment(row)), total, page, limit };
  }

  async paymentDetails(gymId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, gymId },
      include: {
        member: { select: { fullName: true, phone: true, email: true, whatsappConsent: true } },
        refunds: { orderBy: { createdAt: 'desc' } },
        membership: { include: { plan: { select: { name: true, price: true } } } },
        invoice: true,
      },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    return this.formatPayment(payment);
  }

  async paymentReceipt(gymId: string, paymentId: string) {
    const payment = await this.paymentDetails(gymId, paymentId);
    if (payment.status !== 'RECORDED') {
      throw new ConflictException('Receipts are available only for successful payments');
    }
    const gym = await this.prisma.gym.findUnique({
      where: { id: gymId },
      select: { name: true },
    });
    if (!gym) throw new NotFoundException('Gym not found');
    let remainingBalance: number | null = null;
    if (payment.invoiceId) {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: payment.invoiceId },
        include: { payments: { include: { refunds: true } } },
      });
      if (invoice) {
        const netPaid = invoice.payments
          .filter((entry) => entry.status === 'RECORDED')
          .reduce((sum, entry) => sum + Number(entry.amount) - entry.refunds.reduce(
            (refundSum, refund) => refundSum + Number(refund.amount), 0,
          ), 0);
        remainingBalance = Math.max(0, Number(invoice.amount) - netPaid);
      }
    }
    return {
      gymName: gym.name,
      receiptNumber: `FF-${payment.paidAt.toISOString().slice(0, 10).replace(/-/g, '')}-${payment.id.slice(-8).toUpperCase()}`,
      payment,
      remainingBalance,
      membershipName: payment.membership?.plan?.name ?? null,
    };
  }

  async paymentStats(gymId: string, from?: string, to?: string) {
    const start = from ? this.parseDate(from, 'from') : undefined;
    const end = to ? this.parseDate(to, 'to', true) : undefined;
    const payments = await this.prisma.payment.findMany({
      where: {
        gymId,
        ...(start || end ? {
          paidAt: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) },
        } : {}),
      },
      include: { refunds: true },
    });
    const successful = payments.filter((payment) => payment.status === 'RECORDED');
    const collected = successful.reduce((total, payment) => total + Number(payment.amount), 0);
    const refunded = successful.reduce(
      (total, payment) => total + payment.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0),
      0,
    );
    const pending = await this.pendingPayments(gymId);
    return {
      totalCollected: Math.max(0, collected - refunded),
      pendingAmount: pending.reduce((total, invoice) => total + invoice.balance, 0),
      successfulTransactions: successful.length,
      failedTransactions: payments.filter((payment) => payment.status === 'FAILED').length,
      refundedAmount: refunded,
      pendingInvoices: pending.length,
    };
  }

  async pendingPayments(gymId: string) {
    await this.ensureInvoices(gymId);
    const invoices = await this.prisma.invoice.findMany({
      where: { gymId },
      include: {
        member: { select: { id: true, fullName: true, phone: true, whatsappConsent: true } },
        membership: { include: { plan: { select: { name: true } } } },
        payments: { include: { refunds: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
    return invoices.flatMap((invoice) => {
      const paid = invoice.payments
        .filter((payment) => payment.status === 'RECORDED')
        .reduce((sum, payment) => sum + Number(payment.amount), 0);
      const refunded = invoice.payments.reduce(
        (sum, payment) => sum + payment.refunds.reduce((refundSum, refund) => refundSum + Number(refund.amount), 0),
        0,
      );
      const paidAmount = Math.max(0, paid - refunded);
      const balance = Math.max(0, Number(invoice.amount) - paidAmount);
      if (balance <= 0) return [];
      return [{
        id: invoice.id,
        member: invoice.member,
        membershipId: invoice.membershipId,
        planName: invoice.membership.plan.name,
        totalFee: Number(invoice.amount),
        paidAmount,
        balance,
        dueDate: invoice.dueDate,
        status: invoice.dueDate < new Date() ? 'OVERDUE' : paidAmount > 0 ? 'PARTIAL' : 'PENDING',
      }];
    });
  }

  async paymentReports(gymId: string, from?: string, to?: string) {
    const start = from ? this.parseDate(from, 'from') : undefined;
    const end = to ? this.parseDate(to, 'to', true) : undefined;
    const payments = await this.prisma.payment.findMany({
      where: { gymId, status: 'RECORDED' },
      include: { refunds: true },
      orderBy: { paidAt: 'asc' },
    });
    const filtered = payments.filter((payment) =>
      (!start || payment.paidAt >= start) && (!end || payment.paidAt <= end),
    );
    const collections = new Map<string, number>();
    const weekly = new Map<string, number>();
    const monthly = new Map<string, number>();
    const yearly = new Map<string, number>();
    const methods = new Map<string, number>();
    let gross = 0;
    let refunded = 0;
    for (const payment of filtered) {
      const amount = Number(payment.amount);
      const refundAmount = payment.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0);
      const net = Math.max(0, amount - refundAmount);
      const day = payment.paidAt.toISOString().slice(0, 10);
      const date = new Date(Date.UTC(
        payment.paidAt.getUTCFullYear(),
        payment.paidAt.getUTCMonth(),
        payment.paidAt.getUTCDate(),
      ));
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      const week = date.toISOString().slice(0, 10);
      const month = day.slice(0, 7);
      const year = day.slice(0, 4);
      collections.set(day, (collections.get(day) ?? 0) + net);
      weekly.set(week, (weekly.get(week) ?? 0) + net);
      monthly.set(month, (monthly.get(month) ?? 0) + net);
      yearly.set(year, (yearly.get(year) ?? 0) + net);
      methods.set(payment.method, (methods.get(payment.method) ?? 0) + net);
      gross += amount;
      refunded += refundAmount;
    }
    const stats = await this.paymentStats(gymId, from, to);
    return {
      ...stats,
      grossCollected: gross,
      refundedAmount: refunded,
      dailyCollections: Array.from(collections, ([period, amount]) => ({ period, amount })),
      weeklyCollections: Array.from(weekly, ([period, amount]) => ({ period, amount })),
      monthlyCollections: Array.from(monthly, ([period, amount]) => ({ period, amount })),
      yearlyCollections: Array.from(yearly, ([period, amount]) => ({ period, amount })),
      methodBreakdown: Array.from(methods, ([method, amount]) => ({ method, amount })),
    };
  }

  async updatePayment(gymId: string, paymentId: string, input: {
    amount?: number; method?: string; transactionReference?: string; notes?: string;
  }) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({
        where: { id: paymentId, gymId },
        include: { refunds: true },
      });
      if (!payment) throw new NotFoundException('Payment not found');
      if (input.method === 'RAZORPAY' && payment.method !== 'RAZORPAY') {
        throw new BadRequestException('Razorpay payments must use the verified checkout flow');
      }
      if (payment.status !== 'RECORDED') throw new ConflictException('Only successful payments can be edited');
      if (payment.refunds.length && input.amount !== undefined && input.amount !== Number(payment.amount)) {
        throw new ConflictException('A payment with refunds cannot have its amount changed');
      }
      if (input.amount !== undefined && payment.invoiceId) {
        const invoice = await transaction.invoice.findUnique({ where: { id: payment.invoiceId } });
        if (!invoice) throw new NotFoundException('Invoice not found');
        const otherPayments = await transaction.payment.findMany({
          where: { invoiceId: payment.invoiceId, id: { not: payment.id }, status: 'RECORDED' },
        });
        const paidElsewhere = otherPayments.reduce((sum, item) => sum + Number(item.amount), 0);
        if (paidElsewhere + input.amount > Number(invoice.amount)) {
          throw new BadRequestException('Payment cannot exceed the remaining invoice balance');
        }
      }
      const updated = await transaction.payment.update({
        where: { id: paymentId },
        data: {
          ...(input.amount !== undefined ? { amount: new Prisma.Decimal(input.amount) } : {}),
          ...(input.method !== undefined ? { method: input.method } : {}),
          ...(input.transactionReference !== undefined ? { transactionReference: input.transactionReference.trim() || null } : {}),
          ...(input.notes !== undefined ? { notes: input.notes.trim() || null } : {}),
        },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
      return this.formatPayment(updated);
    });
  }

  async voidPayment(gymId: string, paymentId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({ where: { id: paymentId, gymId } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.status === 'VOID') return payment;
      if (payment.status !== 'RECORDED') throw new ConflictException('Only successful payments can be voided');
      return transaction.payment.update({
        where: { id: paymentId },
        data: { status: 'VOID', voidedAt: new Date() },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
    });
  }

  async createPayment(gymId: string, input: {
    memberId: string; amount: number; method: string; invoiceId?: string; membershipId?: string;
    paidAt?: string; transactionReference?: string; notes?: string; allowAdvance?: boolean;
    idempotencyKey?: string;
  }) {
    if (input.method === 'RAZORPAY') {
      throw new BadRequestException('Razorpay payments must use the verified checkout flow');
    }
    if (input.idempotencyKey) {
      const existing = await this.prisma.payment.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
      if (existing) {
        if (
          existing.gymId !== gymId ||
          existing.memberId !== input.memberId ||
          Number(existing.amount) !== input.amount ||
          existing.method !== input.method ||
          (input.invoiceId !== undefined && existing.invoiceId !== input.invoiceId) ||
          (input.membershipId !== undefined && existing.membershipId !== input.membershipId)
        ) {
          throw new ConflictException('This payment request key has already been used');
        }
        return this.formatPayment(existing);
      }
    }
    await this.ensureInvoices(gymId);
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, gymId },
    });
    if (!member) throw new NotFoundException('Member not found');
    const payment = await this.prisma.$transaction(async (transaction) => {
      let invoice = input.invoiceId
        ? await transaction.invoice.findFirst({
          where: { id: input.invoiceId, gymId, memberId: member.id },
        })
        : input.membershipId
          ? await transaction.invoice.findFirst({
            where: { membershipId: input.membershipId, gymId, memberId: member.id },
          })
          : null;
      if ((input.invoiceId || input.membershipId) && !invoice) {
        throw new NotFoundException('Membership invoice not found');
      }
      if (!input.invoiceId && !input.membershipId) {
        const invoices = await transaction.invoice.findMany({
          where: { gymId, memberId: member.id },
          include: { payments: { where: { status: 'RECORDED' }, include: { refunds: true } } },
          orderBy: { dueDate: 'asc' },
        });
        invoice = invoices.find((candidate) => {
          const paid = candidate.payments.reduce(
            (sum, payment) => sum + Number(payment.amount) - payment.refunds.reduce(
              (refundSum, refund) => refundSum + Number(refund.amount), 0,
            ),
            0,
          );
          return Number(candidate.amount) - paid > 0;
        }) ?? null;
      }
      let isAdvance = false;
      if (invoice) {
        const priorPayments = await transaction.payment.findMany({
          where: { invoiceId: invoice.id, status: 'RECORDED' },
          include: { refunds: true },
        });
        const paid = priorPayments.reduce(
          (sum, item) => sum + Number(item.amount) - item.refunds.reduce(
            (refundSum, refund) => refundSum + Number(refund.amount), 0,
          ),
          0,
        );
        if (input.amount > Math.max(0, Number(invoice.amount) - paid)) {
          if (!input.allowAdvance) {
            throw new BadRequestException('Payment cannot exceed the outstanding membership balance');
          }
          invoice = null;
          isAdvance = true;
        }
      } else {
        if (!input.allowAdvance) {
          throw new BadRequestException('Select an outstanding invoice or mark the payment as an advance');
        }
        isAdvance = true;
      }
      const created = await transaction.payment.create({
        data: {
          gymId,
          memberId: member.id,
          memberName: member.fullName,
          ...(invoice ? {
            invoiceId: invoice.id,
            membershipId: invoice.membershipId,
          } : input.membershipId ? { membershipId: input.membershipId } : {}),
          amount: new Prisma.Decimal(input.amount),
          method: input.method,
          paidAt: input.paidAt ? this.parseDate(input.paidAt, 'paidAt') : new Date(),
          transactionReference: input.transactionReference?.trim() || null,
          notes: input.notes?.trim() || null,
          isAdvance,
          idempotencyKey: input.idempotencyKey,
        },
      });
      const createdPayment = await transaction.payment.findUnique({
        where: { id: created.id },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
      if (!createdPayment) throw new NotFoundException('Payment could not be loaded after creation');
      return createdPayment;
    });
    return this.formatPayment(payment);
  }

  async refundPayment(gymId: string, paymentId: string, input: {
    amount: number; reason?: string; reference?: string;
  }) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({
        where: { id: paymentId, gymId },
        include: { refunds: true },
      });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.status !== 'RECORDED') throw new ConflictException('Only successful payments can be refunded');
      const refunded = payment.refunds.reduce((sum, refund) => sum + Number(refund.amount), 0);
      if (input.amount > Number(payment.amount) - refunded) {
        throw new BadRequestException('Refund exceeds the unrefunded payment amount');
      }
      await transaction.refund.create({
        data: {
          paymentId,
          amount: new Prisma.Decimal(input.amount),
          reason: input.reason?.trim() || null,
          reference: input.reference?.trim() || null,
        },
      });
      const updated = await transaction.payment.findUnique({
        where: { id: paymentId },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
      if (!updated) throw new NotFoundException('Payment not found');
      return this.formatPayment(updated);
    });
  }

  async createRazorpayOrder(gymId: string, input: {
    memberId: string; invoiceId: string; amount: number; idempotencyKey?: string;
  }) {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException('Razorpay is not configured on the server');
    }
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, gymId },
    });
    if (!member) throw new NotFoundException('Member not found');
    if (input.idempotencyKey) {
      const prior = await this.prisma.payment.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (prior) {
        if (
          prior.gymId !== gymId ||
          prior.memberId !== member.id ||
          Number(prior.amount) !== input.amount ||
          prior.method !== 'RAZORPAY'
        ) {
          throw new ConflictException('This payment request key has already been used');
        }
        if (prior.gatewayOrderId) {
          return {
            paymentRecordId: prior.id,
            orderId: prior.gatewayOrderId,
            amount: Math.round(input.amount * 100),
            currency: 'INR',
            keyId,
            memberName: member.fullName,
            memberPhone: member.phone,
            memberEmail: member.email,
          };
        }
      }
    }
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: input.invoiceId, gymId, memberId: member.id },
    });
    if (!invoice) throw new NotFoundException('Membership invoice not found');
    const outstanding = await this.invoiceBalance(this.prisma, invoice.id, Number(invoice.amount));
    if (input.amount > outstanding) {
      throw new BadRequestException('Payment cannot exceed the outstanding membership balance');
    }

    const orderResponse = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(input.amount * 100),
        currency: 'INR',
        receipt: input.idempotencyKey ?? `fitflow-${Date.now()}`,
        notes: { gymId, invoiceId: invoice.id, memberId: member.id },
      }),
    });
    if (!orderResponse.ok) {
      throw new BadGatewayException(`Razorpay order creation failed (${orderResponse.status})`);
    }
    const order = await orderResponse.json() as { id: string; amount: number; currency: string };
    const payment = await this.prisma.payment.create({
      data: {
        gymId,
        memberId: member.id,
        memberName: member.fullName,
        invoiceId: invoice.id,
        membershipId: invoice.membershipId,
        amount: new Prisma.Decimal(input.amount),
        method: 'RAZORPAY',
        status: 'PENDING',
        gateway: 'RAZORPAY',
        gatewayOrderId: order.id,
        idempotencyKey: input.idempotencyKey,
      },
    });
    return {
      paymentRecordId: payment.id,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId,
      memberName: member.fullName,
      memberPhone: member.phone,
      memberEmail: member.email,
    };
  }

  async verifyRazorpayPayment(gymId: string, input: {
    paymentRecordId: string; razorpay_order_id: string;
    razorpay_payment_id: string; razorpay_signature: string;
  }) {
    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) throw new ServiceUnavailableException('Razorpay is not configured on the server');
    const expected = createHmac('sha256', secret)
      .update(`${input.razorpay_order_id}|${input.razorpay_payment_id}`)
      .digest('hex');
    if (!this.safeHexEqual(expected, input.razorpay_signature)) {
      throw new BadRequestException('Invalid Razorpay payment signature');
    }
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: input.paymentRecordId,
        gymId,
        gatewayOrderId: input.razorpay_order_id,
      },
    });
    if (!payment) throw new NotFoundException('Razorpay payment order not found');
    return this.markRazorpayPaymentCaptured(payment.gatewayOrderId!, input.razorpay_payment_id);
  }

  async handleRazorpayWebhook(rawBody: Buffer | undefined, signature: string) {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) throw new ServiceUnavailableException('Razorpay webhook is not configured');
    if (!rawBody || !this.safeHexEqual(
      createHmac('sha256', secret).update(rawBody).digest('hex'),
      signature ?? '',
    )) {
      throw new BadRequestException('Invalid Razorpay webhook signature');
    }
    const event = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string } } };
    };
    const payment = event.payload?.payment?.entity;
    if (!payment?.id || !payment.order_id) return { received: true };
    if (event.event === 'payment.captured' || event.event === 'order.paid') {
      await this.markRazorpayPaymentCaptured(payment.order_id, payment.id);
    } else if (event.event === 'payment.failed') {
      await this.prisma.payment.updateMany({
        where: { gatewayOrderId: payment.order_id, status: 'PENDING' },
        data: { status: 'FAILED' },
      });
    }
    return { received: true };
  }

  async sendPaymentConfirmation(gymId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, gymId, status: 'RECORDED' },
      include: { member: true },
    });
    if (!payment) throw new NotFoundException('Successful payment not found');
    if (!payment.member?.whatsappConsent) {
      throw new ConflictException('The member has not consented to WhatsApp messages');
    }
    const amount = Number(payment.amount).toLocaleString('en-IN');
    await this.sendWhatsApp(
      payment.member.phone,
      `Payment received at FitFlow: ₹${amount} on ${payment.paidAt.toLocaleDateString('en-IN')}. Transaction ${payment.id}.`,
    );
    return { sent: true };
  }

  async sendPaymentReminder(gymId: string, invoiceId: string) {
    const invoices = await this.pendingPayments(gymId);
    const invoice = invoices.find((item) => item.id === invoiceId);
    if (!invoice) throw new NotFoundException('Outstanding invoice not found');
    if (!invoice.member.whatsappConsent) {
      throw new ConflictException('The member has not consented to WhatsApp messages');
    }
    await this.sendWhatsApp(
      invoice.member.phone,
      `FitFlow payment reminder: ₹${invoice.balance.toLocaleString('en-IN')} remains for ${invoice.planName}. Please contact your gym to complete payment.`,
    );
    return { sent: true };
  }

  private async markRazorpayPaymentCaptured(orderId: string, gatewayPaymentId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({
        where: { gatewayOrderId: orderId },
        include: { refunds: true },
      });
      if (!payment) throw new NotFoundException('Razorpay order not found');
      if (payment.status === 'RECORDED' && payment.gatewayPaymentId === gatewayPaymentId) {
        return this.formatPayment({
          ...payment,
          member: await transaction.member.findUnique({
            where: { id: payment.memberId ?? '' },
            select: { fullName: true },
          }),
        });
      }
      if (payment.status !== 'PENDING') {
        throw new ConflictException('Razorpay payment is no longer pending');
      }
      let invoiceId = payment.invoiceId;
      let isAdvance = payment.isAdvance;
      if (invoiceId) {
        const invoice = await transaction.invoice.findUnique({ where: { id: invoiceId } });
        if (!invoice || Number(payment.amount) > await this.invoiceBalance(
          transaction,
          invoiceId,
          Number(invoice.amount),
        )) {
          invoiceId = null;
          isAdvance = true;
        }
      }
      const updated = await transaction.payment.update({
        where: { id: payment.id },
        data: {
          status: 'RECORDED',
          gatewayPaymentId,
          transactionReference: gatewayPaymentId,
          invoiceId,
          isAdvance,
        },
        include: { member: { select: { fullName: true } }, refunds: true },
      });
      return this.formatPayment(updated);
    });
  }

  private async invoiceBalance(
    client: PrismaService | Prisma.TransactionClient,
    invoiceId: string,
    total: number,
  ) {
    const payments = await client.payment.findMany({
      where: { invoiceId, status: 'RECORDED' },
      include: { refunds: true },
    });
    const paid = payments.reduce(
      (sum, payment) => sum + Number(payment.amount) - payment.refunds.reduce(
        (refundSum, refund) => refundSum + Number(refund.amount), 0,
      ),
      0,
    );
    return Math.max(0, total - paid);
  }

  private safeHexEqual(expected: string, received: string) {
    if (!/^[\da-f]+$/i.test(received) || expected.length !== received.length) return false;
    return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
  }

  private async sendWhatsApp(phone: string, message: string) {
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!accessToken || !phoneNumberId) {
      throw new ServiceUnavailableException('WhatsApp messaging is not configured on the server');
    }
    let recipient = phone.replace(/\D/g, '');
    if (recipient.startsWith('0')) recipient = recipient.slice(1);
    if (recipient.length === 10) recipient = `${process.env.WHATSAPP_COUNTRY_CODE ?? '91'}${recipient}`;
    if (recipient.length < 10) throw new BadRequestException('Member phone number is invalid');
    const version = process.env.WHATSAPP_GRAPH_API_VERSION ?? 'v21.0';
    const response = await fetch(
      `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'text',
          text: { body: message },
        }),
      },
    );
    if (!response.ok) throw new BadGatewayException(`WhatsApp message could not be sent (${response.status})`);
  }

  async dashboard(gymId: string) {
    const now = new Date();
    const today = this.today();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const soon = new Date(today);
    soon.setUTCDate(soon.getUTCDate() + 7);
    await this.prisma.membership.updateMany({
      where: { gymId, status: 'ACTIVE', endDate: { lt: today } },
      data: { status: 'EXPIRED' },
    });
    const [
      totalMembers,
      activeMembers,
      expiringSoon,
      monthlyPayments,
      recentPaymentRows,
      upcomingExpiries,
      gym,
    ] = await Promise.all([
      this.prisma.member.count({ where: { gymId } }),
      this.prisma.member.count({
        where: {
          gymId,
          status: 'ACTIVE',
          memberships: { some: { status: 'ACTIVE', startDate: { lte: now }, endDate: { gte: today } } },
        },
      }),
      this.prisma.membership.count({
        where: {
          gymId,
          status: 'ACTIVE',
          startDate: { lte: now },
          endDate: { gte: today, lte: soon },
          member: { is: { status: 'ACTIVE' } },
        },
      }),
      this.prisma.payment.findMany({
        where: { gymId, status: 'RECORDED', paidAt: { gte: monthStart } },
        include: { refunds: true },
      }),
      this.prisma.payment.findMany({
        where: { gymId },
        include: { member: { select: { fullName: true } }, refunds: true },
        orderBy: { paidAt: 'desc' },
        take: 5,
      }),
      this.prisma.member.findMany({
        where: {
          gymId,
          status: 'ACTIVE',
          memberships: { some: { status: 'ACTIVE', startDate: { lte: now }, endDate: { gte: today, lte: soon } } },
        },
        include: {
          memberships: {
            where: { status: 'ACTIVE', startDate: { lte: now }, endDate: { gte: today, lte: soon } },
            orderBy: { endDate: 'asc' },
            take: 1,
            include: { plan: { select: { name: true } } },
          },
        },
        take: 5,
      }),
      this.prisma.gym.findUnique({ where: { id: gymId }, select: { name: true } }),
    ]);
    if (!gym) throw new NotFoundException('Gym not found');
    const recentPayments = recentPaymentRows.map((payment) => this.formatPayment(payment));
    return {
      totalMembers,
      activeMembers,
      expiringSoon,
      monthlyRevenue: monthlyPayments.reduce(
        (sum, payment) => sum + Number(payment.amount) - payment.refunds.reduce(
          (refundSum, refund) => refundSum + Number(refund.amount), 0,
        ),
        0,
      ),
      gymName: gym.name,
      recentPayments,
      upcomingExpiries,
    };
  }

  private async ensureInvoices(gymId: string) {
    await this.prisma.$transaction(async (transaction) => {
      const missing = await transaction.membership.findMany({
        where: { gymId, invoice: null },
        include: { plan: { select: { price: true } } },
      });
      for (const membership of missing) {
        await transaction.invoice.upsert({
          where: { membershipId: membership.id },
          create: {
            gymId,
            memberId: membership.memberId,
            membershipId: membership.id,
            amount: membership.plan.price,
            dueDate: membership.startDate,
          },
          update: {},
        });
      }
    });
  }

  private formatPayment<T extends {
    amount: Prisma.Decimal;
    status: string;
    member?: { fullName: string } | null;
    memberName?: string | null;
    refunds: { amount: Prisma.Decimal }[];
  }>(payment: T) {
    const refundedAmount = payment.refunds.reduce(
      (sum, refund) => sum + Number(refund.amount),
      0,
    );
    const amount = Number(payment.amount);
    return {
      ...payment,
      amount,
      refundedAmount,
      displayStatus: payment.status === 'RECORDED' && refundedAmount >= amount
        ? 'REFUNDED'
        : refundedAmount > 0
          ? 'PARTIALLY_REFUNDED'
          : payment.status,
      member: payment.member
        ? { ...payment.member, fullName: payment.member.fullName }
        : { fullName: payment.memberName ?? 'Deleted member' },
    };
  }

  private parseDate(value: string, field: string, endOfDate = false) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException(`Invalid ${field} date`);
    if (endOfDate && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      date.setUTCHours(23, 59, 59, 999);
    }
    return date;
  }

  private today() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}
