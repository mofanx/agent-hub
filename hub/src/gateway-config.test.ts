import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import {
  parseGatewayConfigs, addGatewayConfig, removeGatewayConfig, serializeGatewayConfigs,
  publicGatewayConfigs, normalizeGatewayUrl,
  probeGatewaySlot, registerOrReuseGateway, parseGatewayRegisterMode, serializeGatewayRegister,
} from "./gateway-config.js";

const TOK = "a".repeat(48);
const HUB = "h".repeat(32);
const PUB = "p".repeat(48);
const entry = (url: string, token = TOK, hubId = HUB, pub = PUB) => ({
  url, gatewayToken: token, hubId, publicToken: pub,
  publicUrl: `${url}/hub/${hubId}`,
});

test("parseGatewayConfigs: 合法注册结果解析，旧形态/坏形状过滤", () => {
  assert.deepEqual(parseGatewayConfigs(undefined), []);
  assert.deepEqual(parseGatewayConfigs("not json"), []);
  const good = entry("wss://gw.example.com:8788");
  assert.deepEqual(parseGatewayConfigs(JSON.stringify({ gateways: [
    good,
    { url: "wss://old.example.com", gatewayToken: TOK }, // 旧形态无注册结果，跳过
    { ...good, url: "javascript:evil" },
    { ...good, publicToken: "short" },
    null,
  ] })), [good]);
});

test("addGatewayConfig: 五项必填校验、按 url 去重刷新凭证", () => {
  const a = addGatewayConfig([], entry("wss://gw.example.com:8788"));
  assert.equal(a.length, 1);
  assert.throws(() => addGatewayConfig(a, { url: "javascript:evil", gatewayToken: TOK, hubId: HUB, publicToken: PUB, publicUrl: "wss://x/hub/" + HUB }), /invalid gateway url/);
  assert.throws(() => addGatewayConfig(a, { url: "wss://x.example.com", gatewayToken: "", hubId: HUB, publicToken: PUB, publicUrl: "wss://x/hub/" + HUB }), /invalid gateway token/);
  const b = addGatewayConfig(a, entry("wss://gw.example.com:8788", "b".repeat(48), "i".repeat(32), "q".repeat(48)));
  assert.equal(b.length, 1, "同 url 应刷新而非重复");
  assert.equal(b[0]!.gatewayToken, "b".repeat(48));
  assert.equal(b[0]!.publicToken, "q".repeat(48), "重新注册刷新独立 token");
  // 两个不同 gateway 用不同凭证，互不共享
  const c = addGatewayConfig(b, entry("wss://other.example.com", "c".repeat(48), "j".repeat(32), "r".repeat(48)));
  assert.equal(c.length, 2);
  assert.notEqual(c[0]!.gatewayToken, c[1]!.gatewayToken);
  assert.notEqual(c[0]!.publicToken, c[1]!.publicToken);
  assert.notEqual(c[0]!.publicUrl, c[1]!.publicUrl);
});

test("removeGatewayConfig + serialize 往返", () => {
  const list = addGatewayConfig(addGatewayConfig([], entry("wss://a.example.com")), entry("wss://b.example.com"));
  const parsed = parseGatewayConfigs(serializeGatewayConfigs(list));
  assert.deepEqual(parsed, list);
  assert.deepEqual(removeGatewayConfig(list, "wss://a.example.com").map((g) => g.url), ["wss://b.example.com"]);
});

test("URL 规范化：末尾 / 不产生重复配置，remove 同 key", () => {
  const a = addGatewayConfig([], { ...entry("wss://gw.example.com:8788"), url: "wss://gw.example.com:8788/" });
  assert.equal(a[0]!.url, "wss://gw.example.com:8788");
  const b = addGatewayConfig(a, entry("wss://gw.example.com:8788", "b".repeat(48), "i".repeat(32), "q".repeat(48)));
  assert.equal(b.length, 1, "带/不带尾斜杠视为同一 gateway");
  assert.equal(b[0]!.gatewayToken, "b".repeat(48));
  assert.deepEqual(removeGatewayConfig(b, "wss://gw.example.com:8788/"), []);
  assert.equal(normalizeGatewayUrl(" wss://x.example.com/// "), "wss://x.example.com");
  assert.equal(normalizeGatewayUrl("WSS://GW.Example.COM:443/"), "wss://gw.example.com", "scheme/host 小写并去 wss 默认端口");
  assert.equal(normalizeGatewayUrl("WS://Host.Example.COM:80///"), "ws://host.example.com", "ws 默认端口去除");
  assert.equal(normalizeGatewayUrl("wss://GW.example.com:8443/"), "wss://gw.example.com:8443", "非默认端口保留");
  assert.equal(normalizeGatewayUrl("wss://GW.example.com:443/Base/"), "wss://gw.example.com/Base", "路径尾斜杠去除");
  const c = addGatewayConfig([], { ...entry("wss://gw.example.com:443"), url: "WSS://GW.EXAMPLE.COM:443/" });
  assert.equal(c[0]!.url, "wss://gw.example.com");
  assert.equal(c[0]!.publicUrl, `wss://gw.example.com/hub/${HUB}`);
});

