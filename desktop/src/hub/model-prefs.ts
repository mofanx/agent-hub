export type ModelRecents = Record<string, string[]>;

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
