import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConductorOrchestrator } from "./conductor.js";
import { RoomManager } from "./room.js";

/** b1：maxRounds 交还后用户明确重试——修复任务必须真正派发，不得空转进汇总 */
function setup(maxRounds: number) {
  const rooms = new RoomManager();
  const room = rooms.create(
    "retry-rounds",
    [
      { sessionId: "conductor", name: "leader" },
      { sessionId: "worker", name: "coder" },
    ],
    "conductor",
    { conductorId: "conductor", maxRounds } as never,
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
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  return { rooms, room, prompts, notices, orchestrator, flush };
}

describe("b1 重试机制：maxRounds 交还后用户重试必须真正派发修复任务", () => {
  it("retryFailedTasks（无 failed 任务）恢复后新任务派发到成员，不空转进汇总", async () => {
    const { room, prompts, notices, orchestrator, flush } = setup(1);
    await orchestrator.start(room, "修复登录缺陷");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"初步修复"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "初修完成");
    await flush();
    assert.equal((orchestrator.getFlow(room.roomId) as { phase: string }).phase, "reviewing");
    // 第 1 轮验收：continue 派修复任务，但 rounds(1) 已达 maxRounds(1) → awaiting-retry
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"边界未覆盖","tasks":[{"id":"t2","to":"worker","task":"补边界修复"}]}\n```',
    );
    await flush();
    const flow = orchestrator.getFlow(room.roomId)!;
    assert.equal((flow as { phase: string }).phase, "awaiting-retry");
    assert.ok(notices.some((m) => m.includes("上限")), "应提示轮次上限交还");
    const workerPromptsBefore = prompts.filter((p) => p.sessionId === "worker").length;

    // 用户点重试：无 failed 任务 → continueFlow 恢复——修复任务必须真正派发
    const ok = orchestrator.retryFailedTasks(room.roomId);
    assert.equal(ok, true);
    await flush();

    const workerPrompts = prompts.filter((p) => p.sessionId === "worker");
    assert.equal(
      workerPrompts.length,
      workerPromptsBefore + 1,
      "重试后必须有新一批次派发到 worker（不得空转）",
    );
    assert.ok(
      workerPrompts.some((p) => p.content.includes("补边界修复")),
      "验收决策中的修复任务必须真正下发（不得被吞）",
    );
    // getFlow 返回快照而非活引用——恢复后必须重新读取
    assert.equal((orchestrator.getFlow(room.roomId) as { phase: string }).phase, "working", "恢复后应回到 working 而非汇总");
  });

  it("重试派发的修复任务完成后验收 complete 才允许进汇总", async () => {
    const { room, prompts, orchestrator, flush } = setup(1);
    await orchestrator.start(room, "目标");
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"tasks":[{"id":"t1","to":"worker","task":"做"}]}\n```',
    );
    await orchestrator.onPromptDone("worker", "done1");
    await flush();
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"continue","reason":"差一步","tasks":[{"id":"t2","to":"worker","task":"收尾"}]}\n```',
    );
    await flush();
    assert.equal((orchestrator.getFlow(room.roomId) as { phase: string }).phase, "awaiting-retry");
    orchestrator.retryFailedTasks(room.roomId);
    await flush();
    // 修复任务执行完成 → 再验收 → complete → 此时进汇总合法
    await orchestrator.onPromptDone("worker", "收尾完成");
    await flush();
    const phase = (orchestrator.getFlow(room.roomId) as { phase: string }).phase;
    assert.ok(phase === "reviewing" || phase === "working", `修复完成后应再验收，got ${phase}`);
    await orchestrator.onPromptDone(
      "conductor",
      '```json\n{"decision":"complete","reason":"已满足"}\n```',
    );
    await flush();
    await orchestrator.onPromptDone("conductor", "最终答复");
    await flush();
    assert.ok(
      prompts.some((p) => p.sessionId === "worker" && p.content.includes("收尾")),
      "汇总前修复任务必须已执行",
    );
  });
});
