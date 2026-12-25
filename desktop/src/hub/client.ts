import type { ConnectionState } from "./types";

type EventListener = (obj: Record<string, unknown>) => void;
type OpenListener = () => void;
type CloseListener = (code?: number, reason?: string) => void;
type ErrorListener = (msg: string) => void;
type StateListener = (state: ConnectionState) => void;

export class HubRpcCancelledError extends Error {
  constructor(message = "rpc cancelled") {
    super(message);
    this.name = "HubRpcCancelledError";
  }
}

export class HubRpcError extends Error {
  readonly serverError: unknown;
  constructor(serverError: unknown) {
    super(String((serverError as { message?: string })?.message ?? serverError));
    this.name = "HubRpcError";
    this.serverError = serverError;
  }
}

/** 可注入的 WS 传输：浏览器 WebSocket 无法自定义 HTTP 头，gateway 模式由 Tauri 原生 transport 实现 */
/** 浏览器 WS 与 Tauri 原生 transport 共用形状；handler 用宽签名兼容两者 */
export interface SocketLike {
  onopen: ((this: any, ev: any) => any) | null;
  onmessage: ((this: any, ev: any) => any) | null;
  onclose: ((this: any, ev: any) => any) | null;
  onerror: ((this: any, ev: any) => any) | null;
  send(data: string): void;
  close(): void;
}

export interface HubClientOptions {
  heartbeatIntervalMs?: number;
  maxReconnectDelayMs?: number;
  /** 自定义 WS 构造器：gateway 模式注入带 X-Public-Token 头的 Tauri transport */
  createSocket?: (url: string, headers: Record<string, string>) => SocketLike;
  /** 当前连接需携带的自定义头（由 connect 时按档案推导） */
  headers?: Record<string, string>;
  /** 连续重连失败达到阈值时触发：供上层切换到下一个 gateway 档案 */
  onExhausted?: () => void;
  /** 触发 onExhausted 的连续失败次数（默认 4） */
  exhaustAfter?: number;
}

export class HubClient {
  attachmentVersion = 0;
  private ws?: SocketLike;
  private url?: string;
  private callbacks?: {
    onOpen: () => void;
    onFailure: (msg: string) => void;
  };

  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (value: Record<string, unknown>) => void;
      reject: (reason: unknown) => void;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();

  private eventListeners = new Set<EventListener>();
  private openListeners = new Set<OpenListener>();
  private closeListeners = new Set<CloseListener>();
  private errorListeners = new Set<ErrorListener>();
  private stateListeners = new Set<StateListener>();

  private heartbeatTimer?: number;
  private reconnectTimer?: number;
  private reconnectAttempt = 0;
  private reconnecting = false;
  private shouldReconnect = true;
  private closed = false;
  private hadError = false;
  private exhaustedFired = false;

  isConnected = false;
  connectionState: ConnectionState = "offline";
  private options: HubClientOptions;

  constructor(options: HubClientOptions = {}) {
    this.options = options;
  }

  private setConnectionState(state: ConnectionState) {
    if (this.connectionState === state) return;
    this.connectionState = state;
    this.stateListeners.forEach((l) => l(state));
  }

  connect(url: string, onOpen: () => void, onFailure: (msg: string) => void) {
    this.disconnect(false);
    this.url = url;
    this.callbacks = { onOpen, onFailure };
    this.closed = false;
    this.shouldReconnect = true;
    this.hadError = false;
    this.reconnectAttempt = 0;
    this.setConnectionState("connecting");
    this._connect();
  }

  private _connect() {
    if (this.ws) {
      const old = this.ws;
      this.ws = undefined;
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      try {
        old.close();
      } catch {}
    }

    if (!this.url) {
      this.setConnectionState("offline");
      return;
    }

    this.setConnectionState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    let ws: SocketLike;
    try {
      ws = this.options.createSocket
        ? this.options.createSocket(this.url, this.options.headers ?? {})
        : new WebSocket(this.url);
    } catch (e) {
      this._onFailure(String(e));
      return;
    }
    this.ws = ws;
    let closeHandled = false;
    const handleClose = (code?: number, reason?: string) => {
      if (closeHandled || this.ws !== ws) return;
      closeHandled = true;
      this._onClose(code, reason);
    };
    ws.onopen = () => {
      if (closeHandled || this.ws !== ws) return;
      this._onOpen();
    };
    ws.onmessage = (ev) => {
      if (closeHandled || this.ws !== ws) return;
      this._onMessage(ev.data);
    };
    ws.onclose = (ev) => handleClose(ev?.code, ev?.reason);
    ws.onerror = () => {
      if (closeHandled || this.ws !== ws) return;
      this._onFailure("websocket error");
      handleClose(1006, "websocket error");
    };
  }

  private _onOpen() {
    this.isConnected = true;
    this.reconnectAttempt = 0;
    this.exhaustedFired = false;
    this.reconnecting = false;
    this.hadError = false;
    this.setConnectionState("open");
    this._startHeartbeat();
    this.openListeners.forEach((l) => l());
    this.callbacks?.onOpen();
  }

  private _handleText(text: string) {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(text);
    } catch {
      return;
    }

    const id = typeof obj.id === "number" ? obj.id : undefined;
    if (id !== undefined && this.pending.has(id)) {
      const { resolve, reject, timer } = this.pending.get(id)!;
      if (timer) clearTimeout(timer);
      this.pending.delete(id);
      if (obj.error !== undefined) {
        reject(new HubRpcError(obj.error));
      } else {
        resolve(((obj.result ?? {}) as Record<string, unknown>) || {});
      }
      return;
    }

