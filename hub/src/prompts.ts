/** 编排模式的提示词模板集中地：conductor 派工/验收/汇总、auto 决策、parallel 汇总、pipeline、debate、求助往返。
 *  运行时数据（成员列表、flow 状态、artifacts、话题）一律以参数注入，函数体只做插值拼装。 */

export const PLAN_FORMAT_FIX_PROMPT =
  "上一次规划无法解析为任务计划，尚未派工。请只输出一个 JSON code block，顶层包含 goal（字符串）、acceptanceCriteria（字符串数组）和 tasks（数组）；每项任务的 to 必须是现有成员且 task 非空。若确实需要用户先决定，请输出 questions（最多 4 条）并将 tasks 设为 []。不要解释或调用工具。";

export const SELF_MODE_NOTE =
  "本轮由你直接作答，请直接回复用户消息，不要输出任何 JSON 或模式选择；不要在回复中 @ 其他成员——文本 @ 不会派发任务，如需协作请直接说明诉求。";

/** 工单意图：动作 + 目标/工单/任务契约或英文 mission/goal 语义，避免裸「验收/工单」误伤普通请求。 */
const MISSION_ACTION =
  "(?:建|创建|新建|立|定|制定|设定|设|记|开|改|修改|调整|停|停止|终止|查|查看|更新|跟踪|管理|启动|开始|完成|验收|起草|写|补|加|删|删除)";
const MISSION_OBJECT = "(?:目标|工单|任务契约|mission|goal)";
const MISSION_STATE =
  "(?:进度|状态|管理|启动|停止|创建|验收|草稿|草案|契约)";
const MISSION_INTENT = new RegExp(
  [
    "目标工单|工作目标单|使命工单|目标单",
    "验收标准",
    `${MISSION_ACTION}(?:一个|个|一下|份|条)?[^，。！？,.!?\\n]{0,8}${MISSION_OBJECT}`,
    `${MISSION_OBJECT}(?:的)?[^，。！？,.!?\\n]{0,8}${MISSION_STATE}`,
    "(?:create|make|set|start|stop|update|track|check|show|add|define|draft|write)\\s+(?:a\\s+|an\\s+|the\\s+)?(?:mission|goal)s?\\b",
    "(?:mission|goal)\\s+(?:progress|status|draft|acceptance|criteria)\\b",
    "acceptance\\s*criteria",
  ].join("|"),
  "i",
);

export function missionDraftIntent(text: string): boolean {
  return MISSION_INTENT.test(text);
}

const MISSION_FOLLOW_UP =
  /^(?:好的?|好吧|好嘞|可以|行|嗯+|继续|按你说的(?:办|来|做)?|就按(?:你说的|这个|这样|那样)(?:办|来|做)?|就照这个(?:办|来|做)?|照这个来|没问题|ok(?:ay)?|sure|go ahead|do it|yes|yep)[\s\S]{0,40}$/i;

/** 多轮追问：上一轮已在谈工单，本轮是简短确认/继续（不含关键词）时仍保留起草引导 */
export function missionDraftFollowUp(text: string, previousText?: string): boolean {
  if (!previousText || !missionDraftIntent(previousText)) return false;
  const t = text.trim();
  return t.length > 0 && t.length <= 60 && MISSION_FOLLOW_UP.test(t);
}

/** 成员列表渲染：排除 conductor，"name (id: sessionId)" 顿号连接 */
export function conductorMemberList(
  members: { sessionId: string; name: string }[],
  conductorId?: string,
): string {
  return (
    members
      .filter((m) => m.sessionId !== conductorId)
      .map((m) => `${m.name} (id: ${m.sessionId})`)
      .join("、") || "（无）"
  );
}

/** 规划 prompt 的 JSON 示例：取前两名非 conductor 成员做占位 */
export function planExample(
  members: { sessionId: string; name: string }[],
  conductorId?: string,
): string {
  const others = members.filter((m) => m.sessionId !== conductorId);
  if (others.length === 0) {
    return '{"goal":"用一句话重述最终目标","acceptanceCriteria":["可验证标准1"],"tasks":[]}';
  }
  const sample = others.slice(0, 2).map((m, i) =>
    JSON.stringify({ to: m.sessionId, task: i === 0 ? "先处理第一个子任务" : "再处理第二个子任务" })
  );
  return `{"goal":"用一句话重述最终目标","acceptanceCriteria":["可验证标准1"],"tasks":[${sample.join(",")}]}`;
}

/** 未结话题注入条目：ownerName 由调用方按房间成员表预解析 */
export type OpenTopicInput = { ownerName?: string | undefined; text: string };

