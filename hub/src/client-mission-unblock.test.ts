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

test("desktop mission draft auto-materializes without legacy confirm/recreate actions", () => {
  assert.match(desktopPanel, /const roomActiveMission = room[\s\S]*m\.status === "active"/);
  assert.match(desktopPanel, /sourceMission/);
  assert.match(desktopPanel, /!sourceId \|\| sourceMission/);
  assert.match(desktopPanel, /store\.missionChecked/);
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

test("android mission draft auto-materializes with desktop-parity guards and no legacy confirm/recreate actions", () => {
  // 占用守卫：房 active / 会话绑定 active
  assert.match(androidPanel, /it\.status == "active"/);
  // 幂等守卫：sourceId 已被消费即停建
  assert.match(androidPanel, /sourceMission/);
  // missions 已加载守卫（防同步前重复物化）
  assert.match(androidPanel, /vm\.missionChecked && !vm\.missionLoading/);
  // fresh 窗口：at 不超前 60s 且 5 分钟内
  assert.match(androidPanel, /at <= now \+ 60_000/);
  assert.match(androidPanel, /now - at <= 5 \* 60_000/);
  // actionable 守卫：仅最新草稿可物化（非 actionable 落 stale 展示）
  assert.match(androidPanel, /actionable/);
  assert.match(androidPanel, /!actionable/);
  // 搜索/锚定浏览抑制：浏览态永不物化
  assert.match(androidPanel, /inChatSearchQuery/);
  // 锚定浏览抑制须对准持久浏览锚信号（attention/工单深链/搜索命中进入历史位置）：anchorScopeKey
  assert.match(androidPanel, /anchorScopeKey/);
  assert.match(androidVm, /var anchorScopeKey: String\? by mutableStateOf/);
  // 锚定竞态闭合：open(anchorAt) 同步帧即置 pendingAnchorKey 意图标记（对照桌面同步 historySearchContext），
  // 深链第一帧起 browseContext 即真，不等 anchor RPC 返回
  assert.match(androidVm, /var pendingAnchorKey: String\? by mutableStateOf/);
  assert.match(androidVm, /pendingAnchorKey = if \(anchorAt != null\) "session:/);
  assert.match(androidVm, /pendingAnchorKey = if \(anchorAt != null\) "room:/);
  assert.match(androidPanel, /pendingAnchorKey/);
  // 锚定提交即清挂起意图（anchorScopeKey 接管抑制）；加载未提交（失败/空响应）解除挂起回实时语义
  assert.match(androidVm, /anchorScopeKey = key\n\s+pendingAnchorKey = null/);
  assert.match(androidVm, /if \(!committed\) pendingAnchorKey = null/);
  // occupied 桌面式烧毁：attempted 先烧，占用判定在后——占用解除不补物化
  assert.match(androidPanel, /attempted = true\s*\n\s*if \(blocking != null\) return@LaunchedEffect/);
  // 一次性尝试：失败不重试
  assert.match(androidPanel, /if \(!eligible \|\| attempted\) return@LaunchedEffect/);
  // ChatScreen：尾条草稿判定（latest-draft actionable 语义）
  assert.match(androidChat, /latestMissionDraft/);
  assert.match(androidChat, /actionable = /);
  // 分块去重：渲染门控用行级 content（一条逻辑消息拆多行时仅含围栏行渲染卡）
  assert.match(androidChat, /if \(!item\.isUser && item\.content\.contains/);
  // 消息级 actionable：按 originalId 比较（跨拆分行去重）
  assert.match(androidChat, /actionable = item\.originalId ==/);
  // 旧交互（创建/启动现有/关旧新建/关闭重创建链）彻底移除
  assert.doesNotMatch(androidPanel, /missionStartExisting|missionCloseOldAndCreate|missionCreateAndStart|missionDismissDraft/);
  assert.doesNotMatch(androidPanel, /close-recreate|sourceOverride/);
  assert.doesNotMatch(androidPanel, /missionCloseOldFailed|missionCreateAfterCloseFailed/);
  // 编辑字段不再存在（自动物化卡不可编辑）
  assert.doesNotMatch(androidPanel, /missionDismissDraft|OutlinedTextField\(value = goal/);
  assert.match(androidVm, /alreadyExists/);
});

test("android mission cleanup panel can close individual and all non-terminal missions", () => {
  assert.match(androidVm, /closeAllMissions/);
  assert.match(androidVm, /mission\.closeAll/);
  assert.match(androidPanel, /MissionCleanupSection/);
  assert.match(androidPanel, /missionCloseAll/);
  for (const key of ["missionClose", "missionCloseAll", "missionCloseAllConfirm", "missionAlreadyExists", "missionAutoCard", "missionAutoFailed", "missionDraftRoomActive", "missionDraftStale", "missionOpenTitle"]) {
    assert.match(androidStrings, new RegExp(`val ${key}: String`));
    assert.match(androidStrings, new RegExp(`override val ${key} =`));
  }
});

test("hub mission draft guidance uses zero-click semantics without stale confirm/auto wording", () => {
  const roomSrc = readFileSync(new URL("./room.ts", import.meta.url), "utf8");
  assert.match(roomSrc, /零点击自动创建并启动/);
  assert.match(roomSrc, /输出即创建/);
  assert.match(roomSrc, /先别做/);
  assert.doesNotMatch(roomSrc, /可编辑确认卡/);
  assert.doesNotMatch(roomSrc, /由用户点击创建/);
  assert.doesNotMatch(roomSrc, /MISSION_DRAFT_GUIDE_AUTO/);
  assert.doesNotMatch(roomSrc, /一步创建并启动/);
  // 已绑活跃工单会话整体摘除引导（占用下起草必空转）
  assert.match(roomSrc, /hasBoundMission\?\.\(sessionId\) \? "" : MISSION_DRAFT_GUIDE/);
});
