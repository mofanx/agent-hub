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
const bundles = new Map<string, Promise<string>>();
type Obj = Record<string, any>;

function bundle(name: string): Promise<string> {
  let pending = bundles.get(name);
  if (!pending) {
    pending = esbuild.build({
      entryPoints: [path.join(directory, name)], bundle: true, write: false, format: "cjs",
      platform: "node", external: ["zustand"], logLevel: "silent",
      plugins: [{
        name: "native-bridge",
        setup(build: any) {
          build.onResolve({ filter: /^\.\/commands$/ }, () => ({ path: "native", namespace: "test" }));
          build.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: `
              export const loadConfig = async () => globalThis.native.load();
              export const saveConfig = async (s) => globalThis.native.save(s);
              export const setTrayTooltip = async () => {};
              export const setTrayMenu = async () => {};
              export const showNotification = async () => {};
              export const isNotificationPermissionGranted = async () => true;
              export const requestNotificationPermission = async () => "granted";
            `,
          }));
        },
      }],
    }).then((result: any) => result.outputFiles[0].text) as Promise<string>;
    bundles.set(name, pending);
  }
  return pending;
}

const room = { roomId: "r1", name: "Room", mode: "conductor", members: [["s1", "Worker"]] };
const room2 = { ...room, roomId: "r2", name: "Room 2" };
const session = { sessionId: "s1", name: "Worker", cwd: ".", agent: "devin", busy: false, offline: false };
const flow = { roomId: "r1", flowId: "f1", phase: "working", tasks: [],
  progress: { done: 0, running: 1, pending: 0, failed: 0, total: 1 } };
const row = (id: number, text = `text-${id}`, extra: Obj = {}) =>
  ({ id, at: id, kind: "assistant", author: "Worker", text, draft: 0, ...extra });
const gate = () => {
  let resolve!: (value: any) => void;
  const promise = new Promise<any>((r) => { resolve = r; });
  return { promise, resolve };
};
async function until(check: () => unknown) {
  for (let i = 0; i < 240; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(check(), "condition did not settle");
}

function sharedStorage(map?: Map<string, string>) {
  const backing = map ?? new Map<string, string>();
  const ls = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => { backing.set(k, String(v)); },
    removeItem: (k: string) => { backing.delete(k); },
    clear: () => { backing.clear(); },
    key: () => null,
    get length() { return backing.size; },
  };
  return { backing, ls };
}

