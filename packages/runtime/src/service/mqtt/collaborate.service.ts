/* eslint-disable @typescript-eslint/prefer-as-const */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { IClientOptions, MqttClient, OnMessageCallback } from 'mqtt';
import { createUUID, QXEvent } from 'qx-util';

export class CollaborateService {
  /**
   * 发送消息
   *
   * @author tony001
   * @date 2024-08-06 11:08:00
   * @protected
   */
  protected collaborateUrl = '/portal/collaborate';

  /**
   * 连接状态
   *
   * @author tony001
   * @date 2024-08-06 11:08:20
   * @protected
   * @type {number}
   */
  protected readyState: number;

  /**
   * 事件对象
   *
   * @author tony001
   * @date 2024-08-05 19:08:09
   */
  readonly evt: QXEvent<{
    message: (msg: Uint8Array) => void;
    connect: () => void;
    error: (error: Error) => void;
    reconnect: () => void;
    close: () => void;
  }> = new QXEvent();

  /**
   * mqtt 连接实例
   *
   * @author tony001
   * @date 2024-08-05 19:08:52
   * @type {MqttClient}
   */
  client?: MqttClient;

  private connecting?: Promise<void>;

  private connectionVersion = 0;

  private detachClient?: () => void;

  /**
   * 连接选项
   *
   * @author tony001
   * @date 2024-08-05 19:08:06
   * @protected
   * @type {IClientOptions}
   */
  protected options: IClientOptions = {
    // 超时时间
    connectTimeout: 6000,
    // 认证信息
    clientId: createUUID(),
    username: '',
    password: '',
    // 心跳时间
    keepalive: 60,
    clean: true,
    reconnectPeriod: 1000,
    // The connect handler owns subscriptions on both initial connect and retry.
    resubscribe: false,
  };

  /**
   * Creates an instance of CollaborateService.
   * @author tony001
   * @date 2024-08-06 11:08:59
   * @param {string} id
   * @param {string} mqttTopic
   * @param {string} token
   * @param {string} appId
   */
  constructor(
    protected id: string,
    protected mqttTopic: string,
    protected token: string,
    protected appId: string,
  ) {
    this.options.username = mqttTopic;
    this.options.password = token;
    this.readyState = 0;
  }

  /**
   * 发送消息
   *
   * @author tony001
   * @date 2024-08-06 11:08:40
   * @param {(string | ArrayBufferLike | Blob | ArrayBufferView)} data
   */
  async send(
    data: string | ArrayBufferLike | Blob | ArrayBufferView,
  ): Promise<void> {
    await ibiz.net.post(`${this.collaborateUrl}/ROOM/${this.id}`, { data });
  }

  /**
   * mqtt 连接
   *
   * @author tony001
   * @date 2024-08-05 19:08:17
   * @return {*}  {Promise<void>}
   */
  async connect(): Promise<void> {
    if (this.connecting) return this.connecting;
    if (this.client) return;
    this.connectionVersion += 1;
    const version = this.connectionVersion;
    this.readyState = 0;
    const connecting = this.createConnection(version);
    this.connecting = connecting;
    try {
      await connecting;
    } catch (error) {
      if (version === this.connectionVersion) {
        this.readyState = 3;
        this.reportError(error);
      }
      throw error;
    } finally {
      if (this.connecting === connecting) this.connecting = undefined;
    }
  }

  private reportError(error: unknown): void {
    const reason = error instanceof Error ? error : new Error(String(error));
    ibiz.log.error('collaborate error', reason);
    this.evt.emit('error', reason);
  }

  private async createConnection(version: number): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    const module = await import('mqtt/dist/mqtt.min');
    if (version !== this.connectionVersion) return;
    const mqtt = module.default ? module.default : module;
    const { location } = window;
    const client = mqtt.connect(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${ibiz.env.baseUrl}/${this.appId}${ibiz.env.mqttUrl}`,
      this.options,
    ) as MqttClient;
    this.client = client;
    let subscriptionVersion = 0;
    const isCurrent = (): boolean => this.client === client;
    const onConnect = (): void => {
      if (!isCurrent()) return;
      subscriptionVersion += 1;
      const subscription = subscriptionVersion;
      this.readyState = 0;
      client.subscribe(this.mqttTopic, (error, granted) => {
        if (!isCurrent() || subscription !== subscriptionVersion) return;
        if (error || granted.some(grant => grant.qos === 128)) {
          this.readyState = 3;
          this.reportError(error || new Error('MQTT subscription rejected'));
          return;
        }
        this.readyState = 1;
        this.evt.emit('connect');
        ibiz.log.debug('collaborate connect');
      });
    };
    const onError = (error: Error): void => {
      if (!isCurrent()) {
        ibiz.log.error('collaborate error', error);
        return;
      }
      subscriptionVersion += 1;
      this.readyState = 3;
      this.reportError(error);
    };
    const onMessage: OnMessageCallback = (_topic, payload) => {
      if (!isCurrent()) return;
      let data: Uint8Array | undefined;
      try {
        const message = JSON.parse(payload.toString());
        if (message?.data?.data?.data) {
          data = new Uint8Array(Object.values(message.data.data.data));
        }
      } catch (error) {
        this.reportError(error);
        return;
      }
      if (data) this.evt.emit('message', data);
      ibiz.log.debug('collaborate message');
    };
    const onReconnect = (): void => {
      if (!isCurrent()) return;
      subscriptionVersion += 1;
      this.readyState = 0;
      this.evt.emit('reconnect');
    };
    const onOffline = (): void => {
      if (!isCurrent()) return;
      subscriptionVersion += 1;
      this.readyState = 3;
    };
    const onClose = (): void => {
      if (!isCurrent()) return;
      onOffline();
      this.evt.emit('close');
      ibiz.log.debug('collaborate close');
    };
    client.on('connect', onConnect);
    client.on('error', onError);
    client.on('message', onMessage);
    client.on('reconnect', onReconnect);
    client.on('offline', onOffline);
    client.on('close', onClose);
    this.detachClient = (): void => {
      client.removeListener('connect', onConnect);
      client.removeListener('error', onError);
      client.removeListener('message', onMessage);
      client.removeListener('reconnect', onReconnect);
      client.removeListener('offline', onOffline);
      client.removeListener('close', onClose);
    };
  }

  /**
   * 结束 mqtt 连接
   *
   * @author tony001
   * @date 2024-08-05 19:08:02
   */
  close(): void {
    this.connectionVersion += 1;
    const active = this.client || this.connecting;
    const { client } = this;
    const detach = this.detachClient;
    this.client = undefined;
    this.connecting = undefined;
    this.detachClient = undefined;
    this.readyState = 3;
    try {
      client?.end(true, detach);
      if (active) this.evt.emit('close');
    } finally {
      this.evt.reset();
    }
  }
}
