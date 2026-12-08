/**
 * fake-acp-agent：真机重启演练用的 ACP stub agent（ndjson stdio JSON-RPC）。
 * 按 session/prompt 文本分流行为：
 * - 含 "OUTWARD"：发 tool_call + agent_message_chunk 通知后挂起（模拟 running+已外发）
 * - 含 "SILENT"：直接挂起不发任何通知（running+无外发）
 * - 含 "主持人" 或 "指挥家"：返回 tasks JSON 代码块（conductor 规划回执）
 * - 其他：echo 简短文本后 end_turn
 * 全部 session/prompt 原文追加落 $FAKE_LOG（演练断言用）。
 */
import * as fs from "node:fs";
import * as readline from "node:readline";
import { createHash } from "node:crypto";

const logPath = process.env.FAKE_LOG ?? `${process.cwd()}/fake-agent.ndjson`;
const append = (rec: Record<string, unknown>) => {
  try { fs.appendFileSync(logPath, JSON.stringify(rec) + "\n"); } catch { /* best effort */ }
};
const send = (msg: Record<string, unknown>) => {
  process.stdout.write(JSON.stringify(msg) + "\n");
};
const notify = (sessionId: string, update: Record<string, unknown>) => {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
};

const HANG = new Set<number>();
let seq = 0;
const rl = readline.createInterface({ input: process.stdin });
rl.on("close", () => process.exit(0));
rl.on("line", (line) => {
  let msg: { id?: number; method?: string; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined || !msg.method) return; // notification: ignore
  const p = (msg.params ?? {}) as Record<string, unknown>;
  switch (msg.method) {
    case "initialize":
      send({
        jsonrpc: "2.0", id: msg.id,
        result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
      });
      return;
    case "session/resume":
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      return;
    case "session/new":
      send({
        jsonrpc: "2.0", id: msg.id,
        result: { sessionId: String(p.sessionId ?? `fa-${++seq}`) },
      });
      return;
    case "session/load": {
      const wait = Number(process.env.FAKE_LOAD_MS ?? 0);
      const sid = String(p.sessionId ?? `fa-${++seq}`);
      const reply = () => {
        if (process.env.FAKE_REPLAY_COMPACTION === "1") {
          // 模拟后端历史回放：压缩进行中（死状态）+ 一条已完成终态
          notify(sid, { sessionUpdate: "compaction_update", compactionId: "dead-replay-1", status: "in_progress" });
          notify(sid, { sessionUpdate: "compaction_update", compactionId: "done-replay-1", status: "completed", summary: [{ type: "text", text: "old summary" }] });
        }
        send({
          jsonrpc: "2.0", id: msg.id,
          result: { sessionId: sid },
        });
      };
      if (wait > 0) setTimeout(reply, wait); else reply();
      return;
    }
    case "session/cancel":
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      return;
    case "session/prompt": {
      const sid = String(p.sessionId ?? "");
      const text = JSON.stringify(p.prompt ?? "");
      append({ at: Date.now(), sessionId: sid, kind: "prompt", text });
      if (text.includes("OUTWARD")) {
        // 已外发迹：tool_call + 文本块，然后挂起（prompt 永不 resolve → running 直到 kill）
        notify(sid, {
          sessionUpdate: "tool_call", toolCallId: "tc1", title: "edit files",
          status: "in_progress", kind: "edit",
        });
        notify(sid, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "已开始修改文件，正在写入…" },
        });
        HANG.add(msg.id);
        return;
      }
      if (text.includes("SILENT")) {
        HANG.add(msg.id); // 无任何外发信号地挂起
        return;
      }
      if (text.includes("STREAM") || text.includes("LONG")) {
        const long = text.includes("LONG");
        const thoughtGap = long ? 400 : 200;
        const msgGap = long ? 900 : 150;
        const msgCount = long ? 20 : 10;
        const finish = () => send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        let tcId = "";
        const step = (n: number) => {
          if (n === 0) {
            notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking 1 " } });
            setTimeout(() => step(1), thoughtGap);
            return;
          }
          if (n === 1) {
            notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking 2 " } });
            setTimeout(() => step(2), thoughtGap);
            return;
          }
          if (n === 2) {
            notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking 3 " } });
            setTimeout(() => step(3), thoughtGap);
            return;
          }
          if (n === 3) {
            tcId = `tc-${sid}-${++seq}`;
            notify(sid, { sessionUpdate: "tool_call", toolCallId: tcId, title: "work", status: "pending", kind: "other" });
            setTimeout(() => step(4), long ? 1500 : 500);
            return;
          }
          if (n === 4) {
            notify(sid, { sessionUpdate: "tool_call_update", toolCallId: tcId, status: "completed" });
            setTimeout(() => step(5), msgGap);
            return;
          }
          const k = n - 5;
          if (k < msgCount) {
            notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `part-${k} ` } });
            setTimeout(() => step(n + 1), msgGap);
            return;
          }
          finish();
        };
        setTimeout(() => step(0), 50);
        return;
      }
      const promptText = Array.isArray(p.prompt)
        ? p.prompt.map((it) => typeof it === "object" && it !== null ? String((it as Record<string, unknown>).text ?? "") : "").join("\n")
        : text;
      if (promptText.includes("你是群聊") && promptText.includes("指挥家")) {
        if (promptText.includes('"decision"') || promptText.includes("decision")) {
          const reply = "```json\n{\"decision\":\"complete\",\"reason\":\"成员已完成各自一句话任务\"}\n```";
          notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          return;
        }
        if (promptText.includes("汇总") && !promptText.includes("输出格式要求")) {
          notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "小甲和小乙均已按要求各用一句话完成回答，指挥家编排验证通过。" } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          return;
        }
        const members = [...promptText.matchAll(/([^\s、，,]+) \(id: ([^)]+)\)/g)]
          .map((m) => ({ name: (m[1]!.split(/[:：]/).pop() ?? m[1]!), sessionId: m[2]! }));
        const tasks: { id: string; to: string; task: string; dependsOn?: string[] }[] = members.slice(0, 2).map((m, i) => ({
          id: `t${i + 1}`,
          to: m.sessionId,
          task: i === 0 ? `${m.name}说一种水果，用一句话回答` : `${m.name}说一种动物，用一句话回答`,
        }));
        if (members[2]) {
          tasks.push({
            id: "t3",
            to: members[2].sessionId,
            task: `${members[2].name}独立复核 t1/t2 的确定性输出并提交 verify pass`,
            dependsOn: ["t1", "t2"],
          });
        }
        const plan = {
          goal: "让指定成员各自用一句话完成用户要求的回答",
          acceptanceCriteria: ["每个被指派的成员都产出一句符合要求的回答", "指挥家流程完成规划、派发、验收和汇总"],
          tasks,
        };
        const reply = `\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``;
        notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        return;
      }
      if (!process.env.FAKE_GENERIC_WORKER) {
        const assigned = promptText.match(/子任务（id: (t\d+)）：([^\n]+)/);
        if (assigned) {
          const taskId = assigned[1]!;
          const brief = assigned[2]!.trim();
          const digest = createHash("sha256").update(brief).digest("hex").slice(0, 12);
          const doneText = `${taskId} 完成：result=${digest}`;
          if (brief.includes("独立复核")) {
            const payload = {
              text: doneText,
              verify: ["t1", "t2"].map((target) => ({
                task: target,
                verdict: "pass",
                evidence: { summary: `${taskId} 复核记录：${target} 的确定性输出已核对` },
              })),
            };
            const reply = `${doneText}\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
            notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } });
          } else {
            notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: doneText } });
          }
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          return;
        }
      }
      notify(sid, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "收到，已处理。" },
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      return;
    }
    default:
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
  }
});