async function environment(t: { after: (fn: () => void) => void }, storageMap?: Map<string, string>) {
  const calls: Obj[] = [];
  const sockets: Socket[] = [];
  let config = "";
  let respond: (req: Obj, socket: Socket) => any = () => ({});
  class Socket {
    static OPEN = 1;
    readyState = 0;
    onopen: any; onclose: any; onerror: any; onmessage: any;
    constructor(public url: string) { sockets.push(this); }
    send(text: string) {
      const req = JSON.parse(text);
      calls.push(req);
      Promise.resolve().then(() => respond(req, this)).then(
        (result) => this.emit({ id: req.id, result: result ?? {} }),
        (error) => this.emit({ id: req.id, error: String(error?.message ?? error) }),
      );
    }
    open() { this.readyState = 1; this.onopen?.({}); }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.({ code: 1000, reason: "closed" });
    }
    emit(value: Obj) { this.onmessage?.({ data: JSON.stringify(value) }); }
  }
  const storage = sharedStorage(storageMap);
  const mod = { exports: {} as Obj };
  const fastWindowTimeout = (fn: any, ms = 0, ...args: any[]) =>
    setTimeout(fn, Math.min(ms, 5), ...args);
  const vmGlobals = {
    module: mod, exports: mod.exports, require: requireDesktop, console,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    WebSocket: Socket, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array,
    URL, atob, btoa, escape, Blob,
    native: { load: () => config, save: (s: string) => { config = s; } },
    localStorage: storage.ls,
    document: { documentElement: { classList: { toggle() {}, add() {}, remove() {} }, style: {} } },
    window: { matchMedia: () => ({ matches: false }), addEventListener() {},
      setTimeout: fastWindowTimeout, clearTimeout, setInterval, clearInterval,
      localStorage: storage.ls },
  };
  vm.runInNewContext(await bundle("store.ts"), vmGlobals);
  const store = mod.exports.useHubStore;
  t.after(() => { store?.getState().disconnect(); });

  const roomRows = new Map<string, Obj[]>([
    ["r1", [row(1, "seed", { kind: "user", author: "我", clientMessageId: "seed-1" })]],
    ["r2", [row(501, "room-2", { kind: "assistant", at: 5010 })]],
  ]);
  const sessionRows = new Map<string, Obj[]>([["s1", []]]);
  let nextServerId = 1000;

  const history = (scope: "room" | "session", id: string, p: Obj) => {
    const all = (scope === "room" ? roomRows : sessionRows).get(id) ?? [];
    if (p.entryIds != null) {
      return { entries: all.filter((r) => p.entryIds.includes(r.id)), hasMore: false };
    }
    const limit = typeof p.limit === "number" ? p.limit : 50;
    if (p.afterId != null) {
      const exists = p.afterId === 0 || all.some((r) => r.id === p.afterId);
      if (!exists) return { entries: [], hasMore: false, truncated: true };
      const after = all.filter((r) => r.id > p.afterId).sort((a, b) => a.id - b.id);
      return { entries: after.slice(0, limit), hasMore: after.length > limit, truncated: false };
    }
    if (p.before != null) {
      const beforeId = typeof p.beforeId === "number" ? p.beforeId : -1;
      const pool = all.filter((r) => r.at < p.before || (r.at === p.before && r.id < beforeId));
      const page = pool.slice(-limit);
      return { entries: page, hasMore: pool.length > page.length };
    }
    const page = all.slice(-limit);
    return { entries: page, hasMore: all.length > page.length };
  };

  const base = (req: Obj): any => {
    const p = req.params ?? {};
    switch (req.method) {
      case "agent.info": return { deliveryProtocol: 1, hubId: "hub-1", maxReplayAgeMs: 86400000, agents: [] };
      case "session.list": return { sessions: [session] };
      case "room.list": return { rooms: [room, room2] };
      case "mission.list": return { missions: [] };
      case "decision.list": return { decisions: [] };
      case "client.subscribe": return { subscribed: true };
      case "room.sync": {
        const rows = roomRows.get(String(p.roomId ?? "")) ?? [];
        return { mode: room.mode, flow, blackboard: [],
          cards: rows.filter((r) => p.knownCardIds?.includes(r.id)) };
      }
      case "room.flow": return { flow };
      case "room.history": return history("room", String(p.roomId ?? ""), p);
      case "session.history": return history("session", String(p.sessionId ?? ""), p);
      case "room.message": {
        const rows = roomRows.get(String(p.roomId ?? "")) ?? [];
        const item = row(++nextServerId, String(p.text ?? ""), {
          kind: "user", author: "我", at: nextServerId,
          ...(typeof p.clientMessageId === "string" ? { clientMessageId: p.clientMessageId } : {}),
        });
        rows.push(item);
        roomRows.set(String(p.roomId ?? ""), rows);
        return { deliveryStatus: "accepted", historyId: item.id, sent: [] };
      }
      case "prompt.send": {
        const rows = sessionRows.get(String(p.sessionId ?? "")) ?? [];
        const text = (Array.isArray(p.content) ? p.content : [])
          .filter((b: Obj) => b.type === "text").map((b: Obj) => String(b.text ?? "")).join("");
        const item = row(++nextServerId, text, {
          kind: "user", author: "我", at: nextServerId,
          ...(typeof p.clientMessageId === "string" ? { clientMessageId: p.clientMessageId } : {}),
        });
        rows.push(item);
        sessionRows.set(String(p.sessionId ?? ""), rows);
        return { deliveryStatus: "accepted", historyId: item.id, accepted: true };
      }
      case "client.message.status": return { deliveryStatus: "not_found" };
      default: return {};
    }
  };
  respond = base;
  return {
    exports: mod.exports, sockets, calls, roomRows, sessionRows, storage, base,
    get: () => store.getState(), set: (value: Obj) => store.setState(value),
    route: (fn: (req: Obj, socket: Socket) => any) => { respond = fn; },
    async connect(address = "localhost", token = "test") {
      store.getState().connect(address, token);
      sockets.at(-1)!.open();
      await until(() => store.getState().deliveryReady || store.getState().connectError);
      assert.equal(store.getState().connectError, null);
    },
    async reopenSocket() {
      const before = sockets.length;
      sockets.at(-1)!.close();
      await until(() => sockets.length > before);
      sockets.at(-1)!.open();
      await until(() => store.getState().deliveryReady);
    },
    async viewRoom(id = "r1") {
      const target = id === "r2" ? room2 : room;
      store.setState({ currentRoom: target, currentSession: null, flow });
      await store.getState().loadHistory("room.history", "roomId", id);
    },
    emitRoom(id: string, entry: Obj) {
      sockets.at(-1)!.emit({ method: "room.process", params: { roomId: id, entry } });
    },
  };
}

