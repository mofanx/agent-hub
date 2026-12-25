import { randomUUID } from "node:crypto";
import * as acp from "@agentclientprotocol/sdk";
import type { Stream } from "@agentclientprotocol/sdk";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { logWarn } from "./logger.js";
import { CompactionTracker, type CompactionEvent } from "./compaction.js";
import {
  ALLOW_OPTION_RE,
  ALWAYS_OPTION_RE,
  HUB_OPT_ALWAYS_SESSION,
  HUB_OPT_ALWAYS_TOOL,
  HUB_OPT_TASK,
  REJECT_OPTION_RE,
  TASK_OPTION_RE,
} from "./decision.js";
import { safetyFloorVerdict } from "./safety-floor.js";
import { goalUpdate, type GoalSnapshot } from "./native-goal.js";
import type { AgentCaps } from "./agent-defs.js";

/** prompt 发送可选参数：busy 时是否允许入 agent 层队列、ACK 看门狗预算覆盖 */
export type PromptOpts = {
  attachmentCurrent?: () => boolean;
  queueIfBusy?: boolean;
  ackTimeoutMs?: number;
  /**
   * ACK 预算到点行为：kill=判死回收（默认）；extend=降级转 stall 预算继续等——
   * "后端慢但活着"的回合不该在 ACK 点处决，真卡死由 stall 预算兜底（如 auto 决策回合）
   */
  ackTimeoutAction?: "kill" | "extend";
  /** mid-turn 静默预算 per-call 覆盖（如 auto 决策回合放宽）：未设走全局 turnStallTimeoutMs */
  stallMs?: number;
  /** 编排控制回合标记（compact）：房间层据此隔离 stale/flow/blackboard 语义 */
  control?: "compact";
};

export function isSessionBusyError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("session busy");
}

export type TokenUsage = {
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
};

export type ContextUsage = {
  used: number;
  size: number;
  cost?: { amount: number; currency: string } | null;
};

export type PromptDoneParams = {
  sessionId: string;
  stopReason: string;
  output: string;
  internalOutput?: string;
  usage?: TokenUsage;
};

export type ElicitationValue = string | number | boolean | string[];

export type ElicitationField = {
  name: string;
  label: string;
  type: "string" | "number" | "integer" | "boolean" | "array";
  required: boolean;
  description?: string;
  options?: { value: string; label: string }[];
  defaultValue?: ElicitationValue;
};

export type HubEvent =
  | { method: "gateway.config"; params: { gateways: Array<{ url: string; gatewayToken?: string; hubId: string; publicToken: string; publicUrl: string }>; configured?: boolean } }
  | { method: "session.goal"; params: { sessionId: string; goal: GoalSnapshot | null; roomId?: string } }
  | { method: "session.update"; params: { sessionId: string; update: unknown } }
  | { method: "session.generating"; params: { sessionId: string; stoppable: boolean } }
  | { method: "session.usage"; params: { sessionId: string; usage: ContextUsage } }
  | {
      method: "session.compaction";
      params: {
        sessionId: string;
        compactionId: string;
        status: string;
        source: string;
        terminal: boolean;
        inferred?: boolean;
        summary?: string;
        error?: string;
      };
    }
  | { method: "session.compactionHold"; params: { sessionId: string; active: boolean } }
  | {
      method: "prompt.done";
      params: PromptDoneParams;
    }
  | {
      method: "prompt.error";
      params: {
        sessionId: string;
        message: string;
        /** 失败阶段归因（客户端按 code 渲染建议动作）：ack=首输出前超时，stall=有输出后静默，transport=断连/传输，cancel=用户取消 */
        stage?: "ack" | "stall" | "transport" | "cancel";
        idleMs?: number;
      };
    }
  | {
      method: "elicitation.request";
      params: {
        requestId: string;
        sessionId: string;
        message: string;
        fields: ElicitationField[];
      };
    }
  | {
      method: "permission.request";
      params: {
        requestId: string;
        sessionId: string;
        toolCall: unknown;
        options: { optionId: string; name: string; kind: string }[];
      };
    }
  | {
      /** 决策卡协议：permission/elicitation 发起（hub 内部消费，不直接广播客户端） */
      method: "decision.request";
      params: {
        requestId: string;
        sessionId: string;
        type: "permission" | "elicitation";
        title: string;
        options: { id: string; label: string; kind?: string }[];
        toolCall?: unknown;
        fields?: unknown;
        message?: string;
        grantKey?: string;
        grantScope?: "task" | "always";
        auto?: boolean;
        autoOptionId?: string;
      };
    }
  | {
      method: "decision.resolve";
      params: {
        requestId: string;
        outcome: "answered" | "expired" | "revoked";
        optionId?: string;
        action?: string;
      };
    }
  | {
      method: "member.status";
      params: {
        scope: "room" | "session";
        id: string;
        member: string;
        status: "online" | "generating" | "offline";
      };
    }
  | {
      /** 远端配额上报扩散：hub.quotaReport / worker 控制帧被接受后广播 */
      method: "member.quota";
      params: {
        scope: "connection" | "session";
        connectionId?: string | undefined;
        connectionIds?: string[] | undefined;
        sessionId?: string | undefined;
        quota: unknown;
        updatedAt: number;
      };
    }
  | { method: "room.notice"; params: { roomId: string; message: string } }
  | { method: "session.notice"; params: { sessionId: string; message: string } }
  | { method: "session.stall"; params: { sessionId: string; idleMs: number } }
  | { method: "room.process"; params: { roomId: string; entry: { id: number; at: number; kind: string; author: string; text: string; clientMessageId?: string; missionId?: string } } }
  | { method: "session.entry"; params: { scope: "session"; id: string; entry: { id: number; at: number; kind: string; author: string; text: string; clientMessageId?: string; missionId?: string } } }
  | { method: "room.artifact"; params: { roomId: string; artifact?: unknown } }
  | { method: "session.artifact"; params: { sessionId: string } }
  | { method: "room.blackboardUpdate"; params: { roomId: string; blackboard: { id: string; from: string; text: string; detail: string; at: number }[] } }
  | { method: "file.update"; params: { roomId?: string; sessionId?: string; path: string; op: "delete" | "rename"; from?: string; to?: string } }
  | { method: "agent.status"; params: { status: string; detail?: string } }
  | { method: "task.update"; params: { tasks: unknown[] } };

type PermissionOption = { optionId: string; name: string; kind: string };

export type PermissionRequestParams = {
  sessionId: string;
  toolCall: unknown;
  options: PermissionOption[];
};

function firstString(...vals: unknown[]): string | undefined {
  for (const v of vals) {
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

/**
 * session/request_permission 的宽容解析：替代 SDK zod 严格校验（kind 限定
 * 四值字面量，任何结构偏差都会被 invalidParams 直接打回，决策卡永远到不了
 * 客户端）。接受 optionId/id、name/label、kind/type 字段别名，过滤无
 * optionId 的选项；输出恒为安全结构（options 可为空数组，由 handler 兜底）。
 */
export function normalizePermissionParams(raw: unknown): PermissionRequestParams {
  const p =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const rawOptions = Array.isArray(p.options) ? p.options : [];
  const options: PermissionOption[] = [];
  for (const item of rawOptions) {
    if (typeof item !== "object" || item === null) continue;
    const o = item as Record<string, unknown>;
    const optionId = firstString(o.optionId, o.id);
    if (!optionId) continue;
    options.push({
      optionId,
      name: firstString(o.name, o.label) ?? optionId,
      kind: firstString(o.kind, o.type) ?? "",
    });
  }
  if (rawOptions.length > 0 && options.length === 0) {
    logWarn(
      "permission",
      `normalizePermissionParams: all ${rawOptions.length} options dropped (missing optionId)`,
    );
  }
  const sessionId = firstString(p.sessionId) ?? "";
  if (!sessionId) {
    logWarn("permission", "normalizePermissionParams: empty sessionId");
  }
  return {
    sessionId,
    toolCall: p.toolCall,
    options,
  };
}

// 拒绝/允许/始终语义匹配统一走 decision.ts 的共享正则（中英文兼容）

/** 优先选明确的拒绝类选项（kind/name 正则），无则由调用方决定兜底 */
function rejectOptionOf(options: PermissionOption[]): PermissionOption | undefined {
  return options.find(
    (o) => REJECT_OPTION_RE.test(o.kind) || REJECT_OPTION_RE.test(o.name),
  );
}

type SessionEntry = {
  cwd: string;
  name: string;
  busy: boolean;
  stoppable: boolean;
  turnText: string;
  loading?: boolean | undefined;
  turnGotUpdate?: boolean;
  /** 回合内最后一次活跃时点（update/agent→hub 请求），静默看门狗据此计时 */
  lastActivityAt?: number;
  watchdog?: ReturnType<typeof setTimeout> | undefined;
  /**
   * prompt.done 宽限窗内待执行的定稿：ACP 响应已到但尾包 session/update
   * 可能仍在路上（dsh-acp whenIdle 结算不等待通知写盘），期间 busy 保持
   * true 继续累积 turnText，宽限到期或新操作到来时按已累积文本定稿。
   */
  pendingSettle?: {
    timer: ReturnType<typeof setTimeout>;
    stopReason: string;
    usage?: TokenUsage | undefined;
  } | undefined;
  /** 回合代际：每 prompt/cancel 递增，过期 settle 一律丢弃 */
  turnEpoch?: number;
  /** 本回合是否已发过一次 session.stall 进度提示（每回合至多一条） */
  stallNotified?: boolean;
  /** ACK 预算耗尽后已降级转 stall 预算继续等（ackTimeoutAction:"extend" 生效后置位） */
  ackExtended?: boolean;
  /** stall 判疑已告警并处于回收宽限期（宽限内再静默才杀） */
  stallWarned?: boolean;
  activeToolIds?: Set<string> | undefined;
  /** mid-turn 插话在途请求：主回合定稿前须等其全部 settle */
  steerInFlight?: Set<Promise<unknown>> | undefined;
  /** 最近一次成功 steer 响应的 stopReason（主回合出错时兜底定稿用） */
  lastSteerStopReason?: string | undefined;
};

type CompactionHold = {
  phase: "awaiting_turn" | "awaiting_notice" | "in_progress";
  noticeTimer?: ReturnType<typeof setTimeout> | undefined;
  fallbackTimer?: ReturnType<typeof setTimeout> | undefined;
};

function isRawCompactPrompt(prompt: Array<Record<string, unknown>>): boolean {
  return prompt.length === 1 && prompt[0]?.type === "text" && String(prompt[0].text ?? "").trim() === "/compact";
}

export function stripLoneSurrogates(s: string): string {
  return s.replace(
    /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g,
    (m) => (m.length === 2 ? m : "\uFFFD"),
  );
}

// 默认收紧为 60s：超时路径 fail-closed（只选明确 reject 否则 cancelled），慢响应会话用 HUB_PERMISSION_TIMEOUT_MS 调大
let permissionTimeoutMs = Number(process.env.HUB_PERMISSION_TIMEOUT_MS ?? 60_000);

export function setPermissionTimeoutMs(v: number): void {
  permissionTimeoutMs = v;
}

export function getPermissionTimeoutMs(): number {
  return permissionTimeoutMs;
}
let promptAckTimeoutMs = Number(process.env.HUB_PROMPT_ACK_TIMEOUT_MS ?? 180_000);

export function setPromptAckTimeoutMs(v: number): void {
  promptAckTimeoutMs = v;
}
/** mid-turn 静默看门狗预算（ms）：回合收到过输出后连续静默超此时长判 stalled；<=0 关闭；env HUB_TURN_STALL_MS 覆盖 */
let turnStallTimeoutMs = Number(process.env.HUB_TURN_STALL_MS ?? 300_000);

export function setTurnStallTimeoutMs(v: number): void {
  turnStallTimeoutMs = v;
}
/** 静默进度提示阈值（ms）：busy 无输出超此时长先吐一条 session.stall 预期管理提示（不杀回合）；<=0 关闭；env HUB_STALL_NOTICE_MS 覆盖 */
let stallNoticeMs = Number(process.env.HUB_STALL_NOTICE_MS ?? 60_000);
export function setStallNoticeMs(v: number): void {
  stallNoticeMs = v;
}
/** stall 判疑后回收宽限（ms）：超 stall 预算先发 session.stall 告警并宽限此时长，仍静默才真杀——防 gradle 构建等合法长静默被 180s 误杀；<=0 关闭宽限（旧行为直杀）；env HUB_TURN_DEAD_GRACE_MS 覆盖 */
let turnDeadGraceMs = Number(process.env.HUB_TURN_DEAD_GRACE_MS ?? 300_000);

export function setTurnDeadGraceMs(v: number): void {
  turnDeadGraceMs = v;
}
/** prompt.done 定稿宽限窗（ms）：<=0 关闭；env HUB_TURN_SETTLE_GRACE_MS 覆盖 */
let turnSettleGraceMs = Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100);

export function setTurnSettleGraceMs(v: number): void {
  turnSettleGraceMs = v;
}
/** 手动 /compact end_turn 后等待首个压缩 notice 的宽限：无 notice 说明后端未异步压缩或不支持事件 */
let compactionNoticeGraceMs = Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000);

