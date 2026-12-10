import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const androidVm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
const androidSettings = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/SettingsScreen.kt", import.meta.url), "utf8");
const androidStrings = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/Strings.kt", import.meta.url), "utf8");
const desktopStrings = readFileSync(new URL("../../desktop/src/hub/strings.ts", import.meta.url), "utf8");

test("android settings bypass toggle mirrors desktop hub-state semantics", () => {
  // bypass 是 hub 端全局状态（permission-bypass.json 持久化）——客户端仅作远程开关，
  // 语义严格同构桌面：进入设置页查询、on/off 显式档位、null=未查询退化为无态
  assert.match(androidVm, /var bypassState: Boolean\? by mutableStateOf/, "bypassState 须 compose 可观测");
  assert.match(androidVm, /fun refreshBypass\(\)/, "VM 须提供 refreshBypass 查询");
  assert.match(androidVm, /hubCall\("permission\.bypass\.get"/, "refreshBypass 须查 permission.bypass.get");
  assert.match(androidVm, /catch[\s\S]{0,120}bypassState = null|bypassState 保持 null/, "查询失败须静默保持 null（旧 hub 无此方法退化无态）");
  // toggleBypass 应答后同步 bypassState（UI 开关态即时反映）
  assert.match(androidVm, /bypassState = bypass/, "toggleBypass 须按 hub 回执更新 bypassState");
  // 设置页：进入查询+卡片+分段开关
  assert.match(androidSettings, /vm\.refreshBypass\(\)/, "进入设置页须触发查询");
  assert.match(androidSettings, /S\.bypassSection/, "区段标题走 i18n");
  assert.match(androidSettings, /S\.bypassDesc/, "描述走 i18n");
  assert.match(androidSettings, /vm\.bypassState == true/, "on 档 active 态按 bypassState");
  assert.match(androidSettings, /vm\.bypassState == false/, "off 档 active 态按 bypassState");
  assert.match(androidSettings, /vm\.toggleBypass\("on"\)/, "on 按钮显式档位");
  assert.match(androidSettings, /vm\.toggleBypass\("off"\)/, "off 按钮显式档位");
  // i18n：接口+中英三处齐备，文案与桌面逐字同构
  for (const key of ["bypassSection", "bypassDesc", "onLabel", "offLabel"]) {
    const decl = new RegExp(`val ${key}: String`);
    const zh = new RegExp(`override val ${key} = `);
    assert.ok(decl.test(androidStrings), `Strings 接口缺 ${key}`);
    assert.ok((androidStrings.match(new RegExp(`override val ${key} =`, "g")) ?? []).length >= 2, `${key} 须中英双语覆盖`);
  }
  assert.ok(androidStrings.includes('"权限绕过"'), "zh bypassSection 与桌面逐字一致");
  assert.ok(androidStrings.includes('"开启后自动审批工具调用请求"'), "zh bypassDesc 与桌面逐字一致");
  assert.ok(androidStrings.includes('"Permission bypass"'), "en bypassSection 与桌面逐字一致");
  assert.ok(androidStrings.includes('"Auto-approve tool call requests when enabled"'), "en bypassDesc 与桌面逐字一致");
  // 设置页不硬编码单语言文案：bypass 卡片标题/描述必须走 S 引用（上面已钉），
  // 负向断言卡片区域无字面量直写
  const cardStart = androidSettings.indexOf("S.bypassSection");
  if (cardStart > 0) {
    const region = androidSettings.slice(cardStart, cardStart + 1200);
    assert.ok(!region.includes('"权限绕过"') && !region.includes('"Permission bypass"'), "设置页 bypass 区不得硬编码文案");
  }
});
