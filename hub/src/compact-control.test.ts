import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import {
  AcpAgent,
  setCompactionHoldTimeoutMs,
  setCompactionNoticeGraceMs,
  setTurnSettleGraceMs,
  type HubEvent,
} from "./agent.js";
import { RoomModeManager, type AgentOps } from "./room-modes.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";

function tmpStore(): Store {
  return new Store(fs.mkdtempSync(path.join(os.tmpdir(), "hub-compact-control-")));
}

function appendUser(store: Store, roomId: string, text: string): void {
  store.append("room", roomId, { at: Date.now(), kind: "user", author: "我", text });
}

describe("room compact control turn", () => {
  function setup(support: "advertised" | "backend" | "unknown" = "backend") {
    const store = tmpStore();
    const rooms = new RoomManager();
    rooms.setStore(store);
    const room = rooms.create("compact-room", [
      { sessionId: "s1", name: "coder" },
      { sessionId: "s2", name: "tester" },
    ], "mention");
    const sent: { sid: string; content: unknown; opts: Record<string, unknown> | undefined }[] = [];
    const busy = new Set<string>();
    const events: { method: string; params: Record<string, unknown> }[] = [];
    const agent: AgentOps = {
      prompt: async (sid, content, opts) => {
        sent.push({ sid, content, opts: opts as Record<string, unknown> | undefined });
      },
      isBusy: (sid) => busy.has(sid),
      cancel: async (sid) => { busy.delete(sid); },
      compactSupport: () => support,
    };
    const manager = new RoomModeManager(agent, rooms, (method, params) => events.push({ method, params }));
    manager.setStore(store);
    return { store, rooms, room, sent, busy, events, manager };
  }

  it("@成员 /compact 裸命令直达，control turn 不进房间回合/不重跑/不提取产物", async () => {
    const { store, rooms, room, sent, manager } = setup("backend");
    appendUser(store, room.roomId, "@coder /compact");
    const res = await manager.handle(room, "@coder /compact", {});
    assert.deepEqual(res.sent, ["s1"]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.content, "/compact");
    assert.equal(sent[0]!.opts?.control, "compact");
    assert.equal(manager.roomIdForTurn("s1"), undefined, "control turn 不得占用房间回合");
    assert.equal(manager.isHiddenTurn("s1", room.roomId), true, "control turn 输出不得写入房间历史");

    appendUser(store, room.roomId, "压缩期间的新需求");
    const consumed = await manager.onPromptDone("s1", "Context compacted\n```bash\nnpx tsc --noEmit\n```");
    assert.equal(consumed, true, "control turn 输出由会话层观测，编排层直接消费");
    assert.equal(sent.length, 1, "新用户消息不得触发 /compact stale 重跑");
    assert.equal(rooms.getEvents(room.roomId, 10).length, 0, "control turn 不提取产物到房间");
    assert.equal(rooms.getBlackboard(room.roomId).length, 0, "control turn 不写 blackboard");
  });

  it("/compact @成员 形态同样纯净直达；advertised/backend 能力均放行", async () => {
    for (const support of ["advertised", "backend"] as const) {
      const { room, sent, manager } = setup(support);
      const res = await manager.handle(room, "/compact @coder", {});
      assert.deepEqual(res.sent, ["s1"]);
      assert.equal(sent.length, 1, support);
      assert.equal(sent[0]!.content, "/compact");
      assert.equal(sent[0]!.opts?.control, "compact");
    }
  });

  it("能力 unknown 不发送，room.notice 明确标记 compact-unknown", async () => {
    const { room, sent, events, manager } = setup("unknown");
    const res = await manager.handle(room, "@coder /compact", {});
    assert.deepEqual(res.sent, []);
    assert.equal(sent.length, 0);
    const notice = events.find((e) => e.method === "room.notice");
    assert.ok(notice, "unknown 能力必须诚实提示");
    const meta = notice!.params.meta as Record<string, unknown>;
    assert.equal(meta.type, "slash");
    assert.equal(meta.reasonCode, "compact-unknown");
    assert.equal(meta.member, "coder");
  });

  it("compact 目标 busy：诚实 member-busy，未送达不入队", async () => {
    const { room, sent, busy, events, manager } = setup("backend");
    busy.add("s1");
    const res = await manager.handle(room, "@coder /compact", {});
    assert.deepEqual(res.sent, []);
    assert.deepEqual(res.skipped, []);
    assert.equal(sent.length, 0);
    const notice = events.find((e) => e.method === "room.notice");
    assert.equal((notice!.params.meta as Record<string, unknown>).reasonCode, "member-busy");
    const followUps = (manager as unknown as { followUps: Map<string, unknown[]> }).followUps;
    assert.equal(followUps.get("s1")?.length ?? 0, 0);
  });
});

