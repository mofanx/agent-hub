import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ModelManager, parseConfigOptionsModels, decomposeCompositeModel } from "./model.js";

function modelSetup() {
  const manager = new ModelManager();
  const prefs: Record<string, string> = { s1: "gemini-4-argon-high", s2: "swe-2-high" };
  const catalog = parseConfigOptionsModels([{
    id: "model",
    options: [
      { value: "swe-2-high", name: "SWE-2" },
      { value: "gemini-4-argon-high", name: "Gemini High" },
      { value: "gemini-4-argon-medium", name: "Gemini Medium", costTier: "paid" },
    ],
  }], "devin");
  Object.assign(manager, {
    list: async () => catalog,
    loadSessionPreferences: () => prefs,
    writeSessionPreference: (id: string, uid: string) => { prefs[id] = uid; },
  });
  let current = "swe-2-high";
  const agent = {
    getConfigOptions: (_id: string) => [{
      id: "llm", category: "model", currentValue: current,
      options: [
        { value: "swe-2-high", name: "SWE-2" },
        { value: "gemini-4-argon-medium", name: "Gemini 4 Argon" },
        { value: "agent-only", name: "Agent Only" },
      ],
    }],
    setConfigOption: async (id: string, configId: string, value: string) => {
      assert.equal(id, "s1");
      assert.equal(configId, "llm");
      assert.equal(prefs.s1, "gemini-4-argon-high");
      current = value;
    },
  };
  return { manager, prefs, agent };
}

describe("session model switching", () => {
  it("uses live options and preserves exact-match pricing", async () => {
    const { manager, agent } = modelSetup();
    const models = await manager.listForSession("devin", agent.getConfigOptions("s1"));
    assert.deepEqual(models.map(m => m.uid), ["swe-2-high", "gemini-4-argon-medium", "agent-only"]);
    assert.equal(models[1]!.costTier, "paid");
    assert.equal(models[1]!.label, "Gemini 4 Argon");
    assert.equal(models[2]!.costTier, "unknown");
    assert.deepEqual(await manager.listForSession("devin", [{ id: "model", options: [] }]), []);
    assert.equal((await manager.listForSession("devin", null)).length, 3);
  });

  it("reports the actual model ahead of a stale saved preference", () => {
    const { manager, agent } = modelSetup();
    assert.equal(manager.current("devin", "s1", agent.getConfigOptions("s1")).uid, "swe-2-high");
    assert.equal(manager.current("devin", "s1").uid, "gemini-4-argon-high");
  });

  it("rejects unsupported variants before calling ACP or saving", async () => {
    const { manager, prefs, agent } = modelSetup();
    agent.setConfigOption = async () => { assert.fail("unsupported model must not reach ACP"); };
    await assert.rejects(manager.setForSession("gemini-4-argon-high", "s1", agent), /unknown model/);
    assert.equal(prefs.s1, "gemini-4-argon-high");
  });

  it("persists only after ACP succeeds and leaves other sessions alone", async () => {
    const { manager, prefs, agent } = modelSetup();
    const result = await manager.setForSession("gemini-4-argon-medium", "s1", agent);
    assert.equal(result.uid, "gemini-4-argon-medium");
    assert.deepEqual(prefs, { s1: "gemini-4-argon-medium", s2: "swe-2-high" });
  });

  it("does not persist when ACP rejects the request", async () => {
    const { manager, prefs, agent } = modelSetup();
    agent.setConfigOption = async () => { throw new Error("Invalid params"); };
    await assert.rejects(manager.setForSession("gemini-4-argon-medium", "s1", agent), /Invalid params/);
    assert.equal(prefs.s1, "gemini-4-argon-high");
  });

  it("does not report success when the acknowledged current value is unchanged", async () => {
    const { manager, prefs, agent } = modelSetup();
    agent.setConfigOption = async () => {};
    await assert.rejects(manager.setForSession("gemini-4-argon-medium", "s1", agent), /not applied/);
    assert.equal(prefs.s1, "gemini-4-argon-high");
  });

  it("accepts a model supplied only by the session", async () => {
    const { manager, prefs, agent } = modelSetup();
    await manager.setForSession("agent-only", "s1", agent);
    assert.equal(prefs.s1, "agent-only");
  });

  it("does not allow a different backend's catalog as fallback", async () => {
    const { manager, prefs, agent } = modelSetup();
    const noOptionsAgent = { ...agent, getConfigOptions: () => null };
    await assert.rejects(manager.setForSession("swe-2-high", "s1", noOptionsAgent, "claude"), /unknown model/);
    assert.equal(prefs.s1, "gemini-4-argon-high");
  });
});

