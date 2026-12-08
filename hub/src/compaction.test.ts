import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import { Store } from "./store.js";
import {
  CompactionTracker,
  classifyUsageDrop,
  normalizeCompactionUpdate,
  normalizeVendorCompactionParams,
  writeCompactionBoundary,
} from "./compaction.js";
import { AcpAgent, setTurnDeadGraceMs, type HubEvent } from "./agent.js";

// ---------- 纯归一化：标准 compaction_update/summary_chunk ----------

describe("normalizeCompactionUpdate: standard", () => {
  it("compaction_update in_progress → transition", () => {
    const r = normalizeCompactionUpdate({ sessionUpdate: "compaction_update", compactionId: "cmp_001", status: "in_progress" });
    assert.equal(r?.kind, "transition");
    if (r?.kind !== "transition") return;
    assert.equal(r.compactionId, "cmp_001");
    assert.equal(r.status, "in_progress");
    assert.equal(r.source, "standard");
  });

  it("compaction_update completed 提取 summary 文本块", () => {
    const r = normalizeCompactionUpdate({
      sessionUpdate: "compaction_update",
      compactionId: "cmp_001",
      status: "completed",
      summary: [{ type: "text", text: " retained summary " }],
    });
    if (r?.kind !== "transition") assert.fail("expect transition");
    assert.equal(r.status, "completed");
    assert.equal(r.summary, "retained summary");
  });

  it("failed 携带 error；cancelled 无 summary", () => {
    const f = normalizeCompactionUpdate({ sessionUpdate: "compaction_update", compactionId: "c1", status: "failed", error: "summarizer failed" });
    if (f?.kind !== "transition") assert.fail("expect transition");
    assert.equal(f.status, "failed");
    assert.equal(f.error, "summarizer failed");
    const c = normalizeCompactionUpdate({ sessionUpdate: "compaction_update", compactionId: "c2", status: "cancelled" });
    if (c?.kind !== "transition") assert.fail("expect transition");
    assert.equal(c.status, "cancelled");
  });

  it("compaction_summary_chunk → chunk 携带文本", () => {
    const r = normalizeCompactionUpdate({
      sessionUpdate: "compaction_summary_chunk",
      compactionId: "cmp_001",
      content: { type: "text", text: "## Retained context\n\n" },
    });
    assert.equal(r?.kind, "chunk");
    if (r?.kind !== "chunk") return;
    assert.equal(r.compactionId, "cmp_001");
    assert.equal(r.text, "## Retained context\n\n");
  });
});

// ---------- opencode _meta 鸭子类型 ----------

describe("normalizeCompactionUpdate: opencode _meta", () => {
  it("session_info_update 携带 opencode/compaction started → in_progress", () => {
    const r = normalizeCompactionUpdate({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/compaction": { status: "started", messageId: "msg_123", reason: "manual" } },
    });
    if (r?.kind !== "transition") assert.fail("expect transition");
    assert.equal(r.source, "opencode");
    assert.equal(r.status, "in_progress");
    assert.equal(r.compactionId, "msg_123");
  });

  it("opencode completed/failed 映射，failed 提取 error message", () => {
    const done = normalizeCompactionUpdate({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/compaction": { status: "completed", messageId: "msg_123" } },
    });
    if (done?.kind !== "transition") assert.fail("expect transition");
    assert.equal(done.status, "completed");
    const fail = normalizeCompactionUpdate({
      sessionUpdate: "session_info_update",
      _meta: { "opencode/compaction": { status: "failed", messageId: "msg_123", error: { type: "provider.rate-limit", message: "Rate limit exceeded" } } },
    });
    if (fail?.kind !== "transition") assert.fail("expect transition");
    assert.equal(fail.status, "failed");
    assert.equal(fail.error, "Rate limit exceeded");
  });

  it("无 opencode marker 的 session_info_update → null", () => {
    assert.equal(normalizeCompactionUpdate({ sessionUpdate: "session_info_update", title: "x" }), null);
    assert.equal(normalizeCompactionUpdate({ sessionUpdate: "session_info_update", _meta: { other: 1 } }), null);
  });
});

// ---------- claude legacy 合成 tool_call 降级路径 ----------

