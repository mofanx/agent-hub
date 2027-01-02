import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { isEventAction, RoomBudgetExceededError, type Room, type RoomManager } from "./room.js";
import { distillMemoryText } from "./memory.js";
import { TaskSubscriptions } from "./subscribe.js";
import { logError, logWarn } from "./logger.js";
import { isSessionBusyError, type PromptOpts } from "./agent.js";
import type { Store } from "./store.js";
import {
  PLAN_FORMAT_FIX_PROMPT,
  conductorMemberList,
  conductorPlanningPrompt,
  conductorReviewPrompt,
  conductorSummarizePrompt,
  collabRequestPrompt,
  collabResumePrompt,
  describeAutomaticCheck,
  helpRequestPrompt,
  helpResumePrompt,
  internalReplanGuidance,
  leftoverFollowUpDescription,
  peerFixTaskDescription,
  peerReviewTaskDescription,
  planExample,
  workerTaskPrompt,
  type OpenTopicInput,
} from "./prompts.js";

export type PromptContent = Array<Record<string, unknown>>;

export interface AgentOps {
  prompt(sessionId: string, content: string | PromptContent, opts?: PromptOpts): Promise<void>;
  isBusy(sessionId: string): boolean;
  /** 会话是否仍存在（被删除的会话返回 false），用于编排恢复时识别失效成员 */
  has?(sessionId: string): boolean;
  cwd?(sessionId: string): string | undefined;
  /** 会话显示名（`name (origin)` 形态）：历史条目 author 归属判定用 */
  displayName?(sessionId: string): string | undefined;
  runIsolatedCheck?(cwd: string, command: string, timeoutMs?: number): Promise<IsolatedCheckResult>;
}

type TaskArtifact = {
  type: "file" | "event";
  /** 事件动作，如 command / test / note / delete / rename */
  action?: string | undefined;
  path?: string | undefined;
  summary: string;
  /** 完整文本内容，仅用于 diff/file 这类需要预览时回显的场景 */
  content?: string | undefined;
};

export type VerificationEvidence = {
  summary?: string;
  baseline?: string;
  diff?: string;
  reproSteps?: string[];
  command?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  artifactRefs?: string[];
};

type TaskResult = {
  text: string;
  artifacts: TaskArtifact[];
  /** 实现者为可复核交付提交的证据 */
  baseline?: string;
  diff?: string;
  reproSteps?: string[];
  verifyCommand?: string;
  verifyExitCode?: number;
  verifyStdout?: string;
  verifyStderr?: string;
  verifyCheckId?: string;
  verifyCheckIdProvided?: boolean;
  /** 对其他任务的独立验证声明（verify 字段） */
  verifications?: { taskId: string; verdict: string; evidence: VerificationEvidence }[];
};

type FlowPhase = "planning" | "awaiting-input" | "working" | "reviewing" | "summarizing" | "awaiting-retry" | "done";

type ParsedTask = { id?: string; to: string; task: string; dependsOn?: string[]; files?: string[] };
type FlowContract = { goal?: string | undefined; acceptanceCriteria?: string[] | undefined; requireTasks?: boolean; attachments?: PromptContent | undefined };
const taskFileKeys = (files: readonly string[] | undefined) => {
  const ci = process.platform === "win32";
  return (files ?? [])
    .map((f) => {
      const k = path.posix.normalize(f.trim().replace(/\\/g, "/").replace(/^\.\//, ""));
      return ci ? k.toLowerCase() : k;
    })
    .filter((k) => k.length > 0 && k !== ".");
};
export function taskGraphIssue(tasks: readonly { id: string; dependsOn: readonly string[] }[]): string | undefined {
  const ids = new Set<string>();
  for (const t of tasks) {
    if (!t.id || ids.has(t.id)) return `invalid or duplicate task id: ${t.id}`;
    ids.add(t.id);
  }
  const pending = new Map<string, number>();
  const downstream = new Map<string, string[]>();
  for (const t of tasks) {
    const deps = new Set(t.dependsOn);
    pending.set(t.id, deps.size);
    for (const d of deps) {
      if (!ids.has(d)) return `unknown dependency: ${t.id} -> ${d}`;
      const next = downstream.get(d) ?? [];
      next.push(t.id);
      downstream.set(d, next);
    }
  }
  const ready = [...pending].filter(([, n]) => n === 0).map(([id]) => id);
  for (let i = 0; i < ready.length; i++) {
    for (const id of downstream.get(ready[i]!) ?? []) {
      const n = pending.get(id)! - 1;
      pending.set(id, n);
      if (n === 0) ready.push(id);
    }
  }
  if (ready.length !== tasks.length)
    return `dependency cycle: ${[...pending].filter(([, n]) => n > 0).map(([id]) => id).join(", ")}`;
}
type ConductorPlan = {
  goal?: string | undefined;
  acceptanceCriteria: string[];
  tasks: ParsedTask[];
  questions: string[];
};
type ReviewDecision =
  | { decision: "complete"; reason: string }
  | { decision: "continue"; reason: string; tasks: ParsedTask[] };

/** 其他成员对某个任务的独立验证记录 */
export type TaskVerification = {
  by: string;
  verdict: string;
  evidence: VerificationEvidence;
  at: number;
  backendToolCallId?: string;
};

type BackendToolRun = {
  toolCallId: string;
  commandHash?: string;
  status: "completed" | "failed";
  exitCode?: number;
  stdoutHash?: string;
  stderrHash?: string;
  at: number;
};

type AutomaticCheck =
  | IsolatedCheckResult
  | {
      status: "blocked";
      runner: "bubblewrap";
      reason: string;
      detail?: string;
      startedAt: number;
      finishedAt: number;
    };

type PendingToolCall = {
  roomId: string;
  taskId: string;
  commandHash?: string;
  exitCode?: number;
  stdoutHash?: string;
  stderrHash?: string;
};

/** 协作类型：普通求助 / 澄清 / 独立复核（后两者走协作总线预算与防环） */
export type CollabKind = "clarify" | "review";

/** 任务执行中的定向求助/协作交换：worker 提问 → 目标成员/用户回复 → 唤醒原 worker 继续 */
type HelpExchange = {
  id: string;
  taskId: string;
  from: string;
  /** 成员 sessionId，或 "user" 表示向用户求助 */
  to: string;
  question: string;
  /** 求助发起时的输出摘录，随求助一起转发给目标 */
  context?: string;
  answer?: string;
  status: "pending" | "answered";
  /** 是否已向目标成员发出求助 prompt */
  dispatched: boolean;
  /** 协作类型（缺省 help=普通定向求助，不受协作总线预算限制） */
  kind?: "help" | CollabKind;
};

/** 协作总线预算：每任务最多协作轮次 / 每 flow 协作交换上限（防环与无限求助） */
const COLLAB_MAX_ROUNDS_PER_TASK = 2;
const COLLAB_MAX_PER_FLOW = 6;

/** 失败类型（按失败原因分流：重试 / 能力不匹配 / 需求不明确 / 依赖失败） */
export type TaskFailureKind = "retryable" | "capability" | "ambiguous" | "dependency";

export function classifyTaskFailure(task: { failureMessage?: string | undefined; manualRetry?: boolean | undefined }): TaskFailureKind {
  const msg = task.failureMessage ?? "";
  if (/前置依赖任务失败/.test(msg)) return "dependency";
  if (/(不明确|含糊|缺少.{0,6}(需求|信息|规格)|需求不清|需要澄清|ambiguous|unclear|clarif)/i.test(msg)) return "ambiguous";
  if (/(会话已失效|已删除|不存在|能力|不支持|无法访问|没有权限|不匹配|capability|unsupported|permission)/i.test(msg)) return "capability";
  return "retryable";
}

/** 遗留项识别：成员输出/报告里的遗留、待跟进、观察点、后续小项、TODO（可自行解决的候选） */
const LEFTOVER_LINE =
  /(遗留|待跟进|后续小项|后续可|后续优化|后续跟进|后续处理|非阻断|不阻断|不阻塞|观察点|观察指标|TODO|FIXME|待办|follow[-\s]?ups?|remaining\s+(?:items?|work|issues?|tasks?)|leftovers?)/i;
/** 需用户拍板（决策/资源/权限/发版等）的遗留项：不自动处理，交还用户 */
const USER_DECISION_LINE =
  /(需要?用户|需用户|待用户|由用户|留给用户|用户(?:拍板|决定|确认|取舍|选择)|需要你(?:决定|拍板|确认)|是否(?:发版|提交|合并|上线)|发版|版本号|GitHub\s*Release|awaiting\s+user|user\s+decision)/i;
/** 空遗留声明（如「遗留事项：无」「- 无」「none」）不算遗留项 */
const NO_LEFTOVER_LINE = /^(?:[-*·\s]*)(?:无|没有|none|n\/a|nil)(?:[。.！!]|$)/i;

function cleanLeftoverLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*·•+]|\d+[.)、])\s+/, "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 从成员输出/报告文本中提取遗留/待跟进/观察点条目（确定性规则，不调 LLM） */
export function extractLeftoverItems(text: string): string[] {
  const items: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanLeftoverLine(raw);
    if (line.length < 6 || line.length > 400) continue;
    if (NO_LEFTOVER_LINE.test(line) || /[:：]\s*(?:无|没有|none|n\/a|nil)[。.]?$/i.test(line)) continue;
    if (/(?:无|没有|none|n\/a|nil)\s*(?:遗留|待跟进|待办|TODO|观察点|remaining|follow[-\s]?ups?|leftovers?)/i.test(line)) continue;
    const decisionLike =
      USER_DECISION_LINE.test(line) &&
      /(遗留|待确认|待定|未完成|未提交|未解决|留给|是否|需要你|需要用户|由用户|待用户|需用户)/.test(line);
    if (!LEFTOVER_LINE.test(line) && !decisionLike) continue;
    const item = line.slice(0, 240);
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= 8) break;
  }
  return items;
}

/** 该遗留项是否必须交还用户拍板（决策/资源/权限/发版等），还是 AI 可自行消化 */
export function isUserDecisionLeftover(item: string): boolean {
  return USER_DECISION_LINE.test(item);
}

type Supplement = { text: string; at: number };

type FlowTask = {
  id: string;
  sessionId: string;
  task: string;
  dependsOn: string[];
  files?: string[];
  status: "pending" | "running" | "done" | "failed";
  iteration: number;
  failureMessage?: string;
  retries?: number;
  turnErrors?: number;
  manualRetry?: boolean;
  /** 已发起的求助轮数 */
  helpRounds?: number;
  /** 等待中的求助交换 id */
  waitingForHelp?: string;
  /** 其他成员对本任务的独立验证记录 */
  verifications?: TaskVerification[];
  backendRuns?: BackendToolRun[];
  automaticCheck?: AutomaticCheck;
  /** 最近一次派发时刻（重试/恢复会刷新），用于过程钻取的时间窗下界 */
  dispatchedAt?: number;
  /** 进入终态（done/failed）的时刻，作为过程钻取窗口上界 */
  finishedAt?: number;
  /** 最近一次派发失败时刻（重试链统计用，成功派发清零） */
  lastRetryAt?: number;
  /** 重启对账已自动重跑过一次：再次恢复时不再自动重派（防循环） */
  autoRetried?: boolean;
  /** 重启自动重派后注入一次恢复提示（瞬时不持久化）：派发后即消费 */
  recoveryNote?: boolean;
  /** 失败自动改派标记：每个任务最多改派一次，防循环 */
  reassigned?: boolean;
  /** 改派前原执行者 sessionId（派发时注入改派提示） */
  reassignedFrom?: string;
  /** 触发改派的失败原因（截断） */
  reassignReason?: string;
  /** 协作总线轮次（clarify/review，每任务上限 COLLAB_MAX_ROUNDS_PER_TASK） */
  collabRounds?: number;
  /** 已使用的协作对象对（from->to），同对/反向对不重复求助（防环） */
  collabPairs?: string[];
  /** 已通过协作总线移交过一次（防循环移交） */
  handedOff?: boolean;
  /** 失败类型（按类型分流改派/内部澄清/重规划） */
  failureKind?: TaskFailureKind;
  /** 独立复核任务标记（复核结论回注执行者用） */
  peerReview?: boolean;
};

/** 结构化等待原因（flow 级，向后兼容旧字符串 waitingFor） */
export type FlowWaitingKind =
  | "user-clarification"
  | "help-user"
  | "peer-help"
  | "member-busy"
  | "user-retry"
  | "budget"
  | "conductor-busy";

export type FlowWaiting = {
  /** 稳定 key（客户端映射 i18n 文案） */
  kind: FlowWaitingKind;
  /** 等待发生时的 flow 相位 */
  phase: string;
  /** 进入等待的近似时刻（毫秒；由现有时间戳派生，不新增持久字段） */
  since: number;
  /** 向后兼容旧字符串语义：user=等用户；否则为成员展示名或 "budget" */
  waitingFor: string;
  /** 相关成员展示名（求助提问者 / 忙碌成员） */
  member?: string;
  /** 被等待成员展示名（peer-help / member-busy / conductor-busy） */
  targetMember?: string;
  /** 对应任务 id */
  taskId?: string;
  /** 等待中的问题或阻塞原因（≤300 字） */
  question?: string;
  /** 客户端可提供的下一步动作 key */
  nextActions: string[];
};

/** 验收矩阵：acceptanceCriteria 与任务证据逐条确定性对照（不调 LLM，不伪造 satisfied） */
export type AcceptanceEvidenceKind =
  | "automatic_check"
  | "verify_command"
  | "peer_verification"
  | "output"
  | "artifact";

export type AcceptanceEvidence = {
  taskId: string;
  kind: AcceptanceEvidenceKind;
  summary: string;
  by?: string;
  exitCode?: number;
  verdict?: string;
};

export type AcceptanceMatrixItem = {
  index: number;
  criterion: string;
  status: "satisfied" | "unverified" | "blocked";
  evidence: AcceptanceEvidence[];
};

export type AcceptanceMatrix = {
  total: number;
  satisfied: number;
  unverified: number;
  blocked: number;
  items: AcceptanceMatrixItem[];
};

export type AcceptanceMatrixTask = {
  id?: string | undefined;
  task?: string | undefined;
  status?: string | undefined;
  output?: string | undefined;
  failureMessage?: string | undefined;
  verifyCommand?: string | undefined;
  verifyExitCode?: number | undefined;
  artifacts?: readonly { type?: string | undefined; path?: string | undefined; summary?: string | undefined }[] | undefined;
  verifications?: readonly { by?: string | undefined; verdict?: string | undefined }[] | undefined;
  automaticCheck?: { status?: string | undefined; exitCode?: number | undefined } | undefined;
};

type Flow = {
  /** 编排实例 id（fl-<startedAt>-<seq>），消息时间线卡片的配对键 */
  id: string;
  roomId: string;
  startedAt: number;
  /** 对应房史 kind:"flow" 卡条目 rowId，随快照持久化供重启后继续覆写 */
  cardRowId?: number;
  phase: FlowPhase;
  goal: string;
  /** 展示用短目标（≤80 字）：mission 来源取 mission.goal，否则取原始需求截断；goal 全文仍供规划 prompt 使用 */
  title?: string | undefined;
  acceptanceCriteria: string[];
  iteration: number;
  maxIterations: number | null;
  /** 已派发任务批次数（初始派工 + 每次验收 continue），上限 maxRounds */
  rounds: number;
  /** 跟进派发轮次上限：超限置 awaiting-retry 交还用户 */
  maxRounds: number | null;
  /** 任务以 taskId 为 key */
  tasks: Map<string, FlowTask>;
  /** 结果以 taskId 为 key */
  results: Map<string, TaskResult>;
  artifactContext?: { refs?: string[] } | undefined;
  /** 创建本 flow 的 mission id：mission 恢复/同步只认领归属自己的 flow */
  missionId?: string | undefined;
  reviewReason?: string;
  blockedStage?: FlowPhase;
  stageFailures?: number;
  replanning?: boolean;
  contractLocked?: boolean;
  planningText?: string;
  attachments?: PromptContent;
  requireTasks?: boolean;
  /** 用户在流程执行中补充的信息，并入后续派发/验收/汇总 prompt */
  supplements: Supplement[];
  /** 任务执行中的定向求助交换 */
  help: Map<string, HelpExchange>;
  /** 是否已有求助派发重试定时器在跑 */
  helpRetrying?: boolean;
  /** 派发失败滑动窗口（时间戳）：窗口内累计超限触发交还用户 */
  retryWindow?: number[] | undefined;
  /** 重试/重排定时器句柄集合：done/cancelled/删除时统一 clear 防悬挂 */
  retryTimers?: Set<ReturnType<typeof setTimeout>> | undefined;
  clarification?: { id: string; questions: string[] };
  clarificationAsked?: boolean;
  clarificationAnswer?: string;
  challengeScheduled?: boolean;
  challengeTaskId?: string;
  /** 复核未通过后已回注修正任务（每 flow 一次） */
  peerFixScheduled?: boolean;
  /** 失败后已自动重规划次数（每 flow 上限 1，仍失败才找用户） */
  autoReplans?: number;
  /** 自动重规划时的 AI 内部澄清/重分工约束说明（瞬时不持久化） */
  autoReplanNote?: string;
  /** 遗留项自动收敛：已自动派生遗留任务的次数（每 flow 上限 1，防失控） */
  leftoverRounds?: number;
  /** 已自动消化的遗留项（供汇总/通知说明，避免再次交还用户确认） */
  autoDigestedLeftovers?: string[];
  /** 未能自动消化、仍需用户拍板/处理的遗留项 */
  pendingUserLeftovers?: string[];
  planFormatRetries: number;
  /** 进入 done 终态的时刻；话题归档窗口（startedAt, finishedAt] 上界 */
  finishedAt?: number;
  failureMessage?: string;
};

export type ConductorNotice = {
  roomId: string;
  message: string;
  /** 结构化卡片 meta（如派工任务清单），随 room.notice 下发供 Hub 落 process 条目 */
  meta?: Record<string, unknown>;
};

/**
 * flow 快照公共契约：getFlow/emitFlow 广播到下游（mission/客户端）的形状。
 * 内部 Flow.tasks 是 Map，emit 时已展平为数组；本类型只声明下游消费的字段，
 * 快照其余字段经 index signature 透传不复制。
 */
export type FlowTaskView = {
  id?: string | undefined;
  sessionId?: string | undefined;
  status?: string | undefined;
  waitingFor?: string | undefined;
  name?: string | undefined;
  output?: string | undefined;
  failureMessage?: string | undefined;
  dispatchedAt?: number | undefined;
  backendRuns?: { status?: string | undefined; exitCode?: number | undefined }[] | undefined;
  [key: string]: unknown;
};

export type FlowView = {
  flowId?: string | undefined;
  missionId?: string | undefined;
  phase?: string | undefined;
  waitingFor?: string | undefined;
  failureMessage?: string | undefined;
  /** 展示用短目标（≤80 字）：mission 来源取 mission.goal，否则原始需求截断 */
  title?: string | undefined;
  tasks: FlowTaskView[];
  [key: string]: unknown;
};

/**
 * Record 快照 → FlowView 窄化：标量契约字段（flowId/missionId/phase/waitingFor/
 * failureMessage）非 string 归一为 undefined；tasks 非数组/含非对象项归一为空数组。
 * 良构快照零拷贝直返原引用，脏输入浅拷贝一次；tasks 元素字段仍按 FlowTaskView
 * 类型信任（conductor 产出自有契约，不再逐字段运行时校验）。
 */
export function asFlowView(raw: Record<string, unknown> | undefined): FlowView | undefined {
  if (raw === undefined) return undefined;
  const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const scalars = {
    flowId: str(raw.flowId),
    missionId: str(raw.missionId),
    phase: str(raw.phase),
    waitingFor: str(raw.waitingFor),
    failureMessage: str(raw.failureMessage),
    title: str(raw.title),
  };
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks.filter((t): t is FlowTaskView => typeof t === "object" && t !== null)
    : [];
  const clean =
    scalars.flowId === raw.flowId &&
    scalars.missionId === raw.missionId &&
    scalars.phase === raw.phase &&
    scalars.waitingFor === raw.waitingFor &&
    scalars.failureMessage === raw.failureMessage &&
    scalars.title === raw.title &&
    Array.isArray(raw.tasks) &&
    tasks.length === raw.tasks.length;
  if (clean) return raw as FlowView;
  return { ...raw, ...scalars, tasks };
}

/** flow 归属标记：非空 missionId 才认归属（无标=非 mission 派发） */
export function flowOwnerOf(flow: { missionId?: unknown } | undefined): string | undefined {
  const owner = flow?.missionId;
  return typeof owner === "string" && owner !== "" ? owner : undefined;
}

/** flow 是否归属指定 mission */
export function flowOwnedBy(flow: { missionId?: unknown } | undefined, missionId: string): boolean {
  return flowOwnerOf(flow) === missionId;
}

const DEFAULT_ACCEPTANCE_CRITERIA = ["交付结果满足用户目标，并包含必要的实现与验证证据"];
const BUSY_RETRY_MS = 5000;
/** 派发失败重试链：同一 task 连续失败上限（超限标 failed 并交还用户） */
const DISPATCH_RETRY_TASK_MAX = 3;
/** flow 级滑动窗口：窗口内累计失败超上限同样交还用户（防多任务轮换失败造成的重试风暴） */
const DISPATCH_RETRY_WINDOW_MS = 10 * 60 * 1000;
const DISPATCH_RETRY_WINDOW_MAX = 8;

const PROMPT_RETRY_MS = 5000;

/** 重启自动重派的任务恢复提示：宿主侧已判"可证无外发"，但判据有盲区（纯 tool 回合/SIGKILL
 *  无持久迹），让最了解现场的 worker 先自查工作区再决定是否重复动作 */
const RECOVERY_NOTE =
  "[恢复提示] 本任务上一次执行被 Hub 重启打断，宿主侧未发现外发痕迹。开始前请先检查工作区" +
  "（git status/diff、文件改动、已执行命令的效果），确认哪些已生效，不要重复已完成的外发动作，再继续任务。";
const SUMMARIZE_RETRY_MS = 5000;
const TOOL_CALL_ID_MAX = 128;
const TOOL_COMMAND_MAX = 8192;
const TOOL_OUTPUT_MAX = 262144;
const MAX_BACKEND_RUNS = 20;
const MAX_PENDING_TOOL_CALLS = 20;
/** 工作区快照哈希跨调用 TTL：getFlow 每次 flowUpdate 不再全树遍历 */
const SNAPSHOT_HASH_TTL_MS = 4000;
const SNAPSHOT_HASH_CACHE_MAX = 64;

/** snapshot 哈希 worker：常驻复用单例；创建失败/崩溃后永久回退同步计算 */
type SnapshotReply = { id: number; hash?: string; fp?: Map<string, string>; error?: boolean };
const SNAP_WORKER_TIMEOUT_MS = 40_000;
let snapWorker: Worker | null | undefined;
let snapWorkerSeq = 0;
const snapWorkerPending = new Map<number, (r: SnapshotReply) => void>();

function snapshotWorkerClient(): Worker | null {
  if (snapWorker !== undefined) return snapWorker;
  try {
    const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
    const w = new Worker(new URL(`./snapshot-worker.${ext}`, import.meta.url), {
      // 继承 tsx/loader 注册参数让 worker 能加载 .ts；只剔除测试运行器参数，
      // 其余原样保留（--import/--require 与其值成对出现，拆对会触发 ERR_WORKER_INVALID_EXEC_ARGV）
      execArgv: process.execArgv.filter((a) => a !== "--test" && !a.startsWith("--test-")),
    });
    w.on("message", (r: SnapshotReply) => {
      const cb = snapWorkerPending.get(r.id);
      if (cb) {
        snapWorkerPending.delete(r.id);
        cb(r);
      }
    });
    const dead = () => {
      if (snapWorker !== w) return;
      snapWorker = null;
      for (const cb of snapWorkerPending.values()) cb({ id: -1, error: true });
      snapWorkerPending.clear();
    };
    w.on("error", dead);
    w.on("exit", dead);
    w.unref();
    snapWorker = w;
  } catch {
    snapWorker = null;
  }
  return snapWorker;
}

/** 异步计算快照哈希+指纹；已调度返回 true，worker 不可用返回 false（调用方回退同步） */
function requestWorkspaceSnapshot(
  cwd: string,
  done: (hash: string | undefined, fp: Map<string, string> | undefined) => void,
): boolean {
  const w = snapshotWorkerClient();
  if (!w) return false;
  const id = ++snapWorkerSeq;
  const timer = setTimeout(() => {
    snapWorkerPending.delete(id);
    done(undefined, undefined);
  }, SNAP_WORKER_TIMEOUT_MS);
  timer.unref();
  snapWorkerPending.set(id, (r) => {
    clearTimeout(timer);
    done(r.error ? undefined : r.hash, r.fp);
  });
  try {
    w.postMessage({ id, cwd });
  } catch {
    snapWorkerPending.delete(id);
    clearTimeout(timer);
    return false;
  }
  return true;
}
const ISOLATED_CHECK_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const ISOLATED_CHECK_MAX = 32;
const PLAN_FORMAT_RETRY_LIMIT = 1;

export function parseIsolatedChecks(
  raw: string | undefined,
): Readonly<Record<string, string>> {
  if (raw === undefined || raw.trim() === "") return {};
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    logWarn("hub", "HUB_ISOLATED_CHECKS is not valid JSON; isolated checks disabled");
    return {};
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    logWarn("hub", "HUB_ISOLATED_CHECKS must be a JSON object; isolated checks disabled");
    return {};
  }
  const entries = Object.entries(obj);
  const invalid = (): Record<string, string> => {
    logWarn("hub", "HUB_ISOLATED_CHECKS has invalid entries; isolated checks disabled");
    return {};
  };
  if (entries.length > ISOLATED_CHECK_MAX) return invalid();
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!ISOLATED_CHECK_ID_RE.test(key) || typeof value !== "string") return invalid();
    const cmd = value.trim();
    if (!cmd || cmd.length > 256 || /[\r\n]/.test(cmd)) return invalid();
    out[key] = cmd;
  }
  return out;
}

function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

