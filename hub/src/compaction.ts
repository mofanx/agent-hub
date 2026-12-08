/**
 * 压缩事件归一化层：三路信号（标准 compaction_update/summary_chunk、opencode
 * session_info_update._meta 鸭子类型、devin _cognition.ai/compaction vendor 扩展通知，
 * 外加 claude legacy 合成 tool_call 降级路径）统一为 CompactionState 模型。
 *
 * 边界纪律：
 * - terminal（completed/failed/cancelled）才落 canonical 边界卡，compactionId 幂等；
 * - in_progress 不落库（瞬时状态，仅有 live 事件）；
 * - summary 只随 live 事件 ephemeral 下发，永不写入 DB——不进房史/blackboard/memory；
 * - usage 骤降只是低置信推断（probe 实证 devin 压缩后 usage 反升），事件标 inferred。
 */
import { createHash } from "node:crypto";
import type { Store } from "./store.js";

export type CompactionSource = "standard" | "opencode" | "devin-vendor" | "claude-legacy" | "usage-inference";
export type CompactionStatus = "in_progress" | "completed" | "failed" | "cancelled";

export type CompactionTransition = {
  kind: "transition";
  compactionId?: string;
  status: CompactionStatus;
  source: CompactionSource;
  summary?: string;
  error?: string;
  facts?: Record<string, unknown>;
};

export type CompactionChunk = {
  kind: "chunk";
  compactionId?: string;
  text: string;
  source: CompactionSource;
};

export type CompactionNormalized = CompactionTransition | CompactionChunk;

/** tracker 产出的事件：terminal=true 才可落 canonical 边界卡；inferred 永不落卡 */
export type CompactionEvent = {
  sessionId: string;
  compactionId: string;
  status: CompactionStatus;
  source: CompactionSource;
  terminal: boolean;
  inferred?: boolean;
  summary?: string;
  error?: string;
  facts?: Record<string, unknown>;
  at: number;
};

const TERMINAL_STATUSES = new Set<CompactionStatus>(["completed", "failed", "cancelled"]);

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function summaryTextFromBlocks(blocks: unknown): string | undefined {
  if (!Array.isArray(blocks)) return undefined;
  const text = blocks
    .map((b) => {
      const r = asRecord(b);
      return r?.type === "text" && typeof r.text === "string" ? r.text : "";
    })
    .join("")
    .trim();
  return text.length > 0 ? text : undefined;
}

function mapVendorStatus(s: unknown): CompactionStatus | undefined {
  // devin vendor 词汇是 started/completed/failed；标准是 in_progress/...
  if (s === "started" || s === "in_progress") return "in_progress";
  if (s === "completed") return "completed";
  if (s === "failed") return "failed";
  if (s === "cancelled" || s === "canceled") return "cancelled";
  return undefined;
}

/**
 * session/update 内的压缩信号归一。命中返回 transition/chunk，否则 null。
 * 识别顺序互斥：标准类型优先，opencode/claude 鸭子类型只在对应壳类型上生效。
 */