const historyIds = (e: Awaited<ReturnType<typeof environment>>) =>
  Array.from(e.get().chatItems as Obj[])
    .filter((it) => it.historyId != null)
    .map((it) => it.historyId);

test("断线重连按 afterId 补拉缺口，消息不丢、不重、不乱", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  assert.deepEqual(historyIds(e), [1]);
  const rows = e.roomRows.get("r1")!;
  for (let id = 2; id <= 60; id++) rows.push(row(id, `gap-${id}`, { at: id }));
  await e.reopenSocket();
  const afterCalls = e.calls.filter((r) => r.method === "room.history" && typeof r.params?.afterId === "number");
  assert.equal(afterCalls[0]?.params?.afterId, 1, "恢复应从断开前水位补拉缺口，而不是重扫 tail");
  assert.deepEqual(historyIds(e), Array.from({ length: 50 }, (_, i) => i + 11), "缺口全部合并后当前窗仍保持最近 50 条有界");
  assert.equal(new Set(historyIds(e)).size, 50);
  assert.equal(e.get().historyHasMore, true);
  await e.get().loadMoreHistory("room.history", "roomId", "r1");
  for (const id of [1, 2, 10, 11, 60]) {
    assert.ok(e.get().chatItems.some((it: Obj) => it.historyId === id), `缺口消息 ${id} 可经分页恢复`);
  }
});

test("同一 clientMessageId 的持久化重复行实时/历史混合到达时只保留一条", async (t) => {
  const e = await environment(t);
  e.roomRows.set("r1", [row(10, "dup", { kind: "user", author: "我", clientMessageId: "cm-dup" })]);
  await e.connect();
  await e.viewRoom();
  const duplicate = row(11, "dup", { kind: "user", author: "我", clientMessageId: "cm-dup", at: 11 });
  e.roomRows.get("r1")!.push(duplicate);
  e.emitRoom("r1", duplicate);
  await new Promise((r) => setTimeout(r, 5));
  await e.get().loadHistory("room.history", "roomId", "r1");
  const matches = e.get().chatItems.filter((it: Obj) => it.kind === "user" && it.clientMessageId === "cm-dup");
  assert.equal(matches.length, 1, JSON.stringify(matches));
  assert.equal(matches[0].historyId, 10, "保留最早落库副本，后来者按 CID 去重");
});

test("乱序同毫秒条目按 at+id 归序，draft 定稿原地接管且 live 流式无残留", async (t) => {
  const e = await environment(t);
  e.roomRows.set("r1", []);
  await e.connect();
  await e.viewRoom();
  e.emitRoom("r1", row(102, "later-id", { at: 5000 }));
  e.emitRoom("r1", row(101, "earlier-id", { at: 5000 }));
  assert.deepEqual(historyIds(e), [101, 102]);

  e.emitRoom("r1", row(110, "partial", { at: 6000, draft: 1 }));
  assert.equal(e.get().chatItems.find((it: Obj) => it.historyId === 110)?.streaming, true);
  e.emitRoom("r1", row(110, "final", { at: 6000, draft: 0 }));
  const finals = e.get().chatItems.filter((it: Obj) => it.historyId === 110);
  assert.equal(finals.length, 1);
  assert.equal(finals[0].text, "final");
  assert.equal(finals[0].streaming, undefined);

  e.sockets.at(-1)!.emit({ method: "session.generating", params: { sessionId: "s1", stoppable: true } });
  e.get().applyUpdate("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hel" } });
  await until(() => e.get().chatItems.some((it: Obj) => it.streaming));
  e.emitRoom("r1", row(111, "hello", { at: 6100, draft: 0 }));
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 111));
  assert.equal(e.get().chatItems.filter((it: Obj) => it.kind === "assistant" && it.historyId == null && it.text.startsWith("hel")).length, 0,
    "定稿落库后不得残留 live 流式片段");
});

