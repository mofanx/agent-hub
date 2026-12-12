import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const ts = require("typescript") as any;
const source = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);

function functionSource(name: string): string {
  return ast.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === name).getText(ast);
}

function fixture(options: { turnRoomId?: string | undefined } = {}) {
  const done: unknown[] = [], writes: unknown[][] = [], sent: unknown[] = [];
  let roomDriverCalls = 0;
  const sandbox: any = {
    module: { exports: {} },
    sessionMetas: new Map([["s1", { name: "worker" }]]),
    turnStarts: new Map(), turnEnds: new Map(), turnDrafts: new Map(),
    flushTurnProcess: () => {}, dropTurnDraft: () => {}, markTurnStart: () => {},
    // h1：物化钩子非本测试关注面——沙盒内 noop 桩（真实行为由 mission-materializer.test.ts 钉死）
    kickMissionMaterialize: () => {},
    displayNameFor: () => "worker", originFor: () => "", emitMemberStatus: () => {},
    opLedger: { commit: () => true },
    roomIdForSessionTurn: () => options.turnRoomId,
    roomModeManager: {
      isHiddenSession: () => false, isRoomTurn: () => false,
      roomIdForTurn: () => options.turnRoomId,
      isHiddenTurn: () => false, isStaleTurnCommit: () => false, endDecidingTurn: () => {},
      onPromptDone: async () => { roomDriverCalls++; },
    },
    missionManager: {
      onTurnDone: (...p: unknown[]) => done.push(p),
    },
    rooms: { recordOutput: () => false, displayNameForId: (_r: unknown, _s: unknown, fallback?: string) => fallback ?? "worker" },
    store: { append: (...p: unknown[]) => { writes.push(p); }, maxHistoryAt: () => 0 },
    sessionLedger: { captureOutput: () => {} },
    extractTaskResult: () => ({ artifacts: [] }),
    promptDoneInternalOutput: (p: any) => p.output,
    fireEventTasks: () => {}, persistState: () => {}, logError: () => {},
    broadcast: (e: unknown) => sent.push(e), broadcastEntry: () => {}, toPublicHubEvent: (e: unknown) => e,
  };
  vm.createContext(sandbox);
  const js = ts.transpileModule(
    `${functionSource("onAgentEvent")}\n${functionSource("turnTailFloor")}\n${functionSource("onTurnEnd")}\nmodule.exports = { onAgentEvent, onTurnEnd };`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;
  vm.runInContext(js, sandbox);
  return { ...sandbox.module.exports, done, writes, sent, roomDriverCalls: () => roomDriverCalls };
}

test("goal wiring: 快照广播客户端，载荷带房间归属", () => {
  const f = fixture({ turnRoomId: "r1" });
  const goal = { objective: "deliver", status: "active" };
  f.onAgentEvent({ method: "session.goal", params: { sessionId: "s1", goal } });
  assert.equal(f.sent.length, 1, "事件不再被吞——广播到 ws 客户端");
  const event = f.sent[0] as any;
  assert.equal(event.method, "session.goal");
  assert.equal(event.params.sessionId, "s1");
  assert.deepEqual(event.params.goal, goal);
  assert.equal(event.params.roomId, "r1", "房间归属取自 roomModeManager.roomIdForTurn");
});

test("goal wiring: 回合归属缺席时 roomId 缺省——客户端按 sessionId 归位", () => {
  const f = fixture({ turnRoomId: undefined });
  f.onAgentEvent({ method: "session.goal", params: { sessionId: "s1", goal: null } });
  assert.equal("roomId" in (f.sent[0] as any).params, false, "无归属时 roomId 缺省（可 undefined）");
});

test("goal wiring: 清除快照 null 原样透传广播", () => {
  const f = fixture({ turnRoomId: "r1" });
  f.onAgentEvent({ method: "session.goal", params: { sessionId: "s1", goal: null } });
  assert.equal((f.sent[0] as any).params.goal, null);
});

test("goal wiring: 回合写史路径不区分 goal 来源——普通回合收尾照常落 session/room 史", () => {
  const f = fixture({ turnRoomId: "r1" });
  f.onTurnEnd("s1", "output");
  assert.deepEqual(f.writes.map((p: unknown[]) => p.slice(0, 2)), [["session", "s1"], ["room", "r1"]]);
});

test("goal wiring: prompt.done 统一走房间编排驱动，无 native 短路分支", async () => {
  const f = fixture({ turnRoomId: "r1" });
  f.onAgentEvent({ method: "prompt.done", params: { sessionId: "s1", output: "partial", stopReason: "end_turn" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(f.roomDriverCalls(), 1, "onPromptDone 必经 roomModeManager——/goal 回合就是普通 prompt 回合");
  assert.deepEqual(f.done, [["s1", "r1", "partial"]]);
});

test("goal wiring: index.ts 不再引用已删除的控制面 API", () => {
  for (const token of [
    "nativeMissionForSession", "reservesSession", "onNativeGoal", "goalControl",
    "submitForReview", "bindNativeGoal", "releaseNativeGoal", "controlNativeGoal",
    "supplementNativeGoal", "nativeGoalOwner", "goalInfo", "session.goal.error",
  ]) {
    assert.equal(source.includes(token), false, `index.ts 不应再出现 ${token}`);
  }
});
