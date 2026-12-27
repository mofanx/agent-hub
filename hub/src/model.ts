import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { logError } from "./logger.js";

export type ModelBackend = "devin" | "claude" | "codex" | "opencode" | "openclaw" | "deepseek" | "codebuddy" | "goose" | "custom";

export type ModelInfo = {
  uid: string;
  label: string;
  family: string;
  familyUid: string;
  slug: string;
  aliases: string[];
  costTier: string;
  costSummary?: string;
  backend: ModelBackend;
};

export type BackendConfig = {
  id: string;
  name: string;
  type: ModelBackend;
  enabled: boolean;
  config?: Record<string, string>;
};

const HUB_CONFIG_DIR = path.join(homedir(), ".config/agent-hub");
const HUB_MODEL_PREF_PATH = path.join(HUB_CONFIG_DIR, "model-preference.json");
const HUB_SESSION_PREF_PATH = path.join(HUB_CONFIG_DIR, "session-model-preferences.json");
const HUB_SESSION_CONFIG_PREF_PATH = path.join(HUB_CONFIG_DIR, "session-config-preferences.json");
const HUB_BACKENDS_PATH = path.join(HUB_CONFIG_DIR, "backends.json");
const ACP_MODEL_PATH = path.join(homedir(), ".config/devin/acp-model.json");
const CONFIG_PATH = path.join(homedir(), ".config/devin/config.json");

type ModelSession = {
  getConfigOptions(sessionId: string): unknown[] | null;
  setConfigOption(sessionId: string, configId: string, value: string): Promise<void>;
};

export function modelConfigOption(options: unknown[] | null | undefined): Record<string, unknown> | undefined {
  return options?.find((o): o is Record<string, unknown> =>
    !!o && typeof o === "object" && ("id" in o && o.id === "model" || "category" in o && o.category === "model"));
}

export const THOUGHT_LEVEL_VALUES = ["low", "medium", "high", "xhigh", "max"] as const;

export function thoughtLevelOption(options: unknown[] | null | undefined): Record<string, unknown> | undefined {
  return options?.find((o): o is Record<string, unknown> =>
    !!o && typeof o === "object" && "id" in o && o.id === "thought_level");
}

export function speedOption(options: unknown[] | null | undefined): Record<string, unknown> | undefined {
  return options?.find((o): o is Record<string, unknown> =>
    !!o && typeof o === "object" && "id" in o && o.id === "speed");
}

/** ultrafast 后缀家族映射（devin 目录实证）：swe 系 -lightning、claude 系 -fast，其余家族无 speed 变体不编码 */
export function speedSuffixFor(baseUid: string): string | null {
  const q = baseUid.toLowerCase();
  if (q.startsWith("swe-")) return "lightning";
  if (q.startsWith("claude-")) return "fast";
  return null;
}

const SPEED_SUFFIXES = ["lightning", "fast"] as const;

function configOptionValues(opt: Record<string, unknown> | undefined): string[] {
  const list = (opt?.options ?? opt?.values) as unknown;
  if (!Array.isArray(list)) return [];
  return list.map((o) => String((o as Record<string, unknown>)?.value ?? (o as Record<string, unknown>)?.id ?? o ?? "")).filter(Boolean);
}

export function matchModelByName(models: ModelInfo[], q: string): ModelInfo | undefined {
  return models.find((m) => m.uid.toLowerCase() === q)
    ?? models.find((m) => m.slug.toLowerCase() === q || m.aliases.some((a) => a.toLowerCase() === q));
}

/**
 * 拆解组合别名（如 swe-2-1-high）为基座模型 + thought_level。
 * 调用方必须先尝试精确匹配——本身是合法 uid 的（swe-2-high、gemini-4-neon-high）不会走到这里。
 * 拆解两种构型：append（glm-5-2 + high）与 replace（swe-2-1-medium 的 medium 替换为 high）。
 * 会话有 configOptions 但无 thought_level 选项、或值域不含该 level 时返回 null（组合无法兑现）。
 */
