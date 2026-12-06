import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import path from "node:path";
const requireDesktop = createRequire(new URL("../../desktop/package.json", import.meta.url));
const esbuild = createRequire(createRequire(import.meta.url).resolve("tsx/package.json"))("esbuild");
const directory = fileURLToPath(new URL("../../desktop/src/hub/", import.meta.url));
type Obj = Record<string, any>;
let bundleText: Promise<string> | null = null;
function bundle() {
  bundleText ??= esbuild.build({ entryPoints: [path.join(directory, "store.ts")], bundle: true, write: false, format: "cjs", platform: "node", external: ["zustand"], logLevel: "silent",
    plugins: [{ name: "native", setup(build: any) { build.onResolve({ filter: /^\.\/commands$/ }, () => ({ path: "native", namespace: "test" })); build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: `export const loadConfig=async()=>globalThis.native.load();export const saveConfig=async()=>{};export const setTrayTooltip=async()=>{};export const setTrayMenu=async()=>{};export const showNotification=async()=>{};export const isNotificationPermissionGranted=async()=>true;export const requestNotificationPermission=async()=>"granted";` })); } }],
  }).then((r: any) => r.outputFiles[0].text);
  return bundleText;
}
async function until(check: () => unknown, message = "condition did not settle") { for (let i = 0; i < 240; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 5)); } assert.ok(check(), message); }
function rowsFor(hub: Obj, p: Obj) { if (p.afterId != null) { hub.afterIds.push(p.afterId); return { entries: hub.rows.filter((r: Obj) => r.id > p.afterId), hasMore: false }; } return { entries: hub.rows.slice(-50), hasMore: false }; }
function makeHub(id: string, rows: Obj[]) { return { id, rows, afterIds: [] as number[], sessions: [{ sessionId: "s1", name: `Worker-${id}`, cwd: ".", agent: "devin", busy: false, offline: false }], rooms: [], handle(req: Obj) { const p = req.params ?? {}; if (req.method === "agent.info") return { deliveryProtocol: 1, hubId: `hub-${id}`, maxReplayAgeMs: 86400000, agents: [] }; if (req.method === "session.list") return { sessions: this.sessions }; if (req.method === "room.list") return { rooms: this.rooms }; if (req.method === "mission.list") return { missions: [] }; if (req.method === "decision.list") return { decisions: [] }; if (req.method === "session.history") return rowsFor(this, p); return {}; } }; }
async function environment(t: { after: (fn: () => void) => void }) {
  const sockets: Obj[] = []; const hubs = new Map<string, Obj>();
  let autoOpenSockets = true;
  class Socket { static OPEN = 1; readyState = 0; onopen: any; onclose: any; onerror: any; onmessage: any; token = ""; host = "";
    constructor(public url: string) { const u = new URL(url); this.token = u.searchParams.get("token") ?? ""; this.host = u.host; sockets.push(this); if (autoOpenSockets) queueMicrotask(() => this.open()); }
    open() { if (this.readyState === 0) { this.readyState = 1; this.onopen?.({}); } }
    send(text: string) { const req = JSON.parse(text); queueMicrotask(() => { const hub = hubs.get(this.host); this.emit({ id: req.id, result: hub?.handle(req) ?? {} }); }); }
    close(code = 1000, reason = "") { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code, reason }); }
    emit(value: Obj) { this.onmessage?.({ data: JSON.stringify(value) }); }
  }
  const backing = new Map<string, string>(); const localStorage = { getItem: (k: string) => backing.get(k) ?? null, setItem: (k: string, v: string) => { backing.set(k, String(v)); }, removeItem: (k: string) => { backing.delete(k); }, clear: () => backing.clear(), key: () => null, get length() { return backing.size; } };
  const mod = { exports: {} as Obj };
  vm.runInNewContext((await bundle()) as string, { module: mod, exports: mod.exports, require: requireDesktop, console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, WebSocket: Socket, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, URL, atob, btoa, escape, Blob, native: { load: () => "", save: () => {} }, localStorage, document: { documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} } }, window: { matchMedia: () => ({ matches: false }), addEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval, localStorage } });
  const store = mod.exports.useHubStore; t.after(() => store.getState().disconnect());
  const profile = (id: string) => ({ name: id, address: `ws://${id}`, token: `token-${id}` });
  return { store, sockets, hubs, profile, get: () => store.getState(),
    setAutoOpen(value: boolean) { autoOpenSockets = value; },
    async connect(id: string) { const p = profile(id); store.getState().connect(p.address, p.token, p.name); await until(() => store.getState().deliveryReady, `connect ${id}`); },
    async openS1() { const s = store.getState().sessions.find((x: Obj) => x.sessionId === "s1"); assert.ok(s, "s1 missing"); store.getState().openChat(s); await until(() => store.getState().chatItems.some((it: Obj) => it.historyId != null), "history visible"); } };
}
const row = (id: number, text: string) => ({ id, at: id * 1000, kind: "assistant", author: "Worker", text, draft: 0 });

