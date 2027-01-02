/**
 * hub canonical materializer：assistant/member 条目活体定稿时解析顶层 ```mission 块，
 * 确定性 sourceId（history:<rowId>:<index>）走 createAuto 创建即启动。
 * 设计约定（最简版）：
 *  - 只在活体定稿路径调用——历史导入/克隆/恢复回放不经过该入口，天然免回放；
 *  - occupied（房有 active 工单）不创建、不落 hidden 态：一条 system 可见条目说明，语义打住；
 *  - malformed/校验失败同样只落 system 可见条目；幂等命中（alreadyExists）零噪音；
 *  - 崩溃恢复依赖 sourceId 幂等：物化发生在定稿同步路径内，崩溃窗口亚秒级且草稿原文
 *    仍在时间线可见——不做启动扫描水位（重启重扫会让 occupied 提示每轮复发，噪音大于收益）。
 */
export interface MissionDraftBlock {
  index: number;
  raw: string;
  json: unknown; // JSON.parse 失败时为 undefined
}

/** 行扫描提取顶层 ```mission 围栏块（CommonMark 围栏宽度语义）：
 *  - 嵌套在其他围栏内的 mission 行是内容不是块；
 *  - 开围栏 N 个反引号，收尾行必须是 ≥N 个反引号的纯围栏行——否则视为内容
 *    （四反引号正确嵌套后不错链；三反引号内套三反引号按 markdown 渲染同构闭合）；
 *  - 编号含 malformed 块（json=undefined）——sourceId 槽位双端确定性一致；
 *  - 文档末尾未闭合的 mission 围栏按 CommonMark 隐式闭合提取（判 malformed 落可见提示）。
 * 该函数是双端共享语义事实源：Android Kotlin 端口与桌面实现必须逐字节同构，
 * 由 mission-draft-parity 契约测试钉死。 */
export function extractMissionBlocks(text: string): MissionDraftBlock[] {
  const blocks: MissionDraftBlock[] = [];
  const lines = text.split("\n");
  let fenceLen = 0; // 0 = 不在围栏内
  let inMission = false;
  let buf: string[] = [];
  const flush = () => {
    const raw = buf.join("\n").trim();
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      json = undefined;
    }
    blocks.push({ index: blocks.length, raw, json });
  };
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (fenceLen > 0) {
      // 围栏内：纯反引号收尾行且宽度 ≥ 开围栏宽度才闭合
      const close = line.match(/^\s{0,3}(`+)\s*$/);
      if (close && close[1]!.length >= fenceLen) {
        if (inMission) flush();
        fenceLen = 0;
        inMission = false;
      } else if (inMission) buf.push(line);
      continue;
    }
    const open = line.match(/^\s{0,3}(`{3,})(.*)$/);
    if (!open) continue;
    fenceLen = open[1]!.length;
    if (/^mission\s*$/i.test(open[2]!.trim())) {
      inMission = true;
      buf = [];
    }
  }
  if (inMission) flush(); // 文档末尾隐式闭合
  return blocks;
}

export interface MaterializeDeps {
  mission: {
    createAuto(input: Record<string, unknown>, opts?: { start?: boolean }): Promise<unknown>;
    findBySource?(sourceId: string): unknown;
  };
  getRoom(roomId: string): {
    roomId: string;
    members: { sessionId: string; name?: string }[];
  } | undefined;
  listActive(roomId: string): { id: string; goal: string }[];
  emitSystem(scope: "room" | "session", scopeId: string, text: string): void;
  /** 单会话 promote 路径（可选）：注入则由 index.ts 复用 mission.promote 同构逻辑 */
  promote?: (sessionId: string, input: Record<string, unknown>) => Promise<void>;
  log?: (msg: string) => void;
  /** 默认自然语言输出 mission 块即自动创建并启动（零额外点击）；
   *  仅当用户显式要求先看/暂缓（false）时落 draft，不把确认动作变成用户门槛 */
  explicitIntent?: boolean;
}

function goalSnippet(goal: string): string {
  const g = goal.trim();
  return g.length > 40 ? `${g.slice(0, 40)}…` : g;
}

