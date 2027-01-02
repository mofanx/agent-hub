import assert from "node:assert/strict";
import test from "node:test";
import { createDraftStore, DRAFT_STORAGE_KEY, DRAFT_TEXT_LIMIT } from "../../desktop/src/hub/drafts.js";
import { HISTORY_RECALL_LIMIT, recallableTexts } from "../../desktop/src/hub/history-recall.js";
import type { ChatItem } from "../../desktop/src/hub/types.js";

const A = "session:same";
const B = "room:same";
const C = "session:other";

function mockLocalStorage(initial?: string) {
  const data = new Map(initial === undefined ? [] : [[DRAFT_STORAGE_KEY, initial]]);
  let writes = 0;
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; data.set(key, value); },
    writes: () => writes,
  };
}

const draft = (text: string, start = text.length, end = start) => ({
  text, start, end, attachments: [],
});

test("drafts isolate room/session scopes and restore text and caret after back, switch and restart", () => {
  const storage = mockLocalStorage();
  const a = draft("before after", 6, 7);
  const b = draft("room content", 4);
  const active = createDraftStore({ storage });
  active.write(A, a);
  active.flush();
  assert.equal(active.read(B), undefined);
  active.write(B, b);
  active.flush();
  assert.deepEqual(active.read(A), a);
  const restarted = createDraftStore({ storage });
  assert.deepEqual(restarted.read(B), b);
  assert.deepEqual(restarted.read(A), a);
});

test("empty drafts delete durably; rejected or throwing sends retain the draft", () => {
  const storage = mockLocalStorage();
  const active = createDraftStore({ storage });
  active.write(A, draft("send me"));
  active.write(B, draft("not this one"));
  active.flush();
  assert.equal(active.acceptSend(A, () => false), false);
  assert.throws(() => active.acceptSend(A, () => { throw new Error("not accepted"); }));
  assert.deepEqual(createDraftStore({ storage }).read(A), draft("send me"));
  assert.equal(active.acceptSend(A, () => true), true);
  const reopened = createDraftStore({ storage });
  assert.equal(reopened.read(A), undefined);
  assert.deepEqual(reopened.read(B), draft("not this one"));
  reopened.write(B, draft(""));
  reopened.flush();
  assert.equal(createDraftStore({ storage }).read(B), undefined);
});

test("draft storage errors and malformed data leave a usable in-memory store", () => {
  const broken = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("quota"); },
  };
  for (const storage of [broken, mockLocalStorage("{broken"), mockLocalStorage('["bad shape"]')]) {
    const active = createDraftStore({ storage });
    assert.equal(active.read(A), undefined);
    active.write(A, draft("keep typing"));
    assert.doesNotThrow(() => active.flush());
    assert.deepEqual(active.read(A), draft("keep typing"));
    assert.equal(active.acceptSend(A, () => true), true);
    assert.equal(active.read(A), undefined);
  }
});

test("writes debounce, but a scope switch, page close or window blur flush immediately", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = mockLocalStorage();
  const lifecycle = new EventTarget();
  const active = createDraftStore({ storage, lifecycle });
  active.write(A, draft("a"));
  t.mock.timers.tick(200);
  active.write(A, draft("ab", 1));
  t.mock.timers.tick(299);
  assert.equal(storage.writes(), 0);
  t.mock.timers.tick(1);
  assert.equal(storage.writes(), 1);
  assert.deepEqual(createDraftStore({ storage }).read(A), draft("ab", 1));
  active.write(A, draft("abc"));
  active.flush();
  assert.deepEqual(createDraftStore({ storage }).read(A), draft("abc"));
  active.write(B, draft("room"));
  lifecycle.dispatchEvent(new Event("beforeunload"));
  assert.deepEqual(createDraftStore({ storage }).read(B), draft("room"));
  active.write(B, draft("room again"));
  lifecycle.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(createDraftStore({ storage }).read(B), draft("room again"));
  active.write(B, draft("blurred"));
  lifecycle.dispatchEvent(new Event("blur"));
  assert.deepEqual(createDraftStore({ storage }).read(B), draft("blurred"));
  t.mock.timers.tick(300);
  assert.equal(storage.writes(), 5);
});

test("drafts evict least recently used scopes by count and serialized size", () => {
  const storage = mockLocalStorage();
  const capped = createDraftStore({ storage, maxEntries: 2 });
  capped.write(A, draft("A"));
  capped.write(B, draft("B"));
  capped.touch(A);
  capped.write(C, draft("C"));
  capped.flush();
  assert.equal(capped.read(B), undefined);
  assert.deepEqual(createDraftStore({ storage }).read(A), draft("A"));
  assert.deepEqual(createDraftStore({ storage }).read(C), draft("C"));

  const maxChars = 220;
  const bySize = createDraftStore({ storage, maxChars });
  bySize.touch(A);
  bySize.write(B, draft("\n".repeat(52)));
  bySize.flush();
  assert.ok(storage.getItem(DRAFT_STORAGE_KEY)!.length <= maxChars);
  assert.equal(bySize.read(C), undefined);
  assert.equal(bySize.read(A), undefined);
  assert.deepEqual(bySize.read(B), draft("\n".repeat(52)));
});

test("persistable attachments survive reopen and oversized payloads do not evict draft text", () => {
  const storage = mockLocalStorage();
  const active = createDraftStore({ storage });
  const small = { name: "note.txt", mimeType: "text/plain", base64: "aGVsbG8=" };
  const large = { ...small, name: "large.txt", base64: "YQ==".repeat(100_000) };
  active.write(A, { ...draft("caption"), attachments: [large, small] });
  active.write(B, { ...draft(""), attachments: [small] });
  active.flush();
  const restarted = createDraftStore({ storage });
  assert.deepEqual(restarted.read(A), { ...draft("caption"), attachments: [small] });
  assert.deepEqual(restarted.read(B), { ...draft(""), attachments: [small] });
});

