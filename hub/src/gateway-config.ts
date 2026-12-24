/**
 * Hub 侧集中式 gateway 配置：客户端经 RPC 增删，Hub 持久化到 meta 并广播给
 * 所有 hub-gateway agent（它们持常驻的本地 hub 客户端连接），实现「客户端加完自动应用」。
 * 列表只存服务地址与 Gateway Token；hubId/publicToken 由各 agent 自身持有，不在此下发。
 */

export type GatewayConfig = {
  /** wss 根地址，如 wss://gw.example.com:8788 */
  url: string;
  /** 可选：该 gateway 的 GATEWAY_TOKEN；不填时各 agent 用自身凭证（所有 gateway 共用同一凭证） */
  gatewayToken?: string;
};

const META_KEY = "gateways.v1";

const SAFE_URL = /^wss?:\/\/[\w.\-:]+(\/\S*)?$/;

export function parseGatewayConfigs(raw: string | undefined): GatewayConfig[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { gateways?: unknown };
    const list = Array.isArray(data?.gateways) ? data.gateways : [];
    const out: GatewayConfig[] = [];
    for (const g of list) {
      const o = g as Record<string, unknown> | null;
      if (!o || typeof o.url !== "string" || !SAFE_URL.test(o.url)) continue;
      const token = typeof o.gatewayToken === "string" && o.gatewayToken.length >= 16
        ? o.gatewayToken : undefined;
      out.push(token ? { url: o.url, gatewayToken: token } : { url: o.url });
    }
    return out;
  } catch {
    return [];
  }
}

export function addGatewayConfig(list: GatewayConfig[], input: {
  url?: unknown; gatewayToken?: unknown;
}): GatewayConfig[] {
  const url = String(input.url ?? "").trim();
  if (!SAFE_URL.test(url)) throw new Error("invalid gateway url");
  const rest = list.filter((g) => g.url !== url);
  const gatewayToken = String(input.gatewayToken ?? "").trim();
  return [...rest, gatewayToken ? { url, gatewayToken } : { url }];
}

export function removeGatewayConfig(list: GatewayConfig[], url: unknown): GatewayConfig[] {
  const u = String(url ?? "").trim();
  return list.filter((g) => g.url !== u);
}

export function serializeGatewayConfigs(list: GatewayConfig[]): string {
  return JSON.stringify({ gateways: list });
}

export const GATEWAY_CONFIG_META_KEY = META_KEY;
export const GATEWAY_CONFIG_EVENT = "gateway.config";
