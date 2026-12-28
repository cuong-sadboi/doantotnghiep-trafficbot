import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isAxiosError } from 'axios';
import {
  parseAccessLine,
  buildSessions,
  summarize,
  type LogEvent,
} from './access-log';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export class PredictDto {
  requests_per_minute: number;
  session_duration: number;
  unique_pages: number;
  avg_click_interval: number;
  is_headless: number;
  user_agent_length: number;
  visit_count: number;
}

export interface PredictResponse {
  label: number;
  is_bot: boolean;
  confidence: number;
  probabilities: {
    real_user: number;
    bot: number;
  };
}

@Injectable()
export class AiService {
  private readonly url: string;
  private readonly key?: string;
  constructor(
    private readonly http: HttpService,
    config: ConfigService,
  ) {
    this.key = config.get<string>('AI_SERVICE_KEY')?.trim();
    if (
      (this.key || config.get<string>('RENDER') === 'true') &&
      (!this.key || this.key.length < 32)
    ) {
      throw new Error('Set AI_SERVICE_KEY to at least 32 random characters');
    }
    this.url = config
      .get<string>('AI_SERVICE_URL', 'http://localhost:5000')
      .replace(/\/$/, '');
  }

  private async call<T>(path: string, data?: unknown): Promise<T> {
    try {
      const response = await firstValueFrom(
        this.http.request<T>({
          method: data === undefined ? 'GET' : 'POST',
          url: this.url + path,
          data,
          headers: this.key
            ? { Authorization: 'Bearer ' + this.key }
            : undefined,
          timeout: 75000,
          maxRedirects: 0,
        }),
      );
      return response.data;
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 400)
        throw new BadRequestException('Invalid session features');
      throw new ServiceUnavailableException('Prediction service unavailable');
    }
  }

  predict(data: PredictDto) {
    if (!data) throw new BadRequestException('Missing session features');
    const {
      requests_per_minute,
      session_duration,
      unique_pages,
      avg_click_interval,
      is_headless,
      user_agent_length,
      visit_count,
    } = data;
    return this.call<PredictResponse>('/predict', {
      requests_per_minute,
      session_duration,
      unique_pages,
      avg_click_interval,
      is_headless,
      user_agent_length,
      visit_count,
    });
  }

  getModelInfo() {
    return this.call<Record<string, unknown>>('/model/info');
  }

  analyzeRawLogs(logText: string) {
    if (
      typeof logText !== 'string' ||
      !logText.trim() ||
      Buffer.byteLength(logText) > 1024 * 1024
    )
      throw new BadRequestException(
        'Provide up to 1 MiB of combined access logs',
      );
    const entries = logText
      .split(/\r?\n/)
      .map(parseAccessLine)
      .filter((e): e is LogEvent => !!e);
    if (!entries.length)
      throw new BadRequestException('No valid combined access log lines');
    return this.analyzeEntries(entries);
  }

  async analyzeEntries(entries: LogEvent[]) {
    const sessions = buildSessions(entries);
    const results: Array<
      PredictResponse & {
        ip: string;
        visit_count: number;
        unique_pages: number;
      }
    > = [];
    for (let i = 0; i < sessions.length; i += 500) {
      const batch = sessions.slice(i, i + 500);
      const data = await this.call<{ results: PredictResponse[] }>(
        '/predict/batch',
        { sessions: batch.map((s) => s.features) },
      );
      if (
        !Array.isArray(data?.results) ||
        data.results.length !== batch.length ||
        data.results.some((row) => typeof row?.is_bot !== 'boolean')
      )
        throw new ServiceUnavailableException('Invalid prediction batch');
      batch.forEach(({ ip, features }, index) =>
        results.push({
          ...data.results[index],
          ip,
          visit_count: features.visit_count,
          unique_pages: features.unique_pages,
        }),
      );
    }
    return {
      results,
      total: results.length,
      bots_detected: results.filter((r) => r.is_bot).length,
      stats: entries.length ? summarize(entries) : null,
    };
  }
}
