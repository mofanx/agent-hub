import { randomUUID } from "node:crypto";
import { sanitizeBlock, sanitizeInline } from "./sanitize.js";
import { missionDraftIntent, missionDraftFollowUp } from "./prompts.js";
import fs from "node:fs";
import path from "node:path";
import type { Store } from "./store.js";
import {
  MEMORY_LIMIT,
  MEMORY_PROMPT_LIMIT,
  MEMORY_TEXT_LIMIT,
  MEMORY_TTL_MS,
  isMemoryNearDup,
  memoryExtends,
  type MemoryEntry,
  type MemoryKind,
} from "./memory.js";

export type RoomMode =
  | "mention"
  | "conductor"
  | "roundrobin"
  | "parallel"
  | "pipeline"
  | "debate"
  | "auto";

export type PersonaCard = {
  persona: string;
  tone?: string | undefined;
  boundaries?: string | undefined;
  examples?: string | undefined;
};

export const PERSONA_PROMPT_LIMIT = 600;

/** memberRoles 值解析：字符串直通；对象按 PersonaCard 字段白名单清洗；非法值抛错 */
export function normalizePersonaValue(raw: unknown): string | PersonaCard {
  if (typeof raw === "string") return raw.trim();
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    const card: PersonaCard = { persona: "" };
    for (const f of ["persona", "tone", "boundaries", "examples"] as const) {
      const v = o[f];
      if (typeof v === "string" && v.trim()) card[f] = v.trim();
    }
    if (!card.persona) throw new Error("persona card requires a non-empty persona");
    return card;
  }
  throw new Error("persona must be a string or a persona card object");
}

/** PersonaCard 序列化为注入 prompt 的文本：persona → 风格 → 边界 → 示例，总长 ≤600 逐段截断 */
export function serializePersonaCard(card: PersonaCard): string {
  const segs: string[] = [];
  if (card.persona?.trim()) segs.push(card.persona.trim());
  if (card.tone?.trim()) segs.push(`风格: ${card.tone.trim()}`);
  if (card.boundaries?.trim()) segs.push(`边界: ${card.boundaries.trim()}`);
  if (card.examples?.trim()) segs.push(`示例: ${card.examples.trim()}`);
  let out = "";
  for (const seg of segs) {
    const budget = PERSONA_PROMPT_LIMIT - out.length - (out ? 1 : 0);
    if (budget <= 0) break;
    out += (out ? "\n" : "") + seg.slice(0, budget);
  }
  return out;
}

/** room.create/update 的 memberRoles 参数：同时接受字符串与 PersonaCard 对象形态 */
export function parseMemberRolesParam(
  raw: unknown,
  memberIds: ReadonlySet<string>,
): Record<string, string | PersonaCard> | undefined {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const roles: Record<string, string | PersonaCard> = {};
  for (const [sid, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!memberIds.has(sid)) continue;
    if (typeof v === "string" && !v.trim()) continue;
    roles[sid] = normalizePersonaValue(v);
  }
  return Object.keys(roles).length > 0 ? roles : undefined;
}

/** room.create/update 的 aliases 参数：Record<别名, sessionId[]>，非成员 id 丢弃，单层不递归 */
export function parseAliasesParam(
  raw: unknown,
  memberIds: ReadonlySet<string>,
): Record<string, string[]> | undefined {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const aliases: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.replace(/^@+/, "").trim();
    if (!key || !Array.isArray(v)) continue;
    const ids = [...new Set(v.map((s) => String(s)).filter((sid) => memberIds.has(sid)))];
    if (ids.length > 0) aliases[key] = ids;
  }
  return Object.keys(aliases).length > 0 ? aliases : undefined;
}

export type Room = {
  roomId: string;
  name: string;
  mode: RoomMode;
  conductorId?: string | undefined;
  members: { sessionId: string; name: string }[];
  /** 成员角色卡：sessionId -> roleId / persona 文本 / PersonaCard */
  memberRoles?: Record<string, string | PersonaCard> | undefined;
  /** @mention 集合别名：别名 -> sessionId 列表（内置保留字 @all/@全员 恒为全员） */
  aliases?: Record<string, string[]> | undefined;
  /** 轮询模式：当前轮到第几个成员 */
  roundRobinIndex?: number | undefined;
  /** 流水线模式：成员执行顺序，未设置则按 members 顺序 */
  pipelineOrder?: string[] | undefined;
  /** 辩论模式：正方/反方 sessionId */
  debateSides?: [string, string] | undefined;
  /** 辩论模式：裁判 sessionId */
  debateJudge?: string | undefined;
  /** 辩论模式：轮数 */
  debateRounds?: number | undefined;
  /** 并发模式：汇总者 sessionId */
  parallelSummarizerId?: string | undefined;
  /** conductor/auto 编排跟进派发轮次上限，未设置用默认 */
  maxRounds?: number | undefined;
  maxConcurrent?: number | undefined;
  maxAgentCalls?: number | undefined;
  maxFlowDurationMs?: number | undefined;
  /** nano 相关性过滤开关：undefined 走全局默认，true/false 显式覆盖 */
  relevanceFilter?: boolean | undefined;
  archived?: boolean | undefined;
  /** 内部房（如工单绑定房）：room.list 下发但客户端默认不显示在群聊列表 */
  internal?: boolean | undefined;
  /** 房间共享黑板 */
  blackboard?: BlackboardEntry[] | undefined;
  /** 房间文件产物登记处 */
  artifacts?: Artifact[] | undefined;
  /** 房间事件时间轴 */
  events?: RoomEvent[] | undefined;
  /** room_events 已应用水位（seq 高水位）：回放只拉 seq 大于它的增量，随房间快照原子持久化 */
  eventSeq?: number | undefined;
};

export type RoomModeConfig = {
  conductorId?: string | undefined;
  parallelSummarizerId?: string | undefined;
  pipelineOrder?: string[] | undefined;
  debateSides?: [string, string] | undefined;
  debateJudge?: string | undefined;
  debateRounds?: number | undefined;
  maxRounds?: number | undefined;
  maxConcurrent?: number | undefined;
  maxAgentCalls?: number | undefined;
  maxFlowDurationMs?: number | undefined;
  memberRoles?: Record<string, string | PersonaCard> | undefined;
  aliases?: Record<string, string[]> | undefined;
  relevanceFilter?: boolean | undefined;
  internal?: boolean | undefined;
};

export function roomNoticeText(message: string, meta: unknown): string {
  const m = meta as { type?: unknown; reasonCode?: unknown } | undefined;
  if (m?.type === "budget" && (m.reasonCode === "call-limit" || m.reasonCode === "deadline")) {
    return `[room.budget:${m.reasonCode}]`;
  }
  return message;
}

export class RoomBudgetExceededError extends Error {
  readonly roomId: string;
  readonly reason: "call-limit" | "deadline";
  constructor(roomId: string, reason: "call-limit" | "deadline") {
    super(`room budget exceeded: ${reason}`);
    this.name = "RoomBudgetExceededError";
    this.roomId = roomId;
    this.reason = reason;
  }
}

export type RoomExecutionLimits = {
  maxConcurrent: number | null;
  maxCalls: number | null;
  maxFlowDurationMs: number | null;
};

export function roomExecutionLimits(room: {
  maxConcurrent?: number | undefined;
  maxAgentCalls?: number | undefined;
  maxFlowDurationMs?: number | undefined;
  maxRounds?: number | undefined;
}): RoomExecutionLimits {
  const pick = (v: number | undefined, min: number) => {
    if (v === undefined) return null;
    if (!Number.isSafeInteger(v) || v < min) {
      throw new Error(`invalid room execution limit: ${v} (expected integer >= ${min})`);
    }
    return v;
  };
  if (room.maxRounds !== undefined && (!Number.isSafeInteger(room.maxRounds) || room.maxRounds < 1)) {
    throw new Error(`invalid room execution limit: ${room.maxRounds} (expected integer >= 1)`);
  }
  const maxFlowDurationMs = pick(room.maxFlowDurationMs, 1000);
  if (maxFlowDurationMs !== null && !Number.isSafeInteger(Date.now() + maxFlowDurationMs)) {
    throw new Error(`invalid room execution limit: ${maxFlowDurationMs} (deadline not representable)`);
  }
  return {
    maxConcurrent: pick(room.maxConcurrent, 1),
    maxCalls: pick(room.maxAgentCalls, 1),
    maxFlowDurationMs,
  };
}

export type BlackboardEntry = {
  id: string;
  from: string;
  text: string;
  detail: string;
  at: number;
  /** note（默认，成员输出摘要）/ topic（话题工作记忆，供编排侧跟踪） */
  type?: "note" | "topic" | undefined;
  /** topic 开启者：成员 sessionId 或展示名，"user" 表示用户 */
  owner?: string | undefined;
  /** topic 状态：open（默认）/ resolved；note 不使用 */
  status?: "open" | "resolved" | undefined;
};

/** 成员连接通道语义：local=Hub 本地/直连 agent；remote=远端 worker（含 gateway 中继接入） */
export type MemberOrigin = "local" | "remote";

/** displayNameFor 所需的成员通道信息（agentType / local|remote），由外层按 connection 判定注入 */
export type MemberChannel = { agent?: string | undefined; origin?: MemberOrigin | undefined };

/** 成员统一展示名：成员名·agentType·origin。成员名不含群聊前缀；通道信息缺失的段自动省略 */
export function displayNameFor(
  member: { sessionId: string; name: string },
  channel?: MemberChannel,
): string {
  return [member.name, channel?.agent, channel?.origin].filter(Boolean).join("·");
}

