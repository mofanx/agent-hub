import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const ts = require("typescript") as any;
const text = fs.readFileSync(new URL("../../desktop/src/hub/strings.ts", import.meta.url), "utf8");
const sandbox: any = { exports: {} };
vm.createContext(sandbox);
vm.runInContext(ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, sandbox);
const label = (goal: unknown, S: { missionGoalTurnFmt: string; missionNativeStatuses: Record<string, string> }) =>
  sandbox.exports.missionGoalLabel(goal, S) as string | null;

test("goal 徽标：观测快照映射为确定文案，无数据不渲染，降级诚实", () => {
  const S = sandbox.exports.stringsFor("zh");
  assert.equal(label(undefined, S), null);
  assert.equal(label(null, S), S.missionNativeStatuses.cleared);
  assert.match(label({ status: "active", turns: 0, objective: "x" }, S)!, /第\s*1\s*轮/);
  assert.match(label({ status: "active", turns: 2 }, S)!, /第\s*3\s*轮/);
  assert.equal(label({ status: "complete" }, S), S.missionNativeStatuses.complete);
  assert.equal(label({ status: "cleared" }, S), S.missionNativeStatuses.cleared);
  assert.equal(label({ status: "bogus" }, S), S.missionNativeStatuses.unknown);
  // objective 旁注仅在快照提供时出现
  assert.ok(label({ status: "complete", objective: "交付物" }, S)!.includes("交付物"));
});

test("goal 徽标：执行模式、状态与轮次文案中英齐全，完成与验收文案分离", () => {
  for (const lang of ["zh", "en"]) {
    const S = sandbox.exports.stringsFor(lang);
    for (const key of ["prompt", "hub"]) assert.ok(S.missionExecutionModes[key]);
    for (const key of ["active", "complete", "cleared", "unknown"])
      assert.ok(S.missionNativeStatuses[key]);
    assert.ok(S.missionGoalTurnFmt.includes("%d"));
    assert.notEqual(S.missionNativeStatuses.complete, S.missionStatusClosed);
  }
});

test("goal 徽标：无原生快照时用工单契约合成，跨后端一致且终态不渲染", () => {
  const goalFor = sandbox.exports.missionGoalFor as (
    m: Record<string, unknown>, g: Record<string, unknown>,
  ) => Record<string, unknown> | undefined;
  const base = { goal: "把 X 做出来并验收", ownerSessionId: "s1", status: "active" };
  const S = sandbox.exports.stringsFor("zh");
  // 无快照：合成 active 快照，objective 为契约文本前 40 字
  const synth = goalFor(base, {});
  assert.equal(synth?.status, "active");
  assert.equal(synth?.objective, "把 X 做出来并验收");
  assert.ok(label(synth, S)!.includes("把 X 做出来并验收"));
  // 有匹配原生快照：优先用快照（保留 turns 等原生信息）
  const native = { status: "active", objective: "把 X 做出来", turns: 2 };
  assert.equal(goalFor(base, { s1: native }), native);
  // 快照与契约不匹配（防串单）：不回退合成
  assert.equal(goalFor(base, { s1: { status: "active", objective: "无关目标" } }), undefined);
  // 终态工单不渲染徽标
  for (const st of ["closed", "review"]) {
    assert.equal(goalFor({ ...base, status: st }, {}), undefined);
  }
  // 空契约不合成
  assert.equal(goalFor({ ...base, goal: "  " }, {}), undefined);
});

test("draft UI: 无效草稿的提前返回不能跳过 React Hook", () => {
  const source = fs.readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
  const start = source.indexOf("function MissionDraftCard(");
  const component = source.slice(start);
  const earlyReturn = component.indexOf("return null;");
  for (const hook of ["useHubStore(", "useMemo(", "useState("]) {
    assert.ok(earlyReturn > component.indexOf(hook), `提前返回必须在 ${hook} 之后`);
  }
  assert.equal(component.includes("useEffect("), false);
  assert.equal(component.includes("if (dismissed) return"), false);
});