/** 「未结话题」段：open 状态 topic 列表，每条 ≤120 字符、最多 10 条；无话题返回空数组 */
export function openTopicsSection(topics: readonly OpenTopicInput[] | undefined): string[] {
  if (!topics || topics.length === 0) return [];
  return [
    "",
    "未结话题（跟踪这些已开启未结项，答复/验收/汇总时确认是否已覆盖）：",
    ...topics.slice(0, 10).map(
      (t) => `- ${t.ownerName ? `${t.ownerName}：` : ""}${t.text.replace(/\s+/g, " ").slice(0, 120)}`,
    ),
  ];
}

/** conductor 规划（拆解剖/派工）prompt */
export function conductorPlanningPrompt(args: {
  roomName: string;
  memberList: string;
  task: string;
  example: string;
  qa?: { questions: string[]; answer: string; criteria: string[]; supplements: string[] } | undefined;
  artifactLines?: string[] | undefined;
  openTopics?: OpenTopicInput[] | undefined;
}): string {
  const { memberList, example, qa } = args; const roomName = sanitizeInline(args.roomName); const task = sanitizeBlock(args.task); const artifactLines = cleanLines(args.artifactLines);
  const prompt = [
    `你是群聊「${roomName}」的指挥家（Conductor）。`,
    `可派工的成员：${memberList}。`,
    "",
    `用户任务：${task}`,
    "",
    "请把任务拆解并派发给成员。",
    "协作边界：成员可能本身运行 Devin Fusion 或内部子代理。Agent Hub 只按独立责任边界、不同专长或明确依赖拆分；不要把单个成员能端到端完成的工作切成多个重复/微小任务，也不要让多个写任务修改同一文件。",
    "",
    "输出格式要求（必须严格遵守）：",
    "1. 必须输出一个 JSON code block；tasks 非空时 JSON 外不要有文字。",
    "2. JSON 顶层字段必须包含 `goal`（用一句话重述最终目标）、`acceptanceCriteria`（数组，每条是可验证的验收标准）和 `tasks`（数组）。",
    "3. 每个任务对象包含 `to`（接收成员）、`task`（具体子任务描述），可选 `id`（任务标识）和 `dependsOn`（依赖的 id 数组）。",
    "4. `to` 可以是：成员 ID（括号里的 `id:...`）、`@成员名` 或成员名。",
    "5. `task` 必须具体、可执行，不要写占位符。",
    "6. 如果任务有依赖关系，请用 `dependsOn` 指定前置任务 `id`。",
    "7. `acceptanceCriteria` 每条都必须是可验证的标准，用于任务完成后验收是否达标。",
    "8. 如果任务简单、无需分工，tasks 输出 `[]`；tasks 为空时允许在 code block 之前直接写出你的最终回答。",
    "9. 仅当缺少必须由用户决定的关键信息、完全无法给出合理计划时，可同时输出 `questions` 数组（1-4 条、每条不超过 200 字、只问不可或缺的问题），此时 `tasks` 必须为 `[]`；Hub 会把问题转给用户，答复后会再请你规划一次，届时不得再次提问。可自主判断的细节不要提问，也不要请求用户批准执行任意命令。",
    "",
    "正确示例（请用实际成员 ID 替换）：",
    "```json",
    example,
    "```",
    "",
    "错误示例（不要这样做）：",
    '- to: "成员A"（不存在该成员）',
    '- task: "处理一下"（不够具体）',
    '- 输出多个 code block 或在 JSON 外加解释文字',
  ];
  if (qa) {
    prompt.push(
      "",
      "你此前就本任务向用户提问，答复如下：",
      ...qa.questions.map((q, i) => `${i + 1}. ${q}`),
      `用户答复：${sanitizeBlock(qa.answer)}`,
      ...(qa.criteria.length > 0
        ? ["", "验收标准：", ...qa.criteria.map((c, i) => `${i + 1}. ${sanitizeBlock(c)}`)]
        : []),
      ...(qa.supplements.length > 0
        ? [
            "",
            "用户在等待答复期间补充的要求（请一并纳入拆解与验收）：",
            ...qa.supplements.map((s) => `- ${sanitizeBlock(s)}`),
          ]
        : []),
      "",
      "已收集所需信息：请直接输出最终计划（tasks）或最终回答，不要再输出 questions。",
    );
  }
  if (artifactLines?.length) {
    prompt.push("", "用户明确引用了以下产物，请把它们作为上下文：", ...artifactLines);
  }
  prompt.push(...openTopicsSection(args.openTopics));
  return prompt.join("\n");
}

import { sanitizeBlock, sanitizeInline } from "./sanitize.js";

/** 成员可控字段净化：名字/路径等单行字段→inline，自由文本/Lines→block 防注入伪造 */
const cleanLines = (ls: readonly string[] | undefined): string[] | undefined =>
  ls?.map(sanitizeBlock);

