export type ModelRecents = Record<string, string[]>;

const THOUGHT_LEVELS = ["low", "medium", "high", "xhigh", "max"];

function speedSuffixFor(uid: string): string | null {
  const q = uid.toLowerCase();
  if (q.startsWith("swe-")) return "lightning";
  if (q.startsWith("claude-")) return "fast";
  return null;
}

export function composeQuickModelUid(uid: string, level: string, speed?: string): string {
  const q = uid.toLowerCase();
  let composed = `${uid}-${level}`;
  for (const candidate of THOUGHT_LEVELS) {
    const suffix = `-${candidate}`;
    if (q.endsWith(suffix)) {
      composed = `${uid.slice(0, -suffix.length)}-${level}`;
      break;
    }
  }
  if (speed === "ultrafast") {
    const suffix = speedSuffixFor(uid);
    if (suffix) composed = `${composed}-${suffix}`;
  }
  return composed;
}

export function resolveRecentModel<T extends { uid: string }>(uid: string, models: T[]): T | undefined {
  const exact = models.find((model) => model.uid === uid);
  if (exact) return exact;
  for (const model of models) {
    for (const level of THOUGHT_LEVELS) {
      if (composeQuickModelUid(model.uid, level) === uid || composeQuickModelUid(model.uid, level, "ultrafast") === uid) return model;
    }
  }
  const q = uid.toLowerCase();
  for (const suffix of ["lightning", "fast"]) {
    const tail = `-${suffix}`;
    if (!q.endsWith(tail)) continue;
    const stem = q.slice(0, -tail.length);
    const speedOnly = models.find((model) => {
      const row = model.uid.toLowerCase();
      return row === stem || THOUGHT_LEVELS.some((level) => row === `${stem}-${level}`);
    });
    if (speedOnly) return speedOnly;
  }
  return undefined;
}

export function rememberRecentModel(recents: ModelRecents, backend: string, uid: string, max = 5): ModelRecents {
  const key = backend || "unknown";
  const current = recents[key] ?? [];
  return {
    ...recents,
    [key]: [uid, ...current.filter((it) => it !== uid)].slice(0, max),
  };
}

export function recentModelsFor(recents: ModelRecents, backend: string): string[] {
  return recents[backend || "unknown"] ?? [];
}
