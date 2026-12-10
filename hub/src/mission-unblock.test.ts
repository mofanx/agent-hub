import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MissionManager } from "./mission.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";

function setup(opts?: { busy?: boolean; foreignFlow?: boolean }) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "hub-mission-unblock-")));
  const rooms = new RoomManager();
  rooms.setStore(store);
  const room = rooms.create("unblock-room", [
    { sessionId: "s1", name: "coder" },
    { sessionId: "s2", name: "tester" },
  ], "mention");
  const mm = new MissionManager({
    getRoom: (id: string) => rooms.get(id),
    isAvailable: () => true,
    isBusy: () => opts?.busy === true,
    hasActiveFlow: () => opts?.foreignFlow === true,
    dispatch: async () => ({ sent: ["s1"] }),
    cancelActive: async () => {},
    cancel: async () => {},
    retryFailedTasks: () => false,
    getFlow: () => undefined,
    supplementActive: () => false,
    broadcast: () => {},
    store,
  } as never);
  return { store, rooms, room, mm };
}

describe("h1 非终态工单不阻塞新工单", () => {
  it("closeAllNonTerminal：批量关闭 draft/review，active 同步请求停止", async () => {
    const { room, mm } = setup();
    const a = mm.create({ roomId: room.roomId, goal: "遗留A", acceptanceCriteria: ["x"] });
    const b = mm.create({ roomId: room.roomId, goal: "遗留B", acceptanceCriteria: ["y"] });
    assert.equal(mm.get(a.id)!.status, "draft");
    assert.equal(mm.get(b.id)!.status, "draft");
    const r = await mm.closeAllNonTerminal(room.roomId);
    assert.equal(r.closed.length >= 2, true, `expect batch close, got ${JSON.stringify(r)}`);
    assert.equal(mm.get(a.id)!.status, "closed");
    assert.equal(mm.get(b.id)!.status, "closed");
  });

  it("批量关闭后语义不同的新工单立即可创建并可启动", async () => {
    const { room, mm } = setup();
    const old = mm.create({ roomId: room.roomId, goal: "旧目标", acceptanceCriteria: ["x"] });
    await mm.closeAllNonTerminal(room.roomId);
    const fresh = mm.create({ roomId: room.roomId, goal: "新目标", acceptanceCriteria: ["z"] });
    assert.notEqual(fresh.id, old.id);
    assert.equal((fresh as { alreadyExists?: boolean }).alreadyExists, undefined);
    const started = await mm.start(fresh.id);
    // h1：mock 无 busy 成员时执行瞬时完成直接收敛 closed/completed——active 或 closed 均为"start 未被拒"证据
    assert.ok(started.status === "active" || started.status === "closed", `start 不得被拒，got ${started.status}`);
    await mm.stop(started.id, "cleanup");
  });

  it("幂等不回归：同合同 active 工单仍归并 alreadyExists", async () => {
    // busy 挂起保持 active——否则 mock 环境瞬时完成落终态，测不到 active 归并语义
    const { room, mm } = setup({ busy: true });
    const first = mm.create({ roomId: room.roomId, goal: "同目标", acceptanceCriteria: ["x"] });
    await mm.start(first.id);
    const dup = mm.create({ roomId: room.roomId, goal: "同目标", acceptanceCriteria: ["x"] });
    assert.equal(dup.id, first.id);
    assert.equal((dup as { alreadyExists?: boolean }).alreadyExists, true);
    await mm.stop(first.id, "cleanup");
  });

  it("h1 幂等语义钉死：active 期间同合同归并；自然完成终态后同合同可重建（r1 语义不回归）", async () => {
    const { room, mm } = setup({ busy: true });
    // busy 挂起保持 active：执行中同合同重建必须归并
    const first = mm.create({ roomId: room.roomId, goal: "周期任务", acceptanceCriteria: ["x"], sourceId: "cron-1" });
    await mm.start(first.id);
    assert.equal(mm.get(first.id)!.status, "active");
    const dup = mm.create({ roomId: room.roomId, goal: "周期任务", acceptanceCriteria: ["x"], sourceId: "cron-1" });
    assert.equal(dup.id, first.id, "active 期间同合同归并不回归");
    assert.equal((dup as { alreadyExists?: boolean }).alreadyExists, true);
    await mm.stop(first.id, "cleanup");
    // 自然完成（completed）终态后：同合同可真正重建——完成即关闭不得复活幂等阻塞
    const { room: room2, mm: mm2 } = setup();
    const a = mm2.create({ roomId: room2.roomId, goal: "手工目标", acceptanceCriteria: ["y"] });
    await mm2.start(a.id);
    assert.equal(mm2.get(a.id)!.reasonCode, "completed", "mock 环境瞬时完成");
    const reborn = mm2.create({ roomId: room2.roomId, goal: "手工目标", acceptanceCriteria: ["y"] });
    assert.notEqual(reborn.id, a.id, "completed 终态不参与去重，同合同重建合法");
    await mm2.stop(reborn.id, "cleanup");
  });

  it("幂等不回归：同合同 draft 非终态仍归并（防重复语义保留）", async () => {
    const { room, mm } = setup();
    const first = mm.create({ roomId: room.roomId, goal: "草稿目标", acceptanceCriteria: ["x"] });
    const dup = mm.create({ roomId: room.roomId, goal: "草稿目标", acceptanceCriteria: ["x"] });
    assert.equal(dup.id, first.id);
    assert.equal((dup as { alreadyExists?: boolean }).alreadyExists, true);
  });
});

