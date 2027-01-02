import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Cpu,
  Download,
  Ellipsis,
  Eye,
  FileCode,
  FolderTree,
  ImagePlus,
  LifeBuoy,
  ListTodo,
  Loader2,
  NotebookText,
  Package,
  Pencil,
  Plus,
  Quote,
  RotateCcw,
  Search,
  ShieldAlert,
  SlashSquare,
  Target,
  Square,
  Trash2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { useHubStore, isLiveRoomControl } from "../hub/store";
import { OutboxPanel } from "../components/OutboxPanel";
import { stringsFor, toolStatusLabel, planEntryLabel, flowMessageHint, missionStatusLabel, missionGoalLabel, missionGoalFor, type Strings } from "../hub/strings";
import type { AcceptanceMatrix, ArtifactInfo, Attachment, BlackboardInfo, ChatItem, DecisionMeta, ElicitationField, ElicitationValue, EventInfo, FileTreeNode, FileTreeRoot, FlowArtifact, FlowTask, FlowWaiting, TokenUsage, ContextUsage, ModelInfo, SessionConfigOption } from "../hub/types";
import { FileTreePanel } from "./FileTreePanel";
import { renderMarkdown } from "../hub/markdown";
import { isExternalUrl, openExternal } from "../hub/commands";
import {
  ATTACHMENT_COUNT, ATTACHMENT_FILE_MIB, ATTACHMENT_TOTAL_MIB, ATTACH_TEXT_EXT, DRAFT_TEXT_LIMIT, attachmentMime, attachmentName,
  attachmentBytes, attachmentSendBudget, drafts, encodeAttachmentImage, filesFromClipboard, hasTransparentPixels, isNativeDropInZone, readAttachmentBatch, readNativePasteFile, selectAttachmentFiles,
  shouldReadNativePaste, type Draft,
} from "../hub/drafts";
import { recallableTexts } from "../hub/history-recall";
import { MissionDraftCards } from "./MissionPanel";
import { Avatar, agentColorClass } from "../components/Avatar";
import { FilePicker } from "../components/FilePicker";
import { recentModelsFor, resolveRecentModel } from "../hub/model-prefs";
import { useEscapeClose } from "./dialogs/useEscapeClose";
import { HistoryExportDialog } from "./dialogs/HistoryExportDialog";
import { ModelQuickBar } from "../components/ModelQuickBar";
import { SessionConfigControl } from "../components/SessionConfigControl";
import { modeLabel } from "./session-shared";

type SidePanelKind = "files" | "flow" | "blackboard" | "artifact" | "event" | null;

const DRAFT_GUIDE_PREFIX = "📝 已生成工单草稿";
/** hub 物化暂缓草稿后发出的 system 提示 → 本地化信息呈现（无需用户操作）；不匹配（旧 Hub/未知文本）原样回退 */
function draftGuidanceText(text: string, S: Strings): string {
  if (!text.startsWith(DRAFT_GUIDE_PREFIX)) return text;
  const goal = text.match(/目标「([\s\S]*?)」/)?.[1]?.trim();
  return goal ? S.missionDraftGuideFmt.replace("%s", goal) : text;
}

const FLOW_WAITING_KIND_KEYS = (S: Strings): Record<string, string> => ({
  "user-clarification": S.flowWaitingKindUserClarification,
  "help-user": S.flowWaitingKindHelpUser,
  "peer-help": S.flowWaitingKindPeerHelp,
  "member-busy": S.flowWaitingKindMemberBusy,
  "user-retry": S.flowWaitingKindUserRetry,
  budget: S.flowWaitingKindBudget,
  "conductor-busy": S.flowWaitingKindConductorBusy,
});

const FLOW_WAITING_ACTION_KEYS = (S: Strings): Record<string, string> => ({
  answer: S.flowWaitingActionAnswer,
  wait: S.flowWaitingActionWait,
  stop: S.flowWaitingActionStop,
  retry: S.flowWaitingActionRetry,
  reassign: S.flowWaitingActionReassign,
});

type FlowWaitingView = {
  title: string;
  waitingUser: boolean;
  question?: string;
  meta: string[];
  actions: string[];
};

/** 结构化 waiting 优先；缺失或未知 kind 回退旧字符串 waitingFor/tasks.waitingFor */
function flowWaitingView(flow: FlowView, S: Strings): FlowWaitingView | null {
  const w = flow.waiting;
  if (w && typeof w.kind === "string" && w.kind) {
    const legacy = typeof w.waitingFor === "string" ? w.waitingFor : "";
    const title = FLOW_WAITING_KIND_KEYS(S)[w.kind]
      ?? (legacy === "user"
        ? S.flowWaitingUser
        : legacy
          ? S.flowWaitingWaitForFmt.replace("%s", legacy)
          : S.flowWaitingWaitForFmt.replace("%s", w.kind));
    const meta: string[] = [];
    if (w.member) meta.push(S.flowWaitingRequesterFmt.replace("%s", w.member));
    if (w.targetMember) meta.push(S.flowWaitingTargetFmt.replace("%s", w.targetMember));
    const actions = (Array.isArray(w.nextActions) ? w.nextActions : [])
      .map((a) => FLOW_WAITING_ACTION_KEYS(S)[a])
      .filter((x): x is string => !!x);
    return {
      title,
      waitingUser: legacy === "user" || w.kind === "user-clarification" || w.kind === "help-user" || w.kind === "user-retry",
      question: w.question?.trim() || undefined,
      meta,
      actions,
    };
  }
  const legacy = flow.waitingFor?.trim() || (flow.tasks.some((t) => t.waitingFor === "user") ? "user" : "");
  if (!legacy) return null;
  return {
    title: legacy === "user" ? S.flowWaitingUser : S.flowWaitingWaitForFmt.replace("%s", legacy),
    waitingUser: legacy === "user",
    meta: [],
    actions: [],
  };
}

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatArtifactTime(at: number): string {
  const d = new Date(at);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (isToday) return time;
  const date = d.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
  return `${date} ${time}`;
}

function formatTokenUsage(u: TokenUsage, S: Strings): string {
  const parts = [`${S.tokenInput} ${formatNumber(u.inputTokens)} · ${S.tokenOutput} ${formatNumber(u.outputTokens)}`];
  if (u.cachedReadTokens) parts.push(`${S.tokenCached} ${formatNumber(u.cachedReadTokens)}`);
  if (u.cachedWriteTokens) parts.push(`${S.tokenCachedWrite} ${formatNumber(u.cachedWriteTokens)}`);
  if (u.thoughtTokens) parts.push(`${S.tokenThought} ${formatNumber(u.thoughtTokens)}`);
  parts.push(`${S.tokenTotal} ${formatNumber(u.totalTokens)}`);
  return parts.join(" · ");
}

function formatContextUsage(u: ContextUsage, S: Strings): string {
  const max = u.size > 0 ? ` / ${S.contextMax} ${formatNumber(u.size)}` : "";
  const parts = [`${S.context} ${formatNumber(u.used)}${max}`];
  if (u.costAmount != null && u.costCurrency) {
    parts.push(`${u.costCurrency} ${u.costAmount.toFixed(4)}`);
  }
  return parts.join(" · ");
}

function contextPressureRatio(u: ContextUsage | undefined): number | undefined {
  if (!u || u.size <= 0) return undefined;
  return u.used / u.size;
}

function contextPressureLevel(ratio: number | undefined): "unknown" | "ok" | "warn" | "critical" {
  if (ratio === undefined) return "unknown";
  if (ratio >= 0.9) return "critical";
  if (ratio >= 0.75) return "warn";
  return "ok";
}

function contextPressureClass(level: ReturnType<typeof contextPressureLevel>): string {
  if (level === "critical") return "pressure-critical";
  if (level === "warn") return "pressure-warn";
  if (level === "ok") return "pressure-ok";
  return "pressure-unknown";
}

function contextPressureForMember(u: ContextUsage | undefined, S: Strings): string {
  if (!u) return S.contextPressureUnknown;
  const raw = u.size > 0 ? `${u.used} / ${u.size}` : String(u.used);
  const ratio = contextPressureRatio(u);
  return ratio === undefined ? raw : `${raw} · ${Math.round(ratio * 100)}%`;
}

function processTypeOf(item: ChatItem | undefined): string | undefined {
  return item?.kind === "process" ? (item as Extract<ChatItem, { kind: "process" }>).processType : undefined;
}

function compactionBoundaryLabel(item: Extract<ChatItem, { kind: "process" }>, S: Strings): string {
  if (item.status === "done") return S.compactionBoundaryCompleted;
  if (item.status === "failed") return S.compactionBoundaryFailed;
  return S.compactionBoundaryCancelled;
}

