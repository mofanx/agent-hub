export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | JsonValue[];

export type JsonObject = Record<string, JsonValue>;

export type ConnectionState = "connecting" | "open" | "reconnecting" | "offline";

export interface OutboxSummary {
  clientMessageId: string;
  scopeKey: string;
  profileLabel: string;
  scopeLabel: string;
  text: string;
  queuedAt: number;
  status: "pending" | "sending" | "uncertain" | "failed";
  current: boolean;
  attachmentNames: string[];
}

export interface ConnProfile {
  name: string;
  address: string;
  token: string;
  /** gateway 模式的 X-Public-Token；非空时走 Tauri 原生 WS（Header 通道） */
  publicToken?: string;
  /** Hub 侧身份标识（来自 gateway.register 响应），用于同一 gateway 上区分不同 Hub 的档案 */
  hubIdentity?: string;
}

export interface ConnectionInfo {
  id: string;
  name: string;
  agent: string;
  token: string;
  address: string;
  cwd: string;
  online: boolean;
  local: boolean;
  error?: string;
  /** 远端后端最近心跳/接入时刻（Hub 写入，离线排障用） */
  lastSeen?: number;
}

/** 能力契约（渲染契约）：undefined=未知字段宽容回退旧判定，false=诚实空态，true=支持 */
export interface SessionCaps {
  image?: boolean;
  embeddedContext?: boolean;
  resume?: boolean;
  configOptions?: boolean;
  toolCall?: boolean;
  fork?: boolean;
  close?: boolean;
  steer?: boolean;
  midTurn?: boolean;
  nativeGoal?: boolean;
  quota?: boolean;
  auth?: "none" | "apiKeyEnv" | "agentAuth";
}

export interface SessionInfo {
  sessionId: string;
  cwd: string;
  name: string;
  busy: boolean;
  agent: string;
  backendType?: string;
  caps?: SessionCaps;
  address: string;
  connectionId: string | null;
  offline: boolean;
  archived: boolean;
}

export interface RoomModeConfig {
  conductorId?: string | null;
  parallelSummarizerId?: string | null;
  pipelineOrder?: string[] | null;
  debateSides?: [string, string] | null;
  debateJudge?: string | null;
  debateRounds?: number | null;
  maxRounds?: number | null;
  relevanceFilter?: boolean | null;
  maxConcurrent?: number | null;
  maxAgentCalls?: number | null;
  maxFlowDurationMs?: number | null;
}

export interface RoomBudgetView {
  id?: string;
  usedCalls: number;
  maxCalls: number | null;
  maxConcurrent: number | null;
  deadlineAt: number | null;
  stopped: boolean;
  reason?: string;
}

export interface FlowArtifact {
  type: "file" | "event";
  action?: string;
  path?: string;
  summary: string;
}

export interface EventInfo {
  id: string;
  author: string;
  at: number;
  action: "add" | "modify" | "delete" | "rename" | "command" | "test";
  summary: string;
  path?: string;
  oldPath?: string;
  taskId?: string;
}

export interface BlackboardInfo {
  id: string;
  from: string;
  text: string;
  detail: string;
  at: number;
  /** note（默认）/ topic（话题工作记忆） */
  type?: string;
  /** topic 开启者：成员 sessionId/展示名，"user" 表示用户 */
  owner?: string;
  /** topic 状态：open（默认）/ resolved */
  status?: string;
}

export interface FileTreeRoot {
  name: string;
  path: string;
  kind: string;
  sessionId?: string;
}

export interface FileTreeNode {
  name: string;
  path: string;
  kind: string;
  at: number;
  size?: number;
}


export interface VerificationEvidenceDetail {
  summary?: string;
  baseline?: string;
  diff?: string;
  reproSteps?: string[];
  command?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  artifactRefs?: string[];
}

/** 结构化等待原因（flow 级，向后兼容旧字符串 waitingFor）；未知 kind 客户端回退旧文案 */
export interface FlowWaiting {
  kind: string;
  phase?: string;
  since?: number;
  waitingFor?: string;
  member?: string;
  targetMember?: string;
  taskId?: string;
  question?: string;
  nextActions?: string[];
}

export interface AcceptanceEvidence {
  taskId?: string;
  kind?: string;
  summary?: string;
  by?: string;
  exitCode?: number;
  verdict?: string;
}