test("publicGatewayConfigs: 客户端视图剥离部署层 gatewayToken，保留接入所需字段", () => {
  const full = addGatewayConfig([], entry("wss://gw.example.com:8788"));
  const pub = publicGatewayConfigs(full);
  assert.equal(pub.length, 1);
  assert.equal("gatewayToken" in pub[0]!, false, "广播/列表不得包含 gatewayToken");
  assert.deepEqual(pub[0], {
    url: "wss://gw.example.com:8788",
    hubId: HUB,
    publicToken: PUB,
    publicUrl: `wss://gw.example.com:8788/hub/${HUB}`,
  });
});

test("gateway.register mode: 缺省 reuse；同 URL/同 token 活跃槽位复用且不调用 register", async () => {
  const existing = entry("wss://gw.example.com:8788");
  const calls: string[] = [];
  const out = await registerOrReuseGateway([existing], {
    url: "wss://gw.example.com:8788/",
    gatewayToken: TOK,
    mode: "reuse",
    hubIdentity: "hub-identity-test",
  }, {
    probe: async (publicUrl, publicToken) => {
      calls.push(`probe:${publicUrl}:${publicToken}`);
      return true;
    },
    register: async () => {
      calls.push("register");
      throw new Error("should not register");
    },
  });
  assert.equal(out.result.reused, true);
  assert.equal(out.result.publicUrl, existing.publicUrl);
  assert.equal(out.result.publicToken, existing.publicToken);
  assert.equal(out.result.hubIdentity, "hub-identity-test", "响应携带 Hub 稳定身份");
  assert.equal("hubId" in out.result, false, "复用响应不暴露 hubId");
  assert.deepEqual(out.configs, [existing], "复用不改配置列表");
  assert.deepEqual(calls, [`probe:${existing.publicUrl}:${existing.publicToken}`]);
  assert.equal(parseGatewayRegisterMode(undefined), "reuse");
  assert.equal(parseGatewayRegisterMode("new"), "new");
});

test("gateway.register mode: 槽位失效回退新建并替换旧配置；token 变化/mode=new 跳过复用", async () => {
  const existing = entry("wss://gw.example.com:8788");
  const fresh = { hubId: "i".repeat(32), publicToken: "q".repeat(48), publicUrl: `wss://gw.example.com:8788/hub/${"i".repeat(32)}` };
  let probes = 0;
  let registers = 0;
  const deps = {
    probe: async () => { probes++; return false; },
    register: async () => { registers++; return fresh; },
  };
  const fallback = await registerOrReuseGateway([existing], { url: existing.url, gatewayToken: TOK, mode: "reuse" }, deps);
  assert.equal(probes, 1);
  assert.equal(registers, 1);
  assert.equal(fallback.result.reused, false);
  assert.equal(fallback.result.publicUrl, fresh.publicUrl);
  assert.deepEqual(fallback.configs, [{ url: existing.url, gatewayToken: TOK, ...fresh }]);

  const tokenChanged = await registerOrReuseGateway([existing], { url: existing.url, gatewayToken: "b".repeat(48), mode: "reuse" }, deps);
  assert.equal(tokenChanged.result.reused, false);
  assert.equal(tokenChanged.configs[0]!.gatewayToken, "b".repeat(48));

  const forcedNew = await registerOrReuseGateway([existing], { url: existing.url, gatewayToken: TOK, mode: "new" }, {
    probe: async () => { probes++; return true; },
    register: async () => { registers++; return fresh; },
  });
  assert.equal(forcedNew.result.reused, false);
  assert.equal(forcedNew.configs[0]!.publicToken, fresh.publicToken);
  assert.equal(forcedNew.configs.length, 1);
  assert.equal(probes, 1, "mode=new 及 token 变化不探测旧槽位");
  assert.equal(registers, 3);
});

