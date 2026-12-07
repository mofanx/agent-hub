import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stringsFor } from "../../desktop/src/hub/strings.js";

const missionPanel = readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const chatScreen = readFileSync(new URL("../../desktop/src/screens/ChatScreen.tsx", import.meta.url), "utf8");

test("desktop timeline marks only the latest room message containing a mission draft as actionable", () => {
  assert.match(chatScreen, /hasMissionDraft/);
  assert.match(chatScreen, /latestMissionDraftKey/);
  assert.match(chatScreen, /for \(let i = items\.length - 1; i >= 0; i--\)/);
  assert.match(chatScreen, /missionDraftActionable=\{key === latestMissionDraftKey\}/);
});

test("desktop room draft card degrades when the room already has a non-terminal mission", () => {
  assert.match(missionPanel, /roomActiveMission/);
  assert.match(missionPanel, /m\.roomId === room\.roomId && m\.status !== "closed"/);
  assert.match(missionPanel, /missionDraftRoomActive/);
  assert.match(missionPanel, /openMission\(roomActiveMission\.id\)/);
  assert.match(missionPanel, /!roomActiveMission &&/);
});

test("desktop stale room draft card is read-only and cannot create", () => {
  assert.match(missionPanel, /actionable/);
  assert.match(missionPanel, /missionDraftStale/);
  assert.match(missionPanel, /store\.historySearchContext/);
  assert.match(missionPanel, /const canCreate =/);
  assert.match(missionPanel, /if \(!valid \|\| busy \|\| !canCreate\) return/);
  assert.match(missionPanel, /disabled=\{!canCreate\}/);
});


// 行为级回归：把 MissionDraftCard 从 TSX 中抽出来在 vm 中渲染，验证按钮/输入的真实 props。
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const ts = require("typescript") as any;
const panelSource = fs.readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const panelAst = ts.createSourceFile("MissionPanel.tsx", panelSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const cardNode = panelAst.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === "MissionDraftCard");
const cardScript = ts.transpileModule(`${cardNode.getText(panelAst)}\nmodule.exports = MissionDraftCard;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

function collect(tree: any, type: string, out: any[] = []): any[] {
  if (Array.isArray(tree)) {
    for (const x of tree) collect(x, type, out);
    return out;
  }
  if (tree?.type === type) out.push(tree);
  for (const child of tree?.children ?? []) collect(child, type, out);
  return out;
}

function deepText(x: any): string {
  if (typeof x === "string") return x;
  if (Array.isArray(x)) return x.map(deepText).join("");
  return "";
}

function renderCard(input: {
  missions?: Record<string, unknown>[];
  room?: { roomId: string; members: [string, string][] };
  actionable?: boolean;
  historySearchContext?: boolean;
}) {
  const calls: string[] = [];
  const store = {
    missions: input.missions ?? [],
    historySearchContext: input.historySearchContext ?? false,
    openMission: (id: string) => { calls.push(`open:${id}`); },
    createMission: async () => ({ id: "new", status: "draft" }),
    promoteMission: async () => ({ id: "new", status: "draft" }),
    startMission: async () => {},
  };
  const sandbox: any = {
    module: { exports: {} },
    React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) },
    useState: (v: unknown) => [v, () => {}],
    useHubStore: () => store,
    listField: (v: unknown) => Array.isArray(v) ? v.join("\n") : typeof v === "string" ? v : "",
    confirm: () => false,
  };
  vm.createContext(sandbox);
  vm.runInContext(cardScript, sandbox);
  const tree = sandbox.module.exports({
    draft: { goal: "synthetic", acceptanceCriteria: ["verified"] },
    room: input.room,
    sessionId: "s1",
    sourceId: "history:42:0",
    actionable: input.actionable ?? true,
    S: new Proxy({}, { get: (_, k) => String(k) }),
  });
  return { tree, calls };
}

test("behavior: room active mission hides creation and exposes the existing mission", () => {
  const { tree, calls } = renderCard({
    room: { roomId: "r1", members: [["s1", "worker"]] },
    missions: [{ id: "m-open", roomId: "r1", status: "active", createdAt: 1 }],
  });
  const buttons = collect(tree, "button");
  const labels = buttons.map((b) => deepText(b.children));
  assert.ok(!labels.includes("missionCreateAndStart"), "已有非终态工单时不得显示创建并启动");
  const open = buttons.find((b) => deepText(b.children) === "missionOpenTitle");
  assert.ok(open, "应提供已有工单入口");
  open.props.onClick();
  assert.deepEqual(calls, ["open:m-open"]);
  assert.equal(collect(tree, "input").length + collect(tree, "textarea").length, 0, "已有工单降级卡不应再展示编辑表单");
});

test("behavior: stale and search-context room drafts disable creation; latest draft remains enabled", () => {
  const room = { roomId: "r1", members: [["s1", "worker"]] as [string, string][] };
  for (const input of [
    { actionable: false, historySearchContext: false },
    { actionable: true, historySearchContext: true },
  ]) {
    const { tree } = renderCard({ room, ...input });
    const create = collect(tree, "button").find((b) => deepText(b.children) === "missionCreateAndStart");
    assert.equal(create?.props.disabled, true);
    for (const el of [...collect(tree, "input"), ...collect(tree, "textarea")]) {
      assert.equal(el.props.disabled, true);
    }
  }
  const latest = renderCard({ room, actionable: true, historySearchContext: false });
  const create = collect(latest.tree, "button").find((b) => deepText(b.children) === "missionCreateAndStart");
  assert.equal(create?.props.disabled, false);
});

test("mission draft degradation copy exists in both dictionaries", () => {
  assert.equal(stringsFor("zh").missionDraftRoomActive, "当前房间已有进行中的工单，请先查看或关闭该工单");
  assert.equal(stringsFor("en").missionDraftRoomActive, "This room already has an open mission. Open or close it before creating another.");
  assert.equal(stringsFor("zh").missionDraftStale, "这是历史草稿，已禁止创建；请以最新草稿为准");
  assert.equal(stringsFor("en").missionDraftStale, "This is an older draft. Creation is disabled; use the latest draft.");
});
