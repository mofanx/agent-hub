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
  if (typeof x === "string") return x;
  if (Array.isArray(x)) return x.map(deepText).join("");
  return "";
}

function render(input: {
  missions?: Record<string, unknown>[];
  fail?: boolean;
  sourceId?: string | null;
  actionable?: boolean;
  historySearchContext?: boolean;
  at?: number;
  room?: { roomId: string; members: [string, string][] };
} = {}) {
  const calls: string[] = [];
  const inputs: Record<string, unknown>[] = [];
  const effects: (() => void)[] = [];
  const store = {
    missions: input.missions ?? [],
    historySearchContext: input.historySearchContext ?? false,
    missionChecked: true,
    missionLoading: false,
    openMission: (id: string) => { calls.push(`open:${id}`); },
    stopMission: async (id: string) => { calls.push(`stop:${id}`); },
    createMission: async (payload: Record<string, unknown>) => {
      calls.push("create");
      inputs.push(payload);
      return input.fail ? null : { id: "m1", roomId: payload.roomId, status: "active", sourceId: payload.sourceId };
    },
    promoteMission: async (payload: Record<string, unknown>) => {
      calls.push("promote");
      inputs.push(payload);
      return input.fail ? null : { id: "m1", roomId: "r-auto", status: "active", sourceId: payload.sourceId };
    },
  };
  const sandbox: any = {
    module: { exports: {} },
    React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) },
    useEffect: (f: () => void) => { effects.push(f); },
    useMemo: (f: () => unknown) => f(),
    useRef: (v: unknown) => ({ current: v }),
    useState: (v: unknown) => [v, () => {}],
    useHubStore: () => store,
    listValues: (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split("\n") : []).map((x) => x.trim()).filter(Boolean),
    missionStatusLabel: (_S: unknown, status: string) => `status:${status}`,
    confirm: () => false,
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  const tree = sandbox.module.exports({
    draft: { goal: "synthetic", acceptanceCriteria: ["verified"] },
    room: input.room,
    sessionId: input.room ? undefined : "s1",
    sourceId: "sourceId" in input ? input.sourceId ?? undefined : "history:42:0",
    actionable: input.actionable ?? true,
    at: input.at ?? Date.now(),
    S: new Proxy({}, { get: (_, k) => String(k) }),
  });
  return { tree, calls, inputs, effects };
}

test("mission draft: 最新持久化草稿自动创建一次，依赖 Hub 创建即启动且不再客户端补 start", () => {
  const { calls, inputs, effects } = render();
  assert.equal(effects.length, 1);
  effects[0]!();
  effects[0]!();
  assert.deepEqual(calls, ["promote"]);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0]?.sourceId, "history:42:0");
  assert.equal(inputs[0]?.start, undefined, "start 应由 Hub 默认语义接管，客户端不再显式补启动");
});

test("mission draft: 无稳定 sourceId、历史草稿、搜索上下文都不产生创建副作用", () => {
  for (const input of [
    { sourceId: null },
    { actionable: false },
    { historySearchContext: true },
    { at: Date.now() - 6 * 60_000 },
  ]) {
    const { calls, effects } = render(input);
    for (const effect of effects) effect();
    assert.deepEqual(calls, []);
  }
});

test("mission draft: sourceId 命中的既有工单只定位不重复创建", () => {
  const { tree, calls, effects } = render({
    missions: [{ id: "m0", roomId: "r-auto", status: "active", sourceId: "history:42:0", createdAt: 1 }],
  });
  for (const effect of effects) effect();
  assert.deepEqual(calls, []);
  const open = collect(tree, "button").find((b) => deepText(b.children) === "missionOpenTitle");
  assert.ok(open, "既有工单应提供查看进度/证据入口");
  open.props.onClick();
  assert.deepEqual(calls, ["open:m0"]);
});

test("mission draft: 房间已有 active 工单时不重复物化，主路径无创建/关闭旧工单按钮", () => {
  const { tree, calls, effects } = render({
    room: { roomId: "r1", members: [["s1", "worker"]] },
    missions: [{ id: "m-active", roomId: "r1", status: "active", createdAt: 1 }],
  });
  for (const effect of effects) effect();
  assert.deepEqual(calls, []);
  const labels = collect(tree, "button").map((b) => deepText(b.children));
  assert.ok(labels.includes("missionOpenTitle"));
  assert.ok(labels.includes("missionStop"));
  for (const legacy of ["missionCreateAndStart", "missionStartExisting", "missionCloseOldAndCreate", "missionDismissDraft"]) {
    assert.ok(!labels.includes(legacy), `${legacy} 不应再出现在主路径`);
  }
});

test("mission draft: 创建失败不自动重试", () => {
  const { calls, effects } = render({ fail: true });
  for (const effect of effects) effect();
  effects[0]?.();
  assert.deepEqual(calls, ["promote"]);
});

test("Android mission draft: 自动草稿不在组合时发起创建或启动", () => {
  const ui = fs.readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/MissionPanel.kt", import.meta.url), "utf8");
  const card = ui.slice(ui.indexOf("private fun MissionDraftCard("));
  assert.doesNotMatch(card, /LaunchedEffect\(Unit\)\s*\{/);
  assert.doesNotMatch(card, /mutableStateOf\(if \(autoRun\) "creating"/);
});
