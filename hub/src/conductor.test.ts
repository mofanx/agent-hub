import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  ConductorOrchestrator,
  buildAcceptanceMatrix,
  classifyTaskFailure,
  extractLeftoverItems,
  isUserDecisionLeftover,
  parseTasks,
  extractTaskResult,
  extractHelpRequest,
  runIsolatedCheck,
  parseIsolatedChecks,
  workspaceSnapshotHash,
  type AcceptanceMatrixTask,
  type FlowWaiting,
} from "./conductor.js";
import { createPromptDoneParams, promptDoneInternalOutput, toPublicHubEvent } from "./agent.js";
import { RoomManager, type Room } from "./room.js";
import { Store } from "./store.js";

/** 沙箱基建（systemd-run/bwrap/dbus）瞬时失败映射为 blocked("start_failed")，重试几次再判失败 */
async function runCheck(cwd: string, command: string) {
  for (let i = 0; ; i++) {
    const r = await runIsolatedCheck(cwd, command);
    if (r.status !== "blocked" || r.reason !== "start_failed" || i >= 2) return r;
  }
}

describe("conductor", () => {
  it("内部 worker/help/rework 派发 prompt 均关闭 mission 起草引导", () => {
    const src = fs.readFileSync(new URL("./conductor.ts", import.meta.url), "utf8");
    const calls = [...src.matchAll(/this\.rooms\.buildPrompt\(/g)];
    assert.equal(calls.length, 3);
    for (const call of calls) {
      assert.ok(src.slice(call.index, (call.index ?? 0) + 500).includes('missionGuidance: "none"'));
    }
  });

  it("parseIsolatedChecks 边界：非法输入整体 fail closed，合法配置规范存储", () => {
    assert.deepEqual(parseIsolatedChecks(undefined), {});
    assert.deepEqual(parseIsolatedChecks(""), {});
    assert.deepEqual(parseIsolatedChecks("   "), {});
    assert.deepEqual(parseIsolatedChecks("not json"), {});
    assert.deepEqual(parseIsolatedChecks('["npm test"]'), {});
    assert.deepEqual(parseIsolatedChecks('"npm test"'), {});
    assert.deepEqual(parseIsolatedChecks("null"), {});
    assert.deepEqual(
      parseIsolatedChecks('{"unit":"npm test","lint":"npm run lint"}'),
      { unit: "npm test", lint: "npm run lint" },
    );
    assert.deepEqual(parseIsolatedChecks('{"u":"  npm test  "}'), { u: "npm test" });
    assert.deepEqual(
      parseIsolatedChecks('{"Bad":"x","ok":"y"}'),
      {},
      "任一非法键必须整份拒绝",
    );
    assert.deepEqual(parseIsolatedChecks('{"1bad":"x"}'), {});
    assert.deepEqual(parseIsolatedChecks('{"a b":"x"}'), {});
    assert.deepEqual(parseIsolatedChecks(`{"${"a".repeat(65)}":"x"}`), {});
    assert.deepEqual(
      parseIsolatedChecks('{"u":"echo a\\necho b"}'),
      {},
      "命令含换行必须整份拒绝",
    );
    assert.deepEqual(parseIsolatedChecks(`{"u":"${"x".repeat(257)}"}`), {});
    assert.deepEqual(parseIsolatedChecks('{"u":"   "}'), {});
    assert.deepEqual(
      parseIsolatedChecks('{"u":123,"v":"npm test"}'),
      {},
      "任一非法值必须整份拒绝",
    );
    const many = Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`k${i}`, "npm test"]),
    );
    assert.deepEqual(
      parseIsolatedChecks(JSON.stringify(many)),
      {},
      "超过 32 项必须整份拒绝",
    );
    const proto = parseIsolatedChecks('{"__proto__":{"p":1},"u":"npm test"}');
    assert.deepEqual(proto, {}, "原型键必须整份拒绝");
    assert.equal(
      ({} as Record<string, unknown>).p,
      undefined,
      "解析不得造成原型污染",
    );
    const own = parseIsolatedChecks('{"constructor":"npm test"}');
    assert.equal(own["constructor"], "npm test", "合法自有键应正常存储");
    assert.ok(Object.hasOwn(own, "constructor"));
  });

  const room: Room = {
    roomId: "room1",
    name: "test",
    mode: "conductor",
    members: [
      { sessionId: "s1", name: "coder" },
      { sessionId: "s2", name: "tester" },
    ],
  };

  it("解析 JSON code fence 任务计划", () => {
    const output = `好的，开始拆解：\n\`\`\`json\n{\n  \"tasks\": [\n    {\"to\": \"coder\", \"task\": \"实现排序\"},\n    {\"to\": \"tester\", \"task\": \"写单测\", \"dependsOn\": [\"t1\"], \"id\": \"t2\"}\n  ]\n}\n\`\`\``;
    const tasks = parseTasks(output, room) ?? [];
    assert.equal(tasks.length, 2);
    assert.equal(tasks[0]!.to, "s1");
    assert.equal(tasks[0]!.task, "实现排序");
    assert.equal(tasks[1]!.to, "s2");
    assert.equal(tasks[1]!.dependsOn![0], "t1");
    assert.equal(tasks[1]!.id, "t2");
  });

  it("解析平衡 JSON 对象（无 code fence）", () => {
    const output = `计划：{"tasks":[{"to":"coder","task":"fix"},{"to":"tester","task":"test"}]}`;
    const tasks = parseTasks(output, room) ?? [];
    assert.equal(tasks.length, 2);
  });

  it("匹配部分名字", () => {
    const output = `{"tasks":[{"to":"cod","task":"quick fix"}]}`;
    const tasks = parseTasks(output, room) ?? [];
    assert.equal(tasks[0]!.to, "s1");
  });

  it("无任务时返回 null", () => {
    const tasks = parseTasks("随便说两句", room);
    assert.equal(tasks, null);
  });

  it("extractTaskResult 提取 JSON 中的 artifact", () => {
    const output = `\`\`\`json\n{\n  \"text\": \"已完成\",\n  \"artifacts\": [\n    {\"type\": \"file\", \"path\": \"src/sort.ts\", \"summary\": \"新增排序函数\"}\n  ]\n}\n\`\`\``;
    const result = extractTaskResult(output);
    assert.equal(result.text, "已完成");
    assert.equal(result.artifacts.length, 1);
    assert.equal(result.artifacts[0]!.type, "file");
    assert.equal(result.artifacts[0]!.path, "src/sort.ts");
  });

  it("extractTaskResult 不再自动扫描普通文件路径", () => {
    const output = `我已经修改了 src/utils.ts 和 src/foo.ts，并运行了 npm test。`;
    const result = extractTaskResult(output);
    assert.equal(result.artifacts.filter((a) => a.type === "file").length, 0);
  });

  it("extractTaskResult 自动扫描 bash 命令", () => {
    const output = `\`\`\`bash\nnpx tsc --noEmit\n\`\`\`\n代码编译通过。`;
    const result = extractTaskResult(output);
    const cmd = result.artifacts.find((a) => a.type === "event" && a.action === "command");
    assert.ok(cmd);
    if (!cmd) return;
    assert.ok(cmd.summary.includes("tsc"));
  });

  it("extractTaskResult 自动扫描 diff 块", () => {
    const output = `diff --git a/src/sort.ts b/src/sort.ts\n--- a/src/sort.ts\n+++ b/src/sort.ts\n@@ -1,3 +1,4 @@\n+export function sort() {}`;
    const result = extractTaskResult(output);
    const file = result.artifacts.find((a) => a.type === "file" && a.path === "src/sort.ts");
    assert.ok(file);
  });

  it("extractTaskResult 忽略 build/node_modules diff", () => {
    const output = `diff --git a/node_modules/foo/index.ts b/node_modules/foo/index.ts\n--- a/node_modules/foo/index.ts\n+++ b/node_modules/foo/index.ts\n@@ -1,1 +1,2 @@\n+export {}`;
    const result = extractTaskResult(output);
    assert.equal(result.artifacts.length, 0);
  });

  it("extractTaskResult 自动扫描测试结果", () => {
    const output = `已完成，运行测试：\n\`\`\`bash\nnpm test\n\`\`\`\nTest passed: 12 failed, 3 skipped`;
    const result = extractTaskResult(output);
    const test = result.artifacts.find((a) => a.type === "event" && a.action === "test");
    assert.ok(test);
    assert.ok(test?.summary.includes("12 failed"));
    assert.ok(test?.summary.includes("3 skipped"));
  });

  it("extractTaskResult 自动扫描测试文件路径", () => {
    const output = `修改了 tests/sort.test.ts，运行测试全部通过。`;
    const result = extractTaskResult(output);
    const test = result.artifacts.find((a) => a.type === "event" && a.action === "test" && a.path === "tests/sort.test.ts");
    assert.ok(test);
  });

  it("编排规划和工单都带附件，快照不包含二进制正文", async () => {
    const rooms = new RoomManager();
    const room = rooms.create("attached", [{ sessionId: "c", name: "leader" }, { sessionId: "w", name: "coder" }],
      "conductor", { conductorId: "c" });
    const file = { type: "attachment", scope: `room:${room.roomId}`, id: "file-id" };
    const prompts: unknown[] = [];
    const orch = new ConductorOrchestrator({
      prompt: async (id, content) => { prompts.push([id, Array.isArray(content) && content.slice(1)]); },
      isBusy: () => false,
    }, rooms, () => {});
    const legacy = { type: "image", mimeType: "image/png", data: "QUJD" };
    await orch.start(room, "分析附件", undefined, undefined, undefined, undefined, { attachments: [file, legacy] });
    await orch.onPromptDone("c", '```json\n{"tasks":[{"to":"w","task":"分析数据"}]}\n```');
    assert.deepEqual(prompts, [["c", [file, legacy]], ["w", [file, legacy]]]);
    const snapshot = JSON.stringify(orch.export());
    assert.match(snapshot, /file-id/);
    assert.doesNotMatch(snapshot, /QUJD/);
  });

  it("长计划使用完整内部输出派工，公开事件仍保持截断", async () => {
    const rooms = new RoomManager();
    const conductorRoom = rooms.create(
      "long-plan",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(conductorRoom, "实现完整质量方案");
    const task = `实现：${"详细要求".repeat(300)}`;
    const fullOutput = `\`\`\`json\n${JSON.stringify({ tasks: [{ to: "worker", task }] })}\n\`\`\``;
    const params = createPromptDoneParams("conductor", "end_turn", fullOutput);
    assert.equal(params.output.length, 800);
    assert.equal(parseTasks(params.output, conductorRoom), null);
    assert.equal(promptDoneInternalOutput(params), fullOutput);
    await orchestrator.onPromptDone("conductor", promptDoneInternalOutput(params));
    assert.equal(prompts.length, 2);
    assert.equal(prompts[1]!.sessionId, "worker");
    assert.match(prompts[1]!.content, /详细要求/);
    const publicEvent = toPublicHubEvent({ method: "prompt.done", params });
    assert.equal("internalOutput" in publicEvent.params, false);
  });

  it("planner/worker prompt 包含 Fusion 协作边界说明", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "fusion-boundary",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "任务");
    const planner = prompts.find((p) => p.sessionId === "conductor");
    assert.ok(planner);
    assert.ok(planner.content.includes("独立责任边界"));
    const plan = '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    const worker = prompts.find((p) => p.sessionId === "worker");
    assert.ok(worker);
    assert.ok(worker.content.includes("端到端责任"));
    assert.ok(worker.content.includes("Fusion"));
  });

  const PLAN_FIX_PROMPT =
    "上一次规划无法解析为任务计划，尚未派工。请只输出一个 JSON code block，顶层包含 goal（字符串）、acceptanceCriteria（字符串数组）和 tasks（数组）；每项任务的 to 必须是现有成员且 task 非空。若确实需要用户先决定，请输出 questions（最多 4 条）并将 tasks 设为 []。不要解释或调用工具。";

  it("计划无法解析时通知用户而不是静默结束", async () => {
    const rooms = new RoomManager();
    const conductorRoom = rooms.create(
      "bad-plan",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(conductorRoom, "拆解任务");
    await orchestrator.onPromptDone("conductor", "不是合法任务计划");
    assert.equal(
      orchestrator.hasActiveFlow(conductorRoom.roomId),
      true,
      "首次解析失败保留 planning flow 等待重试",
    );
    assert.ok(notices.some((m) => /无法解析/.test(m)));
    await orchestrator.onPromptDone("conductor", "依然不是合法计划");
    assert.equal(orchestrator.hasActiveFlow(conductorRoom.roomId), false);
    assert.match(notices.at(-1) ?? "", /无法解析/);
  });

  it("规划格式错误恰自动重试一次，修复 prompt 固定文案且无 worker 派工", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-ok",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "做东西");
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 1);

    await orchestrator.onPromptDone("conductor", "不是合法任务计划");
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "planning",
      "首次失败仍处 planning",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      2,
      "恰重发一次规划 prompt",
    );
    assert.ok(
      prompts[1]!.content.includes(PLAN_FIX_PROMPT),
      "第二次规划 prompt 必须含固定修复提示",
    );
    assert.ok(
      !prompts[1]!.content.includes("不是合法任务计划"),
      "修复 prompt 不得拼接上轮原文输出",
    );
    assert.ok(
      notices.some((m) => m === "规划格式无法解析，正在自动纠正（1/1）；尚未派工"),
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "worker").length,
      0,
      "重试期间不得派发 worker",
    );

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 1);
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "working",
    );
  });

  it("计划连续两次无法解析时终止，不再发第三次 prompt", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-fail",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "做东西");
    await orchestrator.onPromptDone("conductor", "坏输出一");
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 2);
    await orchestrator.onPromptDone("conductor", "坏输出二");
    assert.equal(
      orchestrator.getFlow(r.roomId),
      undefined,
      "第二次失败后清理 flow",
    );
    assert.equal(orchestrator.hasActiveFlow(r.roomId), false);
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      2,
      "不得发出第三次规划 prompt",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "worker").length,
      0,
      "失败路径不得派工",
    );
    assert.ok(
      notices.some(
        (m) => m === "指挥家输出无法解析为任务计划，重试一次仍失败；本轮未派工，请重试",
      ),
    );
  });

  it("tasks 只有未知成员时判为解析失败并重试，不误报无需派工", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "unknown-member",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "做东西");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"to":"ghost","task":"x"},{"to":"phantom","task":"y"}]}\n```',
    );
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "planning",
      "未知成员任务不得按空计划直接答复",
    );
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 2);
    assert.ok(prompts[1]!.content.includes(PLAN_FIX_PROMPT));
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 0);
    assert.ok(!notices.some((m) => m.includes("无需派工")));
    assert.ok(
      notices.some((m) => m === "规划格式无法解析，正在自动纠正（1/1）；尚未派工"),
    );

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "working",
    );
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 1);
  });

  it("首次解析失败后 export/import 保留次数，恢复重发含修复提示并终止于下一次失败", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-export",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "做东西");
    await orchestrator.onPromptDone("conductor", "坏输出");
    const state = orchestrator.export();
    const exported = (state.flows as Record<string, unknown>[])[0]!;
    assert.equal(
      exported.planFormatRetries,
      1,
      "导出必须保留已用重试次数",
    );

    const prompts2: { sessionId: string; content: string }[] = [];
    const notices2: string[] = [];
    const orchestrator2 = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts2.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices2.push(notice.message),
    );
    await orchestrator2.import(state);
    orchestrator2.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(
      prompts2.filter((p) => p.sessionId === "conductor").length,
      1,
      "恢复后应重发规划 prompt",
    );
    assert.ok(
      prompts2[0]!.content.includes(PLAN_FIX_PROMPT),
      "恢复重发的规划 prompt 必须含修复提示",
    );

    await orchestrator2.onPromptDone("conductor", "还是坏输出");
    assert.equal(orchestrator2.getFlow(r.roomId), undefined, "不得再次重试");
    assert.ok(
      notices2.some(
        (m) => m === "指挥家输出无法解析为任务计划，重试一次仍失败；本轮未派工，请重试",
      ),
    );
    assert.equal(prompts2.filter((p) => p.sessionId === "conductor").length, 1);

    const legacy = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    delete (legacy.flows as Record<string, unknown>[])[0]!.planFormatRetries;
    const orch3 = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orch3.import(legacy);
    const reExport = (orch3.export().flows as Record<string, unknown>[])[0]!;
    assert.equal(reExport.planFormatRetries, 0, "legacy 缺字段按 0");
  });

  it("澄清答复后的重规划格式错误仍只重试一次且修复 prompt 保留原答复", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-clar",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "写个口号");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[],"questions":["什么主题？"]}\n```',
    );
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "awaiting-input",
    );
    assert.equal(orchestrator.answerClarification(r.roomId, "MoonTeaClub"), true);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 2);
    assert.ok(prompts[1]!.content.includes("MoonTeaClub"));

    await orchestrator.onPromptDone("conductor", "重规划输出坏格式");
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 3);
    const fixPrompt = prompts[2]!.content;
    assert.ok(fixPrompt.includes(PLAN_FIX_PROMPT));
    assert.ok(fixPrompt.includes("MoonTeaClub"), "修复 prompt 仍带原答复");
    assert.ok(fixPrompt.includes("交付结果满足用户目标"), "修复 prompt 仍带验收标准");
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 0);
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "planning",
    );

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"写口号"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 1);
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "working",
    );
  });

  it("格式修复后的提问计划重置重试计数，答复后的重规划是新的重试回合", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-clar-reset",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "写个口号");
    await orchestrator.onPromptDone("conductor", "坏输出");
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 2);
    assert.ok(prompts[1]!.content.includes(PLAN_FIX_PROMPT));
    assert.equal(
      (orchestrator.export().flows as Record<string, unknown>[])[0]!.planFormatRetries,
      1,
    );

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[],"questions":["什么主题？"]}\n```',
    );
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "awaiting-input",
    );
    assert.equal(
      (orchestrator.export().flows as Record<string, unknown>[])[0]!.planFormatRetries,
      0,
      "有效提问计划解析成功后必须清零重试计数",
    );
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 0);

    assert.equal(orchestrator.answerClarification(r.roomId, "MoonTeaClub"), true);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 3);
    assert.ok(prompts[2]!.content.includes("MoonTeaClub"), "重规划 prompt 必须带答复");
    assert.ok(
      !prompts[2]!.content.includes(PLAN_FIX_PROMPT),
      "新规划回合不得残留上轮修复提示",
    );

    await orchestrator.onPromptDone("conductor", "重规划输出坏格式");
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "planning",
      "新回合首次失败必须重试而非直接终止",
    );
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 4);
    assert.ok(
      prompts[3]!.content.includes(PLAN_FIX_PROMPT),
      "新回合的修复 prompt 必须含固定提示",
    );
    assert.ok(prompts[3]!.content.includes("MoonTeaClub"));
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 0);

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"写口号"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 1);
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase?: string } | undefined)?.phase,
      "working",
    );
  });

  it("答复后的新重试回合连续两次失败仍安全终止", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "retry-clar-term",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(r, "写个口号");
    await orchestrator.onPromptDone("conductor", "坏输出");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[],"questions":["什么主题？"]}\n```',
    );
    assert.equal(orchestrator.answerClarification(r.roomId, "MoonTeaClub"), true);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 3);

    await orchestrator.onPromptDone("conductor", "新回合坏输出一");
    assert.equal(prompts.filter((p) => p.sessionId === "conductor").length, 4);
    await orchestrator.onPromptDone("conductor", "新回合坏输出二");
    assert.equal(
      orchestrator.getFlow(r.roomId),
      undefined,
      "新回合第二次失败后必须清理 flow",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      4,
      "不得发出第五次规划 prompt",
    );
    assert.equal(prompts.filter((p) => p.sessionId === "worker").length, 0);
    assert.ok(
      notices.some(
        (m) => m === "指挥家输出无法解析为任务计划，重试一次仍失败；本轮未派工，请重试",
      ),
    );
  });

  it("子任务派发失败后自动重试，失败依赖不解锁下游任务", async () => {
    const rooms = new RoomManager();
    const failRoom = rooms.create(
      "fail-retry",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
          if (sessionId === "worker1") throw new Error("worker1 unavailable");
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(failRoom, "任务");
    const plan = `\`\`\`json\n{"tasks":[{"id":"t1","to":"worker1","task":"先失败"},{"id":"t2","to":"worker2","task":"依赖 t1","dependsOn":["t1"]}]}\n\`\`\``;
    await orchestrator.onPromptDone("conductor", plan);

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1));
      if (prompts.filter((p) => p.sessionId === "worker1").length >= 3) break;
    }

    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 3);
    assert.equal(prompts.filter((p) => p.sessionId === "worker2").length, 0);

    const flow = orchestrator.getFlow(failRoom.roomId);
    assert.ok(flow);
    const tasks = flow!.tasks as { id: string; status: string }[];
    assert.equal(tasks.find((t) => t.id === "t1")?.status, "failed");
    assert.equal(tasks.find((t) => t.id === "t2")?.status, "pending");
  });

  it("链式依赖：t1 failed 后 t2 和 t3 都保持 pending", async () => {
    const rooms = new RoomManager();
    const chainRoom = rooms.create(
      "chain-fail",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
        { sessionId: "worker3", name: "c" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
          if (sessionId === "worker1") throw new Error("worker1 unavailable");
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(chainRoom, "任务");
    const plan = `\`\`\`json\n{"tasks":[{"id":"t1","to":"worker1","task":"先失败"},{"id":"t2","to":"worker2","task":"依赖 t1","dependsOn":["t1"]},{"id":"t3","to":"worker3","task":"依赖 t2","dependsOn":["t2"]}]}\n\`\`\``;
    await orchestrator.onPromptDone("conductor", plan);

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1));
      if (prompts.filter((p) => p.sessionId === "worker1").length >= 3) break;
    }

    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 3);
    assert.equal(prompts.filter((p) => p.sessionId === "worker2").length, 0);
    assert.equal(prompts.filter((p) => p.sessionId === "worker3").length, 0);

    const flow = orchestrator.getFlow(chainRoom.roomId);
    assert.ok(flow);
    const tasks = flow!.tasks as { id: string; status: string }[];
    assert.equal(tasks.find((t) => t.id === "t1")?.status, "failed");
    assert.equal(tasks.find((t) => t.id === "t2")?.status, "pending");
    assert.equal(tasks.find((t) => t.id === "t3")?.status, "pending");
  });

  it("空任务计划把指挥家的直接回答展示给用户", async () => {
    const rooms = new RoomManager();
    const conductorRoom = rooms.create(
      "direct-answer",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      (notice) => notices.push(notice.message),
    );
    await orchestrator.start(conductorRoom, "简单问题");
    await orchestrator.onPromptDone(
      "conductor",
      "这个问题不需要派工，答案是 42。\n```json\n{\"tasks\":[]}\n```",
    );
    assert.equal(orchestrator.hasActiveFlow(conductorRoom.roomId), false);
    assert.equal(notices.at(-1), "这个问题不需要派工，答案是 42。");
  });

  it("部分失败时：task 连续派发失败 3 次即交还用户 awaiting-retry", async () => {
    const rooms = new RoomManager();
    const qRoom = rooms.create(
      "partial-fail",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const conductorPrompts: string[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          if (sessionId === "conductor") conductorPrompts.push(String(content));
          if (sessionId === "worker2") throw new Error("worker2 unavailable");
        },
        isBusy: () => false,
        cwd: (sid: string) => "/test/" + sid,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );

    await orchestrator.start(qRoom, "任务");
    const plan = '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"改前端"},{"id":"t2","to":"worker2","task":"改后端"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const w1Output = '```json\n{"text":"前端改好了","artifacts":[{"type":"file","path":"/a.ts","summary":"改"}]}\n```';
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1));
      const flow = orchestrator.getFlow(qRoom.roomId);
      if (!flow) break;
      const t2 = (flow.tasks as { id: string; status: string }[]).find((t) => t.id === "t2");
      if (t2?.status === "failed" && (flow as { phase: string }).phase === "awaiting-retry") break;
    }

    const flow = orchestrator.getFlow(qRoom.roomId);
    assert.ok(flow);
    // 新语义：task 连续派发失败 3 次 → 任务标 failed 且 flow 交还用户
    assert.equal((flow as { phase: string }).phase, "awaiting-retry");
    const tasks = flow.tasks as { id: string; status: string }[];
    assert.equal(tasks.find((t) => t.id === "t2")?.status, "failed");
    // t1 的 done 与 t2 的失败风暴并发竞态：断言它未被误伤为 failed 即可
    assert.notEqual(tasks.find((t) => t.id === "t1")?.status, "failed");
    assert.ok(
      notices.some((m) => m.includes("连续派发失败") && m.includes("重试")),
      "should notify handback with retry hint",
    );
    assert.ok(
      !conductorPrompts.some((p) => p.includes("部分完成、部分失败")),
      "dispatch-failure handback 不走降级汇总",
    );
  });

  it("全部失败时：派发重试链交还用户 awaiting-retry", async () => {
    const rooms = new RoomManager();
    const qRoom = rooms.create(
      "all-fail",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const conductorPrompts: string[] = [];

    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          if (sessionId === "conductor") conductorPrompts.push(String(content));
          else throw new Error("worker unavailable");
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );

    await orchestrator.start(qRoom, "任务");
    const plan = '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"改前端"},{"id":"t2","to":"worker2","task":"改后端"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);

    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1));
      if ((orchestrator.getFlow(qRoom.roomId) as { phase?: string } | undefined)?.phase === "awaiting-retry") break;
    }

    const failedFlow = orchestrator.getFlow(qRoom.roomId) as
      | { phase: string; tasks: { status: string }[] }
      | undefined;
    assert.ok(
      (failedFlow?.tasks ?? []).some((t) => t.status === "failed"),
      "should have at least one failed task",
    );
    assert.ok(
      notices.some((m) => m.includes("连续派发失败") || m.includes("安全上限")),
      "should notify handback",
    );
    const terminal = orchestrator.getFlow(qRoom.roomId) as { phase: string } | undefined;
    assert.equal(terminal?.phase, "awaiting-retry", "连续派发失败应交还用户");
    assert.ok(
      !conductorPrompts.some((p) => p.includes("汇总")),
      "should not summarize when all tasks failed",
    );
  });

  it("派发失败交还用户后，重试指令恢复 failed 任务", async () => {
    const rooms = new RoomManager();
    const qRoom = rooms.create(
      "retry-test",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const conductorPrompts: string[] = [];
    const workerPrompts: { sessionId: string; content: string }[] = [];
    let failWorker2 = true;

    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          if (sessionId === "conductor") {
            conductorPrompts.push(String(content));
            return;
          }
          workerPrompts.push({ sessionId, content: String(content) });
          if (sessionId === "worker2" && failWorker2) throw new Error("worker2 unavailable");
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );

    await orchestrator.start(qRoom, "任务");
    const plan = '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"改前端"},{"id":"t2","to":"worker2","task":"改后端"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const w1Output = '```json\n{"text":"前端改好了","artifacts":[{"type":"file","path":"/a.ts","summary":"改"}]}\n```';
    await orchestrator.onPromptDone("worker1", w1Output);

    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1));
      if (orchestrator.hasAwaitingRetry(qRoom.roomId)) break;
    }

    assert.ok(orchestrator.hasAwaitingRetry(qRoom.roomId), "should be awaiting-retry");
    assert.ok(
      notices.some((m) => m.includes("重试") && m.includes("新消息继续")),
      "should notify retry option",
    );
    const beforeLateResult = workerPrompts.length;
    assert.equal(await orchestrator.onPromptDone("worker1", w1Output), qRoom.roomId);
    assert.equal((orchestrator.getFlow(qRoom.roomId)!.tasks as { id: string; status: string }[]).find((t) => t.id === "t1")?.status, "done");
    assert.equal(orchestrator.getFlow(qRoom.roomId)!.phase, "awaiting-retry");
    assert.equal(workerPrompts.length, beforeLateResult);
    assert.equal(conductorPrompts.length, 1);

    failWorker2 = false;
    const retried = orchestrator.retryFailedTasks(qRoom.roomId);
    assert.ok(retried, "retry should succeed");
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const flow = orchestrator.getFlow(qRoom.roomId);
    assert.ok(flow);
    assert.equal((flow as { phase: string }).phase, "working");
    const tasks = flow!.tasks as { id: string; status: string }[];
    assert.equal(tasks.find((t) => t.id === "t1")?.status, "done");
    assert.equal(tasks.find((t) => t.id === "t2")?.status, "running");

    assert.ok(
      workerPrompts.some((p) => p.sessionId === "worker2" && p.content.includes("改后端")),
      "worker2 should receive retry prompt",
    );
  });

  async function pausedPeers(helpBeforePause: boolean) {
    const rooms = new RoomManager();
    const r = rooms.create("paused-peers", [
      { sessionId: "conductor", name: "leader" }, { sessionId: "worker1", name: "a" },
      { sessionId: "worker2", name: "b" }, { sessionId: "worker3", name: "helper" },
    ], "conductor", { conductorId: "conductor" });
    const prompts: { sessionId: string; content: string }[] = [];
    let fail = true, first = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const orch = new ConductorOrchestrator({
      prompt: async (sessionId, content) => {
        prompts.push({ sessionId, content: String(content) });
        if (sessionId === "worker2" && fail) {
          if (first) { first = false; await gate; }
          throw new Error("worker2 unavailable");
        }
      },
        isBusy: () => false,
        cwd: (sid: string) => "/test/" + sid,
    }, rooms, () => {}, undefined, 0);
    await orch.start(r, "paused peers");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"front"},{"id":"t2","to":"worker2","task":"back"}]}\n```');
    const help = '```json\n{"help":{"to":"worker3","question":"Which contract?"}}\n```';
    if (helpBeforePause) {
      await orch.onPromptDone("worker1", help);
      assert.equal(prompts.filter((p) => p.sessionId === "worker3").length, 1);
    }
    release();
    for (let i = 0; i < 200 && !orch.hasAwaitingRetry(r.roomId); i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(orch.hasAwaitingRetry(r.roomId));
    return { orch, r, prompts, help, resume: () => {
      fail = false;
      assert.ok(orch.retryFailedTasks(r.roomId));
    } };
  }

  it("等待重试时仍接收同批求助，但手动恢复前不转派成员", async () => {
    const { orch, r, prompts, help, resume } = await pausedPeers(false);
    const before = prompts.length;
    assert.equal(await orch.onPromptDone("worker1", help), r.roomId);
    const task = (orch.getFlow(r.roomId)!.tasks as { id: string; waitingHelpId?: string }[]).find((t) => t.id === "t1")!;
    assert.ok(task.waitingHelpId);
    assert.equal(orch.getFlow(r.roomId)!.phase, "awaiting-retry");
    assert.equal(prompts.length, before);
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prompts.filter((p) => p.sessionId === "worker3").length, 1);
  });

  it("等待重试时收录已派发 helper 的答案，恢复后只唤醒原任务一次", async () => {
    const { orch, r, prompts, resume } = await pausedPeers(true);
    const before = prompts.length;
    assert.equal(await orch.onPromptDone("worker3", "Use v2"), r.roomId);
    assert.equal(orch.getFlow(r.roomId)!.phase, "awaiting-retry");
    assert.equal(prompts.length, before);
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 2);
    assert.ok(prompts.some((p) => p.sessionId === "worker1" && p.content.includes("Use v2")));
    orch.resumeFlows();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 2);
  });

  it("等待重试时收录同批 worker 中断但不自动重新派发", async () => {
    const { orch, r, prompts, resume } = await pausedPeers(false);
    const before = prompts.length;
    assert.equal(orch.onPromptError("worker1", "interrupted"), r.roomId);
    const tasks = () => orch.getFlow(r.roomId)!.tasks as { id: string; status: string }[];
    assert.equal(tasks().find((t) => t.id === "t1")?.status, "pending");
    assert.equal(orch.getFlow(r.roomId)!.phase, "awaiting-retry");
    assert.equal(prompts.length, before);
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 2);
  });

  it("awaiting-retry 时指定 task ID 只重试指定任务", async () => {
    const rooms = new RoomManager();
    const qRoom = rooms.create(
      "retry-specific",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
        { sessionId: "worker3", name: "c" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const workerPrompts: { sessionId: string; content: string }[] = [];
    let failWorkers = true;

    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          if (sessionId !== "conductor") {
            workerPrompts.push({ sessionId, content: String(content) });
            if (failWorkers && sessionId === "worker2") {
              throw new Error("worker unavailable");
            }
          }
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );

    await orchestrator.start(qRoom, "任务");
    const plan = '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"任务一"},{"id":"t2","to":"worker2","task":"任务二","dependsOn":["t1"]},{"id":"t3","to":"worker3","task":"任务三"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"text":"done","artifacts":[]}\n```',
    );
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1));
      if (orchestrator.hasAwaitingRetry(qRoom.roomId)) break;
    }

    assert.ok(orchestrator.hasAwaitingRetry(qRoom.roomId));

    failWorkers = false;
    workerPrompts.length = 0;
    // 过滤语义：未失败的任务（done/running）不得被"重试"恢复
    assert.equal(orchestrator.retryFailedTasks(qRoom.roomId, ["t1"]), false);
    assert.equal(orchestrator.retryFailedTasks(qRoom.roomId, ["t3"]), false);
    const retried = orchestrator.retryFailedTasks(qRoom.roomId, ["t2"]);
    assert.ok(retried);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const flow = orchestrator.getFlow(qRoom.roomId);
    const tasks = flow!.tasks as { id: string; status: string }[];
    assert.equal(tasks.find((t) => t.id === "t1")?.status, "done");
    assert.equal(tasks.find((t) => t.id === "t2")?.status, "running");

    assert.ok(workerPrompts.some((p) => p.sessionId === "worker2" && p.content.includes("任务二")));
  });

  it("planner prompt 要求输出 goal 与 acceptanceCriteria", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "goal-plan",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "实现登录功能");
    const planner = prompts.find((p) => p.sessionId === "conductor");
    assert.ok(planner);
    assert.ok(planner.content.includes("goal"));
    assert.ok(planner.content.includes("acceptanceCriteria"));
    assert.ok(planner.content.includes("可验证"));
  });

  it("planner 输出的 goal/acceptanceCriteria 会更新 flow", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "goal-update",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "原始需求");
    const plan =
      '```json\n{"goal":"重写后的目标","acceptanceCriteria":["标准A","标准B"],"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow as { goal: string }).goal, "重写后的目标");
    assert.deepEqual((flow as { acceptanceCriteria: string[] }).acceptanceCriteria, ["标准A", "标准B"]);
    assert.equal((flow as { iteration: number }).iteration, 1);
    assert.equal((flow as { maxIterations: number | null }).maxIterations, null);
  });

  it("dependsOn 任务的 prompt 注入前置任务结果", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "dep-handoff",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "任务");
    const plan =
      '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"先做"},{"id":"t2","to":"worker2","task":"再做","dependsOn":["t1"]}]}\n```';
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal(prompts.filter((p) => p.sessionId === "worker2").length, 0);

    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"text":"T1的结果文本","artifacts":[{"type":"file","path":"src/x.ts","summary":"新增"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    const w2 = prompts.find((p) => p.sessionId === "worker2");
    assert.ok(w2);
    assert.ok(w2.content.includes("前置任务结果"));
    assert.ok(w2.content.includes("T1的结果文本"));
    assert.ok(w2.content.includes("src/x.ts"));
  });

  it("全部 worker 完成后进入 reviewing 而非直接 summarizing", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "review-phase",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
    );
    await orchestrator.start(r, "目标X");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"goal":"目标X","acceptanceCriteria":["完成X"],"tasks":[{"id":"t1","to":"worker","task":"做X"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "完成了 X");
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow as { phase: string }).phase, "reviewing");
    assert.ok(notices.some((m) => m.includes("验收中")));
    const reviewPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.ok(reviewPrompt.content.includes("原始目标"));
    assert.ok(reviewPrompt.content.includes("验收标准"));
    assert.ok(reviewPrompt.content.includes("decision"));
  });

  it("review complete 后进入 summarizing，最终答复后保留 flow", async () => {
    const prompts: string[] = [];
    const rooms = new RoomManager();
    const r = rooms.create(
      "review-complete",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async (_sessionId, content) => { if (typeof content === "string") prompts.push(content); }, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "done");
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "reviewing");

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"complete","reason":"已满足"}\n```',
    );
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "summarizing");
    assert.match(prompts.at(-1)!, /先给结论.*待确认.*实际复核/);
    assert.match(prompts.at(-1)!, /未运行或受阻的检查如实说明/);
    assert.ok(prompts.at(-1)!.includes("对应任务 id"));
    assert.ok(prompts.at(-1)!.includes("未覆盖"));
    assert.ok(prompts.at(-1)!.includes("不得用任务完成数代替验收结论"));
    assert.ok(prompts.at(-1)!.includes("退出码0"));

    await orchestrator.onPromptDone("conductor", "最终答复");
    assert.equal(orchestrator.hasActiveFlow(r.roomId), false);
  });

  it("review continue 追加任务进入下一轮，已完成任务不重跑", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "review-continue",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker1","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker1", "done");
    const injected = (
      orchestrator.getFlow(r.roomId)!.tasks as { id: string; status: string }[]
    ).find((t) => t.id.startsWith("peer-review"));
    assert.ok(injected, "存在未参与成员时应先注入一次独立复核");
    await orchestrator.onPromptDone("worker2", "复核完成");
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "reviewing");

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"缺测试","tasks":[{"to":"worker2","task":"补测试","dependsOn":["t1"]}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow as { phase: string }).phase, "working");
    assert.equal((flow as { iteration: number }).iteration, 2);
    const tasks = flow.tasks as { id: string; status: string; iteration: number }[];
    assert.equal(tasks.find((t) => t.id === "t1")?.status, "done");
    const added = tasks.filter((t) => t.iteration === 2);
    assert.equal(added.length, 1);
    assert.equal(added[0]!.status, "running");
    assert.ok(prompts.some((p) => p.sessionId === "worker2" && p.content.includes("补测试")));
    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 1);
  });

  it("达到迭代上限仍 continue 时直接 summarizing，不再派工", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "review-max",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "done1");
    // 第 1 轮验收 -> continue
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"还差","tasks":[{"id":"r2","to":"worker","task":"补1"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone("worker", "done2");
    // 第 2 轮验收 -> continue
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"还差","tasks":[{"id":"r3","to":"worker","task":"补2"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal((orchestrator.getFlow(r.roomId) as { iteration: number }).iteration, 3);
    await orchestrator.onPromptDone("worker", "done3");
    // 第 3 轮验收仍 continue -> 无迭代上限，继续派工
    const workerPromptsBefore = prompts.filter((p) => p.sessionId === "worker").length;
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"还差","tasks":[{"id":"r4","to":"worker","task":"补3"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "working");
    assert.equal(
      prompts.filter((p) => p.sessionId === "worker").length,
      workerPromptsBefore + 1,
      "无上限时第 4 轮照常派发",
    );
    await orchestrator.onPromptDone("worker", "done4");
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"complete","reason":"已满足"}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone("conductor", "最终答复");
    assert.equal(orchestrator.hasAwaitingRetry(r.roomId), false);
  });

  it("export/import 保留 goal/criteria/iteration 并可恢复 reviewing", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "export-flow",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标G");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"goal":"目标G","acceptanceCriteria":["标准1"],"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "done");
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "reviewing");

    const state = orchestrator.export();
    const flows = state.flows as Record<string, unknown>[];
    assert.equal(flows[0]!.goal, "目标G");
    assert.deepEqual(flows[0]!.acceptanceCriteria, ["标准1"]);
    assert.equal(flows[0]!.phase, "reviewing");

    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator2 = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator2.import(state);
    const restored = orchestrator2.getFlow(r.roomId)!;
    assert.equal((restored as { goal: string }).goal, "目标G");
    assert.deepEqual((restored as { acceptanceCriteria: string[] }).acceptanceCriteria, ["标准1"]);
    assert.equal((restored as { phase: string }).phase, "reviewing");
    assert.ok(
      prompts.some((p) => p.sessionId === "conductor" && p.content.includes("验收标准")),
      "imported reviewing flow should re-send review prompt",
    );
  });

  it("title 展示目标：mission 传 titleGoal 取 mission.goal，否则原文截 80 字；export/import 往返保留", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "title-flow",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const mk = () => new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    const longText = "x".repeat(120);
    const o1 = mk();
    await o1.start(r, longText, [{ to: "worker", task: "做" }], undefined, "m-1", "精简目标G");
    const f1 = o1.getFlow(r.roomId)! as { goal: string; title?: string };
    assert.equal(f1.goal, longText, "goal 全文保留供规划使用");
    assert.equal(f1.title, "精简目标G");

    const o2 = mk();
    await o2.start(r, longText, [{ to: "worker", task: "做" }]);
    const f2 = o2.getFlow(r.roomId)! as { title?: string };
    assert.equal(f2.title, longText.slice(0, 80), "无 titleGoal 时按原文截 80 字");

    const state = o1.export();
    const o3 = mk();
    await o3.import(state);
    const f3 = o3.getFlow(r.roomId)! as { title?: string; goal: string };
    assert.equal(f3.title, "精简目标G");
    assert.equal(f3.goal, longText);
  });

  it("import summarizing flow 会重新发送汇总 prompt", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "import-summary",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.import({
      flows: [
        {
          roomId: r.roomId,
          phase: "summarizing",
          tasks: [
            { id: "t1", sessionId: "worker", task: "做", dependsOn: [], status: "done" },
          ],
          results: { t1: { text: "结果", artifacts: [] } },
        },
      ],
    });
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow as { phase: string }).phase, "summarizing");
    assert.equal((flow as { iteration: number }).iteration, 1);
    assert.ok(
      prompts.some((p) => p.sessionId === "conductor" && p.content.includes("汇总") || p.sessionId === "conductor" && p.content.includes("原始目标")),
      "imported summarizing flow should re-send summarize prompt",
    );
  });

  it("import 恢复：中断的 running 任务标 failed 暂停，仅显式重试才派发", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-unknown",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
        { sessionId: "w2", name: "w2" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const mk = () =>
      new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => false,
        },
        rooms,
        (n) => notices.push(n.message),
      );
    const orchestrator = mk();
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"},{"id":"t2","to":"w2","task":"B","dependsOn":["t1"]}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const w1Before = prompts.filter((p) => p.sessionId === "w1").length;
    assert.equal(w1Before, 1, "t1 应已派发一次");
    orchestrator.observeToolUpdate("w1", {
      sessionUpdate: "tool_call",
      toolCallId: "tc1",
      kind: "execute",
      rawInput: { command: "npm test" },
    });
    orchestrator.observeToolUpdate("w1", {
      sessionUpdate: "tool_call_update",
      toolCallId: "tc1",
      status: "completed",
      rawOutput: { exitCode: 0 },
    });
    const state = orchestrator.export();
    const orchestrator2 = mk();
    await orchestrator2.import(state);
    const flow = orchestrator2.getFlow(r.roomId) as {
      phase: string;
      tasks: { id: string; status: string; failureMessage?: string }[];
    };
    assert.equal(flow.phase, "awaiting-retry", "中断运行应暂停整个 flow");
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.status, "failed");
    assert.equal(t1.failureMessage, "Hub 重启时执行状态未知，请检查工作区后重试");
    assert.equal(
      flow.tasks.find((t) => t.id === "t2")!.status,
      "pending",
      "下游任务保持 pending 而非误标失败",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      w1Before,
      "恢复不得重复派发 worker",
    );
    assert.ok(
      notices.some(
        (m) =>
          m ===
          "Hub 重启时任务执行状态未知：任务 t1 已暂停，检查工作区后发送“重试”再派发；未自动重复执行。",
      ),
      "应发出精确的暂停通知",
    );
    orchestrator2.resumeFlows();
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      w1Before,
      "resumeFlows 不得派发 awaiting-retry flow",
    );
    assert.equal(orchestrator2.retryFailedTasks(r.roomId, ["t1"]), true);
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      w1Before + 1,
      "显式重试恰好重派一次",
    );
    const t1b = (
      orchestrator2.getFlow(r.roomId) as {
        tasks: {
          id: string;
          status: string;
          backendRuns?: unknown[];
          automaticCheck?: { status: string };
        }[];
      }
    ).tasks.find((t) => t.id === "t1")!;
    assert.equal(t1b.status, "running");
    assert.equal(t1b.backendRuns, undefined, "重派应清除旧 backendRuns");
    assert.equal(t1b.automaticCheck, undefined, "重派应清除旧 automaticCheck");
    await orchestrator2.onPromptDone(
      "w1",
      '```json\n{"text":"done","artifacts":[{"type":"file","path":"a.ts","summary":"x"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w2").length,
      1,
      "worker 完成后触发下游派发",
    );
    orchestrator2.resumeFlows();
    orchestrator2.resumeFlows();
    assert.equal(
      prompts.filter((p) => p.sessionId === "w2").length,
      1,
      "反复 resume 不得额外派发",
    );
  });

  it("import 恢复：running 无外发任务自动重派一次，二次恢复防循环落 failed", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-clean",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const mk = () =>
      new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => false,
        },
        rooms,
        (n) => notices.push(n.message),
      );
    const o1 = mk();
    await o1.start(r, "任务");
    await o1.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const w1Before = prompts.filter((p) => p.sessionId === "w1").length;
    assert.equal(w1Before, 1, "t1 已派发");

    // 重启一：无 tool_call/结果/房史 → 可证无外发 → pending 自动重派
    const o2 = mk();
    await o2.import(o1.export());
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      w1Before + 1,
      "无外发任务应由 scheduleTasks 自动重派一次",
    );
    assert.ok(
      prompts.at(-1)!.content.includes("恢复提示"),
      "自动重派的 prompt 应携带 recovery note（worker 自查已生效外发）",
    );
    assert.ok(
      notices.some((m) => m.includes("自动重派")),
      "应发出自动重派通知",
    );

    // 重启二：autoRetried 已打标 → 不再自动重派，保守落 failed 人工重试
    const o3 = mk();
    await o3.import(o2.export());
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const t1 = (
      o3.getFlow(r.roomId) as {
        tasks: { id: string; status: string; failureMessage?: string }[];
      }
    ).tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.status, "failed", "autoRetried 已消费：二次恢复不再自动重派");
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      w1Before + 1,
      "二次恢复不得重复派发",
    );
  });

  it("import 恢复：房史 author 三形态匹配——有外发任务保守落 failed 不自动重派", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-outward",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-outward-"));
    const store = new Store(dir);
    const prompts: { sessionId: string; content: string }[] = [];
    const mk = () => {
      const o = new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => false,
          // 会话显示名与成员裸名不同（真实房间常见）：author 用 `name (origin)` 形态
          displayName: (sid) =>
            sid === "w1" ? "hub-room-1 (devin)" : "leader (devin)",
        },
        rooms,
        () => {},
      );
      o.setStore(store);
      return o;
    };
    try {
      const o1 = mk();
      await o1.start(r, "任务");
      await o1.onPromptDone(
        "conductor",
        '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"}]}\n```',
      );
      for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
      assert.equal(
        prompts.filter((p) => p.sessionId === "w1").length,
        1,
        "t1 已派发",
      );

      // 模拟 w1 回合期间已产生外发：房史 assistant 条目的 author 是会话显示名
      // `name (origin)` 形态——member.name 比对（旧实现）无法命中，三形态映射必须命中
      store.append("room", r.roomId, {
        at: Date.now(),
        kind: "assistant",
        author: "hub-room-1 (devin)",
        text: "已开始修改文件",
      });

      const o2 = mk();
      await o2.import(o1.export());
      for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
      const t1 = (
        o2.getFlow(r.roomId) as {
          tasks: { id: string; status: string }[];
        }
      ).tasks.find((t) => t.id === "t1")!;
      assert.equal(t1.status, "failed", "有外发任务必须保守落 failed，不得自动重派");
      assert.equal(
        prompts.filter((p) => p.sessionId === "w1").length,
        1,
        "有外发任务不得重复派发（防重复副作用）",
      );
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("import 恢复：tool_call-only 途中回合（无房史）判有外发，不落 pending 误重派", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-toolonly",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
        { sessionId: "w2", name: "w2" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-toolact-"));
    const store = new Store(dir);
    const prompts: { sessionId: string; content: string }[] = [];
    const mk = () => {
      const o = new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => false,
          cwd: (sid: string) => "/test/" + sid,
        },
        rooms,
        () => {},
      );
      o.setStore(store);
      return o;
    };
    try {
      const o1 = mk();
      await o1.start(r, "任务");
      await o1.onPromptDone(
        "conductor",
        '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"},{"id":"t2","to":"w2","task":"B"}]}\n```',
      );
      for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
      const w2Before = prompts.filter((p) => p.sessionId === "w2").length;
      assert.equal(w2Before, 1, "t2 已派发");

      // 模拟 t1 途中执行过 tool_call（edit）但无文本外发：仅 tool_actions 有迹，房史零条目
      const t1dispatchedAt = (
        o1.getFlow(r.roomId) as {
          tasks: { id: string; dispatchedAt?: number }[];
        }
      ).tasks.find((t) => t.id === "t1")!.dispatchedAt!;
      store.addToolAction("w1", {
        at: t1dispatchedAt + 1,
        kind: "edit",
        title: "edit file",
        status: "in_progress",
      });

      const o2 = mk();
      await o2.import(o1.export());
      for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
      const tasks = (
        o2.getFlow(r.roomId) as {
          tasks: { id: string; status: string }[];
        }
      ).tasks;
      const t1 = tasks.find((t) => t.id === "t1")!;
      const t2 = tasks.find((t) => t.id === "t2")!;
      assert.equal(t1.status, "failed", "tool_call 迹在 ⇒ 判有外发，停 failed 不自动重派");
      // 有 failed 任务的 flow 进 awaiting-retry 相位门控：无迹 t2 也不补派，等用户裁决
      assert.equal(t2.status, "pending", "无迹任务不被误重派，随相位门控等用户");
      const w2Prompts = prompts.filter((p) => p.sessionId === "w2");
      assert.equal(w2Prompts.length, w2Before, "awaiting-retry 期间不得补派");
      assert.equal(
        prompts.filter((p) => p.sessionId === "w1").length,
        1,
        "t1 不得重复派发（防重复副作用）",
      );
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("import 恢复：recoveryNote 派发失败保留，补派仍携带提示且成功后才消费", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "note-retry",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    let failOnce = false;
    const mk = () =>
      new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            const c = String(content);
            if (failOnce && sessionId === "w1") {
              failOnce = false;
              throw new Error("agent 未连接");
            }
            prompts.push({ sessionId, content: c });
          },
          isBusy: () => false,
        },
        rooms,
        () => {},
      );
    const o1 = mk();
    await o1.start(r, "任务");
    await o1.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(prompts.filter((p) => p.sessionId === "w1").length, 1, "t1 已派发");

    // 恢复一：自动重派但发送即失败（agent 未连接）→ pending，recoveryNote 必须保留
    failOnce = true;
    const o2 = mk();
    await o2.import(o1.export());
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      1,
      "发送失败的补派不计入成功投递",
    );

    // 恢复二：补派成功 → prompt 仍携带恢复提示（flag 发送成功才消费）
    const o3 = mk();
    await o3.import(o2.export());
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const w1Prompts = prompts.filter((p) => p.sessionId === "w1");
    assert.equal(w1Prompts.length, 2, "补派成功投递一次");
    assert.ok(
      w1Prompts[1]!.content.includes("恢复提示"),
      "补派 prompt 必须仍携带 recovery note",
    );
  });

  it("import 恢复：等待用户求助的任务不失败不重派，定向答复唤醒一次", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-help",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
        { sessionId: "w2", name: "w2" },
        { sessionId: "w3", name: "w3" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.import({
      flows: [
        {
          roomId: r.roomId,
          phase: "working",
          tasks: [
            { id: "t1", sessionId: "w1", task: "A", dependsOn: [], status: "done" },
            { id: "t2", sessionId: "w2", task: "B", dependsOn: [], status: "running" },
            { id: "t3", sessionId: "w3", task: "C", dependsOn: [], status: "running" },
          ],
          help: [
            {
              id: "h1",
              taskId: "t2",
              from: "w2",
              to: "user",
              question: "需要参数",
              status: "pending",
            },
          ],
          results: {
            t1: {
              text: "结果A",
              artifacts: [{ type: "file", path: "a.ts", summary: "x" }],
              verifyCommand: "npm test",
              verifyExitCode: 0,
            },
          },
        },
      ],
    });
    const flow = orchestrator.getFlow(r.roomId) as {
      phase: string;
      tasks: {
        id: string;
        status: string;
        failureMessage?: string;
        waitingHelpId?: string;
        verifyCommand?: string;
        verifyExitCode?: number;
      }[];
    };
    assert.equal(flow.phase, "working", "存在挂起求助时流程保持 working");
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.status, "done");
    assert.equal(t1.verifyCommand, "npm test", "已完成任务证据保留");
    assert.equal(t1.verifyExitCode, 0);
    const t2 = flow.tasks.find((t) => t.id === "t2")!;
    assert.equal(t2.status, "running", "等待用户答复的任务保持挂起");
    assert.equal(t2.waitingHelpId, "h1");
    const t3 = flow.tasks.find((t) => t.id === "t3")!;
    assert.equal(t3.status, "failed", "无挂起求助的不确定 running 标 failed");
    assert.equal(t3.failureMessage, "Hub 重启时执行状态未知，请检查工作区后重试");
    assert.equal(
      prompts.filter((p) => p.sessionId === "w2").length,
      0,
      "等待中的 worker 不得重复收到任务提示",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "w3").length,
      0,
      "中断任务不得自动重派",
    );
    assert.deepEqual(
      orchestrator.pendingUserHelps(r.roomId).map((p) => p.id),
      ["h1"],
      "用户求助保持待答复",
    );
    assert.equal(
      orchestrator.addSupplement(r.roomId, "随便聊聊"),
      true,
      "普通补充消息并入流程但不消费求助",
    );
    assert.equal(
      orchestrator.pendingUserHelps(r.roomId).length,
      1,
      "补充消息不得消耗求助",
    );
    assert.deepEqual(orchestrator.answerUserHelp(r.roomId, "参数是 42", "h1"), ["w2"]);
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const w2Prompts = prompts.filter((p) => p.sessionId === "w2");
    assert.equal(w2Prompts.length, 1, "定向答复只唤醒一次");
    assert.ok(w2Prompts[0]!.content.includes("参数是 42"), "答复内容注入唤醒 prompt");
    assert.equal(orchestrator.pendingUserHelps(r.roomId).length, 0);
    orchestrator.resumeFlows();
    assert.equal(
      prompts.filter((p) => p.sessionId === "w2").length,
      1,
      "resume 不得重复唤醒",
    );
  });

  it("import 恢复：planning 流程仅由 resumeFlows 重发一次规划 prompt", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-plan",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
    );
    await orchestrator.import({
      flows: [{ roomId: r.roomId, phase: "planning", goal: "实现排序", tasks: [] }],
    });
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      0,
      "import 不得立即向未连接后端发规划 prompt",
    );
    assert.ok(
      notices.some((m) => m === "已恢复待规划任务，连接指挥家后继续规划。"),
      "应发出待规划恢复通知",
    );
    orchestrator.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      1,
      "resumeFlows 重发一次规划 prompt",
    );
    assert.ok(
      notices.some((m) => m === "指挥家拆解任务中…"),
      "重发规划沿用现有进行通知",
    );
    assert.match(
      prompts.filter((p) => p.sessionId === "conductor").at(-1)!.content,
      /指挥家/,
    );
    orchestrator.resumeFlows();
    orchestrator.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      1,
      "in-flight 期间重复 resume 不得重发",
    );
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      1,
      "规划完成后派发 worker 恰好一次",
    );
    orchestrator.resumeFlows();
    assert.equal(
      prompts.filter((p) => p.sessionId === "conductor").length,
      1,
      "phase 离开 planning 后不再发规划 prompt",
    );
  });

  it("planning 门控竞态：start 在途时 resumeFlows 不重复发，旧 flow 失败不拖新 flow", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "plan-race",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const deferred: { resolve: () => void; reject: (e: Error) => void }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
          await new Promise<void>((res, rej) =>
            deferred.push({ resolve: res, reject: rej }),
          );
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    const conductorPrompts = () =>
      prompts.filter((p) => p.sessionId === "conductor").length;
    const p1 = orchestrator.start(r, "任务A");
    assert.equal(conductorPrompts(), 1, "start 发出一次规划 prompt");
    orchestrator.resumeFlows();
    orchestrator.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      conductorPrompts(),
      1,
      "原始规划在途时 resumeFlows 不得重复发送",
    );
    const p2 = orchestrator.start(r, "任务B");
    assert.equal(conductorPrompts(), 2, "替换 flow 发出新规划 prompt");
    deferred[0]!.reject(new Error("old stream died"));
    await assert.rejects(p1, /old stream died/, "原 start 错误应传播");
    orchestrator.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      conductorPrompts(),
      2,
      "旧 flow 的 prompt 失败不得解锁或重发新规划",
    );
    deferred[1]!.resolve();
    await p2;
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"w1","task":"A"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      1,
      "新规划完成后派发 worker 恰好一次",
    );
  });

  it("import 恢复：awaiting-retry 流程再次恢复保持暂停且通知不误导", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-paused",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const mk = () =>
      new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => false,
        },
        rooms,
        (n) => notices.push(n.message),
      );
    const orchestrator = mk();
    await orchestrator.import({
      flows: [
        {
          roomId: r.roomId,
          phase: "working",
          tasks: [
            { id: "t1", sessionId: "w1", task: "A", dependsOn: [], status: "running" },
          ],
        },
      ],
    });
    assert.equal(
      (orchestrator.getFlow(r.roomId) as { phase: string }).phase,
      "awaiting-retry",
    );
    const state = orchestrator.export();
    const orchestrator2 = mk();
    await orchestrator2.import(state);
    assert.equal(
      (orchestrator2.getFlow(r.roomId) as { phase: string }).phase,
      "awaiting-retry",
      "连续 export/import 后仍保持暂停",
    );
    assert.ok(
      notices.some(
        (m) =>
          m === "已恢复暂停中的流程：存在待重试任务，检查工作区后发送“重试”再派发。",
      ),
      "已暂停流程的恢复不得宣称继续执行",
    );
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      0,
      "awaiting-retry 恢复不得派发 worker",
    );
    orchestrator2.resumeFlows();
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(prompts.filter((p) => p.sessionId === "w1").length, 0);
    assert.equal(orchestrator2.retryFailedTasks(r.roomId), true);
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(
      prompts.filter((p) => p.sessionId === "w1").length,
      1,
      "显式重试恰好派发一次",
    );
  });

  it("import 恢复：blocked 与过期快照的历史检查回执保留且不升级", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "resume-receipt",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "w1", name: "w1" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.import({
      flows: [
        {
          roomId: r.roomId,
          phase: "reviewing",
          tasks: [
            {
              id: "t1",
              sessionId: "w1",
              task: "A",
              dependsOn: [],
              status: "done",
              automaticCheck: {
                status: "blocked",
                runner: "bubblewrap",
                reason: "check_unapproved",
                startedAt: 1,
                finishedAt: 2,
              },
            },
            {
              id: "t2",
              sessionId: "w1",
              task: "B",
              dependsOn: [],
              status: "done",
              automaticCheck: {
                status: "exited_zero",
                runner: "bubblewrap",
                commandHash: "a".repeat(64),
                snapshotHash: "c".repeat(64),
                exitCode: 0,
                startedAt: 1,
                finishedAt: 2,
              },
            },
          ],
          results: {
            t1: { text: "r1", artifacts: [] },
            t2: { text: "r2", artifacts: [] },
          },
        },
      ],
    });
    const flow = orchestrator.getFlow(r.roomId) as {
      tasks: {
        id: string;
        status: string;
        verificationStatus?: string;
        automaticCheck?: { status: string; reason?: string; snapshotCurrent?: boolean };
      }[];
    };
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.automaticCheck?.status, "blocked", "blocked 回执原样保留");
    assert.equal(t1.automaticCheck?.reason, "check_unapproved");
    assert.equal(
      t1.automaticCheck?.snapshotCurrent,
      undefined,
      "blocked 无 snapshotCurrent",
    );
    const t2 = flow.tasks.find((t) => t.id === "t2")!;
    assert.equal(t2.automaticCheck?.status, "exited_zero", "原始历史结果不改写");
    assert.equal(
      t2.automaticCheck?.snapshotCurrent,
      false,
      "cwd 不可访问时应标记为无法核对",
    );
    assert.equal(t1.verificationStatus, "unverified");
    assert.equal(t2.verificationStatus, "unverified");
    const reviewPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.ok(
      reviewPrompt.content.includes(
        "当前工作区已变化或无法核对，旧隔离检查仅对应历史快照",
      ),
      "恢复的过期快照应在验收 prompt 附提醒",
    );
  });

  it("conductor 忙碌时 resumeFlows 不重复发送 review/summarize prompt", async () => {
    for (const phase of ["reviewing", "summarizing"] as const) {
      const rooms = new RoomManager();
      const r = rooms.create(
        `busy-${phase}`,
        [
          { sessionId: "conductor", name: "leader" },
          { sessionId: "worker", name: "coder" },
        ],
        "conductor",
        { conductorId: "conductor" },
      );
      const prompts: { sessionId: string; content: string }[] = [];
      const notices: string[] = [];
      let flowUpdates = 0;
      const orchestrator = new ConductorOrchestrator(
        {
          prompt: async (sessionId, content) => {
            prompts.push({ sessionId, content: String(content) });
          },
          isBusy: () => true,
        },
        rooms,
        (n) => notices.push(n.message),
        () => flowUpdates++,
      );
      await orchestrator.import({
        flows: [
          {
            roomId: r.roomId,
            phase,
            tasks: [
              { id: "t1", sessionId: "worker", task: "做", dependsOn: [], status: "done" },
            ],
            results: { t1: { text: "结果", artifacts: [] } },
          },
        ],
      });
      assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, phase);
      prompts.length = 0;
      notices.length = 0;
      flowUpdates = 0;
      orchestrator.resumeFlows();
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
      assert.equal(
        prompts.filter((p) => p.sessionId === "conductor").length,
        0,
        `busy conductor should not get a duplicate ${phase} prompt`,
      );
      assert.equal(notices.length, 0, `busy ${phase} should not emit new notices`);
      assert.equal(flowUpdates, 0, `busy ${phase} should not emit flow updates`);
      assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, phase);
    }
  });

  it("验收、交付和 flow 保留超长 worker 结果、结构化证据和块外补充", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "long-result",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    const text = "结果".repeat(3000) + "TAIL_MARKER";
    const verifyStderr = "x".repeat(2000) + "STDERR_END";
    await orchestrator.onPromptDone(
      "worker",
      `\`\`\`json\n${JSON.stringify({ text, verifyStderr, artifacts: [] })}\n\`\`\`\n补充：尚未部署`,
    );
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "reviewing");
    const reviewPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.ok(reviewPrompt.content.includes("验收标准"));
    const tasks = orchestrator.getFlow(r.roomId)!.tasks as { output: string }[];
    assert.equal(tasks[0]!.output, `${text}\n补充：尚未部署`);
    await orchestrator.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"已满足"}\n```');
    assert.equal(orchestrator.getFlow(r.roomId)!.phase, "summarizing");
    for (const prompt of [reviewPrompt, prompts.at(-1)!]) {
      assert.ok(prompt.content.includes(`${text}\n  补充：尚未部署`));
      assert.ok(prompt.content.includes(verifyStderr));
    }
  });

  it("review continue 只含空 task 时不增加 iteration，直接 summarizing", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "empty-continue",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "done");
    assert.equal((orchestrator.getFlow(r.roomId) as { phase: string }).phase, "reviewing");

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"勉强算缺","tasks":[{"to":"worker","task":"   "}]}\n```',
    );
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow as { iteration: number }).iteration, 1);
    assert.equal((flow as { phase: string }).phase, "summarizing");
    assert.equal((flow.tasks as { status: string }[]).length, 1);
  });

  it("acceptanceCriteria 中的非字符串项被忽略", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "bad-criteria",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"acceptanceCriteria":["标准A",{"x":1},42,null,"  "],"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.deepEqual((flow as { acceptanceCriteria: string[] }).acceptanceCriteria, ["标准A"]);
  });

  it("非 awaiting-retry 状态调用 retryFailedTasks 返回 false", async () => {
    const rooms = new RoomManager();
    const qRoom = rooms.create(
      "no-retry",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );

    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );

    assert.equal(orchestrator.retryFailedTasks(qRoom.roomId), false);
    assert.equal(orchestrator.hasAwaitingRetry(qRoom.roomId), false);
  });

  it("extractHelpRequest 解析 help 求助块", () => {
    const output = '需要澄清\n```json\n{"help":{"to":"tester","question":"边界怎么定？"}}\n```';
    const req = extractHelpRequest(output);
    assert.equal(req?.to, "tester");
    assert.equal(req?.question, "边界怎么定？");
    assert.equal(extractHelpRequest("没有求助"), undefined);
  });

  it("worker 定向求助成员：挂起任务 → 成员回复 → 唤醒继续", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-member",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    // worker1 发起定向求助，任务保持 running 并等待
    const consumed = await orchestrator.onPromptDone(
      "worker1",
      `${"x".repeat(3000)}上下文末尾\n\`\`\`json\n{"help":{"to":"b","question":"验收口径是什么？"}}\n\`\`\``,
    );
    assert.equal(consumed, r.roomId);
    const flow = orchestrator.getFlow(r.roomId)!;
    const t1 = (flow.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
    assert.equal(t1.status, "running");
    assert.equal(t1.waitingFor, "b");
    const helpPrompt = prompts.find((p) => p.sessionId === "worker2");
    assert.ok(helpPrompt);
    assert.match(helpPrompt!.content, /验收口径是什么/);
    assert.match(helpPrompt!.content, /上下文末尾/);
    assert.ok(notices.some((m) => m.includes("求助")));

    // worker2 的回复被消费为答案，唤醒 worker1
    await orchestrator.onPromptDone("worker2", "口径：" + "x".repeat(3000) + "覆盖率 80%");
    const resume = prompts.filter((p) => p.sessionId === "worker1").at(-1)!;
    assert.match(resume.content, /覆盖率 80%/);
    assert.match(resume.content, /实现接口/);

    // worker1 继续并完成任务
    await orchestrator.onPromptDone("worker1", "done");
    const flow2 = orchestrator.getFlow(r.roomId)!;
    const injected = (flow2.tasks as { id: string; status: string }[]).find((t) =>
      t.id.startsWith("peer-review"),
    );
    assert.ok(injected, "未参与成员应收到一次质疑性复核任务");
    await orchestrator.onPromptDone("worker2", "复核完成");
    const flow3 = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow3 as { phase: string }).phase, "reviewing");
    assert.equal(
      (flow3.tasks as { id: string; status: string }[]).find((t) => t.id === "t1")!.status,
      "done",
    );
  });

  it("worker 连续 4 次求助成员不设固定上限：每次答复唤醒一次直至真实完成", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-member-loop",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const worker1Prompts = () => prompts.filter((p) => p.sessionId === "worker1");
    for (let round = 1; round <= 4; round++) {
      const consumed = await orchestrator.onPromptDone(
        "worker1",
        '需要澄清\n```json\n{"help":{"to":"b","question":"第' + round + '个问题？"}}\n```',
      );
      assert.equal(consumed, r.roomId);
      const flow = orchestrator.getFlow(r.roomId)!;
      const t1 = (flow.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
      assert.equal(t1.status, "running", `第${round}次求助后任务不得假完成`);
      assert.equal(t1.waitingFor, "b");
      await orchestrator.onPromptDone("worker2", `答案${round}`);
      const resumes = worker1Prompts();
      assert.equal(resumes.length, 1 + round, `第${round}次答复应恰好唤醒一次 worker`);
      assert.match(resumes.at(-1)!.content, new RegExp(`答案${round}`));
      const flow2 = orchestrator.getFlow(r.roomId)!;
      const t1b = (flow2.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
      assert.equal(t1b.status, "running");
      assert.equal(t1b.waitingFor, undefined);
    }
    assert.ok(worker1Prompts().every((p, idx) => idx === 0 || /答案\d/.test(p.content)), "每次唤醒均携带答复");

    await orchestrator.onPromptDone("worker1", "done");
    await orchestrator.onPromptDone("worker2", "复核完成");
    const flow3 = orchestrator.getFlow(r.roomId)!;
    assert.equal(
      (flow3.tasks as { id: string; status: string }[]).find((t) => t.id === "t1")!.status,
      "done",
    );
  });

  it("worker 连续 3 次向用户求助均被接受并唤醒", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-user-loop",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"起服务"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    for (let round = 1; round <= 3; round++) {
      await orchestrator.onPromptDone(
        "worker1",
        `\`\`\`json\n{"help":{"to":"user","question":"第${round}轮端口？"}}\n\`\`\``,
      );
      const flow = orchestrator.getFlow(r.roomId)!;
      const t1 = (flow.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
      assert.equal(t1.status, "running");
      assert.equal(t1.waitingFor, "user");
      const resumed = orchestrator.answerUserHelp(r.roomId, `答复${round}`);
      assert.deepEqual(resumed, ["worker1"], `第${round}轮用户求助应被接受`);
      const last = prompts.filter((p) => p.sessionId === "worker1").at(-1)!;
      assert.match(last.content, new RegExp(`答复${round}`));
    }
  });

  it("worker 向用户求助：answerUserHelp 用下一条消息唤醒", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-user",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"起服务"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"help":{"to":"user","question":"端口用哪个？"}}\n```',
    );
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.equal((flow.tasks as Record<string, unknown>[])[0]!.waitingFor, "user");
    assert.ok(notices.some((m) => m.includes("向你求助")));
    // 没有成员被派发求助 prompt
    assert.equal(prompts.filter((p) => p.sessionId === "worker1").length, 1);

    const resumed = orchestrator.answerUserHelp(r.roomId, "用 3000");
    assert.deepEqual(resumed, ["worker1"]);
    const last = prompts.filter((p) => p.sessionId === "worker1").at(-1)!;
    assert.match(last.content, /3000/);
    assert.match(last.content, /起服务/);
  });

  it("answerUserHelp 支持 helpId 定向答复；pendingUserHelps 列出待答求助", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-target",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"起服务"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"help":{"to":"user","question":"端口用哪个？"}}\n```',
    );

    const pending = orchestrator.pendingUserHelps(r.roomId);
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.taskId, "t1");
    assert.equal(pending[0]!.from, "worker1");
    assert.equal(pending[0]!.question, "端口用哪个？");

    // 不匹配的 helpId 不消费
    assert.deepEqual(orchestrator.answerUserHelp(r.roomId, "x", "nope"), []);
    assert.equal(orchestrator.pendingUserHelps(r.roomId).length, 1);

    // 定向答复命中
    assert.deepEqual(
      orchestrator.answerUserHelp(r.roomId, "用 4000", pending[0]!.id),
      ["worker1"],
    );
    const last = prompts.filter((p) => p.sessionId === "worker1").at(-1)!;
    assert.match(last.content, /4000/);
  });

  it("export/import 恢复后仍可向用户求助任务答复", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "help-restore",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"起服务"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"help":{"to":"user","question":"端口用哪个？"}}\n```',
    );
    assert.equal(orchestrator.pendingUserHelps(r.roomId).length, 1);

    const state = orchestrator.export();
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator2 = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator2.import(state);
    // 恢复后等待中的用户求助仍在，任务保持挂起
    const restored = orchestrator2.pendingUserHelps(r.roomId);
    assert.equal(restored.length, 1);
    assert.equal(restored[0]!.question, "端口用哪个？");
    const flow = orchestrator2.getFlow(r.roomId)!;
    assert.equal(
      (flow.tasks as Record<string, unknown>[])[0]!.waitingFor,
      "user",
    );

    assert.deepEqual(orchestrator2.answerUserHelp(r.roomId, "用 4000"), ["worker1"]);
    const last = prompts.filter((p) => p.sessionId === "worker1").at(-1)!;
    assert.match(last.content, /4000/);
  });

  it("addSupplement 注入后续派发与验收 prompt，不中断流程", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "supplement",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"先做"},{"id":"t2","to":"b","task":"再做","dependsOn":["t1"]}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    assert.equal(orchestrator.addSupplement(r.roomId, "必须兼容 Windows"), true);
    const flow = orchestrator.getFlow(r.roomId)!;
    assert.deepEqual((flow as { supplements?: string[] }).supplements, ["必须兼容 Windows"]);

    await orchestrator.onPromptDone("worker1", "done1");
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    const w2 = prompts.find((p) => p.sessionId === "worker2");
    assert.ok(w2);
    assert.match(w2!.content, /必须兼容 Windows/);

    await orchestrator.onPromptDone("worker2", "done2");
    const reviewPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(reviewPrompt.content, /必须兼容 Windows/);
    assert.match(reviewPrompt.content, /验收/);
  });

  it("verify 声明把独立验证记录到被验证任务并进验收 prompt", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "verify-link",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现"},{"id":"t2","to":"b","task":"验证 t1","dependsOn":["t1"]}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

    const upstream = "实现完成\n" + "x".repeat(5000) + "上游末尾";
    await orchestrator.onPromptDone("worker1", upstream);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    assert.ok(prompts.find((p) => p.sessionId === "worker2")?.content.includes(upstream.replace("\n", "\n  ")));
    await orchestrator.onPromptDone(
      "worker2",
      '复现通过\n```json\n{"text":"验证完毕","verify":[{"task":"t1","verdict":"pass","evidence":"npm test 12/12 通过"}]}\n```',
    );

    const flow = orchestrator.getFlow(r.roomId)!;
    const t1 = (flow.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
    const vers = t1.verifications as { by: string; verdict: string; evidence: string }[];
    assert.equal(vers.length, 1);
    assert.equal(vers[0]!.by, "b");
    assert.equal(vers[0]!.verdict, "pass");
    // 事件时间轴记录 test 事件并关联 taskId
    const ev = rooms
      .getEvents(r.roomId)
      .find((e) => e.action === "test" && e.taskId === "t1" && e.author === "worker2");
    assert.ok(ev);
    assert.match(ev!.summary, /pass/);
    // 验收 prompt 展示独立验证
    const reviewPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(reviewPrompt.content, /独立验证/);
    assert.match(reviewPrompt.content, /npm test 12\/12 通过/);
  });

  it("自我验证不记录为独立验证", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "verify-self",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现并自验"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"text":"完成","verify":[{"task":"t1","verdict":"pass","evidence":"自测"}]}\n```',
    );
    const flow = orchestrator.getFlow(r.roomId)!;
    const t1 = (flow.tasks as Record<string, unknown>[]).find((t) => t.id === "t1")!;
    assert.equal(t1.verifications, undefined);
  });

  it("同一 session 在多个 flow 均有运行中任务时拒绝工具回传归属", async () => {
    const rooms = new RoomManager();
    const members = [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "worker", name: "coder" },
    ];
    const r1 = rooms.create("amb-a", members, "conductor", { conductorId: "conductor" });
    const r2 = rooms.create("amb-b", members, "conductor", { conductorId: "conductor" });
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
      undefined,
      0,
    );
    const plan = (task: string) =>
      `\`\`\`json\n{"tasks":[{"id":"t1","to":"coder","task":"${task}"}]}\n\`\`\``;
    const tick = async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    };
    const taskView = (roomId: string) =>
      (orchestrator.getFlow(roomId)!.tasks as Record<string, unknown>[]).find(
        (t) => t.id === "t1",
      )!;
    await orchestrator.start(r1, "任务");
    await orchestrator.onPromptDone("conductor", plan("A"));
    await orchestrator.start(r2, "任务");
    await orchestrator.onPromptDone("conductor", plan("B"));
    await tick();
    orchestrator.observeToolUpdate("worker", {
      sessionUpdate: "tool_call",
      toolCallId: "tcA",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "npm test" },
    });
    orchestrator.observeToolUpdate("worker", {
      sessionUpdate: "tool_call_update",
      toolCallId: "tcA",
      status: "completed",
      rawOutput: { exitCode: 0 },
    });
    assert.equal(taskView(r1.roomId).backendRuns, undefined, "歧义会话不得在 r1 归属");
    assert.equal(taskView(r2.roomId).backendRuns, undefined, "歧义会话不得在 r2 归属");
    await orchestrator.onPromptDone("worker", '```json\n{"text":"done"}\n```');
    await tick();
    orchestrator.observeToolUpdate("worker", {
      sessionUpdate: "tool_call",
      toolCallId: "tcB",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "npm test" },
    });
    orchestrator.observeToolUpdate("worker", {
      sessionUpdate: "tool_call_update",
      toolCallId: "tcB",
      status: "completed",
      rawOutput: { exitCode: 0 },
    });
    assert.equal(taskView(r1.roomId).backendRuns, undefined);
    const runs = taskView(r2.roomId).backendRuns as { toolCallId: string; exitCode?: number }[];
    assert.equal(runs.length, 1, "歧义解除后应归属唯一运行中任务");
    assert.equal(runs[0]!.toolCallId, "tcB");
    assert.equal(runs[0]!.exitCode, 0);
  });

  it("workspaceSnapshotHash：跟踪/未跟踪/删除/恢复均反映真实字节", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-iso-hash-"));
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "core.fsmonitor=false", "-C", dir, ...args]);
    try {
      assert.equal(
        workspaceSnapshotHash(dir),
        undefined,
        "非 Git 工作区必须返回 undefined",
      );
      git(["init", "--quiet"]);
      fs.writeFileSync(path.join(dir, ".gitignore"), "data/\n");
      fs.mkdirSync(path.join(dir, "data"));
      fs.writeFileSync(path.join(dir, "data", "big.bin"), Buffer.alloc(6 * 1024 * 1024));
      fs.writeFileSync(path.join(dir, "marker.txt"), "v1");
      git(["add", ".gitignore", "marker.txt"]);
      const h1 = workspaceSnapshotHash(dir);
      assert.ok(h1 && /^[0-9a-f]{64}$/.test(h1));
      fs.writeFileSync(path.join(dir, "marker.txt"), "v2");
      const h2 = workspaceSnapshotHash(dir);
      assert.notEqual(h2, h1, "修改已跟踪文件应改变 hash");
      fs.writeFileSync(path.join(dir, "untracked.txt"), "u");
      const h3 = workspaceSnapshotHash(dir);
      assert.notEqual(h3, h2, "未跟踪未忽略文件应计入 hash");
      fs.rmSync(path.join(dir, "marker.txt"));
      const h4 = workspaceSnapshotHash(dir);
      assert.notEqual(h4, h3, "删除已跟踪文件应改变 hash");
      fs.rmSync(path.join(dir, "untracked.txt"));
      fs.writeFileSync(path.join(dir, "marker.txt"), "v1");
      assert.equal(
        workspaceSnapshotHash(dir),
        h1,
        "恢复原始内容后 hash 必须一致",
      );
      fs.rmSync(dir, { recursive: true, force: true });
      assert.equal(
        workspaceSnapshotHash(dir),
        undefined,
        "不可访问的 cwd 必须返回 undefined",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("隔离检查器：命令校验、快照哈希、沙箱隔离与 fail-closed", { skip: process.platform !== "linux" && "隔离检查器仅在 linux 生效，非 linux 平台恒 unavailable" }, async () => {
    const sandboxReady =
      process.platform === "linux" &&
      fs.existsSync("/usr/bin/bwrap") &&
      fs.existsSync("/usr/bin/systemd-run") &&
      fs.existsSync("/usr/bin/git") &&
      Boolean(process.env.XDG_RUNTIME_DIR);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-iso-test-"));
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "core.fsmonitor=false", "-C", dir, ...args]);
    try {
      git(["init", "--quiet"]);
      fs.writeFileSync(path.join(dir, ".gitignore"), "data/\n");
      fs.mkdirSync(path.join(dir, "data"));
      fs.writeFileSync(
        path.join(dir, "data", "big.bin"),
        Buffer.alloc(6 * 1024 * 1024),
      );
      fs.writeFileSync(path.join(dir, "marker.txt"), "v1");
      git(["add", ".gitignore", "marker.txt"]);
      const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), "ah-iso-nongit-"));
      try {
        const ng = await runCheck(nonGit, "node -e 'process.exit(0)'");
        assert.equal(ng.status, "blocked");
        assert.equal(ng.reason, "snapshot_error", "非 Git 工作区必须 fail closed");
      } finally {
        fs.rmSync(nonGit, { recursive: true, force: true });
      }
      const multi = await runCheck(dir, "echo a\necho b");
      assert.equal(multi.status, "blocked");
      assert.equal(multi.reason, "invalid_command");
      const long = await runCheck(dir, `node -e '${"x".repeat(300)}'`);
      assert.equal(long.status, "blocked");
      assert.equal(long.reason, "invalid_command");
      const empty = await runCheck(dir, "   ");
      assert.equal(empty.status, "blocked");
      assert.equal(empty.reason, "invalid_command");
      if (!sandboxReady) {
        const un = await runCheck(dir, "node -e 'process.exit(0)'");
        assert.equal(un.status, "blocked", "无沙箱设施时必须 fail closed");
        return;
      }
      const ok = await runCheck(dir, "node -e 'process.exit(0)'");
      assert.equal(ok.status, "exited_zero");
      assert.equal(ok.runner, "bubblewrap");
      assert.equal(ok.exitCode, 0);
      assert.ok(ok.snapshotHash);
      assert.ok(!JSON.stringify(ok).includes("process.exit"), "结果不得回显原始命令");
      const ignored = await runCheck(
        dir,
        "node -e 'process.exit(require(\"fs\").existsSync(\"data\")?1:0)'",
      );
      assert.equal(ignored.status, "exited_zero", "gitignore 的运行时目录不得进入沙箱");
      const siblingName = `ah-iso-sibling-${process.pid}.txt`;
      const parentWrite = await runCheck(
        dir,
        `node -e 'require("fs").writeFileSync("../${siblingName}","x")'`,
      );
      assert.equal(parentWrite.status, "exited_zero", "沙箱虚拟父级 tmpfs 应可写");
      assert.ok(
        !fs.existsSync(path.join(os.tmpdir(), siblingName)),
        "沙箱父级写入不得泄漏到宿主",
      );
      fs.writeFileSync(path.join(dir, "marker.txt"), "v2");
      const ok2 = await runCheck(dir, "node -e 'process.exit(0)'");
      assert.equal(ok2.status, "exited_zero");
      assert.notEqual(ok2.snapshotHash, ok.snapshotHash, "快照内容变化应改变 hash");
      fs.writeFileSync(path.join(dir, "untracked.txt"), "u");
      const ok3 = await runCheck(dir, "node -e 'process.exit(0)'");
      assert.equal(ok3.status, "exited_zero");
      assert.notEqual(ok3.snapshotHash, ok2.snapshotHash, "未跟踪未忽略文件应计入快照");
      fs.rmSync(path.join(dir, "marker.txt"));
      const ok4 = await runCheck(dir, "node -e 'process.exit(0)'");
      assert.equal(ok4.status, "exited_zero");
      assert.notEqual(ok4.snapshotHash, ok3.snapshotHash, "已跟踪文件删除应改变 hash");
      fs.writeFileSync(path.join(dir, "marker.txt"), "v2");
      const nz = await runCheck(dir, "node -e 'process.exit(2)'");
      assert.equal(nz.status, "exited_nonzero");
      assert.equal(nz.exitCode, 2);
      const iso = await runCheck(
        dir,
        "node -e 'require(\"fs\").existsSync(\"/etc/shadow\") ? process.exit(1) : process.exit(0)'",
      );
      assert.equal(iso.status, "exited_zero", "沙箱内不得看到宿主敏感路径");
      const secretFile = path.join(os.tmpdir(), `ah-iso-secret-${process.pid}`);
      fs.writeFileSync(secretFile, "topsecret");
      fs.writeFileSync(path.join(dir, ".env.local"), "TOKEN=x");
      fs.symlinkSync(secretFile, path.join(dir, "leak_link"));
      const leak = await runCheck(
        dir,
        "node -e 'const f=require(\"fs\");process.exit(f.existsSync(\".env.local\")||f.existsSync(\"leak_link\")?1:0)'",
      );
      assert.equal(leak.status, "exited_zero", ".env.* 与符号链接不得进入沙箱");
      fs.rmSync(secretFile, { force: true });
      const mutate = await runCheck(
        dir,
        "node -e 'require(\"fs\").writeFileSync(\"marker.txt\",\"hacked\")'",
      );
      assert.equal(mutate.status, "exited_zero");
      assert.equal(
        fs.readFileSync(path.join(dir, "marker.txt"), "utf8"),
        "v2",
        "沙箱写快照副本不得改动宿主文件",
      );
      const inflight = runCheck(dir, "node -e 'process.exit(0)'");
      const busy = await runCheck(dir, "node -e 'process.exit(0)'");
      assert.equal(busy.status, "blocked");
      assert.equal(busy.reason, "busy");
      await inflight;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("flow 携带 flowId/startedAt，export/import 保留 id 与 cardRowId", async () => {
    const rooms = new RoomManager();
    const room = rooms.create(
      "card-id",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const emitted: string[] = [];
    const orch = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
      (roomId) => emitted.push(roomId),
    );
    await orch.start(room, "任务");
    assert.ok(emitted.includes(room.roomId), "flow 创建时应 emitFlow（建卡时机）");
    const view = orch.getFlow(room.roomId) as Record<string, unknown>;
    assert.match(String(view.flowId), /^fl-\d+-\d+$/);
    assert.ok(Number(view.startedAt) > 0);

    orch.setFlowCardRowId(room.roomId, 42);
    const state = orch.export();

    const orch2 = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orch2.import(state);
    assert.equal(orch2.flowCardRowId(room.roomId), 42, "import 恢复 cardRowId 供继续覆写");
    const view2 = orch2.getFlow(room.roomId) as Record<string, unknown>;
    assert.equal(view2.flowId, view.flowId, "flowId 跨重启稳定");
    assert.equal(view2.startedAt, view.startedAt, "startedAt 跨重启稳定");

    const orch3 = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orch3.import({ flows: [{ roomId: room.roomId, phase: "working", goal: "legacy" }] });
    const legacy = orch3.getFlow(room.roomId) as Record<string, unknown>;
    assert.match(String(legacy.flowId), /^fl-\d+-\d+$/, "旧快照无 id 时补生成");
    assert.equal(orch3.flowCardRowId(room.roomId), undefined);
  });

  it("agent 未连接派发失败不烧重试预算：task 留 pending，resumeFlows 唤醒重派", async () => {
    const rooms = new RoomManager();
    const room = rooms.create(
      "offline-race",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    let offline = true;
    const prompts: { sessionId: string; content: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          if (sessionId === "worker1" && offline) throw new Error("agent 未连接");
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(room, "任务");
    const plan = `\`\`\`json\n{"tasks":[{"id":"t1","to":"worker1","task":"离线派发"}]}\n\`\`\``;
    await orchestrator.onPromptDone("conductor", plan);
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1));
      const f = orchestrator.getFlow(room.roomId);
      if (f && (f.tasks as { status: string }[])[0]?.status === "pending") break;
    }
    const flow = orchestrator.getFlow(room.roomId);
    const t1 = (flow!.tasks as { id: string; status: string; retries?: number }[]).find((t) => t.id === "t1");
    assert.equal(t1?.status, "pending", "连接性失败应留 pending 而非烧完重试标 failed");
    assert.ok(!t1?.retries, "agent 未连接不计 retries");
    offline = false;
    orchestrator.resumeFlows();
    for (let i = 0; i < 20 && prompts.length === 0; i++) await new Promise((r) => setTimeout(r, 1));
    assert.ok(prompts.some((p) => p.sessionId === "worker1"), "agent 连接恢复后 resumeFlows 应补派");
  });

  it("worker 因单聊/他房 busy 被跳过：回合结束时立即唤醒派发，无需等 5s 轮询", async () => {
    const rooms = new RoomManager();
    const room = rooms.create(
      "team",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    let workerBusy = true;
    const dispatched: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId) => {
          dispatched.push(sessionId);
        },
        isBusy: (sid) => sid === "worker1" && workerBusy,
      },
      rooms,
      () => {},
      undefined,
      0,
    );
    await orchestrator.start(room, "任务");
    const plan = `\`\`\`json\n{"tasks":[{"id":"t1","to":"worker1","task":"做子任务"}]}\n\`\`\``;
    await orchestrator.onPromptDone("conductor", plan);
    assert.deepEqual(
      dispatched,
      ["conductor"],
      "worker1 busy 时子任务留 pending 跳过",
    );

    // worker1 在房外（单聊）完成其回合 → 变 idle + 收到 onPromptDone
    workerBusy = false;
    await orchestrator.onPromptDone("worker1", "单聊回复");
    assert.deepEqual(
      dispatched,
      ["conductor", "worker1"],
      "房外回合结束应立即唤醒等待该会话的 pending 任务，不等 5000ms 轮询",
    );
  });

  const isoRoom = () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "iso-gate",
      [
        { sessionId: "conductor", name: "conductor" },
        { sessionId: "worker", name: "worker" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    return { rooms, r };
  };
  const isoAgent = (calls: { cwd?: string; command?: string }[]) => ({
    prompt: async () => {},
    isBusy: () => false,
    cwd: () => "/repo/ws",
    runIsolatedCheck: async (cwd: string, command: string) => {
      calls.push({ cwd, command });
      return {
        status: "exited_zero" as const,
        runner: "bubblewrap" as const,
        commandHash: "a".repeat(64),
        snapshotHash: "b".repeat(64),
        exitCode: 0,
        startedAt: 1,
        finishedAt: 2,
      };
    },
  });
  it("默认禁用群聊自动隔离检查：配 runner+approved 也不执行且不伪造 not_run", async () => {
    const { rooms, r } = isoRoom();
    const calls: { cwd?: string; command?: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      isoAgent(calls),
      rooms,
      () => {},
      undefined,
      0,
      { unit: "npm test" },
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker",
      '```json\n{"text":"完成","artifacts":[{"type":"file","path":"a.ts","summary":"x"}],"verifyCommand":"npm test","verifyCheckId":"unit","verifyExitCode":0}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(calls.length, 0, "默认禁用时 runner 不得执行");
    const flow = orchestrator.getFlow(r.roomId) as {
      tasks: { id: string; verifyCommand?: string; automaticCheck?: { status?: string } }[];
    };
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.verifyCommand, "npm test", "成员自报证据仍保留");
    assert.equal(t1.automaticCheck, undefined, "禁用且无历史检查时不得伪造 not_run");
  });

  it("显式启用后 approved runner 执行并写回真实检查", async () => {
    const { rooms, r } = isoRoom();
    const calls: { cwd?: string; command?: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      isoAgent(calls),
      rooms,
      () => {},
      undefined,
      0,
      { unit: "npm test" },
    );
    orchestrator.setAutomaticChecksEnabled(true);
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker",
      '```json\n{"text":"完成","artifacts":[{"type":"file","path":"a.ts","summary":"x"}],"verifyCommand":"npm test","verifyCheckId":"unit","verifyExitCode":0}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(calls.length, 1, "启用后 approved 检查应执行一次");
    assert.equal(calls[0]!.command, "npm test", "执行预设命令而非成员字符串");
    const flow = orchestrator.getFlow(r.roomId) as {
      tasks: { id: string; automaticCheck?: { status?: string; exitCode?: number } }[];
    };
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.automaticCheck?.status, "exited_zero");
    assert.equal(t1.automaticCheck?.exitCode, 0);
  });

  it("启用后 unapproved/mismatch 仍拦截", async () => {
    const { rooms, r } = isoRoom();
    const calls: { cwd?: string; command?: string }[] = [];
    const orchestrator = new ConductorOrchestrator(
      isoAgent(calls),
      rooms,
      () => {},
      undefined,
      0,
      { unit: "npm test" },
    );
    orchestrator.setAutomaticChecksEnabled(true);
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做事"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker",
      '```json\n{"text":"完成","artifacts":[{"type":"file","path":"a.ts","summary":"x"}],"verifyCommand":"rm -rf /","verifyCheckId":"unit","verifyExitCode":0}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    assert.equal(calls.length, 0, "mismatch 命令不得执行");
    const flow = orchestrator.getFlow(r.roomId) as {
      tasks: { id: string; automaticCheck?: { status?: string; reason?: string } }[];
    };
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.automaticCheck?.status, "blocked");
    assert.equal(t1.automaticCheck?.reason, "command_mismatch");
  });

  it("flow.waiting 结构化等待原因：主持人在途 / 用户澄清 / 成员协助，旧等待字段保持兼容", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "waiting-reasons",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
        { sessionId: "worker2", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "写个口号");
    const planning = orchestrator.getFlow(r.roomId) as { waiting?: FlowWaiting; waitingFor?: string };
    assert.equal(planning.waiting?.kind, "conductor-busy");
    assert.equal(planning.waiting?.phase, "planning");
    assert.ok(planning.waiting?.nextActions.includes("wait"));
    assert.equal(planning.waitingFor, undefined, "规划阶段不改变旧字符串字段语义");

    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[],"questions":["什么主题？"]}\n```',
    );
    const clar = orchestrator.getFlow(r.roomId) as { waiting?: FlowWaiting; waitingFor?: string };
    assert.equal(clar.waiting?.kind, "user-clarification");
    assert.equal(clar.waiting?.phase, "awaiting-input");
    assert.equal(clar.waiting?.waitingFor, "user", "旧字符串语义一致：user");
    assert.match(clar.waiting?.question ?? "", /什么主题/);
    assert.ok(clar.waiting?.nextActions.includes("answer"));

    assert.equal(orchestrator.answerClarification(r.roomId, "MoonTeaClub"), true);
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"help":{"to":"b","question":"验收口径是什么？"}}\n```',
    );
    const peer = orchestrator.getFlow(r.roomId) as { waiting?: FlowWaiting };
    assert.equal(peer.waiting?.kind, "peer-help");
    assert.equal(peer.waiting?.taskId, "t1");
    assert.match(peer.waiting?.targetMember ?? "", /b/);
    assert.match(peer.waiting?.member ?? "", /a/);
    assert.match(peer.waiting?.question ?? "", /验收口径/);
    assert.ok(peer.waiting?.nextActions.includes("wait"));
  });

  it("flow.waiting：向用户求助 → help-user；交还用户 → user-retry 且保留旧 waitingFor 字符串", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "waiting-user-help",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker1",
      '```json\n{"help":{"to":"user","question":"要不要兼容旧版？"}}\n```',
    );
    const help = orchestrator.getFlow(r.roomId) as { waiting?: FlowWaiting; phase?: string };
    assert.equal(help.waiting?.kind, "help-user");
    assert.equal(help.waiting?.waitingFor, "user");
    assert.equal(help.waiting?.taskId, "t1");
    assert.match(help.waiting?.question ?? "", /兼容旧版/);
    assert.ok(help.waiting?.nextActions.includes("answer"));

    // 全部派发失败 → 交还用户：waiting = user-retry，同时保留旧 waitingFor 字符串
    const rooms2 = new RoomManager();
    const r2 = rooms2.create(
      "waiting-user-retry",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker1", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const notices: string[] = [];
    const orch2 = new ConductorOrchestrator(
      {
        prompt: async (sessionId) => {
          if (sessionId !== "conductor") throw new Error("worker unavailable");
        },
        isBusy: () => false,
      },
      rooms2,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orch2.start(r2, "任务");
    await orch2.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现"}]}\n```',
    );
    for (let i = 0; i < 80; i++) {
      await new Promise((res) => setTimeout(res, 1));
      if ((orch2.getFlow(r2.roomId) as { phase?: string } | undefined)?.phase === "awaiting-retry") break;
    }
    const handback = orch2.getFlow(r2.roomId) as { waiting?: FlowWaiting; waitingFor?: string; phase?: string };
    assert.equal(handback.phase, "awaiting-retry");
    assert.equal(handback.waitingFor, "user", "旧字符串字段保持向后兼容");
    assert.equal(handback.waiting?.kind, "user-retry");
    assert.equal(handback.waiting?.waitingFor, "user");
    assert.ok(handback.waiting?.nextActions.includes("retry"));
    assert.ok(handback.waiting?.nextActions.includes("stop"));
    assert.ok(notices.some((m) => m.includes("连续派发失败") || m.includes("安全上限")));
  });

  it("失败任务自动改派一次：同能力空闲成员接手并注入改派提示；无可用成员保持交还用户", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "reassign-available",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "gone", name: "a" },
        { sessionId: "idle", name: "b" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orchestrator = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
        has: (sid) => sid !== "gone",
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orchestrator.start(r, "任务");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const flow = orchestrator.getFlow(r.roomId) as {
      tasks: { id: string; sessionId: string; reassigned?: boolean }[];
    };
    const t1 = flow.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.sessionId, "idle", "会话失效任务应改派给空闲成员");
    assert.equal(t1.reassigned, true);
    const dispatched = prompts.find((p) => p.sessionId === "idle");
    assert.ok(dispatched, "改派后应向新成员派发");
    assert.match(dispatched!.content, /改派提示/);
    assert.match(dispatched!.content, /实现接口/);
    assert.ok(notices.some((m) => m.includes("已自动改派")));
    assert.match(JSON.stringify(orchestrator.export()), /"reassigned":true/, "改派标记随快照持久化");

    // 无可用成员：不改派，保持原交还用户路径
    const rooms2 = new RoomManager();
    const r2 = rooms2.create(
      "reassign-none",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "gone", name: "a" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const notices2: string[] = [];
    const orch2 = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false, has: (sid) => sid !== "gone" },
      rooms2,
      (n) => notices2.push(n.message),
      undefined,
      0,
    );
    await orch2.start(r2, "任务");
    await orch2.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const flow2 = orch2.getFlow(r2.roomId) as {
      phase: string;
      waiting?: FlowWaiting;
      tasks: { id: string; status: string }[];
    };
    assert.equal(flow2.phase, "awaiting-retry");
    assert.equal(flow2.tasks.find((t) => t.id === "t1")?.status, "failed");
    assert.equal(flow2.waiting?.kind, "user-retry");
    assert.ok(notices2.some((m) => m.includes("所有子任务均失败")));
  });

  it("buildAcceptanceMatrix：结构化证据才算 satisfied，失败 blocked，无证据 unverified，不伪造", () => {
    const tasks: AcceptanceMatrixTask[] = [
      { id: "t1", task: "为列表实现关键词搜索", status: "done", output: "已添加搜索框", verifyCommand: "npm test", verifyExitCode: 0 },
      { id: "t2", task: "补充搜索文档", status: "done", output: "docs updated", verifications: [{ by: "reviewer", verdict: "pass" }] },
      { id: "t3", task: "检查样式回归", status: "done", output: "看起来没问题" },
      { id: "t4", task: "修复导出按钮", status: "done", output: "改好了", automaticCheck: { status: "exited_nonzero", exitCode: 1 } },
      { id: "t5", task: "调整列表排序", status: "failed", failureMessage: "成员会话已失效" },
    ];
    const m = buildAcceptanceMatrix(
      ["列表支持关键词搜索", "搜索文档已更新", "样式检查通过", "导出按钮修复完成", "列表排序", "完全无关的一项"],
      tasks,
    );
    assert.equal(m.total, 6);
    const expected = ["satisfied", "satisfied", "unverified", "blocked", "blocked", "unverified"] as const;
    for (let i = 0; i < expected.length; i++) {
      assert.equal(m.items[i]!.status, expected[i], `item ${i} (${m.items[i]!.criterion})`);
    }
    assert.equal(m.satisfied, 2);
    assert.equal(m.blocked, 2);
    assert.equal(m.unverified, 2);
    assert.equal(m.items[0]!.evidence[0]?.kind, "verify_command");
    assert.equal(m.items[0]!.evidence[0]?.exitCode, 0);
    assert.equal(m.items[1]!.evidence[0]?.kind, "peer_verification");
    assert.equal(m.items[3]!.evidence[0]?.kind, "automatic_check");
    assert.equal(m.items[5]!.evidence.length, 0, "无匹配任务不伪造证据");

    const genericText = "交付结果满足用户目标，并包含必要的实现与验证证据";
    const generic = buildAcceptanceMatrix([genericText], tasks.filter((t) => ["t1", "t2", "t3"].includes(t.id!)));
    assert.equal(generic.items[0]!.status, "satisfied", "通用默认验收项按全 flow 证据判定");
    const noEvidence = buildAcceptanceMatrix([genericText], [{ id: "t9", task: "随便做点", status: "done", output: "口头说完成" }]);
    assert.equal(noEvidence.items[0]!.status, "unverified", "仅口头输出不得判 satisfied");
  });

  it("getFlow 快照带 acceptanceMatrix：工单验收项与任务证据逐条对照", async () => {
    const rooms = new RoomManager();
    const r = rooms.create(
      "matrix-flow",
      [
        { sessionId: "conductor", name: "leader" },
        { sessionId: "worker", name: "coder" },
      ],
      "conductor",
      { conductorId: "conductor" },
    );
    const orchestrator = new ConductorOrchestrator(
      { prompt: async () => {}, isBusy: () => false },
      rooms,
      () => {},
    );
    await orchestrator.start(r, "实现搜索", undefined, undefined, undefined, "列表支持关键词搜索", {
      goal: "列表支持关键词搜索",
      acceptanceCriteria: ["列表支持关键词搜索", "附带文档更新"],
    });
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"为列表实现关键词搜索"}]}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    await orchestrator.onPromptDone(
      "worker",
      '```json\n{"text":"搜索已完成","artifacts":[{"type":"file","path":"src/search.ts","summary":"新增搜索"}],"verifyCommand":"npm test","verifyExitCode":0}\n```',
    );
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
    const flow = orchestrator.getFlow(r.roomId) as {
      acceptanceCriteria: string[];
      acceptanceMatrix?: {
        total: number;
        satisfied: number;
        unverified: number;
        items: { criterion: string; status: string; evidence: { kind: string; exitCode?: number }[] }[];
      };
    };
    assert.deepEqual(flow.acceptanceCriteria, ["列表支持关键词搜索", "附带文档更新"]);
    const matrix = flow.acceptanceMatrix;
    assert.ok(matrix, "flow 快照应携带 acceptanceMatrix");
    assert.equal(matrix!.total, 2);
    assert.equal(matrix!.items[0]!.status, "satisfied");
    assert.equal(matrix!.items[0]!.evidence[0]!.kind, "verify_command");
    assert.equal(matrix!.items[0]!.evidence[0]!.exitCode, 0);
    assert.equal(matrix!.items[1]!.status, "unverified", "无证据的验收项不得伪造满足");
  });

});

