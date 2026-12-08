export const HISTORY_EXPORT_FORMAT = "agenthub-history-export";
export const HISTORY_EXPORT_VERSION = 1;
export const HISTORY_EXPORT_PAGE_LIMIT = 500;
export const HISTORY_EXPORT_RPC_TIMEOUT_MS = 30_000;

export type HistoryExportScope = "session" | "room";

export type HistoryExportRpc = {
  call(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
};

export type HistoryExportKindOptions = {
  includeThought: boolean;
  includeTool: boolean;
  includeProcess: boolean;
  includeSystem: boolean;
};

export class ExportCancelledError extends Error {
  constructor() {
    super("export cancelled");
    this.name = "ExportCancelledError";
  }
}

type ExportPage = {
  jsonl: string;
  count: number;
  nextAfterId: number;
  nextAfterAt: number;
  hasMore: boolean;
};

function invalidPage(): Error {
  return new Error("export_page_invalid");
}

function integer(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw invalidPage();
  return value as number;
}

function parsePage(raw: Record<string, unknown>): ExportPage {
  if (raw.format !== HISTORY_EXPORT_FORMAT) throw invalidPage();
  if (raw.version !== HISTORY_EXPORT_VERSION) throw invalidPage();
  if (raw.encoding !== "jsonl") throw invalidPage();
  if (typeof raw.jsonl !== "string") throw invalidPage();
  if (typeof raw.hasMore !== "boolean") throw invalidPage();
  return {
    jsonl: raw.jsonl,
    count: integer(raw.count),
    nextAfterId: integer(raw.nextAfterId),
    nextAfterAt: integer(raw.nextAfterAt),
    hasMore: raw.hasMore,
  };
}

export async function exportHistoryJsonl({
  client,
  scope,
  targetId,
  options,
  onProgress,
  shouldCancel,
}: {
  client: HistoryExportRpc;
  scope: HistoryExportScope;
  targetId: string;
  options: HistoryExportKindOptions;
  onProgress?: ((exportedEntries: number) => void) | undefined;
  shouldCancel?: (() => boolean) | undefined;
}): Promise<string> {
  const method = scope === "room" ? "room.export" : "session.export";
  const idKey = scope === "room" ? "roomId" : "sessionId";
  let afterId = 0;
  let afterAt: number | undefined;
  let exportedEntries = 0;
  const chunks: string[] = [];

  for (;;) {
    if (shouldCancel?.()) throw new ExportCancelledError();
    const params: Record<string, unknown> = {
      [idKey]: targetId,
      afterId,
      limit: HISTORY_EXPORT_PAGE_LIMIT,
      includeThought: options.includeThought,
      includeTool: options.includeTool,
      includeProcess: options.includeProcess,
      includeSystem: options.includeSystem,
      includeDrafts: true,
    };
    if (scope === "room") params.ifcAuthorized = true;
    if (afterAt !== undefined) params.afterAt = afterAt;
    const raw = await client.call(method, params, HISTORY_EXPORT_RPC_TIMEOUT_MS);
    if (shouldCancel?.()) throw new ExportCancelledError();
    const page = parsePage(raw);
    chunks.push(page.jsonl);
    exportedEntries += page.count;
    onProgress?.(exportedEntries);
    if (!page.hasMore) return chunks.join("");

    const previousAt = afterAt ?? 0;
    if (page.nextAfterId === afterId && page.nextAfterAt === previousAt) {
      throw new Error("export_cursor_stalled");
    }
    afterId = page.nextAfterId;
    afterAt = page.nextAfterAt;
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function exportHistoryFileName(scope: HistoryExportScope, targetName: string, now = new Date()): string {
  const cleaned = targetName
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  const base = cleaned || scope;
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `agenthub-${scope}-${base}-${stamp}.jsonl`;
}
