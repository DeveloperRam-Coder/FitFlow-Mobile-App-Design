import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';

export type AuthUser = { sub: string; gymId: string; name: string; role: string };

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: AuthUser): Promise<AuthUser> {
    if (!payload?.sub) throw new UnauthorizedException('Invalid authentication session');
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        fullName: true,
        role: true,
        gym: { select: { id: true } },
      },
    });
    if (!user) throw new UnauthorizedException('Your account is no longer available');
    return {
      sub: user.id,
      gymId: user.gym?.id ?? '',
      name: user.fullName,
      role: user.role,
    };
  }
}