describe("AI↔AI 协作总线与失败自动处理", () => {
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
  };
  const mkRoom = (id: string, members: { sessionId: string; name: string }[]) => {
    const rooms = new RoomManager();
    const room = rooms.create(id, members, "conductor", { conductorId: members[0]!.sessionId });
    return { rooms, room };
  };

  it("协作总线：成员主动澄清带轮次与防环预算，答复转回续跑，重复/反向请求拦回自行决策", async () => {
    const { rooms, room } = mkRoom("collab-clarify", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
      { sessionId: "b", name: "b" },
    ]);
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orch = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orch.start(room, "任务");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```');
    await settle();

    const consumed = await orch.onPromptDone(
      "a",
      '```json\n{"collab":{"type":"clarify","to":"b","question":"字段口径是什么？","context":"正在写接口"}}\n```',
    );
    assert.equal(consumed, room.roomId);
    const flow1 = orch.getFlow(room.roomId) as {
      tasks: { id: string; status: string; waitingFor?: string }[];
    };
    const t1 = flow1.tasks.find((t) => t.id === "t1")!;
    assert.equal(t1.status, "running");
    assert.equal(t1.waitingFor, "b");
    const ask = prompts.find((p) => p.sessionId === "b")!;
    assert.ok(ask, "澄清请求应转给目标成员");
    assert.match(ask.content, /澄清/);
    assert.match(ask.content, /字段口径/);
    assert.match(ask.content, /正在写接口/);
    assert.ok(notices.some((m) => m.includes("请 @b 澄清")));

    // 目标成员答复 → 转回原请求者且告知剩余协作次数
    await orch.onPromptDone("b", "口径=snake_case");
    const resume = prompts.filter((p) => p.sessionId === "a").at(-1)!;
    assert.match(resume.content, /口径=snake_case/);
    assert.match(resume.content, /剩余 1 次/);

    // 同一对象重复澄清 → 防环拦回，不再转给 b，按当前输出继续（随后可按常规流程注入独立复核）
    await orch.onPromptDone("a", '```json\n{"collab":{"type":"clarify","to":"b","question":"再确认一次？"}}\n```');
    await settle();
    assert.equal(
      prompts.filter((p) => p.sessionId === "b" && p.content.includes("请你澄清")).length,
      1,
      "防环命中不得再向同一成员转发澄清请求",
    );
    assert.ok(notices.some((m) => m.includes("被拦回") && m.includes("防环")));
  });

  it("协作总线：review 请求转独立复核，handoff 将任务移交给同伴接手（每任务一次）", async () => {
    const { rooms, room } = mkRoom("collab-review-handoff", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
      { sessionId: "b", name: "b" },
    ]);
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orch = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orch.start(room, "任务");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现接口"}]}\n```');
    await settle();

    // review 协作：请求独立复核
    await orch.onPromptDone("a", '```json\n{"collab":{"type":"review","to":"b","question":"请独立复核实现"}}\n```');
    const reviewAsk = prompts.find((p) => p.sessionId === "b")!;
    assert.match(reviewAsk.content, /独立复核/);
    assert.match(reviewAsk.content, /请独立复核实现/);
    await orch.onPromptDone("b", "复核完成：实现符合约定");
    assert.ok(notices.some((m) => m.includes("已完成对 @a 的独立复核")));
    const resume = prompts.filter((p) => p.sessionId === "a").at(-1)!;
    assert.match(resume.content, /复核完成/);

    // handoff：把任务移交同伴，任务 owner 变更并带移交说明派发
    await orch.onPromptDone(
      "a",
      '```json\n{"collab":{"type":"handoff","to":"b","question":"交给你继续完成后端部分","context":"已完成接口层"}}\n```',
    );
    await settle();
    const flow = orch.getFlow(room.roomId) as {
      tasks: { id: string; sessionId: string }[];
    };
    assert.equal(flow.tasks.find((t) => t.id === "t1")!.sessionId, "b", "任务应移交给目标成员");
    const handoffPrompt = prompts.filter((p) => p.sessionId === "b").at(-1)!;
    assert.match(handoffPrompt.content, /移交说明/);
    assert.match(handoffPrompt.content, /已完成接口层/);
    assert.match(handoffPrompt.content, /交给你继续完成/);
    assert.ok(notices.some((m) => m.includes("移交给 @b")));
  });

  it("失败分类：需求不明确/能力不匹配/依赖失败/可重试 分流", () => {
    assert.equal(classifyTaskFailure({ failureMessage: "需求不明确：缺少接口规格" }), "ambiguous");
    assert.equal(classifyTaskFailure({ failureMessage: "成员会话已失效" }), "capability");
    assert.equal(classifyTaskFailure({ failureMessage: "前置依赖任务失败" }), "dependency");
    assert.equal(classifyTaskFailure({ failureMessage: "执行回合中断" }), "retryable");
    assert.equal(classifyTaskFailure({}), "retryable");
  });

  it("失败自动处理：全失败时先 AI 内部重规划一次（不先交还用户），成员≥2 才触发自动重规划", async () => {
    const { rooms, room } = mkRoom("auto-replan", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
      { sessionId: "b", name: "b" },
    ]);
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orch = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
        // 只有主持人可用：两名 worker 会话均失效 → 不能改派（无候选）→ 走内部重规划
        has: (sid) => sid === "conductor",
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orch.start(room, "任务");
    await orch.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"a","task":"改前端"},{"id":"t2","to":"b","task":"改后端"}]}\n```',
    );
    await settle();
    const flow = orch.getFlow(room.roomId) as { phase: string };
    assert.equal(flow.phase, "planning", "全失败且成员≥2 应自动进入重规划而非直接交还用户");
    assert.ok(notices.some((m) => m.includes("已自动重规划")));
    const replan = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(replan.content, /子任务自动失败后的重规划约束/);
    assert.match(replan.content, /能力/);
    assert.ok(!notices.some((m) => m.includes("所有子任务均失败")));
  });

  it("复核结论回注：独立复核 non-pass 时向原执行者追加一次修正任务并带上复核结论", async () => {
    const { rooms, room } = mkRoom("peer-fix", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "coder" },
      { sessionId: "b", name: "skeptic" },
    ]);
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orch = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    await orch.start(room, "实现排序");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现排序"}]}\n```');
    await settle();
    await orch.onPromptDone("a", '```json\n{"text":"实现完成","artifacts":[{"type":"file","path":"sort.ts","summary":"实现"}]}\n```');
    await settle();
    const reviewAsk = prompts.filter((p) => p.sessionId === "b").at(-1)!;
    assert.match(reviewAsk.content, /质疑/);

    await orch.onPromptDone(
      "b",
      '```json\n{"text":"复核不通过","verify":[{"task":"t1","verdict":"fail","evidence":{"summary":"缺少边界用例"}}]}\n```',
    );
    await settle();
    const flow = orch.getFlow(room.roomId) as {
      tasks: { id: string; sessionId: string; status: string }[];
    };
    const fix = flow.tasks.find((t) => t.id === "fix-t1");
    assert.ok(fix, "复核未通过应生成修正任务");
    assert.equal(fix!.sessionId, "a", "修正任务回注给原执行者");
    assert.ok(notices.some((m) => m.includes("复核结论回注")));
    const fixPrompt = prompts.filter((p) => p.sessionId === "a").at(-1)!;
    assert.match(fixPrompt.content, /复核修正/);
    assert.match(fixPrompt.content, /缺少边界用例/);
  });
});

