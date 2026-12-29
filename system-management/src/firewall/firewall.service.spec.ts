import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { of, Subject, throwError } from 'rxjs';
import type { Repository } from 'typeorm';
import { FirewallService } from './firewall.service';
import { BlockedIp, FirewallAction } from './entities/blocked-ip.entity';

const token = 't'.repeat(32);
const url = 'https://client.example.test/firewall/webhook/';
const ack = { data: { success: true } };

function fixture(destination = url, key = token) {
  const settings: Record<string, string> = {
    FIREWALL_WEBHOOK_URL: destination,
    FIREWALL_WEBHOOK_TOKEN: key,
  };
  const repository = {
    find: jest.fn<Promise<Partial<BlockedIp>[]>, []>().mockResolvedValue([]),
    findOne: jest.fn<Promise<Partial<BlockedIp>>, []>(),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const post = jest.fn().mockReturnValue(of(ack));
  const service = new FirewallService(
    repository as unknown as Repository<BlockedIp>,
    { post } as unknown as HttpService,
    { get: (name: string) => settings[name] } as unknown as ConfigService,
  );
  return { post, repository, service };
}

describe('Firewall delivery', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['', '', 'disabled'],
    ['http://example.test/hook', token, 'failed'],
    [url, 'short', 'failed'],
  ])('refuses invalid or disabled delivery (%#)', async (dest, key, status) => {
    const { service, post } = fixture(dest, key);
    expect(await service.retryDelivery()).toMatchObject({
      configured: false,
      status,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('sends active rules with a deadline and requires acknowledgement', async () => {
    const { service, post, repository } = fixture();
    const expiresAt = new Date(Date.now() + 60000);
    const active = { ip: '192.0.2.1', action: FirewallAction.BLOCK, expiresAt };
    repository.find.mockResolvedValue([
      active,
      { ...active, expiresAt: new Date(0) },
    ]);
    const status = await service.retryDelivery();
    expect(post).toHaveBeenCalledWith(
      url,
      {
        rules: [{ ...active, expiresAt: expiresAt.toISOString() }],
      },
      expect.objectContaining({
        maxRedirects: 0,
        headers: expect.objectContaining({
          'X-Firewall-Token': token,
        }) as unknown,
      }),
    );
    expect(status).toMatchObject({ configured: true, status: 'delivered' });
    expect(status.lastDeliveredAt).toBeTruthy();
    expect(JSON.stringify(status)).not.toContain(token);
    expect(JSON.stringify(status)).not.toContain(url);
  });

  it('reports failures without losing the last delivery time and accepts manual retries', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, post } = fixture();
    const { lastDeliveredAt } = await service.retryDelivery();
    post
      .mockReturnValueOnce(throwError(() => new Error('offline')))
      .mockReturnValueOnce(of({ data: '<html>' }));
    expect(await service.retryDelivery()).toMatchObject({
      status: 'failed',
      lastDeliveredAt,
    });
    expect(await service.retryDelivery()).toMatchObject({
      status: 'failed',
      lastDeliveredAt,
    });
    expect(await service.retryDelivery()).toMatchObject({
      status: 'delivered',
    });
  });

  it('serializes delivery and coalesces concurrent updates into one fresh snapshot', async () => {
    const { service, post } = fixture();
    const first = new Subject<typeof ack>();
    post.mockReturnValueOnce(first);
    service.onModuleInit();
    await new Promise((resolve) => setImmediate(resolve));
    expect(post).toHaveBeenCalledTimes(1);
    await service.deleteRule('192.0.2.1');
    const pending = service.retryDelivery();
    expect(service.getDeliveryStatus().status).toBe('pending');
    expect(post).toHaveBeenCalledTimes(1);
    first.next(ack);
    expect(await pending).toMatchObject({ status: 'delivered' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('does not enforce an expired rule while waiting for cleanup', async () => {
    const { service, repository } = fixture('', '');
    repository.findOne.mockResolvedValue({ expiresAt: new Date(0) });
    expect(await service.checkIp('192.0.2.1')).toMatchObject({
      blocked: false,
    });
    expect(repository.delete).toHaveBeenCalledTimes(1);
  });
});
