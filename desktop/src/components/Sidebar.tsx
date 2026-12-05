import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CalendarClock,
  CheckSquare,
  ChevronsUpDown,
  Copy,
  ListFilter,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  Sun,
  Trash2,
  Unplug,
  Users,
  X,
} from "lucide-react";
import { useHubStore } from "../hub/store";
import { joinDisplayList, stringsFor } from "../hub/strings";
import type { ConnProfile, RoomInfo, SessionInfo } from "../hub/types";
import {
  modeLabel,
  buildActiveRoomChips,
  buildActiveSessionChips,
  isSessionStatus,
  sessionStatuses,
  toggleSet,
  truncatePath,
  FilterChip,
  SearchGroupCard,
  type RoomListFilter,
  type SessionListFilter,
} from "../screens/session-shared";
import { SessionDialog } from "../screens/dialogs/SessionDialog";
import { RoomDialog } from "../screens/dialogs/RoomDialog";
import { FilterSheet } from "../screens/dialogs/FilterSheet";
import { activateOnKeyboard, isEditableTarget } from "./a11y";

type Dialog = { type: "session" } | { type: "room" } | { type: "editRoom"; room: RoomInfo } | null;

const EMPTY_SESSION_FILTER: SessionListFilter = {
  query: "",
  agents: new Set(),
  cwds: new Set(),
  statuses: new Set(),
  groupBy: "none",
};

const EMPTY_ROOM_FILTER: RoomListFilter = {
  query: "",
  modes: new Set(),
  groupBy: "none",
  showArchived: false,
};

