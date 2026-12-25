import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildGatewayRegisterParams,
  gatewayRootKey,
  mergeGatewayProfiles,
  migrateProfile,
  parseGatewayRegisterResult,
} from "./gateway-profile.ts";

test("gatewayRootKey normalizes case, default ports, trailing slash and /hub/<hubId>", () => {
  assert.equal(gatewayRootKey("WSS://GW.Example.com:443/"), "wss://gw.example.com");
  assert.equal(gatewayRootKey("WS://GW.Example.com:80/hub/abc123/"), "ws://gw.example.com");
  assert.equal(gatewayRootKey("wss://gw.example.com:8281/"), "wss://gw.example.com:8281");
  assert.equal(
    gatewayRootKey("wss://gw.example.com:8281/hub/abc123/"),
    "wss://gw.example.com:8281",
  );
  assert.equal(gatewayRootKey("ws://127.0.0.1:8787"), "ws://127.0.0.1:8787");
  assert.equal(gatewayRootKey(""), null);
  assert.equal(gatewayRootKey("not a url"), null);
  assert.equal(gatewayRootKey("wss://gw.example.com/hub/id/extra"), null);
});

test("buildGatewayRegisterParams forwards optional mode to Hub RPC", () => {
  assert.deepEqual(buildGatewayRegisterParams("wss://gw.example.com:8281", "tok"), {
    url: "wss://gw.example.com:8281",
    gatewayToken: "tok",
  });
  assert.deepEqual(buildGatewayRegisterParams("wss://gw.example.com:8281", "tok", "reuse"), {
    url: "wss://gw.example.com:8281",
    gatewayToken: "tok",
    mode: "reuse",
  });
  assert.deepEqual(buildGatewayRegisterParams("wss://gw.example.com:8281", "tok", "new"), {
    url: "wss://gw.example.com:8281",
    gatewayToken: "tok",
    mode: "new",
  });
});

test("parseGatewayRegisterResult parses reused and optional hubIdentity", () => {
  assert.deepEqual(
    parseGatewayRegisterResult({
      publicUrl: " wss://gw.example.com:8281/hub/h1 ",
      publicToken: " pub-token ",
      reused: true,
      hubIdentity: " hub-a ",
    }),
    {
      publicUrl: "wss://gw.example.com:8281/hub/h1",
      publicToken: "pub-token",
      reused: true,
      hubIdentity: "hub-a",
    },
  );
  assert.deepEqual(
    parseGatewayRegisterResult({ publicUrl: "wss://gw/hub/h1", publicToken: "pub" }),
    { publicUrl: "wss://gw/hub/h1", publicToken: "pub", reused: false },
  );
  assert.equal(parseGatewayRegisterResult({ publicUrl: "", publicToken: "pub" }), null);
  assert.equal(parseGatewayRegisterResult(null), null);
});

test("mergeGatewayProfiles only replaces same-root profiles with same hubIdentity", () => {
  const oldSameHub = {
    name: "old-a",
    address: "wss://gw.example.com:8281/hub/old111",
    token: "",
    publicToken: "pub-old-a",
    hubIdentity: "hub-a",
  };
  const oldSameHub2 = {
    name: "old-a2",
    address: "wss://gw.example.com:8281/hub/old222/",
    token: "",
    publicToken: "pub-old-a2",
    hubIdentity: "hub-a",
  };
  const otherHub = {
    name: "hub-b",
    address: "wss://gw.example.com:8281/hub/bbb",
    token: "",
    publicToken: "pub-b",
    hubIdentity: "hub-b",
  };
  const legacy = {
    name: "legacy",
    address: "wss://gw.example.com:8281/hub/legacy",
    token: "",
    publicToken: "pub-legacy",
  };
  const otherGateway = {
    name: "other-gw",
    address: "wss://other.example.com:8281/hub/bbb",
    token: "",
    publicToken: "pub-other",
    hubIdentity: "hub-a",
  };
  const lan = {
    name: "lan",
    address: "wss://gw.example.com:8281",
    token: "hub-token",
  };
  const next = {
    name: "new-a",
    address: "wss://gw.example.com:8281/hub/new333",
    token: "",
    publicToken: "pub-new-a",
    hubIdentity: "hub-a",
  };
  const merged = mergeGatewayProfiles(
    [oldSameHub, oldSameHub2, otherHub, legacy, otherGateway, lan],
    next,
    "wss://GW.Example.com:443/",
  );
  assert.deepEqual(merged.map((p) => p.address), [
    otherHub.address,
    legacy.address,
    otherGateway.address,
    lan.address,
    next.address,
  ]);
});