/** worker 子任务派发正文（经 rooms.buildPrompt 再包一层房间上下文） */
export function workerTaskPrompt(args: {
  taskId: string;
  task: string;
  goal?: string | undefined;
  criteria?: string[] | undefined;
  contract?: string | undefined;
  upstreamLines?: string[] | undefined;
  qaLines?: string[] | undefined;
  supplements?: string[] | undefined;
}): string {
  return [
    ...(args.goal ? [`本轮目标（仅执行分配给你的子任务，不重复或越权认领其他节点）：${args.goal}`] : []),
    ...(args.criteria?.length ? [`目标验收项：${args.criteria.join("；")}`] : []),
    ...(args.contract ? [`用户批准的任务契约：\n${args.contract}`] : []),
    ...(args.upstreamLines && args.upstreamLines.length > 0
      ? [
          "前置任务结果（这是你的直接输入，请在此基础上继续）：",
          ...cleanLines(args.upstreamLines) ?? [],
          "",
        ]
      : []),
    `指挥家派发给你的子任务（id: ${args.taskId}）：${sanitizeBlock(args.task)}`,
    ...(cleanLines(args.qaLines) ?? []),
    ...(args.supplements && args.supplements.length > 0
      ? [
          "",
          "用户在执行中补充了要求（请遵循）：",
          ...args.supplements.map((s) => `- ${sanitizeBlock(s)}`),
        ]
      : []),
    "",
    "你拥有该子任务的端到端责任；若当前 Agent 支持 Fusion 或内部子代理，可用于本任务内的探索、实现和验证，但不要把工作再次分派给群聊中的其他成员。",
    "",
    "协作约定：",
    "- 如遇阻塞需要他人关键信息，在输出末尾附一个求助块并结束本轮，Hub 会把回复转回给你后继续；",
    '  ```json',
    '  {"help":{"to":"成员名/id 或 \\"user\\"（求助用户）","question":"具体问题"}}',
    '  ```',
    "- 若你的产出是对其他成员任务的独立验证，请在报告 JSON 中附加 verify 数组；evidence 必须基于被验证任务提交的 baseline/diff/verifyCommand 进行实际复核；command/exitCode/stdout 仅在你确实运行了命令且有工具输出反馈时填写，不要编造——该结论属于成员判断，不代表 Hub 自动执行了检查：",
    '  ```json',
    '  {"verify":[{"task":"tX","verdict":"pass|fail|partial","evidence":{"summary":"结论","baseline":"修改前代码","diff":"..."}}]}',
    '  ```',
    "",
    "完成子任务后，请在自由文本总结后附带一个 JSON code block 报告你产生的 artifact（修改的文件、执行的命令、测试结果、以及用于他人复核的证据）：",
    '```json',
    '{"text":"你的总结","artifacts":[{"type":"file","path":"/path/to/file","summary":"改动摘要"},{"type":"command","summary":"运行的命令和结果"},{"type":"test","summary":"测试结果"}]}',
    '```',
    "",
    "AI 间协作总线（成员之间可直接协作，不必事事经过用户或主持人）：",
    "- 需要同伴澄清/复核/移交时，在输出末尾附协作块并结束本轮；Hub 会转给目标成员，并在需要时把答复转回给你继续：",
    '  ```json',
    '  {"collab":{"type":"clarify|review|handoff","to":"成员名或id","question":"具体问题或请求","context":"可选上下文"}}',
    '  ```',
    "- clarify=请同伴澄清或补充信息；review=请同伴独立复核；handoff=把任务移交更合适的成员（附已完成进展，不要附带未完成的外发动作）；",
    "- 预算：同一对象不重复求助、协作有轮次与防环上限，超限会被 Hub 拦回让你自行决策；无合适成员时直接按现有信息继续。",
    "",
    "若子任务涉及代码修改，强烈建议在 JSON 中附加可验证字段：baseline（修改前代码/状态）、diff（实际修改）、reproSteps（复现步骤）、verifyCommand（验证命令）。这些会直接进入验收证据，供其他成员或用户复查。",
    "请优先使用当前后端已有的工具、子代理与验证能力，报告实际执行的命令、退出码与关键输出；Hub 不会默认重复运行验证命令。只有管理员显式启用群聊隔离复跑时，才可能额外执行已批准的预设检查。",
    "如果没有 artifact，可以只输出文本，不必输出 JSON。",
  ].join("\n");
}

/** worker 向成员求助时转发给目标的求助 prompt */
export function helpRequestPrompt(args: {
  roomName: string;
  fromName: string;
  task: string;
  question: string;
  context?: string | undefined;
}): string {
  return [
    `群聊「${sanitizeInline(args.roomName)}」成员 @${sanitizeInline(args.fromName)} 在执行子任务「${sanitizeBlock(args.task)}」时向你求助：`,
    "",
    sanitizeBlock(args.question),
    ...(args.context ? ["", `相关上下文：${sanitizeBlock(args.context)}`] : []),
    "",
    "请直接给出结论与依据；这不是派工，无需执行完整任务。",
  ].join("\n");
}

