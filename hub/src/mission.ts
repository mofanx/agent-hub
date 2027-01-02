import { randomUUID } from "node:crypto";
import { logError, logWarn } from "./logger.js";
import {
  asFlowView,
  buildAcceptanceMatrix,
  flowOwnedBy,
  flowOwnerOf,
  type AcceptanceMatrixTask,
  type FlowTaskView,
  type FlowView,
} from "./conductor.js";
import type { Room } from "./room.js";
import type { ModeResult } from "./room-modes.js";
import type { Store } from "./store.js";

/** 执行记录位：mode 仅作事实记录，不参与状态机 */
export type MissionExecution = {
  id: string;
  mode: "prompt" | "hub";
  sessionId: string;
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

export type MissionSnapshot = Mission & { alreadyExists?: boolean };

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
};

const META_KEY = "missions.v1";
const SOURCES_KEY = "missions.sources.v1";
/** 损坏数据隔离键：blob 级写原文、记录级写坏条目 JSON 数组 */
const CORRUPT_KEY = "missions.v1.corrupt";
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
    "Execute the task contract below using the room's existing collaboration mode.",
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


function normalizeContractText(v: string): string {
  return v.trim().replace(/\s+/g, " ").toLowerCase();
}

function contractFingerprint(goal: string, acceptanceCriteria: string[]): string {
  const criteria = acceptanceCriteria.map(normalizeContractText).filter(Boolean);
  return JSON.stringify({ goal: normalizeContractText(goal), criteria });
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
    const e = m.execution as Record<string, unknown>;
    if (!e || typeof e.id !== "string" || !e.id || typeof e.sessionId !== "string" || !e.sessionId ||
        !["native-goal", "prompt", "hub"].includes(String(e.mode)))
      throw new Error("mission record: invalid execution");
    // 旧 native-goal 迁移：控制面已废——mode 记 prompt（native 单后端本质就是单 prompt 执行），
    // goal/actions/objective/stopConfirmed/desiredState/reason 等 native 残留字段全部剥除
    inner.execution = {
      id: e.id as string,
      mode: e.mode === "hub" ? "hub" : "prompt",
      sessionId: e.sessionId as string,
    };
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
  if (m.execution) s.execution = { ...m.execution };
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
    const terminal = [...this.missions.values()].filter((m) => TERMINAL.has(m.status));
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
    // 重启经 reconcile 重建或终止，持久化它们只会产生半真半假的恢复输入。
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
    contractDedupeExcludeMissionId?: unknown;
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
        return { ...previous, alreadyExists: true };
      }
      if (this.sources.size >= 10000) throw new Error("mission source ledger is full");
    }
    const c = this.validateContract(input, room);
    const fingerprint = contractFingerprint(c.goal, c.acceptanceCriteria);
    const explicitRework = optString(input.parentMissionId, "parentMissionId") !== "";
    const excludeMissionId = optString(input.contractDedupeExcludeMissionId, "contractDedupeExcludeMissionId");
    const duplicate = explicitRework ? undefined : [...this.missions.values()].find((x) =>
      x.id !== excludeMissionId && x.roomId === roomId && !TERMINAL.has(x.status) &&
      contractFingerprint(x.goal, x.acceptanceCriteria) === fingerprint,
    );
    if (duplicate) {
      if (sourceId) {
        this.sources.set(sourceId, duplicate.id);
        this.sourcesDirty = true;
        this.persist();
      }
      return { ...snapshot(duplicate), alreadyExists: true };
    }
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
        (x) => x.boundSessionId === boundSessionId && x.status === "active",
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
    // 终态工单不再折叠：close-old-and-create 须能真正创建新工单（r2 反证修复）；
    // active/draft 非终态幂等不回归
    if (TERMINAL.has(mission.status)) return undefined;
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
    if (TERMINAL.has(m.status)) throw new Error(`contract not editable in terminal state: ${m.status}`);
    // 在途工单仅可改目标文本/验收/范围/约束；重试预算与归属变更留到非执行态，避免运行中预算漂移
    if (m.status !== "draft" && (input.maxAutoRetries !== undefined || input.ownerSessionId !== undefined)) {
      throw new Error("contract editable only in draft: retry budget and owner are locked while running");
    }
    const room = this.deps.getRoom(m.roomId);
    if (!room) throw new Error(`unknown room: ${m.roomId}`);
    const c = this.validateContract({ ...input, roomId: m.roomId }, room);
    const fingerprint = contractFingerprint(c.goal, c.acceptanceCriteria);
    const duplicate = [...this.missions.values()].find((x) =>
      x.id !== m.id && x.roomId === m.roomId && !TERMINAL.has(x.status) &&
      contractFingerprint(x.goal, x.acceptanceCriteria) === fingerprint,
    );
    if (duplicate) throw new Error(`mission contract conflicts with existing mission: ${duplicate.id}`);
    const retries = input.maxAutoRetries === undefined ? m.maxAutoRetries : optMaxRetries(input.maxAutoRetries);
    m.goal = c.goal;
    m.acceptanceCriteria = c.acceptanceCriteria;
    m.scope = c.scope;
    m.constraints = c.constraints;
    m.ownerSessionId = c.ownerSessionId;
    m.maxAutoRetries = retries;
    if (m.status === "active") {
      // 在途工单改契约：文本入合约轨迹（后续 missionPrompt 携带）+ steering 送达，让成员感知变更
      const note = `Contract updated for mission ${m.id}:\n${JSON.stringify({ goal: c.goal, acceptanceCriteria: c.acceptanceCriteria, scope: c.scope, constraints: c.constraints })}`;
      m.supplements.push({ id: `sp_${randomUUID().slice(0, 8)}`, at: Date.now(), text: note });
      const flow = this.flowOf(m.roomId);
      const bound = !!m.flowId && flow?.flowId === m.flowId && this.deps.hasActiveFlow(m.roomId);
      if (bound && this.deps.supplementActive(room, note, m.id)) {
        (m.supplements[m.supplements.length - 1] as { replayed?: boolean }).replayed = true;
      }
    }
    return this.commit(m);
  }

  /** promote 幂等折叠：仅同合同指纹的 bound 非终态工单才命中——不同合同不得折叠归并（r2 反证修复） */
  findBoundContractMatch(boundSessionId: string, goal: unknown, acceptanceCriteria: unknown): MissionSnapshot | undefined {
    const g = typeof goal === "string" ? goal : "";
    const ac = Array.isArray(acceptanceCriteria) ? acceptanceCriteria.filter((x): x is string => typeof x === "string") : [];
    const fp = contractFingerprint(g, ac);
    return [...this.missions.values()]
      .filter((m) => m.boundSessionId === boundSessionId && !TERMINAL.has(m.status) &&
        contractFingerprint(m.goal, m.acceptanceCriteria) === fp)
      .map((m) => snapshot(m))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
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
    // f1：前置校验失败对工单可读——错误进 error 字段并 commit，异常必须可达用户
    const preflightFail = (msg: string): never => {
      m.error = msg;
      this.commit(m);
      throw new Error(msg);
    };
    if (!room.members.some((mem) => mem.sessionId === m.ownerSessionId))
      preflightFail(`owner is not a room member: ${m.ownerSessionId}`);
    const unavailable = room.members.find((mem) => !this.deps.isAvailable(mem.sessionId));
    if (unavailable) preflightFail(`member session not connected: ${unavailable.sessionId}`);
    for (const other of this.missions.values()) {
      if (other.id !== m.id && other.roomId === m.roomId && other.status === "active")
        preflightFail(`room already occupied by mission ${other.id}`);
    }
    // f1 收窄（d1 语义）：外来/僵尸 active flow 不再阻塞——执行占用以 active 工单为准（上方已检）；
    // 成员 busy 连坐移除：busy 只意味着排队，且只有"被本房其他 active 工单占用"才是真阻塞——该情形已被
    // active 工单检查覆盖。prompt 排队语义与房间普通消息一致，start 不再因无关长任务卡死。
    const preFlow = this.flowOf(m.roomId);
    const single = room.members.length === 1 && room.mode === "mention";
    m.baselineFlowId = preFlow?.flowId;
    m.startedAt = Date.now();
    m.finishedAt = undefined;
    m.error = undefined;
    m.dispatching = true;
    m.execution = {
      id: `gx_${randomUUID()}`, sessionId: m.ownerSessionId,
      mode: single ? "prompt" : "hub",
    };
    this.transition(m, "active");
    this.commit(m);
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
      // g1：任何派发失败一律回滚 draft 可重试，不得自动 closed——失败是瞬时态，
      // 销毁工单抹掉用户合同是不可逆惩罚。回滚非语义跃迁（active→draft 非法），直接复位。
      m.status = "draft";
      m.startedAt = undefined;
      m.execution = undefined;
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
    // g1：skipped 语义=busy 已入队（房侧正规队列），属已受理——不得误判空派发；
    // 真空派发（sent/skipped 皆空）回滚 draft 可重试，任何情形不得自动 closed
    const accepted = (result?.sent ?? []).length + (result?.skipped ?? []).length;
    // i1：skipped=仅入队未执行——不得计入执行完成判定，保持 active 等补发回合经正常链路收敛
    const queuedOnly = (result?.skipped ?? []).length > 0 && (result?.sent ?? []).length === 0;
    if (!m.flowId && !this.deps.hasActiveFlow(m.roomId) && curStatus === "active" && accepted === 0) {
      m.status = "draft";
      m.startedAt = undefined;
      m.execution = undefined;
      m.reasonCode = "dispatch-empty";
      m.error = "dispatch produced no prompts and no flow";
      this.commit(m);
    } else if (!m.flowId && !this.deps.hasActiveFlow(m.roomId) && curStatus === "active" && !queuedOnly) {
      this.convergeNoFlow(m);
    }
    return this.commit(m);
  }

  private async cancelOwnWork(m: MissionRecord): Promise<void> {
    const errors: string[] = [];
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
    if (m.status === "closed") return snapshot(m);
    const wasActive = m.status === "active";
    m.stopRequested = true;
    this.transition(m, "closed", "user-stopped");
    this.commit(m);
    if (!wasActive) return snapshot(m);
    await this.cancelOwnWork(m);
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

  /**
   * 存量解救：批量关闭房间内全部非终态工单（draft/review 直接关闭；active 标记停止并尽力取消执行）。
   * 用于并行事故/遗留工单清理——关闭后新工单立即可创建启动。返回关闭清单供 UI 确认。
   */
  async closeAllNonTerminal(roomId: string): Promise<{ closed: string[] }> {
    const closed: string[] = [];
    for (const m of [...this.missions.values()]) {
      if (m.roomId !== roomId || TERMINAL.has(m.status)) continue;
      const wasActive = m.status === "active";
      m.stopRequested = true;
      this.transition(m, "closed", "user-stopped");
      this.commit(m);
      if (wasActive) {
        try { await this.cancelOwnWork(m); } catch { /* best effort */ }
      }
      closed.push(m.id);
    }
    return { closed };
  }

  /** 房删除级联：清掉引用死房的孤儿工单（活动中的先尽力取消执行） */
  async onRoomRemoved(roomId: string): Promise<void> {
    let touched = false;
    for (const m of [...this.missions.values()]) {
      if (m.roomId !== roomId) continue;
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
    // 交付摘要卡数据：上游 getFlow 已带 acceptanceMatrix 时直用；缺失时由契约+任务证据确定性派生
    const criteria = Array.isArray(fv.acceptanceCriteria)
      ? (fv.acceptanceCriteria as unknown[]).filter((c): c is string => typeof c === "string" && !!c.trim())
      : [];
    m.flow =
      fv.acceptanceMatrix === undefined && criteria.length > 0 && fv.tasks.length > 0
        ? {
            ...fv,
            acceptanceMatrix: buildAcceptanceMatrix(criteria, fv.tasks as unknown as AcceptanceMatrixTask[]),
          }
        : fv;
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
        // h1：完成即关闭——执行收敛直接落终态，不再停留 review 等人工处置
        this.transition(m, "closed", "completed");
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
    // b1：无 failed 任务不等于无可恢复工作——maxRounds 交还时 committed pending 批次在图，
    // 不传 taskIds 走 continueFlow 恢复派发；此前直接抛错，工单级重试对该场景是死按钮
    if (!this.deps.retryFailedTasks(m.roomId, failedIds.length > 0 ? failedIds : undefined)) {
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
      // 仅明确归属他房的回合不计入；无归属（房外/单聊 busy）说明本 mission 排队工作未完结，计入防提前收敛
      const turnRoom = this.deps.roomIdForTurn?.(mem.sessionId);
      return !(turnRoom !== undefined && turnRoom !== m.roomId);
    });
    if (anyBusy || this.deps.hasActiveFlow(m.roomId)) return;
    if (m.error) this.transition(m, "closed", "turn-error");
    else this.transition(m, "closed", "completed");
  }

  onTurnDone(sessionId: string, roomId: string | undefined, output: string): void {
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
        if (m.status !== "active") continue;
        try {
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
    return this.commit(m);
  }

  /** h1 创建即启动：默认创建后立即 start；start:false 显式搁置才落 draft。
   *  start 失败（成员不可用/派发异常）不摧毁工单——按 g1 语义已回滚 draft，错误置 error 字段可读 */
  async createAuto(
    input: Parameters<MissionManager["create"]>[0],
    opts?: { start?: boolean },
  ): Promise<MissionSnapshot> {
    const created = this.create(input);
    // f1：幂等归并只返回既有工单——auto-start 仅作用于本次新建；
    // 显式搁置（start:false 落 draft）语义神圣，幂等重放不得自动唤醒
    if ((created as { alreadyExists?: boolean }).alreadyExists === true) return created;
    if (opts?.start === false || created.status !== "draft") return created;
    try {
      return await this.start(created.id);
    } catch (e) {
      const cur = this.missions.get(created.id);
      if (cur && !cur.error) {
        cur.error = `auto-start failed: ${String(e)}`;
        this.commit(cur);
      }
      return this.get(created.id) ?? created;
    }
  }

  /** h1 存量迁移：批量将 review 工单置 closed/completed（一次性迁移路径，不静默改写） */
  async completeReview(filter?: { roomId?: string }): Promise<{ completed: number; ids: string[] }> {
    const ids: string[] = [];
    for (const m of this.missions.values()) {
      if (m.status !== "review") continue;
      if (filter?.roomId && m.roomId !== filter.roomId) continue;
      this.transition(m, "closed", "completed");
      this.commit(m);
      ids.push(m.id);
    }
    return { completed: ids.length, ids };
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
    const out = t.output ? ` ${t.output}` : "";
    return `${name} [${status}]${out}`;
  });
  // 验收对照（确定性）：按 acceptanceCriteria 逐条给 satisfied/unverified/blocked 与证据摘要
  const criteria = Array.isArray(flow.acceptanceCriteria)
    ? (flow.acceptanceCriteria as unknown[]).filter((c): c is string => typeof c === "string" && !!c.trim())
    : [];
  if (criteria.length > 0 && flow.tasks.length > 0) {
    const matrix = buildAcceptanceMatrix(criteria, flow.tasks as unknown as AcceptanceMatrixTask[]);
    lines.push("", "验收对照：");
    for (const item of matrix.items) {
      const mark = item.status === "satisfied" ? "✓" : item.status === "blocked" ? "✗" : "?";
      const ev = item.evidence.length > 0
        ? ` — 证据：${item.evidence.slice(0, 3).map((e) => e.summary).join("；")}`
        : " — 未验证";
      lines.push(`${mark} ${item.index + 1}. ${item.criterion}${ev}`);
    }
  }
  return lines.join("\n").trim();
}

/** m.output 单写者语义：仅 summarizeFlow（flow done）写终态交付摘要 */