test("mergeGatewayProfiles updates same publicUrl and preserves legacy when identity missing", () => {
  const existingSameUrl = {
    name: "same",
    address: "wss://gw.example.com:8281/hub/same",
    token: "",
    publicToken: "pub-old",
    hubIdentity: "hub-old",
  };
  const nextSameUrl = {
    name: "same",
    address: "wss://gw.example.com:8281/hub/same",
    token: "",
    publicToken: "pub-new",
    hubIdentity: "hub-new",
  };
  const updated = mergeGatewayProfiles([existingSameUrl], nextSameUrl);
  assert.equal(updated.length, 1);
  assert.equal(updated[0]!.publicToken, "pub-new");
  assert.equal(updated[0]!.hubIdentity, "hub-new");

  const oldWithIdentity = {
    name: "old",
    address: "wss://gw.example.com:8281/hub/old",
    token: "",
    publicToken: "pub-old",
    hubIdentity: "hub-a",
  };
  const legacyNext = {
    name: "legacy-new",
    address: "wss://gw.example.com:8281/hub/new",
    token: "",
    publicToken: "pub-new",
  };
  const merged = mergeGatewayProfiles([oldWithIdentity], legacyNext);
  assert.deepEqual(merged.map((p) => p.address), [oldWithIdentity.address, legacyNext.address]);
});

test("migrateProfile preserves gateway publicToken/hubIdentity and old LAN profiles", () => {
  const gateway = migrateProfile({
    name: "nw",
    address: "wss://nw.aibix.top:8281/hub/6362397a035e7dfd14ac5da1aac311db",
    token: "",
    publicToken: "pub-0123456789abcdef",
    hubIdentity: "hub-identity-a",
  });
  assert.deepEqual(gateway, {
    name: "nw",
    address: "wss://nw.aibix.top:8281/hub/6362397a035e7dfd14ac5da1aac311db",
    token: "",
    publicToken: "pub-0123456789abcdef",
    hubIdentity: "hub-identity-a",
  });

  const lan = migrateProfile({
    name: "old-lan",
    address: "192.168.1.10",
    port: "8787",
    token: "hub-token",
  });
  assert.deepEqual(lan, {
    name: "old-lan",
    address: "192.168.1.10:8787",
    token: "hub-token",
  });
  assert.equal("publicToken" in lan, false);
  assert.equal("hubIdentity" in lan, false);
  assert.equal("port" in lan, false);

  // 旧配置读取 → 持久化 JSON → 再次读取，gateway 字段与 LAN 档案均完整往返
  const persisted = JSON.stringify({ profiles: [gateway, lan] });
  const reloaded = (JSON.parse(persisted) as { profiles: unknown[] }).profiles.map(migrateProfile);
  assert.deepEqual(reloaded, [gateway, lan]);
});

test("desktop loadConfigFromDisk uses migrateProfile to keep gateway fields", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  assert.ok(store.includes("migrateProfile"));
  assert.ok(store.includes("(cfg.profiles ?? []).map(migrateProfile)"));
  assert.ok(store.includes("const cfg: AppConfig = {"));
  assert.ok(store.includes("profiles: get().profiles"));
});

test("desktop Gateway config UI and store wire mode, hubIdentity and reused feedback", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../screens/SettingsScreen.tsx", import.meta.url), "utf8");
  const strings = readFileSync(new URL("./strings.ts", import.meta.url), "utf8");
  assert.ok(store.includes('from "./gateway-profile"'));
  assert.ok(store.includes("registerGateway: async (url: string, gatewayToken: string, mode?: GatewayRegisterMode)"));
  assert.ok(store.includes("buildGatewayRegisterParams(url, gatewayToken, mode)"));
  assert.ok(store.includes("parseGatewayRegisterResult("));
  assert.ok(store.includes("mergeGatewayProfiles(prev, profile, gatewayRootHint)"));
  assert.ok(store.includes("upsertProfileRecord(address, token, name, publicToken, gatewayRootHint, true, hubIdentity)"));
  assert.ok(store.includes("resolvedIdentity = hubIdentity?.trim() || existing?.hubIdentity?.trim() || undefined"));
  assert.ok(settings.includes('useState<GatewayRegisterMode>("reuse")'));
  assert.ok(settings.includes("store.registerGateway(url.trim(), token.trim(), mode)"));
  assert.ok(settings.includes('store.upsertProfile(r.publicUrl, "", undefined, r.publicToken, url.trim(), r.hubIdentity)'));
  assert.ok(settings.includes("setReused(r.reused === true)"));
  assert.ok(settings.includes("S.gwConfigOkReused") && settings.includes("S.gwConfigOkNew"));
  for (const key of [
    "gwConfigOk", "gwConfigOkReused", "gwConfigOkNew",
    "gwModeLabel", "gwModeReuse", "gwModeNew", "gwModeReuseDesc", "gwModeNewDesc",
  ]) {
    assert.ok((strings.match(new RegExp(key, "g")) ?? []).length >= 3, `strings.ts 缺少双语 ${key}`);
  }
  assert.ok(strings.includes("已复用已有连接") && strings.includes("已新建连接"));
  assert.ok(strings.includes("Reused the existing connection") && strings.includes("Created a new connection"));
});
