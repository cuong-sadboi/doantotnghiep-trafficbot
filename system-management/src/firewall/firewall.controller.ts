import { Access } from '../auth/access';
import { isIP } from 'node:net';
import { BadRequestException } from '@nestjs/common';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { FirewallService } from './firewall.service';
import { FirewallAction } from './entities/blocked-ip.entity';

@Controller('firewall')
export class FirewallController {
  constructor(private readonly firewallService: FirewallService) {}

  @Get('delivery')
  delivery() {
    return this.firewallService.getDeliveryStatus();
  }

  @Post('delivery')
  retryDelivery() {
    return this.firewallService.retryDelivery();
  }

  @Get('rules')
  getRules() {
    return this.firewallService.getRules();
  }

  @Post('rules')
  createRule(
    @Body()
    body: {
      ip: string;
      action: FirewallAction;
      reason?: string;
      durationHours?: number;
      requestsPerMinute?: number;
    },
  ) {
    this.validateIp(body?.ip);
    if (
      !Object.values(FirewallAction).includes(body.action) ||
      (body.reason !== undefined &&
        (typeof body.reason !== 'string' || body.reason.length > 255)) ||
      (body.durationHours !== undefined &&
        (!Number.isFinite(body.durationHours) ||
          body.durationHours < 0 ||
          body.durationHours > 87600)) ||
      (body.requestsPerMinute !== undefined &&
        (!Number.isSafeInteger(body.requestsPerMinute) ||
          body.requestsPerMinute < 1 ||
          body.requestsPerMinute > 2147483647))
    ) {
      throw new BadRequestException('Invalid firewall rule');
    }
    return this.firewallService.createRule(
      body.ip,
      body.action,
      body.reason,
      body.durationHours,
      body.requestsPerMinute,
    );
  }

  @Delete('rules/:ip')
  deleteRule(@Param('ip') ip: string) {
    this.validateIp(ip);
    return this.firewallService.deleteRule(ip);
  }

  private validateIp(ip: unknown): void {
    if (typeof ip !== 'string' || !isIP(ip))
      throw new BadRequestException('Invalid IP address');
  }

  @Get('check')
  @Access('firewall-check')
  checkIp(@Query('ip') ip: string) {
    this.validateIp(ip);
    return this.firewallService.checkIp(ip);
  }
}