export function normalizeCompactionUpdate(update: unknown): CompactionNormalized | null {
  const u = asRecord(update);
  if (!u) return null;
  const kind = u.sessionUpdate;

  if (kind === "compaction_update") {
    const status = typeof u.status === "string" ? (u.status as CompactionStatus) : undefined;
    if (!status || !["in_progress", "completed", "failed", "cancelled"].includes(status)) return null;
    const t: CompactionTransition = { kind: "transition", status, source: "standard" };
    if (typeof u.compactionId === "string") t.compactionId = u.compactionId;
    const summary = summaryTextFromBlocks(u.summary);
    if (summary !== undefined) t.summary = summary;
    if (typeof u.error === "string" && u.error) t.error = u.error;
    return t;
  }

  if (kind === "compaction_summary_chunk") {
    const content = asRecord(u.content);
    if (content?.type !== "text" || typeof content.text !== "string") return null;
    const chunk: CompactionChunk = { kind: "chunk", text: content.text, source: "standard" };
    if (typeof u.compactionId === "string") chunk.compactionId = u.compactionId;
    return chunk;
  }

  if (kind === "session_info_update") {
    const meta = asRecord(u._meta);
    const marker = asRecord(meta?.["opencode/compaction"]);
    if (!marker) return null;
    const status = mapVendorStatus(marker.status);
    if (!status) return null;
    const t: CompactionTransition = { kind: "transition", status, source: "opencode" };
    if (typeof marker.messageId === "string") t.compactionId = marker.messageId;
    const err = asRecord(marker.error);
    if (typeof err?.message === "string" && err.message) t.error = err.message;
    else if (typeof marker.error === "string" && marker.error) t.error = marker.error;
    return t;
  }

  if (kind === "tool_call" || kind === "tool_call_update") {
    // claude legacy 降级路径：client 未声明 compaction 能力时 adapter 合成
    // "Compact conversation" tool_call；_meta.claudeCode.toolName==="compact" 是硬标记
    const meta = asRecord(u._meta);
    const claudeCode = asRecord(meta?.claudeCode);
    if (claudeCode?.toolName !== "compact") return null;
    const rawStatus = typeof u.status === "string" ? u.status : undefined;
    const status: CompactionStatus =
      rawStatus === "completed" ? "completed"
      : rawStatus === "failed" ? "failed"
      : rawStatus === "cancelled" || rawStatus === "canceled" ? "cancelled"
      : "in_progress";
    const t: CompactionTransition = { kind: "transition", status, source: "claude-legacy" };
    if (typeof u.toolCallId === "string") t.compactionId = u.toolCallId;
    const rawOutput = asRecord(u.rawOutput);
    if (rawOutput && Object.keys(rawOutput).length > 0) t.facts = rawOutput;
    const content = Array.isArray(u.content) ? u.content : [];
    for (const c of content) {
      const r = asRecord(c);
      const text = typeof r?.text === "string" ? r.text : "";
      const m = /^Compaction failed: (.+)$/.exec(text);
      if (m?.[1]) t.error = m[1];
    }
    return t;
  }

  return null;
}

/** devin vendor `_cognition.ai/compaction` 扩展通知 params 归一（无 compactionId，由 tracker 合成） */
export function normalizeVendorCompactionParams(
  params: unknown,
): { status: CompactionStatus; summary?: string; error?: string } | null {
  const p = asRecord(params);
  if (!p) return null;
  const status = mapVendorStatus(p.status);
  if (!status) return null;
  const out: { status: CompactionStatus; summary?: string; error?: string } = { status };
  if (typeof p.summary === "string" && p.summary) out.summary = p.summary;
  if (typeof p.error === "string" && p.error) out.error = p.error;
  return out;
}

// ---------- usage 骤降启发式 ----------

/** 相对降幅阈值：不用 size 百分比（size 是全窗口非压缩触发线，claude adapter 实证） */
const USAGE_DROP_RATIO = 0.3;
/** 绝对降幅下限：小波动不算 */
const USAGE_DROP_MIN_TOKENS = 500;
/** 水位线：低水位小会话的下降多为计数噪音 */
const USAGE_WATERLINE_TOKENS = 2000;
/** 残值比例低于此视为 adapter 重置而非压缩（压缩后 summary 本身占 token，不会近乎归零） */
const RESET_RESIDUE_RATIO = 0.05;

/**
 * usage 序列分类：compaction-like（骤降，疑似压缩）/ reset（归零或近归零，adapter 重置）/ null。
 * 首轮无基线返回 null——调用方只记录不判。
 */
export function classifyUsageDrop(
  prevUsed: number | undefined,
  nextUsed: number,
): "compaction-like" | "reset" | null {
  if (prevUsed === undefined) return null;
  if (nextUsed >= prevUsed) return null;
  if (nextUsed <= prevUsed * RESET_RESIDUE_RATIO) return "reset";
  if (prevUsed < USAGE_WATERLINE_TOKENS) return null;
  const drop = prevUsed - nextUsed;
  if (drop > Math.max(prevUsed * USAGE_DROP_RATIO, USAGE_DROP_MIN_TOKENS)) return "compaction-like";
  return null;
}

