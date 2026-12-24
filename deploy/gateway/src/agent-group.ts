/**
 * Agent 组协调器：一个进程内按 Hub 下发的 gateway.config 列表自持多个 startAgent 实例，
 * 实现「客户端添加 gateway → Hub 广播 → 各 Hub 的 agent 自动注册」，无需 systemd/手动改配置。
 *
 * 初始列表来源：Hub 下发的 gateway.config / gateway.config.list 响应 > GATEWAY_URL（单 gateway 兼容）> gateways.json（离线兜底）。
 * 每个 gateway 用 url 作 key；publicToken 与 hubId 全局共享（resolvePublicToken 按 hubId 持久化）。
 */
import { WebSocket } from 'ws';
import { startAgent } from './agent.js';
import { readGateways } from './daemon.js';

type GroupOptions = {
  hubId: string;
  hubToken: string;
  /** 默认 GATEWAY_TOKEN：列表项未单独指定时使用 */
  gatewayToken: string;
  publicToken?: string;
  localHubUrl: string;
  /** 单 gateway 兼容：hub-gateway up --to 的老用法 */
  to?: string;
};

type Entry = { url: string; gatewayToken: string };

const parseList = (raw: unknown, fallbackToken: string): Map<string, Entry> => {
  const next = new Map<string, Entry>();
  if (!Array.isArray(raw)) return next;
  for (const g of raw) {
    const o = g as Record<string, unknown> | null;
    if (!o || typeof o.url !== 'string') continue;
    const url = o.url.replace(/\/$/, '');
    next.set(url, { url, gatewayToken: typeof o.gatewayToken === 'string' ? o.gatewayToken : fallbackToken });
  }
  return next;
};

export function startAgentGroup(opts: GroupOptions): void {
  const { hubId, hubToken, publicToken, localHubUrl } = opts;
  const instances = new Map<string, { stop: () => void }>();

  /** 按目标列表增删实例；日志脱敏由 startAgent 内部 SECRETS 累加保证 */
  const apply = (target: Map<string, Entry>) => {
    for (const [url, inst] of instances) {
      if (!target.has(url)) { inst.stop(); instances.delete(url);}
    }
    for (const [url, entry] of target) {
      if (instances.has(url)) continue;
      instances.set(url, startAgent({
        hubId,
        gatewayUrl: entry.url,
        gatewayToken: entry.gatewayToken,
        publicToken,
        localHubUrl,
        hubToken,
      }));
    }
  };

  // 离线兜底：单 gateway 兼容 或 gateways.json 列表（Hub 上线后会被下发的列表覆盖）
  const initial = opts.to
    ? [{ to: opts.to }]
    : readGateways();
  apply(parseList(initial.map((g) => ({ url: g.to, gatewayToken: g.gatewayToken ?? opts.gatewayToken })), opts.gatewayToken));

  let hubWs: WebSocket | null = null;
  const connectHub = () => {
    if (hubWs && hubWs.readyState !== WebSocket.CLOSED) return;
    const base = localHubUrl.replace(/\/$/, '');
    const ws = new WebSocket(`${base}/?token=${encodeURIComponent(hubToken)}`);
    hubWs = ws;
    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {msg = JSON.parse(String(data)) as Record<string, unknown>;} catch {return;}
      // 事件广播
      if (msg.method === 'gateway.config') {
        apply(parseList((msg.params as { gateways?: unknown } | undefined)?.gateways, opts.gatewayToken));
        return;
      }
      // 主动查询 gateway.config.list 的响应
      if (msg.id === 'gw-group-list') {
        apply(parseList((msg.result as { gateways?: unknown } | undefined)?.gateways, opts.gatewayToken));
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ id: 'gw-group-list', method: 'gateway.config.list', params: {} })));
    ws.on('close', () => {if (hubWs === ws) hubWs = null; setTimeout(connectHub, 5000);});
    ws.on('error', () => {});
  };
  connectHub();
}