function memPipe() {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(c) { ctrl = c; },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      try { ctrl.enqueue(chunk); } catch {}
    },
    close() {
      try { ctrl.close(); } catch {}
    },
  });
  return { readable, writable };
}

async function waitFor<T>(fn: () => T | undefined, ms = 1200): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("waitFor timeout");
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("manual /compact hold window", () => {
  function setup() {
    const c2a = memPipe();
    const a2c = memPipe();
    const clientStream = acp.ndJsonStream(c2a.writable, a2c.readable);
    const agentStream = acp.ndJsonStream(a2c.writable, c2a.readable);
    const events: HubEvent[] = [];
    const prompts: string[] = [];
    const agentConn = acp
      .agent()
      .onRequest(acp.methods.agent.initialize, async () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} }))
      .onRequest(acp.methods.agent.session.new, async () => ({ sessionId: "s1" }))
      .onRequest(acp.methods.agent.session.prompt, async ({ params }) => {
        const text = params.prompt.map((b) => (b.type === "text" ? String(b.text ?? "") : "")).join("\n");
        prompts.push(text);
        if (text.trim() === "/compact") return { stopReason: "end_turn" };
        return new Promise(() => {});
      })
      .connect(agentStream);
    const hub = new AcpAgent("test", clientStream, (e) => events.push(e));
    return { hub, agentConn, events, prompts };
  }

  async function compactTurnDone(events: HubEvent[]): Promise<void> {
    await waitFor(() => events.find((e) => e.method === "prompt.done"));
  }

  it("hub 发出的 /compact：followup 等到 vendor completed 后才放行", async () => {
    setTurnSettleGraceMs(0);
    setCompactionNoticeGraceMs(250);
    setCompactionHoldTimeoutMs(2000);
    try {
      const { hub, agentConn, events, prompts } = setup();
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "/compact");
      await compactTurnDone(events);
      assert.deepEqual(prompts, ["/compact"]);

      await hub.prompt("s1", "followup");
      await sleep(30);
      assert.equal(prompts.length, 1, "notice 前 followup 不得撞进压缩窗口");
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "started" });
      await sleep(30);
      assert.equal(prompts.length, 1, "in_progress 期间继续排队");
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "completed", summary: "sum" });
      await waitFor(() => (prompts.length >= 2 ? true : undefined) as true | undefined);
      assert.equal(prompts[1], "followup");
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
      setCompactionNoticeGraceMs(Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000));
      setCompactionHoldTimeoutMs(Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000));
    }
  });

  it("无 compaction notice：end_turn 后短宽限释放，不永久吞排队", async () => {
    setTurnSettleGraceMs(0);
    setCompactionNoticeGraceMs(45);
    setCompactionHoldTimeoutMs(2000);
    try {
      const { hub, events, prompts } = setup();
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "/compact");
      await compactTurnDone(events);
      await hub.prompt("s1", "after unsupported compact");
      await sleep(20);
      assert.equal(prompts.length, 1);
      await waitFor(() => (prompts.length >= 2 ? true : undefined) as true | undefined, 500);
      assert.equal(prompts[1], "after unsupported compact");
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
      setCompactionNoticeGraceMs(Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000));
      setCompactionHoldTimeoutMs(Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000));
    }
  });

  it("窗口外 compaction notice 只观测不阻塞普通 prompt", async () => {
    setTurnSettleGraceMs(0);
    try {
      const { hub, agentConn, prompts } = setup();
      await hub.createSession("/tmp", "s");
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "started" });
      await hub.prompt("s1", "ordinary work");
      await waitFor(() => (prompts.length >= 1 ? true : undefined) as true | undefined);
      assert.deepEqual(prompts, ["ordinary work"]);
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
    }
  });

  it("in_progress 无 terminal：兜底超时释放排队", async () => {
    setTurnSettleGraceMs(0);
    setCompactionNoticeGraceMs(500);
    setCompactionHoldTimeoutMs(55);
    try {
      const { hub, agentConn, events, prompts } = setup();
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "/compact");
      await compactTurnDone(events);
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "started" });
      await hub.prompt("s1", "held by missing terminal");
      await sleep(20);
      assert.equal(prompts.length, 1);
      await waitFor(() => (prompts.length >= 2 ? true : undefined) as true | undefined, 500);
      assert.equal(prompts[1], "held by missing terminal");
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
      setCompactionNoticeGraceMs(Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000));
      setCompactionHoldTimeoutMs(Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000));
    }
  });

  it("hold 期间 queueIfBusy:false 抛 session busy，供房间侧正规队列接管", async () => {
    setTurnSettleGraceMs(0);
    setCompactionNoticeGraceMs(250);
    setCompactionHoldTimeoutMs(1000);
    try {
      const { hub, agentConn, events, prompts } = setup();
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "/compact");
      await compactTurnDone(events);
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "started" });
      await assert.rejects(hub.prompt("s1", "room work", { queueIfBusy: false }), /^Error: session busy/);
      assert.equal(prompts.length, 1);
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
      setCompactionNoticeGraceMs(Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000));
      setCompactionHoldTimeoutMs(Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000));
    }
  });

  it("房间正规队列在 compaction hold 释放后恢复投递", async () => {
    setTurnSettleGraceMs(0);
    setCompactionNoticeGraceMs(250);
    setCompactionHoldTimeoutMs(1000);
    try {
      const c2a = memPipe();
      const a2c = memPipe();
      const clientStream = acp.ndJsonStream(c2a.writable, a2c.readable);
      const agentStream = acp.ndJsonStream(a2c.writable, c2a.readable);
      const prompts: string[] = [];
      const hubEvents: HubEvent[] = [];
      const agentConn = acp
        .agent()
        .onRequest(acp.methods.agent.initialize, async () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: {} }))
        .onRequest(acp.methods.agent.session.new, async () => ({ sessionId: "s1" }))
        .onRequest(acp.methods.agent.session.prompt, async ({ params }) => {
          const text = params.prompt.map((b) => (b.type === "text" ? String(b.text ?? "") : "")).join("\n");
          prompts.push(text);
          if (text.trim() === "/compact") return { stopReason: "end_turn" };
          return new Promise(() => {});
        })
        .connect(agentStream);

      const rooms = new RoomManager();
      const room = rooms.create("hold-room", [{ sessionId: "s1", name: "coder" }], "mention");
      let manager!: RoomModeManager;
      const hub = new AcpAgent("test", clientStream, (e) => {
        hubEvents.push(e);
        if (e.method === "prompt.done") void manager.onPromptDone("s1", "");
        if (e.method === "session.compactionHold" && e.params.active === false) {
          manager.onCompactionHoldReleased("s1");
        }
      });
      const ops: AgentOps = {
        prompt: async (sid, content, opts) => {
          if (typeof content === "string") await hub.prompt(sid, content, opts);
          else await hub.promptContent(sid, content, opts);
        },
        isBusy: (sid) => hub.isBusy(sid),
        cancel: async (sid) => { await hub.cancel(sid); },
        compactSupport: () => "backend",
      };
      manager = new RoomModeManager(ops, rooms, () => {});
      await hub.createSession("/tmp", "s");

      await manager.handle(room, "@coder /compact", {});
      await waitFor(() => (prompts.length === 1 ? true : undefined) as true | undefined);
      await waitFor(() => hubEvents.find((e) => e.method === "prompt.done"));
      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "started" });
      await manager.handle(room, "@coder followup after compact", {});
      await sleep(25);
      assert.equal(prompts.length, 1, "hold 期间房间消息不得直送后端");

      await agentConn.client.notify("_cognition.ai/compaction", { sessionId: "s1", status: "completed" });
      await waitFor(() => (prompts.length >= 2 ? true : undefined) as true | undefined);
      assert.ok(prompts[1]!.includes("followup after compact"));
    } finally {
      setTurnSettleGraceMs(Number(process.env.HUB_TURN_SETTLE_GRACE_MS ?? 100));
      setCompactionNoticeGraceMs(Number(process.env.HUB_COMPACT_NOTICE_GRACE_MS ?? 2000));
      setCompactionHoldTimeoutMs(Number(process.env.HUB_COMPACT_HOLD_TIMEOUT_MS ?? 600_000));
    }
  });

  it("available_commands_update 缓存并按替换语义更新 compact 能力", async () => {
    const { hub, agentConn } = setup();
    await hub.createSession("/tmp", "s");
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: {
        sessionUpdate: "available_commands_update",
        availableCommands: [{ name: "compact", description: "Force conversation compaction" }],
      },
    });
    await waitFor(() => (hub.hasAvailableCommand("s1", "compact") ? true : undefined) as true | undefined);
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "available_commands_update", availableCommands: [] },
    });
    await waitFor(() => (!hub.hasAvailableCommand("s1", "compact") ? true : undefined) as true | undefined);
  });
});
