import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as drafts from "../../desktop/src/hub/drafts.js";
import { stringsFor } from "../../desktop/src/hub/strings.js";
const { filesFromClipboard, readAttachmentBatch, readNativePasteFile, selectAttachmentFiles, shouldReadNativePaste } = drafts;

const bitmap = (name = "image.png", type = "image/png") => new File(["pixels"], name, { type });
const item = (file: File | null) => ({ kind: "file", type: file?.type ?? "image/png", getAsFile: () => file });

test("Explorer paste accepts Office, archive, source and unknown binary files without losing names or bytes", async () => {
  const names = ["报表 1.XLSX", "slides.pptx", "project.zip", "index.ts", "sample.bin"];
  const files = names.map((name) => new File([Uint8Array.of(0, 255, 42)], name));
  const pasted = filesFromClipboard({ items: files.map(item), files });
  const { accepted, rejected } = selectAttachmentFiles(pasted, 0, drafts.attachmentMime);
  assert.deepEqual(rejected, []);
  assert.deepEqual(accepted.map((file) => file.name), names);
  assert.deepEqual(accepted.map(drafts.attachmentMime), [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/zip", "text/plain", "application/octet-stream",
  ]);
  assert.deepEqual(new Uint8Array(await accepted[4]!.arrayBuffer()), Uint8Array.of(0, 255, 42));
  assert.equal(drafts.attachmentName("C:\\temp\\报表 1.XLSX"), names[0]);
  assert.equal(drafts.attachmentName("/tmp/project.zip"), names[2]);
  assert.equal(filesFromClipboard({ files: [bitmap("diagram.png")] })[0]?.name, "diagram.png");
});

test("clipboard bitmap items become uniquely named attachments without duplicating mirrored files", () => {
  const first = bitmap();
  const second = bitmap("image.jpeg", "image/jpeg");
  const files = filesFromClipboard({ items: [item(first), item(second)], files: [first, second] }, 123);
  assert.deepEqual(files.map((f) => [f.name, f.type]), [
    ["paste-123-1.png", "image/png"], ["paste-123-2.jpg", "image/jpeg"],
  ]);
});

test("clipboard falls back to the file list when items are unavailable, but leaves text paste alone", () => {
  const file = bitmap("");
  assert.deepEqual(filesFromClipboard({ items: [item(null)], files: [file] }, 123).map((f) => f.name), ["paste-123.png"]);
  assert.deepEqual(filesFromClipboard({ items: [{ kind: "string", type: "text/plain", getAsFile: () => null }], files: [] }), []);
});

test("native clipboard is only consulted for a trusted Tauri paste with no WebView file or text", () => {
  assert.equal(shouldReadNativePaste(true, true, 0, ""), true);
  assert.equal(shouldReadNativePaste(false, true, 0, ""), false);
  assert.equal(shouldReadNativePaste(true, false, 0, ""), false);
  assert.equal(shouldReadNativePaste(true, true, 1, ""), false);
  assert.equal(shouldReadNativePaste(true, true, 0, " "), false);
});

test("native PNG bytes become a named file; empty or late clipboard results are ignored", async () => {
  const controller = new AbortController();
  const bytes = Uint8Array.of(137, 80, 78, 71).buffer;
  const file = await readNativePasteFile(async () => bytes, controller.signal, 123);
  assert.equal(file?.name, "paste-123.png");
  assert.equal(file?.type, "image/png");
  assert.deepEqual(await file?.arrayBuffer(), bytes);
  assert.equal(await readNativePasteFile(async () => new ArrayBuffer(0), controller.signal), undefined);
  const late = readNativePasteFile(async () => bytes, controller.signal);
  controller.abort();
  assert.equal(await late, undefined);
});

test("batch count includes existing and in-flight attachments and skips oversized or unsupported files", () => {
  const ok = bitmap("ok.png");
  const next = new File(["notes"], "notes.md", { type: "text/plain" });
  const tooBig = new File([new Uint8Array(51 * 1024 * 1024)], "large.txt", { type: "text/plain" });
  const bad = new File(["x"], "bad.exe");
  const result = selectAttachmentFiles([tooBig, ok, bad, next], 9, (file) => file === bad ? "" : file.type);
  assert.deepEqual(result.accepted, [ok]);
  assert.deepEqual(result.rejected, ["large.txt", "bad.exe", "notes.md"]);
});

test("native drop hit testing compares physical and GTK positions against CSS bounds at HiDPI", () => {
  const bounds = { left: 350, right: 550, top: 500, bottom: 620 };
  for (const scale of [1.5, 2]) {
    assert.equal(drafts.isNativeDropInZone({ x: 450 * scale, y: 580 * scale }, bounds, scale), true);
    assert.equal(drafts.isNativeDropInZone({ x: 450 * scale, y: 499 * scale }, bounds, scale), false);
  }
  assert.equal(drafts.isNativeDropInZone({ x: 450, y: 580 }, bounds, 2, 2), true);
  assert.equal(drafts.isNativeDropInZone({ x: 450, y: 499 }, bounds, 2, 2), false);
});

