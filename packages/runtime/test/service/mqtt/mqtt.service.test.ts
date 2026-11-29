import { EventEmitter } from 'node:events';
import { Buffer } from 'node:buffer';
import type { IClientOptions, ISubscriptionGrant } from 'mqtt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MqttService } from '../../../src/service/mqtt/mqtt.service';
import { CollaborateService } from '../../../src/service/mqtt/collaborate.service';

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('mqtt/dist/mqtt.min', () => ({ default: { connect } }));

type SubscribeCallback = (
  error: Error | null,
  granted: ISubscriptionGrant[],
) => void;

class Client extends EventEmitter {
  subscribe = vi.fn(
    (_topics: string | string[], _callback: SubscribeCallback): this => this,
  );

  end = vi.fn((_force?: boolean, callback?: () => void): this => {
    callback?.();
    return this;
  });

  acknowledge(error: Error | null = null, qos = 0, index = 0): void {
    this.subscribe.mock.calls[index][1](error, [{ topic: '/owned/user', qos }]);
  }
}

class Portal extends MqttService {
  get state(): number {
    return this.readyState;
  }
}

class Collaborate extends CollaborateService {
  get state(): number {
    return this.readyState;
  }
}

const factories = [
  {
    name: 'portal',
    create: (token = 'token-1'): Portal =>
      new Portal('/owned/user', token, 'app'),
    topics: ['/owned/all', '/owned/user', '/owned/extra'],
    payload: { type: 'COMMAND', content: 'owned' },
    log: 'mqtt error',
  },
  {
    name: 'collaborate',
    create: (token = 'token-1'): Collaborate =>
      new Collaborate('room', '/owned/user', token, 'app'),
    topics: '/owned/user',
    payload: { data: { data: { data: { 0: 3, 1: 9 } } } },
    log: 'collaborate error',
  },
];