/** 求助获得答复后唤醒原 worker 的续跑 prompt */
export function helpResumePrompt(args: {
  taskId: string;
  task: string;
  fromLabel: string;
  question: string;
  answer?: string | undefined;
  remaining: number | null;
}): string {
  return [
    `你此前在执行子任务（id: ${args.taskId}）时向 ${sanitizeInline(args.fromLabel)} 求助。`,
    `你的问题：${sanitizeBlock(args.question)}`,
    `${sanitizeInline(args.fromLabel)} 的回复：${sanitizeBlock(args.answer ?? "（未获得回复）")}`,
    "",
    `请据此继续完成子任务：${sanitizeBlock(args.task)}`,
    args.remaining === null
      ? "请优先复用当前后端已有的工具、子代理和已收到的答复；如果仍有影响任务完成的具体阻塞，可继续向相关成员或用户求助，并说明缺失的信息，不要无意义地重复已经解决的问题；否则完成任务并输出 artifact 报告 JSON。"
      : args.remaining > 0
        ? `若仍有关键阻塞可再次求助（剩余 ${args.remaining} 次）；否则完成任务并输出 artifact 报告 JSON。`
        : "请基于现有信息完成任务并输出 artifact 报告 JSON。",
  ].join("\n");
}

/** 独立复核（质疑性验证）任务的任务描述 */
export function peerReviewTaskDescription(doneIds: string[]): string {
  return `独立复核（质疑性验证）：请逐项审查已完成任务 ${doneIds.join("、")} 的交付内容与自报验证证据，主动挑战其假设、寻找遗漏的边界与负面用例；对每个被复核任务在报告 JSON 中输出结构化 verify 条目，evidence 必须基于该任务提交的 baseline/diff/verifyCommand 实际复核，仅当你确实运行过命令且有工具输出反馈时才填写 command/exitCode/stdout，不得编造执行记录或正向结论。`;
}

/** 成员间协作总线：澄清/复核请求 prompt（转给目标成员） */
export function collabRequestPrompt(args: {
  roomName: string;
  fromName: string;
  toName: string;
  kind: "clarify" | "review" | "handoff";
  question: string;
  context?: string | undefined;
  task?: string | undefined;
}): string {
  const label =
    args.kind === "review"
      ? "请你独立复核（质疑性验证）"
      : args.kind === "handoff"
        ? "请接手继续处理（移交）"
        : "请你澄清/补充关键信息";
  return [
    `群聊「${sanitizeInline(args.roomName)}」成员 @${sanitizeInline(args.fromName)} ${label}：`,
    ...(args.task ? [`相关任务：${sanitizeBlock(args.task)}`] : []),
    "",
    sanitizeBlock(args.question),
    ...(args.context ? ["", `相关上下文：${sanitizeBlock(args.context)}`] : []),
    "",
    args.kind === "review"
      ? "请直接给出结论与依据（通过/不通过 + 原因 + 证据），这属于独立复核而非重新执行任务。"
      : args.kind === "handoff"
        ? "请基于已有进展继续完成该任务并直接交付结果，不要重复已完成的外发动作。"
        : "请直接给出结论与依据，这不是派工，无需执行完整任务。",
  ].join("\n");
}

/** 协作答复转回原请求者 prompt */
export function collabResumePrompt(args: {
  kind: "clarify" | "review" | "handoff";
  fromLabel: string;
  question: string;
  answer?: string | undefined;
  task?: string | undefined;
  remaining: number;
}): string {
  const kindLabel = args.kind === "review" ? "复核" : args.kind === "clarify" ? "澄清" : "移交";
  return [
    `你此前就任务「${sanitizeBlock(args.task ?? "")}」向 ${sanitizeInline(args.fromLabel)} 发起的${kindLabel}请求已有回复。`,
    `你的请求：${sanitizeBlock(args.question)}`,
    `${sanitizeInline(args.fromLabel)} 的回复：${sanitizeBlock(args.answer ?? "（未获得回复）")}`,
    "",
    "请据此继续完成任务；",
    args.remaining > 0
      ? `若仍有关键阻塞可再次发起协作（剩余 ${args.remaining} 次）；否则直接交付结果。`
      : "协作预算已用完，请基于现有信息自行决策并交付结果，不要再发起协作请求。",
  ].join("\n");
}

/** 复核结论回注给原执行者：修复任务描述 */
export function peerFixTaskDescription(args: { reviewTaskId: string; findings: string[] }): string {
  return [
    `[复核修正] 独立复核任务 ${args.reviewTaskId} 未通过，请根据以下复核结论修正你此前的交付：`,
    ...args.findings.slice(0, 6).map((f) => `- ${sanitizeBlock(f).slice(0, 300)}`),
    "请先核对工作区现状只改必要部分，并给出修正后的验证证据。",
  ].join("\n");
}

