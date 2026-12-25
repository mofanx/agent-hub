/**
 * Agent 组协调器：一个进程内按 Hub 下发的 gateway.config 列表自持多个 startAgent 实例。
 *
 * 初始列表来源：Hub 下发的 gateway.config / gateway.config.list 响应 > GATEWAY_URL（单 gateway 兼容）> gateways.json（离线兜底）。
 * 每个 gateway 用规范化 url 作 key；gatewayToken / hubId / publicToken 逐项独立（Hub 侧 gateway.register 已向各 gateway 注册并拿到各自凭证），
 * 不再用「所有 gateway 共用同一凭证」的 fallback。
 * 凭证分发：Hub 广播/列表只含公开字段（不含 gatewayToken）；本机完整配置由 Hub 写入私有文件
 * （HUB_GATEWAY_CONFIG_FILE 或 Hub data 目录 gateway-configs.private.json）供本进程读取。
 */
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const PRIVATE_CONFIG_FILE = 'gateway-configs.private.json';
const normalizeUrl = (raw: string): string => raw.trim().replace(/\/+$/, '');

/** 只接受带 hubId/gatewayToken 的项；publicToken 可缺省（旧式 up / gateways.json 由 startAgent 自动生成并持久化） */
const parseList = (raw: unknown, known: Map<string, Entry>): Map<string, Entry> => {
  const next = new Map<string, Entry>();
  if (!Array.isArray(raw)) return next;
  for (const g of raw) {
    const o = g as Record<string, unknown> | null;
    if (!o || typeof o.url !== 'string') continue;
    const url = normalizeUrl(o.url);
    if (!url) continue;
    const prev = known.get(url);
    const gatewayToken = typeof o.gatewayToken === 'string' && o.gatewayToken ? o.gatewayToken : prev?.gatewayToken ?? '';
    const hubId = typeof o.hubId === 'string' && o.hubId ? o.hubId : prev?.hubId ?? '';
    const publicToken = typeof o.publicToken === 'string' && o.publicToken ? o.publicToken : prev?.publicToken ?? '';
    if (!gatewayToken || !hubId) continue;
    next.set(url, { url, gatewayToken, hubId, publicToken });
  }
  return next;
};

function privateConfigCandidates(): string[] {
  const out: string[] = [];
  const explicit = process.env.HUB_GATEWAY_CONFIG_FILE?.trim();
  if (explicit) return [explicit];
  const dataDir = process.env.HUB_DATA_DIR?.trim();
  if (dataDir) out.push(join(dataDir, PRIVATE_CONFIG_FILE));
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    out.push(resolve(here, '../../../hub/data', PRIVATE_CONFIG_FILE));
  } catch { /* import.meta.url 不可用时忽略 */ }
  out.push(resolve(process.cwd(), 'hub/data', PRIVATE_CONFIG_FILE));
  out.push(resolve(process.cwd(), '../../hub/data', PRIVATE_CONFIG_FILE));
  return [...new Set(out)];
}

function readPrivateConfigs(): { configured: boolean; list: Map<string, Entry> } | null {
  for (const file of privateConfigCandidates()) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { configured?: unknown; gateways?: unknown };
      if (!data || !Array.isArray(data.gateways)) continue;
      return { configured: data.configured === true, list: parseList(data.gateways, new Map()) };
    } catch { /* 尝试下一个候选路径 */ }
  }
  return null;
}

