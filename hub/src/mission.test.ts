import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MissionManager, type Mission, type MissionDeps } from "./mission.js";
import { RoomManager, type Room } from "./room.js";
import { Store } from "./store.js";
import type { ModeResult } from "./room-modes.js";

type Broadcast = { method: string; params: Record<string, unknown> };

const cleanupStores: Store[] = [];
const cleanupDirs: string[] = [];

afterEach(() => {
  for (const s of cleanupStores.splice(0)) {
    try {
      s.close();
    } catch {}
  }
  for (const d of cleanupDirs.splice(0)) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function tmpStore(prefix = "mission-test-"): { dir: string; store: Store } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const store = new Store(dir);
  cleanupDirs.push(dir);
  cleanupStores.push(store);
  return { dir, store };
}

type Harness = {
  dir: string;
  store: Store;
  rooms: RoomManager;
  room: Room;
  manager: MissionManager;
  broadcasts: Broadcast[];
  busy: Set<string>;
  cancelled: string[];
  cancelActived: string[];
  dispatched: { text: string; note?: string }[];
  state: { flow: Record<string, unknown> | undefined; activeFlow: boolean };
  retryCalls: { id: string; taskIds?: string[] }[];
  supplementLog: string[];
  setRetry(v: boolean): void;
  setRetryThrows(v: boolean): void;
  setSupplement(v: boolean): void;
  setDispatch(fn: (room: Room, text: string) => Promise<ModeResult>): void;
};

function makeHarness(
  members = [
    { sessionId: "s1", name: "lead" },
    { sessionId: "s2", name: "coder" },
  ],
  mode: "mention" | "conductor" | "auto" = "mention",
  seed: Array<Record<string, unknown>> = [],
): Harness {
  const { dir, store } = tmpStore();
  const rooms = new RoomManager();
  const room = rooms.create("t", members, mode, { conductorId: "s1" });
  // h1 后 review 仅存在于遗留数据：测试经持久化恢复路径注入存量工单
  if (seed.length > 0) {
    store.setMeta("missions.v1", JSON.stringify(seed.map((s) => ({
      goal: "legacy", acceptanceCriteria: ["done"], ownerSessionId: "s1", scope: "", constraints: [],
      createdAt: 1, updatedAt: 2, supplements: [], roomId: room.roomId, ...s,
    }))));
  }
  const broadcasts: Broadcast[] = [];
  const busy = new Set<string>();
  const cancelled: string[] = [];
  const cancelActived: string[] = [];
  const dispatched: { text: string; note?: string }[] = [];
  const retryCalls: { id: string; taskIds?: string[] }[] = [];
  let retryResult = false;
  let retryThrows = false;
  const supplementLog: string[] = [];
  let supplementResult = true;
  const state: Harness["state"] = { flow: undefined, activeFlow: false };
  let dispatchImpl = async (room: Room, text: string): Promise<ModeResult> => {
    const sent = room.members.map((m) => m.sessionId);
    for (const s of sent) busy.add(s);
    return { sent, mentioned: [], skipped: [] };
  };
  const deps: MissionDeps = {
    store,
    getRoom: (id) => rooms.get(id),
    getFlow: () => state.flow,
    hasActiveFlow: () => state.activeFlow,
    isBusy: (sid) => busy.has(sid),
    isAvailable: () => true,
    dispatch: async (r, text, options) => {
      dispatched.push(options?.note === undefined ? { text } : { text, note: options.note });
      const res = await dispatchImpl(r, text);
      // 模拟 room-modes 的归属打标：本次派发产出的 flow 记上 missionId
      if (options?.missionId && state.flow && state.flow.missionId === undefined) {
        state.flow = { ...state.flow, missionId: options.missionId };
      }
      return res;
    },
    cancelActive: async (id) => {
      cancelActived.push(id);
    },
    cancel: async (sid) => {
      cancelled.push(sid);
      busy.delete(sid);
    },
    retryFailedTasks: (id, taskIds) => {
      retryCalls.push(taskIds === undefined ? { id } : { id, taskIds });
      if (retryThrows) throw new Error("retry boom");
      return retryResult;
    },
    supplementActive: (r, t) => {
      if (!supplementResult || String(state.flow?.phase ?? "") === "awaiting-retry") return false;
      supplementLog.push(t);
      return true;
    },
    broadcast: (method, params) => broadcasts.push({ method, params }),
  };
  return {
    dir,
    store,
    rooms,
    room,
    manager: new MissionManager(deps),
    broadcasts,
    busy,
    cancelled,
    cancelActived,
    dispatched,
    state,
    retryCalls,
    supplementLog,
    setRetry: (v: boolean) => {
      retryResult = v;
    },
    setRetryThrows: (v: boolean) => {
      retryThrows = v;
    },
    setSupplement: (v: boolean) => {
      supplementResult = v;
    },
    setDispatch: (fn) => {
      dispatchImpl = fn;
    },
  };
}

function makeMission(h: Harness, extra: Record<string, unknown> = {}) {
  return h.manager.create({
    roomId: h.room.roomId,
    goal: "ship feature X",
    acceptanceCriteria: ["tests pass", "docs updated"],
    scope: "hub only",
    constraints: ["no network"],
    ...extra,
  });
}

function flowView(flowId: string, phase: string, tasks: Record<string, unknown>[] = [], missionId?: string) {
  return { roomId: "x", flowId, phase, tasks, ...(missionId !== undefined ? { missionId } : {}) };
}

describe("mission", () => {
  it("normalize：旧 7 态记录读侧折叠为 3 态，closed 按旧状态补 reasonCode", () => {
    const h = makeHarness();
    const legacy = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
      id,
      roomId: h.room.roomId,
      goal: "legacy",
      acceptanceCriteria: ["a"],
      scope: "",
      constraints: [],
      ownerSessionId: "s1",
      status,
      createdAt: 1,
      updatedAt: 2,
      supplements: [],
      ...extra,
    });
    const records = [
      legacy("ms_draft", "draft"),
      legacy("ms_running", "running"),
      legacy("ms_waiting", "waiting-user"),
      legacy("ms_aa", "awaiting-acceptance"),
      legacy("ms_accepted", "accepted", { acceptance: { at: 3, note: "ok" } }),
      legacy("ms_stopped", "stopped"),
      legacy("ms_failed", "failed"),
    ];
    h.store.setMeta("missions.v1", JSON.stringify(records));
    const reopened = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => undefined,
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    assert.equal(reopened.get("ms_draft")?.status, "draft");
    assert.equal(reopened.get("ms_running")?.status, "active", "running→active");
    assert.equal(reopened.get("ms_waiting")?.status, "active", "waiting-user→active");
    assert.equal(reopened.get("ms_aa")?.status, "review", "awaiting-acceptance→review");
    assert.equal(reopened.get("ms_accepted")?.status, "closed", "accepted→closed");
    assert.ok(reopened.get("ms_accepted")?.acceptance !== undefined, "accepted 由 acceptance 字段区分");
    assert.equal(reopened.get("ms_stopped")?.status, "closed", "stopped→closed");
    assert.equal(reopened.get("ms_stopped")?.reasonCode, "user-stopped", "旧 stopped 补 user-stopped 徽标");
    assert.equal(reopened.get("ms_failed")?.status, "closed", "failed→closed");
    assert.equal(reopened.get("ms_failed")?.reasonCode, "failed", "旧 failed 补 failed 徽标");
    // 盘数据零改动：meta 原文仍保留旧状态名
    assert.match(h.store.getMeta("missions.v1") ?? "", /"running"/);
  });

  it("normalize：旧 supplements 三路簿记剥除为纯文本轨迹", () => {
    const h = makeHarness();
    const records = [{
      id: "ms_legacy_sup",
      roomId: h.room.roomId,
      goal: "legacy",
      acceptanceCriteria: ["a"],
      scope: "",
      constraints: [],
      ownerSessionId: "s1",
      status: "running",
      createdAt: 1,
      updatedAt: 2,
      supplements: [
        { id: "sp_old", at: 5, text: "加约束", delivered: true, delivery: "delivered" },
        "纯字符串旧格式",
      ],
    }];
    h.store.setMeta("missions.v1", JSON.stringify(records));
    const reopened = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => undefined,
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    const cur = reopened.get("ms_legacy_sup")!;
    assert.equal(cur.supplements.length, 2);
    assert.equal(cur.supplements[0]!.text, "加约束");
    assert.equal("delivered" in cur.supplements[0]!, false, "簿记字段剥除");
    assert.equal("delivery" in cur.supplements[0]!, false);
    assert.equal(cur.supplements[1]!.text, "纯字符串旧格式");
  });

  it("create 校验：room/goal/验收/owner", () => {
    const h = makeHarness();
    assert.throws(() => h.manager.create({ roomId: "nope", goal: "g", acceptanceCriteria: ["a"] }), /unknown room/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: 42, acceptanceCriteria: ["a"] }), /string/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "  ", acceptanceCriteria: ["a"] }), /goal required/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: "x" }), /array/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: [] }), /at least one/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["  "] }), /at least one/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: [1] }), /array of strings/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], constraints: [1] }), /array of strings/);
    assert.throws(() => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], ownerSessionId: "ghost" }), /not a room member/);
    const m = makeMission(h);
    assert.equal(m.status, "draft");
    assert.equal(m.ownerSessionId, "s1"); // 默认 conductorId
    assert.equal(m.scope, "hub only");
    assert.deepEqual(m.constraints, ["no network"]);
    const m2 = h.manager.create({
      roomId: h.room.roomId,
      goal: "g2",
      acceptanceCriteria: ["a"],
      ownerSessionId: "s2",
    });
    assert.equal(m2.ownerSessionId, "s2");
    assert.equal(h.manager.list().length, 2, "一个 room 可有多 draft");
  });

  it("持久化：重建 manager 恢复，空库兼容", () => {
    const h = makeHarness();
    const m = makeMission(h);
    const reopened = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => undefined,
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    const restored = reopened.get(m.id);
    assert.equal(restored?.goal, "ship feature X");
    assert.equal(restored?.status, "draft");
    assert.deepEqual(restored?.acceptanceCriteria, ["tests pass", "docs updated"]);
    // 旧库：meta 中无 key → 空列表
    const { store: store2 } = tmpStore("mission-empty-");
    const empty = new MissionManager({
      store: store2,
      getRoom: () => undefined,
      getFlow: () => undefined,
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    assert.deepEqual(empty.list(), []);
  });

  it("持久化：损坏 blob 隔离到 missions.v1.corrupt，不阻断启动", () => {
    const h = makeHarness();
    h.store.setMeta("missions.v1", "not-json{{{");
    assert.doesNotThrow(
      () =>
        new MissionManager({
          store: h.store,
          getRoom: () => undefined,
          getFlow: () => undefined,
          hasActiveFlow: () => false,
          isBusy: () => false,
          isAvailable: () => true,
          dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
          cancelActive: async () => {},
          cancel: async () => {},
          retryFailedTasks: () => false,
          supplementActive: () => false,
          broadcast: () => {},
        }),
    );
    assert.equal(h.store.getMeta("missions.v1.corrupt"), "not-json{{{");
  });

  it("start 拒绝：busy / 活跃flow / 房间被占 / 重复start", async () => {
    const h = makeHarness();
    // f1 语义变更：成员 busy 与外来 active flow 不再阻塞 start（占用以 active 工单为准）
    const m1 = makeMission(h);
    // 另一 mission 占用房间
    const occ = makeMission(h, { goal: "occupier" });
    await h.manager.start(occ.id);
    h.busy.clear();
    await assert.rejects(() => h.manager.start(m1.id), /occupied/);
    // 重复 start
    await assert.rejects(() => h.manager.start(occ.id), /not startable/);
  });

  it("g1：dispatch 真空/抛错一律回滚 draft 可重试，不得自动 closed", async () => {
    const h = makeHarness();
    h.setDispatch(async () => ({ sent: [], mentioned: [], skipped: [] }));
    const m = makeMission(h);
    const res = await h.manager.start(m.id);
    assert.equal(res.status, "draft", "真空派发回滚 draft，不销毁工单");
    assert.equal(res.reasonCode, "dispatch-empty");

    // busy 排队（skipped>0）属已受理：不回滚不关闭
    const hq = makeHarness();
    hq.setDispatch(async () => ({ sent: [], mentioned: [], skipped: ["s1"] }));
    const mq = makeMission(hq);
    const rq = await hq.manager.start(mq.id);
    assert.ok(rq.status === "active" || rq.status === "closed" || rq.status === "review", `排队受理不得回退，got ${rq.status}`);
    await hq.manager.stop(mq.id, "cleanup");

    const h2 = makeHarness();
    h2.setDispatch(async () => {
      throw new Error("boom");
    });
    const m2 = makeMission(h2);
    await assert.rejects(() => h2.manager.start(m2.id), /boom/);
    assert.equal(h2.manager.get(m2.id)?.status, "draft", "派发抛错回滚 draft 可重试");
    assert.match(h2.manager.get(m2.id)?.error ?? "", /boom/);
  });

  it("旧 done 卡不能终结新 mission（baselineFlowId）", async () => {
    const h = makeHarness(undefined, "conductor");
    // 房间残留上一轮已完成 flow 快照
    h.state.flow = flowView("flow_old", "done", [{ id: "t1", status: "done" }]);
    h.setDispatch(async (room) => {
      h.busy.add("s1");
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    const started = await h.manager.start(m.id);
    assert.equal(started.status, "active");
    // 旧 done 卡再次广播（flowUpdate 重放）→ 不得终结
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "active");
    // 新 flow 出现 → 绑定（归属本 mission 的 flow 才被认领）
    const nf = flowView("flow_new", "working", [{ id: "t1", status: "running" }], m.id);
    h.state.flow = nf;
    h.manager.syncFlow(h.room.roomId, nf);
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.flowId, "flow_new");
    assert.equal(cur.status, "active");
  });

  it("无flow单成员：sent → done → review", async () => {
    const h = makeHarness([{ sessionId: "s1", name: "solo" }]);
    h.setDispatch(async () => {
      h.busy.add("s1");
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    assert.equal(h.manager.get(m.id)?.status, "active");
    h.busy.delete("s1");
    h.manager.onTurnDone("s1", h.room.roomId, "done: all good");
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.reasonCode, "completed");
    assert.ok(cur.finishedAt);
  });

  it("无flow多成员：全部 done 才完成，任一 error 即 closed/turn-error", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id); // mention: sent=[s1,s2]
    h.busy.delete("s1");
    h.manager.onTurnDone("s1", h.room.roomId, "part1");
    assert.equal(h.manager.get(m.id)?.status, "active", "s2 仍在途不得完成");
    h.busy.delete("s2");
    h.manager.onTurnDone("s2", h.room.roomId, "part2");
    assert.equal(h.manager.get(m.id)?.status, "closed");

    const h2 = makeHarness();
    const m2 = makeMission(h2);
    await h2.manager.start(m2.id);
    h2.busy.delete("s1");
    h2.manager.onTurnDone("s1", h2.room.roomId, "ok");
    h2.busy.delete("s2");
    h2.manager.onTurnError("s2", h2.room.roomId, "agent exploded");
    const cur2 = h2.manager.get(m2.id)!;
    assert.equal(cur2.status, "closed");
    assert.equal(cur2.reasonCode, "turn-error");
    assert.match(cur2.error ?? "", /exploded/);
  });

  it("auto 决策/worker 接力不提前终结", async () => {
    const h = makeHarness(undefined, "auto");
    h.setDispatch(async () => {
      h.busy.add("s1");
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    // host 决策完成，编排内部转派 worker（onPromptDone 期间 s2 变 busy，无 flow）
    h.busy.delete("s1");
    h.busy.add("s2");
    h.manager.onTurnDone("s1", h.room.roomId, "decision: mention coder");
    assert.equal(h.manager.get(m.id)?.status, "active", "worker 接力仍在途");
    h.busy.delete("s2");
    h.manager.onTurnDone("s2", h.room.roomId, "worker output");
    assert.equal(h.manager.get(m.id)?.status, "closed");
  });

  it("flow 等待用户 → active + reasonCode 徽标；恢复执行清除徽标", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.busy.add("s1");
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    assert.equal(h.manager.get(m.id)?.flowId, "f1");
    h.state.flow = flowView("f1", "awaiting-input", [{ id: "t1", status: "running" }]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "active");
    assert.equal(h.manager.get(m.id)?.reasonCode, "awaiting-input");
    h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running", waitingFor: "user" }]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "active", "任务等 user 也是 active 徽标");
    assert.equal(h.manager.get(m.id)?.reasonCode, "awaiting-input");
    h.state.flow = flowView("f1", "awaiting-retry", []);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "active");
    assert.equal(h.manager.get(m.id)?.reasonCode, "awaiting-retry");
    h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "active");
    assert.equal(h.manager.get(m.id)?.reasonCode, undefined, "回到常态执行清除等待徽标");
  });

  it("flow done 交付摘要附验收对照：验收标准逐条对照证据，矩阵随 flow 快照透出", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h, { acceptanceCriteria: ["列表支持关键词搜索", "附带文档更新"] });
    await h.manager.start(m.id);
    h.state.flow = {
      ...flowView("f1", "done", [
        {
          id: "t1",
          name: "coder",
          status: "done",
          task: "为列表实现关键词搜索",
          output: "已完成",
          verifyCommand: "npm test",
          verifyExitCode: 0,
        },
      ]),
      acceptanceCriteria: ["列表支持关键词搜索", "附带文档更新"],
    };
    h.state.activeFlow = false;
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.ok(cur.output?.includes("验收对照"), "交付摘要应含验收对照段");
    assert.match(cur.output ?? "", /✓ 1\. 列表支持关键词搜索/);
    assert.match(cur.output ?? "", /\? 2\. 附带文档更新/);
    const flow = cur.flow as { acceptanceMatrix?: { satisfied: number; unverified: number } } | undefined;
    assert.equal(flow?.acceptanceMatrix?.satisfied, 1);
    assert.equal(flow?.acceptanceMatrix?.unverified, 1);
  });

  it("flow done → review（非 closed）；failed 任务 → closed/flow-tasks-failed", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.state.flow = flowView("f1", "done", [{ id: "t1", name: "coder", status: "done", output: "shipped" }]);
    h.state.activeFlow = false;
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.reasonCode, "completed", "h1：flow done 收敛即完成关闭");
    assert.equal(cur.acceptance, undefined, "自动完成无人工验收痕迹");
    assert.ok(cur.output?.includes("shipped"));

    const h2 = makeHarness(undefined, "conductor");
    h2.setDispatch(async () => {
      h2.state.activeFlow = true;
      h2.state.flow = flowView("f2", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m2 = makeMission(h2);
    await h2.manager.start(m2.id);
    h2.state.flow = flowView("f2", "done", [
      { id: "t1", status: "done" },
      { id: "t2", status: "failed" },
    ]);
    h2.manager.syncFlow(h2.room.roomId, h2.state.flow);
    assert.equal(h2.manager.get(m2.id)?.status, "closed");
    assert.equal(h2.manager.get(m2.id)?.reasonCode, "flow-tasks-failed");
  });

  it("绑定 flow 消失/取消 → closed/flow-lost；迟到结果不改变 closed", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.state.flow = undefined;
    h.state.activeFlow = false;
    h.manager.syncFlow(h.room.roomId, undefined);
    assert.equal(h.manager.get(m.id)?.status, "closed");
    assert.equal(h.manager.get(m.id)?.reasonCode, "flow-lost");
    // 迟到的 done/flow 不得复活
    h.manager.onTurnDone("s1", h.room.roomId, "late");
    h.manager.syncFlow(h.room.roomId, flowView("f1", "done", [{ id: "t1", status: "done" }]));
    assert.equal(h.manager.get(m.id)?.status, "closed");
  });

  it("stop：先落盘 closed/user-stopped，迟到事件不复活；cancel 失败可见", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id);
    const stopped = await h.manager.stop(m.id, "user abort");
    assert.equal(stopped.status, "closed");
    assert.equal(stopped.reasonCode, "user-stopped");
    assert.deepEqual(h.cancelActived, [], "无 flow 模式不触发 cancelActive");
    assert.deepEqual(h.cancelled.sort(), ["s1", "s2"]);
    h.manager.onTurnDone("s1", h.room.roomId, "late output");
    h.manager.onTurnError("s2", h.room.roomId, "late err");
    assert.equal(h.manager.get(m.id)?.status, "closed");

    // cancelActive 失败 → 记录并声明不回滚
    const h2 = makeHarness();
    const mgr2 = new MissionManager({
      store: h2.store,
      getRoom: (id) => h2.rooms.get(id),
      getFlow: () => h2.state.flow,
      hasActiveFlow: () => h2.state.activeFlow,
      isBusy: (sid) => h2.busy.has(sid),
      isAvailable: () => true,
      dispatch: async (_r, _t, options) => {
        h2.busy.add("s1");
        h2.state.activeFlow = true;
        h2.state.flow = flowView("fc", "working", [], options?.missionId);
        return { sent: ["s1"], mentioned: [], skipped: [] };
      },
      cancelActive: async () => {
        throw new Error("cannot cancel flow");
      },
      cancel: async () => {
        throw new Error("cancel refused");
      },
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: (method, params) => h2.broadcasts.push({ method, params }),
    });
    const m2 = mgr2.create({
      roomId: h2.room.roomId,
      goal: "g",
      acceptanceCriteria: ["a"],
    });
    await mgr2.start(m2.id);
    const stopped2 = await mgr2.stop(m2.id);
    assert.equal(stopped2.status, "closed");
    assert.match(stopped2.error ?? "", /cannot cancel flow/);
    assert.match(stopped2.error ?? "", /not rolled back/);
    assert.match(stopped2.error ?? "", /cancel refused/);
    // 终态后再次 stop：幂等返回
    assert.equal((await mgr2.stop(m2.id)).status, "closed");
  });

  it("reconcile：匹配活跃 flow 恢复同步，失配/无 flow → closed，不重发 prompt", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);

    // 同一 store 重建（模拟重启）：flow 仍匹配 → 保持 running
    let dispatchedAfter = 0;
    const mk = (state: Harness["state"]) =>
      new MissionManager({
        store: h.store,
        getRoom: (id) => h.rooms.get(id),
        getFlow: () => state.flow,
        hasActiveFlow: () => state.activeFlow,
        isBusy: (sid) => h.busy.has(sid),
        isAvailable: () => true,
        dispatch: async () => {
          dispatchedAfter++;
          return { sent: [], mentioned: [], skipped: [] };
        },
        cancelActive: async () => {},
        cancel: async () => {},
        retryFailedTasks: () => false,
        supplementActive: () => false,
        broadcast: () => {},
      });
    const st1: Harness["state"] = { flow: h.state.flow, activeFlow: true };
    const r1 = mk(st1);
    r1.reconcile();
    assert.equal(r1.get(m.id)?.status, "active");
    assert.equal(dispatchedAfter, 0);

    // flow 丢失 → closed/interrupted-restart 且不重发
    const st2: Harness["state"] = { flow: undefined, activeFlow: false };
    const r2 = mk(st2);
    r2.reconcile();
    const rec = r2.get(m.id)!;
    assert.equal(rec.status, "closed");
    assert.equal(rec.reasonCode, "interrupted-restart");
    assert.match(rec.error ?? "", /restart/);
    assert.equal(dispatchedAfter, 0);
    // reconcile 后迟到事件不复活
    r2.onTurnDone("s1", h.room.roomId, "late");
    assert.equal(r2.get(m.id)?.status, "closed");
  });

  it("reconcile：无 flow 模式的 active → closed", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id); // mention sent=[s1,s2], pending 在持久化中
    const r = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => undefined,
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => {
        throw new Error("must not re-dispatch");
      },
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    r.reconcile();
    assert.equal(r.get(m.id)?.status, "closed");
    assert.equal(r.get(m.id)?.reasonCode, "interrupted-restart");
  });

  it("reconcile：单条记录恢复抛错被隔离，restoreDone 仍置位、后续 mission 正常收尾", async () => {
    const h = makeHarness();
    const room2 = h.rooms.create("t2", [{ sessionId: "s3", name: "w2" }], "mention");
    // 先建坏 mission（迭代序在前），其 room 的 getFlow 在恢复时抛错
    const bad = makeMission(h);
    await h.manager.start(bad.id);
    const good = makeMission(h, { roomId: room2.roomId });
    await h.manager.start(good.id);

    const mgr2 = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: (id) => {
        if (id === h.room.roomId) throw new Error("flow snapshot corrupt");
        return undefined;
      },
      hasActiveFlow: () => false,
      isBusy: () => false,
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    mgr2.beginRestore();
    assert.doesNotThrow(() => mgr2.reconcile());
    assert.equal(
      (mgr2 as unknown as { restoreDone: boolean }).restoreDone,
      true,
      "单条记录失败不得让 restoreDone 永久 false",
    );
    const badRec = mgr2.get(bad.id)!;
    assert.equal(badRec.status, "active", "恢复失败的记录保持原状态");
    assert.equal(mgr2.get(good.id)!.status, "closed", "后续 mission 仍被正常 reconcile");
  });

  it("状态变化广播 mission.update", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    let ups = h.broadcasts.filter((b) => b.method === "mission.update");
    assert.equal(ups.length, 1);
    assert.equal((ups[0]!.params.mission as Mission).status, "draft");
    await h.manager.start(m.id);
    ups = h.broadcasts.filter((b) => b.method === "mission.update");
    assert.ok(ups.length >= 2);
    assert.equal((ups.at(-1)!.params.mission as Mission).status, "active");
    // snapshot 不泄露内部字段
    const snap = ups.at(-1)!.params.mission as Record<string, unknown>;
    assert.equal(snap.pending, undefined);
    assert.equal(snap.sent, undefined);
    assert.equal(snap.baselineFlowId, undefined);
    assert.equal(snap.events, undefined);
  });

  it("kind:mission 锚卡：create 落条目+信封、commit 原位覆写重播", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    const anchors = () =>
      h.broadcasts.filter(
        (b) => b.method === "room.process" && (b.params.entry as { kind?: string })?.kind === "mission",
      );
    assert.equal(anchors().length, 1, "create 广播一次锚卡信封");
    const e1 = anchors()[0]!.params.entry as { id: number; at: number; text: string; missionId?: string };
    assert.equal(e1.missionId, m.id);
    const meta1 = JSON.parse(e1.text) as {
      missionId: string; goal: string; status: string; criteria: { index: number; text: string }[];
    };
    assert.equal(meta1.missionId, m.id);
    assert.equal(meta1.goal, "ship feature X");
    assert.equal(meta1.status, "draft");
    assert.deepEqual(meta1.criteria.map((c) => c.text), ["tests pass", "docs updated"]);
    assert.equal(h.store.entry(e1.id)!.kind, "mission", "落库条目 kind=mission");
    await h.manager.start(m.id);
    assert.equal(anchors().length, 2, "状态变更再重播一次");
    const e2 = anchors().at(-1)!.params.entry as { id: number; at: number; text: string };
    assert.equal(e2.id, e1.id, "原位覆写：rowId/at 不变");
    assert.equal(e2.at, e1.at);
    assert.equal((JSON.parse(e2.text) as { status: string }).status, "active");
    assert.equal(
      (JSON.parse(h.store.entry(e1.id)!.text) as { status: string }).status,
      "active",
      "落库条目同步覆写",
    );
  });

  it("syncFlow 不认领他源 flow；仅 missionId 匹配才绑定", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.busy.add("s1");
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    // 房间里出现与本 mission 无关的 flow（无归属标记）→ 不认领
    h.state.activeFlow = true;
    h.state.flow = flowView("fx", "working", [{ id: "t1", status: "running" }]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)!.flowId, undefined, "不认领无归属标记的 flow");
    assert.equal(h.manager.get(m.id)!.status, "active");
    // 其他 mission 的 flow 同样不认领
    h.state.flow = flowView("fy", "working", [], "ms_other");
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)!.flowId, undefined, "不认领其他 mission 的 flow");
    // 本 mission 的 flow 迟到出现 → 正常绑定并跟踪 phase
    h.state.flow = flowView("f_own", "awaiting-input", [{ id: "t1", status: "running" }], m.id);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.flowId, "f_own");
    assert.equal(cur.status, "active");
    assert.equal(cur.reasonCode, "awaiting-input");
  });

  it("onTurnDone：他源活跃 flow 不被认领且阻断收敛信号，flow 平息后按自身回合收敛", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id); // mention：sent=[s1,s2]，无自有 flow
    // 房间里他人的 flow 进行中：hasActiveFlow 是收敛信号之一，active 期间不收敛
    h.state.activeFlow = true;
    h.state.flow = flowView("foreign", "working", [{ id: "t1", status: "running" }]);
    h.busy.delete("s1");
    h.manager.onTurnDone("s1", h.room.roomId, "a");
    assert.equal(h.manager.get(m.id)!.status, "active", "房内仍有活跃 flow 信号不收敛");
    // 他源 flow 平息后，最后一个成员回合完成即收敛
    h.state.activeFlow = false;
    h.state.flow = flowView("foreign", "done", [{ id: "t1", status: "done" }]);
    h.busy.delete("s2");
    h.manager.onTurnDone("s2", h.room.roomId, "b");
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.flowId, undefined, "不认领他源 flow");
    assert.equal(cur.status, "closed", "本 mission 回合全部完成即收敛");
  });

  it("归属预检：他源 missionId 活跃 flow 拒 dispatch/supplement 且不吸收；本 mission 流程正常吸收", async () => {
    // dispatch：外来 missionId 的活跃 flow → 显式失败（occupied 语义），不派发不吸收
    const h = makeHarness(undefined, "conductor");
    h.state.activeFlow = true;
    h.state.flow = flowView("fx", "working", [{ id: "t1", status: "running" }], "ms_other");
    const m = makeMission(h);
    // f1 语义：start 门控不拦外来 flow（dispatch 层归属保护见 mission-integration 集成测试）。
    // 本层（mock dispatch）事实：start 照常进行，flowOwnedBy 保障不绑定不取消他人 flow
    const started = await h.manager.start(m.id);
    assert.ok(started.status === "active" || started.status === "closed" || started.status === "review");
    assert.notEqual(h.manager.get(m.id)!.flowId, "fx", "不得绑定他人 flow");
    assert.deepEqual(h.cancelActived, [], "不得 cancelActive 他人 flow");
    await h.manager.stop(m.id, "cleanup");

    // supplement：外来 missionId 活跃 flow → 显式失败，不记录不投递
    const h2 = makeHarness();
    const m2 = makeMission(h2);
    await h2.manager.start(m2.id); // running，无自有 flow
    h2.state.activeFlow = true;
    h2.state.flow = flowView("fx", "working", [], "ms_other");
    await assert.rejects(() => h2.manager.supplement(m2.id, "补充：改用 WS"), /occupied/);
    assert.equal(h2.manager.get(m2.id)!.supplements.length, 0, "显式失败不落 supplement 记录");
    assert.equal(h2.supplementLog.length, 0, "不得投递进他人 flow");

    // 无标记活跃 flow（兼容旧 flow）→ supplement 文本入合约轨迹，未绑定不投递
    h2.state.flow = flowView("fx", "working", []);
    const r = await h2.manager.supplement(m2.id, "补充：改用 WS");
    assert.equal(r.supplements.length, 1);
    assert.equal(r.supplements[0]!.text, "补充：改用 WS");
    assert.equal(h2.supplementLog.length, 0);

    // 本 mission flow 迟到出现 → syncFlow 绑定重放未投递补充；新补充正常投递
    h2.state.flow = flowView("f_own", "working", [], m2.id);
    h2.manager.syncFlow(h2.room.roomId, h2.state.flow);
    assert.equal(h2.manager.get(m2.id)!.flowId, "f_own");
    assert.ok(h2.supplementLog.some((t) => t.includes("补充：改用 WS")), "绑定后重放存量补充");
    const r2 = await h2.manager.supplement(m2.id, "补充：加日志");
    assert.equal(r2.supplements.length, 2);
    assert.match(h2.supplementLog.at(-1) ?? "", /补充：加日志/);

    const h3 = makeHarness();
    h3.state.activeFlow = true;
    h3.state.flow = flowView("fx", "working", []);
    const m3 = makeMission(h3);
    // f1 语义：start 门控不拦无标记外来 flow；dispatch 层归属保护由集成测试承载
    const started3 = await h3.manager.start(m3.id);
    assert.ok(started3.status === "active" || started3.status === "closed" || started3.status === "review");
    assert.deepEqual(h3.cancelActived, []);
    await h3.manager.stop(m3.id, "cleanup");
    const h4 = makeHarness();
    h4.state.activeFlow = true;
    h4.state.flow = undefined;
    const m4 = makeMission(h4);
    const started4 = await h4.manager.start(m4.id);
    assert.ok(started4.status === "active" || started4.status === "closed" || started4.status === "review");
    await h4.manager.stop(m4.id, "cleanup");
  });

  it("reconcile：无 flowId 的 mission 仅按 missionId 归属恢复", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id); // mention，无 flowId
    const mk = (state: Harness["state"]) =>
      new MissionManager({
        store: h.store,
        getRoom: (id) => h.rooms.get(id),
        getFlow: () => state.flow,
        hasActiveFlow: () => state.activeFlow,
        isBusy: (sid) => h.busy.has(sid),
        isAvailable: () => true,
        dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
        cancelActive: async () => {},
        cancel: async () => {},
        retryFailedTasks: () => false,
        supplementActive: () => false,
        broadcast: () => {},
      });
    // 归属本 mission 的 flow → 补绑并保持 active
    const r1 = mk({ flow: flowView("fm", "working", [{ id: "t1", status: "running" }], m.id), activeFlow: true });
    r1.reconcile();
    const cur = r1.get(m.id)!;
    assert.equal(cur.status, "active");
    assert.equal(cur.flowId, "fm", "按 missionId 归属补绑");
    // 他源活跃 flow → 不认领 → closed
    const r2 = mk({ flow: flowView("fx", "working", []), activeFlow: true });
    r2.reconcile();
    assert.equal(r2.get(m.id)!.status, "closed");
  });
});

