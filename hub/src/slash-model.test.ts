import test from "node:test";
import assert from "node:assert/strict";
import { parseSlash, handleSessionModelSlash, handleRoomModelSlash, type ModelSlashDeps } from "./slash.js";
import type { ModelBackend, ModelInfo } from "./model.js";
import { RoomManager } from "./room.js";

const models: ModelInfo[] = [
  { uid: "swe-2-1-medium", label: "SWE 2.1", family: "swe", familyUid: "swe", slug: "swe-2-1-medium", aliases: [], costTier: "", backend: "devin" },
  { uid: "swe-2-high", label: "SWE 2", family: "swe", familyUid: "swe", slug: "swe-2-high", aliases: [], costTier: "", backend: "devin" },
];
const slash = (text: string) => {
  const s = parseSlash(text);
  assert.ok(s);
  return s;
};
function harness(opts?: { members?: { sessionId: string; name: string }[]; backends?: Record<string, ModelBackend> }) {
  const writes: [string, string][] = [];
  const rooms = new RoomManager();
  rooms.setMemberChannelResolver(() => ({ agent: "devin", origin: "local" }));
  const room = rooms.create("m", opts?.members ?? [
    { sessionId: "s1", name: "devin" },
    { sessionId: "s2", name: "claude" },
  ], "mention");
  const backends = opts?.backends ?? { s1: "devin", s2: "claude" };
  const deps: ModelSlashDeps = {
    memberBackendType: (sid) => backends[sid] ?? "devin",
    memberDisplayName: (m) => rooms.displayNameFor(m),
    configOptions: () => [
      { id: "model", currentValue: "swe-2-1-medium" },
      { id: "thought_level", currentValue: "medium", options: [{ value: "medium" }, { value: "high" }] },
      { id: "speed", currentValue: "standard", options: [{ value: "standard" }, { value: "ultrafast" }] },
    ],
    current: () => ({ uid: "swe-2-1-medium" }),
    setForSession: async (name, sid) => {
      if (!/swe-2/.test(name)) throw new Error(`unknown model: ${name}`);
      writes.push([sid, name]);
      return { ...(models[0] as ModelInfo), uid: name };
    },
  };
  return { room, deps, writes };
}

test("session /model 缺省回显当前模型和 configOptions", async () => {
  const h = harness();
  const r = await handleSessionModelSlash("s1", slash("/model"), h.deps) as any;
  assert.equal(r.action, "show");
  assert.equal(r.current, "swe-2-1-medium");
  assert.deepEqual(r.configOptions.map((o: any) => o.id), ["model", "thought_level", "speed"]);
  assert.deepEqual(h.writes, []);
});

test("session /model 支持组合别名与 speed 后缀", async () => {
  const h = harness();
  const r = await handleSessionModelSlash("s1", slash("/model swe-2-1-high-lightning"), h.deps) as any;
  assert.equal(r.action, "set");
  assert.deepEqual(h.writes, [["s1", "swe-2-1-high-lightning"]]);
  assert.equal(r.model, "swe-2-1-high-lightning");
});

test("room /model @成员 定向只切换被点名成员", async () => {
  const h = harness();
  const r = await handleRoomModelSlash(h.room, slash("/model swe-2-1-high @devin"), h.deps) as any;
  assert.deepEqual(r.applied, ["s1"]);
  assert.deepEqual(h.writes, [["s1", "swe-2-1-high"]]);
});

test("room /model mention 在模型名前同样定向生效", async () => {
  const h = harness();
  const r = await handleRoomModelSlash(h.room, slash("/model @devin swe-2-1-high"), h.deps) as any;
  assert.deepEqual(r.applied, ["s1"]);
  assert.deepEqual(h.writes, [["s1", "swe-2-1-high"]]);
});

test("room /model @后端类型 命中该后端全部成员（含改名成员）", async () => {
  const h = harness({
    members: [
      { sessionId: "s1", name: "devin" },
      { sessionId: "s2", name: "seek-a" },
      { sessionId: "s3", name: "seek-b" },
    ],
    backends: { s1: "devin", s2: "deepseek", s3: "deepseek" },
  });
  const r = await handleRoomModelSlash(h.room, slash("/model swe-2-high @deepseek"), h.deps) as any;
  assert.deepEqual(r.applied.sort(), ["s2", "s3"]);
  assert.deepEqual(h.writes.sort(), [["s2", "swe-2-high"], ["s3", "swe-2-high"]]);
});

test("session /model 中 mention 不进入模型名", async () => {
  const h = harness();
  const r = await handleSessionModelSlash("s1", slash("/model @devin swe-2-1-high"), h.deps) as any;
  assert.equal(r.action, "set");
  assert.deepEqual(h.writes, [["s1", "swe-2-1-high"]]);
});

test("room /model 无 mention 切换全体成员", async () => {
  const h = harness();
  const r = await handleRoomModelSlash(h.room, slash("/model swe-2-high"), h.deps) as any;
  assert.deepEqual(r.applied.sort(), ["s1", "s2"]);
  assert.deepEqual(h.writes.sort(), [["s1", "swe-2-high"], ["s2", "swe-2-high"]]);
});

test("room /model 缺省回显各成员当前模型与 configOptions", async () => {
  const h = harness();
  const r = await handleRoomModelSlash(h.room, slash("/model"), h.deps) as any;
  assert.equal(r.action, "show");
  assert.deepEqual(r.members.map((m: any) => [m.sessionId, m.current]), [["s1", "swe-2-1-medium"], ["s2", "swe-2-1-medium"]]);
  assert.deepEqual(h.writes, []);
});

test("room /model 支持 @展示名 定向", async () => {
  const h = harness();
  const display = "devin·devin·local";
  const r = await handleRoomModelSlash(h.room, slash(`/model swe-2-high @${display}`), h.deps) as any;
  assert.deepEqual(r.applied, ["s1"]);
  assert.deepEqual(h.writes, [["s1", "swe-2-high"]]);
});

test("非法模型、非法参数和未知 mention 给 usage 且不部分应用", async () => {
  const h = harness();
  await assert.rejects(handleSessionModelSlash("s1", slash("/model nope"), h.deps), /usage: \/model/);
  await assert.rejects(handleSessionModelSlash("s1", slash("/model swe-2-high extra"), h.deps), /usage: \/model/);
  await assert.rejects(handleRoomModelSlash(h.room, slash("/model swe-2-high @ghost"), h.deps), /usage: \/model/);
  assert.deepEqual(h.writes, []);
});