describe("normalizeCompactionUpdate: claude legacy tool_call", () => {
  it("tool_call 带 claudeCode compact meta → in_progress", () => {
    const r = normalizeCompactionUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "compact_001",
      title: "Compact conversation",
      kind: "think",
      status: "in_progress",
      _meta: { claudeCode: { toolName: "compact" } },
    });
    if (r?.kind !== "transition") assert.fail("expect transition");
    assert.equal(r.source, "claude-legacy");
    assert.equal(r.status, "in_progress");
    assert.equal(r.compactionId, "compact_001");
  });

  it("tool_call_update completed 提取 rawOutput facts", () => {
    const r = normalizeCompactionUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "compact_001",
      status: "completed",
      rawOutput: { trigger: "manual", pre_tokens: 12000, post_tokens: 4300, duration_ms: 3200 },
      _meta: { claudeCode: { toolName: "compact" } },
    });
    if (r?.kind !== "transition") assert.fail("expect transition");
    assert.equal(r.status, "completed");
    assert.equal((r.facts as Record<string, unknown> | undefined)?.pre_tokens, 12000);
  });

  it("普通 tool_call 不误判", () => {
    assert.equal(normalizeCompactionUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Edit file",
      kind: "edit",
      status: "in_progress",
    }), null);
  });
});

// ---------- 非压缩类型免疫 ----------

describe("normalizeCompactionUpdate: 非压缩类型", () => {
  it("agent_message_chunk/usage_update/plan 等返回 null", () => {
    assert.equal(normalizeCompactionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "compaction" } }), null);
    assert.equal(normalizeCompactionUpdate({ sessionUpdate: "usage_update", used: 1, size: 2 }), null);
    assert.equal(normalizeCompactionUpdate({ sessionUpdate: "plan", entries: [] }), null);
    assert.equal(normalizeCompactionUpdate(null), null);
    assert.equal(normalizeCompactionUpdate("x"), null);
  });
});

// ---------- devin vendor 扩展通知 ----------

describe("normalizeVendorCompactionParams", () => {
  it("started → in_progress", () => {
    const r = normalizeVendorCompactionParams({ status: "started", sessionId: "s1" });
    assert.equal(r?.status, "in_progress");
  });

  it("completed 携带 summary 字符串", () => {
    const r = normalizeVendorCompactionParams({ status: "completed", sessionId: "s1", summary: "Full history…" });
    assert.equal(r?.status, "completed");
    assert.equal(r?.summary, "Full history…");
  });

  it("failed/cancelled 映射；未知 status → null", () => {
    assert.equal(normalizeVendorCompactionParams({ status: "failed", sessionId: "s1" })?.status, "failed");
    assert.equal(normalizeVendorCompactionParams({ status: "cancelled", sessionId: "s1" })?.status, "cancelled");
    assert.equal(normalizeVendorCompactionParams({ status: "weird", sessionId: "s1" }), null);
    assert.equal(normalizeVendorCompactionParams(null), null);
    assert.equal(normalizeVendorCompactionParams({}), null);
  });
});

// ---------- usage 骤降启发式 ----------

describe("classifyUsageDrop", () => {
  it("骤降超 30% 且达水位 → compaction-like（fixture 17819→5300）", () => {
    assert.equal(classifyUsageDrop(17819, 5300), "compaction-like");
  });

  it("降到 0 → reset（adapter 重置假阳性容忍）", () => {
    assert.equal(classifyUsageDrop(18176, 0), "reset");
  });

  it("首轮无基线 → null", () => {
    assert.equal(classifyUsageDrop(undefined, 900), null);
  });

  it("上升/持平 → null", () => {
    assert.equal(classifyUsageDrop(5000, 5100), null);
    assert.equal(classifyUsageDrop(5000, 5000), null);
  });

  it("降幅不足 30% → null", () => {
    assert.equal(classifyUsageDrop(10000, 8000), null);
  });

  it("低水位小会话不降判（绝对噪音容忍）", () => {
    assert.equal(classifyUsageDrop(1500, 500), null);
  });

  it("降到接近 0 的非零残值同样视为 reset", () => {
    assert.equal(classifyUsageDrop(18000, 200), "reset");
  });
});