export function startAgentGroup(opts: GroupOptions): void {
  const { hubToken, localHubUrl } = opts;
  const instances = new Map<string, { stop: () => void; entry: Entry }>();
  const knownSecrets = new Map<string, Entry>();
  const sameEntry = (a: Entry, b: Entry): boolean =>
    a.url === b.url && a.gatewayToken === b.gatewayToken && a.hubId === b.hubId && a.publicToken === b.publicToken;

  /** 按目标列表增删实例；日志脱敏由 startAgent 内部 SECRETS 累加保证 */
  const apply = (target: Map<string, Entry>, allowEmpty: boolean) => {
    if (target.size === 0 && !allowEmpty) return;
    for (const [url, inst] of [...instances]) {
      const next = target.get(url);
      if (!next || !sameEntry(inst.entry, next)) {
        inst.stop();
        instances.delete(url);
      }
    }
    for (const [url, entry] of target) {
      if (instances.has(url)) continue;
      try {
        const inst = startAgent({
          hubId: entry.hubId,
          gatewayUrl: entry.url,
          gatewayToken: entry.gatewayToken,
          publicToken: entry.publicToken,
          localHubUrl,
          hubToken,
          isolateFatal: true,
        });
        instances.set(url, { stop: inst.stop, entry });
        knownSecrets.set(url, entry);
      } catch (err) {
        console.error(`[gateway-group] failed to start ${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

  // 离线兜底：`up --to` 单 gateway 兼容路径用自身凭证补齐注册结果（老 systemd 单元靠它起来）；
  // 缺省 publicToken 由 startAgent 自动生成/持久化；gateways.json 无 gatewayToken 的旧项用 opts 默认值
  const initialRaw = opts.to
    ? [{
        url: opts.to, gatewayToken: opts.gatewayToken,
        hubId: opts.hubId, publicToken: opts.publicToken ?? '',
      }]
    : readGateways().flatMap((g) => {
        const gatewayToken = g.gatewayToken || opts.gatewayToken;
        return gatewayToken
          ? [{
              url: g.to, gatewayToken, hubId: opts.hubId,
              publicToken: opts.publicToken ?? '',
            }]
          : [];
      });
  const initial = parseList(initialRaw, knownSecrets);
  for (const [url, entry] of initial) knownSecrets.set(url, entry);
  apply(initial, false);

  const handleConfig = (rawGateways: unknown, configuredFlag: unknown) => {
    const rawCount = Array.isArray(rawGateways) ? rawGateways.length : 0;
    const msgTarget = parseList(rawGateways, knownSecrets);
    const priv = readPrivateConfigs();
    let target = msgTarget;
    let configured = configuredFlag === true || msgTarget.size > 0;
    if (priv && (priv.list.size > 0 || priv.configured)) {
      target = priv.list;
      configured = configured || priv.configured;
    }
    // 私有文件不可见且公开列表里的新 gateway 无法解析部署层凭证时，不误停现有实例
    if (!priv && rawCount > 0 && msgTarget.size === 0) {
      console.warn('[gateway-group] cannot resolve gatewayToken from public config (missing private config file)');
      return;
    }
    for (const [url, entry] of target) knownSecrets.set(url, entry);
    apply(target, configured);
  };

  let hubWs: WebSocket | null = null;
  const connectHub = () => {
    if (hubWs && hubWs.readyState !== WebSocket.CLOSED) return;
    const base = localHubUrl.replace(/\/+$/, '');
    const ws = new WebSocket(`${base}/?token=${encodeURIComponent(hubToken)}`);
    hubWs = ws;
    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {msg = JSON.parse(String(data)) as Record<string, unknown>;} catch {return;}
      // 事件广播：重新读取私有文件并调和实例（空列表且 configured=true 时停止全部）
      if (msg.method === 'gateway.config') {
        const p = msg.params as { gateways?: unknown; configured?: unknown } | undefined;
        handleConfig(p?.gateways, p?.configured);
        return;
      }
      // 主动查询 gateway.config.list 的响应
      if (msg.id === 'gw-group-list') {
        const r = msg.result as { gateways?: unknown; configured?: unknown } | undefined;
        handleConfig(r?.gateways, r?.configured);
      }
    });
    ws.on('open', () => ws.send(JSON.stringify({ id: 'gw-group-list', method: 'gateway.config.list', params: {} })));
    ws.on('close', () => {if (hubWs === ws) hubWs = null; setTimeout(connectHub, 5000);});
    ws.on('error', () => {});
  };
  connectHub();
}
