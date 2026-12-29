import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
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
    this.apiToken =
      this.configService.get<string>('STREAM_API_TOKEN')?.trim() ?? '';
    this.pollIntervalMs = Number(
      this.configService.get<string>('STREAM_POLL_INTERVAL_MS') ?? 60000,
    );
    if (
      !Number.isSafeInteger(this.pollIntervalMs) ||
      this.pollIntervalMs < 5000 ||
      this.pollIntervalMs > 2147483647
    )
      throw new Error(
        'STREAM_POLL_INTERVAL_MS must be between 5000 and 2147483647',
      );
    if (this.sourceUrl) normalizeLogSource(this.sourceUrl);
  }

  async updateConfig(
    sourceUrl: string,
    apiToken?: string,
    sourceKey = this.sourceKey,
    ddosEnabled?: boolean,
    ddosThreshold?: number,
    ddosLimitRpm?: number,
    ddosLimitDuration?: number,
  ) {
    if (this.isPolling)
      throw new ConflictException('Stream busy, retry shortly');
    if (typeof sourceKey !== 'string' || !/^[\w.-]{1,64}$/.test(sourceKey))
      throw new BadRequestException('Invalid source key');
    if (apiToken !== undefined && typeof apiToken !== 'string')
      throw new BadRequestException('Invalid token');

    const limits = {
      ddosEnabled,
      ddosThreshold,
      ddosLimitRpm,
      ddosLimitDuration,
    };
    if (ddosEnabled !== undefined && typeof ddosEnabled !== 'boolean')
      throw new BadRequestException('Invalid protection flag');
    for (const limit of [ddosThreshold, ddosLimitRpm, ddosLimitDuration]) {
      if (
        limit !== undefined &&
        (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1000000)
      )
        throw new BadRequestException('Invalid rate limit');
    }

    // Limits-only changes must not switch sources or interrupt polling.
    if (sourceUrl === '' && !apiToken?.trim()) {
      if (
        sourceKey !== this.sourceKey ||
        Object.values(limits).every((v) => v === undefined)
      )
        throw new BadRequestException('Provide limits for the current stream');
      this.isPolling = true;
      try {
        const state = await this.getOrCreateState();
        await this.stateRepository.save({
          ...state,
          ...limits,
          apiToken: null,
        });
      } finally {
        this.isPolling = false;
      }
      return { success: true };
    }

    const url = normalizeLogSource(sourceUrl);
    const sameSource =
      sourceKey === this.sourceKey &&
      !!this.sourceUrl &&
      normalizeLogSource(this.sourceUrl) === url;
    const token = apiToken?.trim() || (sameSource ? this.apiToken : '');
    if (!token || /\s/.test(token) || token.length > 256)
      throw new BadRequestException('Specify a valid token for this source');

    this.isPolling = true;
    try {
      // Test the proposed credentials before replacing a working configuration.
      const entries = await this.pullSource(
        sourceKey,
        sourceUrl,
        token,
        limits,
      );
      this.sourceKey = sourceKey;
      this.sourceUrl = sourceUrl;
      this.apiToken = token;
      if (!sameSource) {
        this.revision++;
        this.ml = null;
      }
      if (entries.length) await this.afterIngest(entries);
      this.startTimer();
      return { success: true };
    } finally {
      this.isPolling = false;
    }
  }

  onModuleInit() {
    if (!this.sourceUrl || !this.apiToken) {
      this.logger.warn(
        'Stream polling disabled: STREAM_SOURCE_URL or STREAM_API_TOKEN missing.',
      );
      return;
    }
    this.startTimer();
    this.pollInBackground();
  }

  private startTimer() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = setInterval(
      () => this.pollInBackground(),
      this.pollIntervalMs,
    );
  }

  private pollInBackground() {
    if (this.isPolling) return;
    void this.pollOnce().catch(() => this.logger.error('Stream poll failed'));
  }

  onModuleDestroy() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = null;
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
    if (this.isPolling)
      throw new ConflictException('Stream busy, retry shortly');
    if (!this.sourceUrl || !this.apiToken)
      throw new BadRequestException(
        'Configure a source and token before syncing',
      );
    this.isPolling = true;
    try {
      const entries = await this.pullSource(
        this.sourceKey,
        this.sourceUrl,
        this.apiToken,
      );
      if (entries.length) await this.afterIngest(entries);
    } finally {
      this.isPolling = false;
    }
  }

  private async pullSource(
    sourceKey: string,
    sourceUrl: string,
    token: string,
    limits: Partial<
      Pick<
        StreamIngestState,
        'ddosEnabled' | 'ddosThreshold' | 'ddosLimitRpm' | 'ddosLimitDuration'
      >
    > = {},
  ) {
    const buffer = await this.fetchLogContent(sourceUrl, token);
    try {
      // Commit the cursor together with the parsed rows so a failed save cannot
      // duplicate those rows on the next poll.
      return await this.stateRepository.manager.transaction(async (manager) => {
        const state = await manager.findOne(StreamIngestState, {
          where: { sourceKey },
          lock: { mode: 'pessimistic_write' },
        });
        let offset = state?.lastByteOffset ?? 0;
        if (!state || state.sourceUrl !== sourceUrl || buffer.length < offset) {
          offset = 0;
        } else if (state.lastPartialLine) {
          // Migrate old cursors without persisting sensitive partial lines.
          offset = Math.max(
            0,
            offset - Buffer.byteLength(state.lastPartialLine),
          );
        }
        const end = sourceUrl.endsWith('.gz')
          ? buffer.length
          : buffer.lastIndexOf(10) + 1;
        const entries: StreamLogEntry[] = [];
        if (end > offset) {
          for (const line of buffer
            .subarray(offset, end)
            .toString('utf8')
            .split(/\r?\n/)) {
            const entry = this.parseLine(line, sourceKey);
            if (entry) entries.push(entry);
          }
          if (entries.length)
            await manager.save(StreamLogEntry, entries, { chunk: 250 });
        }
        await manager.save(StreamIngestState, {
          ...limits,
          sourceKey,
          sourceUrl,
          apiToken: null,
          lastByteOffset: end,
          lastPartialLine: null,
          updatedAt: new Date(),
        });
        return entries;
      });
    } catch {
      throw new ServiceUnavailableException('Unable to persist the stream');
    }
  }

  private async fetchLogContent(
    sourceUrl: string,
    token: string,
  ): Promise<Buffer> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<ArrayBuffer>(normalizeLogSource(sourceUrl), {
          responseType: 'arraybuffer',
          timeout: 12000,
          maxRedirects: 0,
          maxContentLength: 8 * 1024 * 1024,
          headers: { Authorization: 'Token ' + token },
        }),
      );
      const mime = response.headers?.['content-type'];
      if (
        response.status !== 200 ||
        (typeof mime === 'string' && /text\/html/i.test(mime))
      )
        throw new Error('Unexpected log response');
      const bytes = Buffer.from(response.data);
      return sourceUrl.endsWith('.gz')
        ? gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 })
        : bytes;
    } catch {
      throw new BadGatewayException('Unable to load configured access log');
    }
  }

  private parseLine(line: string, sourceKey = this.sourceKey) {
    const event = parseAccessLine(line);
    if (!event) return null;
    return this.entryRepository.create({
      ...event,
      sourceKey,
      rawLine: '',
    });
  }

  importBatch(logText: string, sourceKey: string) {
    if (this.isPolling || sourceKey !== this.sourceKey)
      throw new ConflictException('Source busy or changed, refresh first');
    return this.ingest(logText);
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
