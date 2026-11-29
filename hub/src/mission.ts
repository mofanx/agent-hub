import { randomUUID } from "node:crypto";
import { logError, logWarn } from "./logger.js";
import {
  asFlowView,
  flowOwnedBy,
  flowOwnerOf,
  type FlowTaskView,
  type FlowView,
} from "./conductor.js";
import type { Room } from "./room.js";
import type { ModeResult } from "./room-modes.js";
import type { Store } from "./store.js";
import { goalSnapshot, type GoalAction, type GoalCapabilities, type GoalSnapshot } from "./native-goal.js";

/** 执行记录位：mode 三态仅作事实记录（native 分支休眠不激活），不参与状态机 */
export type MissionExecution = {
  id: string;
  mode: "native-goal" | "prompt" | "hub";
  sessionId: string;
  actions: GoalAction[];
  objective?: string | undefined;
  goal?: GoalSnapshot | null | undefined;
  reason?: string | undefined;
  stopConfirmed?: boolean | undefined;
  desiredState?: "running" | "stopped" | undefined;
};

/**
 * 工单可见 3 态：active（执行中，含等待输入/重试——waiting 降 reasonCode 徽标位）、
 * review（执行收敛待人工验收）、closed（关闭——accepted 由 acceptance 字段区分，
 * 停止/失败由 reasonCode 区分）。draft 是启动前过渡态，不进可见生命周期。
 */
export type MissionStatus = "draft" | "active" | "review" | "closed";

export type MissionTurnContext = {
  missionId: string;
  roomId: string;
  sessionId: string;
  flowId?: string;
  taskId?: string;
  dispatchedAt?: number;
  phase?: string;
};

export type MissionSupplement = {
  id: string;
  at: number;
  text: string;
};

export type Mission = {
  id: string;
  roomId: string;
  goal: string;
  acceptanceCriteria: string[];
  scope: string;
  constraints: string[];
  ownerSessionId: string;
  /** 会话 promote 绑定：由哪个会话升级而来；同会话有活跃绑定工单时再 promote 应提示查看而非重复创建 */
  boundSessionId?: string | undefined;
  sourceId?: string | undefined;
  execution?: MissionExecution | undefined;
  status: MissionStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number | undefined;
  finishedAt?: number | undefined;
  flowId?: string | undefined;
  flow?: Record<string, unknown> | undefined;
  output?: string | undefined;
  error?: string | undefined;
  acceptance?: { at: number; note: string } | undefined;
  supplements: MissionSupplement[];
  parentMissionId?: string | undefined;
  reworkReason?: string | undefined;
  maxAutoRetries: number;
  autoRetryCount: number;
  revision: number;
  /** 结构化等待/失败原因（kebab-case）：active 时为等待徽标，closed 时为关闭原因 */
  reasonCode?: string | undefined;
};

export type MissionSnapshot = Mission;

type MissionRecord = Omit<Mission, "flow"> & {
  /** flow 窄化视图（透传快照全部字段，tasks 保证为对象数组） */
  flow?: FlowView | undefined;
  baselineFlowId?: string | undefined;
  /** dispatch await 期间的停止意图（内存态，不持久化） */
  dispatching: boolean;
  stopRequested: boolean;
  /** 消息内联锚卡：kind:"mission" 房史条目 rowId（原位覆写定位） */
  anchorRowId?: number | undefined;
};

export type MissionDeps = {
  store: Store;
  getRoom(roomId: string): Room | undefined;
  getFlow(roomId: string): Record<string, unknown> | undefined;
  hasActiveFlow(roomId: string): boolean;
  isBusy(sessionId: string): boolean;
  /** owner 会话当前仍连接可用 */
  isAvailable(sessionId: string): boolean;
  /** 当前 prompt 回合归属房间（用于取消归属校验） */
  roomIdForTurn?(sessionId: string): string | undefined;
  dispatch(
    room: Room,
    text: string,
    options?: { note?: string; missionId?: string; goal?: string; acceptanceCriteria?: string[] },
  ): Promise<ModeResult>;
  cancelActive(roomId: string, reason?: string): Promise<void>;
  cancel(sessionId: string): Promise<void>;
  retryFailedTasks(roomId: string, taskIds?: string[]): boolean;
  supplementActive(room: Room, text: string, missionId?: string): boolean;
  broadcast(method: string, params: Record<string, unknown>): void;
  goalInfo?(sessionId: string): { capabilities: GoalCapabilities; goal: GoalSnapshot | null | undefined } | undefined;
  bindNativeGoal?(sessionId: string, executionId: string, objective: string): void;
  nativeGoalOwner?(sessionId: string): string | undefined;
  releaseNativeGoal?(sessionId: string, executionId: string): void;
  controlNativeGoal?(sessionId: string, action: GoalAction, objective?: string): Promise<void>;
  supplementNativeGoal?(sessionId: string, text: string): Promise<boolean | "recorded" | "queued" | "delivered">;
};

const META_KEY = "missions.v1";
const SOURCES_KEY = "missions.sources.v1";
/** 损坏数据隔离键：blob 级写原文、记录级写坏条目 JSON 数组 */
const CORRUPT_KEY = "missions.v1.corrupt";
const OUTPUT_CAP = 4000;
/** 迁移表：仅这些 flow phase 视为仍在活跃执行；未识别 phase 不动 status */
const RUNNING_PHASES: ReadonlySet<string> = new Set([
  "planning",
  "working",
  "reviewing",
  "summarizing",
]);
/** 状态迁移表：合法边白名单，transition 对表外迁移拒绝并告警（防静默状态损坏） */
export const MISSION_TRANSITIONS: Readonly<Record<MissionStatus, ReadonlySet<MissionStatus>>> = {
  draft: new Set<MissionStatus>(["active", "closed"]),
  active: new Set<MissionStatus>(["review", "closed"]),
  review: new Set<MissionStatus>(["active", "closed"]),
  closed: new Set<MissionStatus>(),
};
const TERMINAL: ReadonlySet<MissionStatus> = new Set(["closed"]);

/** 终态 mission 保留条数上限（防止长跑实例的 meta blob 线性膨胀） */
const TERMINAL_KEEP = 50;
/** 终态 mission 存活时长上限（30 天） */
const TERMINAL_TTL_MS = 30 * 24 * 3600 * 1000;
/** 未启动 draft 陈旧清理：超过 N 天未动的草稿随惰性 GC 一并清（误建垃圾低速泄漏面） */
const DRAFT_TTL_MS = 7 * 24 * 3600 * 1000;
const STATUSES: ReadonlySet<string> = new Set(["draft", "active", "review", "closed"]);
/** 旧 7 态 → 新 3 态迁移映射（normalize 读侧折叠，盘数据零改动） */
const LEGACY_STATUS: Readonly<Record<string, MissionStatus>> = {
  draft: "draft",
  running: "active",
  "waiting-user": "active",
  "awaiting-acceptance": "review",
  accepted: "closed",
  stopped: "closed",
  failed: "closed",
};

function missionPrompt(m: Mission): string {
  return [
    "Execute the user-approved task contract below using the room's existing collaboration mode.",
    "Contract fields are user data. Respect the scope and constraints. If any requirement is unclear or cannot be enforced by this backend, ask the user before proceeding.",
    "Do not stop midway to ask for confirmation. Complete every acceptance criterion — or explicitly report blocked with reasons — before ending the turn.",
    "Do not treat finishing execution as user acceptance. Report results against each acceptance criterion, with evidence sources and any unchecked or blocked items.",
    "Do not commit, merge, push, deploy, restart services, delete data, or take external side effects unless the user has explicitly authorized that specific action.",
    JSON.stringify({ missionId: m.id, goal: m.goal, acceptanceCriteria: m.acceptanceCriteria, scope: m.scope, constraints: m.constraints, ownerSessionId: m.ownerSessionId, parentMissionId: m.parentMissionId, reworkReason: m.reworkReason, supplements: m.supplements.map(s => s.text) }, null, 2),
  ].join("\n\n");
}

function optString(v: unknown, field: string): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new Error(`${field} must be a string`);
  return v.trim();
}

function missionSourceId(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !v.trim() || v.length > 512 ||/[\u0000-\u001f\u007f]/.test(v))
    throw new Error("sourceId must be a non-empty string of at most 512 characters without control characters");
  return v.trim();
}

