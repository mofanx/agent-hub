/**
 * Agent 组协调器：一个进程内按 Hub 下发的 gateway.config 列表自持多个 startAgent 实例。
 *
 * 初始列表来源：Hub 下发的 gateway.config / gateway.config.list 响应 > GATEWAY_URL（单 gateway 兼容）> gateways.json（离线兜底）。
 * 每个 gateway 用 url 作 key；gatewayToken / hubId / publicToken 逐项独立（Hub 侧 gateway.register 已向各 gateway 注册并拿到各自凭证），
 * 不再用「所有 gateway 共用同一凭证」的 fallback。
 */
import { WebSocket } from 'ws';
import { startAgent } from './agent.js';
import { readGateways } from './daemon.js';

type GroupOptions = {
  hubId: string;
  hubToken: string;
  /** 单 gateway 兼容 / 离线兜底用的默认凭证 */
  gatewayToken: string;
  publicToken?: string;
  localHubUrl: string;
  /** 单 gateway 兼容：hub-gateway up --to 的老用法 */
  to?: string;
};

type Entry = {
  url: string;
  gatewayToken: string;
  hubId: string;
  publicToken: string;
};

/** 只接受带完整注册结果的项；旧形态（无 hubId/publicToken）跳过 */
const parseList = (raw: unknown, fallback: {
  hubId: string; gatewayToken: string; publicToken?: string;
}): Map<string, Entry> => {
  const next = new Map<string, Entry>();
  if (!Array.isArray(raw)) return next;
  for (const g of raw) {
    const o = g as Record<string, unknown> | null;
    if (!o || typeof o.url !== 'string') continue;
    const url = o.url.replace(/\/$/, '');
    const gatewayToken = typeof o.gatewayToken === 'string' ? o.gatewayToken : '';
    const hubId = typeof o.hubId === 'string' ? o.hubId : '';
    const publicToken = typeof o.publicToken === 'string' ? o.publicToken : '';
    if (!gatewayToken || !hubId || !publicToken) continue;
    next.set(url, { url, gatewayToken, hubId, publicToken });
  }
  void fallback;
  return next;
};

export function startAgentGroup(opts: GroupOptions): void {
  const { hubToken, localHubUrl } = opts;
  const instances = new Map<string, { stop: () => void }>();

  /** 按目标列表增删实例；日志脱敏由 startAgent 内部 SECRETS 累加保证 */
  const apply = (target: Map<string, Entry>) => {
    for (const [url, inst] of instances) {
      if (!target.has(url)) {inst.stop(); instances.delete(url);}
    }
    for (const [url, entry] of target) {
      if (instances.has(url)) continue;
      instances.set(url, startAgent({
        hubId: entry.hubId,
        gatewayUrl: entry.url,
        gatewayToken: entry.gatewayToken,
        publicToken: entry.publicToken,
        localHubUrl,
        hubToken,
      }));
    }
  };

  // 离线兜底：`up --to` 单 gateway 兼容路径用自身凭证补齐注册结果（老 systemd 单元靠它起来）；
  // gateways.json 无注册结果的旧项跳过；Hub 上线后由下发的完整列表覆盖
  const initial = opts.to
    ? (opts.publicToken ? [{
        url: opts.to, gatewayToken: opts.gatewayToken,
        hubId: opts.hubId, publicToken: opts.publicToken,
        publicUrl: `${opts.to.replace(/\/$/, '')}/hub/${opts.hubId}`,
      }] : [])
    : readGateways().flatMap((g) => (g.gatewayToken && opts.publicToken ? [{
        url: g.to, gatewayToken: g.gatewayToken,
        hubId: opts.hubId, publicToken: opts.publicToken,
        publicUrl: `${g.to.replace(/\/$/, '')}/hub/${opts.hubId}`,
      }] : []));
  apply(parseList(initial, {
    hubId: opts.hubId, gatewayToken: opts.gatewayToken, publicToken: opts.publicToken,
  }));

  let hubWs: WebSocket | null = null;
  const connectHub = () => {
    if (hubWs && hubWs.readyState !== WebSocket.CLOSED) return;
    const base = localHubUrl.replace(/\/$/, '');
    const ws = new WebSocket(`${base}/?token=${encodeURIComponent(hubToken)}`);
    hubWs = ws;
    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {msg = JSON.parse(String(data)) as Record<string, unknown>;} catch {return;}
      const fallback = { hubId: opts.hubId, gatewayToken: opts.gatewayToken, publicToken: opts.publicToken };
      // 事件广播
      if (msg.method === 'gateway.config') {
        const target = parseList((msg.params as { gateways?: unknown } | undefined)?.gateways, fallback);
        // 空配置不覆盖离线兜底实例（up --to 老单元靠它常驻），有配置才按目标增删
        if (target.size > 0) apply(target);
        return;
      }
      // 主动查询 gateway.config.list 的响应
      if (msg.id === 'gw-group-list') {
        const target = parseList((msg.result as { gateways?: unknown } | undefined)?.gateways, fallback);
        if (target.size > 0) apply(target);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ id: 'gw-group-list', method: 'gateway.config.list', params: {} })));
    ws.on('close', () => {if (hubWs === ws) hubWs = null; setTimeout(connectHub, 5000);});
    ws.on('error', () => {});
  };
  connectHub();
}
