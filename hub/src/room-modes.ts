import { randomUUID } from "node:crypto";
import * as path from "node:path";
import { isEventAction, RoomBudgetExceededError, roomExecutionLimits, type Room, type RoomManager, type RoomMode } from "./room.js";
import { ConductorOrchestrator, extractHelpRequest, extractTaskResult, flowOwnerOf, newFlowId, parseTasks, resolveMemberByString, taskGraphIssue, type IsolatedCheckResult } from "./conductor.js";
import {
  SELF_MODE_NOTE,
  autoDecisionPrompt,
  autoHistorySection,
  collabRequestPrompt,
  collabResumePrompt,
  debateJudgePrompt,
  debateTurnTask,
  parallelSummarizerPrompt,
  pipelineStage,
  type OpenTopicInput,
} from "./prompts.js";
import { logError, logWarn } from "./logger.js";
import { parseSlash, HUB_SLASH_COMMANDS } from "./slash.js";
import { isSessionBusyError, type PromptOpts } from "./agent.js";
import { landingHint, type DecideInput, type DecideVerdict, type ModeDecider } from "./decide.js";
import type { Store } from "./store.js";
import { clientMessageFlowState } from "./client-messages.js";

export type PromptContent = Array<Record<string, unknown>>;

export type CompactSupport = "advertised" | "backend" | "unknown";

export interface AgentOps {
  prompt(sessionId: string, content: string | PromptContent, opts?: PromptOpts): Promise<void>;
  isBusy(sessionId: string): boolean;
  /** /compact 能力诚实：advertised=后端命令表显式声明；backend=已知支持后端；unknown=不发送 */
  compactSupport?(sessionId: string): CompactSupport;
  /** 会话是否仍存在（被删除的会话返回 false），用于编排恢复时识别失效成员 */
  has?(sessionId: string): boolean;
  cancel(sessionId: string): Promise<void>;
  cwd?(sessionId: string): string | undefined;
  /** 会话显示名（`name (origin)` 形态）：历史条目 author 归属判定用 */
  displayName?(sessionId: string): string | undefined;
  runIsolatedCheck?(cwd: string, command: string): Promise<IsolatedCheckResult>;
}

type ConductorNotice = {
  roomId: string;
  message: string;
  meta?: Record<string, unknown>;
};

type RoomBudgetState = {
  id: string;
  usedCalls: number;
  maxCalls: number | null;
  deadlineAt: number | null;
  maxConcurrent: number | null;
  stopped: boolean;
  reason?: "call-limit" | "deadline" | undefined;
  timer?: NodeJS.Timeout | undefined;
};
type ModeSelectedEvent = {
  roomId: string;
  mode: RuntimeMode | null;
  activeSpeaker?: string | undefined;
  reason?: string | undefined;
};

export type ModeResult = {
  sent: string[];
  mentioned: string[];
  skipped: string[];
};

type PromptOptions = {
  note?: string | undefined;
  quote?: { author: string; text: string } | undefined;
  content?: PromptContent | undefined;
  sessionNote?: ((sessionId: string) => string | undefined) | undefined;
  params?: Record<string, unknown> | undefined;
  artifactContext?: { taskId?: string; dependsOn?: string[]; refs?: string[] } | undefined;
  missionGuidance?: "direct" | "none" | undefined;
  /** mission 等用户显式批准的派发：跳过相关性过滤 */
  bypassFilter?: boolean | undefined;
  /** 派发来源 mission id：由此创建的 flow 记录归属，mission 仅认领 missionId 匹配的 flow */
  missionId?: string | undefined;
  /** flow 展示目标（≤80 字）：mission 派发传 mission.goal，缺省由原始需求截断 */
  goal?: string | undefined;
  acceptanceCriteria?: string[] | undefined;
  /** 决策来源标注（规则:x/LLM/兜底）：随「自动选择」通知透出，便于定位哪层判的 */
  decisionVia?: string | undefined;
};

/** 会话消亡类错误（删除/重建后旧 id 永久失效）：排队消息无处投递，清队而非重入队 */
function isSessionGoneError(err: unknown): err is Error {
  return err instanceof Error && /^(unknown session|session recreated)/.test(err.message);
}

function executionContinuation(text: string, paused = false): boolean {
  const value = text.trim().replace(/^(?:好的?|ok|行|可以)[，,。\s]*/i, "");
  if (/[?？]|讨论|解释|说明|分析|先别|不要|暂不|不执行|不推进|只看|仅看/i.test(value)) return false;
  return (paused && /^(?:继续|推进|重试)[。！!\s]*$/i.test(value)) ||
    /^(?:(?:按(?:照)?|照).{0,30}(?:建议|方案|计划).{0,20}(?:推进|执行|实施|落地)|继续(?:执行|完成|推进)|(?:修正|修复|调整).{0,8}依赖.{0,8}继续)/i.test(value);
}

export function parseTaskCommand(
  text: string,
): { to: string; task: string; id: string; dependsOn: string[] }[] | undefined {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("/task")) return undefined;
  const after = trimmed.slice("/task".length).trimStart();
  if (!after) return [];
  const segments = after.split(/[;；\n]+/);
  const tasks: { to: string; task: string; id: string; dependsOn: string[] }[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!.trim();
    if (!seg) continue;
    const match = seg.match(/^@([^\s;；\n]+)\s+([\s\S]*)/);
    if (!match) continue;
    const to = match[1]!.trim();
    let raw = match[2]!.trim();
    const depends: string[] = [];
    const depMatch = raw.match(/\((?:depends|dependsOn):\s*([^)]+)\)/i);
    if (depMatch) {
      const depIds = depMatch[1]!
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      depends.push(...depIds);
      raw = raw.replace(depMatch[0], "").trim();
    }
    tasks.push({ to, task: raw, id: `t${i + 1}`, dependsOn: depends });
  }
  return tasks.length > 0 ? tasks : [];
}

type ConductorTask = {
  to: string;
  task: string;
  id?: string;
  dependsOn?: string[];
  files?: string[];
};

const normalizeFilePath = (f: string) => {
  const k = path.posix.normalize(f.trim().replace(/\\/g, "/").replace(/^\.\//, ""));
  return process.platform === "win32" ? k.toLowerCase() : k;
};

/** 声明了相同文件的并行任务合并为一个，避免多 worker 写同一文件产生冲突 */
function mergeFileOverlappingTasks(tasks: ConductorTask[] | undefined, room: Room): ConductorTask[] | undefined {
  if (!tasks || tasks.length === 0 || tasks.every((t) => !t.files?.length)) return tasks;
  if (tasks.some((t) => !t.task.trim() || !resolveMemberByString(room, t.to))) return tasks;
  let out = tasks.map((t, i) => ({ ...t, id: t.id?.trim() || `t${i + 1}`, dependsOn: [...(t.dependsOn ?? [])] }));
  const ids = new Map(out.map((t, i) => [String(i), t.id]));
  out = out.map((t, i) => ({ ...t, dependsOn: ConductorOrchestrator.normalizeDependsOn(t.dependsOn, out, i, ids, room) }));
  if (taskGraphIssue(out)) return out;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const target = out[i]!, t = out[j]!;
      const files = new Set((target.files ?? []).map(normalizeFilePath));
      if (!(t.files ?? []).some((f) => files.has(normalizeFilePath(f)))) continue;
      const candidate = out.filter((_, k) => k !== j).map((n, k) => ({
        ...n,
        ...(k === i ? {
          task: `${target.task}\n\n${t.task}`,
          files: [...new Set([...(target.files ?? []), ...(t.files ?? [])])],
        } : {}),
        dependsOn: [...new Set((k === i ? [...n.dependsOn, ...t.dependsOn] : n.dependsOn)
          .map((d) => d === t.id ? target.id : d))],
      }));
      if (taskGraphIssue(candidate)) continue;
      out = candidate;
      j = i;
    }
  }
  if (out.length !== tasks.length)
    logWarn("room-modes conductor", `检测到声明相同文件的并行任务，已合并（${tasks.length} -> ${out.length}）`);
  return out;
}

type AutoDecisionContext = PromptOptions & {
  roomId: string;
  text: string;
  /** decision-model 一期 shadow 裁决（仅记录，不影响编排） */
  shadow?: DecideVerdict | undefined;
  decideInput?: DecideInput | undefined;
};

/** 运行时的模式（含 self 和 deciding，这两种不持久化到 Room.mode） */
type RuntimeMode = RoomMode | "self" | "deciding";

/** 主持人决策可输出的模式（不能再次选 auto，也不能输出 deciding） */
type AutoDecisionMode = Exclude<RuntimeMode, "auto" | "deciding">;

type AutoDecision = {
  mode: AutoDecisionMode;
  reason: string;
  params?: Record<string, unknown>;
  /** LLM 正常解析 / 解析失败兜底——通知与下发标注用 */
  via?: "llm" | "fallback" | undefined;
};

/** 房间级 AI↔AI 协作总线：澄清/复核请求的挂起交换（handoff 一次性转发不挂起） */
type RoomCollabExchange = {
  id: string;
  roomId: string;
  from: string;
  to: string;
  kind: "clarify" | "review";
  question: string;
  context?: string | undefined;
  at: number;
};
const ROOM_COLLAB_WINDOW_MS = 10 * 60 * 1000;
const ROOM_COLLAB_MAX_PER_WINDOW = 4;
const ROOM_COLLAB_PAIR_TTL_MS = 5 * 60 * 1000;
/** 房间级协作挂起交换 TTL：目标成员长期不回自动过期，避免 roomCollabs 残留内存 */
const ROOM_COLLAB_TTL_MS = 30 * 60 * 1000;

type ParallelFlow = {
  /** 编排实例 id：消息时间线卡片的配对键 */
  id: string;
  startedAt: number;
  pending: Set<string>;
  /** 出错/中断的成员，保留在任务视图中显示 failed */
  failed?: Set<string> | undefined;
  /** 派发时的成员顺序，用于任务视图（pending ∪ results ∪ failed 的全集） */
  members?: string[] | undefined;
  /** 收尾/中断后保留快照，下回合启动时清理 */
  done?: boolean | undefined;
  /** 汇总者 prompt 已派发、等待最终答复（此期间快照仍算活跃） */
  summarizing?: boolean | undefined;
  results: Map<string, string>;
  summarizer?: string | undefined;
  topic: string;
  note?: string | undefined;
  quote?: { author: string; text: string } | undefined;
  content?: PromptContent | undefined;
  artifactContext?: PromptOptions["artifactContext"];
  /** 流程进行期间用户补充的信息，并入汇总 prompt */
  extras?: string[] | undefined;
  /** 创建本 flow 的 mission id（无则非 mission 派发） */
  missionId?: string | undefined;
  failureMessage?: string | undefined;
};

type PipelineFlow = {
  id: string;
  startedAt: number;
  order: string[];
  stage: number;
  outputs: string[];
  /** 收尾/中断后保留快照，下回合启动时清理 */
  done?: boolean | undefined;
  /** 中断时当前阶段标记为 failed */
  failed?: boolean | undefined;
  topic: string;
  note?: string | undefined;
  quote?: { author: string; text: string } | undefined;
  content?: PromptContent | undefined;
  artifactContext?: PromptOptions["artifactContext"];
  /** 流程进行期间用户补充的信息，并入后续阶段 prompt */
  extras?: string[] | undefined;
  /** 创建本 flow 的 mission id（无则非 mission 派发） */
  missionId?: string | undefined;
  failureMessage?: string | undefined;
};

type DebateOutput = {
  round: number;
  side: number;
  text: string;
};

type DebateFlow = {
  id: string;
  startedAt: number;
  sides: [string, string];
  judge: string;
  /** 收尾/中断后保留快照，下回合启动时清理 */
  done?: boolean | undefined;
  /** 裁判总结 prompt 已派发、等待最终答复 */
  summarizing?: boolean | undefined;
  /** 中断时当前发言标记为 failed */
  failed?: boolean | undefined;
  rounds: number;
  currentRound: number;
  sideIndex: number;
  topic: string;
  outputs: DebateOutput[];
  note?: string | undefined;
  quote?: { author: string; text: string } | undefined;
  content?: PromptContent | undefined;
  artifactContext?: PromptOptions["artifactContext"];
  /** 流程进行期间用户补充的信息，并入后续发言 prompt */
  extras?: string[] | undefined;
  /** 创建本 flow 的 mission id（无则非 mission 派发） */
  missionId?: string | undefined;
  failureMessage?: string | undefined;
};

/** 活跃流程中的显式取消指令（除此之外的新消息视为补充/答复） */
const CANCEL_TEXT = /^(?:停止|取消|终止|中断|停下|别做了|stop|cancel|abort)$/i;

/** 旧客户端兼容路径：以「答：」「answer:」「/reply」开头的文本视为对用户求助的答复 */
const HELP_ANSWER_PREFIX = /^(?:(?:答|answer|reply)\s*[:：]\s*|\/reply\s+)/i;

/**
 * 判定消息是否是对用户求助的显式答复。
 * 新客户端用 params.replyTo / params.answer / params.intent 标记；
 * 旧客户端用「答：」「answer:」「/reply 」前缀。其余消息一律视为补充信息。
 */
export function helpAnswerIntent(
  text: string,
  params?: Record<string, unknown>,
): { text: string; helpId?: string } | undefined {
  const intent = String(params?.intent ?? "").trim().toLowerCase();
  if (intent === "supplement" || intent === "note") return undefined;
  const replyTo = typeof params?.replyTo === "string" ? params.replyTo.trim() : "";
  if (
    replyTo !== "" ||
    params?.answer === true ||
    params?.answer === "true" ||
    intent === "answer"
  ) {
    return { text, ...(replyTo ? { helpId: replyTo } : {}) };
  }
  const m = text.match(HELP_ANSWER_PREFIX);
  if (m?.[0]) {
    const body = text.slice(m[0].length).trim();
    if (body) return { text: body };
  }
  return undefined;
}

const MODE_LABELS: Record<RuntimeMode, string> = {
  mention: "点名应答",
  conductor: "指挥家编排",
  roundrobin: "轮询",
  parallel: "并行/集思广益",
  pipeline: "流水线",
  debate: "辩论/评审",
  auto: "自动",
  self: "主持人独立作答",
  deciding: "决策中",
};

/** turnGuards 容量上限：正常路径都会清理，超限兜底淘汰最旧（防悬挂会话线性增长） */
const MAX_TURN_GUARDS = 2000;

export class RoomModeManager {
  /** 编排卡同步钩子：每次 flowUpdate 后调用，参数为 getFlow 视图（可能为 undefined） */
  onFlowCard?: (roomId: string, flow: Record<string, unknown> | undefined) => void;
  /** nano 相关性过滤：auto/mention 唤起编排前调用，返回 false 则本轮不派发；note 为续接上下文（如重启丢回复提示） */
  private relevanceFilter?: (room: Room, text: string, note?: string) => Promise<boolean>;
  private conductor: ConductorOrchestrator;
  private autoDecisions = new Map<string, AutoDecisionContext>();
  /** 房间级协作总线：按 `${roomId}:${目标 sessionId}` 挂起待回复的澄清/复核交换 */
  private roomCollabs = new Map<string, RoomCollabExchange>();
  private roomCollabBudget = new Map<string, { at: number; count: number }>();
  private roomCollabPairs = new Map<string, Map<string, number>>();
  private parallelFlows = new Map<string, ParallelFlow>();
  private pipelineFlows = new Map<string, PipelineFlow>();
  private debateFlows = new Map<string, DebateFlow>();
  private roomSubMode = new Map<string, { mode: RuntimeMode; activeSpeaker?: string | undefined; reason?: string | undefined }>();
  /** 决策回合锁存（sessionId→roomId）：决策应用即清 subMode，但 turnEnd flush 仍需识别该 turn 为内部决策 */
  private decidingTurnLatches = new Map<string, string>();
  /** 回合 flow 上下文锁存：sendPrompt 派发时点快照，turnEnd 时 flow 已删除仍可正确归卡/判隐藏 */
  private turnFlowCtx = new Map<string, { roomId: string; flowId?: string | undefined; taskId?: string | undefined; hidden: boolean }>();
  private promptRooms = new Map<string, string>();
  private autoHistory = new Map<string, { at: number; mode: string; reason: string; accepted?: boolean }[]>();
  private lastAuto = new Map<string, { at: number }>();
  /** turn 提交不变量：外发 prompt 时记录房史"最后一条用户条目"游标与原 prompt 内容 */
  private turnGuards = new Map<
    string,
    { roomId: string; cursor: number; retried: boolean; content: string | PromptContent }
  >();
  private store?: Store;

  constructor(
    private readonly agent: AgentOps,
    private readonly rooms: RoomManager,
    private readonly broadcast: (method: string, params: Record<string, unknown>) => void,
    promptRetryMs?: number,
    isolatedChecks?: Readonly<Record<string, string>>,
    private readonly autoDecideTimeoutMs = 0,
    private readonly autoDecideStallMs = 0,
  ) {
    this.conductor = new ConductorOrchestrator(agent, rooms, (n) => this.notice(n), (roomId) => this.emitFlowUpdate(roomId), promptRetryMs, isolatedChecks);
    this.conductor.setPromptSender((rid, sid, content) => this.sendPrompt(rid, sid, content));
    this.conductor.setBudgetProvider((rid) => this.budgetView(rid));
  }

  setStore(store: Store): void {
    this.store = store;
    this.conductor.setStore(store);
  }

  setAutomaticChecksEnabled(enabled: boolean): void {
    this.conductor.setAutomaticChecksEnabled(enabled);
  }

  setRelevanceFilter(fn: (room: Room, text: string, note?: string) => Promise<boolean>): void {
    this.relevanceFilter = fn;
  }

  /** decision-model 一期：廉价裁决层（shadow 默认不接管编排） */
  private modeDecider?: ModeDecider;
  setModeDecider(d: ModeDecider): void {
    this.modeDecider = d;
  }

  /** auto 模式史记账：规则直出/模型裁决/LLM 三路径统一写——orchestrationAlive 活性判定依赖此 */
  private recordAutoMode(roomId: string, mode: string, reason: string): void {
    const at = Date.now();
    const list = this.autoHistory.get(roomId) ?? [];
    list.push({ at, mode, reason });
    if (list.length > 50) list.shift();
    this.autoHistory.set(roomId, list);
    this.lastAuto.set(roomId, { at });
  }

  /** 黑板上最后发言的非主持人成员：兜底派发/短答回退共用 */
  private lastMemberSpeaker(room: Room): string | undefined {
    return [...(room.blackboard ?? [])]
      .reverse()
      .map((e) => e.from)
      .find((f) => room.members.some((m) => m.sessionId === f) && f !== room.conductorId);
  }

