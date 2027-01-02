import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractMissionBlocks, materializeEntry } from "./mission-materializer.js";
import { RoomManager } from "./room.js";
import { Store } from "./store.js";
import { MissionManager } from "./mission.js";

describe("extractMissionBlocks", () => {
  it("提取单个合法 mission 块", () => {
    const text = `前言\n\n\`\`\`mission\n{"goal":"g","acceptanceCriteria":["c"]}\n\`\`\`\n\n后记`;
    const blocks = extractMissionBlocks(text);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]!.index, 0);
    assert.equal((blocks[0]!.json as { goal: string }).goal, "g");
  });
  it("嵌套在外层围栏内的 mission 行不提取", () => {
    const text = `\`\`\`markdown\n示例：\n\`\`\`mission\n{"goal":"g"}\n\`\`\`\n\`\`\``;
    assert.equal(extractMissionBlocks(text).length, 0);
  });
  it("普通代码围栏不受影响，多块按序编号", () => {
    const text = `\`\`\`json\n{}\n\`\`\`\n\`\`\`mission\n{"goal":"a","acceptanceCriteria":["c"]}\n\`\`\`\n中间\n\`\`\`mission\n{"goal":"b","acceptanceCriteria":["c"]}\n\`\`\``;
    const blocks = extractMissionBlocks(text);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0]!.index, 0);
    assert.equal(blocks[1]!.index, 1);
  });
  it("r1 反证：四反引号正确嵌套后，后续真实 mission 块仍提取（fence 宽度配对）", () => {
    const text = `举例：\n\`\`\`\`markdown\n\`\`\`mission\n{"goal":"示例"}\`\`\`\n\`\`\`\`\n真正要执行的：\n\`\`\`mission\n{"goal":"real","acceptanceCriteria":["c"]}\n\`\`\``;
    const blocks = extractMissionBlocks(text);
    assert.equal(blocks.length, 1, "四反引号内嵌套示例不提取，其后真实块必须提取");
    assert.equal((blocks[0]!.json as { goal: string }).goal, "real");
  });
  it("r1 反证：malformed 块消耗编号槽位——sourceId 双端确定性一致", () => {
    const text = `\`\`\`mission\n{broken\n\`\`\`\n\`\`\`mission\n{"goal":"real","acceptanceCriteria":["c"]}\n\`\`\``;
    const blocks = extractMissionBlocks(text);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0]!.index, 0);
    assert.equal(blocks[0]!.json, undefined);
    assert.equal(blocks[1]!.index, 1, "malformed 占位——valid 块编号必须为 1（与客户端同构）");
  });
  it("非规范单行 ```mission {...} 不算块（info 必须纯净）", () => {
    const blocks = extractMissionBlocks(`\`\`\`mission {"goal":"x"}
\`\`\``);
    assert.equal(blocks.length, 0);
  });
  it("畸形 JSON 块也提取（json=undefined 标记），交由物化层判 malformed", () => {
    const blocks = extractMissionBlocks(`\`\`\`mission\n{not json\n\`\`\``);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]!.json, undefined);
  });
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-"));
  const store = new Store(dir);
  const rooms = new RoomManager();
  const room = rooms.create("team", [
    { sessionId: "s1", name: "lead" },
    { sessionId: "s2", name: "coder" },
  ], "auto" as never, { conductorId: "s1" } as never);
  let flowLive = false;
  const mission = new MissionManager({
    store,
    getRoom: (id: string) => rooms.get(id),
    isAvailable: () => true,
    isBusy: () => false,
    hasActiveFlow: () => flowLive,
    dispatch: async () => { flowLive = true; return { sent: ["s1"] }; },
    cancelActive: async () => {},
    cancel: async () => {},
    retryFailedTasks: () => false,
    getFlow: () => undefined,
    supplementActive: () => false,
    broadcast: () => {},
  } as never);
  const systemNotes: string[] = [];
  const deps = {
    mission,
    getRoom: (id: string) => rooms.get(id),
    listActive: (rid: string) => mission.list(rid, "active"),
    emitSystem: (_scope: string, _id: string, text: string) => { systemNotes.push(text); },
  };
  return { dir, store, rooms, room, mission, systemNotes, deps };
}

const VALID = (goal: string) =>
  `\`\`\`mission\n${JSON.stringify({ goal, acceptanceCriteria: ["c1"] })}\n\`\`\``;