test("gateway.register: 新建失败时保留旧配置并抛错；复用探测异常按失效处理", async () => {
  const existing = entry("wss://gw.example.com:8788");
  const list = [existing];
  await assert.rejects(
    registerOrReuseGateway(list, { url: existing.url, gatewayToken: TOK, mode: "new" }, {
      probe: async () => true,
      register: async () => { throw new Error("register boom"); },
    }),
    /register boom/,
  );
  assert.deepEqual(list, [existing], "失败不得覆盖原配置");
  let registered = 0;
  const out = await registerOrReuseGateway(list, { url: existing.url, gatewayToken: TOK, mode: "reuse" }, {
    probe: async () => { throw new Error("probe boom"); },
    register: async () => { registered++; return { hubId: "i".repeat(32), publicToken: "q".repeat(48), publicUrl: `wss://gw.example.com:8788/hub/${"i".repeat(32)}` }; },
  });
  assert.equal(registered, 1);
  assert.equal(out.result.reused, false);
});

test("gateway.register 并发：等待 probe/register 期间的 remove/add 不丢失、旧配置不复活", async () => {
  const a = entry("wss://a.example.com:8788");
  const b = entry("wss://b.example.com:8788");
  const c = entry("wss://c.example.com:8788");

  // reuse：等待 probe 期间并发 remove(b) + add(c)，返回最新列表且不复活 b
  let reuseList = [a, b];
  let releaseProbe!: (ok: boolean) => void;
  const probePending = new Promise<boolean>((resolve) => { releaseProbe = resolve; });
  const reusePending = registerOrReuseGateway(
    () => reuseList,
    { url: a.url, gatewayToken: TOK, mode: "reuse" },
    {
      probe: () => probePending,
      register: async () => { throw new Error("should not register"); },
    },
  );
  reuseList = addGatewayConfig(removeGatewayConfig(reuseList, b.url), c);
  releaseProbe(true);
  const reused = await reusePending;
  assert.equal(reused.result.reused, true);
  assert.equal(reused.entry, null);
  assert.deepEqual(reused.configs.map((g) => g.url), [a.url, c.url], "复用不得回写旧快照");
  assert.equal(reused.configs.some((g) => g.url === b.url), false, "已删除 gateway 不复活");

  // new：等待 register 期间并发 remove(b) + add(c)，新 entry 应用到最新列表
  let newList = [a, b];
  let releaseRegister!: (r: { hubId: string; publicToken: string; publicUrl: string }) => void;
  const registerPending = new Promise<{ hubId: string; publicToken: string; publicUrl: string }>((resolve) => {
    releaseRegister = resolve;
  });
  const fresh = { hubId: "i".repeat(32), publicToken: "q".repeat(48), publicUrl: `${a.url}/hub/${"i".repeat(32)}` };
  const newPending = registerOrReuseGateway(
    () => newList,
    { url: a.url, gatewayToken: TOK, mode: "new" },
    {
      probe: async () => { throw new Error("should not probe"); },
      register: () => registerPending,
    },
  );
  newList = addGatewayConfig(removeGatewayConfig(newList, b.url), c);
  releaseRegister(fresh);
  const created = await newPending;
  assert.equal(created.result.reused, false);
  assert.ok(created.entry);
  assert.deepEqual(created.configs, addGatewayConfig(newList, created.entry!), "新建应用到最新列表");
  assert.deepEqual(created.configs.map((g) => g.url).sort(), [a.url, c.url].sort());
  assert.equal(created.configs.some((g) => g.url === b.url), false, "已删除 gateway 不复活");
});

