import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';

type Credentials = { email: string; password: string };
type Registration = Credentials & {
  gymName: string;
  ownerName: string;
  ownerPhone: string;
  gymPhone: string;
  gymEmail?: string;
  gymAddress?: string;
};
type GymSetup = {
  gymName: string;
  gymPhone: string;
  gymEmail?: string;
  gymAddress?: string;
};
export type ProfileUpdate = {
  ownerName?: string;
  ownerPhone?: string;
  gymName?: string;
  gymPhone?: string;
  gymEmail?: string;
  gymAddress?: string;
  email?: string;
  currentPassword?: string;
  newPassword?: string;
};

@Injectable()
export class AuthService {
  private readonly loginAttempts = new Map<string, { count: number; retryAt: number }>();
  private readonly registrationAttempts = new Map<string, { count: number; retryAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {
    const secret = this.config.getOrThrow<string>('JWT_SECRET');
    if (
      this.config.get<string>('NODE_ENV') === 'production'
      && (secret.length < 32 || secret.toLowerCase().includes('replace-with'))
    ) {
      throw new Error('Set JWT_SECRET to a unique, random value of at least 32 characters in production');
    }
  }

  async register(input: Registration) {
    this.assertNotRateLimited(this.registrationAttempts, 'global', 10, 15 * 60_000);
    this.recordFailure(this.registrationAttempts, 'global', 15 * 60_000);
    const hasUsers = (await this.prisma.user.count()) > 0;
    const publicRegistrationAllowed = this.config.get<string>('ALLOW_PUBLIC_REGISTRATION') === 'true';
    if (
      this.config.get<string>('NODE_ENV') === 'production'
      && hasUsers
      && !publicRegistrationAllowed
    ) {
      throw new ConflictException('Public registration is disabled. Contact the gym administrator.');
    }
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hash(input.password, 12);
    const user = await this.prisma.$transaction(async (transaction) => transaction.user.create({
      data: {
        fullName: input.ownerName.trim(),
        phone: input.ownerPhone.trim(),
        email,
        passwordHash,
        role: 'OWNER',
        gym: {
          create: {
            name: input.gymName.trim(),
            phone: input.gymPhone.trim(),
            email: input.gymEmail?.trim().toLowerCase() || null,
            address: input.gymAddress?.trim() || null,
          },
        },
      },
    })).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    });
    return this.issueToken(user.id, user.gymId, user.fullName, user.role);
  }

  async login(input: Credentials) {
    const email = input.email.trim().toLowerCase();
    this.assertNotRateLimited(this.loginAttempts, email, 5, 15 * 60_000);
    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user || !(await compare(input.password, user.passwordHash))) {
      this.recordFailure(this.loginAttempts, email, 15 * 60_000);
      throw new UnauthorizedException('Email or password is incorrect');
    }
    this.loginAttempts.delete(email);
    return this.issueToken(user.id, user.gymId, user.fullName, user.role);
  }

  async setupStatus() {
    const userCount = await this.prisma.user.count();
    return { hasUsers: userCount > 0 };
  }

  async createGym(userId: string, input: GymSetup) {
    await this.prisma.$transaction(async (transaction) => {
      const owner = await transaction.user.findUnique({
        where: { id: userId },
        select: { id: true, gymId: true, role: true },
      });
      if (!owner) throw new UnauthorizedException('Your account is no longer available');
      if (owner.role !== 'OWNER') throw new ConflictException('Only a gym owner can create a gym');
      if (owner.gymId) throw new ConflictException('Your account already has a gym');
      const gym = await transaction.gym.create({
        data: {
          name: input.gymName.trim(),
          phone: input.gymPhone.trim(),
          email: input.gymEmail?.trim().toLowerCase() || null,
          address: input.gymAddress?.trim() || null,
        },
      });
      await transaction.user.update({
        where: { id: owner.id },
        data: { gymId: gym.id },
      });
    });
    return this.getProfile(userId);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { gym: true },
    });
    if (!user) throw new UnauthorizedException('Your account is no longer available');
    return {
      ownerName: user.fullName,
      ownerPhone: user.phone,
      email: user.email,
      role: user.role,
      gymName: user.gym?.name ?? null,
      gymId: user.gymId,
      gymPhone: user.gym?.phone ?? null,
      gymEmail: user.gym?.email ?? null,
      gymAddress: user.gym?.address ?? null,
      createdAt: user.createdAt,
    };
  }

  async updateProfile(userId: string, input: ProfileUpdate) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Your account is no longer available');
    if (input.newPassword) {
      if (!input.currentPassword) throw new UnauthorizedException('Current password is required to set a new password');
      if (!(await compare(input.currentPassword, user.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    }
    if (!user.gymId && (input.gymName || input.gymPhone || input.gymEmail || input.gymAddress)) {
      throw new BadRequestException('Create your gym before updating gym details');
    }
    try {
      await this.prisma.$transaction(async (transaction) => {
        await transaction.user.update({
          where: { id: userId },
          data: {
            ...(input.ownerName !== undefined ? { fullName: input.ownerName.trim() } : {}),
            ...(input.ownerPhone !== undefined ? { phone: input.ownerPhone.trim() } : {}),
            ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
            ...(input.newPassword ? { passwordHash: await hash(input.newPassword, 12) } : {}),
          },
        });
        if (user.gymId && (input.gymName !== undefined || input.gymPhone !== undefined ||
          input.gymEmail !== undefined || input.gymAddress !== undefined)) {
          const gym = await transaction.gym.findUnique({ where: { id: user.gymId } });
          if (!gym) throw new NotFoundException('Gym not found');
          await transaction.gym.update({
            where: { id: gym.id },
            data: {
              ...(input.gymName !== undefined ? { name: input.gymName.trim() } : {}),
              ...(input.gymPhone !== undefined ? { phone: input.gymPhone.trim() } : {}),
              ...(input.gymEmail !== undefined ? { email: input.gymEmail.trim().toLowerCase() || null } : {}),
              ...(input.gymAddress !== undefined ? { address: input.gymAddress.trim() || null } : {}),
            },
          });
        }
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
    return this.getProfile(userId);
  }

  async deleteAccount(userId: string, currentPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Your account is no longer available');
    if (!(await compare(currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    await this.prisma.$transaction(async (transaction) => {
      if (user.gymId) {
        await transaction.gym.delete({ where: { id: user.gymId } });
      }
      await transaction.user.delete({ where: { id: userId } });
    });
    return { deleted: true };
  }

  private assertNotRateLimited(
    attempts: Map<string, { count: number; retryAt: number }>,
    key: string,
    limit: number,
    windowMs: number,
  ) {
    const now = Date.now();
    const attempt = attempts.get(key);
    if (!attempt) return;
    if (now >= attempt.retryAt) {
      attempts.delete(key);
      return;
    }
    if (attempt.count >= limit) {
      throw new UnauthorizedException('Too many attempts. Please try again later.');
    }
  }

  private recordFailure(
    attempts: Map<string, { count: number; retryAt: number }>,
    key: string,
    windowMs: number,
  ) {
    const now = Date.now();
    const attempt = attempts.get(key);
    attempts.set(key, {
      count: (attempt && now < attempt.retryAt ? attempt.count : 0) + 1,
      retryAt: now + windowMs,
    });
  }

  private issueToken(userId: string, gymId: string | null, name: string, role: string) {
    return {
      accessToken: this.jwt.sign({ sub: userId, gymId: gymId ?? '', name, role }),
      user: { id: userId, gymId, name, role },
    };
  }
}
