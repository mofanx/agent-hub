/**
 * Tauri 原生 WS transport：gateway 模式需要 X-Public-Token Header，浏览器 WebSocket 加不了头，
 * 由 Rust 侧 tokio-tungstenite 发起连接、Tauri 事件双向桥接。
 * token 全程走 Header，不进 URL/日志。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { SocketLike } from "./client";

type WsEvent = {
  connId: number;
  data?: string;
  code?: number;
  reason?: string;
};

let unlisteners: Array<() => void> = [];
let listeningPromise: Promise<void> | null = null;
const sockets = new Map<number, TauriSocket>();
let nextConnId = Date.now();
const RESOLVE_TIMEOUT_MS = 5000;

class TauriSocket implements SocketLike {
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  connId: number;
  closed = false;

  constructor(connId: number) {
    this.connId = connId;
  }

  send(data: string): void {
    if (!this.connId || this.closed) return;
    invoke("ws_send", { connId: this.connId, data }).catch(() => {
      failSocket(this, "transport send failed");
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const id = this.connId;
    sockets.delete(id);
    if (id) invoke("ws_close", { connId: id }).catch(() => {});
  }
}

function failSocket(s: TauriSocket, reason?: string): void {
  if (s.closed) return;
  s.onerror?.call(s, new Event("error"));
  if (s.closed) return;
  s.closed = true;
  sockets.delete(s.connId);
  if (s.connId) invoke("ws_close", { connId: s.connId }).catch(() => {});
  s.onclose?.call(s, { code: 1006, reason });
}

async function setupListeners(): Promise<void> {
  const bind = async (event: string, fn: (e: WsEvent) => void) => {
    const un = await listen<WsEvent>(event, (payload) => fn(payload.payload));
    unlisteners.push(un);
  };
  await bind("ws://open", (e) => {
    const s = sockets.get(e.connId);
    if (s && !s.closed) s.onopen?.call(s, new Event("open"));
  });
  await bind("ws://message", (e) => {
    const s = sockets.get(e.connId);
    if (s && !s.closed && e.data !== undefined) s.onmessage?.call(s, { data: e.data });
  });
  await bind("ws://close", (e) => {
    const s = sockets.get(e.connId);
    sockets.delete(e.connId);
    if (!s || s.closed) return;
    s.closed = true;
    s.onclose?.call(s, { code: e.code, reason: e.reason });
  });
  await bind("ws://error", (e) => {
    const s = sockets.get(e.connId);
    if (s) failSocket(s, e.data);
  });
}

function ensureListening(): Promise<void> {
  if (!listeningPromise) {
    listeningPromise = setupListeners().catch((e) => {
      for (const un of unlisteners) un();
      unlisteners = [];
      listeningPromise = null;
      throw e;
    });
  }
  return listeningPromise;
}

/** 供 HubClient 注入：预分配 connId 并注册事件路由后再发起连接，避免早到事件丢失 */
export function createTauriSocket(url: string, headers: Record<string, string>): SocketLike {
  const connId = nextConnId++;
  const s = new TauriSocket(connId);
  void (async () => {
    try {
      await ensureListening();
      if (s.closed) return;
      sockets.set(connId, s);
      await invoke<void>("ws_connect", { connId, url, headers });
      if (s.closed) {
        sockets.delete(connId);
        invoke("ws_close", { connId }).catch(() => {});
      }
    } catch (e) {
      sockets.delete(connId);
      failSocket(s, e instanceof Error ? e.message : String(e));
    }
  })();
  return s;
}

/** 应用退出时解绑事件监听（可选） */
export async function disposeTauriWs(): Promise<void> {
  for (const un of unlisteners) un();
  unlisteners = [];
  listeningPromise = null;
}

const resolveCache = new Map<string, string>();

export function adaptResolvedGatewayUrl(resolved: string, requestAddress: string): string | null {
  const scheme = /^wss:\/\//i.test(requestAddress) ? "wss:" : "ws:";
  if (/^wss?:\/\//i.test(resolved)) return resolved.replace(/^wss?:\/\//i, `${scheme}//`);
  if (resolved.startsWith("/")) {
    const host = requestAddress.replace(/^wss?:\/\//i, "").split("/")[0];
    return host ? `${scheme}//${host}${resolved}` : null;
  }
  return null;
}

/** 按 (wss 根地址, publicToken) 反查 hubId，返回完整 /hub/<hubId> 地址；走 Header 不进 URL */
export async function resolveGateway(
  address: string,
  publicToken: string,
  timeoutMs = RESOLVE_TIMEOUT_MS,
): Promise<string> {
  if (address.includes("/hub/")) return address;
  const key = `${address}|${publicToken}`;
  const cached = resolveCache.get(key);
  if (cached) return cached;
  const httpBase = address.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${httpBase}/resolve`, {
      headers: { "X-Public-Token": publicToken },
      signal: controller.signal,
    });
    if (!resp.ok) return address;
    const data = await resp.json() as { publicUrl?: string };
    const resolved = typeof data.publicUrl === "string"
      ? adaptResolvedGatewayUrl(data.publicUrl, address)
      : null;
    if (!resolved) return address;
    resolveCache.set(key, resolved);
    return resolved;
  } catch {
    return address;
  } finally {
    clearTimeout(timer);
  }
}

export function clearResolveCache(address: string, publicToken: string): void {
  resolveCache.delete(`${address}|${publicToken}`);
}
