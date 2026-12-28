import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThanOrEqual, Between, LessThanOrEqual } from 'typeorm';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { gunzipSync } from 'zlib';
import { StreamLogEntry } from './entities/stream-log-entry.entity';
import { StreamIngestState } from './entities/stream-ingest-state.entity';
import { FirewallService } from '../firewall/firewall.service';
import { FirewallAction } from '../firewall/entities/blocked-ip.entity';

import { BadRequestException, ConflictException } from '@nestjs/common';
import type { FindManyOptions, FindOptionsWhere } from 'typeorm';
import { AiService } from '../ai-service/ai.service';
import { parseAccessLine } from '../ai-service/access-log';

export function normalizeLogSource(raw: string) {
  if (typeof raw !== 'string' || raw.length > 2048)
    throw new BadRequestException('Invalid source URL');
  const match =
    /^https:\/\/www\.pythonanywhere\.com\/(?:api\/v0\/user\/([A-Za-z0-9_-]+)\/files\/path|user\/([A-Za-z0-9_-]+)\/files)\/var\/log\/([a-zA-Z0-9_.-]+\.log(?:\.\d+)?(?:\.gz)?)$/.exec(
      raw,
    );
  if (!match)
    throw new BadRequestException(
      'Use a PythonAnywhere HTTPS access log under /var/log/',
    );
  return (
    'https://www.pythonanywhere.com/api/v0/user/' +
    (match[1] ?? match[2]) +
    '/files/path/var/log/' +
    match[3]
  );
}

