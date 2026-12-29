import { getOptionsToken } from '@nestjs/throttler';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import helmet from 'helmet';
import { AppModule } from '../src/app/app.module';
import { DatabaseService } from '../src/modules/database/database.service';
import { SanitizeInterceptor } from '../src/modules/common/interceptors/sanitize.interceptor';

describe('Rate Limiting (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let authToken: string;
  let userId: string;
  let organizationId: string;

  const timestamp = Date.now();
  const testUser = {
    email: `ratelimit-${timestamp}@example.com`,
    password: 'SecureP@ssw0rd!',
    firstName: 'Rate',
    lastName: 'Limiter',
    organizationName: 'Rate Limit Test Org',
    organizationSlug: `ratelimit-org-${timestamp}`,
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(getOptionsToken())
      .useValue([
        // A named window keeps the login route's dev-only default override
        // from masking the test limit. No wall-clock races at a one-second boundary.
        { name: 'e2e', ttl: 60_000, limit: 6 },
      ])
      .compile();

    app = moduleFixture.createNestApplication();

    app.use(helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }));

    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }));
    app.useGlobalInterceptors(new SanitizeInterceptor());

    await app.init();
    db = moduleFixture.get<DatabaseService>(DatabaseService);

    // Register a test user
    const registerRes = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send(testUser)
      .expect(201);

    authToken = registerRes.body.data.access_token;
    expect(authToken).toBeTruthy();
    userId = registerRes.body.data.user.id;
    organizationId = registerRes.body.data.user.organizationId;
  }, 60000);

  afterAll(async () => {
    if (userId) {
      await db.user.delete({ where: { id: userId } }).catch(() => {});
    }
    if (organizationId) {
      await db.organization.delete({ where: { id: organizationId } }).catch(() => {});
    }
    await db.$disconnect();
    await app.close();
  }, 60000);

  describe('Rate limit headers', () => {
    it('should include rate limit headers in response', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.headers['x-ratelimit-limit-e2e']).toBe('6');
      expect(res.headers['x-ratelimit-remaining-e2e']).toBe('5');
    });
  });

  describe('Requests within rate limits', () => {
    it('should allow requests within the rate limit', async () => {
      // A single request should always succeed
      const res = await request(app.getHttpServer())
        .get('/api/health');

      expect(res.status).toBe(200);
    });

    it('should allow authenticated requests within limits', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
    });
  });

  describe('Rate limit enforcement', () => {
    it('should return 429 when rate limit is exceeded for unauthenticated endpoints', async () => {
      const login = () => request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: `flood-${timestamp}@example.com`, password: 'wrong' });

      for (let i = 0; i < 6; i++) {
        await login().expect(401);
      }
      const blocked = await login().expect(429);
      expect(Number(blocked.headers['retry-after-e2e'])).toBeGreaterThan(0);
    });

    it('keeps the authenticated endpoint available after login throttling', async () => {
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    });
  });

  describe('Different rate limit tiers', () => {
    it('should not rate limit health endpoint under normal usage', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/health');

      expect(res.status).toBe(200);
    });

    it('should not rate limit authenticated API calls under normal usage', async () => {
      // A few sequential requests should always be fine
      for (let i = 0; i < 3; i++) {
        const res = await request(app.getHttpServer())
          .get('/api/auth/me')
          .set('Authorization', `Bearer ${authToken}`);

        expect(res.status).toBe(200);
      }
    });
  });
});