test("已连接 hub 快速来回切换：profile 快照立即恢复且不串会话/消息", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", [row(1, "alpha-history")]));
  e.hubs.set("hub-b", makeHub("b", [row(1, "beta-history")]));
  await e.connect("hub-a"); await e.openS1();
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 1)?.text, "alpha-history");
  await e.connect("hub-b"); await e.openS1();
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 1)?.text, "beta-history");
  e.get().switchProfile(e.profile("hub-a"));
  assert.equal(e.get().sessions[0]?.name, "Worker-a", "切回 A 应先同步恢复 A 的会话列表快照");
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 1)?.text, "alpha-history", "切回 A 应先恢复 A 的消息缓存");
  await until(() => e.get().deliveryReady);
  assert.equal(e.get().sessions[0]?.name, "Worker-a");
  assert.equal(e.get().chatItems.some((it: Obj) => it.text === "beta-history"), false);
  e.get().switchProfile(e.profile("hub-b"));
  assert.equal(e.get().sessions[0]?.name, "Worker-b");
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 1)?.text, "beta-history");
});


test("认证前恢复缓存：currentProfile 同步恢复，草稿 scope 不落 hubless", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", [row(1, "alpha-history")]));
  e.hubs.set("hub-b", makeHub("b", [row(1, "beta-history")]));
  await e.connect("hub-a"); await e.openS1();
  await e.connect("hub-b"); await e.openS1();
  e.get().switchProfile(e.profile("hub-a"));
  assert.equal(e.get().sessions[0]?.name, "Worker-a", "A 的缓存会话列表已同步恢复");
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 1)?.text, "alpha-history", "A 的缓存消息已同步恢复");
  assert.equal(e.get().currentProfile?.address, "ws://hub-a", "缓存首屏阶段就应恢复 currentProfile，Composer 才能按 hub 隔离草稿");
  assert.equal(e.get().deliveryHubId, "hub-a", "缓存首屏阶段也应恢复 hubId，避免认证前被当作未知/hubless 后端");
  const visibleComposerDraftScope = JSON.stringify([e.get().currentProfile?.address ?? "", "session:s1"]);
  assert.equal(visibleComposerDraftScope, JSON.stringify(["ws://hub-a", "session:s1"]), "认证前后同一会话的草稿 key 必须一致");
  assert.notEqual(visibleComposerDraftScope, JSON.stringify(["", "session:s1"]), "A hub 草稿不得落到 hubless key");
  await until(() => e.get().deliveryReady);
  assert.equal(e.get().currentProfile?.address, "ws://hub-a");
  assert.equal(JSON.stringify([e.get().currentProfile?.address ?? "", "session:s1"]), visibleComposerDraftScope, "认证完成后草稿 key 不得迁移");
});

test("切回已连接 hub：缓存先显示，afterId 增量补齐且不重复", async (t) => {
  const e = await environment(t);
  const a = makeHub("a", [row(1, "a-one")]); const b = makeHub("b", [row(1, "b-one")]);
  e.hubs.set("hub-a", a); e.hubs.set("hub-b", b);
  await e.connect("hub-a"); await e.openS1();
  await e.connect("hub-b"); await e.openS1();
  a.rows.push(row(2, "a-two-while-away"));
  e.get().switchProfile(e.profile("hub-a"));
  assert.deepEqual(Array.from(e.get().chatItems.filter((it: Obj) => it.historyId != null), (it: Obj) => it.historyId), [1], "恢复时先看到旧缓存");
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 2), "afterId 未补齐离开期间的新消息");
  await until(() => e.get().deliveryReady);
  assert.deepEqual(Array.from(e.get().chatItems.filter((it: Obj) => it.historyId != null), (it: Obj) => it.historyId), [1, 2]);
  assert.ok(a.afterIds.includes(1), `恢复后应使用 afterId=1 增量补齐，实际请求：${JSON.stringify(a.afterIds)}`);

  e.get().backToList();
  a.rows.push(row(3, "a-three-before-open"));
  const cachedSession = e.get().sessions.find((x: Obj) => x.sessionId === "s1");
  assert.ok(cachedSession, "cached s1 missing");
  e.get().openChat(cachedSession);
  assert.deepEqual(Array.from(e.get().chatItems.filter((it: Obj) => it.historyId != null), (it: Obj) => it.historyId), [1, 2], "点开会话应先同步显示缓存首屏");
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 3), "打开缓存会话后未增量补齐新消息");
  assert.deepEqual(Array.from(e.get().chatItems.filter((it: Obj) => it.historyId != null), (it: Obj) => it.historyId), [1, 2, 3]);
});

