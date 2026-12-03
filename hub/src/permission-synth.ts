import {
  isHubSyntheticOption,
  HUB_OPT_ALWAYS_SESSION,
  HUB_OPT_TASK,
  type DecisionMeta,
} from "./decision.js";
import { findAutoAllowOption } from "./agent.js";

/**
 * hub 合成粒度选项应答计划（纯函数，无 IO）：
 * 校验合成 id 确为本卡注入（membership——防伪造 `__hub_always_session__` 对任意卡
 * 骗取会话级通配授权），翻译为最佳原生 allow 选项，并给出授权登记计划。
 * index.ts 的 permission.respond 拦截分支据此执行 IO（respond/grant）。
 */
export type SyntheticRespondPlan = {
  /** 回传后端的原生选项 id（合成 id 绝不出 hub） */
  nativeOptionId: string;
  nativeOptionName: string;
  /** 授权登记键：per-tool grantKey / 会话通配 "*" / null（无授权语义） */
  grantKey: string | null;
  grantScope: "task" | "always" | null;
};

export function planSyntheticPermissionRespond(
  meta: DecisionMeta | undefined,
  optionId: string,
): SyntheticRespondPlan {
  if (!meta || meta.type !== "permission") {
    throw new Error("unknown or expired permission request");
  }
  if (!meta.options.some((o) => o.id === optionId)) {
    throw new Error("synthetic option not offered by this decision card");
  }
  const nativeOptions = meta.options
    .filter((o) => !isHubSyntheticOption(o.id))
    .map((o) => ({ optionId: o.id, name: o.label ?? o.id, kind: o.kind ?? "" }));
  const chosen = findAutoAllowOption(nativeOptions);
  if (!chosen) {
    throw new Error("no native allow option available for synthetic granularity");
  }
  let grantKey: string | null = null;
  let grantScope: "task" | "always" | null = null;
  if (optionId === HUB_OPT_ALWAYS_SESSION) {
    grantKey = "*";
    grantScope = "always";
  } else if (meta.grantKey) {
    grantKey = meta.grantKey;
    grantScope = optionId === HUB_OPT_TASK ? "task" : "always";
  }
  return {
    nativeOptionId: chosen.optionId,
    nativeOptionName: chosen.name,
    grantKey,
    grantScope,
  };
}
