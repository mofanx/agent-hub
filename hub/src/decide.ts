/**
 * decision-model 一期：auto 模式的廉价裁决层骨架。
 * 默认 shadow——并行给出裁决并落 ndjson 日志供标注/回放，编排行为零变化；
 * enforce（HUB_DECIDE_MODE=enforce）时无参模式+高置信可直执行，
 * 其余一切（低置信/超时/未配置/解析失败/conductor）fail-open 走主持人 LLM 现行路径。
 * 裁决词汇对齐 dsh 三档：explicit=确定性规则命中 / inferred=模型判 / ignore=不值得裁决。
 */
import { createHash } from "node:crypto";
import { logWarn } from "./logger.js";

export type DecideMode =
  | "self" | "mention" | "conductor" | "roundrobin" | "parallel" | "pipeline" | "debate";
const VALID_MODES = new Set(["self", "mention", "conductor", "roundrobin", "parallel", "pipeline", "debate"]);
/** 无参模式：廉价裁决可直接执行（conductor 需主持人拆任务，pipeline/debate 需参数，一律交回） */
export const DIRECT_MODES = new Set<DecideMode>(["self", "mention", "parallel", "roundrobin"]);
export const DECIDE_CONFIDENCE_MIN = 0.6;

export type DecideTier = "explicit" | "inferred" | "ignore";
export type DecideAction = "direct" | "host" | "skip";

export type DecideVerdict = {
  tier: DecideTier;
  mode?: DecideMode | undefined;
  confidence: number;
  action: DecideAction;
  via: "rule" | "model" | "off" | "error";
  reason: string;
  ms: number;
};

export type DecideInput = {
  roomId: string;
  text: string;
  members: { sessionId: string; name: string }[];
};

