/**
 * 架构闭环门禁：模拟「客户端在 Hub 侧 gateway.config.add → Hub 广播 gateway.config →
 * agent 组自动注册到新 gateway」，验证无需 Hub 侧手动改配置。
 * 运行：cd deploy/gateway && npx tsx scripts/group-check.ts
 */
import { WebSocketServer } from 'ws';
import { startServer } from '../src/server.js';
import { startAgentGroup } from '../src/agent-group.js';

const HUB_ID = 'testhub-0123456789abcdef';
const PUB = 'pub-' + 'a'.repeat(45);
const GW_TOKEN = 'gw-' + 'b'.repeat(45);
const ADMIN = 'adm-' + 'c'.repeat(45);
const GW_PORT = 9031;
const GW_PORT_2 = 9032;
const HUB_PORT = 18790;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: [string, boolean][] = [];
const check = (name: string, ok: boolean) => { results.push([name, ok]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

// fake Hub：模拟 gateway.config 广播与 gateway.config.list 响应
const hubClients = new Set<import('ws').WebSocket>();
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
const broadcastConfig = (gateways: Array<{ url: string }>) => {
  for (const ws of hubClients) ws.send(JSON.stringify({ method: 'gateway.config', params: { gateways } }));
};

// 第一个 gateway server（已存在）
startServer({ port: GW_PORT, host: '127.0.0.1', gatewayToken: GW_TOKEN, adminToken: ADMIN, maxClientsPerHub: 5 });
await sleep(200);

// agent 组：无 --to，初始列表为空，等 Hub 下发
startAgentGroup({
  hubId: HUB_ID, hubToken: 'dev-token', gatewayToken: GW_TOKEN, publicToken: PUB,
  localHubUrl: `ws://127.0.0.1:${HUB_PORT}`,
});
await sleep(600);

const isRegistered = async (port: number) => {
  const r = await fetch(`http://127.0.0.1:${port}/resolve`, { headers: { 'X-Public-Token': PUB } });
  return r.status === 200;
};
check('初始无 gateway 时未注册', !(await isRegistered(GW_PORT)));

// 1. 模拟客户端 gateway.config.add → Hub 广播第一个 gateway
broadcastConfig([{ url: `ws://127.0.0.1:${GW_PORT}` }]);
await sleep(700);
check('广播后 agent 自动注册到 gateway', await isRegistered(GW_PORT));

// 2. 第二个 gateway 上线（模拟客户端又添加一个 gateway）
startServer({ port: GW_PORT_2, host: '127.0.0.1', gatewayToken: GW_TOKEN, adminToken: ADMIN, maxClientsPerHub: 5 });
await sleep(200);
broadcastConfig([{ url: `ws://127.0.0.1:${GW_PORT}` }, { url: `ws://127.0.0.1:${GW_PORT_2}` }]);
await sleep(700);
check('新增 gateway 后 agent 同时注册到两个', (await isRegistered(GW_PORT)) && (await isRegistered(GW_PORT_2)));

// 3. 移除第一个 → agent 自动停止该实例，第二个仍在
broadcastConfig([{ url: `ws://127.0.0.1:${GW_PORT_2}` }]);
await sleep(700);
const first = await fetch(`http://127.0.0.1:${GW_PORT}/admin/hubs`, { headers: { Authorization: `Bearer ${ADMIN}` } });
const list = await first.json() as { hubs: { hubId: string; connected: boolean }[] };
check('移除 gateway 后该 hub 不再注册', !list.hubs.some((h) => h.hubId === HUB_ID && h.connected));
check('其余 gateway 仍注册（不失联）', await isRegistered(GW_PORT_2));

hub.close();
const failed = results.filter(([, v]) => !v).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