function sanitizeAutomaticCheck(v: unknown): AutomaticCheck | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const status = String(o.status ?? "");
  if (
    status !== "exited_zero" &&
    status !== "exited_nonzero" &&
    status !== "blocked" &&
    status !== "timed_out"
  ) {
    return undefined;
  }
  if (o.runner !== "bubblewrap") return undefined;
  const hex64 = (x: unknown): x is string =>
    typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
  for (const h of ["commandHash", "snapshotHash", "stdoutHash", "stderrHash"] as const) {
    if (o[h] !== undefined && !hex64(o[h])) return undefined;
  }
  if (status === "exited_zero" && (o.exitCode !== 0 || !hex64(o.snapshotHash))) {
    return undefined;
  }
  if (status === "exited_nonzero" && !Number.isInteger(o.exitCode)) return undefined;
  const reason = typeof o.reason === "string" && /^[a-z_]+$/.test(o.reason) ? o.reason : undefined;
  const detail = typeof o.detail === "string" ? o.detail : undefined;
  const startedAt = Number(o.startedAt ?? 0);
  const finishedAt = Number(o.finishedAt ?? 0);
  if (status === "blocked" && o.commandHash === undefined) {
    return {
      status: "blocked",
      runner: "bubblewrap",
      reason: reason ?? "unknown",
      ...(detail ? { detail } : {}),
      startedAt,
      finishedAt,
    };
  }
  if (o.commandHash === undefined) return undefined;
  return {
    status: status as IsolatedCheckResult["status"],
    runner: "bubblewrap",
    commandHash: o.commandHash as string,
    ...(hex64(o.snapshotHash) ? { snapshotHash: o.snapshotHash } : {}),
    ...(Number.isInteger(o.exitCode) ? { exitCode: o.exitCode as number } : {}),
    ...(hex64(o.stdoutHash) ? { stdoutHash: o.stdoutHash } : {}),
    ...(hex64(o.stderrHash) ? { stderrHash: o.stderrHash } : {}),
    ...(o.stdoutTruncated === true ? { stdoutTruncated: true } : {}),
    ...(o.stderrTruncated === true ? { stderrTruncated: true } : {}),
    startedAt,
    finishedAt,
    ...(reason ? { reason } : {}),
    ...(detail ? { detail } : {}),
  };
}

type BackendClaimStatus =
  | "matched"
  | "missing_member_command"
  | "missing_member_exit_code"
  | "no_completed_backend_run"
  | "backend_exit_unknown"
  | "backend_mismatch";

function backendClaimStatus(task: FlowTask, result: TaskResult | undefined): BackendClaimStatus {
  const command = result?.verifyCommand?.trim();
  if (!command) return "missing_member_command";
  const exitCode = result?.verifyExitCode;
  if (exitCode === undefined) return "missing_member_exit_code";
  const commandHash = sha256Hex(command);
  const stdoutHash = result?.verifyStdout ? sha256Hex(result.verifyStdout) : undefined;
  const stderrHash = result?.verifyStderr ? sha256Hex(result.verifyStderr) : undefined;
  const completed = (task.backendRuns ?? []).filter((r) => r.status === "completed");
  if (completed.length === 0) return "no_completed_backend_run";
  if (
    completed.some(
      (r) =>
        r.commandHash === commandHash &&
        r.exitCode === exitCode &&
        (stdoutHash === undefined || r.stdoutHash === stdoutHash) &&
        (stderrHash === undefined || r.stderrHash === stderrHash),
    )
  ) {
    return "matched";
  }
  const sameCommand = completed.filter((r) => r.commandHash === commandHash);
  if (
    sameCommand.length > 0 &&
    sameCommand.every((r) => r.exitCode === undefined) &&
    sameCommand.some(
      (r) =>
        (stdoutHash === undefined || r.stdoutHash === stdoutHash) &&
        (stderrHash === undefined || r.stderrHash === stderrHash),
    )
  ) {
    return "backend_exit_unknown";
  }
  return "backend_mismatch";
}

function normalizeEvidence(raw: unknown): VerificationEvidence {
  if (typeof raw === "string" && raw.trim()) return { summary: raw.trim() };
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const strArr = (key: string) =>
      Array.isArray(o[key]) ? o[key].filter((x): x is string => typeof x === "string") : undefined;
    const num = (key: string) =>
      typeof o[key] === "number" ? (o[key] as number) : undefined;
    const str = (key: string) =>
      typeof o[key] === "string" ? (o[key] as string) : undefined;
    const evidence: VerificationEvidence = {};
    const summary = str("summary");
    if (summary) evidence.summary = summary;
    const baseline = str("baseline");
    if (baseline) evidence.baseline = baseline;
    const diff = str("diff");
    if (diff) evidence.diff = diff;
    const reproSteps = strArr("reproSteps");
    if (reproSteps?.length) evidence.reproSteps = reproSteps;
    const command = str("command");
    if (command) evidence.command = command;
    const exitCode = num("exitCode");
    if (exitCode !== undefined) evidence.exitCode = exitCode;
    const stdout = str("stdout");
    if (stdout) evidence.stdout = stdout;
    const stderr = str("stderr");
    if (stderr) evidence.stderr = stderr;
    const artifactRefs = strArr("artifactRefs");
    if (artifactRefs?.length) evidence.artifactRefs = artifactRefs;
    return evidence;
  }
  return {};
}

function resultEvidenceLines(result: TaskResult): string[] {
  const lines: string[] = [];
  if (result.baseline) lines.push(`  baseline（修改前）：${result.baseline}`);
  if (result.diff) lines.push(`  diff（实际修改）：${result.diff}`);
  if (result.reproSteps?.length) lines.push(`  reproSteps：${result.reproSteps.join("；")}`);
  if (result.verifyCommand || result.verifyExitCode !== undefined) {
    lines.push(`  verifyCommand：${result.verifyCommand ?? "unknown"}（exitCode=${result.verifyExitCode ?? "unknown"}）`);
  }
  if (result.verifyStdout) lines.push(`  stdout：${result.verifyStdout}`);
  if (result.verifyStderr) lines.push(`  stderr：${result.verifyStderr}`);
  return lines;
}

function summarizeEvidence(ev: VerificationEvidence): string {
  const parts: string[] = [];
  if (ev.summary) parts.push(ev.summary);
  if (ev.command) parts.push(`cmd: ${ev.command}`);
  if (ev.exitCode !== undefined) parts.push(`exit=${ev.exitCode}`);
  if (ev.stdout) parts.push(ev.stdout.slice(0, 120));
  if (ev.stderr) parts.push(`stderr: ${ev.stderr.slice(0, 120)}`);
  return parts.join("；") || "无证据详情";
}

let flowSeq = 0;

/** 编排实例 id：fl-<毫秒>-<进程内递增序号>，消息时间线卡片的配对键 */
export function newFlowId(): string {
  return `fl-${Date.now()}-${++flowSeq}`;
}

export class ConductorOrchestrator {
  private flows = new Map<string, Flow>();
  private pendingToolCalls = new Map<string, Map<string, PendingToolCall>>();
  /** cwd → {at, hash, fp}：快照哈希跨调用缓存。命中需同时满足 TTL 窗口内 +
   * 廉价指纹未变（fp 为递归 lstat 遍历，无 git spawn、不读内容）；指纹失配即回退
   * 全量哈希，保证 snapshotCurrent 不因缓存对工作区变化撒谎 */
  private snapHashCache = new Map<
    string,
    { at: number; hash: string | undefined; fp: Map<string, string> | undefined }
  >();
  private readonly promptRetryMs: number;
  private readonly emitFlow: ((roomId: string) => void) | undefined;
  private store?: Store;

  constructor(
    private readonly agent: AgentOps,
    private readonly rooms: RoomManager,
    private readonly notice: (n: ConductorNotice) => void,
    emitFlow?: (roomId: string) => void,
    promptRetryMs?: number,
    private readonly isolatedChecks: Readonly<Record<string, string>> = {},
  ) {
    this.emitFlow = emitFlow;
    this.promptRetryMs = promptRetryMs ?? PROMPT_RETRY_MS;
  }

  setStore(store: Store): void {
    this.store = store;
  }

  private automaticChecksEnabled = false;

  setAutomaticChecksEnabled(enabled: boolean): void {
    this.automaticChecksEnabled = enabled;
  }

  /** turn 游标登记钩子（RoomModeManager 注入）：每次外发 prompt 前记录上下文游标；可返回发送失败时的清理函数 */
  private turnGuard?: (
    sessionId: string,
    roomId: string,
    content: string | PromptContent,
  ) => (() => void) | void;

  setTurnGuard(
    fn: (sessionId: string, roomId: string, content: string | PromptContent) => (() => void) | void,
  ): void {
    this.turnGuard = fn;
  }

  /** 房侧忙碌队列钩子（RoomModeManager 注入）：busy 派发入队等 drain，外发时才登记 guard */
  private enqueueFollowUp?: (sessionId: string, roomId: string, content: string | PromptContent) => void;

  setEnqueueFollowUp(fn: (sessionId: string, roomId: string, content: string | PromptContent) => void): void {
    this.enqueueFollowUp = fn;
  }

  private promptSender?: (roomId: string, sessionId: string, content: string | PromptContent) => Promise<void>;

  setPromptSender(fn: (roomId: string, sessionId: string, content: string | PromptContent) => Promise<void>): void {
    this.promptSender = fn;
  }

  private budgetProvider?: (roomId: string) => Record<string, unknown> | undefined;

  setBudgetProvider(fn: (roomId: string) => Record<string, unknown> | undefined): void {
    this.budgetProvider = fn;
  }

