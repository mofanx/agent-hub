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
  return String(raw ?? "").trim().replace(/\/+$/, "");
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

export function serializeGatewayConfigs(list: GatewayConfig[]): string {
  return JSON.stringify({ gateways: list });
}

export const GATEWAY_CONFIG_META_KEY = META_KEY;
export const GATEWAY_CONFIG_EVENT = "gateway.config";
