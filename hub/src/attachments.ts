import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WebSocket } from "ws";

const MiB = 1024 * 1024;
export const attachmentLimits = { version: 1, count: 10, fileBytes: 50 * MiB, totalBytes: 100 * MiB, chunkBytes: 512 * 1024 };
type Block = Record<string, unknown>;
type FileInfo = {
  id: string; scope: string; name: string; mimeType: string; size: number; sha256: string;
  offset: number; touched: number;
};
type Transfer = (method: string, params: Block) => Promise<Block>;
const mimePattern = /^[\w.+-]+\/[\w.+-]+$/;
const base64 = (raw: unknown, max: number) => {
  if (typeof raw !== "string" || !raw || raw.length > 4 * Math.ceil(max / 3)) throw Error("attachment_size");
  const data = Buffer.from(raw, "base64");
  if (data.length > max) throw Error("attachment_size");
  if (!data.length || data.toString("base64") !== raw) throw Error("attachment_encoding");
  return data;
};

export class Attachments {
  private files = new Map<string, FileInfo>();
  private dir: string;
  constructor(root: string, private ttl = 24 * 3600_000) {
    this.dir = path.resolve(root, "attachments-v1");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(this.dir)) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
      try {
        const f = JSON.parse(fs.readFileSync(path.join(this.dir, name), "utf8")) as FileInfo;
        if (`${f.id}.json` !== name) continue;
        const stat = fs.lstatSync(this.file(f));
        if (!stat.isFile() || stat.size > f.size) continue;
        f.offset = stat.size;
        f.touched = Math.max(stat.mtimeMs, fs.statSync(path.join(this.dir, name)).mtimeMs);
        if (f.offset === f.size && !this.verified(f)) continue;
        this.files.set(f.id, f);
      } catch { continue; }
    }
  }

  private file(f: FileInfo) {
    const ext = path.extname(f.name);
    return path.join(this.dir, f.id + (/^\.[a-z0-9]{1,12}$/i.test(ext) && ext.toLowerCase() !== ".json" ? ext : ".data"));
  }

  private verified(f: FileInfo) {
    const hash = createHash("sha256");
    const fd = fs.openSync(this.file(f), "r");
    try {
      const buf = Buffer.allocUnsafe(attachmentLimits.chunkBytes);
      let n;
      while ((n = fs.readSync(fd, buf)) > 0) hash.update(buf.subarray(0, n));
      return hash.digest("hex") === f.sha256;
    } finally { fs.closeSync(fd); }
  }

  private touch(f: FileInfo) {
    f.touched = Date.now();
    const meta = path.join(this.dir, `${f.id}.json`);
    if (!fs.existsSync(meta)) fs.writeFileSync(meta, JSON.stringify(f), { flag: "wx", mode: 0o600 });
    else fs.utimesSync(meta, new Date(f.touched), new Date(f.touched));
  }

  prune(active: (scope: string) => boolean = () => false, now = Date.now()) {
    for (const f of this.files.values()) {
      if (now - f.touched < this.ttl || (f.offset === f.size && active(f.scope))) continue;
      try {
        fs.rmSync(this.file(f), { force: true });
        fs.rmSync(path.join(this.dir, `${f.id}.json`), { force: true });
        this.files.delete(f.id);
      } catch { continue; }
    }
  }

  private get(id: unknown, scope: unknown) {
    const f = this.files.get(String(id));
    if (!f || f.scope !== scope) throw Error("attachment_missing");
    return f;
  }

  request(method: string, p: Block): Block {
    const scope = String(p.scope ?? "");
    if (!/^(room|session):.{1,512}$/.test(scope)) throw Error("attachment_scope");
    let f: FileInfo;
    if (method === "attachment.begin") {
      const name = String(p.name ?? "").split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g, "").slice(0, 255) || "file";
      const mimeType = typeof p.mimeType === "string" && mimePattern.test(p.mimeType) ? p.mimeType : "application/octet-stream";
      const size = Number(p.size), sha256 = String(p.sha256);
      if (!Number.isSafeInteger(size) || size < 1 || size > attachmentLimits.fileBytes || !/^[a-f0-9]{64}$/.test(sha256)) {
        throw Error("attachment_invalid");
      }
      const all = [...this.files.values()];
      const existing = all.find((it) => it.scope === scope && it.sha256 === sha256 && it.name === name &&
        it.size === size && it.mimeType === mimeType);
      if (existing) f = existing;
      else {
        if (all.length >= 4096 || all.reduce((n, it) => n + it.size, size) > 2048 * MiB) throw Error("attachment_storage_full");
        f = { id: randomUUID(), scope, name, mimeType, size, sha256, offset: 0, touched: Date.now() };
        fs.writeFileSync(this.file(f), "", { flag: "wx", mode: 0o600 });
        this.files.set(f.id, f);
      }
      this.touch(f);
    } else if (method === "attachment.chunk") {
      f = this.get(p.id, scope);
      const data = base64(p.data, attachmentLimits.chunkBytes);
      const offset = Number(p.offset);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > f.offset || offset + data.length > f.size) throw Error("attachment_offset");
      if (offset === f.offset) {
        if (data.length < attachmentLimits.chunkBytes && offset + data.length !== f.size) throw Error("attachment_chunk_size");
        fs.appendFileSync(this.file(f), data);
        f.offset += data.length;
        f.touched = Date.now();
        if (f.offset === f.size) {
          if (!this.verified(f)) {
            fs.truncateSync(this.file(f));
            f.offset = 0;
            throw Error("attachment_checksum");
          }
          this.touch(f);
        }
      }
    } else throw Error("attachment_method");
    return { id: f.id, offset: f.offset, complete: f.offset === f.size };
  }

  validate(scope: string, blocks: Block[]) {
    let count = 0, total = 0, inline = 0;
    for (const block of blocks) {
      if (block.type === "text") continue;
      if (++count > attachmentLimits.count) throw Error("attachment_count");
      if (block.type === "attachment") {
        const f = this.get(block.id, scope);
        if (f.offset !== f.size) throw Error("attachment_incomplete");
        total += f.size;
        this.touch(f);
        for (const key of Object.keys(block)) if (key !== "id" && key !== "type") delete block[key];
        Object.assign(block, { id: f.id, name: f.name, scope });
      } else {
        if (block.type === "image" && block.source) {
          const source = block.source as Block;
          block.data = source.data;
          block.mimeType = source.media_type;
          delete block.source;
        }
        const raw = block.type === "resource" ? (block.resource as Block)?.blob : block.data;
        if (raw != null) {
          const n = base64(raw, 10 * MiB - inline).length;
          inline += n;
          total += n;
        }
      }
      if (total > attachmentLimits.totalBytes) throw Error("attachment_total");
    }
  }

  async prompt(blocks: Block[], caps: { image?: boolean; embeddedContext?: boolean }, remote?: Transfer | null) {
    const result: Block[] = [];
    let budget = 10 * MiB, textBudget = 128 * 1024;
    for (const block of blocks) {
      const raw = block.type === "resource" ? (block.resource as Block)?.blob : block.data;
      if (typeof raw === "string") budget -= Buffer.byteLength(raw, "base64");
    }
    for (const b of blocks) {
      if (b.type !== "attachment") {
        if ((b.type === "image" && caps.image === false) || (b.type === "resource" && caps.embeddedContext === false)) {
          throw Error("attachment_unsupported");
        }
        result.push(b);
        continue;
      }
      const f = this.get(b.id, b.scope);
      if (f.offset !== f.size) throw Error("attachment_incomplete");
      this.touch(f);
      const file = this.file(f);
      if (f.size <= Math.min(65536, textBudget) && /^(text\/|application\/(json|xml|javascript))/.test(f.mimeType)) {
        const bytes = fs.readFileSync(file);
        const text = bytes.toString("utf8");
        if (!text.includes("\0") && Buffer.from(text).equals(bytes)) {
          textBudget -= f.size;
          result.push({ type: "text", text: `\n[Attachment: ${f.name}]\n${text}` });
          continue;
        }
      }
      const image = /^image\/(png|jpeg|webp|gif)$/.test(f.mimeType);
      if (f.size <= budget && image && caps.image) {
        result.push({ type: "image", mimeType: f.mimeType, data: fs.readFileSync(file, "base64") });
        budget -= f.size;
      } else if (f.size <= budget && !image && caps.embeddedContext && (remote === null || f.mimeType === "application/pdf")) {
        result.push({ type: "resource", resource: { mimeType: f.mimeType, uri: `attachment:///${encodeURIComponent(f.name)}`, blob: fs.readFileSync(file, "base64") } });
        budget -= f.size;
      } else {
        if (remote === null) throw Error("attachment_worker_upgrade_required");
        const location = remote ? await copyToWorker(remote, f, file) : file;
        result.push({ type: "text", text: `\n[Attachment: ${JSON.stringify(f.name)}, ${f.size} bytes] Read the file at ${JSON.stringify(location)}. If inaccessible, report it explicitly.` });
      }
    }
    return result;
  }

  workerRequest(method: string, params: Block) {
    const response = this.request(method, params);
    if (response.complete) response.location = this.file(this.get(response.id, params.scope));
    return response;
  }
}

