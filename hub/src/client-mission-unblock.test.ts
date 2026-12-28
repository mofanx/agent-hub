import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const desktopPanel = readFileSync(new URL("../../desktop/src/screens/MissionPanel.tsx", import.meta.url), "utf8");
const desktopStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
const desktopTypes = readFileSync(new URL("../../desktop/src/hub/types.ts", import.meta.url), "utf8");
const desktopStrings = readFileSync(new URL("../../desktop/src/hub/strings.ts", import.meta.url), "utf8");
const androidPanel = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/MissionPanel.kt", import.meta.url), "utf8");
const androidVm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
const androidStrings = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/Strings.kt", import.meta.url), "utf8");
const androidChat = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/ChatScreen.kt", import.meta.url), "utf8");

test("desktop mission draft card is pure display linked to hub-materialized mission", () => {
  const card = desktopPanel.slice(desktopPanel.indexOf("function MissionDraftCard("));
  // 客户端物化守卫链整体移除：hub 在条目定稿时物化（mission-materializer.ts），卡片只展示
  for (const gone of [/useEffect/, /5 \* 60_000/, /freshDraft/, /staleDraft/, /attemptedRef/, /\bactionable\b/, /historySearchContext/, /createMission/, /promoteMission/, /missionChecked/]) {
    assert.doesNotMatch(card, gone, `卡片不再含客户端物化逻辑: ${gone}`);
  }
  assert.doesNotMatch(desktopStore, /createMission: async|promoteMission: async/, "store 创建/升级封装随客户端物化移除");
  // 已物化工单按 sourceId 关联并直链；占用如实指向占用工单
  assert.match(card, /sourceMission/);
  assert.match(card, /store\.missions\.find/);
  assert.match(card, /store\.openMission/);
  // 旧交互（创建/启动现有/关旧新建/关闭重创建链）彻底移除
  assert.doesNotMatch(desktopPanel, /missionStartExisting|missionCloseOldAndCreate|missionCreateAndStart|missionDismissDraft/);
  assert.doesNotMatch(desktopPanel, /close-recreate|sourceOverride/);
  assert.match(desktopTypes, /alreadyExists\?: boolean/);
  assert.match(desktopStore, /alreadyExists: o\.alreadyExists === true/);
});

test("desktop mission cleanup panel can close individual and all non-terminal missions", () => {
  assert.match(desktopStore, /closeAllMissions/);
  assert.match(desktopStore, /mission\.closeAll/);
  assert.match(desktopPanel, /MissionCleanupSection/);
  assert.match(desktopPanel, /missionCloseAll/);
  assert.match(desktopPanel, /missionClose/);
  for (const key of ["missionClose", "missionCloseAll", "missionCloseAllConfirm", "missionAlreadyExists"]) {
    assert.match(desktopStrings, new RegExp(`${key}: string`));
    assert.match(desktopStrings, new RegExp(`${key}: "`));
  }
});