// ---------- CompactionTracker 状态机 ----------

describe("CompactionTracker", () => {
  it("in_progress 产生事件但非 terminal；terminal 才标 terminal", () => {
    const t = new CompactionTracker();
    const e1 = t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" });
    assert.equal(e1.length, 1);
    assert.equal(e1[0]!.terminal, false);
    const e2 = t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed", summary: [{ type: "text", text: "sum" }] });
    assert.equal(e2.length, 1);
    assert.equal(e2[0]!.terminal, true);
    assert.equal(e2[0]!.summary, "sum");
  });

  it("同 compactionId+status 幂等：重复 terminal 不再出事件", () => {
    const t = new CompactionTracker();
    const u = { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed", summary: [{ type: "text", text: "s" }] };
    assert.equal(t.ingestUpdate("s1", u).length, 1);
    assert.equal(t.ingestUpdate("s1", u).length, 0);
    assert.equal(t.ingestUpdate("s1", u).length, 0);
  });

  it("summary chunk 累积：terminal 无 summary 时用 chunk 拼接", () => {
    const t = new CompactionTracker();
    t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" });
    t.ingestUpdate("s1", { sessionUpdate: "compaction_summary_chunk", compactionId: "c1", content: { type: "text", text: "A" } });
    t.ingestUpdate("s1", { sessionUpdate: "compaction_summary_chunk", compactionId: "c1", content: { type: "text", text: "B" } });
    const done = t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" });
    assert.equal(done[0]!.summary, "AB");
  });

  it("vendor 无 compactionId：started 合成 id，terminal 跟随同一 id", () => {
    const t = new CompactionTracker();
    const s = t.ingestVendor("s1", { status: "started", sessionId: "s1" });
    assert.equal(s.length, 1);
    const id = s[0]!.compactionId;
    assert.ok(id);
    const c = t.ingestVendor("s1", { status: "completed", sessionId: "s1", summary: "x" });
    assert.equal(c[0]!.compactionId, id);
    assert.equal(c[0]!.terminal, true);
  });

  it("vendor 无活跃压缩时孤立 terminal 仍出事件（重启后错过 started）", () => {
    const t = new CompactionTracker();
    const c = t.ingestVendor("s1", { status: "completed", sessionId: "s1", summary: "x" });
    assert.equal(c.length, 1);
    assert.equal(c[0]!.terminal, true);
  });

  it("usage 骤降推断：出 inferred 事件且非 terminal、不落卡", () => {
    const t = new CompactionTracker();
    assert.deepEqual(t.ingestUsage("s1", 17819), []);
    const ev = t.ingestUsage("s1", 5300);
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.inferred, true);
    assert.equal(ev[0]!.terminal, false);
    assert.equal(ev[0]!.source, "usage-inference");
  });

  it("权威信号近期已见证时 usage 骤降不重复推断", () => {
    const t = new CompactionTracker();
    t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" });
    t.ingestUsage("s1", 17819);
    assert.deepEqual(t.ingestUsage("s1", 5300), []);
  });

  it("reset 后首轮不判；resetUsageBaseline 清除基线", () => {
    const t = new CompactionTracker();
    t.ingestUsage("s1", 18176);
    assert.deepEqual(t.ingestUsage("s1", 0), []); // reset：不判
    assert.deepEqual(t.ingestUsage("s1", 900), []); // reset 后首轮只记录
    t.ingestUsage("s1", 17819);
    t.resetUsageBaseline("s1");
    assert.deepEqual(t.ingestUsage("s1", 5000), []); // 基线已重置，首轮不判
  });

  it("isCompactionActive：in_progress 期间 true，terminal 后 false", () => {
    const t = new CompactionTracker();
    assert.equal(t.isCompactionActive("s1"), false);
    t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" });
    assert.equal(t.isCompactionActive("s1"), true);
    t.ingestUpdate("s1", { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" });
    assert.equal(t.isCompactionActive("s1"), false);
  });

  it("isCompactionActive：vendor started→failed 同样收敛", () => {
    const t = new CompactionTracker();
    t.ingestVendor("s1", { status: "started", sessionId: "s1" });
    assert.equal(t.isCompactionActive("s1"), true);
    t.ingestVendor("s1", { status: "failed", sessionId: "s1" });
    assert.equal(t.isCompactionActive("s1"), false);
  });

  it("usage 骤降推断不重复（同一低压平台期只报一次）", () => {
    const t = new CompactionTracker();
    t.ingestUsage("s1", 17819);
    assert.equal(t.ingestUsage("s1", 5300).length, 1);
    t.ingestUsage("s1", 5300);
    t.ingestUsage("s1", 5400);
    // 轻微回升后再降不应对同一平台重复推断
    assert.deepEqual(t.ingestUsage("s1", 5350), []);
  });
});

// ---------- canonical 边界卡写入 ----------

describe("writeCompactionBoundary", () => {
  function mk(t: { after: (fn: () => void) => void }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-compaction-"));
    const store = new Store(dir);
    t.after(() => store.close());
    return store;
  }

  it("terminal 落一张 process 卡：type=compaction、含 compactionId/source/status、不含 summary", (t) => {
    const store = mk(t);
    const r = writeCompactionBoundary(store, {
      sessionId: "s1",
      compactionId: "c1",
      status: "completed",
      source: "standard",
      summary: "机密摘要不得入库",
      at: 1000,
    });
    assert.equal(r.written, true);
    const rows = store.read("session", "s1", 10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.kind, "process");
    const card = JSON.parse(rows[0]!.text) as Record<string, unknown>;
    assert.equal(card.type, "compaction");
    assert.equal(card.compactionId, "c1");
    assert.equal(card.source, "standard");
    assert.equal(card.status, "done");
    assert.equal(JSON.stringify(card).includes("机密摘要"), false);
  });

  it("幂等：同 compactionId 重复写只有第一张", (t) => {
    const store = mk(t);
    const input = { sessionId: "s1", compactionId: "c1", status: "completed" as const, source: "standard" as const };
    assert.equal(writeCompactionBoundary(store, input).written, true);
    assert.equal(writeCompactionBoundary(store, input).written, false);
    assert.equal(store.read("session", "s1", 10).length, 1);
  });

  it("幂等跨 store 重开（meta 持久化，模拟 hub 重启 replay）", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-compaction-"));
    const s1 = new Store(dir);
    const input = { sessionId: "s1", compactionId: "c1", status: "completed" as const, source: "devin-vendor" as const };
    assert.equal(writeCompactionBoundary(s1, input).written, true);
    s1.close();
    const s2 = new Store(dir);
    t.after(() => s2.close());
    assert.equal(writeCompactionBoundary(s2, input).written, false);
    assert.equal(s2.read("session", "s1", 10).length, 1);
  });

  it("failed/cancelled 映射 status 且带 error；不同 compactionId 各自落卡", (t) => {
    const store = mk(t);
    writeCompactionBoundary(store, { sessionId: "s1", compactionId: "c1", status: "failed", source: "opencode", error: "rate limit" });
    writeCompactionBoundary(store, { sessionId: "s1", compactionId: "c2", status: "cancelled", source: "standard" });
    const rows = store.read("session", "s1", 10);
    assert.equal(rows.length, 2);
    const c1 = JSON.parse(rows[0]!.text) as Record<string, unknown>;
    assert.equal(c1.status, "failed");
    assert.equal(c1.error, "rate limit");
    const c2 = JSON.parse(rows[1]!.text) as Record<string, unknown>;
    assert.equal(c2.status, "interrupted");
  });

  it("in_progress 不落卡", (t) => {
    const store = mk(t);
    const r = writeCompactionBoundary(store, { sessionId: "s1", compactionId: "c1", status: "in_progress", source: "standard" });
    assert.equal(r.written, false);
    assert.equal(store.read("session", "s1", 10).length, 0);
  });
});

// ---------- 集成：in-memory wire ----------

function memPipe() {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      ctrl = c;
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      try {
        ctrl.enqueue(chunk);
      } catch {}
    },
    close() {
      try {
        ctrl.close();
      } catch {}
    },
  });
  return { readable, writable };
}