export function decomposeCompositeModel(
  name: string,
  models: ModelInfo[],
  options?: unknown[] | null,
): { base: ModelInfo; level?: string; speed?: string } | null {
  let q = name.trim().toLowerCase();
  // 先剥 speed 后缀（-lightning/-fast 均视为 ultrafast 输入，家族差异只是显示词）
  let speed: string | undefined;
  for (const sfx of SPEED_SUFFIXES) {
    if (q.endsWith(`-${sfx}`)) {
      speed = "ultrafast";
      q = q.slice(0, -(sfx.length + 1));
      break;
    }
  }
  if (speed) {
    // speed 维度兑现校验：会话无 speed 选项或值域不含 ultrafast 时组合无法兑现
    if (options && options.length) {
      const spOpt = speedOption(options);
      if (!spOpt) return null;
      const values = configOptionValues(spOpt).map((v) => v.toLowerCase());
      if (values.length && !values.includes("ultrafast")) return null;
    }
    // 剥完 speed 剩余整体是合法 uid → 纯 speed 变更（档位保持现状不重置）
    const exactBase = matchModelByName(models, q);
    if (exactBase) return { base: exactBase, speed };
    // 裸家族名+speed（如 swe-2-1-lightning）：stem 命中家族 base，level 未指定保持现状
    const stemHit = THOUGHT_LEVEL_VALUES.map((t) => matchModelByName(models, `${q}-${t}`)).find(Boolean);
    if (stemHit) return { base: stemHit, speed };
  }
  for (const level of THOUGHT_LEVEL_VALUES) {
    const suffix = `-${level}`;
    if (!q.endsWith(suffix)) continue;
    const stem = q.slice(0, -suffix.length);
    if (!stem) continue;
    const candidates = [stem, ...THOUGHT_LEVEL_VALUES.map((t) => `${stem}-${t}`)];
    const base = candidates.map((c) => matchModelByName(models, c)).find(Boolean);
    if (!base) continue;
    if (options && options.length) {
      const tlOpt = thoughtLevelOption(options);
      if (!tlOpt) return null;
      const values = configOptionValues(tlOpt).map((v) => v.toLowerCase());
      if (values.length && !values.includes(level)) return null;
    }
    return speed ? { base, level, speed } : { base, level };
  }
  return null;
}

/**
 * 组合显示 uid：base 尾部 level 词替换为实际档位，无 level 词则追加——
 * 显示口径与用户可输入的组合别名一致（swe-2-1-medium+high → swe-2-1-high），
 * 且该字符串可被 decomposeCompositeModel 拆解还原，显示-选择-显示闭环一致。
 */
export function composeModelUid(baseUid: string, level: string, speed?: string): string {
  const q = baseUid.toLowerCase();
  let composed = `${baseUid}-${level}`;
  for (const l of THOUGHT_LEVEL_VALUES) {
    const suffix = `-${l}`;
    if (q.endsWith(suffix)) { composed = `${baseUid.slice(0, -suffix.length)}-${level}`; break; }
  }
  // speed=ultrafast 且家族有后缀词时追加（standard 为默认态不编码保持干净）
  if (speed === "ultrafast") {
    const sfx = speedSuffixFor(baseUid);
    if (sfx) composed = `${composed}-${sfx}`;
  }
  return composed;
}

export class ModelManager {
  private all: ModelInfo[] | null = null;
  private backends: BackendConfig[] = [];
  private loading: Promise<void> | null = null;
  private lastError: string | null = null;
  private injectedModels = new Map<ModelBackend, ModelInfo[]>();

  /** 返回可用模型列表，首次调用会拉取并缓存 */
  async list(): Promise<ModelInfo[]> {
    if (this.all) return this.all;
    if (!this.loading) this.loading = this.load();
    await this.loading;
    return this.all ?? [];
  }

  /** 返回启用的后端列表 */
  async listBackends(): Promise<BackendConfig[]> {
    this.loadBackends();
    return this.backends.filter(b => b.enabled);
  }

  /** backend id → 后端类型；自定义远程后端按其注册的 type 解析，未知 id 回退为 id 本身 */
  backendTypeOf(id: string): ModelBackend {
    this.loadBackends();
    return this.backends.find((b) => b.id === id)?.type ?? (id as ModelBackend);
  }