test("probeGatewaySlot: Node 直连 /resolve，200+hubId 匹配才有效，401/不匹配/坏 JSON/超时/连接失败返回 false", async () => {
  const pub = "p".repeat(48);
  const mismatchPub = "b".repeat(48);
  const badJsonPub = "c".repeat(48);
  const server = createServer((req, res) => {
    if (req.url === "/resolve" && req.headers["x-public-token"] === pub) {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ hubId: HUB, publicUrl: `ws://127.0.0.1/hub/${HUB}` }));
      return;
    }
    if (req.url === "/resolve" && req.headers["x-public-token"] === mismatchPub) {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ hubId: "z".repeat(32) }));
      return;
    }
    if (req.url === "/resolve" && req.headers["x-public-token"] === badJsonPub) {
      res.statusCode = 200;
      res.end("not-json");
      return;
    }
    if (req.url === "/resolve") {
      res.statusCode = 401;
      res.end("Unauthorized");
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, pub), true);
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, pub, HUB), true);
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, pub, "x".repeat(32)), false, "hubId 不一致视为失效");
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, mismatchPub, HUB), false, "返回其他 hubId 不可复用");
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, badJsonPub, HUB), false, "响应不可解析不可复用");
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, "q".repeat(48)), false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
  assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${port}/hub/${HUB}`, pub, HUB), false, "连接失败按失效处理");

  const slow = createServer(() => { /* 永不响应，由客户端超时 abort */ });
  await new Promise<void>((r) => slow.listen(0, "127.0.0.1", () => r()));
  const slowPort = (slow.address() as { port: number }).port;
  try {
    assert.equal(await probeGatewaySlot(`ws://127.0.0.1:${slowPort}/hub/${HUB}`, pub, HUB, 60), false);
  } finally {
    slow.closeAllConnections();
    await new Promise<void>((r) => slow.close(() => r()));
  }
});

test("serializeGatewayRegister: 同 URL 串行、不同 URL 并发、失败不阻塞队列", async () => {
  const events: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => { releaseFirst = r; });
  const first = serializeGatewayRegister("wss://same.example.com", async () => {
    events.push("first:start");
    await firstGate;
    events.push("first:end");
    return 1;
  });
  const second = serializeGatewayRegister("wss://same.example.com", async () => {
    events.push("second:start");
    return 2;
  });
  const other = serializeGatewayRegister("wss://other.example.com", async () => {
    events.push("other:start");
    return 3;
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(events.includes("first:start"), true);
  assert.equal(events.includes("other:start"), true, "不同 URL 可并发启动");
  assert.equal(events.includes("second:start"), false, "同 URL 第二次必须等待第一次完成");
  releaseFirst();
  assert.deepEqual(await Promise.all([first, second, other]), [1, 2, 3]);
  assert.ok(events.indexOf("second:start") > events.indexOf("first:end"));
  await assert.rejects(
    serializeGatewayRegister("wss://fail.example.com", async () => { throw new Error("boom"); }),
    /boom/,
  );
  assert.equal(
    await serializeGatewayRegister("wss://fail.example.com", async () => 4),
    4,
    "前序失败不阻塞同 key 后续任务",
  );
});

test("同 URL 并发 gateway.register 串行后第二次复用第一次结果", async () => {
  const normalizedUrl = "wss://same.example.com";
  let configs: ReturnType<typeof addGatewayConfig> = [];
  let registerCalls = 0;
  let probeCalls = 0;
  const fresh = { hubId: "i".repeat(32), publicToken: "q".repeat(48), publicUrl: `${normalizedUrl}/hub/${"i".repeat(32)}` };
  const runOne = () => serializeGatewayRegister(normalizedUrl, async () => {
    const out = await registerOrReuseGateway(
      () => configs,
      { url: "WSS://SAME.EXAMPLE.COM:443/", gatewayToken: TOK, mode: "reuse" },
      {
        probe: async (_publicUrl, _publicToken, expectedHubId) => {
          probeCalls++;
          return configs.some((g) => g.hubId === expectedHubId);
        },
        register: async () => {
          registerCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return fresh;
        },
      },
    );
    if (!out.result.reused && out.entry) configs = addGatewayConfig(configs, out.entry);
    return out.result;
  });
  const [r1, r2] = await Promise.all([runOne(), runOne()]);
  assert.equal(registerCalls, 1, "同 URL 并发只注册一次");
  assert.equal(probeCalls, 1, "第二次在第一次落库后复用，不再新建");
  assert.equal(r1.reused, false);
  assert.equal(r2.reused, true);
  assert.equal(r2.publicUrl, fresh.publicUrl);
  assert.equal(r2.publicToken, fresh.publicToken);
  assert.equal(configs.length, 1);
});

test("gateway.register 接线：按规范化 URL 串行、探测带 hubId、响应带稳定 hubIdentity", () => {
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(index.includes("return serializeGatewayRegister(url, async () => {"), "gateway.register 按规范化 URL 串行");
  assert.ok(index.includes("probeGatewaySlot(publicUrl, publicToken, expectedHubId)"), "复用探测传递既有 hubId");
  assert.ok(index.includes("hubIdentity: hubId"), "响应携带 Hub 稳定 hubIdentity");
  assert.match(index, /return result;/, "保留原返回字段结构（publicUrl/publicToken/reused/hubIdentity）");
});