test("android mission draft card is pure display linked to hub-materialized mission", () => {
  const cardStart = androidPanel.indexOf("private fun MissionDraftCard(");
  const cardEnd = androidPanel.indexOf("\n// ----", cardStart);
  const card = androidPanel.slice(cardStart, cardEnd > 0 ? cardEnd : undefined);
  // 客户端物化守卫链整体移除：hub 在条目定稿时物化（mission-materializer.ts），卡片只展示
  for (const gone of [/LaunchedEffect/, /5 \* 60_000/, /browseContext/, /pendingAnchorKey/, /\battempted\b/, /\bactionable\b/, /\bfresh\b/, /createMission/, /promoteMission/, /missionChecked/]) {
    assert.doesNotMatch(card, gone, `卡片不再含客户端物化逻辑: ${gone}`);
  }
  assert.doesNotMatch(androidVm, /pendingAnchorKey/, "VM 锚定意图标记随客户端物化一并移除");
  assert.doesNotMatch(androidChat, /latestMissionDraft|actionable/, "ChatScreen 不再计算最新草稿锚/actionable");
  // 分块去重仍保留：渲染门控用行级 content（一条逻辑消息拆多行时仅含围栏行渲染卡）
  assert.match(androidChat, /if \(!item\.isUser && item\.content\.contains/);
  // 完整合同可展开查看（诚实化：goal/criteria/scope/constraints/owner/retries 全字段）
  assert.match(card, /expanded/);
  for (const key of ["missionCriteriaShort", "missionScope", "missionConstraints", "missionOwner", "missionAutoRetries", "missionExpand", "missionCollapse"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `展开区引用 ${key}`);
  }
  // 已物化工单按 sourceId（history:<rowId>:<i>，与 hub materializer 确定性键同构）关联并直链
  assert.match(card, /sourceMission/);
  assert.match(card, /vm\.missions\.firstOrNull/);
  assert.match(card, /vm\.openMission/);
  // 诚实状态分支：占用未创建 / 未物化原因见时间线 system 条目（缺必填项不渲染，无视觉残留）
  for (const key of ["missionDraftRoomActive", "missionAutoFailed", "missionAutoStarted", "missionAutoCreating"]) {
    assert.match(card, new RegExp(`S\\.${key}`), `状态分支引用 ${key}`);
  }
  // 旧交互（创建/启动现有/关旧新建/关闭重创建链/编辑字段）彻底移除
  assert.doesNotMatch(androidPanel, /missionStartExisting|missionCloseOldAndCreate|missionCreateAndStart|missionDismissDraft/);
  assert.doesNotMatch(androidPanel, /close-recreate|sourceOverride/);
  assert.doesNotMatch(androidPanel, /missionCloseOldFailed|missionCreateAfterCloseFailed/);
  assert.doesNotMatch(androidPanel, /OutlinedTextField\(value = goal/);
  assert.match(androidVm, /alreadyExists/);
});

test("android mission cleanup panel can close individual and all non-terminal missions", () => {
  assert.match(androidVm, /closeAllMissions/);
  assert.match(androidVm, /mission\.closeAll/);
  assert.match(androidPanel, /MissionCleanupSection/);
  assert.match(androidPanel, /missionCloseAll/);
  for (const key of ["missionClose", "missionCloseAll", "missionCloseAllConfirm", "missionAlreadyExists", "missionAutoCard", "missionAutoFailed", "missionDraftRoomActive", "missionCollapse", "missionConstraints", "missionOpenTitle"]) {
    assert.match(androidStrings, new RegExp(`val ${key}: String`));
    assert.match(androidStrings, new RegExp(`override val ${key} =`));
  }
  // stale 概念随客户端物化移除（无超窗即无"历史草稿"态）
  assert.doesNotMatch(androidStrings, /missionDraftStale/);
});

test("hub mission draft guidance uses zero-click semantics without stale confirm/auto wording", () => {
  const roomSrc = readFileSync(new URL("./room.ts", import.meta.url), "utf8");
  assert.match(roomSrc, /回复定稿时立即创建并启动执行/);
  assert.match(roomSrc, /输出即执行/);
  assert.match(roomSrc, /先别做/);
  assert.doesNotMatch(roomSrc, /可编辑确认卡/);
  assert.doesNotMatch(roomSrc, /由用户点击创建/);
  assert.doesNotMatch(roomSrc, /MISSION_DRAFT_GUIDE_AUTO/);
  assert.doesNotMatch(roomSrc, /一步创建并启动/);
  // 已绑活跃工单会话整体摘除引导（占用下起草必空转），且引导按本轮工单意图门控
  assert.match(roomSrc, /hasBoundMission\?\.\(sessionId\)\) return ""/);
  assert.match(roomSrc, /missionDraftIntent\(text\)/);
});

test("goal 会话内控制面：/goal 仅会话侧消费，提示走双端可渲染的稳定标记", () => {
  const indexSrc = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const slashSrc = readFileSync(new URL("./slash.ts", import.meta.url), "utf8");
  // 房间侧 /goal 必须继续透传给 agent（原生 goal 命令），不能进 HUB_SLASH_COMMANDS
  assert.doesNotMatch(slashSrc, /HUB_SLASH_COMMANDS = new Set\(\[[^\]]*"goal"/);
  assert.match(slashSrc, /SESSION_GOAL_SLASH/);
  assert.match(indexSrc, /slash\.command === SESSION_GOAL_SLASH/);
  assert.match(indexSrc, /async function handleSessionGoalSlash/);
  // 稳定标记：客户端按 key 双语渲染，不在 hub 侧硬编码单语文案
  for (const tag of ["[session.goal:none]", "[session.goal:stopped]", "[session.goal:status|", "[session.goal:updated|"]) {
    assert.ok(indexSrc.includes(tag), `缺少标记 ${tag}`);
  }
  for (const file of ["../../desktop/src/screens/ChatScreen.tsx", "../../android/app/src/main/java/com/agenthub/ui/ChatScreen.kt"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.ok(src.includes("[session.goal:none]"), `${file} 缺少标记映射`);
  }
  // 双端中英字典 key 齐全
  for (const file of ["../../desktop/src/hub/strings.ts", "../../android/app/src/main/java/com/agenthub/ui/Strings.kt"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const key of ["goalNoticeNone", "goalNoticeStatus", "goalNoticeUpdated", "goalNoticeStopped"]) {
      assert.ok((src.match(new RegExp(key, "g")) ?? []).length >= 3, `${file} 的 ${key} 需覆盖类型+中英`);
    }
  }
});

test("cwd 一致性：本地 agent 进程按 connection.cwd 派生目录，会话 cwd 差异由事实注入补齐", () => {
  const indexSrc = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  // spawn 层：本地连接显式 cwd 时派生 def 副本，不改静态 AGENT_DEFS
  assert.match(indexSrc, /connection\.cwd \? \{ \.\.\.def, cwd: connection\.cwd \} : def/);
  // session.create 保持会话级 cwd 优先（跨后端一致），不再降级到连接 cwd
  assert.match(indexSrc, /const cwd = String\(req\.params\?\.cwd \?\? connection\.cwd \?\? role\?\.cwd \?\? ""\)/);
  // 忽略 session/new.cwd 的后端：会话 cwd 与进程 cwd 不同时注入一句工作目录事实
  assert.match(indexSrc, /Session working directory/);
  assert.match(indexSrc, /cwdFact/);
  // 仅对忽略 session cwd 的后端（codebuddy）注入，且进程 cwd 按真实 spawn 优先级计算
  assert.ok(indexSrc.includes('const ignoresSessionCwd = agentType === "codebuddy"'));
  assert.ok(indexSrc.includes("const agentCwd = connection?.cwd ?? AGENT_DEFS[agentType]?.cwd ?? process.cwd()"));
});

test("gateway 多实例：单元名按 (hubId, gatewayKey) 派生，down 按前缀批量停，gateways 列表集中", () => {
  const daemon = readFileSync(new URL("../../deploy/gateway/src/daemon.ts", import.meta.url), "utf8");
  const cli = readFileSync(new URL("../../deploy/gateway/src/cli.ts", import.meta.url), "utf8");
  assert.ok(daemon.includes('gatewayKey(options.to'), "单元名按 gatewayKey 派生");
  assert.match(daemon, /export function gatewayKey\(to: string\): string/);
  assert.ok(daemon.includes('readdirSync(serviceDir)') && daemon.includes('.startsWith('), "down 需按前缀批量停");
  assert.match(daemon, /export function readGateways/, "集中网关列表");
  assert.match(daemon, /export async function installAllUps/);
  assert.match(cli, /install up-all/);
  assert.match(cli, /command === 'gateways'/);
});

test("gateway /resolve：按 publicToken 反查 hubId，走 Header 且失败限流", () => {
  const server = readFileSync(new URL("../../deploy/gateway/src/server.ts", import.meta.url), "utf8");
  assert.ok(server.includes("parts[0] === 'resolve'"), "需有 /resolve 分支");
  assert.ok(server.includes("req.headers['x-public-token']"), "token 走 Header 不进 URL");
  assert.ok(server.includes("st.publicToken === pub"), "按 publicToken 反查");
  assert.ok(server.includes("checkRateLimit(ip, limits, true)"), "失败计入限流防枚举");
});

test("客户端 2 字段接入：/resolve 补 hubId + 连续失败自动故障转移（双端同构）", () => {
  const gwResolver = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/GatewayResolver.kt", import.meta.url), "utf8");
  const vm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
  const gwHubClient = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/HubClient.kt", import.meta.url), "utf8");
  const dtTransport = readFileSync(new URL("../../desktop/src/hub/tauri-ws-transport.ts", import.meta.url), "utf8");
  const dtStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
  const dtClient = readFileSync(new URL("../../desktop/src/hub/client.ts", import.meta.url), "utf8");
  // resolve 走 Header、有缓存
  assert.ok(gwResolver.includes('header("X-Public-Token", publicToken)'), "Android resolve 走 Header");
  assert.ok(gwResolver.includes("ConcurrentHashMap"), "Android resolve 缓存");
  assert.ok(dtTransport.includes('"X-Public-Token": publicToken'), "Desktop resolve 走 Header");
  assert.ok(dtTransport.includes("resolveCache"), "Desktop resolve 缓存");
  // buildWsUrl / connect 接入
  assert.ok(vm.includes("GatewayResolver.resolve(address, publicToken)"), "Android buildWsUrl 接入 resolve");
  assert.ok(dtStore.includes("await resolveGateway(address, publicToken!)"), "Desktop connect 接入 resolve");
  // 故障转移
  assert.ok(gwHubClient.includes("onExhausted"), "Android exhaust 回调");
  assert.ok(vm.includes("client.onExhausted"), "Android 注入故障转移");
  assert.ok(dtClient.includes("onExhausted"), "Desktop exhaust 回调");
  assert.ok(dtStore.includes("failoverGateway(address, publicToken!)"), "Desktop 注入故障转移");
});

test("Hub 侧 gateway 配置：RPC 增删 + meta 持久化 + 广播/单点下发", () => {
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const cfg = readFileSync(new URL("./gateway-config.ts", import.meta.url), "utf8");
  const sub = readFileSync(new URL("./subscribe.ts", import.meta.url), "utf8");
  assert.match(index, /case "gateway.config.add"/);
  assert.match(index, /case "gateway.config.remove"/);
  assert.match(index, /case "gateway.config.list"/);
  assert.match(index, /publishGatewayConfigs\(\)/);
  assert.match(index, /send\(ws, \{ method: GATEWAY_CONFIG_EVENT/, "新连接单点下发");
  assert.match(index, /publicGatewayConfigs\(gatewayConfigs\)/, "广播/下发剥离 gatewayToken");
  assert.ok(!index.includes("params: { gateways: gatewayConfigs }"), "不得原样广播含 gatewayToken 的完整配置");
  assert.match(cfg, /GATEWAY_CONFIG_META_KEY/);
  assert.match(cfg, /publicGatewayConfigs/);
  assert.match(sub, /"gateway\.config"/, "global 白名单放行");
});

test("agent 组：按 gateway.config 自持多实例，客户端加完自动应用", () => {
  const group = readFileSync(new URL("../../deploy/gateway/src/agent-group.ts", import.meta.url), "utf8");
  const agent = readFileSync(new URL("../../deploy/gateway/src/agent.ts", import.meta.url), "utf8");
  const cli = readFileSync(new URL("../../deploy/gateway/src/cli.ts", import.meta.url), "utf8");
  assert.ok(group.includes("gateway.config"), "需处理 Hub 下发广播");
  assert.ok(group.includes("gateway.config.list"), "需主动查列表防竞态");
  assert.ok(group.includes("startAgent("), "按列表派生实例");
  assert.ok(group.includes("inst.stop()"), "移除 gateway 时停实例");
  assert.ok(agent.includes("stop: () => void"), "startAgent 需可停止");
  assert.ok(agent.includes("SECRETS.push(t)"), "多实例脱敏累加不覆盖");
  assert.ok(cli.includes("startAgentGroup("), "CLI up 走组协调器");
});

test("客户端 Gateway 服务配置：配置界面调 gateway.register，返回一对独立凭证落档案", () => {
  const dtStore = readFileSync(new URL("../../desktop/src/hub/store.ts", import.meta.url), "utf8");
  const dtScreen = readFileSync(new URL("../../desktop/src/screens/SettingsScreen.tsx", import.meta.url), "utf8");
  assert.ok(dtStore.includes('"gateway.register"'), "Desktop 调 gateway.register");
  assert.ok(dtStore.includes("registerGateway"), "Desktop store 动作");
  assert.ok(dtScreen.includes("GatewayConfigCard"), "Desktop 配置界面");
  assert.ok(dtScreen.includes("store.upsertProfile(r.publicUrl") && dtScreen.includes("store.connect(r.publicUrl"), "返回的一对落档案并连接");
});

test("慢客户端缓冲积压：软上限内停止灌入，2x 时 terminate 回收（不拖慢全局 RPC）", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(src.includes("bufferStall") && src.includes("terminating stuck client"), "缓冲停滞检测 terminate");
  assert.match(src, /response buffer stalled; terminating stuck client/);
  assert.ok(src.includes("dropping ${event.method}"), "软上限内停止灌入其它事件");
  assert.ok(src.includes("BUFFER_CRITICAL_METHODS"), "关键状态事件白名单保留");
  assert.ok(src.includes("BUFFER_PROGRESS_BYTES"), "低水位进展判定");
  assert.ok(src.includes("idle buffer stalled; terminating stuck client"), "空闲积压连接周期巡检回收");
  assert.doesNotMatch(src, /WS_BUFFER_LIMIT \* 4/, "旧 4x=32MB 永不到达阈值应移除");
});

test("启动恢复：缓冲治理声明先于 restoreRuntime，避免 importRuntime 同步广播触发 TDZ", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const restoreAt = src.indexOf("const restoreRuntime = savedRuntime");
  assert.ok(restoreAt > 0, "存在顶层 restoreRuntime");
  for (const decl of [
    "const WS_BUFFER_LIMIT",
    "const BUFFER_CRITICAL_METHODS",
    "const clientSubs",
    "const bufferStall",
    "const BUFFER_STALL_MS",
  ]) {
    const at = src.indexOf(decl);
    assert.ok(at > 0, `存在声明 ${decl}`);
    assert.ok(at < restoreAt, `${decl} 必须在 restoreRuntime 之前初始化`);
  }
});

test("限流不误伤内部 control 注册：control 通道豁免连接计数、限流码不 FATAL 退出", () => {
  const server = readFileSync(new URL("../../deploy/gateway/src/server.ts", import.meta.url), "utf8");
  const agent = readFileSync(new URL("../../deploy/gateway/src/agent.ts", import.meta.url), "utf8");
  assert.ok(server.includes("skipConnectionCount"), "control 通道豁免连接计数");
  assert.ok(server.includes("isControl = parts[0] === 'control'"), "识别 control 通道");
  assert.ok(server.includes("r.failures > 5"), "失败防爆破保留");
  assert.ok(agent.includes("rate limited/i.test(reasonText)"), "限流按瞬态重连而非 exit");
});

test("gateway 注册分配：/control/ 用各自 GATEWAY_TOKEN，publicToken 由 gateway 侧独立分配", () => {
  const server = readFileSync(new URL("../../deploy/gateway/src/server.ts", import.meta.url), "utf8");
  assert.ok(server.includes("gatewayAuth !== gatewayToken"), "每个 gateway 用自己的凭证校验");
  assert.ok(server.includes("providedPublicToken || generateToken()"), "publicToken 由 gateway 侧分配");
  assert.ok(server.includes("type: 'registered'") && server.includes("publicToken"), "注册回带独立 token");
  assert.ok(server.includes("publicUrl = `${scheme}://${host}/hub/${hubId}`"), "回带独立地址");
});

test("gateway.register：Hub 侧用部署凭证注册、返回独立地址/token、connectInfo 下发多个接入码", () => {
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const connect = readFileSync(new URL("./connect.ts", import.meta.url), "utf8");
  assert.match(index, /case "gateway.register"/);
  assert.match(index, /function registerGateway/);
  assert.ok(index.includes("Authorization: `Bearer ${gatewayToken}`"), "注册走 Bearer Header");
  assert.ok(index.includes('if (!SAFE_URL.test(url)) throw new Error("invalid gateway url")'), "握手前校验 gateway url");
  assert.ok(index.includes('if (!SAFE_TOKEN.test(gatewayToken)) throw new Error("invalid gateway token")'), "握手前校验 gateway token");
  assert.ok(index.includes("registerOrReuseGateway"), "gateway.register 走复用/新建决策");
  assert.ok(index.includes("() => gatewayConfigs"), "gateway.register 读取最新配置避免并发快照覆盖");
  assert.ok(index.includes("if (!result.reused && entry)"), "复用命中不回写配置");
  assert.ok(index.includes("gatewayConfigs = addGatewayConfig(before, entry)"), "新建仅将新 entry 应用到最新配置");
  assert.match(index, /return result;/, "只回显独立一组（publicUrl/publicToken）");
  assert.ok(connect.includes("listGatewayInfos()"), "接入点多值");
  assert.ok(connect.includes("gateways: gwUris"), "下发多个接入码");
  assert.ok(connect.includes("gateway: gwUris[0]"), "旧单值兼容");
});

test("agent 组按配置项各自凭证派生，去掉共用 fallback", () => {
  const group = readFileSync(new URL("../../deploy/gateway/src/agent-group.ts", import.meta.url), "utf8");
  assert.ok(group.includes("hubId: entry.hubId"), "用配置项自己的 hubId");
  assert.ok(group.includes("gatewayToken: entry.gatewayToken"), "用配置项自己的 gatewayToken");
  assert.ok(group.includes("publicToken: entry.publicToken"), "用配置项自己的 publicToken");
  assert.ok(group.includes("if (!gatewayToken || !hubId) continue"), "旧形态无凭证则跳过（publicToken 可回落自动生成）");
  assert.ok(group.includes("isolateFatal: true"), "组模式单实例 FATAL 不退出整个组");
  assert.ok(group.includes("readPrivateConfigs"), "部署层凭证从本机私有配置读取");
  assert.doesNotMatch(group, /fallbackToken/, "不再有共用凭证 fallback");
});

test("双端 Gateway 服务配置界面：两字段 + 复用/新建 + 返回一对独立凭证落档案（i18n 中英齐备）", () => {
  const dtScreen = readFileSync(new URL("../../desktop/src/screens/SettingsScreen.tsx", import.meta.url), "utf8");
  const dtStrings = readFileSync(new URL("../../desktop/src/hub/strings.ts", import.meta.url), "utf8");
  const gwProfile = readFileSync(new URL("../../desktop/src/hub/gateway-profile.ts", import.meta.url), "utf8");
  const gwConfig = readFileSync(new URL("./gateway-config.ts", import.meta.url), "utf8");
  const vm = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ChatViewModel.kt", import.meta.url), "utf8");
  const andScreen = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/SettingsScreen.kt", import.meta.url), "utf8");
  const andStrings = readFileSync(new URL("../../android/app/src/main/java/com/agenthub/ui/Strings.kt", import.meta.url), "utf8");
  assert.ok(dtScreen.includes("GatewayConfigCard") && dtScreen.includes("S.gwServiceUrl") && dtScreen.includes("S.gwServiceToken"));
  assert.ok(dtScreen.includes("store.upsertProfile(r.publicUrl") && dtScreen.includes("store.connect(r.publicUrl"), "Desktop 返回一对落档案并连接");
  assert.ok(gwProfile.includes('GatewayRegisterMode = "reuse" | "new"') && gwProfile.includes("mode"), "Desktop mode 契约 reuse|new");
  assert.match(gwConfig, /function parseGatewayRegisterMode/, "Hub 侧解析 reuse|new");
  assert.ok(vm.includes('hubCall("gateway.register"'), "Android 调 gateway.register");
  assert.ok(vm.includes('suspend fun registerGateway(url: String, gatewayToken: String, mode: String = "reuse")'), "Android registerGateway 支持 mode 默认 reuse");
  assert.ok(vm.includes('put("mode", registerMode)'), "Android gateway.register 透传 mode");
  assert.ok(vm.includes("upsertProfile(null"), "Android 落档案");
  assert.ok(andScreen.includes("GatewayConfigCard") && andScreen.includes("S.gwServiceUrl") && andScreen.includes("S.gwServiceToken"));
  assert.ok(andScreen.includes('var mode by remember { mutableStateOf("reuse") }'), "Android 默认复用");
  assert.ok(andScreen.includes("S.gwModeLabel") && andScreen.includes("S.gwModeReuse") && andScreen.includes("S.gwModeNew"), "Android 分段选择接线");
  assert.ok(andScreen.includes("S.gwModeReuseDesc") && andScreen.includes("S.gwModeNewDesc"), "Android 模式说明接线");
  assert.ok(andScreen.includes("vm.registerGateway(url.trim(), token.trim(), selectedMode)"), "Android 显式传 mode");
  assert.ok(vm.includes("GatewayRegisterResult") && vm.includes("hubIdentity"), "Android 解析 reused/hubIdentity");
  assert.ok(vm.includes("normalizeGatewayRoot") && vm.includes("p.hubIdentity == resolvedIdentity"), "Android 按根地址+hubIdentity 安全归并");
  assert.ok(
    vm.includes('val path = m.groupValues[3].trimEnd(\'/\').replace(Regex("/hub/[^/]+$"), "")'),
    "Android 根地址先去路径尾斜杠再移除 /hub/<hubId>",
  );
  assert.ok(
    vm.includes("var replacedCurrent = false") &&
      vm.includes("if (connectNow || replacedCurrent)") &&
      !vm.includes("if (replacedCurrent) currentProfile = newProfile"),
    "Android replacedCurrent 不再只改 currentProfile",
  );
  assert.ok(
    vm.includes("if (replacedCurrent) {") &&
      vm.includes("hub.disconnect()") &&
      vm.includes("connect(address, token, publicToken, newProfile.name)"),
    "Android 替换当前档案时断开旧 live hub 并自动连接新档案",
  );
  assert.ok(andScreen.includes("r.reused") && andScreen.includes("S.gwConfigOkReused") && andScreen.includes("S.gwConfigOkNew"), "Android reused 反馈");
  assert.ok(dtScreen.includes("r.hubIdentity") && dtScreen.includes("S.gwConfigOkReused") && dtScreen.includes("S.gwConfigOkNew"), "Desktop reused/hubIdentity 接线");
  for (const key of ["gwConfigSection", "gwServiceToken", "gwConfigApply", "gwConfigOk", "gwConfigFail",
    "gwModeLabel", "gwModeReuse", "gwModeNew", "gwModeReuseDesc", "gwModeNewDesc", "gwConfigOkReused", "gwConfigOkNew"]) {
    assert.ok((dtStrings.match(new RegExp(key, "g")) ?? []).length >= 3, `desktop ${key} 类型+中英`);
    assert.ok((andStrings.match(new RegExp(key, "g")) ?? []).length >= 3, `android ${key} 类型+中英`);
  }
});

test("agent 组离线兜底：up --to 缺省 PUBLIC_TOKEN 仍可启动、空配置仅在 configured 时停止", () => {
  const group = readFileSync(new URL("../../deploy/gateway/src/agent-group.ts", import.meta.url), "utf8");
  assert.ok(group.includes("const initialRaw = opts.to"), "`up --to` 单 gateway 兼容补齐");
  assert.ok(group.includes("hubId: opts.hubId, publicToken: opts.publicToken ?? ''"), "兜底缺省 publicToken 由 startAgent 生成持久化");
  assert.ok(group.includes("apply(target, configured)"), "按 configured 语义处理空列表");
  assert.ok(group.includes("priv.configured"), "私有配置携带 configured 标记");
});
