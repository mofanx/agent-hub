import limits from "../../src-tauri/attachment-limits.json" with { type: "json" };
import type { Attachment } from "./types.js";

export const DRAFT_STORAGE_KEY = "agent-hub.drafts.v1";
export const DRAFT_TEXT_LIMIT = 128 * 1024;
const ATTACHMENT_LIMIT = 256 * 1024;
export const ATTACHMENT_COUNT = 5;
export const ATTACHMENT_FILE_MIB = limits.fileMiB;
export const ATTACHMENT_TOTAL_MIB = 32;
const MIB = 1024 * 1024;

export function attachmentReadLimit(mimeType: string): number {
  return (mimeType.startsWith("image/") ? limits.imageReadMiB : limits.fileMiB) * MIB;
}

export function attachmentSendBudget(usedBytes: number): number {
  return Math.min(ATTACHMENT_FILE_MIB * MIB, ATTACHMENT_TOTAL_MIB * MIB - usedBytes);
}

export function hasTransparentPixels(pixels: ArrayLike<number>): boolean {
  for (let index = 3; index < pixels.length; index += 4) {
    const alpha = pixels[index];
    if (alpha !== undefined && alpha < 255) return true;
  }
  return false;
}

export async function encodeAttachmentImage(
  width: number, height: number, maxBytes: number, signal: AbortSignal,
  encode: (width: number, height: number, mime: string, quality: number) => Promise<Blob | null>,
  preserveAlpha = false,
): Promise<Blob | null> {
  if (!width || !height || maxBytes < 1) return null;
  const longEdge = Math.max(width, height);
  let webp = true;
  for (let edge = Math.min(2048, longEdge); !signal.aborted; edge = Math.max(1, Math.floor(edge / 2))) {
    const w = Math.max(1, Math.round(width * edge / longEdge));
    const h = Math.max(1, Math.round(height * edge / longEdge));
    let triedPng = false;
    for (const mime of webp
        ? preserveAlpha ? ["image/webp", "image/png"] : ["image/webp", "image/jpeg", "image/png"]
        : preserveAlpha ? ["image/png"] : ["image/jpeg", "image/png"]) {
      if (mime === "image/png" && triedPng) continue;
      const blob = await encode(w, h, mime, 0.85);
      if (signal.aborted) return null;
      // Canvas may silently return PNG for an unsupported requested MIME.
      if (mime === "image/webp" && blob?.type !== mime) {
        webp = false;
        triedPng = blob?.type === "image/png";
      }
      if (blob && (blob.type === mime || (mime === "image/webp" && triedPng)) && blob.size > 0 && blob.size <= maxBytes) return blob;
    }
    if (edge === 1) break;
  }
  return null;
}

export function isNativeDropInZone(
  position: { x: number; y: number },
  bounds: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  devicePixelRatio: number,
  sourceScale = 1,
): boolean {
  const x = position.x * sourceScale / devicePixelRatio;
  const y = position.y * sourceScale / devicePixelRatio;
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
}

export function filesFromClipboard(data: {
  items?: ArrayLike<Pick<DataTransferItem, "kind" | "type" | "getAsFile">>;
  files?: ArrayLike<File>;
}, timestamp = Date.now()): File[] {
  const items = Array.from(data.items ?? []).flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (!file) return [];
    return [!file.type && item.type ? new File([file], file.name, { type: item.type }) : file];
  });
  const fallback = Array.from(data.files ?? []);
  const files = fallback.length > items.length ? fallback : items;
  return files.map((file, index) => {
    if (!file.type.startsWith("image/")) return file;
    const ext = file.type.slice(6).split("+")[0]?.replace(/[^a-z0-9]/gi, "") || "png";
    const name = `paste-${timestamp}${files.length > 1 ? `-${index + 1}` : ""}.${ext === "jpeg" ? "jpg" : ext}`;
    return new File([file], name, { type: file.type, lastModified: timestamp });
  });
}

export function shouldReadNativePaste(trusted: boolean, native: boolean, webFiles: number, text: string) {
  return trusted && native && webFiles === 0 && text === "";
}