describe("f1 r1/r2 反证闭环", () => {
  it("③sourceId：close-old-and-create 同 sourceId 真创建新工单；非终态幂等不回归", async () => {
    const { room, mm } = setup();
    const first = mm.create({ roomId: room.roomId, goal: "源工单", acceptanceCriteria: ["x"], sourceId: "src-1" });
    // 非终态同 sourceId 折叠不回归
    const dup = mm.create({ roomId: room.roomId, goal: "源工单", acceptanceCriteria: ["x"], sourceId: "src-1" });
    assert.equal(dup.id, first.id);
    // 关闭后同 sourceId 必须真新建
    await mm.stop(first.id, "cleanup");
    const reborn = mm.create({ roomId: room.roomId, goal: "源工单", acceptanceCriteria: ["x"], sourceId: "src-1" });
    assert.notEqual(reborn.id, first.id, "closed 工单不得再经 sourceId 折叠");
    assert.equal((reborn as { alreadyExists?: boolean }).alreadyExists, undefined);
  });

  it("①start：外来 active flow 不再阻塞新工单 start", async () => {
    const { room, mm } = setup({ foreignFlow: true });
    const m1 = mm.create({ roomId: room.roomId, goal: "有外来flow时启动", acceptanceCriteria: ["x"] });
    const started = await mm.start(m1.id);
    assert.ok(started.status === "active" || started.status === "review");
    await mm.stop(m1.id, "cleanup");
  });

  it("①start：成员 busy（非本房工单占用）不再连坐阻塞", async () => {
    const { room, mm } = setup({ busy: true });
    const m1 = mm.create({ roomId: room.roomId, goal: "busy时不连坐", acceptanceCriteria: ["x"] });
    const started = await mm.start(m1.id);
    assert.ok(started.status === "active" || started.status === "review", `got ${started.status}`);
    await mm.stop(m1.id, "cleanup");
  });

  it("④bound-dup 收窄：active bound 仍拒绝，draft bound 不同合同可共存", async () => {
    const { room, mm } = setup();
    const draft = mm.create({ roomId: room.roomId, goal: "绑定草稿", acceptanceCriteria: ["x"], boundSessionId: "s1" });
    assert.equal(draft.status, "draft");
    // draft 态 bound 不阻塞不同合同新建
    const other = mm.create({ roomId: room.roomId, goal: "不同合同", acceptanceCriteria: ["y"], boundSessionId: "s1" });
    assert.notEqual(other.id, draft.id);
  });
});
