import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { Attachments, attachmentLimits, workerReceiver, workerSender } from "./attachments.js";
import { contentHistoryText } from "./sanitize.js";
import { uploadAttachments } from "../../desktop/src/hub/drafts.js";

const scope = "room:a";
const root = (t: TestContext) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const data = (bytes: Buffer, name = "test.bin", mimeType = "application/octet-stream") =>
  ({ name, mimeType, base64: bytes.toString("base64") });
const upload = (a: Attachments, files: ReturnType<typeof data>[]) =>
  uploadAttachments(files, scope, async (m, p) => a.request(m, p), () => false, () => {});

test("校验分片、断点续传、内容去重、作用域隔离、过期及活跃保留", async (t) => {
  const dir = root(t);
  const bytes = Buffer.alloc(attachmentLimits.chunkBytes + 1, 7);
  const params = { scope, name: "test.bin", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const a = new Attachments(dir);
  const { id } = a.request("attachment.begin", params);
  const chunk = { scope, id, offset: 0, data: bytes.subarray(0, -1).toString("base64") };
  assert.throws(() => a.request("attachment.chunk", { ...chunk, offset: 1 }), /offset/);
  assert.throws(() => a.request("attachment.chunk", { ...chunk, data: bytes.toString("base64") }), /size/);
  a.request("attachment.chunk", chunk);
  assert.throws(() => a.validate(scope, [{ type: "attachment", id }]), /incomplete/);
  const b = new Attachments(dir);
  assert.equal(b.request("attachment.begin", params).offset, bytes.length - 1);
  assert.throws(() => b.request("attachment.chunk", { ...chunk, offset: bytes.length - 1, data: "AA==" }), /checksum/);
  const refs = await upload(b, [data(bytes)]);
  assert.equal(refs[0]?.id, id);
  assert.deepEqual(await upload(b, [data(bytes)]), refs);
  assert.throws(() => b.validate("room:b", refs), /missing/);
  assert.throws(() => b.validate(scope, Array(11).fill(refs[0])), /count/);
  b.prune((key) => key === scope, Date.now() + 86400001);
  b.validate(scope, refs);
  assert.equal(contentHistoryText(refs), "[附件: test.bin]");
  b.prune(undefined, Date.now() + 86400001);
  assert.throws(() => b.validate(scope, refs), /missing/);
});

test("远程无内嵌能力时分片同步到 Worker，长文本不截断，旧 Worker 明确报错", async (t) => {
  const a = new Attachments(root(t));
  const workerDir = root(t);
  const ws = new EventEmitter() as WebSocket;
  const server = workerSender(ws);
  const worker = workerReceiver(ws, workerDir);
  Object.assign(ws, { send(raw: string) {
    const frame = JSON.parse(raw);
    if (!worker.receive(frame)) server.receive(frame);
  } });
  const bytes = Buffer.from("中文".repeat(100000));
  const refs = await upload(a, [data(bytes, "big.txt", "text/plain")]);
  a.validate(scope, refs);
  await assert.rejects(a.prompt(refs, {}, null), /upgrade/);
  const prompt = await a.prompt(refs, { embeddedContext: false }, server.send);
  const file = JSON.parse(String(prompt[0]!.text).split("file at ")[1]!.split(". If")[0]!);
  assert.ok(file.startsWith(workerDir));
  assert.deepEqual(fs.readFileSync(file), bytes);
  ws.emit("close");
});

test("图片与小文本按能力转换，二进制不当作文本，兼容旧桌面图片", async (t) => {
  const a = new Attachments(root(t));
  const refs = await upload(a, [data(Buffer.of(42), "a.png", "image/png"),
    data(Buffer.from("完整内容"), "a.txt", "text/plain"), data(Buffer.of(255), "b.txt", "text/plain")]);
  a.validate(scope, refs);
  const blocks = await a.prompt(refs, { image: true, embeddedContext: true }, null);
  assert.deepEqual(blocks[0], { type: "image", mimeType: "image/png", data: "Kg==" });
  assert.match(String(blocks[1]!.text), /完整内容$/);
  assert.equal(blocks[2]!.type, "resource");
  const old = [{ type: "image", source: { media_type: "image/png", data: "Kg==" } }];
  a.validate(scope, old);
  assert.deepEqual(old[0], blocks[0]);
  await assert.rejects(a.prompt(old, { image: false }), /unsupported/);
});

test("10 个、单个 50 MiB、合计 100 MiB 边界与桌面一致", async (t) => {
  const a = new Attachments(root(t));
  const size = 50 * 1024 * 1024;
  const part = Buffer.alloc(512 * 1024, 42);
  const hash = createHash("sha256");
  for (let i = 0; i < 100; i++) hash.update(part);
  const params = { scope, size, sha256: hash.digest("hex"), name: "limit.bin" };
  assert.throws(() => a.request("attachment.begin", { ...params, size: size + 1 }), /invalid/);
  const { id } = a.request("attachment.begin", params);
  const encoded = part.toString("base64");
  for (let offset = 0; offset < size; offset += part.length) a.request("attachment.chunk", { scope, id, offset, data: encoded });
  const big = { type: "attachment", id };
  a.validate(scope, [big, big]);
  const small = await upload(a, Array(10).fill(data(Buffer.of(1))));
  a.validate(scope, small);
  assert.throws(() => a.validate(scope, [big, big, small[0]!]), /total/);
});