  /** 添加自定义后端配置 */
  addBackend(config: BackendConfig): void {
    this.loadBackends();
    const existing = this.backends.findIndex(b => b.id === config.id);
    if (existing >= 0) {
      this.backends[existing] = config;
    } else {
      this.backends.push(config);
    }
    this.saveBackends();
  }

  /** 移除后端配置 */
  removeBackend(id: string): void {
    this.loadBackends();
    this.backends = this.backends.filter(b => b.id !== id);
    this.saveBackends();
  }

  /** 切换后端启用状态 */
  toggleBackend(id: string): void {
    this.loadBackends();
    const backend = this.backends.find(b => b.id === id);
    if (backend) {
      backend.enabled = !backend.enabled;
      this.saveBackends();
    }
  }

  /** 根据 uid / slug / alias 查找模型，不区分大小写 */
  find(name: string): ModelInfo | undefined {
    if (!this.all) return undefined;
    const q = name.trim().toLowerCase();
    return this.all.find((m) => {
      if (m.uid.toLowerCase() === q) return true;
      if (m.slug.toLowerCase() === q) return true;
      if (m.aliases.some((a) => a.toLowerCase() === q)) return true;
      return false;
    });
  }

  /** 根据 uid / slug / alias 查找模型，不区分大小写 */
  findByBackend(backend: ModelBackend): ModelInfo[] {
    if (!this.all) return [];
    return this.all.filter(m => m.backend === backend);
  }

  /**
   * 当前生效的模型 uid
   * @param backend 后端类型，按后端分别读取偏好
   * @param sessionId 可选，指定 session 时优先读 session 级偏好
   * 优先级：session 偏好 > 后端偏好 > acp-model.json（devin 兼容旧版） > config.json（devin） > 默认
   */
  current(backend: ModelBackend = "devin", sessionId?: string, options?: unknown[] | null): { uid: string; label?: string } {
    const live = modelConfigOption(options)?.currentValue;
    if (typeof live === "string" && live) {
      // live 路径纯显示用途：联合 thought_level 维度还原用户选择的组合形态——
      // 否则 swe-2-1-medium+high 双写后显示 base uid「swe-2-1-medium」，与用户所选 swe-2-1-high 不一致
      const level = thoughtLevelOption(options)?.currentValue;
      const speed = speedOption(options)?.currentValue;
      const speedStr = typeof speed === "string" && speed ? speed : undefined;
      if (typeof level === "string" && level) return { uid: composeModelUid(live, level, speedStr) };
      return { uid: live };
    }
    const prefs = this.loadModelPreferences();
    const sessionPrefs = this.loadSessionPreferences();
    if (sessionId && sessionPrefs[sessionId]) return { uid: sessionPrefs[sessionId] };
    if (prefs[backend]) return { uid: prefs[backend] };
    // devin 后端回退到旧版兼容文件
    if (backend === "devin") {
      if (existsSync(ACP_MODEL_PATH)) {
        try {
          const raw = JSON.parse(readFileSync(ACP_MODEL_PATH, "utf8"));
          if (raw.model) return { uid: String(raw.model) };
        } catch {
          // fallthrough
        }
      }
      if (existsSync(CONFIG_PATH)) {
        try {
          const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
          const model = raw?.agent?.model;
          if (model) return { uid: String(model) };
        } catch {
          // fallthrough
        }
      }
    }
    return { uid: this.defaultModel(backend) };
  }

  /** 切换到指定模型，按后端写入 agent-hub 自己的配置 */
  async set(name: string): Promise<ModelInfo> {
    await this.list();
    const match = this.find(name);
    if (!match) throw new Error(`unknown model: ${name}`);
    this.writeModelPreference(match.backend, match.uid);
    return match;
  }

  async listForSession(backend: ModelBackend, options?: unknown[] | null): Promise<ModelInfo[]> {
    const catalog = (await this.list()).filter(m => m.backend === backend);
    if (!modelConfigOption(options)) return catalog;
    return parseConfigOptionsModels(options ?? [], backend).map(m => {
      const known = catalog.find(c => c.uid === m.uid);
      return known ? { ...known, label: m.label } : m;
    });
  }