async function waitFor<T>(fn: () => T | undefined, ms = 2000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("waitFor timeout");
}

describe("compaction integration (in-memory stream)", () => {
  function setup(options?: { onLoad?: (notify: (update: unknown) => void) => void }) {
    const c2a = memPipe();
    const a2c = memPipe();
    const clientStream = acp.ndJsonStream(c2a.writable, a2c.readable);
    const agentStream = acp.ndJsonStream(a2c.writable, c2a.readable);
    const events: HubEvent[] = [];
    const seenClientCapabilities: (acp.ClientCapabilities | null | undefined)[] = [];
    const agentConn = acp
      .agent()
      .onRequest(acp.methods.agent.initialize, ({ params }) => {
        seenClientCapabilities.push(params.clientCapabilities);
        return { protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} };
      })
      .onRequest(acp.methods.agent.session.new, async () => ({ sessionId: "s1" }))
      .onRequest(acp.methods.agent.session.prompt, () => new Promise<acp.PromptResponse>(() => {}))
      .onRequest(acp.methods.agent.session.setConfigOption, async () => ({ configOptions: [] }))
      .onRequest(acp.methods.agent.session.load, async ({ params }) => {
        options?.onLoad?.(() => undefined);
        // 同步 replay 在响应前发不完（wire 有序即可），改为微任务内逐个发
        if (options?.onLoad) {
          const send = (update: unknown) =>
            void agentConn.client.notify("session/update", { sessionId: params.sessionId, update });
          queueMicrotask(() => options.onLoad!(send));
        }
        return {};
      })
      .connect(agentStream);
    const hub = new AcpAgent("test", clientStream, (e) => events.push(e));
    return { hub, agentConn, events, seenClientCapabilities };
  }

  it("initialize 声明 session.compaction 能力", async () => {
    const { hub, seenClientCapabilities } = setup();
    await hub.createSession("/tmp", "s");
    const caps = seenClientCapabilities[0] as Record<string, unknown> | undefined;
    const session = caps?.session as Record<string, unknown> | undefined;
    assert.ok(session?.compaction !== undefined, `session.compaction missing: ${JSON.stringify(caps)}`);
  });

  it("标准 compaction_update 序列 → session.compaction 事件，terminal 含 summary", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed", summary: [{ type: "text", text: "retained" }] },
    });
    const evs = await waitFor(() => {
      const list = events.filter((e) => e.method === "session.compaction");
      return list.length >= 2 ? list : undefined;
    });
    assert.equal((evs[0]!.params as Record<string, unknown>).status, "in_progress");
    assert.equal((evs[1]!.params as Record<string, unknown>).status, "completed");
    assert.equal((evs[1]!.params as Record<string, unknown>).summary, "retained");
    assert.equal((evs[1]!.params as Record<string, unknown>).compactionId, "c1");
    assert.equal((evs[1]!.params as Record<string, unknown>).source, "standard");
  });

  it("opencode _meta marker 归一产出 session.compaction", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "session_info_update", _meta: { "opencode/compaction": { status: "completed", messageId: "m9" } } },
    });
    const ev = await waitFor(() => events.find((e) => e.method === "session.compaction"));
    assert.equal((ev.params as Record<string, unknown>).source, "opencode");
    assert.equal((ev.params as Record<string, unknown>).compactionId, "m9");
  });

  it("devin vendor _cognition.ai/compaction 扩展通知归一产出 session.compaction", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("_cognition.ai/compaction", { status: "started", sessionId: "s1" });
    await agentConn.client.notify("_cognition.ai/compaction", { status: "completed", sessionId: "s1", summary: "sum" });
    const evs = await waitFor(() => {
      const list = events.filter((e) => e.method === "session.compaction");
      return list.length >= 2 ? list : undefined;
    });
    assert.equal((evs[0]!.params as Record<string, unknown>).source, "devin-vendor");
    assert.equal((evs[1]!.params as Record<string, unknown>).status, "completed");
    assert.equal((evs[0]!.params as Record<string, unknown>).compactionId, (evs[1]!.params as Record<string, unknown>).compactionId);
  });

  it("非 busy 时 compaction_update 不误丢（session.update 透传仍在）", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" },
    });
    const passthrough = await waitFor(() =>
      events.find((e) => {
        if (e.method !== "session.update") return false;
        const u = (e.params as Record<string, unknown>).update as Record<string, unknown>;
        return u?.sessionUpdate === "compaction_update";
      }),
    );
    assert.ok(passthrough);
  });

  it("busy 回合中 compaction 事件刷新活跃：stall 看门狗不误杀", async () => {
    setTurnDeadGraceMs(100);
    try {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    const done = hub.prompt("s1", "work", { ackTimeoutMs: 80, stallMs: 150 });
    // 首输出后只发压缩事件：turnGotUpdate 已由内容确立，压缩事件续命 activity
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "partial" } },
    });
    const heartbeat = setInterval(() => {
      void agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" },
      });
    }, 30);
    await new Promise((r) => setTimeout(r, 350));
    clearInterval(heartbeat);
    const stalled = events.find((e) => e.method === "prompt.error");
    assert.equal(stalled, undefined, "compaction activity should prevent stall kill");
    // 收尾：停心跳后 stall 应判死，证明测试心跳确实在续命
    const err = await waitFor(() => events.find((e) => e.method === "prompt.error"), 1500);
    assert.ok(err);
    void done.catch(() => {});
    } finally {
      setTurnDeadGraceMs(Number(process.env.HUB_TURN_DEAD_GRACE_MS ?? 300_000));
    }
  });

  it("usage 骤降推断：session.compaction inferred 事件，非 terminal", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "usage_update", used: 17819, size: 262144 } });
    await agentConn.client.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "usage_update", used: 5300, size: 262144 } });
    const ev = await waitFor(() => events.find((e) => e.method === "session.compaction"));
    const p = ev.params as Record<string, unknown>;
    assert.equal(p.inferred, true);
    assert.equal(p.source, "usage-inference");
    assert.equal(p.terminal ?? false, false);
  });

  it("setConfigOption 后 usage 基线重置：骤降不再推断", async () => {
    const { hub, agentConn, events } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "usage_update", used: 17819, size: 262144 } });
    // hub 主动改配置（模型/思考强度切换通道）
    await hub.setConfigOption("s1", "model", "x").catch(() => {});
    await agentConn.client.notify("session/update", { sessionId: "s1", update: { sessionUpdate: "usage_update", used: 5300, size: 262144 } });
    await new Promise((r) => setTimeout(r, 120));
    const ev = events.find((e) => e.method === "session.compaction");
    assert.equal(ev, undefined, "baseline reset must suppress inference");
  });

  it("loading replay：usage 末值记录但不推断骤降；compaction terminal 幂等；内容型忽略", async () => {
    const { hub, events } = setup({
      onLoad: (send) => {
        // replay 序列：历史 usage 含一次真实压缩骤降——不得触发 inferred
        send({ sessionUpdate: "usage_update", used: 17819, size: 262144 });
        send({ sessionUpdate: "usage_update", used: 5300, size: 262144 });
        // 历史压缩终态重放
        send({ sessionUpdate: "compaction_update", compactionId: "hist-c1", status: "completed", summary: [{ type: "text", text: "old" }] });
        // 重复重放同一 terminal（分页/重试重影）
        send({ sessionUpdate: "compaction_update", compactionId: "hist-c1", status: "completed", summary: [{ type: "text", text: "old" }] });
        // 内容型 replay
        send({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "历史消息" } });
      },
    });
    const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok, true);
    await waitFor(() => (hub.getContextUsage("hist1")?.used === 5300 ? true : undefined) as true | undefined);
    await new Promise((r) => setTimeout(r, 150));
    // usage 骤降 replay 不推断
    const inferred = events.find((e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).inferred);
    assert.equal(inferred, undefined, "replay usage drop must not trigger inference");
    // terminal 重放幂等：同一 compactionId 只出一个事件
    const terminals = events.filter((e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).compactionId === "hist-c1");
    assert.equal(terminals.length, 1);
    assert.equal((terminals[0]!.params as Record<string, unknown>).terminal, true);
    // 内容型 replay 不透传
    const contentPassthrough = events.find((e) => {
      if (e.method !== "session.update") return false;
      const u = (e.params as Record<string, unknown>).update as Record<string, unknown>;
      return u?.sessionUpdate === "agent_message_chunk";
    });
    assert.equal(contentPassthrough, undefined, "replayed content must stay ignored during loading");
  });
});