/** 自动遗留收敛任务描述：同房间里直接消化可解决的遗留/待跟进项，不向用户确认 */
export function leftoverFollowUpDescription(items: readonly string[]): string {
  return [
    "[遗留自动收敛] 本轮验收已确认主目标达成，但交付/复核报告里还有以下可自行解决的遗留/待跟进事项：",
    ...items.slice(0, 4).map((it) => `- ${sanitizeBlock(it).slice(0, 260)}`),
    "请直接在同一工作区处理这些遗留项（只做必要改动，不重做已完成交付），并在回复中逐项说明处理结果与验证证据。",
    "若其中某项确实需要用户拍板（需求取舍/资源/权限/是否发版等），不要擅自决定或向用户提问，直接写明原因交由用户决定即可；其余项无需任何确认，直接处理完成。",
  ].join("\n");
}

/** 自动重规划时的约束说明（AI 内部先澄清/再分工，用户是最后一档） */
export function internalReplanGuidance(kinds: readonly string[]): string {
  const lines = ["子任务自动失败后的重规划约束：", "- 优先在 AI 内部自行澄清与重分工：按最合理假设推进并把假设写进任务，不要向用户提问（除非确实完全无法执行）；", "- 已完成节点不得重复执行或覆盖；"];
  if (kinds.includes("ambiguous")) {
    lines.push("- 失败原因涉及需求不明确：先在计划 goal/tasks 中写明你采用的澄清结论与假设，再派发可执行任务；");
  }
  if (kinds.includes("capability")) {
    lines.push("- 失败原因涉及能力/会话不匹配：把任务重新分配给具备能力的成员，或拆成更小、可验证的步骤；");
  }
  return lines.join("\n");
}

/** 隔离检查结果的一行描述（注入验收/汇总 prompt） */
export function describeAutomaticCheck(
  c: {
    status: string;
    exitCode?: number | undefined;
    snapshotHash?: string | undefined;
    detail?: string | undefined;
  },
  snapshotCurrent?: boolean,
): string {
  const detail = c.detail ? `,detail=${c.detail.slice(0, 200)}` : "";
  return `隔离检查：${c.status},exitCode=${c.exitCode ?? "unknown"},snapshotHash=${c.snapshotHash?.slice(0, 12) ?? "none"}${detail}${snapshotCurrent === false ? "，当前工作区已变化或无法核对，旧隔离检查仅对应历史快照，不得据此宣称当前版本通过。" : ""}`;
}

/** conductor 验收（review）prompt */
export function conductorReviewPrompt(args: {
  roomName: string;
  goal: string;
  criteria: string[];
  iteration: number;
  maxIterations: number | null;
  resultLines: string[];
  qaLines?: string[] | undefined;
  supplements?: string[] | undefined;
  hasChecks: boolean;
  unverifiedDone: string[];
  memberList: string;
  openTopics?: OpenTopicInput[] | undefined;
}): string {
  const criteria = args.criteria.length > 0
    ? args.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")
    : "（未提供，按用户目标自行判断）";
  return [
    `你是群聊「${sanitizeInline(args.roomName)}」的指挥家。`,
    "",
    `原始目标：${args.goal || "（未记录）"}`,
    "",
    "验收标准：",
    criteria,
    "",
    args.maxIterations == null
      ? `第 ${args.iteration} 轮子任务已全部完成，结果如下：`
      : `第 ${args.iteration}/${args.maxIterations} 轮子任务已全部完成，结果如下：`,
    ...cleanLines(args.resultLines) ?? [],
    ...(cleanLines(args.qaLines) ?? []),
    ...(args.supplements && args.supplements.length > 0
      ? [
          "",
          "用户在执行中补充的要求（验收时请一并核查）：",
          ...args.supplements.map((s) => `- ${sanitizeBlock(s)}`),
        ]
      : []),
    "",
    args.hasChecks
      ? "注意：成员自报字段不等于隔离检查；退出码0只表示进程退出0，不代表全部验收标准满足；依赖/运行时未包含在源码快照哈希内，请结合证据自行评估可信度。"
      : "注意：以上结果中的命令、退出码、输出与「独立验证」条目均为成员自报，Hub 并未自动执行任何检查，不可称为自动检查通过，请结合证据自行评估可信度。",
    ...(args.unverifiedDone.length > 0
      ? [
          `注意：以下任务没有任何独立成员复核记录（${args.unverifiedDone.join("、")}），其结果均来自任务执行者自报，不得声称已经过独立验证。`,
        ]
      : []),
    ...openTopicsSection(args.openTopics),
    "",
    "请对照验收标准逐条核查以上结果是否已满足目标。",
    "不要调用任何工具，只输出一个 JSON code block，二选一：",
    '```json',
    '{"decision":"complete","reason":"为什么已经满足全部验收标准"}',
    '```',
    "或",
    '```json',
    '{"decision":"continue","reason":"尚缺什么","tasks":[{"id":"可选","to":"成员 id/名称","task":"明确返工或补充任务","dependsOn":["已有或本轮任务 id"]}]}',
    '```',
    "要求：只针对验收缺口派最少的任务，不要重复已完成的工作。",
    `可派工的成员：${args.memberList}。`,
  ].join("\n");
}