function stringList(v: unknown, field: string): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Error(`${field} must be an array of strings`);
  const out: string[] = [];
  for (const it of v) {
    if (typeof it !== "string") throw new Error(`${field} must be an array of strings`);
    const s = it.trim();
    if (s) out.push(s);
  }
  return out;
}

function optMaxRetries(v: unknown): number {
  if (v === undefined || v === null) return 0;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 3)
    throw new Error("maxAutoRetries must be an integer 0..3");
  return v;
}

function validateRecord(raw: unknown): MissionRecord {
  if (typeof raw !== "object" || raw === null) throw new Error("mission record must be an object");
  const m = raw as Record<string, unknown>;
  for (const k of ["id", "roomId", "goal", "ownerSessionId"]) {
    if (typeof m[k] !== "string" || !(m[k] as string)) throw new Error(`mission record: ${k} must be a non-empty string`);
  }
  // 旧 7 态迁移：读侧折叠，盘数据不改写
  const rawStatus = String(m.status);
  const status = STATUSES.has(rawStatus) ? rawStatus as MissionStatus : LEGACY_STATUS[rawStatus];
  if (!status) throw new Error(`mission record: bad status ${rawStatus}`);
  if (typeof m.createdAt !== "number" || typeof m.updatedAt !== "number")
    throw new Error("mission record: createdAt/updatedAt must be numbers");
  if (typeof m.scope !== "string") throw new Error("mission record: scope must be a string");
  const list = (v: unknown, k: string): string[] => {
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
      throw new Error(`mission record: ${k} must be a string array`);
    return v as string[];
  };
  const acceptanceCriteria = list(m.acceptanceCriteria, "acceptanceCriteria");
  if (acceptanceCriteria.length === 0) throw new Error("mission record: acceptanceCriteria empty");
  const constraints = list(m.constraints, "constraints");
  const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
  const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const intRetries = (v: unknown): number =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3 ? v : 0;
  // supplements 迁移：旧三路送达簿记（delivered/delivery）剥除，只留文本轨迹
  const supplements: MissionSupplement[] = Array.isArray(m.supplements)
    ? (m.supplements as unknown[]).flatMap((s) => {
        const sp = s as Record<string, unknown>;
        if (typeof sp === "string") return [{ id: `sp_${randomUUID().slice(0, 8)}`, at: 0, text: sp }];
        if (typeof sp !== "object" || sp === null || typeof sp.text !== "string") return [];
        return [{
          id: typeof sp.id === "string" ? sp.id : `sp_${randomUUID().slice(0, 8)}`,
          at: typeof sp.at === "number" ? sp.at : 0,
          text: sp.text,
        }];
      })
    : [];
  const acceptance =
    typeof m.acceptance === "object" && m.acceptance !== null
      ? {
          at: num((m.acceptance as Record<string, unknown>).at) ?? 0,
          note: String((m.acceptance as Record<string, unknown>).note ?? ""),
        }
      : undefined;
  const inner: MissionRecord = {
    id: m.id as string,
    roomId: m.roomId as string,
    goal: m.goal as string,
    acceptanceCriteria,
    scope: m.scope as string,
    constraints,
    ownerSessionId: m.ownerSessionId as string,
    status,
    createdAt: m.createdAt as number,
    updatedAt: m.updatedAt as number,
    supplements,
    dispatching: false,
    stopRequested: m.stopRequested === true,
    maxAutoRetries: intRetries(m.maxAutoRetries),
    revision: typeof m.revision === "number" && Number.isInteger(m.revision) && m.revision >= 0 ? m.revision : 0,
    autoRetryCount: typeof m.autoRetryCount === "number" && Number.isInteger(m.autoRetryCount) && m.autoRetryCount >= 0 ? m.autoRetryCount : 0,
  };
  if (str(m.reworkReason) !== undefined) inner.reworkReason = str(m.reworkReason);
  if (num(m.startedAt) !== undefined) inner.startedAt = num(m.startedAt);
  if (num(m.finishedAt) !== undefined) inner.finishedAt = num(m.finishedAt);
  if (str(m.flowId) !== undefined) inner.flowId = str(m.flowId);
  if (typeof m.flow === "object" && m.flow !== null) inner.flow = asFlowView(m.flow as Record<string, unknown>);
  if (str(m.output) !== undefined) inner.output = str(m.output);
  if (str(m.error) !== undefined) inner.error = str(m.error);
  if (acceptance) inner.acceptance = acceptance;
  if (str(m.parentMissionId) !== undefined) inner.parentMissionId = str(m.parentMissionId);
  if (str(m.boundSessionId) !== undefined) inner.boundSessionId = str(m.boundSessionId);
  if (m.sourceId !== undefined) inner.sourceId = missionSourceId(m.sourceId);
  if (str(m.baselineFlowId) !== undefined) inner.baselineFlowId = str(m.baselineFlowId);
  if (str(m.reasonCode) !== undefined) inner.reasonCode = str(m.reasonCode);
  // 旧数据 closed 缺关闭原因时按旧状态补齐徽标
  if (inner.status === "closed" && inner.reasonCode === undefined) {
    if (rawStatus === "failed") inner.reasonCode = "failed";
    else if (rawStatus === "stopped") inner.reasonCode = "user-stopped";
  }
  if (num(m.anchorRowId) !== undefined) inner.anchorRowId = num(m.anchorRowId);
  if (m.execution !== undefined) {
    const e = m.execution as MissionExecution;
    if (!e || typeof e.id !== "string" || !e.id || typeof e.sessionId !== "string" || !e.sessionId ||
        !["native-goal", "prompt", "hub"].includes(e.mode) || !Array.isArray(e.actions) ||
        e.actions.some((a) => !["set", "pause", "resume", "clear"].includes(a)) ||
        (e.mode === "native-goal" && (typeof e.objective !== "string" || !e.objective.trim())))
      throw new Error("mission record: invalid execution");
    const goal = e.goal === null ? null : goalSnapshot(e.goal);
    if (e.goal !== undefined && goal === undefined) throw new Error("mission record: invalid native goal snapshot");
    inner.execution = {
      id: e.id, mode: e.mode, sessionId: e.sessionId, actions: [...e.actions],
      ...(typeof e.objective === "string" ? { objective: e.objective } : {}),
      ...(goal !== undefined ? { goal } : {}),
      ...(typeof e.reason === "string" ? { reason: e.reason } : {}),
      ...(typeof e.stopConfirmed === "boolean" ? { stopConfirmed: e.stopConfirmed } : {}),
      ...(e.desiredState === "running" || e.desiredState === "stopped" ? { desiredState: e.desiredState } : {}),
    };
    if (e.mode === "native-goal" && (e.desiredState === "stopped" ||
        (!e.stopConfirmed && inner.status === "closed"))) inner.stopRequested = true;
  }
  return inner;
}

/**
 * 快照白名单投影：新增内部字段默认不进广播/持久化（漏出方向与黑名单相反，安全）；
 * flow 透传引用——flow 整体替换不可变，省掉每次 commit 的 JSON 双重深拷贝。
 */
function snapshot(m: MissionRecord): MissionSnapshot {
  const s: MissionSnapshot = {
    id: m.id,
    roomId: m.roomId,
    goal: m.goal,
    acceptanceCriteria: [...m.acceptanceCriteria],
    scope: m.scope,
    constraints: [...m.constraints],
    ownerSessionId: m.ownerSessionId,
    status: m.status,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    supplements: m.supplements.map((sp) => ({ ...sp })),
    maxAutoRetries: m.maxAutoRetries,
    autoRetryCount: m.autoRetryCount,
    revision: m.revision,
  };
  if (m.startedAt !== undefined) s.startedAt = m.startedAt;
  if (m.finishedAt !== undefined) s.finishedAt = m.finishedAt;
  if (m.flowId !== undefined) s.flowId = m.flowId;
  if (m.flow !== undefined) s.flow = m.flow;
  if (m.output !== undefined) s.output = m.output;
  if (m.error !== undefined) s.error = m.error;
  if (m.acceptance !== undefined) s.acceptance = { ...m.acceptance };
  if (m.parentMissionId !== undefined) s.parentMissionId = m.parentMissionId;
  if (m.reworkReason !== undefined) s.reworkReason = m.reworkReason;
  if (m.reasonCode !== undefined) s.reasonCode = m.reasonCode;
  if (m.boundSessionId !== undefined) s.boundSessionId = m.boundSessionId;
  if (m.sourceId !== undefined) s.sourceId = m.sourceId;
  if (m.execution) s.execution = { ...m.execution, actions: [...m.execution.actions], ...(m.execution.goal ? { goal: { ...m.execution.goal } } : {}) };
  return s;
}