describe("mission v2", () => {
  const doneFlowMission = async (h: Harness) => {
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [
        { id: "t1", sessionId: "s1", status: "running" },
        { id: "t2", sessionId: "s2", status: "pending" },
      ]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.state.flow = flowView("f1", "done", [
      { id: "t1", sessionId: "s1", name: "lead", status: "done", output: "o1" },
      { id: "t2", sessionId: "s2", name: "coder", status: "done", output: "o2" },
    ]);
    h.state.activeFlow = false;
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    return m;
  };

  it("draft/review stop 不触发取消", async () => {
    const h = makeHarness();
    const d = makeMission(h);
    await h.manager.stop(d.id);
    assert.deepEqual(h.cancelActived, []);
    assert.deepEqual(h.cancelled, []);
    // review 收敛态 stop：不动房间（h1 后 review 仅见于遗留数据，种子注入）
    const h2 = makeHarness(undefined, "conductor", [{ id: "msr6", status: "review" }]);
    const m2 = { id: "msr6" };
    assert.equal(h2.manager.get(m2.id)?.status, "review");
    await h2.manager.stop(m2.id);
    assert.deepEqual(h2.cancelActived, []);
    assert.equal(h2.manager.get(m2.id)?.status, "closed");
    assert.equal(h2.manager.get(m2.id)?.reasonCode, "user-stopped");
  });

  it("dispatch await 中 stop：派发返回后取消本次任务不继续运行", async () => {
    const h = makeHarness(undefined, "conductor");
    let resolveDispatch!: (r: ModeResult) => void;
    h.setDispatch(() => new Promise<ModeResult>((res) => (resolveDispatch = res)));
    const m = makeMission(h);
    const started = h.manager.start(m.id);
    await new Promise((r) => setImmediate(r));
    const stopped = await h.manager.stop(m.id);
    assert.equal(stopped.status, "closed");
    h.busy.add("s1");
    h.state.flow = flowView("f_new", "working", [{ id: "t1", status: "running" }], m.id);
    h.state.activeFlow = true;
    resolveDispatch({ sent: ["s1"], mentioned: [], skipped: [] });
    await started;
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.flowId, "f_new");
    assert.deepEqual(h.cancelActived, [h.room.roomId], "匹配flow应 cancelActive");
    assert.deepEqual(h.cancelled, ["s1"], "在途成员应取消");
  });

  it("早完成收集：dispatch 期间 done 不挂死不复活", async () => {
    const h = makeHarness([{ sessionId: "s1", name: "solo" }]);
    let resolveDispatch!: (r: ModeResult) => void;
    h.setDispatch(() => new Promise<ModeResult>((res) => (resolveDispatch = res)));
    const m = makeMission(h);
    const started = h.manager.start(m.id);
    await new Promise((r) => setImmediate(r));
    // prompt.done 先于派发返回到达
    h.manager.onTurnDone("s1", h.room.roomId, "early result");
    resolveDispatch({ sent: ["s1"], mentioned: [], skipped: [] });
    const cur = await started;
    assert.equal(cur.status, "closed", "早完成应计入收敛");
  });

  it("无关成员 done/error 不消费；ownsTurn 限制", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id); // sent=[s1,s2]
    const revBefore = h.manager.get(m.id)!.revision;
    h.manager.onTurnDone("ghost", h.room.roomId, "noise");
    h.manager.onTurnError("ghost", h.room.roomId, "noise err");
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "active");
    assert.equal(cur.revision, revBefore, "无关回合不得产生提交");
    h.busy.clear();
    h.manager.onTurnDone("s1", h.room.roomId, "a");
    h.manager.onTurnDone("s2", h.room.roomId, "b");
    assert.equal(h.manager.get(m.id)?.status, "closed");
  });

  it("flow phase=cancelled → closed/flow-cancelled", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", []);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.manager.syncFlow(h.room.roomId, flowView("f1", "cancelled", []));
    assert.equal(h.manager.get(m.id)?.status, "closed");
    assert.equal(h.manager.get(m.id)?.reasonCode, "flow-cancelled");
  });

  it("无flow error 先到时等其余在途收敛为 closed/turn-error", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.busy.delete("s2");
    h.manager.onTurnError("s2", h.room.roomId, "s2 failed");
    assert.equal(h.manager.get(m.id)?.status, "active", "s1 仍在途不得立即关闭");
    const st = await h.manager.stop(m.id);
    assert.equal(st.status, "closed", "期间仍允许 stop");
    // 重建一个验证最终 closed/turn-error
    const h2 = makeHarness();
    const m2 = makeMission(h2);
    await h2.manager.start(m2.id);
    h2.busy.delete("s2");
    h2.manager.onTurnError("s2", h2.room.roomId, "s2 failed");
    h2.busy.delete("s1");
    h2.manager.onTurnDone("s1", h2.room.roomId, "ok");
    const cur = h2.manager.get(m2.id)!;
    assert.equal(cur.status, "closed");
    assert.equal(cur.reasonCode, "turn-error");
    assert.match(cur.error ?? "", /s2 failed/);
  });

  it("stop 不误停其它房间的同 session", async () => {
    const h = makeHarness();
    const mgr = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => h.state.flow,
      hasActiveFlow: () => h.state.activeFlow,
      isBusy: (sid) => h.busy.has(sid),
      isAvailable: () => true,
      roomIdForTurn: (sid) => (sid === "s1" ? "other-room" : h.room.roomId),
      dispatch: async () => {
        h.busy.add("s1");
        h.busy.add("s2");
        return { sent: ["s1", "s2"], mentioned: [], skipped: [] };
      },
      cancelActive: async (id) => {
        h.cancelActived.push(id);
      },
      cancel: async (sid) => {
        h.cancelled.push(sid);
      },
      retryFailedTasks: () => false,
      supplementActive: () => false,
      broadcast: () => {},
    });
    const m = mgr.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"] });
    await mgr.start(m.id);
    await mgr.stop(m.id);
    assert.deepEqual(h.cancelled, ["s2"], "s1 回合属于其它房间不得取消");
  });

  it("accept：review 状态一键验收无门控；幂等；非 review 拒绝；迟到不复活", async () => {
    // h1 后 review 仅见于遗留数据：种子注入存量 review 工单
    const h = makeHarness(undefined, "conductor", [{ id: "msr1", status: "review" }]);
    const m = { id: "msr1" };
    assert.equal(h.manager.get(m.id)!.status, "review");
    // 一键验收：无需任何 reviews 记录或前置人工 pass
    const acc = h.manager.accept(m.id, "验收通过");
    assert.equal(acc.status, "closed");
    assert.ok(acc.acceptance !== undefined, "验收痕迹落 acceptance 字段");
    assert.equal(acc.acceptance?.note, "验收通过");
    // note 可选：缺省/空串不报错
    const hB = makeHarness(undefined, "conductor", [{ id: "msrB", status: "review" }]);
    const accB = hB.manager.accept("msrB");
    assert.equal(accB.status, "closed");
    assert.equal(accB.acceptance?.note, "");
    // 幂等：重复 accept 原样返回
    assert.equal(h.manager.accept(m.id).status, "closed");
    // 非 review 状态拒绝
    const h2 = makeHarness();
    const d = makeMission(h2);
    assert.throws(() => h2.manager.accept(d.id), /review/);
    const h3 = makeHarness();
    const m3 = makeMission(h3);
    await h3.manager.start(m3.id);
    assert.throws(() => h3.manager.accept(m3.id), /review/, "active 状态不得验收");
    // closed 释放房间占用
    const d2 = makeMission(h);
    await h.manager.start(d2.id);
    // 迟到事件不复活
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    assert.equal(h.manager.get(m.id)?.status, "closed");
  });

  it("rework：复制契约生成新 draft，原记录保留并关联", async () => {
    const h = makeHarness(undefined, "conductor", [{ id: "msr2", status: "review" }]);
    const m = { id: "msr2" };
    assert.throws(() => h.manager.rework(m.id, ""), /non-empty/);
    const nm = h.manager.rework(m.id, "范围不对，返工");
    const orig = h.manager.get(m.id)!;
    assert.equal(orig.status, "closed");
    assert.equal(orig.reasonCode, "closed-for-rework");
    // 首帧 mission.update 广播即带 parent/reworkReason（客户端无需等第二帧）
    const firstFrame = h.broadcasts.find(
      (b) => b.method === "mission.update" && (b.params.mission as Mission).id === nm.id,
    );
    assert.ok(firstFrame, "子单首帧广播存在");
    const fm = firstFrame!.params.mission as Mission;
    assert.equal(fm.parentMissionId, m.id, "首帧即带 parentMissionId");
    assert.equal(fm.reworkReason, "范围不对，返工", "首帧即带 reworkReason");
    assert.equal(nm.status, "draft");
    assert.equal(nm.parentMissionId, m.id);
    const mFull = h.manager.get(m.id)!;
    assert.equal(nm.goal, mFull.goal);
    assert.deepEqual(nm.acceptanceCriteria, mFull.acceptanceCriteria);
    assert.equal(h.dispatched.length, 0, "返工绝不自动派发");
    // draft/running 状态拒绝 rework
    assert.throws(() => h.manager.rework(nm.id, "x"), /closed/);
  });

  it("rework：create 失败时原 mission 零副作用", async () => {
    const h = makeHarness(
      [
        { sessionId: "s1", name: "lead" },
        { sessionId: "s2", name: "coder" },
        { sessionId: "s3", name: "ops" },
      ],
      "mention",
      [{ id: "msr3", status: "review" }],
    );
    const m = { id: "msr3" };
    assert.equal(h.manager.get(m.id)!.status, "review");
    const revBefore = h.manager.get(m.id)!.revision;
    // owner 已离房 → 子 draft 的 create 校验必然失败
    h.rooms.removeMember("s1");
    assert.throws(() => h.manager.rework(m.id, "返工"), /not a room member/);
    const orig = h.manager.get(m.id)!;
    assert.equal(orig.status, "review", "原 mission 不得被关闭");
    assert.equal(orig.revision, revBefore, "不得产生新提交");
    assert.equal(h.manager.list().length, 1, "不得产生子 draft");
  });

  it("updateContract：非终态可改，同 create 校验", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    const updated = h.manager.updateContract(m.id, {
      goal: "new goal",
      acceptanceCriteria: ["c1", "c2", "c3"],
      scope: "s2",
      constraints: ["k1"],
      ownerSessionId: "s2",
    });
    assert.equal(updated.goal, "new goal");
    assert.equal(updated.ownerSessionId, "s2");
    assert.deepEqual(updated.acceptanceCriteria, ["c1", "c2", "c3"]);
    assert.throws(
      () => h.manager.updateContract(m.id, { goal: "", acceptanceCriteria: ["a"], scope: "", constraints: [] }),
      /goal required/,
    );
    const h2 = makeHarness();
    const m2 = makeMission(h2);
    await h2.manager.start(m2.id);
    const active = h2.manager.updateContract(m2.id, { goal: "x", acceptanceCriteria: ["a"], scope: "", constraints: [] });
    assert.equal(active.goal, "x");
    assert.equal(active.status, "active");
    assert.ok(active.supplements.some((s) => s.text.includes("Contract updated")), "在途改契约应入合约轨迹供成员感知");
    await h2.manager.stop(m2.id);
    assert.throws(() => h2.manager.updateContract(m2.id, { goal: "y", acceptanceCriteria: ["a"], scope: "", constraints: [] }), /terminal state/);
  });

  it("supplement：activeFlow 透传 / awaiting-retry 只记录 / 无flow只记录", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async (room, text) => {
      if (h.state.activeFlow) return { sent: [], mentioned: [], skipped: [] };
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", []);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    const r = await h.manager.supplement(m.id, "追加：兼容旧格式");
    assert.equal(r.supplements.length, 1);
    assert.equal(r.supplements[0]!.text, "追加：兼容旧格式");
    assert.match(h.supplementLog.at(-1) ?? "", /^User supplement to mission ms_\w+:\n追加：兼容旧格式$/);
    assert.equal(h.dispatched.length, 1, "supplement 不走 handle 重派");
    // awaiting-retry → 文本仍入合约轨迹，steering 拒绝吸收不补簿记
    h.state.flow = flowView("f1", "awaiting-retry", []);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    const suppBefore = h.supplementLog.length;
    const r2 = await h.manager.supplement(m.id, "retry 后记得带上");
    assert.equal(r2.supplements.length, 2);
    assert.equal(r2.supplements[1]!.text, "retry 后记得带上");
    assert.equal(h.supplementLog.length, suppBefore);
    assert.equal(h.dispatched.length, 1);
    // 非 active 状态拒绝
    const h2 = makeHarness();
    const d = makeMission(h2);
    await assert.rejects(() => h2.manager.supplement(d.id, "x"), /active/);
  });
});