  pauseForBudget(roomId: string, reason: string, unsentSessionId?: string, queuedSessionIds?: string[]): void {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase === "done" || flow.phase === "awaiting-retry") return;
    const stage = flow.phase;
    const revert = new Set([...(queuedSessionIds ?? []), ...(unsentSessionId !== undefined ? [unsentSessionId] : [])]);
    for (const t of flow.tasks.values()) {
      if (t.status !== "running" || t.dispatchedAt === undefined) continue;
      if (revert.has(t.sessionId) || !this.agent.isBusy(t.sessionId)) {
        t.status = "pending";
        delete t.dispatchedAt;
      }
    }
    this.handbackFlowToUser(flow, `流程预算已暂停（${reason}），请检查后继续`, stage);
    this.emitFlow?.(roomId);
  }

  addAttachments(roomId: string, items: PromptContent) {
    const flow = this.flows.get(roomId);
    if (flow && flow.phase !== "done" && items.length) (flow.attachments ??= []).push(...items);
  }

  private sendPrompt(roomId: string, sessionId: string, content: string | PromptContent): Promise<void> {
    const files = this.flows.get(roomId)?.attachments;
    if (files?.length) content = [...(typeof content === "string" ? [{ type: "text", text: content }] : content), ...files];
    if (this.promptSender) {
      return this.promptSender(roomId, sessionId, content).catch((err: unknown) => {
        if (err instanceof RoomBudgetExceededError) {
          this.pauseForBudget(roomId, err.reason, sessionId);
          return;
        }
        throw err;
      });
    }
    const unguard = this.turnGuard?.(sessionId, roomId, content);
    return this.agent.prompt(sessionId, content, { queueIfBusy: false }).catch((err: unknown) => {
      // 发送即失败（session 未知/忙碌/同步 throw）：不会有 prompt.done/error 兜底，回收游标登记
      unguard?.();
      // 竞态窗内变 busy：转房侧 followUps 队列续派，不落 agent 层无 guard 队列
      if (isSessionBusyError(err) && this.enqueueFollowUp) {
        this.enqueueFollowUp(sessionId, roomId, content);
        return;
      }
      throw err;
    });
  }

  hasActiveFlow(roomId: string): boolean {
    const flow = this.flows.get(roomId);
    return flow !== undefined && flow.phase !== "done";
  }

  clearCompleted(roomId: string): void {
    const flow = this.flows.get(roomId);
    if (flow?.phase !== "done") return;
    this.removeFlow(roomId);
    this.emitFlow?.(roomId);
  }

  /** 强制中断某个房间的指挥编排 */
  cancel(roomId: string, reason?: string): string[] {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase === "done") return [];
    const touched = new Set<string>();
    for (const t of flow.tasks.values()) {
      if (t.status === "pending" || t.status === "running") {
        touched.add(t.sessionId);
      }
    }
    this.removeFlow(roomId);
    this.planningInFlight.delete(roomId);
    for (const sid of touched) this.pendingToolCalls.delete(sid);
    this.emitFlow?.(roomId);
    if (reason) this.notice({ roomId, message: reason });
    return [...touched];
  }

  /** 房间删除/解散：无条件清掉该房间的 flow、planning 标记与 pendingToolCalls 残留 */
  dropRoom(roomId: string): void {
    const hadFlow = this.removeFlow(roomId);
    const hadPlanning = this.planningInFlight.delete(roomId);
    for (const [sid, m] of this.pendingToolCalls) {
      for (const [tid, p] of m) if (p.roomId === roomId) m.delete(tid);
      if (m.size === 0) this.pendingToolCalls.delete(sid);
    }
    if (hadFlow || hadPlanning) this.emitFlow?.(roomId);
  }

  observeToolUpdate(sessionId: string, update: unknown): void {
    if (typeof update !== "object" || update === null) return;
    const u = update as Record<string, unknown>;
    const sessionUpdate = String(u.sessionUpdate ?? "");
    if (sessionUpdate !== "tool_call" && sessionUpdate !== "tool_call_update") return;
    const toolCallId = typeof u.toolCallId === "string" ? u.toolCallId : "";
    if (!toolCallId || toolCallId.length > TOOL_CALL_ID_MAX) return;
    const kind = typeof u.kind === "string" ? u.kind : undefined;
    const status = typeof u.status === "string" ? u.status : "";
    const map = this.pendingToolCalls.get(sessionId);
    const existing = map?.get(toolCallId);
    if (!existing) {
      if (status !== "" && status !== "pending" && status !== "in_progress") return;
      if (kind !== "execute") return;
      const active = this.activeWorkerTask(sessionId);
      if (!active) return;
      const rawInput = u.rawInput;
      const command =
        typeof rawInput === "object" && rawInput !== null
          ? (rawInput as Record<string, unknown>).command
          : undefined;
      if (typeof command !== "string") return;
      const trimmed = command.trim();
      if (!trimmed || trimmed.length > TOOL_COMMAND_MAX) return;
      const p: PendingToolCall = {
        roomId: active.flow.roomId,
        taskId: active.task.id,
        commandHash: sha256Hex(trimmed),
      };
      this.applyRawOutputPatch(p, u);
      let m = map;
      if (!m) {
        m = new Map();
        this.pendingToolCalls.set(sessionId, m);
      }
      if (m.size >= MAX_PENDING_TOOL_CALLS) return;
      m.set(toolCallId, p);
      return;
    }
    if (kind !== undefined && kind !== "execute") {
      map!.delete(toolCallId);
      return;
    }
    this.applyRawInputPatch(existing, u);
    this.applyRawOutputPatch(existing, u);
    if (status !== "completed" && status !== "failed") return;
    map!.delete(toolCallId);
    const active = this.activeWorkerTask(sessionId);
    if (!active || active.task.id !== existing.taskId || active.flow.roomId !== existing.roomId) {
      return;
    }
    const runs = (active.task.backendRuns ??= []);
    runs.push({
      toolCallId,
      ...(existing.commandHash ? { commandHash: existing.commandHash } : {}),
      status,
      ...(existing.exitCode !== undefined ? { exitCode: existing.exitCode } : {}),
      ...(existing.stdoutHash !== undefined ? { stdoutHash: existing.stdoutHash } : {}),
      ...(existing.stderrHash !== undefined ? { stderrHash: existing.stderrHash } : {}),
      at: Date.now(),
    });
    if (runs.length > MAX_BACKEND_RUNS) runs.splice(0, runs.length - MAX_BACKEND_RUNS);
    this.emitFlow?.(active.flow.roomId);
  }

  private applyRawInputPatch(p: PendingToolCall, u: Record<string, unknown>): void {
    if (!("rawInput" in u)) return;
    delete p.commandHash;
    const rawInput = u.rawInput;
    if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) return;
    const command = (rawInput as Record<string, unknown>).command;
    if (typeof command !== "string") return;
    const trimmed = command.trim();
    if (trimmed && trimmed.length <= TOOL_COMMAND_MAX) {
      p.commandHash = sha256Hex(trimmed);
    }
  }

  private applyRawOutputPatch(p: PendingToolCall, u: Record<string, unknown>): void {
    if (!("rawOutput" in u)) return;
    delete p.exitCode;
    delete p.stdoutHash;
    delete p.stderrHash;
    const rawOutput = u.rawOutput;
    if (typeof rawOutput !== "object" || rawOutput === null || Array.isArray(rawOutput)) return;
    const ro = rawOutput as Record<string, unknown>;
    if (
      typeof ro.exitCode === "number" &&
      Number.isInteger(ro.exitCode) &&
      ro.exitCode >= 0 &&
      ro.exitCode <= 255
    ) {
      p.exitCode = ro.exitCode;
    }
    if (typeof ro.stdout === "string" && ro.stdout.length <= TOOL_OUTPUT_MAX) {
      p.stdoutHash = sha256Hex(ro.stdout);
    }
    if (typeof ro.stderr === "string" && ro.stderr.length <= TOOL_OUTPUT_MAX) {
      p.stderrHash = sha256Hex(ro.stderr);
    }
  }

  private async maybeIsolatedCheck(
    flow: Flow,
    sessionId: string,
    task: FlowTask,
    result: TaskResult,
  ): Promise<void> {
    if (!this.automaticChecksEnabled) return;
    const runner = this.agent.runIsolatedCheck;
    if (!runner || task.automaticCheck !== undefined) return;
    const command = result.verifyCommand?.trim();
    if (!command) return;
    if (!result.artifacts.some((a) => a.type === "file") && !result.verifyCheckId) return;
    const cwd = this.agent.cwd?.(sessionId);
    const startedAt = Date.now();
    const staticBlocked = (reason: string): AutomaticCheck => ({
      status: "blocked",
      runner: "bubblewrap",
      reason,
      startedAt,
      finishedAt: Date.now(),
    });
    const preset = result.verifyCheckIdProvided
      ? result.verifyCheckId &&
        Object.hasOwn(this.isolatedChecks, result.verifyCheckId)
        ? this.isolatedChecks[result.verifyCheckId]
        : undefined
      : Object.values(this.isolatedChecks).find(
          (approved) => approved === command,
        );
    let check: AutomaticCheck;
    if (!preset) {
      check = staticBlocked("check_unapproved");
    } else if (preset.trim() !== command) {
      check = staticBlocked("command_mismatch");
    } else if (!cwd) {
      check = staticBlocked("cwd_missing");
    } else {
      try {
        check = await runner(cwd, preset.trim());
      } catch {
        check = staticBlocked("start_failed");
      }
    }
    if (
      this.flows.get(flow.roomId) !== flow ||
      task.status !== "running" ||
      task.sessionId !== sessionId
    ) {
      return;
    }
    task.automaticCheck = check;
    const exitCode = "exitCode" in check ? check.exitCode : undefined;
    const snapshot = "snapshotHash" in check ? check.snapshotHash : undefined;
    const detail = "detail" in check && check.detail ? `, detail=${check.detail.slice(0, 200)}` : "";
    this.rooms.addEvent(flow.roomId, {
      author: this.rooms.displayNameForId(flow.roomId, sessionId),
      action: "test",
      summary: `隔离检查 [${task.id}]：${check.status}（exit=${exitCode ?? "unknown"}, snapshot=${snapshot?.slice(0, 12) ?? "none"}${detail}）`,
      taskId: task.id,
    });
    this.emitFlow?.(flow.roomId);
  }

  private activeWorkerTask(sessionId: string): { flow: Flow; task: FlowTask } | undefined {
    let found: { flow: Flow; task: FlowTask } | undefined;
    for (const flow of this.flows.values()) {
      for (const t of flow.tasks.values()) {
        if (t.sessionId === sessionId && t.status === "running" && !t.waitingForHelp) {
          if (found) return undefined;
          found = { flow, task: t };
        }
      }
    }
    return found;
  }

  /** 登记重试/重排定时器到 flow，done/cancelled/删除时统一清理防悬挂 */
  private trackFlowTimer(flow: Flow, timer: ReturnType<typeof setTimeout>): void {
    (flow.retryTimers ??= new Set()).add(timer);
  }

  private clearFlowRetryTimers(flow: Flow): void {
    if (!flow.retryTimers) return;
    for (const t of flow.retryTimers) clearTimeout(t);
    flow.retryTimers.clear();
  }

  /** 工单订阅账本：taskId → 关注成员集（派工登记 owner、求助登记协作方），flow 终结随任务清理 */
  private readonly taskSubs = new TaskSubscriptions();

  /** 工单关注成员：含负责 worker 与求助协作方，供任务级事件过滤/注入用 */
  taskSubscribers(roomId: string, taskId: string): ReadonlySet<string> | undefined {
    return this.taskSubs.members(roomId, taskId);
  }

  private removeFlow(roomId: string): boolean {
    const f = this.flows.get(roomId);
    if (f) {
      this.clearFlowRetryTimers(f);
      this.taskSubs.removeTasks(f.roomId, f.tasks.keys());
    }
    return this.flows.delete(roomId);
  }

  /** 追踪式重排：登记句柄并在回调前确认 flow 仍存在且未终态 */
  private scheduleReschedule(flow: Flow, ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      flow.retryTimers?.delete(timer);
      const f = this.flows.get(flow.roomId);
      if (f !== flow || f.phase === "done") return;
      run();
    }, ms);
    timer.unref();
    this.trackFlowTimer(flow, timer);
  }

  /** 交还用户：复用 maxRounds 的 awaiting-retry 语义（waitingFor=user 由快照层派生） */
  private handbackFlowToUser(flow: Flow, reason: string, stage = flow.phase): void {
    if (this.flows.get(flow.roomId) !== flow) return;
    if (stage !== "awaiting-retry") flow.blockedStage = stage;
    flow.phase = "awaiting-retry";
    flow.failureMessage = reason;
    delete flow.finishedAt;
    this.stagePrompts.delete(flow);
    this.clearFlowRetryTimers(flow);
    this.emitFlow?.(flow.roomId);
    this.notice({ roomId: flow.roomId, message: reason });
  }

  private retryStage(flow: Flow, stage: FlowPhase, err: unknown, retry: () => void): void {
    if (this.flows.get(flow.roomId) !== flow || flow.phase !== stage) return;
    flow.stageFailures = (flow.stageFailures ?? 0) + 1;
    if (flow.stageFailures >= DISPATCH_RETRY_TASK_MAX) {
      this.handbackFlowToUser(flow, `指挥家 ${stage} 连续派发失败，请检查后重试：${String(err)}`, stage);
      return;
    }
    this.scheduleReschedule(flow, this.promptRetryMs, retry);
  }

  /**
   * 派发失败计数：同 task 连续 3 次（标 failed）或 flow 滑动窗口内累计 8 次 → 交还用户。
   * 计数挂在 task/flow 上，agent 重连/断线不重置。返回 true 表示已交还（调用方不再排重试）。
   */
  private noteDispatchFailure(flow: Flow, task: FlowTask, msg: string): boolean {
    const now = Date.now();
    task.retries = (task.retries ?? 0) + 1;
    task.lastRetryAt = now;
    const win = (flow.retryWindow ??= []);
    win.push(now);
    while (win.length > 0 && now - win[0]! > DISPATCH_RETRY_WINDOW_MS) win.shift();
    if (task.retries >= DISPATCH_RETRY_TASK_MAX) {
      task.status = "failed";
      task.failureMessage = msg;
      task.finishedAt = now;
      this.handbackFlowToUser(
        flow,
        `子任务 ${task.id} 连续派发失败 ${task.retries} 次（${msg.slice(0, 200)}），发送"重试"重新派发失败任务，或发送新消息继续`,
      );
      return true;
    }
    if (win.length >= DISPATCH_RETRY_WINDOW_MAX) {
      this.handbackFlowToUser(
        flow,
        `派发失败次数超过安全上限（${win.length} 次/10 分钟），发送"重试"重新派发失败任务，或发送新消息继续`,
      );
      return true;
    }
    return false;
  }

  private fingerprintMatches(cwd: string, cached: Map<string, string>): boolean {
    const cur = workspaceFingerprint(cwd);
    if (!cur || cur.size !== cached.size) return false;
    for (const [k, v] of cur) {
      if (cached.get(k) !== v) return false;
    }
    return true;
  }

  /** cwd → 已派发给 worker 的在途重算任务（同 cwd 去重） */
  private readonly snapInflight = new Set<string>();

  private workspaceHashCached(cwd: string): string | undefined {
    const hit = this.snapHashCache.get(cwd);
    const now = Date.now();
    if (
      hit &&
      now - hit.at < SNAPSHOT_HASH_TTL_MS &&
      hit.fp !== undefined &&
      this.fingerprintMatches(cwd, hit.fp)
    ) {
      return hit.hash;
    }
    // 指纹不可读的缓存退化为纯 TTL 复用，避免每调用重发 worker 任务
    if (hit && hit.fp === undefined && now - hit.at < SNAPSHOT_HASH_TTL_MS) return hit.hash;
    if (hit) {
      // 有旧值但指纹失配/过期：worker 异步重算，回填前返回 undefined（保守报"未核对"）
      if (!this.snapInflight.has(cwd)) {
        const scheduled = requestWorkspaceSnapshot(cwd, (hash, fp) => {
          this.snapInflight.delete(cwd);
          this.snapHashCache.set(cwd, { at: Date.now(), hash, fp });
          // 回填后立即重广播 flow，snapshotCurrent 不必等下一个自然事件
          for (const roomId of this.flows.keys()) this.emitFlow?.(roomId);
        });
        if (scheduled) {
          this.snapInflight.add(cwd);
          return undefined;
        }
      } else {
        return undefined;
      }
    }
    // 无缓存冷启动 / worker 不可用：同步计算，保持首算即时的既有语义
    const hash = workspaceSnapshotHash(cwd);
    const fp = workspaceFingerprint(cwd);
    if (!hit && this.snapHashCache.size >= SNAPSHOT_HASH_CACHE_MAX) {
      const oldest = this.snapHashCache.keys().next().value;
      if (oldest !== undefined) this.snapHashCache.delete(oldest);
    }
    this.snapHashCache.set(cwd, { at: now, hash, fp });
    return hash;
  }

  /** 获取可用于前端展示的 flow 状态 */
  private snapshotCurrentFor(
    task: FlowTask,
    cache: Map<string, string | undefined>,
  ): boolean | undefined {
    const c = task.automaticCheck;
    if (!c || c.status === "blocked") return undefined;
    const snap = "snapshotHash" in c ? c.snapshotHash : undefined;
    if (typeof snap !== "string" || !/^[0-9a-f]{64}$/.test(snap)) return undefined;
    const cwd = this.agent.cwd?.(task.sessionId);
    if (!cwd) return false;
    if (!cache.has(cwd)) cache.set(cwd, this.workspaceHashCached(cwd));
    const cur = cache.get(cwd);
    return cur !== undefined && cur === snap;
  }

  /** 结构化等待原因派生（纯读，不落盘）：说明 flow 停在哪一阶段、因何而停、牵涉哪个任务/成员 */
  private flowWaiting(
    flow: Flow,
    room: Room | undefined,
    budget: Record<string, unknown> | undefined,
  ): FlowWaiting | undefined {
    if (!room || flow.phase === "done") return undefined;
    const nameOf = (sid: string) => this.rooms.displayNameForId(flow.roomId, sid);
    const lastTouch = [...flow.tasks.values()]
      .map((t) => t.finishedAt ?? t.dispatchedAt ?? 0)
      .reduce((a, b) => Math.max(a, b), 0);
    const since = Math.max(flow.startedAt, lastTouch || 0);
    if ((budget as { stopped?: unknown } | undefined)?.stopped === true) {
      return { kind: "budget", phase: flow.phase, since, waitingFor: "budget", nextActions: ["stop"] };
    }
    if (flow.phase === "awaiting-input" && flow.clarification) {
      return {
        kind: "user-clarification",
        phase: flow.phase,
        since,
        waitingFor: "user",
        question: flow.clarification.questions.join("；").slice(0, 300),
        nextActions: ["answer", "stop"],
      };
    }
    const help = [...flow.help.values()].find((e) => e.status === "pending");
    if (help) {
      const task = flow.tasks.get(help.taskId);
      if (help.to === "user") {
        return {
          kind: "help-user",
          phase: flow.phase,
          since: task?.dispatchedAt ?? since,
          waitingFor: "user",
          member: nameOf(help.from),
          taskId: help.taskId,
          question: help.question.slice(0, 300),
          nextActions: ["answer", "stop"],
        };
      }
      return {
        kind: "peer-help",
        phase: flow.phase,
        since: task?.dispatchedAt ?? since,
        waitingFor: nameOf(help.to),
        member: nameOf(help.from),
        targetMember: nameOf(help.to),
        taskId: help.taskId,
        question: help.question.slice(0, 300),
        nextActions: ["wait", "stop"],
      };
    }
    if (flow.phase === "awaiting-retry") {
      return {
        kind: "user-retry",
        phase: flow.phase,
        since,
        waitingFor: "user",
        ...(flow.failureMessage ? { question: flow.failureMessage.slice(0, 300) } : {}),
        nextActions: ["retry", "reassign", "stop"],
      };
    }
    if (flow.phase === "planning" || flow.phase === "reviewing" || flow.phase === "summarizing") {
      const conductor = room.conductorId;
      return {
        kind: "conductor-busy",
        phase: flow.phase,
        since,
        waitingFor: conductor ? nameOf(conductor) : "conductor",
        ...(conductor ? { targetMember: nameOf(conductor) } : {}),
        nextActions: ["wait", "stop"],
      };
    }
    if (flow.phase === "working") {
      const values = [...flow.tasks.values()];
      if (values.some((t) => t.status === "running")) return undefined;
      const pendingTasks = values.filter((t) => t.status === "pending");
      const busy = pendingTasks.find((t) => this.agent.isBusy(t.sessionId));
      if (busy) {
        return {
          kind: "member-busy",
          phase: flow.phase,
          since,
          waitingFor: nameOf(busy.sessionId),
          member: nameOf(busy.sessionId),
          targetMember: nameOf(busy.sessionId),
          taskId: busy.id,
          nextActions: ["wait", "stop"],
        };
      }
    }
    return undefined;
  }

  getFlow(roomId: string): Record<string, unknown> | undefined {
    const flow = this.flows.get(roomId);
    if (!flow) return undefined;
    const budget = this.budgetProvider?.(roomId);
    const hashCache = new Map<string, string | undefined>();
    const tasks = [...flow.tasks.values()].map((t) => {
      const result = flow.results.get(t.id);
      const waiting = t.waitingForHelp ? flow.help.get(t.waitingForHelp) : undefined;
      const verdicts = (t.verifications ?? []).map((v) => v.verdict.trim().toLowerCase());
      const claimStatus = backendClaimStatus(t, result);
      const verificationStatus =
        verdicts.length === 0
          ? "unverified"
          : verdicts.some((v) => v !== "pass")
            ? "member_nonpass"
            : "member_pass";
      return {
        id: t.id,
        sessionId: t.sessionId,
        name: this.rooms.displayNameForId(flow.roomId, t.sessionId),
        status: t.status,
        task: t.task,
        dependsOn: t.dependsOn,
        iteration: t.iteration,
        subscribers: [...(this.taskSubs.members(flow.roomId, t.id) ?? [])],
        ...(t.dispatchedAt !== undefined ? { dispatchedAt: t.dispatchedAt } : {}),
        ...(t.finishedAt !== undefined ? { finishedAt: t.finishedAt } : {}),
        verificationStatus,
        automaticCheck: (() => {
          const ac =
            t.automaticCheck ??
            (this.automaticChecksEnabled ? { status: "not_run" } : undefined);
          if (ac === undefined) return undefined;
          const sc = this.snapshotCurrentFor(t, hashCache);
          return sc === undefined ? ac : { ...ac, snapshotCurrent: sc };
        })(),
        artifacts: result?.artifacts ?? [],
        ...(waiting
          ? {
              waitingFor:
                waiting.to === "user"
                  ? "user"
                  : this.rooms.displayNameForId(flow.roomId, waiting.to),
              waitingQuestion: waiting.question.slice(0, 200),
              waitingHelpId: waiting.id,
            }
          : {}),
        ...(t.manualRetry ? { waitingFor: "user" } : {}),
        ...(t.verifications?.length
          ? {
              verifications: t.verifications.map((v) => ({
                by: this.rooms.displayNameForId(flow.roomId, v.by),
                verdict: v.verdict,
                evidence: summarizeEvidence(v.evidence).slice(0, 500),
                evidenceDetail: v.evidence,
                ...(v.backendToolCallId ? { backendToolCallId: v.backendToolCallId } : {}),
              })),
            }
          : {}),
        ...(t.backendRuns?.length
          ? {
              backendRuns: t.backendRuns.map((r) => ({
                toolCallId: r.toolCallId,
                status: r.status,
                ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
                at: r.at,
              })),
            }
          : {}),
        backendClaimStatus: claimStatus,
        backendClaimMatch: claimStatus === "matched",
        ...(t.failureMessage !== undefined ? { failureMessage: t.failureMessage } : {}),
        ...(result?.text ? { output: result.text } : {}),
        ...(result?.baseline ? { baseline: result.baseline } : {}),
        ...(result?.diff ? { diff: result.diff } : {}),
        ...(result?.reproSteps?.length ? { reproSteps: result.reproSteps } : {}),
        ...(result?.verifyCommand ? { verifyCommand: result.verifyCommand } : {}),
        ...(result?.verifyExitCode !== undefined ? { verifyExitCode: result.verifyExitCode } : {}),
        ...(result?.verifyStdout ? { verifyStdout: result.verifyStdout } : {}),
        ...(result?.verifyStderr ? { verifyStderr: result.verifyStderr } : {}),
        ...(result?.verifyCheckId ? { verifyCheckId: result.verifyCheckId } : {}),
        ...(t.retries !== undefined && t.retries > 0 ? { retries: t.retries } : {}),
        ...(t.reassigned ? { reassigned: true } : {}),
        ...(t.reassigned ? { reassignReason: t.reassignReason } : {}),
      };
    });
    const done = tasks.filter((t) => t.status === "done").length;
    const running = tasks.filter((t) => t.status === "running").length;
    const pending = tasks.filter((t) => t.status === "pending").length;
    const failed = tasks.filter((t) => t.status === "failed").length;
    const waiting = this.flowWaiting(flow, this.rooms.get(flow.roomId), budget);
    const acceptanceMatrix =
      flow.acceptanceCriteria.length > 0 && tasks.length > 0
        ? buildAcceptanceMatrix(
            flow.acceptanceCriteria,
            tasks as unknown as AcceptanceMatrixTask[],
          )
        : undefined;
    return {
      roomId: flow.roomId,
      flowId: flow.id,
      startedAt: flow.startedAt,
      phase: flow.phase,
      ...(flow.missionId !== undefined ? { missionId: flow.missionId } : {}),
      ...(flow.finishedAt !== undefined ? { finishedAt: flow.finishedAt } : {}),
      ...(flow.failureMessage !== undefined ? { failureMessage: flow.failureMessage } : {}),
      ...(flow.title !== undefined ? { title: flow.title } : {}),
      goal: flow.goal,
      acceptanceCriteria: flow.acceptanceCriteria,
      iteration: flow.iteration,
      maxIterations: flow.maxIterations,
      rounds: flow.rounds,
      maxRounds: flow.maxRounds,
      ...(flow.phase === "awaiting-retry" ? { waitingFor: "user" } : {}),
      ...(waiting ? { waiting } : {}),
      ...(acceptanceMatrix ? { acceptanceMatrix } : {}),
      progress: { done, running, pending, failed, total: tasks.length },
      tasks,
      ...(budget ? { budget } : {}),
      ...(flow.phase === "awaiting-input" && flow.clarification
        ? {
            clarificationId: flow.clarification.id,
            clarificationQuestions: flow.clarification.questions,
          }
        : {}),
      ...(flow.supplements.length > 0
        ? { supplements: flow.supplements.map((s) => s.text) }
        : {}),
      ...(flow.autoDigestedLeftovers?.length ? { autoDigestedLeftovers: flow.autoDigestedLeftovers } : {}),
      ...(flow.pendingUserLeftovers?.length ? { pendingUserLeftovers: flow.pendingUserLeftovers } : {}),
    };
  }

  /** 判断某 session 是否是指挥家且正在指挥编排中 */
  isConductorSession(sessionId: string): boolean {
    for (const flow of this.flows.values()) {
      const room = this.rooms.get(flow.roomId);
      if (room && room.conductorId === sessionId && flow.phase !== "done") return true;
    }
    return false;
  }

  /** 获取某 session 在当前编排中的角色与阶段 */
  getFlowForSession(
    sessionId: string,
  ):
    | { roomId: string; role: "conductor" | "worker"; phase: Flow["phase"] }
    | undefined {
    for (const flow of this.flows.values()) {
      const room = this.rooms.get(flow.roomId);
      if (!room || flow.phase === "done") continue;
      if (room.conductorId === sessionId) {
        return { roomId: flow.roomId, role: "conductor", phase: flow.phase };
      }
      if (flow.phase === "working") {
        const hasTask = [...flow.tasks.values()].some(
          (t) => t.sessionId === sessionId && (t.status === "pending" || t.status === "running"),
        );
        if (hasTask) {
          return { roomId: flow.roomId, role: "worker", phase: flow.phase };
        }
      }
    }
    return undefined;
  }

  /** 某会话当前回合对应的子任务 id（过程聚合卡归属用）；flush 时任务已收尾，按执行窗口与回合窗口重叠匹配 */
  taskIdForSession(
    sessionId: string,
    roomId: string,
    turnStartAt?: number,
    turnEndAt?: number,
    includePending = false,
  ): string | undefined {
    const flow = this.flows.get(roomId);
    if (!flow) return undefined;
    const tasks = [...flow.tasks.values()].filter((t) => t.sessionId === sessionId);
    if (turnStartAt === undefined) {
      // includePending：派发时点锁存窗口，sendPrompt 可能先于 status→running 翻转
      return (
        tasks.find((t) => t.status === "running") ??
        (includePending ? tasks.find((t) => t.status === "pending") : undefined)
      )?.id;
    }
    const end = turnEndAt ?? Number.MAX_SAFE_INTEGER;
    const hit = tasks
      .filter(
        (t) =>
          t.dispatchedAt !== undefined &&
          t.dispatchedAt <= end &&
          (t.finishedAt ?? Number.MAX_SAFE_INTEGER) >= turnStartAt,
      )
      .sort((a, b) => b.dispatchedAt! - a.dispatchedAt!)[0];
    return hit?.id;
  }

  /**
   * 成员被用户主动停止/会话取消：名下 running 任务收敛为 failed 终态（"重试"可恢复）。
   * 与 onPromptError 的 pending+自动重派不同，主动取消不立即重派，避免用户刚停又弹起。
   */
  onSessionCancelled(sessionId: string): string | undefined {
    this.pendingToolCalls.delete(sessionId);
    for (const [roomId, flow] of this.flows) {
      const room = this.rooms.get(roomId);
      if (!room) continue;
      if (sessionId === room.conductorId && ["planning", "reviewing", "summarizing"].includes(flow.phase)) {
        this.planningInFlight.delete(roomId);
        this.handbackFlowToUser(flow, "指挥家已停止/中断，请检查后继续");
        return roomId;
      }
      if (flow.phase !== "working" && flow.phase !== "awaiting-retry") continue;
      // 该会话正被求助方等待回复：按无响应收敛；working 立即唤醒，awaiting-retry 收录待恢复
      const pendingReply = [...flow.help.values()].find(
        (e) => e.status === "pending" && e.dispatched && e.to === sessionId,
      );
      if (pendingReply) {
        pendingReply.status = "answered";
        pendingReply.answer = "（对方已停止/中断，未能提供回复）";
        if (flow.phase === "working") this.repromptAsker(flow, room, pendingReply);
        this.emitFlow?.(roomId);
        return roomId;
      }
      const hits = [...flow.tasks.values()].filter(
        (t) => t.sessionId === sessionId && t.status === "running",
      );
      if (hits.length === 0) continue;
      const name = this.rooms.displayNameForId(room.roomId, sessionId);
      for (const t of hits) {
        t.status = "failed";
        t.manualRetry = true;
        t.failureMessage = "成员被停止/中断";
        t.finishedAt = Date.now();
        delete t.waitingForHelp;
      }
      this.emitFlow?.(roomId);
      this.notice({
        roomId,
        message: `@${name} 的子任务已中断并标记失败（发送"重试"重新派发，或发送新消息继续）`,
      });
      // 走一遍调度收敛依赖传播与阶段判定（全部终态时会自动进入汇总/awaiting-retry）；
      // awaiting-retry 下只收录终态，不触发调度
      if (flow.phase === "working") {
        void this.scheduleTasks(flow, room).catch((e) =>
          logError("conductor schedule after cancel", e),
        );
      }
      return roomId;
    }
    return undefined;
  }

  /** prompt 异常（含取消）时清理该会话在编排中的状态 */
  onPromptError(sessionId: string, message?: string): string | undefined {
    const hadPendingTool = (this.pendingToolCalls.get(sessionId)?.size ?? 0) > 0;
    this.pendingToolCalls.delete(sessionId);
    for (const [roomId, flow] of [...this.flows]) {
      const room = this.rooms.get(roomId);
      if (!room) {
        this.removeFlow(roomId);
        continue;
      }
      if (flow.phase === "done") continue;
      if (sessionId === room.conductorId && !((flow.phase === "working" || flow.phase === "awaiting-retry") &&
          [...flow.tasks.values()].some((t) => t.sessionId === sessionId && t.status === "running"))) {
        for (const t of flow.retryTimers ?? []) clearTimeout(t);
        flow.retryTimers?.clear();
        this.planningInFlight.delete(roomId);
        this.handbackFlowToUser(flow, message ?? "指挥家执行中断，请检查后继续");
        return roomId;
      }
      if (flow.phase === "working" || flow.phase === "awaiting-retry") {
        const working = flow.phase === "working";
        // 求助对象出错/中断：视为无响应；working 时立即唤醒，awaiting-retry 收录待恢复
        const pendingReply = [...flow.help.values()].find(
          (e) => e.status === "pending" && e.dispatched && e.to === sessionId,
        );
        if (pendingReply) {
          pendingReply.status = "answered";
          pendingReply.answer = "（对方出错或中断，未能提供回复）";
          if (working) this.repromptAsker(flow, room, pendingReply);
          else this.emitFlow?.(roomId);
          return roomId;
        }
        const running = [...flow.tasks.values()].find(
          (t) => t.sessionId === sessionId && t.status === "running",
        );
        if (running) {
          running.turnErrors = (running.turnErrors ?? 0) + 1;
          const hadOutward = hadPendingTool || (running.backendRuns?.length ?? 0) > 0 ||
            (running.dispatchedAt !== undefined && this.store?.hasToolAction(sessionId, running.dispatchedAt));
          if (hadOutward || running.turnErrors >= DISPATCH_RETRY_TASK_MAX) {
            running.status = "failed";
            running.manualRetry = true;
            running.failureMessage = message ?? "执行回合中断";
            running.finishedAt = Date.now();
            delete running.waitingForHelp;
            this.handbackFlowToUser(flow, `子任务 ${running.id} 执行中断，${hadOutward ? "已有工具动作，未自动重复执行" : "已达到回合重试上限"}，请检查后重试`, "working");
            return roomId;
          }
          running.status = "pending";
          delete running.waitingForHelp;
          const pendingCount = [...flow.tasks.values()].filter((t) => t.status === "pending").length;
          this.notice({
            roomId,
            message: `@${
              this.rooms.displayNameForId(room.roomId, sessionId)
            } 子任务中断（剩 ${pendingCount} 项待派发）`,
          });
          if (working) {
            void this.scheduleTasks(flow, room).catch((err) => {
              logError("conductor schedule after error", err);
            });
          } else {
            this.emitFlow?.(roomId);
          }
          return roomId;
        }
      }
    }
    return undefined;
  }

  /** 未结话题 → prompt 注入条目：owner 按成员表解析为展示名 */
  private openTopicsFor(room: Room): OpenTopicInput[] {
    return this.rooms.openTopics(room.roomId).map((t) => ({
      ownerName: t.owner ? this.rooms.memberName(room.roomId, t.owner) : undefined,
      text: t.text,
    }));
  }

  private newFlow(
    roomId: string,
    goal: string,
    artifactContext?: { refs?: string[] },
    maxRounds?: number,
    missionId?: string,
    titleGoal?: string,
    contract?: FlowContract,
  ): Flow {
    const startedAt = Date.now();
    return {
      id: newFlowId(),
      roomId,
      startedAt,
      ...(missionId !== undefined ? { missionId } : {}),
      phase: "planning",
      goal: contract?.goal?.trim() || goal,
      planningText: goal,
      ...(contract?.attachments?.length ? { attachments: contract.attachments } : {}),
      title: (titleGoal ?? contract?.goal ?? goal).slice(0, 80),
      acceptanceCriteria: contract?.acceptanceCriteria?.length ? [...contract.acceptanceCriteria] : [...DEFAULT_ACCEPTANCE_CRITERIA],
      contractLocked: !!missionId || !!contract?.goal || !!contract?.acceptanceCriteria?.length,
      ...(contract?.requireTasks ? { requireTasks: true } : {}),
      iteration: 1,
      maxIterations: null,
      rounds: 0,
      maxRounds: maxRounds ?? null,
      tasks: new Map(),
      results: new Map(),
      artifactContext,
      supplements: [],
      help: new Map(),
      planFormatRetries: 0,
    };
  }

  private planningInFlight = new Set<string>();
  private stagePrompts = new WeakMap<Flow, { key: string }>();

  private stagePromptKey(flow: Flow, stage: FlowPhase): string {
    return `${stage}:${flow.iteration}:${flow.rounds}`;
  }

  private async sendStagePrompt(flow: Flow, room: Room, stage: FlowPhase, prompt: string): Promise<void> {
    const ticket = { key: this.stagePromptKey(flow, stage) };
    this.stagePrompts.set(flow, ticket);
    try {
      await this.sendPrompt(flow.roomId, room.conductorId!, prompt);
    } catch (err) {
      if (this.stagePrompts.get(flow) !== ticket) return;
      this.stagePrompts.delete(flow);
      throw err;
    }
  }

  private buildPlanningPrompt(
    room: Room,
    text: string,
    artifactContext?: { refs?: string[] },
    qa?: { questions: string[]; answer: string; criteria: string[]; supplements: string[] },
  ): string {
    const artifactLines: string[] = [];
    if (artifactContext?.refs?.length) {
      const artifacts = this.rooms.getArtifactsForPrompt(room.roomId, room.conductorId!, artifactContext);
      for (const a of artifacts) {
        const parts = [`@${this.rooms.memberName(room.roomId, a.author)}`];
        if (a.path) parts.push(a.path);
        parts.push(a.summary);
        artifactLines.push(`- ${parts.join(" ")}`);
      }
    }
    const recent = this.rooms.getBlackboard(room.roomId)
      .filter((e) => (e.type ?? "note") === "note").slice(-8)
      .map((e) => `${e.from}: ${e.detail || e.text}`).join("\n");
    return conductorPlanningPrompt({
      roomName: room.name,
      memberList: conductorMemberList(room.members, room.conductorId),
      task: recent ? `${text}\n\n最近对话结论（仅供理解本轮计划，不代替实际执行和验收证据）：\n${recent}` : text,
      example: planExample(room.members, room.conductorId),
      qa,
      artifactLines: artifactLines.length > 0 ? artifactLines : undefined,
      openTopics: this.openTopicsFor(room),
    });
  }

  private sendPlanningPrompt(flow: Flow, room: Room): void {
    if (flow.phase !== "planning" || !room.conductorId || this.conductorGone(flow, room)) {
      this.planningInFlight.delete(flow.roomId);
      return;
    }
    if (this.planningInFlight.has(flow.roomId)) return;
    this.planningInFlight.add(flow.roomId);
    this.notice({ roomId: flow.roomId, message: "指挥家拆解任务中…" });
    const qa =
      flow.clarification && flow.clarificationAnswer !== undefined
        ? {
            questions: flow.clarification.questions,
            answer: flow.clarificationAnswer,
            criteria: flow.acceptanceCriteria,
            supplements: flow.supplements.map((s) => s.text),
          }
        : undefined;
    const context = flow.replanning ? `\n保留原目标和验收项，仅修正未完成计划。已完成节点不得重复执行或覆盖；新任务可依赖这些节点。${flow.autoReplanNote ? `\n${flow.autoReplanNote}` : ""}\n${JSON.stringify({
      goal: flow.goal, acceptanceCriteria: flow.acceptanceCriteria,
      completed: [...flow.tasks.values()].filter((t) => t.status === "done")
        .map((t) => ({ id: t.id, task: t.task, result: flow.results.get(t.id)?.text })),
      issue: flow.failureMessage,
    })}` : "";
    const promptText =
      this.buildPlanningPrompt(room, `${flow.planningText ?? flow.goal}\n目标：${flow.goal}\n验收项：${flow.acceptanceCriteria.join("；")}${context}`, flow.artifactContext, qa) +
      (flow.planFormatRetries > 0 ? `\n\n${PLAN_FORMAT_FIX_PROMPT}` : "");
    this.sendPrompt(flow.roomId, room.conductorId, promptText).catch((err: unknown) => {
      const cur = this.flows.get(flow.roomId);
      if (cur !== flow || cur.phase !== "planning") return;
      this.planningInFlight.delete(flow.roomId);
      this.retryStage(flow, "planning", err, () => {
        if (flow.phase !== "planning") return;
        this.sendPlanningPrompt(flow, room);
      });
    });
  }

  async start(
    room: Room,
    text: string,
    initialTasks?: ParsedTask[],
    artifactContext?: { refs?: string[] },
    missionId?: string,
    titleGoal?: string,
    contract?: FlowContract,
  ): Promise<void> {
    if (!room.conductorId) throw new Error("room has no conductor");
    this.planningInFlight.delete(room.roomId);
    if (initialTasks && initialTasks.length > 0) {
      // 由 auto 模式推荐的初始派工单，直接 dispatch
      this.flows.set(room.roomId, this.newFlow(room.roomId, text, artifactContext, room.maxRounds, missionId, titleGoal, contract));
      const flow = this.flows.get(room.roomId)!;
      this.emitFlow?.(room.roomId);
      await this.dispatchFromTasks(flow, room, initialTasks, text);
      return;
    }
    const flow = this.newFlow(room.roomId, text, artifactContext, room.maxRounds, missionId, titleGoal, contract);
    const promptText = this.buildPlanningPrompt(room, `${text}\n目标：${flow.goal}\n验收项：${flow.acceptanceCriteria.join("；")}`, artifactContext);
    this.flows.set(room.roomId, flow);
    this.emitFlow?.(room.roomId);
    this.planningInFlight.add(room.roomId);
    this.notice({ roomId: room.roomId, message: "指挥家拆解任务中…" });
    try {
      await this.sendPrompt(room.roomId, room.conductorId, promptText);
    } catch (err) {
      if (this.flows.get(room.roomId) === flow) {
        this.planningInFlight.delete(room.roomId);
        this.handbackFlowToUser(flow, `指挥家规划派发失败：${String(err)}`, "planning");
      }
      throw err;
    }
  }

  /** 每轮 prompt.done 时调用；返回 flow roomId 表示该事件属于某个编排流 */
  async onPromptDone(sessionId: string, output: string): Promise<string | undefined> {
    this.pendingToolCalls.delete(sessionId);
    for (const flow of this.flows.values()) {
      const room = this.rooms.get(flow.roomId);
      if (!room) {
        this.removeFlow(flow.roomId);
        continue;
      }
      if (flow.phase === "done") continue;
      if (sessionId === room.conductorId) {
        this.planningInFlight.delete(flow.roomId);
        this.stagePrompts.delete(flow);
        delete flow.stageFailures;
        if (flow.phase === "planning") {
          await this.dispatch(flow, room, output);
          return flow.roomId;
        }
        if (flow.phase === "reviewing") {
          await this.handleReview(flow, room, output);
          return flow.roomId;
        }
        if (flow.phase === "summarizing") {
          const roomId = flow.roomId;
          const result = extractTaskResult(output);
          for (const a of result.artifacts) {
            this.commitArtifact(roomId, a, sessionId);
          }
          const incomplete = [...flow.tasks.values()].some((t) => t.status !== "done");
          if (incomplete || flow.failureMessage) {
            const failedIds = [...flow.tasks.values()]
              .filter((t) => t.status !== "done")
              .map((t) => t.id);
            this.handbackFlowToUser(flow, flow.failureMessage ??
              `部分子任务未完成（${failedIds.join(", ")}），发送"重试"重新派发失败任务，或发送新消息继续`,
              incomplete ? "working" : flow.blockedStage ?? "reviewing");
          } else {
            flow.phase = "done";
            this.clearFlowRetryTimers(flow);
            flow.finishedAt = Date.now();
            this.rooms.recordMemory(
              roomId,
              "decision",
              `flow「${flow.goal.slice(0, 80)}」完成：${distillMemoryText(output, 160)}`,
              sessionId,
            );
            this.emitFlow?.(roomId);
          }
          return roomId;
        }
      }
      if (flow.phase === "working") {
        // 定向求助回复：helper 的输出被消费为答案，唤醒原任务继续
        const reply = [...flow.help.values()].find(
          (e) => e.status === "pending" && e.dispatched && e.to === sessionId,
        );
        if (reply) {
          reply.status = "answered";
          reply.answer = output;
          if (reply.kind === "review") {
            const parsed = extractTaskResult(output);
            const ownerTask = flow.tasks.get(reply.taskId);
            if (ownerTask && parsed.verifications?.length) {
              this.recordVerifications(flow, room, sessionId, ownerTask, parsed.verifications);
            }
          }
          const toName = this.rooms.displayNameForId(room.roomId, sessionId);
          const fromName = this.rooms.displayNameForId(room.roomId, reply.from);
          this.notice({
            roomId: flow.roomId,
            message:
              reply.kind === "review"
                ? `@${toName} 已完成对 @${fromName} 的独立复核（任务 ${reply.taskId}），任务继续`
                : `@${toName} 已回复 @${fromName} 的求助（任务 ${reply.taskId}），任务继续`,
          });
          this.repromptAsker(flow, room, reply);
          this.emitFlow?.(flow.roomId);
          return flow.roomId;
        }
        const running = [...flow.tasks.values()].find(
          (t) => t.sessionId === sessionId && t.status === "running",
        );
        if (running) {
          const name = this.rooms.displayNameForId(room.roomId, sessionId);
          // 定向求助：命中则挂起任务等待回复，而不是按结果收尾
          const helpReq = extractHelpRequest(output);
          if (helpReq && this.handleHelpRequest(flow, room, running, helpReq, output)) {
            return flow.roomId;
          }
          const result = extractTaskResult(output);
          flow.results.set(running.id, result);
          this.recordVerifications(flow, room, sessionId, running, result.verifications ?? []);
          for (const a of result.artifacts) {
            this.commitArtifact(flow.roomId, a, sessionId, running.id);
          }
          await this.maybeIsolatedCheck(flow, sessionId, running, result);
          if (
            this.flows.get(flow.roomId) !== flow ||
            running.status !== "running" ||
            flow.tasks.get(running.id) !== running
          ) {
            return flow.roomId;
          }
          const artifactCount = result.artifacts.length;
          const extra = artifactCount > 0 ? `，发现 ${artifactCount} 个 artifact` : "";
          const pendingCount = [...flow.tasks.values()].filter((t) => t.status === "pending").length;

          running.status = "done";
          delete running.turnErrors;
          running.finishedAt = Date.now();
          this.notice({
            roomId: flow.roomId,
            message: `@${name} 已完成子任务 ${running.id}（剩 ${pendingCount} 项）${extra}`,
          });
          this.maybeSchedulePeerFixes(flow, room, running);
          await this.scheduleTasks(flow, room);
          return flow.roomId;
        }
        // 会话空闲化信号：名下有因 busy 跳过的 pending 任务时立即补派，
        // 不等 BUSY_RETRY_MS 轮询——busy 可能来自单聊/他房回合，回合结束同样走到这里
        if (
          [...flow.tasks.values()].some(
            (t) => t.sessionId === sessionId && t.status === "pending",
          )
        ) {
          await this.scheduleTasks(flow, room);
          return flow.roomId;
        }
      }
      if (flow.phase === "awaiting-retry") {
        // 交还用户期间同批回传只收录不派发：不重开 working 轮、不改相位（waitingFor=user 保持）
        const reply = [...flow.help.values()].find(
          (e) => e.status === "pending" && e.dispatched && e.to === sessionId,
        );
        if (reply) {
          reply.status = "answered";
          reply.answer = output;
          if (reply.kind === "review") {
            const parsed = extractTaskResult(output);
            const ownerTask = flow.tasks.get(reply.taskId);
            if (ownerTask && parsed.verifications?.length) {
              this.recordVerifications(flow, room, sessionId, ownerTask, parsed.verifications);
            }
          }
          this.emitFlow?.(flow.roomId);
          return flow.roomId;
        }
        const running = [...flow.tasks.values()].find(
          (t) => t.sessionId === sessionId && t.status === "running",
        );
        if (running) {
          const name = this.rooms.displayNameForId(room.roomId, sessionId);
          // 求助同样收录挂起（dispatched=false），恢复时由 scheduleTasks 统一送出
          const helpReq = extractHelpRequest(output);
          if (helpReq && this.handleHelpRequest(flow, room, running, helpReq, output)) {
            return flow.roomId;
          }
          const result = extractTaskResult(output);
          flow.results.set(running.id, result);
          this.recordVerifications(flow, room, sessionId, running, result.verifications ?? []);
          for (const a of result.artifacts) {
            this.commitArtifact(flow.roomId, a, sessionId, running.id);
          }
          running.status = "done";
          running.finishedAt = Date.now();
          this.notice({
            roomId: flow.roomId,
            message: `@${name} 已完成子任务 ${running.id}（已收录，恢复后统一调度）`,
          });
          this.emitFlow?.(flow.roomId);
          return flow.roomId;
        }
        // 迟到重复回传（任务已终态/指挥家迟回）：参与者输出视为已消费，不重复收录
        if (
          sessionId === room.conductorId ||
          [...flow.tasks.values()].some((t) => t.sessionId === sessionId)
        ) {
          return flow.roomId;
        }
      }
    }
    return undefined;
  }

  private commitArtifact(
    roomId: string,
    a: TaskArtifact,
    author: string,
    taskId?: string,
  ): void {
    // author 入参为 sessionId：产物/事件 author 统一存成员展示名，查不到成员时保留 sessionId 兜底
    const displayAuthor = this.rooms.displayNameForId(roomId, author);
    if (a.type === "file") {
      this.rooms.addFile(roomId, {
        author: displayAuthor,
        summary: a.summary,
        path: a.path,
        taskId,
        content: a.content,
      });
      return;
    }
    const action = isEventAction(a.action) ? a.action : undefined;
    if (!action) return;
    this.rooms.addEvent(roomId, {
      author: displayAuthor,
      action,
      summary: a.summary,
      path: a.path,
      taskId,
    });
  }

  /** 用户补充信息并入活跃流程（不取消任务）；返回 false 表示当前阶段不吸收 */
  addSupplement(roomId: string, text: string): boolean {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase === "awaiting-retry" || flow.phase === "done") return false;
    flow.supplements.push({ text, at: Date.now() });
    this.emitFlow?.(roomId);
    return true;
  }

  private clarificationQaLines(flow: Flow): string[] {
    if (!flow.clarification || flow.clarificationAnswer === undefined) return [];
    return [
      "",
      "派工前向用户确认的问题与答复（务必遵循）：",
      ...flow.clarification.questions.map((q, i) => `${i + 1}. ${q}`),
      `用户答复：${flow.clarificationAnswer}`,
    ];
  }

  pendingClarification(
    roomId: string,
  ): { id: string; questions: string[] } | undefined {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase !== "awaiting-input" || !flow.clarification) return undefined;
    return { id: flow.clarification.id, questions: [...flow.clarification.questions] };
  }

  answerClarification(roomId: string, text: string, id?: string, beforeResume?: () => void): boolean {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase !== "awaiting-input" || !flow.clarification) return false;
    if (id !== undefined && id !== flow.clarification.id) return false;
    const answer = text.trim();
    if (!answer) return false;
    const room = this.rooms.get(roomId);
    if (!room) return false;
    beforeResume?.();
    flow.clarificationAnswer = answer;
    flow.phase = "planning";
    this.emitFlow?.(roomId);
    this.sendPlanningPrompt(flow, room);
    return true;
  }

  /** 等待用户答复的求助交换（to === "user" 且 pending） */
  pendingUserHelps(
    roomId: string,
  ): { id: string; taskId: string; from: string; question: string }[] {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase !== "working") return [];
    return [...flow.help.values()]
      .filter((e) => e.status === "pending" && e.to === "user")
      .map((e) => ({ id: e.id, taskId: e.taskId, from: e.from, question: e.question }));
  }

  /** 用户消息答复指向 "user" 的求助；helpId 可指定具体交换；返回被重新唤醒的成员 sessionId 列表 */
  answerUserHelp(roomId: string, text: string, helpId?: string): string[] {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase !== "working") return [];
    const room = this.rooms.get(roomId);
    if (!room) return [];
    const answered: string[] = [];
    for (const e of flow.help.values()) {
      if (e.status !== "pending" || e.to !== "user") continue;
      if (helpId && e.id !== helpId) continue;
      e.status = "answered";
      e.answer = text;
      this.repromptAsker(flow, room, e);
      answered.push(e.from);
    }
    if (answered.length > 0) this.emitFlow?.(roomId);
    return answered;
  }

  /** worker 输出命中求助/协作块：挂起任务并转达目标成员或用户；返回 false 表示按普通完成处理 */
  private handleHelpRequest(
    flow: Flow,
    room: Room,
    task: FlowTask,
    req: { to: string; question: string; kind?: "clarify" | "review" | "handoff"; context?: string },
    output: string,
  ): boolean {
    const toRaw = req.to.trim();
    const toUser = toRaw === "" || /^(user|用户|我)$/i.test(toRaw);
    const target = toUser ? undefined : resolveMemberByString(room, toRaw);
    if (!toUser && (!target || target.sessionId === task.sessionId)) {
      this.notice({
        roomId: flow.roomId,
        message: `求助目标「${req.to}」无法解析，按当前输出继续`,
      });
      return false;
    }
    const fromName = this.rooms.displayNameForId(flow.roomId, task.sessionId);
    const kind = req.kind;
    // 移交：任务改派给目标成员接手（每任务一次，防循环移交），不挂起等待
    if (kind === "handoff" && target) {
      if (toUser || task.handedOff || target.sessionId === room.conductorId) {
        this.notice({
          roomId: flow.roomId,
          message: `↪️ @${fromName} 请求移交任务 ${task.id} 未执行（目标不合适或已移交过），按当前输出继续`,
        });
        return false;
      }
      task.handedOff = true;
      const toName = this.rooms.displayNameForId(flow.roomId, target.sessionId);
      task.sessionId = target.sessionId;
      task.status = "pending";
      delete task.waitingForHelp;
      delete task.finishedAt;
      delete task.dispatchedAt;
      task.task = `${task.task}\n\n[移交说明] 原执行者 @${fromName} 已完成部分：${(req.context ?? output).trim().slice(0, 500) || "（未提供）"}；移交原因：${req.question.slice(0, 200)}`;
      this.taskSubs.add(flow.roomId, task.id, target.sessionId);
      this.notice({
        roomId: flow.roomId,
        message: `↪️ 子任务 ${task.id} 由 @${fromName} 移交给 @${toName}：${req.question.slice(0, 120)}`,
      });
      this.emitFlow?.(flow.roomId);
      if (flow.phase === "working") {
        void this.scheduleTasks(flow, room).catch((e) => logError("conductor handoff schedule", e));
      }
      return true;
    }
    // 协作总线（clarify/review）：轮次上限 + 同对/反向对防环，超限拦回让执行者自行决策
    const collabKind: CollabKind | undefined = kind === "clarify" || kind === "review" ? kind : undefined;
    if (collabKind && target) {
      const rounds = task.collabRounds ?? 0;
      const pair = `${task.sessionId}->${target.sessionId}`;
      const reverse = `${target.sessionId}->${task.sessionId}`;
      const pairs = task.collabPairs ?? [];
      const flowCollabs = [...flow.help.values()].filter((e) => e.kind === "clarify" || e.kind === "review").length;
      if (
        rounds >= COLLAB_MAX_ROUNDS_PER_TASK ||
        pairs.includes(pair) ||
        pairs.includes(reverse) ||
        flowCollabs >= COLLAB_MAX_PER_FLOW
      ) {
        const why = pairs.includes(pair) || pairs.includes(reverse)
          ? "已与该成员协作过（防环）"
          : rounds >= COLLAB_MAX_ROUNDS_PER_TASK
            ? `协作轮次已达上限（${COLLAB_MAX_ROUNDS_PER_TASK}）`
            : "本轮协作次数已达上限";
        this.notice({
          roomId: flow.roomId,
          message: `🛑 @${fromName} 任务 ${task.id} 的${collabKind === "review" ? "复核" : "澄清"}请求被拦回：${why}，请基于现有信息自行决策并继续`,
        });
        return false;
      }
      task.collabRounds = rounds + 1;
      task.collabPairs = [...pairs, pair];
    }
    task.helpRounds = (task.helpRounds ?? 0) + 1;
    const exchange: HelpExchange = {
      id: randomUUID().slice(0, 8),
      taskId: task.id,
      from: task.sessionId,
      to: toUser ? "user" : target!.sessionId,
      question: req.question,
      context: req.context ?? output.trim(),
      status: "pending",
      dispatched: false,
      ...(collabKind ? { kind: collabKind } : {}),
    };
    flow.help.set(exchange.id, exchange);
    if (exchange.to !== "user") this.taskSubs.add(flow.roomId, exchange.taskId, exchange.to);
    task.waitingForHelp = exchange.id;
    this.pendingToolCalls.delete(task.sessionId);
    if (toUser) {
      this.notice({
        roomId: flow.roomId,
        message: `🆘 @${fromName} 在任务 ${task.id} 向你求助：${req.question.slice(0, 300)}（回复「答：内容」或带 replyTo 参数即可答复；其他消息将作为补充信息并入流程）`,
      });
      this.emitFlow?.(flow.roomId);
      return true;
    }
    this.notice({
      roomId: flow.roomId,
      message:
        collabKind === "review"
          ? `🔎 @${fromName} 请 @${this.rooms.displayNameFor(target!)} 独立复核任务 ${task.id}：${req.question.slice(0, 160)}`
          : collabKind === "clarify"
            ? `🤝 @${fromName} 请 @${this.rooms.displayNameFor(target!)} 澄清（任务 ${task.id}）：${req.question.slice(0, 160)}`
            : `🆘 @${fromName} 在任务 ${task.id} 向 @${this.rooms.displayNameFor(target!)} 求助：${req.question.slice(0, 160)}`,
    });
    this.dispatchPendingHelp(flow, room);
    this.ensureHelpDispatch(flow, room);
    this.emitFlow?.(flow.roomId);
    return true;
  }

  /** 把可派发的成员求助送出去；目标忙碌或有自己在跑的任务时留待下次调度。
   * 相位门控：awaiting-retry 期间只收录不派发，恢复后由 scheduleTasks 统一送出 */
  private dispatchPendingHelp(flow: Flow, room: Room): void {
    if (flow.phase !== "working") return;
    for (const e of flow.help.values()) {
      if (e.status !== "pending" || e.dispatched) continue;
      const task = flow.tasks.get(e.taskId);
      if (!task || task.waitingForHelp !== e.id) {
        // 任务已被重新调度/结束，清理陈旧求助
        e.status = "answered";
        e.answer = "（任务已变更，求助未送出）";
        continue;
      }
      if (e.to === "user") continue;
      // 对方自己还有未完成任务时，先等它空闲
      const ownActive = [...flow.tasks.values()].some(
        (t) =>
          t.sessionId === e.to &&
          (t.status === "pending" || (t.status === "running" && !t.waitingForHelp)),
      );
      if (ownActive || this.agent.isBusy(e.to)) continue;
      e.dispatched = true;
      const fromName = this.rooms.displayNameForId(room.roomId, e.from);
      const toName = this.rooms.displayNameForId(room.roomId, e.to);
      const body =
        e.kind === "clarify" || e.kind === "review"
          ? collabRequestPrompt({
              roomName: room.name,
              fromName,
              toName,
              kind: e.kind,
              task: task.task,
              question: e.question,
              context: e.context,
            })
          : helpRequestPrompt({
              roomName: room.name,
              fromName,
              task: task.task,
              question: e.question,
              context: e.context,
            });
      const prompt = this.rooms.buildPrompt(room.roomId, body, e.to, undefined, undefined, {
        taskId: e.taskId,
      }, { missionGuidance: "none" });
      this.sendPrompt(flow.roomId, e.to, prompt).catch((err: unknown) => {
        e.dispatched = false;
        logError("conductor help dispatch", err);
        this.notice({
          roomId: flow.roomId,
          message: `向 @${toName} 转达求助失败，稍后重试`,
        });
        this.ensureHelpDispatch(flow, room);
      });
    }
  }

  /** 存在未派发的成员求助时，启动退避重试直到派发成功或流程结束 */
  private ensureHelpDispatch(flow: Flow, room: Room): void {
    if (flow.helpRetrying) return;
    const hasPending = [...flow.help.values()].some(
      (e) => e.status === "pending" && !e.dispatched && e.to !== "user",
    );
    if (!hasPending) return;
    flow.helpRetrying = true;
    this.scheduleReschedule(flow, this.promptRetryMs, () => {
      flow.helpRetrying = false;
      if (flow.phase !== "working") return;
      this.dispatchPendingHelp(flow, room);
      this.ensureHelpDispatch(flow, room);
    });
  }

  /** 求助获得答复后唤醒原 worker，把答案注入并让其继续完成任务 */
  private repromptAsker(flow: Flow, room: Room, e: HelpExchange): void {
    const task = flow.tasks.get(e.taskId);
    if (!task || task.status !== "running" || task.waitingForHelp !== e.id) return;
    delete task.waitingForHelp;
    this.pendingToolCalls.delete(task.sessionId);
    const fromLabel =
      e.to === "user"
        ? "用户"
        : `@${this.rooms.displayNameForId(room.roomId, e.to)}`;
    const taskBody =
      e.kind === "clarify" || e.kind === "review"
        ? collabResumePrompt({
            kind: e.kind,
            fromLabel,
            question: e.question,
            answer: e.answer,
            task: task.task,
            remaining: Math.max(COLLAB_MAX_ROUNDS_PER_TASK - (task.collabRounds ?? 0), 0),
          })
        : helpResumePrompt({
            taskId: task.id,
            task: task.task,
            fromLabel,
            question: e.question,
            answer: e.answer,
            remaining: null,
          });
    const prompt = this.rooms.buildPrompt(room.roomId, taskBody, task.sessionId, undefined, undefined, {
      taskId: task.id,
      dependsOn: task.dependsOn,
    }, { missionGuidance: "none" });
    this.sendPrompt(flow.roomId, task.sessionId, prompt)
      .then(() => {
        task.retries = 0;
        delete task.lastRetryAt;
      })
      .catch((err: unknown) => {
        const msg = String(err);
        if (this.noteDispatchFailure(flow, task, msg)) return;
        // 恢复等待标记后重试唤醒
        task.waitingForHelp = e.id;
        this.scheduleReschedule(flow, this.promptRetryMs, () => {
          this.repromptAsker(flow, room, e);
        });
      });
    this.emitFlow?.(flow.roomId);
  }

  /** 把跨成员的 verify 声明记录到被验证任务上，并落一条 test 事件关联 taskId */
  private recordVerifications(
    flow: Flow,
    room: Room,
    verifierId: string,
    verifierTask: FlowTask,
    verifs: { taskId: string; verdict: string; evidence: VerificationEvidence }[],
  ): void {
    const verifierName = this.rooms.displayNameForId(room.roomId, verifierId);
    const verifierRuns = verifierTask.backendRuns ?? [];
    for (const v of verifs) {
      const target = flow.tasks.get(v.taskId);
      // 只记录跨成员的独立验证，自我验证走正常 artifact
      if (!target || target.sessionId === verifierId || target.status !== "done") continue;
      let backendToolCallId: string | undefined;
      const evidenceCommand = v.evidence.command?.trim();
      if (evidenceCommand && v.evidence.exitCode !== undefined) {
        const commandHash = sha256Hex(evidenceCommand);
        const matched = verifierRuns.find(
          (r) =>
            r.status === "completed" &&
            r.commandHash === commandHash &&
            r.exitCode === v.evidence.exitCode &&
            (v.evidence.stdout === undefined || r.stdoutHash === sha256Hex(v.evidence.stdout)) &&
            (v.evidence.stderr === undefined || r.stderrHash === sha256Hex(v.evidence.stderr)),
        );
        if (matched) backendToolCallId = matched.toolCallId;
      }
      (target.verifications ??= []).push({
        by: verifierId,
        verdict: v.verdict,
        evidence: v.evidence,
        at: Date.now(),
        ...(backendToolCallId ? { backendToolCallId } : {}),
      });
      const summary = summarizeEvidence(v.evidence).slice(0, 160);
      this.rooms.addEvent(flow.roomId, {
        author: this.rooms.displayNameForId(flow.roomId, verifierId),
        action: "test",
        summary: `验证任务 ${v.taskId}：${v.verdict}${summary ? ` — ${summary}` : ""}`,
        taskId: v.taskId,
      });
      this.notice({
        roomId: flow.roomId,
        message: `🧪 @${verifierName} 对任务 ${v.taskId} 的独立验证：${v.verdict}`,
      });
    }
  }

  private resolveMember(
    room: Room,
    rawTo: string,
  ): { sessionId: string; name: string } | undefined {
    return resolveMemberByString(room, rawTo);
  }

  private async dispatch(flow: Flow, room: Room, conductorOutput: string): Promise<void> {
    const plan = parsePlan(conductorOutput, room);
    if (plan === null) {
      if (flow.planFormatRetries < PLAN_FORMAT_RETRY_LIMIT) {
        flow.planFormatRetries = PLAN_FORMAT_RETRY_LIMIT;
        this.notice({
          roomId: flow.roomId,
          message: "规划格式无法解析，正在自动纠正（1/1）；尚未派工",
        });
        this.sendPlanningPrompt(flow, room);
        return;
      }
      if (flow.replanning || flow.contractLocked || flow.missionId || flow.requireTasks) {
        this.handbackFlowToUser(flow, "规划格式纠正后仍无效，已保留目标和现有成果，请修正后继续", "planning");
        return;
      }
      this.removeFlow(flow.roomId);
      this.emitFlow?.(flow.roomId);
      this.notice({
        roomId: flow.roomId,
        message: "指挥家输出无法解析为任务计划，重试一次仍失败；本轮未派工，请重试",
      });
      return;
    }
    const tasks = plan.tasks;
    if (plan.questions.length > 0 && !flow.clarificationAsked) {
      flow.planFormatRetries = 0;
      flow.clarificationAsked = true;
      flow.phase = "awaiting-input";
      flow.clarification = { id: randomUUID().slice(0, 8), questions: plan.questions };
      this.emitFlow?.(flow.roomId);
      this.notice({
        roomId: flow.roomId,
        message: `指挥家需要先向你确认 ${plan.questions.length} 个问题再派工：\n${plan.questions
          .map((q, i) => `${i + 1}. ${q}`)
          .join("\n")}\n（回复「答：内容」或定向答复即可；其他消息将作为补充并入）`,
      });
      return;
    }
    if (plan.questions.length > 0) {
      this.removeFlow(flow.roomId);
      this.emitFlow?.(flow.roomId);
      this.notice({
        roomId: flow.roomId,
        message: "仍缺必要信息，未派工/未交付，请补充要求后重新发起",
      });
      return;
    }
    if (!flow.replanning && !flow.contractLocked && typeof plan.goal === "string" && plan.goal.trim()) {
      flow.goal = plan.goal.trim();
      flow.title = flow.goal.slice(0, 80);
    }
    if (!flow.replanning && !flow.contractLocked && plan.acceptanceCriteria.length > 0) {
      flow.acceptanceCriteria = plan.acceptanceCriteria;
    }
    if (tasks.length === 0) {
      if (flow.replanning || flow.missionId || flow.requireTasks || flow.contractLocked) {
        this.handbackFlowToUser(flow, "目标仍需执行计划，不能用空任务跳过未完成工作", "planning");
        return;
      }
      flow.phase = "done";
      this.clearFlowRetryTimers(flow);
      flow.finishedAt = Date.now();
      this.emitFlow?.(flow.roomId);
      const answer = conductorOutput.replace(/```(?:json)?\s*[\s\S]*?```/gi, "").trim();
      this.notice({
        roomId: flow.roomId,
        message: answer || "指挥家判断本次任务无需派工",
      });
      return;
    }
    await this.dispatchFromTasks(flow, room, tasks);
  }

  private async dispatchFromTasks(
    flow: Flow,
    room: Room,
    tasks: ParsedTask[],
    originalText?: string,
  ): Promise<void> {
    if (tasks.length === 0) {
      this.removeFlow(flow.roomId);
      return;
    }
    const idMap = new Map<string, string>();
    const additions: FlowTask[] = [];
    for (let i = 0; i < tasks.length; i++) idMap.set(String(i), tasks[i]!.id?.trim() || `t${i + 1}`);
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i]!;
      const member = this.resolveMember(room, t.to);
      if (!member || !t.task.trim()) {
        this.handbackFlowToUser(flow, `任务计划无效：${!member ? `未知成员 ${t.to}` : "任务内容为空"}，请修正规划后继续`);
        return;
      }
      const taskId = t.id?.trim() || `t${i + 1}`;
      const dependsOn = ConductorOrchestrator.normalizeDependsOn(t.dependsOn, tasks, i, idMap, room);
      additions.push({
        id: taskId,
        sessionId: member.sessionId,
        task: t.task.trim(),
        dependsOn,
        ...(t.files?.length ? { files: [...t.files] } : {}),
        status: "pending",
        iteration: flow.iteration,
      });
    }
    const retained = flow.replanning ? [...flow.tasks.values()].filter((t) => t.status === "done") : [];
    const issue = taskGraphIssue([...retained, ...additions]);
    if (issue) {
      this.handbackFlowToUser(flow, `任务依赖无效：${issue}，请修正规划后继续`);
      return;
    }
    flow.phase = "working";
    flow.rounds += 1;
    if (flow.replanning) {
      this.taskSubs.removeTasks(flow.roomId, [...flow.tasks.keys()].filter((id) => !retained.some((t) => t.id === id)));
      flow.tasks = new Map(retained.map((t) => [t.id, t]));
      for (const id of flow.results.keys()) if (!flow.tasks.has(id)) flow.results.delete(id);
      delete flow.replanning;
      delete flow.autoReplanNote;
    }
    delete flow.failureMessage;
    delete flow.blockedStage;
    for (const t of additions) {
      flow.tasks.set(t.id, t);
      this.taskSubs.add(flow.roomId, t.id, t.sessionId);
    }

    if (originalText) {
      this.notice({
        roomId: flow.roomId,
        message: `指挥家根据推荐直接派工：${originalText.slice(0, 80)}`,
      });
    }

    await this.scheduleTasks(flow, room);
  }

  static normalizeDependsOn(
    raw: string[] | undefined,
    tasks: { id?: string; to: string }[],
    currentIndex: number,
    idMap: Map<string, string>,
    room: Room,
  ): string[] {
    if (!raw || raw.length === 0) return [];
    const result = new Set<string>();
    for (const d of raw) {
      const dep = d.trim();
      if (!dep) continue;
      // 1. 直接是某个 task 的 id
      const byId = tasks.find((t, idx) => (t.id?.trim() || `t${idx + 1}`) === dep);
      if (byId) {
        result.add(dep);
        continue;
      }
      // 2. 通过索引引用，如 "t1" 或 "1"（历史索引）
      const prevIdx = Number(dep);
      if (!Number.isNaN(prevIdx) && prevIdx > 0 && prevIdx <= tasks.length) {
        const mapped = idMap.get(String(prevIdx - 1)) ?? tasks[prevIdx - 1]!.id?.trim() ?? `t${prevIdx}`;
        result.add(mapped);
        continue;
      }
      // 3. 按成员名/id 引用
      const member = resolveMemberByString(room, dep.replace(/^@/, ""));
      if (member) {
        // 找到分配给该成员的前一个任务
        const prev = tasks.findIndex((t, idx) => {
          const m = resolveMemberByString(room, t.to);
          return m?.sessionId === member.sessionId && idx < currentIndex;
        });
        if (prev >= 0) {
          result.add(idMap.get(String(prev)) ?? `t${prev + 1}`);
          continue;
        }
      }
      result.add(dep);
    }
    return [...result];
  }

  private taskScope(t: FlowTask): { cwd: string | undefined; files: Set<string> } {
    const raw = this.agent.cwd?.(t.sessionId);
    let cwd: string | undefined;
    if (raw) {
      const r = path.resolve(raw);
      cwd = process.platform === "win32" ? r.toLowerCase() : r;
    }
    return { cwd, files: new Set(taskFileKeys(t.files).map((f) => (cwd ? path.resolve(cwd, f) : f))) };
  }

  private scopesConflict(
    a: { cwd: string | undefined; files: Set<string> },
    b: { cwd: string | undefined; files: Set<string> },
  ): boolean {
    for (const f of a.files) if (b.files.has(f)) return true;
    if (a.cwd === undefined || b.cwd === undefined) return true;
    if (a.cwd !== b.cwd) return false;
    if (a.files.size === 0 || b.files.size === 0) return true;
    return false;
  }

  private runnableTasks(flow: Flow): FlowTask[] {
    const doneIds = new Set<string>();
    for (const [id, t] of flow.tasks) {
      if (t.status === "done") doneIds.add(id);
    }
    const runningSessions = new Set<string>();
    const scopes: { cwd: string | undefined; files: Set<string> }[] = [];
    for (const t of flow.tasks.values()) {
      if (t.status === "running") {
        runningSessions.add(t.sessionId);
        scopes.push(this.taskScope(t));
      }
    }
    const out: FlowTask[] = [];
    for (const t of flow.tasks.values()) {
      if (t.status !== "pending") continue;
      const depsDone = t.dependsOn.every((d) => doneIds.has(d));
      if (!depsDone) continue;
      if (runningSessions.has(t.sessionId)) continue;
      const scope = this.taskScope(t);
      if (scopes.some((s) => this.scopesConflict(scope, s))) continue;
      out.push(t);
      runningSessions.add(t.sessionId);
      scopes.push(scope);
    }
    return out;
  }

  /**
   * 失败任务自动改派（规则，不调 LLM）：每个任务最多改派一次，改派给房间内空闲、在线、
   * 非主持人的其他成员；依赖失败/重启状态未知/用户主动中断（manualRetry）不改派。
   * 无可用成员时不改派，保持原有"交还用户"路径。
   */
  private reassignFailedTasks(flow: Flow, room: Room): boolean {
    let changed = false;
    for (const t of flow.tasks.values()) {
      if (t.status !== "failed") continue;
      const kind = (t.failureKind ??= classifyTaskFailure(t));
      if (t.reassigned || t.manualRetry) continue;
      const reason = (t.failureMessage ?? "执行失败").slice(0, 120);
      if (reason === "前置依赖任务失败" || reason.includes("重启时执行状态未知")) continue;
      // 需求不明确：换执行者也大概率同样失败，交给 AI 内部澄清/自动重规划（tryInternalRecovery）
      if (kind === "ambiguous") continue;
      const candidate = room.members.find(
        (m) =>
          m.sessionId !== t.sessionId &&
          m.sessionId !== room.conductorId &&
          !this.agent.isBusy(m.sessionId) &&
          (!this.agent.has || this.agent.has(m.sessionId)) &&
          ![...flow.tasks.values()].some(
            (o) =>
              o !== t &&
              o.sessionId === m.sessionId &&
              (o.status === "running" || o.status === "pending"),
          ),
      );
      if (!candidate) continue;
      const from = t.sessionId;
      const fromName = this.rooms.displayNameForId(flow.roomId, from);
      const toName = this.rooms.displayNameForId(flow.roomId, candidate.sessionId);
      t.reassigned = true;
      t.reassignedFrom = from;
      t.reassignReason = reason;
      t.failureKind = kind;
      t.sessionId = candidate.sessionId;
      t.status = "pending";
      delete t.failureMessage;
      delete t.finishedAt;
      delete t.dispatchedAt;
      delete t.turnErrors;
      delete t.manualRetry;
      delete t.waitingForHelp;
      this.taskSubs.add(flow.roomId, t.id, candidate.sessionId);
      changed = true;
      this.notice({
        roomId: flow.roomId,
        message: `♻️ 子任务 ${t.id} 原执行者 @${fromName} 失败（${reason}），已自动改派给 @${toName} 重试一次`,
      });
    }
    if (changed) this.emitFlow?.(flow.roomId);
    return changed;
  }

  /**
   * 失败自动处理：全失败后先由 AI 内部澄清/自动重规划一次（不先问用户）。
   * 单成员房 / 主持人不可用 / 用户主动中断 / 已自动重规划过 → 返回 false，保持原交给用户路径。
   */
  private tryInternalRecovery(flow: Flow, room: Room): boolean {
    if ((flow.autoReplans ?? 0) >= 1) return false;
    if (!room.conductorId) return false;
    if (room.members.filter((m) => m.sessionId !== room.conductorId).length < 2) return false;
    if (this.agent.isBusy(room.conductorId)) return false;
    if (this.agent.has && !this.agent.has(room.conductorId)) return false;
    const failed = [...flow.tasks.values()].filter((t) => t.status === "failed");
    if (failed.length === 0) return false;
    const active = failed.filter((t) => !t.manualRetry);
    if (active.length === 0) return false;
    const kinds = [...new Set(active.map((t) => (t.failureKind ??= classifyTaskFailure(t))))];
    flow.autoReplans = (flow.autoReplans ?? 0) + 1;
    this.clearFlowRetryTimers(flow);
    this.stagePrompts.delete(flow);
    flow.replanning = true;
    flow.phase = "planning";
    flow.planFormatRetries = 0;
    flow.failureMessage = active
      .map((t) => `${t.id}: ${(t.failureMessage ?? "执行失败").slice(0, 120)}`)
      .join("；");
    flow.autoReplanNote = internalReplanGuidance(kinds);
    delete flow.blockedStage;
    this.emitFlow?.(flow.roomId);
    this.notice({
      roomId: flow.roomId,
      message: `🔄 子任务失败（${kinds.join("/")}），已自动重规划一次：先由成员内部澄清/重新分工，暂不打扰你`,
    });
    this.sendPlanningPrompt(flow, room);
    return true;
  }

  private async scheduleTasks(flow: Flow, room: Room): Promise<void> {
    if (this.flows.get(flow.roomId) !== flow || flow.phase !== "working") return;
    const issue = taskGraphIssue([...flow.tasks.values()]);
    if (issue) {
      this.handbackFlowToUser(flow, `任务依赖无效：${issue}，请修正规划后继续`, "planning");
      return;
    }

    // 先把可派发的求助送出去（目标空闲且无自己在跑的任务）
    this.dispatchPendingHelp(flow, room);
    this.ensureHelpDispatch(flow, room);
    // awaiting-retry 期间收录的已答求助：恢复调度时统一唤醒原任务
    if (flow.phase === "working") {
      for (const e of flow.help.values()) {
        if (e.status === "answered") this.repromptAsker(flow, room, e);
      }
    }

    // 成员会话已删除的任务直接标记失败，避免无限重试
    if (this.agent.has) {
      let marked = false;
      for (const t of flow.tasks.values()) {
        if ((t.status === "pending" || t.status === "running") && !this.agent.has(t.sessionId)) {
          t.status = "failed";
          t.failureMessage = "成员会话已失效";
          t.finishedAt = Date.now();
          marked = true;
        }
      }
      if (marked) this.emitFlow?.(flow.roomId);
    }

    // 失败任务自动改派一次：同能力空闲成员接手（无可用成员则维持原依赖传播/交还用户路径）
    this.reassignFailedTasks(flow, room);

    // 依赖失败传播：任何 failed task 的下游 pending task 标记为 failed
    const failedIds = new Set<string>();
    for (const [id, t] of flow.tasks) {
      if (t.status === "failed") failedIds.add(id);
    }
    if (failedIds.size > 0) {
      let propagated = false;
      let changed = true;
      while (changed) {
        changed = false;
        for (const [id, t] of flow.tasks) {
          if (t.status !== "pending") continue;
          if (t.dependsOn.some((d) => failedIds.has(d))) {
            t.status = "failed";
            t.failureMessage = "前置依赖任务失败";
            t.finishedAt = Date.now();
            failedIds.add(id);
            changed = true;
            propagated = true;
          }
        }
      }
      if (propagated) this.emitFlow?.(flow.roomId);
    }

    const tasks = this.runnableTasks(flow);
    if (tasks.length === 0) {
      const values = [...flow.tasks.values()];
      const hasActive = values.some((t) => t.status === "running");
      if (hasActive) return;
      if (values.some((t) => t.status === "pending")) {
        this.handbackFlowToUser(flow, "仍有待办任务但没有可执行节点，请检查依赖后继续", "planning");
        return;
      }
      const doneCount = values.filter((t) => t.status === "done").length;
      const failedCount = values.filter((t) => t.status === "failed").length;
      if (doneCount > 0) {
        if (failedCount === 0) {
          if (this.maybeInjectPeerReview(flow, room)) {
            await this.scheduleTasks(flow, room);
            return;
          }
          await this.review(flow, room);
        } else {
          await this.summarize(flow, room);
        }
      } else {
        const failedTasks = values.filter((t) => t.status === "failed");
        for (const t of failedTasks) t.failureKind ??= classifyTaskFailure(t);
        // 失败自动处理（把"找用户"留作最后一档）：成员≥2 且主持人可用时先 AI 内部澄清/重规划一次
        if (this.tryInternalRecovery(flow, room)) return;
        const names = failedTasks.map((t) => this.rooms.displayNameForId(room.roomId, t.sessionId));
        this.notice({
          roomId: flow.roomId,
          message: `所有子任务均失败（${names.join("、")}），无法汇总`,
        });
        this.handbackFlowToUser(flow, "所有子任务均失败，请检查后重试", "working");
      }
      return;
    }

    const assignments: string[] = [];
    const dispatchedTasks: { id: string; to: string; task: string }[] = [];
    let skippedBusy = false;
    for (const t of tasks) {
      if (flow.phase !== "working") return;
      if (this.agent.isBusy(t.sessionId)) {
        skippedBusy = true;
        continue;
      }
      t.status = "running";
      t.dispatchedAt = Date.now();
      delete t.finishedAt;
      delete t.backendRuns;
      delete t.automaticCheck;
      this.pendingToolCalls.delete(t.sessionId);
      const name = this.rooms.displayNameForId(room.roomId, t.sessionId);
      assignments.push(`@${name}：${t.task}`);
      dispatchedTasks.push({ id: t.id, to: name, task: t.task });
      const taskRefs = this.rooms.parseArtifactRefs(room.roomId, t.task);
      const refs =
        taskRefs.length > 0
          ? [...new Set([...(flow.artifactContext?.refs ?? []), ...taskRefs])]
          : flow.artifactContext?.refs;
      const artifactContext = refs && refs.length > 0
        ? { taskId: t.id, dependsOn: t.dependsOn, ...(flow.artifactContext ?? {}), refs }
        : { taskId: t.id, dependsOn: t.dependsOn, ...(flow.artifactContext ?? {}) };
      const upstreamLines: string[] = [];
      for (const depId of t.dependsOn) {
        const depResult = flow.results.get(depId);
        if (!depResult) continue;
        const depTask = flow.tasks.get(depId);
        const depName = depTask
          ? this.rooms.displayNameForId(room.roomId, depTask.sessionId)
          : depId;
        upstreamLines.push(`- [${depId}] @${depName}：${depResult.text}`);
        for (const a of depResult.artifacts) {
          const parts = [`[${a.type}]`];
          if (a.path) parts.push(a.path);
          parts.push(a.summary);
          upstreamLines.push(`  artifacts: ${parts.join(" ")}`);
        }
        upstreamLines.push(...resultEvidenceLines(depResult));
      }
      const taskBody = workerTaskPrompt({
        taskId: t.id,
        task: t.task,
        goal: flow.goal,
        criteria: flow.acceptanceCriteria,
        contract: flow.missionId ? flow.planningText : undefined,
        upstreamLines,
        qaLines: this.clarificationQaLines(flow),
        supplements: flow.supplements.map((s) => s.text),
      });
      // 自动改派提示：告知新执行者前任失败原因，避免重复已生效动作
      const reassignNote =
        t.reassigned && t.reassignedFrom
          ? `[改派提示] 本任务此前由 @${this.rooms.displayNameForId(flow.roomId, t.reassignedFrom)} 执行失败（${t.reassignReason ?? "原因未知"}），已自动改派给你；开始前请先检查工作区现状，确认哪些已生效，不要重复已完成的外发动作。\n\n`
          : "";
      // 重启自动重派的任务：注入恢复提示让 worker 自查已生效外发（dsh recovery note）。
      // 发送成功才消费——派发失败退 pending 后补派仍需携带提示（幂等：flag 未删则下次照旧注入）
      const body = `${reassignNote}${t.recoveryNote ? `${RECOVERY_NOTE}\n\n` : ""}${taskBody}`;
      const prompt = this.rooms.buildPrompt(
        room.roomId,
        body,
        t.sessionId,
        undefined,
        undefined,
        artifactContext,
        { missionGuidance: "none" },
      );
      this.sendPrompt(flow.roomId, t.sessionId, prompt)
        .then(() => {
          t.retries = 0;
          delete t.lastRetryAt;
          delete t.recoveryNote;
        })
        .catch((err: unknown) => {
          if (err instanceof RoomBudgetExceededError) {
            t.status = "pending";
            delete t.dispatchedAt;
            this.pauseForBudget(flow.roomId, err.reason, t.sessionId);
            return;
          }
          const msg = String(err);
          // 恢复派发 vs agent 重连竞态：连接性失败（agent 未连接）不是任务缺陷，
          // 不烧 3 次重试预算——task 留 pending，唤醒源=agent ensureStarted→resumeFlows
          // 重驱动 scheduleTasks；另留 BUSY_RETRY_MS 慢速兜底轮询防唤醒遗漏
          if (msg.includes("agent 未连接")) {
            t.status = "pending";
            delete t.dispatchedAt;
            logWarn("conductor dispatch", `task ${t.id} deferred: agent offline, waits reconnect`);
            this.scheduleReschedule(flow, BUSY_RETRY_MS, () => {
              this.scheduleTasks(flow, room).catch((e) => {
                logError("conductor offline retry reschedule", e);
              });
            });
            return;
          }
          if (this.noteDispatchFailure(flow, t, msg)) return;
          t.status = "pending";
          this.notice({
            roomId: flow.roomId,
            message: `子任务派发失败（重试 ${t.retries}/3）：${msg}`,
          });
          this.scheduleReschedule(flow, this.promptRetryMs, () => {
            this.scheduleTasks(flow, room).catch((e) => {
              logError("conductor schedule after fail", e);
            });
          });
        });
    }

    if (assignments.length > 0) {
      this.notice({
        roomId: flow.roomId,
        message: `指挥家派工：已派发 ${assignments.length} 个子任务`,
        meta: {
          type: "dispatch",
          sessionId: room.conductorId ?? "",
          tasks: dispatchedTasks,
        },
      });
    }

    // Bug 4: 有 runnable task 因 isBusy 被跳过时，定时轮询重试
    if (skippedBusy) {
      this.scheduleReschedule(flow, BUSY_RETRY_MS, () => {
        this.scheduleTasks(flow, room).catch((e) =>
          logError("conductor busy retry reschedule", e),
        );
      });
    }

    this.emitFlow?.(flow.roomId);
  }

  private appendTasks(flow: Flow, room: Room, tasks: ParsedTask[]): number {
    const assigned = new Set<string>();
    const renamed = new Map<string, string>();
    const additions: FlowTask[] = [];
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i]!;
      const member = this.resolveMember(room, t.to);
      if (!member || !t.task.trim() || (t.id && renamed.has(t.id.trim()))) {
        this.handbackFlowToUser(flow, "追加任务计划无效，请修正规划后继续");
        return 0;
      }
      let taskId = t.id?.trim() || `r${flow.iteration + 1}t${i + 1}`;
      if (flow.tasks.has(taskId)) taskId = `r${flow.iteration + 1}t${i + 1}`;
      while (flow.tasks.has(taskId) || assigned.has(taskId)) taskId = `${taskId}x`;
      if (t.id) renamed.set(t.id.trim(), taskId);
      additions.push({
        id: taskId,
        sessionId: member.sessionId,
        task: t.task.trim(),
        dependsOn: (t.dependsOn ?? []).map((d) => d.trim()).filter(Boolean),
        ...(t.files?.length ? { files: [...t.files] } : {}),
        status: "pending",
        iteration: flow.iteration + 1,
      });
      assigned.add(taskId);
    }
    for (const t of additions)
      t.dependsOn = [...new Set(t.dependsOn.map((d) => flow.tasks.has(d) ? d : renamed.get(d) ?? d))];
    const issue = taskGraphIssue([...flow.tasks.values(), ...additions]);
    if (issue) {
      this.handbackFlowToUser(flow, `追加任务依赖无效：${issue}，请修正规划后继续`);
      return 0;
    }
    for (const t of additions) {
      flow.tasks.set(t.id, t);
      this.taskSubs.add(flow.roomId, t.id, t.sessionId);
    }
    return additions.length;
  }

  private maybeInjectPeerReview(flow: Flow, room: Room): boolean {
    if (flow.challengeScheduled) return false;
    const all = [...flow.tasks.values()];
    const unverified = all.filter(
      (t) =>
        t.status === "done" &&
        t.id !== flow.challengeTaskId &&
        (t.verifications?.length ?? 0) === 0,
    );
    if (unverified.length === 0) return false;
    const executors = new Set(all.map((t) => t.sessionId));
    const reviewer = room.members.find(
      (m) => m.sessionId !== room.conductorId && !executors.has(m.sessionId),
    );
    if (!reviewer) return false;
    const doneIds = unverified.map((t) => t.id);
    let taskId = "peer-review";
    while (flow.tasks.has(taskId)) taskId += "x";
    flow.tasks.set(taskId, {
      id: taskId,
      sessionId: reviewer.sessionId,
      task: peerReviewTaskDescription(doneIds),
      dependsOn: doneIds,
      status: "pending",
      iteration: flow.iteration,
      peerReview: true,
    });
    flow.challengeScheduled = true;
    flow.challengeTaskId = taskId;
    this.emitFlow?.(flow.roomId);
    this.notice({
      roomId: flow.roomId,
      message: `新增独立复核任务 ${taskId}：@${this.rooms.displayNameFor(reviewer)} 对已完成交付做质疑性验证`,
    });
    return true;
  }

  /** 复核结论回注：独立复核任务给出非通过结论时，向原执行者追加一次修正任务（每 flow 一次） */
  private maybeSchedulePeerFixes(flow: Flow, room: Room, task: FlowTask): void {
    if (!task.peerReview || task.id !== flow.challengeTaskId || flow.peerFixScheduled) return;
    const findings = new Map<string, string[]>();
    for (const target of flow.tasks.values()) {
      if (target.id === task.id) continue;
      for (const v of target.verifications ?? []) {
        if (v.by !== task.sessionId) continue;
        const verdict = v.verdict.trim();
        if (verdict.toLowerCase() === "pass" || verdict === "通过") continue;
        const list = findings.get(target.id) ?? [];
        list.push(`复核结论 ${verdict}：${summarizeEvidence(v.evidence).slice(0, 200)}`);
        findings.set(target.id, list);
      }
    }
    if (findings.size === 0) return;
    let added = 0;
    for (const [targetId, items] of findings) {
      const target = flow.tasks.get(targetId);
      if (!target || target.sessionId === task.sessionId) continue;
      let fixId = `fix-${targetId}`;
      while (flow.tasks.has(fixId)) fixId += "x";
      flow.tasks.set(fixId, {
        id: fixId,
        sessionId: target.sessionId,
        task: peerFixTaskDescription({ reviewTaskId: task.id, findings: items }),
        dependsOn: [task.id],
        status: "pending",
        iteration: flow.iteration,
        ...(target.files?.length ? { files: [...target.files] } : {}),
      });
      this.taskSubs.add(flow.roomId, fixId, target.sessionId);
      added++;
    }
    if (added === 0) return;
    flow.peerFixScheduled = true;
    this.emitFlow?.(flow.roomId);
    this.notice({
      roomId: flow.roomId,
      message: `🔧 独立复核未通过（${findings.size} 项），已将复核结论回注给原执行者修正`,
    });
  }

  /** 收集已完成任务结果 + 指挥家输出中的遗留项：可自行消化（带来源） vs 需用户拍板 */
  private collectLeftovers(
    flow: Flow,
    room: Room,
    extraText?: string,
  ): { actionable: { sessionId: string; taskId: string; item: string }[]; userDecision: string[] } {
    const sources: { sessionId: string; taskId: string; text: string }[] = [];
    for (const t of flow.tasks.values()) {
      if (t.status !== "done") continue;
      const r = flow.results.get(t.id);
      const text = [r?.text ?? "", ...(r?.artifacts ?? []).map((a) => a.summary ?? "")]
        .filter((x) => x.trim().length > 0)
        .join("\n");
      if (text) sources.push({ sessionId: t.sessionId, taskId: t.id, text });
    }
    if (extraText && extraText.trim()) sources.push({ sessionId: room.conductorId ?? "", taskId: "", text: extraText });
    const actionable: { sessionId: string; taskId: string; item: string }[] = [];
    const userDecision: string[] = [];
    const seen = new Set<string>();
    for (const s of sources) {
      for (const item of extractLeftoverItems(s.text)) {
        const key = item.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (isUserDecisionLeftover(item)) userDecision.push(item);
        else actionable.push({ sessionId: s.sessionId, taskId: s.taskId, item });
      }
    }
    return { actionable, userDecision };
  }

  /**
   * 群聊内自动收敛遗留项：验收通过后若任务/复核输出里还有可自行解决的遗留/待跟进/观察点，
   * 在 Hub 侧自动于同一房间派生 follow-up 任务让 AI 直接消化（每 flow 一次，受既有轮次/迭代预算约束），
   * 只有真正需要用户拍板的事项才丢给用户；成员不足/预算用尽时优雅降级为原行为。
   */
  private maybeConsumeLeftovers(flow: Flow, room: Room, extraText: string, approved = false): boolean {
    if ((flow.leftoverRounds ?? 0) >= 1) return false;
    const allDone = [...flow.tasks.values()].every((t) => t.status === "done");
    const { actionable, userDecision } = this.collectLeftovers(flow, room, extraText);
    const LEFTOVER_LIST_CAP = 12;
    const remember = (items: string[]) => {
      if (items.length === 0) return;
      const merged = [...new Set([...(flow.pendingUserLeftovers ?? []), ...items])];
      const capped = merged.slice(0, LEFTOVER_LIST_CAP);
      const dropped = merged.length - capped.length;
      flow.pendingUserLeftovers =
        dropped > 0
          ? [...capped.slice(0, LEFTOVER_LIST_CAP - 1), `另有 ${dropped} 项遗留项未列出（超出呈现上限）`]
          : capped;
    };
    remember(userDecision);
    if (actionable.length === 0) return false;
    if (!allDone) {
      remember(actionable.map((a) => a.item));
      return false;
    }
    const workers = room.members.filter(
      (m) => m.sessionId !== room.conductorId && (!this.agent.has || this.agent.has(m.sessionId)),
    );
    if (workers.length === 0) {
      remember(actionable.map((a) => a.item));
      return false;
    }
    const roundsExhausted =
      (flow.maxRounds !== null && flow.rounds >= flow.maxRounds) ||
      (flow.maxIterations !== null && flow.iteration >= flow.maxIterations);
    if (roundsExhausted) {
      remember(actionable.map((a) => a.item));
      return false;
    }
    // 按归属执行者分组（最多 2 组、每组 ≤3 项）；来源成员不可用时改派给首个可用成员
    const assigneeOf = (c: { sessionId: string; taskId: string }): string => {
      const owner = (c.taskId ? flow.tasks.get(c.taskId)?.sessionId : undefined) ?? c.sessionId;
      if (owner !== room.conductorId && workers.some((m) => m.sessionId === owner)) return owner;
      return workers[0]!.sessionId;
    };
    const groups = new Map<string, { taskIds: Set<string>; items: string[] }>();
    const overflow: string[] = [];
    const overflowItem = (item: string) => `${item}（超出自动收敛上限，未自动派发）`;
    for (const c of actionable) {
      const sid = assigneeOf(c);
      let g = groups.get(sid);
      if (!g) {
        if (groups.size >= 2) {
          overflow.push(overflowItem(c.item));
          continue;
        }
        g = { taskIds: new Set<string>(), items: [] };
        groups.set(sid, g);
      }
      if (g.items.length >= 3) {
        overflow.push(overflowItem(c.item));
        continue;
      }
      g.items.push(c.item);
      if (c.taskId && flow.tasks.has(c.taskId)) g.taskIds.add(c.taskId);
    }
    // 超出分组/条数上限被跳过的遗留项不得静默丢弃：带原因进入待用户处理清单，汇总与通知可见
    remember(overflow);
    const digested: string[] = [];
    for (const [sid, g] of groups) {
      if (g.items.length === 0) continue;
      let seq = 1;
      while (flow.tasks.has(`leftover-${seq}`)) seq++;
      const taskId = `leftover-${seq}`;
      flow.tasks.set(taskId, {
        id: taskId,
        sessionId: sid,
        task: leftoverFollowUpDescription(g.items),
        dependsOn: [...g.taskIds],
        status: "pending",
        iteration: flow.iteration,
      });
      this.taskSubs.add(flow.roomId, taskId, sid);
      digested.push(...g.items);
    }
    if (digested.length === 0) return false;
    flow.leftoverRounds = (flow.leftoverRounds ?? 0) + 1;
    flow.autoDigestedLeftovers = digested.slice(0, 6);
    flow.rounds += 1;
    flow.iteration += 1;
    flow.reviewReason ??= approved ? "验收通过后自动消化可解决遗留项" : "自动消化可解决遗留项";
    flow.phase = "working";
    this.emitFlow?.(flow.roomId);
    // 仅验收决策明确通过（complete）时才说「验收已通过」；其他收尾路径（验收未确认/达迭代上限等）用中性措辞
    const lead = approved
      ? `验收已通过，检测到 ${digested.length} 项可自行解决的遗留项`
      : `检测到 ${digested.length} 项可自行解决的遗留项`;
    this.notice({
      roomId: flow.roomId,
      message: `🧹 ${lead}，已自动在同一房间派生收敛任务（无需你确认）：${digested
        .slice(0, 3)
        .map((i) => `· ${i.slice(0, 80)}`)
        .join(" ")}`,
    });
    return true;
  }

  private unverifiedDoneIds(flow: Flow): string[] {
    return [...flow.tasks.values()]
      .filter(
        (t) =>
          t.status === "done" &&
          t.id !== flow.challengeTaskId &&
          (t.verifications?.length ?? 0) === 0,
      )
      .map((t) => t.id);
  }

  /** 主持人会话已被删除时终止 flow，避免无限重试 */
  private conductorGone(flow: Flow, room: Room): boolean {
    if (room.conductorId && (!this.agent.has || this.agent.has(room.conductorId))) return false;
    this.handbackFlowToUser(flow, "主持人会话已失效，未完成验收；请恢复主持人后继续",
      flow.phase === "working" ? "reviewing" : flow.phase);
    return true;
  }

  private async review(flow: Flow, room: Room): Promise<void> {
    if (this.flows.get(flow.roomId) !== flow) return;
    if (flow.phase !== "working" && flow.phase !== "reviewing") return;
    if (this.conductorGone(flow, room)) return;
    if (this.stagePrompts.get(flow)?.key === this.stagePromptKey(flow, "reviewing")) return;
    if (flow.phase === "reviewing" && this.agent.isBusy(room.conductorId!)) return;
    if ([...flow.tasks.values()].some((t) => t.status === "pending" || t.status === "running")) {
      this.handbackFlowToUser(flow, "仍有未完成任务，未进入验收", "working");
      return;
    }
    flow.phase = "reviewing";
    this.emitFlow?.(flow.roomId);
    this.notice({
      roomId: flow.roomId,
      message: flow.maxIterations === null ? `第 ${flow.iteration} 轮任务完成，指挥家验收中…` : `第 ${flow.iteration}/${flow.maxIterations} 轮任务完成，指挥家验收中…`,
    });
    const lines = this.resultLines(flow, room);
    const hasChecks = [...flow.tasks.values()].some((t) => t.automaticCheck);
    const unverifiedDone = this.unverifiedDoneIds(flow);
    const prompt = conductorReviewPrompt({
      roomName: room.name,
      goal: flow.goal,
      criteria: flow.acceptanceCriteria,
      iteration: flow.iteration,
      maxIterations: flow.maxIterations,
      resultLines: lines,
      qaLines: this.clarificationQaLines(flow),
      supplements: flow.supplements.map((s) => s.text),
      hasChecks,
      unverifiedDone,
      memberList: conductorMemberList(room.members, room.conductorId),
      openTopics: this.openTopicsFor(room),
    });
    try {
      await this.sendStagePrompt(flow, room, "reviewing", prompt);
    } catch (err) {
      logError("conductor review prompt", err);
      this.notice({ roomId: flow.roomId, message: `指挥家验收派发失败，${this.promptRetryMs / 1000}s 后重试：${String(err)}` });
      this.retryStage(flow, "reviewing", err, () => {
        if (flow.phase !== "reviewing") return;
        this.review(flow, room).catch((e) => logError("conductor review retry", e));
      });
    }
  }

  private async handleReview(flow: Flow, room: Room, output: string): Promise<void> {
    const decision = parseReviewDecision(output, room);
    if (decision?.decision === "complete") {
      if ([...flow.tasks.values()].some((t) => t.status !== "done")) {
        this.handbackFlowToUser(flow, "验收不能越过未完成任务", "working");
        return;
      }
      delete flow.failureMessage;
      delete flow.blockedStage;
      flow.reviewReason = decision.reason;
      await this.summarize(flow, room, output, true);
      return;
    }
    if (decision?.decision === "continue" && decision.tasks.length > 0) {
      // 跟进轮次预算：超限置 awaiting-retry 交还用户。
      // b1：决策任务不得丢弃——先入图为 pending（用户在编排卡可见、轮次按承诺计入），
      // 恢复时经 working 恢复点由 scheduleTasks 真正派发；此前决策被静默吞掉，
      // 重试空转 scheduleTasks 无可派发节点直进汇总（用户点多少次都一样）。
      if (flow.maxRounds !== null && flow.rounds >= flow.maxRounds) {
        const added = this.appendTasks(flow, room, decision.tasks);
        if (added > 0 && flow.phase !== "awaiting-retry") {
          flow.iteration += 1;
          flow.rounds += 1;
          flow.reviewReason = decision.reason;
        }
        if (flow.phase !== "awaiting-retry") {
          flow.blockedStage = "working";
          flow.phase = "awaiting-retry";
        }
        this.emitFlow?.(flow.roomId);
        this.notice({
          roomId: flow.roomId,
          message: `跟进轮次已达上限（${flow.rounds}/${flow.maxRounds}），编排已暂停等待你接手：发送新消息或点击重试继续处理`,
        });
        return;
      }
    }
    if (
      decision?.decision === "continue" &&
      decision.tasks.length > 0 &&
      (flow.maxIterations === null || flow.iteration < flow.maxIterations)
    ) {
      const added = this.appendTasks(flow, room, decision.tasks);
      if (added === 0) return;
      flow.iteration += 1;
      flow.rounds += 1;
      flow.reviewReason = decision.reason;
      flow.phase = "working";
      this.emitFlow?.(flow.roomId);
      this.notice({
        roomId: flow.roomId,
        message: flow.maxIterations === null ? `验收未通过：${decision.reason}。新增 ${added} 项任务，进入第 ${flow.iteration} 轮` : `验收未通过：${decision.reason}。新增 ${added} 项任务，进入第 ${flow.iteration}/${flow.maxIterations} 轮`,
      });
      await this.scheduleTasks(flow, room);
      return;
    }
    if (decision) flow.reviewReason = decision.reason;
    const hitLimit = flow.maxIterations !== null && flow.iteration >= flow.maxIterations;
    flow.failureMessage = hitLimit ? "已达到迭代上限，但验收尚未通过" : "验收未确认完成，请修正验收或后续计划";
    flow.blockedStage = "reviewing";
    this.notice({
      roomId: flow.roomId,
      message: hitLimit
        ? `达到迭代上限（${flow.maxIterations} 轮），指挥家汇总当前成果`
        : "验收决策无法执行，指挥家汇总当前成果",
    });
    await this.summarize(flow, room, output);
  }

  private resultLines(flow: Flow, room: Room): string[] {
    // 按照 task 在 tasks Map 中的创建顺序（即指挥家给出的顺序）生成汇总
    const lines: string[] = [];
    const hashCache = new Map<string, string | undefined>();
    for (const t of flow.tasks.values()) {
      const name = this.rooms.displayNameForId(room.roomId, t.sessionId);
      if (t.status === "failed") {
        lines.push(`- [${t.id}] @${name}: 失败（${t.failureMessage ?? "未知原因"}）`);
        continue;
      }
      const result = flow.results.get(t.id);
      if (!result) continue;
      const artifacts = result.artifacts
        .map((a) => {
          const parts = [`[${a.type}]`];
          if (a.path) parts.push(a.path);
          parts.push(a.summary);
          return `    - ${parts.join(" ")}`;
        })
        .join("\n");
      const verifs = (t.verifications ?? [])
        .map(
          (v) =>
            `    - @${this.rooms.displayNameForId(room.roomId, v.by)}：${v.verdict}${v.evidence ? `（${JSON.stringify(v.evidence)}）` : ""}`,
        )
        .join("\n");
      lines.push([
        `- [${t.id}] @${name}: ${result.text}`,
        ...resultEvidenceLines(result),
        ...(result.artifacts.length > 0 ? ["  artifacts:", artifacts] : []),
        ...(verifs ? ["  独立验证:", verifs] : []),
        ...(t.automaticCheck
          ? [`  ${describeAutomaticCheck(t.automaticCheck, this.snapshotCurrentFor(t, hashCache))}`]
          : []),
      ].join("\n"));
    }
    return lines;
  }

  private async summarize(flow: Flow, room: Room, reviewOutput = "", approved = false): Promise<void> {
    if (this.flows.get(flow.roomId) !== flow) return;
    if (flow.phase !== "working" && flow.phase !== "reviewing" && flow.phase !== "summarizing") return;
    if (this.conductorGone(flow, room)) return;
    if (this.stagePrompts.get(flow)?.key === this.stagePromptKey(flow, "summarizing")) return;
    if (flow.phase === "summarizing" && this.agent.isBusy(room.conductorId!)) return;
    if ([...flow.tasks.values()].some((t) => t.status === "pending" || t.status === "running")) {
      this.handbackFlowToUser(flow, "仍有未完成任务，未进入最终汇总", "working");
      return;
    }
    // 收尾阶段自动检查并消化可解决的遗留项（同一房间派生 follow-up 任务，每 flow 一次）
    if (this.maybeConsumeLeftovers(flow, room, reviewOutput, approved)) {
      await this.scheduleTasks(flow, room);
      return;
    }
    flow.phase = "summarizing";
    this.emitFlow?.(flow.roomId);
    const failedTasks = [...flow.tasks.values()].filter((t) => t.status === "failed");
    const hasFailures = failedTasks.length > 0;
    const lines = this.resultLines(flow, room);
    const hasChecks = [...flow.tasks.values()].some((t) => t.automaticCheck);
    const unverifiedDone = this.unverifiedDoneIds(flow);
    const leftoverLines: string[] = [];
    if (flow.autoDigestedLeftovers?.length) {
      leftoverLines.push(`已自动消化的遗留项：${flow.autoDigestedLeftovers.join("；")}`);
    }
    if (flow.pendingUserLeftovers?.length) {
      leftoverLines.push(`仍需用户拍板/处理的遗留项：${flow.pendingUserLeftovers.join("；")}`);
    }
    const prompt = conductorSummarizePrompt({
      roomName: room.name,
      goal: flow.goal,
      criteria: flow.acceptanceCriteria,
      reviewReason: flow.reviewReason,
      hasFailures,
      resultLines: lines,
      qaLines: this.clarificationQaLines(flow),
      supplements: flow.supplements.map((s) => s.text),
      hasChecks,
      unverifiedDone,
      failedNames: failedTasks
        .map((t) => this.rooms.displayNameForId(room.roomId, t.sessionId))
        .join("、"),
      openTopics: this.openTopicsFor(room),
      ...(leftoverLines.length > 0 ? { leftoverLines } : {}),
    });
    if (leftoverLines.length > 0) {
      this.notice({
        roomId: flow.roomId,
        message: `🧹 遗留项处置：${leftoverLines.join("；")}`,
      });
    }
    this.notice({
      roomId: flow.roomId,
      message: hasFailures ? "子任务部分完成，指挥家降级汇总中…" : "子任务全部完成，指挥家汇总中…",
    });
    try {
      await this.sendStagePrompt(flow, room, "summarizing", prompt);
    } catch (err) {
      logError("conductor summarize prompt", err);
      this.notice({ roomId: flow.roomId, message: `指挥家汇总派发失败，${this.promptRetryMs / 1000}s 后重试：${String(err)}` });
      this.retryStage(flow, "summarizing", err, () => {
        if (flow.phase !== "summarizing") return;
        this.summarize(flow, room).catch((e) => logError("conductor summarize retry", e));
      });
    }
  }

  /** agent 连接后恢复所有活跃 flow 的调度（Fix C）。 */
  resumeFlows(): void {
    for (const flow of this.flows.values()) {
      const room = this.rooms.get(flow.roomId);
      if (!room) continue;
      if (flow.phase === "summarizing") {
        this.summarize(flow, room).catch((e) => logError("conductor resume summarize", e));
      } else if (flow.phase === "reviewing") {
        this.review(flow, room).catch((e) => logError("conductor resume review", e));
      } else if (flow.phase === "working") {
        this.scheduleTasks(flow, room).catch((e) => logError("conductor resume schedule", e));
      } else if (flow.phase === "planning") {
        this.sendPlanningPrompt(flow, room);
      }
    }
  }

  /** 检查房间是否有等待重试的 flow */
  hasAwaitingRetry(roomId: string): boolean {
    const flow = this.flows.get(roomId);
    return flow?.phase === "awaiting-retry";
  }

  continueFlow(roomId: string, text: string, beforeResume?: () => void): boolean {
    const flow = this.flows.get(roomId), room = this.rooms.get(roomId);
    if (!flow || !room || flow.phase !== "awaiting-retry") return false;
    if ([...flow.tasks.values()].some((t) => t.status === "running") || (room.conductorId && this.agent.isBusy(room.conductorId))) {
      this.notice({ roomId, message: "仍有已派发回合未结束，未重复派发；请等待结果后继续" });
      return true;
    }
    if ([...flow.tasks.values()].some((t) => t.status === "failed")) {
      this.notice({ roomId, message: "存在执行失败或状态未知的任务，未自动重跑；请检查后明确发送“重试”" });
      return true;
    }
    const issue = taskGraphIssue([...flow.tasks.values()]);
    const stage = flow.blockedStage;
    beforeResume?.();
    delete flow.stageFailures;
    this.clearFlowRetryTimers(flow);
    flow.contractLocked = true;
    flow.supplements.push({ text, at: Date.now() });
    if (issue || stage === "planning" || flow.tasks.size === 0) {
      flow.replanning = true;
      flow.phase = "planning";
      flow.planFormatRetries = 0;
      this.planningInFlight.delete(roomId);
      this.emitFlow?.(roomId);
      this.sendPlanningPrompt(flow, room);
    } else {
      delete flow.failureMessage;
      delete flow.blockedStage;
      // b1：预算放宽仅在无 committed pending 批次时——pending 在图说明轮次已于决策入图时计入，
      // 再放宽会让下一批次免审批泄漏一轮（double-pay）
      const hasCommittedPending = [...flow.tasks.values()].some((t) => t.status === "pending");
      if (!hasCommittedPending) {
        if (flow.maxIterations !== null && flow.iteration >= flow.maxIterations) flow.maxIterations = flow.iteration + 1;
        if (flow.maxRounds !== null && flow.rounds >= flow.maxRounds) flow.maxRounds = flow.rounds + 1;
      }
      flow.phase = "working";
      this.emitFlow?.(roomId);
      const resume = stage === "summarizing"
        ? this.summarize(flow, room)
        : stage === "reviewing" ? this.review(flow, room) : this.scheduleTasks(flow, room);
      void resume.catch((err) => logError("conductor continue", err));
    }
    return true;
  }

  /** 重试失败的子任务：把 failed 任务回退为 pending 并重新调度 */
  retryFailedTasks(roomId: string, taskIds?: string[], beforeResume?: () => void): boolean {
    const flow = this.flows.get(roomId);
    if (!flow || flow.phase !== "awaiting-retry") return false;
    const room = this.rooms.get(roomId);
    if (!room) {
      this.removeFlow(roomId);
      return false;
    }
    const failed = [...flow.tasks.values()].filter(
      (t) => t.status === "failed" && (!taskIds || taskIds.includes(t.id)),
    );
    if (failed.length === 0) return taskIds ? false : this.continueFlow(roomId, "用户明确重试", beforeResume);
    beforeResume?.();
    for (const t of failed) {
      t.status = "pending";
      delete t.failureMessage;
      delete t.finishedAt;
      t.retries = 0;
      delete t.turnErrors;
      delete t.manualRetry;
      delete t.lastRetryAt;
    }
    flow.retryWindow = [];
    this.clearFlowRetryTimers(flow);
    flow.phase = "working";
    delete flow.failureMessage;
    delete flow.blockedStage;
    this.emitFlow?.(roomId);
    const failedIds = failed.map((t) => t.id);
    this.notice({ roomId, message: `重试失败子任务：${failedIds.join(", ")}` });
    this.scheduleTasks(flow, room).catch((e) => logError("conductor retry schedule", e));
    return true;
  }

  /** 编排卡对应的房史条目 rowId：建卡后由 Hub 写回，随快照持久化 */
  flowCardRowId(roomId: string): number | undefined {
    return this.flows.get(roomId)?.cardRowId;
  }

  setFlowCardRowId(roomId: string, rowId: number): void {
    const flow = this.flows.get(roomId);
    if (flow) flow.cardRowId = rowId;
  }

  private serializeFlow(flow: Flow): Record<string, unknown> {
    const budget = this.budgetProvider?.(flow.roomId);
    return {
      id: flow.id,
      roomId: flow.roomId,
      startedAt: flow.startedAt,
      ...(budget ? { budget } : {}),
      ...(flow.cardRowId !== undefined ? { cardRowId: flow.cardRowId } : {}),
      phase: flow.phase,
      ...(flow.finishedAt !== undefined ? { finishedAt: flow.finishedAt } : {}),
      ...(flow.title !== undefined ? { title: flow.title } : {}),
      goal: flow.goal,
      acceptanceCriteria: flow.acceptanceCriteria,
      iteration: flow.iteration,
      maxIterations: flow.maxIterations,
      rounds: flow.rounds,
      maxRounds: flow.maxRounds,
      ...(flow.missionId !== undefined ? { missionId: flow.missionId } : {}),
      ...(flow.failureMessage !== undefined ? { failureMessage: flow.failureMessage } : {}),
      ...(flow.blockedStage !== undefined ? { blockedStage: flow.blockedStage } : {}),
      ...(flow.stageFailures !== undefined ? { stageFailures: flow.stageFailures } : {}),
      ...(flow.replanning ? { replanning: true } : {}),
      ...(flow.contractLocked ? { contractLocked: true } : {}),
      ...(flow.planningText !== undefined ? { planningText: flow.planningText } : {}),
      ...(flow.attachments?.length ? { attachments: flow.attachments.filter((b) => b.type === "attachment") } : {}),
      ...(flow.requireTasks ? { requireTasks: true } : {}),
      ...(flow.reviewReason !== undefined ? { reviewReason: flow.reviewReason } : {}),
      tasks: [...flow.tasks.values()].map((t) => ({
        id: t.id,
        sessionId: t.sessionId,
        task: t.task,
        dependsOn: t.dependsOn,
        ...(t.files?.length ? { files: t.files } : {}),
        status: t.status,
        iteration: t.iteration,
        ...(t.dispatchedAt !== undefined ? { dispatchedAt: t.dispatchedAt } : {}),
        ...(t.finishedAt !== undefined ? { finishedAt: t.finishedAt } : {}),
        ...(t.failureMessage !== undefined ? { failureMessage: t.failureMessage } : {}),
        ...(t.retries !== undefined ? { retries: t.retries } : {}),
        ...(t.turnErrors !== undefined ? { turnErrors: t.turnErrors } : {}),
        ...(t.manualRetry ? { manualRetry: true } : {}),
        ...(t.helpRounds !== undefined ? { helpRounds: t.helpRounds } : {}),
        ...(t.waitingForHelp !== undefined ? { waitingForHelp: t.waitingForHelp } : {}),
        ...(t.verifications !== undefined ? { verifications: t.verifications } : {}),
        ...(t.backendRuns !== undefined ? { backendRuns: t.backendRuns } : {}),
        ...(t.automaticCheck !== undefined ? { automaticCheck: t.automaticCheck } : {}),
        ...(t.autoRetried ? { autoRetried: true } : {}),
        ...(t.recoveryNote ? { recoveryNote: true } : {}),
        ...(t.reassigned ? { reassigned: true } : {}),
        ...(t.reassignedFrom !== undefined ? { reassignedFrom: t.reassignedFrom } : {}),
        ...(t.reassignReason !== undefined ? { reassignReason: t.reassignReason } : {}),
        ...(t.collabRounds !== undefined ? { collabRounds: t.collabRounds } : {}),
        ...(t.collabPairs?.length ? { collabPairs: t.collabPairs } : {}),
        ...(t.handedOff ? { handedOff: true } : {}),
        ...(t.failureKind !== undefined ? { failureKind: t.failureKind } : {}),
        ...(t.peerReview ? { peerReview: true } : {}),
      })),
      supplements: flow.supplements,
      help: [...flow.help.values()],
      ...(flow.clarification ? { clarification: flow.clarification } : {}),
      ...(flow.clarificationAsked ? { clarificationAsked: true } : {}),
      ...(flow.clarificationAnswer !== undefined
        ? { clarificationAnswer: flow.clarificationAnswer }
        : {}),
      ...(flow.challengeScheduled ? { challengeScheduled: true } : {}),
      ...(flow.challengeTaskId ? { challengeTaskId: flow.challengeTaskId } : {}),
      ...(flow.peerFixScheduled ? { peerFixScheduled: true } : {}),
      ...(flow.autoReplans !== undefined ? { autoReplans: flow.autoReplans } : {}),
      ...(flow.leftoverRounds !== undefined ? { leftoverRounds: flow.leftoverRounds } : {}),
      ...(flow.autoDigestedLeftovers?.length ? { autoDigestedLeftovers: flow.autoDigestedLeftovers } : {}),
      ...(flow.pendingUserLeftovers?.length ? { pendingUserLeftovers: flow.pendingUserLeftovers } : {}),
      planFormatRetries: flow.planFormatRetries,
      results: Object.fromEntries(
        [...flow.results.entries()].map(([id, r]) => [
          id,
          {
            text: r.text,
            artifacts: r.artifacts,
            ...(r.baseline !== undefined ? { baseline: r.baseline } : {}),
            ...(r.diff !== undefined ? { diff: r.diff } : {}),
            ...(r.reproSteps !== undefined ? { reproSteps: r.reproSteps } : {}),
            ...(r.verifyCommand !== undefined ? { verifyCommand: r.verifyCommand } : {}),
            ...(r.verifyExitCode !== undefined ? { verifyExitCode: r.verifyExitCode } : {}),
            ...(r.verifyStdout !== undefined ? { verifyStdout: r.verifyStdout } : {}),
            ...(r.verifyStderr !== undefined ? { verifyStderr: r.verifyStderr } : {}),
            ...(r.verifyCheckId !== undefined ? { verifyCheckId: r.verifyCheckId } : {}),
          },
        ]),
      ),
      artifactContext: flow.artifactContext,
    };
  }

  export(): Record<string, unknown> {
    for (const flow of this.flows.values()) {
      const snapshot = this.serializeFlow(flow);
      this.store?.saveFlowSnapshot(flow.roomId, this.store.getMaxRoomSeq(flow.roomId), snapshot);
    }
    return { flows: [...this.flows.values()].map((flow) => this.serializeFlow(flow)) };
  }

  async import(state: Record<string, unknown>): Promise<void> {
    const flows = state.flows;
    if (!Array.isArray(flows)) return;
    for (const raw of flows) {
      const f = raw as Record<string, unknown>;
      const roomId = String(f.roomId ?? "");
      const room = this.rooms.get(roomId);
      if (!room) {
        logWarn("conductor import", `跳过流程：房间不存在 roomId=${roomId}`);
        continue;
      }
      // 缺指挥家时保留 flow 快照供面板查看，降级为 awaiting-retry 不再自动续跑
      const noConductor = !room.conductorId;
      const refsArr = Array.isArray((f.artifactContext as Record<string, unknown>)?.refs)
        ? ((f.artifactContext as Record<string, unknown>).refs as unknown[]).map((s) => String(s)).filter(Boolean)
        : [];
      const artifactContext = f.artifactContext && typeof f.artifactContext === "object" && refsArr.length > 0
        ? { refs: refsArr }
        : undefined;
      const restoredAt = Number(f.startedAt ?? 0) || Date.now();
      const flow: Flow = {
        id: typeof f.id === "string" && f.id ? f.id : newFlowId(),
        roomId,
        startedAt: restoredAt,
        ...(typeof f.cardRowId === "number" && f.cardRowId > 0
          ? { cardRowId: f.cardRowId }
          : {}),
        phase: (f.phase as Flow["phase"]) ?? "working",
        goal: typeof f.goal === "string" ? f.goal : "",
        ...(typeof f.title === "string" && f.title ? { title: f.title } : {}),
        acceptanceCriteria: Array.isArray(f.acceptanceCriteria)
          ? f.acceptanceCriteria.map((s) => String(s)).filter(Boolean)
          : [...DEFAULT_ACCEPTANCE_CRITERIA],
        iteration: typeof f.iteration === "number" && f.iteration > 0 ? f.iteration : 1,
        maxIterations: null,
        rounds: typeof f.rounds === "number" && f.rounds >= 0 ? f.rounds : 0,
        maxRounds: room.maxRounds ?? null,
        ...(typeof f.missionId === "string" && f.missionId
          ? { missionId: f.missionId }
          : {}),
        tasks: new Map(),
        results: new Map(),
        artifactContext,
        supplements: Array.isArray(f.supplements)
          ? f.supplements
              .map((s) => ({ text: String((s as Record<string, unknown>)?.text ?? ""), at: Number((s as Record<string, unknown>)?.at ?? 0) }))
              .filter((s) => s.text)
          : [],
        help: new Map(),
        ...(typeof f.reviewReason === "string" ? { reviewReason: f.reviewReason } : {}),
        ...(f.replanning === true ? { replanning: true } : {}),
        ...(f.contractLocked === true ? { contractLocked: true } : {}),
        ...(typeof f.planningText === "string" ? { planningText: f.planningText } : {}),
        ...(Array.isArray(f.attachments) ? { attachments: f.attachments.filter((b) => b?.type === "attachment" && b.scope === `room:${roomId}`) } : {}),
        ...(f.requireTasks === true ? { requireTasks: true } : {}),
        ...(typeof f.blockedStage === "string" && ["planning", "working", "reviewing", "summarizing"].includes(f.blockedStage)
          ? { blockedStage: f.blockedStage as FlowPhase } : {}),
        ...(typeof f.stageFailures === "number" && Number.isFinite(f.stageFailures)
          ? { stageFailures: f.stageFailures } : {}),
        ...(typeof f.clarificationAsked === "boolean" ? { clarificationAsked: f.clarificationAsked } : {}),
        ...(typeof f.clarificationAnswer === "string" && f.clarificationAnswer
          ? { clarificationAnswer: f.clarificationAnswer }
          : {}),
        ...(typeof f.challengeScheduled === "boolean" ? { challengeScheduled: f.challengeScheduled } : {}),
        ...(typeof f.challengeTaskId === "string" && f.challengeTaskId
          ? { challengeTaskId: f.challengeTaskId }
          : {}),
        ...(f.peerFixScheduled === true ? { peerFixScheduled: true } : {}),
        ...(typeof f.autoReplans === "number" && Number.isFinite(f.autoReplans)
          ? { autoReplans: f.autoReplans }
          : {}),
        ...(typeof f.leftoverRounds === "number" && Number.isFinite(f.leftoverRounds) && f.leftoverRounds > 0
          ? { leftoverRounds: f.leftoverRounds }
          : {}),
        ...(Array.isArray(f.autoDigestedLeftovers)
          ? { autoDigestedLeftovers: f.autoDigestedLeftovers.filter((x): x is string => typeof x === "string").slice(0, 6) }
          : {}),
        ...(Array.isArray(f.pendingUserLeftovers)
          ? { pendingUserLeftovers: f.pendingUserLeftovers.filter((x): x is string => typeof x === "string").slice(0, 8) }
          : {}),
        ...(typeof f.finishedAt === "number" && f.finishedAt > 0
          ? { finishedAt: f.finishedAt }
          : {}),
        ...(typeof f.failureMessage === "string" && f.failureMessage
          ? { failureMessage: f.failureMessage }
          : {}),
        planFormatRetries:
          f.planFormatRetries === 0 || f.planFormatRetries === 1
            ? f.planFormatRetries
            : 0,
      };
      const rawClar = f.clarification as Record<string, unknown> | undefined;
      if (rawClar && typeof rawClar === "object") {
        const cid = String(rawClar.id ?? "").trim();
        const qs = Array.isArray(rawClar.questions)
          ? rawClar.questions
              .map((q) => String(q).trim())
              .filter((q) => q.length > 0 && q.length <= 200)
              .slice(0, 4)
          : [];
        if (cid && qs.length > 0) flow.clarification = { id: cid, questions: qs };
      }
      for (const t of (f.tasks as unknown[]) ?? []) {
        const o = t as Record<string, unknown>;
        const taskId = String(o.id ?? "");
        if (!taskId) continue;
        const sessionId = String(o.sessionId ?? "");
        // 成员已离开：未完成的任务标记 failed（已完成的保持 done，离开不抹掉产出）
        const memberGone = !room.members.some((m) => m.sessionId === sessionId);
        const rawStatus = String(o.status ?? "pending");
        const status: FlowTask["status"] =
          memberGone && rawStatus !== "done"
            ? "failed"
            : rawStatus === "done" || rawStatus === "failed" || rawStatus === "running"
              ? rawStatus
              : "pending";
        flow.tasks.set(taskId, {
          id: taskId,
          sessionId,
          task: String(o.task ?? ""),
          dependsOn: Array.isArray(o.dependsOn)
            ? o.dependsOn.map((s) => String(s)).filter(Boolean)
            : [],
          ...(Array.isArray(o.files) ? { files: o.files.filter((f): f is string => typeof f === "string" && !!f.trim()) } : {}),
          status,
          iteration: typeof o.iteration === "number" && o.iteration > 0 ? o.iteration : 1,
          ...(typeof o.dispatchedAt === "number" ? { dispatchedAt: o.dispatchedAt } : {}),
          ...(memberGone && rawStatus !== "done"
            ? { finishedAt: Date.now() }
            : typeof o.finishedAt === "number"
              ? { finishedAt: o.finishedAt }
              : {}),
          ...(memberGone && rawStatus !== "done"
            ? { failureMessage: "成员已离开房间" }
            : typeof o.failureMessage === "string"
              ? { failureMessage: o.failureMessage }
              : {}),
          ...(typeof o.retries === "number" ? { retries: o.retries } : {}),
          ...(typeof o.turnErrors === "number" && Number.isFinite(o.turnErrors) ? { turnErrors: o.turnErrors } : {}),
          ...(o.manualRetry === true ? { manualRetry: true } : {}),
          ...(o.autoRetried === true ? { autoRetried: true } : {}),
          ...(o.recoveryNote === true ? { recoveryNote: true } : {}),
          ...(o.reassigned === true ? { reassigned: true } : {}),
          ...(typeof o.reassignedFrom === "string" && o.reassignedFrom
            ? { reassignedFrom: o.reassignedFrom }
            : {}),
          ...(typeof o.reassignReason === "string" && o.reassignReason
            ? { reassignReason: o.reassignReason.slice(0, 200) }
            : {}),
          ...(typeof o.collabRounds === "number" && Number.isFinite(o.collabRounds)
            ? { collabRounds: o.collabRounds }
            : {}),
          ...(Array.isArray(o.collabPairs)
            ? { collabPairs: o.collabPairs.map((s) => String(s)).filter(Boolean).slice(0, 12) }
            : {}),
          ...(o.handedOff === true ? { handedOff: true } : {}),
          ...(o.failureKind === "retryable" || o.failureKind === "capability" ||
              o.failureKind === "ambiguous" || o.failureKind === "dependency"
            ? { failureKind: o.failureKind }
            : {}),
          ...(o.peerReview === true ? { peerReview: true } : {}),
          ...(typeof o.helpRounds === "number" ? { helpRounds: o.helpRounds } : {}),
          ...(Array.isArray(o.verifications)
            ? {
                verifications: o.verifications
                  .map((v) => {
                    const vo = v as Record<string, unknown>;
                    return {
                      by: String(vo.by ?? ""),
                      verdict: String(vo.verdict ?? ""),
                      evidence: normalizeEvidence(vo.evidence),
                      at: Number(vo.at ?? 0),
                      ...(typeof vo.backendToolCallId === "string" && vo.backendToolCallId
                        ? { backendToolCallId: vo.backendToolCallId }
                        : {}),
                    };
                  })
                  .filter((v) => v.by && v.verdict),
              }
            : {}),
          ...(Array.isArray(o.backendRuns)
            ? {
                backendRuns: (o.backendRuns as unknown[])
                  .map((r) => {
                    const ro = r as Record<string, unknown>;
                    const id = typeof ro.toolCallId === "string" ? ro.toolCallId : "";
                    const st = String(ro.status ?? "");
                    const commandHash = typeof ro.commandHash === "string" ? ro.commandHash : "";
                    if (!id || (st !== "completed" && st !== "failed")) return null;
                    const run: BackendToolRun = {
                      toolCallId: id.slice(0, TOOL_CALL_ID_MAX),
                      ...(commandHash ? { commandHash } : {}),
                      status: st,
                      ...(typeof ro.exitCode === "number" && Number.isInteger(ro.exitCode) && ro.exitCode >= 0 && ro.exitCode <= 255
                        ? { exitCode: ro.exitCode }
                        : {}),
                      ...(typeof ro.stdoutHash === "string" ? { stdoutHash: ro.stdoutHash } : {}),
                      ...(typeof ro.stderrHash === "string" ? { stderrHash: ro.stderrHash } : {}),
                      at: Number(ro.at ?? 0),
                    };
                    return run;
                  })
                  .filter((r): r is BackendToolRun => r !== null)
                  .slice(-MAX_BACKEND_RUNS),
              }
            : {}),
          ...(status !== "pending" && o.automaticCheck !== undefined
            ? (() => {
                const ac = sanitizeAutomaticCheck(o.automaticCheck);
                return ac ? { automaticCheck: ac } : {};
              })()
            : {}),
        });
      }
      // 恢复求助交换：成员求助重新标记为未派发，等 scheduleTasks 重新送出
      for (const rawHelp of (f.help as unknown[]) ?? []) {
        const h = rawHelp as Record<string, unknown>;
        const taskId = String(h.taskId ?? "");
        const from = String(h.from ?? "");
        const to = String(h.to ?? "");
        const question = String(h.question ?? "");
        if (!taskId || !from || !to || !question) continue;
        const status = h.status === "answered" ? "answered" : "pending";
        const id = String(h.id ?? randomUUID().slice(0, 8));
        flow.help.set(id, {
          id,
          taskId,
          from,
          to,
          question,
          ...(typeof h.context === "string" ? { context: h.context } : {}),
          ...(typeof h.answer === "string" ? { answer: h.answer } : {}),
          ...(h.kind === "clarify" || h.kind === "review" ? { kind: h.kind } : {}),
          status,
          dispatched: false,
        });
        if (to !== "user") this.taskSubs.add(flow.roomId, taskId, to);
        // 等待中的任务恢复为 running 挂起，避免被重新派发丢失求助上下文
        const waitingTask = flow.tasks.get(taskId);
        if (
          status === "pending" &&
          waitingTask &&
          (waitingTask.status === "pending" || waitingTask.status === "running") &&
          waitingTask.sessionId === from
        ) {
          waitingTask.status = "running";
          waitingTask.waitingForHelp = id;
        }
      }
      const graphIssue = taskGraphIssue([...flow.tasks.values()]);
      if (["summarizing", "reviewing", "done"].includes(flow.phase) &&
          [...flow.tasks.values()].some((t) => t.status === "pending" || t.status === "running")) {
        flow.phase = "awaiting-retry";
        flow.blockedStage = "working";
        flow.failureMessage ??= "旧流程还有未完成任务，请检查后继续";
        delete flow.finishedAt;
      }
      if (graphIssue && !flow.replanning && (flow.phase !== "done" || [...flow.tasks.values()].some((t) => t.status !== "done"))) {
        flow.phase = "awaiting-retry";
        flow.blockedStage = "planning";
        flow.failureMessage = `任务依赖无效：${graphIssue}，请修正规划后继续`;
        delete flow.finishedAt;
      }
      const results = f.results as Record<string, Record<string, unknown>> | undefined;
      if (results) {
        for (const [id, r] of Object.entries(results)) {
          if (typeof r.text !== "string") continue;
          const reproSteps = Array.isArray(r.reproSteps)
            ? r.reproSteps.filter((x): x is string => typeof x === "string")
            : undefined;
          flow.results.set(id, {
            text: r.text,
            artifacts: Array.isArray(r.artifacts)
              ? r.artifacts
                  .map((a) => {
                    const o = a as Record<string, unknown>;
                    const rawType = String(o.type ?? "");
                    let type: TaskArtifact["type"];
                    if (rawType === "file") type = "file";
                    else if (rawType === "event" || rawType === "command" || rawType === "test") type = "event";
                    else return null;
                    const action = isEventAction(String(o.action ?? "")) ? String(o.action) : undefined;
                    return { type, action, path: typeof o.path === "string" ? o.path : undefined, summary: String(o.summary ?? "") };
                  })
                  .filter((a) => a !== null) as TaskArtifact[]
              : [],
            ...(typeof r.baseline === "string" ? { baseline: r.baseline } : {}),
            ...(typeof r.diff === "string" ? { diff: r.diff } : {}),
            ...(reproSteps?.length ? { reproSteps } : {}),
            ...(typeof r.verifyCommand === "string" ? { verifyCommand: r.verifyCommand } : {}),
            ...(typeof r.verifyExitCode === "number" ? { verifyExitCode: r.verifyExitCode } : {}),
            ...(typeof r.verifyStdout === "string" ? { verifyStdout: r.verifyStdout } : {}),
            ...(typeof r.verifyStderr === "string" ? { verifyStderr: r.verifyStderr } : {}),
            ...(typeof r.verifyCheckId === "string" && ISOLATED_CHECK_ID_RE.test(r.verifyCheckId)
              ? { verifyCheckId: r.verifyCheckId }
              : {}),
          });
        }
      }
      if (flow.phase === "awaiting-input" && !flow.clarification) {
        flow.phase = "planning";
      }
      const interrupted: string[] = [];
      const autoResumed: string[] = [];
      if (flow.phase === "working" || flow.phase === "awaiting-retry") {
        // 重启对账 outward()：running 任务查房史——该任务派发后若已有
        // assistant/process/tool 外发信号则保守标 failed 人工重试；
        // 可证无外发 → 回 pending 由 scheduleTasks 自动重派（每任务限 1 次防循环）
        const roomHistory = this.store?.read("room", roomId) ?? [];
        const OUTWARD_KINDS = new Set(["assistant", "process", "tool"]);
        // 房史 author 归属三形态：成员裸名、会话显示名 `name (origin)`、成员展示名 `name·agent·origin`
        //（以分隔符做前缀匹配防 1→12 级误命中；形态全集缺失时保守按有外发处理）
        const authorBases = (t: FlowTask): string[] => {
          const bases: string[] = [];
          const member = room.members.find((m) => m.sessionId === t.sessionId);
          if (member?.name) bases.push(member.name);
          const disp = this.agent.displayName?.(t.sessionId);
          if (disp) {
            bases.push(disp);
            const bare = disp.replace(/ \([^)]*\)$/, "");
            if (bare !== disp) bases.push(bare);
          }
          return [...new Set(bases)];
        };
        const hadOutward = (t: FlowTask): boolean => {
          if (flow.results.has(t.id)) return true;
          if ((t.backendRuns?.length ?? 0) > 0) return true;
          if ((t.verifications?.length ?? 0) > 0) return true;
          // tool_call 外发迹：到达即落库，sessionId 精确归属，覆盖 tool_call-only 途中回合（L2）
          if (t.dispatchedAt !== undefined && this.store?.hasToolAction(t.sessionId, t.dispatchedAt)) {
            return true;
          }
          if (t.dispatchedAt === undefined) return true;
          const bases = authorBases(t);
          if (bases.length === 0) return true;
          return roomHistory.some(
            (e) =>
              e.at >= t.dispatchedAt! &&
              OUTWARD_KINDS.has(e.kind) &&
              bases.some(
                (b) =>
                  e.author === b ||
                  e.author.startsWith(`${b}·`) ||
                  e.author.startsWith(`${b} (`),
              ),
          );
        };
        for (const t of flow.tasks.values()) {
          if (t.status === "running" && !t.waitingForHelp) {
            if (!t.autoRetried && !hadOutward(t)) {
              t.status = "pending";
              t.autoRetried = true;
              t.recoveryNote = true;
              delete t.failureMessage;
              delete t.finishedAt;
              autoResumed.push(t.id);
              continue;
            }
            t.status = "failed";
            t.failureMessage = "Hub 重启时执行状态未知，请检查工作区后重试";
            t.finishedAt = Date.now();
            delete t.automaticCheck;
            flow.results.delete(t.id);
            interrupted.push(t.id);
            t.manualRetry = true;
          }
        }
        const hasPendingHelp = [...flow.help.values()].some((h) => h.status === "pending");
        if (interrupted.length > 0 && !hasPendingHelp) {
          flow.phase = "awaiting-retry";
        }
      }
      // 无指挥家的房间无法规划/验收/汇总：降级为暂停态保留快照
      if (noConductor && flow.phase !== "done") flow.phase = "awaiting-retry";
      this.flows.set(roomId, flow);
      if (flow.phase === "done") {
        this.emitFlow?.(roomId);
        continue;
      }
      this.notice({
        roomId,
        message: noConductor
          ? "已恢复编排快照：该房间当前没有指挥家（conductorId），流程已暂停；恢复指挥家后可发送“重试”继续。"
          : flow.phase === "awaiting-retry"
            ? interrupted.length > 0
              ? `Hub 重启时任务执行状态未知：任务 ${interrupted.join(", ")} 已暂停，检查工作区后发送“重试”再派发；未自动重复执行。`
              : "已恢复暂停中的流程：存在待重试任务，检查工作区后发送“重试”再派发。"
            : flow.phase === "planning"
              ? "已恢复待规划任务，连接指挥家后继续规划。"
              : flow.phase === "awaiting-input"
                ? `已恢复待确认的流程：指挥家正等待你答复 ${flow.clarification?.questions.length ?? 0} 个问题后继续规划。`
                : autoResumed.length > 0
                  ? `🔄 已恢复指挥编排：任务 ${autoResumed.join(", ")} 确认无外发副作用，已自动重派；继续执行待派发任务`
                  : "🔄 已恢复指挥编排，继续执行待派发任务",
      });
      if (flow.phase === "reviewing") {
        await this.review(flow, room).catch((err) => logError("conductor import review", err));
      } else if (flow.phase === "summarizing") {
        await this.summarize(flow, room).catch((err) => logError("conductor import summarize", err));
      } else if (flow.phase === "working") {
        await this.scheduleTasks(flow, room).catch((err) => {
          logError("conductor import schedule", err);
        });
      }
      this.emitFlow?.(roomId);
    }
  }
}

