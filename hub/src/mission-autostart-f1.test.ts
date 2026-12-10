import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MissionManager } from "./mission.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";

function setup(opts?: { available?: boolean; busy?: boolean }) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "hub-f1-autostart-")));
  const rooms = new RoomManager();
  rooms.setStore(store);
  const room = rooms.create("f1-room", [
    { sessionId: "s1", name: "coder" },
    { sessionId: "s2", name: "tester" },
  ], "mention");
  const dispatched: string[] = [];
  const mm = new MissionManager({
    getRoom: (id: string) => rooms.get(id),
    isAvailable: () => opts?.available !== false,
    isBusy: () => opts?.busy === true,
    hasActiveFlow: () => false,
    dispatch: async () => { dispatched.push("go"); return { sent: ["s1"] }; },
    cancelActive: async () => {},
    cancel: async () => {},
    retryFailedTasks: () => false,
    getFlow: () => undefined,
    supplementActive: () => false,
    broadcast: () => {},
    store,
  } as never);
  return { store, rooms, room, mm, dispatched };
}

describe("f1 显式搁置神圣不可自动唤醒", () => {
  it("createAuto 幂等命中 sourceId parked draft：归并返回且不自动启动", async () => {
    const { room, mm, dispatched } = setup();
    const first = await mm.createAuto(
      { roomId: room.roomId, goal: "搁置任务", acceptanceCriteria: ["x"], sourceId: "src-p1" },
      { start: false },
    );
    assert.equal(first.status, "draft");
    const replay = await mm.createAuto({ roomId: room.roomId, goal: "搁置任务", acceptanceCriteria: ["x"], sourceId: "src-p1" });
    assert.equal((replay as { alreadyExists?: boolean }).alreadyExists, true, "幂等归并");
    assert.equal(replay.id, first.id);
    assert.equal(mm.get(first.id)!.status, "draft", "显式搁置不得被幂等重放唤醒");
    assert.equal(dispatched.length, 0, "不得发生任何派发");
  });

  it("createAuto 幂等命中合同重复 parked draft（无 sourceId）：不自动启动", async () => {
    const { room, mm, dispatched } = setup();
    const first = await mm.createAuto(
      { roomId: room.roomId, goal: "合同重复", acceptanceCriteria: ["x"] },
      { start: false },
    );
    assert.equal(first.status, "draft");
    const replay = await mm.createAuto({ roomId: room.roomId, goal: "合同重复", acceptanceCriteria: ["x"] });
    assert.equal((replay as { alreadyExists?: boolean }).alreadyExists, true);
    assert.equal(mm.get(first.id)!.status, "draft");
    assert.equal(dispatched.length, 0);
  });

  it("createAuto 新建仍默认自动启动（h1 不回归）", async () => {
    const { room, mm, dispatched } = setup({ busy: true });
    const m = await mm.createAuto({ roomId: room.roomId, goal: "正常自动", acceptanceCriteria: ["x"] });
    assert.equal(m.status, "active");
    assert.equal(dispatched.length, 1);
    await mm.stop(m.id, "cleanup");
  });
});

describe("f1 auto-start 失败可见性", () => {
  it("成员不可用时 createAuto 保留 draft 且 error 可读", async () => {
    const { room, mm } = setup({ available: false });
    const m = await mm.createAuto({ roomId: room.roomId, goal: "失败可见", acceptanceCriteria: ["x"] });
    assert.equal(m.status, "draft", "工单不摧毁回滚 draft");
    const cur = mm.get(m.id)!;
    assert.equal(cur.status, "draft");
    assert.equal(typeof cur.error, "string", "error 必须可见");
    assert.match(cur.error ?? "", /not connected|auto-start/i);
  });

  it("start 前置失败（成员不可用）直接调用也写入 error", async () => {
    const { room, mm } = setup({ available: false });
    const m = mm.create({ roomId: room.roomId, goal: "手动启动失败", acceptanceCriteria: ["x"] });
    await assert.rejects(() => mm.start(m.id), /not connected/);
    const cur = mm.get(m.id)!;
    assert.equal(cur.status, "draft");
    assert.equal(typeof cur.error, "string", "前置校验失败 error 也必须可见");
  });

  it("error 在下一次成功 start 时清除", async () => {
    const { room, mm } = setup({ available: false });
    const m = mm.create({ roomId: room.roomId, goal: "错误清除", acceptanceCriteria: ["x"] });
    await assert.rejects(() => mm.start(m.id));
    assert.equal(typeof mm.get(m.id)!.error, "string");
    (mm as never as { deps: { isAvailable: () => boolean } }).deps.isAvailable = () => true;
    // busy 挂起保持 active 以便检查 error 清除（dispatch 成功即清）
    const started = await mm.start(m.id);
    assert.ok(started.status === "active" || started.status === "closed");
    assert.equal(mm.get(m.id)!.error, undefined);
    if (started.status === "active") await mm.stop(m.id, "cleanup");
  });
});

describe("b1 工单级重试不死锁", () => {
  it("awaiting-retry 无 failed 任务（maxRounds 交还）：mission.retry 走恢复路径而非抛错", async () => {
    const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "hub-b1-retry-")));
    const rooms = new RoomManager();
    rooms.setStore(store);
    const room = rooms.create("b1-room", [{ sessionId: "s1", name: "coder" }], "conductor", { conductorId: "s1" } as never);
    const retryCalls: { roomId: string; taskIds: string[] | undefined }[] = [];
    const fakeFlow = {
      flowId: "fl_b1", phase: "awaiting-retry",
      tasks: [
        { id: "t1", status: "done", sessionId: "s1" },
        { id: "t2", status: "pending", sessionId: "s1" },
      ],
    };
    const mm = new MissionManager({
      getRoom: (id: string) => rooms.get(id),
      isAvailable: () => true,
      isBusy: () => true,
      hasActiveFlow: () => true,
      dispatch: async () => ({ sent: ["s1"] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: (roomId: string, taskIds?: string[]) => {
        retryCalls.push({ roomId, taskIds });
        return true;
      },
      getFlow: () => fakeFlow,
      supplementActive: () => false,
      broadcast: () => {},
      store,
    } as never);
    const m = mm.create({ roomId: room.roomId, goal: "g", acceptanceCriteria: ["x"], ownerSessionId: "s1" });
    // 手工对齐 active+flowId 绑定态（正常路径由 start 派发后写入）
    const rec = (mm as never as { missions: Map<string, Record<string, unknown>> }).missions.get(m.id)!;
    rec.status = "active";
    rec.flowId = "fl_b1";
    rec.reasonCode = "awaiting-retry";
    // 此前：failedIds 为空直接抛 "no failed tasks to retry"——重试按钮对该场景是死按钮
    const out = mm.retry(m.id);
    assert.equal(retryCalls.length, 1, "必须委派恢复路径");
    assert.equal(retryCalls[0]!.taskIds, undefined, "无 failed 时不传 taskIds 走 continueFlow 恢复");
    assert.equal(out.reasonCode, undefined, "恢复后 awaiting-retry reasonCode 清除");
  });
});