export interface AcceptanceMatrixItem {
  index?: number;
  criterion: string;
  /** satisfied | blocked（失败/阻塞） | unverified；未知值按 unverified 渲染 */
  status?: string;
  evidence?: AcceptanceEvidence[];
}

export interface AcceptanceMatrix {
  total?: number;
  satisfied?: number;
  unverified?: number;
  blocked?: number;
  items?: AcceptanceMatrixItem[];
}

export interface FlowVerification {
  by: string;
  verdict: string;
  evidence: string;
  evidenceDetail?: VerificationEvidenceDetail;
  backendToolCallId?: string;
}

export interface BackendToolRun {
  toolCallId: string;
  status: string;
  exitCode?: number;
  at: number;
}

export interface FlowTask {
  id: string;
  sessionId: string;
  name: string;
  status: "pending" | "running" | "done" | "failed";
  /** 最近一次派发时刻（过程钻取窗口下界，Hub 可选透出） */
  dispatchedAt?: number;
  /** 进入终态的时刻（过程钻取窗口上界，Hub 可选透出） */
  finishedAt?: number;
  task: string;
  dependsOn: string[];
  artifacts: FlowArtifact[];
  failureMessage?: string;
  output?: string;
  retries?: number;
  /** 任务挂起等待求助回复：目标成员名或 "user" */
  waitingFor?: string;
  waitingQuestion?: string;
  /** 待答复的求助交换 id，用于 room.message 的 replyTo 定向答复 */
  waitingHelpId?: string;
  /** 其他成员对本任务的独立验证记录 */
  verifications?: FlowVerification[];
  verificationStatus?: "unverified" | "member_pass" | "member_nonpass";
  automaticCheck?: {
    status?: string;
    exitCode?: number;
    snapshotHash?: string;
    snapshotCurrent?: boolean;
    reason?: string;
    detail?: string;
    stdoutTruncated?: boolean;
    stderrTruncated?: boolean;
  };
  backendRuns?: BackendToolRun[];
  backendClaimMatch?: boolean;
  backendClaimStatus?:
    | "matched"
    | "missing_member_command"
    | "missing_member_exit_code"
    | "no_completed_backend_run"
    | "backend_exit_unknown"
    | "backend_mismatch";
  verifyCheckId?: string;
  /** 实现者为可复核交付提交的证据 */
  baseline?: string;
  diff?: string;
  reproSteps?: string[];
  verifyCommand?: string;
  verifyExitCode?: number;
  verifyStdout?: string;
  verifyStderr?: string;
  reassigned?: boolean;
}

export interface ArtifactInfo {
  id: string;
  alias?: string;
  author: string;
  at: number;
  summary: string;
  path?: string;
  taskId?: string;
}

export interface FlowInfo {
  roomId: string;
  missionId?: string;
  failureMessage?: string;
  /** 编排实例 id（Hub 生成，跨重启稳定）；旧 Hub 快照可能缺失 */
  flowId?: string;
  phase: string;
  budget?: RoomBudgetView;
  goal?: string;
  mode?: string;
  startedAt?: number;
  finishedAt?: number;
  acceptanceCriteria?: string[];
  /** 旧字符串等待语义（向后兼容） */
  waitingFor?: string;
  waiting?: FlowWaiting;
  acceptanceMatrix?: AcceptanceMatrix;
  iteration?: number;
  maxIterations?: number | null;
  progress: { done: number; running: number; pending: number; failed: number; total: number };
  tasks: FlowTask[];
  /** 流程进行中用户补充并已并入的信息 */
  supplements?: string[];
  clarificationId?: string;
  clarificationQuestions?: string[];
}

/** 房史 kind:"flow" 条目内嵌的卡片快照（Hub toCardSnapshot 白名单截断版） */
export interface FlowCardSnapshot {
  flowId: string;
  missionId?: string;
  failureMessage?: string;
  phase: string;
  budget?: RoomBudgetView;
  goal?: string;
  mode?: string;
  startedAt?: number;
  finishedAt?: number;
  acceptanceCriteria?: string[];
  waitingFor?: string;
  waiting?: FlowWaiting;
  acceptanceMatrix?: AcceptanceMatrix;
  progress: { done: number; running: number; pending: number; failed: number; total: number };
  tasks: FlowTask[];
  supplements?: string[];
  clarificationId?: string;
  clarificationQuestions?: string[];
}