function extractTaskResult(output: string): TaskResult {
  // 1. 尝试提取 `text` 与 `artifacts` JSON code fence
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/g;
  for (const match of output.matchAll(fenceRe)) {
    const raw = match[1]!.trim();
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const text = typeof obj.text === "string" ? obj.text.trim() : "";
      const artifacts: TaskArtifact[] = [];
      if (Array.isArray(obj.artifacts)) {
        for (const a of obj.artifacts) {
          const o = a as Record<string, unknown>;
          let type = String(o.type ?? "");
          if (type !== "file" && type !== "event") {
            // 兼容旧 kind：command / test / note 转为 event
            if (type === "command" || type === "test" || type === "note") type = "event";
            else continue;
          }
          const path = typeof o.path === "string" ? o.path : undefined;
          const summary = typeof o.summary === "string" ? o.summary : "";
          if (path || summary) {
            artifacts.push({
              type: type as TaskArtifact["type"],
              action: type === "event" ? (typeof o.action === "string" ? o.action : undefined) : undefined,
              path,
              summary,
            });
          }
        }
      }
      const verifications: NonNullable<TaskResult["verifications"]> = [];
      const rawVerify = obj.verify ?? obj.verifications;
      const vList = Array.isArray(rawVerify) ? rawVerify : rawVerify ? [rawVerify] : [];
      for (const v of vList) {
        const vo = v as Record<string, unknown>;
        const taskId = String(vo.task ?? vo.taskId ?? vo.id ?? "").trim();
        const verdict = String(vo.verdict ?? vo.result ?? "").trim() || "pass";
        const evidence = normalizeEvidence(vo.evidence ?? vo.summary ?? vo.detail ?? "");
        if (taskId) verifications.push({ taskId, verdict, evidence });
      }
      if (text || artifacts.length > 0 || verifications.length > 0) {
        // 去掉 JSON code fence 后的内容作为额外文本
        const before = output.slice(0, match.index).trim();
        const after = output.slice(match.index + match[0].length).trim();
        const reproSteps = Array.isArray(obj.reproSteps)
          ? obj.reproSteps.filter((x): x is string => typeof x === "string")
          : undefined;
        const result: TaskResult = {
          text: [before, text, after].filter(Boolean).join("\n"),
          artifacts,
          ...(verifications.length > 0 ? { verifications } : {}),
        };
        const baseline = typeof obj.baseline === "string" ? obj.baseline.trim() : undefined;
        if (baseline) result.baseline = baseline;
        const diff = typeof obj.diff === "string" ? obj.diff.trim() : undefined;
        if (diff) result.diff = diff;
        if (reproSteps?.length) result.reproSteps = reproSteps;
        const verifyCommand = typeof obj.verifyCommand === "string" ? obj.verifyCommand.trim() : undefined;
        if (verifyCommand) result.verifyCommand = verifyCommand;
        if (typeof obj.verifyExitCode === "number") result.verifyExitCode = obj.verifyExitCode;
        const verifyStdout = typeof obj.verifyStdout === "string" ? obj.verifyStdout.trim() : undefined;
        if (verifyStdout) result.verifyStdout = verifyStdout;
        const verifyStderr = typeof obj.verifyStderr === "string" ? obj.verifyStderr.trim() : undefined;
        if (verifyStderr) result.verifyStderr = verifyStderr;
        if (Object.hasOwn(obj, "verifyCheckId")) result.verifyCheckIdProvided = true;
        const verifyCheckId = typeof obj.verifyCheckId === "string" ? obj.verifyCheckId.trim() : undefined;
        if (verifyCheckId && ISOLATED_CHECK_ID_RE.test(verifyCheckId)) {
          result.verifyCheckId = verifyCheckId;
        }
        return result;
      }
    } catch {
      // 继续尝试下一个候选
    }
  }

  // 2. 没有合法 artifact JSON 时，自动扫描 diff 和命令
  const autoArtifacts: TaskArtifact[] = [];

  // 2.1 扫描 ```bash / ```shell 代码块作为 command 事件
  const shellRe = /```(?:bash|shell|sh)\s*([\s\S]*?)```/g;
  let sm: RegExpExecArray | null;
  while ((sm = shellRe.exec(output)) !== null) {
    const cmd = sm[1]?.trim();
    if (cmd) {
      autoArtifacts.push({ type: "event", action: "command", summary: cmd.slice(0, 200) });
    }
  }

  // 2.2 扫描 diff 输出块
  const diffRe = /(diff --git[\s\S]*?(?=\n```|\n\n\n|$))/g;
  let dm: RegExpExecArray | null;
  while ((dm = diffRe.exec(output)) !== null) {
    const diff = dm[1]?.trim();
    if (diff && diff.length > 20) {
      const path = extractDiffPath(diff);
      if (path && !isNoisePath(path)) {
        autoArtifacts.push({ type: "file", path, summary: diff.slice(0, 10000), content: diff });
      }
    }
  }

  // 2.3 扫描测试相关结果
  const testResultRe = /(\d+)\s*(passed|failed|skipped|pending)/gi;
  let tm: RegExpExecArray | null;
  const testResults: string[] = [];
  while ((tm = testResultRe.exec(output)) !== null) {
    if (tm[1] && tm[2]) testResults.push(`${tm[1]} ${tm[2].toLowerCase()}`);
  }
  if (testResults.length > 0) {
    autoArtifacts.push({ type: "event", action: "test", summary: testResults.slice(0, 5).join(", ") });
  }
  const testPathRe = /\b(?:test|tests|__tests__)\/([A-Za-z0-9_\-/.]+\.[a-zA-Z0-9]+)\b/g;
  const testPaths = new Set<string>();
  while ((tm = testPathRe.exec(output)) !== null) {
    const p = tm[0];
    if (!isNoisePath(p)) testPaths.add(p);
  }
  for (const p of [...testPaths].slice(0, 5)) {
    autoArtifacts.push({ type: "event", action: "test", path: p, summary: "测试文件" });
  }

  const artifacts: TaskArtifact[] = autoArtifacts.slice(0, 10);

  return {
    text: output.trim(),
    artifacts,
  };
}

function extractDiffPath(diff: string): string | undefined {
  const m = diff.match(/diff --git a\/(\S+)/);
  return m?.[1];
}

function isNoisePath(path: string): boolean {
  return /(?:^|\/)(node_modules|\.gradle|\.git|build|dist)(?:\/|$)/i.test(path);
}

function jsonCandidates(output: string, marker: string): string[] {
  const candidates: string[] = [];

  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(output)) !== null) {
    if (m[1]) candidates.push(m[1].trim());
  }

  if (candidates.length === 0) {
    let depth = 0;
    let start = -1;
    for (let i = 0; i < output.length; i++) {
      const ch = output[i];
      if (ch === "{") {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === "}") {
        if (depth > 0) depth--;
        if (depth === 0 && start >= 0) {
          const raw = output.slice(start, i + 1);
          if (raw.includes(marker)) candidates.push(raw);
          start = -1;
        }
      }
    }
  }
  return candidates;
}

function resolveParsedTasks(raw: unknown, room: Room): ParsedTask[] | null {
  if (!Array.isArray(raw)) return null;
  const tasks = raw
    .map((t: unknown) => {
      const o = t as Record<string, unknown>;
      if (typeof o?.to !== "string" || typeof o?.task !== "string") return null;
      const toRaw = o.to.replace(/^@/, "").trim();
      const taskRaw = String(o.task).trim();
      if (!taskRaw) return null;
      // 允许 to 使用成员名、name (id: xxx) 或 sessionId
      const member = resolveMemberByString(room, toRaw);
      if (!member) return null;
      const id = typeof o.id === "string" ? o.id : undefined;
      const dependsOn = Array.isArray(o.dependsOn)
        ? o.dependsOn.map((s) => String(s)).filter(Boolean)
        : undefined;
      const files = Array.isArray(o.files)
        ? o.files.filter((f): f is string => typeof f === "string" && !!f.trim())
        : undefined;
      return { id, to: member.sessionId, task: taskRaw, dependsOn, files };
    })
    .filter((t) => t !== null);
  return tasks as ParsedTask[];
}

function parsePlan(output: string, room: Room): ConductorPlan | null {
  for (const raw of jsonCandidates(output, '"tasks"')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const tasks = resolveParsedTasks(obj.tasks, room);
      if (tasks === null) continue;
      if (Array.isArray(obj.tasks) && tasks.length !== obj.tasks.length) continue;
      const goal = typeof obj.goal === "string" ? obj.goal : undefined;
      const acceptanceCriteria = Array.isArray(obj.acceptanceCriteria)
        ? obj.acceptanceCriteria
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .map((s) => s.trim())
        : [];
      const questions = Array.isArray(obj.questions)
        ? obj.questions
            .filter((q): q is string => typeof q === "string")
            .map((q) => q.trim())
            .filter((q) => q.length > 0 && q.length <= 200)
            .slice(0, 4)
        : [];
      return { goal, acceptanceCriteria, tasks, questions };
    } catch {
      // 继续尝试下一个候选
    }
  }
  return null;
}

function parseReviewDecision(output: string, room: Room): ReviewDecision | null {
  for (const raw of jsonCandidates(output, '"decision"')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const decision = obj.decision;
      const reason = typeof obj.reason === "string" ? obj.reason.trim() : "";
      if (decision === "complete") {
        return { decision: "complete", reason };
      }
      if (decision === "continue") {
        const tasks = resolveParsedTasks(obj.tasks, room);
        if (!tasks || !Array.isArray(obj.tasks) || tasks.length !== obj.tasks.length) continue;
        return { decision: "continue", reason, tasks };
      }
    } catch {
      // 继续尝试下一个候选
    }
  }
  return null;
}

function parseTasks(output: string, room: Room): ParsedTask[] | null {
  return parsePlan(output, room)?.tasks ?? null;
}

const MATRIX_EVIDENCE_MAX = 5;
const MATRIX_SUMMARY_MAX = 160;
const MATRIX_MATCH_THRESHOLD = 0.5;
const MATRIX_TEXT_SCAN_MAX = 2000;

/** 验收标准/文本切词：英文数字词（≥2 字符）+ 中日韩双字片；无词时退化为去空白整串 */
function matrixTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const out = new Set<string>();
  for (const m of lower.matchAll(/[a-z0-9_]{2,}/g)) out.add(m[0]);
  const cjk = lower.replace(/[^\u4e00-\u9fff]/g, "");
  for (let i = 0; i < cjk.length - 1; i++) out.add(cjk.slice(i, i + 2));
  if (cjk.length === 1) out.add(cjk);
  if (out.size === 0) {
    const compact = lower.replace(/[\s\p{P}\p{S}]+/gu, "");
    if (compact) out.add(compact);
  }
  return [...out];
}

function matrixCompact(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/** 验收标准与任务文本的确定性相关度：标准 token 命中率，或去标点整串互为子串 */
function criterionMatchesTask(criterion: string, taskText: string): boolean {
  if (!taskText.trim()) return false;
  const a = matrixTokens(criterion);
  if (a.length > 0) {
    const b = new Set(matrixTokens(taskText));
    if (b.size > 0) {
      let hit = 0;
      for (const t of a) if (b.has(t)) hit++;
      if (hit / a.length >= MATRIX_MATCH_THRESHOLD) return true;
    }
  }
  const ca = matrixCompact(criterion);
  const cb = matrixCompact(taskText);
  return ca.length >= 4 && (cb.includes(ca) || (cb.length >= 4 && ca.includes(cb)));
}

function matrixClip(text: string, max = MATRIX_SUMMARY_MAX): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

type TaskEvidenceBuckets = {
  satisfying: AcceptanceEvidence[];
  failing: AcceptanceEvidence[];
  weak: AcceptanceEvidence[];
};

function taskEvidenceBuckets(t: AcceptanceMatrixTask): TaskEvidenceBuckets {
  const taskId = t.id ?? "";
  const b: TaskEvidenceBuckets = { satisfying: [], failing: [], weak: [] };
  if (t.status === "failed") {
    b.weak.push({
      taskId,
      kind: "output",
      summary: matrixClip(`任务 ${taskId} 失败${t.failureMessage ? `：${t.failureMessage}` : ""}`),
    });
    return b;
  }
  const ac = t.automaticCheck;
  if (ac && typeof ac.status === "string") {
    if (ac.status === "exited_zero") {
      b.satisfying.push({
        taskId,
        kind: "automatic_check",
        summary: matrixClip(`隔离检查通过（exit=${ac.exitCode ?? 0}）`),
        ...(typeof ac.exitCode === "number" ? { exitCode: ac.exitCode } : {}),
      });
    } else if (ac.status === "exited_nonzero" || ac.status === "timed_out") {
      b.failing.push({
        taskId,
        kind: "automatic_check",
        summary: matrixClip(`隔离检查失败：${ac.status}${typeof ac.exitCode === "number" ? `（exit=${ac.exitCode}）` : ""}`),
        ...(typeof ac.exitCode === "number" ? { exitCode: ac.exitCode } : {}),
      });
    }
  }
  const cmd = t.verifyCommand?.trim();
  if (cmd) {
    if (typeof t.verifyExitCode === "number") {
      const item: AcceptanceEvidence = {
        taskId,
        kind: "verify_command",
        summary: matrixClip(`运行 \`${cmd}\` 退出码 ${t.verifyExitCode}`),
        exitCode: t.verifyExitCode,
      };
      (t.verifyExitCode === 0 ? b.satisfying : b.failing).push(item);
    } else {
      b.weak.push({
        taskId,
        kind: "verify_command",
        summary: matrixClip(`自报运行 \`${cmd}\`（未提供退出码）`),
      });
    }
  }
  for (const v of t.verifications ?? []) {
    const verdict = (v.verdict ?? "").trim();
    const norm = verdict.toLowerCase();
    if (!verdict) continue;
    if (norm === "pass" || verdict === "通过") {
      b.satisfying.push({
        taskId,
        kind: "peer_verification",
        summary: matrixClip(`独立复核通过${v.by ? `（${v.by}）` : ""}`),
        ...(v.by ? { by: v.by } : {}),
        verdict,
      });
    } else if (norm === "fail" || norm === "failed" || verdict === "不通过" || verdict === "未通过") {
      b.failing.push({
        taskId,
        kind: "peer_verification",
        summary: matrixClip(`独立复核未通过（${v.by ?? "复核者"}）：${verdict}`),
        ...(v.by ? { by: v.by } : {}),
        verdict,
      });
    } else {
      b.weak.push({
        taskId,
        kind: "peer_verification",
        summary: matrixClip(`独立复核结论：${verdict}${v.by ? `（${v.by}）` : ""}`),
        ...(v.by ? { by: v.by } : {}),
        verdict,
      });
    }
  }
  if (t.output?.trim()) {
    b.weak.push({ taskId, kind: "output", summary: matrixClip(`任务输出：${t.output}`, 120) });
  }
  for (const a of (t.artifacts ?? []).slice(0, 2)) {
    const parts = [a.type ? `[${a.type}]` : "", a.path ?? "", a.summary ?? ""].filter(Boolean).join(" ");
    if (parts) b.weak.push({ taskId, kind: "artifact", summary: matrixClip(`产物：${parts}`, 120) });
  }
  return b;
}

