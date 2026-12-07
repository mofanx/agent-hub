import { useMemo, useState } from "react";
import { useHubStore } from "../hub/store";
import { stringsFor, type Strings } from "../hub/strings";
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


/** 群聊列表仅剩决策块——工单不再有独立面板：时间线锚卡是唯一表面（openMission 滚动定位） */
export function MissionPanel() {
  return <DecisionSection />;
}

// ---- 聊天内工单草稿卡（```mission JSON 块 → 可编辑确认卡，Android 同款） ----

interface MissionDraft {
  auto?: unknown;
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

const listField = (v: unknown): string =>
  Array.isArray(v) ? v.map((x) => String(x)).join("\n") : typeof v === "string" ? v : "";

export function MissionDraftCards({ text, sourceId, actionable = true }: { text: string; sourceId?: string; actionable?: boolean }) {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const room = store.currentRoom;
  const session = store.currentSession;
  const drafts = useMemo(() => draftsFrom(text), [text]);
  if (drafts.length === 0 || (!room && !session)) return null;
  return <>{drafts.map((d, i) => <MissionDraftCard key={i} draft={d} room={room ?? undefined} sessionId={session?.sessionId} sourceId={sourceId ? `${sourceId}:${i}` : undefined} actionable={actionable} S={S} />)}</>;
}

function MissionDraftCard({ draft, room, sessionId, sourceId, actionable = true, S }: { draft: MissionDraft; room?: { roomId: string; members: [string, string][] }; sessionId?: string; sourceId?: string; actionable?: boolean; S: Strings }) {
  const store = useHubStore();
  const roomId = room?.roomId;
  const [goal, setGoal] = useState(typeof draft.goal === "string" ? draft.goal : "");
  const [criteria, setCriteria] = useState(listField(draft.acceptanceCriteria));
  const [scopeText, setScopeText] = useState(typeof draft.scope === "string" ? draft.scope : "");
  const [constraints, setConstraints] = useState(listField(draft.constraints));
  const [dismissed, setDismissed] = useState(false);
  const [created, setCreated] = useState(false);
  const [busy, setBusy] = useState(false);
  const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
  const ownerRaw = typeof draft.owner === "string" ? draft.owner.trim() : "";
  // 会话场景（room 缺省）：owner 恒为当前会话；房场景按成员名匹配
  const ownerSessionId = room?.members.find((m) => m[0] === ownerRaw || m[1] === ownerRaw)?.[0] ?? sessionId;
  const retries = typeof draft.maxAutoRetries === "number" ? Math.min(Math.max(draft.maxAutoRetries, 0), 3) : 0;
  const valid = goal.trim() !== "" && lines(criteria).length > 0;
  const roomActiveMission = room
    ? store.missions
        .filter((m) => m.roomId === room.roomId && m.status !== "closed")
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]
    : undefined;
  const staleDraft = room != null && (!actionable || store.historySearchContext);
  const canCreate = !staleDraft && !roomActiveMission;
  // auto:true + 会话上下文 + 无重试 + 未绑活跃工单 → 自动创建并启动；其余降级为普通确认卡
  const boundActive = sessionId != null && store.missions.some((m) =>
    m.boundSessionId === sessionId && m.status !== "closed");
  const autoMode = draft.auto === true && room == null && sessionId != null && retries === 0 && !boundActive && valid;
  const [autoState, setAutoState] = useState<"idle" | "running" | "done" | "failed">("idle");
  const [autoMission, setAutoMission] = useState<MissionInfo | null>(null);
  if (dismissed) return null;
  if (created) return <div className="mission-draft-card"><span className="nav-sub">✓ {S.missionCreatedOk}</span></div>;
  const startApproved = () => {
    if (!autoMode || autoState !== "idle") return;
    setAutoState("running");
    void store.promoteMission({
      sessionId: sessionId!, goal: goal.trim(), acceptanceCriteria: lines(criteria),
      scope: scopeText.trim(), constraints: lines(constraints),
      ownerSessionId, maxAutoRetries: retries,
      sourceId, start: true,
    }).then(async (m) => {
      // 创建失败回落普通确认卡（idle 出 autoMode 分支），与 Android m==null→idle 同语义
      if (!m) { setAutoState("idle"); return; }
      setAutoMission(m);
      // 幂等命中已运行工单时 status!=draft——跳过 start 直达结果卡，绕开 not-startable
      if (m.status === "draft") await store.startMission(m.id);
      setAutoState("done");
    }).catch(() => setAutoState("idle"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  };
  if (autoMode && autoState !== "idle") {
    return (
      <div className="mission-draft-card">
        <div className="nav-sub">{S.missionAutoCard}</div>
        <div className="flow-card-goal">{goal}</div>
        {autoState === "done" && autoMission ? (
          <div className="mission-draft-actions">
            <span className="nav-sub">{S.missionAutoStarted}</span>
            <button className="secondary" onClick={() => store.openMission(autoMission.id)}>{S.missionOpenTitle}</button>
            <button className="secondary" onClick={() => { if (confirm(S.missionStopConfirm)) void store.stopMission(autoMission.id); }}>{S.missionStop}</button>
          </div>
        ) : (
          <div className="nav-sub">{S.missionAutoCreating}</div>
        )}
      </div>
    );
  }
  const submit = (start: boolean) => {
    if (!valid || busy || !canCreate) return;
    if (start && autoMode) { startApproved(); return; }
    setBusy(true);
    void (roomId
      ? store.createMission({
          roomId, goal: goal.trim(), acceptanceCriteria: lines(criteria),
          scope: scopeText.trim(), constraints: lines(constraints),
          ownerSessionId, maxAutoRetries: retries,
          sourceId, start,
        })
      : sessionId
        ? store.promoteMission({
            sessionId, goal: goal.trim(), acceptanceCriteria: lines(criteria),
            scope: scopeText.trim(), constraints: lines(constraints),
            ownerSessionId, maxAutoRetries: retries,
            sourceId, start,
          })
        : Promise.resolve(null)
    ).then((m) => {
      setBusy(false);
      if (m) {
        if (start && m.status === "draft") void store.startMission(m.id);
        setCreated(true);
      }
    });
  };
  return (
    <div className="mission-draft-card">
      <div className="nav-sub">{S.missionDraftCard}</div>
      {!roomActiveMission && (
        <>
          <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={S.missionGoal} disabled={!canCreate} />
          <textarea value={criteria} onChange={(e) => setCriteria(e.target.value)} placeholder={S.missionCriteria} rows={3} disabled={!canCreate} />
          <input value={scopeText} onChange={(e) => setScopeText(e.target.value)} placeholder={S.missionScope} disabled={!canCreate} />
          <textarea value={constraints} onChange={(e) => setConstraints(e.target.value)} placeholder={S.missionConstraints} rows={2} disabled={!canCreate} />
        </>
      )}
      <div className="mission-draft-actions">
        {(roomActiveMission || staleDraft) && (
          <span className="nav-sub">{roomActiveMission ? S.missionDraftRoomActive : S.missionDraftStale}</span>
        )}
        <button className="secondary" disabled={busy} onClick={() => setDismissed(true)}>{S.missionDismissDraft}</button>
        {roomActiveMission && (
          <button className="secondary" onClick={() => store.openMission(roomActiveMission.id)}>{S.missionOpenTitle}</button>
        )}
        {!roomActiveMission && (
          <button disabled={!valid || busy || !canCreate} onClick={() => submit(true)}>{S.missionCreateAndStart}</button>
        )}
      </div>
    </div>
  );
}
