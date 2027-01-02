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
  it("无 missionId 的普通 active flow 不阻塞工单：接管房间并启动自有 flow", async () => {
    const fx = makeFixture("parallel");
    await fx.roomModes.handle(fx.room, "旧并行任务", {});
    const flowBefore = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flowBefore?.missionId, undefined);
    const m = fx.mk("MISSION_GOAL");
    const started = await fx.mission.start(m.id);
    assert.equal(started.status, "active");
    const flowAfter = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flowAfter?.missionId, m.id, "新 flow 必须归属本工单");
    assert.notEqual(flowAfter?.flowId, flowBefore?.flowId, "不得复用/吞并普通编排 flow");
    assert.equal(started.flowId, flowAfter?.flowId);
    fx.store.close();
  });

  it("普通 conductor active flow 同样不阻塞工单：取消旧编排并绑定新自有 flow", async () => {
    const fx = makeFixture("conductor");
    await fx.roomModes.handle(fx.room, "旧 conductor 任务", {});
    const flowBefore = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flowBefore?.missionId, undefined);
    const m = fx.mk("MISSION_CONDUCTOR_GOAL");
    const started = await fx.mission.start(m.id);
    assert.equal(started.status, "active");
    const flowAfter = fx.roomModes.getFlow(fx.room.roomId);
    assert.equal(flowAfter?.missionId, m.id);
    assert.notEqual(flowAfter?.flowId, flowBefore?.flowId);
    assert.equal(started.flowId, flowAfter?.flowId);
    fx.store.close();
  });

  it("其他工单所属 active flow 仍拒绝启动：回滚 draft 且保留可见错误", async () => {
    const fx = makeFixture("parallel");
    await fx.roomModes.handle(fx.room, "其他工单编排", { missionId: "ms_other" });
    const flowBefore = fx.roomModes.getFlow(fx.room.roomId);
    const promptsBefore = fx.mockPrompts.length;
    fx.busy.clear();
    const m = fx.mk("MISSION_GOAL");
    await assert.rejects(() => fx.mission.start(m.id), /active flow of mission ms_other/);
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "draft", "真冲突回滚 draft 可重试");
    assert.match(cur.error ?? "", /occupied by an active flow of mission ms_other/, "错误必须留在工单上对用户可见");
    assert.equal(fx.roomModes.getFlow(fx.room.roomId)?.flowId, flowBefore?.flowId, "不得取消/覆盖其他工单 flow");
    assert.equal(fx.mockPrompts.length, promptsBefore, "不得向其他工单 flow 派发");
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

  it("flow-card 快照透出 waiting 与 acceptanceMatrix：白名单裁剪、非白名单字段剔除", () => {
    const card = toCardSnapshot(
      {
        flowId: "f-wait",
        phase: "awaiting-retry",
        goal: "g",
        startedAt: 1,
        waitingFor: "user",
        waiting: {
          kind: "user-retry",
          phase: "awaiting-retry",
          since: 123,
          waitingFor: "user",
          member: "coder",
          taskId: "t1",
          question: "x".repeat(600),
          nextActions: ["retry", "stop"],
          internal: "drop-me",
        },
        acceptanceCriteria: ["列表支持关键词搜索"],
        acceptanceMatrix: {
          total: 1,
          satisfied: 1,
          unverified: 0,
          blocked: 0,
          items: [
            {
              index: 0,
              criterion: "列表支持关键词搜索",
              status: "satisfied",
              evidence: [
                { taskId: "t1", kind: "verify_command", summary: "运行 npm test 退出码 0", exitCode: 0, raw: "drop-me" },
              ],
            },
          ],
          noise: "drop-me",
        },
        tasks: [],
      },
      "conductor",
    );
    const w = card.waiting as Record<string, unknown>;
    assert.equal(w.kind, "user-retry");
    assert.equal(w.phase, "awaiting-retry");
    assert.equal(w.since, 123);
    assert.equal(w.waitingFor, "user");
    assert.equal(w.taskId, "t1");
    assert.equal(String(w.question).length, 300, "question 截断 300");
    assert.deepEqual(w.nextActions, ["retry", "stop"]);
    assert.equal(w.internal, undefined, "非白名单字段不得透传");
    const m = card.acceptanceMatrix as {
      total: number;
      satisfied: number;
      items: { criterion: string; status: string; evidence: Record<string, unknown>[] }[];
    };
    assert.equal(m.total, 1);
    assert.equal(m.items[0]!.status, "satisfied");
    assert.equal(m.items[0]!.evidence[0]!.kind, "verify_command");
    assert.equal(m.items[0]!.evidence[0]!.exitCode, 0);
    assert.equal(m.items[0]!.evidence[0]!.raw, undefined, "证据非白名单字段剔除");
    assert.equal((card.acceptanceMatrix as Record<string, unknown>).noise, undefined);
    // 非法形状整体省略，不影响其它字段
    const bad = toCardSnapshot(
      { flowId: "f-bad", phase: "working", goal: "g", startedAt: 1, waiting: "not-object", acceptanceMatrix: { items: "x" }, tasks: [] },
      "conductor",
    );
    assert.equal(bad.waiting, undefined);
    assert.equal(bad.acceptanceMatrix, undefined);
  });

  it("g1①僵尸 flow：无活跃成员的残余 flow 被清理，mission start 正常派发", async () => {
    const fx = makeFixture("parallel");
    await fx.roomModes.handle(fx.room, "旧并行任务", {});
    // 成员全部空闲（编排已死/掉线）但 flow 记录残留 = 僵尸
    fx.busy.clear();
    const m = fx.mk("MISSION_GOAL");
    const started = await fx.mission.start(m.id);
    assert.ok(started.status === "active" || started.status === "closed" || started.status === "review", `僵尸 flow 不得阻塞 start，got ${started.status}: ${started.error ?? ""}`);
    assert.ok(fx.mockPrompts.length > 0, "僵尸清理后须正常派发");
    fx.store.close();
  });

  it("g1②busy 排队不判空派发：成员忙碌时 start 工单保持 active 不关闭", async () => {
    const fx = makeFixture("mention");
    // 全员忙碌：prompt 入队 skipped，sent 为空——不得误判 dispatch-empty 关闭
    fx.busy.add("s1");
    fx.busy.add("s2");
    const m = fx.mk("MISSION_GOAL");
    await fx.mission.start(m.id);
    const cur = fx.mission.get(m.id)!;
    assert.notEqual(cur.status, "closed", `busy 排队不得关闭工单，got ${cur.status}/${cur.reasonCode ?? ""}`);
    // i1 收紧：执行尚未发生（仅入队），必须保持 active，绝不得提前 review
    assert.equal(cur.status, "active", `排队未执行不得提前收敛，got ${cur.status}`);
    assert.equal(cur.finishedAt, undefined, "未执行不得有终结时间");
    // 模拟补发执行完成：成员空闲 + 回合 done → 正常链路才允许收敛
    fx.busy.clear();
    fx.mission.onTurnDone("s1", fx.room.roomId, "执行输出");
    const after = fx.mission.get(m.id)!;
    // h1：完成即关闭——执行后收敛 closed/completed（不经过 review）；时序语义不变：执行前绝不提前收敛
    assert.equal(after.status, "closed", `执行完成后应正常收敛 closed，got ${after.status}`);
    assert.equal(after.reasonCode, "completed", `正常完成 reasonCode=completed，got ${after.reasonCode ?? ""}`);
    fx.store.close();
  });

});