export function setCompactionNoticeGraceMs(v: number): void {
  compactionNoticeGraceMs = v;
}
/** 手动 /compact 防撞窗口硬兜底：terminal 丢失时不得永久阻塞会话 */
let compactionHoldTimeoutMs = Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000);

export function setCompactionHoldTimeoutMs(v: number): void {
  compactionHoldTimeoutMs = v;
}
const ELICITATION_TIMEOUT_MS = 600_000;
/** 内容型 update：非 busy 到达视为僵尸残片丢弃；busy 到达同时是"首输出"证据 */
const TURN_CONTENT_KINDS = new Set([
  "agent_message_chunk",
  "agent_message",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);
/** 活动型 update：非 busy 不丢弃（会话级状态，非回合残片）；busy 到达刷新活跃防 stall 误判，
 *  但不作"首输出"证据（压缩事件不是回合内容输出） */
const TURN_ACTIVITY_KINDS = new Set([
  "compaction_update",
  "compaction_summary_chunk",
  "session_info_update",
]);
const OUTPUT_CAPTURE_LEN = 800;
const AUTH_REQUIRED_CODE = acp.RequestError.authRequired().code;
const METHOD_NOT_FOUND_CODE = -32601;

/**
 * permission bypass 持久化：用户在客户端的显式选择优先于 env 初值——
 * env（HUB_PERMISSION_BYPASS）只在无持久化记录时作首次默认值，
 * 否则重启后用户已关闭的 bypass 会被 env 静默拉回开，表现为"开关不生效"。
 * HUB_CONFIG_DIR 可覆盖配置目录（测试用）。
 */
function bypassPrefPath(): string {
  const dir = process.env.HUB_CONFIG_DIR ?? path.join(homedir(), ".config/agent-hub");
  return path.join(dir, "permission-bypass.json");
}

function loadPersistedBypass(): boolean | null {
  try {
    const raw = JSON.parse(fs.readFileSync(bypassPrefPath(), "utf8"));
    if (typeof raw?.bypass === "boolean") return raw.bypass;
  } catch {
    // 文件不存在或损坏时按无记录处理
  }
  return null;
}

let permissionBypass =
  loadPersistedBypass() ?? process.env.HUB_PERMISSION_BYPASS === "1";

function persistBypass(v: boolean): void {
  try {
    const p = bypassPrefPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ bypass: v, updatedAt: Date.now() }, null, 2));
  } catch (err) {
    logWarn("config", `persist permission bypass failed: ${String(err)}`);
  }
}

export function sliceTextFile(
  content: string,
  line?: number | null,
  limit?: number | null,
): string {
  if (line == null && limit == null) return content;
  const start = Math.max(1, Math.floor(line ?? 1)) - 1;
  const lines = content.split("\n");
  const count = limit == null ? lines.length : Math.max(0, Math.floor(limit));
  return lines.slice(start, start + count).join("\n");
}

const FILE_READ_CHUNK_BYTES = 64 * 1024;

/**
 * 有界区间读取：line/limit 与 sliceTextFile 语义一致，但只按需扫描文件：
 * limit 已知时收集够行数即停止，不再读文件尾部；峰值内存与返回内容同级，
 * 而非整文件 + 全行数组。
 */
export function readTextFileRange(
  target: string,
  line?: number | null,
  limit?: number | null,
): string {
  const start = Math.max(1, Math.floor(line ?? 1));
  const count = limit == null ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(limit));
  if (count <= 0) return "";
  const fd = fs.openSync(target, "r");
  try {
    const decoder = new StringDecoder("utf-8");
    const buf = Buffer.alloc(FILE_READ_CHUNK_BYTES);
    const out: string[] = [];
    let curLine = 1;
    let carry = "";
    let done = false;
    while (!done) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      const text = n > 0 ? carry + decoder.write(buf.subarray(0, n)) : carry + decoder.end();
      const lines = text.split("\n");
      if (n === 0) {
        for (const l of lines) {
          if (curLine >= start) out.push(l);
          curLine++;
          if (out.length >= count) break;
        }
        break;
      }
      carry = lines.pop() ?? "";
      for (const l of lines) {
        if (curLine >= start) out.push(l);
        curLine++;
        if (out.length >= count) {
          done = true;
          break;
        }
      }
    }
    return out.join("\n");
  } finally {
    fs.closeSync(fd);
  }
}

function enumOptions(list: unknown): { value: string; label: string }[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const opts = list
    .filter((v): v is string => typeof v === "string")
    .map((v) => ({ value: v, label: v }));
  return opts.length ? opts : undefined;
}

function titledOptions(list: unknown): { value: string; label: string }[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const opts: { value: string; label: string }[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.const !== "string") continue;
    opts.push({
      value: o.const,
      label: typeof o.title === "string" && o.title ? o.title : o.const,
    });
  }
  return opts.length ? opts : undefined;
}

export function normalizeElicitationFields(schema: acp.ElicitationSchema): ElicitationField[] {
  const required = new Set(schema.required ?? []);
  const fields: ElicitationField[] = [];
  for (const [name, prop] of Object.entries(schema.properties ?? {})) {
    const p = prop as Record<string, unknown>;
    const type = p.type;
    if (type !== "string" && type !== "number" && type !== "integer" && type !== "boolean" && type !== "array") continue;
    const field: ElicitationField = {
      name,
      label: typeof p.title === "string" && p.title ? p.title : name,
      type,
      required: required.has(name),
    };
    if (typeof p.description === "string" && p.description) field.description = p.description;
    if (type === "string") {
      const opts = titledOptions(p.oneOf) ?? enumOptions(p.enum);
      if (opts) field.options = opts;
      if (typeof p.default === "string") field.defaultValue = p.default;
    } else if (type === "number" || type === "integer") {
      if (typeof p.default === "number") field.defaultValue = p.default;
    } else if (type === "boolean") {
      if (typeof p.default === "boolean") field.defaultValue = p.default;
    } else {
      const items = (p.items ?? {}) as Record<string, unknown>;
      const opts =
        titledOptions(items.anyOf) ?? titledOptions(items.oneOf) ?? enumOptions(items.enum);
      if (opts) field.options = opts;
      if (Array.isArray(p.default) && p.default.every((v) => typeof v === "string")) {
        field.defaultValue = p.default as string[];
      }
    }
    fields.push(field);
  }
  return fields;
}

export function createPromptDoneParams(
  sessionId: string,
  stopReason: string,
  internalOutput: string,
  usage?: TokenUsage,
): PromptDoneParams {
  const params: PromptDoneParams = {
    sessionId,
    stopReason,
    output: internalOutput.slice(-OUTPUT_CAPTURE_LEN),
    internalOutput,
  };
  if (usage) params.usage = usage;
  return params;
}

export function promptDoneInternalOutput(params: PromptDoneParams): string {
  return params.internalOutput ?? params.output;
}

export function toPublicHubEvent(event: HubEvent): HubEvent {
  if (event.method !== "prompt.done" || event.params.internalOutput === undefined) return event;
  const { internalOutput: _internalOutput, ...params } = event.params;
  return { method: "prompt.done", params };
}

export function getPermissionBypass(): boolean {
  return permissionBypass;
}

export function setPermissionBypass(v: boolean): void {
  permissionBypass = v;
}

/** 用户显式切换（RPC 路径）时持久化；测试/内部 setPermissionBypass 不落盘 */
export function persistPermissionBypass(): void {
  persistBypass(permissionBypass);
}

/**
 * permission 授权键：toolCall 的 kind + name/title 首行。
 * 同类请求（同 kind 同工具名）命中 always/task 授权时自动放行。
 */
export function permissionKeyOf(toolCall: unknown): string {
  const o =
    typeof toolCall === "object" && toolCall !== null
      ? (toolCall as Record<string, unknown>)
      : {};
  const kind = typeof o.kind === "string" && o.kind ? o.kind : "other";
  const name =
    typeof o.name === "string" && o.name
      ? o.name
      : typeof o.title === "string" && o.title
        ? o.title.split("\n")[0]!.slice(0, 80)
        : "";
  return name ? `${kind}:${name}` : kind;
}

export function permissionTitleOf(toolCall: unknown): string {
  const o =
    typeof toolCall === "object" && toolCall !== null
      ? (toolCall as Record<string, unknown>)
      : {};
  if (typeof o.title === "string" && o.title) return o.title;
  if (typeof o.name === "string" && o.name) return o.name;
  if (typeof o.kind === "string" && o.kind) return o.kind;
  return "permission";
}

export type PermissionGrantScope = "task" | "always";

