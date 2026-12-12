import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const ts = require("typescript") as any;
const source = fs.readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("MissionPanel.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = ast.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === "MissionDraftCard");
const script = ts.transpileModule(`${component.getText(ast)}\nmodule.exports = MissionDraftCard;`, {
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
  if (typeof x === "string" || typeof x === "number") return String(x);
  if (Array.isArray(x)) return x.map(deepText).join("");
  return "";
}

function render(input: {
  missions?: Record<string, unknown>[];
  sourceId?: string | null;
  expanded?: boolean;
  draft?: Record<string, unknown>;
  room?: { roomId: string; members: [string, string][] };
} = {}) {
  const calls: string[] = [];
  const effects: (() => void)[] = [];
  const store = {
    missions: input.missions ?? [],
    openMission: (id: string) => { calls.push(`open:${id}`); },
    stopMission: async (id: string) => { calls.push(`stop:${id}`); },
    // 客户端物化已移除——这些若被调用即回归（组件应永不触达）
    createMission: async (_payload: Record<string, unknown>) => { calls.push("create"); return null; },
    promoteMission: async (_payload: Record<string, unknown>) => { calls.push("promote"); return null; },
  };
  const sandbox: any = {
    module: { exports: {} },
    React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) },
    useEffect: (f: () => void) => { effects.push(f); },
    useMemo: (f: () => unknown) => f(),
    useRef: (v: unknown) => ({ current: v }),
    useState: (v: unknown) => [input.expanded ? true : v, () => {}],
    useHubStore: () => store,
    listValues: (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split("\n") : []).map((x) => x.trim()).filter(Boolean),
    missionStatusLabel: (_S: unknown, status: string) => `status:${status}`,
    confirm: () => false,
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  const tree = sandbox.module.exports({
    draft: input.draft ?? { goal: "synthetic", acceptanceCriteria: ["verified"], scope: "chat", constraints: ["no-mock"], owner: "worker", maxAutoRetries: 1 },
    room: input.room,
    sessionId: input.room ? undefined : "s1",
    sourceId: "sourceId" in input ? input.sourceId ?? undefined : "history:42:0",
    S: new Proxy({}, { get: (_, k) => String(k) }),
  });
  return { tree, calls, effects };
}

test("mission draft: 纯展示——任何输入下零创建副作用（物化移交 hub）", () => {
  for (const input of [
    {},
    { sourceId: null },
    { sourceId: "history:9:0" },
    { room: { roomId: "r1", members: [["s1", "worker"]] as [string, string][] } },
  ]) {
    const { calls, effects } = render(input);
    assert.equal(effects.length, 0, "卡片不再有 useEffect——副作用无处可发");
    for (const effect of effects) effect();
    assert.deepEqual(calls, []);
  }
});

test("mission draft: sourceId 命中的 hub 物化工单按状态直链，不重复创建", () => {
  const { tree, calls } = render({
    missions: [{ id: "m0", roomId: "r-auto", status: "active", sourceId: "history:42:0", createdAt: 1 }],
  });
  assert.deepEqual(calls, []);
  const open = collect(tree, "button").find((b) => deepText(b.children) === "missionOpenTitle");
  assert.ok(open, "已物化工单应提供查看进度/证据入口");
  open.props.onClick();
  assert.deepEqual(calls, ["open:m0"]);
  const labels = collect(tree, "button").map((b) => deepText(b.children));
  assert.ok(labels.includes("missionStop"), "active 工单保留停止入口");
});

test("mission draft: 房已有 active 工单且草稿未物化时如实指向占用工单", () => {
  const { tree, calls } = render({
    room: { roomId: "r1", members: [["s1", "worker"]] },
    missions: [{ id: "m-active", roomId: "r1", status: "active", createdAt: 1 }],
  });
  assert.deepEqual(calls, []);
  const labels = collect(tree, "button").map((b) => deepText(b.children));
  assert.ok(labels.includes("missionOpenTitle"), "占用工单应可打开查看");
  assert.ok(labels.includes("missionStop"), "占用工单保留停止入口");
  for (const legacy of ["missionCreateAndStart", "missionStartExisting", "missionCloseOldAndCreate", "missionDismissDraft"]) {
    assert.ok(!labels.includes(legacy), `${legacy} 不应再出现在主路径`);
  }
});

test("mission draft: 展开渲染完整合同字段（goal/criteria/scope/constraints/owner/retries）", () => {
  const { tree } = render({ expanded: true });
  const text = collect(tree, "div").map((b) => deepText(b.children)).join(" ");
  for (const field of ["synthetic", "verified", "chat", "no-mock", "worker", "1",
    "missionCriteriaShort", "missionScope", "missionConstraints", "missionOwner", "missionAutoRetries"]) {
    assert.ok(text.includes(field), `展开态应渲染 ${field}`);
  }
});

test("mission draft: 缺必填项草稿不渲染（无视觉残留）", () => {
  const { tree } = render({ draft: { goal: "", acceptanceCriteria: [] } });
  assert.equal(tree, null);
});

test("Android mission draft: 自动草稿不在组合时发起创建或启动", () => {
  const ui = fs.readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/MissionPanel.kt", import.meta.url), "utf8");
  const card = ui.slice(ui.indexOf("private fun MissionDraftCard("));
  assert.doesNotMatch(card, /LaunchedEffect\(Unit\)\s*\{/);
  assert.doesNotMatch(card, /mutableStateOf\(if \(autoRun\) "creating"/);
});
