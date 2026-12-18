import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';

type Credentials = { email: string; password: string };
type Registration = Credentials & { gymName: string; ownerName: string };
export type ProfileUpdate = { ownerName?: string; gymName?: string; email?: string; currentPassword?: string; newPassword?: string };

@Injectable()
export class AuthService {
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
    const email = input.email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) throw new ConflictException('An account with this email already exists');
    const passwordHash = await hash(input.password, 12);
    const user = await this.prisma.user.create({
      data: {
        fullName: input.ownerName.trim(),
        email,
        passwordHash,
        gym: { create: { name: input.gymName.trim() } },
      },
      include: { gym: true },
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    });
    return this.issueToken(user.id, user.gymId, user.fullName);
  }

  async login(input: Credentials) {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.trim().toLowerCase() },
    });
    if (!user || !(await compare(input.password, user.passwordHash))) {
      throw new UnauthorizedException('Email or password is incorrect');
    }
    return this.issueToken(user.id, user.gymId, user.fullName);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { gym: true },
    });
    return { ownerName: user.fullName, email: user.email, gymName: user.gym.name, gymId: user.gymId, createdAt: user.createdAt };
  }

  async updateProfile(userId: string, input: ProfileUpdate) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (input.newPassword) {
      if (!input.currentPassword) throw new UnauthorizedException('Current password is required to set a new password');
      if (!(await compare(input.currentPassword, user.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    }
    if (input.email && input.email !== user.email) {
      const exists = await this.prisma.user.findUnique({ where: { email: input.email.trim().toLowerCase() } });
      if (exists) throw new ConflictException('An account with this email already exists');
    }
    const [updatedUser, updatedGym] = await Promise.all([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.ownerName ? { fullName: input.ownerName.trim() } : {}),
          ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
          ...(input.newPassword ? { passwordHash: await hash(input.newPassword, 12) } : {}),
        },
      }),
      input.gymName
        ? this.prisma.gym.update({ where: { id: user.gymId }, data: { name: input.gymName.trim() } })
        : this.prisma.gym.findUniqueOrThrow({ where: { id: user.gymId } }),
    ]);
    return { ownerName: updatedUser.fullName, email: updatedUser.email, gymName: updatedGym.name, gymId: updatedUser.gymId, createdAt: updatedUser.createdAt };
  }

  private issueToken(userId: string, gymId: string, name: string) {
    return {
      accessToken: this.jwt.sign({ sub: userId, gymId, name }),
      user: { id: userId, gymId, name },
    };
  }
}