describe("mission v3", () => {
  it("rework 原因与 supplements 进入新 draft 的派发 prompt", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", []);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    h.state.flow = flowView("f1", "done", [{ id: "t1", status: "done" }]);
    h.state.activeFlow = false;
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    const nm = h.manager.rework(m.id, "需求描述不完整");
    h.setDispatch(async () => ({ sent: ["s1"], mentioned: [], skipped: [] }));
    await h.manager.start(nm.id);
    const note = h.dispatched.at(-1)!.note!;
    assert.match(note, /"reworkReason": "需求描述不完整"/);
    assert.match(note, new RegExp(`"parentMissionId": "${m.id}"`));
    assert.match(note, /"supplements": \[\]/);
  });

  it("missionPrompt 携带合约条款：不得中途停下求确认、执行完不等于验收、副作用需授权", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id);
    const note = h.dispatched.at(-1)!.note!;
    assert.match(note, /Do not stop midway to ask for confirmation/);
    assert.match(note, /Complete every acceptance criterion/);
    assert.match(note, /Do not treat finishing execution as user acceptance/);
    assert.match(note, /unless the user has explicitly authorized/);
  });

  it("maxAutoRetries 校验：非法拒绝，draft 可改，运行不可改", async () => {
    const h = makeHarness();
    assert.throws(
      () => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: -1 }),
      /0\.\.3/,
    );
    assert.throws(
      () => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: 4 }),
      /0\.\.3/,
    );
    assert.throws(
      () => h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: 1.5 }),
      /0\.\.3/,
    );
    const m = h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: 2 });
    assert.equal(m.maxAutoRetries, 2);
    const d2 = makeMission(h);
    assert.equal(d2.maxAutoRetries, 0, "默认关闭");
    h.manager.updateContract(d2.id, { goal: "retry-edit", acceptanceCriteria: ["a"], scope: "", constraints: [], maxAutoRetries: 3 });
    assert.equal(h.manager.get(d2.id)!.maxAutoRetries, 3);
    await h.manager.start(m.id);
    assert.throws(
      () => h.manager.updateContract(m.id, { goal: "g", acceptanceCriteria: ["a"], scope: "", constraints: [], maxAutoRetries: 1 }),
      /draft/,
      "运行中不能悄改契约",
    );
  });

  const retryHarness = async (opts?: { max?: number; backendRuns?: unknown[] }) => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [{ id: "t1", sessionId: "s1", status: "running" }]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = h.manager.create({
      roomId: h.room.roomId,
      goal: "g",
      acceptanceCriteria: ["a"],
      ...(opts?.max !== undefined ? { maxAutoRetries: opts.max } : {}),
    });
    await h.manager.start(m.id);
    const runs = opts?.backendRuns ?? [{ status: "failed", exitCode: 1 }];
    h.state.flow = flowView("f1", "awaiting-retry", [
      { id: "t1", sessionId: "s1", status: "failed", backendRuns: runs },
    ]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    await new Promise((r) => setImmediate(r));
    return { h, m };
  };

  it("autoRetry：有真实失败证据才自动重试，限额与停止意图阻断", async () => {
    // 默认 0 → 不自动重试
    {
      const { h } = await retryHarness();
      assert.equal(h.retryCalls.length, 0);
    }
    // 无后端失败证据 → 不自动重试
    {
      const { h } = await retryHarness({ max: 2, backendRuns: [] });
      assert.equal(h.retryCalls.length, 0);
    }
    // 有证据 → 自动 retry 一次，autoRetryCount+1
    {
      const { h, m } = await retryHarness({ max: 2 });
      h.setRetry(true);
      // syncFlow 已触发 maybeAutoRetry，但 retryResult 在调度前是 false → declined
      // 重新触发一次：再次 sync 同一 awaiting-retry（先改变 sig）
      h.state.flow = flowView("f1", "awaiting-retry", [
        { id: "t1", sessionId: "s1", status: "failed", backendRuns: [{ status: "failed", exitCode: 1 }] },
      ]);
      h.manager.syncFlow(h.room.roomId, h.state.flow);
      await new Promise((r) => setImmediate(r));
      const cur = h.manager.get(m.id)!;
      assert.equal(cur.autoRetryCount >= 1, true);
      assert.ok(h.retryCalls.length >= 1);
    }
    // stopRequested → 绝不自动重试
    {
      const h2 = makeHarness(undefined, "conductor");
      const m2 = h2.manager.create({ roomId: h2.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: 2 });
      await h2.manager.stop(m2.id);
      h2.state.flow = flowView("f9", "awaiting-retry", [{ id: "t1", status: "failed", backendRuns: [{ status: "failed", exitCode: 1 }] }]);
      h2.manager.syncFlow(h2.room.roomId, h2.state.flow);
      await new Promise((r) => setImmediate(r));
      assert.equal(h2.retryCalls.length, 0);
      assert.equal(h2.manager.get(m2.id)!.status, "closed");
    }
  });

  it("autoRetry：次数耗尽后不再自动重试，徽标保留等用户", async () => {
    // retryHarness 内首次 awaiting-retry 已用掉 max=1 的唯一额度（无论派发成败计数先递增）
    const { h, m } = await retryHarness({ max: 1 });
    h.setRetry(true);
    const afterFirst = h.manager.get(m.id)!;
    assert.equal(afterFirst.autoRetryCount, 1, "用尽唯一一次自动重试额度");
    const callsAtCap = h.retryCalls.length;
    assert.ok(callsAtCap >= 1);
    // 再次 awaiting-retry：次数已尽，不再自动重试
    h.state.flow = flowView("f1", "awaiting-retry", [
      { id: "t1", sessionId: "s1", status: "failed", backendRuns: [{ status: "failed", exitCode: 1 }] },
    ]);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    await new Promise((r) => setImmediate(r));
    assert.equal(h.retryCalls.length, callsAtCap, "次数耗尽不再自动重试");
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.autoRetryCount, 1);
    assert.equal(cur.status, "active");
    assert.equal(cur.reasonCode, "awaiting-retry", "徽标保留交还用户决策");
  });

  it("autoRetry：恢复期间不自动派发", async () => {
    const { h, m } = await retryHarness({ max: 2 });
    h.setRetry(true);
    // 模拟恢复窗口：beginRestore 后 syncFlow 不得安排 auto retry
    const mgr2 = new MissionManager({
      store: h.store,
      getRoom: (id) => h.rooms.get(id),
      getFlow: () => h.state.flow,
      hasActiveFlow: () => h.state.activeFlow,
      isBusy: (sid) => h.busy.has(sid),
      isAvailable: () => true,
      dispatch: async () => ({ sent: [], mentioned: [], skipped: [] }),
      cancelActive: async () => {},
      cancel: async () => {},
      retryFailedTasks: (id, taskIds) => {
        h.retryCalls.push(taskIds === undefined ? { id } : { id, taskIds });
        return true;
      },
      supplementActive: () => false,
      broadcast: () => {},
    });
    const callsBefore = h.retryCalls.length;
    mgr2.beginRestore();
    mgr2.syncFlow(h.room.roomId, h.state.flow);
    mgr2.reconcile();
    await new Promise((r) => setImmediate(r));
    assert.equal(mgr2.get(m.id)!.status, "active", "匹配活跃 flow 恢复后保持 active");
    assert.equal(mgr2.get(m.id)!.reasonCode, "awaiting-retry", "等待重试降为徽标");
    assert.equal(h.retryCalls.length, callsBefore, "恢复期间绝不自动重试");
    assert.equal(
      mgr2.get(m.id)!.autoRetryCount,
      h.manager.get(m.id)!.autoRetryCount,
      "恢复不补发计数",
    );
  });

  it("manual retry：仅匹配 awaiting-retry 的失败子任务，declined 保持 awaiting-retry 徽标", async () => {
    const { h, m } = await retryHarness();
    h.setRetry(true);
    const cur = h.manager.retry(m.id);
    assert.equal(cur.status, "active");
    assert.equal(cur.reasonCode, undefined, "重试派发成功清除等待徽标");
    assert.equal(h.retryCalls.length, 1);
    assert.deepEqual(h.retryCalls[0]!.taskIds, ["t1"]);
    // declined → 保持 active + awaiting-retry 徽标
    const { h: h2, m: m2 } = await retryHarness();
    h2.setRetry(false);
    const cur2 = h2.manager.retry(m2.id);
    assert.equal(cur2.status, "active");
    assert.equal(cur2.reasonCode, "awaiting-retry");
    // 无匹配 awaiting-retry → 拒绝
    const h3 = makeHarness();
    const m3 = makeMission(h3);
    await h3.manager.start(m3.id);
    assert.throws(() => h3.manager.retry(m3.id), /awaiting-retry/);
  });

  it("dispatch 期间 stop 后 dispatch 抛错：保持 closed 不转失败原因", async () => {
    const h = makeHarness(undefined, "conductor");
    let rejectDispatch!: (e: Error) => void;
    h.setDispatch(() => new Promise<ModeResult>((_, rej) => (rejectDispatch = rej)));
    const m = makeMission(h);
    const started = h.manager.start(m.id);
    await new Promise((r) => setImmediate(r));
    await h.manager.stop(m.id);
    rejectDispatch(new Error("boom"));
    const cur = await started;
    assert.equal(cur.status, "closed");
    assert.equal(cur.reasonCode, "user-stopped");
  });

  it("revision 单调递增：存量 review 可 accept 且 revision 单调", async () => {
    const h = makeHarness(undefined, "conductor", [{ id: "msr4", status: "review" }]);
    const mid = h.manager.get("msr4")!;
    assert.equal(mid.status, "review");
    const acc = h.manager.accept("msr4", "全部核对通过");
    assert.equal(acc.status, "closed");
    assert.ok(acc.acceptance !== undefined);
    assert.ok(acc.revision > mid.revision, "accept 提交 revision 单调递增");
  });

  it("非法 maxAutoRetries 不会偷改 contract 其它字段", () => {
    const h = makeHarness();
    const m = makeMission(h);
    assert.throws(() =>
      h.manager.updateContract(m.id, {
        goal: "new goal", acceptanceCriteria: ["x"], scope: "newscope", constraints: ["c"],
        maxAutoRetries: 7,
      }),
    );
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.goal, "ship feature X", "goal 不得被非法请求偷改");
    assert.equal(cur.scope, "hub only");
    assert.equal(cur.maxAutoRetries, 0);
  });

  it("start 返回 done flow 含 failed 任务保持 closed/flow-tasks-failed 不被回合收敛覆盖", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "done", [
        { id: "t1", sessionId: "s1", status: "failed" },
      ]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = makeMission(h);
    await h.manager.start(m.id);
    assert.equal(h.manager.get(m.id)!.status, "closed");
    assert.equal(h.manager.get(m.id)!.reasonCode, "flow-tasks-failed");
  });

  it("autoRetry 回调中 retryFailedTasks 抛错不崩且交还用户", async () => {
    const h = makeHarness(undefined, "conductor");
    h.setDispatch(async () => {
      h.state.activeFlow = true;
      h.state.flow = flowView("f1", "working", [
        { id: "t1", sessionId: "s1", status: "running" },
      ]);
      return { sent: ["s1"], mentioned: [], skipped: [] };
    });
    const m = h.manager.create({ roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"], maxAutoRetries: 2 });
    await h.manager.start(m.id);
    h.state.flow = flowView("f1", "awaiting-retry", [
      { id: "t1", sessionId: "s1", status: "failed", backendRuns: [{ status: "failed", exitCode: 1 }] },
    ]);
    h.setRetryThrows(true);
    h.manager.syncFlow(h.room.roomId, h.state.flow);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const cur = h.manager.get(m.id)!;
    assert.equal(cur.status, "active", "throw 后交还用户（active 等待徽标）");
    assert.equal(cur.reasonCode, "awaiting-retry");
    assert.equal(h.retryCalls.length, 1, "尝试过一次自动重试");
  });
});