describe("composite model alias decomposition", () => {
  function compositeSetup() {
    const manager = new ModelManager();
    const prefs: Record<string, string> = {};
    const configPrefs: Record<string, Record<string, string>> = {};
    const catalog = parseConfigOptionsModels([{
      id: "model",
      options: [
        { value: "swe-2-1-medium", name: "SWE-2.1" },
        { value: "swe-2-high", name: "SWE-2" },
        { value: "glm-5-2", name: "GLM" },
      ],
    }], "devin");
    Object.assign(manager, {
      list: async () => catalog,
      loadSessionPreferences: () => prefs,
      writeSessionPreference: (id: string, uid: string) => { prefs[id] = uid; },
      loadSessionConfigPreferences: () => JSON.parse(JSON.stringify(configPrefs)) as Record<string, Record<string, string>>,
      writeSessionConfigPreferences: (p: Record<string, Record<string, string>>) => {
        for (const k of Object.keys(configPrefs)) delete configPrefs[k];
        Object.assign(configPrefs, p);
      },
    });
    return { manager, prefs, configPrefs, catalog };
  }

  function compositeAgent(withThought = true, tlValues = ["low", "medium", "high", "xhigh", "max"], withSpeed = true) {
    const current: Record<string, string> = { model: "swe-2-1-medium", thought_level: "medium", speed: "standard" };
    const calls: { configId: string; value: string }[] = [];
    const agent = {
      calls,
      getConfigOptions: (_id: string) => {
        const opts: unknown[] = [{
          id: "model", currentValue: current.model,
          options: [
            { value: "swe-2-1-medium", name: "SWE-2.1" },
            { value: "swe-2-high", name: "SWE-2" },
            { value: "glm-5-2", name: "GLM" },
          ],
        }];
        if (withThought) {
          opts.push({
            id: "thought_level", currentValue: current.thought_level,
            options: tlValues.map((v) => ({ value: v, name: v })),
          });
        }
        if (withSpeed) {
          opts.push({
            id: "speed", currentValue: current.speed,
            options: [{ value: "standard", name: "Standard" }, { value: "ultrafast", name: "Ultrafast" }],
          });
        }
        return opts;
      },
      setConfigOption: async (_id: string, configId: string, value: string) => {
        calls.push({ configId, value });
        current[configId] = value;
      },
    };
    return agent;
  }

  it("decomposes replace-pattern alias and double-applies with two-layer persistence", async () => {
    const { manager, prefs, configPrefs } = compositeSetup();
    const agent = compositeAgent();
    const result = await manager.setForSession("swe-2-1-high", "s1", agent as never);
    assert.equal(result.uid, "swe-2-1-high", "返回组合形态 uid——响应直接用于显示时与用户输入一致");
    assert.deepEqual(agent.calls, [
      { configId: "model", value: "swe-2-1-medium" },
      { configId: "thought_level", value: "high" },
    ]);
    assert.equal(prefs.s1, "swe-2-1-medium");
    assert.equal(configPrefs.s1?.thought_level, "high");
  });

  it("decomposes append-pattern alias for tierless base uids", async () => {
    const { manager, prefs } = compositeSetup();
    const agent = compositeAgent();
    const result = await manager.setForSession("glm-5-2-high", "s1", agent as never);
    assert.equal(result.uid, "glm-5-2-high");
    assert.deepEqual(agent.calls[0], { configId: "model", value: "glm-5-2" });
    assert.equal(prefs.s1, "glm-5-2");
  });

  it("never decomposes a valid picker uid that ends in a tier suffix", async () => {
    const { manager, configPrefs } = compositeSetup();
    const agent = compositeAgent();
    await manager.setForSession("swe-2-high", "s1", agent as never);
    assert.deepEqual(agent.calls, [{ configId: "model", value: "swe-2-high" }]);
    assert.equal(configPrefs.s1, undefined);
  });

  it("rejects invalid suffix without touching ACP", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent();
    await assert.rejects(manager.setForSession("swe-2-1-ultra", "s1", agent as never), /unknown model/);
    assert.equal(agent.calls.length, 0);
  });

  it("rejects invalid prefix without touching ACP", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent();
    await assert.rejects(manager.setForSession("nonexistent-high", "s1", agent as never), /unknown model/);
    assert.equal(agent.calls.length, 0);
  });

  it("rejects decomposition when the session has no thought_level option", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent(false);
    await assert.rejects(manager.setForSession("swe-2-1-high", "s1", agent as never), /unknown model/);
    assert.equal(agent.calls.length, 0);
  });

  it("rejects levels outside the session's thought_level value domain", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent(true, ["low", "medium", "high"]);
    await assert.rejects(manager.setForSession("swe-2-1-xhigh", "s1", agent as never), /unknown model/);
    assert.equal(agent.calls.length, 0);
  });

  it("reports failure when the thought_level acknowledgement does not match", async () => {
    const { manager, configPrefs } = compositeSetup();
    const agent = compositeAgent();
    const realSet = agent.setConfigOption;
    agent.setConfigOption = async (id: string, configId: string, value: string) => {
      if (configId !== "thought_level") await realSet(id, configId, value);
    };
    await assert.rejects(manager.setForSession("swe-2-1-high", "s1", agent as never), /thought_level switch not applied/);
    assert.equal(configPrefs.s1, undefined);
  });

  it("current() live 路径联合 thought_level 还原组合显示——双写后不回落 base uid", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent();
    // 初始态 model=swe-2-1-medium + thought_level=medium——组合与原 uid 同形
    assert.equal(manager.current("devin", "s1", agent.getConfigOptions("s1")).uid, "swe-2-1-medium");
    // 双写应用 high 后：live 显示必须是 swe-2-1-high 而非 base uid swe-2-1-medium（用户报告的 bug）
    await manager.setForSession("swe-2-1-high", "s1", agent as never);
    assert.equal(manager.current("devin", "s1", agent.getConfigOptions("s1")).uid, "swe-2-1-high");
    // 无 level 后缀的 base 追加档位；swe-2-high 尾部 high 是其名一部分——档位替换语义一致
    const a2 = compositeAgent();
    a2.calls.length = 0;
    await manager.setForSession("glm-5-2-high", "s1", a2 as never);
    assert.equal(manager.current("devin", "s1", a2.getConfigOptions("s1")).uid, "glm-5-2-high");
    // 无 thought_level 选项的会话原样返回不组合
    const noTl = compositeAgent(false);
    assert.equal(manager.current("devin", "s1", noTl.getConfigOptions("s1")).uid, "swe-2-1-medium");
  });

  it("decomposes speed suffix into three-channel writes (swe-2-1-high-lightning)", async () => {
    const { manager, prefs, configPrefs } = compositeSetup();
    const agent = compositeAgent();
    const result = await manager.setForSession("swe-2-1-high-lightning", "s1", agent as never);
    assert.equal(result.uid, "swe-2-1-high-lightning");
    assert.deepEqual(agent.calls, [
      { configId: "model", value: "swe-2-1-medium" },
      { configId: "thought_level", value: "high" },
      { configId: "speed", value: "ultrafast" },
    ]);
    assert.equal(prefs.s1, "swe-2-1-medium");
    assert.equal(configPrefs.s1?.speed, "ultrafast");
  });

  it("decomposes speed-only input without touching thought_level (swe-2-1-lightning)", async () => {
    const { manager, configPrefs } = compositeSetup();
    const agent = compositeAgent();
    const result = await manager.setForSession("swe-2-1-lightning", "s1", agent as never);
    // 剥 lightning 后 swe-2-1 非值域 uid，candidates 命中 swe-2-1-medium——level 未指定不写（保持现状）
    assert.deepEqual(agent.calls, [
      { configId: "model", value: "swe-2-1-medium" },
      { configId: "speed", value: "ultrafast" },
    ]);
    assert.equal(configPrefs.s1?.thought_level, undefined);
    assert.equal(result.uid, "swe-2-1-medium-lightning", "speed-only 时显示联合当前档（medium）+ultrafast 后缀");
  });

  it("speed-only exact uid keeps current level untouched (swe-2-1-medium-lightning)", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent();
    await manager.setForSession("swe-2-1-medium-lightning", "s1", agent as never);
    assert.deepEqual(agent.calls, [
      { configId: "model", value: "swe-2-1-medium" },
      { configId: "speed", value: "ultrafast" },
    ]);
  });

  it("rejects speed composite when the session has no speed option", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent(true, undefined, false);
    await assert.rejects(manager.setForSession("swe-2-1-high-lightning", "s1", agent as never), /unknown model/);
    assert.equal(agent.calls.length, 0);
  });

  it("current() live 联合 speed——ultrafast 时 swe 系显示 -lightning 后缀", async () => {
    const { manager } = compositeSetup();
    const agent = compositeAgent();
    await manager.setForSession("swe-2-1-high-lightning", "s1", agent as never);
    assert.equal(manager.current("devin", "s1", agent.getConfigOptions("s1")).uid, "swe-2-1-high-lightning");
    // standard 为默认态不编码——切回 standard 显示回落为纯 level 组合
    await agent.setConfigOption("s1", "speed", "standard");
    assert.equal(manager.current("devin", "s1", agent.getConfigOptions("s1")).uid, "swe-2-1-high");
  });

  it("compose/decompose 闭环：claude 系 ultrafast 用 -fast 后缀", async () => {
    const { composeModelUid } = await import("./model.js");
    assert.equal(composeModelUid("claude-opus-5-5-medium", "high", "ultrafast"), "claude-opus-5-5-high-fast");
    assert.equal(composeModelUid("swe-2-1-medium", "high", "ultrafast"), "swe-2-1-high-lightning");
    assert.equal(composeModelUid("swe-2-1-medium", "medium", "standard"), "swe-2-1-medium");
    // 无 speed 变体家族（glm）ultrafast 不编码后缀
    assert.equal(composeModelUid("glm-5-2", "high", "ultrafast"), "glm-5-2-high");
    // claude -fast 输入拆解闭环
    const { catalog } = compositeSetup();
    const claudeCatalog = parseConfigOptionsModels([{ id: "model", options: [{ value: "claude-opus-5-5-medium", name: "Opus" }] }], "devin");
    const hit = decomposeCompositeModel("claude-opus-5-5-high-fast", claudeCatalog, null);
    assert.equal(hit?.base.uid, "claude-opus-5-5-medium");
    assert.equal(hit?.level, "high");
    assert.equal(hit?.speed, "ultrafast");
    assert.equal(catalog.length, 3);
  });

  it("catalog-level decomposition accepts composites and rejects garbage (batch path building block)", async () => {
    const { catalog } = compositeSetup();
    const hit = decomposeCompositeModel("swe-2-1-high", catalog, null);
    assert.equal(hit?.base.uid, "swe-2-1-medium");
    assert.equal(hit?.level, "high");
    assert.equal(decomposeCompositeModel("swe-2-1-ultra", catalog, null), null);
    assert.equal(decomposeCompositeModel("nonexistent-high", catalog, null), null);
    assert.equal(decomposeCompositeModel("gemini", catalog, null), null);
  });
});

