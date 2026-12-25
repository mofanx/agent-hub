import type { ConnProfile } from "./types";

export type GatewayRegisterMode = "reuse" | "new";

export function migrateAddress(address: string, port?: string): string {
  if (!port || address.includes(":")) return address;
  return `${address}:${port}`;
}

/** 读取磁盘配置时兼容旧形态并完整保留 gateway 字段（publicToken/hubIdentity）及其他既有字段 */
export function migrateProfile(raw: unknown): ConnProfile {
  const o = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const address = migrateAddress(String(o.address ?? ""), typeof o.port === "string" ? o.port : undefined);
  const profile: Record<string, unknown> = { ...o };
  delete profile.port;
  profile.name = String(o.name ?? "");
  profile.address = address;
  profile.token = String(o.token ?? "");
  if (typeof o.publicToken === "string" && o.publicToken) profile.publicToken = o.publicToken;
  else delete profile.publicToken;
  if (typeof o.hubIdentity === "string" && o.hubIdentity) profile.hubIdentity = o.hubIdentity;
  else delete profile.hubIdentity;
  return profile as unknown as ConnProfile;
}

export type GatewayRegisterResult = {
  publicUrl: string;
  publicToken: string;
  reused: boolean;
  hubIdentity?: string;
};

/** 规范化 gateway 服务端根地址：小写 scheme/host、去默认端口、去尾斜杠、去 /hub/<hubId> */
export function gatewayRootKey(address: string): string | null {
  const raw = String(address ?? "").trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const scheme = u.protocol.toLowerCase();
  if (scheme !== "ws:" && scheme !== "wss:" && scheme !== "http:" && scheme !== "https:") return null;
  if (u.username || u.password) return null;
  const pathname = u.pathname.replace(/\/+$/, "");
  if (pathname && !/^\/hub\/[^/]+$/.test(pathname)) return null;
  let port = u.port;
  if ((scheme === "ws:" || scheme === "http:") && port === "80") port = "";
  if ((scheme === "wss:" || scheme === "https:") && port === "443") port = "";
  return `${scheme}//${u.hostname.toLowerCase()}${port ? `:${port}` : ""}`;
}

export function buildGatewayRegisterParams(
  url: string,
  gatewayToken: string,
  mode?: GatewayRegisterMode,
): Record<string, unknown> {
  return { url, gatewayToken, ...(mode ? { mode } : {}) };
}

export function parseGatewayRegisterResult(raw: unknown): GatewayRegisterResult | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const publicUrl = typeof o.publicUrl === "string" ? o.publicUrl.trim() : "";
  const publicToken = typeof o.publicToken === "string" ? o.publicToken.trim() : "";
  if (!publicUrl || !publicToken) return null;
  const identity = typeof o.hubIdentity === "string" ? o.hubIdentity.trim() : "";
  return {
    publicUrl,
    publicToken,
    reused: o.reused === true,
    ...(identity ? { hubIdentity: identity } : {}),
  };
}

/** 按 gateway 根地址 + hubIdentity 安全归并客户端档案：
 *  - 同一 publicUrl 直接更新；
 *  - 仅当根地址相同且 hubIdentity 相同（双方均非空）时替换旧 gateway 档案；
 *  - hubIdentity 不同或缺失（legacy）、不同 gateway 根地址、无 publicToken 的 LAN 档案一律保留。 */
export function mergeGatewayProfiles(
  profiles: ConnProfile[],
  next: ConnProfile,
  gatewayRootHint?: string,
): ConnProfile[] {
  const roots = new Set<string>();
  if (next.publicToken) {
    const fromAddress = gatewayRootKey(next.address);
    if (fromAddress) roots.add(fromAddress);
    const fromHint = gatewayRootHint ? gatewayRootKey(gatewayRootHint) : null;
    if (fromHint) roots.add(fromHint);
  }
  const nextIdentity = next.hubIdentity?.trim() || undefined;
  const kept = profiles.filter((p) => {
    if (p.address === next.address) return false;
    if (!p.publicToken) return true;
    if (roots.size === 0) return true;
    const root = gatewayRootKey(p.address);
    if (!root || !roots.has(root)) return true;
    if (!nextIdentity) return true;
    const oldIdentity = p.hubIdentity?.trim() || undefined;
    if (!oldIdentity) return true;
    return oldIdentity !== nextIdentity;
  });
  return [...kept, next];
}
