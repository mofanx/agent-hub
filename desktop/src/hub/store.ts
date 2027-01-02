import { create } from "zustand";
import { createTauriSocket, resolveGateway, clearResolveCache } from "./tauri-ws-transport";
import {
  buildGatewayRegisterParams,
  mergeGatewayProfiles,
  migrateProfile,
  parseGatewayRegisterResult,
  type GatewayRegisterMode,
  type GatewayRegisterResult,
} from "./gateway-profile";
import type {
  AppConfig,
  ArtifactInfo,
  BackendConfig,
  BlackboardInfo,
  ChatItem,
  ConnProfile,
  ConnectionInfo,
  ConnectionState,
  ContextUsage,
  CompactionLiveState,
  ElicitationField,
  DecisionMeta,
  PersonaCard,
  ElicitationValue,
  EventInfo,
  FlowArtifact,
  FlowCardSnapshot,
  MissionCardSnapshot,
  FlowInfo,
  ModelInfo,
  ModelBackend,
  BackendQuota,
  MissionInfo,
  MissionExecutionTarget,
  MissionCreateInput,
  MissionStatus,
  DecisionInfo,
  Attachment,
  RoomInfo,
  RoomModeConfig,
  RoleInfo,
  ScheduledTask,
  Screen,
  SearchGroup,
  SearchHit,
  SessionConfigOption,
  SessionCaps,
  SessionGoal,
  SessionInfo,
  SkillInfo,
  SlashCommand,
  TaskLog,
  OutboxSummary,
} from "./types";
import { KNOWN_AGENT_TYPES } from "./types";
import { HubClient, HubRpcCancelledError, HubRpcError } from "./client";
import { attachmentBytes, uploadAttachments } from "./drafts";
import {
  loadConfig,
  saveConfig,
  setTrayTooltip,
  setTrayMenu,
  showNotification,
  requestNotificationPermission,
  isNotificationPermissionGranted,
} from "./commands";
import { stringsFor } from "./strings";
import { rememberRecentModel, type ModelRecents } from "./model-prefs";

type SelectedIds = { sessions: string[]; rooms: string[] };

const isRpcCancellation = (error: unknown) =>
  error instanceof HubRpcCancelledError || (error as { name?: string })?.name === "HubRpcCancelledError";
const isRecoveryStale = (error: unknown) => (error as { message?: string })?.message === "recovery_stale";
const ignoreRpcCancellation = (error: unknown) => {
  if (isRpcCancellation(error) || isRecoveryStale(error)) return;
  throw error;
};


type ScopeSeen = {
  artifacts?: Set<string>;
  events?: Set<string>;
  board?: Set<string>;
  counts?: { artifact: number; event: number; blackboard: number };
};

interface State {
  client: HubClient | null;
  profiles: ConnProfile[];
  pinnedIds: string[];
  pinnedAt: Record<string, number>;
  pinnedRoomAt: Record<string, number>;
  recentCwds: string[];
  customCommands: string[];
  defaultCommands: string[];
  screen: Screen;
  themeMode: string;
  lang: string;
  sendKey: "enter" | "ctrl-enter";
  connecting: boolean;
  connectError: string | null;
  /** 链路断开/重连中（显式 disconnect 与 close 事件置位，恢复完成复位） */
  linkDown: boolean;
  connectionState: ConnectionState;
  deliveryReady: boolean;
  deliveryProtocol: number;
  deliveryHubId: string | null;
  deliveryOrigin: string | null;
  deliveryMaxAge?: number;
  outboxError: "corrupt" | "storage" | "full" | "attachments" | "unsupported" | "unavailable" | "upgrade" | null;
  /** 未送达外发计数（pending/sending/uncertain） */
  outboxPending: number;
  outboxEntries: OutboxSummary[];
  agentStatus: string;
  sessions: SessionInfo[];
  rooms: RoomInfo[];
  roles: RoleInfo[];
  skills: SkillInfo[];
  connections: ConnectionInfo[];
  agentTypes: string[];
  currentSession: SessionInfo | null;
  currentRoom: RoomInfo | null;
  currentArtifacts: ArtifactInfo[] | null;
  currentEvents: EventInfo[] | null;
  blackboard: BlackboardInfo[] | null;
  chatItems: ChatItem[];
  busyIds: string[];
  /** member.status 事件维护的成员在线状态（sessionId → online/generating/offline） */
  memberStatus: Record<string, string>;
  quote: [string, string] | null;
  fileRefToInsert: string | null;
  /** 各类新增内容计数（打开对应面板时清零） */
  newCounts: { artifact: number; event: number; blackboard: number };
  searchQuery: string;
  searchResults: SearchHit[];
  searchGroups: SearchGroup[];
  jumpToAt: number | null;
  jumpQuery: string;
  selectedIds: SelectedIds;
  itemSeq: number;
  drawerOpen: boolean;
  currentProfile: ConnProfile | null;
  flow: FlowInfo | null;
  historyHasMore: boolean;
  historyLoading: boolean;
  historySearchContext: boolean;
  sessionUsage: Record<string, ContextUsage>;
  /** live 压缩状态：只保留状态和元数据，绝不保留 ephemeral summary 正文 */
  sessionCompactions: Record<string, CompactionLiveState>;
  modelList: ModelInfo[];
  modelCurrent: string;
  modelFilter: string;
  modelRecents: ModelRecents;
  showModelPicker: boolean;
  /** 当前选中会话的非模型 ACP 配置项（mode/thought_level 等） */
  sessionConfigOptions: SessionConfigOption[];
  backendQuota: BackendQuota | null;
  memberQuotas: Record<string, BackendQuota>;
  editRoomTarget: RoomInfo | null;
  /** 群聊模式：成员模型信息（sessionId -> { name, backend, model }） */
  roomMemberModels: Record<string, { name: string; backend: string; backendType?: string; model: string; connectionId?: string }>;
  /** 群聊模式：当前选中的成员标签 sessionId */
  selectedMemberSession: string | null;
  backends: BackendConfig[];
  pendingAttachments: Attachment[];
  historyCache: Record<string, ChatItem[]>;
  historyCacheKeys: string[];
  seenCache: Record<string, ScopeSeen>;
  fileUpdateAt: number;
  scheduledTasks: ScheduledTask[];
  taskLogs: TaskLog[];
  missions: MissionInfo[];
  /** 观测式 goal 快照（sessionId→快照）：session.goal 广播喂入，纯展示 */
  sessionGoals: Record<string, SessionGoal>;
  /** hub 是否支持 mission.* API；探测失败（unknown method）保持 false 隐藏入口 */
  missionSupported: boolean;
  missionChecked: boolean;
  missionLoading: boolean;
  missionError: string | null;
  missionFocusId: string | null;
  missionExecutionTarget: MissionExecutionTarget | null;
  pendingDecisions: DecisionInfo[];
  decisionLoading: boolean;
}

interface Actions {
  init(): Promise<void>;
  loadConfigFromDisk(): Promise<void>;
  persistConfig(): Promise<void>;

  togglePin(sessionId: string): void;
  toggleRoomPin(roomId: string): void;
  noteCwd(cwd: string): void;
  removeCwd(cwd: string): void;
  addCommand(text: string): void;
  removeCommand(text: string): void;
  deleteProfile(p: ConnProfile): void;
  updateThemeMode(mode: string): void;
  updateLang(lang: string): void;
  updateSendKey(key: "enter" | "ctrl-enter"): void;

  connect(address: string, token: string, name?: string, publicToken?: string): Promise<void>;
  disconnect(): void;
  toggleDrawer(): void;
  closeDrawer(): void;
  switchProfile(p: ConnProfile): void;
  refreshAll(): Promise<void>;
  /** 断线重连增量恢复：room.sync 快照校准 + afterId 增量历史（truncated/异常回退全量） */
  reconnectRecovery(): Promise<void>;
  refreshBusy(): void;

  createSession(
    cwd: string,
    name: string,
    connectionId: string,
    roleId?: string,
  ): Promise<void>;
  createRole(
    name: string,
    persona: string,
    cwd: string,
    connectionId?: string,
  ): Promise<void>;
  /** 客户端添加 gateway：把 wss 根地址应用到 Hub 侧，由其广播给所有 agent */
  registerGateway(url: string, gatewayToken: string, mode?: GatewayRegisterMode): Promise<GatewayRegisterResult | null>;
  createConnection(
    name: string,
    agent: string,
    address: string,
    cwd: string,
    token?: string,
    local?: boolean,
  ): Promise<void>;
  deleteConnection(id: string): Promise<void>;
  deleteRole(id: string): Promise<void>;
  createRoom(
    name: string,
    memberIds: string[],
    mode: string,
    config?: RoomModeConfig,
    memberRoles?: Record<string, string | PersonaCard>,
  ): Promise<void>;
  updateRoom(
    room: RoomInfo,
    name: string,
    memberIds: string[],
    mode: string,
    config?: RoomModeConfig,
    memberRoles?: Record<string, string | PersonaCard>,
  ): Promise<void>;

  openChat(session: SessionInfo, anchorAt?: number): void;
  openRoom(room: RoomInfo, anchorAt?: number, options?: { readOnly?: boolean; missionTarget?: MissionExecutionTarget }): Promise<void>;
  openMission(id: string): void;
  openMissionClear(): void;
  retryMissionLocation(): Promise<void>;
  openMissionExecution(id: string, context?: { flowId?: string; taskId?: string; dispatchedAt?: number; at?: number }): Promise<void>;
  clearJumpToAt(): void;
  resumeSession(session: SessionInfo, autoOpen?: boolean): Promise<void>;
  resumeOne(session: SessionInfo): Promise<SessionInfo | null>;
  archiveSession(session: SessionInfo, archived: boolean): Promise<void>;
  archiveRoom(room: RoomInfo, archived: boolean): Promise<void>;
  deleteSession(session: SessionInfo): Promise<void>;
  deleteSessions(sessionIds: string[]): Promise<void>;
  deleteRooms(roomIds: string[]): Promise<void>;
  batchDelete(sessionIds: string[], roomIds: string[]): Promise<void>;
  renameSession(session: SessionInfo, name: string): Promise<void>;
  cloneSession(session: SessionInfo): Promise<SessionInfo | null>;
  renameRoom(room: RoomInfo, name: string): Promise<void>;
  cloneRoom(room: RoomInfo, newName: string): Promise<RoomInfo | null>;
  newChat(): void;

  sendPrompt(text: string, qOverride?: [string, string] | null, attsOverride?: Attachment[] | null): boolean;
  sendRoomMessage(text: string, opts?: { replyTo?: string; quote?: [string, string] | null; atts?: Attachment[] | null }): boolean;
  sendLiveControl(scopeKey: string, params: Record<string, unknown>, userItem: Extract<ChatItem, { kind: "user" }>): boolean;
  /** 生成中的 follow-up 队列：发送排入队尾，回合空闲后按序冲刷 */
  followUps: { key: string; text: string; at: number; replyTo?: string; quote?: [string, string]; atts?: Attachment[] }[];
  queueFollowUp(text: string, replyTo?: string): void;
  removeFollowUp(index: number): void;
  /** 当前 scope 空闲时冲刷一条队首消息；返回是否冲刷了 */
  flushFollowUp(): void;
  checkOutgoing(clientMessageId: string): void;
  dismissOutgoing(clientMessageId: string, includeParked?: boolean): void;
  /** member.status 种子：进房/进会话时拉一次全量，后续靠事件增量 */
  refreshMemberStatus(): Promise<void>;
  stopCurrent(): void;
  cancelFlow(): Promise<void>;
  answerPermission(requestId: string, optionId: string, optionName: string): void;
  answerElicitation(
    requestId: string,
    action: "accept" | "decline" | "cancel",
    content?: Record<string, ElicitationValue>,
  ): void;

  search(query: string): Promise<void>;
  openSearchHit(hit: SearchHit): void;
  backToList(): void;

  toggleBypass(arg?: string): void;
  /** 当前 hub 端 bypass 状态（null=未查询/查询失败），设置页据此渲染开关态 */
  bypassState: boolean | null;
  refreshBypass(): void;
  setQuote(quote: [string, string] | null): void;

  selectSession(id: string): void;
  selectRoom(id: string): void;
  clearSelection(): void;

  sessionName(sessionId: string): string;
  sessionOrigin(s: SessionInfo): string;
  displayName(s: SessionInfo): string;
  connTag(): string | null;
  slashCommands: SlashCommand[];
  isGenerating(): boolean;

  inScope(sessionId: string): boolean;
  shouldShowInRoom(sessionId: string): boolean;
  applyUpdate(sessionId: string, u: Record<string, unknown>): void;
  loadHistory(method: string, idKey: string, id: string, anchorAt?: number): Promise<void>;
  loadMoreHistory(method: string, idKey: string, id: string): Promise<void>;
  /** 过程钻取：running 走 session.process（内存 buf），完成态走 session.history 时间窗；失败/不支持返回 null */
  fetchProcessItems(
    sessionId: string,
    opts?: { running?: boolean; from?: number; to?: number },
  ): Promise<ChatItem[] | null>;
  syncBusyIdsFromList(list: SessionInfo[], request: number): void;
  syncBusyIds(): Promise<void>;
  handleSlashCommand(text: string): boolean;
  upsertProfile(address: string, token: string, name?: string, publicToken?: string, gatewayRootHint?: string, hubIdentity?: string): void;
  saveProfileAndConnect(address: string, token: string, name?: string, publicToken?: string): void;
  restoreCurrentScreen(): Promise<void>;
  refreshFlow(roomId: string): Promise<void>;
  setFlow(flow: FlowInfo | null): void;
  refreshArtifacts(scope: { roomId: string } | { sessionId: string }): Promise<void>;
  refreshSessionUsage(sessionId: string): Promise<void>;
  refreshRoomSessionUsage(): Promise<void>;
  removeBlackboard(roomId: string, id: string): Promise<void>;
  clearBlackboard(roomId: string): Promise<void>;
  removeArtifact(roomId: string, artifactId: string): Promise<void>;
  clearArtifacts(roomId: string, kind?: "file" | "event"): Promise<void>;
  removeEvent(contextId: string, eventId: string): Promise<void>;
  clearEvents(contextId: string, action?: string): Promise<void>;
  quoteArtifact(artifact: ArtifactInfo): void;
  quoteEvent(event: EventInfo): void;
  quoteBlackboard(entry: BlackboardInfo): void;
  clearFileRef(): void;
  clearNewCounts(kind?: "artifact" | "event" | "blackboard"): void;
  deleteFile(contextId: string, isSession: boolean, path: string): Promise<void>;
  renameFile(contextId: string, isSession: boolean, from: string, to: string): Promise<void>;

  showModelPickerDialog(): Promise<void>;
  refreshModelList(): Promise<void>;
  refreshSessionConfigOptions(sessionId: string): Promise<void>;
  setSessionConfigOption(sessionId: string, configId: string, value: string | boolean | number): Promise<void>;
  refreshBackendQuota(force?: boolean): Promise<void>;
  refreshRoomMemberModels(): Promise<void>;
  refreshModelListForMember(sessionId: string): Promise<void>;
  switchModel(model: ModelInfo): Promise<void>;
  switchModelForMember(sessionId: string, model: ModelInfo): Promise<void>;
  selectMemberForModel(sessionId: string | null): void;
  closeModelPicker(): void;
  openEditRoomDialog(room: RoomInfo): void;
  closeEditRoomDialog(): void;
  listBackends(): Promise<void>;
  addBackend(backend: BackendConfig): Promise<void>;
  removeBackend(id: string): Promise<void>;
  toggleBackend(id: string): Promise<void>;

  addAttachment(attachment: Attachment): void;
  removeAttachment(attachment: Attachment): void;
  clearAttachments(): void;
  loadScheduledTasks(): Promise<void>;
  createScheduledTask(input: Omit<ScheduledTask, "id" | "lastRunAt" | "nextRunAt" | "createdAt">): Promise<ScheduledTask>;
  updateScheduledTask(id: string, patch: Partial<Omit<ScheduledTask, "id" | "createdAt">>): Promise<ScheduledTask>;
  deleteScheduledTask(id: string): Promise<void>;
  toggleScheduledTask(id: string): Promise<ScheduledTask>;
  loadTaskLogs(): Promise<void>;
  clearTaskLogs(): Promise<void>;

  refreshMissions(retry?: boolean): Promise<void>;
  /** 会话升级为目标：已绑活跃工单提示去重；否则挂起起草标记并发起草 prompt */
  promoteToMission(): void;
  startMission(id: string): Promise<void>;
  stopMission(id: string): Promise<void>;
  closeAllMissions(roomId: string): Promise<string[] | null>;
  deleteMission(id: string, force?: boolean): Promise<boolean>;
  fetchMission(id: string): Promise<MissionInfo | null>;
  reworkMission(id: string, note: string): Promise<MissionInfo | null>;
  updateMissionContract(id: string, input: MissionCreateInput): Promise<MissionInfo | null>;
  supplementMission(id: string, text: string): Promise<boolean>;
  refreshDecisions(retry?: boolean): Promise<void>;
  respondToDecision(d: DecisionInfo, optionId: string): Promise<void>;
  retryMission(id: string): Promise<void>;
  createMissionSchedule(input: {
    name: string;
    targetType: "room";
    targetId: string;
    targetName: string;
    message: string;
    schedule: unknown;
    enabled: boolean;
    missionId: string;
    missionAutoStart?: boolean;
  }): Promise<Record<string, unknown> | null>;

}

let artifactRefreshGeneration = 0;
let missionListSeq = 0;
let roomOpenSeq = 0;
let connectionEpoch = 0;
const scopeWatermarks = new Map<string, number>();
const scopePageCursors = new Map<string, { at: number; id: number }>();
let historyLoadSeq = 0;
let anchorHistoryLoadSeq = 0;
let historyRecovery: { client: HubClient; epoch: number; promise: Promise<void> } | null = null;
let refreshAllInflight: { client: HubClient; epoch: number; promise: Promise<void> } | null = null;
let refreshAllQueued: { client: HubClient; epoch: number; promise: Promise<void> } | null = null;
const scopeDrafts = new Map<string, Map<number, number>>();
const scopeRevisions = new Map<string, number>();
const scopeCatchUpNeeded = new Set<string>();
const scopeHistoryHasMore = new Map<string, boolean>();
const advanceWatermark = (scope: string, id: string, histId: number) => {
  const k = `${scope}:${id}`;
  if (histId > (scopeWatermarks.get(k) ?? 0)) scopeWatermarks.set(k, histId);
};
let decisionListSeq = 0;
let missionRev = 0;
let decisionRev = 0;
let usageRefreshGeneration = 0;
let roomUsageRefreshGeneration = 0;
const flowCache = new Map<string, FlowInfo | null>();
const clientMessageFlowState = (flow: FlowInfo | null | undefined, subMode?: string | null) => {
  if (subMode === "deciding") return "deciding";
  if (!flow) return "none";
  if (flow.phase === "done" || flow.phase === "cancelled") return "terminal";
  if (flow.phase === "awaiting-retry" ||
      ((flow.mode === "parallel" || flow.mode === "debate") && flow.phase === "summarizing")) return "restart";
  return "active";
};
/** 过程钻取区只保留的条目 kind（与 android fetchProcessItems 白名单一致） */
const PROCESS_ITEM_KINDS = new Set(["thought", "tool", "plan"]);
const panelsCache = new Map<
  string,
  { artifacts: ArtifactInfo[]; events: EventInfo[]; blackboard: BlackboardInfo[] }
>();

export const isLiveRoomControl = (text: string, replyTo?: string): boolean =>
  /^(?:重试|retry)(?:\s+.+)?$/i.test(text.trim()) ||
  (!replyTo && (/^(?:停止|取消|终止|中断|停下|别做了|stop|cancel|abort)$/i.test(text.trim()) ||
    /^(?:(?:答|answer|reply)\s*[:：]|\/reply\s+)/i.test(text.trim())));

const defaultConfig: AppConfig = {
  profiles: [],
  pinned: [],
  cwds: [],
  commands: [],
  theme: "system",
  lang: "zh",
  last: null,
};

function profileKey(p: ConnProfile): string {
  return p.address;
}

/** 自动故障转移：当前 gateway 连续失败后切到档案列表中的下一个 gateway（循环，仅切有 publicToken 的档案） */
function failoverGateway(currentAddress: string, currentPublicToken: string): void {
  const st = useHubStore.getState();
  const gw = st.profiles.filter((p) => p.publicToken);
  if (gw.length < 2) return;
  const idx = gw.findIndex((p) => p.address === currentAddress);
  const next = gw[(idx + 1) % gw.length];
  if (!next || next.address === currentAddress) return;
  clearResolveCache(currentAddress, currentPublicToken);
  void st.connect(next.address, next.token, next.name, next.publicToken);
}

