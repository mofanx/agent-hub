import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const native = path.join(root, "android", "app", "src", "main", "java", "com", "agenthub");
const read = (name: string) => fs.readFileSync(path.join(native, name), "utf8");

test("Android GatewayResolver: suspend + IO 调度 + 短超时 + 失败负缓存", () => {
  const resolver = read("GatewayResolver.kt");
  assert.match(resolver, /suspend fun resolve\(address: String, publicToken: String\): String\?/);
  assert.doesNotMatch(resolver, /^\s*fun resolve\(/m, "resolve 不得保留同步签名");
  assert.ok(resolver.includes('header("X-Public-Token", publicToken)'), "token 仍走 Header");
  assert.ok(resolver.includes("ConcurrentHashMap"), "保留结果缓存");
  assert.match(resolver, /withContext\(Dispatchers\.IO\)/, "网络请求必须切到 IO 调度器");
  assert.match(resolver, /connectTimeout\(3, TimeUnit\.SECONDS\)/);
  assert.match(resolver, /readTimeout\(4, TimeUnit\.SECONDS\)/);
  assert.match(resolver, /callTimeout\(5, TimeUnit\.SECONDS\)/);
  assert.ok(resolver.includes("retryOnConnectionFailure(false)"));
  assert.ok(resolver.includes('Regex("^wss?://")'), "scheme 适配需同时覆盖 ws:// 与 wss:// 返回");
  assert.match(resolver, /NEGATIVE_TTL_MS\s*=\s*15_000L/, "失败负缓存使用短 TTL");
  assert.match(resolver, /cache\[k\] = Entry\(null, System\.currentTimeMillis\(\) \+ NEGATIVE_TTL_MS\)/);
  assert.match(resolver, /cache\[k\] = Entry\(resolved, Long\.MAX_VALUE\)/);
  assert.match(resolver, /catch \(e: CancellationException\)\s*\{\s*throw e\s*\}/, "取消必须透传而非吞掉");
});

test("Android resolve 调用方全部适配挂起函数：buildWsUrl / ViewModel / HubService", () => {
  const vm = read("ChatViewModel.kt");
  const service = read("HubService.kt");

  assert.match(vm, /suspend fun buildWsUrl\(address: String, token: String, publicToken: String = ""\): String/);
  assert.ok(vm.includes("GatewayResolver.resolve(address, publicToken)"), "buildWsUrl 仍接入 resolve");
  assert.match(vm, /connectResolveJob = viewModelScope\.launch \{/);
  assert.match(vm, /val url = buildWsUrl\(address, token, publicToken\)\s*\n\s*if \(epoch != profileEpoch \|\| !connectionWanted \|\| hub !== client\) return@launch/);
  assert.match(vm, /connectResolveJob\?\.cancel\(\)/, "新连接/断开时取消在途解析");

  assert.match(service, /private suspend fun reconcileLinks\(\)/);
  assert.doesNotMatch(service, /private fun reconcileLinks\(\)/, "reconcileLinks 不得保留同步版本");
  assert.match(service, /private suspend fun connect\(profile: Triple<String, String, String>\)/);
  assert.doesNotMatch(service, /private fun connect\(profile: Triple<String, String, String>\)/, "connect 不得保留同步版本");
  assert.ok(service.includes("coroutineScope {") && service.includes("async {"), "多档案 resolve 并发预解析");
  assert.ok(service.includes("}.awaitAll().filterNotNull()"), "并发结果汇总");
  assert.match(service, /reconcileLinksAsync\(\)/);
  assert.match(service, /reconcileJob = scope\.launch \{ reconcileLinks\(\) \}/);
  assert.match(service, /connectJob = scope\.launch \{ connect\(profile\) \}/);
  assert.match(service, /if \(connectJob\?\.isActive == true && connectProfile == profile\) return/, "解析在途防重复连接");
  assert.match(service, /if \(isDestroyed \|\| activeProfile != profile \|\| hub != null\) return/, "解析返回后按服务/档案状态兜底");
  assert.match(service, /catch \(e: CancellationException\)\s*\{\s*throw e\s*\}/, "取消透传");
});
