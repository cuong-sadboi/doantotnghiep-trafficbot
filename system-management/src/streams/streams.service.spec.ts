import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { gzipSync } from 'node:zlib';
import { of, throwError } from 'rxjs';
import { Repository } from 'typeorm';
import { AiService } from '../ai-service/ai.service';
import { FirewallService } from '../firewall/firewall.service';
import { StreamIngestState } from './entities/stream-ingest-state.entity';
import { StreamLogEntry } from './entities/stream-log-entry.entity';
import { StreamsService } from './streams.service';

const url =
  'https://www.pythonanywhere.com/user/app/files/var/log/app.access.log';
const line =
  '192.0.2.10 - - [23/May/2026:13:00:00 +0700] "GET /cart?private=1 HTTP/1.1" 200 1024 "-" "Bröwser"';
const reply = (text: string | Buffer) =>
  of({ status: 200, data: Buffer.from(text) });
function setup(sourceUrl = url) {
  let state: Partial<StreamIngestState> | null = null;
  const rows: StreamLogEntry[] = [];
  const persist = jest.fn((patch: Partial<StreamIngestState>) => {
    state = { ...state, ...patch };
    return Promise.resolve(state);
  });
  const manager = {
    findOne: () => Promise.resolve(state),
    save: (
      table: unknown,
      patch: Partial<StreamIngestState> | StreamLogEntry[],
    ) => {
      if (table === StreamLogEntry && Array.isArray(patch)) rows.push(...patch);
      else if (!Array.isArray(patch)) return persist(patch);
      return Promise.resolve();
    },
  };
  const transaction = jest.fn(
    (fn: (m: typeof manager) => Promise<StreamLogEntry[]>) => fn(manager),
  );
  const states = {
    findOne: manager.findOne,
    save: persist,
    create: (patch: Partial<StreamIngestState>) => patch,
    manager: { transaction },
  };
  const get = jest.fn(() => reply(''));
  const entries = {
    create: (entry: StreamLogEntry) => entry,
    find: () => Promise.resolve(rows),
  };
  const env = {
    STREAM_SOURCE_KEY: 'site',
    STREAM_SOURCE_URL: sourceUrl,
    STREAM_API_TOKEN: sourceUrl ? 'env-key' : '',
    STREAM_POLL_INTERVAL_MS: '5000',
  };
  const service = new StreamsService(
    entries as unknown as Repository<StreamLogEntry>,
    states as unknown as Repository<StreamIngestState>,
    { get } as unknown as HttpService,
    new ConfigService(env),
    {} as FirewallService,
    {
      analyzeEntries: () => Promise.resolve({ total: 1, bots_detected: 0 }),
    } as unknown as AiService,
  );
  return { service, rows, get, persist, transaction };
}

describe('stream polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  it('updates collector thresholds without activating polling', async () => {
    const { service, get } = setup('');
    await expect(service.sync()).rejects.toMatchObject({ status: 400 });
    await service.updateConfig('', undefined, 'site', true, 50, 30, 1);
    expect(await service.getStatus()).toMatchObject({
      ddosEnabled: true,
      ddosThreshold: 50,
      ddosLimitRpm: 30,
      ddosLimitDuration: 1,
      tokenConfigured: false,
    });
    await expect(
      service.updateConfig('', undefined, 'other', true),
    ).rejects.toMatchObject({ status: 400 });
    expect(get).not.toHaveBeenCalled();
  });
  it('rejects overlapping sync and releases lock after a failure', async () => {
    const { service, get, transaction } = setup();
    get.mockReturnValueOnce(
      throwError(() => new Error('upstream unavailable')),
    );
    const failed = service.sync();
    await expect(service.sync()).rejects.toMatchObject({ status: 409 });
    await expect(failed).rejects.toMatchObject({ status: 502 });
    transaction.mockRejectedValueOnce(new Error('offline'));
    await expect(service.sync()).rejects.toMatchObject({ status: 503 });
    await expect(service.sync()).resolves.toMatchObject({ sourceUrl: url });
  });
  it('never forwards saved credentials to another URL or key', async () => {
    const { service, get, persist } = setup();
    await expect(service.updateConfig(url + '.1')).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.updateConfig(url, undefined, 'another'),
    ).rejects.toMatchObject({ status: 400 });
    expect(get).not.toHaveBeenCalled();
    get.mockReturnValueOnce(throwError(() => new Error('bad source')));
    await expect(
      service.updateConfig(url + '.1', 'new-key'),
    ).rejects.toMatchObject({ status: 502 });
    expect((await service.getStatus()).sourceUrl).toBe(url);
    await service.updateConfig(url);
    expect(get).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/v0/user/app/'),
      expect.objectContaining({
        headers: { Authorization: 'Token env-key' },
        maxRedirects: 0,
      }),
    );
    expect(JSON.stringify(persist.mock.calls)).not.toContain('env-key');
    service.onModuleDestroy();
  });
  it('resumes polling from environment and retries a failed request with a single timer', async () => {
    const { service, get } = setup();
    get.mockReturnValueOnce(throwError(() => new Error('transient')));
    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(5000);
    expect(get).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(5000);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('handles incomplete UTF-8 records, repeated polls and truncation without storing partial logs', async () => {
    const { service, get, rows, persist } = setup();
    const data = Buffer.from(line + '\n' + line + '\n');
    get
      .mockReturnValueOnce(reply(data.subarray(0, data.lastIndexOf('ö') + 1)))
      .mockReturnValueOnce(reply(data))
      .mockReturnValueOnce(reply(data))
      .mockReturnValueOnce(reply(''))
      .mockReturnValueOnce(reply(line + '\n'));
    expect((await service.sync()).lastByteOffset).toBe(
      Buffer.byteLength(line + '\n'),
    );
    await service.sync();
    await service.sync();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      path: '/cart',
      userAgent: 'Bröwser',
      rawLine: '',
    });
    expect((await service.sync()).lastByteOffset).toBe(0);
    await service.sync();
    expect(rows).toHaveLength(3);
    expect(JSON.stringify(persist.mock.calls)).not.toContain('private');
  });
  it('reads the final record in a compressed archive without a trailing newline', async () => {
    const { service, get, rows } = setup(url + '.1.gz');
    get.mockReturnValueOnce(reply(gzipSync(line)));
    await service.sync();
    expect(rows).toHaveLength(1);
  });
});
