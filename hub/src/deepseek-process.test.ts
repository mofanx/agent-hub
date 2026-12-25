import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { capsForType } from "./agent-defs.js";

test("deepseek 过程可见：caps.toolCall 不再锁死为 false，双端按 historyEndAt 钻取 flush 明细", () => {
  assert.equal(capsForType("deepseek")?.toolCall, true);
  const desktopStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
  const desktopScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
  const androidVm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
  assert.ok(desktopStore.includes("historyEndAt: typeof m.historyEndAt"), "Desktop 解析 historyEndAt");
  assert.ok(desktopScreen.includes("item.historyEndAt ?? 0, item.at ?? 0"), "Desktop 过程卡钻取窗口包含 historyEndAt/卡 at 兜底");
  assert.ok(androidVm.includes('historyEndAt = data["historyEndAt"]'), "Android 解析 historyEndAt");
  assert.ok(androidVm.includes("maxOf(item.turnEndAt, item.historyEndAt, item.at)"), "Android 过程卡钻取窗口包含 historyEndAt/卡 at 兜底");
});