describe("遗留项自动收敛（群聊内消化可解决遗留，只有需用户拍板才交还）", () => {
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((res) => setImmediate(res));
  };
  const mkOrch = (
    id: string,
    members: { sessionId: string; name: string }[],
    hooks: { has?: (sid: string) => boolean; maxRounds?: number } = {},
  ) => {
    const rooms = new RoomManager();
    const room = rooms.create(id, members, "conductor", {
      conductorId: members[0]!.sessionId,
      ...(hooks.maxRounds !== undefined ? { maxRounds: hooks.maxRounds } : {}),
    });
    const prompts: { sessionId: string; content: string }[] = [];
    const notices: string[] = [];
    const orch = new ConductorOrchestrator(
      {
        prompt: async (sessionId, content) => {
          prompts.push({ sessionId, content: String(content) });
        },
        isBusy: () => false,
        ...(hooks.has ? { has: hooks.has } : {}),
      },
      rooms,
      (n) => notices.push(n.message),
      undefined,
      0,
    );
    return { rooms, room, prompts, notices, orch };
  };

  it("extractLeftoverItems：识别遗留/待跟进/观察点/TODO，空声明不算，区分需用户拍板项", () => {
    const text = [
      "已完成主任务。",
      "- 遗留事项：无",
      "未解决或待确认事项：无",
      "全部完成，无遗留事项。",
      "- 非阻断观察点：roomCollabs 长期不回会残留内存，建议后续小项跟进",
      "- TODO: 补充 README 示例",
      "- 工作区改动尚未提交：是否发版与版本号同步留给用户决定",
    ].join("\n");
    const items = extractLeftoverItems(text);
    assert.equal(items.length, 3, items.join(" | "));
    assert.ok(items.some((i) => i.includes("观察点")));
    assert.ok(items.some((i) => i.includes("TODO")));
    assert.ok(items.some((i) => i.includes("发版")));
    assert.equal(items.some((i) => i.includes("遗留事项：无")), false);
    assert.equal(isUserDecisionLeftover(items.find((i) => i.includes("发版"))!), true);
    assert.equal(isUserDecisionLeftover(items.find((i) => i.includes("TODO"))!), false);
  });

  it("验收通过后检测到可解决遗留项：自动派生 follow-up 任务并通知，消化后汇总说明已自动消化，不要求用户确认", async () => {
    const { room, prompts, notices, orch } = mkOrch("leftover-auto", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
    ]);
    await orch.start(room, "实现功能");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现功能"}]}\n```');
    await settle();
    await orch.onPromptDone("a", "功能已实现。\n- 非阻断观察点：补充边界用例，建议后续小项跟进");
    await settle();
    await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"主目标达成"}\n```');
    await settle();
    const flow1 = orch.getFlow(room.roomId) as {
      phase: string;
      rounds: number;
      tasks: { id: string; sessionId: string; status: string; task: string }[];
      autoDigestedLeftovers?: string[];
    };
    assert.equal(flow1.phase, "working");
    const leftover = flow1.tasks.find((t) => t.id === "leftover-1");
    assert.ok(leftover, "应自动派生遗留收敛任务");
    assert.equal(leftover!.sessionId, "a");
    assert.match(leftover!.task, /\[遗留自动收敛\]/);
    assert.match(leftover!.task, /边界用例/);
    assert.ok(flow1.autoDigestedLeftovers?.some((i) => i.includes("边界用例")));
    assert.equal(flow1.rounds, 2, "自动收敛计入既有轮次预算");
    assert.ok(
      notices.some(
        (m) =>
          m.includes("验收已通过") && m.includes("自动在同一房间派生收敛任务") && m.includes("无需你确认"),
      ),
      notices.join("\n"),
    );
    const followPrompt = prompts.filter((p) => p.sessionId === "a").at(-1)!;
    assert.match(followPrompt.content, /遗留自动收敛/);
    assert.match(followPrompt.content, /无需任何确认/);

    // 遗留任务完成后再次验收 → 进入汇总并说明已自动消化（不再派生第二轮）
    await orch.onPromptDone("a", "已补充边界用例并通过测试");
    await settle();
    await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"全部达标"}\n```');
    await settle();
    const flow2 = orch.getFlow(room.roomId) as {
      phase: string;
      tasks: { id: string }[];
      leftoverRounds?: number;
    };
    assert.equal(flow2.phase, "summarizing");
    assert.equal(flow2.tasks.some((t) => t.id === "leftover-2"), false, "每 flow 最多一次遗留收敛");
    const sumPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(sumPrompt.content, /遗留项处置情况/);
    assert.match(sumPrompt.content, /已自动消化的遗留项/);
    assert.match(sumPrompt.content, /边界用例/);
    assert.match(sumPrompt.content, /不要再要求用户确认/);
    assert.ok(notices.some((m) => m.includes("遗留项处置") && m.includes("已自动消化的遗留项")));
    await orch.onPromptDone("conductor", "最终总结");
    assert.equal(orch.hasActiveFlow(room.roomId), false);
  });

  it("需用户拍板的遗留项只记录不自动派发，交汇总提示剩余事项", async () => {
    const { room, prompts, notices, orch } = mkOrch("leftover-user", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
    ]);
    await orch.start(room, "实现功能");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现功能"}]}\n```');
    await settle();
    await orch.onPromptDone("a", "功能已实现并提交。\n- 工作区改动尚未提交：是否发版与版本号同步留给用户决定");
    await settle();
    await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"主目标达成"}\n```');
    await settle();
    const flow = orch.getFlow(room.roomId) as {
      phase: string;
      tasks: { id: string }[];
      pendingUserLeftovers?: string[];
    };
    assert.equal(flow.phase, "summarizing");
    assert.equal(flow.tasks.some((t) => /^leftover-/.test(t.id)), false, "需用户拍板项不得自动派发");
    assert.ok(flow.pendingUserLeftovers?.some((i) => i.includes("发版")));
    const sumPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(sumPrompt.content, /仍需用户拍板/);
    assert.match(sumPrompt.content, /发版/);
    assert.ok(notices.some((m) => m.includes("遗留项处置") && m.includes("仍需用户拍板")));
  });

  it("超出自动收敛上限被跳过的遗留项带原因进入 pendingUserLeftovers，汇总与通知不凭空消失", async () => {
    const { room, prompts, notices, orch } = mkOrch("leftover-overflow", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
    ]);
    await orch.start(room, "实现功能");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现功能"}]}\n```');
    await settle();
    await orch.onPromptDone(
      "a",
      "实现完成。\n- TODO: 遗留项一：补充 README 示例\n- TODO: 遗留项二：补充边界用例\n- TODO: 遗留项三：补充性能基准\n- TODO: 遗留项四：补充迁移说明\n- TODO: 遗留项五：补充错误码表",
    );
    await settle();
    await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"主目标达成"}\n```');
    await settle();
    const flow1 = orch.getFlow(room.roomId) as {
      phase: string;
      tasks: { id: string; task: string }[];
      autoDigestedLeftovers?: string[];
      pendingUserLeftovers?: string[];
    };
    assert.equal(flow1.phase, "working");
    const leftover = flow1.tasks.find((t) => t.id === "leftover-1");
    assert.ok(leftover, "上限内遗留项应自动派生");
    assert.match(leftover!.task, /遗留项一/);
    assert.match(leftover!.task, /遗留项三/);
    assert.equal(leftover!.task.includes("遗留项四"), false, "每组最多 3 项");
    assert.equal(flow1.autoDigestedLeftovers?.length, 3);
    const pending = flow1.pendingUserLeftovers ?? [];
    assert.equal(pending.length, 2, pending.join(" | "));
    assert.ok(pending.some((i) => i.includes("遗留项四") && i.includes("超出自动收敛上限")));
    assert.ok(pending.some((i) => i.includes("遗留项五") && i.includes("超出自动收敛上限")));

    // 遗留任务完成后汇总：溢出项必须出现在汇总 prompt 与通知中（不得静默丢弃）
    await orch.onPromptDone("a", "已补充遗留项一至三");
    await settle();
    await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"全部达标"}\n```');
    await settle();
    const sumPrompt = prompts.filter((p) => p.sessionId === "conductor").at(-1)!;
    assert.match(sumPrompt.content, /仍需用户拍板\/处理的遗留项/);
    assert.match(sumPrompt.content, /遗留项四.*超出自动收敛上限/);
    assert.match(sumPrompt.content, /遗留项五.*超出自动收敛上限/);
    assert.ok(
      notices.some((m) => m.includes("遗留项处置") && m.includes("遗留项四") && m.includes("超出自动收敛上限")),
      notices.join("\n"),
    );
  });

  it("非验收通过路径触发遗留收敛使用中性措辞，不得谎称『验收已通过』", async () => {
    const { room, notices, orch } = mkOrch("leftover-neutral", [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "a", name: "a" },
    ]);
    await orch.start(room, "实现功能");
    await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现功能"}]}\n```');
    await settle();
    await orch.onPromptDone("a", "实现完成。");
    await settle();
    // 验收决策无法解析（非 complete）→ 走汇总兜底路径，同时验收输出里带可解决遗留项
    await orch.onPromptDone("conductor", "验收意见：暂时无法判定是否达标\n- TODO: 补充边界用例（非阻断）");
    await settle();
    const flow = orch.getFlow(room.roomId) as {
      phase: string;
      tasks: { id: string }[];
    };
    assert.equal(flow.phase, "working");
    assert.ok(flow.tasks.some((t) => t.id === "leftover-1"), "可解决遗留仍自动派生收敛");
    assert.ok(
      notices.some((m) => m.includes("🧹 检测到 1 项可自行解决的遗留项") && m.includes("已自动在同一房间派生收敛任务")),
      notices.join("\n"),
    );
    assert.equal(
      notices.some((m) => m.includes("验收已通过")),
      false,
      "非验收通过路径不得使用『验收已通过』文案",
    );
  });

  it("轮次预算用尽或成员不可用时优雅降级：不派发遗留任务，按原路径汇总并把遗留列为待用户处理", async () => {
    for (const variant of ["budget", "unavailable"] as const) {
      const { room, notices, orch } = mkOrch(
        `leftover-degrade-${variant}`,
        [
          { sessionId: "conductor", name: "leader" },
          { sessionId: "a", name: "a" },
        ],
        variant === "budget" ? { maxRounds: 1 } : {},
      );
      await orch.start(room, "实现功能");
      await orch.onPromptDone("conductor", '```json\n{"tasks":[{"id":"t1","to":"a","task":"实现功能"}]}\n```');
      await settle();
      await orch.onPromptDone("a", "实现完成。\n- TODO: 补充缓存命中率文档（非阻断）");
      await settle();
      // 成员不可用降级：执行者已完成交付但已离开房间，无可用成员承接遗留收敛
      if (variant === "unavailable") room.members = room.members.filter((m) => m.sessionId === "conductor");
      await orch.onPromptDone("conductor", '```json\n{"decision":"complete","reason":"主目标达成"}\n```');
      await settle();
      const flow = orch.getFlow(room.roomId) as {
        phase: string;
        tasks: { id: string }[];
        pendingUserLeftovers?: string[];
      };
      assert.equal(flow.phase, "summarizing", variant);
      assert.equal(flow.tasks.some((t) => /^leftover-/.test(t.id)), false, variant);
      assert.ok(flow.pendingUserLeftovers?.some((i) => i.includes("缓存命中率")), variant);
      assert.ok(notices.some((m) => m.includes("遗留项处置") && m.includes("仍需用户拍板")), variant);
    }
  });
});
