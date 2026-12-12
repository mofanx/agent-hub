import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const desktopPanel = readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const desktopStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
const desktopTypes = readFileSync(new URL("../../desktop/src/hub/types.ts", import.meta.url), "utf8");
const desktopStrings = readFileSync(new URL("../../desktop/src/hub/strings.ts", import.meta.url), "utf8");
const androidPanel = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/MissionPanel.kt", import.meta.url), "utf8");
const androidVm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
const androidStrings = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/Strings.kt", import.meta.url), "utf8");
const androidChat = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/ChatScreen.kt", import.meta.url), "utf8");

test("desktop mission draft card is pure display linked to hub-materialized mission", () => {
  const card = desktopPanel.slice(desktopPanel.indexOf("function MissionDraftCard("));
  // 客户端物化守卫链整体移除：hub 在条目定稿时物化（mission-materializer.ts），卡片只展示
  for (const gone of [/useEffect/, /5 \* 60_000/, /freshDraft/, /staleDraft/, /attemptedRef/, /\bactionable\b/, /historySearchContext/, /createMission/, /promoteMission/, /missionChecked/]) {
    assert.doesNotMatch(card, gone, `卡片不再含客户端物化逻辑: ${gone}`);
  }
  assert.doesNotMatch(desktopStore, /createMission: async|promoteMission: async/, "store 创建/升级封装随客户端物化移除");
  // 已物化工单按 sourceId 关联并直链；占用如实指向占用工单
  assert.match(card, /sourceMission/);
  assert.match(card, /store\.missions\.find/);
  assert.match(card, /store\.openMission/);
  // 旧交互（创建/启动现有/关旧新建/关闭重创建链）彻底移除
  assert.doesNotMatch(desktopPanel, /missionStartExisting|missionCloseOldAndCreate|missionCreateAndStart|missionDismissDraft/);
  assert.doesNotMatch(desktopPanel, /close-recreate|sourceOverride/);
  assert.match(desktopTypes, /alreadyExists\?: boolean/);
  assert.match(desktopStore, /alreadyExists: o\.alreadyExists === true/);
});

test("desktop mission cleanup panel can close individual and all non-terminal missions", () => {
  assert.match(desktopStore, /closeAllMissions/);
  assert.match(desktopStore, /mission\.closeAll/);
  assert.match(desktopPanel, /MissionCleanupSection/);
  assert.match(desktopPanel, /missionCloseAll/);
  assert.match(desktopPanel, /missionClose/);
  for (const key of ["missionClose", "missionCloseAll", "missionCloseAllConfirm", "missionAlreadyExists"]) {
    assert.match(desktopStrings, new RegExp(`${key}: string`));
    assert.match(desktopStrings, new RegExp(`${key}: "`));
  }
});

test("android mission draft card is pure display linked to hub-materialized mission", () => {
  const cardStart = androidPanel.indexOf("private fun MissionDraftCard(");
  const cardEnd = androidPanel.indexOf("\n// ----", cardStart);
  const card = androidPanel.slice(cardStart, cardEnd > 0 ? cardEnd : undefined);
  // 客户端物化守卫链整体移除：hub 在条目定稿时物化（mission-materializer.ts），卡片只展示
  for (const gone of [/LaunchedEffect/, /5 \* 60_000/, /browseContext/, /pendingAnchorKey/, /\battempted\b/, /\bactionable\b/, /\bfresh\b/, /createMission/, /promoteMission/, /missionChecked/]) {
    assert.doesNotMatch(card, gone, `卡片不再含客户端物化逻辑: ${gone}`);
  }
  assert.doesNotMatch(androidVm, /pendingAnchorKey/, "VM 锚定意图标记随客户端物化一并移除");
  assert.doesNotMatch(androidChat, /latestMissionDraft|actionable/, "ChatScreen 不再计算最新草稿锚/actionable");
  // 分块去重仍保留：渲染门控用行级 content（一条逻辑消息拆多行时仅含围栏行渲染卡）
  assert.match(androidChat, /if \(!item\.isUser && item\.content\.contains/);
  // 完整合同可展开查看（诚实化：goal/criteria/scope/constraints/owner/retries 全字段）
  assert.match(card, /expanded/);
  for (const key of ["missionCriteriaShort", "missionScope", "missionConstraints", "missionOwner", "missionAutoRetries", "missionExpand", "missionCollapse"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `展开区引用 ${key}`);
  }
  // 已物化工单按 sourceId（history:<rowId>:<i>，与 hub materializer 确定性键同构）关联并直链
  assert.match(card, /sourceMission/);
  assert.match(card, /vm\.missions\.firstOrNull/);
  assert.match(card, /vm\.openMission/);
  // 诚实状态分支：占用未创建 / 未物化原因见时间线 system 条目（缺必填项不渲染，无视觉残留）
  for (const key of ["missionDraftRoomActive", "missionAutoFailed", "missionAutoStarted", "missionAutoCreating"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `状态分支引用 ${key}`);
  }
  // 旧交互（创建/启动现有/关旧新建/关闭重创建链/编辑字段）彻底移除
  assert.doesNotMatch(androidPanel, /missionStartExisting|missionCloseOldAndCreate|missionCreateAndStart|missionDismissDraft/);
  assert.doesNotMatch(androidPanel, /close-recreate|sourceOverride/);
  assert.doesNotMatch(androidPanel, /missionCloseOldFailed|missionCreateAfterCloseFailed/);
  assert.doesNotMatch(androidPanel, /OutlinedTextField\(value = goal/);
  assert.match(androidVm, /alreadyExists/);
});

test("android mission cleanup panel can close individual and all non-terminal missions", () => {
  assert.match(androidVm, /closeAllMissions/);
  assert.match(androidVm, /mission\.closeAll/);
  assert.match(androidPanel, /MissionCleanupSection/);
  assert.match(androidPanel, /missionCloseAll/);
  for (const key of ["missionClose", "missionCloseAll", "missionCloseAllConfirm", "missionAlreadyExists", "missionAutoCard", "missionAutoFailed", "missionDraftRoomActive", "missionCollapse", "missionConstraints", "missionOpenTitle"]) {
    assert.match(androidStrings, new RegExp(`val ${key}: String`));
    assert.match(androidStrings, new RegExp(`override val ${key} =`));
  }
  // stale 概念随客户端物化移除（无超窗即无"历史草稿"态）
  assert.doesNotMatch(androidStrings, /missionDraftStale/);
});

test("hub mission draft guidance uses zero-click semantics without stale confirm/auto wording", () => {
  const roomSrc = readFileSync(new URL("./room.ts", import.meta.url), "utf8");
  assert.match(roomSrc, /回复定稿时立即创建并启动执行/);
  assert.match(roomSrc, /输出即执行/);
  assert.match(roomSrc, /先别做/);
  assert.doesNotMatch(roomSrc, /可编辑确认卡/);
  assert.doesNotMatch(roomSrc, /由用户点击创建/);
  assert.doesNotMatch(roomSrc, /MISSION_DRAFT_GUIDE_AUTO/);
  assert.doesNotMatch(roomSrc, /一步创建并启动/);
  // 已绑活跃工单会话整体摘除引导（占用下起草必空转）
  assert.match(roomSrc, /hasBoundMission\?\.\(sessionId\) \? "" : MISSION_DRAFT_GUIDE/);
});
