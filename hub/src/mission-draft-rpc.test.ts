import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const ts = require("typescript") as any;
const source = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
const variable = ast.statements.flatMap((n: any) =>
  ts.isVariableStatement(n) ? [...n.declarationList.declarations] : [],
).find((n: any) => n.name.getText(ast) === "MISSION_RPC");
// h1：promote 逻辑提取为独立函数——沙盒需一并 eval 函数本体（仍测真实源码而非 mock）
const promoteFn = ast.statements.find((n: any) =>
  ts.isFunctionDeclaration(n) && n.name?.getText(ast) === "promoteMissionForSession",
);
const script = ts.transpileModule(
  `${promoteFn.getText(ast)}\nmodule.exports = ${variable.initializer.getText(ast)};`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;

function fixture(existing?: Record<string, unknown>) {
  const starts: string[] = [];
  const creates: Record<string, unknown>[] = [];
  const missionManager = {
    create: (p: Record<string, unknown>) => {
      creates.push(p);
      return { id: "m1", roomId: "r1", status: "draft" };
    },
    // f1：RPC 已切换到 createAuto——mock 镜像真实语义：fresh draft 且 start!==false 才启动；
    // alreadyExists 归并直接返回不启动
    createAuto: async (p: Record<string, unknown>, opts?: { start?: boolean }) => {
      creates.push(p);
      if (opts?.start === false) return { id: "m1", roomId: "r1", status: "draft" };
      starts.push("m1");
      return { id: "m1", roomId: "r1", status: "running" };
    },
    findBySource: (sourceId: unknown) => sourceId === "history:42:0" ? existing : undefined,
    findBoundContractMatch: () => undefined,
    start: async (id: string) => {
      starts.push(id);
      return { id, roomId: "r1", status: "running" };
    },
  };
  const sandbox: any = {
    module: { exports: {} }, missionManager,
    sessionMetas: new Map([["s1", { name: "worker" }]]),
    rooms: { create: () => ({ roomId: "r1" }), delete: () => {} },
    dedupeRoomName: (name: string) => name,
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  return { rpc: sandbox.module.exports, starts, creates, missionManager };
}

for (const method of ["mission.create", "mission.promote"]) {
  test(`${method}: 创建与启动使用同一次明确授权请求，持久传递来源`, async () => {
    const f = fixture();
    const result = await f.rpc[method]({ roomId: "r1", sessionId: "s1", sourceId: "history:42:0", start: true });
    assert.deepEqual(f.starts, ["m1"]);
    assert.equal(f.creates[0]?.sourceId, "history:42:0");
    assert.equal(result.mission.status, "running");
  });
}

test("mission.create: 合同幂等命中时 RPC 保留 alreadyExists 语义且不重复 start", async () => {
  const f = fixture();
  f.missionManager.createAuto = async () => ({ id: "m-existing", roomId: "r1", status: "active", alreadyExists: true });
  const result = await f.rpc["mission.create"]({ roomId: "r1", sourceId: "history:43:0", start: true });
  assert.equal(result.alreadyExists, true);
  assert.equal(result.mission.id, "m-existing");
  assert.equal(result.mission.alreadyExists, true);
  assert.deepEqual(f.starts, []);
});

for (const status of ["stopped", "failed", "accepted"]) {
  test(`mission.promote: 历史来源已 ${status} 时不重新建房或启动`, async () => {
    const f = fixture({ id: "m0", roomId: "r0", boundSessionId: "s1", status });
    const result = await f.rpc["mission.promote"]({ sessionId: "s1", sourceId: "history:42:0", start: true });
    assert.equal(result.mission.id, "m0");
    assert.deepEqual(f.starts, []);
    assert.deepEqual(f.creates, []);
  });
}

test("mission.draft：显式草稿入口只落 draft（create 不 start），默认自然语言路径不经过它", async () => {
  const f = fixture();
  const result = await f.rpc["mission.draft"]({
    roomId: "r1",
    goal: "给列表加搜索",
    acceptanceCriteria: ["能按标题搜索"],
    scope: "仅前端",
    constraints: ["不要外发"],
    start: true,
  });
  assert.equal(result.mission.status, "draft");
  assert.deepEqual(f.starts, [], "mission.draft 绝不自动启动（即便请求带 start:true）");
  assert.equal(f.creates.length, 1);
  assert.equal(f.creates[0]?.goal, "给列表加搜索");
  assert.equal(f.creates[0]?.roomId, "r1");
});


test("materializer 默认自动推进：仅用户显式要求先看/暂缓时才落 draft（不把确认动作推给用户）", () => {
  const indexSrc = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(indexSrc, /explicitIntent: !userRequestedDraft\(scope, scopeId\)/, "默认 explicitIntent=true → 创建即启动");
  assert.match(indexSrc, /function userRequestedDraft\(/, "显式暂缓意图判定存在");
  for (const keyword of ["先看看", "别启动", "暂缓", "草稿", "hold\\s+off", "draft\\s+only"]) {
    assert.ok(indexSrc.includes(keyword), `暂缓意图关键词覆盖 ${keyword}`);
  }
  assert.match(indexSrc, /不用\|不要\|不需要\|别用\)\(\?:草稿/, "否定草稿（不用草稿直接做）不得误判为暂缓");
  assert.doesNotMatch(indexSrc, /explicitMissionIntent/, "旧「非显式意图落 draft」路径已移除");
});