describe("materializeEntry（房路径）", () => {
  it("合法块创建并启动，sourceId 确定性 history:<rowId>:<index>", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 42, `行动\n${VALID("g1")}`);
    const list = f.mission.list(f.room.roomId);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.goal, "g1");
    assert.equal(list[0]!.sourceId, "history:42:0");
    assert.equal(list[0]!.status, "active", "创建即启动");
  });
  it("畸形 JSON 块：不创建+落可见 system 条目", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 7, "```mission\n{bad\n```");
    assert.equal(f.mission.list(f.room.roomId).length, 0);
    assert.equal(f.systemNotes.length, 1);
    assert.match(f.systemNotes[0]!, /解析失败|格式/);
  });
  it("缺 acceptanceCriteria：不创建+可见 system 条目", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 8, `\`\`\`mission\n${JSON.stringify({ goal: "g" })}\n\`\`\``);
    assert.equal(f.mission.list(f.room.roomId).length, 0);
    assert.equal(f.systemNotes.length, 1);
  });
  it("occupied：房有 active 工单时不创建，落可见 system 条目含新目标 goal", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 9, VALID("旧目标"));
    assert.equal(f.mission.list(f.room.roomId).length, 1);
    f.systemNotes.length = 0;
    await materializeEntry(f.deps as never, "room", f.room.roomId, 10, VALID("新目标排雷"));
    assert.equal(f.mission.list(f.room.roomId).length, 1, "不新增");
    assert.equal(f.systemNotes.length, 1);
    assert.match(f.systemNotes[0]!, /新目标排雷/);
  });
  it("幂等：同 sourceId 重复物化 alreadyExists 不重复创建", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 42, VALID("g1"));
    f.systemNotes.length = 0;
    await materializeEntry(f.deps as never, "room", f.room.roomId, 42, VALID("g1"));
    assert.equal(f.mission.list(f.room.roomId).length, 1);
    assert.equal(f.systemNotes.length, 0, "幂等命中零噪音");
  });
  it("owner 成员名解析为 sessionId", async () => {
    const f = fixture();
    const text = `\`\`\`mission\n${JSON.stringify({ goal: "g", acceptanceCriteria: ["c"], owner: "coder" })}\n\`\`\``;
    await materializeEntry(f.deps as never, "room", f.room.roomId, 11, text);
    assert.equal(f.mission.list(f.room.roomId)[0]!.ownerSessionId, "s2");
  });
  it("owner 无法解析：不创建+可见 system 条目", async () => {
    const f = fixture();
    const text = `\`\`\`mission\n${JSON.stringify({ goal: "g", acceptanceCriteria: ["c"], owner: "ghost" })}\n\`\`\``;
    await materializeEntry(f.deps as never, "room", f.room.roomId, 12, text);
    assert.equal(f.mission.list(f.room.roomId).length, 0);
    assert.equal(f.systemNotes.length, 1);
  });
});

describe("materializeEntry（意图分级：显式直达 / 非显式落 draft）", () => {
  it("用户显式要求暂缓（explicitIntent=false）：合法块落 draft 不启动 + 可见 system 提示；之后可手动启动", async () => {
    const f = fixture();
    await materializeEntry(
      { ...f.deps, explicitIntent: false } as never,
      "room",
      f.room.roomId,
      50,
      `行动\n${VALID("g-draft")}`,
    );
    const list = f.mission.list(f.room.roomId);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.status, "draft", "非显式意图不得创建即启动");
    assert.equal(list[0]!.sourceId, "history:50:0");
    assert.equal(f.systemNotes.length, 1);
    assert.match(f.systemNotes[0]!, /工单草稿/);
    assert.match(f.systemNotes[0]!, /暂未启动/);
    const started = await f.mission.start(list[0]!.id);
    assert.equal(started.status, "active", "用户确认后 mission.start 正常启动");
  });
  it("默认（未传 explicitIntent）：自然语言输出块即创建并启动，零确认门槛", async () => {
    const f = fixture();
    await materializeEntry(f.deps as never, "room", f.room.roomId, 49, VALID("g-default-auto"));
    const list = f.mission.list(f.room.roomId);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.status, "active", "默认行为必须是自动推进而非落 draft 等确认");
    assert.equal(f.systemNotes.length, 0, "默认路径不落草稿提示噪音");
  });
  it("显式意图：保持创建即启动且无草稿提示", async () => {
    const f = fixture();
    await materializeEntry(
      { ...f.deps, explicitIntent: true } as never,
      "room",
      f.room.roomId,
      51,
      VALID("g-direct"),
    );
    const list = f.mission.list(f.room.roomId);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.status, "active");
    assert.equal(f.systemNotes.length, 0);
  });
  it("非显式意图：草稿不占用 active 名额，后续任务仍可创建", async () => {
    const f = fixture();
    await materializeEntry({ ...f.deps, explicitIntent: false } as never, "room", f.room.roomId, 52, VALID("g-draft-a"));
    assert.equal(f.mission.list(f.room.roomId)[0]!.status, "draft");
    await materializeEntry({ ...f.deps, explicitIntent: false } as never, "room", f.room.roomId, 53, VALID("g-draft-b"));
    assert.equal(f.mission.list(f.room.roomId).length, 2, "draft 不触发 occupied 拦截");
    assert.ok(f.mission.list(f.room.roomId).every((m) => m.status === "draft"));
  });
  it("会话路径：非显式意图 promote 传 start:false 且落草稿提示；显式意图不传", async () => {
    const f = fixture();
    const promoted: Record<string, unknown>[] = [];
    const promote = async (_sid: string, input: Record<string, unknown>) => {
      promoted.push(input);
    };
    await materializeEntry({ ...f.deps, explicitIntent: false, promote } as never, "session", "s1", 60, VALID("g-session"));
    assert.equal(promoted.length, 1);
    assert.equal(promoted[0]!.start, false);
    assert.match(f.systemNotes.at(-1) ?? "", /暂未启动/);
    promoted.length = 0;
    const before = f.systemNotes.length;
    await materializeEntry({ ...f.deps, explicitIntent: true, promote } as never, "session", "s1", 61, VALID("g-session-direct"));
    assert.equal(promoted.length, 1);
    assert.equal("start" in promoted[0]!, false, "显式意图保持直达启动（不传 start:false）");
    assert.equal(f.systemNotes.length, before, "显式意图无草稿提示");
  });
});
