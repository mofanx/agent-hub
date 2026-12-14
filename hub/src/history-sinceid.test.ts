import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "./store.js";

function withStore(fn: (store: Store) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-sinceid-"));
  const store = new Store(dir);
  try {
    fn(store);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const entry = (text: string, at: number, kind: "user" | "assistant" = "assistant") =>
  ({ at, kind, author: "a", text });

test("sinceId 增量：只回水位之后的行，按 id 升序", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    store.append("room", "r", entry("m2", 2000));
    store.append("room", "r", entry("m3", 3000));
    const r = store.readSinceId("room", "r", 1, 2000);
    assert.equal(r.truncated, false);
    assert.deepEqual(r.entries.map((e) => e.text), ["m2", "m3"]);
  });
});

test("水位在顶：空增量且不 truncated", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    const last = store.append("room", "r", entry("m2", 2000));
    const r = store.readSinceId("room", "r", last, 2000);
    assert.equal(r.truncated, false);
    assert.equal(r.entries.length, 0);
  });
});

test("水位行不存在（清理/重置）：truncated=true 且空——调用方回退全量", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    const r = store.readSinceId("room", "r", 999, 1000);
    assert.equal(r.truncated, true);
    assert.equal(r.entries.length, 0);
  });
});

test("sinceId=0 从零起步：不 truncated，返回全部", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    store.append("room", "r", entry("m2", 2000));
    const r = store.readSinceId("room", "r", 0, 0);
    assert.equal(r.truncated, false);
    assert.deepEqual(r.entries.map((e) => e.text), ["m1", "m2"]);
  });
});

test("draft 定稿 at-bump 捕获：水位线以下的行定稿后内容入增量（双键水位核心语义）", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    const draftId = store.beginReplyDraft("room", "r", entry("partial", 2000));
    const anchor = store.append("room", "r", entry("m3", 3000));
    // 客户端水位：见过到 anchor(id=3)，sinceAt=3000——draft(id=2) 当时还是 partial
    const before = Date.now();
    store.updateReplyDraft(draftId, "partial grown");
    store.completeReplyDraft(draftId, "final content");
    const r = store.readSinceId("room", "r", anchor, 3000);
    assert.equal(r.truncated, false);
    const fin = r.entries.find((e) => e.id === draftId);
    assert.ok(fin, "定稿行必须出现在增量里（at 已 bump 超过水位）");
    assert.equal(fin!.text, "final content");
    assert.equal(fin!.draft ?? 0, 0);
    assert.ok(fin!.at >= before, "定稿 at 应 bump 到定稿时刻");
  });
});

test("未 bump 的进行中 draft 老行不进增量；新建 draft 行（id>水位）进增量", () => {
  withStore((store) => {
    const oldDraft = store.beginReplyDraft("room", "r", entry("old partial", 1000));
    const anchor = store.append("room", "r", entry("m2", 2000));
    store.updateReplyDraft(oldDraft, "old partial grown"); // 不 bump at
    const r1 = store.readSinceId("room", "r", anchor, 2000);
    assert.equal(r1.entries.some((e) => e.id === oldDraft), false,
      "原位更新的进行中 draft 不进增量——流式内容靠 live 事件，定稿时刻必入");
    // 水位之后新开的 draft 行：客户端补漏时应看到进行中内容
    store.beginReplyDraft("room", "r", entry("new partial", 3000));
    const r2 = store.readSinceId("room", "r", anchor, 2000);
    assert.equal(r2.entries.some((e) => e.text === "new partial"), true);
  });
});

test("sinceAt 省略：纯 id 语义——定稿行不进增量（弱语义，契约明示）", () => {
  withStore((store) => {
    const draftId = store.beginReplyDraft("room", "r", entry("partial", 1000));
    const anchor = store.append("room", "r", entry("m2", 2000));
    store.completeReplyDraft(draftId, "final content");
    const r = store.readSinceId("room", "r", anchor);
    assert.equal(r.entries.some((e) => e.id === draftId), false);
  });
});

test("一致水位（sinceAt=水位行的 at）：水位行自身不重发，只回真增量", () => {
  withStore((store) => {
    store.append("room", "r", entry("m1", 1000));
    const anchor = store.append("room", "r", entry("m2", 2000));
    store.append("room", "r", entry("m3", 3000));
    const r = store.readSinceId("room", "r", anchor, 2000);
    assert.deepEqual(r.entries.map((e) => e.text), ["m3"]);
  });
});

test("水位行自身是 draft 后续定稿：必须重发（客户端持的是半成品）", () => {
  withStore((store) => {
    const draftId = store.beginReplyDraft("room", "r", entry("partial", 1000));
    // 客户端水位就停在这条 draft 行上，看到的 at=1000 内容是 partial
    store.completeReplyDraft(draftId, "final content");
    const r = store.readSinceId("room", "r", draftId, 1000);
    assert.equal(r.truncated, false);
    assert.deepEqual(r.entries.map((e) => e.id), [draftId]);
    assert.equal(r.entries[0]!.text, "final content");
  });
});

test("limit 截断：entries 不超 limit，调用方据 length===limit 判 hasMore", () => {
  withStore((store) => {
    for (let i = 1; i <= 5; i++) store.append("room", "r", entry(`m${i}`, i * 1000));
    const r = store.readSinceId("room", "r", 1, 1000, 2);
    assert.equal(r.entries.length, 2);
    assert.deepEqual(r.entries.map((e) => e.text), ["m2", "m3"]);
  });
});

test("at 并集不跨 scope 串台", () => {
  withStore((store) => {
    const d1 = store.beginReplyDraft("room", "r1", entry("r1 partial", 1000));
    store.append("room", "r1", entry("r1 m2", 2000));
    store.beginReplyDraft("room", "r2", entry("r2 partial", 1500));
    store.append("room", "r2", entry("r2 m2", 2500));
    store.completeReplyDraft(d1, "r1 final");
    const r = store.readSinceId("room", "r1", 2, 2000);
    assert.ok(r.entries.every((e) => !e.text.startsWith("r2")), "r2 的行绝不混入 r1 增量");
  });
});