describe.each(factories)('$name MQTT lifecycle', factory => {
  let client: Client;

  beforeEach(() => {
    client = new Client();
    connect.mockReset().mockReturnValue(client);
    vi.stubGlobal('ibiz', {
      env: { baseUrl: '/api', mqttUrl: '/mqtt' },
      appData: { extmqtttopic: { owned: '/owned/extra' } },
      net: { post: vi.fn().mockResolvedValue({}) },
      log: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses 2.18.9 options and unchanged credentials and endpoint', async () => {
    const service = factory.create();
    await service.connect();
    const options: IClientOptions = connect.mock.calls[0][1];
    expect(options).toMatchObject({
      connectTimeout: 6000,
      keepalive: 60,
      clean: true,
      reconnectPeriod: 1000,
      resubscribe: false,
      username: '/owned/user',
      password: 'token-1',
    });
    expect(options.clientId).toEqual(expect.any(String));
    const { protocol, host } = window.location;
    expect(connect.mock.calls[0][0]).toBe(
      `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/app/mqtt`,
    );
    service.close();
  });

  it('deduplicates concurrent and repeated connect calls and listeners', async () => {
    const service = factory.create();
    const message = vi.fn();
    service.evt.on('message', message);
    await Promise.all([service.connect(), service.connect()]);
    await service.connect();
    expect(connect).toHaveBeenCalledOnce();
    for (const event of [
      'connect',
      'error',
      'message',
      'reconnect',
      'offline',
      'close',
    ]) {
      expect(client.listenerCount(event)).toBe(1);
    }
    client.emit(
      'message',
      '/owned/user',
      Buffer.from(JSON.stringify(factory.payload)),
    );
    expect(message).toHaveBeenCalledOnce();
    service.close();
    expect(client.eventNames()).toEqual([]);
  });

  it('subscribes on every connection and becomes ready only after SUBACK', async () => {
    const service = factory.create();
    const connected = vi.fn();
    const reconnected = vi.fn();
    const closed = vi.fn();
    service.evt.on('connect', connected);
    service.evt.on('reconnect', reconnected);
    service.evt.on('close', closed);
    await service.connect();
    client.emit('connect');
    expect(client.subscribe.mock.calls[0][0]).toEqual(factory.topics);
    expect(service.state).toBe(0);
    expect(connected).not.toHaveBeenCalled();
    client.acknowledge();
    expect(service.state).toBe(1);
    expect(connected).toHaveBeenCalledOnce();
    client.emit('offline');
    expect(service.state).toBe(3);
    client.emit('close');
    expect(closed).toHaveBeenCalledOnce();
    client.emit('reconnect');
    expect(service.state).toBe(0);
    expect(reconnected).toHaveBeenCalledOnce();
    client.emit('connect');
    expect(client.subscribe).toHaveBeenCalledTimes(2);
    client.acknowledge(null, 0, 1);
    expect(service.state).toBe(1);
    expect(connected).toHaveBeenCalledTimes(2);
    service.close();
  });

  it.each(['close', 'offline', 'reconnect', 'error'])(
    'ignores a stale SUBACK after %s',
    async event => {
      const service = factory.create();
      const connected = vi.fn();
      service.evt.on('connect', connected);
      await service.connect();
      client.emit('connect');
      client.emit(event, new Error('connection failed'));
      client.acknowledge();
      expect(connected).not.toHaveBeenCalled();
      expect(service.state).toBe(event === 'reconnect' ? 0 : 3);
      service.close();
    },
  );

  it.each([new Error('SUBACK failed'), null])(
    'reports subscription error or broker rejection without claiming readiness: %s',
    async error => {
      const service = factory.create();
      const failed = vi.fn();
      const connected = vi.fn();
      service.evt.on('error', failed);
      service.evt.on('connect', connected);
      await service.connect();
      client.emit('connect');
      client.acknowledge(error, error ? 0 : 128);
      expect(service.state).toBe(3);
      expect(connected).not.toHaveBeenCalled();
      expect(failed).toHaveBeenCalledWith(
        error ||
          expect.objectContaining({ message: 'MQTT subscription rejected' }),
      );
      expect(ibiz.log.error).toHaveBeenCalledWith(
        factory.log,
        expect.any(Error),
      );
      service.close();
    },
  );

  it('reports malformed JSON and continues to process later messages', async () => {
    const service = factory.create();
    const failed = vi.fn();
    const message = vi.fn();
    service.evt.on('error', failed);
    service.evt.on('message', message);
    await service.connect();
    expect(() =>
      client.emit('message', '/owned/user', Buffer.from('{')),
    ).not.toThrow();
    expect(failed).toHaveBeenCalledWith(expect.any(SyntaxError));
    expect(ibiz.log.error).toHaveBeenCalledWith(
      factory.log,
      expect.any(SyntaxError),
    );
    client.emit(
      'message',
      '/owned/user',
      Buffer.from(JSON.stringify(factory.payload)),
    );
    expect(message).toHaveBeenCalledOnce();
    service.close();
  });

  it('preserves message consumer exceptions', async () => {
    const service = factory.create();
    const error = new Error('consumer failed');
    service.evt.on('message', () => {
      throw error;
    });
    await service.connect();
    expect(() =>
      client.emit(
        'message',
        '/owned/user',
        Buffer.from(JSON.stringify(factory.payload)),
      ),
    ).toThrow(error);
    expect(ibiz.log.error).not.toHaveBeenCalled();
    service.close();
  });

  it('cancels an in-flight import when closed before client creation', async () => {
    const service = factory.create();
    const pending = service.connect();
    service.close();
    await pending;
    expect(connect).not.toHaveBeenCalled();
    expect(service.client).toBeUndefined();
    expect(service.state).toBe(3);
  });

  it('retires the old token client without delivering late events', async () => {
    const old = factory.create();
    const oldMessage = vi.fn();
    old.evt.on('message', oldMessage);
    await old.connect();
    const detach: (() => void)[] = [];
    client.end.mockImplementation((_force, callback) => {
      if (callback) detach.push(callback);
      return client;
    });
    old.close();
    old.close();
    expect(client.end).toHaveBeenCalledOnce();
    expect(client.end.mock.calls[0][0]).toBe(true);
    expect(old.state).toBe(3);
    expect(old.client).toBeUndefined();
    const replacement = new Client();
    connect.mockReturnValue(replacement);
    const current = factory.create('token-2');
    const currentMessage = vi.fn();
    current.evt.on('message', currentMessage);
    await current.connect();
    expect(connect.mock.calls[1][1].password).toBe('token-2');
    client.emit('connect');
    client.emit('reconnect');
    client.emit(
      'message',
      '/owned/user',
      Buffer.from(JSON.stringify(factory.payload)),
    );
    client.emit('error', new Error('retired transport error'));
    client.emit('close');
    expect(client.subscribe).not.toHaveBeenCalled();
    expect(oldMessage).not.toHaveBeenCalled();
    expect(currentMessage).not.toHaveBeenCalled();
    replacement.emit(
      'message',
      '/owned/user',
      Buffer.from(JSON.stringify(factory.payload)),
    );
    expect(currentMessage).toHaveBeenCalledOnce();
    detach.forEach(callback => callback());
    expect(client.eventNames()).toEqual([]);
    current.close();
  });

  it('rejects connection construction failures with the original error', async () => {
    const error = new Error('transport unavailable');
    connect.mockImplementationOnce(() => {
      throw error;
    });
    const service = factory.create();
    const failed = vi.fn();
    service.evt.on('error', failed);
    await expect(service.connect()).rejects.toBe(error);
    expect(failed).toHaveBeenCalledWith(error);
    expect(service.state).toBe(3);
    await service.connect();
    expect(connect).toHaveBeenCalledTimes(2);
    service.close();
  });
});

it('preserves the collaboration REST endpoint and exposes rejected sends', async () => {
  const error = new Error('REST send failed');
  const post = vi.fn().mockRejectedValue(error);
  vi.stubGlobal('ibiz', { net: { post } });
  try {
    const service = new Collaborate('room', '/owned/user', 'token', 'app');
    await expect(service.send('owned')).rejects.toBe(error);
    expect(post).toHaveBeenCalledWith('/portal/collaborate/ROOM/room', {
      data: 'owned',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