export interface RoomInfo {
  roomId: string;
  name: string;
  mode: string;
  conductorId: string | null;
  members: [string, string][];
  /** sessionId → hub 拼接展示名（name·agent·origin）；旧 hub 缺省回退 members 原名 */
  memberDisplay?: Record<string, string>;
  /** sessionId → 归属连接 id：同 sessionId 跨连接碰撞时 caps 查找的双键维度 */
  memberConns?: Record<string, string>;
  archived: boolean;
  /** 当前房间中正在发言的 sessionId */
  activeSpeaker?: string | null;
  subMode?: string | null;
  reason?: string | null;
  /** 成员角色卡：sessionId -> persona（字符串或 PersonaCard 结构卡） */
  memberRoles?: Record<string, string | PersonaCard> | null;
  /** @mention 集合别名：别名 -> sessionId 列表（含内置保留字 @all/@全员 由 hub 展开） */
  aliases?: Record<string, string[]> | null;
  /** 并行/集思广益：汇总者 sessionId */
  parallelSummarizerId?: string | null;
  /** 流水线：成员执行顺序 */
  pipelineOrder?: string[] | null;
  /** 辩论：正方/反方 sessionId */
  debateSides?: [string, string] | null;
  /** 辩论：裁判 sessionId */
  debateJudge?: string | null;
  /** 辩论：轮数 */
  debateRounds?: number | null;
  maxRounds?: number | null;
  relevanceFilter?: boolean | null;
  maxConcurrent?: number | null;
  maxAgentCalls?: number | null;
  maxFlowDurationMs?: number | null;
  /** IFC 敏感度标签：shared/private（默认 shared） */
  sensitivity?: string;
  /** 内部房（如工单执行房）：列表默认隐藏，跳转不受限 */
  internal?: boolean;
}

export interface RoleInfo {
  id: string;
  name: string;
  persona: string;
  cwd: string | null;
  agent: string | null;
  address: string | null;
  connectionId: string | null;
  builtin: boolean;
}

export interface SearchHit {
  scope: string;
  scopeId: string;
  author: string;
  text: string;
  at?: number;
  id?: number;
}

