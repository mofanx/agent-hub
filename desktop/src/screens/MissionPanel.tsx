import { useEffect, useMemo, useRef, useState } from "react";
import { useHubStore } from "../hub/store";
import { missionStatusLabel, stringsFor, type Strings } from "../hub/strings";
import type { DecisionInfo, MissionInfo } from "../hub/types";
function contextSummary(d: DecisionInfo): string {
  const c = d.context;
  if (!c) return "";
  if (c.redacted === true) return "redacted";
  const parts: string[] = [];
  for (const k of ["command", "path", "url", "kind", "name"]) {
    const v = c[k];
    if (typeof v === "string" && v) parts.push(v.slice(0, 80));
  }
  return parts.join(" · ");
}

function MissionCleanupSection() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const groups = useMemo(() => {
    const byRoom = new Map<string, MissionInfo[]>();
    for (const m of store.missions.filter((x) => x.status !== "closed")) {
      const list = byRoom.get(m.roomId) ?? [];
      list.push(m);
      byRoom.set(m.roomId, list);
    }
    return [...byRoom.entries()].map(([roomId, missions]) => ({
      roomId,
      roomName: store.rooms.find((r) => r.roomId === roomId)?.name ?? roomId,
      missions: missions.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    }));
  }, [store.missions, store.rooms]);
  if (groups.length === 0) return null;
  const closeOne = async (m: MissionInfo) => {
    if (busyKey || !confirm(S.missionStopConfirm)) return;
    setBusyKey(m.id);
    try { await store.stopMission(m.id); } finally { setBusyKey(null); }
  };
  const closeAll = async (roomId: string, count: number) => {
    if (busyKey || !confirm(S.missionCloseAllConfirm.replace("%d", String(count)))) return;
    setBusyKey(`all:${roomId}`);
    try { await store.closeAllMissions(roomId); } finally { setBusyKey(null); }
  };
  return (
    <details className="mission-cleanup">
      <summary className="home-section-title">{S.missionCleanupTitle} ({groups.reduce((n, g) => n + g.missions.length, 0)})</summary>
      <div className="home-recent">
        {groups.map((g) => (
          <div key={g.roomId} className="home-recent-item mission-item">
            <div className="nav-text" style={{ flex: 1 }}>
              <span className="nav-title">{g.roomName}</span>
              {g.missions.map((m) => (
                <span className="nav-sub" key={m.id}>
                  {missionStatusLabel(S, m.status)} · {m.goal}
                  {" "}
                  <button className="link" disabled={busyKey !== null} onClick={() => store.openMission(m.id)}>{S.missionOpenTitle}</button>
                  {" "}
                  <button className="link" disabled={busyKey !== null} onClick={() => void closeOne(m)}>{S.missionClose}</button>
                </span>
              ))}
            </div>
            <button className="secondary" disabled={busyKey !== null} onClick={() => void closeAll(g.roomId, g.missions.length)}>
              {S.missionCloseAll}
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

function DecisionSection() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const [busyId, setBusyId] = useState<string | null>(null);
  const list = store.pendingDecisions;
  if (list.length === 0) return null;
  const ago = (at: number) => Math.max(0, Math.floor((Date.now() - at) / 60000));
  const respond = async (d: DecisionInfo, optionId: string) => {
    if (busyId) return;
    setBusyId(d.requestId + optionId);
    try {
      await store.respondToDecision(d, optionId);
    } finally {
      setBusyId(null);
    }
  };
  return (
    <>
      <div className="home-section-title">{S.decisionSection} ({list.length})</div>
      <div className="home-recent">
        {list.map((d) => {
          const summary = contextSummary(d);
          return (
            <div key={d.decisionId} className="home-recent-item mission-item">
              <div className="nav-text" style={{ flex: 1 }}>
                <span className="nav-title">{d.title}</span>
                <span className="nav-sub">
                  {S.decisionFrom} {d.requestedBy}
                  {d.roomId
                    ? ` · ${store.rooms.find((r) => r.roomId === d.roomId)?.name ?? d.roomId}`
                    : ` · ${d.sessionId.slice(0, 8)}`} ·{" "}
                  {S.decisionWaitingFmt.replace("%s", String(ago(d.at)))}
                </span>
                {summary && (
                  <span className="nav-sub">
                    {summary === "redacted" ? S.decisionRedacted : summary}
                  </span>
                )}
              </div>
              {d.type === "permission" ? (
                <div className="permission-options">{d.options.map((o) => (
                  <button
                    key={o.id}
                    className="secondary"
                    disabled={busyId !== null}
                    onClick={() => void respond(d, o.id)}
                  >
                    {/* hub 合成粒度选项按稳定 id 本地化（label 仅为英文兜底） */}
                    {o.id === "__hub_always_tool__" ? S.decisionAlwaysTool
                      : o.id === "__hub_always_session__" ? S.decisionAlwaysSession
                        : o.id === "__hub_task__" ? S.decisionAllowTask
                          : o.label}
                  </button>
                ))}</div>
              ) : (
                <button
                  className="secondary"
                  onClick={() => {
                    const r = d.roomId ? store.rooms.find((x) => x.roomId === d.roomId) : undefined;
                    if (r) { void store.openRoom(r); return; }
                    const s = store.sessions.find((x) => x.sessionId === d.sessionId);
                    if (s) store.openChat(s);
                  }}
                >
                  {S.decisionLocate}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}


/** 群聊列表只保留决策与折叠清理入口——工单执行信息由时间线锚卡呈现（openMission 滚动定位） */
export function MissionPanel() {
  return <><DecisionSection /><MissionCleanupSection /></>;
}

// ---- 聊天内工单草稿卡（```mission JSON 块 → 自动物化执行卡） ----

interface MissionDraft {
  goal?: unknown;
  acceptanceCriteria?: unknown;
  scope?: unknown;
  constraints?: unknown;
  owner?: unknown;
  maxAutoRetries?: unknown;
}

const MISSION_DRAFT_RE = /```mission\s*([\s\S]*?)```/g;

function draftsFrom(text: string): MissionDraft[] {
  const out: MissionDraft[] = [];
  for (const m of text.matchAll(MISSION_DRAFT_RE)) {
    try {
      const j = JSON.parse(m[1].trim());
      if (j && typeof j === "object" && !Array.isArray(j)) out.push(j as MissionDraft);
    } catch { /* 非 JSON 跳过 */ }
  }
  return out;
}

export function hasMissionDraft(text: string): boolean {
  return draftsFrom(text).length > 0;
}

const listValues = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map((x) => String(x)) : typeof v === "string" ? v.split("\n") : [])
    .map((x) => x.trim())
    .filter(Boolean);

export function MissionDraftCards({ text, sourceId, actionable = true, at }: { text: string; sourceId?: string; actionable?: boolean; at?: number }) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const room = store.currentRoom;
  const session = store.currentSession;
  const drafts = useMemo(() => draftsFrom(text), [text]);
  if (drafts.length === 0 || (!room && !session)) return null;
  return <>{drafts.map((d, i) => <MissionDraftCard key={i} draft={d} room={room ?? undefined} sessionId={session?.sessionId} sourceId={sourceId ? `${sourceId}:${i}` : undefined} actionable={actionable} at={at} S={S} />)}</>;
}

function MissionDraftCard({ draft, room, sessionId, sourceId, actionable = true, at, S }: { draft: MissionDraft; room?: { roomId: string; members: [string, string][] }; sessionId?: string; sourceId?: string; actionable?: boolean; at?: number; S: Strings }) {
  const store = useHubStore();
  const roomId = room?.roomId;
  const goal = typeof draft.goal === "string" ? draft.goal.trim() : "";
  const acceptanceCriteria = useMemo(() => listValues(draft.acceptanceCriteria), [draft]);
  const scope = typeof draft.scope === "string" ? draft.scope.trim() : "";
  const constraints = useMemo(() => listValues(draft.constraints), [draft]);
  const ownerRaw = typeof draft.owner === "string" ? draft.owner.trim() : "";
  // 会话场景（room 缺省）：owner 恒为当前会话；房场景按成员名匹配
  const ownerSessionId = room
    ? room.members.find((m) => m[0] === ownerRaw || m[1] === ownerRaw)?.[0]
    : sessionId;
  const retries = typeof draft.maxAutoRetries === "number" ? Math.min(Math.max(draft.maxAutoRetries, 0), 3) : 0;
  const valid = goal !== "" && acceptanceCriteria.length > 0;
  const now = Date.now();
  const freshDraft = typeof at === "number" && at <= now + 60_000 && now - at <= 5 * 60_000;
  const staleDraft = !actionable || store.historySearchContext || !freshDraft;
  const roomActiveMission = room
    ? store.missions.find((m) => m.roomId === room.roomId && m.status === "active")
    : undefined;
  const boundActiveMission = !room && sessionId
    ? store.missions.find((m) => m.boundSessionId === sessionId && m.status === "active")
    : undefined;
  const sourceMission = sourceId ? store.missions.find((m) => m.sourceId === sourceId) : undefined;
  const blockingMission = roomActiveMission ?? boundActiveMission;
  const [createdMission, setCreatedMission] = useState<MissionInfo | null>(null);
  const [createFailed, setCreateFailed] = useState(false);
  const attemptedRef = useRef(false);

  useEffect(() => {
    if (
      attemptedRef.current || !valid || staleDraft || !sourceId || sourceMission || createdMission ||
      !store.missionChecked || store.missionLoading || (!roomId && !sessionId)
    ) return;
    attemptedRef.current = true;
    if (blockingMission) return;
    let cancelled = false;
    const input = {
      goal,
      acceptanceCriteria,
      scope,
      constraints,
      ownerSessionId,
      maxAutoRetries: retries,
      sourceId,
    };
    const request = roomId
      ? store.createMission({ ...input, roomId })
      : store.promoteMission({ ...input, sessionId: sessionId! });
    void request.then((m) => {
      if (cancelled) return;
      if (m) setCreatedMission(m);
      else setCreateFailed(true);
    }).catch(() => { if (!cancelled) setCreateFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, staleDraft, sourceMission?.id, blockingMission?.id, createdMission?.id, store.missionChecked, store.missionLoading, roomId, sessionId, sourceId]);

  if (!valid) return null;
  const createdLive = createdMission ? store.missions.find((m) => m.id === createdMission.id) ?? createdMission : null;
  const mission = createdLive ?? sourceMission ?? null;
  const visibleMission = mission ?? blockingMission ?? null;
  const statusText = mission
    ? mission.status === "draft"
      ? S.missionAutoFailed
      : sourceMission || createdMission?.alreadyExists
        ? S.missionAlreadyExists
        : S.missionAutoStarted
    : staleDraft
      ? S.missionDraftStale
      : blockingMission
        ? S.missionDraftRoomActive
        : createFailed
          ? S.missionAutoFailed
          : S.missionAutoCreating;
  return (
    <div className="mission-draft-card">
      <div className="nav-sub">{S.missionAutoCard}</div>
      <div className="flow-card-goal">{goal}</div>
      <div className="mission-draft-actions">
        <span className="nav-sub">
          {visibleMission ? `${missionStatusLabel(S, visibleMission.status)} · ` : ""}{statusText}
        </span>
        {visibleMission && (
          <button className="secondary" onClick={() => store.openMission(visibleMission.id)}>{S.missionOpenTitle}</button>
        )}
        {visibleMission?.status === "active" && (
          <button className="secondary" onClick={() => { if (confirm(S.missionStopConfirm)) void store.stopMission(visibleMission.id); }}>{S.missionStop}</button>
        )}
      </div>
    </div>
  );
}