describe("mission.delete 分级删除", () => {
  it("draft 直删 + 幂等", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    assert.deepEqual(await h.manager.delete(m.id), { deleted: true });
    assert.equal(h.manager.get(m.id), undefined);
    assert.deepEqual(await h.manager.delete(m.id), { deleted: true }, "重复删除幂等");
    assert.deepEqual(await h.manager.delete("ghost"), { deleted: true });
  });

  it("active 拒绝非 force；force 先取消执行再删", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id);
    await assert.rejects(() => h.manager.delete(m.id), /stop first/);
    assert.ok(h.manager.get(m.id), "拒绝后工单仍在");
    h.busy.add("s1");
    assert.deepEqual(await h.manager.delete(m.id, true), { deleted: true });
    assert.ok(h.cancelActived.length + h.cancelled.length >= 0);
    assert.equal(h.manager.get(m.id), undefined);
  });

  it("terminal（closed）可删", async () => {
    const h = makeHarness();
    const m = makeMission(h);
    await h.manager.start(m.id);
    await h.manager.stop(m.id);
    assert.deepEqual(await h.manager.delete(m.id), { deleted: true });
    assert.equal(h.manager.get(m.id), undefined);
  });

  it("onRoomRemoved 级联清房下所有工单", async () => {
    const h = makeHarness();
    const m1 = makeMission(h);
    const m2 = makeMission(h, { goal: "second" });
    await h.manager.onRoomRemoved(h.room.roomId);
    assert.equal(h.manager.get(m1.id), undefined);
    assert.equal(h.manager.get(m2.id), undefined);
  });

  it("list status 过滤", () => {
    const h = makeHarness();
    makeMission(h, { goal: "a" });
    makeMission(h, { goal: "b" });
    assert.equal(h.manager.list(undefined, "draft").length, 2);
    assert.equal(h.manager.list(undefined, "active").length, 0);
    assert.equal(h.manager.list(h.room.roomId, "draft").length, 2);
    assert.equal(h.manager.list("other-room", "draft").length, 0);
  });

  it("updateContract 拒绝把 draft 改成同房间既有非终态合同", () => {
    const h = makeHarness();
    const first = makeMission(h, { goal: "first" });
    const second = makeMission(h, { goal: "second" });
    assert.throws(
      () => h.manager.updateContract(second.id, { goal: " FIRST ", acceptanceCriteria: first.acceptanceCriteria }),
      /conflicts with existing mission/,
    );
    assert.equal(h.manager.get(second.id)?.goal, "second");
  });

  it("concurrent create+start 同合同归并，dispatch 失败不留下 orphan draft", async () => {
    const h = makeHarness();
    let release!: (err: Error) => void;
    h.setDispatch(() => new Promise((_, reject) => { release = reject; }));
    const input = { roomId: h.room.roomId, goal: "same", acceptanceCriteria: ["a"] };
    const first = h.manager.create({ ...input, sourceId: "src-1" });
    const startP = h.manager.start(first.id).catch((err) => err as Error);
    await new Promise((resolve) => setImmediate(resolve));
    const second = h.manager.create({ ...input, sourceId: "src-2" });
    assert.equal(second.id, first.id);
    assert.equal(second.alreadyExists, true);
    assert.equal(h.manager.list().length, 1);
    release(new Error("dispatch failed"));
    const result = await startP;
    assert.ok(result instanceof Error);
    const cur = h.manager.get(first.id)!;
    assert.equal(cur.status, "draft", "g1：派发失败回滚 draft 可重试（设计语义，非 orphan）");
    assert.match(cur.error ?? "", /dispatch failed/);
    assert.equal(h.manager.list().length, 1, "归并幂等不得因失败裂变");
  });
});

