import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types';
import { User, UserProvider } from '../src/users/entities/user.entity';
import { AuthModule } from '../src/auth/auth.module';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { UsersController } from '../src/users/users.controller';
import { UsersService } from '../src/users/users.service';
import { AiController } from '../src/ai-service/ai.controller';
import { AiService } from '../src/ai-service/ai.service';
import { StreamsController } from '../src/streams/streams.controller';
import { StreamsService } from '../src/streams/streams.service';
import { FirewallController } from '../src/firewall/firewall.controller';
import { FirewallService } from '../src/firewall/firewall.service';

describe('HTTP access policies', () => {
  let app: INestApplication<App>;
  const viewer = '057615d1-2b4f-4759-af70-f8edaa29fed6';
  const admin = '392a106d-bffd-42c6-bf5f-593e88aa2ad7';
  const settings = {
    JWT_SECRET: 'j'.repeat(32),
    ADMIN_USER_IDS: admin,
    FIREWALL_SERVICE_KEY: 'f'.repeat(32),
    INGEST_SERVICE_KEY: 'i'.repeat(32),
  };
  const jwt = new JwtService({ secret: settings.JWT_SECRET });
  const bearer = (sub: string, expiresIn = 60) =>
    'Bearer ' + jwt.sign({ sub }, { expiresIn });
  const firewall = 'Bearer ' + settings.FIREWALL_SERVICE_KEY;
  const collector = 'Bearer ' + settings.INGEST_SERVICE_KEY;

  beforeAll(async () => {
    // Exercise the actual controllers, global guard, JWT verification and role
    // resolution without connecting to a running MySQL server or webhook.
    const fixture = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [
        AppController,
        UsersController,
        AiController,
        StreamsController,
        FirewallController,
      ],
      providers: [
        AppService,
        { provide: UsersService, useValue: { findAll: () => [] } },
        {
          provide: AiService,
          useValue: { getModelInfo: () => ({ ready: true }) },
        },
        {
          provide: StreamsService,
          useValue: {
            ingest: () => ({ ok: true }),
            importBatch: () => ({ accepted: 1 }),
            getStatus: () => ({ ok: true }),
          },
        },
        {
          provide: FirewallService,
          useValue: {
            checkIp: () => ({ blocked: false }),
            getRules: () => [],
            getDeliveryStatus: () => ({ status: 'disabled' }),
            retryDelivery: () => ({ status: 'disabled' }),
          },
        },
      ],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: (name: keyof typeof settings) => settings[name] })
      .overrideProvider(getRepositoryToken(User))
      .useValue({
        findOne: ({ where }: { where: { id: string } }) => ({
          id: where.id,
          name: 'Example',
          email: 'example@example.org',
          provider: UserProvider.LOCAL,
          isActive: [admin, viewer].includes(where.id),
        }),
      })
      .compile();
    app = fixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('permits health and validates public login requests', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200, { status: 'ok' });
    await request(app.getHttpServer()).post('/auth/login').send({}).expect(400);
  });
  it.each([
    '/users',
    '/streams/status',
    '/firewall/rules',
    '/firewall/delivery',
    '/ai/model-info',
    '/auth/me',
  ])('requires auth for %s', (path) =>
    request(app.getHttpServer()).get(path).expect(401),
  );
  it.each([
    '/users',
    '/streams/status',
    '/firewall/rules',
    '/firewall/delivery',
  ])('reserves %s for administrators', async (path) => {
    await request(app.getHttpServer())
      .get(path)
      .set('Authorization', bearer(viewer))
      .expect(403);
    await request(app.getHttpServer())
      .get(path)
      .set('Authorization', bearer(admin))
      .expect(200);
  });
  it('allows viewers to inspect their profile and use the model', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', bearer(viewer))
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ role: 'viewer', id: viewer }),
      );
    await request(app.getHttpServer())
      .get('/ai/model-info')
      .set('Authorization', bearer(viewer))
      .expect(200);
  });
  it('rejects expired JWTs and disabled users', async () => {
    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', bearer(admin, -1))
      .expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', bearer('840b0808-e053-4310-89bd-a30dbcbd050a'))
      .expect(401);
  });
  it('keeps the firewall client separate from management and ingestion', async () => {
    await request(app.getHttpServer())
      .get('/firewall/check?ip=192.0.2.1')
      .set('Authorization', firewall)
      .expect(200, { blocked: false });
    await request(app.getHttpServer())
      .get('/firewall/check')
      .set('Authorization', firewall)
      .expect(400);
    await request(app.getHttpServer())
      .get('/firewall/rules')
      .set('Authorization', firewall)
      .expect(401);
    await request(app.getHttpServer())
      .post('/streams/ingest')
      .set('Authorization', firewall)
      .expect(401);
  });
  it.each(['/streams/import', '/firewall/delivery'])(
    'requires a verified administrator for POST %s',
    async (path) => {
      const post = () =>
        request(app.getHttpServer()).post(path).send({ logText: 'sample' });
      await post().expect(401);
      await post().set('Authorization', collector).expect(401);
      await post().set('Authorization', firewall).expect(401);
      await post().set('Authorization', bearer(viewer)).expect(403);
      await post().set('Authorization', bearer(admin)).expect(201);
    },
  );
  it('reserves ingestion for the collector and isolates its credential', async () => {
    await request(app.getHttpServer())
      .post('/streams/ingest')
      .send({ logText: 'sample' })
      .set('Authorization', collector)
      .expect(201);
    await request(app.getHttpServer())
      .post('/streams/ingest')
      .set('Authorization', bearer(admin))
      .expect(401);
    await request(app.getHttpServer())
      .get('/firewall/check?ip=192.0.2.1')
      .set('Authorization', collector)
      .expect(401);
  });
});