// ---------- 状态机 ----------

type SessionCompactionState = {
  activeId: string | undefined;
  activeSource: CompactionSource | undefined;
  chunkBuffer: string;
  vendorSeq: number;
  terminated: Set<string>;
  lastTerminalAt: number | undefined;
  usagePrev: number | undefined;
  usageInferredAt: number | undefined;
};

/** 权威终态见证后的 usage 推断抑制窗：压缩刚发生过，骤降归于同一事实 */
const INFERENCE_SUPPRESS_AFTER_TERMINAL_MS = 10 * 60_000;
/** 同一低压平台期不重复推断的冷却 */
const INFERENCE_COOLDOWN_MS = 10 * 60_000;

export class CompactionTracker {
  private readonly states = new Map<string, SessionCompactionState>();

  private stateFor(sessionId: string): SessionCompactionState {
    let s = this.states.get(sessionId);
    if (!s) {
      s = { activeId: undefined, activeSource: undefined, chunkBuffer: "", vendorSeq: 0, terminated: new Set(), lastTerminalAt: undefined, usagePrev: undefined, usageInferredAt: undefined };
      this.states.set(sessionId, s);
    }
    return s;
  }

  clear(sessionId: string): void {
    this.states.delete(sessionId);
  }

  /** 压缩进行中线索：terminal/未开始均为 false——供派发防撞窗口查询（probe 实证 devin 压缩可被新 prompt 取消） */
  isCompactionActive(sessionId: string): boolean {
    return this.states.get(sessionId)?.activeId !== undefined;
  }

  resetUsageBaseline(sessionId: string): void {
    const s = this.states.get(sessionId);
    if (s) s.usagePrev = undefined;
  }

  private emitTransition(
    sessionId: string,
    st: SessionCompactionState,
    input: { compactionId?: string; status: CompactionStatus; source: CompactionSource; summary?: string; error?: string; facts?: Record<string, unknown> },
  ): CompactionEvent[] {
    // id 归一：无 id 信号（vendor/opencode 缺 messageId）跟随活跃压缩或合成新 id
    let id = input.compactionId;
    if (!id) {
      id = st.activeId ?? `anon:${sessionId}:${++st.vendorSeq}`;
    }
    const terminal = TERMINAL_STATUSES.has(input.status);
    if (input.status === "in_progress") {
      st.activeId = id;
      st.activeSource = input.source;
      st.chunkBuffer = "";
    }
    // terminal 幂等：同 compactionId+status 只出一次
    if (terminal) {
      const key = `${id}:${input.status}`;
      if (st.terminated.has(key)) return [];
      st.terminated.add(key);
      st.lastTerminalAt = Date.now();
      if (st.activeId === id) {
        st.activeId = undefined;
        st.activeSource = undefined;
      }
    }
    let summary = input.summary;
    // summary chunk 流累积：terminal 未带全文时以 chunk 拼接兜底
    if (terminal && summary === undefined && st.chunkBuffer) {
      summary = st.chunkBuffer.trim() || undefined;
    }
    if (terminal) st.chunkBuffer = "";
    const ev: CompactionEvent = {
      sessionId,
      compactionId: id,
      status: input.status,
      source: input.source,
      terminal,
      at: Date.now(),
    };
    if (summary !== undefined) ev.summary = summary;
    if (input.error !== undefined) ev.error = input.error;
    if (input.facts !== undefined) ev.facts = input.facts;
    return [ev];
  }

