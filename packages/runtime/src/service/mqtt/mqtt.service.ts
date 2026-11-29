/* eslint-disable no-useless-escape */
import { IPortalMessage } from '@ibiz-template/core';
import { clone } from 'lodash-es';
import { MqttClient, IClientOptions, OnMessageCallback } from 'mqtt';
import { QXEvent, createUUID } from 'qx-util';

/**
 * mqtt 连接服务
 *
 * @author chitanda
 * @date 2023-10-20 14:10:40
 * @export
 * @class MqttService
 */
export class MqttService {
  /**
   * 接受消息通知
   *
   * @author chitanda
   * @date 2023-10-23 15:10:06
   */
  readonly evt: QXEvent<{
    message: (topic: string, msg: IPortalMessage) => void;
    connect: () => void;
    error: (error: Error) => void;
    reconnect: () => void;
    close: () => void;
  }> = new QXEvent();

  protected readyState = 0;

  private connecting?: Promise<void>;

  private connectionVersion = 0;

  private detachClient?: () => void;

  /**
   * mqtt 连接实例
   *
   * @author chitanda
   * @date 2023-10-20 20:10:44
   * @type {MqttClient}
   */
  client?: MqttClient;

  /**
   * mqtt all
   *
   * @type {string}
   * @memberof MqttService
   */
  mqttAllTopic: string;

  /**
   * 连接选项
   *
   * @author chitanda
   * @date 2023-10-20 14:10:25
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
    // Subscribe explicitly on every connection, including refreshed extra topics.
    resubscribe: false,
  };

  /**
   * Creates an instance of MqttService.
   *
   * @author chitanda
   * @date 2023-10-23 15:10:06
   * @param {string} mqttTopic
   * @param {string} token
   * @param {string} appId
   */
  constructor(
    protected mqttTopic: string,
    protected token: string,
    protected appId: string,
  ) {
    this.mqttAllTopic = mqttTopic.replace(/\/([^\/]+)$/, '/all');
    this.options.username = mqttTopic;
    this.options.password = token;
  }

  /**
   * 获取监听主题
   *
   * @author tony001
   * @date 2025-01-13 16:01:04
   * @private
   * @return {*}  {string[]}
   */
  private getSubscribeTopics(): string[] {
    const topics: string[] = [this.mqttAllTopic, this.mqttTopic];
    const extMqttTopics = ibiz.appData?.extmqtttopic;
    if (extMqttTopics && Object.keys(extMqttTopics).length > 0) {
      Object.keys(extMqttTopics).forEach(key => {
        const value = extMqttTopics[key];
        if (value) topics.push(value);
      });
    }
    ibiz.log.debug('mqtt subscribe topics', topics);
    return topics;
  }

  /**
   * 格式化mqt消息（转化为前端识别的消息）
   *
   * @author tony001
   * @date 2025-01-13 16:01:41
   * @private
   * @param {IPortalMessage} msg
   * @return {*}  {IPortalMessage}
   */
  private formatMessage(mqttMsg: IPortalMessage): IPortalMessage {
    const msg = {
      ...mqttMsg,
    };
    const { type, subtype, content } = msg;
    // 格式化服务传递过来消息（type为COMMAND，子类型为OBJECTCREATED|OBJECTUPDATED）
    if (
      type === 'COMMAND' &&
      (subtype === 'OBJECTCREATED' || subtype === 'OBJECTUPDATED') &&
      content &&
      Object.prototype.toString.call(content) === '[object Object]' &&
      (content as unknown as IData).srfdename
    ) {
      msg.data = clone(content as unknown as IData);
    }
    return msg;
  }

  /**
   * mqtt 连接
   *
   * @author chitanda
   * @date 2023-10-23 15:10:58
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
    ibiz.log.error('mqtt error', reason);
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
      const topics = this.getSubscribeTopics();
      client.subscribe(topics, (error, granted) => {
        if (!isCurrent() || subscription !== subscriptionVersion) return;
        if (error || granted.some(grant => grant.qos === 128)) {
          this.readyState = 3;
          this.reportError(error || new Error('MQTT subscription rejected'));
          return;
        }
        this.readyState = 1;
        this.evt.emit('connect');
        ibiz.log.debug('mqtt connect');
      });
    };
    const onError = (error: Error): void => {
      if (!isCurrent()) {
        ibiz.log.error('mqtt error', error);
        return;
      }
      subscriptionVersion += 1;
      this.readyState = 3;
      this.reportError(error);
    };
    const onMessage: OnMessageCallback = (topic, payload) => {
      if (!isCurrent()) return;
      ibiz.log.debug('mqtt message', topic, payload.toString());
      let msg: IPortalMessage;
      try {
        msg = this.formatMessage(JSON.parse(payload.toString()));
      } catch (error) {
        this.reportError(error);
        return;
      }
      this.evt.emit('message', topic, msg);
    };
    const onReconnect = (): void => {
      if (!isCurrent()) return;
      subscriptionVersion += 1;
      this.readyState = 0;
      this.evt.emit('reconnect');
      ibiz.log.warn('mqtt reconnect');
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
      ibiz.log.warn('mqtt close');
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
   * @author chitanda
   * @date 2023-10-23 15:10:37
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
      // Do not wait indefinitely for SUBACKs from a disconnected broker.
      client?.end(true, detach);
      if (active) this.evt.emit('close');
    } finally {
      this.evt.reset();
    }
  }
}
