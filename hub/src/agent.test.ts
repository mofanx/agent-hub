import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as acp from "@agentclientprotocol/sdk";
import {
  AcpAgent,
  getPermissionBypass,
  normalizeElicitationFields,
  setPermissionBypass,
  setPromptAckTimeoutMs,
  setTurnSettleGraceMs,
  setTurnStallTimeoutMs,
  setTurnDeadGraceMs,
  setStallNoticeMs,
  sliceTextFile,
  type HubEvent,
} from "./agent.js";
import { capsForType, type AgentCaps } from "./agent-defs.js";

describe("normalizeElicitationFields", () => {
  it("按 properties 顺序生成字段并标记 required", () => {
    const fields = normalizeElicitationFields({
      type: "object",
      required: ["a"],
      properties: {
        a: { type: "string", title: "字段 A", description: "说明" },
        b: { type: "boolean" },
      },
    });
    assert.equal(fields.length, 2);
    assert.equal(fields[0]!.name, "a");
    assert.equal(fields[0]!.label, "字段 A");
    assert.equal(fields[0]!.description, "说明");
    assert.equal(fields[0]!.required, true);
    assert.equal(fields[1]!.name, "b");
    assert.equal(fields[1]!.label, "b");
    assert.equal(fields[1]!.required, false);
  });

  it("透传合法 default", () => {
    const fields = normalizeElicitationFields({
      properties: {
        s: { type: "string", default: "x" },
        n: { type: "number", default: 1.5 },
        i: { type: "integer", default: 2 },
        b: { type: "boolean", default: true },
        bad: { type: "string", default: 42 },
      },
    });
    assert.equal(fields.find((f) => f.name === "s")!.defaultValue, "x");
    assert.equal(fields.find((f) => f.name === "n")!.defaultValue, 1.5);
    assert.equal(fields.find((f) => f.name === "i")!.defaultValue, 2);
    assert.equal(fields.find((f) => f.name === "b")!.defaultValue, true);
    assert.equal(fields.find((f) => f.name === "bad")!.defaultValue, undefined);
  });

  it("string enum 映射 options，oneOf 映射 const/title", () => {
    const fields = normalizeElicitationFields({
      properties: {
        e: { type: "string", enum: ["a", "b"] },
        o: {
          type: "string",
          oneOf: [
            { const: "x", title: "X 标签" },
            { const: "y", title: "Y 标签" },
          ],
        },
      },
    });
    assert.deepEqual(fields.find((f) => f.name === "e")!.options, [
      { value: "a", label: "a" },
      { value: "b", label: "b" },
    ]);
    assert.deepEqual(fields.find((f) => f.name === "o")!.options, [
      { value: "x", label: "X 标签" },
      { value: "y", label: "Y 标签" },
    ]);
  });

  it("array items 的 enum/anyOf 映射 options，default 为 string[]", () => {
    const fields = normalizeElicitationFields({
      properties: {
        m: {
          type: "array",
          items: { type: "string", enum: ["p", "q"] },
          default: ["p"],
        },
        t: {
          type: "array",
          items: { anyOf: [{ const: "u", title: "U" }] },
        },
      },
    });
    const m = fields.find((f) => f.name === "m")!;
    assert.equal(m.type, "array");
    assert.deepEqual(m.options, [
      { value: "p", label: "p" },
      { value: "q", label: "q" },
    ]);
    assert.deepEqual(m.defaultValue, ["p"]);
    assert.deepEqual(fields.find((f) => f.name === "t")!.options, [
      { value: "u", label: "U" },
    ]);
  });

  it("未知字段类型跳过", () => {
    const fields = normalizeElicitationFields({
      properties: {
        ok: { type: "string" },
        weird: { type: "object" },
        fut: { type: "_custom" },
      },
    });
    assert.equal(fields.length, 1);
    assert.equal(fields[0]!.name, "ok");
  });
});

describe("sliceTextFile", () => {
  const content = "l1\nl2\nl3\nl4";

  it("无参数返回原文", () => {
    assert.equal(sliceTextFile(content), content);
    assert.equal(sliceTextFile(content, null, null), content);
  });

  it("line 从 1 开始", () => {
    assert.equal(sliceTextFile(content, 2), "l2\nl3\nl4");
    assert.equal(sliceTextFile(content, 0), content);
    assert.equal(sliceTextFile(content, 99), "");
  });

  it("line + limit", () => {
    assert.equal(sliceTextFile(content, 2, 2), "l2\nl3");
    assert.equal(sliceTextFile(content, 4, 10), "l4");
  });

  it("limit=0 返回空串", () => {
    assert.equal(sliceTextFile(content, 1, 0), "");
    assert.equal(sliceTextFile(content, undefined, 0), "");
  });
});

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