  /**
   * session/update 路径（标准/opencode/claude-legacy）。
   * replay=true（loading 回放）：in_progress 是死状态——hub 重启即中断，live 跟踪已死，
   * 无论后端压缩实际是否完成都无法再配对 terminal，故不复活 active、不出事件；
   * terminal 正常幂等处理（重放序列中的已完成压缩仍须落边界卡）。
   */
  ingestUpdate(sessionId: string, update: unknown, opts?: { replay?: boolean }): CompactionEvent[] {
    const st = this.stateFor(sessionId);
    const n = normalizeCompactionUpdate(update);
    if (!n) return [];
    if (n.kind === "chunk") {
      if (opts?.replay) return [];
      // chunk 归属显式 id 或当前活跃压缩；无活跃则丢弃（无归属的残片）
      if (!n.compactionId || n.compactionId === st.activeId) {
        st.chunkBuffer += n.text;
      }
      return [];
    }
    if (opts?.replay && n.status === "in_progress") return [];
    return this.emitTransition(sessionId, st, n);
  }

  /** devin vendor 扩展通知路径 */
  ingestVendor(sessionId: string, params: unknown): CompactionEvent[] {
    const st = this.stateFor(sessionId);
    const n = normalizeVendorCompactionParams(params);
    if (!n) return [];
    return this.emitTransition(sessionId, st, { ...n, source: "devin-vendor" });
  }

  /**
   * usage 骤降兜底推断：non-persistent、inferred 标记、terminal=false。
   * 权威终态近期已见证或冷却期内不重复出事件。
   */
  ingestUsage(sessionId: string, used: number): CompactionEvent[] {
    const st = this.stateFor(sessionId);
    const prev = st.usagePrev;
    st.usagePrev = used;
    const verdict = classifyUsageDrop(prev, used);
    if (verdict !== "compaction-like") return [];
    const now = Date.now();
    if (st.lastTerminalAt !== undefined && now - st.lastTerminalAt < INFERENCE_SUPPRESS_AFTER_TERMINAL_MS) return [];
    if (st.usageInferredAt !== undefined && now - st.usageInferredAt < INFERENCE_COOLDOWN_MS) return [];
    st.usageInferredAt = now;
    return [{
      sessionId,
      compactionId: `inferred:${sessionId}:${now}`,
      status: "completed",
      source: "usage-inference",
      terminal: false,
      inferred: true,
      at: now,
    }];
  }
}

// ---------- canonical 边界卡 ----------

export type CompactionBoundaryInput = {
  sessionId: string;
  compactionId: string;
  status: CompactionStatus;
  source: CompactionSource;
  /** 仅用于断言隔离：summary 永不入库 */
  summary?: string;
  error?: string;
  facts?: Record<string, unknown>;
  at?: number;
  author?: string;
};

function metaKey(sessionId: string, compactionId: string): string {
  return `compaction:${sessionId}:${compactionId}`;
}

/**
 * terminal 落一张 process 卡（type=compaction），meta 表持久化幂等——
 * hub 重启后 replay 同一 compactionId 不重复落卡。in_progress/非 terminal 不落。
 */
export function writeCompactionBoundary(
  store: Store,
  input: CompactionBoundaryInput,
): { written: boolean; id?: number } {
  if (!TERMINAL_STATUSES.has(input.status)) return { written: false };
  const key = metaKey(input.sessionId, input.compactionId);
  if (store.getMeta(key) !== undefined) return { written: false };
  const at = input.at ?? Date.now();
  const status = input.status === "completed" ? "done" : input.status === "failed" ? "failed" : "interrupted";
  const card: Record<string, unknown> = {
    processId: `cmp-${createHash("sha1").update(key).digest("hex").slice(0, 12)}`,
    sessionId: input.sessionId,
    turnStartAt: at,
    turnEndAt: at,
    steps: [],
    status,
    type: "compaction",
    compactionId: input.compactionId,
    source: input.source,
  };
  if (input.error !== undefined) card.error = input.error;
  if (input.facts !== undefined) card.facts = input.facts;
  const text = JSON.stringify(card);
  const id = store.append("session", input.sessionId, {
    at,
    kind: "process",
    author: input.author ?? "",
    text,
  });
  if (id < 0) return { written: false };
  store.setMeta(key, String(id));
  return { written: true, id };
}
