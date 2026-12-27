import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const qrScan = readFileSync(
  new URL("../../android/app/src/main/java/com/agenthub/ui/QrScan.kt", import.meta.url),
  "utf8",
);
const hubDialog = readFileSync(
  new URL("../../android/app/src/main/java/com/agenthub/ui/HubProfileDialog.kt", import.meta.url),
  "utf8",
);
const strings = readFileSync(
  new URL("../../android/app/src/main/java/com/agenthub/ui/Strings.kt", import.meta.url),
  "utf8",
);

test("android QR scan callback runs on main thread (no Toast/Compose crash)", () => {
  // MlKitAnalyzer 的消费回调跑在其构造函数传入的 executor 上；必须投递主线程，
  // 否则 onResult 里的 Compose 状态写入/Toast 会竞态丢失或直接抛 Can't toast 崩溃
  assert.match(qrScan, /ContextCompat\.getMainExecutor\(context\)/, "扫码回调须用主线程 executor");
  const analyzer = qrScan.slice(qrScan.indexOf("MlKitAnalyzer("));
  assert.match(
    analyzer.slice(0, 400),
    /mainExecutor/,
    "MlKitAnalyzer 的 callback executor 须为主线程 mainExecutor（不能传分析线程 executor）",
  );
  assert.doesNotMatch(
    analyzer.slice(0, 400),
    /\n\s*executor\s*,\s*\n\s*\)\s*\{/,
    "MlKitAnalyzer 回调不能继续跑在单线程分析 executor 上",
  );
  assert.match(qrScan, /AtomicBoolean\(false\)/, "扫码去重 done 须用 AtomicBoolean");
  assert.match(qrScan, /runCatching \{ result\.getValue\(scanner\) \}/, "getValue 须防御性捕获");
});

test("android QR scan camera lifecycle is exception-safe", () => {
  assert.match(
    qrScan,
    /catch \(e: Exception\)[\s\S]{0,120}cameraError = true/,
    "CameraX 绑定异常须捕获并显示错误态",
  );
  assert.match(qrScan, /cameraUnavailable/, "相机不可用须有 i18n 提示");
  const dispose = qrScan.slice(qrScan.indexOf("onDispose"));
  assert.match(dispose.slice(0, 200), /runCatching \{ controller\.unbind\(\) \}/, "unbind 须保护");
  assert.match(dispose.slice(0, 250), /runCatching \{ scanner\.close\(\) \}/, "scanner.close 须保护");
  assert.match(dispose.slice(0, 300), /runCatching \{ analysisExecutor\.shutdownNow\(\) \}/, "executor 关闭须保护");
  // 相册解码整段兜底，异常不得穿透到协程导致进程退出
  const decode = qrScan.slice(qrScan.indexOf("private fun decodeQrFromUri"));
  assert.match(decode, /String\? = runCatching \{/, "decodeQrFromUri 须整体 runCatching");
});

test("android HubProfileDialog scan result applies URI without background Toast path", () => {
  assert.doesNotMatch(
    hubDialog,
    /vm\.importConnectUri\(/,
    "扫码结果不能再走 importConnectUri（非法 QR 会在分析线程 Toast 崩溃）",
  );
  assert.match(hubDialog, /fun applyConnectUri\(raw: String\): Boolean/, "统一 URI 填充逻辑");
  // gateway 链接 token 为空：必须清空默认 dev-token，而不是 ifBlank 保留旧值
  assert.match(hubDialog, /token = p\.token/, "扫描/粘贴须按链接设置 token");
  assert.doesNotMatch(hubDialog, /token = p\.token\.ifBlank/, "gateway 链接不能保留默认 dev-token");
  assert.match(hubDialog, /publicToken = p\.publicToken/, "gateway publicToken 须同步");
});

test("android cameraUnavailable i18n declared for zh and en", () => {
  assert.match(strings, /val cameraUnavailable: String/, "Strings 接口缺 cameraUnavailable");
  assert.equal(
    (strings.match(/override val cameraUnavailable =/g) ?? []).length,
    2,
    "cameraUnavailable 须中英双语覆盖",
  );
});