export function findAutoAllowOption(options: PermissionOption[]): PermissionOption | undefined {
  // 优先“始终允许”，让 agent 自己下次不再询问
  const always = options.find(
    (o) =>
      (ALWAYS_OPTION_RE.test(o.name) || ALWAYS_OPTION_RE.test(o.kind)) &&
      !REJECT_OPTION_RE.test(o.name) && !REJECT_OPTION_RE.test(o.kind),
  );
  if (always) return always;
  // 退而求其次选择任意“允许”选项（排除「不允许」等否定式误匹配）
  const allow = options.find(
    (o) =>
      (ALLOW_OPTION_RE.test(o.name) || ALLOW_OPTION_RE.test(o.kind)) &&
      !REJECT_OPTION_RE.test(o.name) && !REJECT_OPTION_RE.test(o.kind),
  );
  if (allow) return allow;
  // 最后兜底：选择第一个非 reject/deny/block 的选项
  return options.find(
    (o) => !REJECT_OPTION_RE.test(o.kind) && !REJECT_OPTION_RE.test(o.name),
  );
}

export class AcpAgent {
  private conn: acp.ClientConnection | null = null;
  private ctx: acp.ClientContext | null = null;
  private sessions = new Map<string, SessionEntry>();
  private readonly contextUsage = new Map<string, ContextUsage>();
  private readonly compactions = new CompactionTracker();
  private readonly compactionHolds = new Map<string, CompactionHold>();
  private readonly sessionAvailableCommands = new Map<string, Set<string>>();
  private supportsSteering = false;
  /** goal 快照缓存（纯观测）：重启即空——天然满足重启降级为 unknown */
  private nativeGoals = new Map<string, GoalSnapshot | null>();

  getNativeGoal(sessionId: string): GoalSnapshot | null | undefined {
    const goal = this.nativeGoals.get(sessionId);
    return this.ready && goal ? { ...goal } : this.ready ? goal : undefined;
  }

  /** 纯存储+emit：观测快照无 owner/watchdog/turn 逻辑；cleared 与显式 null 同义归一为空 */
  private recordNativeGoal(sessionId: string, goal: GoalSnapshot | null): void {
    const normalized = goal && goal.status === "cleared" ? null : goal;
    const previous = this.nativeGoals.get(sessionId);
    this.nativeGoals.set(sessionId, normalized);
    if (JSON.stringify(previous) !== JSON.stringify(normalized))
      this.emit({ method: "session.goal", params: { sessionId, goal: normalized } });
  }

  /** 压缩进行中（权威信号跟踪，非推断）：防撞窗口/派发避让的查询面 */
  isCompactionActive(sessionId: string): boolean {
    return this.compactions.isCompactionActive(sessionId);
  }

  hasAvailableCommand(sessionId: string, command: string): boolean {
    return this.sessionAvailableCommands.get(sessionId)?.has(command) ?? false;
  }

  private recordAvailableCommands(sessionId: string, commands: unknown[]): void {
    const names = new Set<string>();
    for (const raw of commands) {
      const name = typeof raw === "object" && raw !== null
        ? String((raw as Record<string, unknown>).name ?? "").trim().replace(/^\//, "").toLowerCase()
        : "";
      if (name) names.add(name);
    }
    this.sessionAvailableCommands.set(sessionId, names);
  }

  private clearCompactionHoldTimers(hold: CompactionHold): void {
    if (hold.noticeTimer) clearTimeout(hold.noticeTimer);
    if (hold.fallbackTimer) clearTimeout(hold.fallbackTimer);
    hold.noticeTimer = undefined;
    hold.fallbackTimer = undefined;
  }

  private releaseCompactionHold(sessionId: string, drain = true): boolean {
    const hold = this.compactionHolds.get(sessionId);
    if (!hold) return false;
    this.clearCompactionHoldTimers(hold);
    this.compactionHolds.delete(sessionId);
    if (drain) this.drainFollowUps(sessionId);
    this.emit({ method: "session.compactionHold", params: { sessionId, active: false } });
    return true;
  }

  private armCompactionHold(sessionId: string): void {
    this.releaseCompactionHold(sessionId, false);
    const hold: CompactionHold = { phase: "awaiting_turn" };
    if (compactionHoldTimeoutMs > 0) {
      hold.fallbackTimer = setTimeout(() => {
        this.releaseCompactionHold(sessionId);
      }, compactionHoldTimeoutMs);
      hold.fallbackTimer.unref?.();
    }
    this.compactionHolds.set(sessionId, hold);
    this.emit({ method: "session.compactionHold", params: { sessionId, active: true } });
  }

  private noteCompactionHoldProgress(sessionId: string): void {
    const hold = this.compactionHolds.get(sessionId);
    if (!hold) return;
    hold.phase = "in_progress";
    if (hold.noticeTimer) {
      clearTimeout(hold.noticeTimer);
      hold.noticeTimer = undefined;
    }
  }

  private noteCompactTurnFinished(sessionId: string): void {
    const hold = this.compactionHolds.get(sessionId);
    if (!hold || hold.phase !== "awaiting_turn") return;
    hold.phase = "awaiting_notice";
    if (compactionNoticeGraceMs >= 0) {
      hold.noticeTimer = setTimeout(() => {
        const cur = this.compactionHolds.get(sessionId);
        if (cur === hold && cur.phase === "awaiting_notice") this.releaseCompactionHold(sessionId);
      }, compactionNoticeGraceMs);
      hold.noticeTimer.unref?.();
    }
  }

  getContextUsage(sessionId: string): ContextUsage | undefined {
    const usage = this.contextUsage.get(sessionId);
    return usage ? { ...usage, ...(usage.cost ? { cost: { ...usage.cost } } : {}) } : undefined;
  }
  private pendingPermissions = new Map<
    string,
    { sessionId: string; optionIds: Set<string>; respond: (optionId: string, outcome?: "answered" | "expired" | "revoked", displayOptionId?: string) => void }
  >();
  private pendingElicitations = new Map<
    string,
    { sessionId: string; respond: (resp: acp.CreateElicitationResponse, outcome?: "answered" | "expired" | "revoked") => void }
  >();
  /** 决策卡授权登记：sessionId → grantKey → scope（always 持久，task 随回合结束清除） */
  private permissionGrants = new Map<string, Map<string, PermissionGrantScope>>();
  private starting: Promise<void> | null = null;
  private ready = false;
  private authMethods: acp.AuthMethod[] = [];
  private authInFlight: Promise<void> | null = null;
  private authEpoch = 0;
  private authFailedError: { epoch: number; err: unknown } | null = null;
  private startError: Error | null = null;
  private readonly authHandledErrors = new WeakSet<object>();
  private cachedConfigOptions: unknown[] | null = null;
  private sessionConfigOptions = new Map<string, unknown[]>();
  private supportsSessionFork = false;
  private promptCaps: AgentCaps = {};
  private supportsMidTurnPrompts = false;
  private supportsSessionClose = false;
  private resumeUnsupported = false;
  private resumeSupported = false;
  /** steer-queue：busy 时 followUp FIFO（上限 5，溢出丢弃），finishTurn 后合并为单 turn drain */
  private followUps = new Map<string, Array<Record<string, unknown>[]>>();
  private readonly followUpLimit = 5;

  private promptOnceWaiters = new Map<
    string,
    {
      resolve: (v: { output: string; stopReason: string }) => void;
      reject: (e: Error) => void;
    }
  >();

  constructor(
    private readonly name: string,
    private readonly stream: Stream,
    private readonly emit: (event: HubEvent) => void,
    private readonly onClose?: () => void,
    private readonly process?: ChildProcess,
    private readonly onTurnEnd?: (
      sessionId: string,
      text: string,
      status: "done" | "interrupted",
    ) => void,
    private readonly onFileWrite?: (sessionId: string, relPath: string, existed: boolean, content?: string) => void,
    private readonly onToolCall?: (sessionId: string, kind: string, title: string, paths: string[]) => void,
    private readonly localDevinAuth = false,
    private readonly onTurnProgress?: (sessionId: string, fullText: string) => void,
    private readonly capsBase?: AgentCaps,
  ) {}

  get isReady(): boolean {
    return this.ready;
  }

  /**
   * 能力契约（渲染契约）：静态种子 ∪ initialize 实测——probe 为主。
   * 未协商时仅返回静态种子；已协商时 fork/close/steer/midTurn 以实测为准，
   * resume 双向实测：resumeUnsupported 单向锁存收窄，resumeSupported 正向放宽静态声明。
   * 仅约束客户端 UI 可见性与空态；hub 行为判定仍走实例字段，不读此方法。
   */
  caps(): AgentCaps {
    const base = this.capsBase;
    if (!this.ready) return base ? { ...base } : {};
    return {
      ...base,
      ...this.promptCaps,
      fork: this.supportsSessionFork,
      close: this.supportsSessionClose,
      steer: this.supportsSteering,
      midTurn: this.supportsMidTurnPrompts,
      ...(this.resumeUnsupported
        ? { resume: false }
        : this.resumeSupported || base?.resume !== undefined
          ? { resume: this.resumeSupported || base?.resume === true }
          : {}),
    };
  }

  close(): void {
    this.conn?.close();
    if (this.process && this.process.exitCode === null) {
      this.process.kill();
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.ready) return;
    if (this.startError) throw this.startError;
    if (!this.starting) {
      this.starting = this.start()
        .catch((e) => {
          this.startError = e instanceof Error ? e : new Error(String(e));
          throw this.startError;
        })
        .finally(() => {
          this.starting = null;
        });
    }
    return this.starting;
  }

  private async start(): Promise<void> {
    this.emit({ method: "agent.status", params: { status: "starting" } });

    const app = acp
      .client({ name: "agent-hub" })
      // 自定义宽容 parser 替代 SDK zod 校验：dsh 等 agent 发送非标准
      // options/kind 结构时不再被 invalidParams 打回（决策卡缺席的假死）
      .onRequest(
        acp.methods.client.session.requestPermission,
        normalizePermissionParams,
        (ctx) => this.handlePermission(ctx.params),
      )
      .onRequest(acp.methods.client.fs.readTextFile, (ctx) =>
        this.handleReadTextFile(ctx.params),
      )
      .onRequest(acp.methods.client.fs.writeTextFile, (ctx) =>
        this.handleWriteTextFile(ctx.params),
      )
      .onRequest(acp.methods.client.elicitation.create, (ctx) =>
        this.handleElicitation(ctx.params),
      )
      .onNotification(acp.methods.client.session.update, (ctx) =>
        this.routeUpdate(ctx.params),
      )
      // devin vendor 压缩通道（probe 实证：即使声明标准 capability，devin 3000.16 仍只发私有扩展通知）
      .onNotification("_cognition.ai/compaction", (p) => p, (ctx) => {
        const params = ctx.params as { sessionId?: unknown } | undefined;
        const sessionId = typeof params?.sessionId === "string" ? params.sessionId : undefined;
        if (!sessionId) return;
        for (const ev of this.compactions.ingestVendor(sessionId, params)) {
          this.emitCompaction(ev);
        }
      });

    this.conn = app.connect(this.stream);
    this.ctx = this.conn.agent;

    this.conn.closed
      .then(() => this.onDisconnected())
      .catch(() => this.onDisconnected());

    const init = await this.ctx.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: {
        fs: {
          readTextFile: true,
          writeTextFile: true,
        },
        session: { configOptions: { boolean: {} }, compaction: {} },
        elicitation: { form: {} },
        _meta: { jetbrains: { air: { version: 1, capabilities: [] } } },
      },
      clientInfo: { name: "agent-hub", version: "0.9.0" },
    });
    console.log(`[agent] ${this.name} initialized:`, JSON.stringify(init));
    this.supportsSessionFork = init.agentCapabilities?.sessionCapabilities?.fork != null;
    const promptCaps = init.agentCapabilities?.promptCapabilities;
    this.promptCaps = {
      image: promptCaps?.image === true,
      embeddedContext: promptCaps?.embeddedContext === true,
    };
    this.supportsMidTurnPrompts =
      (init.agentCapabilities?._meta as Record<string, unknown> | undefined)?.["cognition.ai/midTurnPrompts"] === true;
    this.supportsSessionClose = init.agentCapabilities?.sessionCapabilities?.close != null;
    this.supportsSteering = (init._meta?.steering as { supported?: unknown } | undefined)?.supported === true;
    this.authMethods = init.authMethods ?? [];