  /** 按 session 切换模型，只影响该 session，不影响同后端其他 session；支持组合别名（swe-2-1-high 拆为基座 + thought_level） */
  async setForSession(name: string, sessionId: string, agent: ModelSession, backend: ModelBackend = "devin"): Promise<ModelInfo> {
    const options = agent.getConfigOptions(sessionId);
    const models = await this.listForSession(backend, options);
    const q = name.trim().toLowerCase();
    const match = matchModelByName(models, q);
    const configId = String(modelConfigOption(options)?.id ?? "model");
    if (match) {
      await agent.setConfigOption(sessionId, configId, match.uid);
      const actual = modelConfigOption(agent.getConfigOptions(sessionId))?.currentValue;
      if (typeof actual === "string" && actual !== match.uid) {
        throw new Error(`model switch not applied: requested ${match.uid}, current ${actual}`);
      }
      this.writeSessionPreference(sessionId, match.uid);
      return match;
    }
    const composite = decomposeCompositeModel(name, models, options);
    if (!composite) throw new Error(`unknown model: ${name}`);
    await agent.setConfigOption(sessionId, configId, composite.base.uid);
    const actualBase = modelConfigOption(agent.getConfigOptions(sessionId))?.currentValue;
    if (typeof actualBase === "string" && actualBase !== composite.base.uid) {
      throw new Error(`model switch not applied: requested ${composite.base.uid}, current ${actualBase}`);
    }
    if (composite.level) {
      const tlConfigId = String(thoughtLevelOption(options)?.id ?? "thought_level");
      await agent.setConfigOption(sessionId, tlConfigId, composite.level);
      const actualLevel = thoughtLevelOption(agent.getConfigOptions(sessionId))?.currentValue;
      if (typeof actualLevel === "string" && actualLevel !== composite.level) {
        throw new Error(`thought_level switch not applied: requested ${composite.level}, current ${actualLevel}`);
      }
      this.setSessionConfigForSession(sessionId, tlConfigId, composite.level);
    }
    if (composite.speed) {
      const spConfigId = String(speedOption(options)?.id ?? "speed");
      await agent.setConfigOption(sessionId, spConfigId, composite.speed);
      const actualSpeed = speedOption(agent.getConfigOptions(sessionId))?.currentValue;
      if (typeof actualSpeed === "string" && actualSpeed !== composite.speed) {
        throw new Error(`speed switch not applied: requested ${composite.speed}, current ${actualSpeed}`);
      }
      this.setSessionConfigForSession(sessionId, spConfigId, composite.speed);
    }
    this.writeSessionPreference(sessionId, composite.base.uid);
    // 返回组合形态 uid（swe-2-1-high / swe-2-1-high-lightning）——调用方直接用于显示；prefs 仍存 base 保精确匹配
    const displayLevel = composite.level ?? String(thoughtLevelOption(agent.getConfigOptions(sessionId))?.currentValue ?? "medium");
    return { ...composite.base, uid: composeModelUid(composite.base.uid, displayLevel, composite.speed) };
  }

  /** 读取某 session 保存的非模型 config 偏好（如 thought_level/mode） */
  sessionConfig(sessionId: string): Record<string, string> {
    return this.loadSessionConfigPreferences()[sessionId] ?? {};
  }

  /** 保存某 session 的非模型 config 偏好，resume 时重新应用 */
  setSessionConfigForSession(sessionId: string, configId: string, value: string): void {
    const prefs = this.loadSessionConfigPreferences();
    prefs[sessionId] = { ...(prefs[sessionId] ?? {}), [configId]: value };
    this.writeSessionConfigPreferences(prefs);
  }

