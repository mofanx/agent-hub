import { test } from "node:test";
import assert from "node:assert/strict";
import { MissionManager, type MissionDeps } from "./mission.js";

function fixture(meta = new Map<string, string>()) {
  const room = { roomId: "r1", name: "test", mode: "mention", members: [{ sessionId: "s1", name: "worker" }] };
  const deps = {
    store: { getMeta: (key: string) => meta.get(key), setMeta: (key: string, value: string) => { meta.set(key, value); } },
    getRoom: () => room,
    getFlow: () => undefined,
    hasActiveFlow: () => false,
    isBusy: () => false,
    isAvailable: () => true,
    dispatch: async () => ({ sent: [], skipped: [], mentioned: [] }),
    cancelActive: async () => {},
    cancel: async () => {},
    retryFailedTasks: () => false,
    supplementActive: () => false,
    broadcast: () => {},
  } as unknown as MissionDeps;
  const manager = new MissionManager(deps);
  const create = (sourceId: unknown = "session:s1:42:0") =>
    manager.create({ roomId: "r1", goal: "g", acceptanceCriteria: ["a"], ...{ sourceId } });
  return { manager, create, meta };
}

test("mission source: 同一来源跨客户端和停止后重放返回原工单", async () => {
  const f = fixture();
  const first = f.create();
  assert.equal(f.create().id, first.id);
  await f.manager.stop(first.id);
  // f1 语义变更：closed 工单不再经 sourceId 折叠——close-and-recreate 真新建（r2 反证闭环）
  const reborn = f.create();
  assert.notEqual(reborn.id, first.id);
  assert.equal(reborn.status, "draft");
});

test("mission source: 重启后来源去重仍有效，不重新启动终态工单", async () => {
  const f = fixture();
  const first = f.create();
  await f.manager.stop(first.id);
  const restored = fixture(f.meta);
  // f1 语义变更：终态不再折叠，跨重启重建为新工单
  assert.notEqual(restored.create().id, first.id);
});

test("mission source: 删除工单后来源仍已消费，不能由旧卡重建", async () => {
  const f = fixture();
  const first = f.create();
  await f.manager.delete(first.id, true);
  const restored = fixture(f.meta);
  assert.throws(() => restored.create(), /source.*consumed/i);
});

test("mission contract: 相同合同的新来源归并到既有非终态工单", () => {
  const f = fixture();
  const first = f.create();
  const second = f.create("session:s1:43:0");
  assert.equal(second.id, first.id);
  assert.equal(second.alreadyExists, true);
  assert.equal(f.manager.list().length, 1);
  assert.equal(f.create("session:s1:43:0").id, first.id, "归并卡片的 sourceId 也应消费，不能留存待日后重建");
  const restored = fixture(f.meta);
  assert.equal(restored.create("session:s1:43:0").id, first.id, "归并 source 账本应持久化");
});

test("mission contract: goal/验收按大小写与空白归一，goal 同但验收不同不误并", () => {
  const f = fixture();
  const first = f.create();
  const normalized = f.manager.create({
    roomId: "r1", goal: " G ", acceptanceCriteria: [" A "], sourceId: "session:s1:44:0",
  });
  assert.equal(normalized.id, first.id, "goal/criteria 空白与大小写归一后应归并");
  const different = f.manager.create({
    roomId: "r1", goal: "g", acceptanceCriteria: ["different"], sourceId: "session:s1:45:0",
  });
  assert.notEqual(different.id, first.id);
  assert.equal(different.alreadyExists, undefined);
});

test("mission contract: 验收标准顺序不同不误并", () => {
  const f = fixture();
  const first = f.manager.create({ roomId: "r1", goal: "ordered", acceptanceCriteria: ["a", "b"] });
  const second = f.manager.create({ roomId: "r1", goal: "ordered", acceptanceCriteria: ["b", "a"] });
  assert.notEqual(second.id, first.id);
});

test("mission contract: 终态工单不参与归并，允许同合同重建", async () => {
  const f = fixture();
  const first = f.create();
  await f.manager.stop(first.id);
  const rebuilt = f.create("session:s1:46:0");
  assert.notEqual(rebuilt.id, first.id);
  assert.equal(rebuilt.alreadyExists, undefined);
});

for (const sourceId of ["", "x".repeat(513), 42, "bad\nsource"]) {
  test(`mission source: 拒绝非法来源 ${String(sourceId).slice(0, 18)}`, () => {
    assert.throws(() => fixture().create(sourceId), /sourceId/);
  });
}