/**
 * 物化一条定稿条目中的全部 mission 块。调用方保证：活体定稿路径、条目 kind 已判定。
 * 返回是否消费了任何块（供测试/观测），永不 throw——失败一律转 system 可见条目。
 */
export async function materializeEntry(
  deps: MaterializeDeps,
  scope: "room" | "session",
  scopeId: string,
  rowId: number,
  text: string,
): Promise<number> {
  const blocks = extractMissionBlocks(text);
  let consumed = 0;
  for (const block of blocks) {
    consumed++;
    const sourceId = `history:${rowId}:${block.index}`;
    try {
      if (block.json === undefined || typeof block.json !== "object" || block.json === null) {
        deps.emitSystem(scope, scopeId, `⚠️ mission 草稿解析失败，未执行——JSON 格式错误（第 ${block.index + 1} 块）`);
        continue;
      }
      const input = block.json as Record<string, unknown>;
      if (typeof input.goal !== "string" || !input.goal.trim() ||
          !Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length === 0) {
        deps.emitSystem(scope, scopeId, `⚠️ mission 草稿缺少必填项（goal/acceptanceCriteria），未执行（第 ${block.index + 1} 块）`);
        continue;
      }
      if (scope === "room") {
        const room = deps.getRoom(scopeId);
        if (!room) continue;
        // 幂等先于 occupied：同 sourceId 重放静默命中，不得因房内已有 active（往往就是
        // 首轮自己创建的）误落 occupied 噪音条目
        if (deps.mission.findBySource?.(sourceId)) continue;
        const active = deps.listActive(scopeId);
        if (active.length > 0) {
          deps.emitSystem(scope, scopeId,
            `⏸️ 目标「${goalSnippet(input.goal)}」未创建：房内已有进行中的工单（${active[0]!.id}）。如需执行，请先停止当前工单或直接告诉成员。`);
          continue;
        }
        // owner 解析：sessionId 或成员名均可；无法解析时原样下传由 create 校验抛错转可见条目
        let ownerSessionId: unknown;
        if (typeof input.owner === "string" && input.owner.trim()) {
          const raw = input.owner.trim();
          ownerSessionId = room.members.find((mem) => mem.sessionId === raw || mem.name === raw)?.sessionId ?? raw;
        } else if (typeof input.ownerSessionId === "string" && input.ownerSessionId.trim()) {
          ownerSessionId = input.ownerSessionId.trim();
        }
        const explicit = deps.explicitIntent !== false;
        const created = await deps.mission.createAuto({
          roomId: scopeId,
          goal: input.goal,
          acceptanceCriteria: input.acceptanceCriteria,
          scope: input.scope,
          constraints: input.constraints,
          ownerSessionId,
          maxAutoRetries: input.maxAutoRetries,
          sourceId,
        }, { start: explicit });
        if ((created as { alreadyExists?: boolean }).alreadyExists !== true) {
          deps.log?.(`materialized mission from history:${rowId}:${block.index} in room ${scopeId}`);
          if ((created as { status?: string }).status === "draft") {
            deps.emitSystem(scope, scopeId,
              `📝 已生成工单草稿（暂未启动）：目标「${goalSnippet(input.goal)}」——可在工单卡随时启动或取消`);
          }
        }
      } else {
        if (!deps.promote) continue;
        await deps.promote(scopeId, {
          goal: input.goal,
          acceptanceCriteria: input.acceptanceCriteria,
          scope: input.scope,
          constraints: input.constraints,
          maxAutoRetries: input.maxAutoRetries,
          sourceId,
          ...(deps.explicitIntent === false ? { start: false } : {}),
        });
        if (deps.explicitIntent === false) {
          deps.emitSystem(scope, scopeId,
            `📝 已生成工单草稿（暂未启动）：目标「${goalSnippet(input.goal)}」——可在工单卡随时启动或取消`);
        }
      }
    } catch (e) {
      deps.emitSystem(scope, scopeId, `⚠️ mission 草稿未执行：${String(e).slice(0, 160)}`);
    }
  }
  return consumed;
}