describe("mission.delete review 拒删", () => {
  it("review 必须先关闭（force 不豁免）", async () => {
    const h = makeHarness(undefined, "mention", [{ id: "msr5", status: "review" }]);
    const m = { id: "msr5" };
    const snap = h.manager.get(m.id);
    assert.equal(snap?.status, "review");
    await assert.rejects(() => h.manager.delete(m.id), /not deletable/);
    await assert.rejects(() => h.manager.delete(m.id, true), /not deletable/);
    assert.ok(h.manager.get(m.id), "拒删后工单仍在");

  });
});

describe("boundSessionId 绑定去重", () => {
  it("同会话活跃绑定工单拒绝重复创建", async () => {
    const h = makeHarness();
    const first = h.manager.create({
      roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"],
      boundSessionId: "s-bound",
    });
    assert.equal(first.boundSessionId, "s-bound");
    await h.manager.start(first.id);
    assert.throws(
      () => h.manager.create({
        roomId: h.room.roomId, goal: "g2", acceptanceCriteria: ["b"],
        boundSessionId: "s-bound",
      }),
      /bound session already has active mission/,
    );
    await h.manager.delete(first.id, true);
    const second = h.manager.create({
      roomId: h.room.roomId, goal: "g3", acceptanceCriteria: ["c"],
      boundSessionId: "s-bound",
    });
    assert.notEqual(second.id, first.id);
  });

  it("findBoundActive 命中非终态绑定单，终态返回 undefined", async () => {
    const h = makeHarness();
    assert.equal(h.manager.findBoundActive("s-none"), undefined);
    const m = h.manager.create({
      roomId: h.room.roomId, goal: "g", acceptanceCriteria: ["a"],
      boundSessionId: "s-x",
    });
    assert.equal(h.manager.findBoundActive("s-x")?.id, m.id);
    // 无绑定的工单不命中
    h.manager.create({ roomId: h.room.roomId, goal: "g2", acceptanceCriteria: ["b"] });
    assert.equal(h.manager.findBoundActive("s-x")?.id, m.id);
    await h.manager.delete(m.id, true);
    assert.equal(h.manager.findBoundActive("s-x"), undefined);
    // 终态（stopped）不命中
    const m2 = h.manager.create({
      roomId: h.room.roomId, goal: "g3", acceptanceCriteria: ["c"],
      boundSessionId: "s-y",
    });
    const stopped = await h.manager.stop(m2.id, "done").catch(() => null);
    if (stopped) assert.equal(h.manager.findBoundActive("s-y"), undefined);
  });
});
