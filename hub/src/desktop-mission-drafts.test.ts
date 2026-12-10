import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const missionPanel = readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
const desktopStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");

test("desktop timeline marks only the latest room message containing a mission draft as actionable", () => {
  assert.match(chatScreen, /hasMissionDraft/);
  assert.match(chatScreen, /latestMissionDraftKey/);
  assert.match(chatScreen, /for \(let i = items\.length - 1; i >= 0; i--\)/);
  assert.match(chatScreen, /missionDraftActionable=\{key === latestMissionDraftKey\}/);
  assert.match(chatScreen, /at=\{item\.at\}/);
});

test("desktop mission draft card is an auto-materializing execution card, not an editable approval form", () => {
  assert.match(missionPanel, /useEffect\(\(\) =>/);
  assert.match(missionPanel, /!sourceId \|\| sourceMission/);
  assert.match(missionPanel, /5 \* 60_000/);
  assert.match(missionPanel, /store\.missionChecked/);
  assert.match(missionPanel, /store\.createMission\(\{ \.\.\.input, roomId \}\)/);
  assert.match(missionPanel, /store\.promoteMission\(\{ \.\.\.input, sessionId: sessionId! \}\)/);
  assert.doesNotMatch(missionPanel, /missionCreateAndStart|missionStartExisting|missionCloseOldAndCreate|missionDismissDraft/);
  assert.doesNotMatch(missionPanel, /store\.startMission/);
  const card = missionPanel.slice(missionPanel.indexOf("function MissionDraftCard("));
  assert.doesNotMatch(card, /<input|<textarea/, "草稿卡不再要求用户编辑合同后确认");
});

test("desktop mission timeline card removes acceptance interaction and keeps intervention-only actions", () => {
  assert.doesNotMatch(chatScreen, /acceptMission/);
  assert.doesNotMatch(desktopStore, /acceptMission|mission\.accept/);
  assert.doesNotMatch(chatScreen, /\bmissionAccept\b|\bmissionNoteOptional\b/);
  assert.match(chatScreen, /\{status === "active" && \(/);
  assert.match(chatScreen, /S\.missionSupplement/);
  assert.match(chatScreen, /S\.missionStop/);
  assert.match(chatScreen, /status === "review" \|\| status === "closed"/);
  assert.match(chatScreen, /S\.missionRework/);
  const moreAt = chatScreen.indexOf("{showMore && (");
  const startAt = chatScreen.indexOf("{S.missionStart}", moreAt);
  assert.ok(moreAt > 0 && startAt > moreAt, "draft 启动只保留为更多菜单里的恢复入口，不占主路径");
});

test("desktop cleanup is a collapsed maintenance entry behind decisions, not a mission approval panel", () => {
  assert.match(missionPanel, /<details className="mission-cleanup">/);
  assert.match(missionPanel, /<summary className="home-section-title">/);
  assert.match(missionPanel, /return <><DecisionSection \/><MissionCleanupSection \/><\/>/);
  assert.match(missionPanel, /missionCloseAll/);
});

test("mission autonomy copy exists in both dictionaries", () => {
  assert.equal(stringsFor("zh").missionAutoStarted, "已创建并自动开始执行；可随时停止或补充");
  assert.equal(stringsFor("en").missionAutoStarted, "Created and started automatically; you can stop or supplement it anytime");
  assert.equal(stringsFor("zh").missionDraftRoomActive, "当前已有进行中的工单；此草稿未重复创建，可查看或停止当前执行");
  assert.equal(stringsFor("en").missionDraftRoomActive, "A mission is already running; this draft was not duplicated. View or stop the current run.");
  assert.equal(stringsFor("zh").missionDraftStale, "这是历史草稿，不会自动创建；请以最新草稿为准");
  assert.equal(stringsFor("en").missionDraftStale, "This is an older draft and will not be created automatically; use the latest draft.");
  assert.equal(stringsFor("zh").missionOpenTitle, "查看进度/证据");
  assert.equal(stringsFor("en").missionOpenTitle, "View progress/evidence");
});