function buildWsUrl(address: string, token: string): string {
  const hasScheme = address.startsWith("ws://") || address.startsWith("wss://");
  if (hasScheme) {
    // gateway 完整路径（含 /hub/<hubId>）原样透传，不拼 HUB_TOKEN
    if (address.includes("/hub/")) return address;
    return `${address}${address.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
  }
  const host = address.includes(":") ? address : `${address}:8787`;
  return `ws://${host}/?token=${encodeURIComponent(token)}`;
}

function findLastIndex<T>(arr: T[], pred: (it: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

const attachTextLike = (mime: string) =>
  mime.startsWith("text/") || mime === "application/json" || mime === "application/xml" ||
  mime.endsWith("+json") || mime.endsWith("+xml");

export const useHubStore = create<State & Actions>((set, get) => {
  let deliveryProfile: { address: string; token: string } | null = null;
  const captureProfileRuntime = () => {
    const profile = get().currentProfile;
    if (!profile) return null;
    return {
      sessions: get().sessions,
      rooms: get().rooms,
      currentSession: get().currentSession,
      currentRoom: get().currentRoom,
      currentArtifacts: get().currentArtifacts,
      currentEvents: get().currentEvents,
      blackboard: get().blackboard,
      chatItems: get().chatItems,
      flow: get().flow,
      screen: get().screen,
      newCounts: { ...get().newCounts },
      busyIds: [...get().busyIds],
      memberStatus: { ...get().memberStatus },
      deliveryProtocol: get().deliveryProtocol,
      deliveryHubId: get().deliveryHubId,
      deliveryMaxAge: get().deliveryMaxAge,
      deliveryOrigin: get().deliveryOrigin,
      historyCache: { ...get().historyCache },
      historyCacheKeys: [...get().historyCacheKeys],
      seenCache: { ...get().seenCache },
      maxHistIdSeen,
      scopeWatermarks: new Map(scopeWatermarks),
      scopePageCursors: new Map(scopePageCursors),
      scopeDrafts: new Map([...scopeDrafts].map(([k, v]) => [k, new Map(v)])),
      scopeRevisions: new Map(scopeRevisions),
      scopeCatchUpNeeded: new Set(scopeCatchUpNeeded),
      scopeHistoryHasMore: new Map(scopeHistoryHasMore),
      flowCache: new Map(flowCache),
      panelsCache: new Map(panelsCache),
    };
  };
  const profileRuntimeSnapshots = new Map<string, ReturnType<typeof captureProfileRuntime>>();
  const captureCurrentProfileRuntime = () => {
    const profile = get().currentProfile;
    const snapshot = captureProfileRuntime();
    if (profile && snapshot) profileRuntimeSnapshots.set(profile.address, snapshot);
  };
  const restoreMap = <K, V>(target: Map<K, V>, source: Map<K, V>) => {
    target.clear();
    for (const [k, v] of source) target.set(k, v);
  };
  const restoreProfileRuntime = (address: string, token: string) => {
    const profile = get().profiles.find((p) => p.address === address);
    if (profile?.token !== token) return;
    const snapshot = profileRuntimeSnapshots.get(address);
    if (!snapshot) return;
    maxHistIdSeen = snapshot.maxHistIdSeen;
    restoreMap(scopeWatermarks, snapshot.scopeWatermarks);
    restoreMap(scopePageCursors, snapshot.scopePageCursors);
    scopeDrafts.clear();
    for (const [k, v] of snapshot.scopeDrafts) scopeDrafts.set(k, new Map(v));
    restoreMap(scopeRevisions, snapshot.scopeRevisions);
    scopeCatchUpNeeded.clear();
    for (const key of snapshot.scopeCatchUpNeeded) scopeCatchUpNeeded.add(key);
    restoreMap(scopeHistoryHasMore, snapshot.scopeHistoryHasMore);
    restoreMap(flowCache, snapshot.flowCache);
    restoreMap(panelsCache, snapshot.panelsCache);
    set({
      currentProfile: profile,
      sessions: snapshot.sessions,
      rooms: snapshot.rooms,
      currentSession: snapshot.currentSession,
      currentRoom: snapshot.currentRoom,
      currentArtifacts: snapshot.currentArtifacts,
      currentEvents: snapshot.currentEvents,
      blackboard: snapshot.blackboard,
      chatItems: snapshot.chatItems,
      flow: snapshot.flow,
      screen: snapshot.screen === "connect" ? "sessions" : snapshot.screen,
      newCounts: { ...snapshot.newCounts },
      busyIds: [...snapshot.busyIds],
      memberStatus: { ...snapshot.memberStatus },
      deliveryProtocol: snapshot.deliveryProtocol,
      deliveryHubId: snapshot.deliveryHubId,
      deliveryMaxAge: snapshot.deliveryMaxAge,
      deliveryOrigin: snapshot.deliveryOrigin,
      historyCache: { ...snapshot.historyCache },
      historyCacheKeys: [...snapshot.historyCacheKeys],
      seenCache: { ...snapshot.seenCache },
    });
  };
  const markCatchUpForDisconnectedScopes = () => {
    for (const [key, watermark] of scopeWatermarks) {
      if (watermark > 0) scopeCatchUpNeeded.add(key);
    }
  };
  const ensurePermission = async () => {
    try {
      const granted = await isNotificationPermissionGranted();
      if (!granted) await requestNotificationPermission();
    } catch {}
  };

  /** 会话升级工单起草挂起：prompt.done/error 时若无 mission 块产出，注入空模板草稿卡兜底 */
  let pendingPromoteDraftSid: string | null = null;
  let pendingPromoteDraftAt = 0;
  /** promote 界桩前服务端已接受的未终止 prompt 数——它们的终止事件只消费 skip，不 settle。
   *  精确锚点在 promote 自身 prompt.send 被 accepted 时取值（见 finish()） */
  let pendingPromoteDraftSkips = 0;
  let pendingPromoteDraftCmId: string | null = null;
  /** 最近一次 sendPrompt 成功入队返回的 clientMessageId */
  let lastSentPromptCmId: string | null = null;
  /** 每会话服务端已接受未终止的 prompt 数；done/error -1，取消经 generating(false) deferred -1 */
  const pendingTurns = new Map<string, number>();
  /** 每会话在途生成回合数（含外端发起）；generating(true) +1，终止 -1 */
  const activeTurns = new Map<string, number>();
  /** 每会话 done/error 终止事件计数——generating(false) deferred 据此判定取消（无终止事件跟随） */
  const settledTurns = new Map<string, number>();
  let busySeq = 0;
  const busyRevision = new Map<string, number>();
  const bumpTurn = (m: Map<string, number>, sid: string, d: number) =>
    m.set(sid, Math.max(0, (m.get(sid) ?? 0) + d));
  const promoteDraftProduced = (sid: string): boolean => {
    const author = get().sessionName(sid);
    return get().chatItems.some(
      (it) => it.kind === "assistant" && (it.at ?? 0) >= pendingPromoteDraftAt &&
        it.author === author && it.text.includes("```mission"),
    );
  };
  const settlePromoteIfPending = (sid: string, produced: boolean) => {
    if (pendingPromoteDraftSid !== sid) return;
    if (pendingPromoteDraftSkips > 0) {
      pendingPromoteDraftSkips--;
      pendingPromoteDraftAt = Date.now();
      return;
    }
    settlePromoteDraft(sid, produced);
  };
  const settlePromoteDraft = (sid: string, produced: boolean) => {
    if (pendingPromoteDraftSid !== sid) return;
    pendingPromoteDraftSid = null;
    pendingPromoteDraftAt = 0;
    pendingPromoteDraftSkips = 0;
    pendingPromoteDraftCmId = null;
    if (produced || !get().inScope(sid)) return;
    const item: ChatItem = {
      kind: "assistant", at: Date.now(), id: 0,
      text: '```mission\n{"goal":"","acceptanceCriteria":[]}\n```',
      author: get().sessionName(sid),
    };
    set({ chatItems: [...get().chatItems, item] });
  };

  const updateTray = () => {
    const status = get().agentStatus;
    setTrayTooltip(`Agent Hub - ${status}`).catch(() => {});
  };

  const syncTrayMenu = () => {
    const S = stringsFor(get().lang);
    setTrayMenu(S.trayShow, S.trayHide, S.trayQuit).catch(() => {});
  };

  const persist = async () => {
    const { profiles, pinnedIds, recentCwds, customCommands, themeMode, lang, sendKey, modelRecents } = get();
    const cfg: AppConfig = {
      profiles,
      pinned: pinnedIds,
      pinnedAt: get().pinnedAt,
      pinnedRooms: get().pinnedRoomAt,
      cwds: recentCwds,
      commands: customCommands,
      theme: themeMode,
      lang,
      sendKey,
      modelRecents,
      last: defaultConfig.last,
    };
    try {
      await saveConfig(JSON.stringify(cfg));
    } catch {}
  };

  const upsertProfileRecord = (
    address: string,
    token: string,
    name?: string,
    publicToken?: string,
    gatewayRootHint?: string,
    mergeGatewayRoot = false,
    hubIdentity?: string,
  ): ConnProfile => {
    const derived = address.replace(/^wss?:\/\//, "").split(/[\/\?:]/)[0];
    const profileName = name?.trim() || derived;
    const prev = get().profiles;
    const existing = prev.find((p) => p.address === address);
    const resolvedIdentity = hubIdentity?.trim() || existing?.hubIdentity?.trim() || undefined;
    const profile: ConnProfile = {
      name: profileName,
      address,
      token,
      ...(publicToken ? { publicToken } : {}),
      ...(resolvedIdentity ? { hubIdentity: resolvedIdentity } : {}),
    };
    const profiles = mergeGatewayRoot
      ? mergeGatewayProfiles(prev, profile, gatewayRootHint)
      : [...prev.filter((p) => p.address !== address), profile];
    if (mergeGatewayRoot) {
      const kept = new Set(profiles);
      for (const old of prev) if (!kept.has(old)) profileRuntimeSnapshots.delete(old.address);
    }
    set({ profiles });
    persist();
    return profile;
  };

  const MAX_HISTORY_CACHE = 20;

  const historyCacheKey = (scope: "session" | "room", id: string) => `${scope}:${id}`;

  const pageCursorOf = (rows: Record<string, unknown>[]): { at: number; id: number } | null => {
    let best: { at: number; id: number } | null = null;
    for (const row of rows) {
      if (typeof row.at !== "number" || typeof row.id !== "number") continue;
      if (!best || row.at < best.at || (row.at === best.at && row.id < best.id)) {
        best = { at: row.at, id: row.id };
      }
    }
    return best;
  };

  const isActiveTimelineItem = (key: string, it: ChatItem): boolean => {
    if (it.historyId != null && scopeDrafts.get(key)?.has(it.historyId)) return true;
    if (it.kind === "user") {
      if (it.historyId == null && it.deliveryTracked !== false) return true;
      const s = it.sendStatus;
      return s === "pending" || s === "sending" || s === "uncertain" || s === "failed";
    }
    if (it.kind === "assistant" || it.kind === "thought") return it.streaming === true;
    if (it.kind === "tool") return !["completed", "failed", "cancelled", "done"].includes(it.status);
    if (it.kind === "flow") {
      return it.snapshot.phase !== "done" && it.snapshot.phase !== "cancelled";
    }
    if (it.kind === "decision") {
      return it.meta.status === "pending";
    }
    if (it.kind === "process") {
      return it.status === "running";
    }
    return false;
  };

  const getHistoryCache = (scope: "session" | "room", id: string) => {
    return get().historyCache[historyCacheKey(scope, id)];
  };

  /** 服务端时钟估计：跟踪见过的最大服务端 at 及本地到达时刻；
   * 客户端时戳（Date.now() 生成的 at）与 server 域条目混排/覆盖比较前平移到服务端时钟域，
   * 避免客户端时钟偏移导致"新消息插到历史中间" */
  let latestServerAt = 0;
  let latestServerAtAt = 0;
  /** live 条目出生时见过的最大持久化 id：去重时只有"出生后落库"的行可覆盖它，
   * 免疫时钟偏斜；出生前的旧行仍走 at 门控，防老前缀文本误吞新 live 条目 */
  let maxHistIdSeen = 0;
  const noteServerAt = (at: unknown) => {
    if (typeof at === "number" && Number.isFinite(at) && at > latestServerAt) {
      latestServerAt = at;
      latestServerAtAt = Date.now();
    }
  };
  const serverOffset = () => latestServerAt - latestServerAtAt;
  /** at 是否客户端时戳：无 historyId 的 live 项；flow/process 合成卡的 at 属服务端域
   * （startedAt/entry.at，缺 startedAt 时创建即归一化）；补 historyId 时 at 已归一化 */
  const isClientStamped = (it: ChatItem): boolean =>
    it.historyId == null && it.kind !== "flow" && it.kind !== "process";
  const serverAtOf = (it: ChatItem): number | undefined =>
    it.at != null && isClientStamped(it) ? it.at + serverOffset() : it.at;

  const entryToChatItem = (o: Record<string, unknown>): ChatItem | null => {
    const kind = String(o.kind ?? "");
    const author = String(o.author ?? "");
    const text = String(o.text ?? "");
    const at = typeof o.at === "number" ? o.at : undefined;
    noteServerAt(at);
    const historyId = typeof o.id === "number" ? o.id : undefined;
    if (historyId != null && historyId > maxHistIdSeen) maxHistIdSeen = historyId;
    const usage = (o as Record<string, unknown>).usage as Record<string, unknown> | undefined;
    const attachments = ((o as Record<string, unknown>).attachments as unknown[] | undefined)
      ?.map((it) => parseAttachment(it as Record<string, unknown>));
    switch (kind) {
      case "user": {
        const clientMessageId = typeof o.clientMessageId === "string" ? o.clientMessageId : undefined;
        const queued = clientMessageId ? outbox.find((i) => i.clientMessageId === clientMessageId) : undefined;
        return { kind: "user", at, historyId, text, author, attachments, clientMessageId,
          sendStatus: queued?.status === "uncertain" ? "sent" : queued?.status,
          ...(typeof o.missionId === "string" ? { missionId: o.missionId } : {}) };
      }
      case "assistant":
        return { kind: "assistant", at, historyId, id: 0, text, author, usage: usage ? parseTokenUsage(usage) : undefined, ...(o.draft === 1 ? { streaming: true } : {}) };
      case "system":
        return { kind: "system", at, historyId, text, author };
      case "error":
        return { kind: "error", at, historyId, text, author };
      case "thought":
        return { kind: "thought", at, historyId, id: 0, text, author };
      case "tool": {
        let data: Record<string, unknown> = {};
        try { data = JSON.parse(text) as Record<string, unknown>; } catch { /* keep */ }
        return {
          kind: "tool",
          at,
          historyId,
          toolCallId: String(data.toolCallId ?? ""),
          title: String(data.title ?? "tool"),
          status: String(data.status ?? "completed"),
          author,
        };
      }
      case "plan": {
        let data: { entries?: string[] } = {};
        try { data = JSON.parse(text) as { entries?: string[] }; } catch { /* keep */ }
        return { kind: "plan", at, historyId, entries: data.entries ?? [], author };
      }
      case "process": {
        let m: Record<string, unknown> = {};
        try { m = JSON.parse(text) as Record<string, unknown>; } catch { /* keep */ }
        return processMetaToItem(m, { at, historyId, author });
      }
      case "decision": {
        let m: Record<string, unknown> = {};
        try { m = JSON.parse(text) as Record<string, unknown>; } catch { /* keep */ }
        if (!m.decisionId) return null;
        return { kind: "decision", at, historyId, meta: m as unknown as DecisionMeta, author };
      }
      case "flow": {
        // 编排卡条目：text 为 toCardSnapshot 白名单快照 JSON，数组字段兜底归一化
        let m: Record<string, unknown> = {};
        try { m = JSON.parse(text) as Record<string, unknown>; } catch { /* keep */ }
        const flowId = String(m.flowId ?? "");
        if (!flowId) return null;
        const tasks = Array.isArray(m.tasks)
          ? m.tasks.map((t) => ({
              dependsOn: [] as string[],
              artifacts: [] as FlowArtifact[],
              ...(t as Record<string, unknown>),
            }))
          : [];
        const snapshot = { ...m, flowId, tasks } as unknown as FlowCardSnapshot;
        return { kind: "flow", at, historyId, author, flowId, snapshot };
      }
      case "mission": {
        // 工单锚卡：text 为轻快照 JSON（goal/status/criteria verdict 汇总）
        let m: Record<string, unknown> = {};
        try { m = JSON.parse(text) as Record<string, unknown>; } catch { /* keep */ }
        const missionId = String(m.missionId ?? "");
        if (!missionId) return null;
        const criteria = Array.isArray(m.criteria)
          ? m.criteria.map((c) => {
              const o = (c ?? {}) as Record<string, unknown>;
              return {
                index: typeof o.index === "number" ? o.index : 0,
                text: String(o.text ?? ""),
                verdict: String(o.verdict ?? "unverified"),
                ...(typeof o.note === "string" && o.note ? { note: o.note } : {}),
              };
            })
          : [];
        const snapshot = {
          v: 1,
          missionId,
          goal: String(m.goal ?? ""),
          status: String(m.status ?? "draft"),
          ...(typeof m.reasonCode === "string" ? { reasonCode: m.reasonCode } : {}),
          criteria,
        } satisfies MissionCardSnapshot;
        return { kind: "mission", at, historyId, author, missionId, snapshot };
      }
      default:
        return null;
    }
  };

  /** 房史 process 条目的 JSON meta → ChatItem；meta 内嵌 dispatch 列表时转派发卡 */
  const processMetaToItem = (
    m: Record<string, unknown>,
    base: { at?: number; historyId?: number; author: string },
  ): ChatItem => {
    const tasks = Array.isArray(m.tasks)
      ? (m.tasks as unknown[]).map((t) => {
          const o = t as Record<string, unknown>;
          return {
            id: o.id != null ? String(o.id) : undefined,
            to: o.to != null ? String(o.to) : undefined,
            task: o.task != null ? String(o.task) : undefined,
          };
        })
      : undefined;
    return {
      kind: "process",
      at: base.at,
      historyId: base.historyId,
      author: base.author,
      processId: String(m.processId ?? ""),
      sessionId: String(m.sessionId ?? ""),
      connectionId: typeof m.connectionId === "string" ? m.connectionId : undefined,
      turnStartAt: typeof m.turnStartAt === "number" ? m.turnStartAt : undefined,
      turnEndAt: typeof m.turnEndAt === "number" ? m.turnEndAt : undefined,
      historyEndAt: typeof m.historyEndAt === "number" ? m.historyEndAt : undefined,
      steps: Array.isArray(m.steps)
        ? m.steps.length
        : typeof m.steps === "number"
          ? m.steps
          : 0,
      taskId: typeof m.taskId === "string" ? m.taskId : undefined,
      flowId: typeof m.flowId === "string" ? m.flowId : undefined,
      missionId: typeof m.missionId === "string" ? m.missionId : undefined,
      goal: typeof m.goal === "string" ? m.goal : undefined,
      processType: typeof m.type === "string" ? m.type : undefined,
      compactionId: typeof m.compactionId === "string" ? m.compactionId : undefined,
      compactionSource: typeof m.source === "string" ? m.source : undefined,
      processError: typeof m.error === "string" ? m.error : undefined,
      status: String(m.status ?? "done"),
      dispatchCount:
        m.type === "dispatch" || m.card === "dispatch" || typeof m.count === "number"
          ? typeof m.count === "number"
            ? m.count
            : (tasks?.length ?? 0)
          : undefined,
      dispatchTasks: tasks,
    };
  };

  const liveKeyOf = (it: ChatItem): string => {
    if (it.kind === "user" && it.clientMessageId) return `user:${it.clientMessageId}`;
    switch (it.kind) {
      case "tool":
        return `tool|${it.liveSessionId ?? it.author}|${it.toolCallId}`;
      case "process":
        // 空 processId 不配对：退回 at+author，避免不同过程卡互吞
        return it.processId
          ? `process|${it.processId}`
          : `process|${it.author}|${it.sessionId}|${it.at ?? ""}`;
      case "permission":
        return `perm|${it.requestId}`;
      case "elicitation":
        return `elicit|${it.requestId}`;
      case "plan":
        return `plan|${it.liveSessionId ?? it.author}|${it.entries.join("\n")}`;
      case "flow":
        return `flow|${it.flowId}`;
      case "mission":
        return `mission|${it.missionId}`;
      case "assistant":
      case "thought":
        return `${it.kind}|id:${it.id}`;
      default:
        return `${it.kind}|${it.author}|${"text" in it ? it.text : ""}`;
    }
  };

  // 持久化 author 为成员展示名（name·agent·origin，旧格式 "名字 (来源)"），live 项可能只拿成员原名
  const sameAuthor = (h: Pick<ChatItem, "author">, it: Pick<ChatItem, "author">): boolean =>
    h.author === it.author ||
    (h.author ?? "").startsWith(`${it.author}·`) ||
    (it.author ?? "").startsWith(`${h.author}·`) ||
    (h.author ?? "").startsWith(`${it.author} (`) ||
    (it.author ?? "").startsWith(`${h.author} (`);

  const isCoveredByHistory = (it: ChatItem, hist: ChatItem[]): boolean => {
    if (it.kind === "thought" || it.kind === "tool" || it.kind === "plan") {
      if (it.birthHistoryId != null) {
        const birth = it.birthHistoryId;
        hist = hist.filter((h) => h.historyId != null && h.historyId > birth);
      }
      if (hist.some((h) => h.kind === "process" && !h.processType && h.dispatchCount == null &&
          h.status !== "running" && (it.liveSessionId && h.sessionId
            ? it.liveSessionId === h.sessionId : sameAuthor(h, it)))) return true;
    }
    const near = hist.filter(
      (h) =>
        h.at == null ||
        it.at == null ||
        Math.abs(h.at - (serverAtOf(it) ?? it.at)) <= 300_000,
    );
    switch (it.kind) {
      case "user":
        if (it.clientMessageId && it.deliveryTracked !== false) {
          return hist.some((h) => h.kind === "user" && h.clientMessageId === it.clientMessageId);
        }
        return near.some(
          (h) => h.kind === "user" && (h.text === it.text || h.text.endsWith(it.text)),
        );
      case "system":
        return near.some((h) => h.kind === "system" && h.text === it.text);
      case "assistant": {
        // 指纹级匹配不限 300s 窗口但带时序门控：同作者 +（live 不晚于持久化 at，
        // 或历史行 id 晚于 live 条目出生水位——新行免疫时钟偏斜）+
        // 全文相等、互为前缀或连续片段包含（定稿行先到时，迟到尾块常只是全文中间/末尾片段）。
        // replyText 已由 prompt.done 盖章为同回合输出，豁免时序门控——否则定稿行先归位会把
        // maxHistIdSeen 推进，其后重建的迟到尾块反而被出生水位永久拒之门外。
        const covers = (full: string, part: string) => full.length > 0 && part.length > 0 && (part.startsWith(full) || full.includes(part));
        return hist.some(
          (h) =>
            h.kind === "assistant" &&
            sameAuthor(h, it) &&
            (it.replyText != null || h.at == null || it.at == null || (serverAtOf(it) ?? it.at) <= h.at ||
              (it.birthHistoryId != null && h.historyId != null && h.historyId > it.birthHistoryId)) &&
            (covers(h.text, it.text) || (it.replyText != null && covers(h.text, it.replyText))),
        );
      }
      case "thought":
        return hist.some(
          (h) =>
            h.kind === "thought" &&
            sameAuthor(h, it) &&
            (h.at == null || it.at == null || (serverAtOf(it) ?? it.at) <= h.at ||
              (it.birthHistoryId != null && h.historyId != null && h.historyId > it.birthHistoryId)) &&
            (h.text === it.text || h.text.startsWith(it.text) || it.text.startsWith(h.text)),
        );
      case "tool":
        return hist.some(
          (h) =>
            h.kind === "tool" && sameAuthor(h, it) && !!it.toolCallId && h.toolCallId === it.toolCallId,
        );
      case "plan":
        return hist.some(
          (h) =>
            h.kind === "plan" &&
            sameAuthor(h, it) &&
            h.entries.join("\n") === it.entries.join("\n"),
        );
      case "error":
        return near.some((h) => h.kind === "error" && h.text === it.text);
      case "process":
        // 指纹 id 匹配不限窗口；空 id 的历史卡不吞 live 卡
        return hist.some(
          (h) => h.kind === "process" && !!it.processId && h.processId === it.processId,
        );
      case "flow":
        return hist.some((h) => h.kind === "flow" && h.flowId === it.flowId);
      default:
        return false;
    }
  };

  /** 断线增量补齐：afterId 游标翻页拉取期间缺失条目；
   * 实时事件先行到达的条目经 mergeHistoryItems 指纹去重自然合并；
   * truncated（游标行被清理）或任何异常回退全量 loadHistory */
  const incrementalCatchUp = async (
    scope: "room" | "session",
    idKey: "roomId" | "sessionId",
    id: string,
    client: HubClient,
    seq: number,
  ): Promise<void> => {
    const epoch = connectionEpoch;
    const key = `${scope}:${id}`;
    const loadSeq = ++historyLoadSeq;
    const stale = () => seq !== roomOpenSeq || get().client !== client || epoch !== connectionEpoch ||
      !client.isConnected || loadSeq !== historyLoadSeq;
    const method = scope === "room" ? "room.history" : "session.history";
    if (scopeKeyNow() === key && !get().historySearchContext) set({ historyLoading: true });

    const updateIncrementalWindow = () => {
      const items = scopeItems(scope, id);
      const active = new Set(items.filter((it) => isActiveTimelineItem(key, it)));
      const stableAll = items.filter((it) => !active.has(it)).sort(compareTimeline);
      const stable = stableAll.slice(-50);
      const kept = new Set(stable);
      const compacted = items.filter((it) => active.has(it) || kept.has(it));
      const overflow = compacted.length !== items.length;
      if (overflow) applyHistoryRows(scope, id, [], { existing: compacted, replace: true });
      const cursorRows = stable.filter((it) => it.historyId != null && typeof it.at === "number");
      if (!cursorRows.length) return;
      const first = cursorRows[0]!;
      scopePageCursors.set(key, { at: first.at!, id: first.historyId! });
      if (overflow) scopeHistoryHasMore.set(key, true);
      if (overflow && scopeKeyNow() === key && !get().historySearchContext) {
        set({ historyHasMore: true });
      }
    };

    const catchUpAfterId = async () => {
      let afterId = scopeWatermarks.get(key) ?? 0;
      const cardIds = new Set<number>();
      for (;;) {
        const requestItems = new Set([...scopeItems(scope, id), ...(scopeKeyNow() === key ? get().chatItems : [])]);
        const res = await client.call(method, { [idKey]: id, afterId, limit: 200, ifcAuthorized: true }, 30000);
        if (stale()) throw new Error("recovery_stale");
        if (res.truncated === true) throw new Error("history_truncated");
        const rows = historyRows(res);
        if (!rows.length) {
          if (res.hasMore === true) throw new Error("history_sync_invalid");
          break;
        }
        rememberHistoryRows(scope, id, rows, true);
        applyHistoryRows(scope, id, rows, { requestItems });
        for (const cardId of cardIdsOf(rows)) cardIds.add(cardId);
        const maxId = rows.reduce((max, row) => typeof row.id === "number" ? Math.max(max, row.id) : max, 0);
        if (maxId <= afterId) throw new Error("history_sync_invalid");
        afterId = maxId;
        if (res.hasMore !== true) break;
      }
      await refreshKnownHistory(scope, id, client, stale, { cardIds: [...cardIds] });
      updateIncrementalWindow();
      scopeCatchUpNeeded.delete(key);
    };

    const resetTail = async () => {
      const beforeItems = new Set(scopeItems(scope, id));
      const requestItems = new Set([...scopeItems(scope, id), ...(scopeKeyNow() === key ? get().chatItems : [])]);
      const res = await client.call(method, { [idKey]: id, limit: 50, ifcAuthorized: true }, 30000);
      if (stale()) throw new Error("recovery_stale");
      const rows = historyRows(res);
      const preserved = scopeItems(scope, id).filter((it) =>
        !beforeItems.has(it) || isActiveTimelineItem(key, it));
      scopeWatermarks.set(key, 0);
      rememberHistoryRows(scope, id, rows, true);
      applyHistoryRows(scope, id, rows, {
        existing: preserved,
        replace: true,
        requestItems,
      });
      const cursor = pageCursorOf(rows);
      if (cursor) scopePageCursors.set(key, cursor);
      else scopePageCursors.delete(key);
      scopeHistoryHasMore.set(key, res.hasMore === true);
      if (scopeKeyNow() === key && !get().historySearchContext) set({ historyHasMore: res.hasMore === true });
      await refreshKnownHistory(scope, id, client, stale, { cardIds: cardIdsOf(rows) });
      scopeCatchUpNeeded.delete(key);
    };

    try {
      let caughtUp = false;
      if ((get().linkDown || scopeCatchUpNeeded.has(key)) && (scopeWatermarks.get(key) ?? 0) > 0) {
        try {
          await catchUpAfterId();
          caughtUp = true;
        } catch (error) {
          if (stale()) throw error;
        }
      }
      if (!caughtUp) await resetTail();
    } catch (error) {
      if (isRpcCancellation(error) || isRecoveryStale(error)) return;
      throw error;
    } finally {
      if (!stale() && scopeKeyNow() === key && !get().historySearchContext) set({ historyLoading: false });
    }
  };

  const historyRows = (res: Record<string, unknown>): Record<string, unknown>[] => {
    if (!Array.isArray(res.entries)) throw new Error("history_sync_invalid");
    return res.entries as Record<string, unknown>[];
  };

  const scopeItems = (scope: "room" | "session", id: string): ChatItem[] =>
    scopeKeyNow() === `${scope}:${id}` && !get().historySearchContext
      ? get().chatItems : getHistoryCache(scope, id) ?? [];

  const cardIdsOf = (rows: Record<string, unknown>[]) => rows
    .filter((row) => row.kind === "flow" || row.kind === "decision")
    .map((row) => row.id).filter((n): n is number => typeof n === "number" && n > 0);

  const applyHistoryRows = (
    scope: "room" | "session", id: string, rows: Record<string, unknown>[],
    options: { requestItems?: ReadonlySet<ChatItem>; cache?: boolean; existing?: ChatItem[]; liveFirst?: boolean; replace?: boolean; advanceWatermark?: boolean } = {},
  ) => {
    rememberHistoryRows(scope, id, rows, options.advanceWatermark === true);
    const key = `${scope}:${id}`;
    const changedById = new Map<number, ChatItem>();
    if (options.requestItems) {
      const current = [...scopeItems(scope, id), ...(scopeKeyNow() === key ? get().chatItems : [])];
      for (const it of current) {
        if (it.historyId != null && !options.requestItems.has(it)) changedById.set(it.historyId, it);
      }
    }
    const items = rows.map(entryToChatItem).filter((it): it is ChatItem => it !== null)
      .map((it) => {
        const cur = it.historyId != null ? changedById.get(it.historyId) : undefined;
        return cur && it.kind !== "assistant" && it.kind !== "user" ? cur : it;
      });
    settleUncertainOutboxFromHistory(scope, id, items);
    const cids = new Set(items.map((i) => (i.kind === "user" ? i.clientMessageId : undefined)).filter(Boolean));
    const restoredBubbles = outbox
      .filter((i) => i.scopeKey === `${scope}:${id}` && i.origin === get().deliveryOrigin && i.hubId === get().deliveryHubId && i.bubble && !cids.has(i.bubble.clientMessageId))
      .map((i) => ({ ...i.bubble!, sendStatus: i.status === "sent" ? "sent" : i.status, ...(i.attachmentNames?.length ? { attachmentNames: i.attachmentNames } : {}) }) as ChatItem);
    const existing = options.existing ?? (options.cache === false && scopeKeyNow() === `${scope}:${id}`
      ? get().chatItems : scopeItems(scope, id));
    const fresh = [...items, ...restoredBubbles];
    const merged = options.liveFirst ? mergeHistoryItems(existing, fresh) : mergeHistoryItems(fresh, existing);
    if (options.cache !== false) setHistoryCache(scope, id, merged, { replace: options.replace });
    if (scopeKeyNow() === `${scope}:${id}`) {
      if (!get().historySearchContext || options.cache === false) set({ chatItems: merged });
      else {
        const byId = new Map(merged.filter((it) => it.historyId != null).map((it) => [it.historyId, it]));
        set({ chatItems: get().chatItems.map((it) => it.historyId != null ? byId.get(it.historyId) ?? it : it) });
      }
    }
    return merged;
  };

  const rememberHistoryRows = (scope: "room" | "session", id: string, rows: Record<string, unknown>[], advance: boolean) => {
    const key = `${scope}:${id}`;
    const drafts = scopeDrafts.get(key) ?? new Map<number, number>();
    for (const row of rows) {
      if (typeof row.id !== "number" || !Number.isSafeInteger(row.id) || row.id <= 0) continue;
      if (advance) advanceWatermark(scope, id, row.id);
      if (row.draft === 1 && typeof row.at === "number") drafts.set(row.id, row.at);
      else if (row.draft === 0) drafts.delete(row.id);
    }
    if (drafts.size) scopeDrafts.set(key, drafts);
    else scopeDrafts.delete(key);
  };

  const refreshKnownHistory = async (
    scope: "room" | "session", id: string, client: HubClient, stale: () => boolean,
    options: { cache?: boolean; cardIds?: number[] } = {},
  ) => {
    const key = `${scope}:${id}`;
    const items = options.cache === false && scopeKeyNow() === key ? get().chatItems : scopeItems(scope, id);
    const visibleIds = new Set(items.map((it) => it.historyId));
    const mutableIds = new Set<number>();
    for (const historyId of scopeDrafts.get(key)?.keys() ?? []) {
      if (!visibleIds.has(historyId)) { scopeDrafts.get(key)?.delete(historyId); continue; }
      mutableIds.add(historyId);
    }
    for (const item of items) {
      if (item.kind === "process" && item.status === "running" && item.historyId != null) mutableIds.add(item.historyId);
    }
    const entries = [...mutableIds];
    for (let offset = 0; offset < entries.length; offset += 200) {
      const entryIds = entries.slice(offset, offset + 200);
      const requestItems = new Set([...scopeItems(scope, id), ...(scopeKeyNow() === key ? get().chatItems : [])]);
      const res = await client.call(`${scope}.history`, { [`${scope}Id`]: id, entryIds }, 30000);
      if (stale()) throw new Error("recovery_stale");
      const rows = historyRows(res);
      if (entryIds.some((entryId) => !rows.some((row) => row.id === entryId))) throw new Error("history_draft_unavailable");
      applyHistoryRows(scope, id, rows, { cache: options.cache, requestItems });
    }
    if (scope !== "room" || get().deliveryProtocol !== 1) return;
    const ids = [...new Set([
      ...[...items, ...(scopeKeyNow() === key && get().historySearchContext ? get().chatItems : [])]
        .filter((it) => it.kind === "flow" || it.kind === "decision")
        .map((it) => it.historyId).filter((n): n is number => typeof n === "number" && n > 0),
      ...(options.cardIds ?? []),
    ])];
    for (let offset = 0; offset < ids.length; offset += 200) {
      let applied = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const rev = scopeRevisions.get(key) ?? 0;
        const requestItems = new Set([...scopeItems(scope, id), ...(scopeKeyNow() === key ? get().chatItems : [])]);
        const res = await client.call("room.sync", { roomId: id, knownCardIds: ids.slice(offset, offset + 200), ifcAuthorized: true }, 30000);
        if (stale()) throw new Error("recovery_stale");
        if (!Array.isArray(res.cards)) throw new Error("history_cards_unavailable");
        if (rev !== (scopeRevisions.get(key) ?? 0)) continue;
        applyHistoryRows(scope, id, res.cards as Record<string, unknown>[], { cache: options.cache, requestItems });
        applied = true;
        break;
      }
      if (!applied) throw new Error("recovery_snapshot_stale");
    }
  };

  /** scope 订阅快照应用：与 room.sync 同一形状（flow/blackboard/subMode/activeSpeaker 原位覆盖） */
  const applySyncSnapshot = (roomId: string, snap: Record<string, unknown>) => {
    const flow = (snap.flow ?? null) as FlowInfo | null;
    flowCache.set(roomId, flow);
    const subMode = typeof snap.subMode === "string" ? snap.subMode : null;
    const activeSpeaker = typeof snap.activeSpeaker === "string" ? snap.activeSpeaker : null;
    set({
      flow,
      blackboard: (snap.blackboard ?? null) as BlackboardInfo[] | null,
      ...(get().currentRoom?.roomId === roomId
        ? { currentRoom: { ...get().currentRoom!, subMode, activeSpeaker } }
        : {}),
      rooms: get().rooms.map((r) =>
        r.roomId === roomId ? { ...r, subMode, activeSpeaker } : r,
      ),
    });
  };

  /** scope 订阅：detail=当前房/会话全量（房附快照防漏），global=仅白名单低频事件。
   *  旧 hub 无 client.subscribe 时静默降级全量推送（向后兼容） */
  const subscribeScope = (
    tier: "detail" | "global",
    opts: { roomId?: string; sessionId?: string } = {},
  ) => {
    const client = get().client;
    if (!client?.isConnected) return;
    void client
      .call("client.subscribe", { tier, ...opts })
      .then((r) => {
        const snap = (r as Record<string, unknown>).snapshot as
          | Record<string, unknown>
          | undefined;
        if (snap && opts.roomId && get().currentRoom?.roomId === opts.roomId) {
          applySyncSnapshot(opts.roomId, snap);
        }
      })
      .catch(() => {});
  };

  const timelineAt = (it: ChatItem): number => {
    if ((it.kind === "assistant" || it.kind === "thought") && it.streaming) return Infinity;
    // 乐观 user 气泡（未落库、outbox 追踪中）给尾键：merge 重排时不跳到在途流式块上方；
    // markUserSendStatus 补 historyId 后回落真实时序位；liveControl 气泡无回传，保持原 at 位
    if (it.kind === "user" && it.historyId == null && it.clientMessageId != null && it.deliveryTracked !== false) return Infinity;
    const at = it.kind === "process" && (it.at ?? 0) <= 0
      ? (it.turnEndAt != null && it.turnEndAt > 0 ? it.turnEndAt : it.turnStartAt)
      : it.kind === "flow" && (it.at ?? 0) <= 0 ? it.snapshot.startedAt : it.at;
    if (at == null || at <= 0) return Infinity;
    // 客户端时戳条目平移到服务端时钟域，完成态 live 项归位而非永久尾键
    return isClientStamped(it) ? at + serverOffset() : at;
  };

  /** 归位键：乐观 user 气泡的 Infinity 尾键只对流式块殿后有意义；与已持久化
   * 服务端条目排序时应按真实发送时刻（归一化）比较，否则 live 卡/history 合并
   * 会把卡插到刚发的消息之前——与落库序（消息 id < 卡 id）相反 */
  const liveInsertKey = (it: ChatItem): number =>
    it.kind === "user" && it.historyId == null && it.clientMessageId != null &&
    it.deliveryTracked !== false && it.at != null && it.at > 0 && latestServerAt > 0
      ? it.at + serverOffset()
      : timelineAt(it);

  const compareTimeline = (a: ChatItem, b: ChatItem): number => {
    const byAt = liveInsertKey(a) - liveInsertKey(b);
    if (byAt !== 0 && !Number.isNaN(byAt)) return byAt;
    if (a.historyId != null || b.historyId != null) return (a.historyId ?? Infinity) - (b.historyId ?? Infinity);
    const aLocal = (a.kind === "assistant" || a.kind === "thought") ? a.id : 0;
    const bLocal = (b.kind === "assistant" || b.kind === "thought") ? b.id : 0;
    return aLocal - bLocal;
  };

  const mergeHistoryItems = (a: ChatItem[], b: ChatItem[]): ChatItem[] => {
    const byId = new Map<number, ChatItem>();
    const live = new Map<string, ChatItem>();
    for (const it of [...a, ...b]) {
      if (it.historyId != null) {
        const existing = byId.get(it.historyId);
        if (existing?.kind === "assistant" && it.kind === "assistant" && (existing.streaming || it.streaming)) {
          if (existing.streaming !== it.streaming) {
            if (!it.streaming) byId.set(it.historyId, it);
            continue;
          }
          if (existing.text.startsWith(it.text)) continue;
          if (it.text.startsWith(existing.text)) {
            byId.set(it.historyId, it);
            continue;
          }
        }
        if (!existing || (it.at ?? 0) > (existing.at ?? 0)) {
          byId.set(it.historyId,
            it.kind === "user" && existing?.kind === "user"
              ? { ...it,
                  attachments: it.attachments ?? existing.attachments,
                  attachmentNames: it.attachmentNames ?? existing.attachmentNames,
                  sendStatus: it.sendStatus ?? existing.sendStatus }
              : it);
        }
      } else {
        const k = liveKeyOf(it);
        const existing = live.get(k);
        if (!existing || (it.at ?? 0) >= (existing.at ?? 0)) live.set(k, it);
      }
    }
    const rawHist = [...byId.values()];
    const canonicalUsers = new Map<string, ChatItem>();
    for (const it of rawHist) {
      if (it.kind !== "user" || !it.clientMessageId) continue;
      const prev = canonicalUsers.get(it.clientMessageId);
      if (!prev || (it.historyId ?? Infinity) < (prev.historyId ?? Infinity)) {
        canonicalUsers.set(it.clientMessageId, it);
      }
    }
    const hist = rawHist.filter((it) =>
      it.kind !== "user" || !it.clientMessageId || canonicalUsers.get(it.clientMessageId) === it);
    const fragments = new Map<string, Extract<ChatItem, { kind: "assistant" }>[]>();
    for (const it of live.values()) {
      if (it.kind !== "assistant" || !it.streaming) continue;
      const group = fragments.get(it.author) ?? [];
      group.push(it);
      fragments.set(it.author, group);
    }
    for (const group of fragments.values()) {
      if (group.length < 2) continue;
      const first = group.sort((a, b) => a.id - b.id)[0]!;
      const text = group.map((it) => it.text).join("");
      if (hist.some((h) => h.kind === "assistant" && !h.streaming && sameAuthor(h, first) &&
          (h.historyId ?? 0) > (first.birthHistoryId ?? 0) && h.text === text)) {
        for (const it of group) live.delete(liveKeyOf(it));
      }
    }
    const result = [...hist];
    for (const it of live.values()) {
      if (it.kind === "user" && it.clientMessageId &&
          hist.some((h) => h.kind === "user" && h.clientMessageId === it.clientMessageId)) {
        // 落库行接管气泡：attachments 仅存客户端（行内无此列），继承防缩略图发送即消失；
        // quote 不继承——行 text 已内嵌（引用 x: y）前缀，继承会双显
        const idx = result.findIndex((h) => h.kind === "user" && h.clientMessageId === it.clientMessageId);
        const h = idx >= 0 ? result[idx]! : undefined;
        if (h?.kind === "user") {
          result[idx] = { ...h,
            attachments: h.attachments ?? it.attachments,
            attachmentNames: h.attachmentNames ?? it.attachmentNames,
            sendStatus: h.sendStatus ?? it.sendStatus };
        }
        continue;
      }
      if (!isCoveredByHistory(it, hist)) result.push(it);
    }
    result.sort(compareTimeline);
    return result;
  };

  /**
   * 编排卡兜底：flowUpdate/flow 拉取到 flow 但时间线里还没有对应卡片时
   * （旧 Hub 无 flowId、历史条目尚未广播/加载），尾部补一张 live 合成卡。
   * "__live" 占位卡在拿到真实 flowId 后就地升级为正式卡，随后由房史条目接管。
   */
  const ensureFlowCard = (flow: FlowInfo | null) => {
    if (!flow) return;
    const roomId = get().currentRoom?.roomId;
    if (!roomId) return;
    const flowId = flow.flowId || "__live";
    const items = scopeItems("room", roomId);
    if (items.some((it) => it.kind === "flow" && it.flowId === flowId)) return;
    const snapshot = { ...flow, flowId } as FlowCardSnapshot;
    const liveIdx = flow.flowId
      ? items.findIndex((it) => it.kind === "flow" && it.flowId === "__live")
      : -1;
    if (liveIdx >= 0) {
      const next = [...items];
      next[liveIdx] = {
        kind: "flow",
        at: flow.startedAt ?? items[liveIdx]!.at,
        flowId,
        snapshot,
        author: "",
      };
      applyHistoryRows("room", roomId, [], { existing: next });
      return;
    }
    applyHistoryRows("room", roomId, [], {
      existing: [
        ...items,
        { kind: "flow", at: flow.startedAt ?? (Date.now() + serverOffset()), flowId, snapshot, author: "" },
      ],
    });
  };

  const setHistoryCache = (scope: "session" | "room", id: string, items: ChatItem[], opts: { replace?: boolean } = {}) => {
    const key = historyCacheKey(scope, id);
    const { historyCache, historyCacheKeys } = get();
    const cached = opts.replace ? [] : (historyCache[key] ?? []);
    const merged = mergeHistoryItems(items, cached);
    const active = new Set(merged.filter((it) => isActiveTimelineItem(key, it)));
    const stable = merged.filter((it) => !active.has(it))
      .sort(compareTimeline).slice(-50);
    const kept = new Set(stable);
    const compacted = merged.filter((it) => active.has(it) || kept.has(it));
    const next: Record<string, ChatItem[]> = { ...historyCache, [key]: compacted };
    const nextKeys = [key, ...historyCacheKeys.filter((k) => k !== key)];
    while (nextKeys.length > MAX_HISTORY_CACHE) {
      const removed = nextKeys.pop();
      if (removed) {
        delete next[removed];
        scopeHistoryHasMore.delete(removed);
      }
    }
    set({ historyCache: next, historyCacheKeys: nextKeys });
  };

  const saveCurrentHistoryCache = () => {
    const { currentSession, currentRoom, chatItems, historySearchContext } = get();
    if (historySearchContext) return;
    if (currentSession) setHistoryCache("session", currentSession.sessionId, chatItems);
    if (currentRoom) setHistoryCache("room", currentRoom.roomId, chatItems);
  };

  const scopeKeyNow = (): string | null => {
    const r = get().currentRoom;
    if (r) return `room:${r.roomId}`;
    const s = get().currentSession;
    return s ? `session:${s.sessionId}` : null;
  };

  const saveCurrentScopeCounts = () => {
    const key = scopeKeyNow();
    if (!key) return;
    const { currentArtifacts, currentEvents, blackboard } = get();
    panelsCache.set(key, {
      artifacts: currentArtifacts ?? [],
      events: currentEvents ?? [],
      blackboard: blackboard ?? [],
    });
    const prev = get().seenCache[key] ?? {};
    set({
      seenCache: {
        ...get().seenCache,
        [key]: { ...prev, counts: { ...get().newCounts } },
      },
    });
  };

  const restoredCounts = (scope: "session" | "room", id: string) => {
    const counts = get().seenCache[`${scope}:${id}`]?.counts;
    return counts ? { ...counts } : { artifact: 0, event: 0, blackboard: 0 };
  };

  const dropScopeCache = (scope: "session" | "room", id: string) => {
    const key = historyCacheKey(scope, id);
    const historyCache = { ...get().historyCache };
    delete historyCache[key];
    const seenCache = { ...get().seenCache };
    delete seenCache[key];
    if (scope === "room") flowCache.delete(id);
    panelsCache.delete(key);
    scopePageCursors.delete(key);
    scopePageCursors.delete(`anchor:${key}`);
    scopeHistoryHasMore.delete(key);
    set({
      historyCache,
      historyCacheKeys: get().historyCacheKeys.filter((k) => k !== key),
      seenCache,
    });
  };

  const saveLastProfile = async (address: string, token: string) => {
    const cfg: AppConfig = {
      ...defaultConfig,
      profiles: get().profiles,
      pinned: get().pinnedIds,
      pinnedAt: get().pinnedAt,
      pinnedRooms: get().pinnedRoomAt,
      cwds: get().recentCwds,
      commands: get().customCommands,
      theme: get().themeMode,
      lang: get().lang,
      last: { address, token },
    };
    try {
      await saveConfig(JSON.stringify(cfg));
    } catch {}
  };

  /** 流式 chunk 合帧：~33ms 窗口内按会话攒批，一次 set 落库，切断每 token 全树重渲染 */
  const STREAM_WINDOW_MS = 33;
  const streamQueue = new Map<string, Record<string, unknown>[]>();
  let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
  // 流式气泡键控：sessionId:kind → itemId。合并不依赖尾部位置——思考/工具/过程卡
  // 插入流式气泡之后不再永久断链碎泡；并行多成员同房流式各自归并互不抢占
  const streamBubbleIds = new Map<string, number>();

  const applyStreamBatch = (sessionId: string) => {
    const q = streamQueue.get(sessionId);
    if (!q?.length) return;
    streamQueue.delete(sessionId);
    // 33ms 窗口内用户可能已切换会话/房间：scope 校验与事件入口一致，防止 A 的缓冲写进 B 的 chatItems
    if (!get().inScope(sessionId) || !get().shouldShowInRoom(sessionId)) return;
    // 回合终止（done/error/取消）后在途的迟到 chunk 丢弃——否则会在已 clearStreaming 的
    // 尾部再造一个 streaming 幽灵条目，与随后落库的结论行重复渲染
    if (!get().busyIds.includes(sessionId)) return;
    const author = get().sessionName(sessionId);
    const items = [...get().chatItems];
    let seq = get().itemSeq;
    for (const u of q) {
      const text = String((u.content as Record<string, unknown> | undefined)?.text ?? "");
      if (!text) continue;
      const kind = u.sessionUpdate === "agent_thought_chunk" ? "thought" : "assistant";
      const bubbleKey = `${sessionId}:${kind}`;
      const keyedId = streamBubbleIds.get(bubbleKey);
      const keyedIdx = keyedId == null ? -1 : items.findIndex((it) => (it as { id?: number }).id === keyedId);
      const keyed = keyedIdx >= 0 ? items[keyedIdx] : undefined;
      const mergeable = (it: typeof keyed) => it?.kind === kind && sameAuthor(it, { author }) && it.streaming &&
          (it.kind !== "thought" || it.liveSessionId === sessionId);
      // 键控气泡存活则原位续写（位置无关）；否则尾部可收养（历史 draft 行/断线恢复路径）
      const target = mergeable(keyed) ? { it: keyed!, idx: keyedIdx } :
        (() => { const last = items[items.length - 1]; return mergeable(last) ? { it: last!, idx: items.length - 1 } : undefined; })();
      if (target) {
        const bubble = target.it as { text: string; historyId?: number | null; at: number; id?: number };
        items[target.idx] = {
          ...target.it, text: bubble.text + text, streaming: true, at: bubble.historyId == null ? Date.now() : bubble.at,
        } as typeof target.it;
        streamBubbleIds.set(bubbleKey, bubble.id!);
      } else {
        const id = ++seq;
        items.push({ kind, at: Date.now(), id, text, author, streaming: true, birthHistoryId: maxHistIdSeen,
          ...(kind === "thought" ? { liveSessionId: sessionId } : {}) });
        streamBubbleIds.set(bubbleKey, id);
      }
    }
    set({ chatItems: items, itemSeq: seq });
  };

  const flushAllStreams = () => {
    for (const sid of [...streamQueue.keys()]) applyStreamBatch(sid);
  };

  const scheduleStreamFlush = () => {
    streamFlushTimer ??= setTimeout(() => {
      streamFlushTimer = null;
      flushAllStreams();
    }, STREAM_WINDOW_MS);
  };

  /** turn 终止时清除该作者的 streaming 标记，恢复完整 markdown 渲染 */
  const clearStreaming = (author: string, output?: string) => {
    const items = get().chatItems;
    let changed = false;
    const next = items.map((it) => {
      if ((it.kind === "assistant" || it.kind === "thought") && it.streaming && sameAuthor(it, { author })) {
        changed = true;
        const { streaming: _drop, ...rest } = it;
        return (it.kind === "assistant" && output ? { ...rest, replyText: output } : rest) as ChatItem;
      }
      return it;
    });
    // 定稿行可能先于最后一批 chunk 归位：尾块被吸收后又以"纯尾部片段"重建。
    // prompt.done 是最后一次结算点，立即按现有历史吸收这些片段，不等下一次 merge。
    const hist = next.filter((it) => it.historyId != null);
    const cleaned = next.filter((it) =>
      !((it.kind === "assistant" || it.kind === "thought") && it.historyId == null &&
        sameAuthor(it, { author }) && isCoveredByHistory(it, hist)));
    // 流式标记摘除后按归位键重排：streaming 尾键期 append 的项回到真实 at 序位，
    // 不再滞留尾部等下一次 merge 自愈
    if (changed || cleaned.length !== next.length) set({ chatItems: cleaned.sort(compareTimeline) });
  };

  const handleEvent = (obj: Record<string, unknown>) => {
    const method = typeof obj.method === "string" ? obj.method : "";
    const params = (obj.params as Record<string, unknown> | undefined) ?? {};

    switch (method) {
      case "agent.status": {
        const status = String(params.status ?? "");
        const detail = params.detail ? ` (${params.detail})` : "";
        set({ agentStatus: `${status}${detail}` });
        updateTray();
        get().refreshAll();
        break;
      }
      case "session.generating": {
        const sid = String(params.sessionId ?? "");
        const stoppable = params.stoppable === true;
        if (!get().inScope(sid)) return;
        busyRevision.set(sid, ++busySeq);
        if (stoppable) {
          bumpTurn(activeTurns, sid, 1);
          if (!get().busyIds.includes(sid)) {
            set({ busyIds: [...get().busyIds, sid] });
          }
        } else {
          // 清 busy 前先吸收取消前排队的合法尾块；busy 移除后 applyStreamBatch
          // 门控会丢弃终止信号之后才到达的 straggler chunk（防幽灵条目）
          applyStreamBatch(sid);
          set({ busyIds: get().busyIds.filter((id) => id !== sid) });
          get().refreshAll();
          // 取消回合的唯一终止信号：done/error 与 generating(false) 同 tick 发出，
          // 短延迟让在途终止事件先结算；超时未结算即取消——回收 pendingTurns 并兜底 settle
          if ((pendingTurns.get(sid) ?? 0) > 0 || pendingPromoteDraftSid === sid) {
            const te = settledTurns.get(sid) ?? 0;
            const marker = pendingPromoteDraftAt;
            setTimeout(() => {
              if ((settledTurns.get(sid) ?? 0) !== te) return;
              bumpTurn(pendingTurns, sid, -1);
              bumpTurn(activeTurns, sid, -1);
              if (pendingPromoteDraftSid !== sid || pendingPromoteDraftAt !== marker) return;
              settlePromoteIfPending(sid, promoteDraftProduced(sid));
            }, 200);
          }
        }
        break;
      }
      case "session.update": {
        const sid = String(params.sessionId ?? "");
        if (!get().inScope(sid) || !get().shouldShowInRoom(sid)) return;
        const update = (params.update as Record<string, unknown> | undefined) ?? {};
        get().applyUpdate(sid, update);
        break;
      }
      case "prompt.done": {
        const sid = String(params.sessionId ?? "");
        if (get().inScope(sid)) busyRevision.set(sid, ++busySeq);
        applyStreamBatch(sid);
        clearStreaming(get().sessionName(sid), typeof params.output === "string" ? params.output : undefined);
        set({ busyIds: get().busyIds.filter((id) => id !== sid) });
        get().refreshAll();
        bumpTurn(pendingTurns, sid, -1);
        bumpTurn(activeTurns, sid, -1);
        bumpTurn(settledTurns, sid, 1);
        // 本回合 assistant 任一条含 mission 块即算产出——时间戳界桩免疫历史 promote 卡残留
        settlePromoteIfPending(sid, promoteDraftProduced(sid));
        const turnConn = get().roomMemberModels[sid]?.connectionId ?? get().currentRoom?.memberConns?.[sid]
          ?? (get().currentSession?.sessionId === sid ? get().currentSession?.connectionId : null);
        const sess = get().sessions.find((s) => s.sessionId === sid && (!turnConn || !s.connectionId || s.connectionId === turnConn));
        if (sess?.caps?.quota ?? ((sess?.backendType ?? sess?.agent) === "devin")) {
          void get().refreshBackendQuota();
        }
        if (params.usage) {
          const usage = params.usage as Record<string, unknown>;
          const items = [...get().chatItems];
          for (let i = items.length - 1; i >= 0; i--) {
            const it = items[i];
            if (it.kind === "assistant" && it.author === get().sessionName(sid)) {
              items[i] = { ...it, usage: parseTokenUsage(usage) };
              break;
            }
          }
          set({ chatItems: items });
        }
        if (params.output) {
          const title = get().sessionName(sid);
          const body = String(params.output).slice(0, 300);
          showNotification(title, body).catch(() => {});
        }
        break;
      }
      case "session.compaction": {
        const sid = String(params.sessionId ?? "");
        if (!sid) break;
        const status = String(params.status ?? "");
        const compactionId = String(params.compactionId ?? "");
        const source = String(params.source ?? "");
        const terminal = params.terminal === true;
        const inferred = params.inferred === true;
        const next = { ...get().sessionCompactions };
        if (status === "in_progress" && !terminal) {
          next[sid] = {
            compactionId,
            status,
            source,
            ...(typeof params.error === "string" ? { error: params.error } : {}),
            at: Date.now(),
          };
        } else if (inferred) {
          const live: CompactionLiveState = {
            compactionId,
            status,
            source,
            inferred: true,
            ...(typeof params.error === "string" ? { error: params.error } : {}),
            at: Date.now(),
            expiresAt: Date.now() + 60_000,
          };
          next[sid] = live;
          setTimeout(() => {
            if (get().sessionCompactions[sid] === live) {
              const cur = { ...get().sessionCompactions };
              delete cur[sid];
              set({ sessionCompactions: cur });
            }
          }, 60_000);
        } else if (terminal || status === "completed" || status === "failed" || status === "cancelled") {
          delete next[sid];
        }
        set({ sessionCompactions: next });
        break;
      }
      case "session.usage": {
        const sid = String(params.sessionId ?? "");
        const raw = params.usage as Record<string, unknown> | undefined;
        if (raw) {
          set({
            sessionUsage: { ...get().sessionUsage, [sid]: parseContextUsage(raw) },
          });
        }
        break;
      }
      case "prompt.error": {
        const sid = String(params.sessionId ?? "");
        if (get().inScope(sid)) busyRevision.set(sid, ++busySeq);
        applyStreamBatch(sid);
        clearStreaming(get().sessionName(sid));
        set({ busyIds: get().busyIds.filter((id) => id !== sid) });
        bumpTurn(pendingTurns, sid, -1);
        bumpTurn(activeTurns, sid, -1);
        bumpTurn(settledTurns, sid, 1);
        settlePromoteIfPending(sid, false);
        if ((get().inScope(sid) || !sid) && get().shouldShowInRoom(sid)) {
          const msg = String(params.message ?? "error");
          const author = get().sessionName(sid);
          const items = get().chatItems;
          // 落库行已先经 room.process/session.entry 按真实 at 归位：同文 error 不再追加 live 项
          if (!items.some((it) => it.kind === "error" && it.historyId != null && it.text === msg)) {
            set({ chatItems: [...items, { kind: "error", at: Date.now(), text: msg, author }] });
          }
        }
        break;
      }
      case "room.notice": {
        const roomId = String(params.roomId ?? "");
        const room = get().currentRoom;
        if (room && room.roomId === roomId) {
          const msg = String(params.message ?? "");
          const metaRaw = params.meta as { type?: unknown; reasonCode?: unknown; member?: unknown } | undefined;
          const meta =
            metaRaw && metaRaw.type === "budget"
              ? {
                  type: "budget",
                  ...(typeof metaRaw.reasonCode === "string" ? { reasonCode: metaRaw.reasonCode } : {}),
                }
              : metaRaw && metaRaw.type === "slash"
                ? {
                    type: "slash",
                    ...(typeof metaRaw.reasonCode === "string" ? { reasonCode: metaRaw.reasonCode } : {}),
                    ...(typeof metaRaw.member === "string" ? { member: metaRaw.member } : {}),
                  }
                : undefined;
          const items = get().chatItems;
          // 落库行已先经 room.process 按真实 at 归位：不追加 live 项，仅在已归位行上补 meta 徽标
          let idx = -1;
          for (let i = items.length - 1; i >= 0; i--) {
            const it = items[i]!;
            if (it.kind === "system" && it.historyId != null && it.text === msg) { idx = i; break; }
          }
          if (idx >= 0) {
            const prev = items[idx]!;
            if (prev.kind === "system" && meta && !prev.meta) {
              const next = items.slice();
              next[idx] = { ...prev, meta };
              set({ chatItems: next });
            }
          } else {
            const next: ChatItem = { kind: "system", at: Date.now(), text: msg, author: "", ...(meta ? { meta } : {}) };
            set({ chatItems: [...items, next] });
          }
        }
        break;
      }
      case "room.flowUpdate": {
        const roomId = String(params.roomId ?? "");
        const flow = (params.flow as FlowInfo | undefined) ?? null;
        flowCache.set(roomId, flow);
        const room = get().currentRoom;
        if (room && room.roomId === roomId) {
          set({ flow });
          ensureFlowCard(flow);
          get().refreshArtifacts({ roomId });
        }
        break;
      }
      case "room.blackboardUpdate": {
        const roomId = String(params.roomId ?? "");
        const room = get().currentRoom;
        if (room && room.roomId === roomId) {
          const blackboard = ((params.blackboard as unknown[]) ?? []).map((it) => {
            const e = it as Record<string, unknown>;
            return {
              id: String(e.id ?? ""),
              from: String(e.from ?? ""),
              text: String(e.text ?? ""),
              detail: String(e.detail ?? ""),
              at: typeof e.at === "number" ? e.at : 0,
              type: typeof e.type === "string" ? e.type : undefined,
              owner: typeof e.owner === "string" ? e.owner : undefined,
              status: typeof e.status === "string" ? e.status : undefined,
            } as BlackboardInfo;
          });
          const key = `room:${roomId}`;
          const seenMap = { ...get().seenCache };
          const seen: ScopeSeen = { ...(seenMap[key] ?? {}) };
          let boardCount = get().newCounts.blackboard;
          if (seen.board) {
            boardCount = blackboard.filter((b) => !seen.board!.has(b.id)).length;
          } else {
            seen.board = new Set(blackboard.map((b) => b.id));
          }
          seenMap[key] = seen;
          set({
            blackboard,
            newCounts: { ...get().newCounts, blackboard: boardCount },
            seenCache: seenMap,
          });
        }
        break;
      }
      case "room.modeSelected": {
        const roomId = String(params.roomId ?? "");
        const room = get().currentRoom;
        if (room && room.roomId === roomId) {
          const activeSpeaker = typeof params.activeSpeaker === "string" ? params.activeSpeaker : null;
          const subMode = typeof params.mode === "string" ? params.mode : undefined;
          const reason = typeof params.reason === "string" ? params.reason : undefined;
          const updated = { ...room, activeSpeaker, subMode, reason };
          set({
            currentRoom: updated,
            rooms: get().rooms.map((r) => (r.roomId === roomId ? { ...r, activeSpeaker, subMode, reason } : r)),
          });
          if (activeSpeaker) void get().refreshSessionUsage(activeSpeaker);
        }
        break;
      }
      case "room.process": {
        const roomId = String(params.roomId ?? "");
        const room = get().currentRoom;
        if (!room || room.roomId !== roomId) break;
        flushAllStreams();
        // Hub 广播 {roomId, entry:{id,at,kind,author,text}}，meta JSON 在 entry.text
        const entryRaw = (params.entry ?? params) as Record<string, unknown>;
        const item = entryToChatItem(entryRaw);
        if (!item) break;
        rememberHistoryRows("room", roomId, [entryRaw], true);
        if (item.kind !== "process" && item.kind !== "flow" && item.kind !== "mission") {
          // 普通落库条目（user/assistant/system/thought/tool/plan/decision）实时归位：
          // 走标准 merge——historyId/clientMessageId 去重、live 流式项吸收、按时序排序
          applyHistoryRows("room", roomId, [entryRaw], { advanceWatermark: true });
          break;
        }
        const items = [...scopeItems("room", roomId)];
        const idx =
          item.kind === "process" && item.processId
            ? items.findIndex((it) => it.kind === "process" && it.processId === item.processId)
            : item.kind === "flow"
              ? items.findIndex((it) => it.kind === "flow" && it.flowId === item.flowId)
              : item.kind === "mission"
                ? items.findIndex((it) => it.kind === "mission" && it.missionId === item.missionId)
                : -1;
        if (idx >= 0) items[idx] = {
          ...item, at: items[idx]!.historyId == null ? item.at : items[idx]!.at ?? item.at,
        };
        else {
          // 迟到补写卡（过程卡/flow 卡）按 at 锚定插入，越过尾部 at 更大项与在途流式条目；
          // 乐观 user 气泡按真实发送时刻比较（liveInsertKey），卡不插到已发消息之前
          const key = timelineAt(item);
          let insertAt = items.length;
          for (let i = items.length - 1; i >= 0; i--) {
            if (liveInsertKey(items[i]!) > key) insertAt = i; else break;
          }
          items.splice(insertAt, 0, item);
        }
        applyHistoryRows("room", roomId, [], { existing: items });
        break;
      }
      case "session.entry": {
        // 会话域落库条目实时归位：{scope:"session", id, entry}，与 room.process 普通条目同通道
        const sid = String(params.id ?? "");
        const entryRaw = params.entry as Record<string, unknown> | undefined;
        if (!sid || !entryRaw || !get().inScope(sid)) break;
        if (get().currentSession?.sessionId === sid) applyStreamBatch(sid);
        applyHistoryRows("session", sid, [entryRaw], { advanceWatermark: true });
        break;
      }
      case "room.artifact": {
        const roomId = String(params.roomId ?? "");
        if (roomId && get().currentRoom?.roomId === roomId) {
          get().refreshArtifacts({ roomId });
        }
        break;
      }
      case "session.artifact": {
        const sessionId = String(params.sessionId ?? "");
        if (sessionId && get().currentSession?.sessionId === sessionId) {
          get().refreshArtifacts({ sessionId });
        }
        break;
      }
      case "file.update": {
        const roomId = String(params.roomId ?? "");
        const sessionId = String(params.sessionId ?? "");
        const currentRoom = get().currentRoom;
        const currentSession = get().currentSession;
        if ((roomId && currentRoom?.roomId === roomId) || (sessionId && currentSession?.sessionId === sessionId)) {
          set({ fileUpdateAt: Date.now() });
        }
        break;
      }
      case "permission.request": {
        const sid = String(params.sessionId ?? "");
        if (!get().inScope(sid)) return;
        busyRevision.set(sid, ++busySeq);
        if (!get().busyIds.includes(sid)) {
          set({ busyIds: [...get().busyIds, sid] });
        }
        const toolCall = (params.toolCall as Record<string, unknown> | undefined) ?? {};
        const title = String(toolCall.title ?? stringsFor(get().lang).permissionRequest);
        const options = ((params.options as unknown[] | undefined) ?? []).map((it) => {
          const o = it as Record<string, unknown>;
          return [String(o.optionId ?? ""), String(o.name ?? "")] as [string, string];
        });
        const requestId = String(params.requestId ?? "");
        // 决策卡已覆盖此请求时不再重复渲染旧条目
        if (get().chatItems.some((it) => it.kind === "decision" && it.meta.requestId === requestId)) break;
        const next: ChatItem = {
          kind: "permission",
          at: Date.now(),
          requestId,
          title,
          options,
          answered: null,
          author: get().sessionName(sid),
        };
        set({ chatItems: [...get().chatItems, next] });
        ensurePermission().then(() => {
          showNotification(stringsFor(get().lang).approvalNotificationFmt.replace("%s", get().sessionName(sid)), title).catch(() => {});
        });
        break;
      }
      case "decision.update": {
        // 决策卡原位更新：entry 为房史行 {id,at,kind,author,text}
        const entryRaw = params.entry as Record<string, unknown> | undefined;
        if (entryRaw && typeof entryRaw.text === "string") {
          try {
            const meta = parseDecision(JSON.parse(entryRaw.text) as Record<string, unknown>);
            if (meta.decisionId) {
              decisionRev++;
              if (meta.status === "pending") {
                set({ pendingDecisions: [...get().pendingDecisions.filter((d) => d.decisionId !== meta.decisionId), meta] });
              } else {
                set({ pendingDecisions: get().pendingDecisions.filter((d) => d.decisionId !== meta.decisionId) });
              }
            }
          } catch {}
        }
        const scope = String(params.scope ?? "");
        const sid = String(params.id ?? "");
        const match =
          (scope === "room" && get().currentRoom?.roomId === sid) ||
          (scope === "session" && get().currentSession?.sessionId === sid);
        if (!match) break;
        const entry = params.entry as Record<string, unknown> | undefined;
        if (!entry) break;
        const item = entryToChatItem(entry);
        if (!item) break;
        let list = get().chatItems;
        if (item.kind === "decision") {
          const reqId = item.meta.requestId;
          if (item.meta.type === "elicitation") {
            // elicitation 表单条目负责交互：存在未答表单时卡不重复插入，仅在定稿时回填状态
            let ei = -1;
            for (let i = list.length - 1; i >= 0; i--) {
              const cand = list[i];
              if (cand.kind === "elicitation" && cand.requestId === reqId && cand.answered == null) {
                ei = i;
                break;
              }
            }
            if (ei >= 0) {
              if (item.meta.status !== "pending") {
                const e = list[ei];
                if (e.kind === "elicitation") {
                  const action = item.meta.answer?.action;
                  const answered: "accepted" | "declined" | "cancelled" =
                    action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
                  list = list.map((it, i) => (i === ei ? { ...e, answered } : it));
                  set({ chatItems: list });
                }
              }
              break;
            }
          }
          // permission 卡替代旧 Permission 条目
          list = list.filter((it) => !(it.kind === "permission" && it.requestId === reqId));
        }
        const idx = list.findIndex((it) => it.kind === "decision" && it.historyId === item.historyId);
        if (idx >= 0) {
          set({ chatItems: list.map((it, i) => (i === idx ? item : it)) });
        } else {
          // 新卡按落库序归位：越过尾部 at 更大项与在途流式/尾键条目，与 room.process 同构
          const key = timelineAt(item);
          let insertAt = list.length;
          for (let i = list.length - 1; i >= 0; i--) {
            if (liveInsertKey(list[i]!) > key) insertAt = i; else break;
          }
          list = [...list];
          list.splice(insertAt, 0, item);
          set({ chatItems: list });
        }
        break;
      }
      case "member.quota": {
        const q = params.quota as BackendQuota | undefined;
        if (!q || typeof q !== "object") break;
        const ids = [
          ...((params.sessionIds as string[] | undefined) ?? (params.connectionIds as string[] | undefined) ?? []),
          String(params.sessionId ?? ""), String(params.connectionId ?? ""),
        ].filter(Boolean);
        if (ids.length) set({ memberQuotas: { ...get().memberQuotas, ...Object.fromEntries(ids.map((id) => [id, q])) } });
        break;
      }
      case "member.status": {
        const member = String(params.member ?? "");
        const status = String(params.status ?? "");
        if (!member || !status) break;
        set({ memberStatus: { ...get().memberStatus, [member]: status } });
        if (get().inScope(member)) {
          busyRevision.set(member, ++busySeq);
          if (status === "generating") {
            if (!get().busyIds.includes(member)) set({ busyIds: [...get().busyIds, member] });
          } else {
            set({ busyIds: get().busyIds.filter((id) => id !== member) });
          }
        }
        break;
      }
      case "elicitation.request": {
        const sid = String(params.sessionId ?? "");
        if (!get().inScope(sid)) return;
        busyRevision.set(sid, ++busySeq);
        if (!get().busyIds.includes(sid)) {
          set({ busyIds: [...get().busyIds, sid] });
        }
        const fields = ((params.fields as unknown[] | undefined) ?? [])
          .map((it) => it as ElicitationField)
          .filter((f) => f && typeof f.name === "string");
        const reqId = String(params.requestId ?? "");
        // 表单优先：live 期间撤下同 requestId 的决策卡记录，表单承担交互
        const cleaned = get().chatItems.filter(
          (it) => !(it.kind === "decision" && it.meta.requestId === reqId),
        );
        const next: ChatItem = {
          kind: "elicitation",
          at: Date.now(),
          requestId: reqId,
          message: String(params.message ?? ""),
          fields,
          answered: null,
          author: get().sessionName(sid),
        };
        set({ chatItems: [...cleaned, next] });
        ensurePermission().then(() => {
          showNotification(stringsFor(get().lang).elicitationNotificationFmt.replace("%s", get().sessionName(sid)), String(params.message ?? "")).catch(() => {});
        });
        break;
      }
      case "task.update": {
        const tasks = (params.tasks as unknown[] | undefined) ?? [];
        set({ scheduledTasks: tasks as ScheduledTask[] });
        break;
      }
      case "mission.update": {
        const raw = params.mission as Record<string, unknown> | undefined;
        if (!raw) break;
        const mission = parseMission(raw);
        missionRev++;
        set({ missions: upsertMission(get().missions, mission) });
        break;
      }
      case "session.goal": {
        const sid = params.sessionId as string | undefined;
        if (!sid) break;
        const next = { ...get().sessionGoals };
        if (params.goal && typeof params.goal === "object") next[sid] = params.goal as SessionGoal;
        else delete next[sid];
        set({ sessionGoals: next });
        break;
      }
    }
  };


  const upsertMission = (list: MissionInfo[], m: MissionInfo): MissionInfo[] => {
    const i = list.findIndex((x) => x.id === m.id);
    if (i < 0) return [...list, m];
    if (list[i]!.revision >= m.revision) return list;
    const next = [...list];
    next[i] = m;
    return next;
  };
  /** 发送可靠性：有界 Outbox（与 android OutboxStatus 语义对齐）
   * pending=待发送(未连上) sending=在途 sent=已接收 uncertain=结果待确认(可能已达) failed=失败/过期 */
  type OutboxItem = {
    clientMessageId: string;
    method: "room.message" | "prompt.send";
    scopeKey: string;
    params: Record<string, unknown>;
    status: "pending" | "sending" | "sent" | "uncertain" | "failed" | "dismissed";
    queuedAt: number;
    flowId?: string;
    missionId?: string;
    attempted?: boolean;
    origin: string | null;
    hubId: string | null;
    flowPhase: string | null;
    deferred: boolean;
    error?: string;
    sendError?: "context" | "expired" | "upload";
    upload?: boolean;
    replayable: boolean;
    bubble?: Extract<ChatItem, { kind: "user" }>;
    attachmentNames?: string[];
    profileLabel?: string;
    scopeLabel?: string;
  };
  const OUTBOX_MAX = 50;
  const outbox: OutboxItem[] = [];
  const OUTBOX_STORAGE_KEY = "agent-hub.outbox.v1";
  let outboxCorrupt = false;
  const serializeOutbox = () => ({
    version: 1,
    entries: outbox.map((i) => ({
      clientMessageId: i.clientMessageId, method: i.method, scopeKey: i.scopeKey,
      params: i.replayable ? i.params : {
          ...(i.method === "room.message" ? { roomId: i.params.roomId } : { sessionId: i.params.sessionId }),
          clientMessageId: i.clientMessageId,
          ...(i.params.expectedFlowId !== undefined ? { expectedFlowId: i.params.expectedFlowId } : {}),
          ...(i.params.expectedMissionId !== undefined ? { expectedMissionId: i.params.expectedMissionId } : {}),
          ...(i.params.intent !== undefined ? { intent: i.params.intent } : {}),
          ...(i.params.replyTo !== undefined ? { replyTo: i.params.replyTo } : {}),
        },
      status: i.status, queuedAt: i.queuedAt, flowId: i.flowId, missionId: i.missionId,
      origin: i.origin, hubId: i.hubId, flowPhase: i.flowPhase, deferred: i.deferred,
      replayable: i.replayable,
      attempted: i.replayable ? i.attempted === true : true,
      bubble: i.bubble
        ? { ...i.bubble, attachments: undefined, quoteText: i.bubble.quoteText?.slice(0, 300) }
        : undefined,
      attachmentNames: i.attachmentNames,
      sendError: i.sendError,
      profileLabel: i.profileLabel,
      scopeLabel: i.scopeLabel,
    })),
  });
  let outboxReadBroken = false;
  const saveOutbox = (): boolean => {
    if (outboxCorrupt || outboxReadBroken) { set({ outboxError: outboxCorrupt ? "corrupt" : "storage" }); return false; }
    try {
      localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(serializeOutbox()));
      if (get().outboxError === "storage") set({ outboxError: null });
      return true;
    } catch {
      set({ outboxError: "storage" });
      return false;
    }
  };
  const restoreOutbox = (): { entries: OutboxItem[]; corrupt: boolean } => {
    let raw: string | null = null;
    try { raw = localStorage.getItem(OUTBOX_STORAGE_KEY); } catch { outboxReadBroken = true; return { entries: [], corrupt: false }; }
    if (!raw) return { entries: [], corrupt: false };
    try {
      const parsed = JSON.parse(raw) as { version?: number; entries?: unknown[] };
      if (parsed.version !== 1 || !Array.isArray(parsed.entries) || parsed.entries.length > 50) {
        return { entries: [], corrupt: true };
      }
      const entries: OutboxItem[] = [];
      const seenCids = new Set<string>();
      const scopeCount = new Map<string, number>();
      let textBytes = 0;
      let allBytes = 0;
      for (const e of parsed.entries) {
        const it = e as Record<string, unknown>;
        const cid = it.clientMessageId;
        const bub = it.bubble as Record<string, unknown> | undefined;
        const prm = it.params as Record<string, unknown> | undefined;
        const scopeId = it.method === "room.message" ? prm?.roomId : prm?.sessionId;
        const expectedScope = it.method === "room.message"
          ? `room:${String((prm ?? {}).roomId ?? "")}`
          : `session:${String((prm ?? {}).sessionId ?? "")}`;
        const valid =
          typeof cid === "string" && cid.length > 0 && cid.length <= 200 && !seenCids.has(cid) &&
          (it.method === "room.message" || it.method === "prompt.send") &&
          typeof it.scopeKey === "string" && it.scopeKey === expectedScope &&
          typeof scopeId === "string" && scopeId.length > 0 &&
          prm !== undefined && typeof prm === "object" && !Array.isArray(prm) &&
          prm.clientMessageId === cid &&
          typeof it.queuedAt === "number" && Number.isFinite(it.queuedAt) && it.queuedAt > 0 &&
          typeof it.replayable === "boolean" && typeof it.attempted === "boolean" &&
          (it.profileLabel === undefined || typeof it.profileLabel === "string") &&
          (it.scopeLabel === undefined || typeof it.scopeLabel === "string") &&
          (it.status === "pending" || it.status === "sending" || it.status === "uncertain" || it.status === "failed") &&
          typeof it.origin === "string" && /^[a-f0-9]{64}$/.test(it.origin) &&
          (it.hubId === null || (typeof it.hubId === "string" && it.hubId.length > 0)) &&
          bub !== undefined && bub.kind === "user" && bub.clientMessageId === cid &&
          typeof bub.text === "string" && typeof bub.author === "string";
        if (!valid) return { entries: [], corrupt: true };
        const bytes = new TextEncoder().encode(JSON.stringify(prm)).byteLength;
        allBytes += bytes;
        if (it.replayable === true) {
          const blocks = Array.isArray(prm!.content) ? (prm!.content as Record<string, unknown>[]) : [];
          textBytes += bytes;
          if (!blocks.length || !blocks.every((b) => b && b.type === "text" && typeof b.text === "string") || bytes > 256 * 1024) {
            return { entries: [], corrupt: true };
          }
        }
        if (textBytes > 1024 * 1024 || allBytes > 64 * 1024 * 1024 ||
            (it.attachmentNames !== undefined && (!Array.isArray(it.attachmentNames) ||
              !it.attachmentNames.every((name) => typeof name === "string")))) return { entries: [], corrupt: true };
        seenCids.add(cid as string);
        const sk = `${String(it.origin)}:${String(it.hubId)}:${String(it.scopeKey)}`;
        scopeCount.set(sk, (scopeCount.get(sk) ?? 0) + 1);
        if (scopeCount.get(sk)! > 30) return { entries: [], corrupt: true };
        entries.push({
          clientMessageId: cid as string, method: it.method as OutboxItem["method"],
          scopeKey: it.scopeKey as string, params: (it.params ?? {}) as Record<string, unknown>,
          status: (!it.replayable || it.status === "sending" ? "uncertain" : it.status) as OutboxItem["status"],
          queuedAt: it.queuedAt as number,
          flowId: it.flowId as string | undefined, missionId: it.missionId as string | undefined,
          origin: (it.origin ?? null) as string | null, hubId: (it.hubId ?? null) as string | null,
          flowPhase: (it.flowPhase ?? null) as string | null, deferred: true,
          replayable: it.replayable === true,
          attempted: it.replayable === true ? it.attempted === true : true,
          bubble: it.bubble as OutboxItem["bubble"],
          attachmentNames: Array.isArray(it.attachmentNames) ? (it.attachmentNames as string[]) : undefined,
          profileLabel: typeof it.profileLabel === "string" ? it.profileLabel : "",
          scopeLabel: typeof it.scopeLabel === "string" ? it.scopeLabel : "",
          sendError: it.sendError === "context" || it.sendError === "expired" ? it.sendError : undefined,
        });
      }
      return { entries, corrupt: false };
    } catch {
      return { entries: [], corrupt: true };
    }
  };
  const restored = restoreOutbox();
  outboxCorrupt = restored.corrupt;
  for (const e of restored.entries) outbox.push(e);
  const newClientMessageId = () => crypto.randomUUID();

  /** 标记 user 气泡的发送状态（按 clientMessageId 定位最近一条） */
  const markUserSendStatus = (cmId: string, status: NonNullable<OutboxItem["status"]>, historyId?: number, sendError?: OutboxItem["sendError"], uploadPercent?: number) => {
    if (historyId != null && historyId > maxHistIdSeen) maxHistIdSeen = historyId;
    const update = (items: ChatItem[]) => items.map((it) =>
      it.kind === "user" && it.clientMessageId === cmId
        ? { ...it, sendStatus: status, uploadPercent, sendError,
            // 补 historyId 的同时把 at 平移到服务端域（serverAtOf 对已是服务端域的项幂等）：
            // 此后该气泡不再算客户端时戳，排序/分页游标/覆盖比较统一服务端口径
            ...(historyId ? { historyId, at: serverAtOf(it) ?? (Date.now() + serverOffset()) } : {}),
            ...(status === "failed" && sendError ? { sendError } : {}) } : it);
    const historyCache = Object.fromEntries(Object.entries(get().historyCache).map(([key, items]) => [key, update(items)]));
    const record = outbox.find((i) => i.clientMessageId === cmId);
    if (record?.bubble) record.bubble = update([record.bubble])[0] as Extract<ChatItem, { kind: "user" }>;
    set({ chatItems: update(get().chatItems), historyCache });
    // promote prompt 发送失败：回合不会启动，直接结算挂起（produced=false 走空模板兜底）
    if (status === "failed" && cmId === pendingPromoteDraftCmId && pendingPromoteDraftSid) {
      settlePromoteDraft(pendingPromoteDraftSid, false);
    }
  };

  const syncOutboxPending = () => {
    const origin = get().deliveryOrigin;
    const hubId = get().deliveryHubId;
    const summaries: OutboxSummary[] = outbox.map((i) => ({
      clientMessageId: i.clientMessageId,
      scopeKey: i.scopeKey,
      profileLabel: i.profileLabel ?? "",
      scopeLabel: i.scopeLabel ?? "",
      text: String(i.bubble?.text ?? (i.params.text ?? "")),
      queuedAt: i.queuedAt,
      status: i.status as OutboxSummary["status"],
      current: i.origin === origin && i.hubId === hubId,
      attachmentNames: i.attachmentNames ?? [],
    }));
    set({
      outboxPending: outbox.filter((i) => i.origin === origin &&
        i.hubId === hubId && i.status !== "sent" && i.status !== "failed").length,
      outboxEntries: summaries,
    });
  };

  type SendOutcome = "accepted" | "blocked";
  const acceptOutboxItem = (item: OutboxItem, result: Record<string, unknown>): SendOutcome => {
    item.status = "sent";
    if (item.method === "prompt.send") {
      const sid = String(item.params.sessionId ?? item.scopeKey.slice(8));
      // outbox 单会话 FIFO：promote 入队前的 prompt 此刻已全部 accepted 并计入 pendingTurns
      if (item.clientMessageId === pendingPromoteDraftCmId) {
        // pendingTurns=本端已接受未终止（在途+排队）；activeTurns 额外覆盖外端发起的在途回合
        pendingPromoteDraftSkips = Math.max(pendingTurns.get(sid) ?? 0, activeTurns.get(sid) ?? 0);
      }
      bumpTurn(pendingTurns, sid, 1);
    }
    const hid = typeof result.historyId === "number" ? result.historyId : undefined;
    markUserSendStatus(item.clientMessageId, "sent", hid);
    const index = outbox.indexOf(item);
    if (index >= 0) outbox.splice(index, 1);
    saveOutbox();
    syncOutboxPending();
    return "accepted";
  };

  const settleUncertainOutboxFromHistory = (scope: "room" | "session", id: string, items: ChatItem[]) => {
    const scopeKey = `${scope}:${id}`;
    let settled = false;
    for (const row of items) {
      if (row.kind !== "user" || !row.clientMessageId || typeof row.historyId !== "number") continue;
      const item = outbox.find((i) => i.scopeKey === scopeKey &&
        i.origin === get().deliveryOrigin && i.hubId === get().deliveryHubId &&
        i.clientMessageId === row.clientMessageId);
      if (item?.status !== "uncertain") continue;
      acceptOutboxItem(item, { historyId: row.historyId });
      settled = true;
    }
    if (settled && get().deliveryReady && get().client?.isConnected) {
      void drainScope(scopeKey).catch(() => {});
    }
  };

  const scopeWorkers = new Map<string, Promise<void>>();
  const scopeWakes = new Set<string>();
  const drainScope = (scopeKey: string) => {
    if (!get().deliveryReady || !get().client?.isConnected) return Promise.resolve();
    const client = get().client!;
    const epoch = connectionEpoch;
    const origin = get().deliveryOrigin;
    const hubId = get().deliveryHubId;
    const workerKey = JSON.stringify([origin, hubId, scopeKey]);
    const existing = scopeWorkers.get(workerKey);
    if (existing) { scopeWakes.add(workerKey); return existing; }
    const next = Promise.resolve().then(async () => {
      for (;;) {
        if (outboxCorrupt) break;
        if (get().client !== client || connectionEpoch !== epoch || !get().deliveryReady) break;
        const item = outbox.find((i) => i.scopeKey === scopeKey && i.origin === origin && i.hubId === hubId);
        if (!item) break;
        if (item.status === "failed" || item.status === "sending") break;
        const outcome = await sendOutboxOrdered(item, client, epoch);
        if (outcome === "blocked") break;
      }
    });
    const tracked = next.finally(() => {
      if (scopeWorkers.get(workerKey) === tracked) scopeWorkers.delete(workerKey);
      if (scopeWakes.delete(workerKey) && get().deliveryOrigin === origin && get().deliveryHubId === hubId) {
        void drainScope(scopeKey).catch(() => {});
      }
    });
    scopeWorkers.set(workerKey, tracked);
    return tracked;
  };
  const parkOutbox = () => {
    for (const i of outbox) {
      if (i.origin !== get().deliveryOrigin || i.hubId !== get().deliveryHubId) continue;
      if (i.status === "sending") { i.status = "uncertain"; markUserSendStatus(i.clientMessageId, "uncertain"); }
      if (i.status === "pending") i.deferred = true;
    }
    const items = [...get().chatItems];
    let touched = false;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.kind === "user" && it.deliveryTracked === false && it.sendStatus === "sending") {
        items[k] = { ...it, sendStatus: "uncertain" };
        touched = true;
      }
    }
    if (touched) set({ chatItems: items });
    saveOutbox();
    syncOutboxPending();
  };

  const sendOutboxOrdered = async (item: OutboxItem, client = get().client, epoch = connectionEpoch): Promise<SendOutcome> => {
    const stale = () => !client?.isConnected || get().client !== client || epoch !== connectionEpoch ||
      !outbox.includes(item) ||
      item.origin !== get().deliveryOrigin || item.hubId !== get().deliveryHubId || !get().deliveryReady;
    if (stale() || !client) return "blocked";
    const finish = (result: Record<string, unknown>): SendOutcome => acceptOutboxItem(item, result);
    if (item.attempted && item.status !== "sent") {
      if (get().deliveryProtocol !== 1) return "blocked";
      try {
        const st = await client.call("client.message.status", {
          method: item.method,
          ...(item.method === "room.message" ? { roomId: item.scopeKey.slice(5) } : { sessionId: item.scopeKey.slice(8) }),
          clientMessageId: item.clientMessageId,
        }, 30000);
        if (stale()) return "blocked";
        if (st.deliveryStatus === "accepted") {
          return finish(st);
        }
        if (st.deliveryStatus === "not_found") {
          if (!item.replayable) {
            item.status = "failed";
            item.error = "attachments";
            markUserSendStatus(item.clientMessageId, "failed");
            set({ outboxError: "attachments" });
            saveOutbox();
            syncOutboxPending();
            return "blocked";
          }
          item.status = "pending";
          item.error = undefined;
          item.sendError = undefined;
          markUserSendStatus(item.clientMessageId, "pending");
          saveOutbox();
          syncOutboxPending();
        } else {
          item.status = "uncertain";
          markUserSendStatus(item.clientMessageId, "uncertain");
          saveOutbox();
          syncOutboxPending();
          return "blocked";
        }
      } catch (e) {
        if (!stale()) {
          item.status = "uncertain";
          markUserSendStatus(item.clientMessageId, "uncertain");
          saveOutbox();
          syncOutboxPending();
        }
        return "blocked";
      }
    }
    if (stale()) return "blocked";
    const maxAge = Math.min(24 * 3600_000, (get().deliveryMaxAge ?? 24 * 3600_000));
    const age = Date.now() - item.queuedAt;
    if (age < 0 || age > maxAge) {
      item.status = item.attempted ? "uncertain" : "failed";
      item.error = "expired";
      item.sendError = "expired";
      markUserSendStatus(item.clientMessageId, item.status, undefined, "expired");
      saveOutbox();
      syncOutboxPending();
      return "blocked";
    }
    try {
      if (item.method === "room.message") {
        const roomId = String(item.params.roomId);
        if (typeof item.params.expectedFlowState !== "string" || typeof item.params.expectedRoomMode !== "string") {
          item.status = "failed";
          item.sendError = "context";
          markUserSendStatus(item.clientMessageId, "failed", undefined, "context");
          saveOutbox();
          syncOutboxPending();
          return "blocked";
        }
        const sync = await client.call(get().deliveryProtocol === 1 ? "room.sync" : "room.flow", { roomId, ifcAuthorized: true }, 30000);
        if (stale()) return "blocked";
        if (item.deferred && typeof sync.mode !== "string") {
          item.status = "failed";
          markUserSendStatus(item.clientMessageId, "failed");
          set({ outboxError: "unsupported" });
          saveOutbox();
          syncOutboxPending();
          return "blocked";
        }
        const flow = (sync.flow ?? null) as FlowInfo | null;
        const flowId = flow?.flowId ?? null;
        const missionId = flow?.missionId ?? null;
        const terminal = (phase: string | null) => phase === "done" || phase === "cancelled";
        const replyTo = item.params.replyTo;
        const replyValid = !replyTo || flow?.clarificationId === replyTo ||
          flow?.tasks.some((t) => t.waitingFor === "user" && t.waitingHelpId === replyTo);
        if (flowId !== (item.params.expectedFlowId ?? null) ||
            missionId !== (item.params.expectedMissionId ?? null) ||
            clientMessageFlowState(flow, typeof sync.subMode === "string" ? sync.subMode : null) !== item.params.expectedFlowState ||
            (typeof sync.mode === "string" && sync.mode !== item.params.expectedRoomMode) ||
            (terminal(flow?.phase ?? null) && !terminal(item.flowPhase)) ||
            !replyValid || (item.deferred && (sync.subMode === "deciding" || flow?.phase === "awaiting-retry"))) {
          item.status = "failed";
          item.error = "context";
          item.sendError = "context";
          markUserSendStatus(item.clientMessageId, "failed", undefined, "context");
          saveOutbox();
          syncOutboxPending();
          return "blocked";
        }
      } else {
        const res = await client.call("session.list", {}, 30000);
        if (stale()) return "blocked";
        const sessions = (Array.isArray(res.sessions) ? res.sessions : []) as Record<string, unknown>[];
        const session = sessions.find((s) => s.sessionId === item.params.sessionId);
        if (!session) {
          item.status = "failed";
          item.error = "context";
          item.sendError = "context";
          markUserSendStatus(item.clientMessageId, "failed", undefined, "context");
          saveOutbox();
          syncOutboxPending();
          return "blocked";
        }
        if (session.busy === true) { item.deferred = true; return "blocked"; }
      }
    } catch {
      return "blocked";
    }
    if (stale() || (item.deferred && get().deliveryProtocol !== 1)) return "blocked";
    if (item.upload) {
      try {
        let lastPercent = -1;
        const refs = await uploadAttachments(item.bubble!.attachments!, item.scopeKey,
          (method, params) => client.call(method, params, 30000), stale, (percent) => {
            if (percent === lastPercent) return;
            lastPercent = percent;
            markUserSendStatus(item.clientMessageId, "pending", undefined, undefined, percent);
          });
        if (stale()) return "blocked";
        item.params.content = [...(item.params.content as unknown[]), ...refs];
        item.upload = false;
      } catch {
        if (!stale()) {
          item.status = "failed";
          item.sendError = "upload";
          markUserSendStatus(item.clientMessageId, "failed", undefined, "upload");
          saveOutbox();
          syncOutboxPending();
        }
        return "blocked";
      }
    }
    const prevAttempted = item.attempted;
    const prevStatus = item.status;
    item.status = "sending";
    item.attempted = true;
    markUserSendStatus(item.clientMessageId, "sending");
    if (!saveOutbox()) {
      item.attempted = prevAttempted;
      item.status = prevStatus;
      markUserSendStatus(item.clientMessageId, prevStatus);
      syncOutboxPending();
      return "blocked";
    }
    syncOutboxPending();
    try {
      const result = await client.call(item.method, item.params, 30000);
      if (stale()) return "blocked";
      if (result.deliveryStatus !== "accepted" && get().deliveryProtocol === 1) {
        item.status = "uncertain";
        markUserSendStatus(item.clientMessageId, "uncertain");
        saveOutbox();
        syncOutboxPending();
        return "blocked";
      }
      return finish(result);
    } catch (e) {
      if (stale()) return "blocked";
      const st = e instanceof HubRpcError ? "failed" : "uncertain";
      item.status = st;
      markUserSendStatus(item.clientMessageId, st);
      saveOutbox();
      syncOutboxPending();
      return "blocked";
    }
  };

  const replayOutbox = () => {
    if (!get().deliveryReady) return;
    const scopes = [...new Set(outbox.filter((i) => i.origin === get().deliveryOrigin &&
      i.hubId === get().deliveryHubId).map((i) => i.scopeKey))];
    for (const scopeKey of scopes) void drainScope(scopeKey).catch(() => {});
    syncOutboxPending();
  };

  const attachmentBlocks = (files: Attachment[]): Record<string, unknown>[] => {
    if (get().client?.attachmentVersion === 1) return [];
    return files.map(({ name, mimeType, base64 }) => {
      if (mimeType.startsWith("image/")) return { type: "image", mimeType, data: base64 };
      if (attachTextLike(mimeType) && base64.length < 90000) {
        try {
          const text = decodeURIComponent(escape(atob(base64)));
          if (text && !text.includes("\0")) return { type: "text", text: `\n（附件 ${name}）\n${text}` };
        } catch {}
      }
      return { type: "resource", resource: { mimeType, uri: name, blob: base64 } };
    });
  };

  const enqueueOutbox = (
    method: OutboxItem["method"],
    scopeKey: string,
    params: Record<string, unknown>,
    ctx: { flowId?: string; missionId?: string; bubble: Extract<ChatItem, { kind: "user" }>; replayable: boolean },
  ): string => {
    const cmId = ctx.bubble.clientMessageId ?? newClientMessageId();
    const connected = !!get().client?.isConnected && get().deliveryReady;
    const replayable = ctx.replayable;
    const files = ctx.bubble.attachments ?? [];
    const upload = files.length > 0 && get().client?.attachmentVersion === 1;
    if (connected && !upload && files.length && (files.length > 5 ||
        files.reduce((n, a) => n + attachmentBytes(a), 0) > 10 * 1024 * 1024 ||
        files.some((a) => attachTextLike(a.mimeType) && attachmentBytes(a) > 65536))) {
      set({ outboxError: "upgrade" });
      return "";
    }
    if (get().outboxError === "upgrade") set({ outboxError: null });
    if (outboxCorrupt) { set({ outboxError: "corrupt" }); return ""; }
    if (!get().deliveryOrigin) { set({ outboxError: "unavailable" }); return ""; }
    if (!connected && (!replayable || get().deliveryProtocol !== 1)) {
      set({ outboxError: !replayable ? "attachments" : "unsupported" });
      return "";
    }
    const roomId = method === "room.message" ? String(params.roomId) : null;
    const flow = roomId ? flowCache.get(roomId) ?? (get().currentRoom?.roomId === roomId ? get().flow : null) : null;
    const room = roomId ? (get().currentRoom?.roomId === roomId ? get().currentRoom : get().rooms.find((r) => r.roomId === roomId)) : null;
    if (roomId && !room) { set({ outboxError: "unavailable" }); return ""; }
    const snapshot = JSON.parse(JSON.stringify({
      ...params, clientMessageId: cmId,
      ...(roomId ? {
        expectedFlowId: ctx.flowId ?? flow?.flowId ?? null,
        expectedMissionId: ctx.missionId ?? flow?.missionId ?? null,
        expectedFlowState: clientMessageFlowState(flow, room?.subMode),
        expectedRoomMode: room!.mode,
      } : {}),
    })) as Record<string, unknown>;
    const size = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
    const storedBytes = outbox.reduce((total, entry) => total + (entry.replayable
      ? new TextEncoder().encode(JSON.stringify(entry.params)).byteLength : 0), 0);
    const memBytes = outbox.reduce((t, e) => t + new TextEncoder().encode(JSON.stringify(e.params)).byteLength, 0);
    if (memBytes + size > 64 * 1024 * 1024) { set({ outboxError: "full" }); return ""; }
    if (outbox.length >= OUTBOX_MAX ||
        outbox.filter((i) => i.origin === get().deliveryOrigin && i.scopeKey === scopeKey).length >= 30 ||
        (replayable && (size > 256 * 1024 || size + storedBytes > 1024 * 1024))) {
      set({ outboxError: "full" });
      return "";
    }
    const item: OutboxItem = {
      clientMessageId: cmId, method, scopeKey, params: snapshot,
      upload,
      status: "pending", queuedAt: Date.now(),
      flowId: ctx.flowId, missionId: ctx.missionId,
      origin: get().deliveryOrigin, hubId: get().deliveryHubId,
      flowPhase: flow?.phase ?? null,
      deferred: !connected || outbox.some((i) => i.origin === get().deliveryOrigin && i.scopeKey === scopeKey),
      replayable,
      bubble: ctx.bubble,
      attachmentNames: !replayable
        ? (ctx.bubble.attachments ?? []).map((a) => a.name)
        : undefined,
      profileLabel: get().currentProfile?.name ?? "",
      scopeLabel: scopeKey.startsWith("room:")
        ? (get().currentRoom?.name ?? "")
        : (get().currentSession?.name ?? ""),
    };
    outbox.push(item);
    if (!saveOutbox()) {
      outbox.splice(outbox.indexOf(item), 1);
      syncOutboxPending();
      return "";
    }
    syncOutboxPending();
    if (get().deliveryReady && get().client?.isConnected) void drainScope(scopeKey).catch(() => {});
    else markUserSendStatus(cmId, "pending");
    return cmId;
  };

  const getOrCall = async <T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 0): Promise<T> => {
    const client = get().client;
    if (!client || !client.isConnected) throw new Error("not connected");
    const resp = await client.call(method, params, timeoutMs);
    return resp as T;
  };


  const forwardModelSlash = (text: string) => {
    void (async () => {
      const room = get().currentRoom;
      const session = get().currentSession;
      try {
        const content = [{ type: "text", text }];
        const result = room
          ? await getOrCall<Record<string, unknown>>("room.message", { roomId: room.roomId, text, content }, 30000)
          : session
            ? await getOrCall<Record<string, unknown>>("prompt.send", { sessionId: session.sessionId, content }, 30000)
            : null;
        if (!result) return;
        if (room) {
          if (get().currentRoom?.roomId !== room.roomId) return;
          const models = (result.models as Record<string, unknown> | undefined) ?? {};
          const applied = ((result.applied as unknown[] | undefined) ?? []).map((it) => String(it));
          for (const sid of applied) {
            const uid = String(models[sid] ?? "");
            const info = get().roomMemberModels[sid];
            const backend = info?.backendType ?? info?.backend ??
              get().sessions.find((it) => it.sessionId === sid)?.backendType ??
              get().sessions.find((it) => it.sessionId === sid)?.agent ?? "devin";
            rememberModelUse(backend, uid);
          }
          await get().refreshRoomMemberModels();
          const target = applied[0];
          if (target) {
            await refreshModelCurrent(target);
            await get().refreshSessionConfigOptions(target);
          }
        } else if (session) {
          if (get().currentSession?.sessionId !== session.sessionId) return;
          rememberModelUse(session.backendType ?? session.agent ?? "devin", String(result.model ?? ""));
          await refreshModelCurrent(session.sessionId);
          await get().refreshSessionConfigOptions(session.sessionId);
        }
      } catch (e) {
        set({ chatItems: [...get().chatItems, { kind: "error", text: String(e instanceof Error ? e.message : e), author: "" }] });
      }
    })();
  };


  const parseConnection = (o: Record<string, unknown>): ConnectionInfo => ({
    id: String(o.id ?? ""),
    name: String(o.name ?? ""),
    agent: String(o.agent ?? ""),
    token: String(o.token ?? ""),
    address: String(o.address ?? ""),
    cwd: String(o.cwd ?? ""),
    online: o.online === true,
    local: o.local === true,
    error: o.error ? String(o.error) : undefined,
    lastSeen: typeof o.lastSeen === "number" ? o.lastSeen : undefined,
  });

  const parseSession = (o: Record<string, unknown>): SessionInfo => ({
    sessionId: String(o.sessionId ?? ""),
    cwd: String(o.cwd ?? ""),
    name: String(o.name ?? ""),
    busy: o.busy === true,
    agent: String(o.agent ?? "devin"),
    backendType: o.backendType ? String(o.backendType) : undefined,
    caps: o.caps && typeof o.caps === "object" ? (o.caps as SessionCaps) : undefined,
    address: String(o.address ?? ""),
    connectionId: o.connectionId ? String(o.connectionId) : null,
    offline: o.offline === true,
    archived: o.archived === true,
  });
  const collectSessionQuotas = (list: Array<Record<string, unknown>>) => {
    const next: Record<string, BackendQuota> = {};
    for (const o of list) {
      const q = o.quota as BackendQuota | undefined;
      const sid = o.sessionId as string | undefined;
      if (q && typeof q === "object" && sid) next[sid] = q;
    }
    if (Object.keys(next).length) set({ memberQuotas: { ...get().memberQuotas, ...next } });
  };

  const parseRoom = (o: Record<string, unknown>): RoomInfo => {
    const memberConns: Record<string, string> = {};
    const memberDisplay: Record<string, string> = {};
    const members = ((o.members as unknown[] | undefined) ?? []).map((it) => {
      const m = it as Record<string, unknown>;
      const sid = String(m.sessionId ?? "");
      if (m.connectionId) memberConns[sid] = String(m.connectionId);
      if (m.displayName) memberDisplay[sid] = String(m.displayName);
      return [sid, String(m.name ?? "")] as [string, string];
    });
    const stringOrNull = (v: unknown) => (v ? String(v) : null);
    const numberOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const parsePipelineOrder = (v: unknown): string[] | null => {
      if (!Array.isArray(v)) return null;
      return v.map((s) => String(s)).filter(Boolean);
    };
    const parseDebateSides = (v: unknown): [string, string] | null => {
      if (!Array.isArray(v) || v.length < 2) return null;
      return [String(v[0]), String(v[1])] as [string, string];
    };
    const parseMemberRoles = (v: unknown): Record<string, string | PersonaCard> | null => {
      if (typeof v !== "object" || !v) return null;
      const out: Record<string, string | PersonaCard> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === "string" && val.trim()) {
          out[k] = val.trim();
        } else if (val && typeof val === "object" && !Array.isArray(val)) {
          const c = val as Record<string, unknown>;
          const card: PersonaCard = { persona: "" };
          for (const f of ["persona", "tone", "boundaries", "examples"] as const) {
            const fv = c[f];
            if (typeof fv === "string" && fv.trim()) card[f] = fv.trim();
          }
          if (card.persona) out[k] = card;
        }
      }
      return Object.keys(out).length > 0 ? out : null;
    };
    return {
      roomId: String(o.roomId ?? ""),
      name: String(o.name ?? ""),
      memberConns,
      memberDisplay,
      mode: String(o.mode ?? "mention"),
      activeSpeaker: stringOrNull(o.activeSpeaker),
      subMode: stringOrNull(o.subMode),
      reason: stringOrNull(o.reason),
      conductorId: stringOrNull(o.conductorId),
      members,
      archived: o.archived === true,
      internal: o.internal === true,
      memberRoles: parseMemberRoles(o.memberRoles),
      aliases: (() => {
        const a = o.aliases;
        if (typeof a !== "object" || !a) return null;
        const out: Record<string, string[]> = {};
        for (const [k, ids] of Object.entries(a as Record<string, unknown>)) {
          if (Array.isArray(ids)) out[k] = ids.map(String).filter(Boolean);
        }
        return Object.keys(out).length ? out : null;
      })(),
      parallelSummarizerId: stringOrNull(o.parallelSummarizerId),
      pipelineOrder: parsePipelineOrder(o.pipelineOrder),
      debateSides: parseDebateSides(o.debateSides),
      debateJudge: stringOrNull(o.debateJudge),
      debateRounds: numberOrNull(o.debateRounds),
      maxRounds: numberOrNull(o.maxRounds),
      relevanceFilter: typeof o.relevanceFilter === "boolean" ? o.relevanceFilter : null,
      maxConcurrent: numberOrNull(o.maxConcurrent),
      maxAgentCalls: numberOrNull(o.maxAgentCalls),
      maxFlowDurationMs: numberOrNull(o.maxFlowDurationMs),
    };
  };

  const parseMission = (o: Record<string, unknown>): MissionInfo => {
    const strList = (v: unknown): string[] =>
      Array.isArray(v) ? (v as unknown[]).map((s) => String(s)) : [];
    return {
      id: String(o.id ?? ""),
      roomId: String(o.roomId ?? ""),
      goal: String(o.goal ?? ""),
      acceptanceCriteria: strList(o.acceptanceCriteria),
      scope: typeof o.scope === "string" ? o.scope : "",
      constraints: strList(o.constraints),
      ownerSessionId: String(o.ownerSessionId ?? ""),
      ...(typeof o.boundSessionId === "string" ? { boundSessionId: o.boundSessionId } : {}),
      ...(typeof o.sourceId === "string" ? { sourceId: o.sourceId } : {}),
      ...(o.execution && typeof o.execution === "object" ? { execution: o.execution as MissionInfo["execution"] } : {}),
      status: (typeof o.status === "string" ? o.status : "draft") as MissionStatus,
      createdAt: typeof o.createdAt === "number" ? o.createdAt : 0,
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
      ...(typeof o.startedAt === "number" ? { startedAt: o.startedAt } : {}),
      ...(typeof o.finishedAt === "number" ? { finishedAt: o.finishedAt } : {}),
      ...(typeof o.flowId === "string" ? { flowId: o.flowId } : {}),
      ...(typeof o.flow === "object" && o.flow !== null
        ? { flow: o.flow as Record<string, unknown> }
        : {}),
      ...(typeof o.output === "string" ? { output: o.output } : {}),
      ...(typeof o.error === "string" ? { error: o.error } : {}),
      ...(typeof o.reasonCode === "string" ? { reasonCode: o.reasonCode } : {}),
      ...(typeof o.acceptance === "object" && o.acceptance !== null
        ? {
            acceptance: {
              at: typeof (o.acceptance as Record<string, unknown>).at === "number" ? (o.acceptance as Record<string, unknown>).at as number : 0,
              note: String((o.acceptance as Record<string, unknown>).note ?? ""),
            },
          }
        : {}),
      supplements: Array.isArray(o.supplements)
        ? (o.supplements as unknown[]).map((s) => {
            const sp = s as Record<string, unknown>;
            return {
              id: String(sp.id ?? ""),
              at: typeof sp.at === "number" ? sp.at : 0,
              text: String(sp.text ?? ""),
            };
          })
        : [],
      ...(typeof o.parentMissionId === "string" ? { parentMissionId: o.parentMissionId } : {}),
      ...(typeof o.reworkReason === "string" ? { reworkReason: o.reworkReason } : {}),
      maxAutoRetries: typeof o.maxAutoRetries === "number" ? o.maxAutoRetries : 0,
      autoRetryCount: typeof o.autoRetryCount === "number" ? o.autoRetryCount : 0,
      revision: typeof o.revision === "number" ? o.revision : 0,
      alreadyExists: o.alreadyExists === true,
    };
  };

  const parseDecision = (o: Record<string, unknown>): DecisionInfo => ({
    v: typeof o.v === "number" ? o.v : 1,
    decisionId: String(o.decisionId ?? ""),
    requestId: String(o.requestId ?? ""),
    type: (o.type === "elicitation" ? "elicitation" : "permission") as DecisionInfo["type"],
    title: String(o.title ?? ""),
    options: Array.isArray(o.options)
      ? (o.options as unknown[]).map((op) => {
          const p = op as Record<string, unknown>;
          return {
            id: String(p.id ?? ""),
            label: String(p.label ?? p.id ?? ""),
            ...(typeof p.kind === "string" ? { kind: p.kind } : {}),
          };
        })
      : [],
    ...(typeof o.context === "object" && o.context !== null
      ? { context: o.context as Record<string, unknown> }
      : {}),
    requestedBy: String(o.requestedBy ?? ""),
    sessionId: String(o.sessionId ?? ""),
    ...(typeof o.roomId === "string" ? { roomId: o.roomId } : {}),
    status: (typeof o.status === "string" ? o.status : "pending") as DecisionInfo["status"],
    scope: String(o.scope ?? "once"),
    at: typeof o.at === "number" ? o.at : 0,
  });

  const parseRole = (o: Record<string, unknown>): RoleInfo => ({
    id: String(o.id ?? ""),
    name: String(o.name ?? ""),
    persona: String(o.persona ?? ""),
    cwd: o.cwd ? String(o.cwd) : null,
    agent: o.agent ? String(o.agent) : null,
    address: o.address ? String(o.address) : null,
    connectionId: o.connectionId ? String(o.connectionId) : null,
    builtin: o.builtin === true,
  });

  const numberOrZero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

  const parseTokenUsage = (u: Record<string, unknown>) => ({
    inputTokens: numberOrZero(u.inputTokens),
    outputTokens: numberOrZero(u.outputTokens),
    totalTokens: numberOrZero(u.totalTokens),
    cachedReadTokens: typeof u.cachedReadTokens === "number" ? u.cachedReadTokens : undefined,
    cachedWriteTokens: typeof u.cachedWriteTokens === "number" ? u.cachedWriteTokens : undefined,
    thoughtTokens: typeof u.thoughtTokens === "number" ? u.thoughtTokens : undefined,
  });

  const parseContextUsage = (u: Record<string, unknown>): ContextUsage => {
    const cost =
      u.cost && typeof u.cost === "object" ? (u.cost as Record<string, unknown>) : undefined;
    return {
      used: numberOrZero(u.used),
      size: numberOrZero(u.size),
      costAmount: typeof cost?.amount === "number" ? cost.amount : undefined,
      costCurrency: typeof cost?.currency === "string" ? cost.currency : undefined,
    };
  };

  const parseAttachment = (o: Record<string, unknown>): Attachment => ({
    mimeType: String(o.mimeType ?? "image/png"),
    base64: String(o.base64 ?? ""),
    name: String(o.name ?? ""),
  });

  const requestModelSwitch = async (params: Record<string, unknown>) => {
    try {
      const result = await getOrCall<{ set?: boolean; model?: Record<string, unknown>; syncErrors?: { error: string }[] }>("model.set", params);
      if (result.set !== true || result.syncErrors?.length) {
        throw new Error(result.syncErrors?.map(e => e.error).join("; ") || "");
      }
      return result;
    } catch (e) {
      throw new Error(stringsFor(get().lang).modelSwitchError.replace("%s", e instanceof Error ? e.message : String(e)));
    }
  };

  const parseModelInfo = (o: Record<string, unknown>): ModelInfo => ({
    uid: String(o.uid ?? ""),
    label: String(o.label ?? ""),
    family: String(o.family ?? ""),
    vendor: String(o.familyUid ?? o.vendor ?? ""),
    slug: String(o.slug ?? ""),
    aliases: ((o.aliases as unknown[] | undefined) ?? []).map((it) => String(it)).filter(Boolean),
    costTier: String(o.costTier ?? ""),
    costSummary: typeof o.costSummary === "string" ? o.costSummary : undefined,
    isCurrent: o.isCurrent === true,
    backend: (o.backend as ModelBackend | undefined) ?? "devin",
  });

  // 过滤出非模型的 select 型会话配置项（mode/thought_level/speed 等）
  const parseSessionConfigOptions = (raw: unknown): SessionConfigOption[] =>
    ((raw as unknown[] | undefined) ?? [])
      .map((it) => it as SessionConfigOption)
      .filter((o) => {
        if (!o || typeof o.id !== "string" || o.id === "model" || o.category === "model") return false;
        const type = o.type || ((o.options ?? []).length ? "select" : typeof o.currentValue === "boolean" ? "boolean" : "string");
        return type !== "select" || ((o.options ?? []).length > 0);
      });

  // 组合 uid（swe-2-1-high / swe-2-1-medium-lightning）还原 base——对照 hub model.ts 解码同构：
  // 先剥 speed 后缀（-lightning/-fast）→ 精确命中或 stem+level 命中家族 base；再剥尾部 level 词重复同判。
  // 优先精确命中列表 uid 避免误剥 swe-2-flash-medium 类原生 level 词尾
  const LEVEL_WORDS = ["low", "medium", "high", "xhigh", "max"];
  const SPEED_WORDS = ["lightning", "fast"];
  const currentBaseUid = (current: string, list: ModelInfo[]): string => {
    const hit = (uid: string) => (list.some((m) => m.uid === uid) ? uid : null);
    const directOrStem = (q: string) => hit(q) ?? LEVEL_WORDS.map((l) => hit(`${q}-${l}`)).find(Boolean) ?? null;
    let q = current;
    for (const s of SPEED_WORDS) {
      if (q.endsWith(`-${s}`)) { q = q.slice(0, -(s.length + 1)); break; }
    }
    const first = directOrStem(q);
    if (first) return first;
    for (const l of LEVEL_WORDS) {
      if (q.endsWith(`-${l}`)) {
        const stem = q.slice(0, -(l.length + 1));
        return directOrStem(stem) ?? stem;
      }
    }
    return q;
  };
  // 当前模型标记：组合态 current 与列表 base uid 对齐
  const markCurrent = (list: ModelInfo[], current: string): ModelInfo[] => {
    const base = currentBaseUid(current, list);
    return list.map((m) => ({ ...m, isCurrent: m.uid === current || m.uid === base }));
  };
  // 档位/速度经通用 configOptions 通道变更后，回读联合 current 同步显示（单聊 modelCurrent + 群聊成员模型）
  const refreshModelCurrent = async (sessionId: string) => {
    try {
      const cur = await getOrCall<Record<string, unknown>>("model.current", { sessionId });
      const uid = String(cur.uid ?? "");
      if (!uid) return;
      const memberInfo = get().roomMemberModels[sessionId];
      set({
        modelCurrent: uid,
        modelList: markCurrent(get().modelList, uid),
        ...(memberInfo
          ? { roomMemberModels: { ...get().roomMemberModels, [sessionId]: { ...memberInfo, model: uid } } }
          : {}),
      });
    } catch { /* 显示刷新失败不阻塞 */ }
  };

  const rememberModelUse = (backend: string, uid: string) => {
    if (!uid) return;
    set({ modelRecents: rememberRecentModel(get().modelRecents, backend, uid) });
    void persist();
  };

  const store: State & Actions = {
    client: null,
    profiles: [],
    pinnedIds: [],
      pinnedAt: {},
      pinnedRoomAt: {},
    recentCwds: [],
    customCommands: [],
    defaultCommands: (() => {
      const S = stringsFor("zh");
      return [S.cmdContinue, S.cmdSummarize, S.cmdRunTests];
    })(),
    screen: "connect",
    themeMode: "system",
    lang: "zh",
    sendKey: "enter",
    connecting: false,
    connectError: null,
    linkDown: false,
    connectionState: "offline",
    deliveryReady: false,
    deliveryProtocol: 0,
    deliveryHubId: null,
    deliveryOrigin: null,
    outboxError: outboxCorrupt ? "corrupt" : outboxReadBroken ? "storage" : null,
    outboxPending: 0,
    outboxEntries: [],
    agentStatus: stringsFor("zh").notConnected,
    sessions: [],
    rooms: [],
    roles: [],
    skills: [],
    connections: [],
    agentTypes: KNOWN_AGENT_TYPES,
    currentSession: null,
    currentRoom: null,
    currentArtifacts: null,
    currentEvents: null,
    blackboard: null,
    chatItems: [],
    busyIds: [],
    memberStatus: {},
    quote: null,
    fileRefToInsert: null,
    newCounts: { artifact: 0, event: 0, blackboard: 0 },
    searchQuery: "",
    searchResults: [],
    searchGroups: [],
    jumpToAt: null,
    jumpQuery: "",
    selectedIds: { sessions: [], rooms: [] },
    itemSeq: 0,
    drawerOpen: false,
    currentProfile: null,
    flow: null,
    historyHasMore: false,
    historyLoading: false,
    historySearchContext: false,
    sessionUsage: {},
    sessionCompactions: {},
    modelList: [],
    modelCurrent: "",
    modelFilter: "",
    modelRecents: {},
    showModelPicker: false,
    sessionConfigOptions: [],
    backendQuota: null,
    memberQuotas: {},
    editRoomTarget: null,
    roomMemberModels: {},
    selectedMemberSession: null,
    backends: [],
    pendingAttachments: [],
    historyCache: {},
    historyCacheKeys: [],
    seenCache: {},
    fileUpdateAt: 0,
    scheduledTasks: [],
    taskLogs: [],
    missions: [],
    sessionGoals: {},
    missionSupported: false,
    missionChecked: false,
    missionLoading: false,
    missionError: null,
    missionFocusId: null,
    missionExecutionTarget: null,
    pendingDecisions: [],
    decisionLoading: false,

    init: async () => {
      await get().loadConfigFromDisk();
      ensurePermission().catch(() => {});
      updateTray();
      syncTrayMenu();
      const { profiles } = get();
      if (profiles.length > 0) {
        const last = profiles[profiles.length - 1];
        // 不自动连接，仅回填最后一次使用的配置由界面处理
        void last;
      }
    },

    loadConfigFromDisk: async () => {
      try {
        const raw = await loadConfig();
        const cfg: Partial<AppConfig> & { profiles?: unknown[]; last?: { address?: string; port?: string; token?: string } | null } = raw
          ? (JSON.parse(raw) as Partial<AppConfig>)
          : {};
        const S = stringsFor(cfg.lang ?? "zh");
        const profiles = (cfg.profiles ?? []).map(migrateProfile);
        if (cfg.last?.port && cfg.last.address && !cfg.last.address.includes(":")) {
          cfg.last.address = `${cfg.last.address}:${cfg.last.port}`;
        }
        set({
          profiles,
          pinnedIds: cfg.pinned ?? [],
          pinnedAt: { ...(cfg.pinnedAt ?? {}), ...Object.fromEntries((cfg.pinned ?? []).filter((id) => !(id in (cfg.pinnedAt ?? {}))).map((id) => [id, 0])) },
          pinnedRoomAt: cfg.pinnedRooms ?? {},
          recentCwds: cfg.cwds ?? [],
          customCommands: cfg.commands ?? [],
          themeMode: cfg.theme ?? "system",
          lang: cfg.lang ?? "zh",
          sendKey: cfg.sendKey ?? "enter",
          modelRecents: cfg.modelRecents ?? {},
          agentStatus: S.notConnected,
          defaultCommands: [S.cmdContinue, S.cmdSummarize, S.cmdRunTests],
        });
      } catch {
        set({ agentStatus: stringsFor(get().lang).notConnected });
      }
    },

    persistConfig: persist,

    togglePin: (sessionId: string) => {
      const { pinnedIds, pinnedAt } = get();
      const next = pinnedIds.includes(sessionId)
        ? pinnedIds.filter((id) => id !== sessionId)
        : [...pinnedIds, sessionId];
      const at = { ...pinnedAt };
      if (pinnedIds.includes(sessionId)) delete at[sessionId]; else at[sessionId] = Date.now();
      set({ pinnedIds: next, pinnedAt: at });
      persist();
    },
    toggleRoomPin: (roomId: string) => {
      const { pinnedRoomAt } = get();
      const at = { ...pinnedRoomAt };
      if (roomId in at) delete at[roomId]; else at[roomId] = Date.now();
      set({ pinnedRoomAt: at });
      persist();
    },

    noteCwd: (cwd: string) => {
      if (!cwd) return;
      const list = get().recentCwds.filter((c) => c !== cwd);
      list.unshift(cwd);
      while (list.length > 10) list.pop();
      set({ recentCwds: list });
      persist();
    },

    removeCwd: (cwd: string) => {
      set({ recentCwds: get().recentCwds.filter((c) => c !== cwd) });
      persist();
    },

    addCommand: (text: string) => {
      if (!text || get().customCommands.includes(text)) return;
      set({ customCommands: [...get().customCommands, text] });
      persist();
    },

    removeCommand: (text: string) => {
      set({ customCommands: get().customCommands.filter((c) => c !== text) });
      persist();
    },

    deleteProfile: (p: ConnProfile) => {
      const current = get().currentProfile;
      if (current && profileKey(current) === profileKey(p)) {
        get().disconnect();
      }
      profileRuntimeSnapshots.delete(p.address);
      set({ profiles: get().profiles.filter((it) => profileKey(it) !== profileKey(p)) });
      persist();
    },

    updateThemeMode: (mode: string) => {
      set({ themeMode: mode });
      persist();
    },

    updateLang: (lang: string) => {
      const S = stringsFor(lang);
      const prev = get().agentStatus;
      const remap: ["connected" | "notConnected" | "agentDisconnected", string][] = (["zh", "en"] as const).flatMap((l) => {
        const t = stringsFor(l);
        return [
          ["connected", t.connected],
          ["notConnected", t.notConnected],
          ["agentDisconnected", t.agentDisconnected],
        ];
      });
      const key = remap.find(([, v]) => v === prev)?.[0];
      set({
        lang,
        defaultCommands: [S.cmdContinue, S.cmdSummarize, S.cmdRunTests],
        ...(key ? { agentStatus: S[key] } : {}),
      });
      updateTray();
      syncTrayMenu();
      persist();
    },

    updateSendKey: (key: "enter" | "ctrl-enter") => {
      set({ sendKey: key });
      persist();
    },

    connect: async (address: string, token: string, name?: string, publicToken?: string) => {
      get().disconnect();
      const epoch = ++connectionEpoch;
      restoreProfileRuntime(address, token);
      deliveryProfile = { address, token };
      set({ connecting: true, connectError: null, connectionState: "connecting" });
      const gateway = !!publicToken;
      // gateway 模式：URL 不拼 HUB_TOKEN（token 走 X-Public-Token Header）；
      // 且用户只填 wss 根地址时先 /resolve 反查 hubId 自动补 /hub/<hubId>
      const effectiveAddress = gateway ? await resolveGateway(address, publicToken!) : address;
      if (epoch !== connectionEpoch) return;
      const url = buildWsUrl(effectiveAddress, gateway ? "" : token);

      const client = new HubClient({
        heartbeatIntervalMs: 20000,
        maxReconnectDelayMs: 5000,
        ...(gateway ? {
          createSocket: createTauriSocket,
          headers: { "X-Public-Token": publicToken! },
          // 连续重连失败（家里 gateway 关机等）→ 自动切到下一个 gateway 档案，避免失联
          onExhausted: () => failoverGateway(address, publicToken!),
        } : {}),
      });
      set({ client });

      client.addEventListener("state", (state) => {
        if (get().client === client) set({ connectionState: state });
      });
      client.addEventListener("event", (obj) => {
        if (get().client !== client) return;
        const p = (obj.params ?? {}) as Record<string, unknown>;
        const key = typeof p.roomId === "string" ? `room:${p.roomId}` :
          p.scope === "room" && typeof p.id === "string" ? `room:${p.id}` : null;
        if (key && ["room.flowUpdate", "room.modeSelected", "room.blackboardUpdate", "room.process", "decision.update"].includes(String(obj.method))) {
          scopeRevisions.set(key, (scopeRevisions.get(key) ?? 0) + 1);
        }
        handleEvent(obj);
        if (["prompt.done", "prompt.error", "session.cancelled"].includes(String(obj.method))) replayOutbox();
      });
      client.addEventListener("close", (code, reason) => {
        if (get().client !== client) return;
        connectionEpoch++;
        // 断连后在途回合的终止事件不会到达——清账本防残留计数误伤后续 promote 界桩
        pendingTurns.clear();
        activeTurns.clear();
        settledTurns.clear();
        busyRevision.clear();
        markCatchUpForDisconnectedScopes();
        parkOutbox();
        const authenticatedProfile = get().profiles.some((p) => p.address === address && p.token === token);
        const authRejected = code == null || code === 4001 || /unauthorized|auth(?:entication|orization)? failed/i.test(reason ?? "");
        if (!authenticatedProfile && authRejected) client.disconnect();
        set({ agentStatus: stringsFor(get().lang).agentDisconnected, linkDown: true, deliveryReady: false });
        updateTray();
      });
      client.addEventListener("error", (msg) => {
        if (get().client !== client) return;
        if (get().connecting) set({ connectError: msg, connecting: false });
      });

      client.connect(
        url,
        async () => {
          if (get().client !== client) return;
          const openEpoch = ++connectionEpoch;
          set({ connecting: false, connectError: null, deliveryReady: false, agentStatus: stringsFor(get().lang).connected });
          try {
            await get().reconnectRecovery();
            if (get().client === client && openEpoch === connectionEpoch) {
              get().saveProfileAndConnect(address, token, name, publicToken);
            }
          } catch {
            if (get().client === client && openEpoch === connectionEpoch) {
              set({ connectError: stringsFor(get().lang).recoveryFailed, deliveryReady: false, linkDown: false });
            }
          }
        },
        (msg) => {
          if (get().client !== client) return;
          if (msg === "connection closed" && client.connectionState === "reconnecting") return;
          set({ connecting: false, connectError: msg });
        },
      );
    },

    disconnect: () => {
      markCatchUpForDisconnectedScopes();
      parkOutbox();
      captureCurrentProfileRuntime();
      connectionEpoch++;
      pendingTurns.clear();
      activeTurns.clear();
      settledTurns.clear();
      busyRevision.clear();
      maxHistIdSeen = 0;
      scopeWatermarks.clear();
      scopePageCursors.clear();
      scopeDrafts.clear();
      scopeRevisions.clear();
      scopeCatchUpNeeded.clear();
      scopeHistoryHasMore.clear();
      deliveryProfile = null;
      missionListSeq++;
      decisionListSeq++;
      roomOpenSeq++;
      flowCache.clear();
      panelsCache.clear();
      parkOutbox();
      get().client?.disconnect();
      set({
        client: null,
        deliveryReady: false,
        deliveryProtocol: 0,
        deliveryHubId: null,
        deliveryOrigin: null,
        missionFocusId: null,
        missionExecutionTarget: null,
        sessions: [],
        rooms: [],
        roles: [],
        skills: [],
        connections: [],
        agentTypes: KNOWN_AGENT_TYPES,
        currentSession: null,
        currentRoom: null,
        currentArtifacts: null,
        currentEvents: null,
        blackboard: null,
        chatItems: [],
        busyIds: [],
        memberStatus: {},
        quote: null,
    fileRefToInsert: null,
    newCounts: { artifact: 0, event: 0, blackboard: 0 },
        searchQuery: "",
        searchResults: [],
        searchGroups: [],
        jumpToAt: null,
        jumpQuery: "",
        connecting: false,
        connectError: null,
        linkDown: false,
        connectionState: "offline",
        outboxPending: 0,
        agentStatus: stringsFor(get().lang).notConnected,
        selectedIds: { sessions: [], rooms: [] },
        historyCache: {},
        historyCacheKeys: [],
        seenCache: {},
        historySearchContext: false,
        currentProfile: null,
        flow: null,
        sessionUsage: {},
        sessionCompactions: {},
        modelList: [],
        modelCurrent: "",
        modelFilter: "",
        showModelPicker: false,
        sessionConfigOptions: [],
        backendQuota: null,
        memberQuotas: {},
        roomMemberModels: {},
        selectedMemberSession: null,
        pendingAttachments: [],
        fileUpdateAt: 0,
        missions: [],
        sessionGoals: {},
        missionSupported: false,
        missionChecked: false,
        missionLoading: false,
        missionError: null,
        pendingDecisions: [],
        decisionLoading: false,
      });
      updateTray();
    },

    toggleDrawer: () => set({ drawerOpen: !get().drawerOpen }),

    closeDrawer: () => set({ drawerOpen: false }),

    switchProfile: (p: ConnProfile) => {
      const current = get().currentProfile;
      if (current && profileKey(current) === profileKey(p)) return;
      get().connect(p.address, p.token, p.name, p.publicToken);
    },

    reconnectRecovery: async () => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      const epoch = connectionEpoch;
      if (historyRecovery?.client === client && historyRecovery.epoch === epoch) return historyRecovery.promise;
      const job = { client, epoch, promise: Promise.resolve() };
      job.promise = Promise.resolve().then(async () => {
      set({ deliveryReady: false, connectError: null });
      const stale = () => get().client !== client || epoch !== connectionEpoch || !client.isConnected;
      set({ deliveryReady: false });
      const busyRequest = ++busySeq;
      const [info, sList, rList] = await Promise.all([
        client.call("agent.info", {}, 30000),
        client.call("session.list", {}, 30000),
        client.call("room.list", {}, 30000),
      ]);
      if (stale()) return;
      if (!deliveryProfile) throw new Error("recovery_profile_missing");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(
        JSON.stringify([deliveryProfile.address.trim(), deliveryProfile.token]),
      ));
      if (stale()) return;
      const origin = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("");
      if (!Array.isArray(sList.sessions) || !Array.isArray(rList.rooms)) throw new Error("recovery_snapshot_invalid");
      const sessions = (sList.sessions as Record<string, unknown>[]).map(parseSession);
      const rooms = (rList.rooms as Record<string, unknown>[]).map(parseRoom);
      const hubId = typeof info.hubId === "string" && info.hubId.length > 0 ? info.hubId : null;
      client.attachmentVersion = (info.attachments as { version?: number } | undefined)?.version ?? 0;
      const maxAge = typeof info.maxReplayAgeMs === "number" && Number.isFinite(info.maxReplayAgeMs) &&
        info.maxReplayAgeMs > 0 ? info.maxReplayAgeMs : undefined;
      if (get().deliveryHubId !== null && get().deliveryHubId !== hubId) {
        maxHistIdSeen = 0;
        scopeWatermarks.clear();
        scopeDrafts.clear();
        scopeRevisions.clear();
        scopeCatchUpNeeded.clear();
        scopeHistoryHasMore.clear();
        scopePageCursors.clear();
        flowCache.clear();
        panelsCache.clear();
        roomOpenSeq++;
        set({
          currentRoom: null, currentSession: null, chatItems: [], flow: null,
          historyCache: {}, historyCacheKeys: [], seenCache: {},
          missionFocusId: null, missionExecutionTarget: null,
          currentArtifacts: null, currentEvents: null, blackboard: null,
          busyIds: [], memberStatus: {}, missions: [], sessionGoals: {}, pendingDecisions: [],
          searchGroups: [], searchResults: [], jumpToAt: null, jumpQuery: "",
          historySearchContext: false, screen: "sessions",
        });
      }
      set({
        sessions, rooms,
        deliveryProtocol: info.deliveryProtocol === 1 && hubId !== null && maxAge !== undefined ? 1 : 0,
        deliveryHubId: hubId,
        deliveryMaxAge: maxAge,
        deliveryOrigin: origin,
      });
      syncOutboxPending();
      get().syncBusyIdsFromList(sessions, busyRequest);
      await Promise.all([get().refreshMissions(), get().refreshDecisions()]);
      if (stale()) return;
      if (get().missionError) throw new Error("recovery_snapshot_failed");
      const dropMissingRecoveredScope = (scope: "room" | "session", id: string) => {
        const key = `${scope}:${id}`;
        scopeWatermarks.delete(key);
        scopeDrafts.delete(key);
        scopeRevisions.delete(key);
        scopeCatchUpNeeded.delete(key);
        dropScopeCache(scope, id);
        roomOpenSeq++;
        if (scope === "room") {
          set({
            currentRoom: null, chatItems: [], flow: null, blackboard: null,
            currentArtifacts: null, currentEvents: null,
            screen: get().screen === "room" ? "sessions" : get().screen,
          });
        } else {
          set({
            currentSession: null, chatItems: [], flow: null, blackboard: null,
            currentArtifacts: null, currentEvents: null,
            screen: get().screen === "chat" ? "sessions" : get().screen,
          });
        }
      };
      for (;;) {
        const seq = roomOpenSeq;
        const room = get().currentRoom;
        const session = get().currentSession;
        subscribeScope(
          "detail",
          room ? { roomId: room.roomId } : session ? { sessionId: session.sessionId } : {},
        );
        try {
          if (room) {
            const latest = rooms.find((r) => r.roomId === room.roomId);
            if (!latest) {
              dropMissingRecoveredScope("room", room.roomId);
              continue;
            }
            const rev = scopeRevisions.get(`room:${room.roomId}`) ?? 0;
            const sync = await client.call(get().deliveryProtocol === 1 ? "room.sync" : "room.flow", { roomId: room.roomId, ifcAuthorized: true }, 30000);
            if (stale()) return;
            if (seq !== roomOpenSeq) continue;
            if (rev === (scopeRevisions.get(`room:${room.roomId}`) ?? 0)) {
              const flow = (sync.flow ?? null) as FlowInfo | null;
              flowCache.set(room.roomId, flow);
              set({
                flow,
                currentRoom: {
                  ...latest,
                  ...(get().deliveryProtocol === 1 ? {
                    subMode: typeof sync.subMode === "string" ? sync.subMode : null,
                    activeSpeaker: typeof sync.activeSpeaker === "string" ? sync.activeSpeaker : null,
                  } : {}),
                },
                ...(Array.isArray(sync.blackboard) ? { blackboard: sync.blackboard as BlackboardInfo[] } : {}),
              });
            }
            await incrementalCatchUp("room", "roomId", room.roomId, client, seq);
          } else if (session) {
            const latest = sessions.find((s) => s.sessionId === session.sessionId);
            if (!latest) {
              dropMissingRecoveredScope("session", session.sessionId);
              continue;
            }
            set({ currentSession: latest });
            await incrementalCatchUp("session", "sessionId", session.sessionId, client, seq);
          }
        } catch (error) {
          if (stale()) return;
          if (seq !== roomOpenSeq) continue;
          throw error;
        }
        if (stale()) return;
        if (seq === roomOpenSeq) break;
      }
      set({ deliveryReady: true, connectError: null, linkDown: false });
      replayOutbox();
      void get().refreshAll().catch(ignoreRpcCancellation);
      }).catch((error) => {
        if ((epoch !== connectionEpoch || get().client !== client || !client.isConnected) &&
            (isRpcCancellation(error) || isRecoveryStale(error))) return;
        throw error;
      });
      historyRecovery = job;
      try {
        await job.promise;
      } finally {
        if (historyRecovery === job) historyRecovery = null;
      }
    },

    refreshAll: async () => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      const epoch = connectionEpoch;
      // 突发合并：同连接已有刷新在途时不叠发整套列表 RPC——排队等它收尾后再跑一轮
      // （保证不吞掉调用前刚完成的变更），并发调用方共享同一个排队 promise
      const inflight = refreshAllInflight;
      if (inflight && inflight.client === client && inflight.epoch === epoch) {
        if (refreshAllQueued && refreshAllQueued.client === client && refreshAllQueued.epoch === epoch) {
          return refreshAllQueued.promise;
        }
        const promise = inflight.promise.catch(() => {}).then(() => {
          if (refreshAllQueued?.promise === promise) refreshAllQueued = null;
          if (refreshAllInflight?.promise === inflight.promise) refreshAllInflight = null;
          if (get().client !== client || connectionEpoch !== epoch || !client.isConnected) return;
          return get().refreshAll();
        });
        refreshAllQueued = { client, epoch, promise };
        return promise;
      }
      const stale = () => get().client !== client || epoch !== connectionEpoch || !client.isConnected;
      const call = async (method: string, params: Record<string, unknown> = {}) => {
        if (stale()) throw new Error("recovery_stale");
        const result = await client.call(method, params, 30000);
        if (stale()) throw new Error("recovery_stale");
        return result;
      };
      // 互不依赖的列表并发拉取：串行 9 波 RTT 收成 2 波（connection.list → skill.list）
      const connectionsTask = (async () => {
        try {
          const cList = await call("connection.list");
          const conns = ((cList.connections as unknown[] | undefined) ?? []).map((it) =>
            parseConnection(it as Record<string, unknown>),
          );
          set({ connections: conns });
        } catch {}
      })();
      const sessionsTask = (async () => {
        try {
          const busyRequest = ++busySeq;
          const sList = await call("session.list");
          const rawSessions = (sList.sessions as unknown[] | undefined) ?? [];
          collectSessionQuotas(rawSessions as Array<Record<string, unknown>>);
          const list = rawSessions.map((it) =>
            parseSession(it as Record<string, unknown>),
          );
          const curS = get().currentSession;
          set({
            sessions: list,
            ...(curS
              ? { currentSession: list.find((s) => s.sessionId === curS.sessionId) ?? curS }
              : {}),
          });
          get().syncBusyIdsFromList(list, busyRequest);
        } catch {}
      })();
      const rolesTask = (async () => {
        try {
          const rList = await call("role.list");
          const list = ((rList.roles as unknown[] | undefined) ?? []).map((it) =>
            parseRole(it as Record<string, unknown>),
          );
          set({ roles: list });
        } catch {}
      })();
      const agentsTask = (async () => {
        try {
          const info = await call("agent.info");
          const reported = ((info.agents as unknown[] | undefined) ?? [])
            .map((a) => String(a))
            .filter(Boolean);
          set({ agentTypes: [...new Set([...KNOWN_AGENT_TYPES, ...reported])] });
        } catch {}
      })();
      const roomsTask = (async () => {
        try {
          const rmList = await call("room.list");
          const list = ((rmList.rooms as unknown[] | undefined) ?? []).map((it) =>
            parseRoom(it as Record<string, unknown>),
          );
          const cur = get().currentRoom;
          set({
            rooms: list,
            ...(cur ? { currentRoom: list.find((r) => r.roomId === cur.roomId) ?? cur } : {}),
          });
        } catch {}
      })();
      const tasksTask = (async () => {
        try {
          const tList = await call("task.list");
          const tasks = ((tList.tasks as unknown[] | undefined) ?? []) as ScheduledTask[];
          set({ scheduledTasks: tasks });
        } catch {}
      })();
      const skillsTask = connectionsTask.then(async () => {
        try {
          const conns = get().connections;
          const connId = conns.length ? conns[0].id : undefined;
          const sList = await call("skill.list", connId ? { connectionId: connId } : {});
          const skills = ((sList.skills as unknown[] | undefined) ?? []).map((it) => {
            const s = it as Record<string, unknown>;
            return {
              name: String(s.name ?? ""),
              description: String(s.description ?? ""),
              location: String(s.location ?? ""),
              scope: (s.scope === "project" ? "project" : "user") as "project" | "user",
            } as SkillInfo;
          });
          set({ skills });
        } catch {}
      });
      const promise = Promise.all([
        connectionsTask, sessionsTask, rolesTask, agentsTask, roomsTask, tasksTask, skillsTask,
        get().refreshMissions(), get().refreshDecisions(),
      ]).then(() => {});
      refreshAllInflight = { client, epoch, promise };
      try {
        await promise;
      } finally {
        if (refreshAllInflight?.promise === promise) refreshAllInflight = null;
      }
    },

    refreshBusy: () => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      get().syncBusyIds().catch(() => {});
    },

    createSession: async (cwd, name, connectionId, roleId) => {
      try {
        const result = await getOrCall<Record<string, unknown>>("session.create", {
          cwd,
          name,
          connectionId,
          ...(roleId ? { roleId } : {}),
        });
        const session: SessionInfo = {
          sessionId: String(result.sessionId ?? ""),
          cwd,
          name: String(result.name ?? name),
          busy: false,
          agent: String(result.agent ?? "devin"),
          address: String(result.address ?? ""),
          connectionId: result.connectionId ? String(result.connectionId) : null,
          offline: false,
          archived: false,
          caps: result.caps && typeof result.caps === "object" ? (result.caps as SessionCaps) : undefined,
        };
        get().noteCwd(cwd);
        set({ sessions: [...get().sessions, session] });
        get().openChat(session);
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    createRole: async (name, persona, cwd, connectionId) => {
      try {
        await getOrCall("role.create", {
          name,
          persona,
          ...(cwd ? { cwd } : {}),
          ...(connectionId ? { connectionId } : {}),
        });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    registerGateway: async (url: string, gatewayToken: string, mode?: GatewayRegisterMode) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        return parseGatewayRegisterResult(
          await client.call("gateway.register", buildGatewayRegisterParams(url, gatewayToken, mode)),
        );
      } catch { return null; }
    },
    createConnection: async (name, agent, address, cwd, token = "", local = false) => {
      try {
        await getOrCall("connection.create", {
          name,
          agent,
          ...(address ? { address } : {}),
          ...(cwd ? { cwd } : {}),
          ...(token ? { token } : {}),
          ...(local ? { local: true } : {}),
        });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    deleteConnection: async (id: string) => {
      try {
        await getOrCall("connection.delete", { id });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    deleteRole: async (id: string) => {
      try {
        await getOrCall("role.delete", { id });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    createRoom: async (name, memberIds, mode, config, memberRoles) => {
      try {
        const params: Record<string, unknown> = { name, sessionIds: memberIds, mode };
        for (const k of [
          "conductorId",
          "parallelSummarizerId",
          "pipelineOrder",
          "debateSides",
          "debateJudge",
          "debateRounds",
          "maxRounds",
          "relevanceFilter",
          "maxConcurrent",
          "maxAgentCalls",
          "maxFlowDurationMs",
        ] as const) {
          if (config && Object.prototype.hasOwnProperty.call(config, k)) params[k] = config[k];
        }
        if (memberRoles !== undefined) params.memberRoles = memberRoles;
        const result = (await getOrCall("room.create", params)) as Record<string, unknown>;
        const room = parseRoom((result.room as Record<string, unknown>) ?? {});
        set({ rooms: [...get().rooms, room] });
        get().openRoom(room);
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    updateRoom: async (room, name, memberIds, mode, config, memberRoles) => {
      try {
        const params: Record<string, unknown> = {
          roomId: room.roomId,
          name,
          sessionIds: memberIds,
          mode,
        };
        for (const k of [
          "conductorId",
          "parallelSummarizerId",
          "pipelineOrder",
          "debateSides",
          "debateJudge",
          "debateRounds",
          "maxRounds",
          "relevanceFilter",
          "maxConcurrent",
          "maxAgentCalls",
          "maxFlowDurationMs",
        ] as const) {
          if (config && Object.prototype.hasOwnProperty.call(config, k)) params[k] = config[k];
        }
        if (memberRoles !== undefined) params.memberRoles = memberRoles;
        const result = await getOrCall<Record<string, unknown>>("room.update", params);
        const updated = parseRoom((result.room as Record<string, unknown>) ?? {});
        if (updated.roomId) {
          set({ rooms: get().rooms.map((r) => (r.roomId === updated.roomId ? updated : r)) });
        }
        await get().refreshAll();
        if (updated.roomId && get().currentRoom?.roomId === updated.roomId) {
          set({ currentRoom: updated });
          void get().refreshRoomMemberModels();
        }
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    openChat: (session: SessionInfo, anchorAt?: number) => {
      roomOpenSeq++;
      set({ missionExecutionTarget: null });
      saveCurrentHistoryCache();
      saveCurrentScopeCounts();
      const cached = getHistoryCache("session", session.sessionId);
      const panels = panelsCache.get(`session:${session.sessionId}`);
      set({
        currentSession: session,
        currentRoom: null,
        currentArtifacts: panels?.artifacts ?? null,
        currentEvents: panels?.events ?? null,
        blackboard: panels?.blackboard ?? null,
        flow: null,
        chatItems: cached ?? [],
        quote: null,
        fileRefToInsert: null,
        newCounts: restoredCounts("session", session.sessionId),
        screen: "chat",
        historyHasMore: false,
        historyLoading: false,
        historySearchContext: anchorAt != null,
      });
      subscribeScope("detail", { sessionId: session.sessionId });
      void Promise.resolve(get().loadHistory("session.history", "sessionId", session.sessionId, anchorAt)).catch((error) => {
        if ((error as { name?: string })?.name !== "HubRpcCancelledError") throw error;
      });
      get().refreshArtifacts({ sessionId: session.sessionId });
      void get().refreshMemberStatus();
      void get().refreshSessionUsage(session.sessionId);
      if (session.caps?.quota ?? ((session.backendType ?? session.agent) === "devin")) void get().refreshBackendQuota();
    },

    openRoom: async (room: RoomInfo, anchorAt?: number, options?: { readOnly?: boolean; missionTarget?: MissionExecutionTarget }) => {
      const seq = ++roomOpenSeq;
      const client = get().client;
      if (!options?.readOnly) set({ missionExecutionTarget: null });
      const stale = () => seq !== roomOpenSeq || get().client !== client;
      const updatedRoom = get().rooms.find((r) => r.roomId === room.roomId) ?? room;

      saveCurrentHistoryCache();
      saveCurrentScopeCounts();
      const cached = getHistoryCache("room", updatedRoom.roomId);
      const panels = panelsCache.get(`room:${updatedRoom.roomId}`);
      set({
        currentRoom: updatedRoom,
        currentSession: null,
        currentArtifacts: panels?.artifacts ?? null,
        currentEvents: panels?.events ?? null,
        blackboard: panels?.blackboard ?? null,
        chatItems: cached ?? [],
        quote: null,
        fileRefToInsert: null,
        newCounts: restoredCounts("room", updatedRoom.roomId),
        screen: "room",
        flow: flowCache.get(updatedRoom.roomId) ?? null,
        historyHasMore: false,
        historyLoading: false,
        historySearchContext: anchorAt != null,
      });
      void Promise.resolve(get().loadHistory("room.history", "roomId", updatedRoom.roomId, anchorAt)).catch((error) => {
        if ((error as { name?: string })?.name !== "HubRpcCancelledError") throw error;
      });
      get().refreshFlow(updatedRoom.roomId);
      subscribeScope("detail", { roomId: updatedRoom.roomId });
      get().refreshArtifacts({ roomId: updatedRoom.roomId });
      void get().refreshMemberStatus();
      void get().refreshRoomSessionUsage();
      void get().refreshRoomMemberModels();
      if (!stale() && options?.missionTarget && options.missionTarget.roomId === updatedRoom.roomId) {
        set({ missionExecutionTarget: options.missionTarget });
      }

      const sameOpen = () => !stale() && get().currentRoom?.roomId === room.roomId;
      void (async () => {
        try {
          await get().refreshAll();
        } catch (e) {
          if (!stale()) set({ connectError: String(e) });
          return;
        }
        if (stale()) return;
        if (!options?.readOnly) {
          const latestRoom = get().rooms.find((r) => r.roomId === room.roomId) ?? updatedRoom;
          const toResume = latestRoom.members
            .map(([sid]) => get().sessions.find((s) => s.sessionId === sid && s.offline))
            .filter((s): s is SessionInfo => s != null);
          if (toResume.length > 0) {
            await Promise.allSettled(toResume.map((s) => get().resumeOne(s)));
            if (stale()) return;
            try { await get().refreshAll(); } catch (e) {
              if (!stale()) set({ connectError: String(e) });
              return;
            }
          }
        }
        if (!sameOpen()) return;
        const latest = get().rooms.find((r) => r.roomId === room.roomId);
        if (latest) set({ currentRoom: latest });
      })();
    },

    openMission: (id: string) => {
      roomOpenSeq++;
      set({ missionExecutionTarget: null });
      const m = get().missions.find((x) => x.id === id);
      const room = m ? get().rooms.find((r) => r.roomId === m.roomId) : undefined;
      if (!m || !room) {
        set({ connectError: stringsFor(get().lang).missionNavUnavailable });
        return;
      }
      // 锚卡是工单唯一时间线表面：打开所属房间，由 ChatScreen 滚动定位到卡
      set({ missionFocusId: id, searchQuery: "" });
      if (get().currentRoom?.roomId !== room.roomId) void get().openRoom(room);
    },

    openMissionClear: () => {
      set({ missionFocusId: null });
    },

    openMissionExecution: async (id: string, context?: { flowId?: string; taskId?: string; dispatchedAt?: number; at?: number }) => {
      const S = stringsFor(get().lang);
      const m = get().missions.find((x) => x.id === id);
      const room = m ? get().rooms.find((r) => r.roomId === m.roomId) : undefined;
      if (!m || !room) {
        set({ connectError: S.missionNavUnavailable });
        return;
      }
      const flowId = context?.flowId ?? m.flowId ?? undefined;
      const oldFlow = context?.flowId != null && context.flowId !== m.flowId;
      const anchor = oldFlow
        ? context?.at
        : (typeof (m.flow as Record<string, unknown> | null)?.startedAt === "number"
            ? (m.flow as Record<string, unknown>).startedAt as number
            : m.startedAt ?? context?.at);
      await get().openRoom(room, anchor ?? undefined, {
        readOnly: true,
        missionTarget: {
          missionId: id,
          roomId: m.roomId,
          ...(flowId ? { flowId } : {}),
          ...(context?.taskId ? { taskId: context.taskId } : {}),
          ...(context?.dispatchedAt != null ? { dispatchedAt: context.dispatchedAt } : {}),
          ...(anchor != null ? { anchorAt: anchor } : {}),
          nonce: Date.now() + Math.random(),
        },
      });
    },

    retryMissionLocation: async () => {
      const t = get().missionExecutionTarget;
      if (!t) return;
      const room = get().rooms.find((r) => r.roomId === t.roomId);
      if (!room) {
        set({ connectError: stringsFor(get().lang).missionNavUnavailable });
        return;
      }
      await get().openRoom(room, t.anchorAt, {
        readOnly: true,
        missionTarget: { ...t, nonce: Date.now() + Math.random() },
      });
    },

    clearJumpToAt: () => {
      set({ jumpToAt: null, jumpQuery: "" });
    },

    resumeSession: async (session: SessionInfo, autoOpen = true) => {
      if (autoOpen) get().openChat(session);
      const isCurrent = () => get().currentSession?.sessionId === session.sessionId;
      try {
        const updated = await get().resumeOne(session);
        if (!updated) {
          set({ connectError: stringsFor(get().lang).resumeFailed });
          return;
        }
        if (!isCurrent()) return;
        if (updated.sessionId !== session.sessionId) {
          get().openChat(updated);
        } else {
          const cur = get().currentSession;
          if (cur) set({ currentSession: { ...cur, offline: false } });
        }
      } catch (e) {
        set({ connectError: stringsFor(get().lang).resumeFailed });
      }
    },

    resumeOne: async (session: SessionInfo): Promise<SessionInfo | null> => {
      const result = (await getOrCall("session.resume", { sessionId: session.sessionId })) as Record<
        string,
        unknown
      >;
      if (result.resumed !== true) return null;
      const newSessionId = result.sessionId ? String(result.sessionId) : null;
      if (newSessionId && newSessionId !== session.sessionId) {
        const newSession: SessionInfo = { ...session, sessionId: newSessionId, offline: false };
        set({
          sessions: [
            newSession,
            ...get().sessions.filter((s) => s.sessionId !== session.sessionId),
          ],
        });
        return newSession;
      }
      set({
        sessions: get().sessions.map((s) =>
          s.sessionId === session.sessionId ? { ...s, offline: false } : s,
        ),
      });
      return { ...session, offline: false };
    },

    archiveSession: async (session, archived) => {
      try {
        await getOrCall("session.archive", { sessionId: session.sessionId, archived });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    archiveRoom: async (room, archived) => {
      try {
        await getOrCall("room.archive", { roomId: room.roomId, archived });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    deleteSession: async (session) => {
      try {
        await getOrCall("session.delete", { sessionId: session.sessionId });
        dropScopeCache("session", session.sessionId);
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    deleteSessions: async (sessionIds) => {
      try {
        await getOrCall("session.deleteBatch", { sessionIds });
        sessionIds.forEach((id) => dropScopeCache("session", id));
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    deleteRooms: async (roomIds) => {
      try {
        await getOrCall("room.deleteBatch", { roomIds });
        roomIds.forEach((id) => dropScopeCache("room", id));
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    renameSession: async (session, name) => {
      try {
        await getOrCall("session.rename", { sessionId: session.sessionId, name: name.replace(/·/g, "-") });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    cloneSession: async (session) => {
      set({ connectError: null });
      try {
        const result = await getOrCall<SessionInfo>("session.clone", { sessionId: session.sessionId });
        await get().refreshAll();
        const cloned = get().sessions.find((s) => s.sessionId === result.sessionId) ?? result;
        get().openChat(cloned);
        return cloned;
      } catch (e) {
        set({ connectError: String(e) });
        return null;
      }
    },

    renameRoom: async (room, name) => {
      try {
        await getOrCall("room.rename", { roomId: room.roomId, name });
        await get().refreshAll();
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    cloneRoom: async (room, newName) => {
      try {
        // hub 返回 { room: {...} }，需解包（此前误标 RoomInfo，调用方未用返回值故无影响）
        const result = await getOrCall<Record<string, unknown>>("room.clone", {
          roomId: room.roomId,
          newName,
        });
        await get().refreshAll();
        return parseRoom((result.room ?? result) as Record<string, unknown>);
      } catch (e) {
        set({ connectError: String(e) });
        return null;
      }
    },

    newChat: () => {
      const S = stringsFor(get().lang);
      const room = get().currentRoom;
      const session = get().currentSession;
      const notice = (kind: "system" | "error", text: string) =>
        set({ chatItems: [...get().chatItems, { kind, text, author: "" }] });
      void (async () => {
        try {
          if (room) {
            // 先停在途回合：flow.cancel 收敛编排并取消忙成员，再补刀非编排的忙成员
            const busyMembers = room.members
              .map((m) => m[0])
              .filter((id) => get().busyIds.includes(id));
            if (busyMembers.length > 0 || get().flow) {
              await getOrCall("room.flow.cancel", { roomId: room.roomId }).catch(() => {});
              for (const sid of busyMembers) {
                await getOrCall("session.cancel", { sessionId: sid }).catch(() => {});
              }
            }
            const stem = room.name.replace(/\s*\(\d+\)\s*$/, "");
            const taken = new Set(get().rooms.map((r) => r.name));
            let n = 2;
            let newName = `${stem} (${n})`;
            while (taken.has(newName)) newName = `${stem} (${++n})`;
            const res = await getOrCall<Record<string, unknown>>("room.clone", {
              roomId: room.roomId,
              newName,
              fresh: true,
            });
            const newRoom = parseRoom((res.room ?? res) as Record<string, unknown>);
            await get().openRoom(newRoom);
            try {
              await getOrCall("room.archive", { roomId: room.roomId, archived: true });
            } catch {}
            await get().refreshAll();
            notice("system", S.newChatDoneFmt.replace("%s", newRoom.name));
          } else if (session) {
            if (get().busyIds.includes(session.sessionId)) {
              await getOrCall("session.cancel", { sessionId: session.sessionId }).catch(() => {});
            }
            const res = await getOrCall<Record<string, unknown>>("session.clone", {
              sessionId: session.sessionId,
              fresh: true,
            });
            const newSession: SessionInfo = {
              sessionId: String(res.sessionId ?? ""),
              cwd: session.cwd,
              name: String(res.name ?? session.name),
              busy: false,
              agent: String(res.agent ?? session.agent),
              address: String(res.address ?? session.address),
              connectionId: res.connectionId ? String(res.connectionId) : session.connectionId,
              offline: false,
              archived: false,
              caps: res.caps && typeof res.caps === "object" ? (res.caps as SessionCaps) : undefined,
            };
            get().openChat(newSession);
            try {
              await getOrCall("session.archive", { sessionId: session.sessionId, archived: true });
            } catch {}
            await get().refreshAll();
            notice("system", S.newChatDoneFmt.replace("%s", newSession.name));
          }
        } catch (e) {
          notice("error", String((e as Error).message ?? e));
        }
      })();
    },

    batchDelete: async (sessionIds, roomIds) => {
      try {
        if (sessionIds.length) await getOrCall("session.deleteBatch", { sessionIds });
        if (roomIds.length) await getOrCall("room.deleteBatch", { roomIds });
        sessionIds.forEach((id) => dropScopeCache("session", id));
        roomIds.forEach((id) => dropScopeCache("room", id));
        await get().refreshAll();
        set({ selectedIds: { sessions: [], rooms: [] } });
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    followUps: [],
    checkOutgoing: (cmId: string) => {
      const item = outbox.find((i) => i.clientMessageId === cmId && i.origin === get().deliveryOrigin && i.hubId === get().deliveryHubId);
      if (item?.upload && item.sendError === "upload" && !item.attempted) {
        item.status = "pending";
        item.sendError = undefined;
        markUserSendStatus(cmId, "pending");
      }
      if (item) void drainScope(item.scopeKey).catch(() => {});
    },

    dismissOutgoing: (cmId: string, includeParked = false) => {
      const idx = outbox.findIndex((i) => i.clientMessageId === cmId &&
        (includeParked || (i.origin === get().deliveryOrigin && i.hubId === get().deliveryHubId)));
      if (idx >= 0) {
        const item = outbox[idx];
        if (item.status === "sending") return;
        outbox.splice(idx, 1);
        if (!saveOutbox()) {
          outbox.splice(idx, 0, item);
          syncOutboxPending();
          return;
        }
        markUserSendStatus(cmId, "dismissed");
        syncOutboxPending();
        if (item.origin === get().deliveryOrigin && item.hubId === get().deliveryHubId) {
          void drainScope(item.scopeKey).catch(() => {});
        }
        return;
      }
      const items = [...get().chatItems];
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.kind === "user" && it.clientMessageId === cmId && it.deliveryTracked === false &&
            (it.sendStatus === "failed" || it.sendStatus === "uncertain")) {
          items[i] = { ...it, sendStatus: "dismissed" };
          set({ chatItems: items });
          return;
        }
      }
    },

    queueFollowUp: (text: string, replyTo?: string) => {
      const key = get().currentRoom
        ? `room:${get().currentRoom!.roomId}`
        : `session:${get().currentSession?.sessionId ?? ""}`;
      if (key.endsWith(":")) return;
      // slash 命令立即执行，不排队
      if (get().handleSlashCommand(text)) return;
      const q = get().quote;
      const atts = get().pendingAttachments;
      set({
        followUps: [
          ...get().followUps,
          {
            key,
            text,
            at: Date.now(),
            replyTo,
            quote: q ?? undefined,
            atts: atts.length ? [...atts] : undefined,
          },
        ],
        quote: null,
        pendingAttachments: [],
      });
    },
    removeFollowUp: (index: number) => {
      const list = get().followUps;
      set({ followUps: list.filter((_, i) => i !== index) });
    },
    flushFollowUp: () => {
      const key = get().currentRoom
        ? `room:${get().currentRoom!.roomId}`
        : `session:${get().currentSession?.sessionId ?? ""}`;
      // 会话发送同步置忙→每回合冲刷一条；群聊广播不置忙→空闲时按序清空本 scope 队列
      while (!get().isGenerating()) {
        const idx = get().followUps.findIndex((f) => f.key === key);
        if (idx < 0) return;
        const item = get().followUps[idx];
        const ok = get().currentRoom
          ? get().sendRoomMessage(item.text, { replyTo: item.replyTo, quote: item.quote ?? null, atts: item.atts ?? null })
          : get().sendPrompt(item.text, item.quote ?? null, item.atts ?? null);
        if (!ok) return;
        get().removeFollowUp(idx);
      }
    },

    refreshMemberStatus: async () => {
      try {
        const room = get().currentRoom;
        const params: Record<string, unknown> = room
          ? { roomId: room.roomId }
          : { sessionId: get().currentSession?.sessionId };
        if (!params.roomId && !params.sessionId) return;
        const result = (await getOrCall("member.status", params)) as Record<string, unknown>;
        const next: Record<string, string> = {};
        ((result.members as Record<string, unknown>[] | undefined) ?? []).forEach((m) => {
          const sid = String(m.sessionId ?? "");
          const st = String(m.status ?? "");
          if (sid && st) next[sid] = st;
        });
        const sid = String(result.sessionId ?? "");
        const st = String(result.status ?? "");
        if (sid && st) next[sid] = st;
        if (Object.keys(next).length) set({ memberStatus: { ...get().memberStatus, ...next } });
      } catch { /* member.status 可选能力，失败静默 */ }
    },

    sendPrompt: (text: string, qOverride?: [string, string] | null, attsOverride?: Attachment[] | null): boolean => {
      const session = get().currentSession;
      if (!session) return false;
      if (text.startsWith("/") && !/^\/help(?:\s|$)/i.test(text) && !get().deliveryReady) {
        set({ outboxError: "unsupported" });
        return false;
      }
      if (get().handleSlashCommand(text)) return true;
      // undefined=用当前草稿，null=显式无（队列冲刷不得偷挂/清空草稿）
      const q = qOverride === undefined ? get().quote : (qOverride ?? undefined);
      const atts = attsOverride === undefined ? get().pendingAttachments : (attsOverride ?? []);
      const content: Record<string, unknown>[] = [];
      if (text) content.push({ type: "text", text: q ? `${stringsFor(get().lang).quoteHeaderFmt.replace("%s", q[0]).replace("%s", q[1].slice(0, 300))}\n${text}` : text });
      content.push(...attachmentBlocks(atts));
      if (!content.length && !atts.length) return false;
      const hasAt = atts.length > 0;
      const cmId = newClientMessageId();
      const cm = enqueueOutbox("prompt.send", `session:${session.sessionId}`, { sessionId: session.sessionId, content }, {
        replayable: !hasAt,
        bubble: { kind: "user", at: Date.now(), text, author: "我", clientMessageId: cmId,
          attachments: atts.length ? atts : undefined, quoteAuthor: q?.[0], quoteText: q?.[1],
          sendStatus: "pending", deliveryTracked: true },
      });
      if (!cm) return false;
      lastSentPromptCmId = cm;
      busyRevision.set(session.sessionId, ++busySeq);
      if (!get().busyIds.includes(session.sessionId)) set({ busyIds: [...get().busyIds, session.sessionId] });
      const userItem: ChatItem = {
        kind: "user", at: Date.now(), text, author: "我",
        attachments: atts.length ? atts : undefined,
        quoteAuthor: q?.[0], quoteText: q?.[1],
        clientMessageId: cmId, sendStatus: "pending", deliveryTracked: true,
      };
      set({
        chatItems: [...get().chatItems, userItem],
        ...(qOverride === undefined ? { quote: null } : {}),
        ...(attsOverride === undefined ? { pendingAttachments: [] } : {}),
      });
      return true;
    },

    sendLiveControl: (scopeKey: string, params: Record<string, unknown>, userItem: Extract<ChatItem, { kind: "user" }>): boolean => {
      const client = get().client;
      if (scopeKey !== `room:${get().currentRoom?.roomId}`) return false;
      if (!client?.isConnected || !get().deliveryReady) {
        set({ connectError: stringsFor(get().lang).offlineUnsupported });
        return false;
      }
      const epoch = connectionEpoch;
      const origin = get().deliveryOrigin;
      const hubId = get().deliveryHubId;
      const snapshot = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
      const item: Extract<ChatItem, { kind: "user" }> = { ...userItem, sendStatus: "sending", deliveryTracked: false };
      set({ chatItems: [...get().chatItems, item] });
      client.call("room.message", snapshot, 30000)
        .then(() => {
          if (get().client !== client || connectionEpoch !== epoch || get().deliveryOrigin !== origin || get().deliveryHubId !== hubId) return;
          markUserSendStatus(item.clientMessageId!, "sent");
        })
        .catch((e) => {
          if (get().client !== client || connectionEpoch !== epoch || get().deliveryOrigin !== origin || get().deliveryHubId !== hubId) return;
          markUserSendStatus(item.clientMessageId!, e instanceof HubRpcError ? "failed" : "uncertain");
        });
      return true;
    },

    sendRoomMessage: (text: string, opts?: { replyTo?: string; quote?: [string, string] | null; atts?: Attachment[] | null }): boolean => {
      const room = get().currentRoom;
      if (!room) return false;
      if (text.startsWith("/") && !/^\/help(?:\s|$)/i.test(text) && !get().deliveryReady) {
        set({ outboxError: "unsupported" });
        return false;
      }
      if (get().handleSlashCommand(text)) return true;
      const q = opts === undefined || opts.quote === undefined ? get().quote : (opts.quote ?? undefined);
      const atts = opts === undefined || opts.atts === undefined ? get().pendingAttachments : (opts.atts ?? []);
      const content: Record<string, unknown>[] = [];
      if (text) content.push({ type: "text", text });
      content.push(...attachmentBlocks(atts));

      const fileNames = atts.filter((a) => !a.mimeType.startsWith("image/")).map((a) => a.name).join(", ");
      const params: Record<string, unknown> = { roomId: room.roomId, text: text || (fileNames ? `[${fileNames}]` : stringsFor(get().lang).imageMessage), content };
      if (q) {
        params.quote = { author: q[0], text: q[1] };
      }
      if (opts?.replyTo) {
        params.replyTo = opts.replyTo;
      }

      if (!content.length && !atts.length) return false;
      const historyText = content.map((block) => block.type === "text" ? String(block.text ?? "") : "[图片]").join("");
      if (!atts.length && isLiveRoomControl(historyText, opts?.replyTo)) {
        const ok = get().sendLiveControl(`room:${room.roomId}`, params, {
          kind: "user", at: Date.now(), text, author: "我",
          attachments: atts.length ? atts : undefined,
          quoteAuthor: q?.[0], quoteText: q?.[1],
          clientMessageId: newClientMessageId(),
        });
        if (!ok) return false;
        set({
          ...(opts?.quote === undefined ? { quote: null } : {}),
          ...(opts?.atts === undefined ? { pendingAttachments: [] } : {}),
        });
        return true;
      }
      const hasAt = atts.length > 0;
      const cmId = newClientMessageId();
      const cm = enqueueOutbox("room.message", `room:${room.roomId}`, params, {
        flowId: get().flow?.flowId,
        replayable: !hasAt,
        bubble: { kind: "user", at: Date.now(), text, author: "我", clientMessageId: cmId,
          attachments: atts.length ? atts : undefined, quoteAuthor: q?.[0], quoteText: q?.[1],
          sendStatus: "pending", deliveryTracked: true },
      });
      if (!cm) return false;
      const userItem: ChatItem = {
        kind: "user", at: Date.now(), text, author: "我",
        attachments: atts.length ? atts : undefined,
        quoteAuthor: q?.[0], quoteText: q?.[1],
        clientMessageId: cmId, sendStatus: "pending", deliveryTracked: true,
      };
      set({
        chatItems: [...get().chatItems, userItem],
        ...(opts?.quote === undefined ? { quote: null } : {}),
        ...(opts?.atts === undefined ? { pendingAttachments: [] } : {}),
      });
      return true;
    },

    stopCurrent: () => {
      const room = get().currentRoom;
      const session = get().currentSession;
      const targets =
        room?.members
          .map((m) => m[0])
          .filter((id) => get().busyIds.includes(id)) ??
        (session && get().busyIds.includes(session.sessionId) ? [session.sessionId] : []);
      targets.forEach((sid) => {
        getOrCall("session.cancel", { sessionId: sid }).catch(() => {});
      });
    },

    cancelFlow: async () => {
      const roomId = get().currentRoom?.roomId;
      if (!roomId) return;
      try {
        await getOrCall("room.flow.cancel", { roomId });
        set({ flow: null });
      } catch {}
    },

    answerPermission: (requestId, optionId, optionName) => {
      getOrCall("permission.respond", { requestId, optionId })
        .then(() => {
          const idx = findLastIndex(
            get().chatItems,
            (it) => it.kind === "permission" && it.requestId === requestId,
          );
          if (idx >= 0) {
            const items = [...get().chatItems];
            const p = items[idx];
            if (p.kind === "permission") {
              items[idx] = { ...p, answered: optionName };
              set({ chatItems: items });
            }
          }
        })
        .catch((e) => {
          set({
            chatItems: [
              ...get().chatItems,
              { kind: "error", at: Date.now(), text: String(e), author: "" },
            ],
          });
        });
    },

    answerElicitation: (requestId, action, content) => {
      const idx = findLastIndex(
        get().chatItems,
        (it) => it.kind === "elicitation" && it.requestId === requestId,
      );
      if (idx >= 0) {
        const items = [...get().chatItems];
        const p = items[idx];
        if (p.kind === "elicitation") {
          const answered =
            action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
          items[idx] = { ...p, answered };
          set({ chatItems: items });
        }
      }
      getOrCall("elicitation.respond", {
        requestId,
        action,
        ...(content !== undefined ? { content } : {}),
      }).catch(() => {});
    },

    search: async (query) => {
      try {
        const result = (await getOrCall("history.searchGroups", { query, limit: 20, previewLimit: 3 })) as Record<
          string,
          unknown
        >;
        const list = ((result.groups as unknown[] | undefined) ?? []).map((it) => {
          const o = it as Record<string, unknown>;
          const previews = ((o.previews as unknown[] | undefined) ?? []).map((p) => {
            const po = p as Record<string, unknown>;
            return {
              scope: String(po.scope ?? ""),
              scopeId: String(po.scopeId ?? ""),
              author: String(po.author ?? ""),
              text: String(po.text ?? ""),
              at: typeof po.at === "number" ? po.at : undefined,
              id: typeof po.id === "number" ? po.id : undefined,
            } as SearchHit;
          });
          return {
            scope: String(o.scope ?? ""),
            scopeId: String(o.scopeId ?? ""),
            count: typeof o.count === "number" ? o.count : 0,
            previews,
          } as SearchGroup;
        });
        set({ searchQuery: query, searchGroups: list });
      } catch {}
    },

    openSearchHit: (hit) => {
      const anchorAt = hit.at != null && Number.isFinite(hit.at) ? hit.at : undefined;
      const q = anchorAt != null ? get().searchQuery : "";
      if (anchorAt != null) {
        set({ jumpToAt: anchorAt, jumpQuery: q });
      }
      if (hit.scope === "session") {
        const s = get().sessions.find((it) => it.sessionId === hit.scopeId);
        if (s) get().openChat(s, anchorAt);
      } else {
        const r = get().rooms.find((it) => it.roomId === hit.scopeId);
        if (r) get().openRoom(r, anchorAt);
      }
    },

    backToList: () => {
      saveCurrentHistoryCache();
      saveCurrentScopeCounts();
      set({
        currentSession: null,
        currentRoom: null,
        currentArtifacts: null,
        currentEvents: null,
        blackboard: null,
        jumpToAt: null,
        jumpQuery: "",
        historySearchContext: false,
        screen: "sessions",
      });
      subscribeScope("global");
      get().refreshAll();
    },

    bypassState: null,

    refreshBypass: () => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      client
        .call("permission.bypass.get", {})
        .then((result) => {
          if (get().client === client) set({ bypassState: result.bypass === true });
        })
        .catch(() => {
          // 旧版 hub 无此方法时保持 null，开关退化为无状态按钮
        });
    },

    toggleBypass: (arg) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      const enabled =
        arg === undefined
          ? undefined
          : ["on", "true", "1"].includes(arg.toLowerCase())
            ? true
            : ["off", "false", "0"].includes(arg.toLowerCase())
              ? false
              : undefined;
      client
        .call("permission.bypass", enabled === undefined ? {} : { enabled })
        .then((result) => {
          const bypass = result.bypass === true;
          const S = stringsFor(get().lang);
          set({
            bypassState: bypass,
            chatItems: [...get().chatItems, { kind: "system", text: bypass ? S.bypassEnabled : S.bypassDisabled, author: "" }],
          });
        })
        .catch((e) => {
          set({
            chatItems: [...get().chatItems, { kind: "error", text: String(e), author: "" }],
          });
        });
    },

    setQuote: (quote: [string, string] | null) => set({ quote }),

    selectSession: (id: string) => {
      const { selectedIds } = get();
      const sessions = selectedIds.sessions.includes(id)
        ? selectedIds.sessions.filter((it) => it !== id)
        : [...selectedIds.sessions, id];
      set({ selectedIds: { ...selectedIds, sessions } });
    },

    selectRoom: (id: string) => {
      const { selectedIds } = get();
      const rooms = selectedIds.rooms.includes(id)
        ? selectedIds.rooms.filter((it) => it !== id)
        : [...selectedIds.rooms, id];
      set({ selectedIds: { ...selectedIds, rooms } });
    },

    clearSelection: () => set({ selectedIds: { sessions: [], rooms: [] } }),

    sessionName: (sessionId: string) => {
      const r = get().currentRoom;
      if (r) {
        const display = r.memberDisplay?.[sessionId];
        if (display) return display;
        const m = r.members.find((it) => it[0] === sessionId);
        if (m) return m[1];
      }
      const s = get().sessions.find((it) => it.sessionId === sessionId);
      if (s) return get().displayName(s);
      return sessionId;
    },

    sessionOrigin: (s) => {
      if (s.connectionId) {
        const c = get().connections.find((it) => it.id === s.connectionId);
        if (c) return c.name;
      }
      return s.address;
    },

    displayName: (s) => {
      const origin = get().sessionOrigin(s);
      return origin ? `${s.name} (${origin})` : s.name;
    },

    connTag: () => {
      const { profiles, currentProfile } = get();
      if (profiles.length <= 1 || !currentProfile) return null;
      const label = currentProfile.name ||
        currentProfile.address.replace(/^wss?:\/\//, "").replace(/^https?:\/\//, "")
          .split("/")[0].split(":")[0];
      return label.length <= 20 ? label : label.slice(0, 19) + "…";
    },

    slashCommands: [],

    isGenerating: () => {
      const room = get().currentRoom;
      if (room) {
        if (room.members.some((m) => get().busyIds.includes(m[0]))) return true;
        const flow = get().flow;
        if (flow && flow.phase !== "done" && flow.phase !== "cancelled") return true;
        return false;
      }
      const s = get().currentSession;
      return s ? get().busyIds.includes(s.sessionId) : false;
    },

    // internal helpers exposed for event handling
    inScope: (sessionId: string) => {
      const room = get().currentRoom;
      if (room) return room.members.some((m) => m[0] === sessionId);
      return get().currentSession?.sessionId === sessionId;
    },

    shouldShowInRoom: (sessionId: string) => {
      const room = get().currentRoom;
      if (!room) return true;
      return room.members.some((m) => m[0] === sessionId);
    },

    applyUpdate: (sessionId: string, u: Record<string, unknown>) => {
      const author = get().sessionName(sessionId);
      const updateType = String(u.sessionUpdate ?? "");
      // 流式 chunk 进合帧队列；非流式条目必须落在已缓冲文本之后，先冲刷保持时间序
      if (updateType === "agent_message_chunk" || updateType === "agent_thought_chunk") {
        const text = String((u.content as Record<string, unknown> | undefined)?.text ?? "");
        if (!text) return;
        for (const sid of streamQueue.keys()) if (sid !== sessionId) applyStreamBatch(sid);
        const q = streamQueue.get(sessionId) ?? [];
        if (q.length === 0) streamQueue.set(sessionId, q);
        q.push(u);
        scheduleStreamFlush();
        return;
      }
      flushAllStreams();
      const items = [...get().chatItems];

      switch (updateType) {
        case "tool_call": {
          set({
            chatItems: [
              ...items,
              {
                kind: "tool",
                liveSessionId: sessionId,
                birthHistoryId: maxHistIdSeen,
                at: Date.now(),
                toolCallId: String(u.toolCallId ?? ""),
                title: String(u.title ?? "tool"),
                status: String(u.status ?? "pending"),
                author,
              },
            ],
          });
          break;
        }
        case "tool_call_update": {
          const id = String(u.toolCallId ?? "");
          const idx = findLastIndex(items, (it) => it.kind === "tool" && it.toolCallId === id && it.liveSessionId === sessionId);
          if (idx >= 0) {
            const t = items[idx];
            if (t.kind === "tool") {
              items[idx] = {
                ...t,
                title: String(u.title ?? t.title),
                status: String(u.status ?? t.status),
              };
              set({ chatItems: items });
            }
          }
          break;
        }
        case "plan": {
          const entries = ((u.entries as unknown[] | undefined) ?? []).map((it) => {
            const e = it as Record<string, unknown>;
            const status = String(e.status ?? "");
            const content = String(e.content ?? "");
            return `[${status}] ${content}`;
          });
          set({
            chatItems: [...items, { kind: "plan", at: Date.now(), entries, author, liveSessionId: sessionId, birthHistoryId: maxHistIdSeen }],
          });
          break;
        }
      }
    },

    loadHistory: async (method, idKey, id, anchorAt) => {
      const client = get().client;
      if (!client) return;
      const epoch = connectionEpoch;
      const seq = roomOpenSeq;
      const scope = method.startsWith("session") ? "session" : "room";
      const revKey = `${scope}:${id}`;
      if (historyRecovery?.client === client && historyRecovery.epoch === epoch) {
        await historyRecovery.promise.catch(() => {});
        if (get().client !== client || epoch !== connectionEpoch || seq !== roomOpenSeq) return;
      }
      const anchor = anchorAt != null;
      if (!anchor && scopeCatchUpNeeded.has(revKey) && (scopeWatermarks.get(revKey) ?? 0) > 0 && (getHistoryCache(scope, id)?.length ?? 0) > 0) {
        await incrementalCatchUp(scope, idKey as "roomId" | "sessionId", id, client, seq);
        return;
      }
      const loadSeq = anchor ? ++anchorHistoryLoadSeq : ++historyLoadSeq;
      const stale = () => get().client !== client || epoch !== connectionEpoch || seq !== roomOpenSeq ||
        loadSeq !== (anchor ? anchorHistoryLoadSeq : historyLoadSeq) ||
        (scopeKeyNow() === revKey && anchor !== get().historySearchContext);
      if (!anchor && get().historySearchContext && scopeKeyNow() === revKey) {
        set({ chatItems: getHistoryCache(scope, id) ?? [], historySearchContext: false, historyHasMore: scopeHistoryHasMore.get(revKey) ?? false });
      }
      const beforeItems = anchorAt == null ? new Set(scopeItems(scope, id)) : null;
      if (scopeKeyNow() === revKey) set({ historyLoading: true, historySearchContext: anchor });
      try {
        const params: Record<string, unknown> = { [idKey]: id, limit: anchorAt != null ? 25 : 50 };
        if (anchorAt != null && Number.isFinite(anchorAt)) params.anchorAt = anchorAt;
        const requestItems = new Set([...scopeItems(scope, id), ...(scopeKeyNow() === revKey ? get().chatItems : [])]);
        const result = await client.call(method, params, 30000);
        if (stale()) return;
        const entries = historyRows(result);
        if (!anchor) scopeHistoryHasMore.set(revKey, result.hasMore === true);
        const currentId =
          scope === "session" ? get().currentSession?.sessionId : get().currentRoom?.roomId;
        if (!anchor) scopeWatermarks.set(revKey, 0);
        rememberHistoryRows(scope, id, entries, !anchor);
        const merged = !anchor
          ? applyHistoryRows(scope, id, entries, {
              existing: (beforeItems ? scopeItems(scope, id).filter((it) =>
                !beforeItems.has(it) || isActiveTimelineItem(revKey, it)) : []),
              liveFirst: false,
              replace: true,
              cache: true,
              requestItems,
            })
          : applyHistoryRows(scope, id, entries, {
              existing: [],
              cache: false,
              requestItems,
            });
        const maxLiveId = merged.reduce(
          (m, it) => ("id" in it && typeof it.id === "number" ? Math.max(m, it.id) : m),
          0,
        );
        if (currentId === id) {
          set({
            chatItems: merged,
            itemSeq: Math.max(get().itemSeq, merged.length, maxLiveId),
            historyHasMore: result.hasMore === true,
            historySearchContext: anchorAt != null,
          });
          if (!anchor) scopeCatchUpNeeded.delete(revKey);
        }
        const cursorKey = anchorAt == null ? revKey : `anchor:${revKey}`;
        const cursor = pageCursorOf(entries);
        if (cursor) scopePageCursors.set(cursorKey, cursor);
        else scopePageCursors.delete(cursorKey);
        await refreshKnownHistory(scope, id, client,
          stale,
          { cache: anchorAt == null, cardIds: cardIdsOf(entries) });
        get().syncBusyIds().catch(() => {});
      } catch {
      } finally {
        if (!stale() && scopeKeyNow() === revKey) set({ historyLoading: false });
      }
    },

    // 过程区条目白名单：与 android fetchProcessItems 对齐，滤掉 assistant/error/process 卡等无关 kind
    fetchProcessItems: async (sessionId, opts) => {
      try {
        if (opts?.running) {
          const res = (await getOrCall("session.process", { sessionId })) as Record<string, unknown>;
          const list =
            ((res.entries ?? res.items ?? res.steps) as unknown[] | undefined) ?? [];
          return list
            .map((it) => entryToChatItem(it as Record<string, unknown>))
            .filter(
              (it): it is ChatItem =>
                it !== null && PROCESS_ITEM_KINDS.has(it.kind),
            );
        }
        const params: Record<string, unknown> = { sessionId, limit: 200 };
        if (opts?.from != null) params.after = opts.from;
        if (opts?.to != null) params.before = opts.to + 1;
        const res = (await getOrCall("session.history", params)) as Record<string, unknown>;
        const list = ((res.entries ?? res.items) as unknown[] | undefined) ?? [];
        return list
          .map((it) => entryToChatItem(it as Record<string, unknown>))
          .filter(
            (it): it is ChatItem =>
              it !== null && PROCESS_ITEM_KINDS.has(it.kind),
          )
          .filter(
            (it) =>
              (opts?.from == null || it.at == null || it.at >= opts.from) &&
              (opts?.to == null || it.at == null || it.at <= opts.to),
          );
      } catch {
        return null;
      }
    },

    loadMoreHistory: async (method, idKey, id) => {
      if (get().historyLoading || !get().historyHasMore) return;
      const client = get().client;
      if (!client?.isConnected) return;
      const epoch = connectionEpoch;
      const seq = roomOpenSeq;
      const anchor = get().historySearchContext;
      const loadSeq = anchor ? anchorHistoryLoadSeq : historyLoadSeq;
      const stale = () => get().client !== client || epoch !== connectionEpoch || seq !== roomOpenSeq ||
        anchor !== get().historySearchContext || loadSeq !== (anchor ? anchorHistoryLoadSeq : historyLoadSeq);
      const revKey = `${method.startsWith("session") ? "session" : "room"}:${id}`;
      const cursorKey = get().historySearchContext ? `anchor:${revKey}` : revKey;
      const before = scopePageCursors.get(cursorKey);
      if (before == null) return;
      set({ historyLoading: true });
      try {
        const scopeEarly = method.startsWith("session") ? "session" : "room";
        const requestItems = new Set([...scopeItems(scopeEarly, id), ...(scopeKeyNow() === revKey ? get().chatItems : [])]);
        const result = await client.call(method, { [idKey]: id, before: before.at, beforeId: before.id, limit: 50 }, 30000);
        if (stale()) return;
        const entries = historyRows(result);
        const scope = scopeEarly;
        const currentId =
          scope === "session" ? get().currentSession?.sessionId : get().currentRoom?.roomId;
        applyHistoryRows(scope, id, entries, {
          requestItems,
          cache: !get().historySearchContext,
        });
        if (!anchor) scopeHistoryHasMore.set(revKey, result.hasMore === true);
        if (currentId === id) {
          set({ historyHasMore: result.hasMore === true });
        }
        rememberHistoryRows(scope, id, entries, false);
        const nextCursor = pageCursorOf(entries);
        if (nextCursor) scopePageCursors.set(cursorKey, nextCursor);
        else scopePageCursors.delete(cursorKey);
        await refreshKnownHistory(scope, id, client, stale,
          { cache: !get().historySearchContext, cardIds: cardIdsOf(entries) });
      } catch {
      } finally {
        if (!stale()) set({ historyLoading: false });
      }
    },

    syncBusyIdsFromList: (list: SessionInfo[], request: number) => {
      const room = get().currentRoom;
      const currentIds = (
        room?.members.map((m) => m[0]) ??
        (get().currentSession ? [get().currentSession!.sessionId] : [])
      ).filter((id) => (busyRevision.get(id) ?? 0) <= request);
      if (!currentIds.length) return;
      const busy = new Set(get().busyIds);
      for (const id of currentIds) {
        busyRevision.set(id, request);
        if (list.some((s) => s.sessionId === id && s.busy)) busy.add(id);
        else busy.delete(id);
      }
      set({ busyIds: [...busy] });
    },

    syncBusyIds: async () => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      const epoch = connectionEpoch;
      const seq = roomOpenSeq;
      try {
        const busyRequest = ++busySeq;
        const result = await client.call("session.list", {}, 30000);
        if (get().client !== client || epoch !== connectionEpoch || seq !== roomOpenSeq) return;
        const list = ((result.sessions as unknown[] | undefined) ?? []).map((it) =>
          parseSession(it as Record<string, unknown>),
        );
        get().syncBusyIdsFromList(list, busyRequest);
      } catch {}
    },

    handleSlashCommand: (text: string) => {
      if (!text.startsWith("/")) return false;
      const parts = text
        .slice(1)
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const command = parts[0];
      const arg = parts.slice(1).join(" ") || undefined;
      const S = stringsFor(get().lang);
      switch (command) {
        case "help": {
          const msg = `${S.slashHelpTitle}\n${S.slashHelpHelp}\n${S.slashHelpStop}\n${S.slashHelpBypass}\n${S.slashHelpMode}\n${S.slashHelpModel}\n${S.slashHelpNew}`;
          set({ chatItems: [...get().chatItems, { kind: "system", text: msg, author: "" }] });
          return true;
        }
        case "bypass":
          get().toggleBypass(arg);
          return true;
        case "stop":
          get().stopCurrent();
          return true;
        case "new":
          get().newChat();
          return true;
        case "fusion":
          void get().showModelPickerDialog().then(() => set({ modelFilter: "fusion" }));
          return true;
        case "model":
        case "models": {
          if (arg) forwardModelSlash(text);
          else void get().showModelPickerDialog();
          return true;
        }
        default: {
          // 不匹配本地命令，透传给 agent（可能是 agent skill 如 /snap2md）
          return false;
        }
      }
    },

    refreshFlow: async (roomId: string) => {
      const client = get().client;
      if (!client) return;
      try {
        const result = (await client.call("room.flow", { roomId })) as Record<string, unknown>;
        const flow = (result.flow as FlowInfo | undefined) ?? null;
        flowCache.set(roomId, flow);
        if (get().currentRoom?.roomId === roomId) {
          set({ flow });
          ensureFlowCard(flow);
        }
      } catch {
        /* ignore */
      }
    },

    setFlow: (flow: FlowInfo | null) => {
      set({ flow });
    },

    refreshArtifacts: async (scope: { roomId: string } | { sessionId: string }) => {
      const client = get().client;
      if (!client) return;
      const generation = ++artifactRefreshGeneration;
      const isRoom = "roomId" in scope;
      if (isRoom && get().currentRoom?.roomId !== scope.roomId) return;
      if (!isRoom && get().currentSession?.sessionId !== scope.sessionId) return;
      try {
        const result = (await client.call(
          isRoom ? "room.artifacts" : "session.artifacts",
          isRoom ? { roomId: scope.roomId, ifcAuthorized: true } : { sessionId: scope.sessionId },
        )) as Record<string, unknown>;
        const artifacts = ((result.artifacts as unknown[]) ?? []).map((it) => {
          const a = it as Record<string, unknown>;
          return {
            id: String(a.id ?? ""),
            alias: typeof a.alias === "string" ? a.alias : undefined,
            author: String(a.author ?? ""),
            at: typeof a.at === "number" ? a.at : 0,
            summary: String(a.summary ?? ""),
            path: typeof a.path === "string" ? a.path : undefined,
            taskId: typeof a.taskId === "string" ? a.taskId : undefined,
          } as ArtifactInfo;
        });
        const events = ((result.events as unknown[]) ?? []).map((it) => {
          const e = it as Record<string, unknown>;
          const action = String(e.action ?? "");
          return {
            id: String(e.id ?? ""),
            author: String(e.author ?? ""),
            at: typeof e.at === "number" ? e.at : 0,
            action: ["add", "modify", "delete", "rename", "command", "test"].includes(action)
              ? (action as EventInfo["action"])
              : "command",
            summary: String(e.summary ?? ""),
            path: typeof e.path === "string" ? e.path : undefined,
            oldPath: typeof e.oldPath === "string" ? e.oldPath : undefined,
            taskId: typeof e.taskId === "string" ? e.taskId : undefined,
          } as EventInfo;
        });
        if (generation !== artifactRefreshGeneration) return;
        if (isRoom && get().currentRoom?.roomId !== scope.roomId) return;
        if (!isRoom && get().currentSession?.sessionId !== scope.sessionId) return;
        const blackboard = isRoom
          ? ((result.blackboard as unknown[]) ?? []).map((it) => {
              const e = it as Record<string, unknown>;
              return {
                id: String(e.id ?? ""),
                from: String(e.from ?? ""),
                text: String(e.text ?? ""),
                detail: String(e.detail ?? ""),
                at: typeof e.at === "number" ? e.at : 0,
                type: typeof e.type === "string" ? e.type : undefined,
                owner: typeof e.owner === "string" ? e.owner : undefined,
                status: typeof e.status === "string" ? e.status : undefined,
              } as BlackboardInfo;
            })
          : get().blackboard;
        const board = isRoom ? (blackboard ?? []) : [];
        const key = isRoom ? `room:${scope.roomId}` : `session:${scope.sessionId}`;
        const seenMap = { ...get().seenCache };
        const seen: ScopeSeen = { ...(seenMap[key] ?? {}) };
        const counts = { ...get().newCounts };
        if (seen.artifacts) {
          counts.artifact = artifacts.filter((a) => !seen.artifacts!.has(a.id)).length;
        } else {
          seen.artifacts = new Set(artifacts.map((a) => a.id));
        }
        if (seen.events) {
          counts.event = events.filter((e) => !seen.events!.has(e.id)).length;
        } else {
          seen.events = new Set(events.map((e) => e.id));
        }
        if (isRoom) {
          if (seen.board) {
            counts.blackboard = board.filter((b) => !seen.board!.has(b.id)).length;
          } else {
            seen.board = new Set(board.map((b) => b.id));
          }
        }
        seenMap[key] = seen;
        set({
          currentArtifacts: artifacts,
          currentEvents: events,
          ...(isRoom ? { blackboard } : {}),
          newCounts: counts,
          seenCache: seenMap,
        });
      } catch {
        /* ignore */
      }
    },

    refreshSessionUsage: async (sessionId: string) => {
      const client = get().client;
      if (!client) return;
      const generation = ++usageRefreshGeneration;
      try {
        const result = (await client.call("session.contextUsage", { sessionId })) as {
          usage?: Record<string, unknown> | null;
        };
        if (generation !== usageRefreshGeneration) return;
        const stillCurrent =
          get().currentSession?.sessionId === sessionId ||
          get().currentRoom?.activeSpeaker === sessionId;
        if (!stillCurrent) return;
        const next = { ...get().sessionUsage };
        if (result.usage) next[sessionId] = parseContextUsage(result.usage);
        else delete next[sessionId];
        set({ sessionUsage: next });
      } catch {
        /* ignore */
      }
    },

    refreshRoomSessionUsage: async () => {
      const client = get().client;
      const room = get().currentRoom;
      if (!client || !room) return;
      const generation = ++roomUsageRefreshGeneration;
      try {
        const rows = await Promise.all(room.members.map(async ([sid]) => {
          try {
            const result = (await client.call("session.contextUsage", { sessionId: sid })) as {
              usage?: Record<string, unknown> | null;
            };
            return { sid, usage: result.usage ?? null, error: false };
          } catch {
            return { sid, usage: null, error: true };
          }
        }));
        const currentRoom = get().currentRoom;
        if (generation !== roomUsageRefreshGeneration || currentRoom?.roomId !== room.roomId) return;
        const memberIds = new Set(currentRoom.members.map(([sid]) => sid));
        const next = { ...get().sessionUsage };
        for (const row of rows) {
          if (row.error || !memberIds.has(row.sid)) continue;
          if (row.usage) next[row.sid] = parseContextUsage(row.usage);
          else delete next[row.sid];
        }
        set({ sessionUsage: next });
      } catch {
        /* ignore */
      }
    },

    removeBlackboard: async (roomId: string, id: string) => {
      const client = get().client;
      if (!client) return;
      try {
        await client.call("room.blackboard.remove", { roomId, id });
      } catch (err) {
        alert(stringsFor(get().lang).deleteFailedFmt.replace("%s", String(err)));
      }
    },

    clearBlackboard: async (roomId: string) => {
      const client = get().client;
      if (!client) return;
      try {
        await client.call("room.blackboard.clear", { roomId });
      } catch (err) {
        alert(stringsFor(get().lang).clearFailedFmt.replace("%s", String(err)));
      }
    },

    removeArtifact: async (contextId: string, artifactId: string) => {
      const client = get().client;
      if (!client) return;
      const isSession = !get().currentRoom && !!get().currentSession;
      try {
        await client.call(
          isSession ? "session.removeArtifact" : "room.removeArtifact",
          isSession ? { sessionId: contextId, artifactId } : { roomId: contextId, artifactId },
        );
      } catch (err) {
        alert(stringsFor(get().lang).deleteFailedFmt.replace("%s", String(err)));
      }
    },

    clearArtifacts: async (contextId: string, kind?: "file" | "event") => {
      const client = get().client;
      if (!client) return;
      const isSession = !get().currentRoom && !!get().currentSession;
      try {
        const method = isSession
          ? kind === "event" ? "session.clearEvents" : "session.clearArtifacts"
          : kind === "event" ? "room.clearEvents" : "room.clearArtifacts";
        await client.call(method, isSession ? { sessionId: contextId } : { roomId: contextId, kind });
      } catch (err) {
        alert(stringsFor(get().lang).clearFailedFmt.replace("%s", String(err)));
      }
    },

    removeEvent: async (contextId: string, eventId: string) => {
      const client = get().client;
      if (!client) return;
      const isSession = !get().currentRoom && !!get().currentSession;
      try {
        await client.call(
          isSession ? "session.removeEvent" : "room.removeEvent",
          isSession ? { sessionId: contextId, eventId } : { roomId: contextId, eventId },
        );
      } catch (err) {
        alert(stringsFor(get().lang).deleteFailedFmt.replace("%s", String(err)));
      }
    },

    clearEvents: async (contextId: string, action?: string) => {
      const client = get().client;
      if (!client) return;
      const isSession = !get().currentRoom && !!get().currentSession;
      try {
        const method = isSession ? "session.clearEvents" : "room.clearEvents";
        const params = isSession ? { sessionId: contextId } : { roomId: contextId };
        if (action) (params as Record<string, unknown>)["action"] = action;
        await client.call(method, params);
      } catch (err) {
        alert(stringsFor(get().lang).clearFailedFmt.replace("%s", String(err)));
      }
    },

    deleteFile: async (contextId: string, isSession: boolean, filePath: string) => {
      const client = get().client;
      if (!client) return;
      try {
        const params = isSession ? { sessionId: contextId, path: filePath } : { roomId: contextId, path: filePath };
        await client.call("file.delete", params);
      } catch (err) {
        alert(stringsFor(get().lang).deleteFailedFmt.replace("%s", String(err)));
      }
    },

    renameFile: async (contextId: string, isSession: boolean, from: string, to: string) => {
      const client = get().client;
      if (!client) return;
      try {
        const params = isSession
          ? { sessionId: contextId, from, to }
          : { roomId: contextId, from, to };
        await client.call("file.rename", params);
      } catch (err) {
        alert(stringsFor(get().lang).renameFailedFmt.replace("%s", String(err)));
      }
    },

    quoteArtifact: (artifact: ArtifactInfo) => {
      const ref = artifact.path ? `#${artifact.path}` : `@${artifact.alias ?? artifact.id}`;
      set({ fileRefToInsert: `${ref} `, quote: [get().sessionName(artifact.author), artifact.summary] });
    },
    quoteEvent: (event: EventInfo) => {
      set({ quote: [get().sessionName(event.author), `[${event.action}] ${event.summary}`] });
    },
    quoteBlackboard: (entry: BlackboardInfo) => {
      set({ quote: [get().sessionName(entry.from), entry.text] });
    },
    clearFileRef: () => set({ fileRefToInsert: null }),
    clearNewCounts: (kind?: "artifact" | "event" | "blackboard") => {
      const prev = get().newCounts;
      const key = scopeKeyNow();
      const seenMap = { ...get().seenCache };
      const seen: ScopeSeen | null = key ? { ...(seenMap[key] ?? {}) } : null;
      const next = { ...prev };
      if (!kind || kind === "artifact") {
        next.artifact = 0;
        if (seen) seen.artifacts = new Set((get().currentArtifacts ?? []).map((a) => a.id));
      }
      if (!kind || kind === "event") {
        next.event = 0;
        if (seen) seen.events = new Set((get().currentEvents ?? []).map((e) => e.id));
      }
      if (!kind || kind === "blackboard") {
        next.blackboard = 0;
        if (seen) seen.board = new Set((get().blackboard ?? []).map((b) => b.id));
      }
      if (seen && key) {
        seen.counts = { ...next };
        seenMap[key] = seen;
      }
      set({ newCounts: next, seenCache: seenMap });
    },

    upsertProfile: (address: string, token: string, name?: string, publicToken?: string, gatewayRootHint?: string, hubIdentity?: string) => {
      upsertProfileRecord(address, token, name, publicToken, gatewayRootHint, true, hubIdentity);
    },

    saveProfileAndConnect: (address: string, token: string, name?: string, publicToken?: string) => {
      const profile = upsertProfileRecord(address, token, name, publicToken);
      set({ currentProfile: profile, drawerOpen: false });
      saveLastProfile(address, token).catch(() => {});
      if (!get().currentRoom && !get().currentSession) set({ screen: "sessions" });
    },

    restoreCurrentScreen: async () => {
      const room = get().currentRoom;
      if (room) {
        const latest = get().rooms.find((r) => r.roomId === room.roomId);
        if (latest) get().openRoom(latest);
        return;
      }
      const session = get().currentSession;
      if (session) {
        const latest = get().sessions.find((s) => s.sessionId === session.sessionId) ?? session;
        if (latest.offline) {
          void get().resumeSession(latest, true);
        } else {
          get().openChat(latest);
        }
      }
    },

    showModelPickerDialog: async () => {
      const room = get().currentRoom;
      if (room) {
        // 群聊模式：加载成员模型信息，默认选中第一个成员
        await get().refreshRoomMemberModels();
        const first = get().roomMemberModels;
        const firstSid = Object.keys(first)[0] ?? null;
        set({ showModelPicker: true, selectedMemberSession: firstSid });
        if (firstSid) await get().refreshModelListForMember(firstSid);
      } else {
        await get().refreshModelList();
        set({ showModelPicker: true, selectedMemberSession: null });
        const sess = get().currentSession;
        if (sess?.caps?.quota ?? ((sess?.backendType ?? sess?.agent) === "devin")) void get().refreshBackendQuota();
      }
    },

    refreshModelList: async () => {
      try {
        const backend = get().currentSession?.agent ?? "devin";
        const sessionId = get().currentSession?.sessionId;
        const result = await getOrCall<Record<string, unknown>>("model.list", { backend, ...(sessionId ? { sessionId } : {}) });
        const current = String(result.current ?? "");
        const list = ((result.models as unknown[] | undefined) ?? []).map((it) =>
          parseModelInfo(it as Record<string, unknown>),
        );
        set({ modelList: markCurrent(list, current), modelCurrent: current, modelFilter: "" });
        await get().listBackends();
        if (sessionId) void get().refreshSessionConfigOptions(sessionId);
        else set({ sessionConfigOptions: [] });
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    refreshSessionConfigOptions: async (sessionId: string) => {
      try {
        const result = await getOrCall<Record<string, unknown>>("session.configOptions", { sessionId });
        set({ sessionConfigOptions: parseSessionConfigOptions(result.configOptions) });
      } catch {
        set({ sessionConfigOptions: [] });
      }
    },

    setSessionConfigOption: async (sessionId: string, configId: string, value: string | boolean | number) => {
      try {
        const result = await getOrCall<Record<string, unknown>>("session.setConfigOption", { sessionId, configId, value });
        set({ sessionConfigOptions: parseSessionConfigOptions(result.configOptions) });
        // thought_level/speed 改变组合模型 uid（swe-2-1-medium→-high/-lightning）：回读联合 current（对齐 android 门控）
        if (configId === "thought_level" || configId === "speed") await refreshModelCurrent(sessionId);
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    refreshBackendQuota: async (force = false) => {
      try {
        const q = await getOrCall<BackendQuota>("model.usage", { backend: "devin", ...(force ? { refresh: true } : {}) });
        set({ backendQuota: q });
      } catch {
        // 拉取失败保留旧数据，避免界面闪烁
      }
    },

    refreshRoomMemberModels: async () => {
      const room = get().currentRoom;
      if (!room) { set({ roomMemberModels: {} }); return; }
      try {
        const result = await getOrCall<Record<string, unknown>>("room.memberModels", { roomId: room.roomId });
        if (get().currentRoom?.roomId !== room.roomId) return;
        const members = (result.members as Array<{ sessionId: string; name: string; backend: string; backendType?: string; model: string; connectionId?: string }>) ?? [];
        const map: Record<string, { name: string; backend: string; backendType?: string; model: string; connectionId?: string }> = {};
        for (const m of members) map[m.sessionId] = { name: m.name, backend: m.backend, backendType: m.backendType ?? m.backend, model: m.model, ...(m.connectionId ? { connectionId: m.connectionId } : {}) };
        set({ roomMemberModels: map });
        const sessions = get().sessions;
        const memberConns = room.memberConns ?? {};
        if (Object.entries(map).some(([sid, m]) => {
          const conn = m.connectionId ?? memberConns[sid];
          return sessions.find((s) => s.sessionId === sid && (!conn || !s.connectionId || s.connectionId === conn))?.caps?.quota ?? (m.backendType === "devin");
        })) {
          void get().refreshBackendQuota();
        }
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    refreshModelListForMember: async (sessionId: string) => {
      const info = get().roomMemberModels[sessionId];
      if (!info) return;
      try {
        const result = await getOrCall<Record<string, unknown>>("model.list", { backend: info.backend, sessionId });
        const current = String(result.current ?? "");
        const list = ((result.models as unknown[] | undefined) ?? []).map((it) =>
          parseModelInfo(it as Record<string, unknown>),
        );
        set({ modelList: markCurrent(list, current), modelCurrent: current, modelFilter: "" });
        void get().refreshSessionConfigOptions(sessionId);
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    selectMemberForModel: (sessionId: string | null) => {
      set({ selectedMemberSession: sessionId, modelFilter: "" });
      if (sessionId) void get().refreshModelListForMember(sessionId);
    },

    switchModel: async (model: ModelInfo) => {
      try {
        const sessionId = get().currentSession?.sessionId;
        const previousUid = currentBaseUid(get().modelCurrent, get().modelList);
        const result = await requestModelSwitch({ model: model.uid, ...(sessionId ? { sessionId } : {}) });
        const uid = String(result.model?.uid ?? model.uid);
        set({
          showModelPicker: false,
          modelCurrent: uid,
          modelList: markCurrent(get().modelList, uid),
        });
        const recentBackend = model.backend || get().currentSession?.backendType || get().currentSession?.agent || "devin";
        if (previousUid && previousUid !== model.uid) rememberModelUse(recentBackend, previousUid);
        rememberModelUse(recentBackend, model.uid);
        const S = stringsFor(get().lang);
        set({ chatItems: [...get().chatItems, { kind: "system", text: S.modelSwitched.replace("%s", model.label).replace("%s", model.uid), author: "" }] });
        if (sessionId) {
          await refreshModelCurrent(sessionId);
          await get().refreshSessionConfigOptions(sessionId);
        }
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    switchModelForMember: async (sessionId: string, model: ModelInfo) => {
      try {
        const infoBefore = get().roomMemberModels[sessionId];
        const previousUid = currentBaseUid(infoBefore?.model ?? "", get().modelList);
        const result = await requestModelSwitch({ model: model.uid, sessionId });
        const uid = String(result.model?.uid ?? model.uid);
        const info = infoBefore;
        const memberName = info?.name ?? sessionId;
        // 更新成员模型信息
        set({
          roomMemberModels: { ...get().roomMemberModels, [sessionId]: { ...info!, model: uid } },
          modelCurrent: uid,
          modelList: markCurrent(get().modelList, uid),
        });
        const recentBackend = model.backend || info?.backendType || info?.backend || "devin";
        if (previousUid && previousUid !== model.uid) rememberModelUse(recentBackend, previousUid);
        rememberModelUse(recentBackend, model.uid);
        set({ chatItems: [...get().chatItems, { kind: "system", text: stringsFor(get().lang).modelSwitchedForFmt.replace("%s", memberName).replace("%s", model.label || model.uid), author: "" }] });
        await refreshModelCurrent(sessionId);
        await get().refreshSessionConfigOptions(sessionId);
      } catch (e) {
        set({ connectError: String(e) });
      }
    },

    closeModelPicker: () => set({ showModelPicker: false, modelFilter: "", selectedMemberSession: null }),

    openEditRoomDialog: (room) => set({ editRoomTarget: room }),
    closeEditRoomDialog: () => set({ editRoomTarget: null }),

    listBackends: async () => {
      const client = get().client;
      if (!client) return;
      try {
        const result = await client.call("model.backends.list", {});
        const backends = (result as { backends?: BackendConfig[] }).backends ?? [];
        set({ backends });
      } catch (e) {
        console.error("Failed to list backends:", e);
      }
    },

    addBackend: async (backend: BackendConfig) => {
      const client = get().client;
      if (!client) return;
      try {
        await client.call("model.backends.add", { backend });
        await get().listBackends();
      } catch (e) {
        console.error("Failed to add backend:", e);
        throw e;
      }
    },

    removeBackend: async (id: string) => {
      const client = get().client;
      if (!client) return;
      try {
        await client.call("model.backends.remove", { id });
        await get().listBackends();
      } catch (e) {
        console.error("Failed to remove backend:", e);
        throw e;
      }
    },

    toggleBackend: async (id: string) => {
      const client = get().client;
      if (!client) return;
      try {
        await client.call("model.backends.toggle", { id });
        await get().listBackends();
      } catch (e) {
        console.error("Failed to toggle backend:", e);
        throw e;
      }
    },

    addAttachment: (attachment: Attachment) => {
      set({ pendingAttachments: [...get().pendingAttachments, attachment] });
    },

    removeAttachment: (attachment: Attachment) => {
      set({ pendingAttachments: get().pendingAttachments.filter((a) => a.base64 !== attachment.base64) });
    },

    clearAttachments: () => set({ pendingAttachments: [] }),

    loadScheduledTasks: async () => {
      try {
        const tList = (await getOrCall<Record<string, unknown>>("task.list")) as Record<string, unknown>;
        const tasks = ((tList.tasks as unknown[] | undefined) ?? []) as ScheduledTask[];
        set({ scheduledTasks: tasks });
      } catch {}
    },

    createScheduledTask: async (input: Omit<ScheduledTask, "id" | "lastRunAt" | "nextRunAt" | "createdAt">) => {
      const resp = await getOrCall<Record<string, unknown>>("task.create", input as unknown as Record<string, unknown>);
      const task = resp.task as ScheduledTask;
      set({ scheduledTasks: [...get().scheduledTasks, task] });
      return task;
    },

    updateScheduledTask: async (id: string, patch: Partial<Omit<ScheduledTask, "id" | "createdAt">>) => {
      const resp = await getOrCall<Record<string, unknown>>("task.update", { id, ...patch } as unknown as Record<string, unknown>);
      const task = resp.task as ScheduledTask;
      set({ scheduledTasks: get().scheduledTasks.map((t) => (t.id === id ? task : t)) });
      return task;
    },

    deleteScheduledTask: async (id: string) => {
      await getOrCall("task.delete", { id });
      set({ scheduledTasks: get().scheduledTasks.filter((t) => t.id !== id) });
    },

    toggleScheduledTask: async (id: string) => {
      const resp = await getOrCall<Record<string, unknown>>("task.toggle", { id });
      const task = resp.task as ScheduledTask;
      set({ scheduledTasks: get().scheduledTasks.map((t) => (t.id === id ? task : t)) });
      return task;
    },

    loadTaskLogs: async () => {
      try {
        const resp = await getOrCall<Record<string, unknown>>("task.logs", { limit: 200 });
        const logs = ((resp.logs as unknown[] | undefined) ?? []) as TaskLog[];
        set({ taskLogs: logs });
      } catch {}
    },

    clearTaskLogs: async () => {
      try {
        await getOrCall("task.clearLogs");
        set({ taskLogs: [] });
      } catch {}
    },

    refreshMissions: async (retry = true) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      if (get().missionChecked && !get().missionSupported) return;
      const seq = ++missionListSeq;
      const rev = missionRev;
      set({ missionLoading: true });
      try {
        const resp = await client.call("mission.list");
        if (get().client !== client || seq !== missionListSeq) return;
        if (rev !== missionRev) {
          if (retry) void get().refreshMissions(false);
          return;
        }
        const fresh = ((resp.missions as unknown[] | undefined) ?? []).map((it) =>
          parseMission(it as Record<string, unknown>),
        );
        set({ missions: fresh.map((m) => {
          const old = get().missions.find((x) => x.id === m.id);
          return old && old.revision > m.revision ? old : m;
        }), missionSupported: true, missionChecked: true, missionError: null });
      } catch (e) {
        if (get().client !== client || seq !== missionListSeq || rev !== missionRev) return;
        const msg = String(e);
        if (/unknown method|-32601/i.test(msg)) {
          set({ missions: [], missionSupported: false, missionChecked: true, missionError: null });
        } else {
          set({ missionError: msg });
        }
      } finally {
        if (get().client === client && seq === missionListSeq) set({ missionLoading: false });
      }
    },

    refreshDecisions: async (retry = true) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      const seq = ++decisionListSeq;
      const rev = decisionRev;
      set({ decisionLoading: true });
      try {
        const resp = await client.call("decision.list");
        if (get().client !== client || seq !== decisionListSeq) return;
        if (rev !== decisionRev) {
          if (retry) void get().refreshDecisions(false);
          return;
        }
        const list = ((resp.decisions as unknown[] | undefined) ?? []).map((it) =>
          parseDecision(it as Record<string, unknown>),
        );
        set({ pendingDecisions: list.filter((d) => d.status === "pending").sort((a, b) => a.at - b.at) });
      } catch (e) {
        if (get().client === client && seq === decisionListSeq && rev === decisionRev && !/unknown method|-32601/i.test(String(e))) {
          set({ missionError: String(e) });
        }
      } finally {
        if (get().client === client && seq === decisionListSeq) set({ decisionLoading: false });
      }
    },


    promoteToMission: () => {
      const sess = get().currentSession;
      if (!sess) return;
      const S = stringsFor(get().lang);
      if (get().missions.some((m) => m.boundSessionId === sess.sessionId &&
          m.status === "active")) {
        set({ chatItems: [...get().chatItems, { kind: "system", at: Date.now(), text: S.promoteBoundExisting, author: "" }] });
        return;
      }
      pendingPromoteDraftSid = sess.sessionId;
      pendingPromoteDraftAt = Date.now();
      pendingPromoteDraftCmId = null;
      pendingPromoteDraftSkips = 0;
      if (!get().sendPrompt(S.promoteDraftPrompt)) {
        pendingPromoteDraftSid = null;
        pendingPromoteDraftAt = 0;
        pendingPromoteDraftSkips = 0;
        pendingPromoteDraftCmId = null;
      } else {
        // skips 在此 prompt 被服务端 accepted 时才定值（finish() 按 cmId 回填），此前终止事件只消费 skip
        pendingPromoteDraftCmId = lastSentPromptCmId;
        pendingPromoteDraftSkips = Number.MAX_SAFE_INTEGER;
      }
    },

    startMission: async (id: string) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      try {
        const resp = await client.call("mission.start", { id });
        if (get().client !== client) return;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
      }
    },

    deleteMission: async (id: string, force = false) => {
      const client = get().client;
      if (!client || !client.isConnected) return false;
      try {
        await client.call("mission.delete", { id, force });
        if (get().client !== client) return false;
        set({ missions: get().missions.filter((m) => m.id !== id), missionError: null });
        return true;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return false;
      }
    },

    stopMission: async (id: string) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      try {
        const resp = await client.call("mission.stop", { id });
        if (get().client !== client) return;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
      }
    },

    closeAllMissions: async (roomId: string) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        const resp = await client.call("mission.closeAll", { roomId });
        if (get().client !== client) return null;
        const closed = Array.isArray(resp.closed) ? resp.closed.map((x) => String(x)) : [];
        const closedSet = new Set(closed);
        set({
          missions: get().missions.map((m) => closedSet.has(m.id) ? { ...m, status: "closed" } : m),
          missionError: null,
        });
        void get().refreshMissions();
        return closed;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return null;
      }
    },

    fetchMission: async (id) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        const resp = await client.call("mission.get", { id });
        if (get().client !== client) return null;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission) });
        return mission;
      } catch {
        return null;
      }
    },

    reworkMission: async (id, note) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        const resp = await client.call("mission.rework", { id, note });
        if (get().client !== client) return null;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
        return mission;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return null;
      }
    },

    updateMissionContract: async (id, input) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        const resp = await client.call("mission.updateContract", {
          id,
          goal: input.goal,
          acceptanceCriteria: input.acceptanceCriteria,
          scope: input.scope,
          constraints: input.constraints,
          maxAutoRetries: input.maxAutoRetries,
          ...(input.ownerSessionId ? { ownerSessionId: input.ownerSessionId } : {}),
        });
        if (get().client !== client) return null;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
        return mission;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return null;
      }
    },

    createMissionSchedule: async (input: {
      name: string;
      targetType: "room";
      targetId: string;
      targetName: string;
      message: string;
      schedule: unknown;
      enabled: boolean;
      missionId: string;
      missionAutoStart?: boolean;
    }) => {
      const client = get().client;
      if (!client || !client.isConnected) return null;
      try {
        const resp = await client.call("task.create", input as unknown as Record<string, unknown>);
        if (get().client !== client) return null;
        await get().loadScheduledTasks();
        return resp.task as Record<string, unknown>;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return null;
      }
    },

    retryMission: async (id: string) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      try {
        const resp = await client.call("mission.retry", { id });
        if (get().client !== client) return;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
      }
    },

    supplementMission: async (id, text) => {
      const client = get().client;
      if (!client || !client.isConnected) return false;
      try {
        const resp = await client.call("mission.supplement", { id, text });
        if (get().client !== client) return false;
        const mission = parseMission((resp.mission as Record<string, unknown>) ?? {});
        set({ missions: upsertMission(get().missions, mission), missionError: null });
        return true;
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
        return false;
      }
    },

    respondToDecision: async (d, optionId) => {
      const client = get().client;
      if (!client || !client.isConnected) return;
      try {
        // 不传 scope：hub 按所选选项推断（粒度中性选项 infer 为 once，与原先硬编码一致；
        // always 类选项正确登记授权，避免显式 once 覆盖推断）
        await client.call("permission.respond", { requestId: d.requestId, optionId });
        set({ pendingDecisions: get().pendingDecisions.filter((x) => x.decisionId !== d.decisionId) });
      } catch (e) {
        if (get().client === client) set({ missionError: String(e) });
      }
    },

  };

  // derived slashCommands after store is created
  Object.defineProperty(store, "slashCommands", {
    get: () => {
      const S = stringsFor(get().lang);
      const local = [
        { name: "help", description: S.slashHelpHelp },
        { name: "stop", description: S.slashHelpStop },
        { name: "bypass", description: S.slashHelpBypass },
        { name: "mode", description: S.slashHelpMode },
        { name: "model", description: S.slashHelpModel },
        { name: "new", description: S.slashHelpNew },
      ];
      const skills = get().skills.map((s) => ({ name: s.name, description: s.description }));
      return [...local, ...skills];
    },
  });

  return store;
});