/**
 * 确定性验收矩阵：每条 acceptanceCriteria 对照任务证据给出 satisfied / unverified / blocked。
 * - satisfied 仅当存在结构化证据（隔离检查退出码 0 / 自报验证命令退出码 0 / 独立复核 pass）；
 * - 有失败证据（命令非零 / 复核未通过 / 关联任务 failed）→ blocked；
 * - 其余一律 unverified，绝不伪造满足；
 * - 通用默认验收项（opts.defaultCriteria）按全 flow 任务对照；其余按文本相关度匹配任务。
 */
export function buildAcceptanceMatrix(
  criteria: readonly string[],
  tasks: readonly AcceptanceMatrixTask[],
  opts?: { defaultCriteria?: readonly string[] },
): AcceptanceMatrix {
  const defaultSet = new Set(
    (opts?.defaultCriteria ?? DEFAULT_ACCEPTANCE_CRITERIA).map((c) => matrixCompact(c)),
  );
  const bucketsByTask = new Map<AcceptanceMatrixTask, TaskEvidenceBuckets>();
  for (const t of tasks) bucketsByTask.set(t, taskEvidenceBuckets(t));
  const items: AcceptanceMatrixItem[] = criteria.map((criterion, index) => {
    const generic = defaultSet.has(matrixCompact(criterion));
    const matched = generic
      ? [...tasks]
      : tasks.filter((t) => criterionMatchesTask(criterion, `${t.task ?? ""}\n${(t.output ?? "").slice(0, MATRIX_TEXT_SCAN_MAX)}`));
    if (matched.length === 0) {
      return { index, criterion, status: "unverified", evidence: [] };
    }
    const satisfying: AcceptanceEvidence[] = [];
    const failing: AcceptanceEvidence[] = [];
    const weak: AcceptanceEvidence[] = [];
    let anyFailed = false;
    for (const t of matched) {
      const b = bucketsByTask.get(t)!;
      if (t.status === "failed") anyFailed = true;
      satisfying.push(...b.satisfying);
      failing.push(...b.failing);
      weak.push(...b.weak);
    }
    const status: AcceptanceMatrixItem["status"] =
      anyFailed || failing.length > 0 ? "blocked" : satisfying.length > 0 ? "satisfied" : "unverified";
    const ordered =
      status === "satisfied"
        ? [...satisfying, ...weak]
        : status === "blocked"
          ? [...failing, ...satisfying, ...weak]
          : [...satisfying, ...weak];
    return { index, criterion, status, evidence: ordered.slice(0, MATRIX_EVIDENCE_MAX) };
  });
  const satisfied = items.filter((i) => i.status === "satisfied").length;
  const blocked = items.filter((i) => i.status === "blocked").length;
  return {
    total: items.length,
    satisfied,
    blocked,
    unverified: items.length - satisfied - blocked,
    items,
  };
}

