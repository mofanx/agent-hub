import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseGatewayConfigs, addGatewayConfig, removeGatewayConfig, serializeGatewayConfigs,
} from "./gateway-config.js";

const TOK = "a".repeat(48);

test("parseGatewayConfigs: 合法列表解析，坏数据/坏形状过滤", () => {
  assert.deepEqual(parseGatewayConfigs(undefined), []);
  assert.deepEqual(parseGatewayConfigs("not json"), []);
  assert.deepEqual(parseGatewayConfigs(JSON.stringify({ gateways: [
    { url: "wss://gw.example.com:8788", gatewayToken: TOK },
    { url: "javascript:evil", gatewayToken: TOK },
    { url: "wss://ok.example.com", gatewayToken: 123 },
    null,
  ] })), [{ url: "wss://gw.example.com:8788", gatewayToken: TOK }, { url: "wss://ok.example.com" }]);
});

test("addGatewayConfig: 校验形状、按 url 去重更新", () => {
  const a = addGatewayConfig([], { url: "wss://gw.example.com:8788", gatewayToken: TOK });
  assert.equal(a.length, 1);
  assert.throws(() => addGatewayConfig(a, { url: "javascript:evil", gatewayToken: TOK }), /invalid gateway url/);
  assert.deepEqual(addGatewayConfig(a, { url: "wss://x.example.com" }), [...a, { url: "wss://x.example.com" }], "gatewayToken 可省略");
  const b = addGatewayConfig(a, { url: "wss://gw.example.com:8788", gatewayToken: "b".repeat(48) });
  assert.equal(b.length, 1, "同 url 应更新而非重复");
  assert.equal(b[0]!.gatewayToken, "b".repeat(48));
  assert.equal(addGatewayConfig(b, { url: "wss://other.example.com", gatewayToken: TOK }).length, 2);
});

test("removeGatewayConfig + serialize 往返", () => {
  const list = addGatewayConfig(addGatewayConfig([], { url: "wss://a.example.com", gatewayToken: TOK }),
    { url: "wss://b.example.com", gatewayToken: TOK });
  const parsed = parseGatewayConfigs(serializeGatewayConfigs(list));
  assert.deepEqual(parsed, list);
  assert.deepEqual(removeGatewayConfig(list, "wss://a.example.com").map((g) => g.url), ["wss://b.example.com"]);
});