test("adversarial: rapid alternating writes to same-id room/session scopes never cross-contaminate", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = mockLocalStorage();
  const lifecycle = new EventTarget();
  const active = createDraftStore({ storage, lifecycle });
  for (let i = 0; i < 80; i++) {
    active.write(A, draft(`session-${i}`, 0, Math.min(3, `session-${i}`.length)));
    active.write(B, draft(`room-${i}`, 1, Math.min(4, `room-${i}`.length)));
    active.write(C, draft(`other-${i}`));
  }
  t.mock.timers.tick(299);
  assert.equal(storage.writes(), 0, "快速切换期间仍只走防抖，不写半成品");
  lifecycle.dispatchEvent(new Event("beforeunload"));
  const restarted = createDraftStore({ storage });
  assert.deepEqual(restarted.read(A), draft("session-79", 0, 3));
  assert.deepEqual(restarted.read(B), draft("room-79", 1, 4));
  assert.deepEqual(restarted.read(C), draft("other-79"));
  const persisted = JSON.parse(storage.getItem(DRAFT_STORAGE_KEY)!) as unknown[];
  assert.equal(new Set(persisted.map((row) => (row as unknown[])[0])).size, 3);
});

test("adversarial: oversized draft is capped with caret clamped and survives reopen", () => {
  const storage = mockLocalStorage();
  const active = createDraftStore({ storage });
  const oversized = "x".repeat(DRAFT_TEXT_LIMIT + 257);
  active.write(B, draft("small companion", 5));
  active.write(A, { text: oversized, start: oversized.length + 20, end: oversized.length + 30, attachments: [] });
  active.flush();
  const expected = draft("x".repeat(DRAFT_TEXT_LIMIT), DRAFT_TEXT_LIMIT);
  assert.deepEqual(active.read(A), expected);
  const restarted = createDraftStore({ storage });
  assert.deepEqual(restarted.read(A), expected);
  assert.deepEqual(restarted.read(B), draft("small companion", 5));
  assert.ok((storage.getItem(DRAFT_STORAGE_KEY) ?? "").length < DRAFT_TEXT_LIMIT + 4096);
});

test("quota failure leaves the last durable snapshot and rolls back staged LRU eviction", () => {
  const disk = mockLocalStorage();
  let blocked = false;
  const storage = {
    getItem: disk.getItem,
    setItem(key: string, value: string) {
      if (blocked) throw new Error("QuotaExceededError");
      disk.setItem(key, value);
    },
  };
  const active = createDraftStore({ storage, maxEntries: 2 });
  const failures: boolean[] = [];
  const unsubscribe = active.subscribeStorage(() => failures.push(active.storageFailed()));
  active.write(A, draft("previous"));
  active.write(B, draft("room"));
  active.flush();
  blocked = true;
  active.write(C, draft("new draft", 2));
  active.flush();
  assert.deepEqual(failures, [true]);
  assert.deepEqual(active.read(A), draft("previous"));
  assert.deepEqual(active.read(C), draft("new draft", 2));
  assert.equal(createDraftStore({ storage }).read(C), undefined);
  assert.deepEqual(createDraftStore({ storage }).read(A), draft("previous"));

  blocked = false;
  active.flush();
  assert.deepEqual(failures, [true, false]);
  assert.equal(active.read(A), undefined);
  assert.deepEqual(createDraftStore({ storage }).read(C), draft("new draft", 2));
  unsubscribe();
});

const userItem = (text: string, extra: Partial<Extract<ChatItem, { kind: "user" }>> = {}): ChatItem => ({
  kind: "user", at: 1, text, author: "我", ...extra,
});

test("方向键历史回溯候选：只取用户亲手发送且已送达的文本，剥离引用前缀、排除斜杠并去重", () => {
  const items: ChatItem[] = [
    userItem("第一条"),
    userItem("第二条", { sendStatus: "sent" }),
    userItem("/mode conductor"),
    userItem("（引用 小王: 原话）修正后的请求"),
    userItem("工单自动派发文本", { missionId: "m1" }),
    userItem("失败的消息", { sendStatus: "failed" }),
    userItem("排队中的消息", { sendStatus: "pending" }),
    { kind: "user", at: 2, text: "定时任务内容", author: "定时任务" },
    { kind: "assistant", at: 3, text: "助手回复", author: "a", id: 1 },
    userItem("   "),
    userItem("第一条"),
    userItem("第三条"),
  ];
  assert.deepEqual(recallableTexts(items), ["第二条", "修正后的请求", "第一条", "第三条"]);
  assert.deepEqual(recallableTexts([]), []);
  assert.deepEqual(recallableTexts([userItem("只有失败", { sendStatus: "failed" })]), []);
});

test("方向键历史回溯候选：按最近发送截断上限，返回时间升序便于方向上键逐条回翻", () => {
  const items = Array.from({ length: HISTORY_RECALL_LIMIT + 10 }, (_, i) => userItem(`消息 ${i + 1}`));
  const list = recallableTexts(items);
  assert.equal(list.length, HISTORY_RECALL_LIMIT);
  assert.equal(list[0], "消息 11");
  assert.equal(list.at(-1), `消息 ${HISTORY_RECALL_LIMIT + 10}`);
  assert.deepEqual(recallableTexts(items, 3), ["消息 58", "消息 59", "消息 60"]);
});
