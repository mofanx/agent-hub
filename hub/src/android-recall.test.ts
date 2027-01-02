import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const androidSrc = new URL("../../android/app/src/main/java/com/agenthub/", import.meta.url);
const vm = readFileSync(new URL("ChatViewModel.kt", androidSrc), "utf8");
const screen = readFileSync(new URL("ui/ChatScreen.kt", androidSrc), "utf8");
const strings = readFileSync(new URL("ui/Strings.kt", androidSrc), "utf8");

test("Android 历史回溯：候选过滤排除非本人/工单/失败发送并剥离引用前缀", () => {
  const body = vm.slice(vm.indexOf("fun recallHistory()"), vm.indexOf("val defaultCommands"));
  assert.ok(body.length > 0, "recallHistory 存在");
  assert.match(body, /item as\? ChatItem\.User \?: continue/, "仅取 ChatItem.User");
  assert.match(body, /u\.author != "我" \|\| u\.missionId != null/, "排除非本人/工单派发");
  assert.match(body, /u\.sendStatus != null && u\.sendStatus != "sent"/, "排除未成功发送");
  assert.match(body, /u\.text\.replace\(QUOTE_PREFIX_RE, ""\)/, "剥离引用前缀");
  assert.match(body, /text\.startsWith\("\/"\)/, "排除 slash 指令");
  assert.match(body, /!seen\.add\(text\)/, "去重");
  assert.match(body, /HISTORY_RECALL_LIMIT/, "上限 50");
  assert.match(vm, /const val HISTORY_RECALL_LIMIT = 50/);
  assert.match(vm, /private fun scopeKey\(\): String\?/, "按 scope 隔离");
  assert.match(vm, /historyReadItems\(key\)\.asReversed\(\)/, "基于当前 scope 已加载 chatItems");
});

test("Android 常用输入：按 composerKey 隔离持久化并带容量/字符上限", () => {
  assert.match(vm, /pinnedInputsState\[composerKey\(\)\]/, "按 composerKey 隔离");
  assert.match(vm, /fun pinnedInputs\(\): List<String> = pinnedInputsState\[composerKey\(\)\]\.orEmpty\(\)/);
  assert.match(vm, /fun addPinnedInput\(text: String\)[\s\S]{0,400}\.take\(PINNED_INPUT_LIMIT\)/);
  assert.match(vm, /take\(PINNED_INPUT_CHAR_LIMIT\)/, "单条字符上限");
  assert.match(vm, /fun removePinnedInput\(text: String\)[\s\S]{0,300}persistPinnedInputs\(\)/);
  assert.match(vm, /prefs\.edit\(\)\.putString\(PINNED_INPUTS_PREFS_KEY/, "SharedPreferences 持久化");
  assert.match(vm, /fun persistPinnedInputs\(\)[\s\S]{0,400}buildJsonObject/);
});

test("Android 闪电弹窗含常用输入分组，保留既有命令项", () => {
  const menu = screen.slice(screen.indexOf("Icons.Filled.Bolt"), screen.indexOf("Box(Modifier.weight(1f))"));
  assert.match(menu, /S\.pinnedInputsTitle/, "常用输入分组标题");
  assert.match(menu, /S\.pinnedInputsEmpty/, "空态文案");
  assert.match(menu, /vm\.pinnedInputs\(\)/, "列出收藏常用输入");
  assert.match(menu, /vm\.addPinnedInput\(input\)/, "收藏当前输入");
  assert.match(menu, /vm\.recallHistory\(\)\.firstOrNull\(\)/, "收藏上一条已发送");
  assert.match(menu, /vm\.removePinnedInput\(pin\)/, "取消收藏");
  assert.match(menu, /S\.unpinInput/, "取消收藏 contentDescription");
  assert.match(menu, /input = pin/, "点击常用输入填入输入框");
  assert.match(menu, /vm\.defaultCommands\.forEach/, "保留默认命令项");
  assert.match(menu, /vm\.customCommands\.forEach/, "保留自定义命令项");
  assert.match(menu, /S\.saveCommand/, "保留保存指令项");
});

test("Android 历史回溯：键盘触发 + 草稿旁路 + accepted 重置游标", () => {
  assert.match(screen, /onPreviewKeyEvent \{ e ->/, "硬件键盘方向键");
  assert.match(screen, /e\.type != KeyEventType\.KeyDown/, "仅 KeyDown 响应");
  assert.match(screen, /Key\.DirectionUp -> if \(input\.isEmpty\(\) \|\| histIndex >= 0\)/, "↑ 空输入或浏览态触发");
  assert.match(screen, /Key\.DirectionDown -> if \(histIndex >= 0\)/, "↓ 仅浏览态触发");
  assert.match(screen, /skipDraftFor = text[\s\S]{0,80}input = text/, "召回设置旁路标记");
  const effect = screen.slice(screen.indexOf("LaunchedEffect(input, sessionKey)"), screen.indexOf("LaunchedEffect(vm.generating, sessionKey)"));
  assert.match(effect, /if \(skipDraftFor == input\)/, "旁路期间不写草稿");
  assert.match(effect, /vm\.setDraft\(sessionKey, input\)/, "正常输入仍写草稿");
  const accepted = screen.slice(screen.indexOf("val accepted: () -> Unit = {"), screen.indexOf("if (queued)"));
  assert.match(accepted, /input = ""[\s\S]{0,80}histIndex = -1/, "发送被接受后重置游标");
  assert.match(screen, /savedDraft = input[\s\S]{0,80}histIndex = 0/, "首次 ↑ 暂存原草稿");
  assert.match(screen, /applyRecalled\(savedDraft\)/, "↓ 到底恢复原草稿");
});

test("Android 常用输入文案中英成对（i18n 硬性要求）", () => {
  for (const key of ["pinnedInputsTitle", "pinnedInputsEmpty", "pinCurrentInput", "pinLastSent", "unpinInput"]) {
    assert.match(strings, new RegExp(`val ${key}: String`), `接口声明 ${key}`);
    assert.equal((strings.match(new RegExp(`override val ${key} =`, "g")) || []).length, 2, `${key} 中英双实现`);
  }
  const zh = strings.slice(strings.indexOf("object ZhStrings"), strings.indexOf("object EnStrings"));
  const en = strings.slice(strings.indexOf("object EnStrings"));
  for (const key of ["pinnedInputsTitle", "pinnedInputsEmpty", "pinCurrentInput", "pinLastSent", "unpinInput"]) {
    assert.match(zh, new RegExp(`override val ${key} = "[^"]*[\\u4e00-\\u9fa5]`), `${key} 中文实现`);
    assert.match(en, new RegExp(`override val ${key} = "[^"]*[A-Za-z]`), `${key} 英文实现`);
  }
});