/** 展示名消歧：重名时自动追加 (2)/(3) 后缀而非拒绝——id 才是唯一键 */
export function dedupeName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  let n = 2;
  while (taken(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}

/** room.clone：把源房间的会话级配置按新旧 sessionId 映射表重映射；未映射的旧 id 一律丢弃 */
export function remapRoomModeConfig(
  source: RoomModeConfig,
  idMap: ReadonlyMap<string, string>,
): RoomModeConfig {
  const remap = (sid?: string) => (sid ? idMap.get(sid) : undefined);
  return {
    conductorId: remap(source.conductorId),
    parallelSummarizerId: remap(source.parallelSummarizerId),
    pipelineOrder: source.pipelineOrder
      ?.map(remap)
      .filter((sid): sid is string => !!sid),
    debateSides: source.debateSides
      ? (source.debateSides.map(remap).filter((sid): sid is string => !!sid) as [string, string])
      : undefined,
    debateJudge: remap(source.debateJudge),
    debateRounds: source.debateRounds,
    maxRounds: source.maxRounds,
    maxConcurrent: source.maxConcurrent,
    maxAgentCalls: source.maxAgentCalls,
    maxFlowDurationMs: source.maxFlowDurationMs,
    relevanceFilter: source.relevanceFilter,
    internal: source.internal,
    memberRoles: source.memberRoles
      ? Object.fromEntries(
          Object.entries(source.memberRoles)
            .map(([sid, persona]) => [idMap.get(sid), persona])
            .filter(([sid]) => !!sid),
        )
      : undefined,
    aliases: source.aliases
      ? Object.fromEntries(
          Object.entries(source.aliases)
            .map(([key, ids]) => [
              key,
              ids.map((sid) => idMap.get(sid)).filter((sid): sid is string => !!sid),
            ] as [string, string[]])
            .filter(([, ids]) => ids.length > 0),
        )
      : undefined,
  };
}

const BLACKBOARD_LIMIT = 10;
const BLACKBOARD_OUTPUT_LEN = 400;

export type EventAction =
  | "add"
  | "modify"
  | "delete"
  | "rename"
  | "command"
  | "test"
  | "decision"
  | "filter";

export type RoomEvent = {
  id: string;
  author: string;
  at: number;
  action: EventAction;
  summary: string;
  path?: string | undefined;
  oldPath?: string | undefined;
  taskId?: string | undefined;
};

export type Artifact = {
  id: string;
  alias?: string | undefined;
  author: string;
  at: number;
  summary: string;
  path?: string | undefined;
  taskId?: string | undefined;
};

/** 兼容旧 persistence 的混合条目，导入时拆分 */
type LegacyArtifact = Artifact & {
  kind?: "file" | "event";
  action?: string;
  oldPath?: string;
  command?: string;
  dependsOn?: string[];
};

const ARTIFACT_LIMIT = 50;
const ARTIFACT_PROMPT_LIMIT = 10;
const ARTIFACT_SUMMARY_LEN = 240;
const EVENT_LIMIT = 200;

const FILE_REF_LIMIT = 5;
const FILE_REF_CHAR_LIMIT = 10000;
const FILE_REF_TOTAL_LIMIT = 50000;
/** #path 引用解析短期缓存 TTL：覆盖同一轮多成员 buildPrompt 的重复读盘窗口 */
const FILE_REF_CACHE_TTL_MS = 2000;
/** findFileByRelPath 全盘 BFS 的遍历节点上限，防 workspace 过大时事件循环被长时间阻塞 */
const FIND_FILE_SCAN_LIMIT = 20000;

export function isEventAction(action: string | undefined): action is EventAction {
  return (
    !!action &&
    ["add", "modify", "delete", "rename", "command", "test", "decision", "filter"].includes(action)
  );
}

const BASE_DIR = import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname);
const FILES_DIR = path.resolve(BASE_DIR, "../data/files");
const PROJECT_ROOT = path.resolve(BASE_DIR, "../..");
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, "..");

const TEXT_EXTS = new Set([
  ".txt", ".md", ".ts", ".tsx", ".js", ".jsx", ".json", ".yaml", ".yml", ".toml",
  ".css", ".html", ".htm", ".xml", ".csv", ".log", ".sh", ".bash", ".zsh", ".fish",
  ".py", ".rb", ".go", ".rs", ".java", ".kt", ".kts", ".swift", ".c", ".cpp", ".h",
  ".hpp", ".cs", ".php", ".pl", ".lua", ".sql", ".vim", ".cfg", ".ini", ".conf",
]);

function isWithin(parent: string, target: string): boolean {
  const rel = path.relative(parent, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** 统一相对路径分隔符为正斜杠，保证跨平台比较一致 */
function normalizeRel(p: string): string {
  return p.split(path.sep).join("/");
}

function mimeFromExt(ext: string): string {
  const map: Record<string, string> = {
    ".txt": "text/plain", ".md": "text/markdown", ".ts": "text/x-typescript", ".tsx": "text/x-typescript",
    ".js": "text/javascript", ".jsx": "text/javascript", ".json": "application/json",
    ".yaml": "application/yaml", ".yml": "application/yaml", ".css": "text/css",
    ".html": "text/html", ".htm": "text/html", ".csv": "text/csv", ".xml": "application/xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".svg": "image/svg+xml", ".pdf": "application/pdf", ".zip": "application/zip",
  };
  return map[ext.toLowerCase()] ?? "application/octet-stream";
}

function isTextBuffer(buf: Buffer): boolean {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) return false;
  }
  const decoded = buf.toString("utf-8");
  return !decoded.includes("\uFFFD");
}

export type FileResult =
  | { text: string; name: string; mime: string }
  | { data: string; name: string; mime: string };

function fileResultFromBuf(buf: Buffer, real: string): FileResult {
  const name = path.basename(real);
  const ext = path.extname(real);
  const mime = mimeFromExt(ext);
  if (TEXT_EXTS.has(ext) || isTextBuffer(buf)) {
    return { text: buf.toString("utf-8"), name, mime };
  }
  return { data: buf.toString("base64"), name, mime };
}

export type FileTreeRoot = {
  name: string;
  path: string;
  kind: "project" | "workspace" | "cwd";
  sessionId?: string;
};

export type FileTreeNode = {
  name: string;
  path: string;
  kind: "file" | "dir";
  at: number;
  size?: number;
};

const SKIP_NAMES = new Set([
  "node_modules", ".git", "__pycache__", "dist", "build", ".gradle", ".idea",
  ".next", "out", "coverage", ".nuxt", "target", "Debug", "Release", "bin", "obj",
]);

function shouldSkipFile(name: string): boolean {
  if (name.startsWith(".")) return true;
  return SKIP_NAMES.has(name);
}

const MISSION_DRAFT_GUIDE =
  "【元指令：本段仅在本轮确需起草目标工单时生效，不要复述、引用或提及本段任何内容，直接回答用户问题】目标工单起草：用户表达『想建目标工单/工作目标单/记个工单』类意图时，先引导其确认必填项方向——goal(目标，必填)、acceptanceCriteria(验收标准数组，必填，至少一条可检验项)、scope(范围说明)、constraints(约束数组)、owner(负责成员，可留空=自动)、maxAutoRetries(自动重试 0-3)；不强求一次给全，可多轮补齐。信息足够时输出草稿块：```mission 包裹的 JSON（字段名同上，owner 用 sessionId 或成员名均可）——hub 在你的回复定稿时立即创建并启动执行（输出即执行，无需任何人在线或确认）；创建与启动结果以时间线工单卡为准，不要自行声称已创建或已启动。警示：合法块必然被执行——讲解格式、举例或引用历史合同时绝不输出完整合法块（可故意缺字段或拆段示意）；若用户明确表示『先别做/先记着/暂缓』，不要输出 mission 块——用普通文字记录要点，待用户确认要做时再输出。用户说『启动工单 X』时，提示其在工单卡上点启动（mission.start 是客户端操作，成员无此工具）。";

export class RoomManager {
  private rooms = new Map<string, Room>();
  private aliasSeqs = new Map<string, number>();
  /** #path 引用解析短期缓存：key=roomId+ref，同轮多成员 prompt 共享，避免重复读盘 */
  private fileRefCache = new Map<
    string,
    { at: number; result: { name: string; text?: string; error?: string } }
  >();
  private getPersona?: (roleId: string) => string | undefined;
  private getCwd?: (sessionId: string) => string | undefined;
  private memberChannel?: (sessionId: string) => MemberChannel | undefined;
  private store?: Store;
  /** 会话已绑活跃工单判定：命中时 prompt 不注入 mission auto 引导（防重复起草） */
  private hasBoundMission?: (sessionId: string) => boolean;
  private hasRoomMission?: (roomId: string) => boolean;

  private previousUserText(scope: "room" | "session", id: string, currentText?: string): string | undefined {
    const entries = this.store?.read(scope, id) ?? [];
    const texts: string[] = [];
    for (let i = entries.length - 1; i >= 0 && texts.length < 3; i--) {
      const e = entries[i]!;
      if (e.kind !== "user") continue;
      if (currentText !== undefined && e.text === currentText) continue;
      texts.unshift(e.text);
    }
    return texts.length ? texts.join("\n") : undefined;
  }

  private hasMissionGuidanceIntent(
    scope: "room" | "session",
    id: string,
    text: string,
    previousText?: string,
  ): boolean {
    if (missionDraftIntent(text)) return true;
    return missionDraftFollowUp(text, previousText ?? this.previousUserText(scope, id, text));
  }

  /** mission 起草引导文案：仅「已绑活跃工单」或「本轮无工单意图」时摘除——避免每轮向无关闲聊注入元指令。房路径与单会话路径共用 */
  missionDraftGuidanceFor(sessionId: string, text?: string, previousText?: string): string {
    if (this.hasBoundMission?.(sessionId)) return "";
    if (text !== undefined && !this.hasMissionGuidanceIntent("session", sessionId, text, previousText)) return "";
    return MISSION_DRAFT_GUIDE;
  }

  setRoleResolver(getPersona: (roleId: string) => string | undefined): void {
    this.getPersona = getPersona;
  }

  setMissionBoundChecker(fn: (sessionId: string) => boolean): void {
    this.hasBoundMission = fn;
  }

  setRoomMissionChecker(fn: (roomId: string) => boolean): void {
    this.hasRoomMission = fn;
  }

  roomMissionDraftGuidanceFor(roomId: string, text?: string, previousText?: string): string {
    if (this.hasRoomMission?.(roomId)) return "";
    if (text !== undefined && !this.hasMissionGuidanceIntent("room", roomId, text, previousText)) return "";
    return MISSION_DRAFT_GUIDE;
  }

  setCwdResolver(getCwd: (sessionId: string) => string | undefined): void {
    this.getCwd = getCwd;
  }

  /** 注入成员通道信息（agentType / local|remote 判定），由外层按 member→connection 解析 */
  setMemberChannelResolver(
    fn: (sessionId: string) => MemberChannel | undefined,
  ): void {
    this.memberChannel = fn;
  }

