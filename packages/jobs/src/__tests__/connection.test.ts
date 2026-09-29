import { afterEach, describe, expect, it } from 'vitest';

import { createRedisConnection } from '../connection';

const URL = 'redis://127.0.0.1:6390';
const opened: { disconnect: () => void }[] = [];

afterEach(() => {
  for (const connection of opened.splice(0)) connection.disconnect();
});

describe('createRedisConnection', () => {
  it('lets worker connections retry commands forever, as BullMQ requires', () => {
    const connection = createRedisConnection(URL, 'worker');
    opened.push(connection);

    expect(connection.options.maxRetriesPerRequest).toBeNull();
  });

  it('makes producer connections fail fast', () => {
    const connection = createRedisConnection(URL, 'producer');
    opened.push(connection);

    expect(connection.options.maxRetriesPerRequest).toBe(1);
    expect(connection.options.enableOfflineQueue).toBe(false);
  });

  it('connects lazily and names the connection', () => {
    const connection = createRedisConnection(URL, 'worker', 'worker-main');
    opened.push(connection);

    expect(connection.status).toBe('wait');
    expect(connection.options.connectionName).toBe('scheduler:worker-main');
  });

  it('uses the role as the default connection name', () => {
    const connection = createRedisConnection(URL, 'producer');
    opened.push(connection);

    expect(connection.options.connectionName).toBe('scheduler:producer');
  });
});
