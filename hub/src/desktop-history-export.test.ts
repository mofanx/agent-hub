import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ExportCancelledError,
  exportHistoryFileName,
  exportHistoryJsonl,
  type HistoryExportRpc,
} from "../../desktop/src/hub/history-export.js";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
const exportDialog = readFileSync(new URL("../../desktop/src/screens/dialogs/HistoryExportDialog.tsx", import.meta.url), "utf8");

type Page = Record<string, unknown> | Error;

function page(input: {
  jsonl: string;
  count: number;
  nextAfterId: number;
  nextAfterAt: number;
  hasMore: boolean;
}): Record<string, unknown> {
  return {
    format: "agenthub-history-export",
    version: 1,
    encoding: "jsonl",
    manifest: { type: "manifest" },
    ...input,
  };
}

function fakeClient(pages: Page[], calls: Array<{ method: string; params: Record<string, unknown> }> = []): HistoryExportRpc {
  return {
    call: async (method, params) => {
      calls.push({ method, params: { ...params } });
      const next = pages.shift();
      if (!next) throw new Error("unexpected extra page");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const exportOptions = {
  includeThought: true,
  includeTool: false,
  includeProcess: true,
  includeSystem: false,
};

test("desktop export client pages a room export with afterId+afterAt and concatenates JSONL only after completion", async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const firstJsonl = `${JSON.stringify({ type: "manifest" })}\n${JSON.stringify({ type: "entry", id: 2 })}\n`;
  const secondJsonl = `${JSON.stringify({ type: "entry", id: 3 })}\n`;
  const client = fakeClient([
    page({ jsonl: firstJsonl, count: 1, nextAfterId: 2, nextAfterAt: 20, hasMore: true }),
    page({ jsonl: secondJsonl, count: 1, nextAfterId: 3, nextAfterAt: 30, hasMore: false }),
  ], calls);
  const progress: number[] = [];
  const text = await exportHistoryJsonl({
    client,
    scope: "room",
    targetId: "room-1",
    options: exportOptions,
    onProgress: (count) => progress.push(count),
  });
  assert.equal(text, `${firstJsonl}${secondJsonl}`);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.method, "room.export");
  assert.deepEqual(calls[0]!.params, {
    roomId: "room-1",
    afterId: 0,
    limit: 500,
    includeThought: true,
    includeTool: false,
    includeProcess: true,
    includeSystem: false,
    includeDrafts: true,
    ifcAuthorized: true,
  });
  assert.equal(calls[1]!.params.afterId, 2);
  assert.equal(calls[1]!.params.afterAt, 20);
});

test("desktop export client uses session.export for session scope", async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const client = fakeClient([
    page({ jsonl: "{\"type\":\"manifest\"}\n", count: 0, nextAfterId: 0, nextAfterAt: 0, hasMore: false }),
  ], calls);
  const text = await exportHistoryJsonl({
    client,
    scope: "session",
    targetId: "session-1",
    options: exportOptions,
  });
  assert.equal(text, "{\"type\":\"manifest\"}\n");
  assert.equal(calls[0]!.method, "session.export");
  assert.equal(calls[0]!.params.sessionId, "session-1");
  assert.equal(calls[0]!.params.roomId, undefined);
  assert.equal(calls[0]!.params.ifcAuthorized, undefined);
});

test("desktop export cancellation stops pagination and yields no partial export", async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const client = fakeClient([
    page({ jsonl: "{\"type\":\"entry\",\"id\":1}\n", count: 1, nextAfterId: 1, nextAfterAt: 10, hasMore: true }),
    page({ jsonl: "{\"type\":\"entry\",\"id\":2}\n", count: 1, nextAfterId: 2, nextAfterAt: 20, hasMore: false }),
  ], calls);
  let cancel = false;
  await assert.rejects(
    exportHistoryJsonl({
      client,
      scope: "session",
      targetId: "s1",
      options: exportOptions,
      shouldCancel: () => cancel,
      onProgress: () => { cancel = true; },
    }),
    ExportCancelledError,
  );
  assert.equal(calls.length, 1, "取消后不得继续请求后续分页");
});

test("desktop export client rejects malformed or non-progressing pages instead of saving a false complete file", async () => {
  const malformed = fakeClient([{ format: "agenthub-history-export", version: 1, encoding: "jsonl" }]);
  await assert.rejects(
    exportHistoryJsonl({ client: malformed, scope: "session", targetId: "s1", options: exportOptions }),
    /export_page_invalid/,
  );

  const stuck = fakeClient([
    page({ jsonl: "{\"type\":\"entry\",\"id\":1}\n", count: 1, nextAfterId: 0, nextAfterAt: 0, hasMore: true }),
  ]);
  await assert.rejects(
    exportHistoryJsonl({ client: stuck, scope: "session", targetId: "s1", options: exportOptions }),
    /export_cursor_stalled/,
  );
});

test("desktop export filename is jsonl, scoped and filesystem safe", () => {
  const name = exportHistoryFileName("room", 'a/b:c*d?"<>| 群聊', new Date(2026, 11, 7, 8, 9, 10));
  assert.match(name, /^agenthub-room-.+-20261207-080910\.jsonl$/);
  assert.doesNotMatch(name, /[\\/:*?"<>|]/);
  assert.ok(name.includes("群聊"));
});

test("desktop chat header exposes export for both session and room scopes", () => {
  assert.match(chatScreen, /setExportOpen\(true\)/);
  assert.match(chatScreen, /title=\{S\.exportTitle\}/);
  assert.match(chatScreen, /<HistoryExportDialog/);
  assert.match(chatScreen, /scope=\{store\.currentRoom \? "room" : "session"\}/);
});

test("desktop export dialog defaults all process kinds on and wires cancel/progress/save-after-complete", () => {
  for (const key of ["includeThought", "includeTool", "includeProcess", "includeSystem"]) {
    assert.match(exportDialog, new RegExp(`useState\\(true\\)[\\s\\S]*${key}|const \\[${key},[^\\]]+\\] = useState\\(true\\)`));
  }
  assert.match(exportDialog, /useEscapeClose/);
  assert.match(exportDialog, /exportHistoryJsonl/);
  assert.match(exportDialog, /shouldCancel/);
  assert.match(exportDialog, /onProgress/);
  assert.match(exportDialog, /saveText\(/);
  assert.match(exportDialog, /exportProgressFmt/);
});

test("desktop export copy exists in both dictionaries", () => {
  for (const lang of ["zh", "en"] as const) {
    const S = stringsFor(lang);
    for (const key of [
      "exportTitle",
      "exportJsonlHint",
      "exportAttachmentNote",
      "exportScopeSession",
      "exportScopeRoom",
      "exportIncludeLegend",
      "exportIncludeThought",
      "exportIncludeTool",
      "exportIncludeProcess",
      "exportIncludeSystem",
      "exportProgressFmt",
      "exportFailedFmt",
      "exportStart",
      "exportingLabel",
      "exportCancelling",
    ] as const) {
      assert.equal(typeof S[key], "string", `${lang}.${key}`);
      assert.notEqual(S[key].trim(), "", `${lang}.${key}`);
    }
  }
});