  /** 后端级默认 config（__backend__ 扁平键 backend.configId），低于会话偏好、高于内建默认 */
  backendConfig(backend: ModelBackend): Record<string, string> {
    const flat = this.loadSessionConfigPreferences()["__backend__"] ?? {};
    const prefix = `${backend}.`;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(flat)) {
      if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
    }
    return out;
  }

  setBackendConfig(backend: ModelBackend, configId: string, value: string): void {
    const prefs = this.loadSessionConfigPreferences();
    prefs["__backend__"] = {
      ...(prefs["__backend__"] ?? {}),
      [`${backend}.${configId}`]: value,
    };
    this.writeSessionConfigPreferences(prefs);
  }

  /** 克隆/重建会话时复制模型偏好，使新 session 恢复时继承选择 */
  copySessionPreference(sourceId: string, targetId: string): void {
    const source = this.loadSessionPreferences()[sourceId];
    if (source) this.writeSessionPreference(targetId, source);
  }

  /** 克隆会话时复制配置偏好 */
  copySessionConfig(sourceId: string, targetId: string): void {
    const prefs = this.loadSessionConfigPreferences();
    const source = prefs[sourceId];
    if (!source) return;
    prefs[targetId] = { ...source };
    this.writeSessionConfigPreferences(prefs);
  }

  /** 删除会话时清理配置偏好 */
  clearSessionConfig(sessionId: string): void {
    const prefs = this.loadSessionConfigPreferences();
    if (!(sessionId in prefs)) return;
    delete prefs[sessionId];
    this.writeSessionConfigPreferences(prefs);
  }

  /** 强制刷新模型列表缓存 */
  async refresh(): Promise<ModelInfo[]> {
    this.all = null;
    this.loading = null;
    return this.list();
  }

  /**
   * 从 ACP agent 的 configOptions 注入模型列表（用于 Claude/Codex 等无 CLI list 命令的后端）
   * 注入后需要 refresh 才会生效
   */
  injectConfigOptions(backend: ModelBackend, configOptions: unknown[]): void {
    const models = parseConfigOptionsModels(configOptions, backend);
    if (models.length > 0) {
      const prev = this.injectedModels.get(backend);
      if (prev && prev.length === models.length && prev.every((m, i) => m.uid === models[i]!.uid)) return;
      this.injectedModels.set(backend, models);
      this.all = null;
      this.loading = null;
    }
  }

  lastLoadError(): string | null {
    return this.lastError;
  }

  private defaultModel(backend: ModelBackend): string {
    // 返回空字符串表示"使用 agent 默认模型"，不硬编码具体模型名
    // 实际模型列表由 ACP agent 上报的 configOptions 注入
    switch (backend) {
      case "devin": return "swe-2-high";
      case "opencode": return "opencode/big-pickle";
      default: return "";
    }
  }

  private loadModelPreferences(): Record<string, string> {
    if (existsSync(HUB_MODEL_PREF_PATH)) {
      try {
        const raw = JSON.parse(readFileSync(HUB_MODEL_PREF_PATH, "utf8"));
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          // 新格式: { devin: "uid", opencode: "uid", ... }
          if (raw.models && typeof raw.models === "object") return raw.models as Record<string, string>;
          // 旧格式兼容: { model: "uid", updatedAt: ... }
          if (raw.model) return { devin: String(raw.model) };
        }
      } catch {
        // fallthrough
      }
    }
    return {};
  }

  private writeModelPreference(backend: ModelBackend, model: string): void {
    if (!existsSync(HUB_CONFIG_DIR)) mkdirSync(HUB_CONFIG_DIR, { recursive: true });
    const prefs = this.loadModelPreferences();
    prefs[backend] = model;
    writeFileSync(
      HUB_MODEL_PREF_PATH,
      JSON.stringify({ models: prefs, updatedAt: Date.now() }, null, 2),
    );
  }

  private loadSessionPreferences(): Record<string, string> {
    if (existsSync(HUB_SESSION_PREF_PATH)) {
      try {
        const raw = JSON.parse(readFileSync(HUB_SESSION_PREF_PATH, "utf8"));
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          return raw as Record<string, string>;
        }
      } catch {
        // fallthrough
      }
    }
    return {};
  }

  private writeSessionPreference(sessionId: string, model: string): void {
    if (!existsSync(HUB_CONFIG_DIR)) mkdirSync(HUB_CONFIG_DIR, { recursive: true });
    const prefs = this.loadSessionPreferences();
    prefs[sessionId] = model;
    writeFileSync(HUB_SESSION_PREF_PATH, JSON.stringify(prefs, null, 2));
  }

  private loadSessionConfigPreferences(): Record<string, Record<string, string>> {
    if (existsSync(HUB_SESSION_CONFIG_PREF_PATH)) {
      try {
        const raw = JSON.parse(readFileSync(HUB_SESSION_CONFIG_PREF_PATH, "utf8"));
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          return raw as Record<string, Record<string, string>>;
        }
      } catch {
        // fallthrough
      }
    }
    return {};
  }

  private writeSessionConfigPreferences(prefs: Record<string, Record<string, string>>): void {
    if (!existsSync(HUB_CONFIG_DIR)) mkdirSync(HUB_CONFIG_DIR, { recursive: true });
    writeFileSync(HUB_SESSION_CONFIG_PREF_PATH, JSON.stringify(prefs, null, 2));
  }

  private loadBackends(): void {
    if (this.backends.length > 0) return;
    const defaults: BackendConfig[] = [
      { id: "devin", name: "Devin", type: "devin", enabled: true },
      { id: "claude", name: "Claude Code", type: "claude", enabled: true },
      { id: "codex", name: "Codex", type: "codex", enabled: true },
      { id: "opencode", name: "OpenCode", type: "opencode", enabled: true },
      { id: "openclaw", name: "OpenClaw", type: "openclaw", enabled: true },
      { id: "deepseek", name: "DeepSeek", type: "deepseek", enabled: true },
      { id: "codebuddy", name: "CodeBuddy Code", type: "codebuddy", enabled: true },
      { id: "goose", name: "Goose", type: "goose", enabled: true },
    ];
    if (existsSync(HUB_BACKENDS_PATH)) {
      try {
        const raw = JSON.parse(readFileSync(HUB_BACKENDS_PATH, "utf8"));
        const loaded = Array.isArray(raw) ? raw : defaults;
        // 合并：确保已知标准后端存在
        const knownIds = new Set(loaded.map((b: BackendConfig) => b.id));
        for (const d of defaults) {
          if (!knownIds.has(d.id)) loaded.push(d);
        }
        this.backends = loaded;
      } catch {
        this.backends = defaults;
      }
    } else {
      this.backends = defaults;
    }
  }

  private saveBackends(): void {
    if (!existsSync(HUB_CONFIG_DIR)) mkdirSync(HUB_CONFIG_DIR, { recursive: true });
    writeFileSync(HUB_BACKENDS_PATH, JSON.stringify(this.backends, null, 2));
  }

  private async load(): Promise<void> {
    try {
      const models: ModelInfo[] = [];
      const enabledBackends = await this.listBackends();
      
      for (const backend of enabledBackends) {
        try {
          const backendModels = await this.loadBackendModels(backend);
          models.push(...backendModels);
        } catch (err) {
          logError(`backend ${backend.id} load error`, err);
        }
      }
      
      this.all = models;
      this.lastError = null;
      console.log(`[model] loaded ${models.length} models from ${enabledBackends.length} backends`);
    } catch (err) {
      this.lastError = String(err);
      logError("model load", err);
    } finally {
      this.loading = null;
    }
  }

  private async loadBackendModels(backend: BackendConfig): Promise<ModelInfo[]> {
    switch (backend.type) {
      case "devin":
        return this.loadDevinModels();
      case "claude":
        return this.loadClaudeModels(backend.config);
      case "codex":
        return this.loadCodexModels(backend.config);
      case "opencode":
        return this.loadOpenCodeModels(backend.config);
      case "openclaw":
        return this.loadOpenClawModels(backend.config);
      case "deepseek":
        // dsh-acp ≥0.2.0-rc.2 上报 model configOption；模型清单由 cordis profile 的 provider 配置决定，经 configOptions 注入
        return this.injectedModels.get("deepseek") ?? [];
      case "codebuddy":
        // codebuddy --acp 在 session/new 的 config_option_update 上报 model 选项，经 configOptions 注入
        return this.injectedModels.get("codebuddy") ?? [];
      case "goose":
        // goose acp 在 session/new 的 configOptions 上报 model 选项（当前 provider 的模型清单），经 configOptions 注入
        return this.injectedModels.get("goose") ?? [];
      case "custom":
        return this.loadCustomModels(backend.config);
      default:
        return [];
    }
  }

  private async loadDevinModels(): Promise<ModelInfo[]> {
    try {
      const json = await runDevinModelsList();
      return parseModels(json);
    } catch (err) {
      const injected = this.injectedModels.get("devin");
      if (injected && injected.length > 0) {
        logError("devin models list failed, using ACP configOptions fallback", err);
        return injected;
      }
      throw err;
    }
  }

  private async loadClaudeModels(config?: Record<string, string>): Promise<ModelInfo[]> {
    const injected = this.injectedModels.get("claude");
    if (injected && injected.length > 0) return injected;
    return [];
  }

  private async loadCodexModels(config?: Record<string, string>): Promise<ModelInfo[]> {
    const injected = this.injectedModels.get("codex");
    if (injected && injected.length > 0) return injected;
    return [];
  }

  private async loadOpenCodeModels(config?: Record<string, string>): Promise<ModelInfo[]> {
    try {
      const stdout = await runOpenCodeModelsList();
      return parseOpenCodeModels(stdout);
    } catch (err) {
      logError("opencode models load", err);
      return [];
    }
  }

  private async loadOpenClawModels(config?: Record<string, string>): Promise<ModelInfo[]> {
    try {
      const stdout = await runOpenClawModelsList();
      return parseOpenClawModels(stdout);
    } catch (err) {
      logError("openclaw models load", err);
      return [];
    }
  }

  private async loadCustomModels(config?: Record<string, string>): Promise<ModelInfo[]> {
    if (!config?.endpoint) return [];
    try {
      const models = await fetchOpenAICompatibleModels(config.endpoint, config.apiKey, config.id ?? "custom");
      return models;
    } catch (err) {
      logError("custom models load", err);
      return [];
    }
  }
}