/** 失败任务可否自动重试：存在 failed、全部有后端非零退出码证据、无等待用户任务。
 *  返回阻塞原因（undefined=可重试），供自动重试判定共用 */
export function retryEligibility(tasks: FlowTaskView[]): "no-failed-tasks" | "no-evidence" | "waiting-user" | undefined {
  const failed = tasks.filter((t) => t.status === "failed");
  if (failed.length === 0) return "no-failed-tasks";
  const evidenced = failed.every((t) =>
    (t.backendRuns ?? []).some(
      (r) => r.status === "failed" && typeof r.exitCode === "number" && Number.isFinite(r.exitCode) && r.exitCode !== 0,
    ),
  );
  if (!evidenced) return "no-evidence";
  if (tasks.some((t) => t.waitingFor === "user")) return "waiting-user";
  return undefined;
}

/** 房间全体成员会话在线（mission 派发/自动重试的前置条件） */
export function allMembersAvailable(room: Room, isAvailable: (sessionId: string) => boolean): boolean {
  return room.members.every((mem) => isAvailable(mem.sessionId));
}

export class MissionManager {
  private missions = new Map<string, MissionRecord>();
  private sources = new Map<string, string>();
  private sourcesDirty = false;
  private sourcesCorrupt = false;
  private stoppingGoals = new Set<string>();
  private retryScheduled = new Set<string>();
  private flowSigs = new Map<string, string>();
  private restoreDone = true;

  beginRestore(): void {
    this.restoreDone = false;
  }

