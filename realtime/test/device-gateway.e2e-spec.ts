import { randomUUID } from 'node:crypto';
import { hashDeviceToken } from '../src/gateways/device-token-hash';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app/app.module';
import { RedisService } from '../src/services/redis.service';
import { DeviceGateway } from '../src/gateways/device.gateway';
import { DatabaseService } from '../src/database/database.service';
import { DeviceCommandType } from '../src/types';

describe('DeviceGateway (E2E)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let redisService: RedisService;
  let deviceGateway: DeviceGateway;
  let databaseService: DatabaseService;
  let serverUrl: string;
  let deviceToken: string;
  let deviceId: string;
  let deviceIdentifier: string;
  let organizationId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.listen(0); // Random available port

    const server = app.getHttpServer();
    const address = server.address();
    const port = typeof address === 'string' ? address : address.port;
    serverUrl = `http://localhost:${port}`;

    jwtService = moduleFixture.get<JwtService>(JwtService);
    redisService = moduleFixture.get<RedisService>(RedisService);
    deviceGateway = moduleFixture.get<DeviceGateway>(DeviceGateway);
    databaseService = moduleFixture.get<DatabaseService>(DatabaseService);

    // Generate test device token
    deviceId = 'test-device-001';
    deviceIdentifier = `TEST-DEVICE-001-${Date.now()}`;
    organizationId = 'test-org-001';
    // Seed the org + display rows the gateway's handleConnection requires.
    // Without these, findUnique({id: deviceId}) returns null and the
    // gateway disconnects the socket immediately, causing every test that
    // waits for a server-emitted event ('config', 'playlist:update', ...)
    // to time out at 30s. The original suite was authored before the
    // device-existence check landed on the connection path. R10 E2E fix.
    await databaseService.organization.upsert({
      where: { id: organizationId },
      create: {
        id: organizationId,
        name: 'E2E Test Org',
        slug: `e2e-test-${Date.now()}`,
      },
      update: {},
    });
    await databaseService.display.upsert({
      where: { id: deviceId },
      create: {
        id: deviceId,
        nickname: 'E2E Test Device',
        deviceIdentifier,
        organizationId,
        status: 'offline',
      },
      update: { deviceIdentifier, organizationId, status: 'offline' },
    });
  });

  // Each case gets a paired credential. Sharing a token across the suite
  // trips the gateway's per-token reconnect limit and can trigger rotation.
  beforeEach(async () => {
    deviceToken = jwtService.sign(
      { sub: deviceId, deviceIdentifier, organizationId, type: 'device', jti: randomUUID() },
      { secret: process.env.DEVICE_JWT_SECRET, expiresIn: '90d' },
    );
    await databaseService.display.update({
      where: { id: deviceId },
      data: { jwtToken: hashDeviceToken(deviceToken) },
    });
  });

  afterAll(async () => {
    try {
      // Cleanup Redis
      await redisService.deletePattern(`device:${deviceId}:*`);
      await redisService.deletePattern(`heartbeat:${deviceId}:*`);
      await redisService.deletePattern(`errors:device:${deviceId}`);
      await redisService.deletePattern(`stats:device:${deviceId}:*`);
    } catch (error) {
      // Ignore Redis errors during cleanup
    }

    // Cleanup seeded DB rows (delete displays first; org has FK cascade)
    try {
      await databaseService.display.deleteMany({
        where: {
          id: {
            in: [
              deviceId,
              'test-device-0',
              'test-device-1',
              'test-device-2',
              'test-device-3',
              'test-device-4',
              'test-device-concurrent-0',
              'test-device-concurrent-1',
              'test-device-concurrent-2',
              'broadcast-device-1',
              'broadcast-device-2',
            ],
          },
        },
      });
      await databaseService.organization.deleteMany({
        where: { id: { in: [organizationId, 'broadcast-org'] } },
      });
    } catch {
      // ignore — test may have already cleaned up
    }

    await app.close();

    // Give time for cleanup
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });

  describe('Connection Establishment', () => {
    let client: Socket;

    afterEach(() => {
      if (client && client.connected) {
        client.disconnect();
      }
    });

    it('should successfully connect with valid device token', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      client.on('connect', () => {
        expect(client.connected).toBe(true);
        done();
      });

      client.on('connect_error', (error) => {
        done(error);
      });
    });

    it('should receive initial config after connection', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      client.on('config', (config) => {
        expect(config).toHaveProperty('heartbeatInterval');
        expect(config).toHaveProperty('cacheSize');
        expect(config).toHaveProperty('autoUpdate');
        expect(config.heartbeatInterval).toBe(15000);
        done();
      });
    });

    it('should reject connection without token', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {},
      });

      client.once('disconnect', (reason) => {
        expect(reason).toBe('io server disconnect');
        expect(client.connected).toBe(false);
        done();
      });
    });

    it('should reject connection with invalid token', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: 'invalid-token',
        },
      });

      client.on('connect', () => {
        done(new Error('Should not connect with invalid token'));
      });

      client.once('connect_error', (error) => {
        expect(error).toMatchObject({ data: { code: 'AUTH_INVALID' } });
        expect(client.connected).toBe(false);
        done();
      });
    });

    it('should reject connection with non-device token type', (done) => {
      const userToken = jwtService.sign(
        {
          sub: 'user-123',
          type: 'user',
        },
        {
          secret: process.env.DEVICE_JWT_SECRET,
          expiresIn: '90d',
        }
      );

      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: userToken,
        },
      });

      client.once('disconnect', (reason) => {
        expect(reason).toBe('io server disconnect');
        expect(client.connected).toBe(false);
        done();
      });
    });

    it('should update device status in Redis on connection', async () => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      await new Promise<void>((resolve) => {
        client.once('config', () => resolve());
      });

      // Wait a bit for Redis update
      await new Promise((resolve) => setTimeout(resolve, 100));

      const status = await redisService.getDeviceStatus(deviceId);
      expect(status).toBeDefined();
      expect(status.status).toBe('online');
      expect(status.socketId).toBeDefined();
      expect(status.organizationId).toBe(organizationId);
    });
  });

  describe('Heartbeat Mechanism', () => {
    let client: Socket;

    beforeEach((done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      client.once('connect_error', done);
      client.once('config', () => done());
    });

    afterEach(() => {
      if (client && client.connected) {
        client.disconnect();
      }
    });

    it('should handle heartbeat with metrics', (done) => {
      const heartbeatData = {
        metrics: {
          cpuUsage: 45.2,
          memoryUsage: 62.8,
          storageUsed: 1024000,
          networkLatency: 23,
        },
        currentContent: {
          contentId: 'content-123',
          playlistId: 'playlist-456',
          position: 150,
        },
        status: 'playing',
      };

      client.emit('heartbeat', heartbeatData, (response) => {
        expect(response.success).toBe(true);
        expect(response.timestamp).toBeDefined();
        // Optional-chained: an error ack has no `data` key at all, and a clean
        // assertion failure is more useful there than a TypeError.
        expect(response.data?.nextHeartbeatIn).toBe(15000);
        expect(response.data?.commands).toBeDefined();
        done();
      });
    });

    it('should update Redis with heartbeat data', async () => {
      const heartbeatData = {
        metrics: {
          cpuUsage: 50.0,
        },
        status: 'active',
      };

      await new Promise<void>((resolve) => {
        client.emit('heartbeat', heartbeatData, (response) => {
          expect(response.success).toBe(true);
          resolve();
        });
      });

      // Wait for Redis update
      await new Promise((resolve) => setTimeout(resolve, 100));

      const status = await redisService.getDeviceStatus(deviceId);
      expect(status).toBeDefined();
      expect(status.status).toBe('online');
      expect(status.metrics).toBeDefined();
    });

    it('should handle multiple sequential heartbeats', async () => {
      const heartbeatCount = 5;
      const results = [];

      for (let i = 0; i < heartbeatCount; i++) {
        const result = await new Promise((resolve) => {
          client.emit(
            'heartbeat',
            {
              metrics: { cpuUsage: 40 + i },
              status: 'active',
            },
            (response) => resolve(response)
          );
        });
        results.push(result);
      }

      expect(results).toHaveLength(heartbeatCount);
      results.forEach((result: any) => {
        expect(result.success).toBe(true);
      });
    });

    it('round-trips a queued command through real Redis, then heartbeats', async () => {
      const command = { type: DeviceCommandType.RESTART, timestamp: new Date().toISOString() };
      await redisService.addDeviceCommand(deviceId, command, 300);

      // Drained atomically, intact — creation timestamp unchanged.
      await expect(redisService.getDeviceCommands(deviceId)).resolves.toEqual([command]);
      await expect(redisService.getDeviceCommands(deviceId)).resolves.toEqual([]);

      const response = await new Promise((resolve) => {
        client.emit('heartbeat', { status: 'active' }, (resp) => resolve(resp));
      });

      expect((response as any).success).toBe(true);
      expect((response as any).data.commands).toBeDefined();
      expect(Array.isArray((response as any).data.commands)).toBe(true);
    });
  });

  describe('Content Push Delivery', () => {
    let client: Socket;

    beforeEach((done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      client.once('connect_error', done);
      client.once('config', () => done());
    });

    afterEach(() => {
      if (client && client.connected) {
        client.disconnect();
      }
    });

    it('should receive playlist update push', (done) => {
      const testPlaylist = {
        id: 'playlist-789',
        name: 'Test Playlist',
        items: [
          {
            contentId: 'content-001',
            duration: 30000,
          },
        ],
      };

      client.on('playlist:update', (data) => {
        expect(data.playlist).toBeDefined();
        expect(data.timestamp).toBeDefined();
        done();
      });

      // Simulate push from server
      setTimeout(async () => {
        await deviceGateway.sendPlaylistUpdate(deviceId, testPlaylist);
      }, 100);
    });

    it('should receive command push', (done) => {
      const testCommand = {
        type: 'reload',
        force: true,
      };

      client.on('command', (data) => {
        expect(data.type).toBe('reload');
        expect(data.force).toBe(true);
        expect(data.timestamp).toBeDefined();
        done();
      });

      setTimeout(async () => {
        await deviceGateway.sendCommand(deviceId, testCommand);
      }, 100);
    });

    it('persists an impression, including zero progress', async () => {
      const content = await databaseService.content.create({
        data: { name: 'Ad', type: 'image', url: 'https://example.org/ad.jpg', organizationId },
      });
      const playlist = await databaseService.playlist.create({
        data: { name: 'Morning', organizationId },
      });
      const response = await client.timeout(3000).emitWithAck('content:impression', {
        contentId: content.id,
        playlistId: playlist.id,
        duration: 0,
        completionPercentage: 0,
        timestamp: Date.now(),
      });
      expect(response).toMatchObject({ success: true, timestamp: expect.anything() });
      const saved = await databaseService.contentImpression.findFirst({
        where: { contentId: content.id, displayId: deviceId, organizationId },
      });
      expect(saved).toMatchObject({ playlistId: playlist.id, duration: 0, completionPercentage: 0 });
    });

    it('should handle content error logging', (done) => {
      const errorData = {
        contentId: 'content-123',
        errorType: 'playback_error',
        errorMessage: 'Failed to load video',
        timestamp: Date.now(),
      };

      client.emit('content:error', errorData, (response) => {
        expect(response.success).toBe(true);
        done();
      });
    });

    it('should handle playlist request', (done) => {
      client.emit('playlist:request', {}, (response) => {
        expect(response.success).toBe(true);
        expect(response.data).toHaveProperty('playlist');
        expect(response.timestamp).toBeDefined();
        done();
      });
    });
  });

  describe('Reconnection Handling', () => {
    let client: Socket;

    afterEach(() => {
      if (client && client.connected) {
        client.disconnect();
      }
    });

    it('should handle disconnect and reconnect', (done) => {
      let disconnected = false;

      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
        reconnection: true,
        reconnectionDelay: 100,
      });

      client.on('connect', () => {
        if (disconnected) {
          expect(client.connected).toBe(true);
          done();
        } else {
          // Force disconnect
          client.disconnect();
        }
      });

      client.once('disconnect', () => {
        disconnected = true;
        // Trigger reconnect
        client.connect();
      });
    });

    it('should update Redis status on disconnect', async () => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      await new Promise<void>((resolve) => {
        client.once('config', () => resolve());
      });

      client.disconnect();

      // Wait for disconnect processing
      await new Promise((resolve) => setTimeout(resolve, 200));

      const status = await redisService.getDeviceStatus(deviceId);
      expect(status).toBeDefined();
      expect(status.status).toBe('offline');
      expect(status.socketId).toBeNull();
    });

    it('should maintain state after reconnection', async () => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
        reconnection: true,
        reconnectionDelay: 100,
      });

      // First connection
      await new Promise<void>((resolve) => {
        client.once('config', () => resolve());
      });

      // Send heartbeat
      await new Promise<void>((resolve) => {
        client.emit('heartbeat', { status: 'before-disconnect' }, () => resolve());
      });

      // Disconnect
      client.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Reconnect
      client.connect();
      await new Promise<void>((resolve) => {
        client.once('config', () => resolve());
      });

      // Send another heartbeat
      const response = await new Promise((resolve) => {
        client.emit('heartbeat', { status: 'after-reconnect' }, (resp) => resolve(resp));
      });

      expect((response as any).success).toBe(true);
    });
  });

  describe('Multiple Concurrent Connections', () => {
    const clients: Socket[] = [];

    afterEach(() => {
      clients.forEach((client) => {
        if (client && client.connected) {
          client.disconnect();
        }
      });
      clients.length = 0;
    });

    it('should handle multiple devices connecting simultaneously', async () => {
      const deviceCount = 5;
      const devices = Array.from({ length: deviceCount }, (_, i) => ({
        id: `test-device-${i}`,
        deviceIdentifier: `TEST-DEVICE-${i}`,
      }));

      await Promise.all(
        devices.map((device) =>
          databaseService.display.upsert({
            where: { id: device.id },
            create: {
              id: device.id,
              nickname: `E2E Test Device ${device.id}`,
              deviceIdentifier: device.deviceIdentifier,
              organizationId,
              status: 'offline',
            },
            update: {
              deviceIdentifier: device.deviceIdentifier,
              organizationId,
              status: 'offline',
            },
          })
        )
      );

      // Generate tokens for multiple devices
      const tokens = devices.map((device) =>
        jwtService.sign(
          {
            sub: device.id,
            deviceIdentifier: device.deviceIdentifier,
            organizationId,
            type: 'device',
          },
          {
            secret: process.env.DEVICE_JWT_SECRET,
            expiresIn: '90d',
          }
        )
      );

      await Promise.all(devices.map(({ id }, index) =>
        databaseService.display.update({
          where: { id }, data: { jwtToken: hashDeviceToken(tokens[index]) },
        }),
      ));

      // Connect all devices
      const connectPromises = tokens.map((token) => {
        return new Promise<Socket>((resolve, reject) => {
          const client = io(serverUrl, {
            transports: ['websocket'],
            auth: { token },
          });

          client.on('connect', () => {
            clients.push(client);
            resolve(client);
          });

          client.on('connect_error', reject);

          setTimeout(() => reject(new Error('Connection timeout')), 5000);
        });
      });

      const connectedClients = await Promise.all(connectPromises);
      expect(connectedClients).toHaveLength(deviceCount);

      connectedClients.forEach((client) => {
        expect(client.connected).toBe(true);
      });
    });

    it('should handle concurrent heartbeats from multiple devices', async () => {
      const deviceCount = 3;
      const devices = Array.from({ length: deviceCount }, (_, i) => ({
        id: `test-device-concurrent-${i}`,
        deviceIdentifier: `TEST-DEVICE-CONCURRENT-${i}`,
      }));

      await Promise.all(
        devices.map((device) =>
          databaseService.display.upsert({
            where: { id: device.id },
            create: {
              id: device.id,
              nickname: `E2E Test Device ${device.id}`,
              deviceIdentifier: device.deviceIdentifier,
              organizationId,
              status: 'offline',
            },
            update: {
              deviceIdentifier: device.deviceIdentifier,
              organizationId,
              status: 'offline',
            },
          })
        )
      );

      const tokens = devices.map((device) =>
        jwtService.sign(
          {
            sub: device.id,
            deviceIdentifier: device.deviceIdentifier,
            organizationId,
            type: 'device',
          },
          {
            secret: process.env.DEVICE_JWT_SECRET,
            expiresIn: '90d',
          }
        )
      );

      await Promise.all(devices.map(({ id }, index) =>
        databaseService.display.update({
          where: { id }, data: { jwtToken: hashDeviceToken(tokens[index]) },
        }),
      ));

      // Connect all devices
      for (const token of tokens) {
        const client = await new Promise<Socket>((resolve) => {
          const c = io(serverUrl, {
            transports: ['websocket'],
            auth: { token },
          });
          c.once('config', () => resolve(c));
        });
        clients.push(client);
      }

      // Send heartbeats concurrently
      const heartbeatPromises = clients.map((client, index) => {
        return new Promise((resolve) => {
          client.emit(
            'heartbeat',
            {
              metrics: { cpuUsage: 50 + index },
              status: 'active',
            },
            (response) => resolve(response)
          );
        });
      });

      const responses = await Promise.all(heartbeatPromises);

      responses.forEach((response: any) => {
        expect(response.success).toBe(true);
      });
    });

    it('should broadcast to organization correctly', async () => {
      let receivedCount = 0;
      const expectedCount = 2;

      await databaseService.organization.upsert({
        where: { id: 'broadcast-org' },
        create: {
          id: 'broadcast-org',
          name: 'Broadcast E2E Org',
          slug: `broadcast-e2e-${Date.now()}`,
        },
        update: {},
      });
      await Promise.all([
        databaseService.display.upsert({
          where: { id: 'broadcast-device-1' },
          create: {
            id: 'broadcast-device-1',
            nickname: 'Broadcast Device 1',
            deviceIdentifier: 'BROADCAST-DEVICE-1',
            organizationId: 'broadcast-org',
            status: 'offline',
          },
          update: {
            deviceIdentifier: 'BROADCAST-DEVICE-1',
            organizationId: 'broadcast-org',
            status: 'offline',
          },
        }),
        databaseService.display.upsert({
          where: { id: 'broadcast-device-2' },
          create: {
            id: 'broadcast-device-2',
            nickname: 'Broadcast Device 2',
            deviceIdentifier: 'BROADCAST-DEVICE-2',
            organizationId: 'broadcast-org',
            status: 'offline',
          },
          update: {
            deviceIdentifier: 'BROADCAST-DEVICE-2',
            organizationId: 'broadcast-org',
            status: 'offline',
          },
        }),
      ]);

      const token1 = jwtService.sign(
        {
          sub: 'broadcast-device-1',
          deviceIdentifier: 'BROADCAST-DEVICE-1',
          organizationId: 'broadcast-org',
          type: 'device',
        },
        {
          secret: process.env.DEVICE_JWT_SECRET,
          expiresIn: '90d',
        }
      );

      const token2 = jwtService.sign(
        {
          sub: 'broadcast-device-2',
          deviceIdentifier: 'BROADCAST-DEVICE-2',
          organizationId: 'broadcast-org',
          type: 'device',
        },
        {
          secret: process.env.DEVICE_JWT_SECRET,
          expiresIn: '90d',
        }
      );

      await Promise.all([token1, token2].map((token, index) =>
        databaseService.display.update({
          where: { id: `broadcast-device-${index + 1}` }, data: { jwtToken: hashDeviceToken(token) },
        }),
      ));

      const client1 = io(serverUrl, {
        transports: ['websocket'],
        auth: { token: token1 },
      });

      const client2 = io(serverUrl, {
        transports: ['websocket'],
        auth: { token: token2 },
      });

      clients.push(client1, client2);

      const received = new Promise<void>((resolve) => {
        const checkDone = () => {
          receivedCount++;
          if (receivedCount === expectedCount) {
            resolve();
          }
        };

        client1.on('test:broadcast', (data) => {
          expect(data.message).toBe('Hello organization');
          checkDone();
        });

        client2.on('test:broadcast', (data) => {
          expect(data.message).toBe('Hello organization');
          checkDone();
        });
      });

      await Promise.all([
        new Promise<void>((resolve) => client1.on('connect', () => resolve())),
        new Promise<void>((resolve) => client2.on('connect', () => resolve())),
      ]);

      await new Promise((resolve) => setTimeout(resolve, 100));
      await deviceGateway.broadcastToOrganization('broadcast-org', 'test:broadcast', {
        message: 'Hello organization',
      });

      await received;
    });
  });

  describe('Error Scenarios', () => {
    let client: Socket;

    afterEach(() => {
      if (client && client.connected) {
        client.disconnect();
      }
    });

    it('should handle malformed heartbeat data gracefully', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      client.once('config', () => {
        client.once('error', (error) => {
          expect(error.details.error).toBe('Validation failed');
          expect(client.connected).toBe(true);
          done();
        });
        client.emit('heartbeat', null);
      });
    });

    it('should handle network interruption', (done) => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
        reconnection: false,
      });

      client.on('connect', () => {
        // Simulate network interruption
        (client as any).io.engine.close();
      });

      client.on('disconnect', (reason) => {
        expect(reason).toBeDefined();
        done();
      });
    });

    it('should handle expired token gracefully', (done) => {
      const expiredToken = jwtService.sign(
        {
          sub: deviceId,
          deviceIdentifier: 'TEST-DEVICE-001',
          organizationId,
          type: 'device',
        },
        {
          secret: process.env.DEVICE_JWT_SECRET,
          expiresIn: '-1h', // Expired 1 hour ago
        }
      );

      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: expiredToken,
        },
      });

      client.on('connect', () => {
        done(new Error('Should not connect with expired token'));
      });

      client.once('connect_error', (error) => {
        expect(error).toMatchObject({ data: { code: 'AUTH_EXPIRED' } });
        expect(client.connected).toBe(false);
        done();
      });
    });

    it('should limit error storage in Redis', async () => {
      client = io(serverUrl, {
        transports: ['websocket'],
        auth: {
          token: deviceToken,
        },
      });

      await new Promise<void>((resolve) => {
        client.once('config', () => resolve());
      });

      // Send 15 errors (more than the 10 limit)
      for (let i = 0; i < 15; i++) {
        await new Promise<void>((resolve) => {
          client.emit(
            'content:error',
            {
              contentId: 'content-123',
              errorType: 'playback_error',
              errorMessage: `Error ${i}`,
              timestamp: Date.now(),
            },
            () => resolve()
          );
        });
      }

      // Wait for processing
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Check Redis - should only have 10 errors
      const errorsJson = await redisService.get(`errors:device:${deviceId}`);
      const errors = JSON.parse(errorsJson);

      expect(errors).toHaveLength(10);
      expect(errors[0].errorMessage).toBe('Error 5');
      expect(errors[9].errorMessage).toBe('Error 14');
    });
  });
});
