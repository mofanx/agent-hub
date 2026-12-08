import type { Store, SessionMeta } from "./store.js";
import type { Artifact, Room, RoomEvent } from "./room.js";

export const HISTORY_EXPORT_FORMAT = "agenthub-history-export";
export const HISTORY_EXPORT_VERSION = 1;
export const HISTORY_EXPORT_DEFAULT_LIMIT = 500;
export const HISTORY_EXPORT_MAX_LIMIT = 1000;

const PROCESS_KINDS = ["thought", "tool", "process", "system"] as const;

type ProcessKind = (typeof PROCESS_KINDS)[number];

export type HistoryExportOptions = {
  afterId: number;
  afterAt?: number | undefined;
  limit: number;
  includeThought: boolean;
  includeTool: boolean;
  includeProcess: boolean;
  includeSystem: boolean;
  includeDrafts: boolean;
  redact: boolean;
};

export type HistoryExportDeps = {
  store: Store;
  sessionSubject: (sessionId: string) => unknown;
  roomSubject: (roomId: string) => unknown;
  checkRoomAccess: (roomId: string, params: Record<string, unknown> | undefined) => void;
  snapshots?: HistoryExportSnapshotBook | undefined;
};

export type HistoryExportPage = {
  format: typeof HISTORY_EXPORT_FORMAT;
  version: typeof HISTORY_EXPORT_VERSION;
  encoding: "jsonl";
  manifest: Record<string, unknown>;
  jsonl: string;
  count: number;
  nextAfterId: number;
  nextAfterAt: number;
  hasMore: boolean;
};

type ExportEntryLine = {
  type: "entry";
  id: number;
  at: number;
  kind: string;
  author: string;
  text: string;
  draft: boolean;
  clientMessageId?: string | undefined;
  missionId?: string | undefined;
};

export type ExportModelInput = {
  uid: string;
  label?: string | undefined;
};

export type SessionExportSubjectInput = {
  meta: Pick<SessionMeta, "sessionId" | "cwd" | "name" | "agent">;
  backend: string;
  connectionName?: string | null | undefined;
  model?: ExportModelInput | undefined;
  config?: Record<string, string> | undefined;
  artifacts?: Artifact[] | undefined;
  events?: RoomEvent[] | undefined;
};

export type RoomExportMemberInput = {
  sessionId: string;
  name: string;
  displayName?: string | undefined;
  backend: string;
  connectionName?: string | null | undefined;
  model?: ExportModelInput | undefined;
  config?: Record<string, string> | undefined;
};

export type RoomExportSubjectInput = {
  room: Room;
  sensitivity: string;
  members: RoomExportMemberInput[];
  artifacts?: Artifact[] | undefined;
  events?: RoomEvent[] | undefined;
};

function boolParam(raw: unknown, name: string, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  if (typeof raw !== "boolean") throw new Error(`invalid_${name}`);
  return raw;
}


const EXPORT_SNAPSHOT_SCOPE_CAP = 16;
const EXPORT_SNAPSHOT_DRAFT_CAP = 512;

export type HistoryExportSnapshot = {
  maxId: number;
  draftIds: Set<number>;
  touch: number;
};

/** 导出快照簿：按连接对象（ws）+ scope 键控，钉住 maxId 上限并记录已发射的 draft id，
 *  使分页途中定稿的 draft 不会以最终版本二次入档；连接断开随 WeakMap 自动回收 */
export class HistoryExportSnapshotBook {
  private byConn = new WeakMap<object, Map<string, HistoryExportSnapshot>>();

  begin(conn: object, key: string, maxId: number): HistoryExportSnapshot {
    let scopes = this.byConn.get(conn);
    if (!scopes) {
      scopes = new Map();
      this.byConn.set(conn, scopes);
    }
    const snap: HistoryExportSnapshot = { maxId, draftIds: new Set(), touch: Date.now() };
    scopes.delete(key);
    scopes.set(key, snap);
    while (scopes.size > EXPORT_SNAPSHOT_SCOPE_CAP) {
      const oldest = scopes.keys().next().value;
      if (oldest === undefined) break;
      scopes.delete(oldest);
    }
    return snap;
  }

