import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createRedisRateLimitStore } from '../src/modules/auth/redis-rate-limit-store.js';
import { silentLogger } from './helpers.js';

const createClient = vi.hoisted(() =>
  vi.fn<
    (options: {
      disableOfflineQueue: boolean;
      socket: { reconnectStrategy: (retries: number) => number | Error };
    }) => unknown
  >(),
);
vi.mock('@redis/client', () => ({ createClient }));

it('bounds startup attempts and keeps retrying after the first ready connection', async () => {
  const client = Object.assign(new EventEmitter(), { isReady: false, eval: vi.fn() });
  createClient.mockReturnValue(client);
  const store = createRedisRateLimitStore('redis://localhost', silentLogger);
  const [options] = createClient.mock.calls[0]!;
  const retry = options.socket.reconnectStrategy;
  expect(retry(0)).toBe(500);
  expect(retry(3)).toBeInstanceOf(Error);
  expect(options.disableOfflineQueue).toBe(true);

  client.emit('ready');
  expect(retry(3)).toBe(4_000);
  expect(retry(30)).toBe(5_000);
  expect(store.isReady()).toBe(false);
  const buckets = [{ key: 'fixture', limit: 2, windowSeconds: 60 }];
  await expect(store.consume(buckets)).rejects.toThrow('unavailable');
  expect(client.eval).not.toHaveBeenCalled();

  client.isReady = true;
  client.eval.mockResolvedValue([0, 19]);
  await expect(store.consume(buckets)).resolves.toEqual({ allowed: false, retryAfterSeconds: 19 });
});
