import type { ChatItem } from "./types.js";

export const HISTORY_RECALL_LIMIT = 50;
const QUOTE_PREFIX = /^（引用 [^）]*）/;

/**
 * 从时间线条目中派生「方向上键回溯」候选：只保留用户亲手发送、已送达、非工单派发、非斜杠指令的文本，
 * 剥离落库时内嵌的引用前缀，按文本去重取最近 ≤limit 条，返回按时间升序（末尾 = 最近一条）。
 */
export function recallableTexts(items: readonly ChatItem[], limit = HISTORY_RECALL_LIMIT): string[] {
  const picked: string[] = [];
  const seen = new Set<string>();
  for (let i = items.length - 1; i >= 0 && picked.length < limit; i--) {
    const item = items[i]!;
    if (item.kind !== "user") continue;
    if (item.author !== "我" || item.missionId) continue;
    if (item.sendStatus && item.sendStatus !== "sent") continue;
    const text = item.text.replace(QUOTE_PREFIX, "").trim();
    if (!text || text.startsWith("/") || seen.has(text)) continue;
    seen.add(text);
    picked.push(text);
  }
  return picked.reverse();
}
