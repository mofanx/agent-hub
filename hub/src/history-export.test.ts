import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "./store.js";
import { ifcCheckRoomRead } from "./ifc.js";
import {
  buildRoomExportSubject,
  buildSessionExportSubject,
  handleRoomExport,
  handleSessionExport,
  redactExportText,
  type HistoryExportDeps,
} from "./history-export.js";

function mk(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-export-"));
  const store = new Store(dir);
  t.after(() => store.close());
  return { store, dir };
}

function jsonLines(text: string): Record<string, unknown>[] {
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

function entryLines(text: string): Record<string, unknown>[] {
  return jsonLines(text).filter((line) => line.type === "entry");
}

function sessionSubject(input: {
  sessionId?: string;
  backend?: string;
  agent?: string;
  connectionName?: string | null;
} = {}) {
  const sessionId = input.sessionId ?? "s1";
  const backend = input.backend ?? "devin";
  return buildSessionExportSubject({
    meta: { sessionId, cwd: "/tmp/project", name: "Worker", agent: input.agent ?? backend },
    backend,
    connectionName: input.connectionName === undefined ? "Local Devin" : input.connectionName,
    model: { uid: "swe-2-1-high", label: "SWE 2.1 High" },
    config: { mode: "bypass", thought_level: "high", token: "should-not-export", api_key: "should-not-export" },
    artifacts: [{ id: "a1", alias: "s1", author: "devin", at: 10, summary: "写入了 x.ts", path: "x.ts", taskId: "t1" }],
    events: [{ id: "e1", author: "devin", at: 11, action: "modify", summary: "修改 x.ts", path: "x.ts", taskId: "t1" }],
  });
}

function depsFor(store: Store, over: Partial<HistoryExportDeps> = {}): HistoryExportDeps {
  return {
    store,
    sessionSubject: (sessionId) => sessionSubject({ sessionId }),
    roomSubject: () => ({ type: "room", roomId: "r1" }),
    checkRoomAccess: () => {},
    ...over,
  };
}

function exportAll(deps: HistoryExportDeps, params: Record<string, unknown>, session = true) {
  const pages = [];
  let afterId = 0;
  let afterAt = 0;
  for (;;) {
    const page = session
      ? handleSessionExport(deps, { ...params, afterId, afterAt })
      : handleRoomExport(deps, { ...params, afterId, afterAt });
    pages.push(page);
    if (!page.hasMore) break;
    afterId = page.nextAfterId;
    afterAt = page.nextAfterAt;
  }
  return pages;
}

test("session canonical JSONL：manifest 首行、subject 元数据完整、entry 保留原始字段", (t) => {
  const { store } = mk(t);
  const rawCard = JSON.stringify({ phase: "done", text: "你好 🚀\n第二行" });
  const u = store.append("session", "s1", { at: 1000, kind: "user", author: "我", text: "开始", clientMessageId: "cm-1" });
  const a = store.append("session", "s1", { at: 1000, kind: "assistant", author: "devin", text: rawCard, missionId: "m1" });
  const page = handleSessionExport(depsFor(store), { sessionId: "s1" });

  assert.equal(page.format, "agenthub-history-export");
  assert.equal(page.version, 1);
  assert.equal(page.encoding, "jsonl");
  assert.equal(page.hasMore, false);
  assert.equal(page.count, 2);
  const lines = jsonLines(page.jsonl);
  assert.equal(lines[0]?.type, "manifest");
  const manifest = lines[0] as Record<string, any>;
  assert.equal(manifest.format, "agenthub-history-export");
  assert.equal(manifest.version, 1);
  assert.equal(manifest.subject.type, "session");
  assert.equal(manifest.subject.sessionId, "s1");
  assert.equal(manifest.subject.name, "Worker");
  assert.equal(manifest.subject.cwd, "/tmp/project");
  assert.equal(manifest.subject.backend, "devin");
  assert.equal(manifest.subject.connectionName, "Local Devin");
  assert.equal(manifest.subject.model.uid, "swe-2-1-high");
  assert.equal(manifest.subject.config.mode, "bypass");
  assert.equal(manifest.subject.config.token, undefined);
  assert.equal(manifest.subject.config.api_key, undefined);
  assert.ok(!JSON.stringify(manifest.subject.config).includes("should-not-export"));
  assert.equal(manifest.subject.artifacts[0].path, "x.ts");
  assert.equal(manifest.subject.events[0].action, "modify");
  assert.equal(manifest.attachments.binary, "omitted");
  assert.equal(manifest.options.includeThought, true);
  assert.equal(manifest.options.includeDrafts, true);

  const rows = entryLines(page.jsonl);
  assert.deepEqual(rows.map((r) => r.id), [u, a]);
  assert.equal(rows[0]?.clientMessageId, "cm-1");
  assert.equal(rows[1]?.missionId, "m1");
  assert.equal(rows[1]?.text, rawCard);
  assert.equal(typeof rows[1]?.text, "string");
  assert.equal(JSON.parse(String(rows[1]?.text)).phase, "done");
});

test("导出顺序与分页：同毫秒按 id，afterId 边界不重不漏", (t) => {
  const { store } = mk(t);
  const ids: number[] = [];
  for (let i = 0; i < 10; i++) {
    ids.push(store.append("session", "s1", { at: 1000, kind: "assistant", author: "a", text: `m${i}` }));
  }
  const pages = exportAll(depsFor(store), { sessionId: "s1", limit: 4 });
  assert.equal(pages.length, 3);
  assert.deepEqual(pages.map((p) => p.count), [4, 4, 2]);
  const got = pages.flatMap((p) => entryLines(p.jsonl).map((e) => e.id));
  assert.deepEqual(got, ids);
  assert.equal(new Set(got).size, ids.length);
});

test("draft 定稿造成 id/at 倒置时，时间序分页仍不漏行", (t) => {
  const { store } = mk(t);
  const draft = store.beginReplyDraft("session", "s1", { at: 1000, kind: "assistant", author: "a", text: "part" });
  const process = store.append("session", "s1", { at: 2000, kind: "process", author: "a", text: "{\"status\":\"done\"}" });
  store.completeReplyDraft(draft, "final", 3000);
  const pages = exportAll(depsFor(store), { sessionId: "s1", limit: 1 });
  const got = pages.flatMap((p) => entryLines(p.jsonl).map((e) => e.id));
  assert.deepEqual(got, [process, draft]);
});

test("分页途中 draft 定稿：客户端回传 nextAfterAt 时不因游标行 at 抬高而跳行", (t) => {
  const { store } = mk(t);
  const draft = store.beginReplyDraft("session", "s1", { at: 1000, kind: "assistant", author: "a", text: "part" });
  const first = handleSessionExport(depsFor(store), { sessionId: "s1", limit: 1 });
  assert.equal(first.nextAfterId, draft);
  const process = store.append("session", "s1", { at: 2000, kind: "process", author: "a", text: "{}" });
  store.completeReplyDraft(draft, "final", 3000);
  const second = handleSessionExport(depsFor(store), {
    sessionId: "s1",
    limit: 1,
    afterId: first.nextAfterId,
    afterAt: first.nextAfterAt,
  });
  assert.equal(entryLines(second.jsonl)[0]?.id, process);
});

function exportAllConn(deps: HistoryExportDeps, params: Record<string, unknown>, conn: object) {
  const ids: number[] = [];
  const rows: Record<string, unknown>[] = [];
  let afterId = typeof params.afterId === "number" ? params.afterId : 0;
  let afterAt = typeof params.afterAt === "number" ? params.afterAt : 0;
  for (;;) {
    const page = handleSessionExport(deps, { ...params, afterId, afterAt }, conn);
    const entries = entryLines(page.jsonl);
    ids.push(...entries.map((e) => e.id as number));
    rows.push(...entries);
    if (!page.hasMore) break;
    afterId = page.nextAfterId;
    afterAt = page.nextAfterAt;
    if (ids.length > 100) throw new Error("pagination loop");
  }
  return { ids, rows };
}

test("live draft 分页途中定稿：同一 entry id 不重复导出（r1 回归）", (t) => {
  const { store } = mk(t);
  const deps = depsFor(store);
  const conn = {};
  store.append("session", "s1", { at: 1000, kind: "user", author: "u", text: "q" });
  const draft = store.beginReplyDraft("session", "s1", { at: 1001, kind: "assistant", author: "a", text: "part-0" });
  store.append("session", "s1", { at: 1002, kind: "process", author: "a", text: "p3" });
  store.append("session", "s1", { at: 1003, kind: "process", author: "a", text: "p4" });
  store.append("session", "s1", { at: 1004, kind: "process", author: "a", text: "p5" });

  const first = handleSessionExport(deps, { sessionId: "s1", limit: 2 }, conn);
  assert.deepEqual(entryLines(first.jsonl).map((e) => e.id), [1, draft]);
  assert.equal(first.hasMore, true);

  store.completeReplyDraft(draft, "part-0 part-1 final", 2000);

  const ids = entryLines(first.jsonl).map((e) => e.id as number);
  let afterId = first.nextAfterId;
  let afterAt = first.nextAfterAt;
  for (;;) {
    const page = handleSessionExport(deps, { sessionId: "s1", limit: 2, afterId, afterAt }, conn);
    ids.push(...entryLines(page.jsonl).map((e) => e.id as number));
    if (!page.hasMore) break;
    afterId = page.nextAfterId;
    afterAt = page.nextAfterAt;
    if (ids.length > 20) throw new Error("pagination loop");
  }
  assert.deepEqual(ids, [1, draft, 3, 4, 5]);
  assert.equal(new Set(ids).size, ids.length);
});

test("快照语义：导出开始后新建的条目不进入后续分页", (t) => {
  const { store } = mk(t);
  const deps = depsFor(store);
  const conn = {};
  store.append("session", "s1", { at: 1000, kind: "user", author: "u", text: "q" });
  store.append("session", "s1", { at: 1001, kind: "assistant", author: "a", text: "a1" });

  const first = handleSessionExport(deps, { sessionId: "s1", limit: 1 }, conn);
  assert.equal(first.hasMore, true);

  const late = store.append("session", "s1", { at: 1002, kind: "assistant", author: "a", text: "late" });

  const second = handleSessionExport(deps, {
    sessionId: "s1",
    limit: 10,
    afterId: first.nextAfterId,
    afterAt: first.nextAfterAt,
  }, conn);
  const got = entryLines(second.jsonl).map((e) => e.id);
  assert.ok(!got.includes(late));
  assert.deepEqual(got, [2]);
  assert.equal(second.hasMore, false);
});

test("扫描到达前已定稿的 draft：在最终位置出现一次且为最终内容", (t) => {
  const { store } = mk(t);
  const deps = depsFor(store);
  const conn = {};
  store.append("session", "s1", { at: 1000, kind: "user", author: "u", text: "q" });
  const draft = store.beginReplyDraft("session", "s1", { at: 1001, kind: "assistant", author: "a", text: "part-0" });
  store.append("session", "s1", { at: 1002, kind: "process", author: "a", text: "p3" });

  const first = handleSessionExport(deps, { sessionId: "s1", limit: 1 }, conn);
  assert.deepEqual(entryLines(first.jsonl).map((e) => e.id), [1]);

  store.completeReplyDraft(draft, "final-text", 2000);

  const rest = exportAllConn(deps, {
    sessionId: "s1",
    limit: 1,
    afterId: first.nextAfterId,
    afterAt: first.nextAfterAt,
  }, conn);
  const allIds = [1, ...rest.ids];
  assert.equal(allIds.filter((x) => x === draft).length, 1);
  const draftRow = rest.rows.find((r) => r.id === draft);
  assert.equal(draftRow?.text, "final-text");
  assert.equal(draftRow?.draft, false);
});

test("redact 扩展：ghp_ GitHub PAT 与 JWT 三段式脱敏", () => {
  const pat = "ghp_abcdefghijklmnopqrstuvwxyz123456";
  const jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c7";
  const out = redactExportText(`token 粘贴 ${pat} 与 ${jwt} 完`);
  assert.ok(!out.includes(pat));
  assert.ok(!out.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"));
  assert.ok(!out.includes("SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c7"));
  assert.ok(out.includes("[REDACTED]"));
  assert.equal(redactExportText("普通 eyJ 文本与 example.com 链接"), "普通 eyJ 文本与 example.com 链接");
});

test("manifest 标注快照语义：policy 与 maxId", (t) => {
  const { store } = mk(t);
  store.append("session", "s1", { at: 1000, kind: "user", author: "u", text: "q" });
  const page = handleSessionExport(depsFor(store), { sessionId: "s1" }, {});
  const manifest = jsonLines(page.jsonl)[0] as Record<string, any>;
  assert.ok(manifest.snapshot);
  assert.equal(typeof manifest.snapshot.maxId, "number");
  assert.equal(manifest.snapshot.maxId, 1);
  assert.match(String(manifest.snapshot.policy), /emit-once/);
});

test("过程信息开关：默认全含，可分别关闭 thought/tool/process/system/drafts", (t) => {
  const { store } = mk(t);
  const kinds = ["user", "system", "thought", "tool", "process", "assistant", "error"] as const;
  for (const [i, kind] of kinds.entries()) {
    store.append("session", "s1", { at: 1000 + i, kind, author: "a", text: kind });
  }
  store.beginReplyDraft("session", "s1", { at: 2000, kind: "assistant", author: "a", text: "wip" });
  const all = entryLines(handleSessionExport(depsFor(store), { sessionId: "s1" }).jsonl);
  assert.deepEqual(all.map((e) => e.kind), [...kinds, "assistant"]);
  assert.equal(all.at(-1)?.draft, true);

  const filtered = entryLines(handleSessionExport(depsFor(store), {
    sessionId: "s1",
    includeThought: false,
    includeTool: false,
    includeProcess: false,
    includeSystem: false,
    includeDrafts: false,
  }).jsonl);
  assert.deepEqual(filtered.map((e) => e.kind), ["user", "assistant", "error"]);
});

test("结构化卡片 JSON 字符串原样导出：flow/decision/mission/process 不展开不双重编码", (t) => {
  const { store } = mk(t);
  const kinds = ["flow", "decision", "mission", "process"] as const;
  const raws = new Map<string, string>();
  for (const [i, kind] of kinds.entries()) {
    const raw = JSON.stringify({ kind, index: i, text: "你好 🚀\n原始换行", nested: { ok: true } });
    raws.set(kind, raw);
    store.append("room", "r1", { at: 1000 + i, kind, author: "orchestrator", text: raw });
  }
  const rows = entryLines(handleRoomExport(depsFor(store), { roomId: "r1" }).jsonl);
  assert.deepEqual(rows.map((r) => r.kind), [...kinds]);
  for (const row of rows) {
    assert.equal(row.text, raws.get(String(row.kind)));
    assert.equal(JSON.parse(String(row.text)).nested.ok, true);
  }
});

test("精确分页边界：limit 整除时末页 hasMore=false；失效游标明确报错", (t) => {
  const { store } = mk(t);
  const ids = [1, 2, 3, 4].map((i) => store.append("session", "s1", { at: i, kind: "assistant", author: "a", text: `m${i}` }));
  const first = handleSessionExport(depsFor(store), { sessionId: "s1", limit: 2 });
  assert.equal(first.hasMore, true);
  const second = handleSessionExport(depsFor(store), { sessionId: "s1", limit: 2, afterId: first.nextAfterId });
  assert.equal(second.hasMore, false);
  assert.equal(second.nextAfterId, ids[3]);
  store.deleteHistory("session", "s1");
  assert.throws(() => handleSessionExport(depsFor(store), { sessionId: "s1", afterId: ids[1] }), /export_cursor_invalid/);
});

test("scope 隔离：session 不泄漏其他 session 或同 id room 条目", (t) => {
  const { store } = mk(t);
  const wanted = store.append("session", "s1", { at: 1, kind: "user", author: "我", text: "s1" });
  store.append("session", "s2", { at: 1, kind: "user", author: "我", text: "s2" });
  store.append("room", "s1", { at: 1, kind: "user", author: "我", text: "room-s1" });
  const rows = entryLines(handleSessionExport(depsFor(store), { sessionId: "s1" }).jsonl);
  assert.deepEqual(rows.map((r) => r.id), [wanted]);
  assert.equal(rows[0]?.text, "s1");
});

test("redact：sk/token/Bearer/key-value 明文脱敏，普通 token 单词不误伤", (t) => {
  const { store } = mk(t);
  const secret = "token=abc123456 sk-abcdefgh123456 Bearer bearer-token-123456 api_key: secretvalue999 普通 token 文本";
  store.append("session", "s1", { at: 1, kind: "user", author: "我", text: secret });
  const row = entryLines(handleSessionExport(depsFor(store), { sessionId: "s1", redact: true }).jsonl)[0]!;
  assert.equal(row.text, "token=[REDACTED] [REDACTED] Bearer [REDACTED] api_key: [REDACTED] 普通 token 文本");
  assert.ok(!String(row.text).includes("abc123456"));
  assert.ok(!String(row.text).includes("sk-abcdefgh"));
  assert.equal(redactExportText("{\"token\":\"abc123456\"}"), "{\"token\":\"[REDACTED]\"}");
});

test("5000 条历史分页导出完整", (t) => {
  const { store } = mk(t);
  const ids: number[] = [];
  for (let i = 0; i < 5000; i++) {
    ids.push(store.append("session", "s1", { at: 1000 + i, kind: "assistant", author: "a", text: `row-${i}` }));
  }
  const pages = exportAll(depsFor(store), { sessionId: "s1", limit: 500 });
  assert.equal(pages.length, 10);
  const got = pages.flatMap((p) => entryLines(p.jsonl).map((e) => e.id));
  assert.equal(got.length, 5000);
  assert.deepEqual(got, ids);
});

test("room manifest：members/mode 安全子集/IFC sensitivity/artifact metadata，排除 persona 与密钥", (t) => {
  const room = {
    roomId: "r1",
    name: "优化群",
    mode: "parallel" as const,
    members: [
      { sessionId: "s1", name: "devin" },
      { sessionId: "s2", name: "claude" },
    ],
    conductorId: "s1",
    parallelSummarizerId: "s2",
    pipelineOrder: ["s1", "s2"],
    debateSides: ["s1", "s2"] as [string, string],
    debateJudge: "s1",
    debateRounds: 2,
    maxRounds: 8,
    maxConcurrent: 2,
    maxAgentCalls: 20,
    maxFlowDurationMs: 60000,
    relevanceFilter: true,
    internal: false,
    aliases: { experts: ["s1", "s2"] },
    memberRoles: { s1: "persona 里有 token=should-not-export" },
    artifacts: [{ id: "ra1", author: "devin", at: 1, summary: "产物", path: "out.txt" }],
    events: [{ id: "re1", author: "devin", at: 2, action: "test" as const, summary: "测试", path: "out.txt" }],
  };
  const subject = buildRoomExportSubject({
    room,
    sensitivity: "private",
    members: room.members.map((m, i) => ({
      sessionId: m.sessionId,
      name: m.name,
      displayName: `${m.name}·local`,
      backend: i === 0 ? "devin" : "claude",
      connectionName: i === 0 ? "Local Devin" : "Claude Worker",
      model: { uid: i === 0 ? "swe-2-1-high" : "claude-sonnet", label: "model" },
      config: {},
    })),
    artifacts: room.artifacts,
    events: room.events,
  }) as Record<string, any>;

  assert.equal(subject.type, "room");
  assert.equal(subject.roomId, "r1");
  assert.equal(subject.mode, "parallel");
  assert.equal(subject.sensitivity, "private");
  assert.equal(subject.members.length, 2);
  assert.equal(subject.members[0].backend, "devin");
  assert.equal(subject.members[1].connectionName, "Claude Worker");
  assert.equal(subject.modeConfig.parallelSummarizerId, "s2");
  assert.equal(subject.modeConfig.maxConcurrent, 2);
  assert.deepEqual(subject.modeConfig.aliases, { experts: ["s1", "s2"] });
  assert.equal(subject.modeConfig.memberRoles, undefined);
  assert.equal(subject.artifacts[0].path, "out.txt");
  assert.ok(!JSON.stringify(subject).includes("should-not-export"));
});

test("private room 权限：未授权拒绝，ifcAuthorized 放行", (t) => {
  const { store } = mk(t);
  store.append("room", "r1", { at: 1, kind: "user", author: "我", text: "private" });
  const deps = depsFor(store, {
    checkRoomAccess: (roomId, params) => ifcCheckRoomRead({ sensitivity: "private", allow: [] }, roomId, params),
  });
  assert.throws(() => handleRoomExport(deps, { roomId: "r1" }), /ifc:authorization_required/);
  const page = handleRoomExport(deps, { roomId: "r1", ifcAuthorized: true });
  assert.equal(entryLines(page.jsonl).length, 1);
});

test("跨后端 session metadata 同形", () => {
  const shapes = ["devin", "claude", "fake"].map((backend) => {
    const subject = sessionSubject({ backend, agent: backend, connectionName: null }) as Record<string, any>;
    return {
      keys: Object.keys(subject).sort(),
      member: subject.backend,
      modelKeys: Object.keys(subject.model).sort(),
      connectionName: subject.connectionName,
    };
  });
  assert.deepEqual(shapes[0]?.keys, shapes[1]?.keys);
  assert.deepEqual(shapes[0]?.keys, shapes[2]?.keys);
  assert.deepEqual(shapes.map((s) => s.modelKeys), [shapes[0]?.modelKeys, shapes[0]?.modelKeys, shapes[0]?.modelKeys]);
  assert.deepEqual(shapes.map((s) => s.member), ["devin", "claude", "fake"]);
  assert.equal(shapes[0]?.connectionName, null);
});

test("导出参数校验：非法 afterId/limit/布尔开关报错", (t) => {
  const { store } = mk(t);
  const deps = depsFor(store);
  assert.throws(() => handleSessionExport(deps, { sessionId: "s1", afterId: -1 }), /invalid_afterId/);
  assert.throws(() => handleSessionExport(deps, { sessionId: "s1", limit: 0 }), /invalid_limit/);
  assert.throws(() => handleSessionExport(deps, { sessionId: "s1", includeTool: "no" }), /invalid_includeTool/);
});

test("index RPC 接线：session.export 与 room.export 走统一导出内核", () => {
  const src = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /case "session\.export"/);
  assert.match(src, /case "room\.export"/);
  assert.match(src, /handleSessionExport\(exportDeps/);
  assert.match(src, /handleRoomExport\(exportDeps/);
  assert.match(src, /ifcCheckRoomRead\(store\.ifcGet\(roomId\) as IfcRule, roomId, params\)/);
});