    this.eventListeners.forEach((l) => l(obj));
  }

  private _onMessage(data: unknown) {
    if (typeof data === "string") return this._handleText(data);
    if (data instanceof Blob) {
      data.text().then((text) => this._handleText(text)).catch(() => {});
      return;
    }
    if (data instanceof ArrayBuffer) {
      return this._handleText(new TextDecoder().decode(data));
    }
  }

  private _onClose(code?: number, reason?: string) {
    this.isConnected = false;
    this._stopHeartbeat();
    this.setConnectionState(!this.closed && this.shouldReconnect ? "reconnecting" : "offline");
    if (this.hadError) {
      this.closeListeners.forEach((l) => l(code, reason));
    } else {
      this._failPending(new HubRpcCancelledError("connection closed"));
      this.closeListeners.forEach((l) => l(code, reason));
      this.callbacks?.onFailure("connection closed");
    }
    if (!this.closed && this.shouldReconnect) {
      this._scheduleReconnect();
    }
  }

  private _onFailure(msg: string) {
    this.hadError = true;
    this.isConnected = false;
    this._stopHeartbeat();
    this._failPending(new Error(msg));
    this.errorListeners.forEach((l) => l(msg));
    this.callbacks?.onFailure(msg);
    if (!this.closed && this.shouldReconnect) this._scheduleReconnect();
  }

  private _failPending(err: Error) {
    const copy = new Map(this.pending);
    this.pending.clear();
    copy.forEach((d) => {
      if (d.timer) clearTimeout(d.timer);
      d.reject(err);
    });
  }

  private _scheduleReconnect() {
    if (this.reconnecting || this.closed || !this.url) return;
    this.reconnecting = true;
    this.setConnectionState("reconnecting");
    // 退避封顶 5s+jitter：hub 重启恢复红线 <30s——旧默认 60s 封顶下单次睡眠即越线
    const delay = Math.min(
      1000 * Math.pow(2, this.reconnectAttempt) * (0.5 + Math.random() * 0.5),
      this.options.maxReconnectDelayMs ?? 5000,
    );
    this.reconnectAttempt++;
    if (!this.exhaustedFired && this.reconnectAttempt >= (this.options.exhaustAfter ?? 4)) {
      this.exhaustedFired = true;
      this.options.onExhausted?.();
    }
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.reconnecting = false;
      if (!this.closed) this._connect();
    }, delay);
  }

  private _clearReconnect() {
    if (this.reconnectTimer !== undefined) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.reconnecting = false;
  }

  private _startHeartbeat() {
    this._stopHeartbeat();
    const interval = this.options.heartbeatIntervalMs ?? 20000;
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.isConnected) {
        try {
          this.ws.send(JSON.stringify({ method: "ping" }));
        } catch {}
      }
    }, interval);
  }

  private _stopHeartbeat() {
    if (this.heartbeatTimer !== undefined) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 0): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (!ws || !this.isConnected) {
      return Promise.reject(new HubRpcCancelledError("not connected"));
    }
    const id = this.nextId++;
    const msg = { id, method, params };

    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            this.pending.delete(id);
            reject(new Error("rpc timeout"));
          }, timeoutMs)
        : undefined;
      this.pending.set(id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify(msg));
      } catch (e) {
          if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  disconnect(stopReconnect = true) {
    this._clearReconnect();
    if (stopReconnect) {
      this.closed = true;
      this.shouldReconnect = false;
    }
    this._stopHeartbeat();
    if (this.ws) {
      const old = this.ws;
      this.ws = undefined;
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      try {
        old.close();
      } catch {}
    }
    this.isConnected = false;
    this.setConnectionState("offline");
    this._failPending(new HubRpcCancelledError("disconnected"));
  }

  addEventListener(type: "event", listener: EventListener): () => void;
  addEventListener(type: "open", listener: OpenListener): () => void;
  addEventListener(type: "close", listener: CloseListener): () => void;
  addEventListener(type: "error", listener: ErrorListener): () => void;
  addEventListener(type: "state", listener: StateListener): () => void;
  addEventListener(
    type: "event" | "open" | "close" | "error" | "state",
    listener: EventListener | OpenListener | CloseListener | ErrorListener | StateListener,
  ): () => void {
    const wrapped = listener as unknown as () => void;
    if (type === "event") this.eventListeners.add(listener as EventListener);
    else if (type === "open") this.openListeners.add(listener as OpenListener);
    else if (type === "close") this.closeListeners.add(listener as CloseListener);
    else if (type === "error") this.errorListeners.add(listener as ErrorListener);
    else if (type === "state") this.stateListeners.add(listener as StateListener);
    return () => {
      if (type === "event") this.eventListeners.delete(listener as EventListener);
      else if (type === "open") this.openListeners.delete(listener as OpenListener);
      else if (type === "close") this.closeListeners.delete(listener as CloseListener);
      else if (type === "error") this.errorListeners.delete(listener as ErrorListener);
      else if (type === "state") this.stateListeners.delete(listener as StateListener);
      void wrapped;
    };
  }

  removeEventListener(
    type: "event" | "open" | "close" | "error" | "state",
    listener: EventListener | OpenListener | CloseListener | ErrorListener | StateListener,
  ) {
    if (type === "event") this.eventListeners.delete(listener as EventListener);
    else if (type === "open") this.openListeners.delete(listener as OpenListener);
    else if (type === "close") this.closeListeners.delete(listener as CloseListener);
    else if (type === "error") this.errorListeners.delete(listener as ErrorListener);
    else if (type === "state") this.stateListeners.delete(listener as StateListener);
  }
}