function costTierClass(tier: string): string {
  if (tier === "Free") return "tier-free";
  if (tier === "Low cost") return "tier-low";
  if (tier === "Med cost") return "tier-med";
  if (tier === "High cost") return "tier-high";
  return "";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightText(text: string, query: string): ReactNode {
  if (!query) return text;
  const q = escapeRegExp(query);
  const re = new RegExp(`(${q})`, "gi");
  const parts = text.split(re);
  const ql = query.toLowerCase();
  return parts.map((part, i) =>
    i % 2 === 1 && part.toLowerCase() === ql ? (
      <span key={i} className="search-highlight">{part}</span>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function highlightHtml(html: string, query: string): string {
  if (!query) return html;
  const q = escapeRegExp(query);
  const re = new RegExp(`(${q})`, "gi");
  const tagRe = /<[^>]+>/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    out += html.slice(last, m.index).replace(re, '<mark class="search-highlight">$&</mark>');
    out += m[0];
    last = tagRe.lastIndex;
  }
  out += html.slice(last).replace(re, '<mark class="search-highlight">$&</mark>');
  return out;
}


// author 展示：统一展示名 name·agentType·local|remote 分段渲染（origin 双语化），旧格式 name (conn) 原样
function formatAuthor(author: string, S: Strings): string {
  const parts = author.split("·");
  if (parts.length < 3) return author;
  const last = parts[parts.length - 1];
  const localized = last === "local" ? S.originLocal : last === "remote" ? S.originRemote : undefined;
  if (!localized) return author;
  return parts.slice(0, -1).join("·") + "·" + localized;
}
// author 等价判定：同成员的裸名/旧 name (conn)/新 name·agentType·origin 三种形态互认
function backendDisplayName(backend: string | undefined, S: Strings): string {
  const names: Record<string, string> = {
    devin: "Devin",
    claude: "Claude Code",
    codex: "Codex",
    opencode: "OpenCode",
    openclaw: "OpenClaw",
    deepseek: "DeepSeek",
    codebuddy: "CodeBuddy Code",
    goose: "Goose",
  };
  return names[backend ?? ""] ?? (backend === "custom" ? S.customOpt : backend ?? "");
}

function sameAuthor(a: string, b: string): boolean {
  if (a === b) return true;
  return a.startsWith(`${b}·`) || b.startsWith(`${a}·`) ||
    a.startsWith(`${b} (`) || b.startsWith(`${a} (`);
}

type ChatScopeState = Pick<ReturnType<typeof useHubStore.getState>, "currentRoom" | "currentSession" | "currentProfile">;
function draftScopeFor({ currentRoom, currentSession, currentProfile }: ChatScopeState) {
  const scope = currentRoom ? `room:${currentRoom.roomId}` : currentSession ? `session:${currentSession.sessionId}` : "";
  return scope ? JSON.stringify([currentProfile?.address ?? "", scope]) : "";
}

interface ComposerActions {
  focus(): void;
  dismissPopup(): boolean;
  insertFile(path: string): void;
}

export function ChatScreen() {
  // 仅订阅本屏实际读取的字段：避免 agentStatus/roles/skills 等无关 state 变更触发整屏重渲染
  const store = useHubStore(useShallow((s) => ({
    currentProfile: s.currentProfile,
    currentRoom: s.currentRoom,
    currentSession: s.currentSession,
    chatItems: s.chatItems,
    flow: s.flow,
    quote: s.quote,
    lang: s.lang,
    client: s.client,
    sessions: s.sessions,
    missions: s.missions,
    busyIds: s.busyIds,
    roomMemberModels: s.roomMemberModels,
    memberQuotas: s.memberQuotas,
    backendQuota: s.backendQuota,
    sessionUsage: s.sessionUsage,
    sessionGoals: s.sessionGoals,
    sessionCompactions: s.sessionCompactions,
    pendingDecisions: s.pendingDecisions,
    currentArtifacts: s.currentArtifacts,
    currentEvents: s.currentEvents,
    blackboard: s.blackboard,
    newCounts: s.newCounts,
    clearNewCounts: s.clearNewCounts,
    historyLoading: s.historyLoading,
    historyHasMore: s.historyHasMore,
    loadMoreHistory: s.loadMoreHistory,
    outboxError: s.outboxError,
    outboxPending: s.outboxPending,
    linkDown: s.linkDown,
    deliveryReady: s.deliveryReady,
    connectError: s.connectError,
    reconnectRecovery: s.reconnectRecovery,
    refreshAll: s.refreshAll,
    refreshBusy: s.refreshBusy,
    jumpToAt: s.jumpToAt,
    jumpQuery: s.jumpQuery,
    clearJumpToAt: s.clearJumpToAt,
    missionFocusId: s.missionFocusId,
    missionExecutionTarget: s.missionExecutionTarget,
    openMission: s.openMission,
    openMissionClear: s.openMissionClear,
    retryMissionLocation: s.retryMissionLocation,
    backToList: s.backToList,
    openEditRoomDialog: s.openEditRoomDialog,
    showModelPicker: s.showModelPicker,
    showModelPickerDialog: s.showModelPickerDialog,
    modelCurrent: s.modelCurrent,
    sessionName: s.sessionName,
    displayName: s.displayName,
    connTag: s.connTag,
    isGenerating: s.isGenerating,
    flushFollowUp: s.flushFollowUp,
  })));
  const S = stringsFor(store.lang);
  const [showThought, setShowThought] = useState<Record<string, boolean>>({});
  const toggleThought = useCallback((k: string) => {
    setShowThought((p) => ({ ...p, [k]: !p[k] }));
  }, []);
  const handleImageClick = useCallback((src: string, name?: string) => {
    setLightbox({ src, name });
  }, []);
  const [inChatSearchQuery, setInChatSearchQuery] = useState("");
  const [chatSearchMatchIndex, setChatSearchMatchIndex] = useState(-1);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [lightbox, setLightbox] = useState<{ src: string; name?: string } | null>(null);
  const [sidePanel, setSidePanel] = useState<SidePanelKind>(null);
  const [fileTreeInitialPath, setFileTreeInitialPath] = useState<string | null>(null);
  const [filePreview, setFilePreview] = useState<{ name: string; text?: string; data?: string; mime?: string } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const stickyBottomRef = useRef(true);
  const pageAnchorRef = useRef<{ el: Element; offset: number; scrollTop: number } | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scopeIdRef = useRef("");
  const messagesRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerActions>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const draftScope = draftScopeFor(store);

  const isRoom = !!store.currentRoom;
  const title = (store.currentRoom?.sensitivity === "private" ? "🔒 " : "") +
    (store.currentRoom?.name || store.currentSession?.name || S.chatFallback);
  // 指挥家/主持人的 assistant 消息（汇总、求助等编排产物）按过程卡宽度满宽渲染；
  // author 可能是 "name (conn)" 形态，member/session 名是裸名，做前缀容错比较
  const hostName = store.currentRoom?.conductorId
    ? store.sessionName(store.currentRoom.conductorId)
    : null;
  const renamingRef = useRef(false);
  const submitRename = async () => {
    setEditingTitle(false);
    const name = titleDraft.trim();
    if (!name || name === title || renamingRef.current) return;
    renamingRef.current = true;
    try {
      if (store.currentRoom) {
        await store.client?.call("room.rename", { roomId: store.currentRoom.roomId, name });
      } else if (store.currentSession) {
        await store.client?.call("session.rename", { sessionId: store.currentSession.sessionId, name: name.replace(/·/g, "-") });
      }
      await store.refreshAll();
    } catch (err) {
      console.warn("rename failed:", err);
    } finally {
      renamingRef.current = false;
    }
  };
  const roomModeLabel = store.currentRoom ? modeLabel(S, store.currentRoom.mode) : undefined;
  const subModeLabel =
    store.currentRoom?.subMode && store.currentRoom.subMode !== store.currentRoom.mode
      ? modeLabel(S, store.currentRoom.subMode)
      : undefined;
  const connTag = store.connTag();
  const subtitle = store.currentRoom
    ? (roomModeLabel ?? store.currentRoom.mode)
    : store.currentSession
      ? store.displayName(store.currentSession)
      : "";
  const activeSessionId = store.currentRoom?.activeSpeaker || store.currentSession?.sessionId || "";
  const sessionGoalBadge = !store.currentRoom && store.currentSession
    ? missionGoalLabel(store.sessionGoals[store.currentSession.sessionId], S)
    : null;
  const contextUsage = activeSessionId ? store.sessionUsage[activeSessionId] : undefined;
  const memberContextPressures: { sid: string; name: string; usage: ContextUsage | undefined; ratio: number | undefined }[] = store.currentRoom
    ? store.currentRoom.members.map(([sid, name]) => {
        const usage = store.sessionUsage[sid];
        return { sid, name, usage, ratio: contextPressureRatio(usage) };
      })
    : [];
  const highestContextPressure = memberContextPressures.reduce<typeof memberContextPressures[number] | null>(
    (best, row) => (row.ratio !== undefined && (best?.ratio === undefined || row.ratio > best.ratio) ? row : best),
    null,
  );
  const roomPressureLevel = contextPressureLevel(highestContextPressure?.ratio);
  const roomPressureText = highestContextPressure
    ? S.contextPressureHighestFmt
        .replace("%s", highestContextPressure.name)
        .replace("%s", contextPressureForMember(highestContextPressure.usage, S))
    : `${S.contextPressureLabel}: ${S.contextPressureUnknown}`;
  const roomPressureWarning = roomPressureLevel === "critical"
    ? S.contextPressureCritical
    : roomPressureLevel === "warn"
      ? S.contextPressureWarn
      : "";
  const roomPressureTitle = store.currentRoom
    ? [
        ...memberContextPressures.map((row) => `${row.name}: ${contextPressureForMember(row.usage, S)}`),
        S.contextPressureHeuristic,
      ].join("\n")
    : "";
  const liveCompactionRows = store.currentRoom
    ? memberContextPressures
        .map((row) => ({ ...row, compaction: store.sessionCompactions[row.sid] }))
        .filter((row) => row.compaction)
    : activeSessionId && store.sessionCompactions[activeSessionId]
      ? [{ sid: activeSessionId, name: store.sessionName(activeSessionId), compaction: store.sessionCompactions[activeSessionId] }]
      : [];
  const liveCompaction = liveCompactionRows.find((row) => row.compaction?.status === "in_progress") ?? liveCompactionRows.find((row) => row.compaction?.inferred);
  const compactionLiveText = liveCompaction?.compaction
    ? `${liveCompaction.name} · ${liveCompaction.compaction.status === "in_progress" ? S.compactionInProgress : S.compactionInferred}`
    : "";
  const quota = store.backendQuota;
  // caps 渲染契约：quota 优先读 caps.quota，caps/字段缺失回退旧 backendType=="devin" 判定；
  // 同 sessionId 跨连接碰撞时 connectionId 双键归属，connId 未知回退首个 sessionId 匹配
  const quotaCapableOf = (sid?: string, typeFallback?: string, connId?: string) =>
    store.sessions.find((s) => s.sessionId === sid && (!connId || !s.connectionId || s.connectionId === connId))?.caps?.quota ?? (typeFallback === "devin");
  const hasQuotaMember = store.currentRoom
    ? store.currentRoom.members.some(([sid]) => quotaCapableOf(
        sid,
        store.roomMemberModels[sid]?.backendType ?? store.roomMemberModels[sid]?.backend,
        store.roomMemberModels[sid]?.connectionId ?? store.currentRoom?.memberConns?.[sid],
      ))
    : (store.currentSession?.caps?.quota ?? ((store.currentSession?.backendType ?? store.currentSession?.agent) === "devin"));
  const remoteQuotaEntry = Object.entries(store.memberQuotas ?? {}).find(([, q]) => q?.available);
  const effQuota = remoteQuotaEntry?.[1] ?? quota;
  const quotaBackend = remoteQuotaEntry
    ? (store.roomMemberModels[remoteQuotaEntry[0]]?.backendType ?? store.roomMemberModels[remoteQuotaEntry[0]]?.backend
        ?? store.sessions.find((s) => s.sessionId === remoteQuotaEntry[0])?.backendType
        ?? store.sessions.find((s) => s.sessionId === remoteQuotaEntry[0])?.agent ?? "devin")
    : (store.currentSession?.backendType ?? store.currentSession?.agent ?? "devin");
  const quotaParts = effQuota?.available
    ? [
        effQuota.daily ? S.quotaDaily.replace("%s", String(effQuota.daily.usedPercent)) : "",
        effQuota.weekly ? S.quotaWeekly.replace("%s", String(effQuota.weekly.usedPercent)) : "",
      ].filter(Boolean)
    : [];
  const quotaSummary = hasQuotaMember && quotaParts.length > 0 ? `${backendDisplayName(quotaBackend, S)} ${quotaParts.join(" · ")}` : "";

  const searchQuery = inChatSearchQuery.trim();
  const matchPositions = useMemo(() => {
    if (!searchQuery) return [];
    const q = searchQuery.toLowerCase();
    return store.chatItems
      .map((item, i) => (getItemText(item, S).toLowerCase().includes(q) ? i : -1))
      .filter((i) => i >= 0);
  }, [searchQuery, store.chatItems, S]);
  const chatSearchMatchCount = matchPositions.length;
  const currentMatchIndex = chatSearchMatchIndex >= 0 ? matchPositions[chatSearchMatchIndex] : -1;

  const nextMatch = () =>
    setChatSearchMatchIndex((prev) =>
      matchPositions.length > 0 ? (prev + 1) % matchPositions.length : -1
    );
  const prevMatch = () =>
    setChatSearchMatchIndex((prev) =>
      matchPositions.length > 0 ? (prev - 1 + matchPositions.length) % matchPositions.length : -1
    );

  useEffect(() => {
    setChatSearchMatchIndex((prev) => {
      if (matchPositions.length === 0) return -1;
      if (prev < 0 || prev >= matchPositions.length) return 0;
      return prev;
    });
  }, [matchPositions]);

  useLayoutEffect(() => {
    stickyBottomRef.current = true;
    pageAnchorRef.current = null;
    if (scrollTimerRef.current) { clearTimeout(scrollTimerRef.current); scrollTimerRef.current = null; }
    setIsAtBottom(true);
    store.refreshBusy();
  }, [draftScope, store.refreshBusy]);

  useEffect(() => () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
  }, []);

  scopeIdRef.current = draftScope;

  useLayoutEffect(() => {
    const anchor = pageAnchorRef.current;
    if (!anchor || !anchor.el.isConnected) { pageAnchorRef.current = null; return; }
    const el = messagesRef.current;
    if (!el) return;
    const rootTop = el.getBoundingClientRect().top;
    el.scrollTop += (anchor.el.getBoundingClientRect().top - rootTop) - anchor.offset;
    anchor.scrollTop = el.scrollTop;
    if (!store.historyLoading) pageAnchorRef.current = null;
  }, [store.chatItems, store.historyLoading]);

  const followBottom = useCallback(() => {
    if (!stickyBottomRef.current || pageAnchorRef.current) return;
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(followBottom, [store.chatItems, store.historyLoading, draftScope, followBottom]);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined" || !messagesRef.current || !columnRef.current) return;
    const observer = new ResizeObserver(followBottom);
    observer.observe(messagesRef.current);
    observer.observe(columnRef.current);
    return () => observer.disconnect();
  }, [followBottom]);

  useEffect(() => {
    if (chatSearchMatchIndex < 0) return;
    const el = document.querySelector(".chat-messages .message.current-match");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [chatSearchMatchIndex, matchPositions, inChatSearchQuery]);

  // 待你处理聚合：复用 decision.list（pendingDecisions）+ flow.waitingFor=user，不另造事实源
  const attentionDecisions = store.pendingDecisions.filter((d) => d.status === "pending" &&
    (store.currentRoom ? d.roomId === store.currentRoom.roomId :
      !d.roomId && d.sessionId === store.currentSession?.sessionId));
  const attentionTasks =
    store.flow && store.flow.phase !== "done" && store.flow.phase !== "cancelled"
      ? store.flow.tasks.filter((t) => t.waitingFor === "user")
      : [];
  const flowClarify = store.flow?.phase === "awaiting-input" && store.flow.clarificationId ? 1 : 0;
  const flowRetry = !attentionTasks.length && store.flow?.phase === "awaiting-retry" ? 1 : 0;
  const attentionCount = attentionDecisions.length + attentionTasks.length + flowClarify + flowRetry;
  const [attentionHint, setAttentionHint] = useState(false);
  useEffect(() => { setAttentionHint(false); }, [store.currentRoom?.roomId, store.currentSession?.sessionId, store.flow?.flowId, attentionCount, store.chatItems.length]);

  const locateAttention = () => {
    const container = messagesRef.current;
    if (!container) return;
    let el: HTMLElement | null = null;
    if (attentionDecisions.length) {
      const reqId = attentionDecisions[0]!.requestId;
      el = Array.from(container.querySelectorAll<HTMLElement>("[data-decision-id]"))
        .find((n) => n.getAttribute("data-decision-id") === reqId) ?? null;
    }
    if (!el && store.flow && (attentionTasks.length || flowClarify || flowRetry)) {
      el = Array.from(container.querySelectorAll<HTMLElement>(".flow-card[data-flow-id]"))
        .find((n) => n.getAttribute("data-flow-id") === store.flow!.flowId) ?? null;
    }
    if (!el) { setAttentionHint(true); return; }
    setAttentionHint(false);
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  useEffect(() => {
    if (store.jumpToAt == null || store.chatItems.length === 0) return;
    const idx = store.chatItems.findIndex((item) => item.at === store.jumpToAt);
    if (idx < 0) return;
    const q = store.jumpQuery.trim().toLowerCase();
    if (q) {
      const positions = store.chatItems
        .map((item, i) => (getItemText(item, S).toLowerCase().includes(q) ? i : -1))
        .filter((i) => i >= 0);
      setInChatSearchQuery(store.jumpQuery);
      setChatSearchMatchIndex(positions.indexOf(idx));
      setSearchOpen(true);
    }
    const container = messagesRef.current;
    if (!container) return;
    const offset = store.historyLoading ? 1 : 0;
    const el = container.children[idx + offset];
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    store.clearJumpToAt();
  }, [store.jumpToAt, store.chatItems.length, store.historyLoading]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSidePanel((p) => (p === "files" ? null : "files"));
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "f" && !e.shiftKey) {
        e.preventDefault();
        setSearchOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        composerRef.current?.focus();
      }
      if (e.key === "Escape") {
        if (lightbox) {
          e.preventDefault();
          setLightbox(null);
        } else if (sidePanel) {
          e.preventDefault();
          setSidePanel(null);
        } else if (searchOpen) {
          e.preventDefault();
          setSearchOpen(false);
          setInChatSearchQuery("");
          setChatSearchMatchIndex(-1);
        } else if (composerRef.current?.dismissPopup()) {
          e.preventDefault();
        } else {
          e.preventDefault();
          store.backToList();
        }
      }
    };
    document.addEventListener("keydown", onDocKeyDown);
    return () => document.removeEventListener("keydown", onDocKeyDown);
  }, [searchOpen, lightbox, sidePanel, store.backToList]);

  const scrollToBottom = () => {
    stickyBottomRef.current = true;
    pageAnchorRef.current = null;
    setIsAtBottom(true);
    followBottom();
  };

  const capturePageAnchor = () => {
    const el = messagesRef.current;
    if (!el) return;
    const rootRect = el.getBoundingClientRect();
    const rootTop = rootRect.top;
    const rootBottom = rootRect.bottom;
    for (const child of Array.from(el.querySelectorAll(".chat-column > .message"))) {
      const r = child.getBoundingClientRect();
      if (r.height <= 0 || r.bottom <= rootTop + 2 || r.top >= rootBottom - 2) continue;
      pageAnchorRef.current = { el: child, offset: r.top - rootTop, scrollTop: el.scrollTop };
      return;
    }
  };

  const loadEarlier = () => {
    const current = useHubStore.getState();
    if (!current.historyHasMore || current.historyLoading) return;
    capturePageAnchor();
    const method = current.currentRoom ? "room.history" : "session.history";
    const idKey = current.currentRoom ? "roomId" : "sessionId";
    const id = current.currentRoom?.roomId ?? current.currentSession?.sessionId;
    if (id) current.loadMoreHistory(method, idKey, id);
  };

  const onMessagesScroll = useMemo(() => {
    const scopeAtSchedule = scopeIdRef.current;
    return () => {
      const el = messagesRef.current;
      if (el) {
        const atBottomNow = el.scrollHeight - el.clientHeight - el.scrollTop <= 60;
        stickyBottomRef.current = atBottomNow;
        if (pageAnchorRef.current && store.historyLoading && el.scrollTop !== pageAnchorRef.current.scrollTop) capturePageAnchor();
      }
      if (scrollTimerRef.current) return;
      scrollTimerRef.current = setTimeout(() => {
        scrollTimerRef.current = null;
        if (scopeIdRef.current !== scopeAtSchedule) return;
        const elNow = messagesRef.current;
        if (!elNow) return;
        const atBottom = elNow.scrollHeight - elNow.clientHeight - elNow.scrollTop <= 60;
        setIsAtBottom(atBottom);
        if (elNow.scrollTop <= 40) loadEarlier();
      }, 200);
    };
  }, [store.historyLoading, draftScope]);

  const saveBlob = (name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveText = (name: string, text: string) => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    saveBlob(name, blob);
  };

  const handleFilePillClick = useCallback(async (ref: string) => {
    const current = useHubStore.getState();
    const { client, currentRoom: room, currentSession: session } = current;
    const contextId = room?.roomId ?? session?.sessionId;
    if (!client || !contextId) return;
    const scope = draftScopeFor(current);
    const isSession = !room;
    try {
      const params = isSession ? { sessionId: contextId, path: ref } : { roomId: contextId, path: ref };
      const result = (await client.call("file.get", params)) as { text?: string; data?: string; name?: string; mime?: string };
      if (draftScopeFor(useHubStore.getState()) !== scope) return;
      const name = result.name ?? ref.split("/").pop() ?? "download";
      if (typeof result.text === "string") {
        setFilePreview({ name, text: result.text, mime: result.mime ?? "text/plain" });
      } else if (typeof result.data === "string") {
        const bytes = new Uint8Array(
          atob(result.data)
            .split("")
            .map((c) => c.charCodeAt(0)),
        );
        const blob = new Blob([bytes], { type: result.mime ?? "application/octet-stream" });
        saveBlob(name, blob);
      }
      const parent = ref.split("/").slice(0, -1).join("/") || null;
      setFileTreeInitialPath(parent);
      setSidePanel("files");
    } catch {
      try {
        const method = isSession ? "session.file.list" : "room.file.list";
        const params = isSession ? { sessionId: contextId, path: ref } : { roomId: contextId, path: ref };
        await client.call(method, params);
        if (draftScopeFor(useHubStore.getState()) !== scope) return;
        setFileTreeInitialPath(ref);
        setSidePanel("files");
      } catch {}
    }
  }, []);

  // 忙→闲转换时冲刷一条队首 follow-up（逐条发送保证顺序）
  const wasBusyRef = useRef(false);
  useEffect(() => {
    const busy = store.isGenerating();
    if (wasBusyRef.current && !busy) store.flushFollowUp();
    wasBusyRef.current = busy;
  }, [store.busyIds, store.flow?.phase]);

  const artifactCount = store.currentArtifacts?.length ?? 0;
  const eventCount = store.currentEvents?.length ?? 0;
  const flowActive = isRoom && !!store.flow &&
    store.flow.phase !== "done" && store.flow.phase !== "awaiting-retry";
  const flowTaskCount = store.flow?.tasks?.length ?? 0;
  const flowCount = flowTaskCount > 0 ? flowTaskCount : (flowActive ? 1 : 0);
  const blackboardCount = store.blackboard?.length ?? 0;
  const newTotal = store.newCounts.artifact + store.newCounts.event + store.newCounts.blackboard;
  const isContextPanel =
    sidePanel === "flow" || sidePanel === "blackboard" || sidePanel === "artifact" || sidePanel === "event";

  /** 滚动定位到最近一张编排卡并闪一下；找不到（历史未加载等）返回 false */
  const scrollToFlowCard = (): boolean => {
    const root = messagesRef.current;
    if (!root) return false;
    const els = Array.from(root.querySelectorAll<HTMLElement>(".flow-card[data-flow-id]"));
    const want = store.flow?.flowId;
    const el = els.find((e) => e.dataset.flowId === want) ?? (want ? undefined : els[els.length - 1]);
    if (!el) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("flow-card-flash");
    setTimeout(() => el.classList.remove("flow-card-flash"), 1600);
    return true;
  };

  const navTarget = store.missionExecutionTarget;
  const [navTick, setNavTick] = useState(0);
  const navFlowItem = navTarget?.flowId
    ? (store.chatItems.find(
        (it): it is Extract<ChatItem, { kind: "flow" }> =>
          it.kind === "flow" && it.flowId === navTarget.flowId,
      ) ?? null)
    : null;
  const hasExactFlow = !!navFlowItem;
  const navMission = navTarget ? store.missions.find((m) => m.id === navTarget.missionId) : undefined;
  const navSnapRaw = (navMission?.flow ?? null) as (Record<string, unknown> & { flowId?: string; missionId?: string }) | null;
  const navSnapOk =
    navTarget?.flowId != null && navSnapRaw != null &&
    navSnapRaw.flowId === navTarget.flowId &&
    (!navSnapRaw.missionId || navSnapRaw.missionId === navTarget.missionId);
  const navFlowView = navFlowItem
    ? store.flow && (store.flow.flowId ?? "__live") === navFlowItem.flowId
      ? store.flow
      : navFlowItem.snapshot
    : navSnapOk ? (navSnapRaw as FlowView) : null;
  const navTaskFound = !!navTarget?.taskId && !!navFlowView?.tasks?.some(
    (t) => t.id === navTarget.taskId && (navTarget.dispatchedAt == null || t.dispatchedAt === navTarget.dispatchedAt),
  );
  useEffect(() => {
    if (!navTarget?.flowId || navTarget.roomId !== store.currentRoom?.roomId) return;
    if (!hasExactFlow) return;
    if (navTarget.taskId && navTaskFound) return;
    const root = messagesRef.current;
    const el = root
      ? Array.from(root.querySelectorAll<HTMLElement>(".flow-card[data-flow-id]"))
          .find((e) => e.dataset.flowId === navTarget.flowId)
      : undefined;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("flow-card-flash");
    setTimeout(() => el.classList.remove("flow-card-flash"), 1600);
  }, [navTarget?.nonce, hasExactFlow, navTick, store.currentRoom?.roomId]);
  // openMission 定位：focusId 指向本房工单锚卡时滚动到卡并闪一下。
  // 深历史兜底：锚卡未进当前页时自动翻页加载（chatItems 增长后本 effect 重试），
  // 历史穷尽仍无卡（工单删除/锚卡缺失）则诚实提示并清除 focusId——不再静默悬挂
  const focusMissionId = store.missionFocusId;
  useEffect(() => {
    if (!focusMissionId || !store.currentRoom) return;
    const m = store.missions.find((x) => x.id === focusMissionId);
    if (!m || m.roomId !== store.currentRoom.roomId) return;
    const root = messagesRef.current;
    const el = root?.querySelector<HTMLElement>(`[data-mission-id="${CSS.escape(focusMissionId)}"]`);
    if (!el) {
      if (!store.historyLoading && store.chatItems.length > 0) {
        if (store.historyHasMore) {
          void store.loadMoreHistory("room.history", "roomId", store.currentRoom.roomId);
        } else {
          store.openMissionClear();
          useHubStore.setState({ connectError: stringsFor(store.lang).missionNavAnchorMissing });
        }
      }
      return;
    }
    // 解除贴底跟随再跳转：smooth 动画期间 scroll 事件会把 stickyBottom 重置回 true，
    // followBottom（chatItems/resize 触发）随即碾压定位滚动——instant 一跳到位稳定脱离底部
    stickyBottomRef.current = false;
    el.scrollIntoView({ behavior: "auto", block: "center" });
    el.classList.add("flow-card-flash");
    setTimeout(() => el.classList.remove("flow-card-flash"), 1600);
    store.openMissionClear();
  }, [focusMissionId, store.currentRoom?.roomId, store.chatItems.length, store.missions, store.historyLoading, store.historyHasMore, store]);
  const navSnapshot: Extract<ChatItem, { kind: "flow" }> | null =
    navSnapOk
      ? { kind: "flow", flowId: navSnapRaw!.flowId!, snapshot: navSnapRaw as never, author: "" } as Extract<ChatItem, { kind: "flow" }>
      : null;
  const ownerMissionId = store.flow?.missionId
    ?? store.missions.find((m) => m.flowId && m.flowId === store.flow?.flowId && m.roomId === store.currentRoom?.roomId)?.id;

  const openContextPanel = () => {
    if (isContextPanel) {
      setSidePanel(null);
      return;
    }
    if (isRoom && flowCount > 0) {
      if (scrollToFlowCard()) return;
    }
    else if (artifactCount > 0) {
      store.clearNewCounts("artifact");
      setSidePanel("artifact");
    } else if (eventCount > 0) {
      store.clearNewCounts("event");
      setSidePanel("event");
    } else if (isRoom && blackboardCount > 0) {
      store.clearNewCounts("blackboard");
      setSidePanel("blackboard");
    } else setSidePanel("artifact");
  };

  return (
    <div className="chat-screen">
      <div className="chat-header">
        {!searchOpen ? (
          <div className="title-block">
            <div className="chat-title">
              {editingTitle ? (
                <input
                  className="chat-title-input"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitRename();
                    if (e.key === "Escape") {
                      setTitleDraft("");
                      setEditingTitle(false);
                    }
                  }}
                  onBlur={submitRename}
                />
              ) : (
                <span
                  className="chat-title-name"
                  title={S.renameTitle}
                  onClick={() => {
                    setTitleDraft(title);
                    setEditingTitle(true);
                  }}
                >
                  {title}
                </span>
              )}
              {isRoom && <span className="chat-title-count"> ({store.currentRoom?.members.length})</span>}
              {connTag && <span className="chat-title-count"> {S.connTag.replace("%s", connTag)}</span>}
              {isRoom && <MemberPresence />}
            </div>
            {isRoom ? (
              <>
                <div className="chat-meta">
                  {subtitle && <div className="chat-subtitle">{subtitle}</div>}
                  {subModeLabel && (
                    <div className="chat-usage chat-current-mode">
                      {S.modeCurrent.replace("%s", subModeLabel)}
                    </div>
                  )}
                  {quotaSummary && <div className="chat-usage chat-quota">{quotaSummary}</div>}
                </div>
                {contextUsage && <div className="chat-usage">{formatContextUsage(contextUsage, S)}</div>}
                <div className={`chat-usage context-pressure ${contextPressureClass(roomPressureLevel)}`} title={roomPressureTitle}>
                  {roomPressureText}
                  {roomPressureWarning && <span className="pressure-warning"> · {roomPressureWarning}</span>}
                </div>
                {compactionLiveText && (
                  <div className={`chat-usage compaction-live ${liveCompaction?.compaction?.inferred ? "inferred" : ""}`}>
                    {compactionLiveText}
                  </div>
                )}
              </>
            ) : (
              <>
                {subtitle && <div className="chat-subtitle">{subtitle}</div>}
                {sessionGoalBadge && <div className="chat-usage">{sessionGoalBadge}</div>}
                {contextUsage && <div className="chat-usage">{formatContextUsage(contextUsage, S)}</div>}
                {compactionLiveText && (
                  <div className={`chat-usage compaction-live ${liveCompaction?.compaction?.inferred ? "inferred" : ""}`}>
                    {compactionLiveText}
                  </div>
                )}
                {quotaSummary && <div className="chat-usage">{quotaSummary}</div>}
              </>
            )}
            {attentionCount > 0 && (
              <>
              {attentionHint && <span className="send-status-hint">{S.attentionUnavailable}</span>}
              <button className="attention-chip" onClick={locateAttention}>
                {S.attentionEntryFmt.replace("%d", String(attentionCount))}
              </button>
              </>
            )}
          </div>
        ) : (
          <div className="chat-search-bar">
            <input
              ref={searchInputRef}
              value={inChatSearchQuery}
              onChange={(e) => setInChatSearchQuery(e.currentTarget.value)}
              placeholder={S.searchPlaceholder}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.shiftKey) {
                  e.preventDefault();
                  prevMatch();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  nextMatch();
                }
                if (e.key === "Escape") {
                  setSearchOpen(false);
                  setInChatSearchQuery("");
                  setChatSearchMatchIndex(-1);
                }
              }}
            />
            <span className="chat-search-count">
              {chatSearchMatchCount > 0 ? `${chatSearchMatchIndex + 1} / ${chatSearchMatchCount}` : "0"}
            </span>
            <button className="icon-btn" onClick={prevMatch} disabled={chatSearchMatchCount === 0} title={S.prevMatchTitle}>
              <ChevronUp size={14} />
            </button>
            <button className="icon-btn" onClick={nextMatch} disabled={chatSearchMatchCount === 0} title={S.nextMatchTitle}>
              <ChevronDown size={14} />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                setSearchOpen(false);
                setInChatSearchQuery("");
                setChatSearchMatchIndex(-1);
              }}
              title={S.closeEscTitle}
            >
              <X size={14} />
            </button>
          </div>
        )}
        {!searchOpen && (
          <>
            <button className="icon-btn" onClick={() => setExportOpen(true)} title={S.exportTitle} aria-label={S.exportTitle}>
              <Download size={15} />
            </button>
            <button className="icon-btn" onClick={() => setSearchOpen(true)} title={S.searchChatTitle}>
              <Search size={15} />
            </button>
            <button
              className={`icon-btn ${sidePanel === "files" ? "active" : ""}`}
              onClick={() => setSidePanel(sidePanel === "files" ? null : "files")}
              title={S.filesPanelTitle}
            >
              <FolderTree size={15} />
            </button>
            <button
              className={`icon-btn ${isContextPanel ? "active" : ""}`}
              onClick={openContextPanel}
              title={S.contextPanelTitle}
            >
              <Activity size={15} />
              {newTotal > 0 && !isContextPanel && <span className="new-badge">{newTotal > 99 ? "99+" : newTotal}</span>}
            </button>
            <button className="secondary model-btn" onClick={() => void store.showModelPickerDialog()} title={S.switchModelTitle}>
              <Cpu size={13} />
              <span>{isRoom ? S.memberModelsLabel : (store.modelCurrent || S.modelFallback)}</span>
            </button>
            {store.currentRoom && (
              <button
                className="icon-btn"
                title={S.editRoomTitle}
                aria-label={S.editRoomTitle}
                onClick={() => store.openEditRoomDialog(store.currentRoom!)}
              >
                <Ellipsis size={15} />
              </button>
            )}
          </>
        )}
      </div>

      <div className="chat-body">
        <div className="chat-main">
      {isRoom && store.flow && store.flow.phase !== "done" && store.flow.phase !== "cancelled" && (
        <FlowStrip flow={store.flow} onLocate={scrollToFlowCard} />
      )}
      {isRoom && ownerMissionId && (
        <div className="mission-owner-bar">
          <span className="mission-owner-label">{S.missionOwnerLabel}</span>
          <button className="mission-owner-btn" onClick={() => store.openMission(ownerMissionId)}>
            {S.backToMission}
          </button>
        </div>
      )}


          {(store.outboxError || store.linkDown || store.outboxPending > 0 || (store.client?.isConnected && !store.deliveryReady)) && (
            <div className="conn-status">
              {store.client?.isConnected && !store.deliveryReady
                ? (store.connectError ? S.recoveryFailedRetry : S.recoveryInProgress)
                : store.linkDown ? S.connReconnecting : ""}
              {store.outboxError ? (
                <span className="send-status-hint">{
                  store.outboxError === "corrupt" ? S.outboxCorrupt :
                  store.outboxError === "storage" ? S.outboxStorageFailed :
                  store.outboxError === "full" ? S.outboxFull :
                  store.outboxError === "attachments" ? S.attachmentOffline :
                  store.outboxError === "upgrade" ? S.attachmentUpgrade :
                  store.outboxError === "unsupported" ? S.offlineUnsupported : S.outboxUnavailable
                }</span>
              ) : null}
              {store.client?.isConnected && !store.deliveryReady && store.connectError ? (
                <button className="link" onClick={() => { void store.reconnectRecovery().catch(() => useHubStore.setState({ connectError: S.recoveryFailed })); }}>{S.recoveryFailedRetry}</button>
              ) : null}
              {store.outboxPending > 0
                ? `${store.linkDown ? " · " : ""}${S.outboxPendingFmt.replace("%d", String(store.outboxPending))}`
                : ""}
            </div>
          )}
          <OutboxPanel />
          <div ref={messagesRef} className="chat-messages" onScroll={onMessagesScroll}>
            <div ref={columnRef} className="chat-column">
              {isRoom && navTarget && navTarget.roomId === store.currentRoom?.roomId && (
                navTarget.flowId == null ? (
                  <div className="mission-nav-hint">{S.missionNavNoFlow}</div>
                ) : !hasExactFlow ? (
                  navSnapshot ? (
                    <div className="mission-nav-snapshot">
                      <div className="mission-nav-tag">{S.missionSnapshotTag}</div>
                      <FlowCard item={navSnapshot} currentMatchClass="" />
                      {navTarget.taskId != null && !navTaskFound && (
                        <div className="mission-nav-hint mission-nav-missing">{S.missionNavMissingFlow}</div>
                      )}
                    </div>
                  ) : (
                    <div className="mission-nav-hint mission-nav-missing">
                      {S.missionNavMissingFlow}
                      <button
                        className="mission-nav-retry"
                        onClick={() => {
                          void store.retryMissionLocation();
                          setNavTick((n) => n + 1);
                        }}
                      >
                        {S.missionNavRetry}
                      </button>
                    </div>
                  )
                ) : navTarget.taskId && !navTaskFound ? (
                  <div className="mission-nav-hint mission-nav-missing">{S.missionNavMissingFlow}</div>
                ) : null
              )}
              {store.historyHasMore && !store.historyLoading && (
                <button type="button" className="load-earlier" onClick={loadEarlier}>
                  {S.loadEarlierHistory}
                </button>
              )}
              {store.historyLoading && (
                <div className="history-loading">{S.loadMoreHistory}</div>
              )}
              <ChatRows
                key={draftScope}
                items={store.chatItems}
                strings={S}
                showAuthor={isRoom}
                hostName={hostName}
                quote={store.quote}
                thoughtOpen={showThought}
                highlight={inChatSearchQuery}
                currentMatchIndex={currentMatchIndex}
                onToggleThought={toggleThought}
                onImageClick={handleImageClick}
                onFilePillClick={handleFilePillClick}
              />
            </div>
            {!isAtBottom && (
              <button
                className="scroll-to-bottom"
                onClick={scrollToBottom}
                title={S.backToBottom}
                type="button"
              >
                <ArrowDown size={15} />
              </button>
            )}
          </div>

          {draftScope && <ModelQuickBar />}
          {draftScope && <Composer key={draftScope} scope={draftScope} actionsRef={composerRef} onImageClick={handleImageClick} />}
        </div>

        {sidePanel && (
          <aside className="chat-side">
            <div className="chat-side-tabs">
              <button
                className={`icon-btn ${sidePanel === "files" ? "active" : ""}`}
                title={S.projectFiles}
                onClick={() => setSidePanel("files")}
              >
                <FolderTree size={14} />
              </button>
              {isRoom && (
                <>
                  <button
                    className={`icon-btn ${sidePanel === "flow" ? "active" : ""}`}
                    title={S.flowCountFmt.replace("%s", String(flowCount))}
                    disabled={flowCount === 0 && sidePanel !== "flow"}
                    onClick={() => {
                      scrollToFlowCard();
                    }}
                  >
                    <ListTodo size={14} />
                  </button>
                  <button
                    className={`icon-btn ${sidePanel === "blackboard" ? "active" : ""}`}
                    title={S.blackboardCountFmt.replace("%s", String(blackboardCount))}
                    disabled={blackboardCount === 0 && sidePanel !== "blackboard"}
                    onClick={() => {
                      store.clearNewCounts("blackboard");
                      setSidePanel("blackboard");
                    }}
                  >
                    <NotebookText size={14} />
                    {store.newCounts.blackboard > 0 && sidePanel !== "blackboard" && (
                      <span className="new-badge">{store.newCounts.blackboard > 99 ? "99+" : store.newCounts.blackboard}</span>
                    )}
                  </button>
                </>
              )}
              <button
                className={`icon-btn ${sidePanel === "artifact" ? "active" : ""}`}
                title={S.artifactCountFmt.replace("%s", String(artifactCount))}
                disabled={artifactCount === 0 && sidePanel !== "artifact"}
                onClick={() => {
                  store.clearNewCounts("artifact");
                  setSidePanel("artifact");
                }}
              >
                <Package size={14} />
                {store.newCounts.artifact > 0 && sidePanel !== "artifact" && (
                  <span className="new-badge">{store.newCounts.artifact > 99 ? "99+" : store.newCounts.artifact}</span>
                )}
              </button>
              <button
                className={`icon-btn ${sidePanel === "event" ? "active" : ""}`}
                title={S.eventCountFmt.replace("%s", String(eventCount))}
                disabled={eventCount === 0 && sidePanel !== "event"}
                onClick={() => {
                  store.clearNewCounts("event");
                  setSidePanel("event");
                }}
              >
                <Zap size={14} />
                {store.newCounts.event > 0 && sidePanel !== "event" && (
                  <span className="new-badge">{store.newCounts.event > 99 ? "99+" : store.newCounts.event}</span>
                )}
              </button>
              <span className="spacer" />
              <button className="icon-btn" onClick={() => setSidePanel(null)} title={S.closePanelTitle}>
                <X size={14} />
              </button>
            </div>
            <div className="chat-side-body">
              {sidePanel === "files" && store.currentRoom && (
                <FileTreePanel
                  contextId={store.currentRoom.roomId}
                  isSession={false}
                  onClose={() => setSidePanel(null)}
                  initialPath={fileTreeInitialPath}
                  onQuote={(filePath) => {
                    setSidePanel(null);
                    composerRef.current?.insertFile(filePath.replace(/\/$/, ""));
                  }}
                  onPreview={(file) => setFilePreview(file)}
                />
              )}
              {sidePanel === "files" && !store.currentRoom && store.currentSession && (
                <FileTreePanel
                  contextId={store.currentSession.sessionId}
                  isSession
                  onClose={() => setSidePanel(null)}
                  initialPath={fileTreeInitialPath}
                  onQuote={(filePath) => {
                    setSidePanel(null);
                    composerRef.current?.insertFile(filePath.replace(/\/$/, ""));
                  }}
                  onPreview={(file) => setFilePreview(file)}
                />
              )}
              {sidePanel === "blackboard" && <BlackboardPanel blackboard={store.blackboard} />}
              {sidePanel === "artifact" && <ArtifactPanel artifacts={store.currentArtifacts ?? []} minimal />}
              {sidePanel === "event" && <EventPanel events={store.currentEvents ?? []} minimal />}
            </div>
          </aside>
        )}
      </div>

      {exportOpen && (store.currentRoom || store.currentSession) && (
        <HistoryExportDialog
          key={`${store.currentRoom ? "room" : "session"}:${store.currentRoom?.roomId ?? store.currentSession!.sessionId}`}
          scope={store.currentRoom ? "room" : "session"}
          targetId={store.currentRoom?.roomId ?? store.currentSession!.sessionId}
          targetName={title}
          saveText={saveText}
          onClose={() => setExportOpen(false)}
        />
      )}

      {filePreview && (
        <div className="dialog-backdrop" onClick={() => setFilePreview(null)}>
          <div className="dialog file-preview" onClick={(e) => e.stopPropagation()}>
            <h4>{filePreview.name}</h4>
            {filePreview.text != null ? (
              <pre>{filePreview.text}</pre>
            ) : filePreview.data && filePreview.mime?.startsWith("image/") ? (
              <img
                src={`data:${filePreview.mime};base64,${filePreview.data}`}
                alt={filePreview.name}
                style={{ maxWidth: "100%", maxHeight: "60vh", objectFit: "contain" }}
              />
            ) : (
              <div className="subtitle">{S.binaryFileLabel}</div>
            )}
            <div className="form-row" style={{ justifyContent: "flex-end" }}>
              <button onClick={() => setFilePreview(null)}>{S.close}</button>
              {filePreview.text != null && (
                <button onClick={() => navigator.clipboard.writeText(filePreview.text ?? "").catch(() => {})}>{S.copy}</button>
              )}
              <button
                onClick={() => {
                  if (filePreview.data) {
                    const bytes = new Uint8Array(
                      atob(filePreview.data)
                        .split("")
                        .map((c) => c.charCodeAt(0)),
                    );
                    const blob = new Blob([bytes], { type: filePreview.mime ?? "application/octet-stream" });
                    saveBlob(filePreview.name, blob);
                  } else if (filePreview.text != null) {
                    saveText(filePreview.name, filePreview.text);
                  }
                }}
              >
                {S.saveLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {store.showModelPicker && <ModelPicker />}

      {lightbox && (
        <div className="image-lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox.src} alt={lightbox.name} onClick={(e) => e.stopPropagation()} />
          <button className="lightbox-close" onClick={() => setLightbox(null)}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

const EMPTY_DRAFT: Draft = { text: "", start: 0, end: 0, attachments: [] };

function readAttachment(file: File, name: string, mimeType: string, signal: AbortSignal): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.addEventListener("abort", abort, { once: true });
    reader.onloadend = () => signal.removeEventListener("abort", abort);
    reader.onload = () => resolve({ mimeType, base64: String(reader.result ?? "").split(",")[1] ?? "", name });
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(signal.reason);
    reader.readAsDataURL(file);
  });
}

const Composer = memo(function Composer({ scope, actionsRef, onImageClick }: {
  scope: string;
  actionsRef: RefObject<ComposerActions | null>;
  onImageClick: (src: string, name?: string) => void;
}) {
  const store = useHubStore(useShallow((s) => ({
    lang: s.lang, currentRoom: s.currentRoom, currentSession: s.currentSession, flow: s.flow,
    currentArtifacts: s.currentArtifacts, client: s.client, fileRefToInsert: s.fileRefToInsert,
    clearFileRef: s.clearFileRef, slashCommands: s.slashCommands, sessionName: s.sessionName,
    quote: s.quote, setQuote: s.setQuote, followUps: s.followUps, removeFollowUp: s.removeFollowUp,
    generating: s.isGenerating(), stopCurrent: s.stopCurrent, sendKey: s.sendKey,
    missionSupported: s.missionSupported, promoteToMission: s.promoteToMission,
    defaultCommands: s.defaultCommands, customCommands: s.customCommands,
    addCommand: s.addCommand, removeCommand: s.removeCommand, skills: s.skills,
  })));
  const S = stringsFor(store.lang);
  const attachmentLimits = S.attachmentLimitsFmt.replace("%count", String(ATTACHMENT_COUNT))
    .replace("%file", String(ATTACHMENT_FILE_MIB)).replace("%total", String(ATTACHMENT_TOTAL_MIB));
  const isRoom = !!store.currentRoom;
  const flowActive = isRoom && !!store.flow &&
    store.flow.phase !== "done" && store.flow.phase !== "awaiting-retry";
  const [helpOpen, setHelpOpen] = useState<Set<string>>(new Set());
  const [initialDraft] = useState(() => drafts.read(scope) ?? EMPTY_DRAFT);
  const currentDraft = useRef(initialDraft);
  /** 历史回溯浏览态：进入时暂存原草稿，浏览期只改内存输入不写 drafts 持久化 */
  const historyNav = useRef<{ list: string[]; index: number; active: boolean; saved: Draft } | null>(null);
  const [input, setText] = useState(initialDraft.text);
  const [attachments, setAttachments] = useState(initialDraft.attachments);
  const [readingFiles, setReadingFiles] = useState(0);
  const [rejectedFiles, setRejectedFiles] = useState<string[]>([]);
  const [oversizedFiles, setOversizedFiles] = useState<string[]>([]);
  const [nativePasteFailed, setNativePasteFailed] = useState(false);
  const draftStorageFailed = useSyncExternalStore(drafts.subscribeStorage, drafts.storageFailed);
  const pendingFiles = useRef(0);
  const fileQueue = useRef(Promise.resolve());
  const fileReads = useRef<AbortController | null>(null);
  const nativePastePending = useRef(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(true);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [fileRef, setFileRef] = useState<{
    query: { at: number; q: string; dir: string; filter: string };
    candidates: (FileTreeRoot | FileTreeNode)[];
    loading: boolean;
  } | null>(null);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [replyHelp, setReplyHelp] = useState<{ helpId: string; name: string; taskId: string; question: string } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const dropZone = useRef<HTMLDivElement>(null);
  const handleNativeDrop = useRef<(paths: string[]) => void>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    fileReads.current = controller;
    drafts.touch(scope);
    return () => {
      controller.abort();
      fileReads.current = null;
      drafts.flush();
    };
  }, [scope]);

  useEffect(() => {
    if (!isTauri() || !navigator.userAgent.includes("Linux")) return;
    const nativeWindow = getCurrentWindow();
    let disposed = false;
    const unlisten: (() => void)[] = [];
    const track = (listener: Promise<() => void>) => void listener.then((stop) => {
      if (disposed) stop(); else unlisten.push(stop);
    }, () => {});
    void nativeWindow.scaleFactor().then((gtkScale) => {
      if (disposed) return;
      track(nativeWindow.onScaleChanged(({ payload }) => { gtkScale = payload.scaleFactor; }));
      track(nativeWindow.onDragDropEvent(({ payload }) => {
        if (disposed) return;
        if (payload.type === "leave") { setDropActive(false); return; }
        const bounds = dropZone.current?.getBoundingClientRect();
        // Wry forwards GTK widget coordinates without converting them to physical pixels.
        const inZone = !!bounds && isNativeDropInZone(payload.position, bounds, window.devicePixelRatio, gtkScale);
        setDropActive(payload.type !== "drop" && inZone);
        if (payload.type === "drop" && inZone) handleNativeDrop.current?.(payload.paths);
      }));
    }, () => {});
    return () => { disposed = true; unlisten.forEach((stop) => stop()); };
  }, [scope]);

  const writeDraft = useCallback((next: Draft) => {
    currentDraft.current = next;
    drafts.write(scope, next);
  }, [scope]);

  const setInput = useCallback((value: string | ((prev: string) => string), selection?: [number, number]) => {
    historyNav.current = null;
    const prev = currentDraft.current;
    const text = (typeof value === "string" ? value : value(prev.text)).slice(0, DRAFT_TEXT_LIMIT);
    const [start, end] = selection ?? [text.length, text.length];
    writeDraft({ ...prev, text, start, end });
    setText(text);
    if (prev.text === text) inputRef.current?.setSelectionRange(start, end);
  }, [writeDraft]);

  const rememberCaret = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    // 浏览历史期间不回写草稿（否则会把召回的旧消息覆盖进持久化草稿）
    if (historyNav.current?.active) return;
    const prev = currentDraft.current;
    const { value, selectionStart: start, selectionEnd: end } = e.currentTarget;
    if (value === prev.text && (start !== prev.start || end !== prev.end)) {
      writeDraft({ ...prev, start, end });
    }
  };

  /** 历史回溯候选：一次性取 store 快照（不订阅 chatItems，避免流式重渲染）；搜索上下文用 historyCache 重建 key */
  const recallCandidates = () => {
    const st = useHubStore.getState();
    const key = st.currentRoom
      ? `room:${st.currentRoom.roomId}`
      : st.currentSession
        ? `session:${st.currentSession.sessionId}`
        : "";
    const items = st.historySearchContext ? (key ? st.historyCache[key] ?? [] : []) : st.chatItems;
    return recallableTexts(items);
  };

  /** 浏览历史时只替换内存中的输入文本，不写 drafts 持久化（光标由既有 useLayoutEffect 对齐） */
  const applyRecallText = (text: string) => {
    const prev = currentDraft.current;
    currentDraft.current = { ...prev, text, start: text.length, end: text.length };
    setText(text);
    if (prev.text === text) inputRef.current?.setSelectionRange(text.length, text.length);
  };

  const exitHistoryNav = (saved: Draft) => {
    historyNav.current = null;
    currentDraft.current = saved;
    setText(saved.text);
    drafts.write(scope, saved);
  };

  const changeAttachments = (next: Attachment[]) => {
    writeDraft({ ...currentDraft.current, attachments: next });
    setAttachments(next);
  };

  useEffect(() => {
    const fileRef = useHubStore.getState().fileRefToInsert;
    if (!fileRef || draftScopeFor(useHubStore.getState()) !== scope) return;
    setInput((prev) => `${prev}${fileRef}`);
    store.clearFileRef();
    inputRef.current?.focus();
  }, [scope, setInput, store.fileRefToInsert, store.clearFileRef]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    const { start, end } = currentDraft.current;
    if (el.selectionStart !== start || el.selectionEnd !== end) el.setSelectionRange(start, end);
  }, [input]);

  const mention = useMemo(() => {
    const at = input.lastIndexOf("@");
    if (at < 0 || !store.currentRoom) return null;
    const q = input.slice(at + 1).split(/\s/)[0];
    if (!q) return null;
    const members = store.currentRoom.members.filter((m) =>
      m[1].toLowerCase().startsWith(q.toLowerCase()),
    );
    // 集合别名候选：内置 @all/@全员 + 房间自定义别名（hub 侧单层展开）
    const aliasList = [
      "all",
      "全员",
      ...Object.keys(store.currentRoom.aliases ?? {}),
    ]
      .filter((n) => n.toLowerCase().startsWith(q.toLowerCase()))
      .map((name) => ({
        name,
        count: name === "all" || name === "全员"
          ? store.currentRoom!.members.length
          : (store.currentRoom!.aliases?.[name]?.length ?? 0),
      }));
    if (members.length || aliasList.length) return { at, kind: "member" as const, members, aliases: aliasList };
    const artifacts = (store.currentArtifacts ?? []).filter((a) =>
      a.id.toLowerCase().startsWith(q.toLowerCase()) ||
      (a.alias && a.alias.toLowerCase().startsWith(q.toLowerCase())) ||
      (a.path && a.path.toLowerCase().includes(q.toLowerCase())) ||
      a.summary.toLowerCase().includes(q.toLowerCase()),
    );
    return artifacts.length ? { at, kind: "artifact" as const, artifacts } : null;
  }, [input, store.currentRoom, store.currentArtifacts]);

  const slash = useMemo(() => {
    if (!input.startsWith("/") || /\s/.test(input)) return null;
    const q = input.slice(1).toLowerCase();
    return store.slashCommands.filter((c) => c.name.toLowerCase().startsWith(q));
  }, [input, store.slashCommands]);

  const fileRefQuery = useMemo(() => {
    const hash = input.lastIndexOf("#");
    if (hash < 0) return null;
    const after = input.slice(hash + 1);
    const stopRe = /[\s，,;；。!！?？\)\]\n]/;
    const stop = after.search(stopRe);
    const q = stop >= 0 ? after.slice(0, stop) : after;
    if (!q) return { at: hash, q: "", dir: "", filter: "" };
    const slash = q.lastIndexOf("/");
    if (slash < 0) return { at: hash, q, dir: "", filter: q };
    if (q.endsWith("/")) return { at: hash, q, dir: q, filter: "" };
    return { at: hash, q, dir: q.slice(0, slash + 1), filter: q.slice(slash + 1) };
  }, [input]);

  useEffect(() => {
    if (!fileRefQuery) {
      setFileRef(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const client = store.client;
      const room = store.currentRoom;
      const session = store.currentSession;
      const contextId = room?.roomId ?? session?.sessionId;
      if (!client || !contextId) {
        if (!cancelled) setFileRef({ query: fileRefQuery, candidates: [], loading: false });
        return;
      }
      const isSession = !room;
      const { dir, filter } = fileRefQuery;
      const listDir = dir.replace(/\/$/, "");
      if (!cancelled) setFileRef({ query: fileRefQuery, candidates: [], loading: true });
      try {
        let candidates: (FileTreeRoot | FileTreeNode)[] = [];
        if (listDir) {
          const method = isSession ? "session.file.list" : "room.file.list";
          const params = isSession ? { sessionId: contextId, path: listDir } : { roomId: contextId, path: listDir };
          const result = (await client.call(method, params)) as { nodes?: FileTreeNode[] };
          candidates = result.nodes ?? [];
        } else {
          const method = isSession ? "session.file.roots" : "room.file.roots";
          const params = isSession ? { sessionId: contextId } : { roomId: contextId };
          const result = (await client.call(method, params)) as { roots?: FileTreeRoot[] };
          candidates = result.roots ?? [];
        }
        const f = filter.toLowerCase();
        const filtered = f
          ? candidates.filter((n) => n.name.toLowerCase().startsWith(f) || n.name.toLowerCase().includes(f))
          : candidates;
        if (!cancelled) setFileRef({ query: fileRefQuery, candidates: filtered, loading: false });
      } catch {
        if (!cancelled) setFileRef({ query: fileRefQuery, candidates: [], loading: false });
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [fileRefQuery, store.client, store.currentRoom, store.currentSession]);

  const insertMention = (name: string) => {
    if (!mention) return;
    const before = input.slice(0, mention.at);
    setInput(`${before}@${name} `);
    inputRef.current?.focus();
  };

  const insertArtifactMention = (artifact: ArtifactInfo) => {
    if (!mention || mention.kind !== "artifact") return;
    const before = input.slice(0, mention.at);
    setInput(`${before}@${artifact.alias ?? artifact.id} `);
    inputRef.current?.focus();
  };

  const insertSlash = (name: string) => {
    setInput(`/${name} `);
    inputRef.current?.focus();
  };

  const insertFileRef = (candidate: FileTreeRoot | FileTreeNode) => {
    if (!fileRef?.query) return;
    const { at, q } = fileRef.query;
    const before = input.slice(0, at);
    const after = input.slice(at + 1 + q.length);
    const isDir = (candidate as FileTreeNode).kind === "dir";
    const path = candidate.path + (isDir ? "/" : "");
    if (isDir) {
      setInput(`${before}#${path}${after}`);
      setSuggestOpen(true);
    } else {
      setInput(`${before}#${path} ${after}`);
      setSuggestOpen(false);
    }
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (mention || (slash && slash.length > 0) || (fileRef && fileRef.candidates.length > 0)) {
      setSuggestOpen(true);
      setSuggestIndex(0);
    }
  }, [mention, slash, fileRef]);

  // 点击弹窗外任意位置收起建议菜单（输入变化时由上面的 effect 重新打开）
  useEffect(() => {
    if (!suggestOpen) return;
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".suggest-popup")) return;
      setSuggestOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [suggestOpen]);

  const insertCommand = (text: string) => {
    setInput(text);
    setCmdOpen(false);
    inputRef.current?.focus();
  };

  const send = () => {
    const current = useHubStore.getState();
    if (draftScopeFor(current) !== scope || pendingFiles.current) return;
    const { text: raw, attachments: atts } = currentDraft.current;
    const text = raw.trim();
    if (!text && !atts.length) return;
    const replyTo = replyHelp?.helpId;
    const queued = current.deliveryReady && current.isGenerating() && !flowActive &&
      !text.startsWith("/") && !(isRoom && isLiveRoomControl(text, replyTo));
    const accepted = drafts.acceptSend(scope, () => {
      if (!queued) {
        return isRoom
          ? current.sendRoomMessage(text, { replyTo, atts })
          : current.sendPrompt(text, undefined, atts);
      }
      if (atts.length) useHubStore.setState({ pendingAttachments: atts });
      try {
        current.queueFollowUp(text, replyTo);
        return useHubStore.getState().followUps.length > current.followUps.length;
      } finally {
        if (atts.length && useHubStore.getState().pendingAttachments === atts) current.clearAttachments();
      }
    });
    if (!accepted) return;
    historyNav.current = null;
    currentDraft.current = EMPTY_DRAFT;
    setText("");
    setAttachments(EMPTY_DRAFT.attachments);
    setReplyHelp(null);
    setRejectedFiles([]);
    setOversizedFiles([]);
  };

  const onPickAttachments = () => fileInputRef.current?.click();

  const handleFileSelect = useCallback((path: string) => {
    if (draftScopeFor(useHubStore.getState()) !== scope) return;
    setInput(prev => `${prev}#${path} `);
    inputRef.current?.focus();
  }, [scope, setInput]);

  const hasSuggestions = !!(mention || slash?.length || fileRef?.candidates.length);
  useImperativeHandle(actionsRef, () => ({
    focus: () => inputRef.current?.focus(),
    insertFile: handleFileSelect,
    dismissPopup() {
      if (suggestOpen && hasSuggestions) { setSuggestOpen(false); return true; }
      if (cmdOpen) { setCmdOpen(false); return true; }
      return false;
    },
  }), [actionsRef, cmdOpen, handleFileSelect, hasSuggestions, suggestOpen]);

  const compressImageIfUseful = (f: File, maxBytes: number, signal: AbortSignal): Promise<File | null> => {
    if (!f.type.startsWith("image/") || f.type === "image/gif" || f.type === "image/svg+xml") return Promise.resolve(null);
    if (signal.aborted || maxBytes < 1 || f.size <= Math.min(2 * 1024 * 1024, maxBytes)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const url = URL.createObjectURL(f);
      const img = new Image();
      const finish = (result: File | null) => {
        signal.removeEventListener("abort", abort);
        URL.revokeObjectURL(url);
        resolve(result);
      };
      const abort = () => {
        img.onload = img.onerror = null;
        img.removeAttribute("src");
        finish(null);
      };
      signal.addEventListener("abort", abort, { once: true });
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const longEdge = Math.max(img.naturalWidth, img.naturalHeight);
        const firstEdge = Math.min(2048, longEdge);
        const probeWidth = Math.max(1, Math.round(img.naturalWidth * firstEdge / longEdge));
        const probeHeight = Math.max(1, Math.round(img.naturalHeight * firstEdge / longEdge));
        let preserveAlpha = true;
        try {
          canvas.width = probeWidth;
          canvas.height = probeHeight;
          const probe = canvas.getContext("2d", { willReadFrequently: true });
          if (!probe) { finish(null); return; }
          probe.drawImage(img, 0, 0, probeWidth, probeHeight);
          preserveAlpha = hasTransparentPixels(probe.getImageData(0, 0, probeWidth, probeHeight).data);
        } catch {}
        void encodeAttachmentImage(img.naturalWidth, img.naturalHeight, Math.min(maxBytes, 2 * 1024 * 1024), signal,
          (width, height, mime, quality) => new Promise((resolveBlob) => {
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) { resolveBlob(null); return; }
            if (mime === "image/jpeg") {
              ctx.fillStyle = "#fff";
              ctx.fillRect(0, 0, width, height);
            }
            ctx.drawImage(img, 0, 0, width, height);
            canvas.toBlob(resolveBlob, mime, quality);
          }), preserveAlpha).then((blob) => {
          if (!blob || blob.size >= f.size) { finish(null); return; }
          const ext = blob.type === "image/jpeg" ? "jpg" : blob.type.slice("image/".length);
          finish(new File([blob], `${f.name.replace(/\.[^.]+$/, "")}.${ext}`, { type: blob.type }));
        }, () => finish(null));
      };
      img.onerror = () => finish(null);
      img.src = url;
    });
  };

  // 统一附件入口：file input / 粘贴 / 拖拽共用同一校验+压缩+入列管线
  const ingestFiles = (files: Iterable<File>) => {
    const signal = fileReads.current?.signal;
    const isCurrent = () => draftScopeFor(useHubStore.getState()) === scope;
    if (!signal || signal.aborted || !isCurrent()) return;
    const { accepted, rejected } = selectAttachmentFiles(files,
      currentDraft.current.attachments.length + pendingFiles.current, attachmentMime);
    setRejectedFiles(rejected.slice(0, 8));
    setOversizedFiles([]);
    if (!accepted.length) return;
    pendingFiles.current += accepted.length;
    setReadingFiles(pendingFiles.current);
    fileQueue.current = fileQueue.current.then(async () => {
      let remaining = accepted.length;
      const usedBytes = () => currentDraft.current.attachments.reduce((sum, attachment) => sum + attachmentBytes(attachment), 0);
      const oversized = new Set<File>();
      try {
        await readAttachmentBatch(accepted, signal, async (file, readSignal) => {
          const mimeType = attachmentMime(file);
          const normalized = file.type === mimeType ? file : new File([file], file.name, { type: mimeType });
          const budget = attachmentSendBudget(usedBytes());
          const ready = await compressImageIfUseful(normalized, budget, readSignal) ?? normalized;
          if (ready.size > budget) { oversized.add(file); return; }
          return readAttachment(ready, ready.name, ready.type, readSignal);
        }, (file, attachment) => {
          pendingFiles.current--;
          remaining--;
          if (attachment) changeAttachments([...currentDraft.current.attachments, attachment]);
          else if (oversized.has(file)) setOversizedFiles((prev) => [...prev, file.name].slice(0, 8));
          else setRejectedFiles((prev) => [...prev, file.name].slice(0, 8));
          setReadingFiles(pendingFiles.current);
        }, usedBytes, isCurrent);
      } finally {
        pendingFiles.current -= remaining;
        if (!signal.aborted && isCurrent()) setReadingFiles(pendingFiles.current);
      }
    });
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) ingestFiles(e.target.files);
    e.target.value = "";
  };

  handleNativeDrop.current = (paths) => {
    const signal = fileReads.current?.signal;
    const isCurrent = () => !signal?.aborted && draftScopeFor(useHubStore.getState()) === scope;
    if (!signal || !isCurrent()) return;
    const available = Math.max(0, ATTACHMENT_COUNT - currentDraft.current.attachments.length - pendingFiles.current);
    const rejected: string[] = [];
    const candidates: { path: string; name: string; mime: string }[] = [];
    for (const path of paths) {
      const name = attachmentName(path);
      const mime = attachmentMime({ name, type: "" });
      if (candidates.length < available && mime) candidates.push({ path, name, mime });
      else if (rejected.length < 8) rejected.push(name);
    }
    pendingFiles.current += candidates.length;
    setReadingFiles(pendingFiles.current);
    void (async () => {
      const files: File[] = [];
      for (const { path, name, mime } of candidates) {
        if (!isCurrent()) break;
        try {
          const bytes = await invoke<ArrayBuffer>("read_dropped_attachment", { path, image: mime.startsWith("image/") });
          files.push(new File([bytes], name, { type: mime }));
        } catch { rejected.push(name); }
      }
      pendingFiles.current -= candidates.length;
      if (!isCurrent()) return;
      setReadingFiles(pendingFiles.current);
      ingestFiles(files);
      if (rejected.length) setRejectedFiles((prev) => [...prev, ...rejected].slice(0, 8));
    })();
  };

  // 粘贴附件：clipboardData 含文件项时接管（纯文本粘贴不受影响走默认行为）
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = filesFromClipboard(e.clipboardData ?? {});
    setNativePasteFailed(false);
    const readable = files.filter((file) => file.size > 0);
    if (readable.length) {
      e.preventDefault();
      ingestFiles(files);
      return;
    }
    if (!shouldReadNativePaste(e.isTrusted, isTauri(), readable.length, e.clipboardData?.getData("text/plain") ?? "")) {
      if (files.length) ingestFiles(files);
      return;
    }
    e.preventDefault();
    const signal = fileReads.current?.signal;
    const isCurrent = () => !signal?.aborted && draftScopeFor(useHubStore.getState()) === scope;
    if (!signal || !isCurrent() || nativePastePending.current) return;
    nativePastePending.current = true;
    pendingFiles.current++;
    setReadingFiles(pendingFiles.current);
    const release = () => {
      nativePastePending.current = false;
      pendingFiles.current--;
      if (isCurrent()) setReadingFiles(pendingFiles.current);
    };
    void (async () => {
      let paths: string[] = [];
      let image: File | undefined;
      try {
        paths = await invoke<string[]>("clipboard_file_paths");
        if (!paths.length && isCurrent()) {
          image = await readNativePasteFile(() => invoke<ArrayBuffer>("read_clipboard_png"), signal);
        }
      } catch {
        if (isCurrent()) setNativePasteFailed(true);
        return;
      } finally {
        release();
      }
      if (!isCurrent()) return;
      if (paths.length) handleNativeDrop.current?.(paths);
      else if (image) ingestFiles([image]);
      else if (files.length) ingestFiles(files);
    })();
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    setDropActive(false);
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    ingestFiles(e.dataTransfer.files);
  };
  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    if (!dropActive) setDropActive(true);
  };
  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.relatedTarget && (e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return;
    setDropActive(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const active = mention || (slash && slash.length > 0) || (fileRef && fileRef.candidates.length > 0);
    if (active && suggestOpen) {
      const items = mention
        ? (mention.kind === "member" ? [...mention.members.map((m) => m[1]), ...mention.aliases.map((a) => a.name)] : mention.artifacts)
        : slash && slash.length > 0
          ? slash
          : fileRef?.candidates ?? [];
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSuggestIndex((i) => (i + 1) % items.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSuggestIndex((i) => (i - 1 + items.length) % items.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        if (mention) {
          if (mention.kind === "member") {
            const names = [...mention.members.map((m) => m[1]), ...mention.aliases.map((a) => a.name)];
            insertMention(names[suggestIndex] ?? names[0]);
          } else {
            insertArtifactMention(mention.artifacts[suggestIndex] ?? mention.artifacts[0]);
          }
        } else if (slash && slash.length > 0) {
          insertSlash(slash[suggestIndex]?.name ?? slash[0].name);
        } else if (fileRef && fileRef.candidates.length > 0) {
          insertFileRef(fileRef.candidates[suggestIndex] ?? fileRef.candidates[0]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSuggestOpen(false);
        return;
      }
      // 文件引用：→ 进入子目录，← 退出子目录
      if (fileRef && fileRef.candidates.length > 0) {
        const el = e.currentTarget;
        const atEnd = el.selectionStart === el.selectionEnd && el.selectionStart === fileRef.query.at + 1 + fileRef.query.q.length;
        if (atEnd) {
          if (e.key === "ArrowRight") {
            const selected = fileRef.candidates[suggestIndex] ?? fileRef.candidates[0];
            if ((selected as FileTreeNode).kind === "dir") {
              e.preventDefault();
              insertFileRef(selected);
              return;
            }
          }
          if (e.key === "ArrowLeft" && fileRef.query.dir) {
            e.preventDefault();
            const dir = fileRef.query.dir.replace(/\/+$/, "");
            const parent = dir.slice(0, dir.lastIndexOf("/") + 1);
            const before = input.slice(0, fileRef.query.at);
            setInput(`${before}#${parent}`);
            setSuggestOpen(true);
            return;
          }
        }
      }
    }
    // 方向上键回溯已发送消息（纯键盘行为）：必须在补全弹窗分支之后、Enter 发送分支之前
    if (!replyHelp && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const nav = historyNav.current;
      if (e.key === "ArrowUp" && (input === "" || nav?.active)) {
        if (nav?.active) {
          e.preventDefault();
          nav.index = Math.max(0, nav.index - 1);
          applyRecallText(nav.list[nav.index]!);
          return;
        }
        const list = recallCandidates();
        if (list.length > 0) {
          e.preventDefault();
          historyNav.current = { list, index: list.length - 1, active: true, saved: { ...currentDraft.current } };
          applyRecallText(list[list.length - 1]!);
          return;
        }
      } else if (e.key === "ArrowDown" && nav?.active) {
        e.preventDefault();
        const next = nav.index + 1;
        if (next >= nav.list.length) {
          exitHistoryNav(nav.saved);
          return;
        }
        nav.index = next;
        applyRecallText(nav.list[next]!);
        return;
      }
    }
    const { sendKey } = useHubStore.getState();
    if (sendKey === "ctrl-enter") {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        send();
      }
    } else {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    }
  };

  const pendingUserHelps = flowActive
    ? (store.flow?.tasks.filter((t) => t.waitingFor === "user") ?? [])
    : [];

  useEffect(() => {
    if (
      replyHelp &&
      !store.flow?.tasks.some(
        (t) => t.waitingFor === "user" && t.waitingHelpId === replyHelp.helpId,
      ) &&
      !(
        store.flow?.phase === "awaiting-input" &&
        store.flow.clarificationId === replyHelp.helpId
      )
    ) {
      setReplyHelp(null);
    }
  }, [store.flow, replyHelp]);
  return (
    <>
          <div className="compose-wrap">
            {(() => {
              const hint =
                store.currentRoom && !replyHelp && store.flow
                  ? flowMessageHint(
                      store.flow.phase,
                      store.flow.mode || store.currentRoom.subMode || store.currentRoom.mode,
                      S,
                    )
                  : null;
              return hint ? <div className="compose-flow-hint">{hint}</div> : null;
            })()}
            {pendingUserHelps.map((t) => (
              <div key={t.id} className="help-banner">
                <LifeBuoy size={13} />
                <span
                  className={`help-banner-text${helpOpen.has(t.id) ? " expanded" : ""}`}
                  title={t.waitingQuestion ?? undefined}
                  onClick={() =>
                    setHelpOpen((s) => {
                      const n = new Set(s);
                      if (n.has(t.id)) n.delete(t.id); else n.add(t.id);
                      return n;
                    })
                  }
                >
                  {S.helpAskFmt.replace("%s", t.name).replace("%s", t.id)}
                  {t.waitingQuestion ?? S.helpNeededFallback}
                </span>
                <span className="help-banner-hint">{S.helpBannerHint}</span>
                <button
                  className="help-banner-btn"
                  onClick={() => {
                    if (!t.waitingHelpId) return;
                    setReplyHelp({
                      helpId: t.waitingHelpId,
                      name: t.name,
                      taskId: t.id,
                      question: t.waitingQuestion ?? "",
                    });
                    inputRef.current?.focus();
                  }}
                >
                  {S.answerLabel}
                </button>
              </div>
            ))}
            {store.flow?.phase === "awaiting-input" &&
              store.flow.clarificationId &&
              (store.flow.clarificationQuestions?.length ?? 0) > 0 && (
                <div className="help-banner">
                  <LifeBuoy size={13} />
                  <div className="clarification-banner-text">
                    <div>{S.clarificationPending}</div>
                    {store.flow.clarificationQuestions!.map((q, i) => (
                      <div key={i}>{`${i + 1}. ${q}`}</div>
                    ))}
                  </div>
                  <span className="help-banner-hint">{S.clarificationSupplementHint}</span>
                  <button
                    className="help-banner-btn"
                    onClick={() => {
                      setReplyHelp({
                        helpId: store.flow!.clarificationId!,
                        name: "",
                        taskId: "",
                        question: store.flow!.clarificationQuestions!.join("；"),
                      });
                      inputRef.current?.focus();
                    }}
                  >
                    {S.clarificationReply}
                  </button>
                </div>
              )}
            {replyHelp && (
              <div className="quote-bar">
                <span className="subtitle help-reply-text">
                  {replyHelp.taskId
                    ? S.replyHelpFmt.replace("%s", replyHelp.name).replace("%s", replyHelp.taskId)
                    : `${S.clarificationReplying}：`}
                  {replyHelp.question}
                </span>
                <button
                  className="icon-btn"
                  onClick={() => setReplyHelp(null)}
                  title={S.cancelReplyTitle}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            {store.quote && (
              <div className="quote-bar">
                <span className="subtitle">
                  {S.quoteLineFmt.replace("%s", store.quote[0]).replace("%s", store.quote[1].slice(0, 80))}
                </span>
                <button className="icon-btn" onClick={() => store.setQuote(null)} title={S.cancelQuoteTitle}>
                  <X size={13} />
                </button>
              </div>
            )}

            <div className="compose">
              {attachments.length > 0 && (
                <div className="attachments-bar">
                  {attachments.map((a, i) => (
                    <span key={i} className="attachment-chip">
                      {a.mimeType.startsWith("image/") ? <img
                        src={`data:${a.mimeType};base64,${a.base64}`}
                        alt=""
                        onClick={() => onImageClick(`data:${a.mimeType};base64,${a.base64}`, a.name)}
                      /> : <FileCode size={13} />}
                      {a.name}
                      <button className="icon-btn" style={{ width: "1.3rem", height: "1.3rem" }} onClick={() =>
                        changeAttachments(currentDraft.current.attachments.filter((attachment) => attachment !== a))
                      } aria-label={`${S.deleteLabel}: ${a.name}`}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {draftStorageFailed && <p className="outbox-error" role="status">{S.draftStorageFailed ?? `${S.saveLabel}: ${S.errorLabel}`}</p>}
              {nativePasteFailed && <p className="outbox-error" role="status">{S.readFailedFmt.replace("%s", S.addImageTitle)}</p>}
              {rejectedFiles.length > 0 && (
                <p className="outbox-error" role="status">
                  {S.attachRejectedFmt.replace("%count", String(ATTACHMENT_COUNT)).replace("%dMB", `${ATTACHMENT_FILE_MIB} MiB`).replace("%s", () => rejectedFiles.join(", "))}
                </p>
              )}
              {oversizedFiles.length > 0 && (
                <p className="outbox-error" role="status">{oversizedFiles.join(", ")} — {attachmentLimits}</p>
              )}

              {(() => {
                const scopeKey = store.currentRoom
                  ? `room:${store.currentRoom.roomId}`
                  : `session:${store.currentSession?.sessionId ?? ""}`;
                const queued = store.followUps
                  .map((f, i) => ({ ...f, i }))
                  .filter((f) => f.key === scopeKey);
                return queued.length > 0 ? (
                  <div className="followup-queue">
                    {queued.map((f) => (
                      <span key={f.i} className="followup-chip" title={f.text}>
                        <span className="followup-chip-text">{f.text.slice(0, 60)}</span>
                        <button
                          className="icon-btn"
                          title={S.deleteLabel}
                          onClick={() => store.removeFollowUp(f.i)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <span className="followup-hint">{S.followUpQueuedHint}</span>
                  </div>
                ) : null;
              })()}
              <div className="compose-row">
          <div
            ref={dropZone}
            className={`input-wrap${dropActive ? " drop-active" : ""}`}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            <textarea
              ref={inputRef}
              value={input}
              maxLength={DRAFT_TEXT_LIMIT}
              onChange={(e) => {
                const el = e.currentTarget;
                setInput(el.value, [el.selectionStart, el.selectionEnd]);
              }}
              onSelect={rememberCaret}
              onBlur={rememberCaret}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              placeholder={
                isRoom ? (flowActive ? S.roomFlowPlaceholder : S.roomPlaceholder) : S.chatPlaceholder
              }
            />

            {suggestOpen && mention && (
              <div className="suggest-popup">
                {mention.kind === "member"
                  ? [
                      ...mention.members.map(([sid, name], i) => (
                        <div
                          key={sid}
                          className={`suggest-item ${i === suggestIndex ? "active" : ""}`}
                          onClick={() => insertMention(name)}
                          onMouseEnter={() => setSuggestIndex(i)}
                        >
                          @{store.sessionName(sid)}
                        </div>
                      )),
                      ...mention.aliases.map((a, i2) => {
                        const i = mention.members.length + i2;
                        return (
                          <div
                            key={`alias-${a.name}`}
                            className={`suggest-item ${i === suggestIndex ? "active" : ""}`}
                            onClick={() => insertMention(a.name)}
                            onMouseEnter={() => setSuggestIndex(i)}
                          >
                            @{a.name}<span className="slash-desc"> — {S.aliasCountFmt.replace("%s", String(a.count))}</span>
                          </div>
                        );
                      }),
                    ]
                  : mention.artifacts.map((a, i) => (
                      <div
                        key={a.id}
                        className={`suggest-item ${i === suggestIndex ? "active" : ""}`}
                        onClick={() => insertArtifactMention(a)}
                        onMouseEnter={() => setSuggestIndex(i)}
                      >
                        {a.path ? `${a.path} · ` : ""}{a.summary.slice(0, 80)} · @{formatAuthor(store.sessionName(a.author), S)}
                      </div>
                    ))}
              </div>
            )}

            {suggestOpen && slash && slash.length > 0 && (
              <div className="suggest-popup slash-popup">
                {(() => {
                  const skillNames = new Set(store.skills.map((s) => s.name));
                  const local = slash.filter((c) => !skillNames.has(c.name));
                  const skills = slash.filter((c) => skillNames.has(c.name));
                  let idx = 0;
                  return (
                    <>
                      {local.length > 0 && (
                        <>
                          <div className="slash-group">{S.commandsGroupLabel}</div>
                          {local.map((c) => {
                            const i = idx++;
                            return (
                              <div
                                key={c.name}
                                className={`suggest-item slash-item ${i === suggestIndex ? "active" : ""}`}
                                onClick={() => insertSlash(c.name)}
                                onMouseEnter={() => setSuggestIndex(i)}
                              >
                                <span className="slash-cmd">/{c.name}</span>
                                <span className="slash-desc"> — {c.description}</span>
                              </div>
                            );
                          })}
                        </>
                      )}
                      {skills.length > 0 && (
                        <>
                          {local.length > 0 && <div className="slash-divider" />}
                          <div className="slash-group">Skill</div>
                          {skills.map((c) => {
                            const i = idx++;
                            return (
                              <div
                                key={c.name}
                                className={`suggest-item slash-item ${i === suggestIndex ? "active" : ""}`}
                                onClick={() => insertSlash(c.name)}
                                onMouseEnter={() => setSuggestIndex(i)}
                              >
                                <span className="slash-cmd">/{c.name}</span>
                                <span className="slash-tag">skill</span>
                                <span className="slash-desc"> — {c.description}</span>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {suggestOpen && fileRef && fileRef.candidates.length > 0 && (
              <div className="suggest-popup file-ref-popup">
                {fileRef.loading && <div className="suggest-loading">{S.loadingDots}</div>}
                {fileRef.candidates.map((c, i) => {
                  const isDir = (c as FileTreeNode).kind === "dir";
                  return (
                    <div
                      key={c.path}
                      className={`suggest-item ${i === suggestIndex ? "active" : ""}`}
                      onClick={() => insertFileRef(c)}
                      onMouseEnter={() => setSuggestIndex(i)}
                    >
                      <span className="suggest-icon">{isDir ? <FolderTree size={12} /> : <FileCode size={12} />}</span>
                      <span className="suggest-name">{c.name}</span>
                      <span className="suggest-meta" title={c.path}>{c.path}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

              {store.generating ? (
                <>
                  {/* 生成中仍可发送：flow 活跃时并入编排，否则排入 follow-up 队列 */}
                  <button
                    className="send-btn"
                    onClick={send}
                    disabled={!!readingFiles || (!input.trim() && !attachments.length)}
                    title={
                      flowActive
                        ? S.sendMergeTitleFmt.replace("%s", store.sendKey === "ctrl-enter" ? "Ctrl+Enter" : "Enter")
                        : S.sendQueueTitleFmt.replace("%s", store.sendKey === "ctrl-enter" ? "Ctrl+Enter" : "Enter")
                    }
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    className="send-btn danger"
                    onClick={store.stopCurrent}
                    title={S.stopGenerateTitle}
                  >
                    <Square size={14} />
                  </button>
                </>
              ) : (
                <button
                  className="send-btn"
                  onClick={send}
                  disabled={!!readingFiles || (!input.trim() && !attachments.length)}
                  title={S.sendTitleFmt.replace("%s", store.sendKey === "ctrl-enter" ? "Ctrl+Enter" : "Enter")}
                >
                  <ArrowUp size={16} />
                </button>
              )}
              </div>

              {cmdOpen && (
                <div className="dropdown-menu">
                  {!isRoom && store.missionSupported && (
                    <div className="dropdown-item" onClick={() => { store.promoteToMission(); setCmdOpen(false); }}>
                      <Target size={12} style={{ color: "var(--muted)" }} /> {S.promoteToMission}
                    </div>
                  )}
                  {store.defaultCommands.map((c) => (
                    <div key={c} className="dropdown-item" onClick={() => insertCommand(c)}>
                      {c}
                    </div>
                  ))}
                  {store.customCommands.map((c) => (
                    <div key={c} className="dropdown-item">
                      <span onClick={() => insertCommand(c)} style={{ flex: 1 }}>{c}</span>
                      <button
                        className="icon-btn danger"
                        style={{ width: "1.4rem", height: "1.4rem" }}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.removeCommand(c);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                  <div
                    className="dropdown-item"
                    onClick={() => {
                      if (input.trim()) {
                        store.addCommand(input.trim());
                        setCmdOpen(false);
                      }
                    }}
                  >
                    <Plus size={12} style={{ color: "var(--muted)" }} /> {S.saveAsCommand}
                  </div>
                </div>
              )}

              <div className="compose-toolbar">
                <button className={`icon-btn ${cmdOpen ? "active" : ""}`} onClick={() => setCmdOpen(!cmdOpen)} title={S.quickCommandsTitle}>
                  <SlashSquare size={14} />
                </button>
                <button className="icon-btn" onClick={() => setFilePickerOpen(true)} title={S.pickFileRefTitle}>
                  <FileCode size={14} />
                </button>
                <button className="icon-btn" onClick={onPickAttachments} title={S.addImageTitle}>
                  <ImagePlus size={14} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={onFileChange}
                />
                <span className="spacer" />
                <span className="subtitle">
                  {readingFiles ? S.loadingDots : attachmentLimits}
                </span>
              </div>
            </div>
          </div>
      <FilePicker
        open={filePickerOpen}
        onClose={() => setFilePickerOpen(false)}
        onSelect={handleFileSelect}
      />

    </>
  );
});

interface MessageActions {
  onToggleThought: (key: string) => void;
  onImageClick: (src: string, name?: string) => void;
  onFilePillClick: (path: string) => void;
}

const ChatRows = memo(function ChatRows({
  items, strings, showAuthor, hostName, quote, thoughtOpen, highlight, currentMatchIndex,
  onToggleThought, onImageClick, onFilePillClick,
}: MessageActions & {
  items: ChatItem[];
  strings: Strings;
  showAuthor: boolean;
  hostName: string | null;
  quote: [string, string] | null;
  thoughtOpen: Record<string, boolean>;
  highlight: string;
  currentMatchIndex: number;
}) {
  return items.map((item, i) => {
    const key = itemKey(item, i);
    const previous = items[i - 1];
    return (
      <MessageRow
        key={key}
        index={key}
        item={item}
        previousKind={previous?.kind}
        previousProcessType={processTypeOf(previous)}
        previousAuthor={previous?.author}
        previousAt={previous ? previous.at ?? 0 : undefined}
        nextKind={items[i + 1]?.kind}
        nextProcessType={processTypeOf(items[i + 1])}
        strings={strings}
        showAuthor={showAuthor}
        fullWidth={!!hostName && !!item.author &&
          (item.author === hostName || item.author.startsWith(`${hostName} (`) || item.author.startsWith(`${hostName}·`))}
        expanded={thoughtOpen[key] ?? false}
        isQuoted={!!quote && (quote[0] === (item.author || strings.meLabel) || quote[0] === "我") &&
          "text" in item && item.text.startsWith(quote[1])}
        highlight={highlight}
        isCurrentMatch={currentMatchIndex === i}
        onToggleThought={onToggleThought}
        onImageClick={onImageClick}
        onFilePillClick={onFilePillClick}
      />
    );
  });
});

const MessageRow = memo(function MessageRow({
  item, previousKind, previousProcessType, previousAuthor, previousAt, nextKind, nextProcessType, strings: S, ...messageProps
}: MessageActions & {
  item: ChatItem;
  previousKind?: ChatItem["kind"];
  previousProcessType?: string;
  previousAuthor?: string;
  previousAt?: number;
  nextKind?: ChatItem["kind"];
  nextProcessType?: string;
  strings: Strings;
  index: string;
  showAuthor: boolean;
  fullWidth: boolean;
  expanded: boolean;
  isQuoted: boolean;
  highlight: string;
  isCurrentMatch: boolean;
}) {
  const sameDay = previousAt !== undefined &&
    new Date(item.at ?? 0).toDateString() === new Date(previousAt).toDateString();
  const gap = (item.at ?? 0) - (previousAt ?? 0);
  const grouped = sameDay && gap >= 0 && gap < 120_000 &&
    item.kind === previousKind && sameAuthor(item.author ?? "", previousAuthor ?? "") &&
    (item.kind === "assistant" || item.kind === "thought");
  const turnKindOf = (kind: ChatItem["kind"] | undefined, processType?: string) =>
    kind === "process" && processType === "compaction" ? undefined : kind;
  const itemTurnKind = turnKindOf(item.kind, item.kind === "process" ? processTypeOf(item) : undefined);
  const prevTurnKind = turnKindOf(previousKind, previousProcessType);
  const nextTurnKind = turnKindOf(nextKind, nextProcessType);
  const prevInTurn = prevTurnKind !== undefined && TURN_KINDS.has(prevTurnKind);
  const nextInTurn = nextTurnKind !== undefined && TURN_KINDS.has(nextTurnKind);
  const turnPos = itemTurnKind !== undefined && TURN_KINDS.has(itemTurnKind)
    ? prevInTurn ? (nextInTurn ? "mid" : "tail") : (nextInTurn ? "head" : "solo")
    : undefined;
  return (
    <>
      {!sameDay && <div className="date-sep"><span>{dateLabel(S, item.at)}</span></div>}
      <ChatMessage {...messageProps} item={item} grouped={grouped} turnPos={turnPos} />
      {item.kind === "user" && item.sendStatus && (
        <div className={`send-status send-status-${item.sendStatus}`}>
          {item.sendStatus === "pending" && (item.uploadPercent == null ? S.sendStatusPending : `${S.uploadProgress} ${item.uploadPercent}%`)}
          {item.sendStatus === "sending" && S.sendStatusSending}
          {item.sendStatus === "sent" && S.sendStatusSent}
          {item.sendStatus === "uncertain" && S.sendStatusUncertain}
          {item.sendStatus === "failed" && (item.sendError === "upload" ? S.uploadFailed : item.sendError === "context" ? S.sendErrorContext : item.sendError === "expired" ? S.sendErrorExpired : S.sendStatusFailed)}
          {item.sendStatus === "failed" && item.sendError === "upload" && item.clientMessageId &&
            <button className="link" onClick={() => useHubStore.getState().checkOutgoing(item.clientMessageId!)}>{S.retryAction}</button>}
          {item.sendStatus === "dismissed" && S.sendStatusDismissed}
          {item.sendStatus === "uncertain" && <span className="send-status-hint">{item.attachmentNames?.length ? S.outboxAttachmentNamesFmt.replace("%s", item.attachmentNames.join(", ")) : (item.attachments?.length ? S.sendAttachmentUncertainHint : S.sendUncertainHint)}</span>}
          {(item.sendStatus === "pending" || item.sendStatus === "uncertain") && item.uploadPercent == null && item.clientMessageId && item.deliveryTracked !== false && (
            <button className="link" onClick={() => useHubStore.getState().checkOutgoing(item.clientMessageId!)}>{S.checkOutgoing}</button>
          )}
          {(item.sendStatus === "pending" || item.sendStatus === "failed" || item.sendStatus === "uncertain") && item.clientMessageId && (
            <button className="link" onClick={() => {
              if (item.sendStatus === "uncertain" && !window.confirm(S.dismissUncertainConfirm)) return;
              useHubStore.getState().dismissOutgoing(item.clientMessageId!);
            }}>{item.uploadPercent == null ? S.dismissOutgoing : S.cancelLabel}</button>
          )}
        </div>
      )}
    </>
  );
});

function getItemText(item: ChatItem, S: Strings): string {
  if ("text" in item) return item.text;
  if (item.kind === "plan") return item.entries.map((e) => planEntryLabel(S, e)).join("\n");
  if (item.kind === "tool") return `[${item.title}] ${toolStatusLabel(S, item.status)}`;
  if (item.kind === "permission") return `${S.permissionRequestLabel}: ${item.title}`;
  if (item.kind === "elicitation") return `${S.elicitationRequestLabel}: ${item.message}`;
  if (item.kind === "process") {
    if (item.processType === "compaction") return compactionBoundaryLabel(item, S);
    return item.dispatchCount !== undefined
      ? S.dispatchCardFmt.replace("%s", String(item.dispatchCount))
      : S.processCardFmt.replace("%s", formatAuthor(item.author, S)).replace("%s", String(item.steps));
  }
  if (item.kind === "flow") {
    const f = item.snapshot;
    return `[${f.mode === "conductor" ? S.flowTitleConductor : S.flowTitleDefault}] ${f.goal ?? ""} (${f.progress.done}/${f.progress.total})`;
  }
  return "";
}

const TURN_KINDS = new Set(["thought", "tool", "plan", "process"]);

function dateLabel(S: Strings, at: number | undefined): string {
  const d = new Date(at ?? 0);
  const today = new Date();
  const yest = new Date(today.getTime() - 86400000);
  if (d.toDateString() === today.toDateString()) return S.dateToday;
  if (d.toDateString() === yest.toDateString()) return S.dateYesterday;
  return d.toLocaleDateString();
}

const LONG_BODY_PREVIEW = 12000;
function previewLongBody(text: string): { preview: string; truncated: boolean } {
  if (text.length <= LONG_BODY_PREVIEW) return { preview: text, truncated: false };
  let end = LONG_BODY_PREVIEW;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { preview: text.slice(0, end), truncated: true };
}

/** markdown HTML 渲染缓存：key=lang:highlight，按 item 对象身份弱引用，条目移除自动 GC */
const mdHtmlCache = new WeakMap<ChatItem, { key: string; html: string }>();

const ChatMessage = memo(function ChatMessage({
  item,
  index,
  showAuthor,
  fullWidth = false,
  grouped = false,
  turnPos,
  expanded,
  isQuoted,
  onToggleThought,
  highlight,
  isCurrentMatch,
  onImageClick,
  onFilePillClick,
}: {
  item: ChatItem;
  index: string;
  showAuthor: boolean;
  fullWidth?: boolean;
  grouped?: boolean;
  turnPos?: "head" | "mid" | "tail" | "solo";
  expanded: boolean;
  isQuoted: boolean;
  onToggleThought: (k: string) => void;
  highlight?: string;
  isCurrentMatch?: boolean;
  onImageClick?: (src: string, name?: string) => void;
  onFilePillClick?: (path: string) => void;
}) {
  const lang = useHubStore((s) => s.lang);
  const setQuote = useHubStore((s) => s.setQuote);
  const answerPermission = useHubStore((s) => s.answerPermission);
  // flow 卡抑制（对齐 android 三条件）：snapshot.missionId 或 flowId 反查到存活工单，
  // 且锚卡已在时间线时由锚卡内嵌呈现，独立编排卡不再渲染；删工单/锚卡未加载（深历史）自动恢复
  const flowMissionBound = useHubStore((s) => {
    if (item.kind !== "flow") return false;
    const boundId =
      item.snapshot.missionId ??
      s.missions.find((m) => m.flowId != null && m.flowId === item.flowId)?.id ??
      null;
    return (
      boundId != null &&
      s.missions.some((m) => m.id === boundId) &&
      s.chatItems.some((it) => it.kind === "mission" && it.missionId === boundId)
    );
  });
  const S = stringsFor(lang);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectOpen, setSelectOpen] = useState(false);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const currentMatchClass = isCurrentMatch ? "current-match" : "";

  const canQuote = item.kind === "user" || item.kind === "assistant" || item.kind === "thought";

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  };

  const doCopy = () => {
    navigator.clipboard.writeText(getItemText(item, S)).catch(() => {});
    setMenu(null);
  };

  const doSelect = () => {
    setSelectOpen(true);
    setMenu(null);
  };

  const doQuote = () => {
    if (canQuote) setQuote([item.author || S.meLabel, getItemText(item, S)]);
    setMenu(null);
  };

  const menuEl = menu ? (
    <div
      className="message-menu"
      style={{ left: menu.x, top: menu.y }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="message-menu-item" onClick={doCopy}>
        {S.copy}
      </div>
      <div className="message-menu-item" onClick={doSelect}>
        {S.selectText}
      </div>
      {canQuote && (
        <div className="message-menu-item" onClick={doQuote}>
          {S.quoting}
        </div>
      )}
    </div>
  ) : null;

  const selectModal = selectOpen ? (
    <div className="dialog-backdrop" onClick={() => setSelectOpen(false)}>
      <div className="dialog selection-modal" onClick={(e) => e.stopPropagation()}>
        <h4>{S.selectText}</h4>
        <pre>{getItemText(item, S)}</pre>
        <div className="form-row" style={{ justifyContent: "flex-end" }}>
          <button onClick={() => setSelectOpen(false)}>{S.close}</button>
        </div>
      </div>
    </div>
  ) : null;

  const usageText =
    item.kind === "assistant" && item.usage ? (
      <div>
        <span className="usage-pill">{formatTokenUsage(item.usage, S)}</span>
      </div>
    ) : null;

  const attachmentsEl =
    item.kind === "user" && item.attachments?.length ? (
      <div className="message-attachments">
        {item.attachments.map((a, i) => (
          <AttachmentCell key={i} a={a} onImageClick={onImageClick} />
        ))}
      </div>
    ) : null;

  const onTextClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const anchor = target.closest("a") as HTMLAnchorElement | null;
    if (anchor) {
      e.preventDefault();
      const href = anchor.getAttribute("href") ?? "";
      if (isExternalUrl(href)) void openExternal(href);
      return;
    }
    const pill = target.closest(".file-pill") as HTMLElement | null;
    if (pill && onFilePillClick) {
      e.preventDefault();
      const path = pill.getAttribute("data-path");
      if (path) onFilePillClick(path);
    }
  };

  // 已渲染条目的 markdown HTML 缓存：item 对象在 setState 批量中保持同一引用，
  // 未变条目直接命中，marked 只对新增/变化文本跑一次
  const bodyText = item.kind === "user" || item.kind === "assistant" ? item.text : "";
  const previewable =
    (item.kind === "user" || item.kind === "assistant") &&
    !(item.kind === "assistant" && item.streaming) &&
    bodyText.length > LONG_BODY_PREVIEW;
  const { preview: bodyPreview } = previewLongBody(bodyText);
  const searchBeyondPreview =
    previewable &&
    !!highlight &&
    bodyText.toLowerCase().includes(highlight.toLowerCase()) &&
    !bodyPreview.toLowerCase().includes(highlight.toLowerCase());
  const showFullBody = bodyExpanded || searchBeyondPreview;
  const markdownHtml = (item: ChatItem & { text: string }, textOverride?: string, cacheTag = "") => {
    const key = `${lang}:${highlight ?? ""}:${cacheTag}`;
    const hit = mdHtmlCache.get(item);
    if (hit && hit.key === key) return hit.html;
    const src = textOverride ?? item.text;
    const html = highlight ? highlightHtml(renderMarkdown(src, { copy: S.copy, copied: S.copied }), highlight) : renderMarkdown(src, { copy: S.copy, copied: S.copied });
    mdHtmlCache.set(item, { key, html });
    return html;
  };

  switch (item.kind) {
    case "system": {
      const budgetText =
        item.meta?.type === "budget"
          ? item.meta.reasonCode === "deadline"
            ? S.budgetNoticeDeadline
            : item.meta.reasonCode === "call-limit"
              ? S.budgetNoticeCallLimit
              : item.text
          : item.text === "[room.budget:deadline]"
            ? S.budgetNoticeDeadline
            : item.text === "[room.budget:call-limit]"
              ? S.budgetNoticeCallLimit
              : item.text;
      const slashText =
        item.meta?.type === "slash"
          ? item.meta.reasonCode === "member-busy"
            ? S.slashNoticeMemberBusy.replace("%s", item.meta.member ?? "?")
            : item.meta.reasonCode === "needs-mention"
              ? S.slashNoticeNeedsMention
              : budgetText
          : item.text === "[room.slash:needs-mention]"
            ? S.slashNoticeNeedsMention
            : item.text.startsWith("[room.slash:member-busy|")
              ? S.slashNoticeMemberBusy.replace("%s", item.text.slice("[room.slash:member-busy|".length, -1))
              : item.text === "[session.goal:none]"
                ? S.goalNoticeNone
                : item.text === "[session.goal:stopped]"
                  ? S.goalNoticeStopped
                  : item.text.startsWith("[session.goal:status|")
                    ? S.goalNoticeStatus + item.text.slice("[session.goal:status|".length)
                    : item.text.startsWith("[session.goal:updated|")
                      ? S.goalNoticeUpdated + item.text.slice("[session.goal:updated|".length)
                      : budgetText;
      const systemText = draftGuidanceText(slashText, S);
      return (
        <div className={`message system ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="text">{highlight ? highlightText(systemText, highlight) : systemText}</div>
          {menuEl}
          {selectModal}
        </div>
      );
    }

    case "user":
      return (
        <div className={`message user ${isQuoted ? "quoted" : ""} ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="text">
            {item.quoteAuthor && (
              <div className="quote-preview">
                {S.quoteLineFmt.replace("%s", item.quoteAuthor).replace("%s", item.quoteText?.slice(0, 80) ?? "")}
              </div>
            )}
            <div className="text" onClick={onTextClick} onAuxClick={onTextClick} dangerouslySetInnerHTML={{ __html: markdownHtml(item, showFullBody || !previewable ? undefined : bodyPreview, showFullBody ? "f" : "p") }} />
            {previewable && !showFullBody && (
              <button type="button" className="body-expand" onClick={() => setBodyExpanded(true)}>{S.expandMessageBody}</button>
            )}
            {previewable && showFullBody && bodyExpanded && !searchBeyondPreview && (
              <button type="button" className="body-expand" onClick={() => setBodyExpanded(false)}>{S.collapseMessageBody}</button>
            )}
            {item.missionId && <div className="mission-tag">{S.missionDrivenTag}</div>}
          </div>
          {attachmentsEl}
          {menuEl}
          {selectModal}
        </div>
      );

    case "assistant":
      return (
        <div className={`message assistant ${agentColorClass(item.author || "AI")} ${fullWidth ? "full-width" : ""} ${grouped ? "grouped" : ""} ${isQuoted ? "quoted" : ""} ${currentMatchClass}`} onContextMenu={onContextMenu}>
          {grouped ? <div className="avatar-spacer" /> : <Avatar name={item.author || "AI"} />}
          <div className="msg-body">
            {item.author && !grouped && <div className="author">{formatAuthor(item.author, S)}</div>}
            {item.quoteAuthor && (
              <div className="quote-preview">
                {S.quoteLineFmt.replace("%s", item.quoteAuthor).replace("%s", item.quoteText?.slice(0, 80) ?? "")}
              </div>
            )}
            {item.streaming ? (
              <div className="text stream-plain" onClick={onTextClick}>{item.text}</div>
            ) : (
              <>
                <div className="text" onClick={onTextClick} onAuxClick={onTextClick} dangerouslySetInnerHTML={{ __html: markdownHtml(item, showFullBody || !previewable ? undefined : bodyPreview, showFullBody ? "f" : "p") }} />
                {previewable && !showFullBody && (
                  <button type="button" className="body-expand" onClick={() => setBodyExpanded(true)}>{S.expandMessageBody}</button>
                )}
                {previewable && showFullBody && bodyExpanded && !searchBeyondPreview && (
                  <button type="button" className="body-expand" onClick={() => setBodyExpanded(false)}>{S.collapseMessageBody}</button>
                )}
              </>
            )}
            <MissionDraftCards text={item.text} sourceId={item.historyId ? `history:${item.historyId}` : undefined} />
            {usageText}
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "thought":
      return (
        <div className={`message thought ${agentColorClass(item.author || "AI")} ${turnPos ? `turn-${turnPos}` : ""} ${isQuoted ? "quoted" : ""} ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="msg-body">
            {showAuthor && item.author && <div className="author">{formatAuthor(item.author, S)}</div>}
            {item.quoteAuthor && (
              <div className="quote-preview">
                {S.quoteLineFmt.replace("%s", item.quoteAuthor).replace("%s", item.quoteText?.slice(0, 80) ?? "")}
              </div>
            )}
            <button className="thought-toggle" onClick={() => onToggleThought(index)}>
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {S.thoughtProcess}
            </button>
            {expanded && (item.streaming ? (
              <div className="text stream-plain" onClick={onTextClick}>{item.text}</div>
            ) : (
              <div className="text" onClick={onTextClick} onAuxClick={onTextClick} dangerouslySetInnerHTML={{ __html: markdownHtml(item) }} />
            ))}
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "tool":
      return (
        <div className={`message tool ${turnPos ? `turn-${turnPos}` : ""} ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="msg-body">
            {showAuthor && item.author && <div className="author">{formatAuthor(item.author, S)}</div>}
            <div className="tool-row">
              <span className="tool-icon">
                <Wrench size={12} />
              </span>
              <span>{highlight ? highlightText(item.title, highlight) : item.title}</span>
              <span className="tool-status">{toolStatusLabel(S, item.status)}</span>
            </div>
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "plan":
      return (
        <div className={`message plan ${turnPos ? `turn-${turnPos}` : ""} ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="msg-body">
            {showAuthor && item.author && <div className="author">{formatAuthor(item.author, S)}</div>}
            <div className="plan-head">
              <ListTodo size={12} /> {S.plan}
            </div>
            {item.entries.map((e, i) => (
              <div key={i} className="text">
                {highlight ? highlightText(planEntryLabel(S, e), highlight) : planEntryLabel(S, e)}
              </div>
            ))}
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "error":
      return (
        <div className={`message error ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="msg-body">
            <div className="text">
              {item.author ? `[${formatAuthor(item.author, S)}] ` : ""}{S.errorLabel}: {highlight ? highlightText(item.text, highlight) : item.text}
            </div>
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "decision":
      return (
        <div className={`message decision ${currentMatchClass}`}>
          <DecisionCard meta={item.meta} />
          {menuEl}
          {selectModal}
        </div>
      );

    case "permission":
      return (
        <div className={`message permission ${currentMatchClass}`} onContextMenu={onContextMenu}>
          <div className="msg-body">
            <div className="permission-head">
              <ShieldAlert size={14} />
              {showAuthor && item.author ? `${item.author} · ` : ""}{S.permissionRequestLabel}
            </div>
            <div className="text">
              {highlight ? highlightText(item.title, highlight) : item.title}
            </div>
            {item.answered ? (
              <div className="subtitle">{S.answeredFmt.replace("%s", item.answered)}</div>
            ) : (
              <div className="permission-actions">
                {item.options.map(([id, name]) => (
                  <button
                    key={id}
                    onClick={() => answerPermission(item.requestId, id, name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {menuEl}
          {selectModal}
        </div>
      );

    case "elicitation":
      return (
        <ElicitationCard
          item={item}
          showAuthor={showAuthor}
          onContextMenu={onContextMenu}
          menuEl={menuEl}
          selectModal={selectModal}
          currentMatchClass={currentMatchClass}
        />
      );

    case "process":
      return (
        <div className={turnPos ? `turn-${turnPos}` : ""}><ProcessCard item={item} showAuthor={showAuthor} currentMatchClass={currentMatchClass} /></div>
      );

    case "flow":
      if (flowMissionBound) return null;
      return <FlowCard item={item} currentMatchClass={currentMatchClass} />;

    case "mission":
      return <MissionCard item={item} />;

    default:
      return null;
  }
});

/** 消息列表稳定 key：业务 id 优先（乐观项落库后 key 不变），其次 historyId、自增 id，均缺时退 index */
const itemKey = (it: ChatItem, i: number): string => {
  const rec = it as { kind?: string; flowId?: string; processId?: string; historyId?: number; id?: number };
  if (rec.kind === "flow" && rec.flowId) return `flow:${rec.flowId}`;
  if ((rec as { missionId?: string }).missionId && rec.kind === "mission") return `mission:${(rec as { missionId?: string }).missionId}`;
  if (rec.kind === "process" && rec.processId) return `process:${rec.processId}`;
  if (it.kind === "user" && it.clientMessageId) return `client:${it.clientMessageId}`;
  if (rec.historyId != null) return `h${rec.historyId}`;
  return rec.id ? `k${rec.id}` : `x${i}`;
};

/** 过程步文本截断上限（与 hub buildProcessMeta 的 120 对齐），超长留 title 悬浮全文 */
const PROC_STEP_TEXT_MAX = 120;
const stepText = (t: string): string => {
  const chars = [...t];
  return chars.length > PROC_STEP_TEXT_MAX
    ? chars.slice(0, PROC_STEP_TEXT_MAX).join("") + "…"
    : t;
};

/** 已加载的过程步骤（会话历史项），紧凑渲染 */
function ProcessSteps({ items }: { items: ChatItem[] }) {
  const S = stringsFor(useHubStore((s) => s.lang));
  return (
    <div className="process-steps">
      {items.map((it, i) => {
        switch (it.kind) {
          case "tool":
            return (
              <div key={i} className="process-step-line process-tool" title={it.title}>
                <Wrench size={11} /> {stepText(it.title)} · {toolStatusLabel(S, it.status)}
              </div>
            );
          case "plan":
            return (
              <div key={i} className="process-step-line" title={it.entries.map((e) => planEntryLabel(S, e)).join("；")}>
                <ListTodo size={11} /> {stepText(it.entries.map((e) => planEntryLabel(S, e)).join("；"))}
              </div>
            );
          default:
            return "text" in it && it.text ? (
              <div key={i} className="process-step-line" title={it.text}>{stepText(it.text)}</div>
            ) : null;
        }
      })}
    </div>
  );
}

/** 房间时间线的过程折叠卡：`▸ @成员 · N 步`，展开后懒加载过程明细 */
function ProcessCard({
  item,
  showAuthor,
  currentMatchClass,
}: {
  item: Extract<ChatItem, { kind: "process" }>;
  showAuthor: boolean;
  currentMatchClass: string;
}) {
  const store = useHubStore(useShallow((s) => ({
    lang: s.lang, sessions: s.sessions, flow: s.flow?.flowId === item.flowId ? s.flow : null,
    fetchProcessItems: s.fetchProcessItems, openMission: s.openMission,
  })));
  const S = stringsFor(store.lang);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<ChatItem[] | null>(null);
  const isDispatch = item.dispatchCount !== undefined;
  const isCompaction = item.processType === "compaction";
  const running = item.status === "running";
  // caps 渲染契约：toolCall 显式 false → 诚实空态；undefined/缺失 → 维持原加载路径；
  // 同 sessionId 跨连接碰撞时 connectionId 双键归属，connId 未知回退首个 sessionId 匹配
  const toolCallUnsupported = store.sessions.find((s) =>
    s.sessionId === item.sessionId && (!item.connectionId || !s.connectionId || s.connectionId === item.connectionId))?.caps?.toolCall === false;
  const label = isCompaction
    ? compactionBoundaryLabel(item, S)
    : isDispatch
      ? S.dispatchCardFmt.replace("%s", String(item.dispatchCount))
      : S.processCardFmt.replace("%s", formatAuthor(item.author || "?", S)).replace("%s", String(item.steps));

  const toggle = async () => {
    const next = !expanded;
    setExpanded(next);
    if (!next || isDispatch || isCompaction || items !== null || loading || toolCallUnsupported) return;
    setLoading(true);
    // 过程明细按 flush 时刻统一落库，turnEndAt 是最后事件时刻（可能早于落库时刻）；
    // 旧卡无 historyEndAt 时以卡自身 at 兜底，避免上行窗口把全部明细过滤掉
    const endAt = Math.max(item.turnEndAt ?? 0, item.historyEndAt ?? 0, item.at ?? 0);
    setItems(
      await store.fetchProcessItems(item.sessionId, {
        running,
        from: item.turnStartAt,
        to: endAt || item.turnEndAt,
      }),
    );
    setLoading(false);
  };

  if (isCompaction) {
    return (
      <div className={`message process compaction-boundary ${item.status} ${currentMatchClass}`} role="separator" aria-label={label}>
        <div className="compaction-boundary-line">
          <span className="compaction-boundary-label">{label}</span>
          {item.compactionSource && <span className="compaction-boundary-source">{item.compactionSource}</span>}
        </div>
        {item.processError && <div className="compaction-boundary-error">{item.processError}</div>}
      </div>
    );
  }

  return (
    <div className={`message process ${currentMatchClass}`}>
      <div className="msg-body">
        {showAuthor && item.author && !isDispatch && (
          <div className="author">{formatAuthor(item.author, S)}</div>
        )}
        <button className="thought-toggle" onClick={toggle}>
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {label}
          {running && <span className="process-running">{S.processRunning}</span>}
        </button>
        {(() => {
          const goal = item.goal ??
            (item.flowId && store.flow?.flowId === item.flowId ? store.flow.goal : undefined);
          return goal ? <div className="flow-card-goal" title={goal}>{goal}</div> : null;
        })()}
        {item.missionId && (
          <button className="mission-owner-btn" title={S.missionOpenTitle}
            onClick={(e) => { e.stopPropagation(); store.openMission(item.missionId!); }}>
            {S.missionDrivenTag}
          </button>
        )}
        {expanded &&
          (isDispatch ? (
            <div className="process-steps">
              {(item.dispatchTasks ?? []).length > 0 ? (
                item.dispatchTasks!.map((t, i) => (
                  <div key={i} className="process-step-line">
                    {t.id ? `${t.id} ` : ""}{t.to ? `@${t.to} ` : ""}{t.task ?? ""}
                  </div>
                ))
              ) : (
                <div className="process-step-line">{S.processUnavailable}</div>
              )}
            </div>
          ) : toolCallUnsupported ? (
            <div className="process-step-line">{S.processToolCallUnsupported}</div>
          ) : loading ? (
            <div className="process-step-line">{S.processLoading}</div>
          ) : items === null ? (
            <div className="process-step-line process-error">{S.processUnavailable}</div>
          ) : items.length === 0 ? (
            <div className="process-step-line">{running ? S.processRunning : S.processUnavailable}</div>
          ) : (
            <ProcessSteps items={items} />
          ))}
      </div>
    </div>
  );
}

function ElicitationCard({
  item,
  showAuthor,
  onContextMenu,
  menuEl,
  selectModal,
  currentMatchClass,
}: {
  item: Extract<ChatItem, { kind: "elicitation" }>;
  showAuthor: boolean;
  onContextMenu: (e: React.MouseEvent) => void;
  menuEl: ReactNode;
  selectModal: ReactNode;
  currentMatchClass: string;
}) {
  const store = useHubStore(useShallow((s) => ({ lang: s.lang, answerElicitation: s.answerElicitation })));
  const S = stringsFor(store.lang);
  const [values, setValues] = useState<Record<string, ElicitationValue>>(() => {
    const init: Record<string, ElicitationValue> = {};
    for (const f of item.fields) {
      if (f.defaultValue !== undefined) init[f.name] = f.defaultValue;
      else if (f.type === "boolean") init[f.name] = false;
      else if (f.type === "array") init[f.name] = [];
      else init[f.name] = "";
    }
    return init;
  });
  const [submitting, setSubmitting] = useState(false);
  const resolved = item.answered !== null;

  const satisfied = (f: ElicitationField): boolean => {
    const v = values[f.name];
    switch (f.type) {
      case "boolean":
        return typeof v === "boolean";
      case "array":
        return Array.isArray(v) && v.length > 0;
      case "number":
        return v !== "" && v !== undefined && !Number.isNaN(Number(v));
      case "integer":
        return v !== "" && v !== undefined && Number.isInteger(Number(v));
      default:
        return typeof v === "string" && v.trim().length > 0;
    }
  };
  const canSubmit = item.fields.every((f) => !f.required || satisfied(f));

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "4px 6px",
    fontSize: 12,
    borderRadius: 4,
    border: "1px solid var(--border)",
    background: "var(--bg, #1e1e1e)",
    color: "var(--text)",
  };

  const setValue = (name: string, v: ElicitationValue) =>
    setValues((prev) => ({ ...prev, [name]: v }));

  const submit = async () => {
    if (!canSubmit) return;
    const content: Record<string, ElicitationValue> = {};
    for (const f of item.fields) {
      const v = values[f.name];
      if (v === undefined || v === "") continue;
      if (f.type === "integer") {
        const n = Number(v);
        if (Number.isInteger(n)) content[f.name] = n;
      } else if (f.type === "number") {
        const n = Number(v);
        if (!Number.isNaN(n)) content[f.name] = n;
      } else {
        content[f.name] = v;
      }
    }
    setSubmitting(true);
    try { store.answerElicitation(item.requestId, "accept", content); } finally { setSubmitting(false); }
  };

  const renderField = (f: ElicitationField) => {
    const v = values[f.name];
    if (f.type === "boolean") {
      return (
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={v === true}
            onChange={(e) => setValue(f.name, e.target.checked)}
          />
          {f.label}
        </label>
      );
    }
    if (f.type === "array") {
      const selected = Array.isArray(v) ? v : [];
      if (!f.options?.length) {
        return (
          <input
            style={inputStyle}
            value={selected.join(",")}
            placeholder={S.multiValuePlaceholder}
            onChange={(e) => setValue(f.name, e.target.value.split(",").map((s) => s.trim()).filter(Boolean))}
          />
        );
      }
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {f.options.map((o) => (
            <label key={o.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={selected.includes(o.value)}
                onChange={(e) =>
                  setValue(
                    f.name,
                    e.target.checked
                      ? [...selected, o.value]
                      : selected.filter((s) => s !== o.value),
                  )
                }
              />
              {o.label}
            </label>
          ))}
        </div>
      );
    }
    if (f.type === "number" || f.type === "integer") {
      return (
        <input
          type="number"
          step={f.type === "integer" ? 1 : "any"}
          style={inputStyle}
          value={typeof v === "number" ? String(v) : String(v ?? "")}
          onChange={(e) => setValue(f.name, e.target.value)}
        />
      );
    }
    if (f.options?.length) {
      return (
        <select
          style={inputStyle}
          value={typeof v === "string" ? v : ""}
          onChange={(e) => setValue(f.name, e.target.value)}
        >
          <option value="">{S.selectOptionParen}</option>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        style={inputStyle}
        value={typeof v === "string" ? v : ""}
        onChange={(e) => setValue(f.name, e.target.value)}
      />
    );
  };

  return (
    <div className={`message permission ${currentMatchClass}`} onContextMenu={onContextMenu}>
      <div className="msg-body">
        <div className="permission-head">
          <NotebookText size={14} />
          {showAuthor && item.author ? `${item.author} · ` : ""}{S.elicitationRequestLabel}
        </div>
        <div className="text">{item.message}</div>
        {resolved ? (
          <div className="subtitle">
            {item.answered === "accepted" ? S.submittedLabel : item.answered === "declined" ? S.declinedStatus : S.cancelledStatus}
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
              {item.fields.map((f) => (
                <div key={f.name}>
                  {f.type !== "boolean" && (
                    <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 2 }}>
                      {f.label}
                      {f.required ? " *" : ""}
                    </div>
                  )}
                  {f.description && (
                    <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 2 }}>
                      {f.description}
                    </div>
                  )}
                  {renderField(f)}
                </div>
              ))}
            </div>
            <div className="permission-actions" style={{ marginTop: 8 }}>
              <button disabled={submitting || !canSubmit} onClick={() => void submit()}>
                {submitting ? S.submittingLabel : S.submitLabel}
              </button>
              <button
                className="secondary"
                disabled={submitting}
                onClick={() => store.answerElicitation(item.requestId, "decline")}
              >
                {S.declineLabel}
              </button>
            </div>
          </>
        )}
      </div>
      {menuEl}
      {selectModal}
    </div>
  );
}

function BlackboardPanel({ blackboard }: { blackboard: BlackboardInfo[] | null }) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const roomId = store.currentRoom?.roomId;
  const [detail, setDetail] = useState<BlackboardInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [memories, setMemories] = useState<
    { id: number; kind: string; text: string; source: string; at: number }[]
  >([]);
  useEffect(() => {
    if (!roomId) return;
    let dead = false;
    void store.client
      ?.call("room.memory", { roomId })
      .then((r) => {
        if (!dead) {
          setMemories(
            ((r as Record<string, unknown>).memories as never[] | undefined) ?? [],
          );
        }
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, store.client]);
  const onDeleteMemory = (id: number) => {
    if (!roomId) return;
    void store.client
      ?.call("room.memory.delete", { roomId, id })
      .then(() => setMemories((m) => m.filter((x) => x.id !== id)))
      .catch(() => {});
  };
  if ((!blackboard || blackboard.length === 0) && memories.length === 0) {
    return <div className="context-empty">{S.noBoardEntries}</div>;
  }
  const onClear = async () => {
    if (!roomId) return;
    if (!window.confirm(S.confirmClearBoard)) return;
    await store.clearBlackboard(roomId);
  };
  const onRemove = async () => {
    if (!roomId || !detail) return;
    if (!window.confirm(S.confirmDeleteBoard)) return;
    await store.removeBlackboard(roomId, detail.id);
    setDetail(null);
  };
  const board = blackboard ?? [];
  const topics = board.filter((e) => (e.type ?? "note") === "topic");
  const openTopics = topics.filter((e) => (e.status ?? "open") === "open");
  const resolvedTopics = topics.filter((e) => e.status === "resolved");
  const notes = board.filter((e) => (e.type ?? "note") === "note");
  const onResolve = (e: BlackboardInfo, ev: React.MouseEvent) => {
    ev.stopPropagation();
    if (!roomId) return;
    void store.client?.call("room.topic.resolve", { roomId, id: e.id }).catch(() => {});
  };
  const renderTopic = (e: BlackboardInfo, resolved: boolean) => (
    <div key={e.id} className={`blackboard-item topic-item${resolved ? " resolved" : ""}`} onClick={() => setDetail(e)}>
      <div className="blackboard-line">
        <span className="topic-tag">{resolved ? S.topicResolvedTag : S.topicOpenTag}</span>
        <span className="blackboard-from">
          {e.owner === "user" ? S.meLabel : `@${e.owner ? store.sessionName(e.owner) : store.sessionName(e.from)}`}
        </span>
        <span className="blackboard-time">{formatArtifactTime(e.at)}</span>
        {!resolved && (
          <button className="context-action" onClick={(ev) => onResolve(e, ev)}>
            {S.topicResolveLabel}
          </button>
        )}
      </div>
      <div className="blackboard-text">{e.text}</div>
    </div>
  );
  return (
    <div className="context-content blackboard-list">
      <div className="context-content-header">
        <span className="context-content-title">{S.blackboardLabel}</span>
        <button className="context-action danger" onClick={onClear}>{S.clearLabel}</button>
      </div>
      {openTopics.length > 0 && (
        <div className="topic-section">
          <div className="topic-section-head">{S.topicsOpenLabel}</div>
          {openTopics.slice().reverse().map((e) => renderTopic(e, false))}
        </div>
      )}
      {resolvedTopics.length > 0 && (
        <div className="topic-section">
          <button className="topic-section-head resolved-toggle" onClick={() => setShowResolved((v) => !v)}>
            {S.topicsResolvedFmt.replace("%s", String(resolvedTopics.length))} {showResolved ? "▾" : "▸"}
          </button>
          {showResolved && resolvedTopics.slice().reverse().map((e) => renderTopic(e, true))}
        </div>
      )}
      {notes
        .slice()
        .reverse()
        .map((e) => (
          <div key={e.id} className="blackboard-item" onClick={() => setDetail(e)}>
            <div className="blackboard-line">
              <span className="blackboard-from">@{store.sessionName(e.from)}</span>
              <span className="blackboard-time">{formatArtifactTime(e.at)}</span>
            </div>
            <div className="blackboard-text">{e.text}</div>
          </div>
        ))}

      {memories.length > 0 && (
        <div className="board-memory">
          <div className="board-section-title">{S.memoriesTitle}</div>
          {memories.map((m) => (
            <div key={m.id} className="board-memory-item">
              <span className="board-memory-kind">[{m.kind}]</span>
              <span className="board-memory-text">{m.text}</span>
              <button
                className="icon-btn board-memory-del"
                title={S.memoryDeleteTitle}
                onClick={() => onDeleteMemory(m.id)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {detail && (
        <div className="dialog-backdrop" onClick={() => setDetail(null)}>
          <div className="dialog blackboard-detail" onClick={(ev) => ev.stopPropagation()}>
            <h4>{S.boardSummaryTitle}</h4>
            <div className="blackboard-line">
              <span className="blackboard-from">@{store.sessionName(detail.from)}</span>
              <span className="blackboard-time">{formatArtifactTime(detail.at)}</span>
            </div>
            <pre>{detail.detail}</pre>
            <div className="form-row" style={{ justifyContent: "flex-end" }}>
              <button
                onClick={() => {
                  store.quoteBlackboard(detail);
                  setDetail(null);
                }}
              >
                {S.quoteLabel}
              </button>
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(detail.detail || detail.text);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? S.copied : S.copy}
              </button>
              <button onClick={() => setDetail(null)}>{S.close}</button>
              <button className="danger" onClick={onRemove}>{S.deleteLabel}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 编排卡/面板共用的视图形状：FlowInfo（实时）与 FlowCardSnapshot（房史）都可赋入 */
type FlowView = {
  flowId?: string;
  missionId?: string;
  failureMessage?: string;
  phase: string;
  budget?: import("../hub/types").RoomBudgetView;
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
};

const FLOW_PHASE_LABEL_KEYS = (S: Strings): Record<string, string> => ({
  planning: S.phasePlanning,
  "awaiting-input": S.flowAwaitingInput,
  working: S.phaseWorking,
  reviewing: S.phaseReviewing,
  summarizing: S.phaseSummarizing,
  "awaiting-retry": S.phaseAwaitingRetry,
  done: S.phaseDone,
  cancelled: S.phaseCancelled,
});

/** 成员 presence 指示：顶栏成员名前缀状态点（online/generating/offline），不占消息宽度 */
function MemberPresence() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const room = store.currentRoom;
  if (!room) return null;
  const pressureRows = room.members.map(([sid, name]) => {
    const usage = store.sessionUsage[sid];
    return { sid, name, usage, ratio: contextPressureRatio(usage) };
  });
  const highestContextPressure = pressureRows.reduce<typeof pressureRows[number] | null>(
    (best, row) => (row.ratio !== undefined && (best?.ratio === undefined || row.ratio > best.ratio) ? row : best),
    null,
  );
  return (
    <span className="presence-row">
      {pressureRows.map(({ sid, name, usage, ratio }) => {
        const st = store.memberStatus[sid] ?? (store.busyIds.includes(sid) ? "generating" : "online");
        const label = st === "generating" ? S.presenceGenerating : st === "offline" ? S.presenceOffline : S.presenceOnline;
        const compaction = store.sessionCompactions[sid];
        const compacting = compaction?.status === "in_progress";
        const pressure = contextPressureForMember(usage, S);
        const level = contextPressureLevel(ratio);
        const isHighest = highestContextPressure?.sid === sid;
        const compactionLabel = compacting ? S.compactionInProgress : compaction?.inferred ? S.compactionInferred : "";
        const title = [
          `${name} · ${label}`,
          `${S.contextPressureLabel}: ${pressure}`,
          compactionLabel,
          S.contextPressureHeuristic,
        ].filter(Boolean).join("\n");
        return (
          <span
            key={sid}
            className={`presence-chip ${compacting ? "compacting" : ""} ${isHighest ? `highest-pressure ${contextPressureClass(level)}` : ""}`}
            title={title}
          >
            <i className={`presence-dot ${st}`} />
          </span>
        );
      })}
    </span>
  );
}

/** 后端选项本身是否已编码授权粒度（含 always/始终 类选项）：是则 hub 合成 scope 选择器冗余且语义冲突，应隐藏 */
const ALWAYS_LABEL_RE = /always|始终|总是|一直/i;
function optionsEncodeScope(options: { label: string; kind?: string }[]): boolean {
  return options.some((o) => ALWAYS_LABEL_RE.test(`${o.kind ?? ""} ${o.label}`));
}

/** hub 合成粒度选项 id 前缀（与 hub decision.ts 一致）：客户端按稳定 key 本地化渲染 */
const HUB_SYNTHETIC_PREFIX = "__hub_";

/** 决策卡：permission/elicitation 统一审批，once/task/always 粒度 + 可撤销 */
function DecisionCard({ meta }: { meta: DecisionMeta }) {
  const store = useHubStore(useShallow((s) => ({ lang: s.lang, client: s.client })));
  const S = stringsFor(store.lang);
  const [scope, setScope] = useState<"once" | "task" | "always">("once");
  const pending = meta.status === "pending";
  const scopeLabel = (s: string) =>
    s === "task" ? S.scopeTask : s === "always" ? S.scopeAlways : S.scopeOnce;
  // hub 合成粒度选项本地化：id 为稳定 key，label 仅是英文兜底
  const optionLabel = (id: string, label: string) =>
    id === "__hub_always_tool__" ? S.decisionAlwaysTool
      : id === "__hub_always_session__" ? S.decisionAlwaysSession
        : id === "__hub_task__" ? S.decisionAllowTask
          : label;
  // 后端特性适配：选项自粒度语义（如 Allow once/Allow always 并列）时由选项自身决定生效范围，
  // 不下发 scope 参数，hub 按所选选项推断；仅当后端选项粒度中性（devin 风格）才显示合成选择器。
  // scopeLocked（hub 判定授权无法按工具区分，如 dsh 只发 toolCallId）同样隐藏——
  // 此时 task/always 会泛化为整会话全类放行，与后端实际不符。
  // hub 已归一化粒度（合成选项在场）时选择器完全冗余：原生选项点击恒为 once 语义，
  // 粒度升级一律走合成按钮，一处表达一处生效。
  const hasSynthetic = meta.options.some((o) => o.id.startsWith(HUB_SYNTHETIC_PREFIX));
  const scopeEncoded =
    meta.type === "permission" &&
    (meta.scopeLocked === true || hasSynthetic || optionsEncodeScope(meta.options));
  const showScopePicker = meta.type === "permission" && !scopeEncoded;
  return (
    <div className={`decision-card ${pending ? "" : "resolved"}`} data-decision-id={meta.requestId}>
      <div className="decision-head">
        <span className="decision-type">{meta.type === "permission" ? S.permissionRequest : S.elicitationRequestLabel}</span>
        <span className="decision-title">{meta.title}</span>
      </div>
      {pending ? (
        <>
          <div className="decision-options">
            {meta.options.map((o) => (
              <button
                key={o.id}
                className="secondary tiny"
                onClick={() =>
                  void store.client?.call(
                    meta.type === "permission" ? "permission.respond" : "elicitation.respond",
                    meta.type === "permission"
                      ? {
                          requestId: meta.requestId,
                          optionId: o.id,
                          // scope 编码型后端：省略 scope，避免默认 once 覆盖 hub 对 always 选项的推断
                          ...(scopeEncoded ? {} : { scope }),
                        }
                      : { requestId: meta.requestId, action: o.id },
                  )
                }
              >
                {optionLabel(o.id, o.label)}
              </button>
            ))}
          </div>
          {showScopePicker && (
            <div className="decision-scope">
              {(["once", "task", "always"] as const).map((s) => (
                <button
                  key={s}
                  className={`tiny ${scope === s ? "primary" : "secondary"}`}
                  onClick={() => setScope(s)}
                >
                  {scopeLabel(s)}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="decision-result">
          <span>{meta.answer?.optionId ? optionLabel(meta.answer.optionId, meta.answer.label ?? meta.status) : (meta.answer?.label ?? meta.status)}</span>
          {meta.scope !== "once" && (
            <span className="decision-scope-tag">{scopeLabel(meta.scope)}</span>
          )}
          {meta.status === "answered" && meta.scope !== "once" && (
            <button
              className="secondary tiny"
              onClick={() => void store.client?.call("decision.revoke", { decisionId: meta.decisionId })}
            >
              {S.decisionRevoke}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** 房史工单锚卡（kind:"mission" 条目）：活态按 missionId join store.missions，内嵌快照兜底。
 *  唯一时间线表面——吸收 flow 进度节（live flow 或 m.flow 快照），goal 截断可展开，
 *  验收标准/执行进度默认折叠，footer 按状态语境化；closed 塌缩单行点击展开只读详情。 */
function MissionCard({ item }: { item: ChatItem & { kind: "mission" } }) {
  const store = useHubStore(useShallow((s) => ({
    lang: s.lang, missions: s.missions, sessionGoals: s.sessionGoals,
    flow: s.flow && s.missions.some((m) => m.id === item.missionId && m.flowId === s.flow?.flowId) ? s.flow : null,
    rooms: s.rooms, currentRoom: s.currentRoom, missionError: s.missionError, client: s.client,
    fetchMission: s.fetchMission, startMission: s.startMission, retryMission: s.retryMission,
    stopMission: s.stopMission, reworkMission: s.reworkMission,
    supplementMission: s.supplementMission, deleteMission: s.deleteMission,
    createMissionSchedule: s.createMissionSchedule, cancelFlow: s.cancelFlow,
  })));
  const S = stringsFor(store.lang);
  const live = store.missions.find((m) => m.id === item.missionId);
  const [fetched, setFetched] = useState<boolean | null>(null);
  useEffect(() => {
    if (live == null && fetched == null) {
      let cancelled = false;
      void store.fetchMission(item.missionId).then((m) => { if (!cancelled) setFetched(m != null); });
      return () => { cancelled = true; };
    }
    return undefined;
  }, [item.missionId, live, fetched, store.fetchMission]);
  // 懒查 404/失败 → 快照按已结束渲染，动作禁用
  const status = live?.status ?? (fetched === false ? "closed" : item.snapshot.status);
  const goal = live?.goal || item.snapshot.goal;
  const goalBadge = live ? missionGoalLabel(missionGoalFor(live, store.sessionGoals), S) : null;
  const criteria = live
    ? live.acceptanceCriteria.map((text, i) => ({ index: i, text }))
    : item.snapshot.criteria;
  // 执行进度节：仅工单自有 flow——live flow 优先，否则用工单内嵌 flow 快照（review/closed 回溯）
  const snapFlow = live?.flow as FlowView | null | undefined;
  const liveFlow =
    live?.flowId != null && store.flow && (store.flow.flowId ?? "__live") === live.flowId ? store.flow : null;
  const flowView =
    liveFlow ??
    (snapFlow && typeof snapFlow.phase === "string" && snapFlow.progress && Array.isArray(snapFlow.tasks)
      ? snapFlow
      : null);
  // 中断/重试只对本房间当前活跃 flow 生效：快照回溯不暴露可操作入口（与独立 flow 卡同门限）
  const flowShowRetry = liveFlow != null && liveFlow.phase === "awaiting-retry";
  const flowCanAbort =
    liveFlow != null && !["done", "summarizing", "reviewing", "cancelled"].includes(liveFlow.phase);
  const [expanded, setExpanded] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  // 派生式展开：未手动选择时每帧按 status 派生——draft→active 自动展开（对齐 android）
  const [flowOpenChoice, setFlowOpenChoice] = useState<boolean | null>(null);
  const flowOpen = flowOpenChoice ?? status === "active";
  const [closedOpen, setClosedOpen] = useState(false);
  const [showRework, setShowRework] = useState(false);
  const [reworkNote, setReworkNote] = useState("");
  const [showSupp, setShowSupp] = useState(false);
  const [suppText, setSuppText] = useState("");
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedTime, setSchedTime] = useState("09:00");
  const [schedAuto, setSchedAuto] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const canAct = live != null;
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try { await f(); } finally { setBusy(false); }
  };
  if (status === "closed" && !closedOpen) {
    return (
      <div className="decision-card mission-card mission-collapsed" data-mission-id={item.missionId}>
        <button className="mission-collapsed-line" onClick={() => setClosedOpen(true)}>
          ✓ {S.missionSection} · {missionStatusLabel(S, status)} · {goal}
        </button>
      </div>
    );
  }
  return (
    <div className={`decision-card mission-card`} data-mission-id={item.missionId}>
      <div className="decision-head">
        <span className="decision-type">{S.missionSection}</span>
        <span className="decision-title">{missionStatusLabel(S, status)}</span>
        {live?.parentMissionId != null && (
          <span className="decision-title mission-lineage" title={live.reworkReason ?? ""}>
            {S.missionReworkFrom}
          </span>
        )}
      </div>
      <div
        className={`decision-context mission-goal${goalOpen ? "" : " clamped"}`}
        title={goal}
        onClick={() => setGoalOpen((v) => !v)}
      >
        {goal}
      </div>
      {goalBadge && <div className="decision-context">{goalBadge}</div>}
      {criteria.length > 0 && (
        <div className="decision-scope">
          <button className="secondary tiny" onClick={() => setExpanded((v) => !v)}>
            {S.missionAnchorProgress.replace("%d", String(criteria.length))}
          </button>
          {expanded && (
            <div className="decision-context">
              {criteria.map((c) => (
                <div key={c.index}>
                  {c.index + 1}. {c.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {flowView && (
        <div className="decision-scope">
          <button className="secondary tiny" onClick={() => setFlowOpenChoice(!flowOpen)}>
            {S.missionFlowSection} · {FLOW_PHASE_LABEL_KEYS(S)[flowView.phase] ?? flowView.phase} · {flowView.progress.done}/{flowView.progress.total}
          </button>
          {flowOpen && (
            <div className="mission-flow-embed">
              <FlowCardBody flow={{ ...flowView, acceptanceCriteria: undefined }} showRetry={flowShowRetry} />
              {(flowCanAbort || flowShowRetry) && (
                <div className="flow-card-actions">
                  {flowCanAbort && (
                    <button
                      className="flow-cancel-btn"
                      title={S.abortFlowTitle}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(S.confirmAbortFlow)) void store.cancelFlow();
                      }}
                    >
                      <X size={12} /> {S.abortLabel}
                    </button>
                  )}
                  {flowShowRetry && (
                    <button
                      className="flow-task-retry-btn"
                      onClick={() => {
                        const client = store.client;
                        const roomId = store.currentRoom?.roomId;
                        if (client && roomId) void client.call("room.retryTasks", { roomId }).catch(() => {});
                      }}
                    >
                      <RotateCcw size={11} /> {S.retryAllFailed}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {live != null && (
        <>
          {live.supplements.length > 0 && (
            <div className="decision-context">
              {S.missionSupplement} ({live.supplements.length})
              {live.supplements.slice(-3).map((s, i) => (
                <div key={i}>· {s.text.slice(0, 200)}</div>
              ))}
            </div>
          )}
          {live.reworkReason && <div className="decision-context">{S.missionReworkReason}: {live.reworkReason}</div>}
          {live.acceptance && <div className="decision-context">{S.missionAcceptedNote}: {live.acceptance.note}</div>}
          {live.error && <div className="decision-context mission-error">{live.error}</div>}
        </>
      )}
      {status === "draft" && (
        <div className="decision-context">
          <div className="nav-sub">{S.missionDraftPending}</div>
        </div>
      )}
      <div className="decision-options">
        {(status === "review" || status === "closed") && (
          <button className="secondary tiny" disabled={!canAct} onClick={() => setShowRework((v) => !v)}>
            {S.missionRework}
          </button>
        )}
        {status === "active" && (
          <>
            <button className="secondary tiny" disabled={!canAct} onClick={() => { setShowSupp((v) => !v); setSuppText(""); }}>
              {S.missionSupplement}
            </button>
            {live?.reasonCode === "awaiting-retry" && (
              <button className="secondary tiny" disabled={!canAct || busy} onClick={() => void run(() => store.retryMission(item.missionId))}>
                {S.missionRetry}
              </button>
            )}
            <button
              className="secondary tiny"
              disabled={!canAct || busy}
              onClick={() => { if (confirm(S.missionStopConfirm)) void run(() => store.stopMission(item.missionId)); }}
            >
              {S.missionStop}
            </button>
          </>
        )}
        <button className="secondary tiny" disabled={!canAct && status !== "closed"} onClick={() => setShowMore((v) => !v)}>{S.more}</button>
      </div>
      {status === "active" && showSupp && (
        <div className="decision-context">
          <input
            className="decision-note"
            value={suppText}
            onChange={(e) => setSuppText(e.target.value)}
            placeholder={S.missionSupplementHint}
          />
          <button
            className="secondary tiny"
            disabled={!suppText.trim() || !canAct || busy}
            onClick={() => void run(async () => {
              const ok = await store.supplementMission(item.missionId, suppText.trim());
              if (ok) { setShowSupp(false); setSuppText(""); }
            })}
          >
            {S.missionSupplement}
          </button>
        </div>
      )}
      {schedOpen && live != null && (
        <div className="decision-context">
          <div className="nav-sub">{S.missionFrozenContract}: {live.goal}</div>
          {live.scope && <div className="nav-sub">{S.missionScope}: {live.scope}</div>}
          {live.constraints.length > 0 && <div className="nav-sub">{live.constraints.join("；")}</div>}
          <div className="nav-sub">{S.missionScheduleDraftOnly}</div>
          <div className="decision-options">
            <input type="time" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} />
            <label className="nav-sub">
              <input type="checkbox" checked={schedAuto} onChange={(e) => setSchedAuto(e.target.checked)} />
              {S.missionAutoStart}
            </label>
            <button className="secondary tiny" disabled={busy} onClick={() => {
              if (schedAuto && !confirm(S.missionAutoStartConfirm)) return;
              void run(async () => {
                const rm = store.rooms.find((r) => r.roomId === live.roomId);
                const t = await store.createMissionSchedule({
                  name: live.goal.slice(0, 40), targetType: "room", targetId: live.roomId,
                  targetName: rm?.name ?? live.roomId, message: `${S.missionSchedule}: ${live.goal.slice(0, 80)}`,
                  schedule: { mode: "simple", kind: "daily", time: schedTime },
                  enabled: true, missionId: live.id, missionAutoStart: schedAuto,
                });
                if (t) setSchedOpen(false);
              });
            }}>{S.missionScheduleSave}</button>
          </div>
        </div>
      )}
      {showMore && (
        <div className="decision-options">
          {status === "draft" && (
            <>
              <button
                className="secondary tiny"
                disabled={!canAct || busy}
                onClick={() => { if (confirm(`${S.missionStartConfirm}\n\n${goal}\n${S.missionRiskNotice}`)) void run(() => store.startMission(item.missionId)); }}
              >
                {S.missionStart}
              </button>
              <button className="secondary tiny" disabled={!canAct} onClick={() => setSchedOpen(true)}>
                {S.missionSchedule}
              </button>
            </>
          )}
          {status === "review" && (
            <button className="secondary tiny" disabled={!canAct || busy} onClick={() => { if (confirm(S.missionStopConfirm)) void run(() => store.stopMission(item.missionId)); }}>
              {S.missionStop}
            </button>
          )}
          <button
            className="secondary tiny"
            disabled={!canAct || busy}
            onClick={() => {
              if (status === "review") { alert(S.missionDeleteBlocked); return; }
              const active = status === "active";
              if (confirm(`${S.missionDeleteConfirm}${active ? `\n${S.missionDeleteActiveHint}` : ""}`))
                void run(() => store.deleteMission(item.missionId, active));
            }}
          >
            {S.missionDelete}
          </button>
        </div>
      )}
      {showRework && (status === "review" || status === "closed") && (
        <div className="decision-context">
          <div className="decision-options">
            {[S.missionReworkChipWrong, S.missionReworkChipMissing, S.missionReworkChipOfftrack].map((chip) => (
              <button key={chip} className="secondary tiny" onClick={() => setReworkNote(chip)}>{chip}</button>
            ))}
          </div>
          <input
            className="decision-note"
            value={reworkNote}
            onChange={(e) => setReworkNote(e.target.value)}
            placeholder={S.missionReworkNote}
          />
          <button
            className="secondary tiny"
            disabled={!reworkNote.trim() || !canAct || busy}
            onClick={() => void run(async () => {
              const ok = await store.reworkMission(item.missionId, reworkNote.trim());
              if (ok) { setShowRework(false); setReworkNote(""); }
            })}
          >
            {S.missionRework}
          </button>
        </div>
      )}
    </div>
  );
}

/** 常驻进度条：钉在顶栏与消息区之间，仅 flow 活跃时存在；点主区定位卡片，点箭头展开任务列表 */
function FlowStrip({ flow, onLocate }: { flow: FlowView; onLocate: () => boolean }) {
  const store = useHubStore();
  const navTS = store.missionExecutionTarget;
  const navTargetTaskId = navTS != null && navTS.flowId === flow.flowId && navTS.roomId === store.currentRoom?.roomId ? navTS.taskId : null;
  const S = stringsFor(store.lang);
  const [expanded, setExpanded] = useState(false);
  const { progress, tasks, phase } = flow;
  const waitView = flowWaitingView(flow, S);
  const waitingUser = waitView?.waitingUser ?? false;
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const running = tasks.filter((t) => t.status === "running");
  const current = running[0];
  return (
    <div className={`flow-strip ${waitingUser ? "waiting" : ""}`}>
      <div className="flow-strip-row">
        <button
          className="flow-strip-main"
          onClick={() => {
            if (!onLocate()) setExpanded(true);
          }}
          title={S.flowStripLocate}
        >
          <span className="flow-strip-phase">{FLOW_PHASE_LABEL_KEYS(S)[phase] ?? phase}</span>
          <span className="flow-strip-count">
            {progress.done}/{progress.total}
          </span>
          {current && (
            <span className="flow-strip-task">
              @{current.name} {current.task}
            </span>
          )}
          {waitView && <span className="flow-strip-waiting">{waitView.title}</span>}
        </button>
        <button
          className="flow-strip-toggle icon-btn"
          onClick={() => setExpanded((v) => !v)}
          title={S.flowStripExpand}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      </div>
      <div className="flow-strip-bar">
        <i style={{ width: `${pct}%` }} />
      </div>
      {expanded && (
        <div className="flow-strip-tasks">
          <FlowCardBody key={flow.flowId ?? ""} flow={flow} showRetry={phase === "awaiting-retry"} targetTaskId={navTargetTaskId} />
        </div>
      )}
    </div>
  );
}

function visibleFlowTasks(tasks: FlowTask[], count: number, targetTaskId?: string | null): FlowTask[] {
  if (tasks.length <= count) return tasks;
  const firstTwoFailed = new Set(
    tasks.filter((t) => t.status === "failed").slice(0, 2).map((t) => t.id),
  );
  return tasks.filter(
    (t, i) =>
      i < count ||
      t.status === "running" ||
      t.waitingFor === "user" ||
      t.id === targetTaskId ||
      firstTwoFailed.has(t.id),
  );
}

/** 验收清单 + 完成摘要 + 任务列表 + supplements，FlowPanel 与 FlowCard 共用 */
function FlowCardBody({ flow, showRetry, targetTaskId }: { flow: FlowView; showRetry: boolean; targetTaskId?: string | null }) {
  const S = stringsFor(useHubStore((s) => s.lang));
  const { progress, tasks, phase } = flow;
  const [shownTasks, setShownTasks] = useState(20);
  const waiting = (() => {
    const w = flow.waiting;
    if (w && typeof w.kind === "string" && w.kind) {
      const kindLabel =
        w.kind === "user-clarification" ? S.flowWaitingKindUserClarification
        : w.kind === "help-user" ? S.flowWaitingKindHelpUser
        : w.kind === "peer-help" ? S.flowWaitingKindPeerHelp
        : w.kind === "member-busy" ? S.flowWaitingKindMemberBusy
        : w.kind === "user-retry" ? S.flowWaitingKindUserRetry
        : w.kind === "budget" ? S.flowWaitingKindBudget
        : w.kind === "conductor-busy" ? S.flowWaitingKindConductorBusy
        : "";
      const legacy = typeof w.waitingFor === "string" ? w.waitingFor : "";
      const title = kindLabel || (legacy === "user" ? S.flowWaitingUser : S.flowWaitingWaitForFmt.replace("%s", legacy || w.kind));
      const meta: string[] = [];
      if (w.member) meta.push(S.flowWaitingRequesterFmt.replace("%s", w.member));
      if (w.targetMember) meta.push(S.flowWaitingTargetFmt.replace("%s", w.targetMember));
      const actions = (Array.isArray(w.nextActions) ? w.nextActions : [])
        .map((a) =>
          a === "answer" ? S.flowWaitingActionAnswer
          : a === "wait" ? S.flowWaitingActionWait
          : a === "stop" ? S.flowWaitingActionStop
          : a === "retry" ? S.flowWaitingActionRetry
          : a === "reassign" ? S.flowWaitingActionReassign
          : "")
        .filter((x) => !!x);
      return {
        title,
        waitingUser: legacy === "user" || w.kind === "user-clarification" || w.kind === "help-user" || w.kind === "user-retry",
        question: w.question?.trim() || "",
        meta,
        actions,
      };
    }
    const legacy = flow.waitingFor?.trim() || (flow.tasks.some((t) => t.waitingFor === "user") ? "user" : "");
    if (!legacy) return null;
    return {
      title: legacy === "user" ? S.flowWaitingUser : S.flowWaitingWaitForFmt.replace("%s", legacy),
      waitingUser: legacy === "user",
      question: "",
      meta: [] as string[],
      actions: [] as string[],
    };
  })();
  const matrix = flow.acceptanceMatrix;
  const matrixItems = matrix && Array.isArray(matrix.items) ? matrix.items : [];
  return (
    <>
      {waiting && (
        <div className={`flow-waiting-notice${waiting.waitingUser ? " waiting-user" : ""}`}>
          <div className="flow-waiting-title">⏳ {S.flowWaitingTitle} · {waiting.title}</div>
          {waiting.question && <div className="flow-waiting-detail">{S.flowWaitingQuestionLabel}: {waiting.question}</div>}
          {waiting.meta.map((m, i) => (
            <div key={i} className="flow-waiting-meta">{m}</div>
          ))}
          {waiting.actions.length > 0 && (
            <div className="flow-waiting-actions">{S.flowWaitingNextActionsLabel}: {waiting.actions.join(" · ")}</div>
          )}
        </div>
      )}
      {flow.acceptanceCriteria && flow.acceptanceCriteria.length > 0 && (
        <div className="flow-acceptance">
          <div className="flow-acceptance-title">{S.flowAcceptanceTitle}</div>
          <div className="flow-acceptance-caution">{S.flowAcceptanceCaution}</div>
          <ol className="flow-acceptance-list">
            {flow.acceptanceCriteria.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
        </div>
      )}
      {matrix && matrixItems.length > 0 && (
        <div className="flow-matrix">
          <div className="flow-acceptance-title">{S.flowMatrixTitle}</div>
          <div className="flow-acceptance-caution">
            {S.flowMatrixSummaryFmt
              .replace("%s", String(typeof matrix.total === "number" && matrix.total > 0 ? matrix.total : matrixItems.length))
              .replace("%s", String(matrix.satisfied ?? 0))
              .replace("%s", String(matrix.blocked ?? 0))
              .replace("%s", String(matrix.unverified ?? 0))}
          </div>
          <ol className="flow-matrix-list">
            {matrixItems.map((it, i) => {
              const known = it.status === "satisfied" || it.status === "blocked" || it.status === "failed" || it.status === "unverified";
              const st = known ? it.status : "unverified";
              const label = st === "satisfied" ? S.flowMatrixSatisfied : st === "blocked" || st === "failed" ? S.flowMatrixFailed : S.flowMatrixUnverified;
              const evidence = Array.isArray(it.evidence) ? it.evidence : [];
              return (
                <li key={i} className={`flow-matrix-item matrix-${st}`}>
                  <div className="flow-matrix-criterion">
                    <span className="flow-matrix-badge">{label}</span> {it.criterion}
                  </div>
                  {evidence.length === 0
                    ? (st !== "satisfied" && <div className="flow-matrix-evidence nav-sub">{S.flowMatrixNoEvidence}</div>)
                    : (
                      <div className="flow-matrix-evidence">
                        {evidence.map((e, j) => {
                          const parts: string[] = [];
                          const summary = typeof e.summary === "string" ? e.summary.trim() : "";
                          if (summary) parts.push(summary);
                          if (typeof e.exitCode === "number") parts.push(S.flowMatrixExitFmt.replace("%s", String(e.exitCode)));
                          if (e.by) parts.push(e.by);
                          if (e.verdict) parts.push(e.verdict);
                          if (parts.length === 0 && e.kind) parts.push(e.kind);
                          return <div key={j} className="nav-sub">· {parts.join(" · ")}</div>;
                        })}
                      </div>
                    )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {flow.budget && (
        <div className="flow-budget-line">
          {S.budgetUsageFmt
            .replace("%s", String(flow.budget.usedCalls))
            .replace("%s", flow.budget.maxCalls === null ? S.unlimitedLabel : String(flow.budget.maxCalls))
            .replace("%s", flow.budget.maxConcurrent === null ? S.unlimitedLabel : String(flow.budget.maxConcurrent))}
          {flow.budget.stopped &&
            ` · ${flow.budget.reason === "deadline" ? S.budgetStoppedDeadline : S.budgetStoppedCallLimit}`}
        </div>
      )}
      {phase === "done" && (
        <div className="flow-summary-card">
          <div className="flow-summary-title">{S.finalSummary}</div>
          <div className="flow-summary-line">{S.summaryCompleted.replace("%s", String(progress.done)).replace("%s", String(progress.total))}</div>
          {flow.supplements && flow.supplements.length > 0 && (
            <div className="flow-summary-line">{S.summaryAdopted.replace("%s", String(flow.supplements.length))}</div>
          )}
          <div className="flow-summary-line">
            {S.summaryVerified.replace("%s", String(tasks.reduce((n, t) => n + (t.verifications?.length ?? 0), 0)))}
          </div>
        </div>
      )}
      <div className="flow-tasks">
        {(() => {
          const visibleTasks = visibleFlowTasks(tasks, shownTasks, targetTaskId);
          return (
            <>
              {visibleTasks.map((t) => (
                <FlowTaskItem key={`${flow.flowId ?? ""}:${t.id}`} task={t} showRetry={showRetry} flowId={flow.flowId ?? ""} />
              ))}
              {visibleTasks.length < tasks.length && (
                <button type="button" className="flow-tasks-more" onClick={() => setShownTasks((n) => n + 20)}>
                  {S.showMoreTasks}
                </button>
              )}
            </>
          );
        })()}
      </div>
      {flow.supplements && flow.supplements.length > 0 && (
        <div className="flow-supplements">
          {flow.supplements.map((s, i) => (
            <div key={i} className="flow-supplement" title={s}>
              📝 {S.supplementLabel}: {s}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** 消息流内的编排卡：锚定在 flow 开始位置，live 快照原位刷新，终态留作历史卡 */
function FlowCard({
  item,
  currentMatchClass,
}: {
  item: Extract<ChatItem, { kind: "flow" }>;
  currentMatchClass: string;
}) {
  useHubStore((s) => s.lang);
  useHubStore((s) => s.currentRoom);
  useHubStore((s) => s.flow && (s.flow.flowId ?? "__live") === item.flowId ? s.flow : null);
  useHubStore((s) => s.missionExecutionTarget?.flowId === item.flowId ? s.missionExecutionTarget : null);
  useHubStore((s) => s.client);
  const store = useHubStore.getState();
  const S = stringsFor(store.lang);
  const live = store.flow && (store.flow.flowId ?? "__live") === item.flowId ? store.flow : null;
  const flow: FlowView = live ?? item.snapshot;
  const { progress, tasks, phase } = flow;
  const mode = flow.mode ?? store.currentRoom?.mode ?? "";
  const terminal = phase === "done" || phase === "cancelled";
  const storageKey = `flowCardCollapsed:${item.flowId}`;
  // 折叠默认：进行中展开、终态折叠；用户手动选择后按 localStorage 记忆
  const [choice, setChoice] = useState<boolean | null>(() => {
    const v = localStorage.getItem(storageKey);
    return v === null ? null : v === "1";
  });
  const collapsed = choice ?? terminal;
  const navT = store.missionExecutionTarget;
  const navHit = navT != null && navT.flowId === item.flowId && navT.roomId === store.currentRoom?.roomId;
  const navTargetTaskId = navHit ? navT?.taskId ?? null : null;
  useEffect(() => {
    if (navHit) setChoice(false);
  }, [navHit ? navT?.nonce : 0]);
  const toggle = () => {
    const next = !collapsed;
    setChoice(next);
    try {
      localStorage.setItem(storageKey, next ? "1" : "0");
    } catch {}
  };
  // 进行中卡片每秒 tick 一次刷新耗时
  const [, setTick] = useState(0);
  useEffect(() => {
    if (terminal || flow.finishedAt != null) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [terminal, flow.finishedAt]);

  const title = mode === "conductor" ? S.flowTitleConductor : S.flowTitleDefault;
  const phaseTag = FLOW_PHASE_LABEL_KEYS(S)[phase] ?? "";
  // 中止/重试只对本房间当前活跃 flow 生效：非 live 的历史/孤儿卡不暴露可操作入口
  const showRetry = live !== null && phase === "awaiting-retry";
  const canAbort = live !== null && !terminal && phase !== "summarizing" && phase !== "reviewing";
  const startedAt = flow.startedAt;
  const endAt = flow.finishedAt ?? (terminal ? undefined : Date.now());
  const elapsed = startedAt && endAt && endAt > startedAt ? formatElapsed(startedAt, endAt, S) : "";
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const flowFailed = terminal && !!flow.failureMessage;
  const phaseGroup = terminal
    ? phase === "done" && progress.failed === 0 && !flowFailed
      ? "done"
      : "failed"
    : phase === "awaiting-retry"
      ? "retry"
      : "active";
  const runningTasks = tasks.filter((t) => t.status === "running");
  const failedTasks = tasks.filter((t) => t.status === "failed");
  const retryAll = async () => {
    const client = store.client;
    const roomId = store.currentRoom?.roomId;
    if (!client || !roomId) return;
    try {
      await client.call("room.retryTasks", { roomId });
    } catch { /* ignore */ }
  };
  const collapsedLines: { key: string; text: string; danger?: boolean }[] = [];
  if (phase === "done") {
    collapsedLines.push({
      key: "done",
      text:
        `✓ ${progress.done}/${progress.total}` +
        (elapsed ? ` · ${S.flowElapsedFmt.replace("%s", elapsed)}` : "") +
        (progress.failed > 0 ? S.failedSuffixFmt.replace("%s", String(progress.failed)) : ""),
    });
  } else if (phase === "cancelled") {
    collapsedLines.push({ key: "cancelled", text: S.phaseCancelled });
  } else {
    for (const t of runningTasks.slice(0, 2)) {
      collapsedLines.push({ key: t.id, text: `@${t.name} ${t.task}` });
    }
    if (phase === "awaiting-retry") {
      collapsedLines.push({ key: "retry", text: S.flowInterruptedRetry, danger: true });
    }
    for (const t of failedTasks.slice(0, 1)) {
      collapsedLines.push({ key: `f-${t.id}`, text: `✗ @${t.name} ${t.task}`, danger: true });
    }
    if (collapsedLines.length === 0 && progress.pending > 0) {
      collapsedLines.push({
        key: "pending",
        text: S.flowCardPendingFmt.replace("%s", String(progress.pending)),
      });
    }
  }
  return (
    <div className={`message flow ${currentMatchClass}`}>
      <div className="msg-body">
        <div className={`flow-card flow-card-${phaseGroup}`} data-flow-id={item.flowId}>
          <div className="flow-card-head" onClick={toggle} title={S.collapseToggleTitle}>
            {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            <span className="flow-card-title">
              {title}
              {phaseTag && <span className="flow-phase-tag">{phaseTag}</span>}
            </span>
            <span className="flow-card-progress-text">
              {progress.done}/{progress.total}
              {progress.failed > 0 ? S.failedSuffixFmt.replace("%s", String(progress.failed)) : ""}
            </span>
            <span className="flow-card-meta">
              {startedAt ? formatClock(startedAt) : ""}
              {elapsed ? ` · ${elapsed}` : ""}
            </span>
            {flow.missionId && (
              <button
                className="flow-mission-btn"
                title={S.backToMission}
                onClick={(e) => {
                  e.stopPropagation();
                  store.openMission(flow.missionId!);
                }}
              >
                {S.backToMission}
              </button>
            )}
          </div>
          {flowFailed && <div className="flow-card-failure">{flow.failureMessage}</div>}
          <div className="flow-card-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          {collapsed ? (
            <div className="flow-card-collapsed">
              {collapsedLines.map((l) => (
                <div key={l.key} className={`flow-card-collapsed-line${l.danger ? " danger" : ""}`}>
                  {l.text}
                </div>
              ))}
            </div>
          ) : (
            <>
              {flow.goal && (
                <div className="flow-card-goal" title={flow.goal}>
                  {flow.goal}
                </div>
              )}
              <FlowCardBody key={flow.flowId ?? ""} flow={flow} showRetry={showRetry} targetTaskId={navTargetTaskId} />
              {(canAbort || showRetry) && (
                <div className="flow-card-actions">
                  {canAbort && (
                    <button
                      className="flow-cancel-btn"
                      title={S.abortFlowTitle}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(S.confirmAbortFlow)) {
                          void useHubStore.getState().cancelFlow();
                        }
                      }}
                    >
                      <X size={12} /> {S.abortLabel}
                    </button>
                  )}
                  {showRetry && (
                    <button className="flow-task-retry-btn" onClick={() => void retryAll()}>
                      <RotateCcw size={11} /> {S.retryAllFailed}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function formatElapsed(start: number, end: number | undefined, S: Strings): string {
  const s = Math.max(0, Math.floor(((end ?? Date.now()) - start) / 1000));
  if (s < 60) return S.elapsedSecFmt.replace("%s", String(s));
  const m = Math.floor(s / 60);
  if (m < 60) return S.elapsedMinFmt.replace("%s", String(m)).replace("%s", String(s % 60));
  return S.elapsedHourFmt.replace("%s", String(Math.floor(m / 60))).replace("%s", String(m % 60));
}

type FileGetResult = {
  text?: string;
  data?: string;
  name?: string;
  mime?: string;
};

function ArtifactPanel({ artifacts, minimal = false }: { artifacts: ArtifactInfo[]; minimal?: boolean }) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const roomId = store.currentRoom?.roomId;
  const sessionId = store.currentSession?.sessionId;
  const contextId = roomId ?? sessionId;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("artifactPanelCollapsed") === "1");
  const [preview, setPreview] = useState<(FileGetResult & { name: string }) | null>(null);
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = activeId ? artifacts.find((a) => a.id === activeId) ?? null : null;
  useEffect(() => {
    localStorage.setItem("artifactPanelCollapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  const fetchFile = async (artifact: ArtifactInfo): Promise<FileGetResult | null> => {
    const client = store.client;
    if (!client || !contextId) return null;
    const params = roomId
      ? { roomId, artifactId: artifact.id }
      : { sessionId: contextId, path: artifact.path ?? artifact.id };
    return (await client.call("file.get", params)) as FileGetResult;
  };

  const saveBlob = (name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveText = (name: string, text: string) => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    saveBlob(name, blob);
  };

  const handlePreview = async (a: ArtifactInfo) => {
    try {
      const res = await fetchFile(a);
      if (!res) return;
      setPreview({ ...res, name: String(res.name ?? a.path ?? "preview") });
    } catch (e) {
      alert(S.previewFailedFmt.replace("%s", String(e)));
    }
  };

  const handleDownload = async (a: ArtifactInfo) => {
    try {
      const res = await fetchFile(a);
      if (!res) return;
      const name = String(res.name ?? a.path ?? "download");
      if (typeof res.text === "string") {
        saveText(name, res.text);
      } else if (typeof res.data === "string") {
        const bytes = new Uint8Array(atob(res.data).split("").map((c) => c.charCodeAt(0)));
        const blob = new Blob([bytes], { type: res.mime ?? "application/octet-stream" });
        saveBlob(name, blob);
      }
    } catch (e) {
      alert(S.downloadFailedFmt.replace("%s", String(e)));
    }
  };

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const onDeleteSelected = async () => {
    if (!contextId || selected.size === 0) return;
    const list = Array.from(selected);
    const names = list
      .map((id) => {
        const a = artifacts.find((x) => x.id === id);
        return a ? (a.alias ?? a.id) : id;
      })
      .join(", ");
    if (!window.confirm(S.confirmDeleteArtifactsFmt.replace("%s", String(list.length)).replace("%s", names))) return;
    await Promise.all(list.map((id) => store.removeArtifact(contextId, id)));
    setSelected(new Set());
    setManaging(false);
  };

  const onClearAll = async () => {
    if (!contextId) return;
    if (!window.confirm(S.confirmClearArtifacts)) return;
    await store.clearArtifacts(contextId);
    setSelected(new Set());
    setManaging(false);
    setActiveId(null);
  };

  const onRemoveActive = async () => {
    if (!contextId || !active) return;
    if (!window.confirm(S.confirmDeleteArtifactFmt.replace("%s", active.path ?? active.alias ?? active.id))) return;
    await store.removeArtifact(contextId, active.id);
    setActiveId(null);
  };

  const onQuote = () => active && store.quoteArtifact(active);
  const onPreview = () => active && handlePreview(active);
  const onDownload = () => active && handleDownload(active);

  const manageActions = (
    <div className="artifact-header-actions" onClick={(e) => e.stopPropagation()}>
      {!managing ? (
        <button className="context-action" onClick={() => { setManaging(true); setActiveId(null); }}>{S.manageLabel}</button>
      ) : (
        <>
          <button className="context-action danger" onClick={onClearAll}>{S.clearLabel}</button>
          <button className="context-action danger" onClick={onDeleteSelected} disabled={selected.size === 0}>
            {S.deleteSelected}{selected.size > 0 ? ` (${selected.size})` : ""}
          </button>
          <button
            className="context-action"
            onClick={() => {
              setManaging(false);
              setSelected(new Set());
            }}
          >
            {S.doneLabel}
          </button>
        </>
      )}
    </div>
  );

  const activeToolbar = active ? (
    <div className="artifact-active-toolbar" onClick={(e) => e.stopPropagation()}>
      <span className="artifact-active-name" title={active.summary}>
        {active.path ?? active.alias ?? active.id}
      </span>
      <button className="artifact-action" title={S.quoteLabel} onClick={onQuote}><Quote size={12} /></button>
      <button className="artifact-action" title={S.previewLabel} onClick={onPreview}><Eye size={12} /></button>
      <button className="artifact-action" title={S.downloadLabel} onClick={onDownload}><Download size={12} /></button>
      <button className="artifact-action danger" title={S.deleteLabel} onClick={onRemoveActive}><Trash2 size={12} /></button>
    </div>
  ) : null;

  const list = (
    <div className="artifact-list">
      {artifacts.map((a) => (
        <div
          key={a.id}
          onClick={() => {
            if (managing) toggleSelected(a.id);
            else setActiveId(a.id === activeId ? null : a.id);
          }}
          className={`artifact-item artifact-kind-file ${managing ? "managing" : ""} ${managing && selected.has(a.id) ? "selected" : ""} ${!managing && a.id === activeId ? "active" : ""}`}
          title={a.path ? `${a.path}\n${a.summary}` : a.summary}
        >
          {managing && (
            <input
              type="checkbox"
              checked={selected.has(a.id)}
              onChange={(e) => {
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(a.id);
                  else next.delete(a.id);
                  return next;
                });
              }}
              onClick={(e) => e.stopPropagation()}
            />
          )}
          <div className="artifact-info">
            <span className="artifact-kind-badge">{kindIcon("file")}</span>
            <span className="artifact-author">@{formatAuthor(store.sessionName(a.author), S)}</span>
            <span className="artifact-time">{formatArtifactTime(a.at)}</span>
            <span className="artifact-path" title={a.path ?? a.alias ?? a.id}>{a.path ?? a.alias ?? a.id}</span>
          </div>
        </div>
      ))}
    </div>
  );

  const countText = S.itemsCountFmt.replace("%s", String(artifacts.length));
  const listContent = artifacts.length > 0 ? list : <div className="context-empty">{S.noArtifacts}</div>;

  return (
    <>
      {minimal ? (
        <div className="context-content">
          <div className="context-content-header">
            <span className="context-content-title">{S.artifactsLabel}</span>
            <span className="artifact-count">{countText}</span>
            {manageActions}
          </div>
          {activeToolbar}
          {listContent}
        </div>
      ) : (
        <div className="artifact-panel">
          <div className="artifact-header" onClick={() => setCollapsed(!collapsed)} title={S.collapseToggleTitle}>
            <span className="artifact-title">{collapsed ? "▸ " : "▾ "}{S.artifactsLabel}</span>
            <span className="artifact-count">{countText}</span>
            {manageActions}
          </div>
          {!collapsed && (
            <>
              {activeToolbar}
              {listContent}
            </>
          )}
        </div>
      )}

      {preview && (
        <div className="dialog-backdrop" onClick={() => setPreview(null)}>
          <div className="dialog file-preview" onClick={(e) => e.stopPropagation()}>
            <h4>{preview.name}</h4>
            {preview.text != null ? (
              <pre>{preview.text}</pre>
            ) : preview.data && preview.mime?.startsWith("image/") ? (
              <img
                src={`data:${preview.mime};base64,${preview.data}`}
                alt={preview.name}
                style={{ maxWidth: "100%", maxHeight: "60vh", objectFit: "contain" }}
              />
            ) : (
              <div className="subtitle">{S.binaryFileLabel}</div>
            )}
            <div className="form-row" style={{ justifyContent: "flex-end" }}>
              <button onClick={() => setPreview(null)}>{S.close}</button>
              {preview.text != null && (
                <button onClick={() => navigator.clipboard.writeText(preview.text ?? "").catch(() => {})}>{S.copy}</button>
              )}
              {preview.text != null ? (
                <button onClick={() => saveText(preview.name, preview.text ?? "")}>{S.saveLabel}</button>
              ) : preview.data ? (
                <button
                  onClick={() => {
                    const bytes = new Uint8Array(
                      atob(preview.data!)
                        .split("")
                        .map((c) => c.charCodeAt(0)),
                    );
                    const blob = new Blob([bytes], { type: preview.mime ?? "application/octet-stream" });
                    saveBlob(preview.name, blob);
                  }}
                >
                  {S.saveLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function EventPanel({ events, minimal = false }: { events: EventInfo[]; minimal?: boolean }) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const roomId = store.currentRoom?.roomId;
  const sessionId = store.currentSession?.sessionId;
  const contextId = roomId ?? sessionId;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("eventPanelCollapsed") === "1");
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [clearAction, setClearAction] = useState<string | null>(null);
  const active = activeId ? events.find((e) => e.id === activeId) ?? null : null;
  useEffect(() => {
    localStorage.setItem("eventPanelCollapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  const actionOptions = useMemo(
    () => events.map((e) => e.action).filter((v, i, a) => a.indexOf(v) === i).sort(),
    [events],
  );

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const onDeleteSelected = async () => {
    if (!contextId || selected.size === 0) return;
    const list = Array.from(selected);
    if (!window.confirm(S.confirmDeleteEventsFmt.replace("%s", String(list.length)))) return;
    await Promise.all(list.map((id) => store.removeEvent(contextId, id)));
    setSelected(new Set());
    setManaging(false);
  };

  const onClear = async () => {
    if (!contextId) return;
    const label = clearAction ? S.bracketNameFmt.replace("%s", eventLabel(S, clearAction)) : S.allLabel;
    if (!window.confirm(S.confirmClearEventsFmt.replace("%s", label))) return;
    await store.clearEvents(contextId, clearAction ?? undefined);
    setSelected(new Set());
    setManaging(false);
    setActiveId(null);
  };

  const onRemoveActive = async () => {
    if (!contextId || !active) return;
    if (!window.confirm(S.confirmDeleteEventFmt.replace("%s", active.summary))) return;
    await store.removeEvent(contextId, active.id);
    setActiveId(null);
  };

  const onQuote = () => active && store.quoteEvent(active);

  const clearMenu = (
    <select
      className="context-action event-clear-select"
      value={clearAction ?? ""}
      onChange={(e) => setClearAction(e.target.value || null)}
      onClick={(e) => e.stopPropagation()}
      title={S.clearEventTypeTitle}
    >
      <option value="">{S.clearAllEvents}</option>
      {actionOptions.map((a) => (
        <option key={a} value={a}>{S.clearOnlyFmt.replace("%s", eventLabel(S, a))}</option>
      ))}
    </select>
  );

  const manageActions = (
    <div className="artifact-header-actions" onClick={(e) => e.stopPropagation()}>
      {!managing ? (
        <>
          {clearMenu}
          <button className="context-action" onClick={onClear}>{S.clearLabel}</button>
          <button className="context-action" onClick={() => { setManaging(true); setActiveId(null); }}>{S.manageLabel}</button>
        </>
      ) : (
        <>
          <button className="context-action danger" onClick={onDeleteSelected} disabled={selected.size === 0}>
            {S.deleteSelected}{selected.size > 0 ? ` (${selected.size})` : ""}
          </button>
          <button
            className="context-action"
            onClick={() => {
              setManaging(false);
              setSelected(new Set());
            }}
          >
            {S.doneLabel}
          </button>
        </>
      )}
    </div>
  );

  const activeToolbar = active ? (
    <div className="artifact-active-toolbar" onClick={(e) => e.stopPropagation()}>
      <span className="artifact-active-name" title={active.summary}>
        {active.path || active.summary}
      </span>
      <button className="artifact-action" title={S.quoteLabel} onClick={onQuote}><Quote size={12} /></button>
      <button className="artifact-action danger" title={S.deleteLabel} onClick={onRemoveActive}><Trash2 size={12} /></button>
    </div>
  ) : null;

  const list = (
    <div className="artifact-list event-list">
      {events.map((e) => (
        <div
          key={e.id}
          onClick={() => {
            if (managing) toggleSelected(e.id);
            else setActiveId(e.id === activeId ? null : e.id);
          }}
          className={`artifact-item artifact-kind-event ${managing ? "managing" : ""} ${managing && selected.has(e.id) ? "selected" : ""} ${!managing && e.id === activeId ? "active" : ""}`}
          title={e.summary}
        >
          {managing && (
            <input
              type="checkbox"
              checked={selected.has(e.id)}
              onChange={(ev) => {
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (ev.target.checked) next.add(e.id);
                  else next.delete(e.id);
                  return next;
                });
              }}
              onClick={(ev) => ev.stopPropagation()}
            />
          )}
          <div className="artifact-info">
            <span className="artifact-kind-badge">{eventIcon(e.action)}</span>
            <span className="artifact-author">@{formatAuthor(store.sessionName(e.author), S)}</span>
            <span className="artifact-time">{formatArtifactTime(e.at)}</span>
            <span className="artifact-summary">
              {eventLabel(S, e.action)} · {e.oldPath ? `${e.oldPath} → ` : ""}
              {e.path ?? ""}{e.summary && (!e.path || !e.summary.includes(e.path)) ? ` · ${e.summary}` : ""}
            </span>
          </div>
        </div>
      ))}
    </div>
  );

  const countText = S.itemsCountFmt.replace("%s", String(events.length));
  const listContent = events.length > 0 ? list : <div className="context-empty">{S.noEvents}</div>;

  return (
    <>
      {minimal ? (
        <div className="context-content">
          <div className="context-content-header">
            <span className="context-content-title">{S.eventsLabel}</span>
            <span className="artifact-count">{countText}</span>
            {manageActions}
          </div>
          {activeToolbar}
          {listContent}
        </div>
      ) : (
        <div className="artifact-panel">
          <div className="artifact-header" onClick={() => setCollapsed(!collapsed)} title={S.collapseToggleTitle}>
            <span className="artifact-title">{collapsed ? "▸ " : "▾ "}{S.eventsLabel}</span>
            <span className="artifact-count">{countText}</span>
            {manageActions}
          </div>
          {!collapsed && (
            <>
              {activeToolbar}
              {listContent}
            </>
          )}
        </div>
      )}
    </>
  );
}

function kindIcon(kind: string): ReactNode {
  if (kind === "file") return <FileCode size={13} />;
  return <Pencil size={13} />;
}

function eventIcon(action?: string): ReactNode {
  if (action === "delete") return <Trash2 size={12} />;
  if (action === "rename") return <Pencil size={12} />;
  if (action === "command") return <Zap size={12} />;
  if (action === "test") return <Check size={12} />;
  if (action === "add") return <Plus size={12} />;
  if (action === "modify") return <Pencil size={12} />;
  return <Pencil size={12} />;
}

function eventLabel(S: Strings, action?: string): string {
  if (action === "delete") return S.eventActionDelete;
  if (action === "rename") return S.eventActionRename;
  if (action === "command") return S.eventActionCommand;
  if (action === "test") return S.eventActionTest;
  if (action === "add") return S.eventActionAdd;
  if (action === "modify") return S.eventActionModify;
  return S.eventActionDefault;
}

function FlowTaskItem({ task, showRetry, flowId }: { task: FlowTask; showRetry: boolean; flowId: string }) {
  const [expanded, setExpanded] = useState(false);
  useHubStore((s) => s.lang);
  useHubStore((s) => s.currentRoom?.roomId);
  useHubStore((s) => s.flow?.flowId === flowId);
  useHubStore((s) => s.missionExecutionTarget?.taskId === task.id ? s.missionExecutionTarget : null);
  const store = useHubStore.getState();
  const S = stringsFor(store.lang);
  const statusIcon =
    task.status === "done" ? (
      <Check size={12} />
    ) : task.status === "running" ? (
      <Loader2 size={12} className="spin" />
    ) : task.status === "failed" ? (
      <X size={12} />
    ) : (
      <Circle size={11} />
    );
  const verdicts = (task.verifications ?? []).map((v) => v.verdict.trim().toLowerCase());
  const derivedStatus =
    verdicts.length === 0 ? "unverified" : verdicts.some((v) => v !== "pass") ? "member_nonpass" : "member_pass";
  const verificationStatus =
    task.verificationStatus === "unverified" ||
    task.verificationStatus === "member_pass" ||
    task.verificationStatus === "member_nonpass"
      ? task.verificationStatus
      : derivedStatus;
  const verificationText =
    verificationStatus === "member_pass"
      ? S.verificationStatusMemberPass
      : verificationStatus === "member_nonpass"
        ? S.verificationStatusMemberNonpass
        : S.verificationStatusUnverified;
  const ac = task.automaticCheck?.status === "not_run" ? undefined : task.automaticCheck;
  const blockedDetail =
    ac?.reason === "check_unapproved"
      ? S.checkUnapproved
      : ac?.reason === "command_mismatch"
        ? S.checkCommandMismatch
        : ac?.reason && /^[a-z_]+$/.test(ac.reason)
          ? ac.reason
          : undefined;
  const automaticCheckText =
    ac?.status === "exited_zero"
      ? S.automaticCheckExitedZero
      : ac?.status === "exited_nonzero"
        ? ac.exitCode !== undefined
          ? S.automaticCheckExitedNonzero.replace("%s", String(ac.exitCode))
          : S.automaticCheckBlocked
        : ac?.status === "blocked"
          ? S.automaticCheckBlocked + (blockedDetail ? `（${blockedDetail}）` : "")
          : ac?.status === "timed_out"
            ? S.automaticCheckTimedOut
            : S.automaticCheckNotRun;
  const automaticCheckExtra = [
    ac?.snapshotHash && /^[0-9a-f]{64}$/.test(ac.snapshotHash)
      ? S.automaticCheckSnapshot.replace("%s", ac.snapshotHash.slice(0, 12))
      : null,
    ac?.snapshotCurrent === true ? S.snapshotCurrentTrue : null,
    ac?.stdoutTruncated || ac?.stderrTruncated ? S.automaticCheckTruncated : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const backendStatusText =
    task.backendClaimStatus === "matched"
      ? S.backendClaimMatchLabel
      : task.backendClaimStatus === "missing_member_command"
        ? S.backendStatusMissingCommand
        : task.backendClaimStatus === "missing_member_exit_code"
          ? S.backendStatusMissingExit
          : task.backendClaimStatus === "no_completed_backend_run"
            ? S.backendStatusNoRun
            : task.backendClaimStatus === "backend_exit_unknown"
              ? S.backendStatusUnknownExit
              : task.backendClaimStatus === "backend_mismatch"
                ? S.backendStatusMismatch
                : undefined;
  const handleRetry = async () => {
    const client = store.client;
    const roomId = store.currentRoom?.roomId;
    if (!client || !roomId) return;
    try {
      await client.call("room.retryTasks", { roomId, taskIds: [task.id] });
    } catch { /* ignore */ }
  };
  const showRetryBtn = showRetry && task.status === "failed";
  // 过程并入详情：批次键 flowId+taskId+sessionId+dispatchedAt 隔离缓存与开关状态；
  // running 展开直看内存缓冲，完成态按 [dispatchedAt, finishedAt] 窗口读会话历史
  const batchKey = `${flowId}:${task.id}:${task.sessionId}:${task.dispatchedAt ?? 0}`;
  const [procLoading, setProcLoading] = useState(false);
  const [procItems, setProcItems] = useState<ChatItem[] | null>(null);
  const [procOpen, setProcOpen] = useState<boolean | null>(null);
  const fetchProcessItems = store.fetchProcessItems;
  const isLiveFlow = !!store.flow?.flowId && store.flow.flowId === flowId;
  const procEligible =
    task.status === "running"
      ? isLiveFlow && (task.dispatchedAt ?? 0) > 0
      : task.status !== "pending" &&
        (task.dispatchedAt ?? 0) > 0 &&
        (task.finishedAt ?? 0) >= (task.dispatchedAt ?? 0);
  const procOpenResolved = procOpen ?? task.status === "running";
  const procVisible = expanded && procEligible && procOpenResolved;
  const procIdentity = `${flowId}:${task.id}:${task.sessionId}:${task.dispatchedAt ?? 0}:${task.status}:${task.finishedAt ?? 0}`;
  const prevBatch = useRef(batchKey);
  const prevProcIdentity = useRef(procIdentity);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const navT = store.missionExecutionTarget;
  const navTaskHit =
    navT != null &&
    navT.roomId === store.currentRoom?.roomId &&
    navT.flowId === flowId &&
    navT.taskId === task.id &&
    (navT.dispatchedAt == null || navT.dispatchedAt === task.dispatchedAt);
  const navNonce = navTaskHit ? navT!.nonce : 0;
  useEffect(() => {
    if (!navNonce) return;
    setExpanded(true);
    if (task.status !== "pending") setProcOpen(navT!.dispatchedAt != null);
    requestAnimationFrame(() =>
      rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
  }, [navNonce]);
  useEffect(() => {
    if (prevBatch.current === batchKey) return;
    prevBatch.current = batchKey;
    setProcOpen(null);
    setProcItems(null);
    setProcLoading(false);
  }, [batchKey]);
  useEffect(() => {
    if (!procVisible) return;
    let alive = true;
    let inFlight = false;
    if (prevProcIdentity.current !== procIdentity) {
      prevProcIdentity.current = procIdentity;
      setProcItems(null);
    }
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      setProcLoading(true);
      const items = await fetchProcessItems(task.sessionId, {
        running: task.status === "running",
        from: task.dispatchedAt,
        to: task.finishedAt,
      });
      inFlight = false;
      if (!alive) return;
      if (items !== null) setProcItems(items);
      setProcLoading(false);
    };
    void load();
    const timer = task.status === "running" ? setInterval(() => void load(), 2000) : undefined;
    return () => {
      alive = false;
      if (timer !== undefined) clearInterval(timer);
    };
  }, [procVisible, procIdentity, fetchProcessItems, task.sessionId, task.status, task.dispatchedAt, task.finishedAt]);
  const procScrollRef = useRef<HTMLDivElement | null>(null);
  // 「已在底部才跟随」：记录视口是否贴底（24px 阈值），running 轮询新条目仅贴底时才滚；
  // 首滚等双帧 reflow 后瞬时定位
  const procAtBottom = useRef(true);
  const procScrolledOnce = useRef(false);
  useEffect(() => {
    if (!procVisible) {
      procScrolledOnce.current = false;
      procAtBottom.current = true;
      return;
    }
    const el = procScrollRef.current;
    if (!el || !procItems?.length) return;
    const first = !procScrolledOnce.current;
    if (!first && !procAtBottom.current) return;
    procScrolledOnce.current = true;
    const doScroll = () => {
      el.scrollTop = el.scrollHeight;
    };
    if (first) requestAnimationFrame(() => requestAnimationFrame(doScroll));
    else doScroll();
  }, [procVisible, procItems]);
  return (
    <div
      ref={rootRef}
      className={`flow-task flow-task-${task.status}`}
      data-task-id={task.id}
      data-dispatched-at={task.dispatchedAt ?? 0}
    >
      <span className={`flow-task-status flow-status-${task.status}`}>{statusIcon}</span>
      <div className="flow-task-body">
        <div
          className="flow-task-line"
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setExpanded((v) => !v);
            }
          }}
          style={{ cursor: "pointer" }}
        >
          <span className="flow-task-name">@{task.name}</span>
          <span className="flow-task-desc" title={task.task}>{task.task}</span>
          {task.retries && task.retries > 0 && (
            <span className="flow-task-badge">{S.retryBadge.replace("%s", String(task.retries))}</span>
          )}
          {task.waitingFor && (
            <span
              className="flow-task-badge flow-badge-help"
              title={task.waitingQuestion ?? S.waitingHelpHint}
            >
              🆘 {task.waitingFor === "user" ? S.helpBadgeUser : S.helpBadgeMember.replace("%s", task.waitingFor)}
            </span>
          )}
          <span className="flow-task-expand">{expanded ? "▾" : "▸"}</span>
        </div>
        {expanded && (
          <div className="flow-task-detail">
            <div className="flow-task-full">{task.task.trim()}</div>
            {task.failureMessage && (
              <div className="flow-task-error">{task.failureMessage}</div>
            )}
            {task.status === "done" && (
              <>
                <div className="flow-task-meta">{S.verificationStatusLabel}{verificationText}</div>
                {ac !== undefined && (ac.status !== "exited_zero" || automaticCheckExtra !== "" || ac.snapshotCurrent === false) && (
                  <div className="flow-task-meta">{S.automaticCheckLabel}{automaticCheckText}</div>
                )}
                {automaticCheckExtra && (
                  <div className="flow-task-meta">{automaticCheckExtra}</div>
                )}
                {ac?.snapshotCurrent === false && (
                  <div className="flow-task-error">{S.snapshotCurrentFalse}</div>
                )}
              </>
            )}
            {task.dependsOn.length > 0 && (
              <div className="flow-task-meta">{S.dependsOnLabel}{task.dependsOn.join(", ")}</div>
            )}
            {task.output?.trim() && (
              <div className="flow-task-output">{task.output.trim()}</div>
            )}
            {(task.baseline || task.diff || task.reproSteps || task.verifyCommand || task.verifyCheckId) && (
              <details className="flow-task-deliverable">
                <summary className="flow-task-meta">{S.deliverableEvidence}</summary>
                {task.baseline && <pre className="flow-verify-output">{S.evidenceBaselineLabel}{task.baseline}</pre>}
                {task.diff && <pre className="flow-verify-output">{S.evidenceDiffLabel}{task.diff}</pre>}
                {task.reproSteps && task.reproSteps.length > 0 && (
                  <>
                    <div className="flow-verify-line">{S.evidenceReproStepsLabel}</div>
                    <ol className="flow-verify-steps">
                      {task.reproSteps.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  </>
                )}
                {(task.verifyCommand || task.verifyStdout || task.verifyStderr) && (
                  <div className="flow-verify-line">{S.memberReportedLabel}</div>
                )}
                {task.verifyCommand && (
                  <div className="flow-verify-line">
                    {S.verificationCommandLabel}{task.verifyCommand}
                    {task.verifyExitCode !== undefined ? S.verificationExitCodeSuffix.replace("%s", String(task.verifyExitCode)) : ""}
                  </div>
                )}
                {task.verifyStdout && <pre className="flow-verify-output">{`${S.evidenceStdoutLabel}\n${task.verifyStdout}`}</pre>}
                {task.verifyStderr && <pre className="flow-verify-output">{S.evidenceStderrLabel}{task.verifyStderr}</pre>}
                {task.verifyCheckId && (
                  <div className="flow-verify-line">{S.presetCheckRequested.replace("%s", task.verifyCheckId)}</div>
                )}
              </details>
            )}
            {task.waitingQuestion && (
              <div className="flow-task-help">
                {task.waitingFor === "user" ? S.helpRequestUser : S.helpRequestMember.replace("%s", task.waitingFor ?? "")}{task.waitingQuestion}
              </div>
            )}
            {task.verifications?.map((v, i) => (
              <details key={i} className="flow-task-verify">
                <summary className="flow-task-meta">
                  {S.verificationBy.replace("%s", v.by)}<span className="flow-verdict">{v.verdict}</span>
                  {v.evidence ? <span className="flow-verify-summary"> — {v.evidence}</span> : null}
                </summary>
                {v.backendToolCallId && (
                  <div className="flow-verify-line">{S.backendVerificationCall.replace("%s", v.backendToolCallId)}</div>
                )}
                {v.evidenceDetail && (
                  <div className="flow-verify-detail">
                    {v.evidenceDetail.summary && <div className="flow-verify-line">{S.evidenceSummaryLabel}{v.evidenceDetail.summary}</div>}
                    {(v.evidenceDetail.command || v.evidenceDetail.exitCode !== undefined || v.evidenceDetail.stdout || v.evidenceDetail.stderr) && (
                      <div className="flow-verify-line">{S.memberReportedLabel}</div>
                    )}
                    {v.evidenceDetail.command && (
                      <div className="flow-verify-line">{S.evidenceCommandLabel}{v.evidenceDetail.command}</div>
                    )}
                    {v.evidenceDetail.exitCode !== undefined && (
                      <div className="flow-verify-line">{S.evidenceExitCodeLabel}{v.evidenceDetail.exitCode}</div>
                    )}
                    {v.evidenceDetail.stdout && (
                      <pre className="flow-verify-output">{`${S.evidenceStdoutLabel}\n${v.evidenceDetail.stdout}`}</pre>
                    )}
                    {v.evidenceDetail.stderr && (
                      <pre className="flow-verify-output">{S.evidenceStderrLabel}{v.evidenceDetail.stderr}</pre>
                    )}
                    {v.evidenceDetail.baseline && (
                      <pre className="flow-verify-output">{S.evidenceBaselineLabel}{v.evidenceDetail.baseline}</pre>
                    )}
                    {v.evidenceDetail.diff && (
                      <pre className="flow-verify-output">{S.evidenceDiffLabel}{v.evidenceDetail.diff}</pre>
                    )}
                    {v.evidenceDetail.reproSteps && v.evidenceDetail.reproSteps.length > 0 && (
                      <>
                        <div className="flow-verify-line">{S.evidenceReproStepsLabel}</div>
                        <ol className="flow-verify-steps">
                          {v.evidenceDetail.reproSteps.map((s, j) => (
                            <li key={j}>{s}</li>
                          ))}
                        </ol>
                      </>
                    )}
                  </div>
                )}
              </details>
            ))}
            {((task.backendRuns?.length ?? 0) > 0 ||
              (task.verifyCommand !== undefined && backendStatusText !== undefined)) && (
              <div className="flow-verify-detail">
                <div className="flow-task-meta">{S.backendRunsLabel}</div>
                {(task.backendRuns ?? []).filter((r) => !(r.status === "completed" && r.exitCode === undefined)).map((r, i) => (
                  <div key={i} className="flow-verify-line">
                    {r.toolCallId} ·{" "}
                    {r.status === "completed" ? S.backendRunCompleted : r.status === "failed" ? S.backendRunFailed : r.status}
                    {" · "}
                    {r.exitCode !== undefined ? `${S.evidenceExitCodeLabel}${r.exitCode}` : (r.status === "completed" ? "" : S.backendExitUnknown)}
                  </div>
                ))}
                {backendStatusText !== undefined ? (
                  <div className="flow-verify-line">{backendStatusText}</div>
                ) : (
                  task.backendClaimMatch && (
                    <div className="flow-verify-line">{S.backendClaimMatchLabel}</div>
                  )
                )}
              </div>
            )}
            {task.status === "pending" && task.dependsOn.length === 0 && (
              <div className="flow-task-meta">{S.taskWaitingDispatch}</div>
            )}
            {task.status !== "pending" && (
              <div className="flow-task-process">
                <button
                  type="button"
                  className="flow-task-meta flow-task-proc-toggle"
                  aria-expanded={procOpenResolved}
                  onClick={() => setProcOpen(!procOpenResolved)}
                >
                  {procOpenResolved ? "▾" : "▸"} {S.viewProcess}
                  {task.status === "running" && (
                    <span className="process-running">{S.processRunning}</span>
                  )}
                </button>
                {procOpenResolved &&
                  (!procEligible ? (
                    <div className="flow-task-proc-note">{S.processUnavailable}</div>
                  ) : procLoading && procItems === null ? (
                    <div className="process-step-line">{S.processLoading}</div>
                  ) : procItems === null ? (
                    <div className="process-step-line process-error">{S.processUnavailable}</div>
                  ) : procItems.length === 0 ? (
                    <div className="process-step-line">
                      {task.status === "running" ? S.processRunning : S.processEmpty}
                    </div>
                  ) : (
                    <div
                      ref={procScrollRef}
                      className="proc-scroll"
                      onScroll={(e) => {
                        const el = e.currentTarget;
                        procAtBottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
                      }}
                    >
                      <ProcessSteps items={procItems} />
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
        {showRetryBtn && (
          <button className="flow-task-retry-btn" onClick={handleRetry}>
            <RotateCcw size={11} /> {S.retryAction}
          </button>
        )}
        {task.artifacts.length > 0 && (
          <div className="flow-artifacts">
            {task.artifacts.map((a, i) => (
              <button
                key={i}
                className="flow-artifact"
                onClick={() => copyArtifact(S, a)}
                title={a.path ? S.copyPathHint.replace("%s", a.path) : S.copySummaryHint}
              >
                [{a.type}] {a.path ? `${a.path} · ` : ""}{a.summary.slice(0, 80)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function formatQuotaReset(unix: number): string {
  return new Date(unix * 1000).toLocaleString(undefined, {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function copyArtifact(S: Strings, a: FlowArtifact) {
  const text = a.path ? `${a.path}\n${a.summary}` : a.summary;
  navigator.clipboard
    .writeText(text)
    .then(() => alert(S.copiedPathFmt.replace("%s", a.path || a.summary.slice(0, 40))))
    .catch(() => {});
}

function ModelPicker() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const [filter, setFilter] = useState(store.modelFilter);
  const [selectedBackend, setSelectedBackend] = useState<string>("all");
  const [selectedTiers, setSelectedTiers] = useState<string[]>([]);
  const [selectedVendors, setSelectedVendors] = useState<string[]>([]);
  const [activeUid, setActiveUid] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingFocusUid = useRef<string | null>(null);

  const isRoom = !!store.currentRoom;
  const memberModels = store.roomMemberModels;
  const selectedMember = store.selectedMemberSession;
  const memberEntries = Object.entries(memberModels);
  const effectiveMember = isRoom
    ? (selectedMember && memberModels[selectedMember] ? selectedMember : memberEntries[0]?.[0])
    : undefined;
  const pickerBackend = isRoom
    ? (memberModels[effectiveMember ?? ""]?.backendType ?? memberModels[effectiveMember ?? ""]?.backend ?? "devin")
    : (store.currentSession?.backendType ?? store.currentSession?.agent ?? "devin");

  useEscapeClose(store.closeModelPicker);

  useEffect(() => {
    setFilter(store.modelFilter);
  }, [store.modelFilter]);

  // 群聊模式切换成员时清空 tier/vendor 筛选（模型列表已换为成员后端）
  useEffect(() => {
    if (isRoom) {
      setSelectedTiers([]);
      setSelectedVendors([]);
    }
  }, [effectiveMember, isRoom]);

  const costOrder = ["Free", "Low cost", "Med cost", "High cost"];
  const availableVendors = useMemo(
    () => [...new Set(store.modelList.map((m) => m.vendor).filter(Boolean))].sort(),
    [store.modelList],
  );
  const availableTiers = useMemo(
    () =>
      [...new Set(store.modelList.map((m) => m.costTier).filter(Boolean))].sort(
        (a, b) => costOrder.indexOf(a) - costOrder.indexOf(b),
      ),
    [store.modelList],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let models = store.modelList;

    // 按后端过滤（仅单聊模式，群聊已按成员后端加载）
    if (!isRoom && selectedBackend !== "all") {
      models = models.filter(m => m.backend === selectedBackend);
    }
    // 按费用层级过滤（多选，单聊/群聊通用）
    if (selectedTiers.length > 0) {
      models = models.filter((m) => selectedTiers.includes(m.costTier));
    }
    // 按供应商过滤（多选，单聊/群聊通用）
    if (selectedVendors.length > 0) {
      models = models.filter((m) => selectedVendors.includes(m.vendor));
    }

    // 按搜索词过滤
    if (q) {
      models = models.filter(
        (m) =>
          m.uid.toLowerCase().includes(q) ||
          m.label.toLowerCase().includes(q) ||
          m.family.toLowerCase().includes(q) ||
          m.vendor.toLowerCase().includes(q) ||
          m.aliases.some((a) => a.toLowerCase().includes(q)),
      );
    }

    return models;
  }, [filter, store.modelList, selectedBackend, selectedTiers, selectedVendors, isRoom]);

  const activeModel = filtered.find((m) => m.uid === activeUid)
    ?? filtered.find((m) => m.isCurrent)
    ?? filtered[0];

  useEffect(() => {
    if (!activeModel || !listRef.current) return;
    const row = Array.from(listRef.current.querySelectorAll<HTMLElement>("[data-model-uid]"))
      .find((el) => el.dataset.modelUid === activeModel.uid);
    row?.scrollIntoView({ block: "nearest" });
    if (pendingFocusUid.current === activeModel.uid) {
      pendingFocusUid.current = null;
      row?.focus();
    }
  }, [activeModel?.uid]);

  const hasFilters =
    filter.trim() !== "" || selectedBackend !== "all" || selectedTiers.length > 0 || selectedVendors.length > 0;
  const clearFilters = () => {
    setFilter("");
    setSelectedBackend("all");
    setSelectedTiers([]);
    setSelectedVendors([]);
  };
  const toggleIn = (list: string[], v: string, setList: (next: string[]) => void) =>
    setList(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  // 按后端分组（仅单聊模式）
  const groupedByBackend = useMemo(() => {
    const groups: Record<string, ModelInfo[]> = {};
    filtered.forEach(m => {
      const backend = m.backend || "devin";
      if (!groups[backend]) groups[backend] = [];
      groups[backend].push(m);
    });
    return groups;
  }, [filtered]);

  const backendNames: Record<string, string> = Object.fromEntries(
    ["devin", "claude", "codex", "opencode", "openclaw", "deepseek", "codebuddy", "goose", "custom"].map((b) => [b, backendDisplayName(b, S)]),
  );

  const recentRows = useMemo(() => {
    const rows: ModelInfo[] = [];
    for (const uid of recentModelsFor(store.modelRecents, pickerBackend)) {
      const model = resolveRecentModel(uid, store.modelList);
      if (!model || model.isCurrent || rows.some((it) => it.uid === model.uid)) continue;
      rows.push(model);
      if (rows.length >= 4) break;
    }
    return rows;
  }, [store.modelRecents, pickerBackend, store.modelList]);

  const handleSwitch = (m: ModelInfo) => {
    if (isRoom && effectiveMember) {
      void store.switchModelForMember(effectiveMember, m);
    } else {
      void store.switchModel(m);
    }
  };

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const navigatingModels = target === searchRef.current || !!target.closest(".model-option");
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && navigatingModels) {
      if (filtered.length === 0) return;
      event.preventDefault();
      const currentIndex = activeModel ? filtered.findIndex((m) => m.uid === activeModel.uid) : -1;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = filtered[(Math.max(0, currentIndex) + delta + filtered.length) % filtered.length];
      pendingFocusUid.current = next.uid;
      setActiveUid(next.uid);
      return;
    }
    if (event.key === "Enter" && event.target === searchRef.current && activeModel) {
      event.preventDefault();
      handleSwitch(activeModel);
    }
  };

  const renderModelButton = (m: ModelInfo) => {
    const description = [m.family, m.vendor, ...m.aliases].filter(Boolean).join(" · ");
    const keyboardActive = activeModel?.uid === m.uid;
    return (
      <button
        type="button"
        key={m.uid}
        data-model-uid={m.uid}
        className={`model-option ${m.isCurrent ? "active" : ""} ${keyboardActive ? "keyboard-active" : ""}`}
        tabIndex={keyboardActive ? 0 : -1}
        onClick={() => handleSwitch(m)}
        onFocus={() => setActiveUid(m.uid)}
      >
        <span className="model-option-text">
          <span className="model-option-title">
            <span className="model-option-name">
              {m.label || m.uid}
              {m.isCurrent && <span className="model-current-badge">{S.modelCurrentLabel}</span>}
            </span>
            <span className={`subtitle model-cost ${costTierClass(m.costTier)}`}>{m.costTier}</span>
          </span>
          <span className="model-option-uid">{m.uid}</span>
          <span className="model-option-subtitle">{description}</span>
          {m.costSummary && <span className="model-option-subtitle">{m.costSummary}</span>}
        </span>
        <span className="model-option-check" aria-hidden="true">{m.isCurrent && <Check size={16} />}</span>
      </button>
    );
  };

  const quota = store.backendQuota;
  const pickerConn = isRoom
    ? (memberModels[effectiveMember ?? ""]?.connectionId ?? store.currentRoom?.memberConns?.[effectiveMember ?? ""])
    : undefined;
  const pickerCaps = isRoom
    ? store.sessions.find((s) => s.sessionId === effectiveMember && (!pickerConn || !s.connectionId || s.connectionId === pickerConn))?.caps
    : store.currentSession?.caps;
  const showQuota = (pickerCaps?.quota ?? (pickerBackend === "devin")) && quota?.available;
  const configTargetSid = isRoom ? effectiveMember : store.currentSession?.sessionId;
  const configOpts = store.sessionConfigOptions;
  const hasSideContent = !!(showQuota || (configTargetSid && configOpts.length > 0));
  const optLabel = (opt: SessionConfigOption) =>
    opt.id === "mode" ? S.sessionOptionMode
      : opt.id === "thought_level" ? S.sessionOptionThinking
      : opt.id === "speed" ? S.sessionOptionSpeed
      : opt.name;

  return (
    <div className="model-picker-backdrop" onClick={store.closeModelPicker}>
      <div
        className="model-picker"
        role="dialog"
        aria-modal="true"
        aria-label={S.modelListTitle}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handlePickerKeyDown}
      >
        <div className="model-picker-header">
          <div className="model-picker-heading">
            <span className="model-picker-title">{S.modelListTitle}</span>
            <span className="model-picker-current">{store.modelCurrent}</span>
          </div>
          <span className="model-picker-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                if (isRoom && effectiveMember) void store.refreshModelListForMember(effectiveMember);
                else void store.refreshModelList();
                void store.refreshBackendQuota(true);
              }}
              title={S.refreshTitle}
            >
              <RotateCcw size={14} />
            </button>
            <button type="button" className="icon-btn" onClick={store.closeModelPicker} title={S.closeEscTitle}>
              <X size={15} />
            </button>
          </span>
        </div>
        <div className={`model-picker-body ${hasSideContent ? "" : "no-side"}`}>
          <section className="model-picker-main" aria-label={S.modelListTitle}>
            <div className="model-picker-search">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.currentTarget.value)}
                placeholder={S.modelFilterHint}
              />
            </div>
            {recentRows.length > 0 && (
              <div className="model-picker-recents" aria-label={S.modelRecentLabel}>
                <span className="model-picker-section-label">{S.modelRecentLabel}</span>
                {recentRows.map((model) => (
                  <button
                    type="button"
                    key={model.uid}
                    className="model-chip"
                    title={model.uid}
                    onClick={() => handleSwitch(model)}
                  >
                    {model.label || model.uid}
                  </button>
                ))}
              </div>
            )}
            {isRoom ? (
              // 群聊模式：成员标签栏
              <div className="model-picker-backends model-picker-tabs">
                {memberEntries.map(([sid, info]) => (
                  <button
                    type="button"
                    key={sid}
                    className={effectiveMember === sid ? "active" : ""}
                    onClick={() => store.selectMemberForModel(sid)}
                    title={info.backend}
                  >
                    @{info.name}
                  </button>
                ))}
              </div>
            ) : (
              // 单聊模式：后端标签栏
              <div className="model-picker-backends model-picker-tabs">
                <button
                  type="button"
                  className={selectedBackend === "all" ? "active" : ""}
                  onClick={() => setSelectedBackend("all")}
                >
                  {S.allLabel}
                </button>
                {Object.entries(backendNames).map(([key, name]) => (
                  <button
                    type="button"
                    key={key}
                    className={selectedBackend === key ? "active" : ""}
                    onClick={() => setSelectedBackend(key)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {(availableTiers.length > 1 || availableVendors.length > 1 || hasFilters) && (
              <div className="model-picker-filterbar">
                {availableTiers.length > 1 && (
                  <div className="model-picker-chip-row">
                    {availableTiers.map((tier) => (
                      <button
                        type="button"
                        key={tier}
                        className={`model-chip ${selectedTiers.includes(tier) ? "active" : ""}`}
                        onClick={() => toggleIn(selectedTiers, tier, setSelectedTiers)}
                      >
                        {tier}
                      </button>
                    ))}
                  </div>
                )}
                {availableVendors.length > 1 && (
                  <div className="model-picker-chip-row">
                    {availableVendors.map((vendor) => (
                      <button
                        type="button"
                        key={vendor}
                        className={`model-chip ${selectedVendors.includes(vendor) ? "active" : ""}`}
                        onClick={() => toggleIn(selectedVendors, vendor, setSelectedVendors)}
                      >
                        {vendor}
                      </button>
                    ))}
                  </div>
                )}
                {hasFilters && (
                  <button type="button" className="model-picker-clear" onClick={clearFilters}>
                    {S.modelClearFilters}
                  </button>
                )}
              </div>
            )}
            <div className="model-picker-list" ref={listRef}>
              {filtered.length === 0 && <div className="empty">{S.modelNoResults}</div>}
              {isRoom ? (
                // 群聊模式：直接列表（已按成员后端过滤）
                filtered.map(renderModelButton)
              ) : (
                // 单聊模式：按后端分组
                Object.entries(groupedByBackend).map(([backend, models]) => (
                  <div key={backend} className="model-backend-group">
                    <div className="model-backend-name">{backendNames[backend] || backend}</div>
                    {models.map(renderModelButton)}
                  </div>
                ))
              )}
            </div>
          </section>
          {hasSideContent && <aside className="model-picker-side">
            {showQuota && (
              <section className="quota-card model-picker-quota">
                <div className="quota-card-title">
                  {S.backendQuotaFmt.replace("%s", backendDisplayName(pickerBackend, S))}{quota.planName ? ` · ${quota.planName}` : ""}
                </div>
                {([
                  [S.quotaToday, quota.daily],
                  [S.quotaWeek, quota.weekly],
                ] as const).map(([label, w]) => w && (
                  <div className="quota-row" key={label}>
                    <span className="quota-label">{label}</span>
                    <span className="quota-bar"><span style={{ width: `${w.usedPercent}%` }} /></span>
                    <span className="quota-pct">{w.usedPercent}%</span>
                    {w.resetAtUnix && <span className="quota-reset">{S.quotaResetFmt.replace("%s", formatQuotaReset(w.resetAtUnix))}</span>}
                  </div>
                ))}
              </section>
            )}
            {configTargetSid && configOpts.length > 0 && (
              <section className="model-picker-config" aria-label={S.modelSessionConfig}>
                <h3>{S.modelSessionConfig}</h3>
                <div className="model-picker-config-rows">
                  {configOpts.map((opt) => {
                    const inferredType = opt.type || ((opt.options ?? []).length ? "select" : typeof opt.currentValue === "boolean" ? "boolean" : "string");
                    const scalarInput = (opt.options ?? []).length === 0 && inferredType !== "boolean";
                    return (
                      <div className={`session-config-row ${scalarInput ? "scalar" : ""}`} key={opt.id}>
                        <span className="session-config-label" title={opt.name}>{optLabel(opt)}</span>
                        <span className="session-config-control">
                          <SessionConfigControl
                            opt={opt}
                            S={S}
                            onChange={(value) => void store.setSessionConfigOption(configTargetSid, opt.id, value)}
                          />
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </aside>}
        </div>
      </div>
    </div>
  );
}


function attachTextPreviewable(mime: string, name: string): boolean {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return mime.startsWith("text/") || mime === "application/json" || mime === "application/xml" ||
    mime.endsWith("+json") || mime.endsWith("+xml") || (mime === "" && ATTACH_TEXT_EXT.has(ext));
}

function AttachmentCell({ a, onImageClick }: {
  a: { mimeType: string; base64: string; name?: string };
  onImageClick?: (src: string, name?: string) => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const isImage = (a.mimeType || "").startsWith("image/");
  if (isImage) {
    return (
      <img
        className="message-image"
        src={`data:${a.mimeType};base64,${a.base64}`}
        alt={a.name}
        onClick={() => onImageClick?.(`data:${a.mimeType};base64,${a.base64}`, a.name)}
      />
    );
  }
  const previewable = attachTextPreviewable(a.mimeType, a.name ?? "");
  return (
    <>
      <button
        className={`attachment-cell ${previewable ? "previewable" : ""}`}
        title={a.name}
        onClick={() => {
          if (!previewable) return;
          try {
            const bytes = Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0));
            setPreview(new TextDecoder("utf-8").decode(bytes.subarray(0, 12000)));
          } catch { /* ignore */ }
        }}
      >
        <FileCode size={14} />
        <span>{a.name || a.mimeType}</span>
      </button>
      {preview !== null && (
        <div className="attach-preview-overlay" onClick={() => setPreview(null)}>
          <pre className="attach-preview-body" onClick={(e) => e.stopPropagation()}>{preview}</pre>
        </div>
      )}
    </>
  );
}
