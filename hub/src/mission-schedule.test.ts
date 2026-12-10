import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MissionManager, type MissionSnapshot } from "./mission.js";
import { missionTemplateFrom, runMissionTask, type MissionTaskDeps } from "./mission-schedule.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";
import { parseSchedule, Scheduler, type ScheduledTask } from "./scheduler.js";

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

function makeMissionHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mission-sched-"));
  const store = new Store(dir);
  cleanupDirs.push(dir);
  cleanupStores.push(store);
  const rooms = new RoomManager();
  const room = rooms.create("t", [{ sessionId: "s1", name: "lead" }], "mention", {});
  const busy = new Set<string>();
  const available = new Set<string>(["s1"]);
  const state = { flow: undefined as Record<string, unknown> | undefined, activeFlow: false };
  const manager = new MissionManager({
    store,
    getRoom: (id) => rooms.get(id),
    getFlow: () => state.flow,
    hasActiveFlow: () => state.activeFlow,
    isBusy: (sid) => busy.has(sid),
    isAvailable: () => true,
    dispatch: async () => {
      busy.add("s1");
      return { sent: ["s1"], mentioned: [], skipped: [] };
    },
    cancelActive: async () => {},
    cancel: async () => {},
    retryFailedTasks: () => false,
    supplementActive: () => false,
    broadcast: () => {},
  });
  const deps: MissionTaskDeps = {
    getRoom: (id) => rooms.get(id),
    hasActiveFlow: (id) => state.activeFlow,
    isMemberBusy: (sid) => busy.has(sid),
    isAvailable: (sid) => available.has(sid),
    activeMissions: (id) => manager.list(id),
    createMission: (input) => manager.create(input),
    startMission: (id) => manager.start(id),
  };
  const task = (over: Partial<ScheduledTask>): ScheduledTask => ({
    id: "task-1",
    name: "巡检",
    targetType: "room",
    targetId: room.roomId,
    targetName: "t",
    message: "m",
    schedule: { mode: "simple", kind: "daily", time: "09:00" },
    enabled: true,
    lastRunAt: null,
    nextRunAt: null,
    createdAt: Date.now(),
    ...over,
  });
  const mission = (): MissionSnapshot =>
    manager.create({
      roomId: room.roomId,
      goal: "ship X",
      acceptanceCriteria: ["ok"],
      scope: "s",
      constraints: ["no net"],
      ownerSessionId: "s1",
      maxAutoRetries: 2,
    });
  return { room, busy, available, state, manager, deps, task, mission };
}