test("发送途中断网：not_found 后按同 scope FIFO 重发，hub CID 幂等不重复", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  let sends = 0;
  let droppedCid = "";
  e.route((req) => {
    if (req.method === "room.message") {
      sends++;
      if (sends === 1) {
        droppedCid = String(req.params?.clientMessageId ?? "");
        return new Promise(() => {});
      }
      return { deliveryStatus: "accepted", historyId: 1200 + sends, sent: [], deduped: sends > 2 };
    }
    if (req.method === "client.message.status") return { deliveryStatus: "not_found" };
    return e.base(req);
  });
  assert.equal(e.get().sendRoomMessage("first", undefined), true);
  assert.equal(e.get().sendRoomMessage("second", undefined), true);
  await until(() => sends === 1);
  const cid1 = e.get().chatItems.find((it: Obj) => it.kind === "user" && it.text === "first")?.clientMessageId;
  const cid2 = e.get().chatItems.find((it: Obj) => it.kind === "user" && it.text === "second")?.clientMessageId;
  assert.equal(droppedCid, cid1);
  await e.reopenSocket();
  await until(() => sends >= 3);
  const sentCids = e.calls.filter((r) => r.method === "room.message").map((r) => r.params?.clientMessageId);
  assert.deepEqual(sentCids, [cid1, cid1, cid2], "首条重发成功后才能发第二条");
  await until(() => e.get().outboxPending === 0);
  assert.equal(e.get().chatItems.filter((it: Obj) => it.kind === "user" && (it.text === "first" || it.text === "second")).length, 2);
});

test("uncertain 回执即使带 historyId 也不冒充 accepted、不重发", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  let sends = 0;
  e.route((req) => {
    if (req.method === "room.message") {
      sends++;
      return new Promise(() => {});
    }
    if (req.method === "client.message.status") return { deliveryStatus: "uncertain", historyId: 201, deduped: true };
    return e.base(req);
  });
  assert.equal(e.get().sendRoomMessage("uncertain-head", undefined), true);
  await until(() => sends === 1);
  await e.reopenSocket();
  await new Promise((r) => setTimeout(r, 20));
  const bubble = e.get().chatItems.find((it: Obj) => it.text === "uncertain-head");
  assert.equal(bubble?.sendStatus, "uncertain");
  assert.equal(sends, 1, "uncertain 不允许自动重放，即使 receipt 已带 historyId");
});

test("应用重启后 outbox 从 localStorage 恢复并按原 FIFO 发出", async (t) => {
  const map = new Map<string, string>();
  const e1 = await environment(t, map);
  await e1.connect();
  await e1.viewRoom();
  e1.set({ deliveryReady: false });
  (e1.get().client as Obj).isConnected = false;
  assert.equal(e1.get().sendRoomMessage("offline-1", undefined), true);
  assert.equal(e1.get().sendRoomMessage("offline-2", undefined), true);
  const cid1 = e1.get().chatItems.find((it: Obj) => it.text === "offline-1")?.clientMessageId;
  const cid2 = e1.get().chatItems.find((it: Obj) => it.text === "offline-2")?.clientMessageId;
  e1.get().disconnect();

  const e2 = await environment(t, map);
  await e2.connect();
  await e2.viewRoom();
  await until(() => e2.get().outboxPending === 0);
  const sent = e2.calls.filter((r) => r.method === "room.message").map((r) => r.params?.clientMessageId);
  assert.deepEqual(sent, [cid1, cid2]);
});