  /**
   * 编排活性（布尔，非时间窗）：房间是否处于多成员编排延续期——
   * 活性中收到接续词时禁 fastPath 直出 self，交主持人带上下文决策
   */
  private orchestrationAlive(room: Room): boolean {
    const flow = this.getFlow(room.roomId) as { done?: boolean; waitingFor?: string } | undefined;
    if (flow && (flow.waitingFor !== undefined || flow.done !== true)) return true;
    if (this.conductor.pendingClarification(room.roomId) !== undefined) return true;
    const last = this.autoHistory.get(room.roomId)?.at(-1);
    return last !== undefined && ["parallel", "conductor", "pipeline", "debate", "roundrobin", "mention"].includes(last.mode);
  }

  exportRuntime(): Record<string, unknown> {
    return {
      conductor: this.conductor.export(),
      subModes: Object.fromEntries(this.roomSubMode),
      followUps: Object.fromEntries(this.followUps),
      autoDecisions: [...this.autoDecisions.values()],
      budgets: [...this.budgets.entries()].map(([roomId, b]) => ({
        roomId,
        id: b.id,
        usedCalls: b.usedCalls,
        maxCalls: b.maxCalls,
        deadlineAt: b.deadlineAt,
        maxConcurrent: b.maxConcurrent,
        stopped: b.stopped,
        ...(b.reason !== undefined ? { reason: b.reason } : {}),
      })),
    };
  }

  async importRuntime(state: Record<string, unknown> | undefined): Promise<void> {
    if (!state) state = {};
    const conductorState: Record<string, unknown> = typeof state.conductor === "object" && state.conductor !== null
      ? (state.conductor as Record<string, unknown>)
      : { flows: [] };
    if (this.store) {
      const byRoom = new Map<string, Record<string, unknown>>();
      const existing = Array.isArray(conductorState.flows) ? (conductorState.flows as unknown[]) : [];
      for (const raw of existing) {
        const f = raw as Record<string, unknown>;
        const roomId = String(f.roomId ?? "");
        if (roomId) byRoom.set(roomId, f);
      }
      for (const room of this.rooms.list()) {
        const snap = this.store.loadFlowSnapshot(room.roomId);
        if (snap) byRoom.set(room.roomId, snap.snapshot);
      }
      if (byRoom.size > 0) conductorState.flows = [...byRoom.values()];
    }
    const now = Date.now();
    const budgetCandidates = new Map<string, Record<string, unknown>>();
    const rawBudgets = Array.isArray(state.budgets) ? (state.budgets as unknown[]) : [];
    for (const raw of rawBudgets) {
      if (typeof raw === "object" && raw !== null) {
        const o = raw as Record<string, unknown>;
        if (typeof o.roomId === "string" && o.roomId) budgetCandidates.set(o.roomId, o);
      }
    }
    const rawFlows = Array.isArray(conductorState.flows) ? (conductorState.flows as unknown[]) : [];
    for (const raw of rawFlows) {
      if (typeof raw !== "object" || raw === null) continue;
      const f = raw as Record<string, unknown>;
      const roomId = typeof f.roomId === "string" ? f.roomId : "";
      const fb = f.budget;
      if (!roomId || typeof fb !== "object" || fb === null) continue;
      const bo = fb as Record<string, unknown>;
      const previous = budgetCandidates.get(roomId);
      if (previous && previous.id === bo.id) {
        const count = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : 0;
        const stamp = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
        const prevDl = stamp(previous.deadlineAt);
        const boDl = stamp(bo.deadlineAt);
        budgetCandidates.set(roomId, {
          ...previous, ...bo, roomId,
          usedCalls: Math.max(count(previous.usedCalls), count(bo.usedCalls)),
          stopped: previous.stopped === true || bo.stopped === true,
          deadlineAt: prevDl !== null && boDl !== null ? Math.min(prevDl, boDl) : (prevDl ?? boDl),
        });
      } else if (!previous || f.phase !== "done") {
        budgetCandidates.set(roomId, { ...bo, roomId });
      }
    }
    const flowStartedAt = new Map<string, number>();
    for (const raw of rawFlows) {
      if (typeof raw !== "object" || raw === null) continue;
      const f = raw as Record<string, unknown>;
      const rid = typeof f.roomId === "string" ? f.roomId : "";
      if (rid && typeof f.startedAt === "number" && Number.isFinite(f.startedAt) && !flowStartedAt.has(rid)) {
        flowStartedAt.set(rid, f.startedAt);
      }
    }
    for (const [roomId, o] of budgetCandidates) {
      const room = this.rooms.get(roomId);
      if (!room) continue;
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
      const usedCalls = num(o.usedCalls);
      if (usedCalls === undefined || !Number.isSafeInteger(usedCalls) || usedCalls < 0) continue;
      const limits = roomExecutionLimits(room);
      const reason = o.reason === "call-limit" || o.reason === "deadline" ? o.reason : undefined;
      const snapDeadline = num(o.deadlineAt);
      const startedAt = flowStartedAt.get(roomId);
      const deadlineAt =
        room.maxFlowDurationMs !== undefined && room.maxFlowDurationMs !== null
          ? (snapDeadline ?? (startedAt !== undefined ? startedAt + room.maxFlowDurationMs : null))
          : null;
      const expired = deadlineAt !== null && deadlineAt <= now;
      const quotaBlocked =
        (reason === "call-limit" && limits.maxCalls !== null) ||
        (reason === "deadline" && deadlineAt !== null);
      const stopped =
        (o.stopped === true && (reason === undefined || quotaBlocked || expired)) ||
        (limits.maxCalls !== null && usedCalls >= limits.maxCalls) ||
        expired;
      const b: RoomBudgetState = {
        id: typeof o.id === "string" && o.id ? o.id : randomUUID().slice(0, 8),
        usedCalls,
        maxCalls: limits.maxCalls,
        deadlineAt,
        maxConcurrent: limits.maxConcurrent,
        stopped,
        ...(reason !== undefined && stopped ? { reason } : {}),
      };
      this.budgets.set(roomId, b);
      this.armBudgetTimer(roomId, b);
    }
    await this.conductor.import(conductorState);
    for (const [roomId, b] of this.budgets) {
      if (!b.stopped) continue;
      const flow = this.conductor.getFlow(roomId) as { phase?: string } | undefined;
      if (flow && flow.phase !== "done" && flow.phase !== "awaiting-retry") {
        this.conductor.pauseForBudget(roomId, b.reason ?? "call-limit");
      }
    }
    const subModes = typeof state.subModes === "object" && state.subModes !== null
      ? (state.subModes as Record<string, { mode: RuntimeMode; activeSpeaker?: string; reason?: string }>)
      : undefined;
    if (subModes) {
      for (const [roomId, sm] of Object.entries(subModes)) {
        this.roomSubMode.set(roomId, { mode: sm.mode, activeSpeaker: sm.activeSpeaker, reason: sm.reason });
      }
    }
    const fu = typeof state.followUps === "object" && state.followUps !== null
      ? (state.followUps as Record<string, unknown[]>)
      : undefined;
    if (fu) {
      for (const [sid, items] of Object.entries(fu)) {
        if (!Array.isArray(items)) continue;
        if (this.agent.has?.(sid) === false) continue;
        const valid = items
          .filter(
            (it): it is { roomId: string; content: string | PromptContent; opts?: unknown } =>
              typeof it === "object" && it !== null &&
              typeof (it as { roomId?: unknown }).roomId === "string" &&
              (typeof (it as { content?: unknown }).content === "string" ||
                Array.isArray((it as { content?: unknown }).content)),
          )
          .filter((it) => {
            const room = this.rooms.get(it.roomId);
            return room !== undefined && room.members.some((m) => m.sessionId === sid);
          })
          .map((it) => {
            const raw = it.opts;
            const opts: PromptOpts = {};
            if (raw !== null && typeof raw === "object") {
              const o = raw as Record<string, unknown>;
              if (typeof o.ackTimeoutMs === "number" && Number.isFinite(o.ackTimeoutMs) && o.ackTimeoutMs > 0) opts.ackTimeoutMs = o.ackTimeoutMs;
              if (typeof o.stallMs === "number" && Number.isFinite(o.stallMs) && o.stallMs > 0) opts.stallMs = o.stallMs;
            }
            const rawIt = it as { budgetId?: unknown; flowId?: unknown };
            const budgetId = typeof rawIt.budgetId === "string" && rawIt.budgetId ? rawIt.budgetId : undefined;
            const flowId = typeof rawIt.flowId === "string" && rawIt.flowId ? rawIt.flowId : undefined;
            return {
              roomId: it.roomId,
              content: it.content,
              ...(opts.ackTimeoutMs !== undefined || opts.stallMs !== undefined ? { opts } : {}),
              ...(budgetId !== undefined ? { budgetId } : {}),
              ...(flowId !== undefined ? { flowId } : {}),
            };
          })
          .filter((it) => {
            if (it.budgetId === undefined) return true;
            return this.budgets.get(it.roomId)?.id === it.budgetId;
          });
        if (valid.length) this.followUps.set(sid, valid.slice(-RoomModeManager.FOLLOW_UP_LIMIT));
      }
    }
    if (Array.isArray(state.autoDecisions)) {
      for (const raw of state.autoDecisions) {
        if (typeof raw !== "object" || raw === null) continue;
        const ctx = raw as AutoDecisionContext;
        const room = this.rooms.get(ctx.roomId);
        if (!room?.conductorId || typeof ctx.text !== "string" || this.budgets.get(ctx.roomId)?.stopped) continue;
        if (this.followUps.get(room.conductorId)?.some((q) => q.roomId === ctx.roomId)) {
          this.autoDecisions.set(ctx.roomId, ctx);
        }
      }
    }
    for (const room of this.rooms.list()) {
      if (this.budgets.has(room.roomId)) continue;
      const flow = this.conductor.getFlow(room.roomId) as { phase?: string; startedAt?: number } | undefined;
      if (!flow || flow.phase === "done" || typeof flow.startedAt !== "number") continue;
      const limits = roomExecutionLimits(room);
      const deadlineAt =
        limits.maxFlowDurationMs !== null ? flow.startedAt + limits.maxFlowDurationMs : null;
      const expired = deadlineAt !== null && deadlineAt <= now;
      const b: RoomBudgetState = {
        id: randomUUID().slice(0, 8),
        usedCalls: 0,
        maxCalls: limits.maxCalls,
        deadlineAt,
        maxConcurrent: limits.maxConcurrent,
        stopped: expired,
        ...(expired ? { reason: "deadline" as const } : {}),
      };
      this.budgets.set(room.roomId, b);
      this.armBudgetTimer(room.roomId, b);
    }
  }

  /** agent 连接后恢复所有活跃 flow 的调度（Fix C）。 */
  resumeFlows(): void {
    this.conductor.resumeFlows();
    for (const sid of [...this.followUps.keys()]) {
      if (this.agent.has?.(sid) === false) continue;
      this.drainFollowUps(sid);
    }
  }

  /** 检查房间是否有等待重试的 flow */
  hasAwaitingRetry(roomId: string): boolean {
    return this.conductor.hasAwaitingRetry(roomId);
  }

  private renewBudgetIfStopped(roomId: string): void {
    if (this.budgets.get(roomId)?.stopped) this.renewRoomBudget(roomId, this.rooms.get(roomId));
  }

  /** 重试失败的子任务 */
  retryFailedTasks(roomId: string, taskIds?: string[]): boolean {
    return this.conductor.retryFailedTasks(roomId, taskIds, () => this.renewBudgetIfStopped(roomId));
  }

  pendingClarification(roomId: string): { id: string; questions: string[] } | undefined {
    return this.conductor.pendingClarification(roomId);
  }

  answerClarification(roomId: string, text: string, id?: string): boolean {
    return this.conductor.answerClarification(roomId, text, id, () => this.renewBudgetIfStopped(roomId));
  }

  /** 向指定房间广播 room.notice 消息 */
  broadcastRoomNotice(roomId: string, message: string): void {
    this.notice({ roomId, message });
  }

  private notice(n: ConductorNotice): void {
    this.broadcast("room.notice", n as unknown as Record<string, unknown>);
  }

  /** steer-queue：busy 会话的房侧待发送队列（外发时才登记 turnGuard/promptRooms） */
  private followUps = new Map<string, Array<{ roomId: string; content: string | PromptContent; opts?: PromptOpts; budgetId?: string; flowId?: string }>>();
  private controlTurns = new Map<string, { roomId: string; kind: "compact" }>();
  private promptTickets = new Map<string, symbol>();
  private fencedSessions = new Set<string>();
  private static readonly FOLLOW_UP_LIMIT = 5;

  private budgets = new Map<string, RoomBudgetState>();

  private enqueueFollowUp(roomId: string, sessionId: string, content: string | PromptContent, opts?: PromptOpts, budgetId?: string, flowId?: string): void {
    budgetId ??= this.budgets.get(roomId)?.id;
    flowId ??= this.flowIdForRoom(roomId);
    const q = this.followUps.get(sessionId) ?? [];
    if (q.length >= RoomModeManager.FOLLOW_UP_LIMIT) {
      logWarn("room-modes followUp", `queue full (${RoomModeManager.FOLLOW_UP_LIMIT}), dropping prompt for ${sessionId}`);
      this.notice({
        roomId,
        message: `⚠️ @${this.nameFor(roomId, sessionId)} 忙碌队列已满（${RoomModeManager.FOLLOW_UP_LIMIT} 条），该消息已丢弃`,
      });
      return;
    }
    q.push({ roomId, content, ...(opts !== undefined ? { opts } : {}), ...(budgetId !== undefined ? { budgetId } : {}), ...(flowId !== undefined ? { flowId } : {}) });
    this.followUps.set(sessionId, q);
  }

  /** 回合结束后 drain 该会话的房侧队列：合并为单 prompt，经 sendPrompt 正常登记 guard/opId */
  private drainFollowUps(sessionId: string): void {
    if (this.fencedSessions.has(sessionId)) return;
    if (this.agent.isBusy(sessionId)) return;
    if (this.agent.has?.(sessionId) === false) {
      this.followUps.delete(sessionId);
      return;
    }
    const q = this.followUps.get(sessionId);
    if (!q?.length) return;
    for (let i = q.length - 1; i >= 0; i--) {
      const item = q[i]!;
      const room = this.rooms.get(item.roomId);
      const budget = this.budgets.get(item.roomId);
      const stale =
        (item.budgetId !== undefined && item.budgetId !== budget?.id) ||
        (item.flowId !== undefined && item.flowId !== this.flowIdForRoom(item.roomId)) ||
        (budget?.stopped ?? false);
      if (!room || !room.members.some((m) => m.sessionId === sessionId) || stale) q.splice(i, 1);
    }
    if (!q.length) {
      this.followUps.delete(sessionId);
      return;
    }
    const item = q.shift()!;
    if (!q.length) this.followUps.delete(sessionId);
    this.sendPrompt(item.roomId, sessionId, item.content, item.opts).catch((err) => {
      logError("room-modes followUp drain", err);
      if (isSessionGoneError(err)) {
        this.followUps.delete(sessionId);
        logWarn("room-modes followUp", `dropping queue for ${sessionId}: session gone`);
        this.notice({ roomId: item.roomId, message: `⚠️ @${this.nameFor(item.roomId, sessionId)} 会话未就绪，排队消息已丢弃，请重新发送` });
        return;
      }
      if (err instanceof RoomBudgetExceededError || !this.rooms.get(item.roomId) ||
          (item.budgetId !== undefined && this.budgets.get(item.roomId)?.id !== item.budgetId) ||
          (item.flowId !== undefined && this.flowIdForRoom(item.roomId) !== item.flowId)) return;
      // 发送失败不静默丢：重入队 + 告知
      const cur = this.followUps.get(sessionId);
      if (cur === undefined) this.followUps.set(sessionId, [item]);
      else cur.unshift(item);
      this.notice({ roomId: item.roomId, message: "⚠️ 排队消息补发失败，已暂存待重试" });
    });
  }

  private dropFollowUpsForRoom(roomId: string): void {
    for (const [sid, q] of this.followUps) {
      const kept = q.filter((it) => it.roomId !== roomId);
      if (kept.length === q.length) continue;
      if (kept.length) this.followUps.set(sid, kept);
      else this.followUps.delete(sid);
    }
  }

  private drainAllFollowUps(): void {
    for (const sid of [...this.followUps.keys()]) this.drainFollowUps(sid);
    for (const [roomId, budget] of this.budgets) {
      if (budget.timer && !this.roomHasLiveWork(roomId)) {
        clearTimeout(budget.timer);
        budget.timer = undefined;
      }
    }
  }

  private budgetView(roomId: string) {
    const b = this.budgets.get(roomId);
    if (!b) return undefined;
    return { id: b.id, usedCalls: b.usedCalls, maxCalls: b.maxCalls, deadlineAt: b.deadlineAt, maxConcurrent: b.maxConcurrent, stopped: b.stopped, ...(b.reason !== undefined ? { reason: b.reason } : {}) };
  }

  private roomHasLiveWork(roomId: string): boolean {
    for (const rid of this.promptRooms.values()) if (rid === roomId) return true;
    for (const q of this.followUps.values()) if (q.some((it) => it.roomId === roomId)) return true;
    for (const d of this.autoDecisions.values()) {
      if ((d as { roomId?: string }).roomId === roomId) return true;
    }
    if (this.conductor.hasActiveFlow(roomId)) return true;
    const pf = this.parallelFlows.get(roomId);
    if (pf && !pf.done) return true;
    const pp = this.pipelineFlows.get(roomId);
    if (pp && !pp.done) return true;
    const db = this.debateFlows.get(roomId);
    if (db && !db.done) return true;
    return false;
  }

  private ensureRoomBudget(room: Room): RoomBudgetState {
    const existing = this.budgets.get(room.roomId);
    if (existing?.stopped) {
      const flow = this.conductor.getFlow(room.roomId) as { phase?: string } | undefined;
      if ((room.mode === "conductor" || room.mode === "auto") && flow?.phase === "awaiting-retry") return existing;
      return this.renewRoomBudget(room.roomId, room);
    }
    if (existing && this.roomHasLiveWork(room.roomId)) return existing;
    return this.renewRoomBudget(room.roomId, room);
  }

  private renewRoomBudget(roomId: string, room?: Room): RoomBudgetState {
    const r = room ?? this.rooms.get(roomId);
    const limits = r
      ? roomExecutionLimits(r)
      : { maxConcurrent: null, maxCalls: null, maxFlowDurationMs: null };
    const old = this.budgets.get(roomId);
    if (old?.timer) clearTimeout(old.timer);
    const b: RoomBudgetState = {
      id: randomUUID().slice(0, 8),
      usedCalls: 0,
      maxCalls: limits.maxCalls,
      deadlineAt: limits.maxFlowDurationMs !== null ? Date.now() + limits.maxFlowDurationMs : null,
      maxConcurrent: limits.maxConcurrent,
      stopped: false,
    };
    this.budgets.set(roomId, b);
    this.armBudgetTimer(roomId, b);
    return b;
  }