async function copyToWorker(send: Transfer, f: FileInfo, file: string) {
  const { scope, name, mimeType, size, sha256 } = f;
  let reply = await send("attachment.begin", { scope, name, mimeType, size, sha256 });
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(attachmentLimits.chunkBytes);
    let offset = Number(reply.offset);
    while (offset < size) {
      const n = fs.readSync(fd, buf, 0, buf.length, offset);
      if (!n) throw Error("attachment_missing");
      reply = await send("attachment.chunk", { scope, id: reply.id, offset, data: buf.subarray(0, n).toString("base64") });
      if (Number(reply.offset) < offset + n) throw Error("attachment_offset");
      offset = Number(reply.offset);
    }
    if (!reply.complete || typeof reply.location !== "string") throw Error("attachment_worker_failed");
    return reply.location;
  } finally { fs.closeSync(fd); }
}

export function workerReceiver(ws: WebSocket, root = path.join(os.homedir(), ".agent-hub", "worker")) {
  const store = new Attachments(root);
  const active = new Set<string>();
  const timer = setInterval(() => store.prune(() => active.size > 0), 3600_000);
  timer.unref();
  ws.once("close", () => clearInterval(timer));
  const receive = (frame: Block) => {
    const payload = (frame.payload ?? frame) as Block;
    if (payload.method === "session/prompt") active.add(JSON.stringify([frame.channel, payload.id]));
    if (frame.channel !== "__control__" || frame.method !== "attachment") return false;
    let result: Block;
    try { result = store.workerRequest(String(frame.op), frame.params as Block); }
    catch { result = { error: "attachment_worker_failed" }; }
    ws.send(JSON.stringify({ channel: "__control__", method: "attachment.ack", key: frame.key, result }));
    return true;
  };
  return { receive, response(msg: unknown, channel?: string) {
    const frame = msg as Block;
    if ("id" in frame && !frame.method) active.delete(JSON.stringify([channel, frame.id]));
  } };
}

export function workerSender(ws: WebSocket) {
  const waiting = new Map<string, (reply?: Block) => void>();
  ws.once("close", () => { for (const settle of waiting.values()) settle(); });
  const send: Transfer = (op, params) => new Promise((resolve, reject) => {
    const key = randomUUID();
    const timer = setTimeout(() => waiting.get(key)?.(), 30_000);
    waiting.set(key, (reply) => {
      clearTimeout(timer);
      waiting.delete(key);
      if (!reply || reply.error) reject(Error("attachment_worker_failed"));
      else resolve(reply);
    });
    ws.send(JSON.stringify({ channel: "__control__", method: "attachment", key, op, params }));
  });
  return { send, receive(frame: Block) {
    if (frame.channel !== "__control__" || frame.method !== "attachment.ack") return false;
    waiting.get(String(frame.key))?.(frame.result as Block);
    return true;
  } };
}
