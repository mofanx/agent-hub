/**
 * 双端 mission 块提取语义契约测试：hub canonical materializer（TS）与 Android 客户端
 *（Kotlin 真实源码编译执行）必须逐字节同构——块数、编号（malformed 占位槽位）、raw 内容。
 * 分裂代价是 sourceId 错链/展示与执行脱节（r1 反证）。覆盖：嵌套围栏、四反引号、
 * malformed 编号、CRLF、缩进围栏、EOF 隐式闭合、非规范行内块、宽度配对闭合。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { extractMissionBlocks } from "./mission-materializer.js";

const root = path.resolve(import.meta.dirname, "..", "..");

function cachedJar(group: string, name: string, version: string): string | undefined {
  const folder = path.join(process.env.GRADLE_USER_HOME ?? path.join(os.homedir(), ".gradle"),
    "caches", "modules-2", "files-2.1", group, name, version);
  if (!fs.existsSync(folder)) return;
  for (const entry of fs.readdirSync(folder)) {
    const file = path.join(folder, entry, `${name}-${version}.jar`);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
}

const SEP = " CASESEP ";
const corpus: [string, string][] = [
  ["单一合法块", "```mission\n{\"goal\":\"g\",\"acceptanceCriteria\":[\"c\"]}\n```"],
  ["malformed 占位+valid 编号错链反证", "```mission\n{broken\n```\n```mission\n{\"goal\":\"real\"}\n```"],
  ["三反引号嵌套示例按渲染同构闭合", "```markdown\n```mission\n{\"goal\":\"nested\"}\n```\n```\n```mission\n{\"goal\":\"real\"}\n```"],
  ["四反引号正确嵌套后续块不漏", "````markdown\n```mission\n{\"goal\":\"示例\"}\n```\n````\n```mission\n{\"goal\":\"real\"}\n```"],
  ["多块顺序编号", "```mission\n{\"goal\":\"a\"}\n```\n说话\n```mission\n{\"goal\":\"b\"}\n```"],
  ["CRLF 行尾", "```mission\r\n{\"goal\":\"g\"}\r\n```\r\n"],
  ["缩进围栏（≤3 空格）", "  ```mission\n{\"goal\":\"g\"}\n  ```"],
  ["Unicode 空白开闭围栏", "\uFEFF\u3000```mission\n{\"goal\":\"g\"}\n\u00A0```\u3000\noutside"],
  ["四空格缩进不算围栏", "    ```mission\n{\"goal\":\"g\"}\n    ```"],
  ["EOF 未闭合隐式提取", "```mission\n{\"goal\":\"g\"}"],
  ["行内非规范不算块", "```mission {\"goal\":\"x\"}\n```"],
  ["空文本", ""],
  ["无块普通文本", "hello\n```markdown\ncontent\n```\nbye"],
  ["宽闭合配窄开（≥宽度即闭合）", "```mission\n{\"goal\":\"g\"}\n````"],
  ["四反引号 mission 块自身", "````mission\n{\"goal\":\"g\"}\n````"],
  ["mission 块内嵌套行视为内容", "```mission\n{\"goal\":\"g\",\"note\":\"```\"}\n```"],
  ["info 大小写宽容", "```Mission\n{\"goal\":\"g\"}\n```"],
  ["收尾行尾空白宽容", "```mission\n{\"goal\":\"g\"}\n```   \n"],
  ["非 mission 围栏不提取", "```json\n{\"goal\":\"g\"}\n```"],
];

function tsSide(text: string): string[] {
  return extractMissionBlocks(text).map((b) => `${b.index}|${Buffer.from(b.raw, "utf8").toString("base64")}`);
}

test("mission draft parity: Android Kotlin 真实源码与 hub TS 提取逐字节同构", { timeout: 150_000 }, (t) => {
  const versions = fs.readFileSync(path.join(root, "android", "gradle", "libs.versions.toml"), "utf8");
  const version = (key: string) => {
    const match = versions.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"));
    assert.ok(match, `missing Android version: ${key}`);
    return match[1]!;
  };
  const artifacts = [
    ["org.jetbrains.kotlin", "kotlin-stdlib", version("kotlin")],
    ["org.jetbrains.kotlinx", "kotlinx-coroutines-core-jvm", "1.11.0"],
    ["org.jetbrains.kotlinx", "kotlinx-serialization-core-jvm", version("serialization")],
    ["org.jetbrains.kotlinx", "kotlinx-serialization-json-jvm", version("serialization")],
    ["com.squareup.okhttp3", "okhttp", version("okhttp")],
    ["com.squareup.okio", "okio-jvm", "3.6.0"],
    ["org.jetbrains", "annotations", "23.0.0"],
    ["org.jetbrains.kotlin", "kotlin-compiler-embeddable", version("kotlin")],
    ["org.jetbrains.kotlin", "kotlin-reflect", "2.3.20"],
  ] as const;
  const jars = artifacts.map(([group, name, v]) => cachedJar(group, name, v));
  const missing = artifacts.filter((_, i) => !jars[i]);
  if (missing.length) {
    t.skip(`cached Android JVM toolchain unavailable: ${missing.map((a) => a.join(":")).join(", ")}`);
    return;
  }
  const panel = fs.readFileSync(path.join(root, "android/app/src/main/java/com/agenthub/ui/MissionPanel.kt"), "utf8");
  const start = panel.indexOf("data class MissionBlock");
  const end = panel.indexOf("fun parseMissionDrafts");
  assert.ok(start > 0 && end > start, "MissionPanel.kt 真实源码切片标记存在");
  const pure = panel.slice(start, end).trim();
  assert.ok(pure.includes("fun extractMissionBlocks"), "切片含真实提取函数");

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hub-mission-parity-"));
  if (!process.env.KEEP_BRIDGE) t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const java = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java") : "java";
  const runtime = jars.slice(0, 7).join(path.delimiter);
  const output = path.join(directory, "out");

  const srcFile = path.join(directory, "Parity.kt");
  const ktHarness = [
    "package parity",
    "import kotlinx.serialization.json.*",
    pure.replace(/^(data class|fun)/gm, "internal $1"),
    "",
    "internal object Harness {",
    "  @JvmStatic",
    "  fun main(args: Array<String>) {",
    "    val input = java.io.File(args[0]).readText()",
    `    val cases = input.split("${SEP}")`,
    "    val sb = StringBuilder()",
    "    cases.forEachIndexed { ci, text ->",
    "      for (b in extractMissionBlocks(text)) {",
    '        sb.append(ci).append("|").append(b.index).append("|")',
    "          .append(java.util.Base64.getEncoder().encodeToString(b.raw.toByteArray(Charsets.UTF_8)))",
    '          .append("\\n")',
    "      }",
    '      sb.append(ci).append("|END\\n")',
    "    }",
    "    print(sb.toString())",
    "  }",
    "}",
  ].join("\n");
  fs.writeFileSync(srcFile, ktHarness);
  execFileSync(java, ["-Xmx512m", "-cp", jars.join(path.delimiter),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler", "-no-stdlib", "-no-reflect", "-classpath", runtime,
    "-jvm-target", "17", "-d", output, srcFile], { encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "pipe"] });

  const inputFile = path.join(directory, "corpus.txt");
  fs.writeFileSync(inputFile, corpus.map(([, text]) => text).join(SEP));
  const stdout = execFileSync(java, ["-cp", `${output}${path.delimiter}${runtime}`, "parity.Harness", inputFile],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

  const kotlinSide = new Map<number, string[]>();
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    const ci = line.split("|", 1)[0]!;
    const idx = Number(ci);
    if (!kotlinSide.has(idx)) kotlinSide.set(idx, []);
    const rest = line.slice(ci.length + 1);
    if (rest !== "END") kotlinSide.get(idx)!.push(rest);
  }

  const failures: string[] = [];
  corpus.forEach(([name, text], ci) => {
    const ts = tsSide(text);
    const kt = kotlinSide.get(ci) ?? [];
    if (JSON.stringify(ts) !== JSON.stringify(kt)) {
      failures.push(`${name}:\n  ts=${JSON.stringify(ts)}\n  kt=${JSON.stringify(kt)}`);
    }
  });
  assert.deepEqual(failures, [], `双端提取分裂：\n${failures.join("\n")}`);
});

test("mission draft parity: 桌面共享同一事实源模块（非独立实现）", () => {
  const panel = fs.readFileSync(path.join(root, "desktop/src/screens/MissionPanel.tsx"), "utf8");
  assert.match(panel, /import \{ extractMissionBlocks \} from "\.\.\/\.\.\/\.\.\/hub\/src\/mission-materializer"/,
    "桌面必须直接导入 hub 共享提取模块——不得再自持 regex 实现");
  assert.ok(!/MISSION_DRAFT_RE|missionDraftRe/.test(panel), "桌面 regex 提取已彻底移除");
});