test("未认证候选只有 4001/鉴权失败停止重连，普通断线继续退避重连", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", []));
  const p = e.profile("hub-a");
  e.get().connect(p.address, "wrong-token", p.name);
  await until(() => e.sockets.length === 1);
  e.sockets[0]!.close(4001, "unauthorized");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(e.sockets.length, 1, "4001 鉴权失败不得自动重试候选凭据");
  e.get().disconnect();
  e.get().connect(p.address, "wrong-token", p.name);
  await until(() => e.sockets.length === 2);
  e.sockets[1]!.close(1000, "normal close");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(e.get().connectError, null, "普通断线退避重连期间不得把候选判定为失败回滚");
  await until(() => e.sockets.length > 2, "普通断线应继续指数退避重连");
  assert.equal(e.get().connectError, null, "普通断线退避重连期间不得把候选判定为失败回滚");
});

test("候选首连途中：普通 close 不判失败且继续退避，4001 报错停止", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", []));
  const p = e.profile("hub-a");
  e.setAutoOpen(false);

  e.get().connect(p.address, "wrong-token", p.name);
  await until(() => e.sockets.length === 1);
  e.sockets[0]!.close(1000, "normal close before auth");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(e.get().connectError, null, "普通首连断线不得立即作为候选失败回滚");
  assert.equal(e.get().connectionState, "reconnecting");
  await until(() => e.sockets.length === 2, "普通首连断线应继续指数退避重连");
  e.get().disconnect();

  e.get().connect(p.address, "wrong-token", p.name);
  await until(() => e.sockets.length === 3);
  e.sockets[2]!.close(4001, "unauthorized");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(e.get().connectionState, "offline", "4001 必须停止候选重连");
  assert.match(String(e.get().connectError ?? ""), /connection closed/, "4001 应暴露失败以触发候选回滚");
  await new Promise((r) => setTimeout(r, 650));
  assert.equal(e.sockets.length, 3, "4001 后不得创建重连 socket");
});

test("同地址 hubId 变化：恢复快照后在校验时清空旧 hub 缓存", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", [row(1, "old-hub-alpha")]))
  await e.connect("hub-a");
  await e.openS1();
  assert.equal(e.get().chatItems.some((it: Obj) => it.text === "old-hub-alpha"), true);
  const p = e.profile("hub-a");
  e.hubs.set("hub-a", makeHub("a-restarted", []));
  e.get().connect(p.address, p.token, p.name);
  await until(() => e.get().deliveryReady, "replacement hub recovery");
  await until(() => e.get().sessions[0]?.name === "Worker-a-restarted", "replacement hub list not visible");
  assert.equal(e.get().chatItems.some((it: Obj) => it.text === "old-hub-alpha"), false, "hubId 变化后旧 hub 消息不得残留");
  assert.equal(e.get().deliveryHubId, "hub-a-restarted");
});

test("离开期间会话消失：恢复后不得保留过期聊天快照", async (t) => {
  const e = await environment(t);
  const a = makeHub("a", [row(1, "vanished-alpha")]);
  e.hubs.set("hub-a", a);
  e.hubs.set("hub-b", makeHub("b", []));
  await e.connect("hub-a");
  await e.openS1();
  await e.connect("hub-b");
  a.sessions = [];
  e.get().switchProfile(e.profile("hub-a"));
  await until(() => e.get().deliveryReady, "missing scope recovery did not finish");
  assert.equal(e.get().currentSession, null, "服务端已删除的会话不得继续作为当前会话");
  assert.equal(e.get().chatItems.some((it: Obj) => it.text === "vanished-alpha"), false, "服务端已删除的会话消息不得残留");
  assert.equal(e.get().screen, "sessions");
});

test("高延迟快速切换：缓存首屏补历史的取消 RPC 不产生未处理 rejection", async (t) => {
  const e = await environment(t);
  e.hubs.set("hub-a", makeHub("a", [row(1, "alpha-history")]));
  e.hubs.set("hub-b", makeHub("b", [row(1, "beta-history")]));
  await e.connect("hub-a");
  await e.openS1();
  await e.connect("hub-b");
  await e.openS1();
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", listener);
  t.after(() => process.off("unhandledRejection", listener));
  e.setAutoOpen(false);
  e.get().switchProfile(e.profile("hub-a"));
  const cached = e.get().sessions.find((x: Obj) => x.sessionId === "s1");
  assert.ok(cached, "A 的缓存会话应先恢复");
  e.get().openChat(cached);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(unhandled, [], `快速切换中的取消 RPC 不得成为未处理 rejection：${unhandled.map(String).join(";")}`);
});
