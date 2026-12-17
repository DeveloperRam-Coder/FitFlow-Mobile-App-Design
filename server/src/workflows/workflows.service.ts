import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../integrations/whatsapp.service';

@Injectable()
export class WorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
  ) {}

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
      let payment: { id: string } | undefined;
      let paidAmount: number | undefined;
      if (plan) {
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setUTCDate(endDate.getUTCDate() + plan.durationDays);
        const membership = await transaction.membership.create({
          data: { gymId, memberId: member.id, planId: plan.id, startDate, endDate },
        });
        if (input.paidAmount !== undefined) {
          paidAmount = input.paidAmount;
          payment = await transaction.payment.create({
            data: {
              gymId,
              memberId: member.id,
              membershipId: membership.id,
              amount: new Prisma.Decimal(input.paidAmount),
              method: input.paymentMethod ?? 'UPI',
            },
            select: { id: true },
          });
        }
      }
      if (payment && plan && paidAmount !== undefined) {
        const gym = await transaction.gym.findUniqueOrThrow({ where: { id: gymId }, select: { name: true } });
        await this.whatsapp.enqueue(transaction, {
          gymId,
          memberId: member.id,
          memberName: member.fullName,
          memberPhone: member.phone,
          gymName: gym.name,
          type: 'PAYMENT_RECEIPT',
          dedupeKey: `payment:${payment.id}`,
          parameters: [
            member.fullName,
            gym.name,
            formatRupees(paidAmount),
            new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
            plan.name,
          ],
        });
      }
      return transaction.member.findUniqueOrThrow({
        where: { id: member.id },
        include: {
          memberships: {
            orderBy: { startDate: 'desc' },
            take: 1,
            include: { plan: { select: { name: true } } },
          },
        },
      });
    });
  }

  async updateMember(gymId: string, memberId: string, input: {
    fullName?: string; phone?: string; email?: string | null; status?: string;
  }) {
    const member = await this.prisma.member.findFirst({ where: { id: memberId, gymId } });
    if (!member) throw new NotFoundException('Member not found');
    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.member.update({
        where: { id: memberId },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
          ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
          ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.status === 'INACTIVE' ? { whatsappConsent: false } : {}),
        },
      });
      if (input.fullName !== undefined && input.fullName.trim() !== member.fullName) {
        const messages = await transaction.whatsAppMessage.findMany({
          where: { memberId, gymId, status: { in: ['PENDING', 'FAILED'] } },
          select: { id: true, parameters: true },
        });
        await Promise.all(messages.map(async (message) => {
          const parameters = JSON.parse(message.parameters) as string[];
          if (!Array.isArray(parameters) || parameters.length === 0) return;
          parameters[0] = updated.fullName;
          await transaction.whatsAppMessage.update({
            where: { id: message.id },
            data: { parameters: JSON.stringify(parameters) },
          });
        }));
      }
      if (input.status === 'INACTIVE') {
        await transaction.whatsAppMessage.updateMany({
          where: { memberId, gymId, status: { in: ['PENDING', 'FAILED'] } },
          data: { status: 'CANCELLED', lastError: 'Member was deactivated.' },
        });
      }
      return updated;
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
        include: { gym: { select: { name: true } } },
      }),
      this.prisma.plan.findFirst({ where: { id: input.planId, gymId, isActive: true } }),
    ]);
    if (!member) throw new NotFoundException('Active member not found');
    if (!plan) throw new NotFoundException('Active membership plan not found');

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
      if (input.paidAmount !== undefined) {
        const payment = await transaction.payment.create({
          data: {
            gymId,
            memberId,
            membershipId: membership.id,
            amount: new Prisma.Decimal(input.paidAmount),
            method: input.paymentMethod ?? 'UPI',
          },
          select: { id: true },
        });
        await this.whatsapp.enqueue(transaction, {
          gymId,
          memberId,
          memberName: member.fullName,
          memberPhone: member.phone,
          gymName: member.gym.name,
          type: 'PAYMENT_RECEIPT',
          dedupeKey: `payment:${payment.id}`,
          parameters: [
            member.fullName,
            member.gym.name,
            formatRupees(input.paidAmount),
            new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
            plan.name,
          ],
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

    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.membership.update({
        where: { id: membershipId },
        data: {
          ...(input.planId ? { planId: input.planId } : {}),
          startDate,
          endDate,
          ...(input.status ? { status: input.status } : {}),
        },
        include: { plan: { select: { name: true, price: true } } },
      });
      if (input.status === 'CANCELLED' || input.planId || input.startDate || input.endDate) {
        await transaction.whatsAppMessage.updateMany({
          where: {
            gymId,
            memberId: membership.memberId,
            dedupeKey: { startsWith: `expiry:${membershipId}:` },
            status: { in: ['PENDING', 'FAILED'] },
          },
          data: { status: 'CANCELLED', lastError: 'The membership changed.' },
        });
      }
      return {
        ...updated,
        plan: { ...updated.plan, price: Number(updated.plan.price) },
      };
    });
  }

  cancelMembership(gymId: string, membershipId: string) {
    return this.updateMembership(gymId, membershipId, { status: 'CANCELLED' });
  }

  deactivateMember(gymId: string, memberId: string) {
    return this.updateMember(gymId, memberId, { status: 'INACTIVE' });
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

  payments(gymId: string) {
    return this.prisma.payment.findMany({
      where: { gymId },
      include: { member: { select: { fullName: true } } },
      orderBy: { paidAt: 'desc' },
    }).then((payments) => payments.map((payment) => ({ ...payment, amount: Number(payment.amount) })));
  }

  async updatePayment(gymId: string, paymentId: string, input: { amount?: number; method?: string }) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({ where: { id: paymentId, gymId } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.status === 'VOID') throw new ConflictException('Voided payments cannot be edited');
      if (payment.paymentOrderId) throw new ConflictException('Razorpay payments cannot be edited');
      const updated = await transaction.payment.update({
        where: { id: paymentId },
        data: {
          ...(input.amount !== undefined ? { amount: new Prisma.Decimal(input.amount) } : {}),
          ...(input.method !== undefined ? { method: input.method } : {}),
        },
        include: { member: { select: { fullName: true } } },
      });
      if (input.amount !== undefined) {
        const message = await transaction.whatsAppMessage.findFirst({
          where: {
            gymId,
            dedupeKey: `payment:${paymentId}`,
            status: { in: ['PENDING', 'FAILED'] },
          },
          select: { id: true, parameters: true },
        });
        if (message) {
          const parameters = JSON.parse(message.parameters) as string[];
          if (Array.isArray(parameters) && parameters.length > 2) {
            parameters[2] = formatRupees(input.amount);
            await transaction.whatsAppMessage.update({
              where: { id: message.id },
              data: { parameters: JSON.stringify(parameters) },
            });
          }
        }
      }
      return { ...updated, amount: Number(updated.amount) };
    });
  }

  async voidPayment(gymId: string, paymentId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({ where: { id: paymentId, gymId } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.paymentOrderId) {
        throw new ConflictException('Razorpay payments cannot be voided here; use the provider refund workflow');
      }
      const updated = payment.status === 'VOID' ? payment : await transaction.payment.update({
        where: { id: paymentId },
        data: { status: 'VOID', voidedAt: new Date() },
      });
      await transaction.whatsAppMessage.updateMany({
        where: { gymId, dedupeKey: `payment:${paymentId}`, status: { in: ['PENDING', 'FAILED'] } },
        data: { status: 'CANCELLED', lastError: 'The payment was voided.' },
      });
      return updated;
    });
  }

  async createPayment(gymId: string, input: {
    memberId: string; amount: number; method: string;
  }) {
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, gymId },
      include: { gym: { select: { name: true } } },
    });
    if (!member) throw new NotFoundException('Member not found');
    const payment = await this.prisma.$transaction(async (transaction) => {
      const created = await transaction.payment.create({
        data: {
          gymId,
          memberId: member.id,
          amount: new Prisma.Decimal(input.amount),
          method: input.method,
        },
      });
      await this.whatsapp.enqueue(transaction, {
        gymId,
        memberId: member.id,
        memberName: member.fullName,
        memberPhone: member.phone,
        gymName: member.gym.name,
        type: 'PAYMENT_RECEIPT',
        dedupeKey: `payment:${created.id}`,
        parameters: [
          member.fullName,
          member.gym.name,
          formatRupees(input.amount),
          new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
          'Gym payment',
        ],
      });
      return transaction.payment.findUniqueOrThrow({
        where: { id: created.id },
        include: { member: { select: { fullName: true } } },
      });
    });
    return { ...payment, amount: Number(payment.amount) };
  }

  async attendance(gymId: string, dateValue?: string) {
    let date = this.today();
    if (dateValue) {
      date = new Date(`${dateValue}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateValue) {
        throw new BadRequestException('Attendance date must use YYYY-MM-DD format');
      }
    }
    return this.prisma.attendance.findMany({
      where: { gymId, date },
      include: { member: { select: { fullName: true } } },
      orderBy: { checkedInAt: 'desc' },
    });
  }

  async updateAttendance(gymId: string, attendanceId: string, checkedInAt: Date) {
    const attendance = await this.prisma.attendance.findFirst({ where: { id: attendanceId, gymId } });
    if (!attendance) throw new NotFoundException('Attendance entry not found');
    const date = new Date(Date.UTC(
      checkedInAt.getUTCFullYear(),
      checkedInAt.getUTCMonth(),
      checkedInAt.getUTCDate(),
    ));
    try {
      return await this.prisma.attendance.update({
        where: { id: attendanceId },
        data: { checkedInAt, date },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This member already has an attendance entry for that day');
      }
      throw error;
    }
  }

  async voidAttendance(gymId: string, attendanceId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const attendance = await transaction.attendance.findFirst({ where: { id: attendanceId, gymId } });
      if (!attendance) throw new NotFoundException('Attendance entry not found');
      const updated = attendance.status === 'VOID' ? attendance : await transaction.attendance.update({
        where: { id: attendanceId },
        data: { status: 'VOID', voidedAt: new Date() },
      });
      await transaction.whatsAppMessage.updateMany({
        where: { gymId, dedupeKey: `attendance:${attendanceId}`, status: { in: ['PENDING', 'FAILED'] } },
        data: { status: 'CANCELLED', lastError: 'The attendance entry was voided.' },
      });
      return updated;
    });
  }

  async checkIn(gymId: string, memberId: string) {
    const date = this.today();
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const member = await transaction.member.findFirst({
          where: { id: memberId, gymId, status: 'ACTIVE' },
          include: { gym: { select: { name: true } } },
        });
        if (!member) throw new NotFoundException('Active member not found');
        const existing = await transaction.attendance.findUnique({
          where: { memberId_date: { memberId, date } },
        });
        if (existing && existing.status !== 'VOID') {
          throw new ConflictException('This member is already checked in today');
        }
        const attendance = existing
          ? await transaction.attendance.update({
            where: { id: existing.id },
            data: { status: 'PRESENT', voidedAt: null, checkedInAt: new Date() },
          })
          : await transaction.attendance.create({ data: { gymId, memberId, date } });
        await this.whatsapp.enqueue(transaction, {
          gymId,
          memberId: member.id,
          memberName: member.fullName,
          memberPhone: member.phone,
          gymName: member.gym.name,
          type: 'ATTENDANCE_CONFIRMATION',
          dedupeKey: `attendance:${attendance.id}`,
          parameters: [
            member.fullName,
            member.gym.name,
            attendance.checkedInAt.toLocaleTimeString('en-IN', {
              timeZone: 'Asia/Kolkata',
              hour: 'numeric',
              minute: '2-digit',
            }),
          ],
        });
        return attendance;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This member is already checked in today');
      }
      throw error;
    }
  }

  async setWhatsAppConsent(gymId: string, memberId: string, enabled: boolean) {
    return this.prisma.$transaction(async (transaction) => {
      const member = await transaction.member.findFirst({ where: { id: memberId, gymId } });
      if (!member) throw new NotFoundException('Member not found');
      if (enabled && member.status !== 'ACTIVE') {
        throw new BadRequestException('Reactivate the member before recording WhatsApp consent');
      }
      const updated = await transaction.member.update({
        where: { id: memberId },
        data: { whatsappConsent: enabled },
      });
      if (!enabled) {
        await transaction.whatsAppMessage.updateMany({
          where: { memberId, status: { in: ['PENDING', 'FAILED'] } },
          data: { status: 'CANCELLED', lastError: 'Member withdrew WhatsApp consent.' },
        });
      }
      return updated;
    });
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
      monthlyRevenue,
      todayAttendance,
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
      this.prisma.payment.aggregate({
        where: { gymId, status: 'RECORDED', paidAt: { gte: monthStart } },
        _sum: { amount: true },
      }),
      this.prisma.attendance.count({ where: { gymId, date: today, status: 'PRESENT' } }),
      this.prisma.payment.findMany({
        where: { gymId },
        include: { member: { select: { fullName: true } } },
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
      this.prisma.gym.findUniqueOrThrow({ where: { id: gymId }, select: { name: true } }),
    ]);
    const recentPayments = recentPaymentRows.map((payment) => ({
      ...payment,
      amount: Number(payment.amount),
    }));
    return {
      totalMembers,
      activeMembers,
      expiringSoon,
      monthlyRevenue: Number(monthlyRevenue._sum.amount ?? 0),
      todayAttendance,
      gymName: gym.name,
      recentPayments,
      upcomingExpiries,
    };
  }

  private today() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

function formatRupees(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}
