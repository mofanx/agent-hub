import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { contentHistoryText, sanitizeInline, sanitizeBlock, truncateUtf8, truncateTextBlocks, TEXT_BLOCK_MAX_BYTES } from "./sanitize.js";

it("binary attachment history includes the filename, not the local path or payload", () => {
  assert.equal(contentHistoryText([
    { type: "text", text: "review" },
    { type: "resource", resource: { uri: "D:\\docs\\data.xlsx", blob: "QUJD" } },
    { type: "image" },
  ]), "review[附件: data.xlsx][图片]");
});

describe("truncateUtf8", () => {
  it("未超限原样返回", () => {
    const r = truncateUtf8("hello", 100);
    assert.equal(r.text, "hello");
    assert.equal(r.truncated, false);
    assert.equal(r.originalBytes, 5);
  });

  it("ASCII 超限按字节截断", () => {
    const r = truncateUtf8("a".repeat(300), 100);
    assert.equal(r.text.length, 100);
    assert.equal(r.truncated, true);
    assert.equal(r.originalBytes, 300);
  });

  it("多字节字符不在中间劈开（无 U+FFFD 残留）", () => {
    // "中"=3 字节；构造恰好把最后一个中文劈在 2/3 处的输入
    const text = "中".repeat(100); // 300 字节
    const r = truncateUtf8(text, 299); // 恰好切在第 100 个"中"的第 3 字节前一字节
    assert.ok(!r.text.includes("�"), "不得残留替换符");
    assert.equal(Buffer.from(r.text, "utf8").byteLength % 3, 0, "截后字节数应为 3 的倍数（完整中文字符）");
    assert.ok(r.truncated);
  });

  it("混合中英文截断后全部为有效字符", () => {
    const text = ("abc中文def" + "\u{1f600}").repeat(1000);
    const r = truncateUtf8(text, 10_000);
    assert.ok(!r.text.includes("�"));
    assert.ok(r.originalBytes > 10_000);
  });
});

describe("truncateTextBlocks", () => {
  it("text 块超限截断并附双语标记", () => {
    const big = "x".repeat(TEXT_BLOCK_MAX_BYTES + 5000);
    const out = truncateTextBlocks([{ type: "text", text: big }]);
    const t = String(out[0]!.text);
    assert.ok(t.length < big.length);
    assert.ok(t.includes("已截断 / truncated"), "含双语截断标记");
    assert.ok(t.includes("完整内容见附件"), "含完整内容指引");
    assert.ok(t.includes(`${Math.round((TEXT_BLOCK_MAX_BYTES + 5000) / 1024)}KB`), "含原文字节量级");
  });

  it("未超限 text 块原样返回（同引用）", () => {
    const block = { type: "text", text: "short" };
    const out = truncateTextBlocks([block]);
    assert.equal(out[0], block);
  });

  it("非 text 块不受影响（image/resource 原样）", () => {
    const img = { type: "image", data: "x".repeat(TEXT_BLOCK_MAX_BYTES + 5000) };
    const res = { type: "resource", resource: { blob: "y".repeat(TEXT_BLOCK_MAX_BYTES + 5000) } };
    const out = truncateTextBlocks([img, res]);
    assert.equal(out[0], img);
    assert.equal(out[1], res);
  });

  it("恰好 256KB 不截断，256KB+1 截断", () => {
    const exact = truncateTextBlocks([{ type: "text", text: "a".repeat(TEXT_BLOCK_MAX_BYTES) }]);
    assert.ok(!String(exact[0]!.text).includes("truncated"));
    const over = truncateTextBlocks([{ type: "text", text: "a".repeat(TEXT_BLOCK_MAX_BYTES + 1) }]);
    assert.ok(String(over[0]!.text).includes("truncated"));
  });

  it("多块混合各自独立判定", () => {
    const big = "x".repeat(TEXT_BLOCK_MAX_BYTES + 100);
    const out = truncateTextBlocks([
      { type: "text", text: "short" },
      { type: "text", text: big },
      { type: "image", data: "z" },
    ]);
    assert.equal(String(out[0]!.text), "short");
    assert.ok(String(out[1]!.text).includes("truncated"));
    assert.equal((out[2] as Record<string, unknown>).data, "z");
  });
});

describe("sanitize 既有行为回归", () => {
  it("sanitizeInline 单行化", () => {
    assert.equal(sanitizeInline("a\nb\rc"), "a b c");
  });
  it("sanitizeBlock 续行缩进", () => {
    assert.equal(sanitizeBlock("a\nb"), "a\n  b");
  });
});
