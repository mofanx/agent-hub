/**
 * Hub 侧集中式 gateway 配置：客户端经「Gateway 服务配置」填 (服务地址, Gateway Token)，
 * Hub 用该 token 向 gateway 发起注册、拿到 gateway 侧独立分配的 (publicUrl, publicToken)，
 * 持久化到 meta 并广播给所有 hub-gateway agent 自持实例。
 * 每个 gateway 有自己的凭证，互不共享；用户填的「独立地址+独立 token」就来自本配置。
 */

export type GatewayConfig = {
  /** wss 根地址，如 wss://gw.example.com:8788 */
  url: string;
  /** 该 gateway 的 GATEWAY_TOKEN（Hub 侧注册用，部署层凭证） */
  gatewayToken: string;
  /** gateway 侧为本次注册分配的 hubId（不进用户界面） */
  hubId: string;
  /** gateway 侧独立分配的公网客户端凭证 */
  publicToken: string;
  /** 独立接入地址 wss://<host>/hub/<hubId> */
  publicUrl: string;
};

const META_KEY = "gateways.v1";

/** gateway 私有配置文件名：Hub 写入 data 目录，供本机 gateway agent 组读取部署层凭证 */
export const GATEWAY_AGENT_CONFIG_FILE = "gateway-configs.private.json";

export const SAFE_URL = /^wss?:\/\/[\w.\-:]+(\/\S*)?$/;
export const SAFE_TOKEN = /^[a-zA-Z0-9_-]{16,256}$/;
const SAFE_HUB_ID = /^[a-zA-Z0-9_-]{16,64}$/;

/** 客户端可见的 gateway 配置：剥离部署层 gatewayToken */
export type PublicGatewayConfig = Omit<GatewayConfig, "gatewayToken">;

export function normalizeGatewayUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]+)(\/.*)?$/.exec(s);
  if (!m) return s.replace(/\/+$/, "");
  const scheme = m[1]!.toLowerCase();
  const authority = m[2]!;
  let host = authority;
  let port = "";
  const colon = authority.lastIndexOf(":");
  if (colon > -1 && /^\d+$/.test(authority.slice(colon + 1))) {
    host = authority.slice(0, colon);
    port = authority.slice(colon + 1);
  }
  host = host.toLowerCase();
  const portNum = port ? Number(port) : 0;
  if ((scheme === "ws" && portNum === 80) || (scheme === "wss" && portNum === 443)) port = "";
  const path = (m[3] ?? "").replace(/\/+$/, "");
  return `${scheme}://${host}${port ? `:${port}` : ""}${path}`;
}

export function publicGatewayConfigs(list: GatewayConfig[]): PublicGatewayConfig[] {
  return list.map(({ url, hubId, publicToken, publicUrl }) => ({ url, hubId, publicToken, publicUrl }));
}

export function parseGatewayConfigs(raw: string | undefined): GatewayConfig[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { gateways?: unknown };
    const list = Array.isArray(data?.gateways) ? data.gateways : [];
    const out: GatewayConfig[] = [];
    for (const g of list) {
      const o = g as Record<string, unknown> | null;
      const url = normalizeGatewayUrl(o?.url);
      if (!o || !SAFE_URL.test(url)) continue;
      const gatewayToken = String(o.gatewayToken ?? "");
      const hubId = String(o.hubId ?? "");
      const publicToken = String(o.publicToken ?? "");
      const publicUrl = normalizeGatewayUrl(o.publicUrl);
      // 旧形态（只有 url/可选 token）无注册结果，跳过
      if (!SAFE_TOKEN.test(gatewayToken) || !SAFE_TOKEN.test(publicToken) ||
          !SAFE_HUB_ID.test(hubId) || !SAFE_URL.test(publicUrl)) continue;
      out.push({ url, gatewayToken, hubId, publicToken, publicUrl });
    }
    return out;
  } catch {
    return [];
  }
}

/** 注册结果落库：按规范化 url 去重（同一 gateway 重新注册即刷新一对凭证） */
export function addGatewayConfig(list: GatewayConfig[], input: {
  url?: unknown; gatewayToken?: unknown; hubId?: unknown;
  publicToken?: unknown; publicUrl?: unknown;
}): GatewayConfig[] {
  const url = normalizeGatewayUrl(input.url);
  const gatewayToken = String(input.gatewayToken ?? "").trim();
  const hubId = String(input.hubId ?? "").trim();
  const publicToken = String(input.publicToken ?? "").trim();
  const publicUrl = normalizeGatewayUrl(input.publicUrl);
  if (!SAFE_URL.test(url)) throw new Error("invalid gateway url");
  if (!SAFE_TOKEN.test(gatewayToken)) throw new Error("invalid gateway token");
  if (!SAFE_HUB_ID.test(hubId)) throw new Error("invalid hubId");
  if (!SAFE_TOKEN.test(publicToken)) throw new Error("invalid public token");
  if (!SAFE_URL.test(publicUrl)) throw new Error("invalid public url");
  return [...list.filter((g) => g.url !== url), { url, gatewayToken, hubId, publicToken, publicUrl }];
}

export function removeGatewayConfig(list: GatewayConfig[], url: unknown): GatewayConfig[] {
  const u = normalizeGatewayUrl(url);
  return list.filter((g) => g.url !== u);
}