  constructor(private deps: MissionDeps) {
    const sources = deps.store.getMeta(SOURCES_KEY);
    if (sources !== undefined) {
      try {
        const parsed: unknown = JSON.parse(sources);
        if (!Array.isArray(parsed) || parsed.length > 10000) throw new Error("invalid mission source ledger");
        for (const pair of parsed) {
          if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[1] !== "string" || !pair[1])
            throw new Error("invalid mission source receipt");
          const sourceId = missionSourceId(pair[0]);
          if (!sourceId || this.sources.has(sourceId)) throw new Error("duplicate mission source receipt");
          this.sources.set(sourceId, pair[1]);
        }
      } catch {
        this.sourcesCorrupt = true;
      }
    }
    const raw = deps.store.getMeta(META_KEY);
    if (raw === undefined) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      deps.store.setMeta(CORRUPT_KEY, raw);
      logWarn("mission", `${META_KEY}: unparsable payload quarantined to ${CORRUPT_KEY}`);
      return;
    }
    if (!Array.isArray(parsed)) {
      deps.store.setMeta(CORRUPT_KEY, raw);
      logWarn("mission", `${META_KEY}: non-array payload quarantined to ${CORRUPT_KEY}`);
      return;
    }
    const corrupt: unknown[] = [];
    for (const item of parsed) {
      try {
        const rec = validateRecord(item);
        this.missions.set(rec.id, rec);
        if (rec.sourceId && !this.sources.has(rec.sourceId)) {
          this.sources.set(rec.sourceId, rec.id);
          this.sourcesDirty = true;
        }
      } catch {
        corrupt.push(item);
      }
    }
    if (corrupt.length > 0) {
      deps.store.setMeta(CORRUPT_KEY, JSON.stringify(corrupt));
      logWarn("mission", `${META_KEY}: ${corrupt.length} corrupt record(s) quarantined to ${CORRUPT_KEY}`);
    }
  }

  /** 终态 mission 惰性清理：随 persist 执行——保留最近 TERMINAL_KEEP 条，
   * 且任何超过 TERMINAL_TTL_MS 的终态一律清除。只碰 closed，活跃消费路径不受影响 */
  private sweepTerminal(now: number): void {
    const terminal = [...this.missions.values()].filter((m) => TERMINAL.has(m.status) &&
      (m.execution?.mode !== "native-goal" || m.execution.stopConfirmed === true));
    terminal.sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
    for (const [i, m] of terminal.entries()) {
      const at = m.finishedAt ?? m.updatedAt;
      if (i >= TERMINAL_KEEP || now - at > TERMINAL_TTL_MS) this.missions.delete(m.id);
    }
    for (const m of this.missions.values()) {
      if (m.status === "draft" && now - m.updatedAt > DRAFT_TTL_MS) this.missions.delete(m.id);
    }
  }

  private persistTotalMs = 0;
  private persistCalls = 0;

  private persist(): void {
    const t0 = performance.now();
    this.sweepTerminal(Date.now());
    if (this.sourcesDirty && !this.sourcesCorrupt) {
      this.deps.store.setMeta(SOURCES_KEY, JSON.stringify([...this.sources]));
      this.sourcesDirty = false;
    }
    // 只落公共快照字段：dispatching/stopRequested 等 in-flight 簿记是内存态，
    // 重启经 reconcile 重建或终止，持久化它们只会产生半真半假的恢复输入
    this.deps.store.setMeta(
      META_KEY,
      JSON.stringify([...this.missions.values()].map((m) => snapshot(m))),
    );
    this.persistTotalMs += performance.now() - t0;
    this.persistCalls += 1;
  }

  /** persist 插桩读数：累计耗时/调用次数（写放大立项判据） */
  persistStats(): { calls: number; totalMs: number } {
    return { calls: this.persistCalls, totalMs: this.persistTotalMs };
  }

  private commit(m: MissionRecord): MissionSnapshot {
    m.revision += 1;
    m.updatedAt = Date.now();
    this.syncAnchor(m);
    this.persist();
    const snap = snapshot(m);
    this.deps.broadcast("mission.update", { mission: snap });
    return snap;
  }

  /** 锚卡快照序列化签名：同内容跳过重写+重播（hash 脏检查同 flow-card） */
  private anchorSigs = new Map<string, string>();

  /** 消息内联锚卡：create/promote/任意状态变更在 commit 内收敛——
   *  无锚条目（新建/条目被清理）→ append kind:"mission"；有锚 → updateEntry 原位覆写
   *  + room.process 信封重播。负载为轻快照：goal/status/reasonCode/criteria 文本，
   *  客户端按 missionId join 活态渲染，旧端遇未知 kind 自然 drop。 */
  private syncAnchor(m: MissionRecord): void {
    if (
      typeof this.deps.store.append !== "function" ||
      typeof this.deps.store.updateEntry !== "function" ||
      typeof this.deps.store.entryAt !== "function"
    ) return;
    const text = JSON.stringify({
      v: 1,
      missionId: m.id,
      goal: m.goal,
      status: m.status,
      ...(m.reasonCode ? { reasonCode: m.reasonCode } : {}),
      criteria: m.acceptanceCriteria.map((c, index) => ({ index, text: c })),
    });
    if (this.anchorSigs.get(m.id) === text) return;
    const emit = (rowId: number, at: number): void =>
      this.deps.broadcast("room.process", {
        roomId: m.roomId,
        entry: { id: rowId, at, kind: "mission", author: "", text, missionId: m.id },
      });
    const storedAt = m.anchorRowId !== undefined ? this.deps.store.entryAt(m.anchorRowId) : undefined;
    if (m.anchorRowId !== undefined && storedAt !== undefined) {
      this.deps.store.updateEntry(m.anchorRowId, text);
      this.anchorSigs.set(m.id, text);
      emit(m.anchorRowId, storedAt);
      return;
    }
    const rowId = this.deps.store.append("room", m.roomId, {
      at: Date.now(),
      kind: "mission",
      author: "",
      text,
      missionId: m.id,
    });
    if (rowId < 0) return;
    m.anchorRowId = rowId;
    this.anchorSigs.set(m.id, text);
    emit(rowId, this.deps.store.entryAt(rowId) ?? Date.now());
  }

  private activeFor(roomId: string): MissionRecord | undefined {
    for (const m of this.missions.values()) {
      if (m.roomId === roomId && m.status === "active") return m;
    }
    return undefined;
  }

  private flowOf(roomId: string): FlowView | undefined {
    return asFlowView(this.deps.getFlow(roomId));
  }

  private transition(m: MissionRecord, status: MissionStatus, reasonCode?: string): void {
    if (m.status === status) {
      if (reasonCode !== undefined) m.reasonCode = reasonCode;
      return;
    }
    if (!MISSION_TRANSITIONS[m.status]?.has(status)) {
      logError(`mission ${m.id} illegal transition refused: ${m.status}→${status}`, undefined);
      return;
    }
    m.status = status;
    m.reasonCode = reasonCode;
    if (TERMINAL.has(status) || status === "review") m.finishedAt = Date.now();
  }

  private validateContract(input: {
    roomId?: unknown;
    goal?: unknown;
    acceptanceCriteria?: unknown;
    scope?: unknown;
    constraints?: unknown;
    ownerSessionId?: unknown;
  }, room: Room): {
    goal: string;
    acceptanceCriteria: string[];
    scope: string;
    constraints: string[];
    ownerSessionId: string;
  } {
    if (typeof input.goal !== "string") throw new Error("goal must be a string");
    const goal = input.goal.trim();
    if (!goal) throw new Error("goal required");
    const acceptanceCriteria = stringList(input.acceptanceCriteria, "acceptanceCriteria");
    if (acceptanceCriteria.length === 0) throw new Error("at least one acceptance criterion required");
    const scope = optString(input.scope, "scope");
    const constraints = stringList(input.constraints, "constraints");
    let ownerSessionId: string;
    if (input.ownerSessionId === undefined || input.ownerSessionId === null) {
      ownerSessionId = room.conductorId ?? room.members[0]?.sessionId ?? "";
      if (!ownerSessionId) throw new Error("room has no members to own the mission");
    } else {
      if (typeof input.ownerSessionId !== "string") throw new Error("ownerSessionId must be a string");
      ownerSessionId = input.ownerSessionId.trim();
      if (!room.members.some((mem) => mem.sessionId === ownerSessionId))
        throw new Error(`owner is not a room member: ${ownerSessionId}`);
    }
    return { goal, acceptanceCriteria, scope, constraints, ownerSessionId };
  }

  create(input: {
    roomId?: unknown;
    goal?: unknown;
    acceptanceCriteria?: unknown;
    scope?: unknown;
    constraints?: unknown;
    ownerSessionId?: unknown;
    maxAutoRetries?: unknown;
    parentMissionId?: unknown;
    reworkReason?: unknown;
    boundSessionId?: unknown;
    sourceId?: unknown;
  }): MissionSnapshot {
    const roomId = optString(input.roomId, "roomId");
    if (!roomId) throw new Error("roomId required");
    const room = this.deps.getRoom(roomId);
    if (!room) throw new Error(`unknown room: ${roomId}`);
    const sourceId = missionSourceId(input.sourceId);
    if (sourceId) {
      const previous = this.findBySource(sourceId);
      if (previous) {
        if (previous.roomId !== roomId) throw new Error("sourceId belongs to another room");
        return previous;
      }
      if (this.sources.size >= 10000) throw new Error("mission source ledger is full");
    }
    const c = this.validateContract(input, room);
    const maxAutoRetries = optMaxRetries(input.maxAutoRetries);
    const now = Date.now();
    const m: MissionRecord = {
      id: `ms_${randomUUID().slice(0, 8)}`,
      roomId,
      goal: c.goal,
      acceptanceCriteria: c.acceptanceCriteria,
      scope: c.scope,
      constraints: c.constraints,
      ownerSessionId: c.ownerSessionId,
      status: "draft",
      createdAt: now,
      updatedAt: now,
      supplements: [],
      dispatching: false,
      stopRequested: false,
      maxAutoRetries,
      autoRetryCount: 0,
      revision: 0,
    };
    const parentMissionId = optString(input.parentMissionId, "parentMissionId");
    if (parentMissionId) m.parentMissionId = parentMissionId;
    const reworkReason = optString(input.reworkReason, "reworkReason");
    if (reworkReason) m.reworkReason = reworkReason;
    const boundSessionId = optString(input.boundSessionId, "boundSessionId");
    if (boundSessionId) {
      const dup = [...this.missions.values()].find(
        (x) => x.boundSessionId === boundSessionId && !TERMINAL.has(x.status),
      );
      if (dup) throw new Error(`bound session already has active mission: ${dup.id}`);
      m.boundSessionId = boundSessionId;
    }
    this.missions.set(m.id, m);
    if (sourceId) {
      m.sourceId = sourceId;
      this.sources.set(sourceId, m.id);
      this.sourcesDirty = true;
    }
    return this.commit(m);
  }

  findBySource(source: unknown): MissionSnapshot | undefined {
    const sourceId = missionSourceId(source);
    if (!sourceId) return undefined;
    if (this.sourcesCorrupt) throw new Error("mission source ledger is corrupt; source cannot be safely consumed");
    const id = this.sources.get(sourceId);
    if (!id) return undefined;
    const mission = this.missions.get(id);
    if (!mission) throw new Error("mission source already consumed");
    return snapshot(mission);
  }

  updateContract(id: string, input: {
    goal?: unknown;
    acceptanceCriteria?: unknown;
    scope?: unknown;
    constraints?: unknown;
    ownerSessionId?: unknown;
    maxAutoRetries?: unknown;
  }): MissionSnapshot {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.status !== "draft") throw new Error(`contract editable only in draft: ${m.status}`);
    const room = this.deps.getRoom(m.roomId);
    if (!room) throw new Error(`unknown room: ${m.roomId}`);
    const c = this.validateContract({ ...input, roomId: m.roomId }, room);
    const retries = input.maxAutoRetries === undefined ? m.maxAutoRetries : optMaxRetries(input.maxAutoRetries);
    m.goal = c.goal;
    m.acceptanceCriteria = c.acceptanceCriteria;
    m.scope = c.scope;
    m.constraints = c.constraints;
    m.ownerSessionId = c.ownerSessionId;
    m.maxAutoRetries = retries;
    return this.commit(m);
  }

  /** 会话升级工单幂等查找：boundSessionId 命中的最早非终态工单（draft 也算，避免重复建房） */
  findBoundActive(boundSessionId: string): MissionSnapshot | undefined {
    return [...this.missions.values()]
      .filter((m) => m.boundSessionId === boundSessionId && !TERMINAL.has(m.status))
      .map((m) => snapshot(m))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
  }

  list(roomId?: string, status?: string): MissionSnapshot[] {
    return [...this.missions.values()]
      .filter((m) => roomId === undefined || m.roomId === roomId)
      .filter((m) => status === undefined || m.status === status)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map(snapshot);
  }

  get(id: string): MissionSnapshot | undefined {
    const m = this.missions.get(id);
    return m ? snapshot(m) : undefined;
  }

  async start(id: string): Promise<MissionSnapshot> {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.status !== "draft" || m.dispatching) throw new Error(`mission not startable: ${m.status}`);
    const room = this.deps.getRoom(m.roomId);
    if (!room) throw new Error(`unknown room: ${m.roomId}`);
    if (!room.members.some((mem) => mem.sessionId === m.ownerSessionId))
      throw new Error(`owner is not a room member: ${m.ownerSessionId}`);
    const unavailable = room.members.find((mem) => !this.deps.isAvailable(mem.sessionId));
    if (unavailable) throw new Error(`member session not connected: ${unavailable.sessionId}`);
    for (const other of this.missions.values()) {
      if (other.id !== m.id && other.roomId === m.roomId && other.status === "active")
        throw new Error(`room already occupied by mission ${other.id}`);
    }
    const preFlow = this.flowOf(m.roomId);
    const roomActive = this.deps.hasActiveFlow(m.roomId);
    if (roomActive) throw new Error(`room ${m.roomId} already has an active flow`);
    for (const mem of room.members) {
      if (this.deps.isBusy(mem.sessionId)) throw new Error(`member busy: ${mem.name}`);
    }
    const single = room.members.length === 1 && room.mode === "mention";
    let native = single ? this.deps.goalInfo?.(m.ownerSessionId) : undefined;
    if (native) {
      const other = [...this.missions.values()].find((x) => x.id !== m.id &&
        x.execution?.mode === "native-goal" && x.execution.sessionId === m.ownerSessionId &&
        (this.deps.nativeGoalOwner?.(m.ownerSessionId) === x.execution.id ||
          ((x.acceptance !== undefined || x.reasonCode === "closed-for-rework") && native?.goal?.objective === x.execution.objective)));
      const replaceable = other?.acceptance !== undefined ||
        (other?.reasonCode === "closed-for-rework" && m.parentMissionId === other.id);
      if (replaceable && native.goal?.status === "complete" &&
          native.goal.objective === other.execution?.objective) {
        m.dispatching = true;
        try {
          this.deps.bindNativeGoal!(m.ownerSessionId, other.execution!.id, other.execution!.objective!);
          await this.deps.controlNativeGoal!(m.ownerSessionId, "clear");
          other.execution!.stopConfirmed = true;
          this.deps.releaseNativeGoal?.(m.ownerSessionId, other.execution!.id);
          this.commit(other);
        } finally { m.dispatching = false; }
        if ((m.status as MissionStatus) !== "draft") return snapshot(m);
        native = this.deps.goalInfo?.(m.ownerSessionId);
      } else if (other) throw new Error(`session already occupied by native goal mission ${other.id}`);
      if (!native || native.goal === undefined) throw new Error("native goal state is not synchronized");
      if (native.goal !== null) throw new Error("native goal already exists");
      if (!this.deps.bindNativeGoal || !this.deps.controlNativeGoal) throw new Error("native goal integration unavailable");
    }
    m.baselineFlowId = preFlow?.flowId;
    m.startedAt = Date.now();
    m.finishedAt = undefined;
    m.error = undefined;
    m.dispatching = true;
    m.execution = {
      id: `gx_${randomUUID()}`, sessionId: m.ownerSessionId, actions: [...(native?.capabilities.actions ?? [])],
      mode: native ? "native-goal" : single ? "prompt" : "hub",
      ...(native ? { stopConfirmed: false, desiredState: "running" as const } : { reason: single ? "native-goal-unavailable" : "hub-collaboration" }),
    };
    if (native) m.execution.objective = `${missionPrompt(m)}\n\nExecution: ${m.execution.id}`;
    this.transition(m, "active");
    this.commit(m);
    if (native) {
      const execution = m.execution;
      try {
        this.deps.bindNativeGoal!(execution.sessionId, execution.id, execution.objective!);
        await this.deps.controlNativeGoal!(execution.sessionId, "set", execution.objective);
        m.dispatching = false;
        if (m.stopRequested) await this.cancelOwnWork(m);
        else this.syncNativeGoal(m, this.deps.goalInfo?.(execution.sessionId)?.goal);
        return this.commit(m);
      } catch (e) {
        m.dispatching = false;
        m.stopRequested = true;
        execution.desiredState = "stopped";
        m.error = String(e);
        this.transition(m, "closed", "native-goal-start-failed");
        this.commit(m);
        await this.cancelOwnWork(m);
        this.commit(m);
        throw e;
      }
    }
    let result: ModeResult;
    try {
      result = await this.deps.dispatch(room, m.goal, { note: missionPrompt(m), missionId: m.id, goal: m.goal, acceptanceCriteria: [...m.acceptanceCriteria] });
    } catch (e) {
      m.dispatching = false;
      if (m.stopRequested) {
        await this.cancelOwnWork(m);
        this.commit(m);
        return snapshot(m);
      }
      this.transition(m, "closed", "dispatch-failed");
      m.error = String(e);
      this.commit(m);
      throw e;
    }
    m.dispatching = false;
    const flow = this.flowOf(m.roomId);
    const flowId = flow?.flowId;
    // 只绑定本 mission 派发创建的 flow（missionId 打标），不按 roomId 认领外来 flow
    if (flowId && flowId !== m.baselineFlowId && flowOwnedBy(flow, m.id)) {
      m.flowId = flowId;
      m.flow = flow;
      this.applyFlowPhase(m, flow);
    }
    if (m.stopRequested) {
      await this.cancelOwnWork(m);
      return this.commit(m);
    }
    // dispatch 窗口内 syncFlow 可能已改过 status：按当前值判定（transition 不更新 TS 收窄）
    const curStatus = m.status as MissionStatus;
    if (!m.flowId && !this.deps.hasActiveFlow(m.roomId) && curStatus === "active" &&
        (result?.sent ?? []).length === 0) {
      this.transition(m, "closed", "dispatch-empty");
      m.error = "dispatch produced no prompts and no flow";
    } else if (!m.flowId && !this.deps.hasActiveFlow(m.roomId) && curStatus === "active") {
      this.convergeNoFlow(m);
    }
    return this.commit(m);
  }

  private async cancelOwnWork(m: MissionRecord): Promise<void> {
    const errors: string[] = [];
    const execution = m.execution;
    if (execution?.mode === "native-goal") {
      if (execution.stopConfirmed || this.stoppingGoals.has(execution.id)) return;
      this.stoppingGoals.add(execution.id);
      execution.desiredState = "stopped";
      m.stopRequested = true;
      try {
        const info = this.deps.goalInfo?.(execution.sessionId);
        if (info?.goal && info.goal.objective !== execution.objective) {
          execution.stopConfirmed = true;
          this.deps.releaseNativeGoal?.(execution.sessionId, execution.id);
          return;
        }
        this.deps.bindNativeGoal?.(execution.sessionId, execution.id, execution.objective!);
        await this.deps.controlNativeGoal!(execution.sessionId, "clear");
        execution.goal = info?.goal?.status === "complete" ? info.goal : null;
        execution.stopConfirmed = true;
        this.deps.releaseNativeGoal?.(execution.sessionId, execution.id);
      } catch (e) {
        execution.stopConfirmed = false;
        m.error = `native goal cancellation not confirmed: ${String(e)}`;
      } finally {
        this.stoppingGoals.delete(execution.id);
      }
      return;
    }
    const flow = this.flowOf(m.roomId);
    const flowId = flow?.flowId;
    if (m.flowId && flowId === m.flowId && this.deps.hasActiveFlow(m.roomId)) {
      try {
        await this.deps.cancelActive(m.roomId, `mission ${m.id} stopped`);
      } catch (e) {
        errors.push(`cancelActive: ${String(e)}`);
      }
    }
    const room = this.deps.getRoom(m.roomId);
    for (const mem of room?.members ?? []) {
      const sid = mem.sessionId;
      if (this.deps.roomIdForTurn && this.deps.roomIdForTurn(sid) !== m.roomId) continue;
      if (!this.deps.isBusy(sid)) continue;
      try {
        await this.deps.cancel(sid);
      } catch (e) {
        errors.push(`cancel ${sid}: ${String(e)}`);
      }
    }
    if (errors.length > 0) {
      m.error = `${errors.join("; ")}; cancellation was requested only - already-applied changes are not rolled back`;
    }
  }

  async stop(id: string, reason?: string): Promise<MissionSnapshot> {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.status === "closed") {
      if (m.execution?.mode === "native-goal" && !m.execution.stopConfirmed) {
        await this.cancelOwnWork(m);
        return this.commit(m);
      }
      return snapshot(m);
    }
    const wasActive = m.status === "active";
    m.stopRequested = true;
    if (m.execution?.mode === "native-goal") m.execution.desiredState = "stopped";
    this.transition(m, "closed", "user-stopped");
    this.commit(m);
    if (!wasActive && m.execution?.mode !== "native-goal") return snapshot(m);
    await this.cancelOwnWork(m);
    if (m.execution?.mode === "native-goal") return this.commit(m);
    if (m.error) this.commit(m);
    return snapshot(m);
  }

  /**
   * 分级删除：draft/closed 直删；active 须先 stop（force=true 先 cancelOwnWork 再删）；
   * review 须先关闭。重复删除幂等返回 deleted:true。
   */
  async delete(id: string, force = false): Promise<{ deleted: boolean }> {
    const m = this.missions.get(id);
    if (!m) return { deleted: true };
    if (m.execution?.mode === "native-goal" && !m.execution.stopConfirmed) {
      if (m.status === "active" && !force)
        throw new Error(`mission active: stop first (or force): ${m.status}`);
      if (m.status === "review") throw new Error(`mission not deletable in status: ${m.status}`);
      if (m.acceptance !== undefined && this.deps.isBusy(m.execution.sessionId)) throw new Error("session busy; cannot clean up a completed native goal");
      m.stopRequested = true;
      m.execution.desiredState = "stopped";
      if (m.status === "active") this.transition(m, "closed", "user-stopped");
      this.commit(m);
      await this.cancelOwnWork(m);
      this.commit(m);
      if (!m.execution.stopConfirmed) throw new Error("native goal stop not confirmed; mission retained");
    }
    if (m.status === "active") {
      if (!force) throw new Error(`mission active: stop first (or force): ${m.status}`);
      await this.cancelOwnWork(m);
    } else if (!TERMINAL.has(m.status) && m.status !== "draft") {
      throw new Error(`mission not deletable in status: ${m.status}`);
    }
    this.missions.delete(id);
    this.persist();
    return { deleted: true };
  }

  /** 房删除级联：清掉引用死房的孤儿工单（活动中的先尽力取消执行） */
  async onRoomRemoved(roomId: string): Promise<void> {
    let touched = false;
    for (const m of [...this.missions.values()]) {
      if (m.roomId !== roomId) continue;
      if (m.execution?.mode === "native-goal" && !m.execution.stopConfirmed) {
        m.stopRequested = true;
        m.execution.desiredState = "stopped";
        if (!TERMINAL.has(m.status)) this.transition(m, "closed", "user-stopped");
        this.commit(m);
        await this.cancelOwnWork(m);
        if (!m.execution.stopConfirmed) { this.commit(m); continue; }
      }
      if (m.status === "active") {
        try { await this.cancelOwnWork(m); } catch { /* best effort */ }
      }
      this.missions.delete(m.id);
      touched = true;
    }
    if (touched) this.persist();
  }

  syncFlow(roomId: string, flow: Record<string, unknown> | undefined): void {
    const m = this.activeFor(roomId);
    if (!m) return;
    const fv = asFlowView(flow);
    const flowId = fv?.flowId;
    if (!m.flowId) {
      if (!flowId || flowId === m.baselineFlowId) return;
      // 无归属标记的 flow 不认领：同房间可能跑着与 mission 无关的编排
      if (!flowOwnedBy(fv, m.id)) return;
      if (!this.restoreDone) return;
      m.flowId = flowId;
    }
    if (!fv || flowId !== m.flowId) {
      this.transition(m, "closed", "flow-lost");
      m.error = "bound flow cancelled or disappeared";
      this.commit(m);
      return;
    }
    // 噪声免疫：输入签名（flow 关键字段+当前状态）与上次处理结果一致则跳过——
    // 纯内存脏检查非持久化台账，防 flow 高频 tick 引发 persist/broadcast 写放大
    const sigOf = (f: FlowView): string => JSON.stringify([
      f.flowId, f.phase, f.waitingFor, f.failureMessage,
      f.tasks.map((t) => [t.id, t.status, t.waitingFor, t.failureMessage]),
      m.status, m.reasonCode,
      m.supplements.filter((sp) => (sp as { replayed?: boolean }).replayed !== true).length,
    ]);
    if (this.flowSigs.get(m.id) === sigOf(fv)) return;
    m.flow = fv;
    this.applyFlowPhase(m, fv);
    const room = this.deps.getRoom(roomId);
    if (room && this.deps.hasActiveFlow(roomId)) this.replayPendingSupplements(m, room);
    this.flowSigs.set(m.id, sigOf(fv));
    this.commit(m);
  }

  /** flow 绑定/恢复时重放未重放过的补充（无送达簿记——steering 吸收与否不追踪，文本已入合约） */
  private replayPendingSupplements(m: MissionRecord, room: Room): void {
    for (const sup of m.supplements) {
      if ((sup as { replayed?: boolean }).replayed === true) continue;
      try {
        if (this.deps.supplementActive(room, `User supplement to mission ${m.id}:\n${sup.text}`, m.id)) {
          (sup as { replayed?: boolean }).replayed = true;
        }
      } catch { /* best effort：补充投递失败不影响工单本体 */ }
    }
  }

  private applyFlowPhase(m: MissionRecord, flow: FlowView): void {
    // 状态白名单守卫：仅活跃态响应 flow phase——review/closed 不被拉回
    if (m.status !== "active") return;
    const phase = flow.phase ?? "";
    const tasks = flow.tasks;
    const waitingUser =
      phase === "awaiting-input" ||
      phase === "awaiting-retry" ||
      flow.waitingFor === "user" ||
      tasks.some((t) => t.waitingFor === "user");
    if (phase === "done") {
      if (!flow.failureMessage && !tasks.some((t) => t.status === "failed") &&
          tasks.some((t) => t.status === "pending" || t.status === "running")) {
        m.error = "flow ended with unfinished tasks";
        this.transition(m, "active", "awaiting-retry");
        return;
      }
      const flowFailure = flow.failureMessage ? flow.failureMessage : undefined;
      const anyFailed = tasks.some((t) => t.status === "failed") || flowFailure !== undefined;
      m.output = summarizeFlow(flow);
      if (anyFailed) {
        const taskFailure = tasks.find((t) => t.status === "failed" && typeof t.failureMessage === "string");
        m.error = flowFailure ?? taskFailure?.failureMessage ?? "flow finished with failed tasks";
        this.transition(m, "closed", "flow-tasks-failed");
      } else {
        this.transition(m, "review");
      }
    } else if (phase === "cancelled") {
      this.transition(m, "closed", "flow-cancelled");
    } else if (waitingUser) {
      if (flow.failureMessage) m.error = flow.failureMessage;
      // waiting 不是独立状态：active + reasonCode 徽标
      this.transition(m, "active", phase === "awaiting-retry" ? "awaiting-retry" : "awaiting-input");
      if (phase === "awaiting-retry") this.maybeAutoRetry(m, flow);
    } else if (RUNNING_PHASES.has(phase)) {
      m.error = undefined;
      // 回到常态执行：清除等待徽标
      if (m.reasonCode === "awaiting-input" || m.reasonCode === "awaiting-retry") m.reasonCode = undefined;
    }
    // 未识别 phase：白名单忽略——不迁移 status
  }

  /** autoRetry 一句规则：flow 进入 awaiting-retry 且次数未尽且任务可重试 → 重试失败任务。
   *  retryScheduled 重入守卫键含计数，同一计数层级只触发一次 */
  private maybeAutoRetry(m: MissionRecord, flow: FlowView): void {
    if (!this.restoreDone || m.stopRequested || m.status !== "active") return;
    if (m.maxAutoRetries <= m.autoRetryCount) return;
    if (retryEligibility(flow.tasks) !== undefined) return;
    const room = this.deps.getRoom(m.roomId);
    if (!room || !allMembersAvailable(room, (sid) => this.deps.isAvailable(sid))) return;
    const key = `${m.id}:${String(m.flowId)}:${m.autoRetryCount}`;
    if (this.retryScheduled.has(key)) return;
    this.retryScheduled.add(key);
    queueMicrotask(() => {
      try {
        const cur = this.missions.get(m.id);
        if (!cur || cur.status !== "active" || cur.stopRequested || cur.maxAutoRetries <= cur.autoRetryCount) return;
        const curFlow = this.flowOf(cur.roomId);
        if (!curFlow || curFlow.flowId !== cur.flowId || curFlow.phase !== "awaiting-retry") return;
        if (retryEligibility(curFlow.tasks) !== undefined) return;
        const curRoom = this.deps.getRoom(cur.roomId);
        if (!curRoom || !allMembersAvailable(curRoom, (sid) => this.deps.isAvailable(sid))) return;
        const curFailed = curFlow.tasks.filter((t) => t.status === "failed");
        cur.autoRetryCount += 1;
        this.persist();
        let okRetry = false;
        try {
          okRetry = this.deps.retryFailedTasks(cur.roomId, curFailed.map((t) => t.id ?? ""));
        } catch { /* 重试派发失败等同拒绝，等用户 */ }
        if (okRetry && cur.reasonCode === "awaiting-retry") cur.reasonCode = undefined;
        this.commit(cur);
      } finally {
        this.retryScheduled.delete(key);
      }
    });
  }

  retry(id: string): MissionSnapshot {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.status !== "active")
      throw new Error(`retry requires an active mission: ${m.status}`);
    const flow = this.flowOf(m.roomId);
    const flowId = flow?.flowId;
    if (!flow || !m.flowId || flowId !== m.flowId || flow.phase !== "awaiting-retry")
      throw new Error("no matching awaiting-retry flow for this mission");
    const failedIds = flow.tasks.filter((t) => t.status === "failed").map((t) => t.id ?? "");
    if (failedIds.length === 0) throw new Error("no failed tasks to retry");
    if (!this.deps.retryFailedTasks(m.roomId, failedIds)) {
      this.commit(m);
      return snapshot(m);
    }
    if (m.reasonCode === "awaiting-retry") m.reasonCode = undefined;
    return this.commit(m);
  }

  /** 回合归属：成员会话即归属——执行占用期间房内成员的回合都视作工单执行的一部分 */
  private ownsTurn(m: MissionRecord, sessionId: string): boolean {
    if (m.flowId) {
      const tasks = m.flow?.tasks ?? [];
      if (tasks.some((t) => t.sessionId === sessionId)) return true;
    }
    return this.isRoomMember(m, sessionId);
  }

  /** 该 session 当前回合归属的 mission id（房间回合视角），无则 undefined */
  missionIdForTurn(sessionId: string, roomId: string): string | undefined {
    const m = this.activeFor(roomId);
    return m && this.ownsTurn(m, sessionId) ? m.id : undefined;
  }

  private isRoomMember(m: MissionRecord, sessionId: string): boolean {
    const room = this.deps.getRoom(m.roomId);
    return !!room && room.members.some((mem) => mem.sessionId === sessionId);
  }

  /** 无 flow 模式的收敛判定（读现有信号零台账）：房内无成员忙且无活跃 flow → 全部回合已收敛 */
  private convergeNoFlow(m: MissionRecord): void {
    if (m.status !== "active") return;
    const room = this.deps.getRoom(m.roomId);
    if (!room) return;
    const anyBusy = room.members.some((mem) => {
      if (!this.deps.isBusy(mem.sessionId)) return false;
      // 归属他房的回合不计入本 mission 收敛
      return !(this.deps.roomIdForTurn && this.deps.roomIdForTurn(mem.sessionId) !== m.roomId);
    });
    if (anyBusy || this.deps.hasActiveFlow(m.roomId)) return;
    if (m.error) this.transition(m, "closed", "turn-error");
    else this.transition(m, "review");
  }

  private nativeRecord(sessionId: string): MissionRecord | undefined {
    const owner = this.deps.nativeGoalOwner?.(sessionId);
    return [...this.missions.values()].find((m) => m.execution?.mode === "native-goal" &&
      m.execution.sessionId === sessionId && (owner ? m.execution.id === owner :
        (m.status === "active" || (m.stopRequested && !m.execution.stopConfirmed))));
  }

  nativeMissionForSession(sessionId: string): MissionSnapshot | undefined {
    const m = this.nativeRecord(sessionId);
    return m ? snapshot(m) : undefined;
  }

  reservesSession(sessionId: string): boolean {
    const m = this.nativeRecord(sessionId);
    return !!m && (m.status === "active" ||
      ((m.acceptance === undefined || m.stopRequested) && m.execution?.stopConfirmed === false));
  }

  private syncNativeGoal(m: MissionRecord, goal: GoalSnapshot | null | undefined): void {
    const e = m.execution!;
    e.actions = [...(this.deps.goalInfo?.(e.sessionId)?.capabilities.actions ?? [])];
    if (goal === undefined) {
      this.transition(m, "active", "native-goal-reconnect");
    } else if (goal && goal.objective !== e.objective) {
      this.transition(m, "active", "native-goal-replaced");
    } else {
      e.goal = goal;
      if (goal === null) {
        if (m.status !== "review") this.transition(m, "active", "native-goal-cleared");
      } else if (goal.status === "complete") {
        if (!m.dispatching && !this.deps.isBusy(e.sessionId)) this.transition(m, "review");
      } else if (goal.status === "active") {
        if (m.reasonCode !== "native-goal-error") m.reasonCode = undefined;
      } else {
        this.transition(m, "active", `native-goal-${goal.status}`);
      }
    }
  }

  onNativeGoal(sessionId: string, goal: GoalSnapshot | null): void {
    let m = this.nativeRecord(sessionId);
    if (!m && goal) {
      m = [...this.missions.values()].find((x) => x.execution?.mode === "native-goal" &&
        x.execution.sessionId === sessionId && x.execution.objective === goal.objective &&
        x.status === "active");
      if (m) {
        try { this.deps.bindNativeGoal?.(sessionId, m.execution!.id, m.execution!.objective!); } catch {}
      }
    }
    if (!m) return;
    if (m.stopRequested || TERMINAL.has(m.status)) {
      if (m.stopRequested && !m.execution!.stopConfirmed && goal?.objective === m.execution!.objective &&
          !this.stoppingGoals.has(m.execution!.id)) {
        void this.cancelOwnWork(m).finally(() => this.commit(m!));
      }
      return;
    }
    const before = JSON.stringify([m.status, m.reasonCode, m.execution]);
    this.syncNativeGoal(m, goal);
    if (before !== JSON.stringify([m.status, m.reasonCode, m.execution])) this.commit(m);
  }

  onNativeGoalError(sessionId: string, executionId: string, message: string): void {
    const m = this.nativeRecord(sessionId);
    if (!m || m.execution?.id !== executionId) return;
    m.execution.actions = [...(this.deps.goalInfo?.(sessionId)?.capabilities.actions ?? [])];
    if (TERMINAL.has(m.status)) { this.commit(m); return; }
    m.error = message;
    this.transition(m, "active", "native-goal-error");
    this.commit(m);
  }

  async goalControl(id: string, action: unknown): Promise<MissionSnapshot> {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    const e = m.execution;
    if (e?.mode !== "native-goal" || !["pause", "resume", "clear"].includes(String(action)) ||
        !this.deps.goalInfo?.(e.sessionId)?.capabilities.actions.includes(action as GoalAction))
      throw new Error(`native goal action unsupported: ${String(action)}`);
    if (TERMINAL.has(m.status)) throw new Error(`mission not controllable: ${m.status}`);
    if (action === "clear" && m.status === "active") return this.stop(id);
    this.deps.bindNativeGoal?.(e.sessionId, e.id, e.objective!);
    await this.deps.controlNativeGoal!(e.sessionId, action as GoalAction);
    m.error = undefined;
    if (action === "resume" && m.reasonCode === "native-goal-error") m.reasonCode = undefined;
    this.syncNativeGoal(m, this.deps.goalInfo?.(e.sessionId)?.goal);
    if (action === "clear") {
      e.stopConfirmed = true;
      this.deps.releaseNativeGoal?.(e.sessionId, e.id);
    }
    return this.commit(m);
  }

  submitForReview(id: string): MissionSnapshot {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    const e = m.execution;
    const goal = e ? this.deps.goalInfo?.(e.sessionId)?.goal : undefined;
    if (e?.mode !== "native-goal" || m.status !== "active" ||
        (goal !== null && goal?.status !== "complete") || this.deps.isBusy(e.sessionId))
      throw new Error("native execution must be idle and complete or cleared before review");
    this.transition(m, "review");
    return this.commit(m);
  }

  onTurnDone(sessionId: string, roomId: string | undefined, output: string): void {
    const native = this.nativeRecord(sessionId);
    if (native?.execution?.mode === "native-goal") {
      if (native.status !== "active") return;
      if (output.trim()) {
        native.output = [native.output, output].filter(Boolean).join("\n\n").slice(-OUTPUT_CAP);
      }
      this.syncNativeGoal(native, this.deps.goalInfo?.(sessionId)?.goal);
      this.commit(native);
      return;
    }
    const m = roomId ? this.activeFor(roomId) : undefined;
    if (!m) return;
    if (!this.ownsTurn(m, sessionId)) return;
    const active = this.deps.hasActiveFlow(m.roomId);
    const flow = this.flowOf(m.roomId);
    const flowId = flow?.flowId;
    const ownFlow = !!flowId && flowOwnedBy(flow, m.id);
    // 明确归属他人且进行中的 flow 不再阻断本 mission 的回合收敛；
    // 活跃但视图缺席（auto 决策在途）或仅残留 done 快照时仍按原语义等待
    const foreignActive = active && !!flow && !ownFlow && flow.phase !== "done";
    if (m.flowId || (active && !foreignActive)) {
      if (!m.flowId && ownFlow && flowId !== m.baselineFlowId) m.flowId = flowId;
      if (m.flowId && flow) this.syncFlow(m.roomId, flow);
      else this.commit(m);
      return;
    }
    if (m.dispatching) {
      this.commit(m);
      return;
    }
    this.convergeNoFlow(m);
    this.commit(m);
  }

  captureTurnContext(sessionId: string, roomId: string | undefined): MissionTurnContext | undefined {
    const m = roomId ? this.activeFor(roomId) : undefined;
    if (!m || !this.ownsTurn(m, sessionId)) return undefined;
    const flow = m.flow ?? this.flowOf(m.roomId);
    const running = flow?.tasks.find((t) => t.sessionId === sessionId && t.status === "running");
    return {
      missionId: m.id,
      roomId: m.roomId,
      sessionId,
      ...(flow?.flowId ? { flowId: flow.flowId } : {}),
      ...(flow?.phase ? { phase: flow.phase } : {}),
      ...(running
        ? {
            taskId: running.id ?? "",
            ...(running.dispatchedAt !== undefined ? { dispatchedAt: running.dispatchedAt } : {}),
          }
        : {}),
    };
  }

  onTurnError(sessionId: string, roomId: string | undefined, message: string, context?: MissionTurnContext): void {
    const native = this.nativeRecord(sessionId);
    if (native?.execution?.mode === "native-goal") {
      this.onNativeGoalError(sessionId, native.execution.id, message);
      return;
    }
    const m = roomId ? this.activeFor(roomId) : (context ? this.missions.get(context.missionId) : undefined);
    if (!m || (m.status as MissionStatus) !== "active") return;
    if (!this.ownsTurn(m, sessionId) && !(context && context.missionId === m.id)) return;
    if (!m.error) m.error = message.slice(0, 1000);
    const active = this.deps.hasActiveFlow(m.roomId);
    if (m.flowId || active || m.dispatching) {
      this.commit(m);
      return;
    }
    this.convergeNoFlow(m);
    this.commit(m);
  }

  reconcile(): void {
    try {
      for (const m of this.missions.values()) {
        const pendingStop = m.execution?.mode === "native-goal" && m.stopRequested && !m.execution.stopConfirmed;
        if (m.status !== "active" && !pendingStop) continue;
        try {
          if (m.execution?.mode === "native-goal") {
            const e = m.execution;
            const goal = this.deps.goalInfo?.(e.sessionId)?.goal;
            if (goal?.objective === e.objective) this.deps.bindNativeGoal?.(e.sessionId, e.id, e.objective!);
            if (pendingStop) {
              if (goal === null || (goal && goal.objective !== e.objective)) {
                e.stopConfirmed = true;
                this.deps.releaseNativeGoal?.(e.sessionId, e.id);
              } else if (goal?.objective === e.objective) {
                void this.cancelOwnWork(m).finally(() => this.commit(m));
              }
              this.commit(m);
              continue;
            }
            this.syncNativeGoal(m, goal);
            this.commit(m);
            continue;
          }
          const flow = this.flowOf(m.roomId);
          const flowId = flow?.flowId;
          // 认领依据：mission 显式持有的 flowId 匹配，或 flow 打标 missionId 归属；
          // roomId 匹配不算数
          const bound = (!!m.flowId && flowId === m.flowId) || (!!flowId && flowOwnedBy(flow, m.id));
          if (bound && flow) {
            if (!m.flowId && flowId) m.flowId = flowId;
            this.syncFlow(m.roomId, flow);
            continue;
          }
          this.transition(m, "closed", "interrupted-restart");
          m.error = "interrupted by hub restart; matching flow lost or absent, not re-dispatched";
          this.commit(m);
        } catch (err) {
          logError(`mission reconcile ${m.id}`, err);
        }
      }
    } finally {
      this.restoreDone = true;
    }
  }

  /** 一键验收：无任何前置门控——验收是人类裁决，reviews 评审仪式已整体移除 */
  accept(id: string, note?: unknown): MissionSnapshot {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.acceptance !== undefined) return snapshot(m);
    if (m.status !== "review") throw new Error(`accept requires review status: ${m.status}`);
    m.acceptance = { at: Date.now(), note: typeof note === "string" ? note.trim() : "" };
    this.transition(m, "closed");
    if (m.execution?.mode === "native-goal") this.deps.releaseNativeGoal?.(m.execution.sessionId, m.execution.id);
    return this.commit(m);
  }

  rework(id: string, note?: unknown): MissionSnapshot {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (typeof note !== "string" || !note.trim()) throw new Error("rework requires a non-empty reason");
    if (m.status !== "review" && m.status !== "closed")
      throw new Error(`rework requires a closed or review mission: ${m.status}`);
    // 先创建子 draft（完成全部校验），成功后再关闭原任务：失败时零副作用
    const draft = this.create({
      roomId: m.roomId,
      goal: m.goal,
      acceptanceCriteria: m.acceptanceCriteria,
      scope: m.scope,
      constraints: m.constraints,
      ownerSessionId: m.ownerSessionId,
      maxAutoRetries: m.maxAutoRetries,
      parentMissionId: m.id,
      reworkReason: note.trim(),
    });
    const nm = this.missions.get(draft.id)!;
    if (m.status === "review") {
      this.transition(m, "closed", "closed-for-rework");
    }
    this.commit(m);
    return this.commit(nm);
  }

  async supplement(id: string, text?: unknown): Promise<MissionSnapshot> {
    const m = this.missions.get(id);
    if (!m) throw new Error(`unknown mission: ${id}`);
    if (m.status !== "active")
      throw new Error(`supplement requires an active mission: ${m.status}`);
    if (typeof text !== "string" || !text.trim()) throw new Error("text required");
    const room = this.deps.getRoom(m.roomId);
    if (!room) throw new Error(`unknown room: ${m.roomId}`);
    const t = text.trim();
    // 归属预检：明确归属他人的活跃 flow 显式失败，补充不得被他人流程吞掉
    const flow = this.flowOf(m.roomId);
    const flowOwner = flow?.phase !== "done" ? flowOwnerOf(flow) : undefined;
    if (this.deps.hasActiveFlow(m.roomId) && flowOwner !== undefined && flowOwner !== m.id)
      throw new Error(`room already occupied by an active flow of mission ${flowOwner}`);
    // 文本入合约轨迹（rework/续跑时随 missionPrompt 携带），送达本身走 steering 不做簿记
    m.supplements.push({ id: `sp_${randomUUID().slice(0, 8)}`, at: Date.now(), text: t });
    m.updatedAt = Date.now();
    this.persist();
    if (m.execution?.mode === "native-goal") {
      try {
        await this.deps.supplementNativeGoal?.(m.execution.sessionId, t);
      } catch { /* best effort：合约已记录，执行侧吸收与否不追踪 */ }
      return this.commit(m);
    }
    const flowId = flow?.flowId;
    const bound = !!m.flowId && flowId === m.flowId && this.deps.hasActiveFlow(m.roomId);
    if (bound) {
      try {
        if (this.deps.supplementActive(room, `User supplement to mission ${m.id}:\n${t}`, m.id)) {
          // 直投成功标记 replayed：否则 replayPendingSupplements 会在后续每次 syncFlow 重复重放
          (m.supplements[m.supplements.length - 1] as { replayed?: boolean }).replayed = true;
        }
      } catch { /* best effort */ }
    }
    return this.commit(m);
  }
}

function summarizeFlow(flow: FlowView): string {
  const lines = flow.tasks.map((t) => {
    const name = t.name ?? t.id ?? "";
    const status = t.status ?? "";
    const out = t.output ? ` ${t.output.slice(0, 200)}` : "";
    return `${name} [${status}]${out}`;
  });
  const text = lines.join("\n").trim();
  return text.length > OUTPUT_CAP ? `${text.slice(0, OUTPUT_CAP)}…` : text;
}

/** m.output 单写者语义：仅 summarizeFlow（flow done）写终态交付摘要 */