describe("parseConfigOptionsModels", () => {
  it("id === \"model\" 即可识别，无需 category", () => {
    const models = parseConfigOptionsModels(
      [
        {
          id: "model",
          name: "Model",
          type: "select",
          currentValue: "a",
          options: [{ value: "a", name: "Model A" }],
        },
      ],
      "devin",
    );
    assert.equal(models.length, 1);
    assert.equal(models[0]!.uid, "a");
    assert.equal(models[0]!.label, "Model A");
    assert.equal(models[0]!.family, "devin");
    assert.equal(models[0]!.backend, "devin");
  });

  it("category === \"model\" 也可识别", () => {
    const models = parseConfigOptionsModels(
      [
        {
          id: "llm",
          category: "model",
          options: [{ value: "b", name: "Model B", description: "$1/1M" }],
        },
      ],
      "claude",
    );
    assert.equal(models.length, 1);
    assert.equal(models[0]!.uid, "b");
    assert.equal(models[0]!.costSummary, "$1/1M");
    assert.equal(models[0]!.costTier, "unknown");
  });

  it("支持分组 options，family 取 group.name", () => {
    const models = parseConfigOptionsModels(
      [
        {
          id: "model",
          options: [
            {
              group: "g1",
              name: "Anthropic",
              options: [
                { value: "opus", name: "Opus" },
                { value: "sonnet", name: "Sonnet", _meta: { costTier: "paid" } },
              ],
            },
            { group: "g2", options: [{ value: "solo", name: "Solo" }] },
          ],
        },
      ],
      "devin",
    );
    assert.equal(models.length, 3);
    assert.equal(models[0]!.family, "Anthropic");
    assert.equal(models[1]!.family, "Anthropic");
    assert.equal(models[1]!.costTier, "paid");
    assert.equal(models[2]!.family, "devin");
  });

  it("按 uid 去重", () => {
    const models = parseConfigOptionsModels(
      [
        {
          id: "model",
          options: [
            { value: "x", name: "X" },
            { value: "x", name: "X again" },
            { value: "y", name: "Y" },
          ],
        },
      ],
      "devin",
    );
    assert.equal(models.length, 2);
    assert.equal(models[0]!.label, "X");
  });

  it("[provider,model] JSON 对 uid 派生裸模型名 alias", () => {
    const models = parseConfigOptionsModels(
      [
        {
          id: "model",
          options: [
            { value: '["self","deepseek-v4.1-flash-1214"]', name: "DeepSeek V4.1 Flash" },
            { value: '["deepseek-official","deepseek-flash"]', name: "DeepSeek Flash" },
          ],
        },
      ],
      "deepseek",
    );
    assert.equal(models.length, 2);
    assert.deepEqual(models[0]!.aliases, ["deepseek-v4.1-flash-1214"]);
    assert.deepEqual(models[1]!.aliases, ["deepseek-flash"]);
  });

  it("非 model 选项被忽略", () => {
    const models = parseConfigOptionsModels(
      [
        { id: "mode", category: "mode", options: [{ value: "m", name: "M" }] },
        { id: "thought", options: [{ value: "t", name: "T" }] },
      ],
      "devin",
    );
    assert.equal(models.length, 0);
  });
});
