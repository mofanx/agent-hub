import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseGatewayConfigs, addGatewayConfig, removeGatewayConfig, serializeGatewayConfigs,
  publicGatewayConfigs, normalizeGatewayUrl,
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
