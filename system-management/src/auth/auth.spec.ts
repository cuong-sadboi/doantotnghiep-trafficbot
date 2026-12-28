import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { User, UserProvider } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { jwtOptions } from './auth.module';

const id = '392a106d-bffd-42c6-bf5f-593e88aa2ad7';
const config = (env: Record<string, string | undefined>) =>
  ({ get: (name: string) => env[name] }) as unknown as ConfigService;

describe('Authentication configuration', () => {
  const JWT_SECRET = 'j'.repeat(32);
  it.each([
    {},
    { JWT_SECRET: 'short' },
    { JWT_SECRET, FIREWALL_SERVICE_KEY: JWT_SECRET },
    {
      JWT_SECRET,
      INGEST_SERVICE_KEY: 'a'.repeat(32),
      FIREWALL_SERVICE_KEY: 'a'.repeat(32),
    },
    {
      JWT_SECRET,
      FIREWALL_WEBHOOK_URL: 'https://example.org/hook',
      FIREWALL_WEBHOOK_TOKEN: '',
    },
  ])('refuses missing, short or reused credentials (%#)', (settings) => {
    expect(() => jwtOptions(config(settings))).toThrow();
  });
  it('allows optional features to stay off', () => {
    expect(jwtOptions(config({ JWT_SECRET }))).toEqual({ secret: JWT_SECRET });
  });
});

describe('AuthService', () => {
  const record = {
    id,
    email: 'viewer@example.org',
    name: 'Viewer',
    isActive: true,
    provider: UserProvider.LOCAL,
    passwordHash: 'never return',
    googleId: 'private',
  };
  const findOne = jest.fn<Promise<User | null>, []>();
  const save = jest.fn<Promise<User>, [Partial<User>]>();
  const repository = { findOne, save } as unknown as Repository<User>;
  const auth = new AuthService(
    repository,
    new JwtService({ secret: 'j'.repeat(32) }),
    config({ ADMIN_USER_IDS: id }),
  );

  it('reads privileges from trusted account IDs and limits serialized fields', async () => {
    findOne.mockResolvedValueOnce(record as User);
    const result = await auth.me(id);
    expect(result.role).toBe('admin');
    expect(result).not.toHaveProperty('passwordHash');
    expect(result).not.toHaveProperty('googleId');
  });
  it('rejects deactivated accounts', async () => {
    findOne.mockResolvedValueOnce({ ...record, isActive: false } as User);
    await expect(auth.me(id)).rejects.toThrow(UnauthorizedException);
  });
  it('validates input before any persistence', async () => {
    await expect(
      auth.register({ ...record, password: 'x'.repeat(73) }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      auth.register({ ...record, password: 'tooShort', age: -1 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      auth.register({ ...record, password: 'tooShort', email: 'invalid' }),
    ).rejects.toThrow(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });
  it('ignores requested IDs, account flags and roles at signup', async () => {
    const viewerId = '057615d1-2b4f-4759-af70-f8edaa29fed6';
    findOne.mockResolvedValueOnce(null);
    save.mockResolvedValueOnce({ ...record, id: viewerId } as User);
    const payload = {
      ...record,
      role: 'admin',
      isActive: false,
      password: 'just-a-test',
    };
    const response = await auth.register(payload);
    expect(response.user.role).toBe('viewer');
    const saved = save.mock.calls[0][0];
    expect(saved).toMatchObject({
      isActive: true,
      provider: UserProvider.LOCAL,
    });
    expect(saved).not.toHaveProperty('id');
    expect(saved).not.toHaveProperty('role');
    expect(saved).not.toHaveProperty('password');
    expect(saved).not.toHaveProperty('googleId');
  });
  it('rejects unexpected fields in account updates', async () => {
    const payload = { name: 'Valid', id: 'different' };
    await expect(
      new UsersService(repository).update(id, payload),
    ).rejects.toThrow(BadRequestException);
  });
});