const MULTI_SIGNAL = new RegExp(
  "大家|各位|所有人|每个人|多人|多位|分别|并行|同时|拆分|拆解|分工|派工|分头|流水线|依次|逐个|轮流|辩论|正反|多个方案|对比|评审|复核|互相|协作|投票|集思广益|" +
  "conductor|parallel|pipeline|debate|round.?robin|brainstorm|everyone|all of you|each of you|in parallel|split|divide|delegate|compare|vote",
  "i",
);
const FAST_MAX_LEN = 120;
// 快通道只接真平凡短输入（<10字）：中长度无信号文本一律交 LLM——词表只负责确定性扇出，不再承担防误吞兜底（三次词表漏词实证教训）
const FAST_TRIVIAL_MAX_LEN = 10;
// 疑问句需结合上下文/成员状态判断，不按简单需求直出 self（交由主持人决策）
const QUESTION_LIKE = /[？?]|为什么|为啥|怎么|如何|什么|哪里|哪个|是否|能不能|可不可以|要不要|有没有|吗\s*$/;
// 显式拉群讨论：群词（群友/大家/全员/所有人/拉上/一起/群策）+ 讨论类动词，或含「群友」即算；
// auto 房用户说"讨论"即拉群讨论（用户已多次实证此期望），裸「讨论」也算
const DISCUSSION_INTENT = /parallel|讨论|交叉.{0,4}(验|审|查|核)|群友|拉上.{0,8}(商量|评估)|大家.{0,8}(商量|评审|审查|一起|分别|分头|各)|各位.{0,8}(分别|分头|各)|全员.{0,8}(商量|评估|分别|分头)|所有人.{0,8}(商量|分别)|一起.{0,6}商量|群策群力|开个会/i;
const NO_DISPATCH_GUARD = /不要|不需要|无需|别再|暂不|先别|解释|说明|什么是|何为|\b(?:don't|do not|no need|explain|describe|what is)\b/i;

// 全模式意图表（explicit 层直出，不过 LLM）：越具体的模式优先级越高
// conductor>pipeline>debate>roundrobin>parallel——编排词命中即胜讨论词
const CONDUCTOR_INTENT = /conductor|指挥家|拆[成分解出]?[^。]{0,10}(任务|子任务|模块)|拆解|分工|派工|工单|编排|子任务|分步实施|分阶段|任务分解/i;
const PIPELINE_INTENT = /pipeline|流水线|依次|逐个|按顺序|串行|先.{0,12}(再|然后|后).{0,12}(审查|检查|验证|测试|复核|交给)/i;
const DEBATE_INTENT = /debate|辩论|正反|对垒|交锋|红蓝|pros?\s*and\s*cons?/i;
const ROUNDROBIN_INTENT = /round[-\s]?robin|轮流|每人.{0,4}(说|答|一句|一段|一评)|圆桌|接力/i;

// 落地方式评估（复杂度 + 可拆分性）：简单需求单人独立完成，复杂/可拆分需求自动选协作形式
const WORK_DOMAINS =
  /(前端|界面|\bUI\b|后端|服务端|接口|\bAPI\b|数据库|表结构|文档|\bREADME\b|测试|单测|用例|部署|脚本|样式|\bCSS\b|重构|迁移|搜索|登录|支付|导出|导入|权限|通知)/gi;
const CONJUNCTION = /(并且|同时|另外|还要|以及|接着|然后|最后|分别|各自|多模块|多文件|多端)/;
const SEQUENTIAL_INTENT =
  /(先.{0,12}(?:再|然后|后).{0,12}(?:实现|编写|改|测试|验证|复核|审查|检查|文档)|流水线|按顺序|依次)/;
const OPINION_INTENT = /(方案|对比|优缺点|评估|调研|备选|思路|看法|选型)/;

export type LandingComplexity = "simple" | "moderate" | "complex";
export type LandingAssessment = {
  complexity: LandingComplexity;
  splittable: boolean;
  route: "solo" | "collaborate" | "undecided";
  mode?: DecideMode | undefined;
  confidence: number;
  reason: string;
};

function workAreas(text: string): Set<string> {
  const set = new Set<string>();
  for (const m of text.matchAll(WORK_DOMAINS)) set.add(m[1]!.toLowerCase());
  return set;
}

/** 按需求复杂度与可拆分性评估落地方式：简单→单人；复杂/可拆分→多人协作并给出形式与理由 */
export function assessLanding(input: DecideInput): LandingAssessment {
  const text = input.text.trim();
  const areas = workAreas(text);
  const seq = SEQUENTIAL_INTENT.test(text);
  const splittable = areas.size >= 2 || seq || (areas.size >= 1 && CONJUNCTION.test(text));
  const complex = splittable && (text.length >= 24 || areas.size >= 2 || seq);
  const complexity: LandingComplexity =
    complex ? "complex" : splittable ? "moderate" : text.length <= 24 ? "simple" : "moderate";
  if (input.members.length <= 2) {
    return { complexity, splittable, route: "solo", mode: "self", confidence: 1, reason: "成员仅主持人+1，协作无增量，单人独立完成" };
  }
  if (complexity === "simple" && !MULTI_SIGNAL.test(text)) {
    return { complexity, splittable, route: "solo", mode: "self", confidence: 0.8, reason: "需求简短且不可拆分，单人独立完成，不引入额外成员成本" };
  }
  if (complexity === "complex") {
    const mode: DecideMode = seq ? "pipeline" : OPINION_INTENT.test(text) ? "parallel" : "conductor";
    const form = mode === "pipeline" ? "流水线（先后依赖）" : mode === "parallel" ? "并行（多视角/方案对比）" : "编排（拆解派工）";
    return {
      complexity,
      splittable,
      route: "collaborate",
      mode,
      confidence: 0.75,
      reason: `需求复杂且可拆分（覆盖 ${[...areas].slice(0, 4).join("/") || "多个环节"}${seq ? "，存在先后依赖" : ""}），自动选择${form}`,
    };
  }
  return { complexity, splittable, route: "undecided", confidence: 0.3, reason: "复杂度中等，交主持人结合上下文判断" };
}

/** 注入 auto 决策 prompt 的落地方式预判行（只作参考，最终由主持人决定） */
export function landingHint(input: DecideInput): string {
  const a = assessLanding(input);
  const suggestion =
    a.route === "collaborate"
      ? `多人协作·${a.mode}`
      : a.route === "solo"
        ? "单人独立完成（self）"
        : "由你结合上下文判断";
  return `系统预判（供参考）：复杂度=${a.complexity}；可拆分性=${a.splittable ? "可拆分" : "不可拆分"}；建议落地方式=${suggestion}；理由：${a.reason}`;
}

const PROVIDERS: Record<string, { baseUrl: string; keyEnv: string }> = {
  deepseek: { baseUrl: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY" },
  openai: { baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY" },
  xai: { baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY" },
  aliyun: { baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", keyEnv: "ALIYUN_API_KEY" },
};

/** HUB_DECIDE_MODEL 支持 `provider:model` 预设（自动取 baseUrl/apiKey）；显式 BASE_URL/API_KEY 优先；配置了模型默认 enforce，HUB_DECIDE_MODE=shadow 可退回只记录 */
export function resolveDecideConfig(env: NodeJS.ProcessEnv): {
  model?: string | undefined; baseUrl?: string | undefined; apiKey?: string | undefined; enforce: boolean;
} {
  let model = env.HUB_DECIDE_MODEL || undefined;
  let baseUrl = env.HUB_DECIDE_BASE_URL || undefined;
  let apiKey = env.HUB_DECIDE_API_KEY || undefined;
  const i = model?.indexOf(":") ?? -1;
  const preset = model && i > 0 ? PROVIDERS[model.slice(0, i).toLowerCase()] : undefined;
  if (model && preset) {
    model = model.slice(i + 1);
    baseUrl ??= preset.baseUrl;
    apiKey ??= env[preset.keyEnv] || undefined;
  }
  const mode = (env.HUB_DECIDE_MODE ?? "").toLowerCase();
  return { model, baseUrl, apiKey, enforce: mode === "enforce" || (!!model && mode !== "shadow") };
}

type DecideLogRec = Record<string, unknown>;

export class ModeDecider {
  constructor(
    private readonly opts: {
      model?: string | undefined;
      baseUrl?: string | undefined;
      apiKey?: string | undefined;
      timeoutMs?: number | undefined;
      /** enforce=true 才允许直执行；默认 false（shadow 纯记录） */
      enforce?: boolean | undefined;
      fastPath?: boolean | undefined;
      fetchImpl?: typeof fetch | undefined;
      /** 决策日志 sink（ndjson 追加），由调用方注入落盘策略 */
      log?: ((rec: DecideLogRec) => void) | undefined;
      now?: (() => number) | undefined;
    } = {},
  ) {}

  get configured(): boolean {
    return !!this.opts.model;
  }

  get enforced(): boolean {
    return this.opts.enforce === true;
  }

  /** 输入哈希：日志不落原文，回放时可定位同一输入 */
  static stateHash(input: DecideInput): string {
    const h = createHash("sha256");
    h.update(input.roomId);
    h.update("\0");
    h.update(input.text);
    for (const m of input.members) h.update(`\0${m.sessionId}:${m.name}`);
    return h.digest("hex").slice(0, 16);
  }

  /** 规则层：@成员 → explicit mention；明显闲聊/超短 → ignore（不值得起模型） */
  /** 快速通道：无任何多成员协作信号的短消息，主持人决策几乎必为 self——本地直出，省一整轮 agent 往返；待答/长文/有信号一律交回主持人 */
  fastRoute(input: DecideInput, awaiting: boolean): DecideVerdict | undefined {
    if (this.opts.fastPath === false || awaiting) return undefined;
    const text = input.text.trim();
    const solo = input.members.length <= 2;
    if (!solo) {
      if (text.length > FAST_MAX_LEN || text.length < 4 || MULTI_SIGNAL.test(text) || NO_DISPATCH_GUARD.test(text)) return undefined;
      if (text.length >= FAST_TRIVIAL_MAX_LEN) {
        // 简单需求与复杂需求统一走 landing: 规则直出（简单→solo/self），疑问句/不可拆分的简单指令不再等主持人决策
        const land = assessLanding(input);
        if (
          land.route !== "solo" || land.mode !== "self" || land.complexity !== "simple" ||
          land.confidence < DECIDE_CONFIDENCE_MIN || QUESTION_LIKE.test(text)
        ) return undefined;
        const lv: DecideVerdict = {
          tier: "explicit", mode: "self", confidence: land.confidence, action: "direct", via: "rule",
          reason: `landing:${land.complexity}:${land.reason}`, ms: 0,
        };
        this.opts.log?.({ kind: "fast", ...inputSummary(input), verdict: lv });
        return lv;
      }
    }
    const v: DecideVerdict = {
      tier: "explicit", mode: "self", confidence: 1, action: "direct", via: "rule",
      reason: solo ? "fast:solo" : "fast:no-multi-signal", ms: 0,
    };
    this.opts.log?.({ kind: "fast", ...inputSummary(input), verdict: v });
    return v;
  }

  explicitMention(input: DecideInput): DecideVerdict | undefined {
    const v = this.ruleTier(input);
    return v?.tier === "explicit" ? v : undefined;
  }

  private ruleTier(input: DecideInput): DecideVerdict | undefined {
    const text = input.text.trim();
    for (const m of input.members) {
      const re = new RegExp(`@${m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
      if (re.test(text)) {
        return {
          tier: "explicit", mode: "mention", confidence: 1,
          action: "direct", via: "rule", reason: `mention:@${m.name}`, ms: 0,
        };
      }
    }
    if (NO_DISPATCH_GUARD.test(text)) return undefined;
    // 明确群聊讨论意图 → 直接扇出，不交主持人（prompt 硬约束可被模型违背，代码规则兜底）
    if (CONDUCTOR_INTENT.test(text)) {
      return {
        tier: "explicit", mode: "conductor", confidence: 1,
        action: "direct", via: "rule", reason: "intent:conductor", ms: 0,
      };
    }
    if (PIPELINE_INTENT.test(text)) {
      return {
        tier: "explicit", mode: "pipeline", confidence: 1,
        action: "direct", via: "rule", reason: "intent:pipeline", ms: 0,
      };
    }
    if (DEBATE_INTENT.test(text)) {
      return {
        tier: "explicit", mode: "debate", confidence: 1,
        action: "direct", via: "rule", reason: "intent:debate", ms: 0,
      };
    }
    if (ROUNDROBIN_INTENT.test(text)) {
      return {
        tier: "explicit", mode: "roundrobin", confidence: 1,
        action: "direct", via: "rule", reason: "intent:roundrobin", ms: 0,
      };
    }
    if (DISCUSSION_INTENT.test(text)) {
      const mode = input.members.length > 2 ? "parallel" : "mention";
      return {
        tier: "explicit", mode, confidence: 1,
        action: "direct", via: "rule", reason: "intent:parallel", ms: 0,
      };
    }
    // 智能落地方式（无需用户指定模式）：复杂且可拆分的需求直接选出协作形式并注明理由
    const land = assessLanding(input);
    if (land.route === "collaborate" && land.mode !== undefined && land.confidence >= DECIDE_CONFIDENCE_MIN) {
      return {
        tier: "explicit", mode: land.mode, confidence: 1,
        action: "direct", via: "rule", reason: `landing:${land.complexity}:${land.reason}`, ms: 0,
      };
    }
    if (text.length < 4) {
      return { tier: "ignore", confidence: 0, action: "host", via: "rule", reason: "too-short", ms: 0 };
    }
    return undefined;
  }

  /** shadow/enforce 入口：返回裁决；任何不确定路径都 fail-open（action!=="direct"） */
  async decide(input: DecideInput): Promise<DecideVerdict> {
    const t0 = (this.opts.now ?? Date.now)();
    const rule = this.ruleTier(input);
    let v: DecideVerdict;
    if (rule) {
      v = rule;
    } else if (!this.opts.model) {
      v = { tier: "inferred", confidence: 0, action: "skip", via: "off", reason: "unconfigured", ms: 0 };
    } else {
      try {
        v = await this.modelJudge(input);
      } catch (err) {
        v = { tier: "inferred", confidence: 0, action: "host", via: "error", reason: String(err).slice(0, 120), ms: 0 };
      }
    }
    v.ms = (this.opts.now ?? Date.now)() - t0;
    // enforce 闸门：仅无参模式+阈值置信可 direct；其余一律交主持人
    if (
      v.action === "direct" &&
      !(this.opts.enforce && v.mode !== undefined && DIRECT_MODES.has(v.mode) && v.confidence >= DECIDE_CONFIDENCE_MIN)
    ) {
      v.action = "host";
    } else if (v.mode !== undefined && !DIRECT_MODES.has(v.mode)) {
      v.action = "host";
    }
    if (v.action !== "skip") this.opts.log?.({ kind: "decide", ...inputSummary(input), verdict: v });
    return v;
  }

  /** 主持人实际裁决回收：与 shadow 判决成对落日志，攒标注对 */
  recordHostOutcome(input: DecideInput, verdict: DecideVerdict | undefined, hostMode: string): void {
    this.opts.log?.({
      kind: "outcome",
      ...inputSummary(input),
      shadow: verdict ? { tier: verdict.tier, mode: verdict.mode, confidence: verdict.confidence, via: verdict.via } : null,
      hostMode,
      agree: verdict?.mode !== undefined && verdict.mode === hostMode,
    });
  }

  private async modelJudge(input: DecideInput): Promise<DecideVerdict> {
    const base = (this.opts.baseUrl ?? "http://127.0.0.1:8317/v1").replace(/\/+$/, "");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const roster = input.members.map((m) => `${m.name}(id:${m.sessionId})`).join("、");
    const doFetch = this.opts.fetchImpl ?? fetch;
    const resp = await doFetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.opts.model,
        temperature: 0,
        max_tokens: 60,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Route a group-chat message to a collaboration mode. " +
              "Modes: self(one member answers alone), mention(call out specific members), " +
              "parallel(all members answer independently), roundrobin(sequential turns), " +
              "pipeline(ordered stages), debate(two-sided review), conductor(decompose into subtasks). " +
              'Reply JSON only: {"mode":"...","confidence":0..1}. When unsure use confidence<0.6.',
          },
          { role: "user", content: `成员：${roster}\n消息：${input.text.slice(0, 800)}` },
        ],
      }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5000),
    });
    if (!resp.ok) throw new Error(`decide model http ${resp.status}`);
    const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = (data.choices?.[0]?.message?.content ?? "").trim();
    const obj = JSON.parse(raw) as { mode?: unknown; confidence?: unknown };
    const mode = String(obj.mode ?? "").toLowerCase();
    const confidence = Number(obj.confidence ?? 0);
    if (!VALID_MODES.has(mode) || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      return { tier: "inferred", confidence: 0, action: "host", via: "error", reason: `bad-verdict:${raw.slice(0, 80)}`, ms: 0 };
    }
    return {
      // 模型判一律 inferred——explicit 仅留给确定性规则命中，防标注集污染
      tier: "inferred",
      mode: mode as DecideMode,
      confidence,
      action: "direct",
      via: "model",
      reason: "model",
      ms: 0,
    };
  }
}

function inputSummary(input: DecideInput): Record<string, unknown> {
  return {
    at: Date.now(),
    roomId: input.roomId,
    stateHash: ModeDecider.stateHash(input),
    memberCount: input.members.length,
  };
}