@Injectable()
export class StreamsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StreamsService.name);
  private intervalId: NodeJS.Timeout | null = null;
  private isPolling = false;
  private sourceKey: string;
  private sourceUrl: string;
  private apiToken: string;
  private ml: {
    analyzedAt: string;
    total: number;
    bots_detected: number;
    requestCount: number;
  } | null = null;
  private revision = 0;
  private readonly pollIntervalMs: number;

  constructor(
    @InjectRepository(StreamLogEntry)
    private readonly entryRepository: Repository<StreamLogEntry>,
    @InjectRepository(StreamIngestState)
    private readonly stateRepository: Repository<StreamIngestState>,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly firewallService: FirewallService,
    private readonly ai: AiService,
  ) {
    this.sourceKey =
      this.configService.get<string>('STREAM_SOURCE_KEY') ?? 'pythonanywhere';
    this.sourceUrl = this.configService.get<string>('STREAM_SOURCE_URL') ?? '';
    this.apiToken = this.configService.get<string>('STREAM_API_TOKEN') ?? '';
    this.pollIntervalMs = Number(
      this.configService.get<string>('STREAM_POLL_INTERVAL_MS') ?? 60000,
    );
    if (!Number.isFinite(this.pollIntervalMs) || this.pollIntervalMs < 5000)
      throw new Error('STREAM_POLL_INTERVAL_MS must be at least 5000');
    if (this.sourceUrl) normalizeLogSource(this.sourceUrl);
  }

  async updateConfig(
    sourceUrl: string,
    apiToken: string,
    sourceKey = this.sourceKey,
    ddosEnabled?: boolean,
    ddosThreshold?: number,
    ddosLimitRpm?: number,
    ddosLimitDuration?: number,
  ) {
    normalizeLogSource(sourceUrl);
    if (typeof sourceKey !== 'string' || !/^[\w.-]{1,64}$/.test(sourceKey))
      throw new BadRequestException('Invalid source key');
    if (this.isPolling)
      throw new ConflictException('Stream busy, retry shortly');
    if (apiToken !== undefined && typeof apiToken !== 'string')
      throw new BadRequestException('Invalid token');
    const token = apiToken?.trim() || this.apiToken;
    if (!token || /[\s\r\n]/.test(token) || token.length > 256)
      throw new BadRequestException('Specify a valid token');
    if (ddosEnabled !== undefined && typeof ddosEnabled !== 'boolean')
      throw new BadRequestException('Invalid protection flag');
    for (const limit of [ddosThreshold, ddosLimitRpm, ddosLimitDuration]) {
      if (
        limit !== undefined &&
        (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1000000)
      )
        throw new BadRequestException('Invalid rate limit');
    }
    this.isPolling = true;
    try {
      const existing = await this.stateRepository.findOne({
        where: { sourceKey },
      });
      const state = existing ?? this.stateRepository.create({ sourceKey });
      if (state.sourceUrl !== sourceUrl) {
        state.lastByteOffset = 0;
        state.lastPartialLine = null;
      }
      state.sourceUrl = sourceUrl;
      state.apiToken = null;
      if (ddosEnabled !== undefined) state.ddosEnabled = ddosEnabled;
      if (ddosThreshold !== undefined) state.ddosThreshold = ddosThreshold;
      if (ddosLimitRpm !== undefined) state.ddosLimitRpm = ddosLimitRpm;
      if (ddosLimitDuration !== undefined)
        state.ddosLimitDuration = ddosLimitDuration;
      await this.stateRepository.save(state);
      this.sourceKey = sourceKey;
      this.sourceUrl = sourceUrl;
      this.apiToken = token;
      this.revision++;
      this.ml = null;
    } finally {
      this.isPolling = false;
    }
    if (this.intervalId) clearInterval(this.intervalId);
    this.onModuleInit();
    return { success: true };
  }

  onModuleInit() {
    if (!this.sourceUrl || !this.apiToken) {
      this.logger.warn(
        'Stream polling disabled: STREAM_SOURCE_URL or STREAM_API_TOKEN missing.',
      );
      return;
    }

    void this.pollOnce();
    this.intervalId = setInterval(
      () => void this.pollOnce(),
      this.pollIntervalMs,
    );
  }

  onModuleDestroy() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }
  }

  async getEntries(
    limit = 200,
    offset = 0,
    timeframe?: string,
    startDate?: string,
    endDate?: string,
  ) {
    if (
      !Number.isSafeInteger(limit) ||
      !Number.isSafeInteger(offset) ||
      [startDate, endDate].some((v) => v && !Number.isFinite(Date.parse(v)))
    )
      throw new BadRequestException('Invalid pagination or date range');
    let whereClause: FindOptionsWhere<StreamLogEntry> = {};

    if (startDate || endDate) {
      const start = startDate ? new Date(startDate) : null;
      const end = endDate ? new Date(endDate) : null;

      if (start && end) {
        whereClause.loggedAt = Between(start, end);
      } else if (start) {
        whereClause.loggedAt = MoreThanOrEqual(start);
      } else if (end) {
        whereClause.loggedAt = LessThanOrEqual(end);
      }
    } else if (timeframe) {
      let startDate = new Date();

      if (timeframe === 'day') {
        startDate.setHours(0, 0, 0, 0);
      } else if (timeframe === 'week') {
        const day = startDate.getDay();
        const diff = startDate.getDate() - day + (day === 0 ? -6 : 1);
        startDate = new Date(startDate.setDate(diff));
        startDate.setHours(0, 0, 0, 0);
      } else if (timeframe === 'month') {
        startDate.setDate(1);
        startDate.setHours(0, 0, 0, 0);
      } else if (timeframe === 'year') {
        startDate.setMonth(0, 1);
        startDate.setHours(0, 0, 0, 0);
      }

      whereClause = {
        loggedAt: MoreThanOrEqual(startDate),
      };
    }

    const findOptions: FindManyOptions<StreamLogEntry> = {
      where: { ...whereClause, sourceKey: this.sourceKey },
      take: 10000,
      order: { loggedAt: 'DESC', id: 'DESC' },
    };

    if (!timeframe && !startDate && !endDate) {
      findOptions.take = Math.min(Math.max(limit, 1), 10000);
      findOptions.skip = Math.max(offset, 0);
    }

    return this.entryRepository.find(findOptions);
  }

  async getStatus() {
    const state = await this.stateRepository.findOne({
      where: { sourceKey: this.sourceKey },
    });
    return {
      sourceKey: this.sourceKey,
      sourceUrl: this.sourceUrl,
      tokenConfigured: Boolean(this.apiToken),
      ml: this.ml,
      lastByteOffset: state?.lastByteOffset ?? 0,
      updatedAt: state?.updatedAt ?? null,
      ddosEnabled: state?.ddosEnabled ?? false,
      ddosThreshold: state?.ddosThreshold ?? 100,
      ddosLimitRpm: state?.ddosLimitRpm ?? 60,
      ddosLimitDuration: state?.ddosLimitDuration ?? 24,
    };
  }

  async sync() {
    await this.pollOnce();
    return this.getStatus();
  }

  private async pollOnce() {
    if (this.isPolling || !this.sourceUrl || !this.apiToken) return;
    this.isPolling = true;

    try {
      const content = await this.fetchLogContent();
      if (!content) return;

      const buffer = Buffer.from(content, 'utf8');
      const currentBytes = buffer.length;

      const state = await this.getOrCreateState();
      let startOffset = state.lastByteOffset ?? 0;

      if (state.sourceUrl !== this.sourceUrl) {
        startOffset = 0;
        state.lastPartialLine = null;
        state.sourceUrl = this.sourceUrl;
      }

      if (currentBytes < startOffset) {
        startOffset = 0;
        state.lastPartialLine = null;
      }

      if (currentBytes === startOffset) {
        await this.stateRepository.update(
          { sourceKey: this.sourceKey },
          { updatedAt: new Date() },
        );
        return;
      }

      // Keep only a byte offset. A partial line can contain credentials.
      // Old cursors may include bytes from a line that was never committed.
      if (state.lastPartialLine) {
        startOffset = Math.max(
          0,
          startOffset - Buffer.byteLength(state.lastPartialLine),
        );
      }
      const complete = buffer.lastIndexOf(10) + 1;
      if (complete <= startOffset) return;
      const lines = buffer
        .subarray(startOffset, complete)
        .toString('utf8')
        .split(/\r?\n/);

      const entries = lines
        .map((line) => this.parseLine(line))
        .filter((entry): entry is StreamLogEntry => Boolean(entry))
        .map((entry) => ({ ...entry, sourceKey: this.sourceKey }));

      if (entries.length > 0) {
        await this.entryRepository.save(entries, { chunk: 250 });
      }

      await this.stateRepository.save({
        ...state,
        apiToken: null,
        sourceUrl: this.sourceUrl,
        lastByteOffset: complete,
        lastPartialLine: null,
      });
      if (entries.length) await this.afterIngest(entries);
    } catch {
      this.logger.error('Stream poll failed');
    } finally {
      this.isPolling = false;
    }
  }

  private async fetchLogContent(): Promise<string | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<ArrayBuffer>(normalizeLogSource(this.sourceUrl), {
          responseType: 'arraybuffer',
          timeout: 12000,
          maxRedirects: 0,
          maxContentLength: 8 * 1024 * 1024,
          headers: { Authorization: 'Token ' + this.apiToken },
        }),
      );
      const bytes = Buffer.from(response.data);
      return (
        this.sourceUrl.endsWith('.gz')
          ? gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 })
          : bytes
      ).toString('utf8');
    } catch {
      this.logger.error('Unable to load configured access log');
      return null;
    }
  }

  private parseLine(line: string) {
    const event = parseAccessLine(line);
    if (!event) return null;
    return this.entryRepository.create({
      ...event,
      sourceKey: this.sourceKey,
      rawLine: '',
    });
  }

  async ingest(logText: string) {
    if (
      typeof logText !== 'string' ||
      !logText.trim() ||
      Buffer.byteLength(logText) > 40960
    )
      throw new BadRequestException('Invalid access log batch');
    const lines = logText.trim().split(/\r?\n/);
    if (lines.length > 500) throw new BadRequestException('Limit 500 lines');
    const entries = lines.map((line) => {
      const entry = this.parseLine(line);
      if (!entry) throw new BadRequestException('Malformed combined log');
      return entry;
    });
    await this.entryRepository.save(entries, { chunk: 250 });
    await this.afterIngest(entries);
    return { accepted: entries.length };
  }

  private async afterIngest(entries: StreamLogEntry[]) {
    const key = entries[0].sourceKey;
    if (key !== this.sourceKey) return;
    const revision = ++this.revision;
    this.ml = null;
    await this.detectDdosAndAutoLimit(entries);
    try {
      const recent = await this.entryRepository.find({
        where: { sourceKey: key },
        order: { loggedAt: 'DESC', id: 'DESC' },
        take: 500,
      });
      if (!recent.length) return;
      const { total, bots_detected } = await this.ai.analyzeEntries(recent);
      if (revision === this.revision)
        this.ml = {
          analyzedAt: new Date().toISOString(),
          total,
          bots_detected,
          requestCount: recent.length,
        };
    } catch {
      this.logger.warn('ML unavailable, log entries retained');
    }
  }

  private async getOrCreateState(): Promise<StreamIngestState> {
    const existing = await this.stateRepository.findOne({
      where: { sourceKey: this.sourceKey },
    });
    if (existing) return existing;

    const created = this.stateRepository.create({
      sourceKey: this.sourceKey,
      sourceUrl: this.sourceUrl,
      lastByteOffset: 0,
      lastPartialLine: null,
    });

    return this.stateRepository.save(created);
  }

  private async detectDdosAndAutoLimit(newEntries: StreamLogEntry[]) {
    try {
      const state = await this.getOrCreateState();
      if (!state.ddosEnabled) {
        return;
      }

      const uniqueIps = Array.from(new Set(newEntries.map((e) => e.ip)));
      const ddosThreshold = state.ddosThreshold ?? 100;
      const autoLimitRpm = state.ddosLimitRpm ?? 60;
      const autoLimitDuration = state.ddosLimitDuration ?? 24;

      // Find the latest timestamp in the new batch as reference time
      const referenceTime = newEntries.reduce(
        (max, entry) =>
          entry.loggedAt.getTime() > max.getTime() ? entry.loggedAt : max,
        newEntries[0].loggedAt,
      );
      if (Math.abs(Date.now() - referenceTime.getTime()) > 60000) return;
      const oneMinuteAgo = new Date(referenceTime.getTime() - 60 * 1000);

      for (const ip of uniqueIps) {
        // Count requests from this IP in the last minute relative to referenceTime
        const count = await this.entryRepository.count({
          where: {
            ip,
            sourceKey: newEntries[0].sourceKey,
            loggedAt: Between(oneMinuteAgo, referenceTime),
          },
        });

        if (count > ddosThreshold) {
          this.logger.warn(
            `DDoS signature detected for IP ${ip}: ${count} requests in the last minute (Threshold: ${ddosThreshold}). Automatically applying Rate Limit.`,
          );

          try {
            const isBlocked = await this.firewallService.checkIp(ip);
            if (!isBlocked.blocked) {
              await this.firewallService.createRule(
                ip,
                FirewallAction.RATE_LIMIT,
                `Auto DDoS protection: ${count} req/min (Threshold: ${ddosThreshold})`,
                autoLimitDuration,
                autoLimitRpm,
              );
              this.logger.log(
                `Successfully applied auto rate-limit rule for IP ${ip} (${autoLimitRpm} RPM, ${autoLimitDuration}h)`,
              );
            }
          } catch {
            this.logger.error('Failed to apply auto rate-limit rule');
          }
        }
      }
    } catch {
      this.logger.error('Rate-limit detection failed');
    }
  }
}
