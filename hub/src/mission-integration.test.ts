import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RoomModeManager, type AgentOps } from "./room-modes.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";
import { MissionManager } from "./mission.js";
import { createPromptDoneParams, promptDoneInternalOutput } from "./agent.js";
import { toCardSnapshot } from "./flow-card.js";

function makeFixture(mode: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mission-it-"));
  const store = new Store(dir);
  const rooms = new RoomManager();
  const room = rooms.create(
    "team",
    [
      { sessionId: "s1", name: "lead" },
      { sessionId: "s2", name: "coder" },
    ],
    mode as never,
    { conductorId: "s1" } as never,
  );
  const busy = new Set<string>();
  const mockPrompts: { sid: string; content: unknown }[] = [];
  const agent: AgentOps = {
    prompt: async (sid, content) => {
      busy.add(sid);
      mockPrompts.push({ sid, content });
    },
    isBusy: (sid) => busy.has(sid),
    cancel: async (sid) => {
      busy.delete(sid);
    },
  };
  const roomModes = new RoomModeManager(agent, rooms, () => {});
  roomModes.setStore(store);
  const mission = new MissionManager({
    store,
    getRoom: (id) => rooms.get(id),
    getFlow: (id) => roomModes.getFlow(id),
    hasActiveFlow: (id) => roomModes.hasActiveFlow(id),
    isBusy: (sid) => agent.isBusy(sid),
    isAvailable: () => true,
    roomIdForTurn: (sid) => roomModes.roomIdForTurn(sid),
    dispatch: async (r, text, options) => roomModes.handle(r, text, { ...options, bypassFilter: true }),
    cancelActive: (roomId, reason) => roomModes.cancelActive(roomId, reason),
    cancel: (sid) => agent.cancel(sid),
    retryFailedTasks: (roomId, taskIds) => roomModes.retryFailedTasks(roomId, taskIds),
    supplementActive: (r, text, missionId) => roomModes.supplementActive(r, text, missionId),
    broadcast: () => {},
  });
  mission.beginRestore();
  mission.reconcile();
  roomModes.onFlowCard = (roomId, flow) => {
    mission.syncFlow(roomId, flow);
  };
  async function done(sid: string, output: string) {
    const roomId = roomModes.roomIdForTurn(sid);
    busy.delete(sid);
    const internal = promptDoneInternalOutput(createPromptDoneParams(sid, "end_turn", output));
    await roomModes.onPromptDone(sid, internal);
    mission.onTurnDone(sid, roomId, internal);
  }
  function err(sid: string, message: string) {
    const roomId = roomModes.roomIdForTurn(sid);
    const ctx = mission.captureTurnContext(sid, roomId);
    busy.delete(sid);
    roomModes.onPromptError(sid, message);
    mission.onTurnError(sid, roomId, message, ctx);
  }
  const mk = (goal: string) =>
    mission.create({ roomId: room.roomId, goal, acceptanceCriteria: ["c1"], ownerSessionId: "s1" });
  return { dir, store, rooms, room, agent, busy, mockPrompts, roomModes, mission, done, err, mk };
}