test("快速切换 scope 时旧请求的迟到响应不污染新 scope", async (t) => {
  const e = await environment(t);
  await e.connect();
  e.roomRows.set("r1", [row(10, "stale-room-a", { at: 1000 })]);
  e.roomRows.set("r2", [row(501, "fresh-room-b", { at: 5010 })]);
  const slow = gate();
  e.route((req) => {
    if (req.method === "room.history" && req.params?.roomId === "r1" &&
        req.params.before == null && req.params.afterId == null && req.params.entryIds == null) {
      return slow.promise;
    }
    return e.base(req);
  });
  void e.get().openRoom(room);
  await until(() => e.calls.some((r) => r.method === "room.history" && r.params?.roomId === "r1"));
  await e.get().openRoom(room2);
  await until(() => e.get().chatItems.some((it: Obj) => it.text === "fresh-room-b"));
  slow.resolve({ entries: [row(10, "stale-room-a", { at: 1000 })], hasMore: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(e.get().currentRoom?.roomId, "r2");
  assert.ok(e.get().chatItems.some((it: Obj) => it.text === "fresh-room-b"));
  assert.equal(e.get().chatItems.filter((it: Obj) => it.text === "stale-room-a").length, 0);
});

test("connectionState 暴露 connecting/open/reconnecting/offline，RPC 超时清理挂起回调", async (t) => {
  const e = await environment(t);
  assert.equal(e.get().connectionState, "offline");
  e.get().connect("localhost", "test");
  assert.equal(e.get().connectionState, "connecting");
  assert.equal((e.get().client as Obj).connectionState, "connecting");
  e.sockets.at(-1)!.open();
  await until(() => e.get().deliveryReady);
  assert.equal(e.get().connectionState, "open");
  assert.equal((e.get().client as Obj).connectionState, "open");

  const before = e.sockets.length;
  e.sockets.at(-1)!.close();
  await until(() => e.get().connectionState === "reconnecting");
  assert.equal((e.get().client as Obj).connectionState, "reconnecting");
  await until(() => e.sockets.length > before);
  e.sockets.at(-1)!.open();
  await until(() => e.get().deliveryReady);
  assert.equal(e.get().connectionState, "open");

  e.route(() => new Promise(() => {}));
  const client = e.get().client as Obj;
  await assert.rejects(client.call("never.resolves", {}, 5), /rpc timeout/);
  assert.equal(client.pending.size, 0, "超时后不得残留 pending 回调");
  e.get().disconnect();
  assert.equal(e.get().connectionState, "offline");
});

test("对抗：实时事件乱序跳号不得把水位推进到缺失行之后", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  const rows = e.roomRows.get("r1")!;
  rows.push(row(2, "missed-live", { at: 2000 }));
  rows.push(row(3, "live-arrived", { at: 3000 }));
  e.emitRoom("r1", rows[2]!);
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 3));
  await e.reopenSocket();
  await e.get().loadHistory("room.history", "roomId", "r1");
  assert.ok(e.get().chatItems.some((it: Obj) => it.historyId === 2), "跳号实时事件不得导致 afterId 恢复漏掉 id=2");
  assert.deepEqual(historyIds(e), [1, 2, 3]);
});

test("对抗：同 CID 逆序到达时，较新的副本先 live、较旧正本后历史仍只留正本", async (t) => {
  const e = await environment(t);
  e.roomRows.set("r1", []);
  await e.connect();
  await e.viewRoom();
  const newer = row(11, "dup-reverse", { kind: "user", author: "我", clientMessageId: "cm-rev", at: 1100 });
  const older = row(10, "dup-reverse", { kind: "user", author: "我", clientMessageId: "cm-rev", at: 1000 });
  e.emitRoom("r1", newer);
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 11));
  e.roomRows.get("r1")!.push(older, newer);
  await e.get().loadHistory("room.history", "roomId", "r1");
  const matches = e.get().chatItems.filter((it: Obj) => it.clientMessageId === "cm-rev");
  assert.equal(matches.length, 1, JSON.stringify(matches));
  assert.equal(matches[0].historyId, 10);
  assert.deepEqual(historyIds(e), [10]);
});

test("uncertain outbox 见到同 CID 落库行后结算，同 scope FIFO 继续且不重复", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  let sends = 0;
  const statusCalls: Obj[] = [];
  e.route((req) => {
    if (req.method === "room.message") {
      sends++;
      if (sends === 1) return new Promise(() => {});
      return e.base(req);
    }
    if (req.method === "client.message.status") {
      statusCalls.push(req);
      return { deliveryStatus: "uncertain", historyId: 1101, deduped: true };
    }
    return e.base(req);
  });
  assert.equal(e.get().sendRoomMessage("uncertain-first", undefined), true);
  assert.equal(e.get().sendRoomMessage("queued-second", undefined), true);
  await until(() => sends === 1);
  const cid1 = e.get().chatItems.find((it: Obj) => it.text === "uncertain-first")?.clientMessageId;
  const cid2 = e.get().chatItems.find((it: Obj) => it.text === "queued-second")?.clientMessageId;
  await e.reopenSocket();
  await until(() => statusCalls.length >= 1);
  assert.equal(e.get().outboxEntries.find((it: Obj) => it.clientMessageId === cid1)?.status, "uncertain");
  assert.equal(sends, 1, "uncertain 不得直接重放");

  const persisted = row(1101, "uncertain-first", { kind: "user", author: "我", clientMessageId: cid1, at: 1101 });
  e.roomRows.get("r1")!.push(persisted);
  e.emitRoom("r1", persisted);
  await until(() => sends === 2);
  await until(() => e.get().outboxPending === 0);
  assert.equal(e.get().outboxEntries.some((it: Obj) => it.clientMessageId === cid1), false, "落库行到达后 uncertain 必须出队");
  assert.deepEqual(e.calls.filter((r) => r.method === "room.message").map((r) => r.params?.clientMessageId), [cid1, cid2]);
  assert.equal(e.get().chatItems.filter((it: Obj) => it.clientMessageId === cid1).length, 1, "乐观气泡和落库行只能保留一条");
  assert.equal(e.get().chatItems.find((it: Obj) => it.clientMessageId === cid1)?.sendStatus, "sent");
  assert.equal(e.roomRows.get("r1")!.filter((it) => it.clientMessageId === cid1).length, 1, "服务端不得重复落库");
});

