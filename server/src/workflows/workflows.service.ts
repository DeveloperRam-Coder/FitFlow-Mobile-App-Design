import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
    fullName: string; phone: string; email?: string;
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
        },
      });
      if (plan) {
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setUTCDate(endDate.getUTCDate() + plan.durationDays);
        const membership = await transaction.membership.create({
          data: { gymId, memberId: member.id, planId: plan.id, startDate, endDate },
        });
        if (input.paidAmount !== undefined) {
          await transaction.payment.create({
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
    const member = await this.prisma.member.findFirst({ where: { id: memberId, gymId }, select: { id: true } });
    if (!member) throw new NotFoundException('Member not found');
    return this.prisma.member.update({
      where: { id: memberId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
        ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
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
        await transaction.payment.create({
          data: {
            gymId,
            memberId,
            membershipId: membership.id,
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

    const updated = await this.prisma.membership.update({
      where: { id: membershipId },
      data: {
        ...(input.planId ? { planId: input.planId } : {}),
        startDate,
        endDate,
        ...(input.status ? { status: input.status } : {}),
      },
      include: { plan: { select: { name: true, price: true } } },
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
      const updated = await transaction.payment.update({
        where: { id: paymentId },
        data: {
          ...(input.amount !== undefined ? { amount: new Prisma.Decimal(input.amount) } : {}),
          ...(input.method !== undefined ? { method: input.method } : {}),
        },
        include: { member: { select: { fullName: true } } },
      });
      return { ...updated, amount: Number(updated.amount) };
    });
  }

  async voidPayment(gymId: string, paymentId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const payment = await transaction.payment.findFirst({ where: { id: paymentId, gymId } });
      if (!payment) throw new NotFoundException('Payment not found');
      return payment.status === 'VOID' ? payment : transaction.payment.update({
        where: { id: paymentId },
        data: { status: 'VOID', voidedAt: new Date() },
      });
    });
  }

  async createPayment(gymId: string, input: {
    memberId: string; amount: number; method: string;
  }) {
    const member = await this.prisma.member.findFirst({
      where: { id: input.memberId, gymId },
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
      return transaction.payment.findUniqueOrThrow({
        where: { id: created.id },
        include: { member: { select: { fullName: true } } },
      });
    });
    return { ...payment, amount: Number(payment.amount) };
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