  get(conn: object, key: string): HistoryExportSnapshot | undefined {
    const snap = this.byConn.get(conn)?.get(key);
    if (snap) snap.touch = Date.now();
    return snap;
  }

  noteDrafts(snap: HistoryExportSnapshot, rows: { id: number; draft?: number | undefined }[]): void {
    for (const row of rows) {
      if (row.draft === 1 && snap.draftIds.size < EXPORT_SNAPSHOT_DRAFT_CAP) snap.draftIds.add(row.id);
    }
  }
}

/** 默认快照簿：deps 未显式注入时的兜底，保证连接级去重/快照语义默认开启 */
export const defaultExportSnapshots = new HistoryExportSnapshotBook();

export function normalizeHistoryExportOptions(params: Record<string, unknown> | undefined): HistoryExportOptions {
  const afterIdRaw = params?.afterId;
  const afterId = afterIdRaw === undefined ? 0 : Number(afterIdRaw);
  if (!Number.isSafeInteger(afterId) || afterId < 0) throw new Error("invalid_afterId");
  const afterAtRaw = params?.afterAt;
  const afterAt = afterAtRaw === undefined ? undefined : Number(afterAtRaw);
  if (afterAt !== undefined && (!Number.isSafeInteger(afterAt) || afterAt < 0)) throw new Error("invalid_afterAt");
  const limitRaw = params?.limit;
  const limit = limitRaw === undefined ? HISTORY_EXPORT_DEFAULT_LIMIT : Number(limitRaw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_EXPORT_MAX_LIMIT) throw new Error("invalid_limit");
  return {
    afterId,
    ...(afterAt !== undefined ? { afterAt } : {}),
    limit,
    includeThought: boolParam(params?.includeThought, "includeThought", true),
    includeTool: boolParam(params?.includeTool, "includeTool", true),
    includeProcess: boolParam(params?.includeProcess, "includeProcess", true),
    includeSystem: boolParam(params?.includeSystem, "includeSystem", true),
    includeDrafts: boolParam(params?.includeDrafts, "includeDrafts", true),
    redact: boolParam(params?.redact, "redact", false),
  };
}

export function redactExportText(text: string): string {
  return text
    .replace(/(["']?\b(?:token|access[_-]?token|api[_-]?key|secret|password)\b["']?\s*[:=]\s*["']?)([^"',\s}\]]{4,})/gi, "$1[REDACTED]")
    .replace(/\b(?:sk|pk)-[A-Za-z0-9][A-Za-z0-9_-]{7,}\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\-/=]{8,}\b/gi, "Bearer [REDACTED]")
    .replace(/\bghp_[A-Za-z0-9]{16,}\b/g, "[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, "[REDACTED]");
}

function redactJson(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (/(?:token|secret|api[_-]?key|password)/i.test(key)) return "[REDACTED]";
    return redactExportText(value);
  }
  if (Array.isArray(value)) return value.map((item) => redactJson(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redactJson(v, k)]));
  }
  return value;
}

function normalizeModel(model: ExportModelInput | undefined): Record<string, unknown> {
  return {
    uid: model?.uid ?? null,
    label: model?.label ?? null,
  };
}

function safeConfig(config: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(config ?? {}).filter(([key]) => !/(?:token|secret|api[_-]?key|password)/i.test(key)),
  );
}

function artifactMetadata(a: Artifact): Record<string, unknown> {
  return {
    id: a.id,
    alias: a.alias ?? null,
    author: a.author,
    at: a.at,
    summary: a.summary,
    path: a.path ?? null,
    taskId: a.taskId ?? null,
  };
}