describe("mission schedule", () => {
  it("模板冻结契约快照，不随 draft 变更；非 room/房间不匹配拒绝", () => {
    const h = makeMissionHarness();
    const m = h.mission();
    const tpl = missionTemplateFrom(m, "room", h.room.roomId);
    assert.equal(tpl.sourceMissionId, m.id);
    assert.equal(tpl.maxAutoRetries, 2);
    h.manager.updateContract(m.id, {
      goal: "changed", acceptanceCriteria: ["ok"], scope: "", constraints: [],
    });
    assert.equal(tpl.goal, "ship X", "冻结契约不随原 draft 改变");
    assert.throws(() => missionTemplateFrom(m, "session", h.room.roomId), /room target/);
    assert.throws(() => missionTemplateFrom(m, "room", "other"), /does not match/);
  });

  it("h1 语义翻转：默认触发自动启动；显式 autoStart:false 才落 draft", async () => {
    const h = makeMissionHarness();
    const tpl = missionTemplateFrom(h.mission(), "room", h.room.roomId);
    const r1 = await runMissionTask(h.task({ missionTemplate: tpl }), h.deps);
    assert.equal(r1, "started", "h1：默认创建即启动");
    const derived = h.manager.list().filter((x) => x.id !== tpl.sourceMissionId);
    assert.equal(derived.length, 1);
    assert.notEqual(derived[0]!.status, "draft", "默认不得滞留 draft");
    // 重复触发：首个派生工单仍 active → occupied 跳过（防堆积的正确语义）；
    // 若已完成则归并窗口内折叠——两种路径都不得产生第二个派生工单
    await runMissionTask(h.task({ missionTemplate: tpl }), h.deps).catch(() => "occupied-skipped");
    assert.equal(h.manager.list().filter((x) => x.id !== tpl.sourceMissionId).length, 1, "重复触发应归并不堆积");
    // 显式 autoStart:false → 落 draft 搁置
    const h2 = makeMissionHarness();
    const tpl2 = missionTemplateFrom(h2.mission(), "room", h2.room.roomId);
    const r2 = await runMissionTask(h2.task({ missionTemplate: tpl2, missionAutoStart: false }), h2.deps);
    assert.equal(r2, "draft", "显式 autoStart:false 落 draft");
    const drafts = h2.manager.list().filter((x) => x.status === "draft" && x.id !== tpl2.sourceMissionId);
    assert.equal(drafts.length, 1);
  });

  it("房间被占用/flow/成员忙时跳过不堆 draft", async () => {
    const h = makeMissionHarness();
    const tpl = missionTemplateFrom(h.mission(), "room", h.room.roomId);
    h.busy.add("s1");
    await assert.rejects(() => runMissionTask(h.task({ missionTemplate: tpl }), h.deps), /occupied/);
    h.busy.delete("s1");
    h.state.activeFlow = true;
    await assert.rejects(() => runMissionTask(h.task({ missionTemplate: tpl }), h.deps), /occupied/);
    h.state.activeFlow = false;
    const h2 = makeMissionHarness();
    const tpl2 = missionTemplateFrom(h2.mission(), "room", h2.room.roomId);
    await h2.manager.start(h2.manager.list()[0]!.id);
    await assert.rejects(() => runMissionTask(h2.task({ missionTemplate: tpl2 }), h2.deps), /occupied/);
    assert.equal(h2.manager.list().filter((x) => x.status === "draft").length, 0, "不反复堆新 draft");
  });

  it("无模板任务完全不受影响", async () => {
    const h = makeMissionHarness();
    await assert.rejects(() => runMissionTask(h.task({}), h.deps), /not a mission task/);
    const unknown = h.task({ missionTemplate: missionTemplateFrom(h.mission(), "room", h.room.roomId) });
    unknown.missionTemplate!.roomId = "ghost";
    unknown.targetId = "ghost";
    await assert.rejects(() => runMissionTask(unknown, h.deps), /unknown room/);
  });

  it("模板目标错配拒绝执行", async () => {
    const h = makeMissionHarness();
    const tpl = missionTemplateFrom(h.mission(), "room", h.room.roomId);
    await assert.rejects(
      () => runMissionTask(h.task({ missionTemplate: tpl, targetId: "other-room" }), h.deps),
      /target mismatch/,
    );
    await assert.rejects(
      () => runMissionTask(h.task({ missionTemplate: tpl, targetType: "session" }), h.deps),
      /target mismatch/,
    );
  });

  it("autoStart 时成员不可用先于建草稿跳过", async () => {
    const h = makeMissionHarness();
    h.available.delete("s1");
    const tpl = missionTemplateFrom(h.mission(), "room", h.room.roomId);
    const before = h.manager.list(h.room.roomId).length;
    await assert.rejects(
      () => runMissionTask(h.task({ missionTemplate: tpl, missionAutoStart: true }), h.deps),
      /unavailable/,
    );
    assert.equal(h.manager.list(h.room.roomId).length, before, "不得产生新 draft");
  });

  it("parseSchedule 拒绝非法 schedule，合法值原样通过", () => {
    assert.throws(() => parseSchedule(null), /object/);
    assert.throws(() => parseSchedule("daily"), /object/);
    assert.throws(() => parseSchedule({ mode: "weekly" }), /mode/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "hourly" }), /kind/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "daily" }), /time/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "daily", time: "9点" }), /time/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "daily", time: "9:5" }), /time/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "daily", time: "24:00" }), /range/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "daily", time: "12:60" }), /range/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "interval" }), /intervalMinutes/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "interval", intervalMinutes: 0 }), /intervalMinutes/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "interval", intervalMinutes: -5 }), /intervalMinutes/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "interval", intervalMinutes: 1.5 }), /intervalMinutes/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "once" }), /at/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "once", at: "tomorrow" }), /at/);
    // 过去时间戳会在下个 tick 立即触发并自禁用 → 校验期拒绝
    assert.throws(() => parseSchedule({ mode: "simple", kind: "once", at: Date.now() - 1000 }), /future/);
    assert.throws(() => parseSchedule({ mode: "simple", kind: "once", at: 0 }), /future/);
    assert.throws(() => parseSchedule({ mode: "cron" }), /expr/);
    assert.throws(() => parseSchedule({ mode: "cron", expr: "* * *" }), /cron/);
    assert.throws(() => parseSchedule({ mode: "cron", expr: "99 * * * *" }), /cron/);
    assert.throws(() => parseSchedule({ mode: "cron", expr: "0 0 31 2 *" }), /cron/);
    assert.deepEqual(
      parseSchedule({ mode: "simple", kind: "daily", time: "9:05" }),
      { mode: "simple", kind: "daily", time: "9:05" },
    );
    assert.deepEqual(
      parseSchedule({ mode: "simple", kind: "interval", intervalMinutes: 30 }),
      { mode: "simple", kind: "interval", intervalMinutes: 30 },
    );
    const at = Date.now() + 60_000;
    assert.deepEqual(
      parseSchedule({ mode: "simple", kind: "once", at }),
      { mode: "simple", kind: "once", at },
    );
    assert.deepEqual(
      parseSchedule({ mode: "cron", expr: "*/5 * * * *" }),
      { mode: "cron", expr: "*/5 * * * *" },
    );
  });
});