export const Sidebar = memo(function Sidebar() {
  const lang = useHubStore((s) => s.lang);
  const sessions = useHubStore((s) => s.sessions);
  const rooms = useHubStore((s) => s.rooms);
  const selectedIds = useHubStore((s) => s.selectedIds);
  const pinnedIds = useHubStore((s) => s.pinnedIds);
  const pinnedAt = useHubStore((s) => s.pinnedAt);
  const pinnedRoomAt = useHubStore((s) => s.pinnedRoomAt);
  const screen = useHubStore((s) => s.screen);
  const themeMode = useHubStore((s) => s.themeMode);
  const client = useHubStore((s) => s.client);
  const connectionState = useHubStore((s) => s.connectionState);
  const linkDown = useHubStore((s) => s.linkDown);
  const connections = useHubStore((s) => s.connections);
  const currentSession = useHubStore((s) => s.currentSession);
  const agentStatus = useHubStore((s) => s.agentStatus);
  const sessionOrigin = useHubStore((s) => s.sessionOrigin);
  const displayName = useHubStore((s) => s.displayName);
  const search = useHubStore((s) => s.search);
  const clearSelection = useHubStore((s) => s.clearSelection);
  const selectSession = useHubStore((s) => s.selectSession);
  const selectRoom = useHubStore((s) => s.selectRoom);
  const batchDelete = useHubStore((s) => s.batchDelete);
  const updateThemeMode = useHubStore((s) => s.updateThemeMode);
  const refreshAll = useHubStore((s) => s.refreshAll);
  const backToList = useHubStore((s) => s.backToList);
  const openChat = useHubStore((s) => s.openChat);
  const store = {
    lang, sessions, rooms, selectedIds, pinnedIds, pinnedAt, pinnedRoomAt, screen,
    themeMode, client, connections, currentSession, agentStatus,
    sessionOrigin, displayName, search, clearSelection, selectSession, selectRoom, batchDelete,
    updateThemeMode, refreshAll, backToList, openChat, connectionState, linkDown,
  };
  const S = stringsFor(lang);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebarCollapsed") === "1");
  const [query, setQuery] = useState("");
  const [batch, setBatch] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [showFilter, setShowFilter] = useState(false);
  const [searching, setSearching] = useState(false);
  const [sessionFilter, setSessionFilter] = useState<SessionListFilter>(EMPTY_SESSION_FILTER);
  const [roomFilter, setRoomFilter] = useState<RoomListFilter>(EMPTY_ROOM_FILTER);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem("sidebarCollapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    if (!query.trim()) {
      setSearching(false);
      useHubStore.setState({ searchQuery: "", searchGroups: [] });
      return;
    }
    setSearching(true);
    let alive = true;
    const t = setTimeout(() => {
      void store.search(query.trim()).finally(() => {
        if (alive) setSearching(false);
      });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  useEffect(() => {
    if (!batch) store.clearSelection();
  }, [batch]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const modalOpen = !!document.querySelector(".dialog-backdrop");
      const shortcutBlocked = e.defaultPrevented || e.isComposing || e.keyCode === 229 || isEditableTarget(e.target);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !modalOpen && !shortcutBlocked) {
        e.preventDefault();
        if (collapsed) setCollapsed(false);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n" && !modalOpen && !shortcutBlocked) {
        e.preventDefault();
        if (collapsed) setCollapsed(false);
        setDialog({ type: "session" });
      }
      if (e.key === "Escape" && !modalOpen && (query || showFilter)) {
        if (showFilter) setShowFilter(false);
        setQuery("");
        setSessionFilter(EMPTY_SESSION_FILTER);
        setRoomFilter(EMPTY_ROOM_FILTER);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [query, showFilter, collapsed]);

  const availableAgents = useMemo(() => {
    const set = new Set<string>();
    for (const s of store.sessions) if (s.agent) set.add(s.agent);
    return Array.from(set).sort();
  }, [store.sessions]);

  const availableCwds = useMemo(() => {
    const set = new Set<string>();
    for (const s of store.sessions) if (s.cwd) set.add(s.cwd);
    return Array.from(set).sort();
  }, [store.sessions]);

  const availableModes = useMemo(() => {
    const set = new Set<string>();
    for (const r of store.rooms) if (r.mode) set.add(r.mode);
    return Array.from(set).sort();
  }, [store.rooms]);

  const archivedRoomCount = useMemo(() => store.rooms.filter((r) => r.archived).length, [store.rooms]);

  const sessionGroups = useMemo(() => {
    const q = sessionFilter.query.trim().toLowerCase();
    const list = store.sessions
      .filter((s) => {
        if (sessionFilter.agents.size && !sessionFilter.agents.has(s.agent)) return false;
        if (sessionFilter.cwds.size && !sessionFilter.cwds.has(s.cwd)) return false;
        const st = sessionStatuses(s, store.pinnedIds);
        if (sessionFilter.statuses.size && !Array.from(sessionFilter.statuses).some((status) => st.includes(status))) return false;
        if (q) {
          const hay = `${s.name} ${s.cwd} ${s.agent} ${store.sessionOrigin(s)}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.archived !== b.archived) return a.archived ? 1 : -1;
        const pa = store.pinnedAt[a.sessionId] ?? -1;
        const pb = store.pinnedAt[b.sessionId] ?? -1;
        if (pa !== pb) return pb - pa;
        return a.name.localeCompare(b.name);
      });
    if (sessionFilter.groupBy === "none") return [{ title: "", sessions: list }];
    const map = new Map<string, SessionInfo[]>();
    for (const s of list) {
      const key = sessionFilter.groupBy === "agent" ? s.agent : s.cwd;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([title, sessions]) => ({ title, sessions }));
  }, [store.sessions, store.pinnedIds, store.pinnedAt, store.connections, sessionFilter, store.sessionOrigin]);

  const roomGroups = useMemo(() => {
    const q = roomFilter.query.trim().toLowerCase();
    const list = store.rooms
      .filter((r) => {
        if (r.internal === true) return false;
        if (r.archived && !roomFilter.showArchived) return false;
        if (roomFilter.modes.size && !roomFilter.modes.has(r.mode)) return false;
        if (q) {
          const members = r.members.map((m) => m[1]).join(" ").toLowerCase();
          const hay = `${r.name} ${r.mode.toLowerCase()} ${members}`;
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pa = store.pinnedRoomAt[a.roomId] ?? -1;
        const pb = store.pinnedRoomAt[b.roomId] ?? -1;
        if (pa !== pb) return pb - pa;
        return a.name.localeCompare(b.name);
      });
    if (roomFilter.groupBy === "none") return [{ title: "", rooms: list }];
    const map = new Map<string, RoomInfo[]>();
    for (const r of list) {
      if (!map.has(r.mode)) map.set(r.mode, []);
      map.get(r.mode)!.push(r);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([title, rooms]) => ({ title, rooms }));
  }, [store.rooms, store.pinnedRoomAt, roomFilter]);

  const activeChips = useMemo(
    () => [
      ...buildActiveSessionChips(S, sessionFilter, availableAgents, availableCwds),
      ...buildActiveRoomChips(S, roomFilter, availableModes, archivedRoomCount),
    ],
    [S, sessionFilter, roomFilter, availableAgents, availableCwds, availableModes, archivedRoomCount],
  );

  const onRemoveChip = (kind: "session" | "room", key: string) => {
    if (kind === "session") {
      const f = sessionFilter;
      if (key === "query") setSessionFilter({ ...f, query: "" });
      else if (key === "groupBy") setSessionFilter({ ...f, groupBy: "none" });
      else if (f.agents.has(key)) setSessionFilter({ ...f, agents: toggleSet(f.agents, key) });
      else if (f.cwds.has(key)) setSessionFilter({ ...f, cwds: toggleSet(f.cwds, key) });
      else if (isSessionStatus(key)) setSessionFilter({ ...f, statuses: toggleSet(f.statuses, key) });
    } else {
      const f = roomFilter;
      if (key === "query") setRoomFilter({ ...f, query: "" });
      else if (key === "groupBy") setRoomFilter({ ...f, groupBy: "none" });
      else if (key === "showArchived") setRoomFilter({ ...f, showArchived: false });
      else if (f.modes.has(key)) setRoomFilter({ ...f, modes: toggleSet(f.modes, key) });
    }
  };

  const selectAll = () => {
    const visibleS = sessionGroups.flatMap((g) => g.sessions.map((s) => s.sessionId));
    const visibleR = roomGroups.flatMap((g) => g.rooms.map((r) => r.roomId));
    const selectedS = new Set(store.selectedIds.sessions);
    const selectedR = new Set(store.selectedIds.rooms);
    const allSelected = visibleS.length + visibleR.length > 0 &&
      visibleS.every((id) => selectedS.has(id)) && visibleR.every((id) => selectedR.has(id));
    if (allSelected) {
      store.clearSelection();
      return;
    }
    const visibleSIds = new Set(visibleS);
    const visibleRIds = new Set(visibleR);
    store.clearSelection();
    store.selectedIds.sessions.forEach((id) => { if (!visibleSIds.has(id)) store.selectSession(id); });
    store.selectedIds.rooms.forEach((id) => { if (!visibleRIds.has(id)) store.selectRoom(id); });
    visibleS.forEach((id) => store.selectSession(id));
    visibleR.forEach((id) => store.selectRoom(id));
  };

  const invertSelection = () => {
    const visibleS = sessionGroups.flatMap((g) => g.sessions.map((s) => s.sessionId));
    const visibleR = roomGroups.flatMap((g) => g.rooms.map((r) => r.roomId));
    const visibleSIds = new Set(visibleS);
    const visibleRIds = new Set(visibleR);
    const selectedS = new Set(store.selectedIds.sessions);
    const selectedR = new Set(store.selectedIds.rooms);
    store.clearSelection();
    store.selectedIds.sessions.forEach((id) => { if (!visibleSIds.has(id)) store.selectSession(id); });
    store.selectedIds.rooms.forEach((id) => { if (!visibleRIds.has(id)) store.selectRoom(id); });
    visibleS.forEach((id) => { if (!selectedS.has(id)) store.selectSession(id); });
    visibleR.forEach((id) => { if (!selectedR.has(id)) store.selectRoom(id); });
  };

  const onBatchDelete = () => {
    const { sessions, rooms } = store.selectedIds;
    if (!sessions.length && !rooms.length) return;
    if (!confirm(S.batchDeleteConfirmFmt.replace("%s", String(sessions.length)).replace("%s", String(rooms.length)))) return;
    void store.batchDelete(sessions, rooms);
  };

  const cycleTheme = () => {
    const order = ["system", "light", "dark"];
    const next = order[(order.indexOf(store.themeMode) + 1) % order.length];
    store.updateThemeMode(next);
  };

  const inSearch = query.trim() !== "";
  const sessionCount = sessionGroups.reduce((sum, g) => sum + g.sessions.length, 0);
  const roomCount = roomGroups.reduce((sum, g) => sum + g.rooms.length, 0);
  const batchCount = store.selectedIds.sessions.length + store.selectedIds.rooms.length;

  const themeIcon =
    store.themeMode === "dark" ? <Moon size={15} /> : store.themeMode === "light" ? <Sun size={15} /> : <Monitor size={15} />;

  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <img src="/logo.svg" alt="Agent Hub" />
        <span
          className="dot rail-status"
          title={store.agentStatus}
          style={{ background: store.connectionState === "open" && !store.linkDown && store.client?.isConnected ? "var(--success)" : "var(--warn)" }}
        />
        <div className="rail-list">
          {store.sessions.filter((s) => !s.archived).slice(0, 12).map((s) => (
            <button
              key={s.sessionId}
              className={`icon-btn ${store.currentSession?.sessionId === s.sessionId ? "active" : ""}`}
              title={store.displayName(s)}
              onClick={() => store.openChat(s)}
            >
              <span className="dot" style={{ background: s.busy ? "var(--warn)" : s.offline ? "var(--muted)" : "var(--success)" }} />
            </button>
          ))}
        </div>
        <button className="icon-btn" title={S.expandSidebar} onClick={() => setCollapsed(false)}>
          <PanelLeftOpen size={16} />
        </button>
        <button className={`icon-btn ${store.screen === "schedule" ? "active" : ""}`} title={S.scheduledTasks} onClick={() => useHubStore.setState({ screen: "schedule" })}>
          <CalendarClock size={16} />
        </button>
        <button className={`icon-btn ${store.screen === "settings" ? "active" : ""}`} title={S.settings} onClick={() => useHubStore.setState({ screen: "settings" })}>
          <Settings size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-brand" style={{ cursor: "pointer" }} title={S.backHome} onClick={() => store.backToList()}>
        <img src="/logo.svg" alt="Agent Hub" />
        <span className="brand-name">Agent Hub</span>
        <button className="icon-btn" title={S.collapseSidebar} onClick={(e) => { e.stopPropagation(); setCollapsed(true); }}>
          <PanelLeftClose size={15} />
        </button>
      </div>

      <HubCard />

      <div className="sidebar-search">
        <span className="search-icon">
          <Search size={13} />
        </span>
        <input
          ref={searchInputRef}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder={S.searchAllPlaceholder}
          title="Ctrl+K"
        />
      </div>

      {activeChips.length > 0 && (
        <div className="sidebar-chips">
          {activeChips.map((c) => (
            <FilterChip
              key={c.kind + c.key}
              selected
              onClick={() => onRemoveChip(c.kind, c.key)}
              label={
                <>
                  {c.label} <span className="close">×</span>
                </>
              }
            />
          ))}
        </div>
      )}

      {batch && (
        <div className="batch-bar">
          <button className="tiny secondary" onClick={selectAll}>
            {S.selectAll}
          </button>
          <button className="tiny secondary" onClick={invertSelection}>
            {S.invertSelection}
          </button>
          <span className="count">{S.selectedCountFmt.replace("%s", String(batchCount))}</span>
          <button className="tiny danger" onClick={onBatchDelete} disabled={batchCount === 0}>
            <Trash2 size={12} /> {S.deleteLabel}
          </button>
          <button className="tiny secondary" onClick={() => setBatch(false)}>
            {S.exitLabel}
          </button>
        </div>
      )}

      <div className="sidebar-scroll">
        {inSearch ? (
          <SidebarSearchResults query={query} searching={searching} />
        ) : (
          <>
            <div className="sidebar-section">
              <span className="section-label">
                {S.sessionsLabel} <span>{sessionCount}</span>
              </span>
              <span className="section-actions">
                <button
                  className={`icon-btn ${activeChips.length > 0 ? "active" : ""}`}
                  title={S.filterTitle}
                  onClick={() => setShowFilter(true)}
                >
                  <ListFilter size={13} />
                </button>
                <button className="icon-btn" title={S.newSessionTitle} onClick={() => setDialog({ type: "session" })}>
                  <Plus size={14} />
                </button>
              </span>
            </div>
            {sessionGroups.map((g) => (
              <div key={g.title || "_"}>
                {g.title && (
                  <div className="nav-group-header">
                    {sessionFilter.groupBy === "cwd" ? truncatePath(g.title, 28) : g.title} ({g.sessions.length})
                  </div>
                )}
                {g.sessions.map((s) => (
                  <SessionNavItem key={s.sessionId} s={s} batch={batch} />
                ))}
              </div>
            ))}
            {sessionCount === 0 && <div className="empty">{S.noSessions}</div>}

            <div className="sidebar-section">
              <span className="section-label">
                {S.roomsLabel} <span>{roomCount}</span>
              </span>
              <span className="section-actions">
                <button className="icon-btn" title={S.newRoomTitle} onClick={() => setDialog({ type: "room" })}>
                  <Plus size={14} />
                </button>
              </span>
            </div>
            {roomGroups.map((g) => (
              <div key={g.title || "_"}>
                {g.title && (
                  <div className="nav-group-header">
                    {modeLabel(S, g.title)} ({g.rooms.length})
                  </div>
                )}
                {g.rooms.map((r) => (
                  <RoomNavItem key={r.roomId} r={r} batch={batch} />
                ))}
              </div>
            ))}
            {roomCount === 0 && <div className="empty">{S.noRooms}</div>}
          </>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          className={`icon-btn ${batch ? "active" : ""}`}
          title={batch ? S.exitBatch : S.batchManage}
          onClick={() => setBatch(!batch)}
        >
          {batch ? <X size={15} /> : <CheckSquare size={15} />}
        </button>
        <button className="icon-btn" title={S.refreshTitle} onClick={() => void store.refreshAll()}>
          <RefreshCw size={15} />
        </button>
        <span className="spacer" />
        <button
          className="icon-btn"
          title={S.themeTitleFmt.replace("%s", store.themeMode === "system" ? S.themeSystem : store.themeMode === "light" ? S.themeLight : S.themeDark)}
          onClick={cycleTheme}
        >
          {themeIcon}
        </button>
        <button
          className={`icon-btn ${store.screen === "schedule" ? "active" : ""}`}
          title={S.scheduledTasks}
          onClick={() => useHubStore.setState({ screen: "schedule" })}
        >
          <CalendarClock size={15} />
        </button>
        <button
          className={`icon-btn ${store.screen === "settings" ? "active" : ""}`}
          title={S.settings}
          onClick={() => useHubStore.setState({ screen: "settings" })}
        >
          <Settings size={15} />
        </button>
      </div>

      {dialog?.type === "session" && <SessionDialog onClose={() => setDialog(null)} />}
      {dialog?.type === "room" && <RoomDialog onClose={() => setDialog(null)} />}
      {showFilter && (
        <FilterSheet
          sessionFilter={sessionFilter}
          roomFilter={roomFilter}
          onSessionChange={setSessionFilter}
          onRoomChange={setRoomFilter}
          agents={availableAgents}
          cwds={availableCwds}
          modes={availableModes}
          archivedRoomCount={archivedRoomCount}
          onClose={() => setShowFilter(false)}
        />
      )}
    </aside>
  );
});

const HubCard = memo(function HubCard() {
  const lang = useHubStore((s) => s.lang);
  const client = useHubStore((s) => s.client);
  const connectionState = useHubStore((s) => s.connectionState);
  const linkDown = useHubStore((s) => s.linkDown);
  const currentProfile = useHubStore((s) => s.currentProfile);
  const profiles = useHubStore((s) => s.profiles);
  const switchProfile = useHubStore((s) => s.switchProfile);
  const disconnect = useHubStore((s) => s.disconnect);
  const store = { lang, client, connectionState, linkDown, currentProfile, profiles, switchProfile, disconnect };
  const S = stringsFor(lang);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const connected = store.connectionState === "open" && !store.linkDown && !!store.client?.isConnected;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onSelect = (p: ConnProfile) => {
    setOpen(false);
    store.switchProfile(p);
  };

  return (
    <div className="hub-popover-wrap" ref={wrapRef}>
      <div
        className="hub-card"
        role="button"
        tabIndex={0}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => activateOnKeyboard(e, () => setOpen(!open))}
      >
        <span className="dot" style={{ background: connected ? "var(--success)" : "var(--warn)" }} />
        <div className="title-wrap">
          <span className="hub-name">{store.currentProfile?.name ?? S.notConnected}</span>
          <span className="hub-addr">{store.currentProfile?.address ?? S.clickToConfigHub}</span>
        </div>
        <ChevronsUpDown size={13} style={{ color: "var(--muted)", flexShrink: 0 }} />
      </div>
      {open && (
        <div className="hub-popover">
          {store.profiles.length === 0 && <div className="empty">{S.noSavedHubs}</div>}
          {store.profiles.map((p) => {
            const active = store.currentProfile?.address === p.address;
            return (
              <div
                key={p.address}
                className={`hub-popover-item ${active ? "active" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(p)}
                onKeyDown={(e) => activateOnKeyboard(e, () => onSelect(p))}
              >
                <span
                  className="dot"
                  style={{ background: active ? (connected ? "var(--success)" : "var(--warn)") : "var(--border-strong)" }}
                />
                <div className="title-wrap">
                  <span className="title">{p.name}</span>
                  <span className="subtitle">{p.address}</span>
                </div>
              </div>
            );
          })}
          <div className="hub-popover-sep" />
          <div
            className="hub-popover-item"
            role="button"
            tabIndex={0}
            onClick={() => {
              setOpen(false);
              useHubStore.setState({ screen: "connect" });
            }}
            onKeyDown={(e) => activateOnKeyboard(e, () => {
              setOpen(false);
              useHubStore.setState({ screen: "connect" });
            })}
          >
            <Plus size={14} style={{ color: "var(--muted)" }} />
            <span className="title">{S.manageHubsTitle}</span>
          </div>
          {store.client && (
            <div
              className="hub-popover-item"
              role="button"
              tabIndex={0}
              onClick={() => {
                setOpen(false);
                store.disconnect();
              }}
              onKeyDown={(e) => activateOnKeyboard(e, () => {
                setOpen(false);
                store.disconnect();
              })}
            >
              <Unplug size={14} style={{ color: "var(--danger)" }} />
              <span className="title" style={{ color: "var(--danger)" }}>
                {S.disconnectCurrent}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

const SessionNavItem = memo(function SessionNavItem({ s, batch }: { s: SessionInfo; batch: boolean }) {
  const lang = useHubStore((s) => s.lang);
  const selected = useHubStore((st) => st.selectedIds.sessions.includes(s.sessionId));
  const active = useHubStore((st) => st.currentSession?.sessionId === s.sessionId);
  const pinned = useHubStore((st) => st.pinnedIds.includes(s.sessionId));
  const display = useHubStore((st) => st.displayName(s));
  const selectSession = useHubStore((st) => st.selectSession);
  const openChat = useHubStore((st) => st.openChat);
  const renameSession = useHubStore((st) => st.renameSession);
  const togglePin = useHubStore((st) => st.togglePin);
  const cloneSession = useHubStore((st) => st.cloneSession);
  const archiveSession = useHubStore((st) => st.archiveSession);
  const resumeSession = useHubStore((st) => st.resumeSession);
  const deleteSession = useHubStore((st) => st.deleteSession);
  const store = {
    lang, selectSession, openChat, renameSession, togglePin, cloneSession,
    archiveSession, resumeSession, deleteSession,
  };
  const S = stringsFor(lang);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(s.name);

  const commitRename = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== s.name) void store.renameSession(s, trimmed);
    setRenaming(false);
  };
  const cancelRename = () => {
    setName(s.name);
    setRenaming(false);
  };

  return (
    <div
      className={`nav-item ${active ? "active" : ""} ${batch && selected ? "selected" : ""}`}
      role="button"
      tabIndex={0}
      onClick={() => (batch ? store.selectSession(s.sessionId) : store.openChat(s))}
      onKeyDown={(e) => activateOnKeyboard(e, () => (batch ? store.selectSession(s.sessionId) : store.openChat(s)))}
    >
      {batch && (
        <input
          type="checkbox"
          checked={selected}
          onChange={() => store.selectSession(s.sessionId)}
          onClick={(e) => e.stopPropagation()}
        />
      )}
      <span
        className="dot"
        style={{ background: s.busy ? "var(--warn)" : s.offline ? "var(--muted)" : "var(--success)" }}
      />
      <div className="nav-text">
        {renaming ? (
          <input
            className="rename-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              else if (e.key === "Escape") cancelRename();
            }}
          />
        ) : (
          <>
            <span className="nav-title">
              {pinned && (
                <span className="pin-mark">
                  <Pin size={10} />
                </span>
              )}
              {display}
              {s.busy && <span className="busy-tag">{S.busyTag}</span>}
              {s.offline && <span className="offline-tag">{S.statusOffline}</span>}
            </span>
            <span className="nav-sub">{truncatePath(s.cwd, 34)}</span>
          </>
        )}
      </div>
      {!batch && !renaming && (
        <div className="nav-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title={pinned ? S.unpinTitle : S.pinTitle} onClick={() => store.togglePin(s.sessionId)}>
            <Pin size={12} />
          </button>
          <button className="icon-btn" title={S.renameTitle} onClick={() => { setName(s.name); setRenaming(true); }}>
            <Pencil size={12} />
          </button>
          <button className="icon-btn" title={S.cloneTitle} onClick={() => void store.cloneSession(s)}>
            <Copy size={12} />
          </button>
          <button
            className="icon-btn"
            title={s.archived ? S.unarchiveTitle : S.archiveTitle}
            onClick={() => void store.archiveSession(s, !s.archived)}
          >
            {s.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
          </button>
          {s.offline && (
            <button className="icon-btn" title={S.resumeTitle} onClick={() => void store.resumeSession(s)}>
              <RotateCw size={12} />
            </button>
          )}
          <button
            className="icon-btn danger"
            title={S.deleteLabel}
            onClick={() => {
              if (!window.confirm(S.confirmDeleteNamedFmt.replace("%s", s.name))) return;
              void store.deleteSession(s);
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
});

const RoomNavItem = memo(function RoomNavItem({ r, batch }: { r: RoomInfo; batch: boolean }) {
  const lang = useHubStore((st) => st.lang);
  const selected = useHubStore((st) => st.selectedIds.rooms.includes(r.roomId));
  const active = useHubStore((st) => st.currentRoom?.roomId === r.roomId);
  const pinned = useHubStore((st) => st.pinnedRoomAt[r.roomId] !== undefined);
  const connTag = useHubStore((st) => st.connTag());
  const selectRoom = useHubStore((st) => st.selectRoom);
  const openRoom = useHubStore((st) => st.openRoom);
  const renameRoom = useHubStore((st) => st.renameRoom);
  const toggleRoomPin = useHubStore((st) => st.toggleRoomPin);
  const openEditRoomDialog = useHubStore((st) => st.openEditRoomDialog);
  const cloneRoom = useHubStore((st) => st.cloneRoom);
  const archiveRoom = useHubStore((st) => st.archiveRoom);
  const deleteRooms = useHubStore((st) => st.deleteRooms);
  const store = {
    lang, selectRoom, openRoom, renameRoom, toggleRoomPin, openEditRoomDialog, cloneRoom, archiveRoom, deleteRooms,
  };
  const S = stringsFor(lang);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(r.name);
  const commitRename = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== r.name) void store.renameRoom(r, trimmed);
    setRenaming(false);
  };
  const cancelRename = () => {
    setName(r.name);
    setRenaming(false);
  };

  return (
    <div
      className={`nav-item ${active ? "active" : ""} ${batch && selected ? "selected" : ""}`}
      role="button"
      tabIndex={0}
      onClick={() => (batch ? store.selectRoom(r.roomId) : store.openRoom(r))}
      onKeyDown={(e) => activateOnKeyboard(e, () => (batch ? store.selectRoom(r.roomId) : store.openRoom(r)))}
    >
      {batch && (
        <input
          type="checkbox"
          checked={selected}
          onChange={() => store.selectRoom(r.roomId)}
          onClick={(e) => e.stopPropagation()}
        />
      )}
      <Users size={13} style={{ color: "var(--muted)", flexShrink: 0 }} />
      <div className="nav-text">
        {renaming ? (
          <input
            className="rename-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              else if (e.key === "Escape") cancelRename();
            }}
          />
        ) : (
          <>
            <span className="nav-title">
              {pinned && (
                <span className="pin-mark">
                  <Pin size={10} />
                </span>
              )}
              {r.name}
              {connTag && <span className="offline-tag"> {S.connTag.replace("%s", connTag)}</span>}
              {r.archived && <span className="offline-tag">{S.statusArchived}</span>}
            </span>
            <span className="nav-sub">
              {modeLabel(S, r.mode)} · {joinDisplayList(lang, r.members.map((m) => m[1]))}
            </span>
          </>
        )}
      </div>
      {!batch && !renaming && (
        <div className="nav-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title={pinned ? S.unpinTitle : S.pinTitle} onClick={() => store.toggleRoomPin(r.roomId)}>
            <Pin size={12} />
          </button>
          <button className="icon-btn" title={S.renameTitle} onClick={() => { setName(r.name); setRenaming(true); }}>
            <Pencil size={12} />
          </button>
          <button className="icon-btn" title={S.editRoomTitle} onClick={() => store.openEditRoomDialog(r)}>
            <Settings size={12} />
          </button>
          <button className="icon-btn" title={S.cloneTitle} onClick={() => void store.cloneRoom(r, S.copySuffixFmt.replace("%s", r.name))}>
            <Copy size={12} />
          </button>
          <button
            className="icon-btn"
            title={r.archived ? S.unarchiveTitle : S.archiveTitle}
            onClick={() => void store.archiveRoom(r, !r.archived)}
          >
            {r.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
          </button>
          <button
            className="icon-btn danger"
            title={S.deleteLabel}
            onClick={() => {
              if (!window.confirm(S.confirmDeleteNamedFmt.replace("%s", r.name))) return;
              void store.deleteRooms([r.roomId]);
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
});

const SidebarSearchResults = memo(function SidebarSearchResults({ query, searching }: { query: string; searching: boolean }) {
  const lang = useHubStore((s) => s.lang);
  const sessions = useHubStore((s) => s.sessions);
  const rooms = useHubStore((s) => s.rooms);
  const pinnedIds = useHubStore((s) => s.pinnedIds);
  const searchGroups = useHubStore((s) => s.searchGroups);
  const sessionOrigin = useHubStore((s) => s.sessionOrigin);
  const connections = useHubStore((s) => s.connections);
  const store = { lang, sessions, rooms, pinnedIds, searchGroups, sessionOrigin, connections };
  const S = stringsFor(lang);
  const q = query.trim().toLowerCase();

  const sessionMatches = useMemo(() => {
    if (!q) return [];
    return store.sessions
      .filter((s) => `${s.name} ${s.cwd} ${s.agent} ${store.sessionOrigin(s)}`.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.archived !== b.archived) return a.archived ? 1 : -1;
        const pa = store.pinnedIds.includes(a.sessionId) ? 1 : 0;
        const pb = store.pinnedIds.includes(b.sessionId) ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 5);
  }, [q, store.sessions, store.pinnedIds, store.connections, store.sessionOrigin]);

  const roomMatches = useMemo(() => {
    if (!q) return [];
    return store.rooms
      .filter((r) => {
        if (r.archived) return false;
        const members = r.members.map((m) => m[1]).join(" ").toLowerCase();
        return `${r.name} ${r.mode} ${members}`.toLowerCase().includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 5);
  }, [q, store.rooms]);

  const hasAny = sessionMatches.length > 0 || roomMatches.length > 0 || store.searchGroups.length > 0;
  if (searching) return <div className="empty">{S.loadingDots}</div>;
  if (!hasAny) return <div className="empty">{S.noResults}</div>;

  return (
    <div>
      {sessionMatches.length > 0 && (
        <>
          <div className="nav-group-header">{S.sessionsCountFmt.replace("%s", String(sessionMatches.length))}</div>
          {sessionMatches.map((s) => (
            <SessionNavItem key={s.sessionId} s={s} batch={false} />
          ))}
        </>
      )}
      {roomMatches.length > 0 && (
        <>
          <div className="nav-group-header">{S.roomsCountFmt.replace("%s", String(roomMatches.length))}</div>
          {roomMatches.map((r) => (
            <RoomNavItem key={r.roomId} r={r} batch={false} />
          ))}
        </>
      )}
      {store.searchGroups.length > 0 && (
        <>
          <div className="nav-group-header">
            {S.historyCountFmt.replace("%s", String(store.searchGroups.reduce((sum, g) => sum + g.count, 0)))}
          </div>
          {store.searchGroups.map((g, i) => (
            <SearchGroupCard key={i} group={g} query={query} />
          ))}
        </>
      )}
    </div>
  );
});
