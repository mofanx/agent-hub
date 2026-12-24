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
let listening = false;
const sockets = new Map<number, TauriSocket>();

class TauriSocket implements SocketLike {
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  connId = 0;
  closed = false;

  send(data: string): void {
    if (!this.connId || this.closed) return;
    invoke("ws_send", { connId: this.connId, data }).catch(() => {});
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const id = this.connId;
    sockets.delete(id);
    if (id) invoke("ws_close", { connId: id }).catch(() => {});
  }
}

async function ensureListening(): Promise<void> {
  if (listening) return;
  listening = true;
  const bind = async (event: string, fn: (e: WsEvent) => void) => {
    const un = await listen<WsEvent>(event, (payload) => fn(payload.payload));
    unlisteners.push(un);
  };
  await bind("ws://open", (e) => {
    const s = sockets.get(e.connId);
    if (s) s.onopen?.call(s, new Event("open"));
  });
  await bind("ws://message", (e) => {
    const s = sockets.get(e.connId);
    if (s && e.data !== undefined) s.onmessage?.call(s, { data: e.data });
  });
  await bind("ws://close", (e) => {
    const s = sockets.get(e.connId);
    sockets.delete(e.connId);
    if (s) s.onclose?.call(s, { code: e.code, reason: e.reason });
  });
  await bind("ws://error", (e) => {
    const s = sockets.get(e.connId);
    if (s) s.onerror?.call(s, new Event("error"));
  });
}

/** 供 HubClient 注入：返回占位 socket，Rust 侧连上后由事件激活 handler */
export function createTauriSocket(url: string, headers: Record<string, string>): SocketLike {
  const s = new TauriSocket();
  void ensureListening().then(async () => {
    try {
      const connId = await invoke<number>("ws_connect", { url, headers });
      s.connId = connId;
      if (s.closed) { invoke("ws_close", { connId }).catch(() => {}); return; }
      sockets.set(connId, s);
      // Rust 侧已建链；在此触发 onopen，避免 open 事件早于 connId 注册
      s.onopen?.call(s, new Event("open"));
    } catch (e) {
      s.onerror?.call(s, new Event("error"));
    }
  });
  return s;
}

/** 应用退出时解绑事件监听（可选） */
export async function disposeTauriWs(): Promise<void> {
  for (const un of unlisteners) un();
  unlisteners = [];
  listening = false;
}

const resolveCache = new Map<string, string>();

/** 按 (wss 根地址, publicToken) 反查 hubId，返回完整 /hub/<hubId> 地址；走 Header 不进 URL */
export async function resolveGateway(address: string, publicToken: string): Promise<string> {
  if (address.includes("/hub/")) return address;
  const key = `${address}|${publicToken}`;
  const cached = resolveCache.get(key);
  if (cached) return cached;
  const httpBase = address.replace(/^wss:/, "https:").replace(/^ws:/, "http:").replace(/\/+$/, "");
  try {
    const resp = await fetch(`${httpBase}/resolve`, { headers: { "X-Public-Token": publicToken } });
    if (!resp.ok) return address;
    const data = await resp.json() as { publicUrl?: string };
    const resolved = data.publicUrl?.replace(/^ws:/, address.startsWith("wss:") ? "wss:" : "ws:");
    if (!resolved) return address;
    resolveCache.set(key, resolved);
    return resolved;
  } catch {
    return address;
  }
}

export function clearResolveCache(address: string, publicToken: string): void {
  resolveCache.delete(`${address}|${publicToken}`);
}
