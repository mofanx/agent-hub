/**
 * 观测式 goal 快照解析：devin ACP 无 goal 能力协商与控制面，
 * goal 纯粹经 session_info_update 的 `_meta["cognition.ai/goal"]` 快照上报——
 * hub 只读不写，控制语义是斜杠命令 prompt（/goal），不走 RPC。
 */
export type GoalSnapshot = {
  objective: string;
  /** 词表映射：running→active、complete→complete、cleared→cleared，其他未知词→unknown 不炸 */
  status: "active" | "complete" | "cleared" | "unknown";
  id?: string;
  turns?: number;
};

const object = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};

function goalField(envelope: unknown): unknown {
  const meta = object(object(envelope)._meta);
  // devin 真实键：字面 key 含点号，非嵌套路径
  if (Object.hasOwn(meta, "cognition.ai/goal")) return meta["cognition.ai/goal"];
  // 兼容路径：jetbrains air 嵌套与扁平 meta.goal
  const air = object(object(meta.jetbrains).air);
  return Object.hasOwn(air, "goal") ? air.goal : meta.goal;
}

const STATUS_MAP: Readonly<Record<string, GoalSnapshot["status"]>> = {
  running: "active",
  active: "active",
  complete: "complete",
  cleared: "cleared",
};

export function goalSnapshot(value: unknown): GoalSnapshot | undefined {
  const g = object(value);
  if (typeof g.objective !== "string" || !g.objective.trim()) return undefined;
  const result: GoalSnapshot = {
    objective: g.objective,
    status: STATUS_MAP[String(g.status)] ?? "unknown",
  };
  if (g.id !== undefined) {
    if (typeof g.id !== "string") return undefined;
    result.id = g.id;
  }
  if (g.turns !== undefined) {
    if (typeof g.turns !== "number" || !Number.isFinite(g.turns) || g.turns < 0) return undefined;
    result.turns = g.turns;
  }
  return result;
}

export function goalUpdate(update: unknown): GoalSnapshot | null | undefined {
  if (object(update).sessionUpdate !== "session_info_update") return undefined;
  const value = goalField(update);
  return value === null ? null : goalSnapshot(value);
}
