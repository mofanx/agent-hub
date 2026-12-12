import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const missionPanel = readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
const desktopStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");

test("desktop timeline renders mission draft cards purely (materialization moved to hub)", () => {
  assert.doesNotMatch(chatScreen, /hasMissionDraft/, "客户端不再需判定是否含草稿块（物化移交 hub）");
  assert.doesNotMatch(chatScreen, /latestMissionDraftKey|missionDraftActionable/, "不再计算最新草稿锚/actionable");
  const call = chatScreen.slice(chatScreen.indexOf("<MissionDraftCards"));
  assert.match(call, /sourceId=\{item\.historyId \? `history:\$\{item\.historyId\}`/, "保留 history 行号 sourceId 关联 hub 物化工单");
  assert.doesNotMatch(call, /actionable|at=\{item\.at\}/, "不再传 actionable/at 物化参数");
});

test("desktop mission draft card is a pure contract display linked to hub-materialized mission", () => {
  const card = missionPanel.slice(missionPanel.indexOf("function MissionDraftCard("));
  for (const gone of [/useEffect/, /5 \* 60_000/, /freshDraft/, /staleDraft/, /attemptedRef/, /\bactionable\b/, /historySearchContext/, /createMission/, /promoteMission/, /missionChecked/]) {
    assert.doesNotMatch(card, gone, `卡片不再含客户端物化逻辑: ${gone}`);
  }
  // 完整合同可展开查看（诚实化：goal/criteria/scope/constraints/owner/retries 全字段）
  assert.match(card, /expanded/);
  for (const key of ["missionCriteriaShort", "missionScope", "missionConstraints", "missionOwner", "missionAutoRetries", "missionExpand", "missionCollapse"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `展开区引用 ${key}`);
  }
  // 已物化工单按 sourceId（history:<rowId>:<i>，与 hub materializer 确定性键同构）关联并直链
  assert.match(card, /sourceMission/);
  assert.match(card, /store\.missions\.find/);
  assert.match(card, /store\.openMission/);
  // 诚实状态分支：占用未创建 / 未物化原因见时间线 system 条目
  for (const key of ["missionDraftRoomActive", "missionAutoFailed", "missionAutoStarted", "missionAutoCreating"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `状态分支引用 ${key}`);
  }
  assert.doesNotMatch(missionPanel, /missionCreateAndStart|missionStartExisting|missionCloseOldAndCreate|missionDismissDraft/);
  assert.doesNotMatch(missionPanel, /store\.startMission/);
  assert.doesNotMatch(card, /<input|<textarea/, "草稿卡不再要求用户编辑合同后确认");
  // store 创建/升级封装随客户端物化一并移除（hub 定稿物化为唯一入口）
  assert.doesNotMatch(desktopStore, /createMission: async|promoteMission: async/);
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
  // stale 概念随客户端物化移除（无超窗即无"历史草稿"态）
  assert.equal((stringsFor("zh") as unknown as Record<string, string>).missionDraftStale, undefined);
  assert.equal((stringsFor("en") as unknown as Record<string, string>).missionDraftStale, undefined);
  assert.equal(stringsFor("zh").missionOpenTitle, "查看进度/证据");
  assert.equal(stringsFor("en").missionOpenTitle, "View progress/evidence");
});