  /** 成员统一展示名：成员名·agentType·origin */
  displayNameFor(member: { sessionId: string; name: string }): string {
    return displayNameFor(member, this.memberChannel?.(member.sessionId));
  }

  /** sessionId → 成员展示名；查不到成员时返回 fallback（默认原 sessionId）兜底 */
  displayNameForId(roomId: string, sessionId: string, fallback = sessionId): string {
    const member = this.rooms.get(roomId)?.members.find((m) => m.sessionId === sessionId);
    return member ? this.displayNameFor(member) : fallback;
  }

  setStore(store: Store): void {
    this.store = store;
  }

  private appendEvent(roomId: string, type: string, payload: Record<string, unknown>): void {
    const seq = this.store?.appendRoomEvent(roomId, type, payload);
    const room = this.rooms.get(roomId);
    // 实时事件与内存态同步变更：水位与数组快照在同一份 state 中原子落库
    if (room && seq !== undefined && seq > (room.eventSeq ?? 0)) room.eventSeq = seq;
  }

  create(
    name: string,
    members: { sessionId: string; name: string }[],
    mode: RoomMode = "mention",
    config?: RoomModeConfig,
  ): Room {
    roomExecutionLimits(config ?? {});
    const conductorId = config?.conductorId;
    if (mode === "conductor" || mode === "auto") {
      if (!conductorId || !members.some((m) => m.sessionId === conductorId)) {
        throw new Error(`${mode} room needs a valid conductorId`);
      }
    }
    if (conductorId && !members.some((m) => m.sessionId === conductorId)) {
      throw new Error("conductorId must be a member of the room");
    }
    const room: Room = {
      roomId: randomUUID().slice(0, 8),
      name,
      mode,
      conductorId,
      members: members.map((m) => ({ ...m, name: m.name.replaceAll("·", "-") })),
      memberRoles: config?.memberRoles,
      aliases: config?.aliases,
      roundRobinIndex: 0,
      parallelSummarizerId: config?.parallelSummarizerId,
      pipelineOrder: config?.pipelineOrder,
      debateSides: config?.debateSides,
      debateJudge: config?.debateJudge,
      debateRounds: config?.debateRounds,
      maxRounds: config?.maxRounds,
      maxConcurrent: config?.maxConcurrent,
      maxAgentCalls: config?.maxAgentCalls,
      maxFlowDurationMs: config?.maxFlowDurationMs,
      relevanceFilter: config?.relevanceFilter,
      internal: config?.internal,
      blackboard: [],
      artifacts: [],
      events: [],
    };
    this.rooms.set(room.roomId, room);
    this.aliasSeqs.set(room.roomId, 0);
    this.dedupMemberNames(room.roomId);
    return room;
  }

  get(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  addMember(roomId: string, sessionId: string, name: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.members.some((m) => m.sessionId === sessionId)) return false;
    room.members.push({ sessionId, name: name.replaceAll("·", "-") });
    this.dedupMemberNames(roomId);
    return true;
  }

  /** 从持久化状态恢复：拆分旧 artifact、初始化黑板 */
  import(room: Room): void {
    roomExecutionLimits(room);
    const legacy: LegacyArtifact[] = (room.artifacts ?? []) as LegacyArtifact[];
    const artifacts: Artifact[] = [];
    const events: RoomEvent[] = [];
    for (const a of legacy) {
      if (a.kind === "file" || (!a.kind && a.path)) {
        artifacts.push({
          id: a.id,
          alias: a.alias,
          author: a.author,
          at: a.at,
          summary: a.summary,
          path: a.path,
          taskId: a.taskId,
        });
      } else if (a.kind === "event") {
        const action = a.action as EventAction;
        events.push({
          id: a.id,
          author: a.author,
          at: a.at,
          action: ["add", "modify", "delete", "rename", "command", "test"].includes(action) ? action : "command",
          summary: a.summary,
          path: a.path,
          oldPath: a.oldPath,
          taskId: a.taskId,
        });
      }
    }
    const resolveAuthor = (author: string) =>
      room.members.find((m) => m.sessionId === author || m.name === author)?.sessionId ?? author;
    for (const a of artifacts) a.author = resolveAuthor(a.author);
    for (const e of events) e.author = resolveAuthor(e.author);
    if (room.events) {
      for (const e of room.events) e.author = resolveAuthor(e.author);
    }
    room.artifacts = artifacts;
    room.events = room.events ?? events ?? [];
    room.blackboard = room.blackboard ?? [];
    for (let i = 0; i < room.artifacts.length; i++) {
      if (!room.artifacts[i]!.alias) {
        room.artifacts[i]!.alias = `a${i + 1}`;
      }
    }
    for (const m of room.members) m.name = m.name.replaceAll("·", "-");
    this.rooms.set(room.roomId, room);
    this.aliasSeqs.set(room.roomId, room.artifacts.length);
    this.replayRoomEvents(room);
  }

  private replayRoomEvents(room: Room): void {
    if (!this.store) return;
    // 增量回放：快照内数组已覆盖 seq ≤ eventSeq 的历史，只拉水位之后的增量
    const events = this.store.getRoomEvents(room.roomId, room.eventSeq ?? 0);
    if (events.length === 0) return;
    for (const e of events) this.applyRoomEvent(room, e);
    room.eventSeq = events[events.length - 1]!.seq;
    let maxAlias = 0;
    for (const a of room.artifacts ?? []) {
      const m = /^a(\d+)$/.exec(a.alias ?? "");
      if (m) maxAlias = Math.max(maxAlias, Number(m[1]));
    }
    this.aliasSeqs.set(room.roomId, maxAlias);
  }

  private applyRoomEvent(
    room: Room,
    e: { seq: number; at: number; type: string; payload: Record<string, unknown> },
  ): void {
    const p = e.payload;
    if (e.type === "blackboard") {
      if (p.op === "clear") {
        room.blackboard = [];
        return;
      }
      if (p.op === "remove") {
        const id = String(p.id ?? "");
        room.blackboard = room.blackboard!.filter((b) => b.id !== id);
        return;
      }
      if (p.op === "resolve") {
        const id = String(p.id ?? "");
        const entry = room.blackboard!.find((b) => b.id === id);
        if (entry) entry.status = "resolved";
        return;
      }
      const entry = p.entry as Record<string, unknown> | undefined;
      if (entry) {
        const id = String(entry.id);
        if (room.blackboard!.some((b) => b.id === id)) return;
        room.blackboard!.push({
          id,
          from: String(entry.from),
          text: String(entry.text),
          detail: String(entry.detail ?? entry.text),
          at: Number(entry.at),
          ...(entry.type === "topic" || entry.type === "note"
            ? { type: entry.type }
            : {}),
          ...(typeof entry.owner === "string" && entry.owner
            ? { owner: entry.owner }
            : {}),
          ...(entry.status === "resolved" || entry.status === "open"
            ? { status: entry.status }
            : {}),
        });
        if (room.blackboard!.length > BLACKBOARD_LIMIT) room.blackboard!.shift();
      }
      return;
    }
    if (e.type === "event") {
      if (p.op === "clear") {
        const action = typeof p.action === "string" ? p.action : undefined;
        room.events = action ? room.events!.filter((x) => x.action !== action) : [];
        return;
      }
      if (p.op === "remove") {
        const id = String(p.id ?? "");
        room.events = room.events!.filter((x) => x.id !== id);
        return;
      }
      const ev = p.event as Record<string, unknown> | undefined;
      if (!ev) return;
      if (p.op === "update") {
        const id = String(ev.id ?? "");
        const existing = room.events!.find((x) => x.id === id);
        if (existing) {
          const action = typeof ev.action === "string" ? ev.action : undefined;
          existing.action = isEventAction(action) ? action : existing.action;
          existing.summary = String(ev.summary ?? existing.summary);
          existing.at = Number(ev.at ?? existing.at);
        }
        return;
      }
      if (room.events!.some((x) => x.id === String(ev.id))) return;
      room.events!.push(this.deserializeRoomEvent(ev, e.at));
      if (room.events!.length > EVENT_LIMIT) room.events!.shift();
      return;
    }
    if (e.type === "artifact") {
      if (p.op === "clear") {
        room.artifacts = [];
        this.aliasSeqs.set(room.roomId, 0);
        return;
      }
      if (p.op === "remove") {
        const artifactId = String(p.artifactId ?? "");
        room.artifacts = room.artifacts!.filter((a) => a.id !== artifactId);
        return;
      }
      const artifact = p.artifact as Record<string, unknown> | undefined;
      if (!artifact) return;
      const id = String(artifact.id);
      const existing = room.artifacts!.find((a) => a.id === id);
      if (existing) {
        existing.author = String(artifact.author);
        existing.summary = String(artifact.summary);
        existing.at = Number(artifact.at);
        if (artifact.taskId) existing.taskId = String(artifact.taskId);
        if (artifact.path) existing.path = String(artifact.path);
        if (artifact.alias) existing.alias = String(artifact.alias);
        room.artifacts!.splice(room.artifacts!.indexOf(existing), 1);
        room.artifacts!.push(existing);
        return;
      }
      room.artifacts!.push({
        id,
        alias: String(artifact.alias ?? this.nextAlias(room.roomId)),
        author: String(artifact.author),
        at: Number(artifact.at),
        summary: String(artifact.summary),
        ...(artifact.path ? { path: String(artifact.path) } : {}),
        ...(artifact.taskId ? { taskId: String(artifact.taskId) } : {}),
      });
      if (room.artifacts!.length > ARTIFACT_LIMIT) room.artifacts!.shift();
      return;
    }
  }

  private deserializeRoomEvent(ev: Record<string, unknown>, at: number): RoomEvent {
    const action = typeof ev.action === "string" ? ev.action : undefined;
    return {
      id: String(ev.id),
      author: String(ev.author),
      at: Number(ev.at ?? at),
      action: isEventAction(action) ? action : "command",
      summary: String(ev.summary),
      ...(ev.path ? { path: String(ev.path) } : {}),
      ...(ev.oldPath ? { oldPath: String(ev.oldPath) } : {}),
      ...(ev.taskId ? { taskId: String(ev.taskId) } : {}),
    };
  }

  roomsFor(sessionId: string): Room[] {
    return [...this.rooms.values()].filter((r) =>
      r.members.some((m) => m.sessionId === sessionId),
    );
  }

