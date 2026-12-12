/** 成员可控文本净化：防 prompt 注入伪造保留行头 */

/** 换行类分隔符全集：CR/LF/U+2028/U+2029/NEL/U+0085/vtab/ff */
const BREAKS = /[\r\n\u2028\u2029\u0085\v\f]+/g;

/** 单行化：一切换行分隔符→空格，行首永不出现 - /用户消息：/[群聊 等保留行头 */
export const sanitizeInline = (t: string): string => t.replace(BREAKS, " ").trim();

export function contentHistoryText(blocks: Record<string, unknown>[]): string {
  return blocks.map((block) => {
    if (block.type === "text") return String(block.text ?? "");
    if (block.type === "attachment") return `[附件: ${sanitizeInline(String(block.name)).replace(/@/g, "＠")}]`;
    if (block.type !== "resource") return "[图片]";
    const uri = (block.resource as { uri?: unknown } | undefined)?.uri;
    const name = typeof uri === "string" ? sanitizeInline(uri.split(/[\\/]/).pop() ?? "").slice(0, 255) : "";
    return name ? `[附件: ${name}]` : "[附件]";
  }).join("") || "（图片）";
}

/** 多行：分隔符归一为 \n，续行强制缩进 2 空格——行首无法伪造保留前缀 */
export const sanitizeBlock = (t: string): string =>
  t
    .replace(BREAKS, "\n")
    .split("\n")
    .map((l, i) => (i === 0 ? l : `  ${l}`))
    .join("\n");

/** text 块字节上限：防附件全文内联放大 prompt/history/广播三吃（附件文本客户端已内联为 text 块，与输入文本同构） */
export const TEXT_BLOCK_MAX_BYTES = 256 * 1024;

/** UTF-8 边界安全截断：尾部不完整序列形成的 U+FFFD 剥除 */
export function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean; originalBytes: number } {
  const buf = Buffer.from(text, "utf8");
  if (buf.byteLength <= maxBytes) return { text, truncated: false, originalBytes: buf.byteLength };
  const cut = buf.subarray(0, maxBytes).toString("utf8").replace(/�+$/, "");
  return { text: cut, truncated: true, originalBytes: buf.byteLength };
}

/** content 数组内 text 块超限截断——截断处标记双语说明；非 text 块与未超限块原样返回 */
export function truncateTextBlocks(
  blocks: Array<Record<string, unknown>>,
  maxBytes: number = TEXT_BLOCK_MAX_BYTES,
): Array<Record<string, unknown>> {
  return blocks.map((b) => {
    if (b.type !== "text" || typeof b.text !== "string") return b;
    const r = truncateUtf8(b.text, maxBytes);
    if (!r.truncated) return b;
    const kb = Math.round(r.originalBytes / 1024);
    return {
      ...b,
      text: `${r.text}\n\n[…已截断 / truncated：原文 ${kb}KB，完整内容见附件 / full content in the original attachment]`,
    };
  });
}
