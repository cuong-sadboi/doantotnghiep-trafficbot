import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { BlockedIp, FirewallAction } from './entities/blocked-ip.entity';

@Injectable()
export class FirewallService {
  private readonly logger = new Logger(FirewallService.name);

  constructor(
    @InjectRepository(BlockedIp)
    private readonly blockedIpRepository: Repository<BlockedIp>,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    const url = this.configService.get<string>('FIREWALL_WEBHOOK_URL')?.trim();
    const token = this.configService
      .get<string>('FIREWALL_WEBHOOK_TOKEN')
      ?.trim();
    if (!url && !token) return;
    if (url && URL.canParse(url) && token && /^[!-~]{32,}$/.test(token)) {
      const dest = new URL(url);
      if (
        dest.protocol === 'https:' &&
        !dest.username &&
        !dest.password &&
        !dest.hash
      ) {
        this.webhook = { url, token };
        this.status = 'pending';
        return;
      }
    }
    this.status = 'failed';
  }

  private readonly webhook?: { url: string; token: string };
  private status: 'disabled' | 'pending' | 'delivered' | 'failed' = 'disabled';
  private lastAttemptAt: string | null = null;
  private lastDeliveredAt: string | null = null;
  private syncing?: Promise<void>;
  private dirty = false;

  onModuleInit() {
    void this.syncRulesToWebhook();
  }

  getDeliveryStatus() {
    return {
      configured: !!this.webhook,
      status: this.status,
      lastAttemptAt: this.lastAttemptAt,
      lastDeliveredAt: this.lastDeliveredAt,
    };
  }

  async retryDelivery() {
    await this.syncRulesToWebhook();
    return this.getDeliveryStatus();
  }

  private syncRulesToWebhook(): Promise<void> {
    if (!this.webhook) return Promise.resolve();
    // Only one snapshot in flight. Changes during delivery require one new snapshot.
    this.dirty = true;
    this.status = 'pending';
    this.syncing ??= Promise.resolve().then(() => this.flush(this.webhook!));
    return this.syncing;
  }

  private async flush(webhook: { url: string; token: string }) {
    while (this.dirty) {
      this.dirty = false;
      this.lastAttemptAt = new Date().toISOString();
      try {
        const current = await this.blockedIpRepository.find({
          order: { createdAt: 'DESC' },
        });
        const now = new Date();
        const rules = current
          .filter((r) => !r.expiresAt || r.expiresAt > now)
          .map((r) => ({
            ip: r.ip,
            action: r.action,
            reason: r.reason,
            requestsPerMinute: r.requestsPerMinute,
            expiresAt: r.expiresAt?.toISOString() ?? null,
          }));
        const response = await firstValueFrom(
          this.httpService.post<{ success: boolean }>(
            webhook.url,
            { rules },
            {
              headers: {
                'Content-Type': 'application/json',
                'X-Firewall-Token': webhook.token,
              },
              timeout: 5000,
              maxRedirects: 0,
            },
          ),
        );
        if (response.data?.success !== true)
          throw new Error('Missing confirmation');
        this.lastDeliveredAt = new Date().toISOString();
        this.status = 'delivered';
      } catch {
        this.status = 'failed';
        this.logger.error(
          'Firewall snapshot was not acknowledged by the webhook',
        );
      }
      if (this.dirty) this.status = 'pending';
    }
    this.syncing = undefined;
  }

  async createRule(
    ip: string,
    action: FirewallAction,
    reason?: string,
    durationHours?: number,
    requestsPerMinute?: number,
  ): Promise<BlockedIp> {
    // Clean up expired rules first
    await this.cleanupExpiredRules();

    let expiresAt: Date | null = null;
    if (durationHours && durationHours > 0) {
      expiresAt = new Date();
      expiresAt.setTime(expiresAt.getTime() + durationHours * 60 * 60 * 1000);
    }

    let rule = await this.blockedIpRepository.findOne({ where: { ip } });
    if (rule) {
      rule.action = action;
      rule.reason = reason ?? rule.reason;
      rule.expiresAt = expiresAt;
      rule.requestsPerMinute =
        action === FirewallAction.RATE_LIMIT ? (requestsPerMinute ?? 60) : null;
    } else {
      rule = this.blockedIpRepository.create({
        ip,
        action,
        reason: reason ?? 'Manual block by admin',
        expiresAt,
        requestsPerMinute:
          action === FirewallAction.RATE_LIMIT
            ? (requestsPerMinute ?? 60)
            : null,
      });
    }

    const saved = await this.blockedIpRepository.save(rule);

    // Trigger background webhook sync
    void this.syncRulesToWebhook();

    return saved;
  }

  async getRules(): Promise<BlockedIp[]> {
    await this.cleanupExpiredRules();
    return this.blockedIpRepository.find({
      order: { createdAt: 'DESC' },
    });
  }

  async deleteRule(ip: string): Promise<boolean> {
    const result = await this.blockedIpRepository.delete({ ip });
    const affected = (result.affected ?? 0) > 0;
    if (affected) {
      // Trigger background webhook sync
      void this.syncRulesToWebhook();
    }
    return affected;
  }

  async checkIp(ip: string): Promise<{
    blocked: boolean;
    action: FirewallAction | null;
    reason: string | null;
    requestsPerMinute: number | null;
    expiresAt: Date | null;
  }> {
    const rule = await this.blockedIpRepository.findOne({ where: { ip } });
    if (!rule) {
      return {
        blocked: false,
        action: null,
        reason: null,
        requestsPerMinute: null,
        expiresAt: null,
      };
    }

    const now = new Date();
    if (rule.expiresAt && rule.expiresAt <= now) {
      // The expiry predicate also protects rules renewed since the preceding read.
      void this.cleanupExpiredRules();
      return {
        blocked: false,
        action: null,
        reason: null,
        requestsPerMinute: null,
        expiresAt: null,
      };
    }

    return {
      blocked: true,
      action: rule.action,
      reason: rule.reason ?? null,
      requestsPerMinute: rule.requestsPerMinute ?? null,
      expiresAt: rule.expiresAt ?? null,
    };
  }

  private async cleanupExpiredRules(): Promise<void> {
    try {
      const now = new Date();
      const result = await this.blockedIpRepository.delete({
        expiresAt: LessThanOrEqual(now),
      });
      if (result.affected && result.affected > 0) {
        this.logger.log(
          `Cleaned up ${result.affected} expired firewall rules.`,
        );
        // Trigger background webhook sync
        void this.syncRulesToWebhook();
      }
    } catch {
      this.logger.error('Error cleaning up expired rules');
    }
  }
}