describe("precheckCheckId 免 AI 预检", () => {
  const mk = (precheck?: (t: ScheduledTask) => Promise<string | undefined>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sched-precheck-"));
    const store = new Store(dir);
    cleanupDirs.push(dir);
    cleanupStores.push(store);
    const triggered: string[] = [];
    const sched = new Scheduler(
      store,
      () => sched.persistTo(store),
      () => {},
      async (t) => { triggered.push(t.id); },
      precheck,
    );
    return { sched, triggered };
  };
  const due = (sched: Scheduler, over: Partial<ScheduledTask> = {}) => {
    const t = sched.create({
      name: "n", targetType: "room", targetId: "r1", targetName: "r",
      message: "m", schedule: { mode: "simple", kind: "interval", intervalMinutes: 5 },
      enabled: true, ...over,
    });
    t.nextRunAt = Date.now() - 1;
    return t;
  };
  const tickNow = (sched: Scheduler) =>
    (sched as unknown as { tick(): Promise<void> }).tick();

  it("预检返回原因 → 不触发不开回合，日志记 skipped，游标照常推进", async () => {
    const { sched, triggered } = mk(async () => "precheck exited_nonzero exit=1");
    const t = due(sched, { precheckCheckId: "repo-clean" });
    await tickNow(sched);
    assert.equal(triggered.length, 0, "预检拦截不得触发");
    const log = sched.listLogs(1)[0]!;
    assert.equal(log.skipped, "precheck exited_nonzero exit=1");
    assert.equal(log.success, true);
    assert.equal(log.error, null);
    assert.ok(t.lastRunAt !== null && t.nextRunAt !== null && t.nextRunAt > Date.now() - 1, "跳过不丢时间表游标");
  });

  it("预检放行（undefined）→ 正常触发，无 skipped 标记", async () => {
    const { sched, triggered } = mk(async () => undefined);
    due(sched, { precheckCheckId: "repo-clean" });
    await tickNow(sched);
    assert.equal(triggered.length, 1);
    assert.equal(sched.listLogs(1)[0]!.skipped, undefined);
  });

  it("无 precheckCheckId → 不咨询预检直接触发", async () => {
    let consulted = 0;
    const { sched, triggered } = mk(async () => { consulted++; return "nope"; });
    due(sched);
    await tickNow(sched);
    assert.equal(consulted, 0);
    assert.equal(triggered.length, 1);
  });

  it("预检自身抛错 → 按失败记录不吞", async () => {
    const { sched, triggered } = mk(async () => { throw new Error("runner boom"); });
    due(sched, { precheckCheckId: "x" });
    await tickNow(sched);
    assert.equal(triggered.length, 0);
    const log = sched.listLogs(1)[0]!;
    assert.equal(log.success, false);
    assert.ok(log.error?.includes("runner boom"));
  });
});
