import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';

type Credentials = { email: string; password: string };
type Registration = Credentials & { gymName: string; ownerName: string };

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

  private issueToken(userId: string, gymId: string, name: string) {
    return {
      accessToken: this.jwt.sign({ sub: userId, gymId, name }),
      user: { id: userId, gymId, name },
    };
  }
}