/** conductor 汇总（summarize）prompt */
export function conductorSummarizePrompt(args: {
  roomName: string;
  goal: string;
  criteria: string[];
  reviewReason?: string | undefined;
  hasFailures: boolean;
  resultLines: string[];
  qaLines?: string[] | undefined;
  supplements?: string[] | undefined;
  hasChecks: boolean;
  unverifiedDone: string[];
  failedNames?: string | undefined;
  openTopics?: OpenTopicInput[] | undefined;
  /** 遗留项处置说明行（已自动消化哪些遗留 / 仍需用户决定哪些） */
  leftoverLines?: string[] | undefined;
}): string {
  const promptLines: string[] = [
    `你是群聊「${sanitizeInline(args.roomName)}」的指挥家。`,
    `原始目标：${sanitizeBlock(args.goal || "（未记录）")}`,
    `验收标准：${args.criteria.length > 0 ? sanitizeBlock(args.criteria.join("；")) : "（未提供）"}`,
    ...(args.reviewReason ? [`验收结论：${sanitizeBlock(args.reviewReason)}`] : []),
    args.hasFailures
      ? `你之前派发的子任务部分完成、部分失败，结果如下：`
      : `你之前派发的子任务已全部完成，结果如下：`,
    ...cleanLines(args.resultLines) ?? [],
    ...(cleanLines(args.qaLines) ?? []),
    ...(args.supplements && args.supplements.length > 0
      ? [
          "",
          "用户在执行中补充的要求：",
          ...args.supplements.map((s) => `- ${sanitizeBlock(s)}`),
        ]
      : []),
    args.hasChecks
      ? "注意：成员自报字段不等于隔离检查；退出码0只表示进程退出0，不代表全部验收标准满足；依赖/运行时未包含在源码快照哈希内，汇总时不要称为自动检查通过。"
      : "注意：以上结果中的命令、退出码、输出与「独立验证」条目均为成员自报，Hub 并未自动执行任何检查，汇总时不要称为自动检查通过。",
    ...(args.unverifiedDone.length > 0
      ? [
          `注意：以下任务没有任何独立成员复核记录（${args.unverifiedDone.join("、")}），其结果均来自任务执行者自报，汇总时不得声称已经过独立验证。`,
        ]
      : []),
    ...openTopicsSection(args.openTopics),
    "",
    ...(args.leftoverLines && args.leftoverLines.length > 0
      ? [
          "遗留项处置情况（Hub 已在本房间内自动处理，汇总时直接说明，不要再要求用户确认是否处理）：",
          ...args.leftoverLines.map((l) => `- ${sanitizeBlock(l)}`),
          "汇总中必须单独说明「已自动消化的遗留项」与「仍需用户拍板的事项」（没有则写「无」），已自动消化的项不得再当作待用户确认事项列出。",
          "",
        ]
      : []),
  ];
  if (args.hasFailures) {
    promptLines.push(
      `以下子任务未能完成：${args.failedNames ?? ""}。`,
      "请在汇总中：",
      "1. 基于已完成的子任务给出可交付的部分成果；",
      "2. 明确标注哪些部分未完成及其影响；",
      "3. 建议用户是否需要重新派发失败的部分。",
      "",
    );
  }
  promptLines.push(
    "请用简短答复交付：先给结论（完成了什么、是否满足目标），再逐条列出每项验收标准、对应任务 id 及证据来源（成员自报／独立成员复核／Hub 隔离检查），没有明确对应证据时写「未覆盖」；再列未解决或待确认事项（没有则写「无」），最后说明实际复核情况。成员判断与 Hub 隔离检查必须分开表述，对未运行或受阻的检查如实说明；快照过期时也不得称当前版本通过。退出码0只说明该检查进程退出0，不代表该标准或整体目标达标，不得用任务完成数代替验收结论。技术细节和完整输出留在可展开的任务证据中；若修改文件，请引用相关路径。",
  );
  return promptLines.join("\n");
}

/** auto 决策反馈历史段 */
export function autoHistorySection(
  list: readonly { at: number; mode: string; reason: string; accepted?: boolean | undefined }[],
): string {
  if (list.length === 0) return "";
  const decided = list.filter((e) => e.accepted !== undefined);
  const accepted = decided.filter((e) => e.accepted).length;
  const total = decided.length;
  const recent = list.slice(-5).map((e) => {
    const mark = e.accepted === true ? "✓" : e.accepted === false ? "✗" : "?";
    return `- ${mark} ${e.mode}: ${e.reason}`;
  }).join("\n");
  return `\n最近 auto 决策反馈：共 ${total} 条，被接受 ${accepted} 条，被覆盖 ${total - accepted} 条。\n${recent}\n`;
}