  private armBudgetTimer(roomId: string, b: RoomBudgetState): void {
    if (b.timer) {
      clearTimeout(b.timer);
      b.timer = undefined;
    }
    if (b.deadlineAt === null || b.stopped) return;
    const remain = Math.max(b.deadlineAt - Date.now(), 0);
    b.timer = setTimeout(() => {
      b.timer = undefined;
      if (this.budgets.get(roomId) !== b || b.stopped) return;
      const left = (b.deadlineAt ?? 0) - Date.now();
      if (left > 0) {
        this.armBudgetTimer(roomId, b);
        return;
      }
      this.exhaustBudget(roomId, "deadline");
    }, Math.min(remain, 2147483647));
    b.timer.unref?.();
  }

  private roomInflightCount(roomId: string): number {
    let n = 0;
    for (const [sid, rid] of this.promptRooms) {
      if (rid === roomId && this.agent.isBusy(sid)) n++;
    }
    return n;
  }

  private exhaustBudget(roomId: string, reason: "call-limit" | "deadline"): void {
    const b = this.budgets.get(roomId);
    if (!b || b.stopped) return;
    b.stopped = true;
    b.reason = reason;
    if (b.timer) {
      clearTimeout(b.timer);
      b.timer = undefined;
    }
    const queuedSids = new Set<string>();
    for (const [sid, q] of this.followUps) {
      if (q.some((it) => it.roomId === roomId)) queuedSids.add(sid);
      const kept = q.filter((it) => it.roomId !== roomId);
      if (kept.length === q.length) continue;
      if (kept.length) this.followUps.set(sid, kept);
      else this.followUps.delete(sid);
    }
    this.autoDecisions.delete(roomId);
    this.interruptRoomFlows(roomId, reason);
    this.conductor.pauseForBudget(roomId, reason, undefined, [...queuedSids]);
    if (reason === "deadline") {
      for (const [sid, rid] of [...this.promptRooms]) {
        if (rid !== roomId) continue;
        void this.cancelOwnedTurn(sid, this.promptTickets.get(sid), roomId, "deadline");
      }
    }
    this.notice({
      roomId,
      message: reason === "deadline" ? "⏱️ 本轮编排已达时长上限，流程已暂停" : "📞 本轮编排已达调用上限，流程已暂停",
      meta: { type: "budget", reasonCode: reason },
    });
  }

  private async cancelOwnedTurn(sessionId: string, ticket: symbol | undefined, roomId: string, reason: "deadline" | "room-removed"): Promise<void> {
    this.fencedSessions.add(sessionId);
    let cancelled = false;
    try {
      await this.agent.cancel(sessionId);
      cancelled = true;
    } catch (err) {
      logError(`room-modes ${reason} cancel`, err);
      if (reason === "deadline") {
        this.notice({ roomId, message: "⚠️ 超时取消在途回合失败，该回合保留待自然结束" });
      }
    } finally {
      this.fencedSessions.delete(sessionId);
    }
    if (!cancelled) {
      this.drainFollowUps(sessionId);
      return;
    }
    if (this.promptTickets.get(sessionId) === ticket) {
      this.onSessionCancelled(sessionId);
    } else {
      this.drainFollowUps(sessionId);
    }
  }

  private interruptRoomFlows(roomId: string, reason: "call-limit" | "deadline"): void {
    const msg = reason === "deadline" ? "流程超时中断" : "调用额度耗尽中断";
    for (const [rid, flow] of this.parallelFlows) {
      if (rid !== roomId || flow.done) continue;
      flow.done = true;
      flow.failureMessage = msg;
      if (flow.pending.size) {
        for (const sid of flow.pending) (flow.failed ??= new Set()).add(sid);
        flow.pending.clear();
      }
      delete flow.summarizing;
      this.emitFlowUpdate(rid);
    }
    for (const [rid, flow] of this.pipelineFlows) {
      if (rid !== roomId || flow.done) continue;
      flow.done = true;
      flow.failed = true;
      flow.failureMessage = msg;
      this.emitFlowUpdate(rid);
    }
    for (const [rid, flow] of this.debateFlows) {
      if (rid !== roomId || flow.done) continue;
      flow.done = true;
      flow.failed = true;
      flow.failureMessage = msg;
      delete flow.summarizing;
      this.emitFlowUpdate(rid);
    }
  }

  private turnTicketCurrent(sessionId: string, ticket: symbol | undefined): boolean {
    return this.promptTickets.get(sessionId) === ticket;
  }

  private clearTurnRegistration(sessionId: string, ticket: symbol | undefined): void {
    if (!this.turnTicketCurrent(sessionId, ticket)) return;
    this.promptRooms.delete(sessionId);
    this.turnFlowCtx.delete(sessionId);
    this.promptTickets.delete(sessionId);
  }

