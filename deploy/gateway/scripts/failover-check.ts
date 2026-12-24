/**
 * 故障转移门禁：一个 Hub 同时注册到两个 gateway（模拟国外 + 家里），
 * 停掉「家里」那个后验证另一个仍可用 /resolve 反查到同一 hubId，客户端可无缝切换。
 * 运行：cd deploy/gateway && npx tsx scripts/failover-check.ts
 */
import { WebSocketServer } from 'ws';
import { startServer } from '../src/server.js';
import { startAgent } from '../src/agent.js';

const HUB_ID = 'testhub-0123456789abcdef';
const PUBLIC_TOKEN = 'pub-' + 'a'.repeat(45); // 同一 hub 在所有 gateway 上共享
const GW_TOKEN = 'gw-' + 'b'.repeat(45);
const ADMIN = 'adm-' + 'c'.repeat(45);
const PORTS = [9021, 9022];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: [string, boolean][] = [];
const check = (name: string, ok: boolean) => { results.push([name, ok]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const localHub = new WebSocketServer({ port: 18789 });
localHub.on('connection', (ws) => ws.on('message', (d) => ws.send(`echo:${String(d)}`)));

type Handle = { stop: () => void };
const servers: Handle[] = [];
for (const port of PORTS) {
  const http = startServer({ port, host: "127.0.0.1", gatewayToken: GW_TOKEN, adminToken: ADMIN, maxClientsPerHub: 5 });
  // startServer 未导出 http server，用进程内 agent 断开模拟「家里 gateway 停机」
  startAgent({
    hubId: HUB_ID, gatewayUrl: `ws://127.0.0.1:${port}`, gatewayToken: GW_TOKEN,
    publicToken: PUBLIC_TOKEN, localHubUrl: 'ws://127.0.0.1:18789', hubToken: 'dev-token',
  });
  servers.push({ stop: () => http.close() });
}
await sleep(800);

const resolve = async (port: number) => {
  const r = await fetch(`http://127.0.0.1:${port}/resolve`, { headers: { 'X-Public-Token': PUBLIC_TOKEN } });
  return { status: r.status, body: await r.json().catch(() => ({})) as { hubId?: string; publicUrl?: string } };
};

// 1. 两个 gateway 都能反查到同一 hubId（Hub 同时挂两条）
const a = await resolve(PORTS[0]!);
const b = await resolve(PORTS[1]!);
check('国外 gateway resolve 到 hubId', a.status === 200 && a.body.hubId === HUB_ID);
check('家里 gateway resolve 到同一 hubId', b.status === 200 && b.body.hubId === HUB_ID);

// 2. 从「家里」gateway 的 publicUrl 可直连
const WebSocket = (await import('ws')).default;
const connect = (url: string) => new Promise<boolean>((go) => {
  const ws = new WebSocket(url, { headers: { 'X-Public-Token': PUBLIC_TOKEN } });
  const t = setTimeout(() => go(false), 4000);
  ws.once('open', () => { clearTimeout(t); ws.close(); go(true); });
  ws.once('error', () => { clearTimeout(t); go(false); });
});
check('家里 gateway publicUrl 可直连', await connect(b.body.publicUrl!.replace(/^wss:/, 'ws:')));

// 3. 模拟家里 gateway 整机停机：关掉该 gateway 的 HTTP/WS 服务
servers[1]!.stop();
await sleep(400);
const bDown = await resolve(PORTS[1]!).catch(() => ({ status: 0, body: {} }));
check('家里 gateway 停机后 resolve 不可达', bDown.status === 0 || bDown.status === 401);

// 4. 国外 gateway 仍可用 → 客户端切换后可连（不因家里关机失联）
const aAlive = await resolve(PORTS[0]!);
check('国外 gateway 仍 resolve 到 hubId', aAlive.status === 200 && aAlive.body.hubId === HUB_ID);
check('切换到国外 gateway 后 publicUrl 可连', await connect(aAlive.body.publicUrl!.replace(/^wss:/, 'ws:')));

servers[0]!.stop();
localHub.close();
const failed = results.filter(([, v]) => !v).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