test("uncertain outbox 无落库行时按 not_found 契约同 CID 重发并放行 FIFO", async (t) => {
  const e = await environment(t);
  await e.connect();
  await e.viewRoom();
  let sends = 0;
  e.route((req) => {
    if (req.method === "room.message") {
      sends++;
      if (sends === 1) return new Promise(() => {});
      return e.base(req);
    }
    if (req.method === "client.message.status") return { deliveryStatus: "not_found" };
    return e.base(req);
  });
  assert.equal(e.get().sendRoomMessage("lost-first", undefined), true);
  assert.equal(e.get().sendRoomMessage("lost-second", undefined), true);
  await until(() => sends === 1);
  const cid1 = e.get().chatItems.find((it: Obj) => it.text === "lost-first")?.clientMessageId;
  const cid2 = e.get().chatItems.find((it: Obj) => it.text === "lost-second")?.clientMessageId;
  await e.reopenSocket();
  await until(() => sends >= 3);
  await until(() => e.get().outboxPending === 0);
  assert.deepEqual(e.calls.filter((r) => r.method === "room.message").map((r) => r.params?.clientMessageId), [cid1, cid1, cid2]);
  assert.equal(e.roomRows.get("r1")!.filter((it) => it.clientMessageId === cid1).length, 1, "同 CID 重放最终只落库一次");
});

test("长回复尾块晚于定稿行到达时，live 尾部片段被完整落库文本吸收", async (t) => {
  const e = await environment(t);
  e.roomRows.set("r1", []);
  const canonicalAuthor = "Worker·devin·local";
  e.route((req, socket) => req.method === "room.list"
    ? { rooms: [{ ...room, members: [{ sessionId: "s1", name: "Worker", displayName: canonicalAuthor }] }] }
    : e.base(req));
  await e.connect();
  assert.equal(e.get().rooms.find((it: Obj) => it.roomId === "r1")?.memberDisplay?.s1, canonicalAuthor);
  await e.viewRoom();
  e.set({ currentRoom: { ...room, memberDisplay: { s1: canonicalAuthor } } });
  e.sockets.at(-1)!.emit({ method: "session.generating", params: { sessionId: "s1", stoppable: true } });

  const prefix = `## 完成情况\n\n${"前置过程与验证细节。".repeat(80)}\n`;
  const suffix = `\n\`\`\`json\n{"evidence":{"tail":${"true,".repeat(90)}true}}\n\`\`\`\n`;
  const full = `${prefix}${suffix}`;
  e.get().applyUpdate("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: prefix } });
  await until(() => e.get().chatItems.some((it: Obj) => it.kind === "assistant" && it.streaming && it.text === prefix));

  const finalRow = row(200, full, { at: 9000, draft: 0, author: canonicalAuthor });
  e.roomRows.get("r1")!.push(finalRow);
  e.emitRoom("r1", finalRow);
  await until(() => e.get().chatItems.some((it: Obj) => it.historyId === 200));
  assert.equal(
    e.get().chatItems.filter((it: Obj) => it.kind === "assistant" && it.historyId == null).length,
    0,
    "定稿行先到时，前缀流式气泡应先被吸收",
  );

  e.get().applyUpdate("s1", { sessionUpdate: "agent_message_chunk", content: { type: "text", text: suffix } });
  e.sockets.at(-1)!.emit({
    method: "prompt.done",
    params: { sessionId: "s1", stopReason: "end_turn", output: full.slice(-800) },
  });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(
    e.get().chatItems.filter((it: Obj) => it.kind === "assistant" && it.historyId === 200).length,
    1,
    "完整定稿只能保留一条",
  );
  assert.equal(
    e.get().chatItems.filter((it: Obj) => it.kind === "assistant" && it.historyId == null).length,
    0,
    "迟到尾块不得在定稿旁残留成第二份回复",
  );
});
