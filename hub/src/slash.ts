import type { Room } from "./room.js";
import type { ModelBackend, ModelInfo } from "./model.js";

export type SlashCmd = { command: string; mentions: string[]; args: string[] };

export function parseSlash(text: string): SlashCmd | null {
  const t = text.trim();
  if (!t.startsWith("/")) return null;
  const [head, ...rest] = t.slice(1).split(/\s+/);
  if (!head) return null;
  const mentions = rest
    .filter((p) => p.startsWith("@"))
    .map((p) => p.slice(1));
  const args = rest.filter((p) => !p.startsWith("@"));
  const command = head.toLowerCase();
  return { command: command === "models" ? "model" : command, mentions, args };
}

export const SESSION_MODES = new Set(["accept-edits", "ask", "plan", "bypass", "smart", "autonomous"]);

/** dispatch 白名单：这些 /命令 由 hub 侧 handler 处理；其余 /x 透传给 agent（兼容 agent skill） */
export const HUB_SLASH_COMMANDS = new Set(["stop", "mode", "bypass", "model"]);

/** 会话内目标控制斜杠：仅 session prompt.send 路径消费；房间侧 /goal 仍须透传给 agent（原生 goal 命令），不入上表 */
export const SESSION_GOAL_SLASH = "goal";

/** /mode、/bypass 处理所需的外部依赖，由 index.ts 注入（测试可替身） */
export type ModeSlashDeps = {
  applySessionMode(sessionId: string, mode: string): Promise<void>;
  sessionBackend(sessionId: string): ModelBackend | undefined;
  /** 成员后端类型（meta.agent/connection.agent 经 backendTypeOf 解析），供 backend 定向过滤 */
  memberBackendType(sessionId: string): ModelBackend;
  /** 成员展示名（name·type·origin），mention 匹配兼容全显示名写法 */
  memberDisplayName(member: { sessionId: string; name: string }): string;
  findByBackend(backend: ModelBackend): unknown[];
  setBackendConfig(backend: ModelBackend, configId: string, value: string): void;
};

const MODE_USAGE = `usage: /mode <${[...SESSION_MODES].join("|")}|bypass [off]> [@成员|backend] [--global|-g]`;

/** /mode 取 args[0] 为 mode 词；/bypass 维持既有映射 off→accept-edits、其他→bypass */
function resolveModeSlash(
  slash: SlashCmd,
  deps: ModeSlashDeps,
): { mode: string; namedBackend?: ModelBackend | undefined; globalFlag: boolean } {
  const mode =
    slash.command === "mode"
      ? slash.args[0] ?? ""
      : slash.args[0] === "off"
        ? "accept-edits"
        : "bypass";
  if (!mode) throw new Error(MODE_USAGE);
  const namedBackend = slash.args.find(
    (a) => a !== mode && deps.findByBackend(a as ModelBackend).length > 0,
  ) as ModelBackend | undefined;
  const globalFlag = slash.args.includes("--global") || slash.args.includes("-g");
  return { mode, namedBackend, globalFlag };
}

export async function handleSessionModeSlash(
  sessionId: string,
  slash: SlashCmd,
  deps: ModeSlashDeps,
): Promise<unknown> {
  const { mode, namedBackend, globalFlag } = resolveModeSlash(slash, deps);
  await deps.applySessionMode(sessionId, mode);
  const backend = namedBackend ?? (globalFlag ? deps.sessionBackend(sessionId) : undefined);
  if (backend) {
    deps.setBackendConfig(backend, "mode", mode);
    return { sessionId, mode, backendDefault: true };
  }
  return { sessionId, mode, backendDefault: false };
}

