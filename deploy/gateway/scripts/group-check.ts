/**
 * 架构闭环门禁：模拟「客户端配置 Gateway 服务 → Hub 注册拿到独立 (publicUrl, publicToken)
 * → 广播 gateway.config → agent 组按各自凭证自动注册」，验证无需共用凭证、无需 Hub 侧手动改配置。
 * 运行：cd deploy/gateway && npx tsx scripts/group-check.ts
 */
import { WebSocketServer, WebSocket } from 'ws';
import { startServer } from '../src/server.js';
import { startAgentGroup } from '../src/agent-group.js';

const PUB_A = 'pubA' + 'a'.repeat(44);
const PUB_B = 'pubB' + 'd'.repeat(44);
const GW_A = 'gwA' + 'b'.repeat(45);
const GW_B = 'gwB' + 'e'.repeat(45);
const ADMIN = 'adm' + 'c'.repeat(45);
const HUB_A = 'hubA' + 'a'.repeat(28);
const HUB_B = 'hubB' + 'b'.repeat(28);
const GW_PORT = 9031;
const GW_PORT_2 = 9032;
const HUB_PORT = 18790;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: [string, boolean][] = [];
const check = (name: string, ok: boolean) => { results.push([name, ok]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

type Cfg = { url: string; gatewayToken: string; hubId: string; publicToken: string; publicUrl: string };
const cfgA: Cfg = {
  url: `ws://127.0.0.1:${GW_PORT}`, gatewayToken: GW_A, hubId: HUB_A,
  publicToken: PUB_A, publicUrl: `ws://127.0.0.1:${GW_PORT}/hub/${HUB_A}`,
};
const cfgB: Cfg = {
  url: `ws://127.0.0.1:${GW_PORT_2}`, gatewayToken: GW_B, hubId: HUB_B,
  publicToken: PUB_B, publicUrl: `ws://127.0.0.1:${GW_PORT_2}/hub/${HUB_B}`,
};

// fake Hub：模拟 gateway.config 广播与 gateway.config.list 响应
const hubClients = new Set<WebSocket>();
const hub = new WebSocketServer({ port: HUB_PORT });
hub.on('connection', (ws) => {
  hubClients.add(ws);
  ws.on('close', () => hubClients.delete(ws));
  ws.on('message', (d) => {
    let m: Record<string, unknown>;
    try { m = JSON.parse(String(d)) as Record<string, unknown>; } catch { return; }
    if (m.method === 'gateway.config.list') {
      ws.send(JSON.stringify({ id: m.id, result: { gateways: [] } }));
    }
  });
});
const broadcastConfig = (gateways: Cfg[]) => {
  for (const ws of hubClients) ws.send(JSON.stringify({ method: 'gateway.config', params: { gateways } }));
};

// 两个 gateway server 用各自独立的 GATEWAY_TOKEN
startServer({ port: GW_PORT, host: '127.0.0.1', gatewayToken: GW_A, adminToken: ADMIN, maxClientsPerHub: 5 });
startServer({ port: GW_PORT_2, host: '127.0.0.1', gatewayToken: GW_B, adminToken: ADMIN, maxClientsPerHub: 5 });
await sleep(200);

// agent 组：无 --to，等 Hub 下发
startAgentGroup({
  hubId: HUB_A, hubToken: 'dev-token', gatewayToken: GW_A, publicToken: PUB_A,
  localHubUrl: `ws://127.0.0.1:${HUB_PORT}`,
});
await sleep(600);

const isRegistered = async (port: number, token: string) => {
  const r = await fetch(`http://127.0.0.1:${port}/resolve`, { headers: { 'X-Public-Token': token } });
  return r.status === 200;
};
check('初始无配置时未注册', !(await isRegistered(GW_PORT, PUB_A)));

// 1. 广播配置 A → agent 用 A 的凭证注册
broadcastConfig([cfgA]);
await sleep(700);
check('配置 A 后 agent 自动注册（用 A 的独立凭证）', await isRegistered(GW_PORT, PUB_A));
check('用 B 的 token 连 A 被拒（凭证不串）', !(await isRegistered(GW_PORT, PUB_B)));

// 2. 再加配置 B（不同 gatewayToken/publicToken/hubId）
broadcastConfig([cfgA, cfgB]);
await sleep(700);
check('两个不同凭证的 gateway 同时注册', (await isRegistered(GW_PORT, PUB_A)) && (await isRegistered(GW_PORT_2, PUB_B)));
check('各自 token 互不混用', !(await isRegistered(GW_PORT, PUB_B)) && !(await isRegistered(GW_PORT_2, PUB_A)));

// 3. 移除 A → agent 自动停止该实例，B 仍在
broadcastConfig([cfgB]);
await sleep(700);
const first = await fetch(`http://127.0.0.1:${GW_PORT}/admin/hubs`, { headers: { Authorization: `Bearer ${ADMIN}` } });
const list = await first.json() as { hubs: { hubId: string; connected: boolean }[] };
check('移除配置 A 后该 hub 不再注册', !list.hubs.some((h) => h.hubId === HUB_A && h.connected));
check('其余 gateway 仍注册（不失联）', await isRegistered(GW_PORT_2, PUB_B));

hub.close();
const failed = results.filter(([, v]) => !v).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