export function resolveMemberByString(
  room: Room,
  raw: string,
): { sessionId: string; name: string } | undefined {
  const to = raw.replace(/^@/, "").trim();
  if (!to) return undefined;
  // 优先从 "name (id: xxx)" 中提取 id
  const idMatch = to.match(/id:\s*([^\s)]+)/);
  if (idMatch) {
    const member = room.members.find((m) => m.sessionId === idMatch[1]);
    if (member) return member;
  }
  // 精确 sessionId
  const byId = room.members.find((m) => m.sessionId === to);
  if (byId) return byId;
  // 精确名字（去重后）
  const byName = room.members.find((m) => m.name === to);
  if (byName) return byName;
  // 前缀/子串匹配，用于 agent 只写了名字一部分的场景
  const byPrefix = room.members.find(
    (m) => m.name.toLowerCase().startsWith(to.toLowerCase()),
  );
  if (byPrefix) return byPrefix;
  const byIncludes = room.members.find((m) => m.name.toLowerCase().includes(to.toLowerCase()));
  if (byIncludes) return byIncludes;
  // agent 回显统一展示名（成员名·agentType·origin）时按首段成员名兜底
  const base = to.split("·")[0]!;
  return base !== to ? room.members.find((m) => m.name === base) : undefined;
}

/** 从 worker 输出中提取定向求助/协作块：{"help":{...}} 或 {"collab":{"type":"clarify|review|handoff",...}} */
export function extractHelpRequest(
  output: string,
): { to: string; question: string; kind?: "clarify" | "review" | "handoff"; context?: string } | undefined {
  const candidates = [...new Set([...jsonCandidates(output, '"help"'), ...jsonCandidates(output, '"collab"')])];
  for (const raw of candidates) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const collab =
        typeof obj.collab === "object" && obj.collab !== null && !Array.isArray(obj.collab)
          ? (obj.collab as Record<string, unknown>)
          : undefined;
      if (collab) {
        const to = String(collab.to ?? "").trim();
        if (!to) continue;
        const question = String(collab.question ?? collab.ask ?? collab.request ?? collab.summary ?? "").trim();
        const rawKind = String(collab.type ?? collab.kind ?? "clarify").trim().toLowerCase();
        const kind = rawKind === "review" || rawKind === "handoff" || rawKind === "clarify" ? rawKind : "clarify";
        const context = typeof collab.context === "string" ? collab.context : undefined;
        if (!question && kind !== "handoff") continue;
        return { to, question: question || "移交任务", kind, ...(context ? { context } : {}) };
      }
      const help =
        typeof obj.help === "object" && obj.help !== null
          ? (obj.help as Record<string, unknown>)
          : obj.type === "help"
            ? obj
            : undefined;
      if (!help) continue;
      const question = String(help.question ?? help.q ?? "").trim();
      if (!question) continue;
      return { to: String(help.to ?? "").trim(), question };
    } catch {
      // 继续尝试下一个候选
    }
  }
  return undefined;
}