function runDevinModelsList(): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("devin", ["models", "list", "--format", "json"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout!.on("data", (chunk) => (stdout += String(chunk)));
    proc.stderr!.on("data", (chunk) => (stderr += String(chunk)));
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("devin models list timeout"));
    }, 60000);
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`devin models list exited ${code}: ${stderr.trim()}`));
        return;
      }
      resolve(stdout);
    });
  });
}

function parseModels(json: string): ModelInfo[] {
  const data = JSON.parse(json);
  const families = Array.isArray(data?.families) ? data.families : [];
  const models: ModelInfo[] = [];
  for (const f of families) {
    const variants = Array.isArray(f?.variants) ? f.variants : [];
    for (const v of variants) {
      const m: ModelInfo = {
        uid: String(v.model_uid ?? ""),
        label: String(v.label ?? ""),
        family: String(f.family_label ?? ""),
        familyUid: String(f.family_uid ?? ""),
        slug: String(f.slug ?? ""),
        aliases: Array.isArray(f.aliases) ? f.aliases.map(String) : [],
        costTier: String(v.cost_tier ?? ""),
        backend: "devin",
      };
      if (v.cost_summary !== undefined) m.costSummary = String(v.cost_summary);
      models.push(m);
    }
  }
  return models;
}

function runOpenCodeModelsList(): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("opencode", ["models", "--verbose"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout!.on("data", (chunk) => (stdout += String(chunk)));
    proc.stderr!.on("data", (chunk) => (stderr += String(chunk)));
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("opencode models timeout"));
    }, 30000);
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`opencode models exited ${code}: ${stderr.trim()}`));
        return;
      }
      resolve(stdout);
    });
  });
}

