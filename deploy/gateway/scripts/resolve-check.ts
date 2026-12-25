/**
 * /resolve 门禁：验证「客户端只填 wss 根地址 + PUBLIC_TOKEN → 后端反查 hubId」的正/反例。
 * 运行：cd deploy/gateway && npx tsx scripts/resolve-check.ts [baseHttpUrl] [publicToken] [hubId]
 */
import { WebSocketServer } from 'ws';
import { startServer } from '../src/server.js';
import { startAgent } from '../src/agent.js';

const HUB_ID = process.argv[4] ?? 'testhub-0123456789abcdef';
const PUBLIC_TOKEN = process.argv[3] ?? 'pub-' + 'a'.repeat(45);
const BASE = process.argv[2] ?? 'http://127.0.0.1:9012';
const GATEWAY_TOKEN = 'gw-' + 'b'.repeat(45);
const ADMIN_TOKEN = 'adm-' + 'c'.repeat(45);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: [string, boolean][] = [];
const check = (name: string, ok: boolean) => { results.push([name, ok]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const localHub = new WebSocketServer({ port: 18788 });
localHub.on('connection', (ws) => ws.on('message', (d) => ws.send(`echo:${String(d)}`)));

startServer({ port: 9012, host: '127.0.0.1', gatewayToken: GATEWAY_TOKEN, adminToken: ADMIN_TOKEN, maxClientsPerHub: 5 });
await sleep(300);
startAgent({
  hubId: HUB_ID, gatewayUrl: 'ws://127.0.0.1:9012', gatewayToken: GATEWAY_TOKEN,
  publicToken: PUBLIC_TOKEN, localHubUrl: 'ws://127.0.0.1:18788', hubToken: 'dev-token',
});
await sleep(600);

const resolve = (token: string) => fetch(`${BASE}/resolve`, { headers: { 'X-Public-Token': token } });

// 0. CORS 预检：WebView 跨源带 X-Public-Token 自定义头必须能过 OPTIONS
const preflight = await fetch(`${BASE}/resolve`, {
  method: 'OPTIONS',
  headers: { Origin: 'http://tauri.localhost', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-public-token' },
});
check('resolve OPTIONS 预检 204', preflight.status === 204);
check('resolve 预检带 Access-Control-Allow-Origin', preflight.headers.get('access-control-allow-origin') === '*');
check('resolve 预检允许 X-Public-Token 头', (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase().includes('x-public-token'));

// 1. 正确 token → 返回 hubId 与 publicUrl
const ok = await resolve(PUBLIC_TOKEN);
const okBody = await ok.json() as { hubId?: string; publicUrl?: string };
check('resolve 正确 token 返回 hubId', ok.status === 200 && okBody.hubId === HUB_ID);
check('resolve publicUrl 含 /hub/<hubId>', (okBody.publicUrl ?? '').includes(`/hub/${HUB_ID}`));
check('resolve GET 响应带 CORS 头', ok.headers.get('access-control-allow-origin') === '*');
check('明文 ws 部署默认返回 ws://（不误报 wss）', (okBody.publicUrl ?? '').startsWith('ws://'));
const fwd = await fetch(`${BASE}/resolve`, { headers: { 'X-Public-Token': PUBLIC_TOKEN, 'X-Forwarded-Proto': 'https' } });
const fwdBody = await fwd.json() as { publicUrl?: string };
check('反代声明 X-Forwarded-Proto=https 时返回 wss://', (fwdBody.publicUrl ?? '').startsWith('wss://'));

// 2. 错误 token → 401 且不泄漏其他 hub 信息
const bad = await resolve('wrong-' + 'z'.repeat(45));
check('resolve 错误 token 401', bad.status === 401);
check('resolve 错误 token 不泄漏 hubId', !(await bad.text()).includes(HUB_ID));

// 3. 缺 token → 401
const none = await fetch(`${BASE}/resolve`);
check('resolve 缺 token 401', none.status === 401);

// 4. 解析出的 publicUrl 可直接 WS 连上（走 Header）
const WebSocket = (await import('ws')).default;
// 测试 server 是明文 ws，故把 resolve 返回的 wss URL 降级为 ws 后直连（真实链路经 nginx 为 wss）
const ws = new WebSocket(okBody.publicUrl!.replace(/^wss:/, 'ws:'), { headers: { 'X-Public-Token': PUBLIC_TOKEN } });
const connected = await new Promise<boolean>((r) => {
  const t = setTimeout(() => r(false), 4000);
  ws.once('open', () => { clearTimeout(t); r(true); });
  ws.once('error', () => { clearTimeout(t); r(false); });
});
check('resolve 出的 publicUrl 可直接连接', connected);
ws.close();

localHub.close();
const failed = results.filter(([, v]) => !v).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
