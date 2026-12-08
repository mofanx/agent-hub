import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");
const store = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
const types = readFileSync(new URL("../../desktop/src/hub/types.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../../desktop/src/styles/chat.css", import.meta.url), "utf8");

test("desktop store tracks live session.compaction without retaining summary text", () => {
  assert.match(types, /CompactionLiveState/);
  assert.match(store, /sessionCompactions/);
  assert.match(store, /case "session\.compaction"/);
  const start = store.indexOf('case "session.compaction"');
  const end = store.indexOf('case "session.usage"', start);
  assert.ok(start >= 0 && end > start, "session.compaction case must precede usage handling");
  const body = store.slice(start, end);
  assert.doesNotMatch(body, /summary/, "live UI state must not retain ephemeral summary text");
  assert.match(body, /in_progress/);
  assert.match(body, /inferred/);
});

test("compaction canonical process cards are parsed as boundary cards, not ordinary assistant messages", () => {
  assert.match(types, /processType\?: string/);
  assert.match(types, /compactionId\?: string/);
  assert.match(types, /compactionSource\?: string/);
  assert.match(store, /processType: typeof m\.type === "string" \? m\.type : undefined/);
  assert.match(store, /compactionId: typeof m\.compactionId === "string" \? m\.compactionId : undefined/);
  assert.match(store, /compactionSource: typeof m\.source === "string" \? m\.source : undefined/);
  assert.match(chatScreen, /item\.processType === "compaction"/);
  assert.match(chatScreen, /compaction-boundary/);
  assert.match(chatScreen, /compactionBoundaryCompleted/);
  assert.match(chatScreen, /compactionBoundaryFailed/);
  assert.match(chatScreen, /compactionBoundaryCancelled/);
  assert.match(chatScreen, /previousProcessType/);
  assert.match(chatScreen, /processType === "compaction" \? undefined : kind/);
});

test("compaction boundary card does not drill into process steps and never renders summary", () => {
  const start = chatScreen.indexOf("function ProcessCard");
  const end = chatScreen.indexOf("function DecisionCard", start);
  assert.ok(start >= 0, "ProcessCard must exist");
  const body = chatScreen.slice(start, end > start ? end : undefined);
  assert.match(body, /isCompaction/);
  assert.match(body, /if \(!next \|\| isDispatch \|\| isCompaction/);
  assert.doesNotMatch(body, /\.summary/, "ProcessCard must not render compaction summary");
});

test("live in-progress compaction has a lightweight header and presence indication", () => {
  assert.match(chatScreen, /compactionInProgress/);
  assert.match(chatScreen, /compaction-live/);
  assert.match(chatScreen, /compacting/);
  assert.match(css, /\.compaction-live/);
  assert.match(css, /\.presence-chip\.compacting/);
});

test("room context pressure shows raw used/size, highlights highest member and marks thresholds as hub heuristics", () => {
  assert.match(chatScreen, /contextPressureForMember/);
  assert.match(chatScreen, /highestContextPressure/);
  assert.match(chatScreen, /contextPressureHighestFmt/);
  assert.match(chatScreen, /contextPressureHeuristic/);
  assert.match(chatScreen, /pressure-warn/);
  assert.match(chatScreen, /pressure-critical/);
  assert.match(store, /refreshRoomSessionUsage/);
  assert.match(store, /Promise\.all\(room\.members\.map/);
});

test("compaction and context pressure copy exists in both dictionaries with honest unknown/heuristic wording", () => {
  for (const lang of ["zh", "en"] as const) {
    const S = stringsFor(lang);
    assert.ok(S.contextPressureUnknown.length > 0);
    assert.ok(S.contextPressureHighestFmt.includes("%s"));
    assert.ok(S.contextPressureHeuristic.length > 0);
    assert.ok(S.contextPressureWarn.length > 0);
    assert.ok(S.contextPressureCritical.length > 0);
    assert.ok(S.compactionInProgress.length > 0);
    assert.ok(S.compactionInferred.length > 0);
    assert.ok(S.compactionBoundaryCompleted.length > 0);
    assert.ok(S.compactionBoundaryFailed.length > 0);
    assert.ok(S.compactionBoundaryCancelled.length > 0);
  }
  assert.match(stringsFor("zh").contextPressureHeuristic, /启发式/);
  assert.match(stringsFor("en").contextPressureHeuristic, /heuristic/i);
  assert.notEqual(stringsFor("zh").contextPressureUnknown, "0%");
  assert.notEqual(stringsFor("en").contextPressureUnknown, "0%");
});
