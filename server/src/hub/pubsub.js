import EventEmitter from 'node:events';
import Redis from 'ioredis';
import { config } from '../config.js';

const CHANNEL = 'krikbuzz:events';

/**
 * Pub/Sub abstraction for G1 horizontal scaling.
 * - When REDIS_URL is configured: uses Redis Pub/Sub (two dedicated connections: pub + sub)
 *   so multiple Node instances behind a load balancer fan out every ball/chat/summary identically.
 * - Otherwise: falls back seamlessly to an in-process EventEmitter with the exact same interface.
 */
class PubSubBus {
  constructor() {
    this.mode = 'memory';
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(100);
    this.pubClient = null;
    this.subClient = null;
    this.redisReady = false;
    this.handlers = new Set();
  }

  async init() {
    if (!config.redisUrl) {
      this.mode = 'memory';
      return;
    }

    try {
      const options = {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      };
      this.pubClient = new Redis(config.redisUrl, options);
      this.subClient = new Redis(config.redisUrl, options);

      this.pubClient.on('error', (err) => {
        console.warn('[pubsub] Redis publisher error:', err.message);
      });
      this.subClient.on('error', (err) => {
        console.warn('[pubsub] Redis subscriber error:', err.message);
      });

      await this.pubClient.connect();
      await this.subClient.connect();
      await this.subClient.subscribe(CHANNEL);

      this.subClient.on('message', (_channel, rawMessage) => {
        let event;
        try {
          event = JSON.parse(rawMessage);
        } catch {
          return;
        }
        for (const fn of this.handlers) {
          try {
            fn(event);
          } catch (err) {
            console.error('[pubsub] Handler error:', err.message);
          }
        }
      });

      this.mode = 'redis';
      this.redisReady = true;
      console.log(`[pubsub] Connected to Redis Pub/Sub (${config.instanceId})`);
    } catch (err) {
      console.warn('[pubsub] Redis unavailable, falling back to in-memory bus:', err.message);
      await this.close().catch(() => {});
      this.mode = 'memory';
      this.redisReady = false;
    }
  }

  subscribe(handler) {
    this.handlers.add(handler);
    this.emitter.on(CHANNEL, handler);
    return () => {
      this.handlers.delete(handler);
      this.emitter.off(CHANNEL, handler);
    };
  }

  async publish(event) {
    const envelope = {
      ...event,
      _instanceId: config.instanceId,
      _publishedAt: Date.now(),
    };

    if (this.mode === 'redis' && this.pubClient && this.redisReady) {
      try {
        await this.pubClient.publish(CHANNEL, JSON.stringify(envelope));
        return;
      } catch (err) {
        console.warn('[pubsub] Redis publish failed, falling back to local:', err.message);
      }
    }

    this.emitter.emit(CHANNEL, envelope);
  }

  getStatus() {
    return {
      mode: this.mode,
      redisConnected: this.redisReady,
      instanceId: config.instanceId,
    };
  }

  async close() {
    if (this.subClient) {
      await this.subClient.quit().catch(() => {});
      this.subClient = null;
    }
    if (this.pubClient) {
      await this.pubClient.quit().catch(() => {});
      this.pubClient = null;
    }
    this.redisReady = false;
  }
}

export const pubsub = new PubSubBus();
