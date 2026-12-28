import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { parseAccessLine, buildSessions } from './access-log';
import { AiService } from './ai.service';
import { normalizeLogSource } from '../streams/streams.service';

const line = (time: string, ua = 'Browser') =>
  '192.0.2.10 - - [23/May/2026:' +
  time +
  ' +0700] "GET /cart?token=private HTTP/1.1" 200 1024 "-" "' +
  ua +
  '"';
const sample = parseAccessLine(line('13:00:00'))!;

describe('Access log pipeline', () => {
  it('observes time zone, status and strips query strings', () => {
    expect(sample.loggedAt.toISOString()).toBe('2026-05-23T06:00:00.000Z');
    expect(sample.path).toBe('/cart');
    expect(parseAccessLine('invalid')).toBeNull();
  });
  it('sorts events, splits at 30 minutes and separates user agents', () => {
    const sessions = buildSessions([
      parseAccessLine(line('13:31:00'))!,
      sample,
      parseAccessLine(line('13:01:00'))!,
      parseAccessLine(line('13:02:00', 'Crawler'))!,
    ]);
    expect(sessions).toHaveLength(3);
    expect(sessions[0].features).toMatchObject({
      visit_count: 2,
      session_duration: 60,
      requests_per_minute: 2,
      avg_click_interval: 60,
    });
    expect(sessions[1].features.is_headless).toBe(1);
  });
  it('keeps IP and raw text out of the prediction request and uses measured results', async () => {
    const request = jest.fn(() =>
      of({ data: { results: [{ is_bot: true }] } }),
    );
    const ai = new AiService(
      { request } as unknown as HttpService,
      new ConfigService(),
    );
    const response = await ai.analyzeRawLogs(
      [line('13:00:00'), line('13:01:00')].join('\n'),
    );
    expect(response.total).toBe(1);
    expect(response.bots_detected).toBe(1);
    expect(response.stats?.avgResponseSize).toBe(1);
    expect(JSON.stringify(request.mock.calls)).not.toMatch(
      /192\.0\.2\.10|private|Browser/,
    );
  });
  it('signals unavailable inference instead of substituting predictions', async () => {
    const ai = new AiService(
      {
        request: () => throwError(() => new Error('offline')),
      } as unknown as HttpService,
      new ConfigService(),
    );
    await expect(ai.analyzeEntries([sample])).rejects.toMatchObject({
      status: 503,
    });
  });
  it('only recognizes configured provider log paths', () => {
    const source =
      'https://www.pythonanywhere.com/user/app/files/var/log/app.access.log';
    expect(normalizeLogSource(source)).toBe(
      'https://www.pythonanywhere.com/api/v0/user/app/files/path/var/log/app.access.log',
    );
    for (const other of [
      'https://example.com/log',
      source + '?extra=1',
      source.replace('/var/log/', '/data/'),
    ])
      expect(() => normalizeLogSource(other)).toThrow();
  });
});