    // 不做 eager authenticate：devin CLI 自身复用持久化登录态，凭证有效时
    // 任何 authenticate 调用都会无意义地弹出浏览器登录页。统一走懒认证——
    // 仅当请求真实返回 auth_required 才按需认证并重试一次（requestWithAuth）。

    this.ready = true;
    this.emit({
      method: "agent.status",
      params: { status: "ready", detail: `protocol v${init.protocolVersion}` },
    });
  }

  private isAuthRequired(err: unknown): boolean {
    return (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: unknown }).code === AUTH_REQUIRED_CODE
    );
  }

  private markAuthHandled<T>(err: T): T {
    if (typeof err === "object" && err !== null) {
      this.authHandledErrors.add(err as object);
    }
    return err;
  }

  private wasAuthHandled(err: unknown): boolean {
    return (
      typeof err === "object" &&
      err !== null &&
      this.authHandledErrors.has(err as object)
    );
  }

  private async requestWithAuth<T>(send: () => Promise<T>): Promise<T> {
    if (this.authInFlight) await this.authInFlight.catch(() => {});
    const epoch = this.authEpoch;
    try {
      return await send();
    } catch (err) {
      if (!this.isAuthRequired(err)) throw err;
      if (this.authEpoch === epoch) {
        try {
          await this.ensureAuthenticated();
        } catch (authErr) {
          throw this.markAuthHandled(authErr);
        }
      } else if (this.authFailedError?.epoch === this.authEpoch) {
        throw this.markAuthHandled(this.authFailedError.err);
      }
      try {
        return await send();
      } catch (retryErr) {
        if (this.isAuthRequired(retryErr)) throw this.markAuthHandled(retryErr);
        throw retryErr;
      }
    }
  }

  private ensureAuthenticated(): Promise<void> {
    this.authInFlight ??= this.authenticateOnDemand()
      .then(() => {
        this.authEpoch++;
      })
      .catch((err) => {
        this.authEpoch++;
        this.authFailedError = { epoch: this.authEpoch, err };
        throw err;
      })
      .finally(() => {
        this.authInFlight = null;
      });
    return this.authInFlight;
  }

  private async authenticateOnDemand(): Promise<void> {
    const method = this.authMethods.find(
      (m) => ((m as { type?: string }).type ?? "agent") === "agent",
    );
    if (!method) {
      for (const m of this.authMethods) {
        const t = (m as { type?: string }).type ?? "agent";
        if (t === "terminal") {
          throw new Error(`本地 Agent ${this.name} 需要终端认证，当前环境无法交互`);
        }
        if (t === "env_var") {
          const vars = (m as { vars?: { name: string; optional?: boolean }[] }).vars ?? [];
          const missing = vars.filter((v) => !v.optional && !process.env[v.name]);
          if (missing.length > 0) {
            throw new Error(`本地 Agent ${this.name} 缺少认证环境变量: ${missing.map((v) => v.name).join(", ")}`);
          }
        }
      }
      throw new Error(`本地 Agent ${this.name} 需要认证，但没有可用的认证方式`);
    }
    this.emit({
      method: "agent.status",
      params: { status: "authenticating", detail: method.name },
    });
    const apiKey =
      (this.localDevinAuth ? process.env.DEVIN_API_KEY : undefined) ??
      process.env.ACP_API_KEY;
    try {
      await this.ctx!.request(acp.methods.agent.authenticate, {
        methodId: method.id,
        ...(apiKey ? { _meta: { api_key: apiKey } } : {}),
      });
    } catch (err) {
      if (this.ctx) {
        this.emit({ method: "agent.status", params: { status: "auth-required" } });
      }
      throw err;
    }
    if (this.ctx) {
      this.emit({ method: "agent.status", params: { status: "ready" } });
    }
  }

  private onDisconnected(): void {
    const wasReady = this.ready;
    this.ready = false;
    this.supportsSessionFork = false;
    this.supportsMidTurnPrompts = false;
    this.supportsSessionClose = false;
    this.resumeUnsupported = false;
    this.resumeSupported = false;
    this.ctx = null;
    this.conn = null;
    this.sessionConfigOptions.clear();
    for (const [sessionId, entry] of this.sessions) {
      // 宽限窗内断连：响应已收到的回合按 done 定稿，不虚报 prompt.error
      this.flushPendingSettle(sessionId, entry);
      if (!entry.busy && !entry.stoppable) continue;
      entry.busy = false;
      entry.stoppable = false;
      this.emit({
        method: "session.generating",
        params: { sessionId, stoppable: false },
      });
      this.emit({
        method: "prompt.error",
        params: {
          sessionId,
          message: `agent ${this.name} disconnected while generating`,
        },
      });
    }
    for (const waiter of this.promptOnceWaiters.values()) {
      waiter.reject(new Error(`agent ${this.name} disconnected`));
    }
    this.promptOnceWaiters.clear();
    this.followUps.clear();
    for (const [sid] of this.compactionHolds) this.releaseCompactionHold(sid, false);
    this.sessionAvailableCommands.clear();
    for (const pending of this.pendingElicitations.values()) {
      pending.respond({ action: "cancel" }, "revoked");
    }
    this.pendingElicitations.clear();
    for (const pending of this.pendingPermissions.values()) {
      pending.respond("", "revoked");
    }
    this.pendingPermissions.clear();
    this.permissionGrants.clear();
    if (!wasReady && this.onClose) {
      this.onClose();
      return;
    }
    this.emit({
      method: "agent.status",
      params: { status: wasReady ? "exited" : "error" },
    });
    this.onClose?.();
  }

  /** 归一化压缩事件→Hub 事件流：summary 仅随 live 事件 ephemeral 下发，永不落库（DB 写入由 index 层 terminal 幂等控制） */
  private emitCompaction(ev: CompactionEvent): void {
    if (!ev.inferred) {
      if (ev.status === "in_progress") this.noteCompactionHoldProgress(ev.sessionId);
      if (ev.terminal) this.releaseCompactionHold(ev.sessionId);
    }
    const params: {
      sessionId: string;
      compactionId: string;
      status: string;
      source: string;
      terminal: boolean;
      inferred?: boolean;
      summary?: string;
      error?: string;
    } = {
      sessionId: ev.sessionId,
      compactionId: ev.compactionId,
      status: ev.status,
      source: ev.source,
      terminal: ev.terminal,
    };
    if (ev.inferred) params.inferred = true;
    if (ev.summary !== undefined) params.summary = ev.summary;
    if (ev.error !== undefined) params.error = ev.error;
    this.emit({ method: "session.compaction", params });
  }

  private routeUpdate(params: { sessionId: string; update: unknown }): void {
    // goal 快照纯观测：无能力门控——session_info_update 到达即解析（devin 无 goal 协商，
    // 快照来了就说明后端支持）；cleared/null 归一为清除
    const goal = goalUpdate(params.update);
    if (goal !== undefined) this.recordNativeGoal(params.sessionId, goal);
    const entry = this.sessions.get(params.sessionId);
    const u = params.update as {
      sessionUpdate?: string;
      content?: { type: string; text?: string };
      used?: number;
      size?: number;
      cost?: { amount: number; currency: string };
      configOptions?: unknown[];
      availableCommands?: unknown[];
    };
    // replay 分类（loading 期间）：内容型继续忽略——客户端从 hub DB 拿历史，重放会造成重影；
    // 状态/实体型（usage/config_option/compaction）幂等处理——usage 末值即当前值、config 是集合覆盖、
    // compaction 由 tracker 按 compactionId 去重，恢复期间不误丢也不重复落卡。
    if (!entry) return;
    if (u.sessionUpdate === "available_commands_update" && Array.isArray(u.availableCommands)) {
      this.recordAvailableCommands(params.sessionId, u.availableCommands);
    }
    if (entry.loading) {
      if (u.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions)) {
        this.recordConfigOptions(params.sessionId, u.configOptions);
      } else if (u.sessionUpdate === "usage_update") {
        const used = typeof u.used === "number" && Number.isFinite(u.used) && u.used >= 0 ? u.used : undefined;
        const size = typeof u.size === "number" && Number.isFinite(u.size) && u.size >= 0 ? u.size : undefined;
        if (used !== undefined && size !== undefined) {
          // loading replay 只记录不推断：历史 usage 序列天然含压缩前后的骤降，推断必假阳性
          this.contextUsage.set(params.sessionId, { used, size, cost: (u.cost as ContextUsage["cost"]) ?? null });
        }
      }
      for (const ev of this.compactions.ingestUpdate(params.sessionId, params.update, { replay: true })) {
        this.emitCompaction(ev);
      }
      return;
    }
    // 压缩信号摄取先于僵尸丢弃：压缩在后端真实发生与回合生死无关——
    // claude-legacy 路径信号寄生在 tool_call（内容型）里，先丢弃会误杀观测
    for (const ev of this.compactions.ingestUpdate(params.sessionId, params.update)) {
      this.emitCompaction(ev);
    }
    // 非在途时的内容型 update 视为僵尸流量丢弃（cancel/watchdog 后迟到的回合残片）；
    // usage/config_option/压缩事件属会话级更新，不受回合约束放行。
    // 已知边界：新回合已启动后旧回合迟到的 update 无法区分——ACP session/update 不携带回合标识。
    if (!entry.busy && u.sessionUpdate && TURN_CONTENT_KINDS.has(u.sessionUpdate)) return;
    if (entry.busy && u.sessionUpdate && TURN_CONTENT_KINDS.has(u.sessionUpdate)) {
      entry.turnGotUpdate = true;
      entry.lastActivityAt = Date.now();
    } else if (entry.busy && u.sessionUpdate && TURN_ACTIVITY_KINDS.has(u.sessionUpdate)) {
      // 压缩/会话信息事件是存活证据（自动压缩可能数十秒无内容输出）但非首输出
      entry.lastActivityAt = Date.now();
    }
    if (u.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions)) {
      this.recordConfigOptions(params.sessionId, u.configOptions);
    }
    if (u.sessionUpdate === "usage_update") {
      const used = typeof u.used === "number" && Number.isFinite(u.used) && u.used >= 0 ? u.used : undefined;
      const size = typeof u.size === "number" && Number.isFinite(u.size) && u.size >= 0 ? u.size : undefined;
      if (used !== undefined && size !== undefined) {
        const usage: ContextUsage = { used, size, cost: (u.cost as ContextUsage["cost"]) ?? null };
        this.contextUsage.set(params.sessionId, usage);
        for (const ev of this.compactions.ingestUsage(params.sessionId, used)) {
          this.emitCompaction(ev);
        }
        this.emit({
          method: "session.usage",
          params: { sessionId: params.sessionId, usage },
        });
      }
    } else if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") {
      entry.turnText += u.content.text ?? "";
      this.onTurnProgress?.(params.sessionId, entry.turnText);
    } else if (u.sessionUpdate === "agent_message" && u.content?.type === "text") {
      entry.turnText = u.content.text ?? "";
      this.onTurnProgress?.(params.sessionId, entry.turnText);
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      this.handleToolCall(params.sessionId, u as Record<string, unknown>);
    }
    this.emit({
      method: "session.update",
      params: { sessionId: params.sessionId, update: params.update },
    });
  }

  /**
   * 宽限窗内新操作（prompt/cancel 之外的调用方亦可能触发）到来：
   * 立即按已累积文本定稿 pendingSettle，不得阻塞或吞掉后续操作。
   */
  private flushPendingSettle(sessionId: string, entry: SessionEntry): void {
    const pending = entry.pendingSettle;
    if (!pending) return;
    clearTimeout(pending.timer);
    entry.pendingSettle = undefined;
    this.finishTurn(sessionId, pending.stopReason, pending.usage);
  }

  /** 丢弃待定 finish（cancel 收尾语义优先，不再补发 prompt.done） */
  private dropPendingSettle(entry: SessionEntry): void {
    if (!entry.pendingSettle) return;
    clearTimeout(entry.pendingSettle.timer);
    entry.pendingSettle = undefined;
  }

  private finishTurn(
    sessionId: string,
    stopReason: string,
    usage?: TokenUsage,
  ): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    this.clearTaskGrants(sessionId);
    const fullText = entry.turnText;
    this.onTurnEnd?.(sessionId, fullText, "done");
    entry.busy = false;
    entry.stoppable = false;
    entry.activeToolIds = undefined;
    this.emit({
      method: "session.generating",
      params: { sessionId, stoppable: false },
    });
    this.emit({
      method: "prompt.done",
      params: createPromptDoneParams(sessionId, stopReason, fullText, usage),
    });
    // 解析 promptOnce 等待者
    const waiter = this.promptOnceWaiters.get(sessionId);
    if (waiter) {
      this.promptOnceWaiters.delete(sessionId);
      waiter.resolve({ output: fullText, stopReason });
    }
    entry.turnText = "";
    this.noteCompactTurnFinished(sessionId);
    this.drainFollowUps(sessionId);
  }

  /** agent 层 followUp 合并 drain：session 直发路径的 busy 排队（无房间 guard 语义），
   *  finishTurn/error/cancel 收尾后调用；再遇 busy 会重新入队，不丢 */
  private drainFollowUps(sessionId: string): void {
    const queued = this.followUps.get(sessionId);
    if (!queued?.length) return;
    this.followUps.delete(sessionId);
    const texts = queued
      .flatMap((p) => p.map((b) => (b.type === "text" ? String(b.text ?? "") : "")))
      .filter((t) => t.length > 0);
    const extras = queued.flatMap((p) => p.filter((b) => b.type !== "text"));
    this.promptContent(sessionId, [
      { type: "text", text: texts.join("\n\n") },
      ...extras,
    ]).catch((err) => logWarn("followUp", `drain failed for ${sessionId}: ${err}`));
  }

  /** agent→hub 请求同样证明存活：permission/elicitation/fs 期间不得误判为无输出 */
  private markTurnAlive(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (entry) {
      entry.turnGotUpdate = true;
      entry.lastActivityAt = Date.now();
    }
  }

  private handlePermission(
    params: PermissionRequestParams,
  ): Promise<acp.RequestPermissionResponse> {
    const requestId = randomUUID();
    this.markTurnAlive(params.sessionId);
    const grantKey = permissionKeyOf(params.toolCall);
    const title = permissionTitleOf(params.toolCall);
    // grantKey 无工具判别段（形如裸 "other"/"execute"——toolCall 缺 name/title，dsh-acp
    // 只发 {toolCallId}）时 task/always 授权退化为整会话全类放行：锁定 scope，
    // 决策卡只展示后端原生选项，不落 grantKey 杜绝误登记。
    const scopeLocked = !grantKey.includes(":");

    // 无可答选项：卡片永远无解，不发卡，立即 fail-closed 收尾（cancelled
    // 是 ACP 标准 outcome，dsh 映射为 'cancelled'，其余 agent 按拒绝处理）
    if (params.options.length === 0) {
      logWarn(
        "permission",
        `no usable options for ${title} in session ${params.sessionId}; answering cancelled`,
      );
      return Promise.resolve({ outcome: { outcome: "cancelled" } });
    }

    const decisionOptions = params.options.map((o) => ({
      id: o.optionId,
      label: o.name,
      kind: o.kind,
    }));
    // 跨后端粒度语义归一：原生选项缺失的粒度由 hub 合成补齐，任何后端的卡片都具备
    // 完整的 task/always 表达能力——合成 id 在 permission.respond 拦截翻译，绝不回传后端
    const isRejectish = (o: { name: string; kind: string }) =>
      REJECT_OPTION_RE.test(o.name) || REJECT_OPTION_RE.test(o.kind);
    const hasNativeAlways = params.options.some(
      (o) => (ALWAYS_OPTION_RE.test(o.name) || ALWAYS_OPTION_RE.test(o.kind)) && !isRejectish(o),
    );
    const hasNativeTask = params.options.some(
      (o) =>
        (TASK_OPTION_RE.test(`${o.kind} ${o.name} ${o.optionId}`)) && !isRejectish(o),
    );
    const syntheticOptions: { id: string; label: string; kind: string }[] = [];
    if (!hasNativeAlways) {
      // 工具可判别 → 合成 per-tool 始终允许；不可判别（dsh 等）→ 诚实降级为会话级通配
      syntheticOptions.push(
        scopeLocked
          ? { id: HUB_OPT_ALWAYS_SESSION, label: "Always allow in this session", kind: "hub_always_session" }
          : { id: HUB_OPT_ALWAYS_TOOL, label: "Always allow this kind", kind: "hub_always_tool" },
      );
    }
    if (!hasNativeTask && !scopeLocked) {
      syntheticOptions.push({ id: HUB_OPT_TASK, label: "Allow for this task", kind: "hub_task" });
    }
    const emitDecisionRequest = (extra?: {
      grantScope?: PermissionGrantScope;
      auto?: boolean;
      autoOptionId?: string;
    }) =>
      this.emit({
        method: "decision.request",
        params: {
          requestId,
          sessionId: params.sessionId,
          type: "permission",
          title,
          // auto 留痕卡只记录原生应答；交互卡补齐合成粒度选项
          options: extra?.auto ? decisionOptions : [...decisionOptions, ...syntheticOptions],
          toolCall: params.toolCall,
          ...(scopeLocked ? { scopeLocked: true } : { grantKey }),
          ...extra,
        },
      });

    // safety-floor：bypass/grant 自动放行之上的词法黑名单地板——命中危险命令
    // 或 shell 类请求提取不到命令串时强制走交互卡，绝不静默放行
    const floor = safetyFloorVerdict(params.toolCall);
    if (floor.action === "interactive") {
      logWarn(
        "permission",
        `safety-floor blocked auto-allow (${floor.reason}) for ${title} in session ${params.sessionId}`,
      );
      return this.awaitInteractive(requestId, params, () => emitDecisionRequest());
    }

    if (permissionBypass) {
      const chosen =
        findAutoAllowOption(params.options) ??
        params.options[params.options.length - 1];
      const optionId = chosen?.optionId ?? "";
      logWarn(
        "permission",
        `bypass=${permissionBypass}, auto-selecting "${chosen?.name ?? optionId}" for ${title} in session ${params.sessionId}`,
      );
      return Promise.resolve({
        outcome: { outcome: "selected", optionId },
      });
    }

    // 决策卡 scope=always/task 授权命中：存在可自动放行的 allow 类选项才
    // 自动应答（落一张已答卡留痕）；找不到时降级为人工决策卡，不得为
    // "always" 授权盲选一个 reject/任意选项
    // 精确 key 优先，会话级通配 "*"（"本会话始终允许"合成选项登记）兜底
    const sessionGrants = this.permissionGrants.get(params.sessionId);
    const grantScope = sessionGrants?.get(grantKey) ?? sessionGrants?.get("*");
    if (grantScope) {
      const chosen = findAutoAllowOption(params.options);
      if (chosen) {
        emitDecisionRequest({ grantScope, auto: true, autoOptionId: chosen.optionId });
        logWarn(
          "permission",
          `grant(scope=${grantScope}) hit for ${grantKey} in session ${params.sessionId} -> "${chosen.name}"`,
        );
        return Promise.resolve({
          outcome: { outcome: "selected", optionId: chosen.optionId },
        });
      }
      logWarn(
        "permission",
        `grant(scope=${grantScope}) hit for ${grantKey} in session ${params.sessionId} but no allow option; falling back to interactive card`,
      );
    }

    return this.awaitInteractive(requestId, params, () => emitDecisionRequest());
  }

  /** 交互决策卡路径（decision.request + permission.request + 超时兜底等待） */
  private awaitInteractive(
    requestId: string,
    params: PermissionRequestParams,
    emitCard?: () => void,
  ): Promise<acp.RequestPermissionResponse> {
    emitCard?.();
    this.emit({
      method: "permission.request",
      params: {
        requestId,
        sessionId: params.sessionId,
        toolCall: params.toolCall,
        options: params.options,
      },
    });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingPermissions.delete(requestId);
        // 超时兜底只选明确的拒绝类选项；没有 reject 选项时回 cancelled，
        // 绝不盲选列表末位（可能是 allow）导致超时静默放行
        const fallback = rejectOptionOf(params.options);
        this.emit({
          method: "decision.resolve",
          params: {
            requestId,
            outcome: "expired",
            ...(fallback ? { optionId: fallback.optionId } : {}),
          },
        });
        if (fallback) {
          logWarn("agent", `permission ${requestId} timed out -> ${fallback.optionId}`);
          resolve({ outcome: { outcome: "selected", optionId: fallback.optionId } });
        } else {
          logWarn("agent", `permission ${requestId} timed out with no reject option -> cancelled`);
          resolve({ outcome: { outcome: "cancelled" } });
        }
      }, permissionTimeoutMs);
      this.pendingPermissions.set(requestId, {
        sessionId: params.sessionId,
        optionIds: new Set(params.options.map((o) => o.optionId)),
        respond: (optionId, outcome = "answered", displayOptionId) => {
          clearTimeout(timer);
          this.pendingPermissions.delete(requestId);
          // displayOptionId：hub 合成粒度选项应答时卡片展示用户真实点击项，
          // 而回传后端的是翻译后的原生选项 id
          const shownId = displayOptionId ?? optionId;
          this.emit({
            method: "decision.resolve",
            params: { requestId, outcome, ...(shownId ? { optionId: shownId } : {}) },
          });
          // 空 optionId（revoke/断连收尾）按 ACP 标准 cancelled 语义回报，
          // 而非伪造一个 selected 空选
          if (!optionId) {
            logWarn(
              "permission",
              `permission ${requestId} ${outcome} in session ${params.sessionId}: no option -> cancelled`,
            );
          }
          resolve(
            optionId
              ? { outcome: { outcome: "selected", optionId } }
              : { outcome: { outcome: "cancelled" } },
          );
        },
      });
    });
  }

  respondPermission(requestId: string, optionId: string, displayOptionId?: string): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending || !optionId.trim() || !pending.optionIds.has(optionId)) return false;
    pending.respond(optionId, "answered", displayOptionId);
    return true;
  }

  /** decision.revoke：终止挂起的 permission 请求（以空 optionId 取消语义收尾） */
  revokePermission(requestId: string): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending) return false;
    pending.respond("", "revoked");
    return true;
  }

  /** 登记会话级授权：scope=always 持久，scope=task 随当前回合结束清除 */
  grantPermission(sessionId: string, grantKey: string, scope: PermissionGrantScope): void {
    let m = this.permissionGrants.get(sessionId);
    if (!m) {
      m = new Map();
      this.permissionGrants.set(sessionId, m);
    }
    m.set(grantKey, scope);
  }

  /** 撤销授权（key 省略时撤销该会话全部授权），返回是否有授权被移除 */
  revokePermissionGrant(sessionId: string, grantKey?: string): boolean {
    const m = this.permissionGrants.get(sessionId);
    if (!m) return false;
    if (grantKey === undefined) {
      const n = m.size;
      this.permissionGrants.delete(sessionId);
      return n > 0;
    }
    const ok = m.delete(grantKey);
    if (m.size === 0) this.permissionGrants.delete(sessionId);
    return ok;
  }

  private clearTaskGrants(sessionId: string): void {
    const m = this.permissionGrants.get(sessionId);
    if (!m) return;
    for (const [k, v] of m) if (v === "task") m.delete(k);
    if (m.size === 0) this.permissionGrants.delete(sessionId);
  }

  private handleElicitation(
    params: acp.CreateElicitationRequest,
  ): Promise<acp.CreateElicitationResponse> {
    const sessionId =
      "sessionId" in params && typeof params.sessionId === "string"
        ? params.sessionId
        : undefined;
    const schema = (params as { requestedSchema?: acp.ElicitationSchema }).requestedSchema;
    if (params.mode !== "form" || !sessionId || !schema) {
      return Promise.resolve({ action: "decline" });
    }
    this.markTurnAlive(sessionId);
    const requestId = randomUUID();
    const fields = normalizeElicitationFields(schema);
    this.emit({
      method: "decision.request",
      params: {
        requestId,
        sessionId,
        type: "elicitation",
        title: String(params.message ?? "").slice(0, 300) || "elicitation",
        options: [
          { id: "accept", label: "accept" },
          { id: "decline", label: "decline" },
          { id: "cancel", label: "cancel" },
        ],
        fields,
        message: params.message,
      },
    });
    this.emit({
      method: "elicitation.request",
      params: {
        requestId,
        sessionId,
        message: params.message,
        fields,
      },
    });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingElicitations.delete(requestId);
        this.emit({
          method: "decision.resolve",
          params: { requestId, outcome: "expired", action: "cancel" },
        });
        logWarn("agent", `elicitation ${requestId} timed out in session ${sessionId} -> cancel`);
        resolve({ action: "cancel" });
      }, ELICITATION_TIMEOUT_MS);
      this.pendingElicitations.set(requestId, {
        sessionId,
        respond: (resp, outcome = "answered") => {
          clearTimeout(timer);
          this.pendingElicitations.delete(requestId);
          this.emit({
            method: "decision.resolve",
            params: { requestId, outcome, action: resp.action },
          });
          resolve(resp);
        },
      });
    });
  }

  respondElicitation(
    requestId: string,
    action: "accept" | "decline" | "cancel",
    content?: Record<string, ElicitationValue>,
  ): boolean {
    const pending = this.pendingElicitations.get(requestId);
    if (!pending) return false;
    if (action === "accept") {
      pending.respond({ action: "accept", content: content ?? {} });
    } else {
      pending.respond({ action });
    }
    return true;
  }

  /** decision.revoke：终止挂起的 elicitation（cancel 语义收尾） */
  revokeElicitation(requestId: string): boolean {
    const pending = this.pendingElicitations.get(requestId);
    if (!pending) return false;
    pending.respond({ action: "cancel" }, "revoked");
    return true;
  }

  private resolveSessionPath(sessionId: string, filePath: string): string {
    const entry = this.sessions.get(sessionId);
    const base = entry?.cwd ?? process.cwd();
    if (path.isAbsolute(filePath)) return filePath;
    return path.resolve(base, filePath);
  }

  private handleToolCall(sessionId: string, u: Record<string, unknown>): void {
    const toolId = typeof u.toolCallId === "string" && u.toolCallId ? u.toolCallId : undefined;
    if (toolId) {
      const entry = this.sessions.get(sessionId);
      if (entry) {
        const status = String(u.status ?? "");
        if (u.sessionUpdate === "tool_call") {
          if (status === "" || status === "pending" || status === "in_progress") {
            (entry.activeToolIds ??= new Set()).add(toolId);
          }
        } else if (entry.activeToolIds?.has(toolId)) {
          if (status === "completed" || status === "failed") entry.activeToolIds.delete(toolId);
        }
      }
    }
    const status = String(u.status ?? "");
    if (status && status !== "completed" && status !== "in_progress") return;

    const kind = String(u.kind ?? "other");
    const title = String(u.title ?? kind);

    const locations = Array.isArray(u.locations) ? u.locations : [];
    const paths = locations
      .filter((loc) => typeof loc === "object" && loc != null && "path" in loc)
      .map((loc) => String((loc as { path: string }).path));

    if (!paths.length && typeof u.rawInput === "object" && u.rawInput != null) {
      const raw = u.rawInput as Record<string, unknown>;
      if (raw.path) paths.push(String(raw.path));
      if (raw.file_path) paths.push(String(raw.file_path));
      if (raw.notebook_path) paths.push(String(raw.notebook_path));
      if (raw.from) paths.push(String(raw.from));
      if (raw.to) paths.push(String(raw.to));
      if (raw.old_path) paths.push(String(raw.old_path));
      if (raw.new_path) paths.push(String(raw.new_path));
      if (raw.source) paths.push(String(raw.source));
      if (raw.destination) paths.push(String(raw.destination));
    }

    // content 中的 diff 块也携带 path（Devin CLI 等不上报 locations 时兜底）
    if (!paths.length && Array.isArray(u.content)) {
      for (const c of u.content) {
        if (typeof c === "object" && c != null && "path" in c) {
          paths.push(String((c as { path: string }).path));
        }
      }
    }

    if (paths.length) {
      const entry = this.sessions.get(sessionId);
      const relPaths = entry
        ? paths.map((p) => (path.isAbsolute(p) ? path.relative(entry.cwd, p) : p))
        : paths;
      // title 中的绝对路径替换为相对路径，避免摘要冗长
      let relTitle = title;
      if (entry) {
        for (let i = 0; i < paths.length; i++) {
          if (paths[i] !== relPaths[i]) relTitle = relTitle.split(paths[i]!).join(relPaths[i]!);
        }
      }
      this.onToolCall?.(sessionId, kind, relTitle, relPaths);
    }
  }

  private handleReadTextFile(params: {
    sessionId: string;
    path: string;
    line?: number | null;
    limit?: number | null;
  }): { content: string } {
    this.markTurnAlive(params.sessionId);
    const target = this.resolveSessionPath(params.sessionId, params.path);
    // 未给区间时保持整文件语义；有 line/limit 时有界读取，不再整文件进内存
    const content =
      params.line == null && params.limit == null
        ? fs.readFileSync(target, "utf-8")
        : readTextFileRange(target, params.line, params.limit);
    return { content };
  }

  private handleWriteTextFile(params: {
    sessionId: string;
    path: string;
    content: string;
  }): Record<string, never> {
    this.markTurnAlive(params.sessionId);
    const target = this.resolveSessionPath(params.sessionId, params.path);
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const existed = fs.existsSync(target);
    fs.writeFileSync(target, params.content, "utf-8");

    const entry = this.sessions.get(params.sessionId);
    if (entry) {
      const relPath = path.isAbsolute(params.path)
        ? path.relative(entry.cwd, target)
        : params.path;
      this.onFileWrite?.(params.sessionId, relPath, existed, params.content);
    }

    return {};
  }

  private recordConfigOptions(sessionId: string | undefined, opts: unknown): void {
    if (!Array.isArray(opts)) return;
    this.cachedConfigOptions = opts;
    if (sessionId) this.sessionConfigOptions.set(sessionId, opts);
  }

  async createSession(
    cwd: string,
    name?: string,
  ): Promise<{ sessionId: string; name: string }> {
    await this.ensureStarted();
    const resp = await this.requestWithAuth(() =>
      this.ctx!.request(acp.methods.agent.session.new, {
        cwd,
        mcpServers: [],
      }),
    );
    this.recordConfigOptions(resp.sessionId, resp.configOptions);
    const sessionName = name?.trim() || resp.sessionId;
    this.sessions.set(resp.sessionId, {
      cwd,
      name: sessionName,
      busy: false,
      stoppable: false,
      turnText: "",
    });
    return { sessionId: resp.sessionId, name: sessionName };
  }

  async cloneSession(sessionId: string, cwd: string, name: string): Promise<{ sessionId: string; name: string; contextCloned: boolean }> {
    await this.ensureStarted();
    if (!this.supportsSessionFork) {
      const created = await this.createSession(cwd, name);
      return { ...created, contextCloned: false };
    }
    const resp = await this.requestWithAuth(() =>
      this.ctx!.request(acp.methods.agent.session.fork, {
        sessionId,
        cwd,
        mcpServers: [],
      }),
    );
    this.recordConfigOptions(resp.sessionId, resp.configOptions);
    const sessionName = name.trim() || resp.sessionId;
    this.sessions.set(resp.sessionId, {
      cwd,
      name: sessionName,
      busy: false,
      stoppable: false,
      turnText: "",
    });
    return { sessionId: resp.sessionId, name: sessionName, contextCloned: true };
  }

  /** 返回 configOptions（含模型/思考强度/模式列表等），优先 session 级 */
  getConfigOptions(sessionId?: string): unknown[] | null {
    if (sessionId) {
      return this.sessionConfigOptions.get(sessionId) ?? null;
    }
    return this.cachedConfigOptions;
  }

  /** 恢复历史会话：优先 session/resume（-32601 后记 resumeUnsupported 直走 load），回退 session/load */
  async resumeSession(sessionId: string, cwd: string, name: string): Promise<boolean> {
    await this.ensureStarted();
    if (!this.resumeUnsupported) {
      try {
        const resp = await this.requestWithAuth(() =>
          this.ctx!.request(acp.methods.agent.session.resume, {
            sessionId,
            cwd,
            mcpServers: [],
          }),
        );
        this.recordConfigOptions(sessionId, (resp as { configOptions?: unknown }).configOptions);
        this.sessions.set(sessionId, { cwd, name, busy: false, stoppable: false, turnText: "" });
        this.resumeSupported = true;
        return true;
      } catch (err) {
        if (this.wasAuthHandled(err) || this.isAuthRequired(err)) {
          logWarn("agent", `resume ${sessionId} auth failed: ${String(err)}`);
          throw err;
        }
        if ((err as { code?: unknown }).code === METHOD_NOT_FOUND_CODE) {
          this.resumeUnsupported = true;
          logWarn("agent", `session/resume unsupported by agent, using session/load`);
        }
      }
    }
    try {
      this.sessions.set(sessionId, {
        cwd,
        name,
        busy: false,
        stoppable: false,
        turnText: "",
        loading: true,
      });
      const resp = await this.requestWithAuth(() =>
        this.ctx!.request(acp.methods.agent.session.load, {
          sessionId,
          cwd,
          mcpServers: [],
        }),
      );
      this.recordConfigOptions(sessionId, (resp as { configOptions?: unknown } | undefined)?.configOptions);
      console.log(`[agent] resumed ${sessionId} via session/load`);
    } catch (err) {
      this.sessions.delete(sessionId);
      this.followUps.delete(sessionId);
      this.contextUsage.delete(sessionId);
      this.compactions.clear(sessionId);
      this.releaseCompactionHold(sessionId, false);
      this.sessionAvailableCommands.delete(sessionId);
      logWarn("agent", `resume ${sessionId} failed: ${String(err)}`);
      if (this.wasAuthHandled(err) || this.isAuthRequired(err)) throw err;
      return false;
    }
    // loading 宽限清除：replay 末尾批次内 response 可能先于同批 notification 被处理
    // （ACP 消息调度在单批内不保证分类间严格有序），立即摘掉 loading 会把末尾 replay
    // 误判为 live——复活 in_progress 假状态/误推断 usage 骤降。短宽限覆盖同批乱序。
    const entry: SessionEntry = { cwd, name, busy: false, stoppable: false, turnText: "", loading: true };
    this.sessions.set(sessionId, entry);
    setTimeout(() => {
      if (this.sessions.get(sessionId) === entry) entry.loading = undefined;
    }, 100).unref?.();
    return true;
  }

  async prompt(sessionId: string, text: string, opts?: PromptOpts): Promise<void> {
    await this.promptContent(sessionId, [{ type: "text", text }], opts);
  }

  private enqueueFollowUp(
    sessionId: string,
    entry: SessionEntry,
    prompt: Array<Record<string, unknown>>,
    notice?: { queued: string; dropped: string },
  ): void {
    const q = this.followUps.get(sessionId) ?? [];
    if (q.length < this.followUpLimit) {
      q.push(prompt);
      this.followUps.set(sessionId, q);
      logWarn("followUp", `queued #${q.length} for busy session ${entry.name}`);
      this.emit({
        method: "session.notice",
        params: {
          sessionId,
          message: `${notice?.queued ?? "成员忙碌，消息已排队"}（队列 ${q.length}/${this.followUpLimit}）`,
        },
      });
    } else {
      logWarn("followUp", `queue full (${this.followUpLimit}), dropping prompt for ${entry.name}`);
      this.emit({
        method: "session.notice",
        params: {
          sessionId,
          message: `${notice?.dropped ?? "成员忙碌，队列已满"}（${this.followUpLimit} 条），该消息已丢弃`,
        },
      });
    }
  }

  private async waitSteers(entry: SessionEntry): Promise<void> {
    if (entry.steerInFlight && entry.steerInFlight.size > 0) {
      await Promise.allSettled([...entry.steerInFlight]);
    }
  }

  async promptContent(
    sessionId: string,
    prompt: Array<Record<string, unknown>>,
    opts?: PromptOpts,
  ): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`unknown session: ${sessionId}`);
    // 宽限窗内新 prompt：先按已累积文本定稿旧回合（同步发 prompt.done），再开新回合
    this.flushPendingSettle(sessionId, entry);
    if (this.compactionHolds.has(sessionId)) {
      if (opts?.queueIfBusy === false) throw new Error(`session busy: ${entry.name}`);
      this.enqueueFollowUp(sessionId, entry, prompt, {
        queued: "上下文压缩进行中，消息已排队",
        dropped: "上下文压缩进行中，且排队已满",
      });
      return;
    }
    if (entry.busy) {
      // 房间编排路径传 queueIfBusy:false——竞态窗内宁抛不错误入 agent 层队列
      // （房侧 followUps 才是带 turnGuard 的正规队列）
      if (opts?.queueIfBusy === false) throw new Error(`session busy: ${entry.name}`);
      // devin mid-turn 插话：busy 时直接再发 session/prompt 让 agent 在当前回合内 steering
      if (this.supportsMidTurnPrompts && !entry.loading) {
        const steerPrompt = prompt.map((p) =>
          typeof p.text === "string" ? { ...p, text: stripLoneSurrogates(p.text) } : p,
        );
        const steerEpoch = entry.turnEpoch;
        const steerReq = this.ctx!
          .request(acp.methods.agent.session.prompt, { sessionId, prompt: steerPrompt })
          .then((resp) => {
            const sr = (resp as { stopReason?: unknown }).stopReason;
            // 跨回合迟 resolve 的 stopReason 属旧回合，不得污染新回合兜底定稿
            if (typeof sr === "string" && entry.turnEpoch === steerEpoch) entry.lastSteerStopReason = sr;
            return resp;
          })
          .catch((err: unknown) => {
            logWarn("steer", `mid-turn prompt rejected for ${entry.name}: ${String(err)} — fallback to followUp`);
            this.enqueueFollowUp(sessionId, entry, prompt, {
              queued: "插话未送达，已转排队",
              dropped: "插话未送达，且排队已满",
            });
          });
        const set = (entry.steerInFlight ??= new Set());
        set.add(steerReq);
        void steerReq.finally(() => set.delete(steerReq));
        this.emit({
          method: "session.notice",
          params: { sessionId, message: "已插话：消息已送达，正在当前回合内处理" },
        });
        return;
      }
      this.enqueueFollowUp(sessionId, entry, prompt);
      return;
    }
    if (isRawCompactPrompt(prompt)) this.armCompactionHold(sessionId);
    entry.busy = true;
    entry.stoppable = true;
    entry.turnText = "";
    entry.turnGotUpdate = false;
    entry.stallNotified = false;
    entry.stallWarned = false;
    entry.ackExtended = false;
    entry.activeToolIds = undefined;
    entry.lastActivityAt = Date.now();
    entry.lastSteerStopReason = undefined;
    const epoch = (entry.turnEpoch ?? 0) + 1;
    entry.turnEpoch = epoch;
    const isCurrentTurn = () =>
      this.sessions.get(sessionId) === entry && entry.turnEpoch === epoch;
    prompt = prompt.map((p) =>
      typeof p.text === "string" ? { ...p, text: stripLoneSurrogates(p.text) } : p,
    );
    this.emit({
      method: "session.generating",
      params: { sessionId, stoppable: true },
    });
    clearTimeout(entry.watchdog);
    // ACK 看门狗预算可 per-call 覆盖（如 auto 决策回合短超时），只兜"无输出卡死"；
    // 收到首个输出后转 mid-turn 静默预算（turnStallTimeoutMs）——
    // agent 流出一段内容后挂死同样会被回收，不再永久 busy 吞掉后续排队消息。
    // 挂起的 permission/elicitation 属"等待用户答复"活跃态，轮询续命不误判。
    const ackTimeoutMs = opts?.ackTimeoutMs ?? promptAckTimeoutMs;
    const ackTimeoutAction = opts?.ackTimeoutAction ?? "kill";
    const stallMs = opts?.stallMs ?? turnStallTimeoutMs;
    const armWatchdog = (ms: number) => {
      clearTimeout(entry.watchdog);
      entry.watchdog = setTimeout(() => {
        entry.watchdog = undefined;
        if (!isCurrentTurn() || !entry.busy) return;
        const interactive =
          [...this.pendingPermissions.values()].some(
            (p) => p.sessionId === sessionId,
          ) ||
          [...this.pendingElicitations.values()].some(
            (p) => p.sessionId === sessionId,
          ) ||
          (entry.activeToolIds?.size ?? 0) > 0;
        if (interactive) {
          // 等待用户答复期间续命：以当前阶段预算为轮询间隔
          const poll = entry.turnGotUpdate || entry.ackExtended ? stallMs : ackTimeoutMs;
          if (poll > 0) armWatchdog(poll);
          return;
        }
        const idle = Date.now() - (entry.lastActivityAt ?? 0);
        // 静默进度提示：超阈值先吐一条 session.stall（每回合一次，不杀回合），
        // 用户不再从 180s 超时报错才反推发生过静默
        const killBudget = entry.turnGotUpdate || entry.ackExtended ? stallMs : ackTimeoutMs;
        if (stallNoticeMs > 0 && !entry.stallNotified) {
          // tick 早于阈值（定时器抖动）：若杀预算比提示先到则放行走 kill 分支，否则按差额重臂——不得饿死短预算回合
          if (idle < stallNoticeMs) {
            const wait = stallNoticeMs - idle;
            if (killBudget - idle > wait) {
              armWatchdog(wait);
              return;
            }
          } else {
            entry.stallNotified = true;
            this.emit({
              method: "session.stall",
              params: { sessionId, idleMs: idle },
            });
            const remain = killBudget - idle;
            if (remain > 0) {
              armWatchdog(remain);
              return;
            }
          }
        }
        if (!entry.turnGotUpdate) {
          // ACK 阶段：<=0 与旧语义一致立即判超时；extend 降级后用 stall 预算作存活线
          const ackBudget = entry.ackExtended ? stallMs : ackTimeoutMs;
          if (ackBudget > 0 && idle < ackBudget) {
            armWatchdog(ackBudget - idle);
            return;
          }
          // extend 降级：ack 到点不杀不发 error，记一条 session.stall 提示后转 stall 预算续等——
          // 决策类回合"慢优于作废"，真卡死仍由 stall 判死走 prompt.error 兜底
          if (!entry.ackExtended && ackTimeoutAction === "extend" && stallMs > 0) {
            entry.ackExtended = true;
            if (!entry.stallNotified) {
              entry.stallNotified = true;
              this.emit({
                method: "session.stall",
                params: { sessionId, idleMs: idle },
              });
            }
            if (idle < stallMs) {
              armWatchdog(stallMs - idle);
              return;
            }
          }
        } else {
          // stall 阶段：<=0 关闭
          if (stallMs <= 0) return;
          if (idle < stallMs) {
            armWatchdog(stallMs - idle);
            return;
          }
        }
        // stall 判疑→宽限：已到 stall 预算但先发告警+宽限一轮，仍静默才真杀（ACK 阶段无此宽限）
        if (entry.turnGotUpdate && turnDeadGraceMs > 0 && !entry.stallWarned) {
          entry.stallWarned = true;
          this.emit({
            method: "session.stall",
            params: { sessionId, idleMs: idle },
          });
          armWatchdog(turnDeadGraceMs);
          return;
        }
        const stage = entry.turnGotUpdate ? "stall" : "ack";
        const err = new Error(
          stage === "stall"
            ? `agent ${this.name} went silent for ${Math.round(idle / 1000)}s mid-turn — treating as stalled`
            : `agent ${this.name} produced no output within ${(entry.ackExtended ? stallMs : ackTimeoutMs) / 1000}s — request may have been rejected at transport level`,
        );
        const waiter = this.promptOnceWaiters.get(sessionId);
        if (waiter) {
          this.promptOnceWaiters.delete(sessionId);
          waiter.reject(err);
        }
        // 先回收僵尸回合再广播 prompt.error：error 会同步触发兜底重派（如 auto 决策失败→self），
        // 若先 error 后 cancel，cancel 会把刚起的兜底回合一并中断
        this.cancelTurn(sessionId, false).catch(() => {}).finally(() => {
          this.emit({
            method: "prompt.error",
            params: {
              sessionId,
              message: String(err),
              stage,
              idleMs: idle,
            },
          });
          this.drainFollowUps(sessionId);
        });
      }, ms);
      entry.watchdog.unref?.();
    };
    // 首次检查点取两阶段预算的较小者（stall<=0 视为不参战），ack<=0 立即判超时
    const firstBudget = Math.min(
      ackTimeoutMs,
      stallMs > 0 ? stallMs : Number.MAX_SAFE_INTEGER,
      stallNoticeMs > 0 ? stallNoticeMs : Number.MAX_SAFE_INTEGER,
    );
    if (Number.isFinite(firstBudget)) armWatchdog(Math.max(firstBudget, 0));
    this.ctx!.request(acp.methods.agent.session.prompt, {
      sessionId,
      prompt,
    })
      .then(async (resp) => {
        if (!isCurrentTurn()) return;
        await this.waitSteers(entry).catch(() => {});
        if (!isCurrentTurn()) return;
        clearTimeout(entry.watchdog);
        entry.watchdog = undefined;
        const stopReason = (resp as { stopReason?: unknown }).stopReason as string;
        const usage = (resp as { usage?: unknown }).usage as TokenUsage | undefined;
        if (turnSettleGraceMs <= 0) {
          this.finishTurn(sessionId, stopReason, usage);
          return;
        }
        // 宽限窗：响应先到、尾部 session/update 在路上时 busy 保持 true，
        // routeUpdate 继续累积 turnText；到期仍按同一代际校验后定稿。
        // timer 是定稿主路径，不可 unref（否则事件循环空置时 finish 不触发）
        entry.pendingSettle = {
          stopReason,
          usage,
          timer: setTimeout(() => {
            entry.pendingSettle = undefined;
            if (!isCurrentTurn()) return;
            this.finishTurn(sessionId, stopReason, usage);
          }, turnSettleGraceMs),
        };
      })
      .catch(async (err: unknown) => {
        if (!isCurrentTurn()) return;
        await this.waitSteers(entry).catch(() => {});
        if (!isCurrentTurn()) return;
        const steerSr = entry.lastSteerStopReason;
        entry.lastSteerStopReason = undefined;
        if (steerSr) {
          clearTimeout(entry.watchdog);
          entry.watchdog = undefined;
          this.finishTurn(sessionId, steerSr, undefined);
          return;
        }
        clearTimeout(entry.watchdog);
        entry.watchdog = undefined;
        const wasActive = entry.busy || entry.stoppable;
        entry.busy = false;
        entry.stoppable = false;
        entry.activeToolIds = undefined;
        this.releaseCompactionHold(sessionId, false);
        if (wasActive) {
          this.emit({
            method: "session.generating",
            params: { sessionId, stoppable: false },
          });
          this.emit({
            method: "prompt.error",
            params: {
              sessionId,
              message: String(err),
              stage: "transport",
            },
          });
        }
        // promptOnce 等待者在错误时也需要被 reject
        const waiter = this.promptOnceWaiters.get(sessionId);
        if (waiter) {
          this.promptOnceWaiters.delete(sessionId);
          waiter.reject(err instanceof Error ? err : new Error(String(err)));
        }
        // error 收尾后 busy 已清——agent 层排队消息此时补 drain，不再滞留
        this.drainFollowUps(sessionId);
      });
  }

  /**
   * 发送 prompt 并等待完整 internalOutput（不截断）。
   * 返回 { output, stopReason }，output 为完整 turnText。
   */
  async promptOnce(
    sessionId: string,
    text: string,
    timeoutMs = 300_000,
  ): Promise<{ output: string; stopReason: string }> {
    if (this.promptOnceWaiters.has(sessionId)) {
      throw new Error(`promptOnce already pending for session: ${sessionId}`);
    }
    if (this.sessions.get(sessionId)?.busy) {
      throw new Error(`session busy: ${sessionId}`);
    }
    return new Promise<{ output: string; stopReason: string }>((resolve, reject) => {
      const timer = timeoutMs > 0 ? setTimeout(() => {
        this.promptOnceWaiters.delete(sessionId);
        reject(new Error(`promptOnce timeout after ${timeoutMs}ms`));
      }, timeoutMs) : null;
      this.promptOnceWaiters.set(sessionId, {
        resolve: (v) => {
          if (timer) clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          if (timer) clearTimeout(timer);
          reject(e);
        },
      });
      this.promptContent(sessionId, [{ type: "text", text }]).catch((err) => {
        const waiter = this.promptOnceWaiters.get(sessionId);
        if (waiter) {
          this.promptOnceWaiters.delete(sessionId);
          waiter.reject(err instanceof Error ? err : new Error(String(err)));
        } else {
          if (timer) clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  async cancel(sessionId: string): Promise<void> {
    await this.cancelTurn(sessionId);
  }

  private async cancelTurn(sessionId: string, drain = true): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`unknown session: ${sessionId}`);
    if (!this.ctx) throw new Error("agent not started");
    if (!entry.stoppable) return;
    // 宽限窗内 cancel：待定 finish 作废，回合按 interrupted 原路径收尾
    this.dropPendingSettle(entry);
    // 本地收尾：已流出的部分文本与过程缓冲照常落库（watchdog 场景 buf 为空，无过程卡）
    entry.stoppable = false;
    entry.busy = false;
    entry.activeToolIds = undefined;
    this.clearTaskGrants(sessionId);
    this.onTurnEnd?.(sessionId, entry.turnText, "interrupted");
    entry.turnText = "";
    // 换代：取消后迟到的 settle 不得触碰新回合/复活本回合任务
    entry.turnEpoch = (entry.turnEpoch ?? 0) + 1;
    clearTimeout(entry.watchdog);
    entry.watchdog = undefined;
    const waiter = this.promptOnceWaiters.get(sessionId);
    if (waiter) {
      this.promptOnceWaiters.delete(sessionId);
      waiter.reject(new Error("cancelled"));
    }
    try {
      await this.ctx.notify(acp.methods.agent.session.cancel, { sessionId });
    } finally {
      this.emit({
        method: "session.generating",
        params: { sessionId, stoppable: false },
      });
      // cancel 收尾后补 drain：busy 已清，排队消息应继续而不是滞留
      if (drain) this.drainFollowUps(sessionId);
    }
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<void> {
    await this.ensureStarted();
    this.compactions.resetUsageBaseline(sessionId);
    const params: { sessionId: string; configId: string; value: string | boolean } = {
      sessionId,
      configId,
      value,
    };
    const resp = await this.requestWithAuth(() =>
      this.ctx!.request(acp.methods.agent.session.setConfigOption, params as never),
    );
    this.recordConfigOptions(sessionId, (resp as { configOptions?: unknown } | undefined)?.configOptions);
  }

  isBusy(sessionId: string): boolean {
    const entry = this.sessions.get(sessionId);
    // 宽限窗内的会话可立即接受新回合（promptContent 会先定稿旧回合）；
    // 手动 compact 后台窗口虽无 turn，同样不可接收新 prompt（Devin 实证会被取消）
    return !!(entry?.busy && !entry.pendingSettle) || this.compactionHolds.has(sessionId);
  }

  isStoppable(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.stoppable ?? false;
  }

  /** 本地摘除会话（不通知 agent，用于删除） */
  dropSession(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (entry) this.dropPendingSettle(entry);
    this.sessions.delete(sessionId);
    if (this.supportsSessionClose && this.ctx) {
      this.ctx
        .request("session/close", { sessionId })
        .catch((err) => logWarn("session.close", `close ${sessionId} failed: ${String(err)}`));
    }
    this.permissionGrants.delete(sessionId);
    this.contextUsage.delete(sessionId);
    this.compactions.clear(sessionId);
    this.releaseCompactionHold(sessionId, false);
    this.sessionAvailableCommands.delete(sessionId);
    this.sessionConfigOptions.delete(sessionId);
  }

  renameSession(sessionId: string, name: string): void {
    const entry = this.sessions.get(sessionId);
    if (entry) entry.name = name;
  }

  listSessions(): {
    sessionId: string;
    cwd: string;
    name: string;
    busy: boolean;
    stoppable: boolean;
  }[] {
    return [...this.sessions.entries()].map(([sessionId, s]) => ({
      sessionId,
      cwd: s.cwd,
      name: s.name,
      busy: s.busy,
      stoppable: s.stoppable,
    }));
  }

}