function eventMetadata(e: RoomEvent): Record<string, unknown> {
  return {
    id: e.id,
    author: e.author,
    at: e.at,
    action: e.action,
    summary: e.summary,
    path: e.path ?? null,
    oldPath: e.oldPath ?? null,
    taskId: e.taskId ?? null,
  };
}

export function buildSessionExportSubject(input: SessionExportSubjectInput): Record<string, unknown> {
  return {
    type: "session",
    sessionId: input.meta.sessionId,
    name: input.meta.name,
    cwd: input.meta.cwd,
    agent: input.meta.agent,
    backend: input.backend,
    connectionName: input.connectionName ?? null,
    model: normalizeModel(input.model),
    config: safeConfig(input.config),
    artifacts: (input.artifacts ?? []).map(artifactMetadata),
    events: (input.events ?? []).map(eventMetadata),
  };
}

function safeRoomModeConfig(room: Room): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (room.conductorId !== undefined) out.conductorId = room.conductorId;
  if (room.parallelSummarizerId !== undefined) out.parallelSummarizerId = room.parallelSummarizerId;
  if (room.pipelineOrder !== undefined) out.pipelineOrder = [...room.pipelineOrder];
  if (room.debateSides !== undefined) out.debateSides = [...room.debateSides];
  if (room.debateJudge !== undefined) out.debateJudge = room.debateJudge;
  if (room.debateRounds !== undefined) out.debateRounds = room.debateRounds;
  if (room.maxRounds !== undefined) out.maxRounds = room.maxRounds;
  if (room.maxConcurrent !== undefined) out.maxConcurrent = room.maxConcurrent;
  if (room.maxAgentCalls !== undefined) out.maxAgentCalls = room.maxAgentCalls;
  if (room.maxFlowDurationMs !== undefined) out.maxFlowDurationMs = room.maxFlowDurationMs;
  if (room.relevanceFilter !== undefined) out.relevanceFilter = room.relevanceFilter;
  if (room.internal !== undefined) out.internal = room.internal;
  if (room.aliases !== undefined) {
    out.aliases = Object.fromEntries(Object.entries(room.aliases).map(([k, v]) => [k, [...v]]));
  }
  return out;
}

export function buildRoomExportSubject(input: RoomExportSubjectInput): Record<string, unknown> {
  return {
    type: "room",
    roomId: input.room.roomId,
    name: input.room.name,
    mode: input.room.mode,
    members: input.members.map((m) => ({
      sessionId: m.sessionId,
      name: m.name,
      displayName: m.displayName ?? m.name,
      backend: m.backend,
      connectionName: m.connectionName ?? null,
      model: normalizeModel(m.model),
      config: safeConfig(m.config),
    })),
    modeConfig: safeRoomModeConfig(input.room),
    sensitivity: input.sensitivity,
    archived: input.room.archived === true,
    artifacts: (input.artifacts ?? []).map(artifactMetadata),
    events: (input.events ?? []).map(eventMetadata),
  };
}

function excludedKinds(options: HistoryExportOptions): string[] {
  const excluded: string[] = [];
  const flags: Record<ProcessKind, boolean> = {
    thought: options.includeThought,
    tool: options.includeTool,
    process: options.includeProcess,
    system: options.includeSystem,
  };
  for (const kind of PROCESS_KINDS) {
    if (!flags[kind]) excluded.push(kind);
  }
  return excluded;
}

function exportManifest(
  scope: "session" | "room",
  subject: unknown,
  options: HistoryExportOptions,
  exportedAt: number,
  snapshotMaxId: number | null,
): Record<string, unknown> {
  return {
    type: "manifest",
    format: HISTORY_EXPORT_FORMAT,
    version: HISTORY_EXPORT_VERSION,
    encoding: "jsonl",
    exportedAt,
    generator: { name: "agent-hub" },
    subject,
    options: {
      includeThought: options.includeThought,
      includeTool: options.includeTool,
      includeProcess: options.includeProcess,
      includeSystem: options.includeSystem,
      includeDrafts: options.includeDrafts,
      redact: options.redact,
    },
    attachments: {
      binary: "omitted",
      policy: "metadata-only",
      note: "Attachment blobs and artifact file contents are not embedded; placeholders and metadata only.",
    },
    snapshot: {
      policy: "emit-once",
      maxId: snapshotMaxId,
      note: "Rows are emitted at most once at their first-scanned position; rows created after export start (id > maxId) are excluded from later pages; an in-flight draft that finalizes mid-export keeps the already-emitted version and is not re-emitted. A null maxId means the export ran without cross-page snapshot state (legacy stateless path), so consumers should dedupe repeated ids keeping the last version.",
    },
    scope,
  };
}