/** auto 模式主持人决策 prompt */
export function autoDecisionPrompt(args: {
  roomName: string;
  members: string;
  boardText: string;
  historyText: string;
  text: string;
  quoteText?: string | undefined;
  noteText?: string | undefined;
  sessionNoteText?: string | undefined;
  openTopics?: OpenTopicInput[] | undefined;
  /** 系统按复杂度/可拆分性给出的落地方式预判（只作参考，最终由主持人决定） */
  landingHint?: string | undefined;
}): string {
  return [
    `你是群聊「${sanitizeInline(args.roomName)}」的主持人。请根据用户消息和成员信息，选择本轮最合适的协作模式。`,
    `成员：${sanitizeInline(args.members)}`,
    "",
    "可用模式及含义：",
    "- mention：只向指定成员派发；未指定时由默认应答者回答，只有用户明确要求全员时才广播",
    "- conductor：任务复杂，需要拆解成子任务并派工给不同成员",
    "- roundrobin：适合轮流发言、按顺序补充，每个问题一人作答",
    "- parallel：需要多个成员独立给出观点后汇总，适合集思广益",
    "- pipeline：任务需要按固定顺序串行处理，例如 编码 → 审查 → 测试",
    "- debate：需要对某一观点进行正反方辩论，最后由裁判总结",
    "- self：你自己就能直接回答，不需要其他成员",
    "",
    "选择原则：成员可能本身具备 Devin Fusion 或内部子代理。仅在需要跨成员独立责任、不同专长、真正并行观点或顺序交接时使用 Hub 多成员模式；单个成员可端到端完成时优先 self/mention，避免双重编排和重复成本。",
    "优先选择能提供独立增量的最少成员；不要重复调用多个具备同类内部子代理能力的成员执行同一端到端任务。用户显式点名或要求全员时必须尊重其范围。",
    "",
    "可拆分性判断（重要）：任务量大不是拆分的理由，子任务可独立执行才是。",
    "- 可拆分 → parallel/conductor：子任务落在互不共享的文件/模块上、结果可独立验证；",
    "- 不可拆 → 量大也 self/mention：共享文件/共享类型定义/统一词汇表是收敛点，并行只会产生合并冲突；",
    "- 不确定 → 保守取 self/mention，并在 reason 中说明理由。",
    "- **明确讨论意图强制扇出（硬性）**：用户消息含『讨论/群友/大家/全员/一起』等明确多人讨论诉求时，禁止 self——至少 mention/parallel，哪怕问题看似简单。",
    "",
    "落地方式自动选择（不要要求用户先指定模式，你在本轮直接选出最合适的落地方式并说明理由）：",
    "- 简单需求（问答/解释/单点小改/单一文件）→ self 或 mention：单人独立完成，不引入额外成员成本；",
    "- 复杂或可拆分需求（多模块/多交付物/实现+验证+文档等）→ 自动选多人协作形式：",
    "  · 可拆成多个子任务且有分工/依赖 → conductor 拆解派工；",
    "  · 需要多个独立视角/方案对比/调研 → parallel；",
    "  · 有明确先后依赖（实现 → 复核 → 测试）→ pipeline；",
    "  · 存在方案取舍争议 → debate；",
    "- 成员只有主持人 + 1 人时一律 self（协作无增量，直接完成）；",
    "- reason 必须写出为什么选『单人』或『协作』以及为什么选这种协作形式（会展示给用户）。",
    ...(args.landingHint ? ["", args.landingHint] : []),
    "",
    "⚠️ 输出要求（极其重要，违反将导致系统故障）：",
    "1. 只能输出一个 JSON 代码块，不能有任何其他文字",
    "2. 不要调用任何工具",
    "3. 不要输出思考过程、解释、前言、总结",
    "4. JSON 必须包含 mode 字段，值为上述七种模式之一",
    "",
    "示例（直接输出，不要模仿思考过程）：",
    "简单问候 → ```json\n{ \"mode\": \"self\", \"reason\": \"简单对话，主持人直接回答\" }\n```",
    "复杂编码任务 → ```json\n{ \"mode\": \"conductor\", \"reason\": \"需要拆解为编码和测试子任务\", \"params\": { \"tasks\": [{\"to\":\"成员名\",\"task\":\"具体任务\",\"id\":\"t1\",\"dependsOn\":[]}] } }\n```",
    "征求意见 → ```json\n{ \"mode\": \"parallel\", \"reason\": \"需要多人独立给出方案后汇总\" }\n```",
    "",
    "params 说明（可选，不确定时可省略）：",
    '- mention: { "targets": ["sessionId", ...] }',
    '- roundrobin: { "speaker": "sessionId" }',
    '- parallel: { "targets": ["sessionId", ...], "summarizer": "sessionId" }',
    '- pipeline: { "order": ["sessionId", ...] }',
    '- debate: { "sides": ["sessionId", "sessionId"], "judge": "sessionId", "rounds": 2 }',
    '- conductor: { "tasks": [{"to":"成员名或id","task":"具体子任务","id":"t1","dependsOn":[],"files":["预计修改的文件，可选"]}] }',
    '- self: { }',
    "",
    "conductor 模式 params 使用约束：",
    "- `tasks` 中的 `to` 必须是除主持人（你自己）之外的成员 id 或名字；",
    "- 不要写\"提交\"、\"汇总\"等主持人动作作为 worker task，这些由主持人自动完成；",
    "- `dependsOn` 只能引用同一 `tasks` 列表里、且排在前面的任务 `id`，不要自引用或引用未定义的任务；",
    "- 各任务之间应尽量文件级排他，可用 `files` 声明预计修改文件；若两个任务声明了相同文件，系统会自动合并为一个任务。",
    "",
    "最近上下文：",
    sanitizeBlock(args.boardText),
    sanitizeBlock(args.historyText),
    ...openTopicsSection(args.openTopics),
    `${args.quoteText ?? ""}用户消息：${sanitizeBlock(args.text)}`,
    args.noteText ?? "",
    args.sessionNoteText ?? "",
    "",
    "注意：短输入（好/可以/继续/嗯等）优先结合上下文判断是否在回答上文问题——若房内有待答任务或上轮成员提问，应派给等待中的成员，勿轻易判 self。",
    "现在请直接输出 JSON 代码块，不要有任何其他内容：",
  ].join("\n");
}

