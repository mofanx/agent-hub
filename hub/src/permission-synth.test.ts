import { test } from "node:test";
import assert from "node:assert/strict";
import { planSyntheticPermissionRespond } from "./permission-synth.js";
import {
  HUB_OPT_ALWAYS_TOOL,
  HUB_OPT_ALWAYS_SESSION,
  HUB_OPT_TASK,
  type DecisionMeta,
} from "./decision.js";

function permMeta(options: { id: string; label?: string; kind?: string }[], grantKey?: string): DecisionMeta {
  return {
    type: "permission",
    options: options.map((o) => ({ id: o.id, label: o.label, kind: o.kind })),
    grantKey,
    sessionId: "s1",
  } as unknown as DecisionMeta;
}

/** dsh 形态：原生仅 allow-once/reject-once，hub 注入了会话级通配合成项 */
const dshCard = permMeta(
  [
    { id: "allow-once", label: "Allow once", kind: "allow_once" },
    { id: "reject-once", label: "Reject", kind: "reject_once" },
    { id: HUB_OPT_ALWAYS_SESSION, label: "本会话始终允许" },
  ],
  undefined,
);

/** devin 形态：中性选项集 + 可判别 grantKey，注入 per-tool/task 合成项 */
const devinCard = permMeta(
  [
    { id: "allow_once", label: "Allow once", kind: "allow_once" },
    { id: "allow_always", label: "Yes, always allow", kind: "allow_always" },
    { id: "deny", label: "Deny", kind: "reject_once" },
    { id: HUB_OPT_ALWAYS_TOOL, label: "始终允许此工具" },
    { id: HUB_OPT_TASK, label: "本任务内允许" },
  ],
  "execute:bash",
);

test("合成拦截：meta 缺失或非 permission 抛错", () => {
  assert.throws(() => planSyntheticPermissionRespond(undefined, HUB_OPT_ALWAYS_SESSION), /unknown or expired/);
  const notPerm = permMeta([]);
  (notPerm as { type: string }).type = "elicitation";
  assert.throws(() => planSyntheticPermissionRespond(notPerm, HUB_OPT_ALWAYS_SESSION), /unknown or expired/);
});

test("合成拦截：membership 校验——非本卡注入的合成 id 拒绝（防伪造通配授权）", () => {
  // devin 卡未注入会话级通配项，伪造 __hub_always_session__ 必须抛错
  assert.throws(() => planSyntheticPermissionRespond(devinCard, HUB_OPT_ALWAYS_SESSION), /not offered by this decision card/);
  // dsh 卡未注入 task 项
  assert.throws(() => planSyntheticPermissionRespond(dshCard, HUB_OPT_TASK), /not offered by this decision card/);
  assert.throws(() => planSyntheticPermissionRespond(dshCard, HUB_OPT_ALWAYS_TOOL), /not offered by this decision card/);
});

test("合成拦截：无原生 allow 可翻译时抛错，不应答不授权", () => {
  const rejectOnly = permMeta(
    [
      { id: "reject-once", label: "Reject", kind: "reject_once" },
      { id: "deny-always", label: "Deny always", kind: "reject_always" },
      { id: HUB_OPT_ALWAYS_SESSION, label: "本会话始终允许" },
    ],
    undefined,
  );
  assert.throws(() => planSyntheticPermissionRespond(rejectOnly, HUB_OPT_ALWAYS_SESSION), /no native allow option/);
});

test("合成拦截：会话级通配登记 grantKey='*'/always，翻译为原生 allow 选项", () => {
  const plan = planSyntheticPermissionRespond(dshCard, HUB_OPT_ALWAYS_SESSION);
  assert.equal(plan.grantKey, "*");
  assert.equal(plan.grantScope, "always");
  assert.equal(plan.nativeOptionId, "allow-once");
  assert.ok(!plan.nativeOptionId.startsWith("__hub_"));
});

test("合成拦截：per-tool always 登记 grantKey/always", () => {
  const plan = planSyntheticPermissionRespond(devinCard, HUB_OPT_ALWAYS_TOOL);
  assert.equal(plan.grantKey, "execute:bash");
  assert.equal(plan.grantScope, "always");
  // 翻译优先选原生 always 选项，让后端自身也少打扰
  assert.equal(plan.nativeOptionId, "allow_always");
});

test("合成拦截：task 粒度登记 grantKey/task", () => {
  const plan = planSyntheticPermissionRespond(devinCard, HUB_OPT_TASK);
  assert.equal(plan.grantKey, "execute:bash");
  assert.equal(plan.grantScope, "task");
});

test("合成拦截：grantKey 缺失时不登记授权但仍可应答（防御性兜底）", () => {
  const noKey = permMeta(
    [
      { id: "allow-once", label: "Allow once", kind: "allow_once" },
      { id: HUB_OPT_TASK, label: "本任务内允许" },
    ],
    undefined,
  );
  const plan = planSyntheticPermissionRespond(noKey, HUB_OPT_TASK);
  assert.equal(plan.grantKey, null);
  assert.equal(plan.grantScope, null);
  assert.equal(plan.nativeOptionId, "allow-once");
});

test("合成拦截：原生翻译候选排除合成选项自身", () => {
  // 即使合成项按字典序排前，翻译也不得选中 __hub_ 选项回传后端
  const plan = planSyntheticPermissionRespond(dshCard, HUB_OPT_ALWAYS_SESSION);
  assert.ok(plan.nativeOptionId === "allow-once");
});
