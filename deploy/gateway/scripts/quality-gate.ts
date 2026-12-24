/**
 * 连接质量门禁：对 gateway 全链路做可复跑的稳定性/性能实测，输出指标 JSON。
 * 运行：cd deploy/gateway && npx tsx scripts/quality-gate.ts [baseWsUrl] [publicToken]
 *   baseWsUrl 默认 ws://127.0.0.1:8788（gateway server 直连）；可传 wss://... 测经 nginx 形态
 *   publicToken 缺省时从 /admin/hubs 读取（需 GATEWAY_ADMIN_TOKEN）
 * 指标：connectMs / rttP50Ms / rttP95Ms / throughputMsgPerSec / reconnectMs
 * 客户端一律走 X-Public-Token Header（与 Android 一致，token 不进 URL）
 */
import WebSocket from 'ws';

const BASE = process.argv[2] ?? 'ws://127.0.0.1:8788';
const ADMIN = process.env.GATEWAY_ADMIN_TOKEN ?? '';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();

async function resolveTarget(): Promise<{ hubId: string; token: string }> {
  const resp = await fetch(`${BASE.replace(/^ws/, 'http')}/admin/hubs`, {
    headers: ADMIN ? { Authorization: `Bearer ${ADMIN}` } : {},
  });
  if (!resp.ok) throw new Error(`admin/hubs ${resp.status}`);
  const data = await resp.json() as {
    hubs?: { hubId: string; connected: boolean; publicToken: string }[];
  };
  const hub = (data.hubs ?? []).find((h) => h.connected);
  if (!hub) throw new Error('no connected hub');
  return { hubId: hub.hubId, token: process.argv[3] ?? hub.publicToken };
}

type Conn = {
  ws: WebSocket;
  pending: Map<number, (v: number) => void>;
  errors: string[];
};

function openWs(url: string, token: string): Promise<{ conn: Conn; ms: number }> {
  return new Promise((resolve, reject) => {
    const t0 = now();
    const ws = new WebSocket(url, { headers: { 'X-Public-Token': token } });
    const pending = new Map<number, (v: number) => void>();
    const errors: string[] = [];
    const conn: Conn = { ws, pending, errors };
    const timer = setTimeout(() => reject(new Error('connect timeout')), 10000);
    ws.on('message', (d) => {
      let msg: { id?: number };
      try { msg = JSON.parse(String(d)) as { id?: number }; } catch { return; }
      const cb = typeof msg.id === 'number' ? pending.get(msg.id) : undefined;
      if (cb) { pending.delete(msg.id!); cb(now() - (pendingTime.get(msg.id!) ?? now())); }
    });
    const pendingTime = new Map<number, number>();
    (conn as Conn & { times?: Map<number, number> }).times = pendingTime;
    ws.once('open', () => { clearTimeout(timer); resolve({ conn, ms: now() - t0 }); });
    ws.once('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

function rpc(conn: Conn, id: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const times = (conn as Conn & { times?: Map<number, number> }).times!;
    times.set(id, now());
    conn.pending.set(id, resolve);
    const timer = setTimeout(() => {
      conn.pending.delete(id);
      conn.errors.push(`rpc${id} timeout`);
      reject(new Error('rpc timeout'));
    }, 10000);
    conn.pending.set(id, (v) => { clearTimeout(timer); resolve(v); });
    conn.ws.send(JSON.stringify({ id, method: 'gateway.config.list', params: {} }));
  });
}

async function main(): Promise<void> {
  const { hubId, token } = await resolveTarget();
  const url = `${BASE}/hub/${hubId}`;
  const errors: string[] = [];

  const { conn, ms } = await openWs(url, token);
  const connectMs = ms;

  const rtts: number[] = [];
  for (let i = 1; i <= 20; i++) {
    try { rtts.push(await rpc(conn, i)); } catch { /* 已记入 conn.errors */ }
  }
  rtts.sort((a, b) => a - b);
  const rttP50Ms = rtts[Math.floor(rtts.length * 0.5)] ?? NaN;
  const rttP95Ms = rtts[Math.floor(rtts.length * 0.95)] ?? NaN;

  const t0 = now();
  await Promise.all(Array.from({ length: 20 }, (_, i) => rpc(conn, 100 + i).catch(() => NaN)));
  const throughputMsgPerSec = Math.round(20000 / (now() - t0));

  conn.ws.close();
  await sleep(200);
  const re = await openWs(url, token);
  const reconnectMs = re.ms;
  re.conn.ws.close();

  errors.push(...conn.errors, ...re.conn.errors);
  console.log(JSON.stringify({
    hubId, url, connectMs, rttP50Ms, rttP95Ms, throughputMsgPerSec, reconnectMs,
    rttSamples: rtts.length, errors,
  }, null, 2));
  if (errors.length || rtts.length < 20) process.exit(1);
}

main().catch((e) => { console.error('GATE_FAIL', String(e)); process.exit(1); });
