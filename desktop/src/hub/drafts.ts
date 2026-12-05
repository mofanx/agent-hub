import type { Attachment } from "./types.js";

export const DRAFT_STORAGE_KEY = "agent-hub.drafts.v1";
export const DRAFT_TEXT_LIMIT = 128 * 1024;
const ATTACHMENT_LIMIT = 256 * 1024;

export interface Draft {
  text: string;
  start: number;
  end: number;
  attachments: Attachment[];
}

interface DraftStoreOptions {
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  lifecycle?: Pick<EventTarget, "addEventListener"> | undefined;
  maxEntries?: number;
  maxChars?: number;
}

function normalize(draft: Partial<Draft>): Draft {
  const text = typeof draft.text === "string" ? draft.text.slice(0, DRAFT_TEXT_LIMIT) : "";
  const clamp = (n?: number) => Number.isInteger(n) ? Math.max(0, Math.min(text.length, n!)) : text.length;
  const start = clamp(draft.start);
  const attachments: Attachment[] = [];
  let remaining = ATTACHMENT_LIMIT;
  if (Array.isArray(draft.attachments)) {
    for (const a of draft.attachments) {
      if (typeof a?.name !== "string" || typeof a.mimeType !== "string" ||
          typeof a.base64 !== "string" || !a.base64) continue;
      const cost = a.base64.length + 6 * (a.name.length + a.mimeType.length) + 64;
      if (cost > remaining) continue;
      attachments.push({ name: a.name, mimeType: a.mimeType, base64: a.base64 });
      remaining -= cost;
      if (attachments.length === 5) break;
    }
  }
  return { text, start, end: Math.max(start, clamp(draft.end)), attachments };
}

export function createDraftStore({
  storage, lifecycle, maxEntries = 64, maxChars = 1_250_000,
}: DraftStoreOptions = {}) {
  const entries = new Map<string, Draft>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let newest: string | undefined;
  try {
    const raw = storage?.getItem(DRAFT_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      for (const row of parsed.slice(-maxEntries)) {
        if (!Array.isArray(row) || typeof row[0] !== "string" ||
            !row[1] || typeof row[1].text !== "string") continue;
        const draft = normalize(row[1]);
        if (draft.text || draft.attachments.length) {
          entries.delete(row[0]);
          entries.set(row[0], draft);
          newest = row[0];
        }
      }
    }
  } catch {}

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return;
    dirty = false;
    let chars = 2;
    let full = false;
    const serialized: string[] = [];
    for (const [scope, draft] of [...entries].reverse()) {
      const row = JSON.stringify([scope, draft]);
      const size = row.length + Number(serialized.length > 0);
      if (full || chars + size > maxChars) {
        entries.delete(scope);
        if (scope === newest) newest = undefined;
        if (row.length + 2 <= maxChars) full = true;
        continue;
      }
      chars += size;
      serialized.push(row);
    }
    try { storage?.setItem(DRAFT_STORAGE_KEY, `[${serialized.reverse().join(",")}]`); }
    catch { dirty = true; }
  }

  function schedule() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  lifecycle?.addEventListener("beforeunload", flush);
  lifecycle?.addEventListener("pagehide", flush);
  lifecycle?.addEventListener("blur", flush);

  return {
    read: (scope: string) => entries.get(scope),
    touch(scope: string) {
      const value = entries.get(scope);
      if (!value || newest === scope) return;
      entries.delete(scope);
      entries.set(scope, value);
      newest = scope;
      schedule();
    },
    write(scope: string, value: Draft) {
      if (!scope) return;
      const existed = entries.delete(scope);
      const draft = normalize(value);
      if (draft.text || draft.attachments.length) {
        entries.set(scope, draft);
        newest = scope;
        if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
      } else if (!existed) return;
      else if (newest === scope) newest = undefined;
      schedule();
    },
    acceptSend(scope: string, send: () => boolean) {
      if (!send()) return false;
      if (entries.delete(scope)) {
        if (newest === scope) newest = undefined;
        dirty = true;
      }
      flush();
      return true;
    },
    flush,
  };
}

function browserStorage() {
  try { return globalThis.localStorage; } catch { return undefined; }
}

export const drafts = createDraftStore({ storage: browserStorage(), lifecycle: globalThis.window });
globalThis.document?.addEventListener("visibilitychange", () => {
  if (document.hidden) drafts.flush();
});