function parseOpenCodeModels(stdout: string): ModelInfo[] {
  const models: ModelInfo[] = [];
  const lines = stdout.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!.trim();
    if (!line || !/^[a-z]+\//.test(line)) { i++; continue; }
    const uid = line;
    i++;
    const jsonStart = lines.slice(i).findIndex((l) => l.trim().startsWith("{"));
    if (jsonStart < 0) break;
    i += jsonStart;
    let jsonStr = "";
    let depth = 0;
    while (i < lines.length) {
      const l = lines[i]!;
      jsonStr += l + "\n";
      for (const ch of l) {
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
      }
      if (depth <= 0 && jsonStr.trim()) { i++; break; }
      i++;
    }
    try {
      const data = JSON.parse(jsonStr.trim());
      const provider = String(data.providerID ?? uid.split("/")[0] ?? "");
      const id = String(data.id ?? uid.split("/")[1] ?? "");
      const cost = data.cost;
      const costSummary = cost
        ? `$${Number(cost.input ?? 0) / 1_000_000}/1M in · $${Number(cost.output ?? 0) / 1_000_000}/1M out`
        : undefined;
      const tier = cost && (Number(cost.input) > 0 || Number(cost.output) > 0) ? "paid" : "free";
      models.push({
        uid,
        label: String(data.name ?? id),
        family: String(data.family ?? provider),
        familyUid: provider,
        slug: id,
        aliases: [],
        costTier: tier,
        ...(costSummary ? { costSummary } : {}),
        backend: "opencode",
      });
    } catch {
      // skip unparseable
    }
  }
  return models;
}