export interface SearchGroup {
  scope: string;
  scopeId: string;
  count: number;
  previews: SearchHit[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
  thoughtTokens?: number;
}

export interface ContextUsage {
  used: number;
  size: number;
  costAmount?: number;
  costCurrency?: string;
}

export interface CompactionLiveState {
  compactionId: string;
  status: string;
  source: string;
  inferred?: boolean;
  error?: string;
  at: number;
  expiresAt?: number;
}

export interface Attachment {
  mimeType: string;
  base64: string;
  name: string;
}

export interface ModelInfo {
  uid: string;
  label: string;
  family: string;
  vendor: string;
  slug: string;
  aliases: string[];
  costTier: string;
  costSummary?: string;
  isCurrent?: boolean;
  backend: ModelBackend;
}

export type ModelBackend = "devin" | "claude" | "codex" | "opencode" | "openclaw" | "deepseek" | "codebuddy" | "goose" | "custom";

export const KNOWN_AGENT_TYPES = ["devin", "claude", "codex", "opencode", "openclaw", "deepseek", "codebuddy", "goose"];

export interface QuotaWindow {
  remainingPercent: number;
  usedPercent: number;
  resetAtUnix?: number;
}

export interface BackendQuota {
  backend: string;
  available: boolean;
  planName?: string;
  billingStrategy?: string;
  daily?: QuotaWindow;
  weekly?: QuotaWindow;
  updatedAt?: number;
  error?: string;
}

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

export interface BackendConfig {
  id: string;
  name: string;
  type: ModelBackend;
  enabled: boolean;
  config?: Record<string, string>;
}

export type SessionConfigScalar = string | boolean | number;

export interface SessionConfigOptionValue {
  value: string;
  name: string;
  description?: string;
}

export interface SessionConfigOption {
  id: string;
  name: string;
  category?: string;
  type?: string;
  currentValue?: SessionConfigScalar;
  options?: SessionConfigOptionValue[];
}

export type ChatItem =
  | { kind: "user"; at?: number; historyId?: number; text: string; author: string; attachments?: Attachment[]; quoteAuthor?: string; quoteText?: string; clientMessageId?: string; sendStatus?: "pending" | "sending" | "sent" | "uncertain" | "failed" | "dismissed";
  deliveryTracked?: boolean;
  attachmentNames?: string[];
  sendError?: "context" | "expired" | "upload";
  uploadPercent?: number;
  /** 工单派发产生的条目：气泡上展示归因标记 */
  missionId?: string }
  | { kind: "system"; at?: number; historyId?: number; text: string; author: string; meta?: { type?: string; reasonCode?: string; member?: string } }
  | { kind: "assistant"; at?: number; historyId?: number; id: number; text: string; author: string; usage?: TokenUsage; quoteAuthor?: string; quoteText?: string; replyText?: string; /** 流式进行中：渲染层用轻量纯文本，turn 结束后完整 markdown 重排 */ streaming?: boolean; /** live 条目出生时见过的最大持久化 id：去重时只接受出生后落库的行，免疫时钟偏斜 */ birthHistoryId?: number }
  | { kind: "thought"; at?: number; historyId?: number; id: number; text: string; author: string; quoteAuthor?: string; quoteText?: string; streaming?: boolean; birthHistoryId?: number; liveSessionId?: string }
  | { kind: "tool"; at?: number; historyId?: number; toolCallId: string; title: string; status: string; author: string; birthHistoryId?: number; liveSessionId?: string }
  | { kind: "plan"; at?: number; historyId?: number; entries: string[]; author: string; birthHistoryId?: number; liveSessionId?: string }
  | { kind: "error"; at?: number; historyId?: number; text: string; author: string }
  | {
      kind: "process";
      at?: number;
      historyId?: number;
      author: string;
      /** 过程卡配对键（dedupe/状态更新）；空串不配对 */
      processId: string;
      sessionId: string;
      /** 会话归属连接：同 sessionId 跨连接碰撞时 caps 查找的双键维度 */
      connectionId?: string;
      turnStartAt?: number;
      turnEndAt?: number;
      /** 过程明细在 session history 的实际落库上界（append 时刻） */
      historyEndAt?: number;
      steps: number;
      taskId?: string;
      status: string;
      /** 派发卡：已派发子任务数及列表（meta 内嵌，无需懒加载） */
      dispatchCount?: number;
      dispatchTasks?: { id?: string; to?: string; task?: string }[];
      /** 所属编排/工单：goal 单行展示 + missionId 存在时提供工单跳转 */
      flowId?: string;
      missionId?: string;
      goal?: string;
      /** Hub canonical 压缩边界卡（meta.type=compaction）；普通执行过程卡缺省 */
      processType?: string;
      compactionId?: string;
      compactionSource?: string;
      processError?: string;
    }
  | {
      kind: "permission";
      at?: number;
      historyId?: number;
      requestId: string;
      title: string;
      options: [string, string][];
      answered: string | null;
      author: string;
    }
  | {
      kind: "elicitation";
      at?: number;
      historyId?: number;
      requestId: string;
      message: string;
      fields: ElicitationField[];
      answered: "accepted" | "declined" | "cancelled" | null;
      author: string;
    }
  | {
      kind: "flow";
      at?: number;
      historyId?: number;
      flowId: string;
      snapshot: FlowCardSnapshot;
      author: string;
    }
  | {
      kind: "decision";
      at?: number;
      historyId?: number;
      meta: DecisionMeta;
      author: string;
    }
  | {
      kind: "mission";
      at?: number;
      historyId?: number;
      missionId: string;
      snapshot: MissionCardSnapshot;
      author: string;
    };

/** 工单锚卡（kind:"mission" 房史条目的 text JSON）：轻快照，活态按 missionId join missions */
export type MissionCardSnapshot = {
  v: number;
  missionId: string;
  goal: string;
  status: string;
  reasonCode?: string;
  criteria: { index: number; text: string }[];
};

/** 决策卡（kind:"decision" 房史条目的 text JSON）：permission/elicitation 统一审批 */
export type DecisionMeta = {
  v: number;
  decisionId: string;
  requestId: string;
  type: "permission" | "elicitation";
  title: string;
  options: { id: string; label: string; kind?: string }[];
  requestedBy: string;
  sessionId: string;
  roomId?: string;
  status: "pending" | "answered" | "revoked" | "expired";
  scope: "once" | "task" | "always";
  answer?: { optionId?: string; label?: string; action?: string };
  grantKey?: string;
  /** hub 判定授权无法按工具区分（toolCall 无判别字段）→ 隐藏合成粒度选择器 */
  scopeLocked?: boolean;
  auto?: boolean;
  at: number;
};

/** 成员人设结构卡（hub PersonaCard 镜像，persona 必填其余可选） */
export type PersonaCard = {
  persona: string;
  tone?: string;
  boundaries?: string;
  examples?: string;
};

export type Screen = "connect" | "sessions" | "chat" | "room" | "settings" | "schedule";

export type ScheduleMode = "simple" | "cron";

export type SimpleSchedule = {
  mode: "simple";
  kind: "daily" | "interval" | "once";
  time?: string;
  intervalMinutes?: number;
  at?: number;
};

export type CronSchedule = {
  mode: "cron";
  expr: string;
};

export type Schedule = SimpleSchedule | CronSchedule;

export type ScheduledTask = {
  id: string;
  name: string;
  targetType: "session" | "room";
  targetId: string;
  targetName: string;
  message: string;
  schedule: Schedule;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
  createdAt: number;
  missionTemplate?: {
    sourceMissionId: string;
    roomId: string;
    goal: string;
    acceptanceCriteria: string[];
    scope: string;
    constraints: string[];
    ownerSessionId: string;
    maxAutoRetries: number;
  };
  missionAutoStart?: boolean;
  /** 事件唤醒配置：存在则房内指定事件可触发本任务（kind=event 时必有） */
  eventTrigger?: { events: string[]; debounceMs?: number; maxPerHour?: number };
};

export type TaskLog = {
  id: string;
  taskId: string;
  taskName: string;
  targetType: "session" | "room";
  targetId: string;
  targetName: string;
  message: string;
  at: number;
  success: boolean;
  error: string | null;
};

export interface SlashCommand {
  name: string;
  description: string;
}

export interface SkillInfo {
  name: string;
  description: string;
  location: string;
  scope: "project" | "user";
}

export interface AppConfig {
  profiles: ConnProfile[];
  pinned: string[];
  pinnedAt?: Record<string, number>;
  pinnedRooms?: Record<string, number>;
  cwds: string[];
  commands: string[];
  theme: string;
  lang: string;
  sendKey?: "enter" | "ctrl-enter";
  modelRecents?: Record<string, string[]>;
  last: { address: string; token: string } | null;
}

export type MissionStatus = "draft" | "active" | "review" | "closed";

/** 观测式 goal 快照（devin session_info_update._meta["cognition.ai/goal"] 经 hub session.goal 透传） */
export interface SessionGoal {
  objective: string;
  status: string; // "active" | "complete" | "cleared" | "unknown"
  id?: string;
  turns?: number;
}

export interface MissionExecutionTarget {
  missionId: string;
  roomId: string;
  flowId?: string;
  taskId?: string;
  dispatchedAt?: number;
  anchorAt?: number;
  nonce: number;
}

export interface MissionSupplement {
  id: string;
  at: number;
  text: string;
}

export interface MissionInfo {
  id: string;
  roomId: string;
  goal: string;
  acceptanceCriteria: string[];
  scope: string;
  constraints: string[];
  ownerSessionId: string;
  /** 会话 promote 绑定：由哪个会话升级而来 */
  boundSessionId?: string;
  sourceId?: string;
  execution?: {
    id: string;
    mode: string;
    sessionId: string;
  };
  status: MissionStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  flowId?: string;
  flow?: Record<string, unknown>;
  output?: string;
  error?: string;
  reasonCode?: string;
  acceptance?: { at: number; note: string };
  supplements: MissionSupplement[];
  parentMissionId?: string;
  reworkReason?: string;
  maxAutoRetries: number;
  autoRetryCount: number;
  revision: number;
  alreadyExists?: boolean;
}

export interface DecisionInfo {
  v: number;
  decisionId: string;
  requestId: string;
  type: "permission" | "elicitation";
  title: string;
  options: { id: string; label: string; kind?: string }[];
  context?: Record<string, unknown>;
  requestedBy: string;
  sessionId: string;
  roomId?: string;
  status: "pending" | "answered" | "revoked" | "expired";
  scope: string;
  at: number;
}

export interface MissionCreateInput {
  roomId: string;
  goal: string;
  acceptanceCriteria: string[];
  scope: string;
  constraints: string[];
  ownerSessionId?: string;
  maxAutoRetries?: number;
  sourceId?: string;
  start?: boolean;
}