export async function readNativePasteFile(read: () => Promise<ArrayBuffer>, signal: AbortSignal, timestamp = Date.now()) {
  if (signal.aborted) return;
  const bytes = await read();
  if (signal.aborted || bytes.byteLength === 0) return;
  return new File([bytes], `paste-${timestamp}.png`, { type: "image/png", lastModified: timestamp });
}

export function selectAttachmentFiles(files: Iterable<File>, occupied: number, mimeFor: (file: File) => string) {
  const accepted: File[] = [];
  const rejected: string[] = [];
  for (const file of files) {
    const mime = mimeFor(file);
    if (occupied + accepted.length >= ATTACHMENT_COUNT || file.size === 0 || !mime || file.size > attachmentReadLimit(mime)) {
      rejected.push(file.name || file.type);
    } else accepted.push(file);
  }
  return { accepted, rejected };
}

export function attachmentBytes({ base64 }: Attachment): number {
  return Math.floor(base64.length * 3 / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
}

export async function readAttachmentBatch(
  files: File[],
  signal: AbortSignal,
  read: (file: File, signal: AbortSignal) => Promise<Attachment | undefined>,
  publish: (file: File, attachment?: Attachment) => void,
  usedBytes: () => number = () => 0,
  isCurrent: () => boolean = () => true,
) {
  for (const file of files) {
    if (signal.aborted || !isCurrent()) break;
    let attachment: Attachment | undefined;
    try { attachment = await read(file, signal); } catch {}
    if (signal.aborted || !isCurrent()) break;
    const bytes = attachment ? attachmentBytes(attachment) : 0;
    publish(file, bytes > 0 && bytes <= attachmentSendBudget(usedBytes()) ? attachment : undefined);
  }
}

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
      if (attachments.length === ATTACHMENT_COUNT) break;
    }
  }
  return { text, start, end: Math.max(start, clamp(draft.end)), attachments };
}

export function createDraftStore({
  storage, lifecycle, maxEntries = 64, maxChars = 1_250_000,
}: DraftStoreOptions = {}) {
  const entries = new Map<string, Draft>();
  let durable = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let failed = false;
  let newest: string | undefined;
  const storageListeners = new Set<() => void>();
  const updateFailure = (value: boolean) => {
    if (failed === value) return;
    failed = value;
    storageListeners.forEach((listener) => listener());
  };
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
  durable = new Set(entries.keys());

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return;
    let chars = 2;
    let full = false;
    const serialized: string[] = [];
    const saved: string[] = [];
    const evicted: string[] = [];
    for (const [scope, draft] of [...entries].reverse()) {
      const row = JSON.stringify([scope, draft]);
      const size = row.length + Number(serialized.length > 0);
      if (serialized.length >= maxEntries || full || chars + size > maxChars) {
        evicted.push(scope);
        if (row.length + 2 <= maxChars) full = true;
        continue;
      }
      chars += size;
      serialized.push(row);
      saved.push(scope);
    }
    try {
      storage?.setItem(DRAFT_STORAGE_KEY, `[${serialized.reverse().join(",")}]`);
    } catch {
      updateFailure(true);
      return;
    }
    dirty = false;
    durable = new Set(saved);
    for (const scope of evicted) {
      entries.delete(scope);
      if (scope === newest) newest = undefined;
    }
    updateFailure(false);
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
    storageFailed: () => failed,
    subscribeStorage(listener: () => void) {
      storageListeners.add(listener);
      return () => { storageListeners.delete(listener); };
    },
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
        if (entries.size > 2 * maxEntries && entries.size > 1) {
          const oldestPending = [...entries.keys()].find((key) => key !== scope && !durable.has(key));
          if (oldestPending) entries.delete(oldestPending);
        }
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

export const drafts = createDraftStore({
  storage: typeof window === "undefined" ? undefined : {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  },
  lifecycle: globalThis.window,
});
globalThis.document?.addEventListener("visibilitychange", () => {
  if (document.hidden) drafts.flush();
});
