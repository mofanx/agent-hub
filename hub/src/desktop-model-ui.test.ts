import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rememberRecentModel, recentModelsFor, resolveRecentModel } from "../../desktop/src/hub/model-prefs.js";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const quickBar = readFileSync(new URL("../../desktop/src/components/ModelQuickBar.tsx", import.meta.url), "utf8");
const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
const store = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
const configControl = readFileSync(new URL("../../desktop/src/components/SessionConfigControl.tsx", import.meta.url), "utf8");
const hubIndex = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("recent model preference keeps newest first, deduplicates, caps length and isolates backends", () => {
  let recents = {};
  recents = rememberRecentModel(recents, "devin", "swe-2-1-medium");
  recents = rememberRecentModel(recents, "devin", "swe-2-high");
  recents = rememberRecentModel(recents, "claude", "claude-sonnet");
  recents = rememberRecentModel(recents, "devin", "swe-2-1-medium");
  assert.deepEqual(recentModelsFor(recents, "devin"), ["swe-2-1-medium", "swe-2-high"]);
  assert.deepEqual(recentModelsFor(recents, "claude"), ["claude-sonnet"]);
  for (let i = 0; i < 8; i++) recents = rememberRecentModel(recents, "devin", `m${i}`);
  assert.equal(recentModelsFor(recents, "devin").length, 5);
  assert.equal(recentModelsFor(recents, "devin")[0], "m7");
});

test("composite recent model uid resolves back to the base model row", () => {
  const models = [
    { uid: "swe-2-1-medium", label: "SWE 2.1", family: "swe", vendor: "cognition", slug: "swe-2-1", aliases: [], costTier: "High cost", backend: "devin" as const },
    { uid: "swe-2-high", label: "SWE 2", family: "swe", vendor: "cognition", slug: "swe-2", aliases: [], costTier: "High cost", backend: "devin" as const },
  ];
  assert.equal(resolveRecentModel("swe-2-1-high", models)?.uid, "swe-2-1-medium");
  assert.equal(resolveRecentModel("swe-2-1-high-lightning", models)?.uid, "swe-2-1-medium");
  assert.equal(resolveRecentModel("swe-2-high", models)?.uid, "swe-2-high", "exact model ids must win over composite decomposition");
  assert.equal(resolveRecentModel("missing-model", models), undefined);
});

test("quick bar is rendered next to the composer and exposes one-click recent models", () => {
  assert.ok(chatScreen.indexOf("<ModelQuickBar />") >= 0, "quick bar must be rendered");
  assert.ok(chatScreen.indexOf("<ModelQuickBar />") < chatScreen.indexOf("<Composer key={draftScope}"), "quick bar must be adjacent to composer");
  assert.match(quickBar, /showModelPickerDialog/);
  assert.match(quickBar, /recentModelsFor\(store\.modelRecents, backend\)/);
  assert.match(quickBar, /switchModelForMember\(targetSid, model\)/);
  assert.match(quickBar, /switchTo\(model\)/);
});

test("room model UI selects a member and loads that member backend model list", () => {
  assert.match(quickBar, /memberEntries\.map/);
  assert.match(quickBar, /selectMemberForModel\(e\.currentTarget\.value\)/);
  assert.match(quickBar, /refreshModelListForMember\(targetSid\)/);
  assert.match(chatScreen, /store\.selectMemberForModel\(sid\)/);
  assert.match(chatScreen, /群聊模式：直接列表（已按成员后端过滤）/);
});

test("quick bar config controls are dynamic session.configOptions rather than hardcoded levels", () => {
  assert.match(quickBar, /store\.sessionConfigOptions\.map/);
  assert.match(quickBar, /setSessionConfigOption\(targetSid, opt\.id, value\)/);
  assert.doesNotMatch(quickBar, /\["low",\s*"medium",\s*"high"/);
  assert.doesNotMatch(quickBar, /value="high"/);
  assert.match(quickBar, /opt\.id === "thought_level"/);
  assert.match(quickBar, /opt\.id === "speed"/);
  assert.match(quickBar, /opt\.id === "mode"/);
});

test("store persists recent models and confirms model switches with a server readback", () => {
  assert.match(store, /modelRecents,\r?\n\s+last: defaultConfig\.last/);
  assert.match(store, /modelRecents: cfg\.modelRecents \?\? \{\}/);
  assert.match(store, /rememberModelUse\(recentBackend/);
  const single = store.indexOf("switchModel: async");
  const member = store.indexOf("switchModelForMember: async");
  const close = store.indexOf("closeModelPicker", member);
  assert.ok(store.slice(single, member).includes("await refreshModelCurrent(sessionId)"), "single switch must read back model.current");
  assert.ok(store.slice(member, close).includes("await refreshModelCurrent(sessionId)"), "member switch must read back model.current");
  for (const [start, end, label] of [[single, member, "single"], [member, close, "member"]] as Array<[number, number, string]>) {
    const body = store.slice(start, end);
    assert.ok(body.indexOf("const previousUid") < body.indexOf("requestModelSwitch"), `${label} switch must capture previous model before mutation`);
  }
});

test("boolean, string and number config options render typed controls in quick bar and picker", () => {
  assert.match(configControl, /type="checkbox"/);
  assert.match(configControl, /type={numeric \? "number" : "text"}/);
  assert.match(configControl, /e\.currentTarget\.checked/);
  assert.match(configControl, /numeric \? Number\(draft\) : draft/);
  assert.match(quickBar, /SessionConfigControl/);
  assert.match(chatScreen, /SessionConfigControl/);
});

test("store accepts typed boolean and number values and retains no-option config entries", () => {
  assert.match(store, /value: string \| boolean \| number/);
  assert.match(store, /const type = o\.type/);
  assert.match(store, /configId, value/);
  assert.match(hubIndex, /finite number/);
});

test("desktop picker uses an accessible two-pane desktop modal with keyboard navigation", () => {
  assert.match(chatScreen, /role="dialog"/);
  assert.match(chatScreen, /aria-modal="true"/);
  assert.match(chatScreen, /useEscapeClose/);
  assert.match(chatScreen, /ArrowDown/);
  assert.match(chatScreen, /ArrowUp/);
  assert.match(chatScreen, /Enter/);
  assert.match(chatScreen, /autoFocus/);
  assert.match(chatScreen, /model-picker-body/);
  assert.match(chatScreen, /model-picker-main/);
  assert.match(chatScreen, /model-picker-side/);
});

test("desktop picker keeps composite-aware recent models inside the redesigned picker", () => {
  assert.match(chatScreen, /resolveRecentModel/);
  assert.match(chatScreen, /recentModelsFor/);
  assert.match(chatScreen, /model-picker-recents/);
  assert.match(chatScreen, /model-picker-config/);
});

test("desktop picker keeps keyboard highlight and DOM focus in sync with roving focus", () => {
  assert.match(chatScreen, /pendingFocusUid/);
  assert.match(chatScreen, /pendingFocusUid\.current = next\.uid/);
  assert.match(chatScreen, /row\?\.focus\(\)/);
  assert.match(chatScreen, /tabIndex={keyboardActive \? 0 : -1}/);
});

test("quick model copy exists in both dictionaries", () => {
  assert.equal(stringsFor("zh").modelRecentLabel, "最近使用");
  assert.equal(stringsFor("en").modelRecentLabel, "Recent");
});