  private async sendControlPrompt(
    roomId: string,
    sessionId: string,
    content: string,
  ): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room?.members.some((m) => m.sessionId === sessionId) || this.agent.has?.(sessionId) === false) {
      throw new Error("room prompt is no longer valid");
    }
    if (this.fencedSessions.has(sessionId) || this.agent.isBusy(sessionId)) {
      throw new Error(`session busy: ${sessionId}`);
    }
    this.controlTurns.set(sessionId, { roomId, kind: "compact" });
    try {
      return await this.agent.prompt(sessionId, content, { queueIfBusy: false, control: "compact" });
    } catch (err) {
      this.controlTurns.delete(sessionId);
      throw err;
    }
  }

  private async sendPrompt(
    roomId: string,
    sessionId: string,
    content: string | PromptContent,
    opts?: PromptOpts,
  ): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room?.members.some((m) => m.sessionId === sessionId) || this.agent.has?.(sessionId) === false) {
      throw new Error("room prompt is no longer valid");
    }
    const budget = this.budgets.get(roomId);
    if (budget?.stopped) throw new RoomBudgetExceededError(roomId, budget.reason ?? "call-limit");
    if (this.fencedSessions.has(sessionId)) {
      this.enqueueFollowUp(roomId, sessionId, content, opts, budget?.id, this.flowIdForRoom(roomId));
      return;
    }
    if (this.agent.isBusy(sessionId)) {
      this.enqueueFollowUp(roomId, sessionId, content, opts, budget?.id, this.flowIdForRoom(roomId));
      return;
    }
    if (budget) {
      if (budget.maxCalls !== null && budget.usedCalls >= budget.maxCalls) {
        this.exhaustBudget(roomId, "call-limit");
        throw new RoomBudgetExceededError(roomId, "call-limit");
      }
      if (budget.deadlineAt !== null && Date.now() >= budget.deadlineAt) {
        this.exhaustBudget(roomId, "deadline");
        throw new RoomBudgetExceededError(roomId, "deadline");
      }
      if (budget.maxConcurrent !== null && this.roomInflightCount(roomId) >= budget.maxConcurrent) {
        this.enqueueFollowUp(roomId, sessionId, content, opts, budget.id, this.flowIdForRoom(roomId));
        return;
      }
      budget.usedCalls++;
    }
    this.promptRooms.set(sessionId, roomId);
    const ticket = Symbol();
    this.promptTickets.set(sessionId, ticket);
    if (this.autoDecisions.has(roomId) && this.rooms.get(roomId)?.conductorId === sessionId) {
      this.decidingTurnLatches.set(sessionId, roomId);
    }
    // 派发时点锁存 flow 上下文：turnEnd flush 时 flow 可能已被 removeFlow，现查必落空
    //（isHiddenTurn/taskIdForTurn/flowIdForRoom 全依赖运行期 flow——worker 孤儿卡与 assistant 泄漏同源）
    const flowId = this.flowIdForRoom(roomId);
    const taskId = this.conductor.taskIdForSession(sessionId, roomId, undefined, undefined, true);
    const hidden = this.isHiddenTurn(sessionId, roomId);
    if (flowId !== undefined || taskId !== undefined || hidden) {
      this.turnFlowCtx.set(sessionId, { roomId, flowId, taskId, hidden });
    } else {
      this.turnFlowCtx.delete(sessionId);
    }
    const unguard = this.noteTurnGuard(sessionId, roomId, content);
    try {
      // queueIfBusy:false——竞态窗内变 busy 抛错转房侧队列，不错误落入 agent 层无 guard 队列
      return await this.agent.prompt(sessionId, content, { ...opts, queueIfBusy: false,
        ...(Array.isArray(content) && content.some((b) => b.type === "attachment") ? {
          attachmentCurrent: () => this.turnTicketCurrent(sessionId, ticket) && !budget?.stopped &&
            !!this.rooms.get(roomId)?.members.some((m) => m.sessionId === sessionId),
        } : {}),
      });
    } catch (err) {
      if (isSessionBusyError(err)) {
        if (budget) budget.usedCalls--;
        if (this.turnTicketCurrent(sessionId, ticket)) {
          this.promptRooms.delete(sessionId);
          this.turnFlowCtx.delete(sessionId);
          this.promptTickets.delete(sessionId);
        }
        unguard();
        if (this.budgets.get(roomId) === budget && this.rooms.get(roomId)) {
          this.enqueueFollowUp(roomId, sessionId, content, opts, budget?.id, flowId);
        }
        return;
      }
      // 发送即失败（session 未知/同步 throw）：不会有 prompt.done/error 兜底，就地清理
      if (this.turnTicketCurrent(sessionId, ticket)) {
        this.promptRooms.delete(sessionId);
        this.turnFlowCtx.delete(sessionId);
        this.promptTickets.delete(sessionId);
      }
      unguard();
      throw err;
    }
  }

  /** 登记回合游标；返回仅在登记未被覆盖时生效的清理函数（供发送失败路径回收） */
  private noteTurnGuard(
    sessionId: string,
    roomId: string,
    content: string | PromptContent,
  ): () => void {
    const prev = this.turnGuards.get(sessionId);
    const entry = {
      roomId,
      content,
      cursor: this.store?.lastUserEntryId("room", roomId) ?? 0,
      retried: prev?.retried ?? false,
    };
    if (!prev && this.turnGuards.size >= MAX_TURN_GUARDS) {
      const oldest = this.turnGuards.keys().next().value;
      if (oldest !== undefined) this.turnGuards.delete(oldest);
    }
    this.turnGuards.set(sessionId, entry);
    return () => {
      if (this.turnGuards.get(sessionId) === entry) this.turnGuards.delete(sessionId);
    };
  }

  /**
   * 游标豁免：被流程吸收/被过滤丢弃的用户条目不改变在途回合的输入，
   * 把该房间各在途回合的游标推进到最新，免触发 handleStaleTurn 作废重跑。
   */
  private excuseRoomTurns(roomId: string): void {
    if (!this.store) return;
    const cursor = this.store.lastUserEntryId("room", roomId);
    for (const guard of this.turnGuards.values()) {
      if (guard.roomId === roomId && guard.cursor !== cursor) {
        guard.cursor = cursor;
      }
    }
  }

  /**
   * onTurnEnd 用：该 turn 的房史游标已被新用户消息推进（上下文过期），
   * 房间侧不落库（输出随后会被作废并按原 prompt 重跑一次）。
   * 已重跑过一次的 turn 强制接受，避免死循环。
   */
  isStaleTurnCommit(sessionId: string, roomId: string): boolean {
    const guard = this.turnGuards.get(sessionId);
    if (!guard || guard.roomId !== roomId || guard.retried || !this.store) return false;
    return this.store.lastUserEntryId("room", roomId) !== guard.cursor;
  }

  /**
   * prompt.done 入口处的 stale 校验：游标推进且未重跑过 → 丢弃输出、按原 prompt 重发一次；
   * 游标未推进 → 正常消费；已重跑过 → 强制接受（上限 1 次）。返回 true 表示本轮输出已处理。
   */
  private handleStaleTurn(sessionId: string): boolean {
    const guard = this.turnGuards.get(sessionId);
    if (!guard) return false;
    const cursor = this.store?.lastUserEntryId("room", guard.roomId) ?? 0;
    if (cursor !== guard.cursor && !guard.retried) {
      guard.retried = true;
      logWarn(
        "room-modes stale",
        `${guard.roomId}:${sessionId} 回合期间上下文已更新，输出作废并按原 prompt 重跑一次`,
      );
      this.sendPrompt(guard.roomId, sessionId, guard.content).catch((err) => {
        if (isSessionBusyError(err)) {
          this.enqueueFollowUp(guard.roomId, sessionId, guard.content);
          return;
        }
        // 重跑发送失败不会有 prompt.error 事件兜底，按 prompt 异常收敛（含 turnGuards 清理）
        logError("room-modes stale retry", err);
        this.finishPromptError(sessionId);
      });
      return true;
    }
    this.turnGuards.delete(sessionId);
    return false;
  }

  private captureArtifacts(sessionId: string, output: string, taskId?: string, roomId?: string, ticket?: symbol): void {
    roomId ??= this.promptRooms.get(sessionId);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) {
      if (this.turnTicketCurrent(sessionId, ticket)) this.promptRooms.delete(sessionId);
      return;
    }
    const result = extractTaskResult(output);
    const author = this.rooms.displayNameForId(roomId, sessionId);
    for (const a of result.artifacts) {
      if (a.type === "file") {
        this.rooms.addFile(roomId, {
          author,
          summary: a.summary,
          path: a.path,
          taskId,
          content: a.content,
        });
      } else if (a.type === "event" && isEventAction(a.action)) {
        this.rooms.addEvent(roomId, {
          author,
          action: a.action,
          summary: a.summary,
          path: a.path,
          taskId,
        });
      }
    }
    if (this.turnTicketCurrent(sessionId, ticket)) this.promptRooms.delete(sessionId);
  }

  private emitModeSelected(e: ModeSelectedEvent): void {
    this.broadcast("room.modeSelected", e as unknown as Record<string, unknown>);
  }

  private emitFlowUpdate(roomId: string): void {
    const flow = this.getFlow(roomId);
    this.broadcast("room.flowUpdate", { roomId, flow });
    this.onFlowCard?.(roomId, flow);
    if (flow?.phase === "done") {
      const b = this.budgets.get(roomId);
      if (b?.timer) {
        clearTimeout(b.timer);
        b.timer = undefined;
      }
    }
    // flow 终态归档：本轮 flow 期间开启且仍 open 的话题自动 resolve（幂等，重复触发无副作用）
    if (flow?.phase === "done" && typeof flow.startedAt === "number") {
      const until = typeof flow.finishedAt === "number" ? flow.finishedAt : Date.now();
      const resolved = this.rooms.resolveTopicsSince(roomId, flow.startedAt, until);
      if (resolved > 0) {
        this.broadcast("room.blackboardUpdate", {
          roomId,
          blackboard: this.rooms.getBlackboard(roomId),
        });
        this.notice({ roomId, message: `📌 本轮 ${resolved} 个未结话题已归档为已结` });
      }
    }
  }

  flowCardRowId(roomId: string): number | undefined {
    return this.conductor.flowCardRowId(roomId);
  }

  setFlowCardRowId(roomId: string, rowId: number): void {
    this.conductor.setFlowCardRowId(roomId, rowId);
  }

  getFlow(roomId: string): Record<string, unknown> | undefined {
    const budget = this.budgetView(roomId);
    const withBudget = (v: Record<string, unknown> | undefined) =>
      v && budget && v.phase !== "done" ? { ...v, budget } : v;
    const conductorFlow = this.conductor.getFlow(roomId);
    if (conductorFlow && conductorFlow.phase !== "done") return withBudget({ ...conductorFlow, mode: "conductor" });
    const parallel = this.parallelFlowView(roomId);
    if (parallel) return withBudget({ ...parallel, mode: "parallel" });
    const pipeline = this.pipelineFlowView(roomId);
    if (pipeline) return withBudget({ ...pipeline, mode: "pipeline" });
    const debate = this.debateFlowView(roomId);
    if (debate) return withBudget({ ...debate, mode: "debate" });
    return withBudget(conductorFlow ? { ...conductorFlow, mode: "conductor" } : undefined);
  }

  observeToolUpdate(sessionId: string, update: unknown): void {
    this.conductor.observeToolUpdate(sessionId, update);
  }

  private parallelFlowView(roomId: string): Record<string, unknown> | undefined {
    const flow = this.parallelFlows.get(roomId);
    if (!flow) return undefined;
    // 任务视图枚举全部已派发成员（pending ∪ results ∪ failed），不随完成缩水
    const all = flow.members ?? [...flow.results.keys(), ...flow.pending, ...(flow.failed ?? [])];
    const tasks = all.map((sid) => ({
      id: sid,
      sessionId: sid,
      name: this.rooms.displayNameForId(roomId, sid),
      status: flow.failed?.has(sid)
        ? "failed"
        : flow.results.has(sid)
          ? "done"
          : this.agent.isBusy(sid)
            ? "running"
            : "pending",
      task: flow.topic,
      dependsOn: [] as string[],
      artifacts: [] as { type: string; path?: string; summary: string }[],
      ...(flow.results.has(sid) ? { output: flow.results.get(sid) } : {}),
    }));
    const done = tasks.filter((t) => t.status === "done").length;
    const running = tasks.filter((t) => t.status === "running").length;
    const pending = tasks.filter((t) => t.status === "pending").length;
    const failed = tasks.filter((t) => t.status === "failed").length;
    return {
      roomId,
      flowId: flow.id,
      startedAt: flow.startedAt,
      phase: flow.done
        ? "done"
        : flow.summarizing || (running === 0 && done + failed === tasks.length)
          ? "summarizing"
          : "working",
      progress: { done, running, pending, failed, total: tasks.length },
      tasks,
      ...(flow.extras?.length ? { supplements: flow.extras } : {}),
      ...(flow.missionId !== undefined ? { missionId: flow.missionId } : {}),
      ...(flow.failureMessage !== undefined ? { failureMessage: flow.failureMessage } : {}),
    };
  }

  private pipelineFlowView(roomId: string): Record<string, unknown> | undefined {
    const flow = this.pipelineFlows.get(roomId);
    if (!flow) return undefined;
    const tasks = flow.order.map((sid, i) => {
      const isDone = i < flow.stage;
      const isCurrent = i === flow.stage;
      return {
        id: `p${i + 1}`,
        sessionId: sid,
        name: this.rooms.displayNameForId(roomId, sid),
        status: isDone
          ? "done"
          : isCurrent
            ? flow.failed
              ? "failed"
              : this.agent.isBusy(sid)
                ? "running"
                : "pending"
            : "pending",
        task: isCurrent ? flow.topic : (isDone ? `已完成：${flow.outputs[i]?.slice(0, 80) ?? ""}` : `等待前序完成`),
        dependsOn: i > 0 ? [`p${i}`] : [],
        artifacts: [] as { type: string; path?: string; summary: string }[],
        ...(isDone && flow.outputs[i] !== undefined ? { output: flow.outputs[i] } : {}),
      };
    });
    const done = tasks.filter((t) => t.status === "done").length;
    const running = tasks.filter((t) => t.status === "running").length;
    const pending = tasks.filter((t) => t.status === "pending").length;
    const failed = tasks.filter((t) => t.status === "failed").length;
    return {
      roomId,
      flowId: flow.id,
      startedAt: flow.startedAt,
      phase: flow.done ? "done" : flow.stage >= flow.order.length ? "summarizing" : "working",
      progress: { done, running, pending, failed, total: tasks.length },
      tasks,
      ...(flow.extras?.length ? { supplements: flow.extras } : {}),
      ...(flow.missionId !== undefined ? { missionId: flow.missionId } : {}),
      ...(flow.failureMessage !== undefined ? { failureMessage: flow.failureMessage } : {}),
    };
  }

  private debateFlowView(roomId: string): Record<string, unknown> | undefined {
    const flow = this.debateFlows.get(roomId);
    if (!flow) return undefined;
    const total = flow.rounds * flow.sides.length;
    const completed = flow.outputs.length;
    const tasks: Record<string, unknown>[] = [];
    for (let i = 0; i < total; i++) {
      const round = Math.floor(i / 2) + 1;
      const side = i % 2;
      const sid = flow.sides[side];
      if (!sid) continue;
      const output = flow.outputs.find((o) => o.round === round && o.side === side);
      const isCurrent = i === completed;
      tasks.push({
        id: `r${round}s${side + 1}`,
        sessionId: sid,
        name: this.rooms.displayNameForId(roomId, sid),
        status: output
          ? "done"
          : isCurrent
            ? flow.failed
              ? "failed"
              : this.agent.isBusy(sid)
                ? "running"
                : "pending"
            : "pending",
        task: `${flow.topic}（第 ${round}/${flow.rounds} 轮 · ${side === 0 ? "正方" : "反方"}）`,
        dependsOn: [] as string[],
        artifacts: [] as { type: string; path?: string; summary: string }[],
        ...(output ? { output: output.text } : {}),
      });
    }
    tasks.push({
      id: "judge",
      sessionId: flow.judge,
      name: this.rooms.displayNameForId(roomId, flow.judge),
      status: completed >= total
        ? flow.failed
          ? "failed"
          : this.agent.isBusy(flow.judge)
            ? "running"
            : flow.done
              ? "done"
              : "pending"
        : "pending",
      task: `裁判总结：${flow.topic}`,
      dependsOn: flow.sides.map((_, i) => `r${flow.rounds}s${i + 1}`),
      artifacts: [] as { type: string; path?: string; summary: string }[],
    });
    const done = tasks.filter((t) => t.status === "done").length;
    const running = tasks.filter((t) => t.status === "running").length;
    const pending = tasks.filter((t) => t.status === "pending").length;
    const failed = tasks.filter((t) => t.status === "failed").length;
    return {
      roomId,
      flowId: flow.id,
      startedAt: flow.startedAt,
      phase: flow.done ? "done" : completed >= total ? "summarizing" : "working",
      progress: { done, running, pending, failed, total: tasks.length },
      tasks,
      ...(flow.extras?.length ? { supplements: flow.extras } : {}),
      ...(flow.missionId !== undefined ? { missionId: flow.missionId } : {}),
      ...(flow.failureMessage !== undefined ? { failureMessage: flow.failureMessage } : {}),
    };
  }

  /** 当前房间是否有进行中的编排流（已收尾的 done 快照不算） */
  hasActiveFlow(roomId: string): boolean {
    if (this.conductor.hasActiveFlow(roomId)) return true;
    const p = this.parallelFlows.get(roomId);
    if (p && !p.done) return true;
    const pipe = this.pipelineFlows.get(roomId);
    if (pipe && !pipe.done) return true;
    const d = this.debateFlows.get(roomId);
    if (d && !d.done) return true;
    if (this.autoDecisions.has(roomId)) return true;
    return false;
  }

  /** 取消当前房间的所有活动流 */
  async cancelActive(roomId: string, reason?: string): Promise<void> {
    const room = this.rooms.get(roomId);
    const owned = new Set(
      (room?.members ?? [])
        .map((m) => m.sessionId)
        .filter((sid) => this.roomIdForTurn(sid) === roomId),
    );
    const toCancel = new Set<string>();
    const touched = this.conductor.cancel(roomId, reason);
    for (const sid of touched) toCancel.add(sid);
    const pFlow = this.parallelFlows.get(roomId);
    if (pFlow) {
      for (const sid of pFlow.pending) toCancel.add(sid);
      if (pFlow.summarizing && pFlow.summarizer) toCancel.add(pFlow.summarizer);
    }
    const pipe = this.pipelineFlows.get(roomId);
    if (pipe) toCancel.add(pipe.order[pipe.stage]!);
    const debate = this.debateFlows.get(roomId);
    if (debate) {
      toCancel.add(debate.sides[debate.sideIndex]!);
      toCancel.add(debate.judge);
    }
    this.parallelFlows.delete(roomId);
    this.pipelineFlows.delete(roomId);
    this.debateFlows.delete(roomId);
    this.dropFollowUpsForRoom(roomId);
    const budget = this.budgets.get(roomId);
    if (budget) {
      budget.stopped = true;
      if (budget.timer) {
        clearTimeout(budget.timer);
        budget.timer = undefined;
      }
    }
    this.clearSubMode(roomId);
    const host = this.hostFor(roomId);
    if (this.autoDecisions.has(roomId)) {
      this.autoDecisions.delete(roomId);
      toCancel.add(host);
    }
    if (room?.conductorId && (touched.length > 0 || this.agent.isBusy(room.conductorId))) {
      toCancel.add(room.conductorId);
    }
    for (const sid of owned) toCancel.add(sid);
    for (const sid of toCancel) {
      if (!owned.has(sid)) continue;
      if (this.agent.isBusy(sid)) {
        try {
          await this.agent.cancel(sid);
        } catch {
          /* ignore */
        }
      }
    }
    this.emitFlowUpdate(roomId);
  }

  /**
   * 活跃流程中的新消息优先被吸收：先答复指向用户的求助，
   * 否则作为补充信息并入当前流程。返回被重新唤醒/通知的 sessionId，
   * 返回 undefined 表示当前阶段不吸收（如 awaiting-retry，走旧的取消-重来语义）。
   */
  private absorbActiveMessage(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): string[] | undefined {
    const roomId = room.roomId;

    const attachments = options?.content?.filter((b) => b.type !== "text") ?? [];
    this.conductor.addAttachments(roomId, attachments);
    const pendingClar = this.conductor.pendingClarification(roomId);
    if (pendingClar) {
      const intent = helpAnswerIntent(text, options?.params);
      if (intent) {
        const targeted = intent.helpId === undefined || intent.helpId === pendingClar.id;
        if (targeted && !intent.text.trim()) {
          this.notice({
            roomId,
            message: "答复不能为空，请补充内容后重新答复",
          });
          return [];
        }
        if (targeted && this.conductor.answerClarification(roomId, intent.text, intent.helpId, () => this.renewBudgetIfStopped(roomId))) {
          this.notice({
            roomId,
            message: "已收到你的答复，指挥家继续规划中…",
          });
          return [];
        }
      }
      this.conductor.addSupplement(roomId, text);
      this.notice({
        roomId,
        message: `📝 已并入当前流程的补充：${text.slice(0, 80)}。仍在等待答复的问题：${pendingClar.questions
          .map((q, i) => `${i + 1}. ${q}`)
          .join("；")
          .slice(0, 200)}（回复「答：内容」即可答复）`,
      });
      return [];
    }

    // 1. 指向用户的定向求助待答复：仅显式答复（replyTo/answer 参数或「答：」前缀）消费为答案；
    //    追问、补充等普通消息不再默认当作答案，而是并入流程并提醒仍在等待答复
    const pendingUser = this.conductor.pendingUserHelps(roomId);
    if (pendingUser.length > 0) {
      const intent = helpAnswerIntent(text, options?.params);
      if (intent) {
        const helped = this.conductor.answerUserHelp(roomId, intent.text, intent.helpId);
        if (helped.length > 0) {
          this.notice({
            roomId,
            message: `已将你的回复转达给 ${helped.map((sid) => `@${this.nameFor(roomId, sid)}`).join("、")}，任务继续`,
          });
          return helped;
        }
      }
      const merged = this.conductor.addSupplement(roomId, text);
      const waiting = pendingUser
        .map((e) => `@${this.nameFor(roomId, e.from)} 的提问「${e.question.slice(0, 80)}」`)
        .join("；");
      this.notice({
        roomId,
        message: `${merged ? "📝 已并入当前流程的补充" : "📝 已记录"}：${text.slice(0, 80)}。仍在等待答复的求助：${waiting}（回复「答：内容」即可答复）`,
      });
      return [];
    }

    // 2. conductor 流程：并入 supplements，注入后续派发/验收/汇总
    if (this.conductor.addSupplement(roomId, text)) {
      this.notice({
        roomId,
        message: `📝 已并入当前流程的补充：${text.slice(0, 80)}（如需中止请发送 /stop 或“取消”）`,
      });
      return [];
    }

    // 3. 其他编排模式：作为 extras 注入后续 prompt（done 快照不再吸收）
    const pFlow = this.parallelFlows.get(roomId);
    if (pFlow && !pFlow.done && !pFlow.summarizing) {
      if (attachments.length) (pFlow.content ??= []).push(...attachments);
      (pFlow.extras ??= []).push(text);
      this.notice({ roomId, message: `📝 补充信息已记录，将在汇总时纳入：${text.slice(0, 80)}` });
      return [];
    }
    const pipe = this.pipelineFlows.get(roomId);
    if (pipe && !pipe.done) {
      if (attachments.length) (pipe.content ??= []).push(...attachments);
      (pipe.extras ??= []).push(text);
      this.notice({ roomId, message: `📝 补充信息已记录，将在后续阶段纳入：${text.slice(0, 80)}` });
      return [];
    }
    const debate = this.debateFlows.get(roomId);
    if (debate && !debate.done && !debate.summarizing) {
      if (attachments.length) (debate.content ??= []).push(...attachments);
      (debate.extras ??= []).push(text);
      this.notice({ roomId, message: `📝 补充信息已记录，将在后续发言中纳入：${text.slice(0, 80)}` });
      return [];
    }

    // 4. auto 决策进行中：并入决策上下文
    const autoCtx = this.autoDecisions.get(roomId);
    if (autoCtx && autoCtx.roomId === roomId) {
      if (attachments.length) (autoCtx.content ??= []).push(...attachments);
      autoCtx.note = autoCtx.note ? `${autoCtx.note}\n\n用户补充：${text}` : `用户补充：${text}`;
      this.notice({ roomId, message: `📝 补充信息已并入本轮决策：${text.slice(0, 80)}` });
      return [];
    }

    return undefined;
  }

  /**
   * 仅把补充并入当前活跃编排（clarification/user-help/supplements/extras/决策上下文），
   * 不触发 cancel/restart；无吸收路径（含 awaiting-retry）返回 false。
   */
  /** 活跃 flow 的归属校验：明确归属他人（missionId 打标且非 done 快照）时返回其 id */
  private foreignFlowOwner(roomId: string, missionId: string): string | undefined {
    const flow = this.getFlow(roomId);
    if (!flow || String(flow.phase ?? "") === "done") return undefined;
    const owner = flowOwnerOf(flow);
    return owner !== missionId ? owner : undefined;
  }

  supplementActive(room: Room, text: string, missionId?: string): boolean {
    if (!this.hasActiveFlow(room.roomId)) return false;
    const flow = this.getFlow(room.roomId);
    if (flow?.phase === "awaiting-retry") return false;
    // 归属预检：明确归属他人的活跃 flow 不吸收外来 mission 的补充
    if (missionId && this.foreignFlowOwner(room.roomId, missionId) !== undefined) return false;
    const absorbed = this.absorbActiveMessage(room, text, {});
    if (absorbed === undefined) return false;
    this.emitFlowUpdate(room.roomId);
    return true;
  }

  /** 处理一条新的房间消息 */
  async handle(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const last = this.lastAuto.get(room.roomId);
    if (last) {
      this.lastAuto.delete(room.roomId);
      const accepted = room.mode === "auto";
      const entries = this.autoHistory.get(room.roomId);
      const entry = entries?.find((e) => e.at === last.at);
      if (entry) entry.accepted = accepted;
    }

    const refs = this.rooms.parseArtifactRefs(room.roomId, text);
    const artifactContext = refs.length > 0
      ? { ...(options?.artifactContext ?? {}), refs: [...new Set([...(options?.artifactContext?.refs ?? []), ...refs])] }
      : options?.artifactContext;
    const mergedOptions: PromptOptions = { ...options, artifactContext };

    // 斜杠是成员控制语义，先于模式编排与流程吸收：
    // 整文本为 agent 命令（/cmd @成员）或 mention 段为命令（@成员 /cmd）时直走 mention 派发，
    // conductor/auto/pipeline 等模式不得把命令稀释进编排包装；无 @ 裸斜杠由上游 needs-mention 拦截
    if (this.slashIntent(room, text, options)) {
      return this.handleMention(room, text, mergedOptions);
    }

    // g1①僵尸 flow 收割：仅限无归属普通编排；其他 mission 拥有的 flow 即使暂无 busy
    // 也可能是等待输入/重试中的真实占用，必须交给归属保护显式拒绝，不能当残余清掉。
    const missionDispatchId = options?.missionId;
    if (missionDispatchId && this.hasActiveFlow(room.roomId)) {
      const f = this.getFlow(room.roomId);
      if (f?.missionId !== missionDispatchId && flowOwnerOf(f) === undefined &&
          !room.members.some((mem) => this.agent.isBusy(mem.sessionId))) {
        await this.cancelActive(room.roomId, "清理无活跃成员的残余 flow");
        this.emitFlowUpdate(room.roomId);
      }
    }
    // 活跃流程中的新消息默认视为补充/答复，不再取消编排；显式取消词或 /stop 除外
    if (this.hasActiveFlow(room.roomId)) {
      // mission 启动不是补充：真占用只认其他 missionId；普通/残留 flow 按新指令重置，
      // 契约文本绝不走 absorb，避免被吞成旧流程补充。
      const mid = options?.missionId;
      if (mid) {
        const owner = this.foreignFlowOwner(room.roomId, mid);
        if (owner !== undefined) {
          throw new Error(`room ${room.roomId} occupied by an active flow of mission ${owner}`);
        }
        await this.cancelActive(room.roomId, "收到目标工单，当前流程已重置");
      } else {
        if (CANCEL_TEXT.test(text.trim()) && !helpAnswerIntent(text, options?.params)) {
          await this.cancelActive(room.roomId, "用户取消当前流程");
          this.emitFlowUpdate(room.roomId);
          return { sent: [], mentioned: [], skipped: [] };
        }
        if (executionContinuation(text, true) && this.rooms.route(room.roomId, text).mentioned.length === 0 &&
            !Array.isArray(options?.params?.targets) && this.conductor.continueFlow(room.roomId, text, () => {
              this.conductor.addAttachments(room.roomId, options?.content?.filter((b) => b.type !== "text") ?? []);
              this.renewBudgetIfStopped(room.roomId);
            })) {
          this.setSubMode(room.roomId, "conductor", room.conductorId, undefined);
          this.excuseRoomTurns(room.roomId);
          this.emitFlowUpdate(room.roomId);
          return { sent: [], mentioned: [], skipped: [] };
        }
        const absorbed = this.absorbActiveMessage(room, text, options);
        if (absorbed) {
          // 消息已被流程吸收（supplement/extras/答复/决策上下文），在途回合
          // 输入未变——推进 stale 游标豁免作废重跑，避免同 prompt 白跑一轮
          this.excuseRoomTurns(room.roomId);
          this.emitFlowUpdate(room.roomId);
          return { sent: absorbed, mentioned: [], skipped: [] };
        }
        await this.cancelActive(room.roomId, "收到新消息，当前流程已取消");
      }
    }

    const previous = this.getFlow(room.roomId);
    if (!options?.missionId && executionContinuation(text) && previous?.phase === "done") {
      mergedOptions.note = [mergedOptions.note,
        `上一轮目标与对话结果（仅供规划，不替代本轮执行证据；不要重复已完成动作，也不代表用户已验收）：\n${JSON.stringify({ previous })}`,
      ].filter(Boolean).join("\n\n");
    }
    this.conductor.clearCompleted(room.roomId);

    // nano 相关性过滤：仅作用于 auto/mention 的广播唤起路径；
    // 显式 @ 点名或 params.targets 是用户明确意图，直通不过滤。
    if (
      this.relevanceFilter &&
      !options?.bypassFilter &&
      !options?.content?.some((block) => block.type !== "text") &&
      (room.mode === "auto" || room.mode === "mention")
    ) {
      const explicit =
        this.rooms.route(room.roomId, text).mentioned.length > 0 ||
        (Array.isArray(options?.params?.targets) &&
          (options.params.targets as unknown[]).length > 0);
      // 待答豁免：成员正等待用户回答（澄清中/awaiting-retry 交还用户）时，
      // 「好/可以/收到」这类正反短答是答复而非闲聊，跳过过滤直接放行
      const awaitingAnswer =
        this.conductor.pendingClarification(room.roomId) !== undefined ||
        this.getFlow(room.roomId)?.waitingFor === "user";
      if (!explicit && !awaitingAnswer) {
        const expects = options?.params;
        const expectsFlow = expects?.expectedFlowId !== undefined ? expects.expectedFlowId : undefined;
        const expectsMission = expects?.expectedMissionId !== undefined ? expects.expectedMissionId : undefined;
        const expectsState = expects?.expectedFlowState;
        const expectsMode = expects?.expectedRoomMode;
        const guarded = expectsFlow !== undefined || expectsMission !== undefined || expectsState !== undefined || expectsMode !== undefined;
        const preFlow = guarded ? this.getFlow(room.roomId) : undefined;
        const preFlowId = (preFlow?.flowId as string | undefined) ?? null;
        const preMissionId = (preFlow?.missionId as string | undefined) ?? null;
        const preActive = preFlow !== undefined ? true : this.hasActiveFlow(room.roomId);
        const preState = clientMessageFlowState(preFlow, this.subModeFor(room.roomId)?.mode);
        const preMode = room.mode;
        const relevant = await this.relevanceFilter(room, text, options?.note);
        if (guarded) {
          const curFlow = this.getFlow(room.roomId);
          const curFlowId = (curFlow?.flowId as string | undefined) ?? null;
          const curMissionId = (curFlow?.missionId as string | undefined) ?? null;
          const curActive = curFlow !== undefined || this.hasActiveFlow(room.roomId);
          if (
            (expectsFlow !== undefined && (curFlowId !== preFlowId || curActive !== preActive)) ||
            (expectsMission !== undefined && curMissionId !== preMissionId) ||
            (expectsState !== undefined && clientMessageFlowState(curFlow, this.subModeFor(room.roomId)?.mode) !== preState) ||
            (expectsMode !== undefined && room.mode !== preMode)
          ) {
            throw new Error("client_message_context_changed");
          }
        }
        if (!relevant) {
          // 闲聊被丢弃、无任何派发：在途回合输入不受影响，豁免作废重跑
          this.excuseRoomTurns(room.roomId);
          this.rooms.addEvent(room.roomId, {
            author: "hub",
            action: "filter",
            summary: `过滤低相关消息：${text.slice(0, 80)}`,
          });
          this.notice({
            roomId: room.roomId,
            message: `💤 该消息被判定为闲聊已忽略：${text.slice(0, 80)}（如需执行请 @ 成员或描述任务）`,
          });
          return { sent: [], mentioned: [], skipped: [] };
        }
      }
    }

    if (room.mode === "auto") {
      this.ensureRoomBudget(room);
      const result = await this.handleAuto(room, text, mergedOptions);
      this.emitFlowUpdate(room.roomId);
      return result;
    }

    this.setSubMode(room.roomId, room.mode, undefined, undefined);
    this.ensureRoomBudget(room);
    const result = await this.executeMode(room, room.mode, text, mergedOptions);
    this.emitFlowUpdate(room.roomId);
    return result;
  }

  /** prompt 完成时的回调 */
  async onPromptDone(sessionId: string, output: string): Promise<boolean> {
    const ticket = this.promptTickets.get(sessionId);
    const turnRoomId = this.promptRooms.get(sessionId);
    try {
      return await this.finishPromptDone(sessionId, output, ticket, turnRoomId);
    } finally {
      this.clearTurnRegistration(sessionId, ticket);
      this.drainAllFollowUps();
    }
  }

  private async finishPromptDone(sessionId: string, output: string, ticket?: symbol, turnRoomId?: string): Promise<boolean> {
    if (this.controlTurns.delete(sessionId)) return true;
    // turn 提交不变量：上下文游标推进的输出作废重跑（≤1 次）
    if (this.handleStaleTurn(sessionId)) return true;
    // auto 决策完成
    const autoCtx = turnRoomId === undefined ? undefined : this.autoDecisions.get(turnRoomId);
    if (autoCtx && autoCtx.roomId === turnRoomId) {
      this.autoDecisions.delete(autoCtx.roomId);
      if (this.turnTicketCurrent(sessionId, ticket)) this.promptRooms.delete(sessionId);
      const room = this.rooms.get(autoCtx.roomId);
      if (!room) {
        logWarn("room-modes auto", `auto 决策完成但房间不存在：${autoCtx.roomId}`);
        return true;
      }
      const decision = this.parseAutoDecision(output);
      // 一期日志对：shadow 判决 vs 主持人实际裁决，攒标注数据
      if (autoCtx.decideInput) {
        try {
          this.modeDecider?.recordHostOutcome(autoCtx.decideInput, autoCtx.shadow, decision.mode);
        } catch {}
      }
      this.recordAutoMode(room.roomId, decision.mode, decision.reason);
      // 退化检测：conductor 全部任务指向同一成员时，编排开销无意义，降级执行
      let mode = decision.mode;
      let params = decision.params;
      // 短回答兜底：判 self 但消息是 ≤10 字正反确认形态且房内有待答状态时，
      // 多半是答复上文问题而非独立闲聊——回退派发最后发言成员（无待答不回退）
      if (mode === "self") {
        const SHORT_ANSWER = /^[\s\S]{1,10}$/;
        const AFFIRM = /好|嗯|可以|是的|行|对|不|继续|ok|yes|sure|no/i;
        const lastSpeaker = this.lastMemberSpeaker(room);
        const awaiting =
          this.conductor.pendingClarification(room.roomId) !== undefined ||
          this.getFlow(room.roomId)?.waitingFor === "user";
        if (SHORT_ANSWER.test(autoCtx.text.trim()) && AFFIRM.test(autoCtx.text) &&
            awaiting && lastSpeaker) {
          mode = "mention";
          params = { targets: [lastSpeaker] };
          logWarn("room-modes auto", `短回答兜底：self→mention @${lastSpeaker}`);
        }
      }
      if (mode === "conductor" && !autoCtx.missionId && !autoCtx.goal && !autoCtx.acceptanceCriteria?.length &&
          !(typeof params?.goal === "string" && params.goal.trim()) &&
          !(Array.isArray(params?.acceptanceCriteria) && params.acceptanceCriteria.length > 0) &&
          Array.isArray(params?.tasks) && params.tasks.length > 0 &&
          !(params.tasks as { dependsOn?: unknown[] }[]).some((t) => t.dependsOn?.length)) {
        const resolved = (params.tasks as { to?: unknown }[]).map((t) =>
          typeof t.to === "string" ? resolveMemberByString(room, t.to)?.sessionId : undefined,
        );
        if (resolved.every(Boolean) && new Set(resolved).size === 1) {
          const only = resolved[0]!;
          if (only === room.conductorId) {
            mode = "self";
            params = undefined;
          } else {
            mode = "mention";
            params = { targets: [only] };
          }
          logWarn("room-modes auto", `conductor 任务全部指向 ${only}，降级为 ${mode}`);
        }
      }
      const label = MODE_LABELS[mode] ?? mode;
      const viaLabel = decision.via === "fallback" ? "兜底" : "LLM";
      logWarn("room-modes auto", `解析决策：mode=${mode}，reason=${decision.reason}`);
      this.setSubMode(room.roomId, mode, this.activeSpeakerFor(room, mode, params), decision.reason);
      this.notice({
        roomId: room.roomId,
        message: `🎛️ 本轮自动选择：${label}（${viaLabel}）${decision.reason ? ` —— ${decision.reason}` : ""}`,
      });
      const result = await this.executeMode(room, mode, autoCtx.text, {
        note: autoCtx.note,
        quote: autoCtx.quote,
        content: autoCtx.content,
        sessionNote: autoCtx.sessionNote,
        params,
        artifactContext: autoCtx.artifactContext,
        missionId: autoCtx.missionId,
        goal: autoCtx.goal,
        acceptanceCriteria: autoCtx.acceptanceCriteria,
        decisionVia: viaLabel,
      });
      logWarn("room-modes auto", `executeMode 完成：sent=[${result.sent.join(", ")}]，skipped=[${result.skipped.join(", ")}]`);
      this.emitFlowUpdate(room.roomId);
      return true;
    }

    // conductor 编排
    const claimRoom = this.conductor.getFlowForSession(sessionId)?.roomId;
    const conductorRoom =
      turnRoomId === undefined || (claimRoom !== undefined && claimRoom !== turnRoomId)
        ? undefined
        : await this.conductor.onPromptDone(sessionId, output);
    if (conductorRoom) {
      if (!this.conductor.hasActiveFlow(conductorRoom)) this.clearSubMode(conductorRoom);
      this.emitFlowUpdate(conductorRoom);
      return true;
    }

    // 其他流程
    const parallelRoom = this.onParallelDone(sessionId, output, turnRoomId, ticket);
    if (parallelRoom) {
      this.emitFlowUpdate(parallelRoom);
      return true;
    }
    const pipelineRoom = this.onPipelineDone(sessionId, output, turnRoomId, ticket);
    if (pipelineRoom) {
      this.emitFlowUpdate(pipelineRoom);
      return true;
    }
    const debateRoom = this.onDebateDone(sessionId, output, turnRoomId, ticket);
    if (debateRoom) {
      this.emitFlowUpdate(debateRoom);
      return true;
    }

    // AI 间协作总线（房间级，非 flow 成员也能主动澄清/复核/移交）：带轮次预算与防环
    if (turnRoomId !== undefined && this.collabTurn(sessionId, turnRoomId, output)) {
      this.emitFlowUpdate(turnRoomId);
      return true;
    }

    // mention / 普通点名 / 汇总者等：统一提取 artifact 写入房间 registry
    const endedRoomId = turnRoomId;
    this.captureArtifacts(sessionId, output, undefined, endedRoomId, ticket);
    // 汇总者/裁判的最终答复完成 → 快照转 done（此前保持 summarizing 供面板查看进度）
    for (const [rid, f] of this.parallelFlows) {
      if (rid !== turnRoomId) continue;
      if (f.summarizing && f.summarizer === sessionId) {
        f.done = true;
        delete f.summarizing;
        this.emitFlowUpdate(rid);
      }
    }
    for (const [rid, f] of this.debateFlows) {
      if (rid !== turnRoomId) continue;
      if (f.summarizing && f.judge === sessionId) {
        f.done = true;
        delete f.summarizing;
        this.emitFlowUpdate(rid);
      }
    }
    // 房间回合结束（无剩余流、无在途 prompt）→ 清除子模式徽标
    if (
      endedRoomId &&
      !this.hasActiveFlow(endedRoomId) &&
      ![...this.promptRooms.values()].includes(endedRoomId)
    ) {
      this.clearSubMode(endedRoomId);
    }
    return false;
  }

  /** 惰性清理过期协作状态：挂起交换超 TTL、过期防环对、过期预算窗口 */
  private purgeStaleCollabState(now = Date.now()): void {
    for (const [k, ex] of this.roomCollabs) {
      if (now - ex.at >= ROOM_COLLAB_TTL_MS) this.roomCollabs.delete(k);
    }
    for (const [roomId, pairs] of this.roomCollabPairs) {
      for (const [k, t] of pairs) if (now - t >= ROOM_COLLAB_PAIR_TTL_MS) pairs.delete(k);
      if (pairs.size === 0) this.roomCollabPairs.delete(roomId);
    }
    for (const [roomId, b] of this.roomCollabBudget) {
      if (now - b.at >= ROOM_COLLAB_WINDOW_MS) this.roomCollabBudget.delete(roomId);
    }
  }

  /** 房间级协作总线预算校验：10 分钟窗口上限 + 同对/反向对 5 分钟内防环；返回拒绝原因 */
  private roomCollabDeny(roomId: string, from: string, to: string): string | undefined {
    const now = Date.now();
    const b = this.roomCollabBudget.get(roomId);
    if (b && now - b.at < ROOM_COLLAB_WINDOW_MS && b.count >= ROOM_COLLAB_MAX_PER_WINDOW) {
      return `协作预算已用完（10 分钟内最多 ${ROOM_COLLAB_MAX_PER_WINDOW} 次）`;
    }
    const pairs = this.roomCollabPairs.get(roomId);
    const recent = (t: number | undefined) => t !== undefined && now - t < ROOM_COLLAB_PAIR_TTL_MS;
    if (pairs && (recent(pairs.get(`${from}->${to}`)) || recent(pairs.get(`${to}->${from}`)))) {
      return `与 @${this.nameFor(roomId, to)} 刚协作过（防环）`;
    }
    return undefined;
  }

  private roomCollabRecord(roomId: string, from: string, to: string): void {
    const now = Date.now();
    const b = this.roomCollabBudget.get(roomId);
    if (!b || now - b.at >= ROOM_COLLAB_WINDOW_MS) this.roomCollabBudget.set(roomId, { at: now, count: 1 });
    else b.count += 1;
    let pairs = this.roomCollabPairs.get(roomId);
    if (!pairs) {
      pairs = new Map<string, number>();
      this.roomCollabPairs.set(roomId, pairs);
    }
    pairs.set(`${from}->${to}`, now);
    for (const [k, t] of pairs) if (now - t >= ROOM_COLLAB_PAIR_TTL_MS) pairs.delete(k);
  }

  /**
   * 房间级协作总线：成员输出中的 {"collab":{...}}（或 {"help":{"to":"成员"...}}）直接转给目标成员；
   * 目标成员的下一轮输出作为答复转回原请求者继续（clarify/review）；handoff 一次性转交不回传。
   * 返回 true 表示该回合已被总线消费。
   */
  private collabTurn(sessionId: string, roomId: string, output: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    this.purgeStaleCollabState();
    const key = `${roomId}:${sessionId}`;
    const pending = this.roomCollabs.get(key);
    if (pending) {
      this.roomCollabs.delete(key);
      const requester = room.members.find((m) => m.sessionId === pending.from);
      if (!requester) return false;
      const helperName = this.nameFor(roomId, sessionId);
      const prompt = collabResumePrompt({
        kind: pending.kind,
        fromLabel: `@${helperName}`,
        question: pending.question,
        answer: output.trim(),
        task: pending.question,
        remaining: 0,
      });
      this.notice({
        roomId,
        message: `🤝 @${helperName} 已回复 @${this.nameFor(roomId, pending.from)} 的${pending.kind === "review" ? "独立复核" : "澄清"}请求`,
      });
      this.sendPrompt(roomId, pending.from, prompt).catch((err) => {
        logError("room-modes collab resume", err);
        this.notice({
          roomId,
          message: `协作答复转回 @${this.nameFor(roomId, pending.from)} 失败：${err instanceof Error ? err.message : String(err)}`,
        });
      });
      return true;
    }
    const req = extractHelpRequest(output);
    if (!req) return false;
    const toRaw = req.to.trim();
    if (toRaw === "" || /^(user|用户|我)$/i.test(toRaw)) return false;
    const target = resolveMemberByString(room, toRaw);
    if (!target || target.sessionId === sessionId) return false;
    const kind = req.kind ?? "clarify";
    const deny = this.roomCollabDeny(roomId, sessionId, target.sessionId);
    if (deny) {
      this.notice({
        roomId,
        message: `🛑 @${this.nameFor(roomId, sessionId)} 向 @${this.nameFor(roomId, target.sessionId)} 的协作请求被拦回：${deny}，请基于现有信息自行决策继续`,
      });
      return false;
    }
    this.roomCollabRecord(roomId, sessionId, target.sessionId);
    const fromName = this.nameFor(roomId, sessionId);
    const toName = this.nameFor(roomId, target.sessionId);
    const prompt = collabRequestPrompt({
      roomName: room.name,
      fromName,
      toName,
      kind,
      question: req.question,
      context: req.context ?? output.trim().slice(-1500),
    });
    if (kind === "handoff") {
      this.notice({ roomId, message: `↪️ @${fromName} 将任务移交给 @${toName}：${req.question.slice(0, 140)}` });
      this.sendPrompt(roomId, target.sessionId, prompt).catch((err) => {
        logError("room-modes collab handoff", err);
        this.notice({ roomId, message: `移交给 @${toName} 失败：${err instanceof Error ? err.message : String(err)}` });
      });
      return true;
    }
    const targetKey = `${roomId}:${target.sessionId}`;
    this.roomCollabs.set(targetKey, {
      id: randomUUID().slice(0, 8),
      roomId,
      from: sessionId,
      to: target.sessionId,
      kind,
      question: req.question,
      context: req.context,
      at: Date.now(),
    });
    this.notice({
      roomId,
      message: `🤝 @${fromName} 请 @${toName} ${kind === "review" ? "独立复核" : "澄清"}：${req.question.slice(0, 160)}`,
    });
    this.sendPrompt(roomId, target.sessionId, prompt).catch((err) => {
      logError("room-modes collab request", err);
      this.roomCollabs.delete(targetKey);
      this.notice({ roomId, message: `向 @${toName} 转达协作请求失败：${err instanceof Error ? err.message : String(err)}` });
    });
    return true;
  }

  /** 手动 compact 防撞窗口释放：房侧正规队列补一次 drain（中心 Agent 层无法感知房间 guard 队列） */
  onCompactionHoldReleased(sessionId: string): void {
    this.drainFollowUps(sessionId);
  }

  /**
   * 房间删除/解散：收敛该房间全部编排与回合状态（flow、游标、in-flight 派发登记）。
   * 不清理 promptRooms/turnGuards 中指向其他房间的条目；在途 prompt 后续 done/error 仍会走正常路径。
   */
  onRoomRemoved(roomId: string): void {
    for (const [sid, rid] of [...this.promptRooms]) {
      if (rid === roomId && this.agent.isBusy(sid)) {
        void this.cancelOwnedTurn(sid, this.promptTickets.get(sid), roomId, "room-removed");
      }
    }
    const budget = this.budgets.get(roomId);
    if (budget?.timer) clearTimeout(budget.timer);
    this.budgets.delete(roomId);
    this.roomSubMode.delete(roomId);
    this.autoHistory.delete(roomId);
    this.lastAuto.delete(roomId);
    for (const [sid, rid] of this.decidingTurnLatches) {
      if (rid === roomId) this.decidingTurnLatches.delete(sid);
    }
    for (const [sid, ctx] of this.turnFlowCtx) {
      if (ctx.roomId === roomId) this.turnFlowCtx.delete(sid);
    }
    for (const [sid, ctx] of this.autoDecisions) {
      if (ctx.roomId === roomId) this.autoDecisions.delete(sid);
    }
    for (const [sid, rid] of this.promptRooms) {
      if (rid === roomId) this.promptRooms.delete(sid);
    }
    for (const [sid, g] of this.turnGuards) {
      if (g.roomId === roomId) this.turnGuards.delete(sid);
    }
    for (const [sid, ctl] of this.controlTurns) {
      if (ctl.roomId === roomId) this.controlTurns.delete(sid);
    }
    this.parallelFlows.delete(roomId);
    this.pipelineFlows.delete(roomId);
    this.debateFlows.delete(roomId);
    for (const [k, ex] of this.roomCollabs) {
      if (ex.roomId === roomId) this.roomCollabs.delete(k);
    }
    this.roomCollabBudget.delete(roomId);
    this.roomCollabPairs.delete(roomId);
    this.conductor.dropRoom(roomId);
    this.dropFollowUpsForRoom(roomId);
    this.broadcast("room.flowUpdate", { roomId, flow: null });
  }

  /**
   * 成员级取消（用户 /stop、session.cancel）：收敛该会话在编排中的悬挂状态。
   * conductor 任务标 failed 终态（不自动重派）；auto 决策中止；其余模式复用 onPromptError 的终态收敛。
   */
  onSessionCancelled(sessionId: string): void {
    const ticket = this.promptTickets.get(sessionId);
    const turnRoomId = this.promptRooms.get(sessionId);
    try {
      if (this.controlTurns.delete(sessionId)) return;
      if (this.turnTicketCurrent(sessionId, ticket)) {
        this.turnGuards.delete(sessionId);
        this.decidingTurnLatches.delete(sessionId);
        this.turnFlowCtx.delete(sessionId);
      }
      const autoCtx = turnRoomId === undefined ? undefined : this.autoDecisions.get(turnRoomId);
      if (autoCtx && autoCtx.roomId === turnRoomId) {
        this.autoDecisions.delete(autoCtx.roomId);
        if (this.turnTicketCurrent(sessionId, ticket)) this.promptRooms.delete(sessionId);
        this.clearSubMode(autoCtx.roomId);
        this.emitFlowUpdate(autoCtx.roomId);
        return;
      }
      const claimRoom = this.conductor.getFlowForSession(sessionId)?.roomId;
      const conductorRoom =
        turnRoomId === undefined || (claimRoom !== undefined && claimRoom !== turnRoomId)
          ? undefined
          : this.conductor.onSessionCancelled(sessionId);
      if (conductorRoom) {
        if (!this.conductor.hasActiveFlow(conductorRoom)) this.clearSubMode(conductorRoom);
        this.emitFlowUpdate(conductorRoom);
        return;
      }
      // parallel/pipeline/debate 的成员中断收敛本就为终态，直接复用
      this.finishPromptError(sessionId, undefined, ticket, turnRoomId);
    } finally {
      // cancel 收尾后 busy 已清：排队消息应继续投递而非滞留
      this.clearTurnRegistration(sessionId, ticket);
      this.drainAllFollowUps();
    }
  }

  /** prompt 异常/取消时的回调 */
  onPromptError(sessionId: string, message?: string): boolean {
    const ticket = this.promptTickets.get(sessionId);
    const turnRoomId = this.promptRooms.get(sessionId);
    try {
      return this.finishPromptError(sessionId, message, ticket, turnRoomId);
    } finally {
      this.clearTurnRegistration(sessionId, ticket);
      this.drainAllFollowUps();
    }
  }

  private finishPromptError(sessionId: string, message?: string, ticket?: symbol, turnRoomId?: string): boolean {
    if (this.controlTurns.delete(sessionId)) return true;
    message = message?.trim() || "turn error";
    if (this.turnTicketCurrent(sessionId, ticket)) this.turnGuards.delete(sessionId);
    const autoCtx = turnRoomId === undefined ? undefined : this.autoDecisions.get(turnRoomId);
    if (autoCtx && autoCtx.roomId === turnRoomId) {
      this.autoDecisions.delete(autoCtx.roomId);
      if (this.turnTicketCurrent(sessionId, ticket)) this.promptRooms.delete(sessionId);
      const room = this.rooms.get(autoCtx.roomId);
      if (room) {
        // 决策失败兜底不静默吞 self：有房史最后发言成员则派给它保扇出语义
        const lastSpeaker = this.lastMemberSpeaker(room);
        const lastMode = this.autoHistory.get(room.roomId)?.at(-1)?.mode;
        // 活性内决策失败沿用上轮可直派模式（parallel），失败也保编排语义
        const fbMode =
          lastMode === "parallel" ? "parallel" : lastSpeaker ? "mention" : "self";
        const fbTarget = lastSpeaker ? this.nameFor(room.roomId, lastSpeaker) : undefined;
        this.notice({
          roomId: room.roomId,
          message: lastSpeaker
            ? `🎛️ 主持人决策失败（${message.slice(0, 80)}），已兜底派给 @${fbTarget}`
            : `🎛️ 主持人决策失败（${message.slice(0, 80)}），已兜底为回答`,
        });
        this.setSubMode(room.roomId, fbMode, lastSpeaker ?? room.conductorId, undefined);
        void this.executeMode(room, fbMode, autoCtx.text, {
          note: autoCtx.note,
          quote: autoCtx.quote,
          content: autoCtx.content,
          sessionNote: autoCtx.sessionNote,
          artifactContext: autoCtx.artifactContext,
          decisionVia: "兜底",
          ...(lastSpeaker ? { params: { targets: [lastSpeaker] } } : {}),
        }).catch((err) => {
          logError("room-modes auto fallback", err);
          this.clearSubMode(room.roomId);
          this.emitFlowUpdate(room.roomId);
          this.notice({ roomId: room.roomId, message: `兜底回答启动失败：${err instanceof Error ? err.message : String(err)}` });
        });
      }
      this.emitFlowUpdate(autoCtx.roomId);
      return true;
    }

    const claimRoom = this.conductor.getFlowForSession(sessionId)?.roomId;
    const conductorRoom =
      turnRoomId === undefined || (claimRoom !== undefined && claimRoom !== turnRoomId)
        ? undefined
        : this.conductor.onPromptError(sessionId, message);
    if (conductorRoom) {
      if (!this.conductor.hasActiveFlow(conductorRoom)) this.clearSubMode(conductorRoom);
      this.emitFlowUpdate(conductorRoom);
      return true;
    }

    for (const [roomId, flow] of this.parallelFlows) {
      if (roomId !== turnRoomId) continue;
      if (!flow.done && flow.pending.has(sessionId)) {
        flow.pending.delete(sessionId);
        (flow.failed ??= new Set()).add(sessionId);
        flow.failureMessage ??= message;
        this.notice({
          roomId,
          message: `@${this.nameFor(roomId, sessionId)} 并行回答中断`,
        });
        if (flow.pending.size === 0) this.summarizeParallel(roomId, flow);
        this.emitFlowUpdate(roomId);
        return true;
      }
    }

    for (const [roomId, flow] of this.pipelineFlows) {
      if (roomId !== turnRoomId) continue;
      if (!flow.done && flow.order[flow.stage] === sessionId) {
        flow.done = true;
        flow.failed = true;
        flow.failureMessage ??= message;
        this.clearSubMode(roomId);
        this.notice({ roomId, message: `流水线第 ${flow.stage + 1} 阶段中断` });
        this.emitFlowUpdate(roomId);
        return true;
      }
    }

    for (const [roomId, flow] of this.parallelFlows) {
      if (roomId !== turnRoomId) continue;
      if (flow.summarizing && flow.summarizer === sessionId) {
        flow.done = true;
        flow.failureMessage ??= message ?? "并行汇总中断";
        if (!flow.results.has(sessionId)) (flow.failed ??= new Set()).add(sessionId);
        delete flow.summarizing;
        this.clearSubMode(roomId);
        this.notice({ roomId, message: "并行汇总中断" });
        this.emitFlowUpdate(roomId);
        return true;
      }
    }

    for (const [roomId, flow] of this.debateFlows) {
      if (roomId !== turnRoomId) continue;
      if (!flow.done && (flow.sides.includes(sessionId) || flow.judge === sessionId)) {
        flow.done = true;
        flow.failed = true;
        flow.failureMessage ??= message;
        delete flow.summarizing;
        this.clearSubMode(roomId);
        this.notice({ roomId, message: "辩论流程中断" });
        this.emitFlowUpdate(roomId);
        return true;
      }
    }

    const erroredRoomId = this.promptRooms.get(sessionId);
    if (this.turnTicketCurrent(sessionId, ticket)) {
      this.promptRooms.delete(sessionId);
      this.decidingTurnLatches.delete(sessionId);
      this.turnFlowCtx.delete(sessionId);
    }
    if (
      erroredRoomId &&
      !this.hasActiveFlow(erroredRoomId) &&
      ![...this.promptRooms.values()].includes(erroredRoomId)
    ) {
      this.clearSubMode(erroredRoomId);
    }
    return false;
  }

  /** 自动决策回合：主持人的模式选择思考属内部编排，其过程卡不应落房史（assistant 草稿已被 isHiddenTurn 抑制） */
  isDecidingTurn(sessionId: string, roomId: string): boolean {
    if (this.decidingTurnLatches.get(sessionId) === roomId) return true;
    const sub = this.roomSubMode.get(roomId);
    return sub?.mode === "deciding" && sub.activeSpeaker === sessionId;
  }

  /** turnEnd 收尾：决策锁存与 flow 上下文锁存随回合终结回收 */
  endDecidingTurn(sessionId: string): void {
    this.decidingTurnLatches.delete(sessionId);
    this.turnFlowCtx.delete(sessionId);
  }

  /** 用于 onTurnEnd：某 session 的输出是否需要写入房间历史 */
  isHiddenTurn(sessionId: string, roomId: string): boolean {
    if (this.controlTurns.has(sessionId)) return true;
    if (this.isDecidingTurn(sessionId, roomId)) return true;
    const latched = this.turnFlowCtx.get(sessionId);
    if (latched?.roomId === roomId && latched.hidden) return true;
    const flow = this.conductor.getFlowForSession(sessionId);
    if (flow && flow.roomId === roomId) {
      if (flow.role === "worker") return true;
      if (flow.role === "conductor" && flow.phase !== "summarizing") return true;
    }
    return false;
  }

  roomIdForTurn(sessionId: string): string | undefined {
    if (this.controlTurns.has(sessionId)) return undefined;
    const direct = this.promptRooms.get(sessionId);
    if (direct) return direct;
    const conductorRoom = this.conductor.getFlowForSession(sessionId)?.roomId;
    if (conductorRoom && (!this.agent.isBusy(sessionId) || this.turnGuards.get(sessionId)?.roomId === conductorRoom)) {
      return conductorRoom;
    }
    // 成员归属覆盖已完成/失败成员的迟到事件，但已完成成员忙新 turn 时不误归本房间
    return [...this.parallelFlows.entries()].find(([, flow]) =>
      !flow.done &&
      (flow.members ?? [...flow.pending]).includes(sessionId) &&
      (flow.pending.has(sessionId) || !this.agent.isBusy(sessionId)))?.[0]
      ?? [...this.pipelineFlows.entries()].find(([, flow]) =>
        !flow.done &&
        flow.order.includes(sessionId) &&
        (flow.order[flow.stage] === sessionId || !this.agent.isBusy(sessionId)))?.[0]
      ?? [...this.debateFlows.entries()].find(([, flow]) => {
        const current = flow.summarizing ? flow.judge : flow.sides[flow.sideIndex];
        return !flow.done &&
          (flow.sides.includes(sessionId) || flow.judge === sessionId) &&
          (current === sessionId || !this.agent.isBusy(sessionId));
      })?.[0];
  }

  /** 该房间当前活跃编排的 flowId（过程卡归组用）；无活跃 flow 返回 undefined */
  flowIdForRoom(roomId: string): string | undefined {
    const flow = this.getFlow(roomId);
    return typeof flow?.flowId === "string" ? flow.flowId : undefined;
  }

  /** 该会话在此房间当前执行的子任务 id（conductor worker 回合；其他模式为 undefined） */
  /** 工单订阅链：taskId → 关注成员集（负责 worker+求助协作方），flow 终结随任务清理 */
  taskSubscribers(roomId: string, taskId: string): ReadonlySet<string> | undefined {
    return this.conductor.taskSubscribers(roomId, taskId);
  }

  taskIdForTurn(
    sessionId: string,
    roomId: string,
    turnStartAt?: number,
    turnEndAt?: number,
  ): string | undefined {
    const latched = this.turnFlowCtx.get(sessionId);
    if (latched?.roomId === roomId && latched.taskId !== undefined) return latched.taskId;
    return this.conductor.taskIdForSession(sessionId, roomId, turnStartAt, turnEndAt);
  }

  /** 该会话回合锁存的 flowId（turnEnd 时 flow 已删仍可取）；无锁存回退房间活跃 flow */
  flowIdForTurn(sessionId: string, roomId: string): string | undefined {
    const latched = this.turnFlowCtx.get(sessionId);
    if (latched?.roomId === roomId) return latched.flowId;
    return this.flowIdForRoom(roomId);
  }

  /** 这次输出是否属于某个房间回合（含隐藏编排） */
  isRoomTurn(sessionId: string): boolean {
    return this.roomIdForTurn(sessionId) !== undefined;
  }

  /** 用于 prompt.done 跳过广播：是否是内部工作输出 */
  isHiddenSession(sessionId: string): boolean {
    const roomId = this.promptRooms.get(sessionId);
    if (roomId !== undefined && this.autoDecisions.has(roomId)) return true;
    const flow = this.conductor.getFlowForSession(sessionId);
    if (flow) {
      if (flow.role === "worker") return true;
      if (flow.role === "conductor" && flow.phase !== "summarizing") return true;
    }
    return false;
  }

  /** 用于 room.list 返回当前房间的子模式和当前发言人 */
  subModeFor(roomId: string): { mode: RuntimeMode; activeSpeaker?: string | undefined; reason?: string | undefined } | undefined {
    return this.roomSubMode.get(roomId);
  }

  /** 流程结束/取消时清除子模式徽标，并广播 mode: null 让客户端实时隐藏 */
  private clearSubMode(roomId: string): void {
    if (!this.roomSubMode.delete(roomId)) return;
    this.emitModeSelected({ roomId, mode: null, activeSpeaker: undefined, reason: undefined });
  }

  private setSubMode(
    roomId: string,
    mode: RuntimeMode,
    activeSpeaker?: string | undefined,
    reason?: string | undefined,
  ): void {
    this.roomSubMode.set(roomId, { mode, activeSpeaker, reason });
    this.emitModeSelected({ roomId, mode, activeSpeaker, reason });
  }

  private hostFor(roomId: string): string {
    return this.rooms.get(roomId)?.conductorId ?? "";
  }

  private activeSpeakerFor(
    room: Room,
    mode: RuntimeMode,
    params?: Record<string, unknown>,
  ): string | undefined {
    switch (mode) {
      case "conductor":
      case "self":
        return room.conductorId;
      case "roundrobin":
        return typeof params?.speaker === "string" ? (params.speaker as string) : undefined;
      case "parallel":
        return typeof params?.summarizer === "string"
          ? (params.summarizer as string)
          : room.parallelSummarizerId ?? room.conductorId;
      case "pipeline":
        return this.pipelineOrder(room, params)[0] ?? room.members[0]?.sessionId;
      case "debate":
        return this.debateSides(room, params)[0] ?? room.members[0]?.sessionId;
      case "mention":
      default:
        return undefined;
    }
  }

  /** 新回合启动时清理已收尾（done）的 flow 快照 */
  private cleanupDoneFlows(roomId: string): void {
    if (this.parallelFlows.get(roomId)?.done) this.parallelFlows.delete(roomId);
    if (this.pipelineFlows.get(roomId)?.done) this.pipelineFlows.delete(roomId);
    if (this.debateFlows.get(roomId)?.done) this.debateFlows.delete(roomId);
  }

  private async executeMode(
    room: Room,
    mode: RuntimeMode,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    this.cleanupDoneFlows(room.roomId);
    switch (mode) {
      case "mention":
        return this.handleMention(room, text, options);
      case "conductor":
        return this.handleConductor(room, text, options);
      case "roundrobin":
        return this.handleRoundRobin(room, text, options);
      case "parallel":
        return this.handleParallel(room, text, options);
      case "pipeline":
        return this.handlePipeline(room, text, options);
      case "debate":
        return this.handleDebate(room, text, options);
      case "self":
        return this.handleSelf(room, text, options);
      default:
        return this.handleMention(room, text, options);
    }
  }

  /**
   * agent 侧斜杠判定：排除 hub 命令（/stop /mode /bypass）与房间派单 DSL（/task——
   * 由 handleConductor 的 parseTaskCommand 消费，绝不能原文送达 agent）。
   */
  private agentSlashOf(t: string | undefined) {
    const s = t === undefined ? null : parseSlash(t);
    return s !== null && !HUB_SLASH_COMMANDS.has(s.command) && s.command !== "task" ? s : null;
  }

  /**
   * agent 斜杠意图：整文本即命令（/cmd @成员 x——@token 为参数）或 mention 段即命令
   *（@成员 /cmd x），且确有显式目标（@ 或 params.targets）。hub 命令与裸斜杠不算。
   */
  private slashIntent(room: Room, text: string, options?: PromptOptions): boolean {
    const agentCmd = (t: string | undefined): boolean => this.agentSlashOf(t) !== null;
    const paramsTargets = Array.isArray(options?.params?.targets)
      ? (options.params.targets as unknown[]).map(String).filter((sid) =>
          room.members.some((m) => m.sessionId === sid),
        )
      : [];
    const routed = this.rooms.route(room.roomId, text);
    if (routed.mentioned.length === 0 && paramsTargets.length === 0) return false;
    const targets = paramsTargets.length > 0 ? paramsTargets : routed.targets;
    if (targets.length === 0) return false;
    if (agentCmd(text)) return true;
    const segments = this.splitMentionTasks(room, text, targets);
    return targets.some((sid) => agentCmd(segments[sid]));
  }

  private splitMentionTasks(room: Room, text: string, targets: string[]): Record<string, string> {
    const result: Record<string, string> = {};
    for (const sid of targets) {
      const name = room.members.find((m) => m.sessionId === sid)?.name;
      if (!name) continue;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`@${escaped}(?![\\w-])`);
      const match = re.exec(text);
      if (!match) continue;
      const start = match.index + match[0].length;
      const rest = text.slice(start);
      const end = rest.search(/[@；;\n]|$/);
      const task = rest.slice(0, end).trim();
      if (task) result[sid] = task;
    }
    return result;
  }

  private async handleMention(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const paramsTargets = Array.isArray(options?.params?.targets)
      ? (options.params.targets as unknown[]).map((s) => String(s)).filter((sid) =>
          room.members.some((m) => m.sessionId === sid)
        )
      : [];
    const { targets, mentioned } = paramsTargets.length > 0
      ? { targets: paramsTargets, mentioned: [] }
      : this.rooms.route(room.roomId, text);
    const segments = this.splitMentionTasks(room, text, targets);
    // 整文本即命令（/goal @成员 x——@token 仅路由作参数）时全体目标共享重组命令；
    // mention 簇共享尾部任务（@a @b /cmd）时，无独立段的目标继承其后相邻段的语义
    const fullSlash = this.agentSlashOf(text);
    const sent: string[] = [];
    const skipped: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      const sid = targets[i]!;
      const busy = this.agent.isBusy(sid);
      let seg = segments[sid];
      if (seg === undefined) {
        for (let j = i + 1; j < targets.length; j++) {
          const next = segments[targets[j]!];
          if (next !== undefined) {
            seg = next;
            break;
          }
        }
        seg ??= text;
      }
      const segSlash = fullSlash ?? this.agentSlashOf(seg);
      if (segSlash) {
        // agent 侧斜杠（/goal、/login 等）必须纯净原文送达：房间包装会把它埋进文本中段。
        // mention 只路由不进参数——与 /stop @成员 语法一致，@token 不泄漏入参。
        // busy 不入队：drain 合并会把斜杠埋掉，诚实失败优于静默失效。
        if (busy) {
          const member = this.nameFor(room.roomId, sid);
          this.notice({
            roomId: room.roomId,
            message: `⚠️ @${member} 忙碌中，斜杠命令未送达，请到其会话或稍后重发`,
            meta: { type: "slash", reasonCode: "member-busy", member },
          });
          // 不进 skipped——skipped 语义是"已排队"，上游会据此广播"消息已排队"，斜杠并未排队
          continue;
        }
        const cmd = `/${segSlash.command}${segSlash.args.length ? ` ${segSlash.args.join(" ")}` : ""}`;
        if (segSlash.command === "compact") {
          const support = this.agent.compactSupport?.(sid) ?? "unknown";
          if (support === "unknown") {
            const member = this.nameFor(room.roomId, sid);
            this.notice({
              roomId: room.roomId,
              message: `⚠️ @${member} 的后端未声明 /compact 能力，命令未发送`,
              meta: { type: "slash", reasonCode: "compact-unknown", member, command: "compact" },
            });
            continue;
          }
          this.sendControlPrompt(room.roomId, sid, cmd).catch((err) => {
            logError("room-modes compact control", err);
          });
          sent.push(sid);
          continue;
        }
        this.sendPrompt(room.roomId, sid, cmd).catch((err) => {
          logError("room-modes mention prompt", err);
        });
        sent.push(sid);
        continue;
      }
      const prompt = this.buildPromptContent(room, seg, sid, options);
      this.sendPrompt(room.roomId, sid, prompt).catch((err) => {
        logError("room-modes mention prompt", err);
      });
      // busy 消息不再丢——agent.ts followUp 队列入队，skipped 如实标记"忙碌已排队"
      (busy ? skipped : sent).push(sid);
    }
    if (sent.length === 1) {
      this.setSubMode(room.roomId, "mention", sent[0], undefined);
    } else {
      this.setSubMode(room.roomId, "mention", undefined, undefined);
    }
    return { sent, mentioned, skipped };
  }

  private async handleConductor(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    if (!room.conductorId) {
      this.notice({ roomId: room.roomId, message: "指挥家模式未指定主持人，已兜底为点名应答" });
      return this.handleMention(room, text, options);
    }
    const conductorBusy = this.agent.isBusy(room.conductorId);
    if (conductorBusy) {
      // 不丢消息：planning prompt 经 sendPrompt 入房侧队列，主持人回合结束后 drain 续派
      this.notice({ roomId: room.roomId, message: `主持人 @${this.nameFor(room.roomId, room.conductorId)} 忙碌中，消息已排队等待` });
    }
    this.setSubMode(room.roomId, "conductor", room.conductorId, undefined);

    const paramTasks = Array.isArray(options?.params?.tasks)
      ? (options.params.tasks as unknown[])
          .map((t) => {
            const o = t !== null && typeof t === "object" ? t as Record<string, unknown> : {};
            if (typeof o.to !== "string" || typeof o.task !== "string") return { to: "", task: "" };
            const result: { to: string; task: string; id?: string; dependsOn?: string[]; files?: string[] } = {
              to: o.to,
              task: o.task,
            };
            if (typeof o.id === "string") result.id = o.id;
            if (Array.isArray(o.dependsOn)) {
              result.dependsOn = o.dependsOn.map((s) => String(s)).filter(Boolean);
            }
            if (Array.isArray(o.files)) {
              result.files = o.files.map((s) => String(s)).filter(Boolean);
            }
            return result;
          })
      : undefined;

    const jsonTasks = parseTasks(text, room) ?? [];
    const commandTasks = parseTaskCommand(text) ?? [];
    const initialTasks = mergeFileOverlappingTasks(
      paramTasks?.length ? paramTasks : jsonTasks.length ? jsonTasks : (commandTasks.length ? commandTasks : undefined),
      room,
    );
    const goal = options?.goal ?? (typeof options?.params?.goal === "string" ? options.params.goal : undefined);
    const rawCriteria = options?.acceptanceCriteria ?? options?.params?.acceptanceCriteria;
    const acceptanceCriteria = Array.isArray(rawCriteria)
      ? rawCriteria.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim()) : undefined;
    const contract = { goal, acceptanceCriteria, requireTasks: executionContinuation(text),
      attachments: options?.content?.filter((b) => b.type !== "text") };

    let task = text;
    if (options?.note) task = `${options.note}\n\n${task}`;
    if (options?.quote) {
      task = `${task}\n（用户引用了 ${options.quote.author} 的消息："${options.quote.text}"）`;
    }

    if (initialTasks && initialTasks.length > 0) {
      const sent = new Set<string>();
      const skipped: string[] = [];
      for (const t of initialTasks) {
        const m = resolveMemberByString(room, t.to);
        if (m) sent.add(m.sessionId);
        else skipped.push(t.to);
      }
      await this.conductor.start(room, task, initialTasks, options?.artifactContext, options?.missionId, goal?.trim() || text, contract).catch((err) => {
        logError("room-modes conductor start", err);
      });
      const accepted = this.conductor.getFlow(room.roomId)?.tasks;
      if (!Array.isArray(accepted) || accepted.length === 0)
        return { sent: [], mentioned: [], skipped: [...sent, ...skipped].filter(Boolean) };
      return { sent: [...sent], mentioned: [], skipped };
    }

    this.conductor.start(room, task, undefined, options?.artifactContext, options?.missionId, goal?.trim() || text, contract).catch((err) => {
      logError("room-modes conductor start", err);
    });
    return { sent: conductorBusy ? [] : [room.conductorId], mentioned: [], skipped: conductorBusy ? [room.conductorId] : [] };
  }


  private async handleRoundRobin(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const members = room.members;
    if (members.length === 0) return { sent: [], mentioned: [], skipped: [] };
    const preferred = typeof options?.params?.speaker === "string" ? (options.params.speaker as string) : undefined;
    let idx = room.roundRobinIndex ?? 0;
    let target: string | undefined;
    const skipped: string[] = [];
    if (preferred && members.some((m) => m.sessionId === preferred) && !this.agent.isBusy(preferred)) {
      target = preferred;
      const pos = members.findIndex((m) => m.sessionId === preferred);
      if (pos >= 0) idx = (pos + 1) % members.length;
    } else {
      for (let i = 0; i < members.length; i++) {
        const j = (idx + i) % members.length;
        const sid = members[j]!.sessionId;
        if (this.agent.isBusy(sid)) {
          skipped.push(sid);
          continue;
        }
        target = sid;
        idx = (j + 1) % members.length;
        break;
      }
    }
    if (!target) {
      this.notice({ roomId: room.roomId, message: "轮询模式：所有成员均忙碌" });
      return { sent: [], mentioned: [], skipped: members.map((m) => m.sessionId) };
    }
    room.roundRobinIndex = idx;
    this.setSubMode(room.roomId, "roundrobin", target, undefined);
    this.notice({ roomId: room.roomId, message: `🔄 轮询模式：由 @${this.nameFor(room.roomId, target)} 作答` });
    const prompt = this.buildPromptContent(room, text, target, options);
    this.sendPrompt(room.roomId, target, prompt).catch((err) => {
      logError("room-modes roundrobin prompt", err);
    });
    return { sent: [target], mentioned: [], skipped };
  }

  private async handleParallel(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const rawTargets = Array.isArray(options?.params?.targets)
      ? (options.params.targets as unknown[]).map((s) => String(s))
      : [];
    const members = rawTargets.length > 0
      ? room.members.filter((m) => rawTargets.includes(m.sessionId))
      : room.members;
    const summarizer =
      (typeof options?.params?.summarizer === "string" ? (options.params.summarizer as string) : undefined) ??
      room.parallelSummarizerId ??
      room.conductorId;
    const sent: string[] = [];
    const skipped: string[] = [];
    const pending = new Set<string>();
    for (const m of members) {
      if (this.agent.isBusy(m.sessionId)) {
        // busy 成员消息入 followUp 队列（不丢、不进 flow 追踪），按 skipped 如实回报
        skipped.push(m.sessionId);
      } else {
        pending.add(m.sessionId);
        sent.push(m.sessionId);
      }
    }
    if (pending.size === 0) {
      this.notice({ roomId: room.roomId, message: "并行模式：所有成员均忙碌" });
      return { sent, mentioned: [], skipped };
    }
    const flow: ParallelFlow = {
      id: newFlowId(),
      startedAt: Date.now(),
      pending,
      members: sent,
      results: new Map(),
      summarizer,
      topic: text,
      note: options?.note,
      quote: options?.quote,
      content: options?.content,
      artifactContext: options?.artifactContext,
      missionId: options?.missionId,
    };
    this.parallelFlows.set(room.roomId, flow);
    this.setSubMode(room.roomId, "parallel", summarizer, undefined);
    const memberNote = "本轮为独立观点收集，请只做只读分析，不修改共享工作区、不执行部署或其他外部写操作；需要实施时交由主执行者统一落地。请优先给出独有发现、证据与反例，避免复述其他成员。本轮不要输出 mission 草稿块。";
    const memberOptions: PromptOptions = {
      ...options,
      missionGuidance: "none",
      note: options?.note ? `${memberNote}\n\n${options.note}` : memberNote,
    };
    for (const sid of sent) {
      const prompt = this.buildPromptContent(room, text, sid, memberOptions);
      this.sendPrompt(room.roomId, sid, prompt).catch((err) => {
        logError("room-modes parallel prompt", err);
        const f = this.parallelFlows.get(room.roomId);
        if (!f || f.done) return;
        f.pending.delete(sid);
        (f.failed ??= new Set()).add(sid);
        if (f.pending.size === 0) this.summarizeParallel(room.roomId, f);
      });
    }
    const names = members.filter((m) => sent.includes(m.sessionId)).map((m) => `@${this.rooms.displayNameFor(m)}`).join("、");
    const sName = summarizer ? this.nameFor(room.roomId, summarizer) : "无";
    this.notice({ roomId: room.roomId, message: `⚡ 并行模式：已询问 ${names}，汇总者 @${sName}` });
    return { sent, mentioned: [], skipped };
  }

  private onParallelDone(sessionId: string, output: string, turnRoomId?: string, ticket?: symbol): string | undefined {
    for (const [roomId, flow] of this.parallelFlows) {
      if (roomId !== turnRoomId) continue;
      if (flow.done) continue;
      if (!flow.pending.has(sessionId)) continue;
      flow.pending.delete(sessionId);
      flow.results.set(sessionId, output);
      this.captureArtifacts(sessionId, output, undefined, roomId, ticket);
      if (flow.pending.size === 0) {
        this.summarizeParallel(roomId, flow);
      }
      return roomId;
    }
    return undefined;
  }

  private summarizeParallel(roomId: string, flow: ParallelFlow): void {
    const room = this.rooms.get(roomId);
    if (!room) {
      this.parallelFlows.delete(roomId);
      return;
    }
    this.setSubMode(roomId, "parallel", flow.summarizer, undefined);
    if (!flow.summarizer || !room.members.some((m) => m.sessionId === flow.summarizer)) {
      flow.done = true;
      this.emitFlowUpdate(roomId);
      this.clearSubMode(roomId);
      this.notice({ roomId, message: "并行模式：所有成员已完成回答" });
      return;
    }
    const lines = [...flow.results.entries()].map(([sid, out]) => {
      return `- @${this.nameFor(roomId, sid)} [roomId=${roomId} sessionId=${sid} flowId=${flow.id} outputLen=${out.length}]: ${out}`;
    });
    const promptText = parallelSummarizerPrompt({ roomName: room.name, topic: flow.topic, lines, extras: flow.extras });
    const prompt = this.buildPromptContent(room, promptText, flow.summarizer, { quote: flow.quote, content: flow.content, artifactContext: flow.artifactContext, missionId: flow.missionId, missionGuidance: "none" });
    // 汇总期间保留活跃快照（summarizing），汇总者完成后才转 done
    flow.summarizing = true;
    this.emitFlowUpdate(roomId);
    this.notice({ roomId, message: "并行回答完成，汇总者正在整理…" });
    this.sendPrompt(room.roomId, flow.summarizer, prompt).catch((err) => {
      logError("room-modes parallel summarize", err);
      const f = this.parallelFlows.get(room.roomId);
      if (f === flow && f.summarizing) {
        f.done = true;
        f.failureMessage ??= err instanceof Error && err.message ? err.message : "并行汇总中断";
        if (!f.results.has(flow.summarizer!)) (f.failed ??= new Set()).add(flow.summarizer!);
        delete f.summarizing;
        this.emitFlowUpdate(room.roomId);
      }
    });
  }

  private async handlePipeline(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const order = this.pipelineOrder(room, options?.params);
    if (order.length === 0) {
      this.notice({ roomId: room.roomId, message: "流水线模式：没有可执行的成员" });
      return { sent: [], mentioned: [], skipped: [] };
    }
    const first = order[0]!;
    const firstBusy = this.agent.isBusy(first);
    const flow: PipelineFlow = {
      id: newFlowId(),
      startedAt: Date.now(),
      order,
      stage: 0,
      outputs: [],
      topic: text,
      note: options?.note,
      quote: options?.quote,
      content: options?.content,
      artifactContext: options?.artifactContext,
      missionId: options?.missionId,
    };
    this.pipelineFlows.set(room.roomId, flow);
    this.setSubMode(room.roomId, "pipeline", first, undefined);
    const path = order.map((sid) => `@${this.nameFor(room.roomId, sid)}`).join(" → ");
    this.notice({ roomId: room.roomId, message: `🔄 流水线模式：${path}` });
    const prompt = this.buildPipelinePrompt(room, flow, 0);
    this.sendPrompt(room.roomId, first, prompt).catch((err) => {
      logError("room-modes pipeline prompt", err);
    });
    return { sent: firstBusy ? [] : [first], mentioned: [], skipped: firstBusy ? [first] : [] };
  }

  private onPipelineDone(sessionId: string, output: string, turnRoomId?: string, ticket?: symbol): string | undefined {
    for (const [roomId, flow] of this.pipelineFlows) {
      if (roomId !== turnRoomId) continue;
      if (flow.done) continue;
      if (flow.order[flow.stage] !== sessionId) continue;
      const room = this.rooms.get(roomId);
      if (!room) {
        this.pipelineFlows.delete(roomId);
        return roomId;
      }
      flow.outputs.push(output);
      this.captureArtifacts(sessionId, output, undefined, roomId, ticket);
      const nextStage = flow.stage + 1;
      if (nextStage >= flow.order.length) {
        flow.stage = nextStage;
        flow.done = true;
        this.clearSubMode(roomId);
        this.emitFlowUpdate(roomId);
        this.notice({ roomId, message: "流水线模式：全部阶段完成" });
        return roomId;
      }
      const prevName = this.nameFor(roomId, flow.order[flow.stage]!);
      flow.stage = nextStage;
      const nextSid = flow.order[nextStage]!;
      this.setSubMode(roomId, "pipeline", nextSid, undefined);
      this.notice({ roomId, message: `流水线第 ${nextStage + 1} 阶段 → @${this.nameFor(roomId, nextSid)}` });
      const prompt = this.buildPipelinePrompt(room, flow, nextStage, prevName, output);
      this.sendPrompt(room.roomId, nextSid, prompt).catch((err) => {
        logError("room-modes pipeline next stage", err);
      });
      return roomId;
    }
    return undefined;
  }

  private buildPipelinePrompt(
    room: Room,
    flow: PipelineFlow,
    stage: number,
    prevName?: string,
    prevOutput?: string,
  ): string | PromptContent {
    const { task, quote } = pipelineStage({
      topic: flow.topic,
      stage,
      note: flow.note,
      quote: flow.quote,
      prevName,
      prevOutput,
      extras: flow.extras,
    });
    return this.buildPromptContent(room, task, flow.order[stage]!, { quote, content: flow.content, artifactContext: flow.artifactContext, missionId: flow.missionId, missionGuidance: "none" });
  }

  private async handleDebate(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    const [sideA, sideB] = this.debateSides(room, options?.params);
    const judge =
      (typeof options?.params?.judge === "string" ? (options.params.judge as string) : undefined) ??
      room.debateJudge ??
      room.conductorId ??
      room.members[0]?.sessionId;
    const rounds = Math.max(
      1,
      Math.min(
        5,
        typeof options?.params?.rounds === "number"
          ? (options.params.rounds as number)
          : room.debateRounds ?? 2,
      ),
    );
    if (!sideA || !sideB) {
      this.notice({ roomId: room.roomId, message: "辩论模式：成员不足，无法分配正反方" });
      return { sent: [], mentioned: [], skipped: [] };
    }
    const sideABusy = this.agent.isBusy(sideA);
    const flow: DebateFlow = {
      id: newFlowId(),
      startedAt: Date.now(),
      sides: [sideA, sideB],
      judge: judge ?? sideA,
      rounds,
      currentRound: 1,
      sideIndex: 0,
      topic: text,
      outputs: [],
      note: options?.note,
      quote: options?.quote,
      content: options?.content,
      artifactContext: options?.artifactContext,
      missionId: options?.missionId,
    };
    this.debateFlows.set(room.roomId, flow);
    this.setSubMode(room.roomId, "debate", sideA, undefined);
    this.notice({
      roomId: room.roomId,
      message: `⚔️ 辩论模式：正方 @${this.nameFor(room.roomId, sideA)} vs 反方 @${this.nameFor(
        room.roomId,
        sideB,
      )}，裁判 @${this.nameFor(room.roomId, flow.judge)}，共 ${rounds} 轮`,
    });
    const prompt = this.buildDebatePrompt(room, flow, 0, undefined);
    this.sendPrompt(room.roomId, sideA, prompt).catch((err) => {
      logError("room-modes debate prompt", err);
    });
    return { sent: sideABusy ? [] : [sideA], mentioned: [], skipped: sideABusy ? [sideA] : [] };
  }

  private onDebateDone(sessionId: string, output: string, turnRoomId?: string, ticket?: symbol): string | undefined {
    for (const [roomId, flow] of this.debateFlows) {
      if (roomId !== turnRoomId) continue;
      const room = this.rooms.get(roomId);
      if (!room) {
        this.debateFlows.delete(roomId);
        return roomId;
      }
      if (flow.done) continue;
      const currentSid = flow.sides[flow.sideIndex]!;
      if (sessionId !== currentSid) continue;
      flow.outputs.push({ round: flow.currentRound, side: flow.sideIndex, text: output });
      this.captureArtifacts(sessionId, output, undefined, roomId, ticket);

      if (flow.sideIndex === 0) {
        flow.sideIndex = 1;
        const nextSid = flow.sides[1]!;
        this.setSubMode(roomId, "debate", nextSid, undefined);
        const prompt = this.buildDebatePrompt(room, flow, 1, output);
        this.sendPrompt(room.roomId, nextSid, prompt).catch((err) => {
          logError("room-modes debate next side", err);
        });
        return roomId;
      }

      if (flow.currentRound < flow.rounds) {
        flow.currentRound++;
        flow.sideIndex = 0;
        const nextSid = flow.sides[0]!;
        this.setSubMode(roomId, "debate", nextSid, undefined);
        const prompt = this.buildDebatePrompt(room, flow, 0, output);
        this.sendPrompt(room.roomId, nextSid, prompt).catch((err) => {
          logError("room-modes debate next round", err);
        });
        return roomId;
      }

      // 辩论结束，裁判总结；裁判完成前保持 summarizing 快照
      flow.summarizing = true;
      this.emitFlowUpdate(roomId);
      this.setSubMode(roomId, "debate", flow.judge, undefined);
      this.notice({ roomId, message: "辩论结束，裁判总结中…" });
      const judgePrompt = this.buildJudgePrompt(room, flow);
      this.sendPrompt(room.roomId, flow.judge, judgePrompt).catch((err) => {
        logError("room-modes judge prompt", err);
        const f = this.debateFlows.get(room.roomId);
        if (f === flow && f.summarizing) {
          f.done = true;
          f.failed = true;
          delete f.summarizing;
          this.emitFlowUpdate(room.roomId);
        }
      });
      return roomId;
    }
    return undefined;
  }

  private buildDebatePrompt(
    room: Room,
    flow: DebateFlow,
    sideIndex: number,
    opponentOutput?: string,
  ): string | PromptContent {
    const author = this.nameFor(room.roomId, flow.sides[sideIndex ^ 1]!);
    const quote = opponentOutput ? { author, text: opponentOutput } : flow.quote;
    const task = debateTurnTask({
      topic: flow.topic,
      round: flow.currentRound,
      rounds: flow.rounds,
      sideIndex,
      hasOpponentOutput: !!opponentOutput,
      note: flow.note,
      extras: flow.extras,
    });
    return this.buildPromptContent(room, task, flow.sides[sideIndex]!, { quote, content: flow.content, artifactContext: flow.artifactContext, missionId: flow.missionId, missionGuidance: "none" });
  }

  private buildJudgePrompt(room: Room, flow: DebateFlow): string | PromptContent {
    const lines = flow.outputs.map((o) => {
      const side = o.side === 0 ? "正方" : "反方";
      const osid = flow.sides[o.side];
      return `- 第 ${o.round} 轮 ${side} [roomId=${room.roomId} sessionId=${osid ?? ""} flowId=${flow.id} outputLen=${o.text.length}]：${o.text}`;
    });
    const text = debateJudgePrompt({ topic: flow.topic, lines, extras: flow.extras });
    return this.buildPromptContent(room, text, flow.judge, { content: flow.content, artifactContext: flow.artifactContext, missionId: flow.missionId, missionGuidance: "none" });
  }

  private async handleSelf(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    if (!room.conductorId) {
      this.notice({ roomId: room.roomId, message: "自动模式未指定主持人，已兜底为点名应答" });
      return this.handleMention(room, text, options);
    }
    const conductorBusy = this.agent.isBusy(room.conductorId);
    this.setSubMode(room.roomId, "self", room.conductorId, undefined);
    this.notice({ roomId: room.roomId, message: `🎙️ 自动选择：主持人独立作答${options?.decisionVia ? `（${options.decisionVia}）` : ""}` });
    const selfNote = SELF_MODE_NOTE;
    const promptOptions: PromptOptions = {
      ...options,
      note: options?.note ? `${options.note}\n\n${selfNote}` : selfNote,
    };
    const prompt = this.buildPromptContent(room, text, room.conductorId, promptOptions);
    logWarn("room-modes self", `正在向主持人 ${room.conductorId} 发送 self 应答 prompt`);
    this.sendPrompt(room.roomId, room.conductorId, prompt).then(() => {
      logWarn("room-modes self", `主持人 ${room.conductorId} self 应答 prompt 已完成`);
    }).catch((err) => {
      logError("room-modes self prompt", err);
      this.notice({ roomId: room.roomId, message: `主持人独立作答启动失败：${err instanceof Error ? err.message : String(err)}` });
    });
    return { sent: conductorBusy ? [] : [room.conductorId], mentioned: [], skipped: conductorBusy ? [room.conductorId] : [] };
  }

  private async handleAuto(
    room: Room,
    text: string,
    options?: PromptOptions,
  ): Promise<ModeResult> {
    if (!room.conductorId) {
      this.notice({ roomId: room.roomId, message: "自动模式未指定主持人，已兜底为点名应答" });
      return this.handleMention(room, text, options);
    }
    if (executionContinuation(text) && this.rooms.route(room.roomId, text).mentioned.length === 0 &&
        !Array.isArray(options?.params?.targets)) {
      this.setSubMode(room.roomId, "conductor", room.conductorId, "用户明确批准执行方案");
      this.recordAutoMode(room.roomId, "conductor", "用户明确批准执行方案");
      return this.executeMode(room, "conductor", text, options);
    }
    if (this.rooms.route(room.roomId, text).mentioned.length > 0) {
      this.setSubMode(room.roomId, "mention", undefined, undefined);
      this.recordAutoMode(room.roomId, "mention", "@点名");
      return this.executeMode(room, "mention", text, options);
    }
    const conductorBusy = this.agent.isBusy(room.conductorId);
    const conductorId = room.conductorId;
    this.setSubMode(room.roomId, "deciding", conductorId, undefined);
    const autoCtx: AutoDecisionContext = {
      roomId: room.roomId,
      text,
      note: options?.note,
      quote: options?.quote,
      content: options?.content,
      sessionNote: options?.sessionNote,
      artifactContext: options?.artifactContext,
      missionId: options?.missionId,
      goal: options?.goal,
      acceptanceCriteria: options?.acceptanceCriteria,
    };
    // decision-model 一期：廉价裁决层前置分流
    // - shadow（默认）：fire-and-forget 并行裁决，verdict 挂到 autoCtx 供结果回收，编排零变化
    // - enforce：await 裁决，仅 explicit/高置信无参模式直执行，其余一切 fail-open 走主持人
    const decideInput: DecideInput = {
      roomId: room.roomId,
      text,
      members: room.members.map((m) => ({ sessionId: m.sessionId, name: m.name })),
    };
    const explicit = this.modeDecider?.explicitMention(decideInput);
    if (explicit?.mode !== undefined) {
      logWarn("room-modes auto", `explicit fast-path: ${explicit.reason}`);
      this.setSubMode(room.roomId, explicit.mode as RuntimeMode, undefined, undefined);
      this.recordAutoMode(room.roomId, explicit.mode, `规则:${explicit.reason}`);
      return this.executeMode(room, explicit.mode as RuntimeMode, text, { ...options, decisionVia: `规则:${explicit.reason}` });
    }
    const awaiting =
      this.conductor.pendingClarification(room.roomId) !== undefined ||
      this.getFlow(room.roomId)?.waitingFor === "user";
    const continuation =
      this.orchestrationAlive(room) &&
      /^(好|好的|嗯|行|可以|ok|继续|推进|落地|验证|复核|完成|按|照|接着)/i.test(text.trim());
    const fast = this.modeDecider?.fastRoute(decideInput, awaiting || continuation);
    if (fast?.mode !== undefined) {
      logWarn("room-modes auto", `fast-path: ${fast.reason}`);
      this.recordAutoMode(room.roomId, fast.mode, `规则:${fast.reason}`);
      return this.executeMode(room, fast.mode as RuntimeMode, text, { ...options, decisionVia: `规则:${fast.reason}` });
    }
    if (this.modeDecider?.enforced) {
      const budget = this.budgets.get(room.roomId);
      const dv = await this.modeDecider.decide(decideInput);
      if (this.rooms.get(room.roomId) !== room || this.budgets.get(room.roomId) !== budget || budget?.stopped) {
        return { sent: [], mentioned: [], skipped: [] };
      }
      if (dv.action === "direct" && dv.mode !== undefined) {
        logWarn(
          "room-modes auto",
          `decision-model direct: mode=${dv.mode} conf=${dv.confidence} via=${dv.via}`,
        );
        this.recordAutoMode(room.roomId, dv.mode, `模型:${dv.via}`);
        return this.executeMode(room, dv.mode as RuntimeMode, text, { ...options, decisionVia: `模型:${dv.via}` });
      }
    } else if (this.modeDecider) {
      void this.modeDecider
        .decide(decideInput)
        .then((v) => {
          autoCtx.shadow = v;
        })
        .catch(() => {});
    }
    autoCtx.decideInput = decideInput;
    this.autoDecisions.set(room.roomId, autoCtx);
    const prompt = this.buildAutoPrompt(room, text, options, landingHint(decideInput));
    this.notice({ roomId: room.roomId, message: "🎛️ 自动模式：主持人正在决策…" });
    // 决策回合专属 ACK 预算：到点不杀，降级转 stall 预算续等（extend）——
    // "后端慢但活着"的决策不该在 20s 处决，真卡死由 stall 判死走 fail-open self 现行兜底
    const decideOpts =
      this.autoDecideTimeoutMs > 0 || this.autoDecideStallMs > 0
        ? {
            ...(this.autoDecideTimeoutMs > 0
              ? { ackTimeoutMs: this.autoDecideTimeoutMs, ackTimeoutAction: "extend" as const }
              : {}),
            ...(this.autoDecideStallMs > 0 ? { stallMs: this.autoDecideStallMs } : {}),
          }
        : undefined;
    this.sendPrompt(room.roomId, conductorId, prompt, decideOpts).catch((err) => {
      logError("room-modes auto decision", err);
      // 发送失败不会有 prompt.done/error 兜底，清掉悬挂决策避免下次 done 误消费
      if (this.autoDecisions.get(room.roomId) === autoCtx) {
        this.autoDecisions.delete(room.roomId);
        if (this.decidingTurnLatches.get(conductorId) === room.roomId) this.decidingTurnLatches.delete(conductorId);
      }
      // 同步释放 deciding 子态并告知用户，不等下条消息触发 cancelActive 才自愈
      this.clearSubMode(room.roomId);
      this.notice({
        roomId: room.roomId,
        message: `主持人决策启动失败：${err instanceof Error ? err.message : String(err)}`,
      });
    });
    return { sent: conductorBusy ? [] : [conductorId], mentioned: [], skipped: conductorBusy ? [conductorId] : [] };
  }

  private buildAutoPrompt(
    room: Room,
    text: string,
    options?: PromptOptions,
    landing?: string,
  ): string {
    const members = room.members.map((m) => `${m.name} (id: ${m.sessionId})`).join("、");
    // topic 条目不进普通黑板摘要，单独走「未结话题」段
    const recent = this.rooms
      .getBlackboard(room.roomId)
      .filter((e) => (e.type ?? "note") === "note");
    const boardText =
      recent.length > 0
        ? recent
            .slice(-5)
            .map((e) => `- ${e.from}: ${e.detail || e.text}`)
            .join("\n")
        : "（暂无）";
    const quoteText = options?.quote
      ? `用户引用了 ${options.quote.author} 的消息："${options.quote.text}"\n`
      : "";
    const noteText = options?.note ? `注意：${options.note}\n` : "";
    const sessionNote = options?.sessionNote?.(room.conductorId!);
    const sessionNoteText = sessionNote ? `注意：${sessionNote}\n` : "";
    const openTopics: OpenTopicInput[] = this.rooms
      .openTopics(room.roomId)
      .map((t) => ({
        ownerName: t.owner ? this.nameFor(room.roomId, t.owner) : undefined,
        text: t.text,
      }));
    return autoDecisionPrompt({
      roomName: room.name,
      members,
      boardText,
      historyText: autoHistorySection(this.autoHistory.get(room.roomId) ?? []),
      text,
      quoteText,
      noteText,
      sessionNoteText,
      openTopics,
      ...(landing ? { landingHint: landing } : {}),
    });
  }

  private parseAutoDecision(output: string): AutoDecision {
    const fallback: AutoDecision = { mode: "self", reason: "决策输出无法解析，兜底为回答", via: "fallback" };
    const text = output.trim();
    if (!text) {
      logWarn("room-modes auto", "决策输出为空");
      return { ...fallback, reason: "决策输出为空" };
    }

    const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]!.trim()).filter(Boolean);
    for (let i = fences.length - 1; i >= 0; i--) {
      const parsed = this.tryParseAutoJson(fences[i]!, `code fence #${i + 1}`);
      if (parsed) return parsed;
    }

    const objects = this.extractJsonObjects(text);
    for (let i = objects.length - 1; i >= 0; i--) {
      const parsed = this.tryParseAutoJson(objects[i]!, `raw json object #${i + 1}`);
      if (parsed) return parsed;
    }

    const loose = this.extractModeFromText(text);
    if (loose) {
      logWarn("room-modes auto", `决策未输出严格 JSON，通过文本识别 mode：${loose.mode}`);
      return loose;
    }

    // 兜底前最后检查：输出内容是否包含明确的编排意图关键词
    const intent = this.detectOrchestrationIntent(text);
    if (intent) {
      logWarn("room-modes auto", `决策输出无法解析为 JSON，但检测到编排意图关键词，修正为 ${intent}`);
      return { mode: intent, reason: "从输出内容中检测到编排意图，自动修正" };
    }

    logWarn("room-modes auto", `决策输出无法解析，原始内容：\n${text.slice(0, 800)}`);
    return fallback;
  }

  private tryParseAutoJson(raw: string, source: string): AutoDecision | null {
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const mode = String(obj.mode ?? "").toLowerCase() as RoomMode;
      if (!mode || mode === "auto" || !this.isValidMode(mode)) {
        logWarn("room-modes auto", `决策 JSON mode 无效或不可选（${source}）：mode=${mode}`);
        return null;
      }
      const params =
        typeof obj.params === "object" && obj.params !== null ? (obj.params as Record<string, unknown>) : {};
      return { mode, reason: String(obj.reason ?? ""), params };
    } catch (err) {
      logWarn("room-modes auto", `决策 JSON 解析失败（${source}）：${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private extractModeFromText(text: string): AutoDecision | null {
    const enMatch = text.match(/(?:"|')?mode(?:"|')?\s*[:=]\s*(?:"|')?(mention|conductor|roundrobin|parallel|pipeline|debate|self)(?:"|')?/i);
    if (enMatch) return { mode: enMatch[1]!.toLowerCase() as AutoDecisionMode, reason: "从非 JSON 文本中识别到 mode 字段" };
    const aliases: Record<string, AutoDecisionMode> = {
      mention: "mention",
      点名: "mention",
      点名应答: "mention",
      全部成员: "mention",
      conductor: "conductor",
      指挥家: "conductor",
      指挥家编排: "conductor",
      roundrobin: "roundrobin",
      轮询: "roundrobin",
      parallel: "parallel",
      并行: "parallel",
      集思广益: "parallel",
      并行集思广益: "parallel",
      pipeline: "pipeline",
      流水线: "pipeline",
      debate: "debate",
      辩论: "debate",
      辩论评审: "debate",
      self: "self",
      自己: "self",
      主持人独立作答: "self",
    };
    const keys = Object.keys(aliases).sort((a, b) => b.length - a.length);
    const pattern = new RegExp(`(?:选择|模式|mode)[是为：:\\s]*(${keys.join("|")})`, "i");
    const match = text.match(pattern);
    if (match?.[1]) {
      const mode = aliases[match[1]!]!;
      return { mode, reason: "从中文回答中识别到模式名称" };
    }
    return null;
  }

  /** 从无法解析的输出中检测编排意图关键词，返回推断的模式或 null */
  private detectOrchestrationIntent(text: string): AutoDecisionMode | null {
    const lower = text.toLowerCase();
    // conductor 意图：任务拆解、派工、分工
    if (/(?:拆解|拆分|派工|派发|分工|子任务|分步骤|分阶段|tasks?\s*=|assign|dispatch)/i.test(text)) {
      return "conductor";
    }
    // parallel 意图：并行、集思广益、各自独立
    if (/(?:并行|集思广益|各自独立|分别给出|多人.*观点|brainstorm|parallel)/i.test(text)) {
      return "parallel";
    }
    // pipeline 意图：流水线、串行、按顺序
    if (/(?:流水线|串行|按顺序|依次|先.*后.*再|pipeline)/i.test(text)) {
      return "pipeline";
    }
    // debate 意图：辩论、正反方
    if (/(?:辩论|正反方|正方|反方|debate)/i.test(text)) {
      return "debate";
    }
    // roundrobin 意图：轮流、轮询
    if (/(?:轮流|轮询|依次发言|roundrobin|round.?robin)/i.test(text)) {
      return "roundrobin";
    }
    // mention 意图：@某人、指定某人
    if (/(?:指定.*回答|@.*成员|点名|mention)/i.test(text)) {
      return "mention";
    }
    return null;
  }

  private extractJsonObjects(text: string): string[] {
    const objects: string[] = [];
    for (let start = 0; start < text.length; start++) {
      start = text.indexOf("{", start);
      if (start < 0) break;
      let depth = 0;
      let inString = false;
      let escape = false;
      for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
          if (escape) {
            escape = false;
          } else if (ch === "\\") {
            escape = true;
          } else if (ch === '"') {
            inString = false;
          }
        } else {
          if (ch === '"') {
            inString = true;
          } else if (ch === "{") {
            depth++;
          } else if (ch === "}") {
            depth--;
            if (depth === 0) {
              objects.push(text.slice(start, i + 1));
              start = i;
              break;
            }
          }
        }
      }
    }
    return objects;
  }

  private isValidMode(mode: string): mode is RuntimeMode {
    return [
      "mention",
      "conductor",
      "roundrobin",
      "parallel",
      "pipeline",
      "debate",
      "self",
    ].includes(mode);
  }

  private buildPromptContent(
    room: Room,
    text: string,
    sessionId: string,
    options?: PromptOptions,
  ): string | PromptContent {
    let baseText = text;
    const note = options?.note ?? options?.sessionNote?.(sessionId);
    if (note) baseText = `${note}\n\n${baseText}`;
    const refs = this.rooms.parseArtifactRefs(room.roomId, baseText);
    const extraRefs = Array.isArray(options?.params?.artifacts)
      ? (options.params.artifacts as unknown[]).map((s) => String(s)).filter(Boolean)
      : [];
    if (extraRefs.length > 0) refs.push(...extraRefs);
    if (options?.artifactContext?.refs?.length) refs.push(...options.artifactContext.refs);
    const uniqueRefs = [...new Set(refs)];
    const artifactContext = uniqueRefs.length > 0
      ? { ...(options?.artifactContext ?? {}), refs: uniqueRefs }
      : options?.artifactContext;
    const persona = room.memberRoles?.[sessionId];
    const suppressMissionGuide = options?.missionGuidance === "none" || options?.missionId !== undefined;
    const promptText = this.rooms.buildPrompt(room.roomId, baseText, sessionId, options?.quote, persona, artifactContext, {
      missionGuidance: suppressMissionGuide ? "none" : "direct",
    });
    const content = options?.content;
    if (!content) return promptText;
    const imageBlocks = content.filter((b) => b.type !== "text");
    if (imageBlocks.length === 0) return promptText;
    return [{ type: "text", text: promptText }, ...imageBlocks];
  }

  private pipelineOrder(
    room: Room,
    params?: Record<string, unknown> | undefined,
  ): string[] {
    const fromParams = Array.isArray(params?.order) ? (params.order as unknown[]) : [];
    const custom = fromParams.length > 0
      ? fromParams
          .map((s) => String(s))
          .filter((sid) => room.members.some((m) => m.sessionId === sid))
      : (room.pipelineOrder ?? []);
    const all = room.members.map((m) => m.sessionId);
    const ordered = custom.length > 0 ? custom.filter((sid) => all.includes(sid)) : all;
    // 把剩下的补到末尾
    const set = new Set(ordered);
    for (const sid of all) if (!set.has(sid)) ordered.push(sid);
    return ordered;
  }

  private debateSides(
    room: Room,
    params?: Record<string, unknown> | undefined,
  ): [string | undefined, string | undefined] {
    const fromParams = Array.isArray(params?.sides) ? (params.sides as unknown[]) : [];
    const raw = fromParams.length >= 2
      ? [String(fromParams[0]), String(fromParams[1])]
      : room.debateSides ?? [room.members[0]?.sessionId, room.members[1]?.sessionId];
    const valid = raw
      .filter((sid): sid is string => !!sid)
      .filter((sid) => room.members.some((m) => m.sessionId === sid));
    return [valid[0], valid[1]];
  }

  private nameFor(roomId: string, sessionId?: string): string {
    if (!sessionId) return "未知";
    const room = this.rooms.get(roomId);
    const member = room?.members.find((m) => m.sessionId === sessionId);
    return member ? this.rooms.displayNameFor(member) : sessionId.slice(-4);
  }
}