describe("AcpAgent integration (in-memory stream)", () => {
  function setup(options?: {
    authMethods?: acp.AuthMethod[];
    agentCapabilities?: acp.AgentCapabilities;
    promptHandler?: (params: acp.PromptRequest) => Promise<acp.PromptResponse>;
    authGated?: boolean;
    stayGated?: boolean;
    failAuthenticate?: boolean;
    sessionNewError?: unknown;
    resumeError?: unknown;
    deferAuthErrors?: boolean;
    initializeError?: unknown;
    loadAuthGated?: boolean;
    loadStayGated?: boolean;
    localDevinAuth?: boolean;
    authGate?: Promise<void>;
    capsBase?: AgentCaps;
    initMeta?: Record<string, unknown>;
    onTurnEnd?: (
      sessionId: string,
      text: string,
      status: "done" | "interrupted",
    ) => void;
    onTurnProgress?: (sessionId: string, fullText: string) => void;
  }) {
    const c2a = memPipe();
    const a2c = memPipe();
    const pipes = { c2a, a2c };
    const clientStream = acp.ndJsonStream(c2a.writable, a2c.readable);
    const agentStream = acp.ndJsonStream(a2c.writable, c2a.readable);
    const authCalls: acp.AuthenticateRequest[] = [];
    const prompts: acp.PromptRequest[] = [];
    const forkCalls: acp.ForkSessionRequest[] = [];
    const resumeCalls: acp.ResumeSessionRequest[] = [];
    const loadCalls: acp.LoadSessionRequest[] = [];
    const closeCalls: unknown[] = [];
    const setConfigCalls: { sessionId: string; configId: string; value: unknown }[] = [];
    const order: string[] = [];
    const deferredResolvers: (() => void)[] = [];
    let newSessionSeq = 0;
    let authenticated = false;
    const requiresAuth = () =>
      (options?.authGated || options?.stayGated) &&
      (!authenticated || options?.stayGated === true);
    const seenClientCapabilities: (acp.ClientCapabilities | null | undefined)[] = [];
    const agentConn = acp
      .agent()
      .onRequest(acp.methods.agent.initialize, ({ params }) => {
        order.push("initialize");
        seenClientCapabilities.push(params.clientCapabilities);
        if (options?.initializeError) throw options.initializeError;
        return {
          protocolVersion: acp.PROTOCOL_VERSION,
          agentCapabilities: options?.agentCapabilities ?? {},
          ...(options?.authMethods ? { authMethods: options.authMethods } : {}),
          ...(options?.initMeta ? { _meta: options.initMeta } : {}),
        };
      })
      .onRequest(acp.methods.agent.authenticate, async ({ params }) => {
        order.push("authenticate");
        authCalls.push(params);
        if (options?.failAuthenticate) throw new Error("login cancelled");
        if (options?.authGate) await options.authGate;
        authenticated = true;
      })
      .onRequest(acp.methods.agent.session.new, async () => {
        order.push("session.new");
        if (requiresAuth()) {
          if (options?.deferAuthErrors) {
            await new Promise<void>((r) => deferredResolvers.push(r));
          }
          throw acp.RequestError.authRequired();
        }
        if (options?.sessionNewError) throw options.sessionNewError;
        return {
          sessionId: `s${++newSessionSeq}`,
          configOptions: [
            {
              id: "thought_level",
              name: "Thinking",
              type: "select",
              currentValue: "high",
              options: [
                { value: "medium", name: "Medium" },
                { value: "high", name: "High" },
                { value: "max", name: "Max" },
              ],
            },
          ],
        };
      })
      .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
        order.push("session.setConfigOption");
        if (requiresAuth()) throw acp.RequestError.authRequired();
        const p = params as { sessionId: string; configId: string; value: unknown };
        setConfigCalls.push(p);
        return {
          configOptions: [
            {
              id: p.configId,
              name: p.configId,
              type: "select" as const,
              currentValue: String(p.value),
              options: [{ value: String(p.value), name: String(p.value) }],
            },
          ],
        };
      })
      .onRequest(acp.methods.agent.session.fork, ({ params }) => {
        order.push("session.fork");
        forkCalls.push(params);
        if (requiresAuth()) throw acp.RequestError.authRequired();
        return { sessionId: "s2" };
      })
      .onRequest(acp.methods.agent.session.resume, ({ params }) => {
        order.push("session.resume");
        resumeCalls.push(params);
        if (requiresAuth()) throw acp.RequestError.authRequired();
        if (options?.resumeError) throw options.resumeError;
        return {};
      })
      .onRequest(acp.methods.agent.session.load, ({ params }) => {
        order.push("session.load");
        loadCalls.push(params);
        if (requiresAuth()) throw acp.RequestError.authRequired();
        if (
          (options?.loadAuthGated || options?.loadStayGated) &&
          (!authenticated || options?.loadStayGated)
        ) {
          throw acp.RequestError.authRequired();
        }
        return {};
      })
      .onRequest(acp.methods.agent.session.prompt, ({ params }) => {
        prompts.push(params);
        return options?.promptHandler?.(params) ?? new Promise<acp.PromptResponse>(() => {});
      })
      .onRequest("session/close", ({ params }) => {
        order.push("session.close");
        closeCalls.push(params);
        return {};
      })
      .connect(agentStream);
    const events: HubEvent[] = [];
    const hub = new AcpAgent(
      "test",
      clientStream,
      (e) => events.push(e),
      undefined,
      undefined,
      options?.onTurnEnd,
      undefined,
      undefined,
      options?.localDevinAuth ?? false,
      options?.onTurnProgress,
      options?.capsBase,
    );
    return { agentConn, hub, events, pipes, authCalls, prompts, forkCalls, resumeCalls, loadCalls, setConfigCalls, order, deferredResolvers, seenClientCapabilities, closeCalls };
  }

  it("elicitation request -> Hub event -> respond -> agent 收到 accept", async () => {
    const { agentConn, hub, events } = setup();
    const session = await hub.createSession("/tmp", "s");
    assert.equal(session.sessionId, "s1");

    const respPromise = agentConn.client.request(acp.methods.client.elicitation.create, {
      mode: "form",
      sessionId: "s1",
      message: "需要输入",
      requestedSchema: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", title: "名字" },
        },
      },
    });

    const ev = await waitFor(() =>
      events.find((e) => e.method === "elicitation.request"),
    );
    if (ev.method !== "elicitation.request") throw new Error("unreachable");
    assert.equal(ev.params.sessionId, "s1");
    assert.equal(ev.params.message, "需要输入");
    assert.equal(ev.params.fields[0]!.name, "name");
    assert.equal(ev.params.fields[0]!.required, true);

    const ok = hub.respondElicitation(ev.params.requestId, "accept", { name: "devin" });
    assert.equal(ok, true);
    const resp = await respPromise;
    assert.equal(resp.action, "accept");
    assert.deepEqual(
      (resp as { content?: Record<string, unknown> }).content,
      { name: "devin" },
    );
    hub.close();
    agentConn.close();
  });

  it("elicitation url mode 直接 decline", async () => {
    const { agentConn, hub, events } = setup();
    await hub.createSession("/tmp", "s");
    const resp = await agentConn.client.request(acp.methods.client.elicitation.create, {
      mode: "url",
      sessionId: "s1",
      elicitationId: "e1",
      url: "https://example.com",
      message: "open url",
    } as acp.CreateElicitationRequest);
    assert.equal(resp.action, "decline");
    assert.equal(events.some((e) => e.method === "elicitation.request"), false);
    hub.close();
    agentConn.close();
  });

  it("断连时 promptOnce 立即 reject 且发 prompt.error", async () => {
    const { hub, events, pipes } = setup();
    await hub.createSession("/tmp", "s");
    const p = hub.promptOnce("s1", "hi", 60_000);
    const assertion = assert.rejects(p, /disconnected/);
    await waitFor(() =>
      events.find(
        (e) => e.method === "session.generating" && e.params.stoppable === true,
      ),
    );
    await pipes.a2c.writable.close();
    await assertion;
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    const errors = events.filter((e) => e.method === "prompt.error");
    assert.equal(errors.length, 1, "prompt.error should be emitted exactly once");
    if (errors[0]?.method === "prompt.error") {
      assert.match(errors[0].params.message, /disconnected/);
    }
    assert.equal(events.some((e) => e.method === "prompt.done"), false);
  });

  it("同 session 并发 promptOnce 第二个立即失败，断连后第一个 reject 且无遗留", async () => {
    const { hub, pipes } = setup();
    await hub.createSession("/tmp", "s");
    const p1 = hub.promptOnce("s1", "first", 60_000);
    const firstRejects = assert.rejects(p1, /disconnected/);
    await assert.rejects(hub.promptOnce("s1", "second"), /already pending/);
    await pipes.a2c.writable.close();
    await firstRejects;
    await assert.rejects(hub.promptOnce("s1", "after"));
  });

  it("看门狗触发后同 session 重派：旧 prompt 迟到 settle 不影响新回合", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const { hub, agentConn, events } = setup({
      promptHandler: () =>
        new Promise<acp.PromptResponse>((r) => {
          resolvers.push(r);
        }),
    });
    setPromptAckTimeoutMs(60);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      // 零输出 → 看门狗报 prompt.error 并释放 busy
      await waitFor(() =>
        events.find(
          (e) =>
            e.method === "prompt.error" &&
            /no output/.test(String((e.params as { message?: unknown }).message)),
        ),
      );
      assert.equal(hub.isBusy("s1"), false, "看门狗触发后会话可重派");

      await hub.prompt("s1", "second");
      await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
      assert.equal(hub.isBusy("s1"), true);

      // 旧回合迟到 resolve：不得发 prompt.done、不得清掉新回合的 busy/watchdog
      resolvers[0]!({ stopReason: "end_turn" });
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      assert.equal(
        events.filter((e) => e.method === "prompt.done").length,
        0,
        "过期 settle 不得产生 prompt.done",
      );
      assert.equal(hub.isBusy("s1"), true, "新回合仍在运行");

      // 新回合正常 settle：恰好一次 done
      resolvers[1]!({ stopReason: "end_turn" });
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 1);
      assert.equal(hub.isBusy("s1"), false);
      assert.equal(
        events.filter((e) => e.method === "prompt.error").length,
        1,
        "prompt.error 只来自旧回合看门狗",
      );
    } finally {
      setPromptAckTimeoutMs(180_000);
      hub.close();
      agentConn.close();
    }
  });

  for (const update of [
    { sessionUpdate: "usage_update" as const, used: 1, size: 100 },
    { sessionUpdate: "config_option_update" as const, configOptions: [] },
    { sessionUpdate: "current_mode_update" as const, currentModeId: "plan" },
  ]) {
    it(`${update.sessionUpdate} 不算首输出且连续状态更新不能延长 ACK 超时`, async () => {
      const { hub, agentConn, events } = setup();
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      try {
        await hub.createSession("/tmp", "s");
        await hub.prompt("s1", "first", { ackTimeoutMs: 100, stallMs: 1000 });
        await agentConn.client.notify("session/update", { sessionId: "s1", update });
        heartbeat = setInterval(() => {
          void agentConn.client.notify("session/update", { sessionId: "s1", update });
        }, 15);
        const error = await waitFor(() => events.find((e) => e.method === "prompt.error"), 600);
        assert.equal(error.method, "prompt.error");
        if (error.method === "prompt.error") {
          assert.equal(error.params.stage, "ack");
          assert.match(error.params.message, /no output/);
          assert.ok(error.params.idleMs! >= 100);
        }
        assert.equal(hub.isBusy("s1"), false);
        assert.ok(events.some((e) => e.method === "session.update"));
        if (update.sessionUpdate === "usage_update") {
          assert.deepEqual(hub.getContextUsage("s1"), { used: 1, size: 100, cost: null });
        }
      } finally {
        clearInterval(heartbeat);
        hub.close();
        agentConn.close();
      }
    });
  }

  it("watchdog 与 cancel 的 promptOnce 拒因可区分（timeout vs cancelled）", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    setPromptAckTimeoutMs(60);
    try {
      await hub.createSession("/tmp", "s");
      const p1 = hub.promptOnce("s1", "hi", 0);
      const rej1 = assert.rejects(p1, /no output|transport/);
      // unref 看门狗期间需活跃句柄保活事件循环
      await waitFor(() => events.find((e) => e.method === "prompt.error"));
      await rej1;
      const p2 = hub.promptOnce("s1", "next", 0);
      const rej2 = assert.rejects(p2, /cancelled/);
      await waitFor(() => (hub.isBusy("s1") ? true : undefined));
      await hub.cancel("s1");
      await rej2;
    } finally {
      setPromptAckTimeoutMs(180_000);
      hub.close();
      agentConn.close();
    }
  });

  it("mid-turn 静默触发 stall 看门狗：释放 busy 并 drain 排队 prompt", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const { hub, agentConn, events, prompts } = setup({
      promptHandler: () =>
        new Promise<acp.PromptResponse>((r) => {
          resolvers.push(r);
        }),
    });
    setTurnStallTimeoutMs(80);
    setTurnDeadGraceMs(0);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      assert.equal(hub.isBusy("s1"), true);
      // agent 流出一个 chunk 后陷入静默——ACK 看门狗不再生效
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "partial" },
        },
      });
      // busy 时第二条消息进入 agent 层队列
      await hub.prompt("s1", "second");
      assert.equal(prompts.length, 1, "second 被排队未发出");

      const errEv = await waitFor(() =>
        events.find(
          (e) =>
            e.method === "prompt.error" &&
            /silent|stall/i.test(
              String((e.params as { message?: unknown }).message),
            ),
        ),
      );
      assert.ok(errEv, "stall 看门狗应发出 prompt.error");
      if (errEv.method === "prompt.error") assert.equal(errEv.params.stage, "stall");
      // error+cancel 收尾后 drain：排队的 second 应被送出（随即开启新回合）
      await waitFor(() => (prompts.length >= 2 ? true : undefined));
      const resumed = events.filter(
        (e) => e.method === "session.generating" && e.params.stoppable,
      ).at(-1)!;
      assert.ok(events.indexOf(errEv) < events.indexOf(resumed), "旧回合错误必须先于新回合开始事件");
      // 新回合正常完成：会话自愈不残留僵尸 busy
      resolvers[1]!({ stopReason: "end_turn" });
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(60_000);
      hub.close();
      agentConn.close();
    }
  });

  it("已有输出后的 usage 心跳不能掩盖 stall 超时", async () => {
    const { hub, agentConn, events } = setup();
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    setTurnDeadGraceMs(0);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first", { stallMs: 100 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "partial" } },
      });
      heartbeat = setInterval(() => {
        void agentConn.client.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "usage_update", used: 1, size: 100 },
        });
      }, 15);
      const error = await waitFor(() => events.find((e) => e.method === "prompt.error"), 600);
      if (error.method === "prompt.error") assert.equal(error.params.stage, "stall");
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      clearInterval(heartbeat);
      setTurnDeadGraceMs(300_000);
      hub.close();
      agentConn.close();
    }
  });

  it("持续真实输出可超过 ACK 预算并正常完成", async () => {
    let resolve!: (r: acp.PromptResponse) => void;
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { resolve = r; }),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first", { ackTimeoutMs: 60, stallMs: 150 });
      for (let i = 0; i < 8; i++) {
        await agentConn.client.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "x" } },
        });
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(hub.isBusy("s1"), true);
      assert.equal(events.some((e) => e.method === "prompt.error"), false);
      resolve({ stopReason: "end_turn" });
      const done = await waitFor(() => events.find((e) => e.method === "prompt.done"));
      if (done.method === "prompt.done") assert.equal(done.params.output, "xxxxxxxx");
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("无输出超阈值先发 session.stall 提示（每回合一次，不误杀）", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    setStallNoticeMs(50);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      const ev = await waitFor(() =>
        events.find((e) => e.method === "session.stall"),
      );
      assert.ok(ev, "应发出 session.stall 进度提示");
      assert.equal(hub.isBusy("s1"), true, "stall 提示不误杀回合");
      assert.equal(
        events.filter((e) => e.method === "prompt.error").length,
        0,
        "stall 提示阶段不应判超时",
      );
      const stallCount = events.filter((e) => e.method === "session.stall").length;
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(
        events.filter((e) => e.method === "session.stall").length,
        stallCount,
        "每回合只提示一次",
      );
    } finally {
      setStallNoticeMs(60_000);
      hub.close();
      agentConn.close();
    }
  });

  it("per-call stallMs 覆盖全局静默预算", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const { hub, agentConn, events } = setup({
      promptHandler: () =>
        new Promise<acp.PromptResponse>((r) => {
          resolvers.push(r);
        }),
    });
    setTurnStallTimeoutMs(10_000);
    setTurnDeadGraceMs(0);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first", { stallMs: 60 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "partial" },
        },
      });
      const errEv = await waitFor(() =>
        events.find(
          (e) =>
            e.method === "prompt.error" &&
            /silent|stall/i.test(
              String((e.params as { message?: unknown }).message),
            ),
        ),
      );
      assert.ok(errEv, "per-call stallMs 应按覆盖值触发");
      // P1 结构化归因：stall 判死带 stage/idleMs，客户端可渲染失败阶段+建议动作
      const p = errEv.params as { stage?: string; idleMs?: number };
      assert.equal(p.stage, "stall");
      assert.equal(typeof p.idleMs, "number");
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(60_000);
      hub.close();
      agentConn.close();
    }
  });

  it("ackTimeoutAction=extend：ack 到点不杀转 stall 续等，迟到输出正常定稿", async () => {
    let resolve!: (r: acp.PromptResponse) => void;
    const { hub, agentConn, events } = setup({
      promptHandler: () =>
        new Promise<acp.PromptResponse>((r) => {
          resolve = r;
        }),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first", {
        ackTimeoutMs: 60,
        ackTimeoutAction: "extend",
        stallMs: 400,
      });
      // ack 到点：不判死不发 prompt.error，降级发一条 session.stall 进度提示
      const stallEv = await waitFor(
        () => events.find((e) => e.method === "session.stall"),
        500,
      );
      assert.ok(stallEv, "ack 到点应发 session.stall 降级提示");
      assert.equal(hub.isBusy("s1"), true, "extend 不杀回合");
      assert.equal(
        events.some((e) => e.method === "prompt.error"),
        false,
        "降级阶段不得判超时",
      );
      // stall 预算内迟到输出 → 正常定稿
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "late" },
        },
      });
      resolve({ stopReason: "end_turn" });
      const done = await waitFor(() =>
        events.find((e) => e.method === "prompt.done"),
      );
      if (done.method === "prompt.done") {
        assert.equal(done.params.output, "late");
      }
      assert.equal(hub.isBusy("s1"), false);
      assert.equal(events.some((e) => e.method === "prompt.error"), false);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("ackTimeoutAction=extend：stall 预算内仍零输出最终按 ack 判死", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first", {
        ackTimeoutMs: 60,
        ackTimeoutAction: "extend",
        stallMs: 200,
      });
      await waitFor(
        () => events.find((e) => e.method === "session.stall"),
        500,
      );
      assert.equal(hub.isBusy("s1"), true, "ack 到点降级不杀");
      const errEv = await waitFor(
        () => events.find((e) => e.method === "prompt.error"),
        1000,
      );
      const p = errEv.params as {
        stage?: string;
        idleMs?: number;
        message?: unknown;
      };
      assert.equal(p.stage, "ack", "零输出判死仍是 ack 阶段");
      assert.ok((p.idleMs ?? 0) >= 200, "应以 stall 预算为存活线");
      assert.match(
        String(p.message),
        /0\.2s/,
        "消息应反映实际等待的 stall 预算而非 ack 预算",
      );
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("busy 排队时发出 session.notice 提示事件", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      events.length = 0;
      await hub.prompt("s1", "second");
      const ev = events.find((e) => e.method === "session.notice");
      assert.ok(ev, "排队时应发出 session.notice 提示");
      assert.match(
        String((ev!.params as { message?: unknown }).message),
        /排队/,
      );
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("permission 待答复期间不触发 stall 看门狗", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(false);
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    setTurnStallTimeoutMs(60);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "task");
      const respPromise = agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-stall", title: "bash" },
          options: [
            { optionId: "a", name: "允许", kind: "allow_once" },
            { optionId: "r", name: "拒绝", kind: "reject_once" },
          ],
        },
      );
      const reqEv = await waitFor(() =>
        events.find((e) => e.method === "permission.request"),
      );
      // 挂起等待远超 stall 预算：回合等待用户答复属活跃，不得判静默
      await new Promise((r) => setTimeout(r, 180));
      assert.equal(
        events.some((e) => e.method === "prompt.error"),
        false,
        "permission 挂起期间不得误报 stall",
      );
      assert.equal(hub.isBusy("s1"), true);
      const requestId = (reqEv!.params as { requestId: string }).requestId;
      assert.equal(hub.respondPermission(requestId, "a"), true);
      await respPromise;
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(60_000);
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("进行中 tool_call 豁免 stall 看门狗，终态后静默恢复判死", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    setTurnStallTimeoutMs(60);
    setTurnDeadGraceMs(40);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "train", { stallMs: 60 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working" } },
      });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call", toolCallId: "tc-train", status: "in_progress", kind: "execute", title: "train" },
      });
      await new Promise((r) => setTimeout(r, 220));
      assert.equal(hub.isBusy("s1"), true, "进行中工具跨 stall+grace 仍 busy");
      assert.equal(events.some((e) => e.method === "prompt.error"), false, "工具活跃不得判死");
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-train", status: "completed" },
      });
      await waitFor(() => events.find((e) => e.method === "prompt.error"));
      assert.equal(hub.isBusy("s1"), false, "工具终态后真静默恢复判死");
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(300_000);
      hub.close();
      agentConn.close();
    }
  });

  it("tool_call_update 无 status 不清豁免，多工具部分完成仍受保护", async () => {
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    setTurnStallTimeoutMs(60);
    setTurnDeadGraceMs(40);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "train2", { stallMs: 60 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "w" } },
      });
      for (const id of ["tc-a", "tc-b"]) {
        await agentConn.client.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "tool_call", toolCallId: id, status: "in_progress", kind: "execute", title: id },
        });
      }
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-a", kind: "execute", title: "meta only" },
      });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(hub.isBusy("s1"), true, "无 status update 不得清除豁免");
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-b", status: "completed" },
      });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(hub.isBusy("s1"), true, "仅完成一个工具仍受保护");
      assert.equal(events.some((e) => e.method === "prompt.error"), false);
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-a", status: "completed" },
      });
      await waitFor(() => events.find((e) => e.method === "prompt.error"));
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(300_000);
      hub.close();
      agentConn.close();
    }
  });

  it("completed 后迟到 update 与新回合均不沿用旧工具豁免", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const { hub, agentConn, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => resolvers.push(r)),
    });
    setTurnStallTimeoutMs(60);
    setTurnDeadGraceMs(40);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "t1", { stallMs: 60 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "w" } },
      });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call", toolCallId: "tc-old", status: "in_progress", kind: "execute", title: "old" },
      });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-old", status: "completed" },
      });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-old", status: "in_progress" },
      });
      await waitFor(() => events.find((e) => e.method === "prompt.error"));
      assert.equal(hub.isBusy("s1"), false, "迟到 in_progress update 不得复活豁免");
      resolvers.at(-1)?.({ stopReason: "cancelled" });
      await new Promise((r) => setTimeout(r, 30));
      await hub.prompt("s1", "t2", { stallMs: 60 });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "w2" } },
      });
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "tool_call_update", toolCallId: "tc-old", status: "in_progress" },
      });
      const errsBefore = events.filter((e) => e.method === "prompt.error").length;
      await waitFor(() => events.filter((e) => e.method === "prompt.error").length > errsBefore ? events : undefined);
      assert.equal(hub.isBusy("s1"), false, "新回合不沿用旧工具豁免");
    } finally {
      setTurnStallTimeoutMs(300_000);
      setTurnDeadGraceMs(300_000);
      hub.close();
      agentConn.close();
    }
  });

  for (const [name, status, exempt] of [
    ["pending", "pending", true],
    ["缺省status", undefined, true],
    ["failed", "failed", false],
    ["初始completed", "completed", false],
  ] as const) {
    it(`tool_call 初始 status=${name} ${exempt ? "豁免" : "不豁免"}`, async () => {
      const { hub, agentConn, events } = setup({
        promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
      });
      setTurnStallTimeoutMs(60);
      setTurnDeadGraceMs(40);
      try {
        await hub.createSession("/tmp", "s");
        await hub.prompt("s1", `gate-${name}`, { stallMs: 60 });
        await agentConn.client.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "w" } },
        });
        await agentConn.client.notify("session/update", {
          sessionId: "s1",
          update: { sessionUpdate: "tool_call", toolCallId: `tc-${name}`, ...(status !== undefined ? { status } : {}), kind: "execute", title: name },
        });
        if (exempt) {
          await new Promise((r) => setTimeout(r, 160));
          assert.equal(hub.isBusy("s1"), true, "豁免状态应保持 busy");
          await agentConn.client.notify("session/update", {
            sessionId: "s1",
            update: { sessionUpdate: "tool_call_update", toolCallId: `tc-${name}`, status: "completed" },
          });
        }
        await waitFor(() => events.find((e) => e.method === "prompt.error"));
        assert.equal(hub.isBusy("s1"), false);
      } finally {
        setTurnStallTimeoutMs(300_000);
        setTurnDeadGraceMs(300_000);
        hub.close();
        agentConn.close();
      }
    });
  }

  it("cancel 换代后旧 prompt 迟到 settle 被丢弃", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const turnEnds: { sessionId: string; status?: string }[] = [];
    const { hub, agentConn, events } = setup({
      promptHandler: () =>
        new Promise<acp.PromptResponse>((r) => {
          resolvers.push(r);
        }),
      onTurnEnd: (sessionId, _text, status) => turnEnds.push({ sessionId, status }),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await waitFor(() => (resolvers.length >= 1 ? resolvers.length : undefined));
      await hub.cancel("s1");
      assert.deepEqual(
        turnEnds.map((t) => t.status),
        ["interrupted"],
        "cancel 本地收尾的过程状态应为 interrupted 而非 done",
      );
      resolvers[0]!({ stopReason: "end_turn" });
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      assert.equal(
        events.filter((e) => e.method === "prompt.done").length,
        0,
        "取消后的迟到 settle 不得发 prompt.done",
      );
      // 会话可正常进入新回合
      await hub.prompt("s1", "next");
      await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
      resolvers[1]!({ stopReason: "end_turn" });
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 1);
      assert.equal(turnEnds.at(-1)?.status, "done", "正常 settle 的过程状态为 done");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("agent_message_chunk 触发进度回调且传累计文本，thought/tool 不触发", async () => {
    const progress: { sessionId: string; text: string; eventsSeen: number }[] = [];
    const turnEnds: { sessionId: string; text: string }[] = [];
    let finish!: (r: acp.PromptResponse) => void;
    const { agentConn, hub, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
      onTurnProgress: (sessionId, fullText) =>
        progress.push({ sessionId, text: fullText, eventsSeen: events.length }),
      onTurnEnd: (sessionId, text) => turnEnds.push({ sessionId, text }),
    });
    await hub.createSession("/tmp", "s");
    const done = hub.promptOnce("s1", "测试", 0);
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "你好" } },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "，世界" } },
    });
    (hub as unknown as {
      routeUpdate: (p: { sessionId: string; update: unknown }) => void;
    }).routeUpdate({
      sessionId: "s1",
      update: { sessionUpdate: "agent_message", content: { type: "text", text: "最终全文" } },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "内部思考" } },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "tool_call", toolCallId: "tc1", kind: "read", title: "read", status: "in_progress" },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "tool_call_update", toolCallId: "tc1", status: "completed" },
    });
    assert.deepEqual(
      progress.map((p) => p.text),
      ["你好", "你好，世界", "最终全文"],
      "agent_message 覆盖旧累计值",
    );
    assert.ok(progress.every((p) => p.sessionId === "s1"));
    for (const p of progress) {
      const next = events[p.eventsSeen];
      assert.equal(next?.method, "session.update", "进度回调先于事件广播");
    }
    assert.equal(turnEnds.length, 0, "未 finishTurn 不得触发 onTurnEnd");
    finish({ stopReason: "end_turn" });
    const result = await done;
    assert.equal(result.output, "最终全文");
    assert.deepEqual(turnEnds, [{ sessionId: "s1", text: "最终全文" }]);
    hub.close();
    agentConn.close();
  });

  it("permission 仅接受后端提供的 optionId，非法选项不消耗请求", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(false);
    const { agentConn, hub, events } = setup();
    try {
      await hub.createSession("/tmp", "s");
      const respPromise = agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc1", title: "bash" },
          options: [
            { optionId: "allow_once", name: "允许一次", kind: "allow_once" },
            { optionId: "reject_once", name: "拒绝", kind: "reject_once" },
          ],
        },
      );
      const reqEvent = await waitFor(
        () => events.find((e) => e.method === "permission.request"),
      );
      const requestId = (reqEvent.params as { requestId: string }).requestId;

      assert.equal(hub.respondPermission(requestId, ""), false);
      assert.equal(hub.respondPermission(requestId, "自定义任意命令"), false);
      assert.equal(
        hub.respondPermission("nonexistent-request", "allow_once"),
        false,
      );
      assert.equal(
        hub.respondPermission(requestId, "allow_once"),
        true,
        "合法 optionId 正常应答",
      );
      const resp = await respPromise;
      assert.equal(
        (resp.outcome as { optionId: string }).optionId,
        "allow_once",
      );
      assert.equal(
        hub.respondPermission(requestId, "allow_once"),
        false,
        "已应答请求不可重复消费",
      );
      assert.equal(
        hub.respondPermission(requestId, "reject_once"),
        false,
        "过期请求不再接受任何选项",
      );

      const respPromise2 = agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc2", title: "bash" },
          options: [
            { optionId: "", name: "自定义", kind: "allow_once" },
            { optionId: "ok2", name: "允许", kind: "allow_once" },
          ],
        },
      );
      const reqEvent2 = await waitFor(
        () =>
          events.find(
            (e) =>
              e.method === "permission.request" &&
              (e.params as { requestId: string }).requestId !== requestId,
          ),
      );
      const requestId2 = (reqEvent2.params as { requestId: string }).requestId;
      assert.equal(
        hub.respondPermission(requestId2, ""),
        false,
        "后端提供空 optionId 也不允许空白批准",
      );
      assert.equal(
        hub.respondPermission(requestId2, "ok2"),
        true,
        "合法选项仍可应答",
      );
      const resp2 = await respPromise2;
      assert.equal(
        (resp2.outcome as { optionId: string }).optionId,
        "ok2",
      );
    } finally {
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("toolCall 无判别字段（dsh-acp 只发 toolCallId）→ scopeLocked 且无 grantKey；可判别时正常登记", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(false);
    const { agentConn, hub, events } = setup();
    try {
      await hub.createSession("/tmp", "s");
      // dsh-acp 真实形态：toolCall 仅 {toolCallId}，选项为一次性 allow_once/reject_once
      const respPromise = agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "call-1" },
          options: [
            { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject-once", name: "Reject", kind: "reject_once" },
          ],
        },
      );
      const ev = await waitFor(() =>
        events.find((e) => e.method === "decision.request"),
      );
      const p = ev!.params as { scopeLocked?: boolean; grantKey?: string; requestId: string };
      assert.equal(p.scopeLocked, true, "无判别字段时应标记 scopeLocked");
      assert.equal(p.grantKey, undefined, "无判别字段不落 grantKey，防泛化授权");
      assert.equal(hub.respondPermission(p.requestId, "allow-once"), true);
      await respPromise;

      // 可判别 toolCall（kind+title → "execute:bash"）→ grantKey 正常登记，不锁 scope
      events.length = 0;
      const respPromise2 = agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-2", kind: "execute", title: "bash" },
          options: [
            { optionId: "a", name: "Allow", kind: "allow_once" },
            { optionId: "r", name: "Deny", kind: "reject_once" },
          ],
        },
      );
      const ev2 = await waitFor(() =>
        events.find((e) => e.method === "decision.request"),
      );
      const p2 = ev2!.params as { scopeLocked?: boolean; grantKey?: string; requestId: string };
      assert.equal(p2.scopeLocked, undefined);
      assert.equal(p2.grantKey, "execute:bash");
      assert.equal(hub.respondPermission(p2.requestId, "a"), true);
      await respPromise2;
    } finally {
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("hub 合成粒度选项注入矩阵：中性补 always+task，原生 always 只补 task，opaque 降级会话级", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(false);
    const { agentConn, hub, events } = setup();
    try {
      await hub.createSession("/tmp", "s");
      const requestOnce = (toolCall: unknown, options: unknown) =>
        agentConn.client.request(acp.methods.client.session.requestPermission, {
          sessionId: "s1",
          toolCall,
          options,
        } as never);
      const nextCard = async () => {
        const ev = await waitFor(() => events.find((e) => e.method === "decision.request"));
        events.length = 0;
        return ev!.params as { requestId: string; options: { id: string }[] };
      };
      const answer = (p: { requestId: string }, id: string) => hub.respondPermission(p.requestId, id);

      // 1. 粒度中性选项 + 可判别 toolCall → 补 __hub_always_tool__ + __hub_task__
      const r1 = requestOnce(
        { toolCallId: "t1", kind: "execute", title: "bash" },
        [
          { optionId: "yes", name: "Yes", kind: "" },
          { optionId: "no", name: "No", kind: "" },
        ],
      );
      const c1 = await nextCard();
      const ids1 = c1.options.map((o) => o.id);
      assert.ok(ids1.includes("__hub_always_tool__"), "中性选项集应补 per-tool always");
      assert.ok(ids1.includes("__hub_task__"), "中性选项集应补 task");
      assert.ok(!ids1.includes("__hub_always_session__"), "可判别时不应降级会话级");
      answer(c1, "yes");
      await r1;

      // 2. 原生 always 在场 → 不合成 always，但仍补缺失的 task
      const r2 = requestOnce(
        { toolCallId: "t2", kind: "execute", title: "bash" },
        [
          { optionId: "a1", name: "Allow once", kind: "allow_once" },
          { optionId: "a2", name: "Allow always", kind: "allow_always" },
          { optionId: "rj", name: "Reject", kind: "reject_once" },
        ],
      );
      const c2 = await nextCard();
      const ids2 = c2.options.map((o) => o.id);
      assert.ok(!ids2.includes("__hub_always_tool__"), "原生 always 在场时不重复合成");
      assert.ok(ids2.includes("__hub_task__"), "task 粒度缺失仍补");
      answer(c2, "a1");
      await r2;

      // 3. 原生 session 级选项（devin "this session"）→ task 亦不重复合成
      const r3 = requestOnce(
        { toolCallId: "t3", kind: "execute", title: "bash" },
        [
          { optionId: "y", name: "Yes, allow `npm test` (this session)", kind: "" },
          { optionId: "n", name: "No", kind: "" },
        ],
      );
      const c3 = await nextCard();
      const ids3 = c3.options.map((o) => o.id);
      assert.ok(!ids3.includes("__hub_task__"), "原生 session 级选项在场时 task 不重复合成");
      assert.ok(ids3.includes("__hub_always_tool__"), "always 仍缺失应补");
      answer(c3, "y");
      await r3;

      // 4. opaque toolCall（dsh 只发 toolCallId）→ 降级 __hub_always_session__，无 per-tool 合成
      const r4 = requestOnce(
        { toolCallId: "t4" },
        [
          { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject-once", name: "Reject", kind: "reject_once" },
        ],
      );
      const c4 = await nextCard();
      const ids4 = c4.options.map((o) => o.id);
      assert.ok(ids4.includes("__hub_always_session__"), "opaque 应补会话级 always");
      assert.ok(!ids4.includes("__hub_always_tool__"), "opaque 无 per-tool always");
      assert.ok(!ids4.includes("__hub_task__"), "opaque 无 per-tool task");
      answer(c4, "allow-once");
      await r4;
    } finally {
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("会话级通配授权（*）命中：登记后任意请求自动放行", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(false);
    const { agentConn, hub, events } = setup();
    try {
      await hub.createSession("/tmp", "s");
      hub.grantPermission("s1", "*", "always");
      const resp = (await agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-wild" },
          options: [
            { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject-once", name: "Reject", kind: "reject_once" },
          ],
        },
      )) as { outcome: { optionId: string } };
      assert.equal(
        (resp.outcome as { optionId: string }).optionId,
        "allow-once",
        "通配授权命中应自动选 allow",
      );
      const ev = await waitFor(() => events.find((e) => e.method === "decision.request"));
      const p = ev!.params as { auto?: boolean; options: { id: string }[] };
      assert.equal(p.auto, true, "留痕卡应标 auto");
      assert.ok(
        !p.options.some((o) => o.id.startsWith("__hub_")),
        "auto 留痕卡不含合成选项",
      );
    } finally {
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("bypass 自动放行适配中文选项：优先「始终允许」，其次「允许」，绝不选拒绝类", async () => {
    const prevBypass = getPermissionBypass();
    setPermissionBypass(true);
    const { agentConn, hub } = setup();
    try {
      await hub.createSession("/tmp", "s");
      // deepseek 风格中文选项：无 kind 或 kind 为空，label 中文
      const resp = (await agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-zh", title: "read file" },
          options: [
            { optionId: "once", name: "允许一次", kind: "" },
            { optionId: "always", name: "始终允许", kind: "" },
            { optionId: "no", name: "拒绝", kind: "" },
          ],
        },
      )) as { outcome: { optionId: string } };
      assert.equal(
        (resp.outcome as { optionId: string }).optionId,
        "always",
        "bypass 优先选中文「始终允许」",
      );

      const resp2 = (await agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-zh2", title: "read file 2" },
          options: [
            { optionId: "yes", name: "允许", kind: "" },
            { optionId: "no", name: "拒绝", kind: "" },
          ],
        },
      )) as { outcome: { optionId: string } };
      assert.equal(
        (resp2.outcome as { optionId: string }).optionId,
        "yes",
        "无 always 选项时退选中文「允许」",
      );

      // 否定式选项「不允许」含「允许」子串，不得被 allow 匹配误选
      const resp3 = (await agentConn.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: "s1",
          toolCall: { toolCallId: "tc-zh3", title: "read file 3" },
          options: [
            { optionId: "no", name: "不允许", kind: "" },
            { optionId: "yes", name: "允许", kind: "" },
          ],
        },
      )) as { outcome: { optionId: string } };
      assert.equal(
        (resp3.outcome as { optionId: string }).optionId,
        "yes",
        "否定式「不允许」不得被自动放行选中",
      );
    } finally {
      setPermissionBypass(prevBypass);
      hub.close();
      agentConn.close();
    }
  });

  it("bypass 持久化：persistPermissionBypass 落盘用户选择，裸 setPermissionBypass 不写文件", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hub-bypass-"));
    const prevEnv = process.env.HUB_CONFIG_DIR;
    const prevBypass = getPermissionBypass();
    process.env.HUB_CONFIG_DIR = tmp;
    try {
      const prefPath = path.join(tmp, "permission-bypass.json");
      setPermissionBypass(true);
      assert.equal(fs.existsSync(prefPath), false, "内部 setter 不落盘（避免测试/脚本污染用户配置）");
      const { persistPermissionBypass } = await import("./agent.js");
      persistPermissionBypass();
      assert.equal(fs.existsSync(prefPath), true, "RPC 路径持久化落盘");
      const raw = JSON.parse(fs.readFileSync(prefPath, "utf8"));
      assert.equal(raw.bypass, true);
      setPermissionBypass(false);
      persistPermissionBypass();
      assert.equal(JSON.parse(fs.readFileSync(prefPath, "utf8")).bypass, false);
    } finally {
      setPermissionBypass(prevBypass);
      if (prevEnv === undefined) delete process.env.HUB_CONFIG_DIR;
      else process.env.HUB_CONFIG_DIR = prevEnv;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("advertised agent auth 不触发预登录：已认证 agent 两次 session/new 零 authenticate", async () => {
    const { hub, agentConn, authCalls, order } = setup({
      authMethods: [
        { id: "term", name: "Terminal", type: "terminal" } as acp.AuthMethod,
        { id: "devin-browser", name: "Log in with browser", type: "agent" } as acp.AuthMethod,
      ],
    });
    const a = await hub.createSession("/tmp", "a");
    const b = await hub.createSession("/tmp", "b");
    assert.equal(a.sessionId, "s1");
    assert.equal(b.sessionId, "s2");
    assert.equal(authCalls.length, 0);
    assert.equal(order.filter((m) => m === "authenticate").length, 0);
    assert.equal(order.filter((m) => m === "session.new").length, 2);
    hub.close();
    agentConn.close();
  });

  it("auth_required 时按需 authenticate 一次并重试原请求，后续请求不再认证", async () => {
    const { hub, agentConn, authCalls, order, events } = setup({
      authGated: true,
      authMethods: [
        { id: "devin-browser", name: "Log in with browser", type: "agent" } as acp.AuthMethod,
      ],
    });
    const s = await hub.createSession("/tmp", "s");
    assert.equal(s.sessionId, "s1");
    assert.equal(authCalls.length, 1);
    assert.equal(authCalls[0]!.methodId, "devin-browser");
    assert.deepEqual(
      order.filter((m) => m === "session.new" || m === "authenticate"),
      ["session.new", "authenticate", "session.new"],
    );
    assert.ok(
      events.some(
        (e) => e.method === "agent.status" && e.params.status === "authenticating",
      ),
    );
    await hub.createSession("/tmp", "t");
    assert.equal(authCalls.length, 1, "已认证后不得重复 authenticate");
    hub.close();
    agentConn.close();
  });

  it("并发 auth_required 共享同一次 authenticate", async () => {
    const { hub, agentConn, authCalls, order } = setup({
      authGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    const [a, b] = await Promise.all([
      hub.createSession("/tmp", "a"),
      hub.createSession("/tmp", "b"),
    ]);
    assert.notEqual(a.sessionId, b.sessionId);
    assert.equal(authCalls.length, 1, "并发挑战应去重为一次 authenticate");
    assert.equal(order.filter((m) => m === "session.new").length, 4);
    hub.close();
    agentConn.close();
  });

  it("非认证类错误不触发 authenticate", async () => {
    const { hub, agentConn, authCalls } = setup({
      sessionNewError: acp.RequestError.internalError(),
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.createSession("/tmp", "s"));
    assert.equal(authCalls.length, 0);
    hub.close();
    agentConn.close();
  });

  it("advertise env_var/terminal 但已认证时 session/new 直接成功且零 authenticate", async () => {
    const { hub, agentConn, authCalls } = setup({
      authMethods: [
        {
          id: "env",
          name: "Env",
          type: "env_var",
          vars: [{ name: "DEFINITELY_MISSING_HUB_TEST_VAR", value: "" }],
        } as acp.AuthMethod,
        { id: "term", name: "Terminal", type: "terminal" } as acp.AuthMethod,
      ],
    });
    const s = await hub.createSession("/tmp", "s");
    assert.equal(s.sessionId, "s1");
    assert.equal(authCalls.length, 0);
    hub.close();
    agentConn.close();
  });

  it("env_var 缺失且 agent 要求认证时报变量名错误且不调用 authenticate", async () => {
    const { hub, agentConn, authCalls } = setup({
      authGated: true,
      authMethods: [
        {
          id: "env",
          name: "Env",
          type: "env_var",
          vars: [{ name: "DEFINITELY_MISSING_HUB_TEST_VAR", value: "" }],
        } as acp.AuthMethod,
      ],
    });
    await assert.rejects(
      hub.createSession("/tmp", "s"),
      /DEFINITELY_MISSING_HUB_TEST_VAR/,
    );
    assert.equal(authCalls.length, 0, "env_var 方式不得发起 authenticate");
    hub.close();
    agentConn.close();
  });

  it("authenticate 失败时不重试不循环", async () => {
    const { hub, agentConn, authCalls, order } = setup({
      authGated: true,
      failAuthenticate: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.createSession("/tmp", "s"));
    assert.equal(authCalls.length, 1);
    assert.equal(order.filter((m) => m === "session.new").length, 1);
    hub.close();
    agentConn.close();
  });

  it("认证后重试仍 auth_required 时不再二次认证", async () => {
    const { hub, agentConn, authCalls, order } = setup({
      stayGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.createSession("/tmp", "s"));
    assert.equal(authCalls.length, 1);
    assert.equal(order.filter((m) => m === "session.new").length, 2);
    hub.close();
    agentConn.close();
  });

  it("resume 认证失败时上抛错误且不回退 load/重建造成二次弹窗", async () => {
    const { hub, agentConn, authCalls, resumeCalls, loadCalls } = setup({
      authGated: true,
      failAuthenticate: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.resumeSession("hist1", "/tmp", "旧会话"));
    assert.equal(resumeCalls.length, 1);
    assert.equal(loadCalls.length, 0, "登录失败不得回退 load 触发二次认证");
    assert.equal(authCalls.length, 1);
    hub.close();
    agentConn.close();
  });

  it("resume 重试仍 auth_required 时上抛且不回退 load", async () => {
    const { hub, agentConn, authCalls, resumeCalls, loadCalls } = setup({
      stayGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.resumeSession("hist1", "/tmp", "旧会话"));
    assert.equal(resumeCalls.length, 2);
    assert.equal(loadCalls.length, 0);
    assert.equal(authCalls.length, 1);
    hub.close();
    agentConn.close();
  });

  it("认证失败代际内延迟到达的 auth_required 不再弹窗且零重试，后续独立请求可再试", async () => {
    const { hub, agentConn, authCalls, order, deferredResolvers } = setup({
      authGated: true,
      failAuthenticate: true,
      deferAuthErrors: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    const p1 = hub.createSession("/tmp", "a");
    const p2 = hub.createSession("/tmp", "b");
    await waitFor(() => (deferredResolvers.length === 2 ? true : undefined));
    deferredResolvers[0]!();
    await assert.rejects(p1);
    deferredResolvers[1]!();
    await assert.rejects(p2);
    assert.equal(authCalls.length, 1, "失败代际内不得再次 authenticate");
    assert.equal(
      order.filter((m) => m === "session.new").length,
      2,
      "认证失败后不得重试已发请求",
    );
    const p3 = hub.createSession("/tmp", "c");
    await waitFor(() => (deferredResolvers.length === 3 ? true : undefined));
    deferredResolvers[2]!();
    await assert.rejects(p3);
    assert.equal(authCalls.length, 2, "后续独立请求允许再次尝试认证");
    hub.close();
    agentConn.close();
  });

  it("load 认证失败时上抛且不重试 load、不走重建", async () => {
    const { hub, agentConn, authCalls, resumeCalls, loadCalls, order } = setup({
      resumeError: acp.RequestError.methodNotFound("session/resume"),
      loadAuthGated: true,
      failAuthenticate: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.resumeSession("hist1", "/tmp", "旧会话"));
    assert.equal(resumeCalls.length, 1);
    assert.equal(loadCalls.length, 1, "load 认证失败不得重试");
    assert.equal(authCalls.length, 1);
    assert.equal(
      order.filter((m) => m === "session.new").length,
      0,
      "不得进入 createSession 重建路径",
    );
    hub.close();
    agentConn.close();
  });

  it("load 重试仍 auth_required 时上抛且 load 恰为两次", async () => {
    const { hub, agentConn, authCalls, resumeCalls, loadCalls, order } = setup({
      resumeError: acp.RequestError.methodNotFound("session/resume"),
      loadStayGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.resumeSession("hist1", "/tmp", "旧会话"));
    assert.equal(resumeCalls.length, 1);
    assert.equal(loadCalls.length, 2, "auth 成功后仅重试一次");
    assert.equal(authCalls.length, 1);
    assert.equal(order.filter((m) => m === "session.new").length, 0);
    hub.close();
    agentConn.close();
  });

  it("认证失败时补发 auth-required 状态且不泄漏后端错误详情", async () => {
    const { hub, agentConn, events } = setup({
      authGated: true,
      failAuthenticate: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await assert.rejects(hub.createSession("/tmp", "s"));
    const seq = events
      .filter((e) => e.method === "agent.status")
      .map((e) => (e as { params: { status: string; detail?: string } }).params);
    assert.deepEqual(
      seq.map((s) => s.status),
      ["starting", "ready", "authenticating", "auth-required"],
    );
    assert.equal(seq.at(-1)!.detail, undefined);
    hub.close();
    agentConn.close();
  });

  it("按需认证成功后补发 agent.status ready", async () => {
    const { hub, agentConn, events } = setup({
      authGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    await hub.createSession("/tmp", "s");
    const seq = events
      .filter((e) => e.method === "agent.status")
      .map((e) => (e as { params: { status: string } }).params.status);
    assert.deepEqual(seq, ["starting", "ready", "authenticating", "ready"]);
    hub.close();
    agentConn.close();
  });

  it("DEVIN_API_KEY 仅本地 devin 注入 _meta，ACP_API_KEY 对所有 agent 生效", async () => {
    const savedDevin = process.env.DEVIN_API_KEY;
    const savedAcp = process.env.ACP_API_KEY;
    process.env.DEVIN_API_KEY = "FAKE_TEST_DEVIN_KEY";
    delete process.env.ACP_API_KEY;
    const metaOf = (calls: acp.AuthenticateRequest[]) =>
      (calls[0] as { _meta?: { api_key?: unknown } } | undefined)?._meta?.api_key;
    try {
      const local = setup({
        authGated: true,
        localDevinAuth: true,
        authMethods: [
          { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
        ],
      });
      await local.hub.createSession("/tmp", "s");
      assert.equal(local.authCalls.length, 1);
      assert.equal(
        metaOf(local.authCalls) === process.env.DEVIN_API_KEY,
        true,
        "本地 devin 应注入 DEVIN_API_KEY",
      );
      local.hub.close();
      local.agentConn.close();

      const remote = setup({
        authGated: true,
        authMethods: [
          { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
        ],
      });
      await remote.hub.createSession("/tmp", "s");
      assert.equal(remote.authCalls.length, 1);
      assert.equal(
        metaOf(remote.authCalls),
        undefined,
        "非本地 devin 不得注入 DEVIN_API_KEY",
      );
      remote.hub.close();
      remote.agentConn.close();

      process.env.ACP_API_KEY = "FAKE_TEST_ACP_KEY";
      const remote2 = setup({
        authGated: true,
        authMethods: [
          { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
        ],
      });
      await remote2.hub.createSession("/tmp", "s");
      assert.equal(remote2.authCalls.length, 1);
      assert.equal(
        metaOf(remote2.authCalls) === process.env.ACP_API_KEY,
        true,
        "ACP_API_KEY 对任意 agent 生效",
      );
      remote2.hub.close();
      remote2.agentConn.close();
    } finally {
      if (savedDevin !== undefined) process.env.DEVIN_API_KEY = savedDevin;
      else delete process.env.DEVIN_API_KEY;
      if (savedAcp !== undefined) process.env.ACP_API_KEY = savedAcp;
      else delete process.env.ACP_API_KEY;
    }
  });

  it("initialize 失败后 ensureStarted fail fast 且不重复建立连接", async () => {
    const { hub, agentConn, order } = setup({
      initializeError: acp.RequestError.internalError(),
    });
    await assert.rejects(hub.createSession("/tmp", "a"));
    await assert.rejects(hub.createSession("/tmp", "b"));
    assert.equal(
      order.filter((m) => m === "initialize").length,
      1,
      "失败实例不得再次调用 start/connect",
    );
    hub.close();
    agentConn.close();
  });

  it("resume 认证成功后重试成功且不走 load", async () => {
    const { hub, agentConn, authCalls, resumeCalls, loadCalls } = setup({
      authGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
    });
    const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok, true);
    assert.equal(resumeCalls.length, 2);
    assert.equal(loadCalls.length, 0);
    assert.equal(authCalls.length, 1);
    hub.close();
    agentConn.close();
  });

  it("resume 普通失败仍保留 session/load 回退", async () => {
    const { hub, agentConn, resumeCalls, loadCalls } = setup({
      resumeError: acp.RequestError.methodNotFound("session/resume"),
    });
    const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok, true);
    assert.equal(resumeCalls.length, 1);
    assert.equal(loadCalls.length, 1);
    hub.close();
    agentConn.close();
  });

  it("session/resume -32601 后置 resumeUnsupported，后续 resumeSession 直走 load", async () => {
    const { hub, agentConn, resumeCalls, loadCalls } = setup({
      resumeError: acp.RequestError.methodNotFound("session/resume"),
    });
    const ok1 = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok1, true);
    assert.equal(resumeCalls.length, 1, "首次仍尝试 session/resume");
    assert.equal(loadCalls.length, 1, "首次回退 session/load");
    const ok2 = await hub.resumeSession("hist2", "/tmp", "旧会话2");
    assert.equal(ok2, true);
    assert.equal(resumeCalls.length, 1, "-32601 后不再发 session/resume");
    assert.equal(loadCalls.length, 2, "后续直接 session/load");
    hub.close();
    agentConn.close();
  });

  it("非 -32601 resume 失败不置 resumeUnsupported，仍重试 resume", async () => {
    const { hub, agentConn, resumeCalls, loadCalls } = setup({
      resumeError: acp.RequestError.internalError(),
    });
    const ok1 = await hub.resumeSession("hist1", "/tmp", "旧会话");
    assert.equal(ok1, true);
    assert.equal(resumeCalls.length, 1);
    assert.equal(loadCalls.length, 1);
    const ok2 = await hub.resumeSession("hist2", "/tmp", "旧会话2");
    assert.equal(ok2, true);
    assert.equal(resumeCalls.length, 2, "非 32601 不置标记，仍尝试 session/resume");
    assert.equal(loadCalls.length, 2);
    hub.close();
    agentConn.close();
  });

  it("fork 在 auth_required 后按需认证并重试成功", async () => {
    const { hub, agentConn, authCalls, forkCalls } = setup({
      authGated: true,
      authMethods: [
        { id: "devin-browser", name: "login", type: "agent" } as acp.AuthMethod,
      ],
      agentCapabilities: {
        sessionCapabilities: { fork: {} },
      } as acp.AgentCapabilities,
    });
    const c = await hub.cloneSession("s1", "/tmp", "副本");
    assert.equal(c.sessionId, "s2");
    assert.equal(forkCalls.length, 2);
    assert.equal(authCalls.length, 1);
    await hub.createSession("/tmp", "s");
    assert.equal(authCalls.length, 1, "认证后新会话不得再次弹窗");
    hub.close();
    agentConn.close();
  });

  it("usage_update 合法值写入缓存并发 session.usage，非法值不覆盖", async () => {
    const { agentConn, hub, events } = setup();
    await hub.createSession("/tmp", "s");

    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: {
        sessionUpdate: "usage_update",
        used: 100,
        size: 200,
        cost: { amount: 0.5, currency: "USD" },
      },
    });
    await waitFor(() => events.find((e) => e.method === "session.usage"));
    const usage = hub.getContextUsage("s1");
    assert.deepEqual(usage, {
      used: 100,
      size: 200,
      cost: { amount: 0.5, currency: "USD" },
    });
    usage!.cost!.amount = 999;
    assert.equal(hub.getContextUsage("s1")!.cost!.amount, 0.5);

    const usageEvents = () => events.filter((e) => e.method === "session.usage").length;
    assert.equal(usageEvents(), 1);
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "usage_update", used: 150 },
    });
    await agentConn.client.notify("session/update", {
      sessionId: "s1",
      update: { sessionUpdate: "usage_update", used: -1, size: 300 },
    });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(usageEvents(), 1);
    assert.deepEqual(hub.getContextUsage("s1"), {
      used: 100,
      size: 200,
      cost: { amount: 0.5, currency: "USD" },
    });
    hub.close();
    agentConn.close();
  });

  it("cloneSession 在 agent 声明 fork capability 时使用 session/fork", async () => {
    const { agentConn, hub, forkCalls, order } = setup({
      agentCapabilities: {
        sessionCapabilities: { fork: {} },
      } as acp.AgentCapabilities,
    });
    await hub.createSession("/tmp", "s");
    const cloned = await hub.cloneSession("s1", "/tmp", "副本");
    assert.equal(forkCalls.length, 1);
    assert.equal(forkCalls[0]!.sessionId, "s1");
    assert.equal(forkCalls[0]!.cwd, "/tmp");
    assert.deepEqual(forkCalls[0]!.mcpServers, []);
    assert.equal(cloned.sessionId, "s2");
    assert.equal(cloned.name, "副本");
    assert.equal(cloned.contextCloned, true);
    assert.equal(order.filter((m) => m === "session.new").length, 1);
    hub.renameSession("s2", "副本-renamed");
    hub.close();
    agentConn.close();
  });

  it("cloneSession 在 agent 不支持 fork 时降级为新建会话", async () => {
    const { agentConn, hub, forkCalls, order } = setup();
    await hub.createSession("/tmp", "s");
    const cloned = await hub.cloneSession("s1", "/tmp", "副本");
    assert.equal(forkCalls.length, 0);
    assert.equal(order.filter((m) => m === "session.new").length, 2);
    assert.equal(cloned.contextCloned, false);
    assert.equal(cloned.sessionId, "s2");
    hub.renameSession("s2", "副本-renamed");
    hub.close();
    agentConn.close();
  });

  it("configOptions 按 session 隔离，setConfigOption 只更新目标会话", async () => {
    const { agentConn, hub, setConfigCalls } = setup();
    await hub.createSession("/tmp", "a");
    await hub.createSession("/tmp", "b");
    const optOf = (sid: string) =>
      (hub.getConfigOptions(sid) as { currentValue?: string }[] | null)?.[0]?.currentValue;
    assert.equal(optOf("s1"), "high");
    assert.equal(optOf("s2"), "high");

    await hub.setConfigOption("s1", "thought_level", "max");
    assert.equal(setConfigCalls.length, 1);
    assert.equal(setConfigCalls[0]!.sessionId, "s1");
    assert.equal(optOf("s1"), "max");
    assert.equal(optOf("s2"), "high");
    assert.equal(hub.getConfigOptions("unknown-session"), null);
    hub.close();
    agentConn.close();
  });

  it("config_option_update 通知更新对应 session 的 configOptions", async () => {
    const { agentConn, hub } = setup();
    await hub.createSession("/tmp", "a");
    await hub.createSession("/tmp", "b");
    await agentConn.client.notify(acp.methods.client.session.update, {
      sessionId: "s1",
      update: {
        sessionUpdate: "config_option_update",
        configOptions: [
          { id: "mode", name: "Session Mode", type: "select", currentValue: "plan", options: [] },
        ],
      },
    });
    await waitFor(() => {
      const opts = hub.getConfigOptions("s1") as { id?: string }[] | null;
      return opts?.[0]?.id === "mode" ? true : undefined;
    });
    const s2Opts = hub.getConfigOptions("s2") as { id?: string }[] | null;
    assert.equal(s2Opts?.[0]?.id, "thought_level");
    hub.close();
    agentConn.close();
  });

  it("initialize 声明 session.configOptions boolean 能力", async () => {
    const { hub, agentConn, seenClientCapabilities } = setup();
    await hub.createSession("/tmp", "s");
    const caps = seenClientCapabilities[0] as {
      session?: { configOptions?: { boolean?: unknown } };
      elicitation?: { form?: unknown };
    };
    assert.ok(caps?.session?.configOptions, "session.configOptions capability missing");
    assert.ok(caps.session.configOptions.boolean !== undefined);
    assert.ok(caps.elicitation?.form !== undefined);
    hub.close();
    agentConn.close();
  });

  it("prompt.done 宽限窗：响应后到达的尾部 update 计入定稿文本", async () => {
    let finish!: (r: acp.PromptResponse) => void;
    const turnEnds: { sessionId: string; text: string; status?: string }[] = [];
    const { agentConn, hub, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
      onTurnEnd: (sessionId, text, status) => turnEnds.push({ sessionId, text, status }),
    });
    setTurnSettleGraceMs(60);
    try {
      await hub.createSession("/tmp", "s");
      const done = hub.promptOnce("s1", "hi", 0);
      await waitFor(() => (typeof finish === "function" ? true : undefined));
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "前半" } },
      });
      // prompt 响应先到（dsh-acp whenIdle 结算不等待尾部通知写盘）
      finish({ stopReason: "end_turn" });
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      assert.equal(
        events.filter((e) => e.method === "prompt.done").length,
        0,
        "宽限窗内不得提前定稿",
      );
      assert.equal(hub.isStoppable("s1"), true, "宽限窗内仍可 cancel");
      // 尾部 update 在宽限窗内到达：仍累积进 turnText 并照常广播
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "尾巴" } },
      });
      const result = await done;
      assert.equal(result.output, "前半尾巴", "宽限窗内的尾部增量必须计入定稿");
      assert.deepEqual(turnEnds, [{ sessionId: "s1", text: "前半尾巴", status: "done" }]);
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 1);
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });

  it("prompt.done 宽限窗外迟到的 update 按僵尸流量丢弃", async () => {
    let finish!: (r: acp.PromptResponse) => void;
    const { agentConn, hub, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
    });
    setTurnSettleGraceMs(40);
    try {
      await hub.createSession("/tmp", "s");
      const done = hub.promptOnce("s1", "hi", 0);
      await waitFor(() => (typeof finish === "function" ? true : undefined));
      finish({ stopReason: "end_turn" });
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      const result = await done;
      assert.equal(result.output, "");
      // 定稿后迟到的残片：不再广播 session.update，更不得影响后续回合
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "迟到" } },
      });
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      const updates = events
        .filter((e) => e.method === "session.update")
        .map((e) => JSON.stringify((e.params as { update?: unknown }).update));
      assert.equal(updates.some((u) => u.includes("迟到")), false);
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 1);
      assert.equal(hub.isBusy("s1"), false);
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });

  it("宽限窗内 cancel：待定 finish 作废，按 interrupted 原路径收尾", async () => {
    let finish!: (r: acp.PromptResponse) => void;
    const turnEnds: { sessionId: string; status?: string }[] = [];
    const { agentConn, hub, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
      onTurnEnd: (sessionId, _text, status) => turnEnds.push({ sessionId, status }),
    });
    setTurnSettleGraceMs(500);
    try {
      await hub.createSession("/tmp", "s");
      const p = hub.promptOnce("s1", "hi", 0);
      await waitFor(() => (typeof finish === "function" ? true : undefined));
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "部分" } },
      });
      finish({ stopReason: "end_turn" });
      const rej = assert.rejects(p, /cancelled/);
      await hub.cancel("s1");
      await rej;
      assert.deepEqual(turnEnds.map((t) => t.status), ["interrupted"]);
      // 原定的宽限到期点已过，仍不得补发 prompt.done
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 0);
      assert.equal(hub.isBusy("s1"), false);
      assert.equal(hub.isStoppable("s1"), false);
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });

  it("宽限窗内新 prompt：先定稿旧回合再开新回合，done 先于新请求", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const turnEnds: { sessionId: string; text: string; status?: string }[] = [];
    const { agentConn, hub, events, prompts } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { resolvers.push(r); }),
      onTurnEnd: (sessionId, text, status) => turnEnds.push({ sessionId, text, status }),
    });
    setTurnSettleGraceMs(500);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "A文本" } },
      });
      await waitFor(() => (resolvers.length >= 1 ? resolvers.length : undefined));
      resolvers[0]!({ stopReason: "end_turn" });
      // 响应 .then 微任务跑完后 pendingSettle 建立：isBusy=false 且仍可 cancel
      await waitFor(() => (!hub.isBusy("s1") && hub.isStoppable("s1") ? true : undefined));
      // 新 prompt 到来：同步定稿旧回合（stale 判定仍在 finish 时刻由房史游标完成）
      await hub.prompt("s1", "second");
      assert.equal(
        events.filter((e) => e.method === "prompt.done").length,
        1,
        "旧回合必须先定稿再开新回合",
      );
      assert.deepEqual(turnEnds, [{ sessionId: "s1", text: "A文本", status: "done" }]);
      await waitFor(() => (prompts.length >= 2 ? true : undefined));
      assert.equal(hub.isBusy("s1"), true, "新回合在途");
      await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
      resolvers[1]!({ stopReason: "end_turn" });
      await waitFor(() =>
        events.filter((e) => e.method === "prompt.done").length >= 2 ? true : undefined,
      );
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 2);
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });

  it("宽限窗内断连：响应已到的回合按 done 定稿而非 prompt.error", async () => {
    let finish!: (r: acp.PromptResponse) => void;
    const { agentConn, hub, events, pipes } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
    });
    setTurnSettleGraceMs(500);
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "hi");
      await agentConn.client.notify("session/update", {
        sessionId: "s1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "部分" } },
      });
      finish({ stopReason: "end_turn" });
      // 等响应回环送达并建立 pendingSettle（isBusy=false + isStoppable=true）
      await waitFor(() => (!hub.isBusy("s1") && hub.isStoppable("s1") ? true : undefined));
      await pipes.a2c.writable.close();
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      const done = events.find((e) => e.method === "prompt.done");
      if (done?.method !== "prompt.done") throw new Error("unreachable");
      assert.equal(done.params.internalOutput, "部分");
      assert.equal(events.filter((e) => e.method === "prompt.error").length, 0);
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });

  it("宽限窗 <=0 时退化为立即定稿（兼容旧行为）", async () => {
    let finish!: (r: acp.PromptResponse) => void;
    const { agentConn, hub, events } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>((r) => { finish = r; }),
    });
    setTurnSettleGraceMs(0);
    try {
      await hub.createSession("/tmp", "s");
      const done = hub.promptOnce("s1", "hi", 0);
      await waitFor(() => (typeof finish === "function" ? true : undefined));
      finish({ stopReason: "end_turn" });
      const result = await done;
      assert.equal(result.output, "");
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
    } finally {
      setTurnSettleGraceMs(100);
      hub.close();
      agentConn.close();
    }
  });


  it("busy 入队 → finishTurn 后 drain 合并为单 turn", async () => {
    const received: string[] = [];
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const { hub, events } = setup({
      promptHandler: (params) => {
        received.push(
          ((params.prompt ?? []) as Array<{ text?: string }>)
            .map((b) => b.text ?? "").join(""),
        );
        return new Promise<acp.PromptResponse>((r) => { resolvers.push(r); });
      },
    });
    await hub.createSession("/tmp", "s");
    await hub.prompt("s1", "first");
    await waitFor(() => (resolvers.length >= 1 ? resolvers.length : undefined));
    assert.equal(hub.isBusy("s1"), true);
    // busy 时两条后续入队而非抛错
    await hub.prompt("s1", "follow A");
    await hub.prompt("s1", "follow B");
    assert.equal(hub.isBusy("s1"), true, "入队不打断运行中回合");
    assert.equal(resolvers.length, 1, "入队未立即外发");
    resolvers[0]!({ stopReason: "end_turn" });
    await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
    assert.equal(received[1], "follow A\n\nfollow B", "drain 合并为单 prompt");
    resolvers[1]!({ stopReason: "end_turn" });
    await waitFor(
      () => (events.filter((e) => e.method === "prompt.done").length >= 2 ? true : undefined),
      3000,
    );
  });

  it("队列上限 5：溢出丢弃并告警", async () => {
    const resolvers: ((r: acp.PromptResponse) => void)[] = [];
    const received: string[] = [];
    const { hub } = setup({
      promptHandler: (params) => {
        received.push(((params.prompt ?? []) as Array<{ text?: string }>).map((b) => b.text ?? "").join(""));
        return new Promise<acp.PromptResponse>((r) => { resolvers.push(r); });
      },
    });
    await hub.createSession("/tmp", "s");
    await hub.prompt("s1", "first");
    await waitFor(() => (resolvers.length >= 1 ? resolvers.length : undefined));
    for (let i = 0; i < 7; i++) await hub.prompt("s1", `extra ${i}`);
    resolvers[0]!({ stopReason: "end_turn" });
    await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
    const drained = received[1]!.split("\n\n");
    assert.equal(drained.length, 5, "仅前 5 条入队，溢出 2 条丢弃");
    resolvers[1]!({ stopReason: "end_turn" });
  });

  it("mid-turn 插话：busy 时直发 session/prompt 不排队，双 resolve 后单次 prompt.done", async () => {
    const resolvers: Array<(r: acp.PromptResponse) => void> = [];
    const { hub, agentConn, events, prompts } = setup({
      agentCapabilities: { _meta: { "cognition.ai/midTurnPrompts": true } } as acp.AgentCapabilities,
      promptHandler: () => new Promise<acp.PromptResponse>((r) => resolvers.push(r)),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await waitFor(() => (resolvers.length >= 1 ? resolvers.length : undefined));
      await hub.promptContent("s1", [{ type: "text", text: "steer" }]);
      await waitFor(() => (resolvers.length >= 2 ? resolvers.length : undefined));
      assert.equal(prompts.length, 2, "steer 应立即发第 2 个 session/prompt");
      assert.ok(events.some((e) => e.method === "session.notice" && String((e.params as { message?: unknown }).message).includes("插话")), "应发插话提示");
      assert.equal(events.filter((e) => e.method === "session.notice" && String((e.params as { message?: unknown }).message).includes("排队")).length, 0, "不应走排队");
      resolvers[0]!({ stopReason: "end_turn" } as acp.PromptResponse);
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 0, "steer 未 settle 前不应 prompt.done");
      resolvers[1]!({ stopReason: "end_turn" } as acp.PromptResponse);
      await waitFor(() => events.find((e) => e.method === "prompt.done"));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 1, "恰好一次 turn end");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("mid-turn steer 跨回合迟 resolve：旧 stopReason 不污染新回合兜底", async () => {
    const resolvers: Array<{ resolve: (r: acp.PromptResponse) => void; reject: (e: Error) => void }> = [];
    const { hub, agentConn, events } = setup({
      agentCapabilities: { _meta: { "cognition.ai/midTurnPrompts": true } } as acp.AgentCapabilities,
      promptHandler: () => new Promise<acp.PromptResponse>((resolve, reject) => resolvers.push({ resolve, reject })),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await waitFor(() => (resolvers.length >= 1 ? true : undefined));
      await hub.promptContent("s1", [{ type: "text", text: "steer" }]);
      await waitFor(() => (resolvers.length >= 2 ? true : undefined));
      await hub.cancel("s1");
      await hub.prompt("s1", "second");
      await waitFor(() => (resolvers.length >= 3 ? true : undefined));
      // 旧回合 steer 在新回合期间迟 resolve——其 stopReason 属旧回合，不得被新回合引用
      resolvers[1]!.resolve({ stopReason: "end_turn" } as acp.PromptResponse);
      await new Promise((r) => setTimeout(r, 20));
      resolvers[2]!.reject(new Error("turn boom"));
      await waitFor(() => events.find((e) => e.method === "prompt.error"));
      assert.equal(events.filter((e) => e.method === "prompt.done").length, 0, "旧 steerSr 不得被新回合用作定稿");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("mid-turn 插话被拒 → 回退 followUp 队列", async () => {
    let call = 0;
    const { hub, agentConn, events } = setup({
      agentCapabilities: { _meta: { "cognition.ai/midTurnPrompts": true } } as acp.AgentCapabilities,
      promptHandler: () => {
        call++;
        if (call === 1) return new Promise<acp.PromptResponse>(() => {});
        return Promise.reject(new Error("steer rejected"));
      },
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await hub.promptContent("s1", [{ type: "text", text: "steer" }]);
      await waitFor(() => events.find((e) => e.method === "session.notice" && String((e.params as { message?: unknown }).message).includes("排队")));
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("mid-turn 插话被拒回退：notice 诚实报插话未送达，不再双提示", async () => {
    let call = 0;
    const { hub, agentConn, events } = setup({
      agentCapabilities: { _meta: { "cognition.ai/midTurnPrompts": true } } as acp.AgentCapabilities,
      promptHandler: () => {
        call++;
        if (call === 1) return new Promise<acp.PromptResponse>(() => {});
        return Promise.reject(new Error("steer rejected"));
      },
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await hub.promptContent("s1", [{ type: "text", text: "steer" }]);
      await waitFor(() => events.find((e) => e.method === "session.notice" && String((e.params as { message?: unknown }).message).includes("排队")));
      const notices = events
        .filter((e) => e.method === "session.notice")
        .map((e) => String((e.params as { message?: unknown }).message));
      assert.ok(notices.some((m) => m.includes("插话未送达")), `回退提示应说明插话未送达: ${JSON.stringify(notices)}`);
      assert.equal(notices.filter((m) => m.includes("成员忙碌")).length, 0, "转排队后不应再报成员忙碌");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("mid-turn 插话被拒且队列已满：notice 不谎称已转排队", async () => {
    const { hub, agentConn, events } = setup({
      agentCapabilities: { _meta: { "cognition.ai/midTurnPrompts": true } } as acp.AgentCapabilities,
      promptHandler: (() => {
        let call = 0;
        return () => (++call === 1 ? new Promise<acp.PromptResponse>(() => {}) : Promise.reject(new Error("steer rejected")));
      })(),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      for (let i = 0; i < 6; i++) {
        await hub.promptContent("s1", [{ type: "text", text: `steer-${i}` }]);
      }
      await waitFor(() => {
        const last = events.filter((e) => e.method === "session.notice").at(-1);
        return last && String((last.params as { message?: unknown }).message).includes("已满") ? true : undefined;
      });
      const notices = events
        .filter((e) => e.method === "session.notice")
        .map((e) => String((e.params as { message?: unknown }).message));
      const dropped = notices.at(-1)!;
      assert.ok(dropped.includes("插话未送达"), `满队列丢弃提示应说明插话未送达: ${dropped}`);
      assert.ok(dropped.includes("已满") && dropped.includes("丢弃"), `满队列提示应说明已满丢弃: ${dropped}`);
      assert.ok(!dropped.includes("已转排队"), `丢弃不应谎称已转排队: ${dropped}`);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("无 midTurnPrompts 能力 → busy 仍走 followUp 队列", async () => {
    const { hub, agentConn, events, prompts } = setup({
      promptHandler: () => new Promise<acp.PromptResponse>(() => {}),
    });
    try {
      await hub.createSession("/tmp", "s");
      await hub.prompt("s1", "first");
      await waitFor(() => (prompts.length >= 1 ? true : undefined));
      await hub.promptContent("s1", [{ type: "text", text: "second" }]);
      await waitFor(() => events.find((e) => e.method === "session.notice"));
      assert.equal(prompts.length, 1, "无能力不应发第 2 个 session/prompt");
      assert.ok(events.some((e) => e.method === "session.notice" && String((e.params as { message?: unknown }).message).includes("排队")));
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("localDevinAuth + agent authMethod → initialize 后不 eager authenticate（复用 CLI 持久登录态）", async () => {
    const { hub, agentConn, order, authCalls } = setup({
      localDevinAuth: true,
      authMethods: [{ id: "m1", name: "devin", type: "agent" } as acp.AuthMethod],
    });
    try {
      await hub.ensureStarted();
      await new Promise((r) => setTimeout(r, 40));
      // devin CLI 自身复用持久化登录态；eager authenticate 会在凭证有效时也弹出浏览器登录页，
      // 统一走懒认证（auth_required 按需触发，见上文 authGated 系列测试）
      assert.equal(authCalls.length, 0, "initialize 后不应触发 authenticate");
      assert.equal(order.includes("authenticate"), false);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("懒认证协调：auth 进行中的并发 session/load 等待且不重复 authenticate", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { hub, agentConn, authCalls, loadCalls } = setup({
      localDevinAuth: true,
      authGate: gate,
      authMethods: [{ id: "m1", name: "devin", type: "agent" } as acp.AuthMethod],
      loadAuthGated: true,
      resumeError: new Error("resume unsupported"),
    });
    try {
      await hub.ensureStarted();
      // 懒路径：load 首试即遇 auth_required → 触发 authenticate（被 gate 挂起）
      const loadP = hub.resumeSession("sX", "/tmp", "sx").catch((e) => e);
      await waitFor(() => (authCalls.length >= 1 ? true : undefined));
      const midCount = authCalls.length;
      release();
      await loadP;
      assert.equal(authCalls.length, midCount, "并发/重试不重复 authenticate");
      assert.ok(loadCalls.length >= 2, "auth 完成后重试原 load 请求");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("非 devin agent（localDevinAuth=false）→ 无 eager authenticate", async () => {
    const { hub, agentConn, order } = setup({
      authMethods: [{ id: "m1", name: "agent", type: "agent" } as acp.AuthMethod],
    });
    try {
      await hub.ensureStarted();
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(order.includes("authenticate"), false, "非 devin 不应 eager auth");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("session/close：有能力时 dropSession 发 session/close，无能力不发", async () => {
    const withCap = setup({
      agentCapabilities: { sessionCapabilities: { close: {} } } as unknown as acp.AgentCapabilities,
    });
    try {
      await withCap.hub.createSession("/tmp", "s");
      withCap.hub.dropSession("s1");
      await waitFor(() => (withCap.closeCalls.length >= 1 ? true : undefined));
      assert.equal(withCap.closeCalls.length, 1);
    } finally {
      withCap.hub.close();
      withCap.agentConn.close();
    }
    const noCap = setup({});
    try {
      await noCap.hub.createSession("/tmp", "s");
      noCap.hub.dropSession("s1");
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(noCap.closeCalls.length, 0, "无 close 能力不应发 session/close");
    } finally {
      noCap.hub.close();
      noCap.agentConn.close();
    }
  });

  it("caps：未协商时返回静态种子副本（离线兜底路径）", async () => {
    const { hub, agentConn } = setup({
      capsBase: { resume: true, quota: true, auth: "agentAuth" },
    });
    try {
      assert.deepEqual(hub.caps(), { resume: true, quota: true, auth: "agentAuth" });
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：无静态种子时未协商返回空对象", async () => {
    const { hub, agentConn } = setup();
    try {
      assert.deepEqual(hub.caps(), {});
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：initialize 实测覆盖静态声明，probe 为主", async () => {
    const { hub, agentConn } = setup({
      capsBase: { fork: false, quota: true },
      agentCapabilities: {
        promptCapabilities: { image: true, embeddedContext: false },
        sessionCapabilities: { fork: {}, close: {} },
        _meta: { "cognition.ai/midTurnPrompts": true },
      } as unknown as acp.AgentCapabilities,
      initMeta: {
        steering: { supported: true },
      },
    });
    try {
      await hub.createSession("/tmp", "s");
      const caps = hub.caps();
      assert.equal(caps.fork, true, "probe fork=true 覆盖静态 false");
      assert.equal(caps.image, true);
      assert.equal(caps.embeddedContext, false);
      assert.equal(caps.close, true);
      assert.equal(caps.midTurn, true);
      assert.equal(caps.steer, true);
      assert.equal(caps.quota, true, "无 probe 字段保留静态种子值");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：initialize 未声明的能力实测为 false，覆盖静态 true", async () => {
    const { hub, agentConn } = setup({
      capsBase: { fork: true, steer: true },
    });
    try {
      await hub.createSession("/tmp", "s");
      const caps = hub.caps();
      assert.equal(caps.fork, false, "initialize 未声明 fork → 实测 false 覆盖静态 true");
      assert.equal(caps.steer, false);
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：resume -32601 单向锁存，静态 resume:true 被收窄", async () => {
    const { hub, agentConn } = setup({
      capsBase: { resume: true },
      resumeError: acp.RequestError.methodNotFound("session/resume"),
    });
    try {
      const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
      assert.equal(ok, true);
      assert.equal(hub.caps().resume, false, "resumeUnsupported 锁存后 caps.resume=false");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：session/resume 成功正向放宽静态 resume:false", async () => {
    const { hub, agentConn } = setup({
      capsBase: { resume: false },
    });
    try {
      const ok = await hub.resumeSession("hist1", "/tmp", "旧会话");
      assert.equal(ok, true);
      assert.equal(hub.caps().resume, true, "resume 实测成功放宽静态 false");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("caps：缺字段不输出——客户端可区分未知与不支持", async () => {
    const { hub, agentConn } = setup({ capsBase: { quota: true } });
    try {
      await hub.createSession("/tmp", "s");
      const caps = hub.caps();
      assert.equal(caps.quota, true);
      assert.equal(caps.resume, undefined, "无静态声明且无实测 → 字段缺省");
      assert.equal(caps.toolCall, undefined);
      assert.equal("resume" in caps, false, "缺省字段不占位，宽容回退判定靠 undefined");
    } finally {
      hub.close();
      agentConn.close();
    }
  });

  it("capsForType：deepseek 返回证据静态表（含过程 toolCall 上报），未知类型返回 undefined", () => {
    assert.deepEqual(capsForType("deepseek"), {
      resume: false,
      configOptions: true,
      toolCall: true,
      quota: false,
      auth: "apiKeyEnv",
    });
    assert.equal(capsForType("devin")?.quota, true);
    assert.equal(capsForType("goose")?.resume, true);
    assert.equal(capsForType("goose")?.toolCall, true);
    assert.equal(capsForType("custom"), undefined);
    assert.equal(capsForType("never-heard-of"), undefined);
  });

});
