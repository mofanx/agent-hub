import { test } from "node:test";
import assert from "node:assert/strict";
import { goalSnapshot, goalUpdate } from "./native-goal.js";

// devin 真实快照形状：session_info_update 的 `_meta["cognition.ai/goal"]`（字面 key 含点号）
const devinUpdate = (goal: unknown) => ({
  sessionUpdate: "session_info_update",
  _meta: { "cognition.ai/goal": goal },
});

test("goal 观测：devin cognition.ai/goal 字面 key 优先解析", () => {
  const snap = goalUpdate(devinUpdate({ id: "g1", objective: "ship it", status: "running", turns: 3 }));
  assert.deepEqual(snap, { id: "g1", objective: "ship it", status: "active", turns: 3 });
});

test("goal 观测：词表映射 running→active / complete→complete / cleared→cleared", () => {
  assert.equal(goalSnapshot({ objective: "g", status: "running" })?.status, "active");
  assert.equal(goalSnapshot({ objective: "g", status: "complete" })?.status, "complete");
  assert.equal(goalSnapshot({ objective: "g", status: "cleared" })?.status, "cleared");
});

test("goal 观测：未知词 → unknown 不炸，缺 status 同样降级", () => {
  assert.equal(goalSnapshot({ objective: "g", status: "paused" })?.status, "unknown");
  assert.equal(goalSnapshot({ objective: "g", status: "limited" })?.status, "unknown");
  assert.equal(goalSnapshot({ objective: "g", status: "whatever-future-word" })?.status, "unknown");
  assert.equal(goalSnapshot({ objective: "g" })?.status, "unknown");
});

test("goal 观测：objective 缺失/为空不是快照；id/turns 类型不符整体丢弃", () => {
  assert.equal(goalSnapshot({ status: "running" }), undefined);
  assert.equal(goalSnapshot({ objective: "", status: "running" }), undefined);
  assert.equal(goalSnapshot({ objective: "g", status: "running", id: 42 }), undefined);
  assert.equal(goalSnapshot({ objective: "g", status: "running", turns: -1 }), undefined);
  assert.equal(goalSnapshot({ objective: "g", status: "running", turns: "3" }), undefined);
  assert.deepEqual(goalSnapshot({ objective: "g", status: "running", id: "x", turns: 0 }),
    { objective: "g", status: "active", id: "x", turns: 0 });
});

test("goal 观测：兼容路径 jetbrains air 嵌套与扁平 meta.goal 回退", () => {
  const snap = { objective: "g", status: "running" };
  assert.equal(goalUpdate({ sessionUpdate: "session_info_update", _meta: { jetbrains: { air: { goal: snap } } } })?.status, "active");
  assert.equal(goalUpdate({ sessionUpdate: "session_info_update", _meta: { goal: snap } })?.status, "active");
  // cognition.ai/goal 优先于回退路径
  const both = {
    sessionUpdate: "session_info_update",
    _meta: { "cognition.ai/goal": { objective: "real", status: "running" }, goal: { objective: "fallback", status: "running" } },
  };
  assert.equal(goalUpdate(both)?.objective, "real");
});

test("goal 观测：清除、无更新和非 goal 更新不可混淆", () => {
  assert.equal(goalUpdate(devinUpdate(null)), null);
  assert.equal(goalUpdate(devinUpdate({ status: "running" })), undefined);
  assert.equal(goalUpdate({ sessionUpdate: "usage_update", _meta: { "cognition.ai/goal": { objective: "g", status: "running" } } }), undefined);
  assert.equal(goalUpdate({ sessionUpdate: "session_info_update" }), undefined);
  assert.equal(goalUpdate({ sessionUpdate: "session_info_update", _meta: {} }), undefined);
});
