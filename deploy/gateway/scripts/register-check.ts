/**
 * 配置闭环门禁：模拟 Hub 侧 gateway.register —— 用两个各自独立的 GATEWAY_TOKEN
 * 向两个 gateway 注册，各拿回独立的 (publicUrl, publicToken)，验证各自能连、互串被拒；
 * 并验证旧式 `up --to` 不传 PUBLIC_TOKEN 仍可自动生成并建立隧道。
 * 运行：cd deploy/gateway && npx tsx scripts/register-check.ts
 */
import { WebSocket } from 'ws';
import { startServer } from '../src/server.js';
import { startAgentGroup } from '../src/agent-group.js';
import { WebSocketServer } from 'ws';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TMP = mkdtempSync(join(tmpdir(), 'agenthub-gw-register-'));
const PRIV_FILE = join(TMP, 'gateway-configs.private.json');
process.env.HOME = TMP;
process.env.HUB_GATEWAY_CONFIG_FILE = PRIV_FILE;

const GW_A = 'gwA' + 'a'.repeat(45);
const GW_B = 'gwB' + 'b'.repeat(45);
const ADMIN = 'adm' + 'c'.repeat(45);
const P_A = 9041;
const P_B = 9042;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: [string, boolean][] = [];
const check = (name: string, ok: boolean) => { results.push([name, ok]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

startServer({ port: P_A, host: '127.0.0.1', gatewayToken: GW_A, adminToken: ADMIN, maxClientsPerHub: 5 });
startServer({ port: P_B, host: '127.0.0.1', gatewayToken: GW_B, adminToken: ADMIN, maxClientsPerHub: 5 });
await sleep(250);

/** 与 hub/src/index.ts registerGateway 同款：/control/<hubId> 带 Bearer，取 registered 回带的一对 */
function register(port: number, gatewayToken: string, hubId: string): Promise<{ hubId: string; publicToken: string; publicUrl: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/control/${hubId}`, {
      headers: { Authorization: `Bearer ${gatewayToken}` },
    });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('timeout')); }, 5000);
    ws.on('message', (d) => {
      try {
        const m = JSON.parse(String(d)) as Record<string, unknown>;
        if (m.type === 'registered') {
          clearTimeout(timer);
          resolve({
            hubId: String(m.hubId), publicToken: String(m.publicToken), publicUrl: String(m.publicUrl),
          });
          ws.terminate();
        }
      } catch { /* ignore */ }
    });
    ws.on('error', (e) => { clearTimeout(timer); reject(e); });
    ws.on('close', (c) => { clearTimeout(timer); reject(new Error(`closed ${c}`)); });
  });
}

type Cfg = { url: string; gatewayToken: string; hubId: string; publicToken: string; publicUrl: string };
const publicView = (list: Cfg[]) => list.map(({ gatewayToken: _gt, ...rest }) => rest);

// 真实链路：Hub 握手取完凭证会 terminate，长期隧道由 agent 组按 gateway.config 广播（公开字段）+ 私有文件重建
const HUB_PORT = 18791;
const hubClients = new Set<WebSocket>();
const hub = new WebSocketServer({ port: HUB_PORT });
const configs: Cfg[] = [];
let configured = false;
hub.on('connection', (ws) => {
  hubClients.add(ws);
  ws.on('close', () => hubClients.delete(ws));
  ws.on('message', (d) => {
    let m: Record<string, unknown>;
    try { m = JSON.parse(String(d)) as Record<string, unknown>; } catch { return; }
    if (m.method === 'gateway.config.list') {
      ws.send(JSON.stringify({ id: m.id, result: { gateways: publicView(configs), configured } }));
    }
  });
});
startAgentGroup({
  hubId: 'ignored', hubToken: 'dev-token', gatewayToken: GW_A,
  localHubUrl: `ws://127.0.0.1:${HUB_PORT}`,
});
const broadcastConfig = () => {
  configured = true;
  writeFileSync(PRIV_FILE, JSON.stringify({ configured, gateways: configs }), { mode: 0o600 });
  for (const ws of hubClients) ws.send(JSON.stringify({ method: 'gateway.config', params: { gateways: publicView(configs), configured } }));
};

/** 客户端形态：带 X-Public-Token 连 /resolve，看是否放行 */
const canResolve = async (port: number, token: string) => {
  const r = await fetch(`http://127.0.0.1:${port}/resolve`, { headers: { 'X-Public-Token': token } });
  return r.status === 200;
};
const adminHubs = async (port: number) => {
  const r = await fetch(`http://127.0.0.1:${port}/admin/hubs`, { headers: { Authorization: `Bearer ${ADMIN}` } });
  return (await r.json() as { hubs: { hubId: string; connected: boolean; publicToken: string }[] }).hubs;
};

// 1. 用各自凭证注册，拿到两对独立结果
const a = await register(P_A, GW_A, 'hubA' + 'a'.repeat(28));
const b = await register(P_B, GW_B, 'hubB' + 'b'.repeat(28));
check('gateway A 注册返回独立 publicToken/publicUrl', a.publicToken.length >= 32 && a.publicUrl.includes('/hub/'));
check('gateway B 注册返回独立 publicToken/publicUrl', b.publicToken.length >= 32 && b.publicUrl.includes('/hub/'));
check('两对凭证互不共享', a.publicToken !== b.publicToken && a.publicUrl !== b.publicUrl);

// agent 组按两对独立配置接上长期隧道
configs.push(
  { url: `ws://127.0.0.1:${P_A}`, gatewayToken: GW_A, hubId: a.hubId, publicToken: a.publicToken, publicUrl: a.publicUrl },
  { url: `ws://127.0.0.1:${P_B}`, gatewayToken: GW_B, hubId: b.hubId, publicToken: b.publicToken, publicUrl: b.publicUrl },
);
broadcastConfig();
await sleep(1200);

// 2. 错误凭证注册被拒
let rejected = false;
try { await register(P_A, GW_B, 'badA' + 'x'.repeat(28)); } catch { rejected = true; }
check('用 B 的 GATEWAY_TOKEN 注册 A 被拒', rejected);

// 3. 各自 token 在各自 gateway 上有效、互串被拒
check('A 的 publicToken 在 A 有效', await canResolve(P_A, a.publicToken));
check('B 的 publicToken 在 B 有效', await canResolve(P_B, b.publicToken));
check('B 的 token 连 A 被拒', !(await canResolve(P_A, b.publicToken)));
check('A 的 token 连 B 被拒', !(await canResolve(P_B, a.publicToken)));

// 4. 旧式 `up --to` 不传 PUBLIC_TOKEN：自动生成/持久化并建立隧道
writeFileSync(PRIV_FILE, JSON.stringify({ configured: false, gateways: [] }), { mode: 0o600 });
const legacyHub = new WebSocketServer({ port: 18792 });
legacyHub.on('connection', (ws) => ws.on('message', (d) => {
  let m: Record<string, unknown>;
  try { m = JSON.parse(String(d)) as Record<string, unknown>; } catch { return; }
  if (m.method === 'gateway.config.list') {
    ws.send(JSON.stringify({ id: m.id, result: { gateways: [], configured: false } }));
  }
}));
const legacyId = 'legacy' + 'c'.repeat(26);
startAgentGroup({
  hubId: legacyId, hubToken: 'dev-token', gatewayToken: GW_A,
  localHubUrl: 'ws://127.0.0.1:18792', to: `ws://127.0.0.1:${P_A}`,
});
await sleep(900);
const legacyHubState = (await adminHubs(P_A)).find((h) => h.hubId === legacyId);
check('旧式 up 未传 PUBLIC_TOKEN 仍注册隧道', !!legacyHubState?.connected);
check('自动生成的 publicToken 可直接 resolve', !!legacyHubState && await canResolve(P_A, legacyHubState.publicToken));

legacyHub.close();
hub.close();
rmSync(TMP, { recursive: true, force: true });
const failed = results.filter(([, v]) => !v).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