export async function handleRoomModeSlash(
  room: Room,
  slash: SlashCmd,
  deps: ModeSlashDeps,
): Promise<unknown> {
  const { mode, namedBackend, globalFlag } = resolveModeSlash(slash, deps);
  // 未识别参数不得静默忽略：args[0] 为 mode 词/开关词，其后仅允许 backend 名与 --global/-g
  for (const [i, a] of slash.args.entries()) {
    if (i === 0 || a === namedBackend || a === "--global" || a === "-g") continue;
    throw new Error(`unrecognized argument: ${a}; ${MODE_USAGE}`);
  }

  let targets = room.members;
  if (slash.mentions.length > 0) {
    targets = targets.filter(
      (m) =>
        slash.mentions.includes(m.name) ||
        slash.mentions.includes(deps.memberDisplayName(m)),
    );
  }
  if (namedBackend) {
    targets = targets.filter(
      (m) => deps.memberBackendType(m.sessionId) === namedBackend,
    );
  }

  const applied: string[] = [];
  const failed: string[] = [];
  for (const m of targets) {
    try {
      await deps.applySessionMode(m.sessionId, mode);
      applied.push(m.sessionId);
    } catch {
      failed.push(m.sessionId);
    }
  }

  // 具名 backend：写该后端默认；--global 无具名时按各目标会话自身 backend 分别写默认
  const backends = namedBackend
    ? [namedBackend]
    : globalFlag
      ? [...new Set(targets.map((m) => deps.memberBackendType(m.sessionId)))]
      : [];
  for (const b of backends) deps.setBackendConfig(b, "mode", mode);

  return { mode, applied, failed, backendDefault: backends.length > 0 };
}

export const MODEL_USAGE = "usage: /model [模型名] [@成员|@后端类型]（如 /model swe-2-1-high @devin、/model sonnet @claude；speed 后缀：-lightning/-fast）";

export type ModelSlashDeps = {
  memberBackendType(sessionId: string): ModelBackend;
  memberDisplayName(member: { sessionId: string; name: string }): string;
  configOptions(sessionId: string): unknown[] | null;
  current(backend: ModelBackend, sessionId: string, options?: unknown[] | null): { uid: string };
  setForSession(name: string, sessionId: string, backend: ModelBackend): Promise<ModelInfo>;
};

function modelSlashTargetName(slash: SlashCmd): string | null {
  if (slash.args.length === 0) return null;
  if (slash.args.length !== 1) throw new Error(MODEL_USAGE);
  return slash.args[0]!;
}

export async function handleSessionModelSlash(
  sessionId: string,
  slash: SlashCmd,
  deps: ModelSlashDeps,
): Promise<unknown> {
  const backend = deps.memberBackendType(sessionId);
  const options = deps.configOptions(sessionId);
  const name = modelSlashTargetName(slash);
  if (!name) {
    return { action: "show", sessionId, current: deps.current(backend, sessionId, options).uid, configOptions: options ?? [] };
  }
  try {
    const model = await deps.setForSession(name, sessionId, backend);
    return { action: "set", sessionId, model: model.uid, configOptions: deps.configOptions(sessionId) ?? [] };
  } catch (error) {
    throw new Error(`${String((error as Error)?.message ?? error)}; ${MODEL_USAGE}`);
  }
}

export async function handleRoomModelSlash(
  room: Room,
  slash: SlashCmd,
  deps: ModelSlashDeps,
): Promise<unknown> {
  const name = modelSlashTargetName(slash);
  const matches = (m: { sessionId: string; name: string }, mention: string) =>
    m.name === mention || deps.memberDisplayName(m) === mention || deps.memberBackendType(m.sessionId) === mention;
  if (!name) {
    return {
      action: "show",
      members: room.members.map((m) => {
        const backend = deps.memberBackendType(m.sessionId);
        const options = deps.configOptions(m.sessionId);
        return { sessionId: m.sessionId, name: m.name, current: deps.current(backend, m.sessionId, options).uid, configOptions: options ?? [] };
      }),
    };
  }
  const targets = slash.mentions.length
    ? room.members.filter((m) => slash.mentions.some((mention) => matches(m, mention)))
    : room.members;
  const unknownMention = slash.mentions.some((mention) => !room.members.some((m) => matches(m, mention)));
  if (!targets.length || unknownMention) {
    throw new Error(`unknown member mention; ${MODEL_USAGE}`);
  }
  const applied: string[] = [];
  const failed: string[] = [];
  const models: Record<string, string> = {};
  for (const member of targets) {
    try {
      const model = await deps.setForSession(name, member.sessionId, deps.memberBackendType(member.sessionId));
      applied.push(member.sessionId);
      models[member.sessionId] = model.uid;
    } catch {
      failed.push(member.sessionId);
    }
  }
  if (!applied.length) throw new Error(`model switch failed; ${MODEL_USAGE}`);
  return { action: "set", requested: name, applied, failed, models };
}
