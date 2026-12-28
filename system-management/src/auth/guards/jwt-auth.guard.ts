import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { Access } from '../access';
import { AuthService } from '../auth.service';
import type { RequestUser } from '../types/auth.types';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride(Access, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access === 'public') return true;
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();
    const token = /^Bearer ([^\s]+)$/i.exec(
      request.headers.authorization ?? '',
    )?.[1];
    if (!token) throw new UnauthorizedException('Missing bearer token');

    if (access === 'ingest') {
      if (!this.validServiceKey('INGEST_SERVICE_KEY', token)) {
        throw new UnauthorizedException('Invalid service credential');
      }
      return true;
    }
    if (
      access === 'firewall-check' &&
      this.validServiceKey('FIREWALL_SERVICE_KEY', token)
    ) {
      return true;
    }

    let sub: string;
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub?: unknown;
        exp?: unknown;
      }>(token, {
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') {
        throw new UnauthorizedException();
      }
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Reload the account so revocations take effect even with an unexpired JWT.
    const account = await this.auth.me(sub);
    if (access !== 'viewer' && account.role !== 'admin') {
      throw new ForbiddenException('Administrator access required');
    }
    request.user = account;
    return true;
  }

  private validServiceKey(name: string, token: string): boolean {
    const key = this.config.get<string>(name)?.trim();
    if (
      !key ||
      key.length < 32 ||
      key === this.config.get<string>('JWT_SECRET')
    ) {
      return false;
    }
    const expected = Buffer.from(key);
    const provided = Buffer.from(token);
    return (
      expected.length === provided.length && timingSafeEqual(expected, provided)
    );
  }
}