test("Linux and WebView use shared pre-read caps without raising the final attachment size", () => {
  const rust = readFileSync(new URL("../../desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");
  assert.match(rust, /include_str!\("\.\.\/attachment-limits\.json"\)/);
  const limits = JSON.parse(readFileSync(new URL("../../desktop/src-tauri/attachment-limits.json", import.meta.url), "utf8"));
  const mib = 1024 * 1024;
  assert.equal(drafts.ATTACHMENT_FILE_MIB, limits.fileMiB);
  assert.equal(drafts.attachmentReadLimit("text/plain"), limits.fileMiB * mib);
  assert.equal(drafts.attachmentReadLimit("image/png"), limits.imageReadMiB * mib);
  const compressible = new File([new Uint8Array(51 * mib)], "large.png");
  assert.deepEqual(selectAttachmentFiles([compressible], 0, () => "image/png").accepted, [compressible]);
});

const encoded = (bytes: number, type: string) => new Blob([new Uint8Array(bytes)], { type });

test("WebKitGTK's PNG response to WebP is accepted when it fits, preserving transparency", async () => {
  const requests: string[] = [];
  const blob = await drafts.encodeAttachmentImage(1000, 1000, 32, new AbortController().signal,
    async (_width, _height, mime) => { requests.push(mime); return encoded(20, "image/png"); });
  assert.deepEqual(requests, ["image/webp"]);
  assert.equal(blob?.type, "image/png");
});

test("oversized PNG falls back to quality-controlled JPEG, then reduces dimensions if it still does not fit", async () => {
  const requests: Array<[number, number, string, number]> = [];
  const blob = await drafts.encodeAttachmentImage(4000, 2000, 32, new AbortController().signal,
    async (width, height, mime, quality) => {
      requests.push([width, height, mime, quality]);
      return mime === "image/jpeg" && width < 2048 ? encoded(32, mime) : encoded(100, "image/png");
    });
  assert.deepEqual(requests.slice(0, 2), [[2048, 1024, "image/webp", 0.85], [2048, 1024, "image/jpeg", 0.85]]);
  assert.ok(requests.some(([w, h]) => w < 2048 && h < 1024 && w === 2 * h));
  assert.equal(blob?.type, "image/jpeg");
  assert.equal(blob?.size, 32);
});

test("transparent images never request lossy JPEG and fall back by shrinking lossless PNG output", async () => {
  const requests: Array<[number, number, string]> = [];
  const blob = await drafts.encodeAttachmentImage(4000, 2000, 32, new AbortController().signal,
    async (width, height, mime) => {
      requests.push([width, height, mime]);
      return encoded(width < 2048 ? 32 : 100, "image/png");
    }, true);
  assert.equal(requests.some(([, , mime]) => mime === "image/jpeg"), false);
  assert.deepEqual(requests.map(([w, h]) => [w, h]), [[2048, 1024], [1024, 512]]);
  assert.equal(blob?.type, "image/png");
});

test("transparent pixels are detected from RGBA data without mistaking opaque pixels for alpha", () => {
  assert.equal(drafts.hasTransparentPixels(Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 255)), false);
  assert.equal(drafts.hasTransparentPixels(Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 128)), true);
  assert.equal(drafts.hasTransparentPixels(Uint8ClampedArray.of(255, 0, 0, 0)), true);
});

test("none of the encoder fallbacks can publish an oversized image or continue after abort", async () => {
  const controller = new AbortController();
  const oversized = await drafts.encodeAttachmentImage(8, 4, 5, controller.signal, async () => encoded(6, "image/png"));
  assert.equal(oversized, null);
  let calls = 0;
  const aborted = await drafts.encodeAttachmentImage(8, 4, 5, controller.signal, async () => {
    calls++;
    controller.abort();
    return encoded(4, "image/png");
  });
  assert.equal(aborted, null);
  assert.equal(calls, 1);
});

test("JPEG output is flattened and compressed files keep the extension of their actual MIME", () => {
  const source = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
  assert.match(source, /mime === "image\/jpeg"[\s\S]{0,240}ctx\.fillRect[\s\S]{0,160}ctx\.drawImage/);
  assert.match(source, /blob\.type === "image\/jpeg" \? "jpg" : blob\.type\.slice/);
});

test("both attachment limit labels use MiB and all three limit placeholders", () => {
  for (const lang of ["zh", "en"] as const) {
    const label = stringsFor(lang).attachmentLimitsFmt;
    assert.deepEqual(label.match(/%\w+/g), ["%count", "%file", "%total"]);
    assert.equal(label.match(/\bMiB\b/g)?.length, 2);
  }
});

test("a pending read from one composer cannot publish into another scope or continue that batch", async () => {
  const first = bitmap("first.png");
  const second = bitmap("second.png");
  const controller = new AbortController();
  let resolve!: (value: { name: string; mimeType: string; base64: string }) => void;
  const pending = new Promise<{ name: string; mimeType: string; base64: string }>((r) => { resolve = r; });
  const started: File[] = [];
  const published: string[] = [];
  const done = readAttachmentBatch([first, second], controller.signal, (file) => {
    started.push(file);
    return pending;
  }, (file) => published.push(file.name));
  controller.abort();
  resolve({ name: first.name, mimeType: first.type, base64: "YQ==" });
  await done;
  assert.deepEqual(started, [first]);
  assert.deepEqual(published, []);
});

test("a failed file does not lose later files and the decoded aggregate limit is enforced", async () => {
  const first = bitmap("broken.png");
  const second = bitmap("large.png");
  const third = bitmap("last.png");
  const controller = new AbortController();
  const results: unknown[] = [];
  await readAttachmentBatch([first, second, third], controller.signal, async (file) => {
    if (file === first) throw new Error("read failed");
    return { name: file.name, mimeType: file.type, base64: file === second ? "YWJj".repeat(4) : "YQ==" };
  }, (file, result) => results.push([file.name, result?.base64]), () => 100 * 1024 * 1024 - 1);
  assert.deepEqual(results, [["broken.png", undefined], ["large.png", undefined], ["last.png", "YQ=="]]);
});