function runOpenClawModelsList(): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("openclaw", ["models", "list", "--json"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout!.on("data", (chunk) => (stdout += String(chunk)));
    proc.stderr!.on("data", (chunk) => (stderr += String(chunk)));
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("openclaw models timeout"));
    }, 30000);
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`openclaw models list exited ${code}: ${stderr.trim()}`));
        return;
      }
      resolve(stdout);
    });
  });
}

function parseOpenClawModels(stdout: string): ModelInfo[] {
  const data = JSON.parse(stdout) as { models?: Array<Record<string, unknown>> };
  const list = Array.isArray(data?.models) ? data.models : [];
  return list.map((m) => {
    const key = String(m.key ?? "");
    const [provider, ...rest] = key.split("/");
    const id = rest.join("/") || key;
    const tags = Array.isArray(m.tags) ? m.tags : [];
    return {
      uid: key,
      label: String(m.name ?? id),
      family: String(provider ?? key),
      familyUid: String(provider ?? "").toLowerCase(),
      slug: id,
      aliases: [],
      costTier: tags.includes("default") ? "default" : "unknown",
      backend: "openclaw" as ModelBackend,
    };
  });
}

export function parseConfigOptionsModels(configOptions: unknown[], backend: ModelBackend): ModelInfo[] {
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  const push = (op: Record<string, unknown>, family: string) => {
    const uid = String(op.value ?? "");
    if (!uid || seen.has(uid)) return;
    seen.add(uid);
    const meta = (op._meta ?? undefined) as Record<string, unknown> | undefined;
    const aliases: string[] = [];
    try {
      const pair = JSON.parse(uid) as unknown;
      if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string") {
        aliases.push(pair[1]);
      }
    } catch {
    }
    const m: ModelInfo = {
      uid,
      label: String(op.name ?? uid),
      family,
      familyUid: family.toLowerCase(),
      slug: uid,
      aliases,
      costTier: String(meta?.costTier ?? op.costTier ?? "unknown"),
      backend,
    };
    if (op.description !== undefined && op.description !== null) {
      m.costSummary = String(op.description);
    }
    models.push(m);
  };
  for (const opt of configOptions) {
    if (typeof opt !== "object" || opt === null) continue;
    const o = opt as Record<string, unknown>;
    if (o.id !== "model" && o.category !== "model") continue;
    const options = Array.isArray(o.options) ? o.options : [];
    for (const option of options) {
      if (typeof option !== "object" || option === null) continue;
      const op = option as Record<string, unknown>;
      if (Array.isArray(op.options)) {
        const family = String(op.name ?? backend);
        for (const sub of op.options) {
          if (typeof sub !== "object" || sub === null) continue;
          push(sub as Record<string, unknown>, family);
        }
      } else {
        push(op, String(op.family ?? backend));
      }
    }
  }
  return models;
}

async function fetchOpenAICompatibleModels(
  endpoint: string,
  apiKey?: string,
  backendId?: string,
): Promise<ModelInfo[]> {
  const url = endpoint.replace(/\/+$/, "") + "/models";
  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  const resp = await fetch(url, { headers });
  if (!resp.ok) throw new Error(`custom API ${resp.status}: ${await resp.text()}`);
  const data = await resp.json() as { data?: Array<{ id: string; owned_by?: string }> };
  const list = Array.isArray(data?.data) ? data.data : [];
  return list.map((m) => {
    const uid = `custom/${m.id}`;
    const owner = String(m.owned_by ?? backendId ?? "custom");
    return {
      uid,
      label: String(m.id),
      family: owner,
      familyUid: owner.toLowerCase(),
      slug: String(m.id),
      aliases: [],
      costTier: "unknown",
      backend: "custom" as ModelBackend,
    };
  });
}
