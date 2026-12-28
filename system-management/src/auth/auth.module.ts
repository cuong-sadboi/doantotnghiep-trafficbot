import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

export function jwtOptions(config: ConfigService) {
  const secret = config.get<string>('JWT_SECRET')?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('Set JWT_SECRET to at least 32 random characters');
  }
  const keys = new Set([secret]);
  for (const name of [
    'FIREWALL_SERVICE_KEY',
    'INGEST_SERVICE_KEY',
    'AI_SERVICE_KEY',
    'FIREWALL_WEBHOOK_TOKEN',
  ]) {
    const key = config.get<string>(name)?.trim();
    if (!key) {
      if (
        name === 'FIREWALL_WEBHOOK_TOKEN' &&
        config.get<string>('FIREWALL_WEBHOOK_URL')
      ) {
        throw new Error(
          'FIREWALL_WEBHOOK_TOKEN is required for webhook delivery',
        );
      }
      continue;
    }
    if (key.length < 32 || keys.has(key)) {
      throw new Error(
        name + ' must be distinct and at least 32 random characters',
      );
    }
    keys.add(key);
  }
  return { secret };
}

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([User]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: jwtOptions,
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: JwtAuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}