describe("mission-integration", () => {
  it("无标记旧 active flow：start 拒绝，draft 保持，旧 flow 与 prompt 不变", async () => {
    const fx = makeFixture("parallel");
    await fx.roomModes.handle(fx.room, "旧并行任务", {});
    const flowBefore = fx.roomModes.getFlow(fx.room.roomId);
    const promptsBefore = fx.mockPrompts.length;
    const m = fx.mk("MISSION_GOAL");
    await assert.rejects(() => fx.mission.start(m.id), /active flow/);
    assert.equal(fx.mission.get(m.id)!.status, "draft");
    assert.equal(fx.roomModes.getFlow(fx.room.roomId)?.flowId, flowBefore?.flowId);
    assert.equal(fx.mockPrompts.length, promptsBefore);
    fx.store.close();
  });

  it("无 flow 的 mission 正常启动并绑定自有 flow", async () => {
    const fx = makeFixture("parallel");
    const m = fx.mk("PAR_GOAL");
    const started = await fx.mission.start(m.id);
    assert.equal(started.status, "active");
    assert.equal(typeof started.flowId, "string");
    fx.store.close();
  });

  it("pipeline 首成员 error：真实原因进 Mission error", async () => {
    const fx = makeFixture("pipeline");
    const m = fx.mk("PIPE_GOAL");
    await fx.mission.start(m.id);
    fx.err("s1", "MOCK_AUTH_EXPIRED");
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.error, "MOCK_AUTH_EXPIRED");
    fx.store.close();
  });

  it("parallel 首轮全成功 + 同成员 summary error：Mission failed 且 flow.failureMessage 保留", async () => {
    const fx = makeFixture("parallel");
    const m = fx.mk("PAR_GOAL");
    await fx.mission.start(m.id);
    await fx.done("s1", "s1首轮");
    await fx.done("s2", "s2首轮");
    assert.equal(fx.roomModes.getFlow(fx.room.roomId)?.phase, "summarizing");
    fx.err("s1", "MOCK_SUMMARY_TIMEOUT");
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.error, "MOCK_SUMMARY_TIMEOUT");
    const flow = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flow?.phase, "done");
    assert.equal(flow?.failureMessage, "MOCK_SUMMARY_TIMEOUT");
    const tasks = (flow?.tasks ?? []) as { status: string }[];
    assert.deepEqual(tasks.map((t) => t.status), ["done", "done"]);
    fx.store.close();
  });

  it("summary error 缺省 message：failureMessage 仍非空，Mission failed", async () => {
    const fx = makeFixture("parallel");
    const m = fx.mk("PAR_GOAL");
    await fx.mission.start(m.id);
    await fx.done("s1", "s1首轮");
    await fx.done("s2", "s2首轮");
    const roomId = fx.roomModes.roomIdForTurn("s1");
    const ctx = fx.mission.captureTurnContext("s1", roomId);
    fx.busy.delete("s1");
    fx.roomModes.onPromptError("s1");
    fx.mission.onTurnError("s1", roomId, "", ctx);
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "closed");
    const flow = fx.roomModes.getFlow(fx.room.roomId);
    assert.ok(typeof flow?.failureMessage === "string" && flow.failureMessage.length > 0);
    fx.store.close();
  });

  it("conductor 主持人 error：保留待重试快照，Mission 等待用户且保留真实原因", async () => {
    const fx = makeFixture("conductor");
    const m = fx.mk("COND_GOAL");
    await fx.mission.start(m.id);
    fx.err("s1", "MOCK_CONDUCTOR_DOWN");
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "active");
    assert.equal(cur.reasonCode, "awaiting-retry");
    assert.equal(cur.error, "MOCK_CONDUCTOR_DOWN");
    const flow = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flow?.phase, "awaiting-retry");
    assert.equal(flow?.failureMessage, "MOCK_CONDUCTOR_DOWN");
    fx.store.close();
  });

  it("终态 mission 不再消费迟到 error；状态不被复活", async () => {
    const fx = makeFixture("pipeline");
    const m = fx.mk("PIPE_GOAL");
    await fx.mission.start(m.id);
    const roomId = fx.roomModes.roomIdForTurn("s1");
    const ctx = fx.mission.captureTurnContext("s1", roomId);
    assert.ok(ctx);
    fx.busy.delete("s1");
    fx.roomModes.onPromptError("s1", "MOCK_AUTH_EXPIRED");
    fx.mission.onTurnError("s1", roomId, "MOCK_AUTH_EXPIRED", ctx);
    const first = fx.mission.get(m.id)!;
    assert.equal(first.status, "closed");
    // 终态后带旧 context 的迟到 error：activeFor 选不到终态单，错误归因到当前活跃单而非复活旧单
    const m2 = fx.mk("GOAL2");
    await fx.mission.start(m2.id);
    fx.mission.onTurnError("s1", undefined, "LATE_OLD_ERROR", ctx);
    const after = fx.mission.get(m.id)!;
    assert.equal(after.status, "closed", "终态不复活");
    assert.equal(after.error, "MOCK_AUTH_EXPIRED", "终态 error 不被覆写");
    assert.equal(fx.mission.get(m2.id)!.status, "active");
    fx.store.close();
  });

  it("error 字段经 Manager 重建后保留", async () => {
    const fx = makeFixture("pipeline");
    const m = fx.mk("PIPE_GOAL");
    await fx.mission.start(m.id);
    fx.err("s1", "MOCK_AUTH_EXPIRED");
    const rebuilt = new MissionManager({
      store: fx.store,
      getRoom: (id) => fx.rooms.get(id),
      getFlow: (id) => fx.roomModes.getFlow(id),
      hasActiveFlow: (id) => fx.roomModes.hasActiveFlow(id),
      isBusy: (sid) => fx.agent.isBusy(sid),
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    const cur = rebuilt.get(m.id)!;
    assert.equal(cur.error, "MOCK_AUTH_EXPIRED");
    assert.equal(cur.status, "closed");
    fx.store.close();
  });

  it("空/全空白 error message 归一为非空默认原因，Mission failed", async () => {
    for (const raw of ["", "   "]) {
      const fx = makeFixture("parallel");
      const m = fx.mk("PAR_GOAL");
      await fx.mission.start(m.id);
      await fx.done("s1", "s1首轮");
      await fx.done("s2", "s2首轮");
      assert.equal(fx.roomModes.getFlow(fx.room.roomId)?.phase, "summarizing");
      const roomId = fx.roomModes.roomIdForTurn("s1");
      const ctx = fx.mission.captureTurnContext("s1", roomId);
      fx.busy.delete("s1");
      const message = raw.trim() || "turn error";
      fx.roomModes.onPromptError("s1", message);
      fx.mission.onTurnError("s1", roomId, message, ctx);
      const cur = fx.mission.get(m.id)!;
      assert.equal(cur.status, "closed");
      assert.ok(typeof cur.error === "string" && cur.error.length > 0);
      assert.equal(fx.roomModes.getFlow(fx.room.roomId)?.failureMessage, "turn error");
      fx.store.close();
    }
  });

  it("flow-card 快照保留 missionId 与 failureMessage", () => {
    const card = toCardSnapshot(
      {
        flowId: "f1",
        phase: "done",
        goal: "g",
        missionId: "ms_x",
        failureMessage: "MOCK_ERR",
        startedAt: 1,
        tasks: [{ id: "t1", sessionId: "s1", name: "n", status: "failed", task: "t", failureMessage: "MOCK_ERR" }],
      },
      "parallel",
    );
    assert.equal(card.missionId, "ms_x");
    assert.equal(card.failureMessage, "MOCK_ERR");
  });

  it("flow-card 快照保留 budget 白名单字段并剔除非法值", () => {
    const card = toCardSnapshot(
      {
        flowId: "f1",
        phase: "working",
        goal: "g",
        startedAt: 1,
        budget: {
          id: "b1",
          usedCalls: 5,
          maxCalls: 24,
          maxConcurrent: 2,
          deadlineAt: 123456,
          stopped: true,
          reason: "call-limit",
          internal: "drop-me",
        },
        tasks: [],
      },
      "conductor",
    );
    const b = card.budget as Record<string, unknown> | undefined;
    assert.ok(b, "budget 应进入快照");
    assert.equal(b.id, "b1");
    assert.equal(b.usedCalls, 5);
    assert.equal(b.maxCalls, 24);
    assert.equal(b.maxConcurrent, 2);
    assert.equal(b.deadlineAt, 123456);
    assert.equal(b.stopped, true);
    assert.equal(b.reason, "call-limit");
    assert.equal(b.internal, undefined, "非白名单字段不得透传");
    const bad = toCardSnapshot(
      { flowId: "f2", phase: "working", goal: "g", startedAt: 1, budget: { usedCalls: "x", stopped: 1 }, tasks: [] },
      "conductor",
    );
    assert.equal(bad.budget, undefined, "类型非法的 budget 应整体省略");
  });
});