  /** 从所有群移除该成员；指挥家被移除或成员不足 2 人时解散群。返回解散的 roomId */
  removeMember(sessionId: string): string[] {
    const dissolved: string[] = [];
    for (const room of [...this.rooms.values()]) {
      if (!room.members.some((m) => m.sessionId === sessionId)) continue;
      if ((room.mode === "conductor" || room.mode === "auto") && room.conductorId === sessionId) {
        this.rooms.delete(room.roomId);
        this.removeArtifactCache(room.roomId);
        dissolved.push(room.roomId);
        continue;
      }
      room.members = room.members.filter((m) => m.sessionId !== sessionId);
      if (room.conductorId === sessionId) {
        room.conductorId = room.members[0]?.sessionId;
      }
      if (room.members.length < 2) {
        this.rooms.delete(room.roomId);
        this.removeArtifactCache(room.roomId);
        dissolved.push(room.roomId);
      }
    }
    return dissolved;
  }

  list(): Room[] {
    return [...this.rooms.values()];
  }

  delete(roomId: string): boolean {
    const ok = this.rooms.delete(roomId);
    if (ok) this.removeArtifactCache(roomId);
    return ok;
  }

  /** 清理 artifact 的磁盘缓存目录；artifactId 缺省时清整个房间的缓存目录 */
  private removeArtifactCache(roomId: string, artifactId?: string): void {
    const dir = artifactId
      ? path.join(FILES_DIR, roomId, artifactId)
      : path.join(FILES_DIR, roomId);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 缓存清理失败不阻塞主流程
    }
  }

  rename(roomId: string, name: string): Room {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`unknown room: ${roomId}`);
    room.name = name;
    return room;
  }

  archive(roomId: string, archived: boolean): Room {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`unknown room: ${roomId}`);
    room.archived = archived;
    return room;
  }

  /** 名字是否被非归档房间占用（归档对象释放原名供新房间复用） */
  nameTaken(name: string, excludeRoomId?: string): boolean {
    for (const room of this.rooms.values()) {
      if (room.roomId === excludeRoomId) continue;
      if (room.archived) continue;
      if (room.name === name) return true;
    }
    return false;
  }

  update(
    roomId: string,
    name: string,
    members: { sessionId: string; name: string }[],
    mode: RoomMode,
    config?: RoomModeConfig,
  ): Room {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`unknown room: ${roomId}`);
    if (members.length === 0) throw new Error("room needs at least 1 member");
    const has = (k: keyof RoomModeConfig) => config !== undefined && Object.hasOwn(config, k);
    const pick = <K extends keyof RoomModeConfig>(k: K): RoomModeConfig[K] | undefined =>
      has(k) ? config![k] : room[k];
    const memberIdsEarly = new Set(members.map((m) => m.sessionId));
    const resolveSel = (k: "conductorId" | "parallelSummarizerId" | "debateJudge"): string | undefined => {
      if (has(k)) return config![k] as string | undefined;
      const v = room[k] as string | undefined;
      return v !== undefined && !memberIdsEarly.has(v) ? undefined : v;
    };
    const conductorId = resolveSel("conductorId");
    const parallelSummarizerId = resolveSel("parallelSummarizerId");
    const pipelineOrder = has("pipelineOrder")
      ? (config!.pipelineOrder as string[] | undefined)
      : room.pipelineOrder?.filter((sid) => memberIdsEarly.has(sid));
    const debateSides = has("debateSides")
      ? (config!.debateSides as [string, string] | undefined)
      : room.debateSides &&
          memberIdsEarly.has(room.debateSides[0]) &&
          memberIdsEarly.has(room.debateSides[1])
        ? room.debateSides
        : undefined;
    const debateJudge = resolveSel("debateJudge");
    const debateRounds = pick("debateRounds");
    const maxRounds = pick("maxRounds");
    const maxConcurrent = pick("maxConcurrent");
    const maxAgentCalls = pick("maxAgentCalls");
    const maxFlowDurationMs = pick("maxFlowDurationMs");
    const relevanceFilter = pick("relevanceFilter");
    const memberRoles = pick("memberRoles");
    const aliases = pick("aliases");
    const memberIds = memberIdsEarly;
    const filtMap = <T>(m: Record<string, T> | undefined): Record<string, T> | undefined => {
      if (m === undefined) return undefined;
      const out: Record<string, T> = {};
      for (const [k, v] of Object.entries(m)) if (memberIds.has(k)) out[k] = v;
      return Object.keys(out).length ? out : undefined;
    };
    const filtAliases = (a: Record<string, string[]> | undefined): Record<string, string[]> | undefined => {
      if (a === undefined) return undefined;
      const out: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(a)) {
        const kept = v.filter((sid) => memberIds.has(sid));
        if (kept.length) out[k] = kept;
      }
      return Object.keys(out).length ? out : undefined;
    };
    const valid = (sid: string | undefined, what: string) => {
      if (sid !== undefined && !memberIds.has(sid)) throw new Error(`${what} must be a member of the room`);
    };
    if (has("conductorId")) valid(conductorId, "conductorId");
    if (has("parallelSummarizerId")) valid(parallelSummarizerId, "parallelSummarizerId");
    if (has("debateJudge")) valid(debateJudge, "debateJudge");
    if ((mode === "conductor" || mode === "auto") && (!conductorId || !memberIds.has(conductorId))) {
      throw new Error(`${mode} room needs a valid conductorId`);
    }
    if (has("pipelineOrder") && pipelineOrder !== undefined && pipelineOrder.some((sid) => !memberIds.has(sid))) {
      throw new Error("pipelineOrder members must be in the room");
    }
    if (has("debateSides") && debateSides !== undefined && debateSides.some((sid) => !memberIds.has(sid))) {
      throw new Error("debateSides must be members of the room");
    }
    roomExecutionLimits({ maxConcurrent, maxAgentCalls, maxFlowDurationMs, maxRounds });
    room.name = name;
    room.mode = mode;
    room.members = members;
    room.memberRoles = filtMap(memberRoles);
    room.aliases = filtAliases(aliases);
    room.conductorId = conductorId;
    room.parallelSummarizerId = parallelSummarizerId;
    room.pipelineOrder = pipelineOrder;
    room.debateSides = debateSides;
    room.debateJudge = debateJudge;
    room.debateRounds = debateRounds;
    room.maxRounds = maxRounds;
    room.maxConcurrent = maxConcurrent;
    room.maxAgentCalls = maxAgentCalls;
    room.maxFlowDurationMs = maxFlowDurationMs;
    room.relevanceFilter = relevanceFilter;
    this.dedupMemberNames(room.roomId);
    return room;
  }

  private dedupMemberNames(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const used = new Set<string>();
    for (const m of room.members) {
      let name = m.name;
      let attempt = 1;
      while (used.has(name)) {
        attempt++;
        const shortId = m.sessionId.slice(-4);
        name = `${m.name} (${shortId}${attempt > 2 ? `-${attempt}` : ""})`;
      }
      used.add(name);
      m.name = name;
    }
  }

  /** 解析 @mention，返回目标 sessionId 列表；无 mention 时返回全部成员。
   *  内置保留字 @all/@全员 与 room.aliases 自定义别名做单层展开，别名优先于同名成员名。 */
  route(roomId: string, text: string): { targets: string[]; mentioned: string[] } {
    const room = this.rooms.get(roomId);
    if (!room) return { targets: [], mentioned: [] };
    const memberIds = new Set(room.members.map((m) => m.sessionId));
    const matchedAliasNames = new Set<string>();
    const expanded = new Set<string>();
    if (/@all(?![\w-])|@全员(?![\w-])/i.test(text)) {
      matchedAliasNames.add("all");
      matchedAliasNames.add("全员");
      for (const id of memberIds) expanded.add(id);
    }
    for (const [rawKey, ids] of Object.entries(room.aliases ?? {})) {
      const key = rawKey.replace(/^@+/, "").trim();
      if (!key) continue;
      const re = new RegExp(`@${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i");
      if (!re.test(text)) continue;
      matchedAliasNames.add(key.toLowerCase());
      for (const id of ids) if (memberIds.has(id)) expanded.add(id);
    }
    const mentionedSet = new Set(expanded);
    for (const m of room.members) {
      if (matchedAliasNames.has(m.name.toLowerCase())) continue;
      const re = new RegExp(`@${m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
      if (re.test(text)) mentionedSet.add(m.sessionId);
    }
    const mentioned = room.members
      .filter((m) => mentionedSet.has(m.sessionId))
      .map((m) => m.sessionId);
    const fallback =
      [room.conductorId, room.parallelSummarizerId].find(
        (sid) => sid !== undefined && memberIds.has(sid),
      ) ?? room.members[0]?.sessionId;
    return {
      targets: mentioned.length > 0 ? mentioned : fallback !== undefined ? [fallback] : [],
      mentioned,
    };
  }

  /** 获取房间共享黑板 */
  getBlackboard(roomId: string): BlackboardEntry[] {
    const room = this.rooms.get(roomId);
    return [...(room?.blackboard ?? [])];
  }

  /** 写入蒸馏记忆条目：截断+默认 30 天 TTL，持久化到 store（不另造事件源）。
   *  近重复（措辞变体/截断扩写）不另起条目——刷新既有条目的 TTL 与来源 */
  recordMemory(roomId: string, kind: MemoryKind, text: string, source: string, expiresAt?: number): void {
    const trimmed = text.trim();
    if (!trimmed || !this.store) return;
    const now = Date.now();
    const dup = this.store
      .memoryList(roomId, now, MEMORY_LIMIT)
      .find((e) => isMemoryNearDup(e.text, trimmed));
    if (dup) {
      // 修正/扩展型新文本（归一化后旧文本是其前缀）→ 存更长的新文本而非只刷新旧的
      const extended = memoryExtends(trimmed, dup.text);
      const mergedText = extended ? trimmed : dup.text;
      if (extended) this.store.memoryRemove(roomId, Number(dup.id));
      this.store.memoryAdd(
        roomId,
        dup.kind,
        mergedText,
        source,
        now,
        expiresAt ?? now + MEMORY_TTL_MS,
      );
      return;
    }
    this.store.memoryAdd(
      roomId,
      kind,
      trimmed.length > MEMORY_TEXT_LIMIT ? `${trimmed.slice(0, MEMORY_TEXT_LIMIT)}…` : trimmed,
      source,
      Date.now(),
      expiresAt ?? Date.now() + MEMORY_TTL_MS,
    );
  }

  /** prompt 注入用：非过期记忆按新到旧取前 N 条 */
  memoryForPrompt(roomId: string): MemoryEntry[] {
    return this.store?.memoryList(roomId, Date.now(), MEMORY_PROMPT_LIMIT) ?? [];
  }

  private nextAlias(roomId: string): string {
    const seq = (this.aliasSeqs.get(roomId) ?? 0) + 1;
    this.aliasSeqs.set(roomId, seq);
    return `a${seq}`;
  }

  /** 成员展示名（成员名·agentType·origin）；入参可为 sessionId/裸名/displayName，未命中原样返回 */
  memberName(roomId: string, sessionId: string): string {
    const room = this.rooms.get(roomId);
    const member = room?.members.find(
      (m) => m.sessionId === sessionId || m.name === sessionId,
    );
    return member ? this.displayNameFor(member) : sessionId;
  }

  private resolveMember(room: Room, author?: string): { sessionId: string; name: string } | undefined {
    if (!author) return undefined;
    return room.members.find((m) => m.sessionId === author || m.name === author);
  }

  /** 读取侧 author → 成员解析：兼容 sessionId、旧裸 name、新 displayName（name·agentType·origin） */
  private resolveAuthorMember(room: Room, author: string): { sessionId: string; name: string } | undefined {
    return room.members.find(
      (m) =>
        m.sessionId === author ||
        m.name === author ||
        author === this.displayNameFor(m) ||
        author.startsWith(`${m.name}·`),
    );
  }

  private authorSessionId(room: Room, author: string): string {
    return this.resolveAuthorMember(room, author)?.sessionId ?? author;
  }

  /** 添加一个文件产物；同房间同 path 时更新已有条目 */
  addFile(
    roomId: string,
    file: Omit<Artifact, "id" | "at" | "alias"> & { content?: string | undefined },
  ): Artifact | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const list = (room.artifacts ??= []);
    const author = this.resolveMember(room, file.author)?.sessionId ?? file.author;
    const { content, ...rest } = file;
    if (rest.path) {
      const existing = list.find((a) => a.path === rest.path);
      if (existing) {
        existing.author = author;
        existing.summary = rest.summary;
        existing.at = Date.now();
        if (rest.taskId) existing.taskId = rest.taskId;
        if (content && existing.path) {
          const fileName = path.basename(existing.path);
          const destDir = path.join(FILES_DIR, roomId, existing.id);
          try {
            fs.mkdirSync(destDir, { recursive: true });
            fs.writeFileSync(path.join(destDir, fileName), content, "utf-8");
          } catch {
            // 缓存写入失败不阻塞 artifact 更新
          }
        }
        // 移到末尾，保持数组顺序与时间顺序一致（getArtifacts 倒序后最新在前）
        list.splice(list.indexOf(existing), 1);
        list.push(existing);
        this.appendEvent(roomId, "artifact", { op: "update", artifact: this.serializeArtifact(existing) });
        return existing;
      }
    }
    const item: Artifact = {
      ...rest,
      author,
      id: randomUUID().slice(0, 8),
      alias: this.nextAlias(roomId),
      at: Date.now(),
    };
    if (content && item.path) {
      const fileName = path.basename(item.path);
      const destDir = path.join(FILES_DIR, roomId, item.id);
      try {
        fs.mkdirSync(destDir, { recursive: true });
        fs.writeFileSync(path.join(destDir, fileName), content, "utf-8");
      } catch {
        // 缓存写入失败不阻塞 artifact 注册
      }
    }
    list.push(item);
    if (list.length > ARTIFACT_LIMIT) {
      const evicted = list.shift();
      if (evicted) this.removeArtifactCache(roomId, evicted.id);
    }
    this.appendEvent(roomId, "artifact", { op: "add", artifact: this.serializeArtifact(item) });
    return item;
  }

  private serializeArtifact(a: Artifact): Record<string, unknown> {
    const out: Record<string, unknown> = {
      id: a.id,
      alias: a.alias,
      author: a.author,
      at: a.at,
      summary: a.summary,
    };
    if (a.path) out.path = a.path;
    if (a.taskId) out.taskId = a.taskId;
    return out;
  }

  /** 添加一个事件到时间轴 */
  addEvent(roomId: string, event: Omit<RoomEvent, "id" | "at">): RoomEvent | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const list = (room.events ??= []);
    const author = this.resolveMember(room, event.author)?.sessionId ?? event.author;
    // 去重：同 (action, path, author) 的最后一条在 5 秒内则合并更新
    if (event.path) {
      const last = list.at(-1);
      if (last && last.action === event.action && last.path === event.path && last.author === author && Date.now() - last.at < 5000) {
        last.summary = event.summary;
        last.at = Date.now();
        return last;
      }
    }
    const item: RoomEvent = {
      ...event,
      author,
      id: randomUUID().slice(0, 8),
      at: Date.now(),
    };
    list.push(item);
    if (list.length > EVENT_LIMIT) list.shift();
    this.appendEvent(roomId, "event", { event: this.serializeRoomEvent(item) });
    return item;
  }

  private serializeRoomEvent(e: RoomEvent): Record<string, unknown> {
    const out: Record<string, unknown> = {
      id: e.id,
      author: e.author,
      at: e.at,
      action: e.action,
      summary: e.summary,
    };
    if (e.path) out.path = e.path;
    if (e.oldPath) out.oldPath = e.oldPath;
    if (e.taskId) out.taskId = e.taskId;
    return out;
  }

  /** fs 写入事件：5 秒窗口内同路径的 modify 事件（tool_call edit 先到）被修正为准确 action，避免重复 */
  addFileEvent(roomId: string, event: Omit<RoomEvent, "id" | "at">): RoomEvent | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const list = (room.events ??= []);
    const author = this.resolveMember(room, event.author)?.sessionId ?? event.author;
    if (event.path) {
      const last = list.at(-1);
      if (last && last.action === "modify" && last.path === event.path && last.author === author && Date.now() - last.at < 5000) {
        last.action = event.action;
        last.summary = event.summary;
        last.at = Date.now();
        this.appendEvent(roomId, "event", { op: "update", event: this.serializeRoomEvent(last) });
        return last;
      }
    }
    return this.addEvent(roomId, event);
  }

  /** 兼容旧 API：根据 kind 分发到 addFile / addEvent */
  addArtifact(
    roomId: string,
    artifact: {
      kind: "file" | "event";
      author: string;
      summary: string;
      path?: string | undefined;
      oldPath?: string | undefined;
      taskId?: string | undefined;
      action?: string | undefined;
      content?: string | undefined;
      alias?: string | undefined;
    },
  ): Artifact | RoomEvent | undefined {
    if (artifact.kind === "file") {
      return this.addFile(roomId, {
        author: artifact.author,
        summary: artifact.summary,
        path: artifact.path,
        taskId: artifact.taskId,
        content: artifact.content,
      });
    }
    return this.addEvent(roomId, {
      author: artifact.author,
      action: isEventAction(artifact.action) ? artifact.action : "command",
      summary: artifact.summary,
      path: artifact.path,
      oldPath: artifact.oldPath,
      taskId: artifact.taskId,
    });
  }

  /** 获取房间文件产物列表（按时间倒序） */
  getArtifacts(roomId: string, limit = ARTIFACT_PROMPT_LIMIT): Artifact[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    return [...(room.artifacts ?? [])].reverse().slice(0, limit);
  }

  /** 获取房间事件时间轴（按时间倒序） */
  getEvents(roomId: string, limit = EVENT_LIMIT): RoomEvent[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    return [...(room.events ?? [])].reverse().slice(0, limit);
  }

  /** 从登记处移除某个产物（不删除磁盘文件） */
  removeArtifact(roomId: string, artifactId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.artifacts) return false;
    const before = room.artifacts.length;
    room.artifacts = room.artifacts.filter((a) => a.id !== artifactId);
    if (room.artifacts.length < before) {
      this.removeArtifactCache(roomId, artifactId);
      this.appendEvent(roomId, "artifact", { op: "remove", artifactId });
      return true;
    }
    return false;
  }

  /** 清空房间的产物登记处 */
  clearArtifacts(roomId: string): number {
    const room = this.rooms.get(roomId);
    if (!room || !room.artifacts) return 0;
    const before = room.artifacts.length;
    room.artifacts = [];
    this.removeArtifactCache(roomId);
    if (before > 0) this.appendEvent(roomId, "artifact", { op: "clear" });
    return before;
  }

  /** 删除房间时间轴中的单个事件 */
  removeEvent(roomId: string, eventId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.events) return false;
    const before = room.events.length;
    room.events = room.events.filter((e) => e.id !== eventId);
    if (room.events.length < before) {
      this.appendEvent(roomId, "event", { op: "remove", id: eventId });
      return true;
    }
    return false;
  }

  /** 清空房间的事件时间轴；可指定 action 只清空某一类 */
  clearEvents(roomId: string, action?: string): number {
    const room = this.rooms.get(roomId);
    if (!room || !room.events) return 0;
    if (!action) {
      const before = room.events.length;
      room.events = [];
      if (before > 0) this.appendEvent(roomId, "event", { op: "clear" });
      return before;
    }
    const before = room.events.length;
    room.events = room.events.filter((e) => e.action !== action);
    const removed = before - room.events.length;
    if (removed > 0) this.appendEvent(roomId, "event", { op: "clear", action });
    return removed;
  }

  private resolveAllowedRoots(roomId: string, author?: string): { path: string; kind: "project" | "workspace" | "cwd"; sessionId?: string }[] {
    const room = this.rooms.get(roomId);
    const roots: { path: string; kind: "project" | "workspace" | "cwd"; sessionId?: string }[] = [];
    if (this.getCwd && room) {
      if (author) {
        const member = this.resolveAuthorMember(room, author);
        if (member) {
          const cwd = this.getCwd(member.sessionId);
          if (cwd) roots.push({ path: cwd, kind: "cwd", sessionId: member.sessionId });
        }
      } else {
        for (const member of room.members) {
          const cwd = this.getCwd(member.sessionId);
          if (cwd) roots.push({ path: cwd, kind: "cwd", sessionId: member.sessionId });
        }
      }
    }
    roots.push({ path: PROJECT_ROOT, kind: "project" });
    roots.push({ path: WORKSPACE_ROOT, kind: "workspace" });
    return roots;
  }

  /** Hub 数据目录（含 hub.db 与 gateway 私有凭证文件）不对客户端文件接口开放；仅允许 artifacts 缓存目录 */
  private isHubDataPath(real: string): boolean {
    const dir = this.store?.dir;
    if (!dir) return false;
    const resolvedDir = path.resolve(dir);
    const resolved = path.resolve(real);
    if (!isWithin(resolvedDir, resolved)) return false;
    return !isWithin(FILES_DIR, resolved);
  }

  private resolveEntry(input: string, roots: string[], kind?: "file" | "dir"): { real: string; root: string } | undefined {
    for (const root of roots) {
      const loc = path.resolve(root, input);
      try {
        const real = fs.realpathSync(loc);
        if (!isWithin(root, real)) continue;
        if (this.isHubDataPath(real)) continue;
        const stat = fs.statSync(real);
        if (kind === "file" && !stat.isFile()) continue;
        if (kind === "dir" && !stat.isDirectory()) continue;
        return { real, root };
      } catch {
        continue;
      }
    }
    return undefined;
  }

  private resolveEntryPath(
    roomId: string,
    input: string,
    author?: string,
    kind?: "file" | "dir",
  ): { real: string; root: string } | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const roots = this.resolveAllowedRoots(roomId, author).map((r) => r.path);
    return this.resolveEntry(input, roots, kind);
  }

  private resolveTargetPath(
    roomId: string,
    input: string,
    author?: string,
  ): { real: string; root: string } | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const roots = this.resolveAllowedRoots(roomId, author).map((r) => r.path);
    return this.resolveTarget(input, roots);
  }

  private resolveSessionTargetPath(sessionId: string, input: string): { real: string; root: string } | undefined {
    const roots = this.sessionFileRoots(sessionId).map((r) => r.path);
    return this.resolveTarget(input, roots);
  }

  private resolveTarget(input: string, roots: string[]): { real: string; root: string } | undefined {
    for (const root of roots) {
      const parent = path.resolve(root, path.dirname(input));
      try {
        const realParent = fs.realpathSync(parent);
        if (!isWithin(root, realParent)) continue;
        if (this.isHubDataPath(realParent)) continue;
        const real = path.join(realParent, path.basename(input));
        if (!isWithin(root, real)) continue;
        if (this.isHubDataPath(real)) continue;
        return { real, root };
      } catch {
        continue;
      }
    }
    return undefined;
  }

  /** 在允许根目录下按相对路径尾缀查找文件，解决 agent 在子目录运行产出的路径偏移 */
  private findFileByRelPath(
    roots: string[],
    relPath: string,
  ): { real: string; root: string } | undefined {
    const parts = relPath.split(/[\\/]/).filter(Boolean);
    if (parts.length === 0) return undefined;
    const joined = parts.join("/");
    let visited = 0;
    for (const root of roots) {
      const queue: string[] = [root];
      while (queue.length) {
        if (visited >= FIND_FILE_SCAN_LIMIT) return undefined;
        const dir = queue.shift()!;
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        visited += entries.length;
        for (const e of entries) {
          const child = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (shouldSkipFile(e.name)) continue;
            if (this.isHubDataPath(child)) continue;
            queue.push(child);
          } else if (e.isFile()) {
            try {
              const real = fs.realpathSync(child);
              if (!isWithin(root, real)) continue;
              if (this.isHubDataPath(real)) continue;
              const tail = path
                .relative(root, real)
                .replace(/\\/g, "/")
                .split("/")
                .filter(Boolean)
                .slice(-parts.length)
                .join("/");
              if (tail === joined) {
                return { real, root };
              }
            } catch {
              /* ignore */
            }
          }
        }
      }
    }
    return undefined;
  }

  /** 将项目内文件复制到 Hub 缓存，并生成/更新 file artifact */
  sendFile(roomId: string, filePath: string, author?: string, summary?: string): Artifact | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const found = this.resolveEntryPath(roomId, filePath, author, "file");
    if (!found) throw new Error("path outside project root");
    const { real, root } = found;
    const rel = normalizeRel(path.relative(root, real));
    const existing = room.artifacts?.find((a) => a.path === rel);
    if (existing) {
      existing.summary = summary ?? rel;
      existing.author = author ?? existing.author;
      existing.at = Date.now();
      this.appendEvent(roomId, "artifact", { op: "update", artifact: this.serializeArtifact(existing) });
    }
    const artifact = existing ?? this.addFile(roomId, {
      author: author ?? "我",
      summary: summary ?? rel,
      path: rel,
    });
    if (!artifact) return undefined;
    const destDir = path.join(FILES_DIR, roomId, artifact.id);
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, path.basename(real));
    fs.copyFileSync(real, dest);
    this.addEvent(roomId, {
      action: existing ? "modify" : "add",
      author: author ?? "系统",
      summary: existing ? `修改 ${rel}` : `新增 ${rel}`,
      path: rel,
    });
    return artifact;
  }

  /** 根据 artifact id / alias / path 读取缓存或原始文件内容 */
  getFile(roomId: string, ref: string): FileResult {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("unknown room");
    const lowerRef = ref.toLowerCase();
    const all = room.artifacts ?? [];
    const a = all.find((x) =>
      x.id.toLowerCase() === lowerRef ||
      (x.alias?.toLowerCase() === lowerRef) ||
      (x.path?.toLowerCase() === lowerRef) ||
      (x.path && path.basename(x.path).toLowerCase() === lowerRef)
    );

    if (a?.path) {
      const fileName = path.basename(a.path);
      const cachePath = path.join(FILES_DIR, roomId, a.id, fileName);
      const roots = this.resolveAllowedRoots(roomId, a.author).map((r) => r.path);

      const seen = new Set<string>();
      const candidates: { root: string; loc: string }[] = [];
      const add = (root: string, loc: string) => {
        if (seen.has(loc)) return;
        seen.add(loc);
        candidates.push({ root, loc });
      };
      add(FILES_DIR, cachePath);
      for (const root of roots) {
        add(root, path.resolve(root, a.path));
      }

      for (const { root, loc } of candidates) {
        try {
          const resolved = fs.realpathSync(loc);
          if (!isWithin(root, resolved)) continue;
          if (this.isHubDataPath(resolved)) continue;
          const stat = fs.statSync(resolved);
          if (!stat.isFile()) continue;
          return fileResultFromBuf(fs.readFileSync(resolved), resolved);
        } catch {
          /* try next */
        }
      }

      // diff artifact 优先展示 diff 摘要，避免子目录搜索到当前文件版本
      if (a.summary.startsWith("diff --git")) {
        return { text: a.summary, name: fileName, mime: "text/plain" };
      }

      // 文件可能在子目录中（例如 agent 在子项目运行 diff，路径只含 src/...）
      const found = this.findFileByRelPath(roots, a.path);
      if (found) {
        try {
          return fileResultFromBuf(fs.readFileSync(found.real), found.real);
        } catch {
          /* 继续 fallback */
        }
      }
    }

    // 文件树直接路径读取：ref 不是 artifact 时，按允许路径直接读取
    if (ref.includes("/") || path.isAbsolute(ref)) {
      const found = this.resolveEntryPath(roomId, ref, undefined, "file");
      if (found) {
        return fileResultFromBuf(fs.readFileSync(found.real), found.real);
      }
    }

    if (!a) throw new Error("file not found");
    throw new Error("file not readable");
  }

  /** 删除房间允许路径内的文件，并生成 delete 事件 */
  deleteFile(roomId: string, filePath: string, author?: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("unknown room");
    const found = this.resolveEntryPath(roomId, filePath, author, "file");
    if (!found) {
      const target = this.resolveTargetPath(roomId, filePath, author);
      if (!target) throw new Error("path outside project root");
      throw new Error("file not found");
    }
    const { real, root } = found;
    if (!fs.existsSync(real)) throw new Error("file not found");
    fs.unlinkSync(real);
    const rel = normalizeRel(path.relative(root, real));
    const removed = (room.artifacts ?? []).filter((a) => a.path === rel);
    room.artifacts = (room.artifacts ?? []).filter((a) => a.path !== rel);
    for (const a of removed) {
      this.removeArtifactCache(roomId, a.id);
      this.appendEvent(roomId, "artifact", { op: "remove", artifactId: a.id });
    }
    this.addEvent(roomId, {
      action: "delete",
      author: author ?? "系统",
      summary: "删除",
      path: rel,
    });
    return true;
  }

  /** 重命名房间允许路径内的文件，并生成 rename 事件 */
  renameFile(roomId: string, from: string, to: string, author?: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("unknown room");
    const fromFound = this.resolveEntryPath(roomId, from, author, "file");
    if (!fromFound) throw new Error("source path outside project root");
    const toFound = this.resolveTarget(to, [fromFound.root]);
    if (!toFound) throw new Error("target path outside project root");
    const { real: fromReal, root: fromRoot } = fromFound;
    if (!fs.existsSync(fromReal)) throw new Error("source file not found");
    if (fs.existsSync(toFound.real)) throw new Error("target file already exists");
    fs.renameSync(fromReal, toFound.real);
    const oldRel = normalizeRel(path.relative(fromRoot, fromReal));
    const newRel = normalizeRel(path.relative(toFound.root, toFound.real));
    for (const a of room.artifacts ?? []) {
      if (a.path === oldRel) {
        a.path = newRel;
        this.appendEvent(roomId, "artifact", { op: "update", artifact: this.serializeArtifact(a) });
      }
    }
    this.addEvent(roomId, {
      action: "rename",
      author: author ?? "系统",
      summary: "重命名",
      path: newRel,
      oldPath: oldRel,
    });
    return true;
  }

  /** 获取房间可用的文件树根目录 */
  fileRoots(roomId: string): FileTreeRoot[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    const roots = new Map<string, FileTreeRoot>();
    if (this.getCwd) {
      for (const member of room.members) {
        const cwd = this.getCwd(member.sessionId);
        if (cwd && !roots.has(cwd)) {
          roots.set(cwd, { name: `@${member.name}`, path: cwd, kind: "cwd", sessionId: member.sessionId });
        }
      }
    }
    return [...roots.values()];
  }

  private buildFileTreeNodes(real: string, root: string): FileTreeNode[] {
    const entries = fs.readdirSync(real, { withFileTypes: true });
    const nodes: FileTreeNode[] = [];
    for (const entry of entries) {
      if (shouldSkipFile(entry.name)) continue;
      const full = path.join(real, entry.name);
      const stat = fs.statSync(full);
      nodes.push({
        name: entry.name,
        path: full,
        kind: entry.isDirectory() ? "dir" : "file",
        at: stat.mtimeMs,
        ...(stat.isFile() ? { size: stat.size } : {}),
      });
    }
    // 文件夹排在前面，其次按修改时间倒序
    return nodes.sort((a, b) => {
      if (a.kind === "dir" && b.kind !== "dir") return -1;
      if (a.kind !== "dir" && b.kind === "dir") return 1;
      return b.at - a.at;
    });
  }

  /** 列出指定目录下的文件与文件夹（仅一层，已过滤隐藏/构建目录） */
  listFiles(roomId: string, dirPath: string, author?: string): FileTreeNode[] {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error("unknown room");
    const found = this.resolveEntryPath(roomId, dirPath, author, "dir");
    if (!found) throw new Error("dir not found");
    return this.buildFileTreeNodes(found.real, found.root);
  }

  /** 获取指定 session 可用的文件树根目录（只显示会话 cwd，不暴露项目/工作区根目录） */
  sessionFileRoots(sessionId: string): FileTreeRoot[] {
    const roots = new Map<string, FileTreeRoot>();
    if (this.getCwd) {
      const cwd = this.getCwd(sessionId);
      if (cwd) roots.set(cwd, { name: "当前工作目录", path: cwd, kind: "cwd", sessionId });
    }
    return [...roots.values()];
  }

  /** 列出指定 session 目录下的文件与文件夹（仅一层，已过滤隐藏/构建目录） */
  sessionListFiles(sessionId: string, dirPath: string): FileTreeNode[] {
    const roots = this.sessionFileRoots(sessionId).map((r) => r.path);
    const found = this.resolveEntry(dirPath, roots, "dir");
    if (!found) throw new Error("dir not found");
    return this.buildFileTreeNodes(found.real, found.root);
  }

  /** 读取指定 session 的文件内容 */
  sessionGetFile(sessionId: string, ref: string): FileResult {
    // session 没有 artifact 注册表，只支持绝对路径或直接路径
    if (!ref.includes("/") && !path.isAbsolute(ref)) throw new Error("file not found");
    const roots = this.sessionFileRoots(sessionId).map((r) => r.path);
    const found = this.resolveEntry(ref, roots, "file");
    if (!found) throw new Error("file not found");
    const { real } = found;
    const buf = fs.readFileSync(real);
    const ext = path.extname(real);
    const mime = mimeFromExt(ext);
    const fileName = path.basename(real);
    if (TEXT_EXTS.has(ext) || isTextBuffer(buf)) {
      return { text: buf.toString("utf-8"), name: fileName, mime };
    }
    return { data: buf.toString("base64"), name: fileName, mime };
  }

  /** 删除指定 session 允许路径内的文件 */
  sessionDeleteFile(sessionId: string, filePath: string): { deleted: boolean; rel: string } {
    const roots = this.sessionFileRoots(sessionId).map((r) => r.path);
    const found = this.resolveEntry(filePath, roots, "file");
    if (!found) {
      const target = this.resolveSessionTargetPath(sessionId, filePath);
      if (!target) throw new Error("path outside project root");
      throw new Error("file not found");
    }
    if (!fs.existsSync(found.real)) throw new Error("file not found");
    fs.unlinkSync(found.real);
    return { deleted: true, rel: normalizeRel(path.relative(found.root, found.real)) };
  }

  /** 重命名指定 session 允许路径内的文件 */
  sessionRenameFile(sessionId: string, from: string, to: string): { renamed: boolean; fromRel: string; toRel: string } {
    const roots = this.sessionFileRoots(sessionId).map((r) => r.path);
    const fromFound = this.resolveEntry(from, roots, "file");
    if (!fromFound) throw new Error("source path outside project root");
    const toFound = this.resolveTarget(to, [fromFound.root]);
    if (!toFound) throw new Error("target path outside project root");
    if (!fs.existsSync(fromFound.real)) throw new Error("source file not found");
    if (fs.existsSync(toFound.real)) throw new Error("target file already exists");
    fs.renameSync(fromFound.real, toFound.real);
    return {
      renamed: true,
      fromRel: normalizeRel(path.relative(fromFound.root, fromFound.real)),
      toRel: normalizeRel(path.relative(toFound.root, toFound.real)),
    };
  }

  /** 解析文本中显式引用的 artifact alias / id / path */
  parseArtifactRefs(roomId: string, text: string): string[] {
    const room = this.rooms.get(roomId);
    if (!room || !room.artifacts) return [];
    const aliasToId = new Map<string, string>();
    const idSet = new Set<string>();
    for (const a of room.artifacts) {
      idSet.add(a.id);
      if (a.alias) aliasToId.set(a.alias, a.id);
      if (a.alias) aliasToId.set(a.alias.toLowerCase(), a.id);
      idSet.add(a.id.toLowerCase());
    }
    const refs = new Set<string>();

    // artifact:xxx / artifact[xxx] / [xxx]
    const bracketRe = /\[([a-zA-Z0-9_-]{1,32})\]/g;
    const explicitRe = /(?:^|[\s@，,;；:：])\[?artifact[:：]\/??\s*([a-zA-Z0-9_-]{1,32})\]?/gi;
    const wordRe = /(?:^|[\s（(，,;；:："'"'‘’“”])([a-zA-Z0-9_-]{2,32})(?=[\s）)，,;；。!！?？"'"'‘’“”\]\n]|$)/g;

    const checkAndAdd = (token: string) => {
      const lower = token.toLowerCase();
      const id = idSet.has(token) ? token : idSet.has(lower) ? lower : undefined;
      if (id) refs.add(id);
      const byAlias = aliasToId.get(token) ?? aliasToId.get(lower);
      if (byAlias) refs.add(byAlias);
    };

    for (const m of text.matchAll(bracketRe)) checkAndAdd(m[1]!);
    for (const m of text.matchAll(explicitRe)) checkAndAdd(m[1]!);
    for (const m of text.matchAll(wordRe)) checkAndAdd(m[1]!);

    // 也匹配路径：artifact.path 在文本中完整出现
    for (const a of room.artifacts) {
      if (a.path && this.containsPath(text, a.path)) {
        refs.add(a.id);
      }
    }
    return [...refs];
  }

  private containsPath(text: string, path: string): boolean {
    const re = new RegExp(`(?:^|[\\s"'“”‘’（(])${this.escapeRegExp(path)}(?=[\\s"'“”‘’）)。,;；，!！?？]|$)`);
    return re.test(text);
  }

  private escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** 解析文本中的 #path 引用 */
  parseFileRefs(text: string): string[] {
    const refs = new Set<string>();
    const re = /(?:^|[\s（(，,;；:：])#([^#\s][^\s，,;；。!！?？\)\]\n]*)/g;
    for (const m of text.matchAll(re)) {
      const ref = m[1]!.replace(/\/+$/g, "");
      if (ref) refs.add(ref);
    }
    return [...refs];
  }

  private readFileRef(
    roomId: string,
    ref: string,
  ): { name: string; text?: string; error?: string } {
    const key = `${roomId}\n${ref}`;
    const hit = this.fileRefCache.get(key);
    if (hit && Date.now() - hit.at < FILE_REF_CACHE_TTL_MS) return hit.result;
    const result = this.readFileRefUncached(roomId, ref);
    if (this.fileRefCache.size >= 500) this.fileRefCache.clear();
    this.fileRefCache.set(key, { at: Date.now(), result });
    return result;
  }

  private readFileRefUncached(
    roomId: string,
    ref: string,
  ): { name: string; text?: string; error?: string } {
    const fileFound = this.resolveEntryPath(roomId, ref, undefined, "file");
    if (fileFound) {
      const { real } = fileFound;
      const name = path.basename(real);
      try {
        const buf = fs.readFileSync(real);
        const ext = path.extname(real);
        if (TEXT_EXTS.has(ext) || isTextBuffer(buf)) {
          return { name, text: buf.toString("utf-8") };
        }
        return { name, text: "[二进制文件，已省略内容]" };
      } catch {
        return { name, error: "无法读取文件" };
      }
    }
    const dirFound = this.resolveEntryPath(roomId, ref, undefined, "dir");
    if (dirFound) {
      const { real, root } = dirFound;
      const nodes = this.buildFileTreeNodes(real, root);
      const listing =
        nodes.map((n) => `${n.name}${n.kind === "dir" ? "/" : ""}`).join("\n") ||
        "（空文件夹）";
      return { name: path.basename(real), text: listing };
    }
    return { name: ref, error: "未找到文件或文件夹" };
  }

  /** 获取与当前任务相关的 artifact */
  getArtifactsForPrompt(
    roomId: string,
    excludeSessionId: string,
    context?: { taskId?: string; dependsOn?: string[]; refs?: string[] },
  ): Artifact[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    const all = room.artifacts ?? [];
    const refs = context?.refs;
    if (refs && refs.length > 0) {
      const refSet = new Set(refs.map((r) => r.toLowerCase()));
      const matched = [...all].filter(
        (a) =>
          refSet.has(a.id.toLowerCase()) ||
          (a.alias && refSet.has(a.alias.toLowerCase())) ||
          (a.path && refSet.has(a.path.toLowerCase())) ||
          (a.taskId && refSet.has(a.taskId.toLowerCase())),
      );
      // 显式引用时不过滤作者，因为用户指定
      return matched.reverse().slice(0, ARTIFACT_PROMPT_LIMIT);
    }
    const deps = context?.dependsOn;
    if (deps && deps.length > 0) {
      const set = new Set(deps);
      return [...all]
        .filter((a) => set.has(a.taskId ?? "") && this.authorSessionId(room, a.author) !== excludeSessionId)
        .reverse()
        .slice(0, ARTIFACT_PROMPT_LIMIT);
    }
    return this.getArtifacts(roomId)
      .filter((a) => this.authorSessionId(room, a.author) !== excludeSessionId)
      .slice(0, ARTIFACT_PROMPT_LIMIT);
  }

  /** 构造发给某个成员的最终 prompt：注入房间上下文、共享黑板与 artifact 登记处 */
  buildPrompt(
    roomId: string,
    text: string,
    excludeSessionId: string,
    quote?: { author: string; text: string },
    persona?: string | PersonaCard,
    artifactContext?: { taskId?: string; dependsOn?: string[]; refs?: string[] },
    promptOptions?: { missionGuidance?: "direct" | "none" },
  ): string {
    const room = this.rooms.get(roomId)!;
    const roleValue = room.memberRoles?.[excludeSessionId];
    const effective = persona ?? roleValue;
    const resolved =
      typeof effective === "object" && effective !== null
        ? serializePersonaCard(effective)
        : effective
          ? (this.getPersona?.(effective) ?? effective)
          : undefined;
    const board = (room.blackboard ?? [])
      .filter((e) => e.from !== excludeSessionId && (e.type ?? "note") === "note")
      .slice(-BLACKBOARD_LIMIT);
    const artifacts = this.getArtifactsForPrompt(roomId, excludeSessionId, artifactContext);
    const others = room.members
      .filter((m) => m.sessionId !== excludeSessionId)
      .map((m) => `@${sanitizeInline(m.name)}`)
      .join(" ");
    const lines = [
      `[群聊「${sanitizeInline(room.name)}」| 其他成员: ${others || "无"}]`,
    ];
    if (resolved) {
      lines.push(`你的角色设定：${sanitizeBlock(resolved)}`);
    } else {
      lines.push("你在一个多 agent 协作群聊中。用户和其他 agent 的最近结论如下：");
    }
    if (board.length === 0) {
      lines.push("（暂无）");
    } else {
      for (const e of board) {
        const detail = e.detail || e.text;
        const body = sanitizeBlock(detail);
        if (detail.length > BLACKBOARD_OUTPUT_LEN && (quote?.text === detail || quote?.text === body || text.includes(body))) continue;
        lines.push(`- ${sanitizeInline(e.from)}: ${body}`);
      }
    }
    const mems = this.memoryForPrompt(roomId);
    if (mems.length > 0) {
      lines.push("", "长期记忆（蒸馏）：");
      for (const m of mems) lines.push(`- [${m.kind}] ${sanitizeBlock(m.text)}`);
    }
    lines.push(
      "",
      "检索工具：需要更早的房史时调用 RPC `room.history.search`，参数 roomId(必填)、query(关键词≤100字)、author、fromAt/toAt(毫秒时间窗)、beforeId(分页游标)、limit(≤50)——返回 {entries, hasMore}，beforeId 取上一页最旧 entry.id 继续翻页。",
    );
    const missionGuidance = promptOptions?.missionGuidance === "none" ? "" : this.roomMissionDraftGuidanceFor(roomId, text);
    if (missionGuidance) lines.push("", missionGuidance);
    if (artifacts.length > 0) {
      lines.push("", "最近产物（文件）：");
      for (const a of artifacts) {
        const parts = [a.alias ? `[${a.alias}]` : `[${a.id}]`, `@${sanitizeInline(this.memberName(roomId, a.author))}`];
        if (a.path) parts.push(sanitizeInline(a.path));
        parts.push(sanitizeBlock(a.summary.slice(0, ARTIFACT_SUMMARY_LEN)));
        lines.push(`- ${parts.join(" ")}`);
      }
    }
    const fileRefs = this.parseFileRefs(text).slice(0, FILE_REF_LIMIT);
    if (fileRefs.length > 0) {
      lines.push("", "相关文件：");
      let total = 0;
      for (const [i, ref] of fileRefs.entries()) {
        if (total >= FILE_REF_TOTAL_LIMIT) {
          lines.push(`- ... 还有 ${fileRefs.length - i} 个文件未加载（超出总大小限制）`);
          break;
        }
        const result = this.readFileRef(roomId, ref);
        if (result.error) {
          lines.push(`- #${ref}：${result.error}`);
          continue;
        }
        let content = result.text ?? "";
        if (content.length > FILE_REF_CHAR_LIMIT) {
          content = `${content.slice(0, FILE_REF_CHAR_LIMIT)}\n（已截断，原始大小 ${content.length} 字符）`;
        }
        if (total + content.length > FILE_REF_TOTAL_LIMIT) {
          lines.push(`- ... 还有 ${fileRefs.length - i} 个文件未加载（超出总大小限制）`);
          break;
        }
        total += content.length;
        const body = content
          .split("\n")
          .map((line) => `  ${line}`)
          .join("\n");
        lines.push(`- #${ref}（${result.name}）：\n${body}`);
      }
    }
    if (quote) {
      lines.push("", `用户引用了 ${sanitizeInline(quote.author)} 的消息："${sanitizeBlock(quote.text)}"`);
    }
    lines.push("", `用户消息：${text}`);
    return lines.join("\n");
  }

  /** 同步更新所有包含该 session 的群中成员显示名 */
  updateMemberName(sessionId: string, name: string): string[] {
    const touched: string[] = [];
    for (const room of this.rooms.values()) {
      const member = room.members.find((m) => m.sessionId === sessionId);
      if (member) {
        member.name = name.replaceAll("·", "-");
        this.dedupMemberNames(room.roomId);
        touched.push(room.roomId);
      }
    }
    return touched;
  }

  /** 把某个成员的 sessionId 替换为新的 sessionId，用于空会话重建 */
  updateMemberSessionId(oldSessionId: string, newSessionId: string): string[] {
    const touched: string[] = [];
    for (const room of this.rooms.values()) {
      const member = room.members.find((m) => m.sessionId === oldSessionId);
      if (member) {
        member.sessionId = newSessionId;
        if (room.conductorId === oldSessionId) room.conductorId = newSessionId;
        if (room.parallelSummarizerId === oldSessionId) room.parallelSummarizerId = newSessionId;
        if (room.debateJudge === oldSessionId) room.debateJudge = newSessionId;
        if (room.debateSides) {
          room.debateSides = room.debateSides.map((s) =>
            s === oldSessionId ? newSessionId : s,
          ) as [string, string];
        }
        if (room.pipelineOrder) {
          room.pipelineOrder = room.pipelineOrder.map((s) =>
            s === oldSessionId ? newSessionId : s,
          );
        }
        if (room.aliases) {
          for (const ids of Object.values(room.aliases)) {
            for (let i = 0; i < ids.length; i++) {
              if (ids[i] === oldSessionId) ids[i] = newSessionId;
            }
          }
        }
        if (room.memberRoles && room.memberRoles[oldSessionId] !== undefined) {
          room.memberRoles[newSessionId] = room.memberRoles[oldSessionId];
          delete room.memberRoles[oldSessionId];
        }
        touched.push(room.roomId);
      }
    }
    return touched;
  }

  /** 开启一个话题条目（type:"topic"，默认 open） */
  openTopic(roomId: string, text: string, owner?: string): BlackboardEntry | undefined {
    const room = this.rooms.get(roomId);
    if (!room) return undefined;
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    const board = (room.blackboard ??= []);
    const entry: BlackboardEntry = {
      id: randomUUID().slice(0, 8),
      from: owner?.trim() || "user",
      text: trimmed,
      detail: trimmed,
      at: Date.now(),
      type: "topic",
      owner: owner?.trim() || "user",
      status: "open",
    };
    board.push(entry);
    if (board.length > BLACKBOARD_LIMIT) board.shift();
    this.appendEvent(roomId, "blackboard", { op: "add", entry });
    return entry;
  }

  /** 标记话题已结：不删条目只置 status */
  resolveTopic(roomId: string, id: string): boolean {
    const room = this.rooms.get(roomId);
    const entry = room?.blackboard?.find((e) => e.id === id);
    if (!entry || (entry.type ?? "note") !== "topic") return false;
    if (entry.status === "resolved") return false;
    entry.status = "resolved";
    this.appendEvent(roomId, "blackboard", { op: "resolve", id });
    return true;
  }

  /** 仍 open 的话题（按开启顺序，最多 10 条） */
  openTopics(roomId: string): BlackboardEntry[] {
    const room = this.rooms.get(roomId);
    return (room?.blackboard ?? [])
      .filter((e) => (e.type ?? "note") === "topic" && (e.status ?? "open") === "open")
      .slice(-10);
  }

  /** flow 结束归档：[sinceAt, untilAt] 窗口内开启且仍 open 的话题置 resolved，返回条数 */
  resolveTopicsSince(roomId: string, sinceAt: number, untilAt = Date.now()): number {
    const room = this.rooms.get(roomId);
    if (!room?.blackboard) return 0;
    let n = 0;
    for (const e of room.blackboard) {
      if ((e.type ?? "note") !== "topic" || (e.status ?? "open") !== "open") continue;
      if (e.at < sinceAt || e.at > untilAt) continue;
      e.status = "resolved";
      this.appendEvent(roomId, "blackboard", { op: "resolve", id: e.id });
      n++;
    }
    return n;
  }

  /** 删除黑板上的某条摘要 */
  removeBlackboard(roomId: string, id: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.blackboard) return false;
    const before = room.blackboard.length;
    const idx = room.blackboard.findIndex((e) => e.id === id);
    if (idx >= 0) room.blackboard.splice(idx, 1);
    if (room.blackboard.length < before) this.appendEvent(roomId, "blackboard", { op: "remove", id });
    return room.blackboard.length < before;
  }

  /** 清空房间黑板 */
  clearBlackboard(roomId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.blackboard || room.blackboard.length === 0) return false;
    room.blackboard.length = 0;
    this.appendEvent(roomId, "blackboard", { op: "clear" });
    return true;
  }

  /** 某个 session 一轮结束后，把输出摘要写上黑板（供其他成员参考） */
  recordOutput(roomId: string, sessionId: string, sessionName: string, output: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.members.some((m) => m.sessionId === sessionId)) return false;
    const detail = output.trim();
    const text = detail.replace(/\s+/g, " ").slice(0, BLACKBOARD_OUTPUT_LEN).replace(/[\uD800-\uDBFF]$/, "");
    if (!text) return false;
    const board = (room.blackboard ??= []);
    const entry: BlackboardEntry = { id: randomUUID(), from: sessionName, text, detail, at: Date.now(), type: "note" };
    board.push(entry);
    if (board.length > BLACKBOARD_LIMIT) board.shift();
    this.appendEvent(roomId, "blackboard", { op: "add", entry });
    return true;
  }
}