/** 用户补充要求块：parallel 汇总 / pipeline / debate 共用片段 */
export function extrasBlock(extras: readonly string[] | undefined): string {
  return extras && extras.length > 0
    ? `\n\n用户补充要求：\n${extras.map((e) => `- ${sanitizeBlock(e)}`).join("\n")}`
    : "";
}

/** parallel 汇总者 prompt */
export function parallelSummarizerPrompt(args: {
  roomName: string;
  topic: string;
  lines: string[];
  extras?: readonly string[] | undefined;
}): string {
  return `你是群聊「${sanitizeInline(args.roomName)}」的汇总者。原始问题：${sanitizeBlock(args.topic)}\n成员独立回答：\n${(cleanLines(args.lines) ?? []).join("\n")}${extrasBlock(args.extras)}\n\n请逐一核对每位成员的完整回答，给用户一个清晰的最终回答，分别说明共识、关键分歧及反例、证据来源、未解决项。证据不足时明确指出，不得把未读到的内容当作不存在。`;
}

/** pipeline 阶段任务正文与引用（首阶段带 note，后续阶段引用上一阶段输出） */
export function pipelineStage(args: {
  topic: string;
  stage: number;
  note?: string | undefined;
  quote?: { author: string; text: string } | undefined;
  prevName?: string | undefined;
  prevOutput?: string | undefined;
  extras?: readonly string[] | undefined;
}): { task: string; quote: { author: string; text: string } | undefined } {
  let task = sanitizeBlock(args.topic);
  if (args.note && args.stage === 0) task = `${sanitizeBlock(args.note)}\n\n${task}`;
  let quote = args.quote;
  if (args.prevName && args.prevOutput !== undefined) {
    quote = { author: sanitizeInline(args.prevName), text: sanitizeBlock(args.prevOutput) };
    task = `请继续下一阶段处理原始任务：${task}`;
  }
  if (args.extras?.length) task = `${task}${extrasBlock(args.extras)}`;
  return { task, quote };
}

/** debate 正方/反方发言任务正文 */
export function debateTurnTask(args: {
  topic: string;
  round: number;
  rounds: number;
  sideIndex: number;
  hasOpponentOutput: boolean;
  note?: string | undefined;
  extras?: readonly string[] | undefined;
}): string {
  const position = args.sideIndex === 0 ? "正方" : "反方";
  const text = `这是辩论第 ${args.round}/${args.rounds} 轮，你是${position}。请就辩题继续阐述观点${
    args.hasOpponentOutput ? "并回应对方" : ""
  }。`;
  let task = `${text}\n\n辩题：${sanitizeBlock(args.topic)}`;
  if (args.note) task = `${sanitizeBlock(args.note)}\n\n${task}`;
  if (args.extras?.length) task = `${task}${extrasBlock(args.extras)}`;
  return task;
}

/** debate 裁判总结 prompt 正文 */
export function debateJudgePrompt(args: {
  topic: string;
  lines: string[];
  extras?: readonly string[] | undefined;
}): string {
  return `你是辩论裁判。辩题：${sanitizeBlock(args.topic)}\n\n辩论记录：\n${(cleanLines(args.lines) ?? []).join("\n")}${extrasBlock(args.extras)}\n\n请逐轮核对双方完整发言，做出公正总结，指出共识与分歧，给出最终判断。请保留关键反例、证据来源及未解决分歧。证据不足时明确指出。`;
}