function makePage(
  deps: HistoryExportDeps,
  scope: "session" | "room",
  scopeId: string,
  subject: unknown,
  params: Record<string, unknown> | undefined,
  conn?: object,
): HistoryExportPage {
  const options = normalizeHistoryExportOptions(params);
  const exportedAt = Date.now();
  const book = deps.snapshots ?? defaultExportSnapshots;
  let snap: HistoryExportSnapshot | undefined;
  if (conn) {
    const key = `${scope}:${scopeId}`;
    snap = options.afterId === 0
      ? book.begin(conn, key, deps.store.maxHistoryId(scope, scopeId))
      : book.get(conn, key) ?? book.begin(conn, key, deps.store.maxHistoryId(scope, scopeId));
  }
  let manifest = exportManifest(scope, subject, options, exportedAt, snap?.maxId ?? null);
  if (options.redact) manifest = redactJson(manifest) as Record<string, unknown>;
  const page = deps.store.readExportPage(scope, scopeId, {
    afterId: options.afterId,
    afterAt: options.afterAt,
    limit: options.limit,
    includeDrafts: options.includeDrafts,
    excludedKinds: excludedKinds(options),
    ...(snap ? { maxId: snap.maxId, excludeIds: [...snap.draftIds] } : {}),
  });
  if (snap) book.noteDrafts(snap, page.entries);
  const rows: ExportEntryLine[] = page.entries.map((row) => {
    const entry: ExportEntryLine = {
      type: "entry",
      id: row.id,
      at: row.at,
      kind: row.kind,
      author: row.author,
      text: options.redact ? redactExportText(row.text) : row.text,
      draft: row.draft === 1,
    };
    if (row.clientMessageId !== undefined) entry.clientMessageId = row.clientMessageId;
    if (row.missionId !== undefined) entry.missionId = row.missionId;
    return entry;
  });
  const lines: string[] = [];
  if (options.afterId === 0) lines.push(JSON.stringify(manifest));
  for (const row of rows) lines.push(JSON.stringify(row));
  return {
    format: HISTORY_EXPORT_FORMAT,
    version: HISTORY_EXPORT_VERSION,
    encoding: "jsonl",
    manifest,
    jsonl: lines.length ? `${lines.join("\n")}\n` : "",
    count: rows.length,
    nextAfterId: rows.length ? rows[rows.length - 1]!.id : options.afterId,
    nextAfterAt: rows.length ? rows[rows.length - 1]!.at : (options.afterAt ?? 0),
    hasMore: page.hasMore,
  };
}

export function handleSessionExport(
  deps: HistoryExportDeps,
  params: Record<string, unknown> | undefined,
  conn?: object,
) {
  const sessionId = String(params?.sessionId ?? "").trim();
  if (!sessionId) throw new Error("sessionId required");
  const subject = deps.sessionSubject(sessionId);
  return makePage(deps, "session", sessionId, subject, params, conn);
}

export function handleRoomExport(
  deps: HistoryExportDeps,
  params: Record<string, unknown> | undefined,
  conn?: object,
) {
  const roomId = String(params?.roomId ?? "").trim();
  if (!roomId) throw new Error("roomId required");
  deps.checkRoomAccess(roomId, params);
  const subject = deps.roomSubject(roomId);
  return makePage(deps, "room", roomId, subject, params, conn);
}