export { parseTasks, extractTaskResult };
export type { TaskArtifact, TaskResult };

export type IsolatedCheckResult = {
  status: "exited_zero" | "exited_nonzero" | "blocked" | "timed_out";
  runner: "bubblewrap";
  commandHash: string;
  snapshotHash?: string;
  exitCode?: number;
  stdoutHash?: string;
  stderrHash?: string;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
  startedAt: number;
  finishedAt: number;
  reason?: string;
  detail?: string;
};

const ISO_EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  ".gradle",
  "build",
  "dist",
  "target",
  ".ssh",
  ".aws",
]);
const ISO_MAX_FILE_BYTES = 5 * 1024 * 1024;
const ISO_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const ISO_MAX_FILES = 5000;
const ISO_STREAM_KEEP = 32 * 1024;
const ISO_TIMEOUT_MS = 30000;
const ISO_COMMAND_MAX = 256;

let isolatedCheckInFlight = false;

class IsoAbort extends Error {
  constructor(
    public readonly reason: string,
    public readonly detail?: string,
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
  }
}

function isoExcludedFile(name: string): boolean {
  return (
    name === ".env" ||
    name.startsWith(".env.") ||
    name === ".npmrc" ||
    name === ".pypirc" ||
    name.endsWith(".pem") ||
    name.endsWith(".key")
  );
}