describe("f1 replay in_progress resurrection fix", () => {
  function setup(options?: { onLoad?: (notify: (update: unknown) => void) => void }) {
    const c2a = memPipe();
    const a2c = memPipe();
    const clientStream = acp.ndJsonStream(c2a.writable, a2c.readable);
    const agentStream = acp.ndJsonStream(a2c.writable, c2a.readable);
    const events: HubEvent[] = [];
    const agentConn = acp
      .agent()
      .onRequest(acp.methods.agent.initialize, async () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} }))
      .onRequest(acp.methods.agent.session.new, async () => ({ sessionId: "s1" }))
      .onRequest(acp.methods.agent.session.prompt, () => new Promise<acp.PromptResponse>(() => {}))
      .onRequest(acp.methods.agent.session.load, async ({ params }) => {
        if (options?.onLoad) {
          const send = (update: unknown) =>
            void agentConn.client.notify("session/update", { sessionId: params.sessionId, update });
          queueMicrotask(() => options.onLoad!(send));
        }
        return {};
      })
      .connect(agentStream);
    const hub = new AcpAgent("test", clientStream, (e) => events.push(e));
    return { hub, agentConn, events };
  }

  it("红灯/修复：replay 的 in_progress 不复活 active、不广播 live in_progress", async () => {
    const { hub, events } = setup({
      onLoad: (send) => {
        // hub 重启前压缩进行到一半——重启后 replay 到这条死状态
        send({ sessionUpdate: "compaction_update", compactionId: "dead-c1", status: "in_progress" });
      },
    });
    const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(hub.isCompactionActive("hist1"), false, "replayed in_progress must not resurrect active tracking");
    const liveInProgress = events.find(
      (e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).status === "in_progress",
    );
    assert.equal(liveInProgress, undefined, "replayed in_progress must not broadcast as live event");
  });

  it("对照：live 实时 in_progress 正常进入 active 跟踪（不得误伤）", async () => {
    const { hub, agentConn } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "compaction_update", compactionId: "live-c1", status: "in_progress" },
    });
    await waitFor(() => (hub.isCompactionActive("s1") ? true : undefined) as true | undefined);
  });

  it("replay 序列 in_progress→completed 同 id：terminal 正常处理且不残留 active", async () => {
    const { hub, events } = setup({
      onLoad: (send) => {
        send({ sessionUpdate: "compaction_update", compactionId: "fin-c1", status: "in_progress" });
        send({ sessionUpdate: "compaction_update", compactionId: "fin-c1", status: "completed", summary: [{ type: "text", text: "done" }] });
      },
    });
    const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok, true);
    await waitFor(() =>
      (events.find((e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).terminal) ? true : undefined) as true | undefined,
    );
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(hub.isCompactionActive("hist1"), false);
    // 且 replay 的 in_progress 不得产生 live in_progress 事件（terminal 可以有）
    const liveInProgress = events.filter(
      (e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).status === "in_progress",
    );
    assert.equal(liveInProgress.length, 0, "replayed in_progress must not emit even when terminal follows");
  });

  it("跨重启回归：live in_progress 后 hub 重启 replay 同序列不复活", async () => {
    // 第一世：live 压缩开始（未终结就"重启"）
    const first = setup();
    await first.hub.createSession("/tmp", "s");
    await first.agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "compaction_update", compactionId: "restart-c1", status: "in_progress" },
    });
    await waitFor(() => (first.hub.isCompactionActive("s1") ? true : undefined) as true | undefined);
    // 第二世：新 AcpAgent（内存状态全灭），replay 同一历史
    const second = setup({
      onLoad: (send) => {
        send({ sessionUpdate: "compaction_update", compactionId: "restart-c1", status: "in_progress" });
      },
    });
    const ok = await second.hub.resumeSession("s1", "/tmp", "重启恢复");
    assert.equal(ok, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(second.hub.isCompactionActive("s1"), false, "cross-restart replay must not resurrect dead compaction");
    const liveInProgress = second.events.find(
      (e) => e.method === "session.compaction" && (e.params as Record<string, unknown>).status === "in_progress",
    );
    assert.equal(liveInProgress, undefined);
  });
});