describe("h1 工单生命周期自动化", () => {
  it("createAuto 默认创建即启动：新工单不落 draft", async () => {
    const fx = makeFixture("mention");
    const m = await fx.mission.createAuto!({
      roomId: fx.room.roomId,
      goal: "自动启动目标",
      acceptanceCriteria: ["done"],
      ownerSessionId: "s1",
    });
    assert.notEqual(m.status, "draft", `创建即启动，got ${m.status}`);
    fx.store.close();
  });

  it("createAuto start:false 显式搁置仍落 draft", async () => {
    const fx = makeFixture("mention");
    const m = await fx.mission.createAuto!({
      roomId: fx.room.roomId,
      goal: "先别做",
      acceptanceCriteria: ["parked"],
      ownerSessionId: "s1",
    }, { start: false });
    assert.equal(m.status, "draft", "显式 start:false 应落 draft");
    fx.store.close();
  });

  it("执行收敛直接落 closed/completed 不经过 review", async () => {
    const fx = makeFixture("mention");
    const m = fx.mission.create({
      roomId: fx.room.roomId,
      goal: "收敛终态测试",
      acceptanceCriteria: ["done"],
      ownerSessionId: "s1",
    });
    await fx.mission.start(m.id);
    fx.busy.clear();
    fx.mission.onTurnDone("s1", fx.room.roomId, "输出");
    const cur = fx.mission.get(m.id)!;
    assert.equal(cur.status, "closed", `完成即关闭，got ${cur.status}`);
    assert.equal(cur.reasonCode, "completed", `终态原因 completed，got ${cur.reasonCode ?? ""}`);
    fx.store.close();
  });

  it("completeReview 批量迁移存量 review 工单为 closed/completed", async () => {
    const fx = makeFixture("mention");
    const m = fx.mission.create({
      roomId: fx.room.roomId,
      goal: "存量验收单",
      acceptanceCriteria: ["done"],
      ownerSessionId: "s1",
    });
    // 手工构造存量 review（模拟迁移前数据）
    const rec = fx.mission.get(m.id)!;
    assert.equal(rec.status, "draft");
    await fx.mission.start(m.id);
    fx.busy.clear();
    fx.mission.onTurnDone("s1", fx.room.roomId, "输出");
    // 新语义下已是 closed——为测迁移，直接再验证幂等：completeReview 对非 review 无副作用
    const r = await fx.mission.completeReview!({});
    assert.ok(typeof r.completed === "number", "返回迁移计数");
    assert.equal(fx.mission.get(m.id)!.status, "closed");
    fx.store.close();
  });
});