function gitLsFiles(realCwd: string): string[] {
  try {
    const inside = execFileSync(
      "git",
      ["-c", "core.fsmonitor=false", "-C", realCwd, "rev-parse", "--is-inside-work-tree"],
      { encoding: "utf8", maxBuffer: 1024 * 1024 },
    ).trim();
    if (inside !== "true") throw new IsoAbort("snapshot_error");
    const out = execFileSync(
      "git",
      [
        "-c",
        "core.fsmonitor=false",
        "-C",
        realCwd,
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ".",
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    return out.toString("utf8").split("\0").filter(Boolean);
  } catch (e) {
    if (e instanceof IsoAbort) throw e;
    throw new IsoAbort("snapshot_error", String(e));
  }
}

export function snapshotWorkspace(srcRoot: string, dstRoot?: string): string {
  const seen = new Set<string>();
  const rels: string[] = [];
  for (const raw of gitLsFiles(srcRoot)) {
    if (!raw || path.isAbsolute(raw)) throw new IsoAbort("snapshot_error");
    if (raw.split("/").some((s) => s === "" || s === "..")) {
      throw new IsoAbort("snapshot_error");
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    rels.push(raw);
    if (rels.length > ISO_MAX_FILES) throw new IsoAbort("snapshot_limit");
  }
  rels.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const hash = createHash("sha256");
  const marker = (rel: string, tag: string): void => {
    hash.update(Buffer.from(rel, "utf8"));
    hash.update(Buffer.from([0]));
    hash.update(Buffer.from(tag, "utf8"));
    hash.update(Buffer.from([0]));
  };
  let total = 0;
  for (const rel of rels) {
    if (rel.split("/").some((s) => ISO_EXCLUDED_DIRS.has(s))) continue;
    if (isoExcludedFile(path.posix.basename(rel))) continue;
    const full = path.join(srcRoot, rel);
    let lst: fs.Stats;
    try {
      lst = fs.lstatSync(full);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        marker(rel, "DELETED");
        continue;
      }
      throw new IsoAbort("snapshot_error", String(e));
    }
    if (lst.isSymbolicLink()) {
      marker(rel, "SKIPPED_SYMLINK");
      continue;
    }
    if (!lst.isFile()) throw new IsoAbort("snapshot_error");
    const bytes = readSnapshotFile(full);
    total += bytes.length;
    if (total > ISO_MAX_TOTAL_BYTES) throw new IsoAbort("snapshot_limit");
    if (dstRoot !== undefined) {
      const dst = path.join(dstRoot, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, bytes);
    }
    hash.update(Buffer.from(rel, "utf8"));
    hash.update(Buffer.from([0]));
    hash.update(bytes);
    hash.update(Buffer.from([0]));
  }
  return hash.digest("hex");
}

export function workspaceSnapshotHash(realCwd: string): string | undefined {
  try {
    return snapshotWorkspace(realCwd);
  } catch {
    return undefined;
  }
}

/**
 * 廉价工作区指纹：递归 lstat 遍历（跳过 ISO_EXCLUDED_DIRS，.git 含在其中），
 * 不 spawn git、不读文件内容。与 snapshotWorkspace 的哈希输入同变——非忽略文件的
 * 增/删/改/类型变化都会失配；指纹只可能过度敏感（忽略文件变化多触发一次重算），方向安全。
 * 遍历超限或不可读返回 undefined（调用方退化为不复用缓存）。
 */
export function workspaceFingerprint(cwd: string): Map<string, string> | undefined {
  const fp = new Map<string, string>();
  const stack = [""];
  let count = 0;
  while (stack.length > 0) {
    const rel = stack.pop()!;
    const abs = rel ? path.join(cwd, rel) : cwd;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return undefined;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!ISO_EXCLUDED_DIRS.has(e.name)) stack.push(r);
        continue;
      }
      let st: fs.Stats;
      try {
        st = fs.lstatSync(path.join(abs, e.name));
      } catch {
        fp.set(r, "GONE");
        continue;
      }
      fp.set(
        r,
        `${st.mtimeMs}:${st.size}:${st.isSymbolicLink() ? "L" : st.isFile() ? "F" : "O"}`,
      );
      count++;
      if (count > ISO_MAX_FILES) return undefined;
    }
  }
  return fp;
}

function gitRepoLayout(realCwd: string): { repoName: string; relCwd: string } {
  try {
    const top = execFileSync(
      "git",
      ["-c", "core.fsmonitor=false", "-C", realCwd, "rev-parse", "--show-toplevel"],
      { encoding: "utf8", maxBuffer: 1024 * 1024 },
    ).trim();
    const repoName = path.basename(top);
    if (!/^[A-Za-z0-9._-]+$/.test(repoName) || repoName === "." || repoName === "..") {
      throw new IsoAbort("snapshot_error");
    }
    const rel = path.relative(top, realCwd);
    const segments = rel ? rel.split(path.sep) : [];
    if (
      path.isAbsolute(rel) ||
      segments.length > 16 ||
      segments.some((s) => s === "" || s === "." || s === "..")
    ) {
      throw new IsoAbort("snapshot_error");
    }
    return { repoName, relCwd: segments.join("/") };
  } catch (e) {
    if (e instanceof IsoAbort) throw e;
    throw new IsoAbort("snapshot_error");
  }
}

function readSnapshotFile(src: string): Buffer {
  const fd = fs.openSync(src, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new IsoAbort("snapshot_error");
    const chunks: Buffer[] = [];
    const buf = Buffer.alloc(64 * 1024);
    let got = 0;
    for (;;) {
      const n = fs.readSync(
        fd,
        buf,
        0,
        Math.min(buf.length, ISO_MAX_FILE_BYTES + 1 - got),
        null,
      );
      if (n === 0) break;
      got += n;
      if (got > ISO_MAX_FILE_BYTES) throw new IsoAbort("snapshot_limit");
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks);
  } finally {
    fs.closeSync(fd);
  }
}

export async function runIsolatedCheck(
  cwd: string,
  command: string,
  timeoutMs = ISO_TIMEOUT_MS,
): Promise<IsolatedCheckResult> {
  const startedAt = Date.now();
  const commandHash = sha256Hex(typeof command === "string" ? command.trim() : "");
  const finish = (
    status: IsolatedCheckResult["status"],
    extra: Partial<IsolatedCheckResult> = {},
  ): IsolatedCheckResult => ({
    status,
    runner: "bubblewrap",
    commandHash,
    startedAt,
    finishedAt: Date.now(),
    ...extra,
  });
  const blocked = (reason: string, detail?: string) =>
    finish("blocked", { reason, ...(detail ? { detail } : {}) });
  const trimmed = typeof command === "string" ? command.trim() : "";
  if (!trimmed || trimmed.length > ISO_COMMAND_MAX || /[\r\n]/.test(trimmed)) {
    return blocked("invalid_command");
  }
  if (isolatedCheckInFlight) return blocked("busy");
  if (process.platform !== "linux") return blocked("unavailable", `platform=${process.platform}`);
  const missingBin = [
    !fs.existsSync("/usr/bin/systemd-run") && "/usr/bin/systemd-run",
    !fs.existsSync("/usr/bin/bwrap") && "/usr/bin/bwrap",
  ].filter(Boolean).join(", ");
  if (missingBin) return blocked("unavailable", `missing=${missingBin}`);
  isolatedCheckInFlight = true;
  let snapshotDir: string | undefined;
  try {
    const realCwd = fs.realpathSync(cwd);
    if (!fs.statSync(realCwd).isDirectory()) throw new IsoAbort("snapshot_error");
    snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-hub-iso-"));
    fs.chmodSync(snapshotDir, 0o700);
    const layout = gitRepoLayout(realCwd);
    let snapshotHash: string;
    try {
      snapshotHash = snapshotWorkspace(realCwd, snapshotDir);
    } catch (e) {
      throw e instanceof IsoAbort ? e : new IsoAbort("snapshot_error");
    }
    const virtualCwd = `/workspace/${layout.repoName}${
      layout.relCwd ? `/${layout.relCwd}` : ""
    }`;
    // 沙箱内 PATH 固定 /usr/local/bin:/usr/bin:/bin；CI setup-node/nvm 等把 node 装在
    // /opt/hostedtoolcache 或用户目录时，需把当前 node 的 bin 目录只读挂进沙箱，
    // 否则经审批的 node 检查命令在隔离环境里找不到可执行文件（CI 实测 exit 127）
    const nodeBinDir = path.dirname(process.execPath);
    const nodeBinOnSandboxPath = ["/usr/bin", "/bin", "/usr/local/bin"].includes(nodeBinDir);
    const binds: string[] = ["--dir", `/workspace/${layout.repoName}`];
    if (!nodeBinOnSandboxPath) binds.push("--ro-bind", nodeBinDir, "/usr/local/bin");
    {
      let prefix = `/workspace/${layout.repoName}`;
      const segs = layout.relCwd ? layout.relCwd.split("/") : [];
      for (let i = 0; i < segs.length - 1; i++) {
        prefix += `/${segs[i]}`;
        binds.push("--dir", prefix);
      }
    }
    binds.push("--bind", snapshotDir, virtualCwd);
    try {
      const nm = path.join(realCwd, "node_modules");
      const lst = fs.lstatSync(nm);
      if (lst.isDirectory() && !lst.isSymbolicLink()) {
        binds.push("--ro-bind", nm, `${virtualCwd}/node_modules`);
      }
    } catch {}
    const outcome = await new Promise<{
      spawnError?: boolean;
      spawnErrorMessage?: string;
      code: number | null;
      timedOut: boolean;
      stdout: Buffer;
      stderr: Buffer;
      stdoutTruncated: boolean;
      stderrTruncated: boolean;
    }>((resolve) => {
      const child = spawn(
        "/usr/bin/systemd-run",
        [
          "--quiet",
          "--user",
          "--scope",
          "--property=MemoryMax=1073741824",
          "--property=TasksMax=64",
          "--property=CPUQuota=100%",
          "/usr/bin/bwrap",
          "--unshare-user",
          "--unshare-pid",
          "--unshare-net",
          "--unshare-ipc",
          "--unshare-uts",
          "--die-with-parent",
          "--new-session",
          "--clearenv",
          "--setenv",
          "PATH",
          "/usr/local/bin:/usr/bin:/bin",
          "--setenv",
          "HOME",
          "/tmp",
          "--ro-bind",
          "/usr",
          "/usr",
          "--ro-bind",
          "/bin",
          "/bin",
          "--ro-bind",
          "/lib",
          "/lib",
          "--ro-bind",
          "/lib64",
          "/lib64",
          "--proc",
          "/proc",
          "--dev",
          "/dev",
          "--tmpfs",
          "/tmp",
          "--tmpfs",
          "/workspace",
          ...binds,
          "--chdir",
          virtualCwd,
          "--",
          "/bin/sh",
          "-c",
          trimmed,
        ],
        {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            PATH: "/usr/local/bin:/usr/bin:/bin",
            HOME: "/tmp",
            XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? "",
          },
        },
      );
      let stdout: Buffer = Buffer.alloc(0);
      let stderr: Buffer = Buffer.alloc(0);
      let stdoutTruncated = false;
      let stderrTruncated = false;
      let timedOut = false;
      const append = (buf: Buffer, chunk: Buffer) => {
        const room = ISO_STREAM_KEEP - buf.length;
        const kept = room > 0 ? Buffer.concat([buf, chunk.subarray(0, room)]) : buf;
        return { buf: kept, truncated: chunk.length > Math.max(room, 0) };
      };
      child.stdout!.on("data", (chunk: Buffer) => {
        const r = append(stdout, chunk);
        stdout = r.buf;
        stdoutTruncated = stdoutTruncated || r.truncated;
      });
      child.stderr!.on("data", (chunk: Buffer) => {
        const r = append(stderr, chunk);
        stderr = r.buf;
        stderrTruncated = stderrTruncated || r.truncated;
      });
      const killTimer = setTimeout(() => {
        timedOut = true;
        try {
          process.kill(-child.pid!, "SIGTERM");
        } catch {}
        setTimeout(() => {
          try {
            process.kill(-child.pid!, "SIGKILL");
          } catch {}
        }, 800).unref();
      }, timeoutMs);
      child.on("error", (err) => {
        clearTimeout(killTimer);
        resolve({
          spawnError: true,
          spawnErrorMessage: String(err),
          code: null,
          timedOut,
          stdout,
          stderr,
          stdoutTruncated,
          stderrTruncated,
        });
      });
      child.on("close", (code) => {
        clearTimeout(killTimer);
        resolve({
          code,
          timedOut,
          stdout,
          stderr,
          stdoutTruncated,
          stderrTruncated,
        });
      });
    });
    if (outcome.spawnError) return blocked("start_failed", outcome.spawnErrorMessage);
    const shared = {
      snapshotHash,
      ...(outcome.stdout.length
        ? { stdoutHash: createHash("sha256").update(outcome.stdout).digest("hex") }
        : {}),
      ...(outcome.stderr.length
        ? { stderrHash: createHash("sha256").update(outcome.stderr).digest("hex") }
        : {}),
      ...(outcome.stdoutTruncated ? { stdoutTruncated: true } : {}),
      ...(outcome.stderrTruncated ? { stderrTruncated: true } : {}),
    };
    if (outcome.timedOut) {
      return finish("timed_out", {
        ...shared,
        ...(outcome.code !== null ? { exitCode: outcome.code } : {}),
      });
    }
    const code = outcome.code ?? 1;
    if (code !== 0) {
      const stderrText = outcome.stderr.toString("utf8");
      if (/bwrap:|systemd-run|Failed to (?:connect|start|create|allocate)/.test(stderrText)) {
        return blocked("start_failed", stderrText.slice(0, 500));
      }
      return finish("exited_nonzero", { ...shared, exitCode: code });
    }
    return finish("exited_zero", { ...shared, exitCode: 0 });
  } catch (e) {
    if (e instanceof IsoAbort) return blocked(e.reason, e.detail);
    return blocked("snapshot_error", String(e));
  } finally {
    if (snapshotDir) {
      try {
        fs.rmSync(snapshotDir, { recursive: true, force: true });
      } catch {}
    }
    isolatedCheckInFlight = false;
  }
}
// conductor-dispatch: verified by agent-hub
// t2: 在 t1 确定的文件末尾追加此注释，标记子任务 t2 已完成
