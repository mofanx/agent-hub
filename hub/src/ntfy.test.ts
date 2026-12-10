import test from "node:test";
import assert from "node:assert/strict";
import { NtfyPusher, NtfyRateLimiter, ntfyConfigFromEnv } from "./ntfy.js";

const okFetch = (async () => new Response("ok", { status: 200 })) as typeof fetch;

test("ntfyConfigFromEnv: 无 topic 默认关闭，配置齐全启用", () => {
  assert.equal(ntfyConfigFromEnv({} as NodeJS.ProcessEnv).enabled, false);
  const cfg = ntfyConfigFromEnv({
    NTFY_TOPIC: "hub-alerts",
    NTFY_URL: "http://ntfy.local",
  } as NodeJS.ProcessEnv);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.url, "http://ntfy.local");
  assert.equal(cfg.topic, "hub-alerts");
  assert.equal(cfg.maxPerHour, 6);
});

test("NtfyRateLimiter: 小时窗上限内放行、超限拦、窗外重置", () => {
  const l = new NtfyRateLimiter();
  const t0 = 1_000_000_000_000;
  for (let i = 0; i < 3; i++) assert.equal(l.admit("r1", 3, t0 + i * 1000), true);
  assert.equal(l.admit("r1", 3, t0 + 4000), false, "超限拦");
  assert.equal(l.admit("r2", 3, t0 + 4000), true, "不跨房共享");
  assert.equal(l.admit("r1", 3, t0 + 3600_001), true, "滑出窗重置");
});

test("notifyIfOffline: 客户端在线不推、未配置不推、离线限频内推送", async () => {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const spy = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ""),
    });
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  const pusher = new NtfyPusher(
    { enabled: true, url: "http://n.local", topic: "t", token: "k", maxPerHour: 2 },
    spy,
  );
  // 在线不推
  assert.equal(await pusher.notifyIfOffline("r1", "房甲", "attention", 3), false);
  // 离线推，正文只含房名+类型（无敏感内容）
  assert.equal(await pusher.notifyIfOffline("r1", "房甲", "attention", 0), true);
  assert.equal(calls[0]!.url, "http://n.local/t");
  assert.equal(calls[0]!.body, "房甲：有待你处理事项");
  assert.equal(calls[0]!.headers.Authorization, "Bearer k");
  // 限频：cap=2，第三次拦
  await pusher.notifyIfOffline("r1", "房甲", "attention", 0);
  assert.equal(await pusher.notifyIfOffline("r1", "房甲", "attention", 0), false);
  // 未配置不推
  const off = new NtfyPusher({ enabled: false, url: "", topic: "", maxPerHour: 6 }, okFetch);
  assert.equal(await off.notifyIfOffline("r1", "房甲", "attention", 0), false);
});

test("notifyIfOffline: fetch 异常吞掉不炸 hub", async () => {
  const bad = (async () => { throw new Error("net down"); }) as typeof fetch;
  const pusher = new NtfyPusher(
    { enabled: true, url: "http://n.local", topic: "t", maxPerHour: 6 },
    bad,
  );
  assert.equal(await pusher.notifyIfOffline("r1", "房甲", "task.done", 0), false);
});

test("f1: 中文 detail 的 Title header 必须 ASCII 安全（ByteString 不抛错），中文内容留 body", async () => {
  const calls: { headers: Record<string, string>; body: string }[] = [];
  const spy = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ""),
    });
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  const pusher = new NtfyPusher({ enabled: true, url: "http://n.local", topic: "t", maxPerHour: 6 }, spy);
  const sent = await pusher.notifyIfOffline("r1", "房甲", "attention", 0, "等待输入");
  assert.equal(sent, true);
  const title = calls[0]!.headers.Title ?? "";
  // ByteString 约束：header 值不得含 >U+00FF 字符（undici 直接抛 TypeError）
  for (const ch of title) assert.ok(ch.codePointAt(0)! <= 0xff, `Title 含非 latin1 字符: ${JSON.stringify(title)}`);
  // 中文语义不丢：body 携带完整中文标签
  assert.match(calls[0]!.body, /等待输入/);
});

test("f1: 真实 undici fetch 最小复现——中文 Title 修复后端到端投递成功不抛 ByteString", async () => {
  const { createServer } = await import("node:http");
  const received: { title: string | undefined; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => body += c);
    req.on("end", () => {
      received.push({ title: req.headers.title as string | undefined, body });
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    // 基线对照：中文 header 直传 undici 必抛 ByteString（r1 最小复现钉死）
    await assert.rejects(
      () => fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { Title: "[agent-hub] 有待你处理事项·等待输入" } }),
      /ByteString/,
    );
    // 修复后：走 NtfyPusher 真实 fetch（不注入 spy）——端到端投递成功
    const pusher = new NtfyPusher({ enabled: true, url: `http://127.0.0.1:${port}`, topic: "t", maxPerHour: 6 });
    const sent = await pusher.notifyIfOffline("r1", "房甲", "attention", 0, "等待输入");
    assert.equal(sent, true, "修复后真实 fetch 投递成功");
    assert.equal(received.length, 1);
    assert.match(received[0]!.body, /房甲：有待你处理事项·等待输入/);
  } finally {
    server.close();
  }
});