export type GatewayRegisterMode = "reuse" | "new";

/** 缺省按 reuse 处理；只有显式 new 才强制新建 */
export function parseGatewayRegisterMode(raw: unknown): GatewayRegisterMode {
  return raw === "new" ? "new" : "reuse";
}

/** Node 侧探测现有 hub 槽位是否仍活跃：GET <http(s) root>/resolve + X-Public-Token。
 *  仅 HTTP 200 且（如提供 expectedHubId）响应 JSON 的 hubId 与之一致才视为可复用；
 *  不走浏览器 CORS；超时/网络错误/非 200/响应不可解析一律返回 false 交给调用方回退新建。 */
export async function probeGatewaySlot(
  publicUrl: string,
  publicToken: string,
  expectedHubId?: string,
  timeoutMs = 3000,
): Promise<boolean> {
  try {
    const u = new URL(publicUrl);
    if (u.protocol !== "wss:" && u.protocol !== "ws:") return false;
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = "/resolve";
    u.search = "";
    u.hash = "";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(u, {
        method: "GET",
        headers: { "X-Public-Token": publicToken },
        signal: ctrl.signal,
      });
      if (res.status !== 200) {
        try { await res.body?.cancel(); } catch { /* 忽略响应体取消费用 */ }
        return false;
      }
      if (!expectedHubId) {
        try { await res.body?.cancel(); } catch { /* 忽略响应体取消费用 */ }
        return true;
      }
      const data = await res.json() as { hubId?: unknown } | null;
      return !!data && typeof data === "object" && data.hubId === expectedHubId;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

const gatewayRegisterTails = new Map<string, Promise<void>>();

/** 同一规范化 gateway URL 的注册请求串行执行，不同 URL 可并发；前序失败不阻塞后续。 */
export function serializeGatewayRegister<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = gatewayRegisterTails.get(key) ?? Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.then(() => undefined, () => undefined);
  gatewayRegisterTails.set(key, tail);
  void tail.then(() => {
    if (gatewayRegisterTails.get(key) === tail) gatewayRegisterTails.delete(key);
  });
  return run;
}

/** gateway.register 的幂等复用/强制新建决策（独立于 WebSocket 注册便于单测）：
 *  mode=reuse 且同 URL + 同 gatewayToken 的旧槽位经 probe 确认存活 → 原样返回旧凭证且不改配置；
 *  其余情况（无记录/token 变化/槽位失效/mode=new）→ 调 register 新建并替换旧配置；register 失败抛出，旧配置不动。
 *  列表来源可为数组或 getter：等待 probe/register 期间若配置被并发修改，结束时会重新读取最新列表，
 *  避免用 await 前的快照覆盖并发变更或复活已删除配置。 */
export async function registerOrReuseGateway(
  list: GatewayConfig[] | (() => GatewayConfig[]),
  input: { url?: unknown; gatewayToken?: unknown; mode?: unknown; hubIdentity?: unknown },
  deps: {
    probe: (publicUrl: string, publicToken: string, expectedHubId?: string) => Promise<boolean>;
    register: (url: string, gatewayToken: string) => Promise<{
      hubId: string; publicToken: string; publicUrl: string;
    }>;
  },
): Promise<{
  configs: GatewayConfig[];
  entry: GatewayConfig | null;
  result: { publicUrl: string; publicToken: string; reused: boolean; hubIdentity?: string };
}> {
  const readList = () => typeof list === "function" ? list() : list;
  const url = normalizeGatewayUrl(input.url);
  const gatewayToken = String(input.gatewayToken ?? "").trim();
  const hubIdentity = typeof input.hubIdentity === "string" && input.hubIdentity
    ? input.hubIdentity
    : undefined;
  if (!SAFE_URL.test(url)) throw new Error("invalid gateway url");
  if (!SAFE_TOKEN.test(gatewayToken)) throw new Error("invalid gateway token");
  if (parseGatewayRegisterMode(input.mode) === "reuse") {
    const existing = readList().find((g) => g.url === url && g.gatewayToken === gatewayToken);
    if (existing && await deps.probe(existing.publicUrl, existing.publicToken, existing.hubId).catch(() => false)) {
      return {
        configs: readList(),
        entry: null,
        result: {
          publicUrl: existing.publicUrl,
          publicToken: existing.publicToken,
          reused: true,
          ...(hubIdentity ? { hubIdentity } : {}),
        },
      };
    }
  }
  const reg = await deps.register(url, gatewayToken);
  const entry = addGatewayConfig([], {
    url, gatewayToken, hubId: reg.hubId,
    publicToken: reg.publicToken, publicUrl: reg.publicUrl,
  })[0]!;
  const configs = addGatewayConfig(readList(), entry);
  return {
    configs,
    entry,
    result: {
      publicUrl: reg.publicUrl,
      publicToken: reg.publicToken,
      reused: false,
      ...(hubIdentity ? { hubIdentity } : {}),
    },
  };
}

export function serializeGatewayConfigs(list: GatewayConfig[]): string {
  return JSON.stringify({ gateways: list });
}

export const GATEWAY_CONFIG_META_KEY = META_KEY;
export const GATEWAY_CONFIG_EVENT = "gateway.config";
