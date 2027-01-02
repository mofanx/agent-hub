# t3 设计提案：释放 AI↔AI 协作的编排改进 + 面向非技术用户的「需求→产品」落地体验

> 性质：只读调研与设计（本文件不改动任何业务代码）。
> 基线：`hub/src` @ `32724e4`（2027-01-02 调研）。文中 `文件:行号` 均为该基线上的实测行号，供复核；若 t1/t2 并行改动了同文件，行号可能漂移，以函数名为准。
> 范围：群聊编排（mention / conductor / roundrobin / parallel / pipeline / debate / auto / self、flow 状态、回合治理、process 卡与 artifact 捕获）+ 非技术用户落地体验。

---

## 0. 结论先行

1. **当前编排能力被切成四套状态机**：只有 `conductor` 是持久化、可恢复、带证据/复核/求助/验收的完整引擎（`conductor.ts` 的 `Flow` + `serializeFlow/import` + `resumeFlows`）；`parallel` / `pipeline` / `debate` 是只存在于内存的轻量快照（`room-modes.ts:336-338`），重启即丢，且 flow 视图里 `artifacts` 恒为空数组、无复核/重试/等待原因，绑定到它们的工单会被 `mission.syncFlow` 判 `flow-lost` 关闭（`mission.ts:946`）。**这是「AI↔AI 协作释放」最大的结构性天花板。**
2. **模式是「一条消息定一次」的静态选择**（`room-modes.ts:2935` `handleAuto`），没有随阶段（规划/执行/复核/交付）切换策略的能力；`subMode` 只是展示徽标。
3. **AI↔AI 通道窄且单向**：只有 conductor 内的 `HelpExchange` 一问一答（`conductor.ts:174`、`prompts.ts:216`），无任务移交（handoff）、无 worker 主动请复核、无协商轮次预算；独立复核只由 host 在特定条件注入一次（`conductor.ts:2587` `maybeInjectPeerReview`）。
4. **失败不重规划、不换人**：依赖失败被传播为 failed（`conductor.ts:2326` `scheduleTasks`），要么交还用户（`handbackFlowToUser` `conductor.ts:1023`），要么被汇总；唯一的再规划路径是主持人 review 输出 `continue`（`handleReview` `conductor.ts:2687`）。
5. **非技术用户当前主要靠一条关键词元指令 + agent 自由文本输出 ```` ```mission ```` 块**（`room.ts:437` `MISSION_DRAFT_GUIDE`、`prompts.ts:29` `missionDraftIntent`、`mission-materializer.ts:25` `extractMissionBlocks`），并且**合法块一旦输出就立即创建并启动工单**（`createAuto` 默认 start，`mission.ts:1213`）。缺确认、缺可编辑草稿、缺结构化问题卡。
6. **等待不可解释、验收不可核对**：flow 快照只有裸 `waitingFor`（`conductor.ts:293/306`），没有「在等谁/为什么/下一步」；工单 `output` 是任务行拼接（`summarizeFlow` `mission.ts` 尾部），验收标准与证据没有逐条对照。

据此给出两套方案与优先级：

- **方案 A（编排形式与逻辑，A1–A6）**：单一编排内核（模式→任务图编译）、阶段自适应剧本、协作总线（ask/review/handoff）、失败分流与自动重规划、结构化协作板、可解释等待与协作指标。
- **方案 B（非技术用户落地，B1–B6）**：三步引导入口 + 一句话草稿（默认草稿确认）、零配置自动拆解派工、任务看板与一句话状态、按验收标准的交付摘要卡、四个明确的人工介入闸门、渐进披露。
- **P0 最小改动 4 项**（可在 1–3 天内、单文件级落地，不依赖 t1/t2），见 §4。

---

## 1. 现状基线（代码事实）

### 1.1 编排入口与模式

| 事实 | 位置 |
|---|---|
| 模式常量 `RoomMode`（定义于 `room.ts:18`）及路由：`mention/roundrobin/parallel/pipeline/conductor/debate/auto` + 运行时 `self/deciding` | `room.ts:18-26`、`room-modes.ts:185` |
| 模式分发：`executeMode` 单一 switch | `room-modes.ts:2268` |
| mention 只向被 @ 成员派发（分段任务 `splitMentionTasks`） | `room-modes.ts:2342` |
| conductor 启动：接收 `params.tasks` / JSON 规划块 / `/task` DSL 三种输入，先做文件重叠合并 | `room-modes.ts:2429`、`mergeFileOverlappingTasks:145` |
| roundrobin 按 `room.roundRobinIndex` 轮转，跳过忙碌成员 | `room-modes.ts:2508` |
| parallel / pipeline / debate 各自独立内存 flow（`ParallelFlow`/`PipelineFlow`/`DebateFlow`） | `room-modes.ts:198/225/253`（类型）、`336-338`（Map） |
| auto：续跑/批准执行 → 直接 conductor；有 @ → mention；否则先规则快路径（explicit/fastRoute）再 decision-model（shadow/enforce），失败 fail-open 走主持人决策回合 | `room-modes.ts:2935-3050` |
| 子模式（conductor/parallel/…/deciding）仅作为展示徽标，`roomSubMode` | `room-modes.ts:2217/2222` |
| 统一 flow 快照视图 `getFlow`：conductor 优先，否则 parallel/pipeline/debate 派生 | `room-modes.ts:1186-1200` |

### 1.2 Conductor 引擎

| 事实 | 位置 |
|---|---|
| 相位：`planning → awaiting-input → working → reviewing → summarizing → awaiting-retry → done` | `conductor.ts:82` |
| `Flow` 字段：tasks(Map)、results、acceptanceCriteria、rounds/maxRounds、maxIterations、supplements、help、clarification、artifactContext、missionId、contractLocked、replanning、challengeTaskId、planFormatRetries 等 | `conductor.ts:223-270` |
| `FlowTask`：id/sessionId/task/dependsOn/files/status(pending/running/done/failed)/iteration/retries/helpRounds/waitingForHelp/verifications/backendRuns/automaticCheck/dispatchedAt/finishedAt | `conductor.ts:191-220` |
| 工具调用捕获（backendRuns）与自动检查（bubblewrap 隔离执行） | `observeToolUpdate:804`、`maybeIsolatedCheck:906` |
| 规划 prompt / 派工 prompt / 求助 prompt / 复核 prompt / 汇总 prompt | `prompts.ts:87/161/216/276/339` |
| 调度：只派发 `runnableTasks`（依赖已 done），文件范围重叠合并/冲突判定，busy 排队 | `conductor.ts:2326`、`2277/2287` |
| 依赖失败传播：failed 的下游全部标 failed | `conductor.ts:2360-2395` |
| 独立复核注入：仅当存在「非主持人且未参与任何任务」的成员时注入一次 `peer-review` 任务 | `conductor.ts:2587` |
| 验收 review 决定：`complete` → summarize；`continue` → 追加任务 | `handleReview:2687`、`appendTasks:2547` |
| 求助往返：`HelpExchange { from, to(成员或 "user"), question, context, answer, dispatched }`，任务挂 `waitingForHelp` | `conductor.ts:174-188`、`1888-2040` |
| 用户澄清：`clarification { id, questions }` + `pendingClarification/answerClarification` | `conductor.ts:1831-1856` |
| 交还用户：`handbackFlowToUser` 复用 `awaiting-retry` + `waitingFor=user` | `conductor.ts:1023`、`1248` |
| 持久化：`serializeFlow` / `export` / `import` + 启动 `resumeFlows` | `conductor.ts:2957/3037/3045/2845`、`index.ts:809/4509/4651` |
| 重试链：单任务派发失败最多 3 次，10 分钟窗口累计 8 次 → 交还用户 | `conductor.ts:326-334`、`noteDispatchFailure:1049` |

### 1.3 跨 agent 上下文与共享记忆

| 事实 | 位置 |
|---|---|
| prompt 统一由 `buildPrompt` 组装：房间头 + 其他成员 + 角色卡 + 黑板（最近 `BLACKBOARD_LIMIT` 条 note）+ 长期记忆 + 产物摘要 + `#file` 引用读文件 + 引用消息 + 用户消息 | `room.ts:1900-1995` |
| 黑板条目类型仅 `note`（默认）/`topic`（open/resolved），`note` 全量注入、按时间截断 | `room.ts:214-226`、`1916-1925` |
| 未结话题注入规划/验收 prompt（`openTopicsSection`） | `prompts.ts:75`、`conductor.ts:1454` |
| 编排过程条目不进普通黑板摘要（只有 note 类） | `room.ts:1917` |
| 编排卡快照白名单（剔大体积字段） | `flow-card.ts:41` `toCardSnapshot` |
| 客户端 message 的 flow 态判定（none/active/terminal/restart/deciding） | `client-messages.ts:5` |

### 1.4 工单（Mission）与非技术入口

| 事实 | 位置 |
|---|---|
| 状态机：`draft → active → review/closed`（`closed` 区分 accepted / stopped / failed 由 `reasonCode`） | `mission.ts:26`、`123` |
| 合同字段：goal / acceptanceCriteria(必填非空) / scope / constraints / ownerSessionId / maxAutoRetries(0..3) | `mission.ts:44-75`、`validateRecord` |
| 合同 prompt：要求逐条对照验收标准报告证据、不越权外发 | `mission.ts:149-162` |
| 创建即启动：`createAuto` 默认立即 `start`（只有显式 `start:false` 落 draft） | `mission.ts:1213`、`index.ts:2520` |
| 用户入口①：聊天关键词触发元指令 → agent 输出 ```` ```mission ```` JSON 块 → 定稿时 `materializeEntry` 物化并启动 | `room.ts:437`、`prompts.ts:29/37`、`mission-materializer.ts:25/90` |
| 用户入口②：`mission.promote` 把会话升级为单人房 + 绑定工单 | `index.ts:2574` |
| 运行期：`syncFlow` 把 flow 相位映射到工单状态/`reasonCode`（awaiting-input / awaiting-retry / completed / flow-tasks-failed / flow-lost / flow-cancelled） | `mission.ts:933-1023` |
| 自动重试：`awaiting-retry` 且 `retryEligibility` 满分且次数未尽 → 重派失败任务 | `mission.ts:1025-1075`、`340` |
| 人工操作：accept / rework(生成子工单) / supplement（steering）/ retry / stop / delete | `mission.ts:1201/1247/1273`、`index.ts:2543-2570` |
| 证据展示：`MissionEvidence` 逐任务显示 automaticCheck / verifications 字段；桌面/安卓各有 MissionPanel + MissionEvidence | `desktop/src/screens/MissionEvidence.tsx`、`android/.../MissionEvidence.kt` |
| 草稿即执行的风险缓解：仅靠 prompt 里「讲解格式时不要输出完整合法块」与「先别做则不输出块」的文字约束 | `room.ts:438` |

---

## 2. 诊断（问题 → 证据 → 影响）

**D1｜四套状态机能力不对齐 + 重启丢进度（P0 级结构性）**
并行/串行/辩论的 flow 只存在内存（`room-modes.ts:336-338`），视图里 `artifacts: []` 硬编码、无 `acceptanceCriteria`、无 verification / retries / waiting 原因（`parallelFlowView:1206`、`pipelineFlowView:1248`、`debateFlowView:1290`）；`serializeFlow/import` 只覆盖 conductor。Hub 重启后这三个模式的工单进入 `mission.syncFlow`→`flow-lost`（`mission.ts:946`），进度、产物关联、验收证据全部归零。
**影响**：多 agent 协作的「最有产出感」的三种形式反而最脆弱；用户看到的是"跑了一半消失了"。

**D2｜模式一次性选择，无阶段自适应**
`handleAuto` 在消息级选一次模式并 `executeMode`（`room-modes.ts:2952-3060`）；进入后 `subMode` 只更新徽标（`setSubMode:2224`）。规划需要发散（并行/辩论），执行需要单写者与文件排他（conductor 任务图），复核需要独立视角（peer-review），交付需要收敛（summarizer）——但当前一个房间一次只能选其中一种。
**影响**：用户必须事先知道"该选什么模式"；选错后只能停止重来。

**D3｜AI↔AI 通道窄、单向、无预算**
- 只有 conductor flow 内的 `HelpExchange`，且由 worker 发起、一题一答、任务被挂起等回复（`conductor.ts:174/1919`）。
- 无「我认为 B 更合适，移交任务」的 handoff；无「请独立复核我的产出」的主动 review 请求（只能等 host 的 `maybeInjectPeerReview`，且没有"未参与执行的空闲成员"就永远不注入，`conductor.ts:2597-2602`）。
- 无协作轮次上限/环检测：`helpRounds` 字段存在（`conductor.ts:204`）但只是计数。
**影响**：agent 之间的互评、协商、分工再平衡几乎不发生，多数协作退化成"主持人分派 → 各自干活"。

**D4｜失败不分类、不换人、不重规划**
`scheduleTasks` 把失败向下游传播（`conductor.ts:2360-2395`），穷尽 runnable 后 `doneCount>0 && failedCount>0` 直接 summarize 或 `handbackFlowToUser`（`conductor.ts:2398-2425`）。没有「环境/能力不匹配 → 换成员」「瞬时错误 → 延迟重试」「需求歧义 → 生成澄清问题」。唯一再规划路径是 review 的 `continue`。
**影响**：一个成员掉线/缺工具就导致整条子图失败并弹给用户，用户也不懂如何"修"。

**D5｜共享上下文是自由文本，按时间截断**
黑板只有 `note`/`topic`，`note` 全量注入每个 prompt（`room.ts:1916-1925`），按时间保留最近 K 条；决策、接口约定、文件归属、未决问题混杂在自由文本里，`.slice(-BLACKBOARD_LIMIT)` 会把早期关键约定挤掉。依赖任务的产物/结论没有结构化注入到下游任务 prompt（`workerTaskPrompt` 只带任务描述与 artifactContext，`prompts.ts:161`）。
**影响**：长任务里 agent 反复问同一个问题、重复踩同一坑；交叉引用靠 rerun。

**D6｜等待原因不可解释**
flow 只有 `waitingFor`（`"user"` 或 helpId）与 `task.waitingForHelp`（`conductor.ts:293/306/1152-1192`），客户端只能映射出粗粒度文案；不告诉用户"在等谁/等了多久/需要你做什么/下一步预计"。
**影响**：非技术用户最容易在"看起来卡住"时停止等待或乱点取消。

**D7｜工单起草即执行 + 关键词依赖**
元指令只在文本命中 `MISSION_INTENT`（中文动作+目标/工单，或英文 mission/goal 等，`prompts.ts:11-30`）时注入；是否产出合法块完全靠 agent 自律（`room.ts:438` 用「警示」约束它不要输出示例块）。一旦产出合法块立即 `createAuto` 启动（`mission-materializer.ts:90+`、`mission.ts:1213`）。
**影响**：① 说法不落关键词（"帮我把登录页改好并发布"）就不会进入工单路径；② 一句话的模糊需求可能被直接投进执行管线，非技术用户没有确认/编辑的机会；③ 靠 prompt 防误触发是脆弱的（模型可能出于示例目的输出完整块）。

**D8｜验收不可核对**
`mission.output = summarizeFlow(flow)` 只是 `name [status] output` 行的拼接；`acceptanceCriteria` 在验收卡上只是文本清单，没有「逐条 → 满足/未满足 → 证据」的对照；自动检查（automaticCheck）与独立复核结论（verifications）虽然存在，但和验收标准没有绑定关系（`MissionEvidence.tsx` 是逐任务罗列字段）。
**影响**：非技术用户无法一眼回答"我的需求满足了吗？证据在哪？"

**D9｜缺协作效率度量**
没有统计：每 flow 的 rounds / 重试原因分布 / 求助次数 / 复核通过率 / 各阶段耗时 / 验收项覆盖率。改进无从评估（已有先例：decision-model 用 `decisions.ndjson` + `decide-eval.ts` 回放）。

---

## 3. 方案 A：编排形式与逻辑（充分释放 AI↔AI 协作）

### A1（P1）单一编排内核：**模式即任务图编译**

**目标**：消灭四套状态机，让所有协作形式共享同一套 flow 生命周期（相位、等待、证据、复核、重试、恢复、工单绑定、进度卡）。

**机制**：把「模式」定义为"任务图生成器"，产物统一是 `Flow` 的 task DAG：
- `mention`：被 @ 的成员各一个任务（已有 `splitMentionTasks` 语义），无依赖。
- `parallel`：N 个无依赖任务 + 1 个汇总任务（`dependsOn = 全部`）。
- `pipeline`：线性依赖链 `p1 ← p2 ← …`。
- `debate`：`rounds × sides` 交替依赖（同侧上一轮为本轮前置）+ `judge` 依赖最后一轮全部。
- `conductor`：现状（主持人 JSON 规划 → DAG）。

现有 conductor 已经具备这些原语：DAG 校验 `taskGraphIssue:95`、按依赖调度 `runnableTasks:2298`、文件冲突合并 `mergeFileOverlappingTasks:145`、任务 prompt/输出/证据、独立复核、`summarize`、`serializeFlow/import`。并行/串行/辩论只需把各自的循环（`handleParallel:2550`/`handlePipeline:2672`/`handleDebate:2762`）改写成"编译成任务图后交给 conductor 调度"，删除 `ParallelFlow/PipelineFlow/DebateFlow` 三个类型与 `parallelFlowView/pipelineFlowView/debateFlowView` 三段派生（连带删掉 `roomIdForTurn/flowIdForRoom` 里的多路查找分支 `room-modes.ts` 内）。

**收益**：① 并行/串行/辩论获得持久化 `/resume`、逐任务证据、mission 绑定、进度卡（`toCardSnapshot` 直接复用）；② 行为差异仅剩 prompt 模板（`parallelSummarizerPrompt`/`pipelineStage`/`debateTurnTask`/`debateJudgePrompt` 可直接作为任务描述来源）；③ 与 t1/t2 的"精简冗余代码"目标天然一致（净删数百行状态机与视图代码）。

**风险与回退**：node 侧单测多（`room-modes.test.ts` 2020 行、`collab-e2e.test.ts` 3300 行）——建议两阶段：Stage 1 只让现有 handler 内部改走 conductor 的内核方法（保留对外行为与 `mode` 字段），跑通全部既有测试；Stage 2 删旧状态机。可按模式逐个切换（pipeline → parallel → debate）。

**验收**：现有 `room-modes.test.ts` 全绿；新增用例：pipeline 中途重启 `resumeFlows` 后从断点继续；parallel 的 flow 卡显示每个任务的证据；debate 绑定 mission 重启后不落 `flow-lost`。

### A2（P2）阶段自适应剧本（phase-aware strategy）

**目标**：用户不再"选模式"，Hub 按任务阶段自动切换协作策略。

**机制**：把 `auto` 从"一次选模式"升级为"选剧本"，剧本由 `(消息, 房间能力, 是否在 flow 中)` 决定：
- 无活跃 flow：单一动作 → `mention`；明确多步且多成员 → `conductor`；存在两套明确对立方案 → `debate` → 收敛后 `conductor` 执行；已知固定步序 → `pipeline`。
- 活跃 flow 内：规划中（conductor 主持人澄清）→ 执行中（并行派发可运行节点，A1 内核）→ 复核（独立复核者，允许 1 轮带预算的对抗复核）→ 交付（summarizer）。
- 保留现有快路径（`modeDecider.explicitMention/fastRoute`）与 decision-model shadow 观测；新剧本选择作为规则层写入 `recordAutoMode`，仍可审计。

**最小改动**：不改 decision-model 训练面，先在 `handleAuto` 的规则快路径里增加"阶段→模式"分支（当前仅在续跑/批准时强制 conductor，`room-modes.ts:2943-2950`）；给 `room.flow` 快照加 `strategy` 字段说明本 flow 的剧本与当前阶段策略。

### A3（P1）协作总线：**ask / review / handoff**

**目标**：让 agent 之间可以直接协商与再分工，而不是所有通信都经主持人。

**机制**：把 `HelpExchange` 推广为有类型的协作消息（沿用现有 `help` map 与持久化/重放）：
```
{ id, kind: "ask" | "review" | "handoff", from, to (memberSessionId | "user"), taskId,
  question/context, answer?, status: pending|answered, dispatched, hops }
```
- `ask`：现状能力（worker 提问 → 成员/用户回答 → 唤醒原 worker，`conductor.ts:1888-2040`）。
- `review`：worker 完成后可主动请一位成员做独立复核；被请求方按 `peerReviewTaskDescription` 风格给出 `{"verify":[{task,verdict,evidence}]}`；结果直接进入该任务的 `verifications`（复用 `recordVerifications:2042`）。**不新增任务**，避免打断 DAG。
- `handoff`：worker 判断自己不是最佳执行者时把任务移交：`{ to, done: 已完成摘要, remaining: 未完成点, reason }`；Hub 校验目标不是任务自己/未离线 → 更新 `task.sessionId = to`、`iteration+1`、`helpRounds` 记账 → 用新成员重新派发（保留已完成上下文）；不触发重规划。
- **预算与防环**（必须同时落地）：每任务协作往返 ≤ 2 轮（复用 `helpRounds`）；每 flow 协作消息 ≤ 8；同题指纹（归一化问题串）去重；A→B→A 环检测 → 超限一律升级为 `handbackFlowToUser`/主持人澄清，绝不静默丢弃。
- 展示：协作消息作为 flow 的 `collab` 边（不刷屏主聊天，只在过程卡/看板里以线程展示）。

**最小改动**：解析逻辑集中在 `onPromptDone` 的 help 块解析处（`conductor.ts:1620+`，现有 `extractHelpRequest:3697`），新增 kind 分支；`dispatchPendingHelp:1942` 增加按 kind 的投递模板；`recordVerifications:2042` 已有。**验收**：单测模拟 worker 输出 review/handoff 块 → 断言 `verifications`/`task.sessionId` 变化与预算拦截。

### A4（P1）失败分流与自动重规划（replan-on-failure）

**目标**：单个成员失败不再等于整条子图失败/弹回用户。

**机制**：在 `noteDispatchFailure:1049` / 任务失败处增加失败分类（worker 可自述 `failureKind`，缺省由 Hub 规则判定）：
| 分类 | 判据（示例） | 处置 |
|---|---|---|
| transient | busy / timeout / 连接错误 / 后端 5xx | 现有重试链（3 次/窗口 8） |
| capability | 成员会话已删除、缺工具/权限、隔离检查 blocked | **改派**：选房间内未参与该子图且空闲的成员重派一次（`retries` 里程碑记录 `reassigned`） |
| blocked-ambiguity | worker 输出求助/澄清或 `blocked` 而非失败 | 转 A3 ask(user) / clarification 问题卡，flow 进 `awaiting-input` |
| exhausted | 重试与改派均用尽 | 现有 `handbackFlowToUser`（P0 里补齐可解释原因 + 下一步建议） |

- 图级重规划：当 `doneCount>0 && failedCount>0` 且 `rounds < maxRounds` 且有预算 → 调用主持人用 `conductorReviewPrompt`（带失败任务、失败原因、可用成员）产出 `continue` 的修复/替代任务（`Flow.replanning` 字段已存在 `conductor.ts:249`，当前未用满）；上限 1 次/flow，超限交还用户。
- 与 `mission.maxAutoRetries` 的关系：工单层自动重试（`maybeAutoRetry:1025`）保持不变，只在 flow 内失败分流后再触发，避免双重放大。

**最小改动（P0 部分）**：`scheduleTasks` 的 failed 分支（`conductor.ts:2398-2425` 之前）插入"改派一次"规则，不调 LLM；**验收**：单测——两成员房间，A 任务失败且 B 空闲 → A 任务自动改派 B 并成功完成，flow 不交还用户；B 也失败 → 交还用户且 `waiting.kind = "user-retry"`。

### A5（P1）结构化协作板（Scoped Collab Board）

**目标**：把"共享黑板"从自由文本流升级为可寻址、可裁剪、可复盘的协作状态。

**机制**：
- `BlackboardEntry.type` 由 `note|topic` 扩为 `note|topic|decision|contract|question|lock`（保留旧字段兼容，`room.ts:214`）。
- 写入来源：① 主持人规划产出的 `goal/acceptanceCriteria` → `contract`；② review `continue` 的理由 → `decision`；③ 文件范围 → `lock`（与 A4/A1 的 `files` 排他合并呼应）；④ 用户补充 → `question`/`note`。
- 注入裁剪（替换现在 `slice(-BLACKBOARD_LIMIT)` 的全量灌入，`room.ts:1916`）：worker prompt 注入 = 全部 `contract` + 与当前任务 `files`/关键词重叠的 `decision` + 未决 `question` + `dependsOn` 任务的结果摘要（`flow.results` 已有）；不再注 `note` 全文，只注最近 K 条的截断摘要。既减少上下文膨胀（对性能与加载也有利），也减少重复提问。
- 客户端：任务看板展示文件锁/未决问题/关键决定。

**最小改动**：`buildPrompt` 按 `type` 过滤（`room.ts:1916`）+ worker 派发时传 `dependsOn` 结果摘要（`workerTaskPrompt:161` 增加可选 `depends` 段）。风险低、可灰度（老数据无新 type 时退化为现状）。

### A6（P1）可解释等待 + 协作指标

**目标**：让"为什么停着、在等谁、下一步"成为一等公民数据；让改进可度量。

**机制**：
- `getFlow`（`conductor.ts:1145`）派生一个只读字段：
```ts
waiting?: {
  kind: "user-clarification" | "user-retry" | "peer-help" | "peer-review" |
        "member-busy" | "budget" | "conductor-busy";
  since: number;
  target?: string;      // 成员展示名 / "user"
  question?: string;    // ≤300 字
  nextActions: ("answer" | "retry" | "reassign" | "stop" | "accept" | "rework")[];
}
```
  纯派生（不落盘、不改状态机）：由 `phase`、`waitingFor`、`help` map、`budget.stopped`、`task.waitingForHelp` 计算；`toCardSnapshot` 白名单放行（`flow-card.ts:41`）。
- 指标（P2）：flow 结束时追加一行到 `flows.ndjson`（仿 `decisions.ndjson`）：`{flowId, mode, rounds, taskCount, retries, reassigned, helps, reviews, verificationPass, phaseMs, criteriaCoverage}`；`deploy`/CLI 侧提供汇总脚本。用于验收 A1–A4 的实际收益（例如"改派后交还用户率下降"）。

---

## 4. 方案 B：面向非技术用户的「需求 → 产品」落地体验

> 设计原则：**默认不改参数、默认先确认再执行、任何停顿都要说人话、任何交付都要能对照需求。**

### B1（P0）引导式入口：三步向导 + 一句话草稿（默认草稿确认）

**体验**：房间/会话里点"帮我做个东西"，出三步小卡（可只填第一步，其余由 AI 生成草稿后勾选）：
1. **想要什么结果**（自然语言，一句话即可）→ 附带 2–3 个示例 chip（"修好登录页报错"/"给列表加搜索"/"写一份接口文档"）。
2. **怎么算完成**（验收标准，AI 从描述生成 2–4 条，可勾选/编辑/新增；默认预填一条"交付结果满足用户目标，并包含必要的实现与验证证据"——与 `DEFAULT_ACCEPTANCE_CRITERIA` 一致 `conductor.ts:362`）。
3. **有什么限制**（不动哪些文件、不要外发/部署、预算与轮次；预置安全默认）。

**机制**：
- 结构化草稿路由：Hub 侧调用房间主持人（或任一空闲成员）产出严格 JSON 合同（复用 `conductor` 的规划 prompt 契约思路），**以 `mission.create` 的 `start:false` 落 `draft` 并返回 `mission` 给客户端渲染可编辑确认卡**（`mission.ts:1213` `createAuto` 已支持 `start:false`；`index.ts:2520` 已透传 `start`）。
- 用户点「开始」→ `mission.start`；点「改一改」→ `mission.updateContract`（仅 draft 可改，`mission.ts` 已支持）；点「先放着」→ 保持 draft（已有 7 天 GC，`DRAFT_TTL_MS`）。
- **与现有聊天起草路径的兼容**：聊天里 `MISSION_DRAFT_GUIDE` 明确要求建工单/直接做（`missionDraftIntent` 命中）→ 保留"显式意图即启动"（h1）；向导入口与"描述需求但未说建工单"→ 一律落 draft 确认。同时把 `room.ts:438` 的"防示例误触发"从纯 prompt 约束升级为 materializer 侧策略：若该块来自未明确意图的回合，则落 draft 而非启动（确定性兜底，不依赖模型自律）。
- **澄清问题卡**：conductor 规划的 `questions`（`conductor.ts:1831 pendingClarification`）与 worker 向用户的求助（A3 `kind=ask,to=user`）统一以问题卡呈现：题干 + 2–4 个快捷选项 + 自由输入；`answerClarification`/`answerUserHelp` 已有 RPC 路径。这样 `awaiting-input` 不再是聊天里一条需要读懂的文本。

**最小改动（P0，可只做 hub 侧）**：`mission-materializer.ts` 增加"非显式意图 → start:false"开关；`index.ts` 增加 `mission.draft`（参数 `{roomId, text, ...}`，内部经主持人/成员生成合同 JSON 后落 draft，事件 `mission.update` 广播）。客户端确认卡可在 P1 与向导一起做。

### B2（P0/P1）零配置自动拆解与派工

**体验**：用户只写"结果"，不选模式、不选成员、不选模型。开始时一句话反馈："已安排 A 规划，B/C 执行，D 复核"（可展开改人）。

**机制**（大部分已在代码中，只需接线）：
- 房间默认策略 = `auto`（A2 剧本）；单成员房间 → `mention`/单任务（`single` 判定已存在 `mission.ts:776`）；多成员 + 多步 → `conductor`。
- 复核者自动选"未参与执行的空闲成员"（已有逻辑 `maybeInjectPeerReview:2587`；改为在规划派工时预留复核位，避免"没有空闲未参与成员 → 永不复核"）。
- 文件排他自动合并（已有 `mergeFileOverlappingTasks:145`）→ 看板呈现"谁在改哪些文件"（A5 `lock`）。
- 成员不可用时的替代：A4 `capability` 改派。

### B3（P0/P1）进度可视化：一句话状态 + 任务看板

**体验**（桌面/安卓 MissionPanel 与房间顶部）：
- **一句话状态**（人话，自动更新）：`正在做 2/4：给列表加搜索（B 在做）`｜`B 在等 D 回答一个接口问题：…`｜`等你确认：搜索要不要包含归档数据？`｜`已交付，等你验收（3 条标准 2 条有证据）`。
- **阶段条**：规划 → 执行 → 复核 → 交付（4 段，由 flow phase 派生过去时/当前/未来）。
- **任务卡**：成员、状态、耗时、最后一条证据（命令/退出码/复核结论）、等待原因（A6 `waiting`）。
- **过程卡与证据**：复用现有 process 卡（带 `flowId`/`taskId`）与 artifact 捕获，不新增数据源。

**依赖**：A6 `waiting`（P0）。文案全部走既有 i18n（`Strings.kt`/`strings.ts` 双语），逻辑以稳定 key 判定（符合项目 i18n 硬性要求）。

### B4（P0）验收与交付物呈现：按验收标准的交付摘要卡

**体验**：工单完成时出「交付摘要卡」：
```
你的需求：给列表加搜索
✓ 能按标题搜索结果        ← 证据：verifyCommand `npm test` 退出码 0 · 任务 t2 · 文件 src/list.ts
✓ 不影响现有勾选功能      ← 证据：独立复核 pass（D）· 任务 t3 证据
? 需要你确认：是否也要搜归档 ← 问题卡（来自 t4）
交付物：3 个文件变更（查看 diff）· 2 次提交?（不会自动提交）
[ 验收通过 ]   [ 让它继续改（预填原因） ]   [ 查看全部证据 ]
```
**机制**：
- Hub 侧确定性生成 `acceptanceMatrix`（不新增 LLM 依赖）：每条验收标准 → `{status: "satisfied"|"unverified"|"blocked", evidenceRefs: [{taskId, kind: "automaticCheck"|"peerVerification"|"output"|"file"|"command", ...}]}`。来源优先级：`automaticCheck`（命令+退出码，`conductor.ts` automaticCheck）> `verifications`（`recordVerifications:2042`）> 任务 `output`/`artifacts`；汇总阶段由 summary 文本补注释。
- 落点：conductor `summarize` 写 `flow.acceptanceMatrix`（`getFlow` 透出、`toCardSnapshot` 放行摘要字段）；`mission.applyFlowPhase` 收入 `mission.acceptanceMatrix`；`MissionEvidence.tsx` / `MissionEvidence.kt` 渲染。
- 操作沿用 `mission.accept` / `mission.rework`（`rework` 已有 note 必填 → 预填"哪条标准没满足"）。

### B5（P0/P1）失败回退与人工介入闸门（明确 4 个）

| 闸门 | 触发 | 用户看到 | 默认策略（安全优先） | 已有组件 |
|---|---|---|---|---|
| ① 澄清闸门 | 规划 `questions` / worker ask(user) | 问题卡 + 快捷选项 | 不猜；超时不执行、保持等待 | `pendingClarification`/`answerClarification`/`answerUserHelp` |
| ② 权限闸门 | ACP `request_permission` | 审批卡（剩余时间） | 超时按现有策略（危险操作拒绝） | 权限代理 + bypass |
| ③ 失败回退闸门 | 重试/改派耗尽、预算耗尽、成员失效 | 原因（人话）+ 按钮：重试 / 换个人做 / 改需求 / 停止 | 不自动外发、不自动提交 | `handbackFlowToUser`、`mission.retry`、`conductorGone`、`pauseForBudget` |
| ④ 验收闸门 | flow 收敛 | 交付摘要卡（B4） | 执行完 ≠ 用户验收（`missionPrompt` 已写死该约束 `mission.ts:155`） | `mission.accept/rework` |

关键补充：每个闸门都要有 `waiting` 结构化字段（A6）驱动的通知（ntfy 已有）与深链（现有 `agenthub://attention?...` 机制）。

### B6（P1）渐进披露

- 默认隐藏：模式名、budget、`maxIterations`、`maxRounds`、模型/后端、文件锁细节。
- 「高级」里保留全部现有开关；模式名在人话与术语之间映射（覆盖 `strings.ts`/`Strings.kt` 双语）：
  `mention`→"指名一个做"｜`roundrobin`→"轮流说"｜`parallel`→"几个人同时做再汇总"｜`pipeline`→"按顺序过手"｜`conductor`→"一个规划、大家分工"｜`debate`→"两方辩论再裁决"｜`auto`→"自动安排（推荐）"。
- `self`/内部 `deciding` 不暴露给用户。

---

## 5. 优先级与最小可落地改动项

### P0（1–3 天量级，单文件/少文件，不依赖 t1/t2，先落地收益最大）

| # | 改动 | 触达文件（最小） | 验证 |
|---|---|---|---|
| P0-1 | **`flow.waiting` 结构化等待原因**（纯派生 + 白名单透出 + i18n 映射） | `conductor.ts` (`getFlow:1145`)、`flow-card.ts:41`、`client-messages.ts:5`、`strings.ts`/`Strings.kt` | `conductor.test.ts` 加断言；`mission-integration.test.ts`（toCardSnapshot 快照） |
| P0-2 | **任务失败改派一次**（规则，不调 LLM）：失败且存在空闲未参与成员 → 同任务重派到替代成员；记录 `reassigned`；再用尽才交还 | `conductor.ts` (`scheduleTasks:2326` 失败分支、`FlowTask.retries`、`prompts.ts workerTaskPrompt` 失败上下文注入) | `conductor.test.ts` 新增两成员改派用例 |
| P0-3 | **非显式意图起草落 draft 确认 + `mission.draft` RPC**（结构化合同草稿，`start:false`；显式"建工单/直接做"保持即启动） | `mission-materializer.ts:90`、`room.ts:437`（文案/策略）、`index.ts` (`MISSION_RPC:2520`) | `mission-materializer.test.ts`、`mission-draft-rpc.test.ts`、`mission-draft-safety.test.ts` |
| P0-4 | **验收矩阵 `acceptanceMatrix`**（确定性映射：autoCheck/verifications/output → 每条验收标准的状态与证据；summarize 时产出，mission 与卡片透出） | `conductor.ts` (`summarize:2795`、`getFlow`)、`mission.ts` (`applyFlowPhase:980`)、`flow-card.ts`、`MissionEvidence.tsx`/`MissionEvidence.kt` | `conductor.test.ts`、`mission.test.ts`、`mission-ui.test.ts`、`mission-native-ui.test.ts` |

### P1（设计已定、需要 1–2 个迭代，与 t1/t2 的精简/性能目标协同）

| # | 改动 | 说明 |
|---|---|---|
| P1-1 | A1 模式即任务图（pipeline→parallel→debate 逐个并入 conductor 内核，删三套内存 flow 与派生视图） | 与 t1/t2 重叠：建议并入精简任务或紧随其后；先跑 Stage 1（行为不变，内部改道） |
| P1-2 | A3 协作总线（ask/review/handoff + 每任务 2 轮/每 flow 8 次/同题去重/环检测） | `conductor.ts` help 路径 + `extractHelpRequest`；`prompts.ts` 新块格式 |
| P1-3 | A4 图级 replan（失败分流 `transient/capability/ambiguity/exhausted` + review 复用做修复任务，1 次/flow） | `scheduleTasks` + `conductorReviewPrompt` 增字段 |
| P1-4 | A5 结构化协作板（`decision/contract/question/lock` + 依赖结果注入 + 类型裁剪） | `room.ts:214/1916`、`prompts.ts:161` |
| P1-5 | A2 阶段自适应剧本（`handleAuto` 规则层按阶段/任务复杂度选剧本；flow 快照带 `strategy`） | `room-modes.ts:2935` |
| P1-6 | B1/B3 引导式向导 UI + 一句话状态 + 阶段条 + 任务看板（桌面/安卓，双语） | `MissionPanel.tsx`/`MissionPanel.kt`、`ChatScreen`、`strings` |

### P2（观测量化后再做）

| # | 改动 |
|---|---|
| P2-1 | A6 指标：`flows.ndjson` + 汇总脚本（rounds/retries/reassigned/helps/reviews/phaseMs/验收覆盖率），作为 A1–A4 收益证据 |
| P2-2 | B6 渐进披露与术语人话化全量收口 |
| P2-3 | 多方案对比视图（debate 编译为任务图后的方案树呈现） |

---

## 6. 验证计划

**单元/集成（沿用现有 `node --test` + tsx，不引新框架）**
1. `cd hub && npx tsc --noEmit && npm test`（全量回归）。
2. P0-1：`conductor.test.ts` —— awaiting-retry / help / clarification / budget 四种现场各断言 `waiting.kind/since/target/question/nextActions`；`mission-integration.test.ts` —— 卡片快照包含 `waiting` 且不含大字段。
3. P0-2：`conductor.test.ts` —— 两成员房间 A 失败且 B 空闲 → 改派一次且 flow 完成；两成员均失败 → `handbackFlowToUser` + `waiting.kind="user-retry"`；改派上限不超 1 次/任务。
4. P0-3：`mission-materializer.test.ts` —— 非显式意图回合的合法块落 draft（不启动、不产生 flow）；显式意图仍启动；`mission-draft-rpc.test.ts` —— `mission.draft` 返回 draft 且不改状态机；`mission-draft-safety.test.ts` 持续通过。
5. P0-4：`conductor.test.ts` / `mission.test.ts` —— 两条验收标准分别由自动检查与独立复核覆盖 → 矩阵均 satisfied；无证据 → unverified；失败任务 → blocked。
6. P1-1 回归：`room-modes.test.ts`、`collab-e2e.test.ts` 全绿 + 新增"pipeline/parallel/debate 重启恢复"用例（模拟 `serializeFlow → 新实例 import → resumeFlows`）。
7. 客户端：`cd desktop && npx tsc --noEmit`；`cd android && ./gradlew :app:compileDebugKotlin`（验证只在测试机 `ba0d072d` 上安装）。

**人工验收脚本（非技术用户路径，3 分钟）**
- 场景 1：新用户只发一句话"帮我把设置页的导出按钮做出来" → 出 3 条验收标准草稿 → 默认不执行 → 点开始 → 看板显示谁在做 → 完成出交付摘要卡 → 一键验收。
- 场景 2：执行中一个成员掉线 → 自动改派给另一个成员（无需用户介入）。
- 场景 3：规划阶段主持人提问 → 出问题卡 → 点选项 → 流程继续。
- 场景 4：全部失败 → 出人话原因 + 重试/换人/改需求/停止四按钮。
- 场景 5：执行中 Hub 重启 → 进度与工单不丢（A1 落地后含 parallel/pipeline/debate）。
- 场景 6：用户中途补充"顺便别动归档数据" → 进入合同轨迹并影响后续派发（`supplement` 已有）。

**指标验收（P2 之后回顾）**：交还用户率（`awaiting-retry` 占比）下降；平均协作轮次下降；独立复核覆盖率上升；重复提问次数下降。

---

## 7. 风险与回退

| 风险 | 对策 |
|---|---|
| A1 合并引发大面积回归（room-modes/collab-e2e 测试量大） | 两阶段且按模式逐个切换；Stage 1 行为不变仅改内部路由，测试全绿再进 Stage 2 |
| A3/A4 造成 AI 互相踢皮球或循环重试 | 硬预算：每任务协作 ≤2 轮、每 flow ≤8 条协作消息、改派 ≤1 次、replan ≤1 次、同题指纹去重、环检测；超限升级用户 |
| P0-3 增加一步确认导致转化率下降 | 显式意图仍直达（h1 不变）；草稿卡一步可点"开始"；可用比例观测后决定是否对高置信场景跳过确认 |
| AC 注入裁剪（A5）让 agent 缺上下文 | 先并行注入（新旧并存）灰度一版，观察重复提问率；保留"需要全量历史用 `room.history.search`"提示（已在 prompt） |
| 验收矩阵误报"满足" | 只标 `satisfied` 当且仅当存在结构化证据（退出码 0 / 复核 verdict pass）；其余一律 `unverified`，由用户裁决（符合"执行完成 ≠ 验收"的既有约束 `mission.ts:155`） |
| P0 改动与 t1/t2 冲突 | P0 只碰 `conductor.ts getFlow/scheduleTasks/summarize`、`flow-card.ts`、`mission.ts applyFlowPhase`、`mission-materializer.ts`、`index.ts` 的 RPC 表；A1 大型删除明确留给精简任务 |

---

## 8. 与 t1 / t2 的边界

- 本文档**不修改任何业务代码**，是设计交付；所有"最小改动"均给出文件与函数锚点，供后续实施。
- t1/t2 若涉及「会话加载速度 / 客户端调用后端性能 / 冗余代码精简」：
  - P0-1/P0-2/P0-4 都在 `conductor.ts` 的**状态派生与调度路径**，不在会话加载与历史查询热路径；唯一需注意 P0-4 的 `acceptanceMatrix` 走 `toCardSnapshot` 白名单与摘要截断，**不入大字段**，避免放大 `room.flowUpdate` 推送体积。
  - A5 的上下文裁剪**顺带减少 prompt 体积**（对后端调用开销是正向的），可与性能任务协同。
  - P1-1（模式→任务图、删三套内存 flow 与派生视图）与"精简冗余代码"目标完全重合，建议交由精简任务执行或在之后实施，避免两方同时改 `room-modes.ts`。
- 已知冗余（观察，不在本任务改动）：`room-modes.ts` 中 `parallelFlowView/pipelineFlowView/debateFlowView`、`ParallelFlow/PipelineFlow/DebateFlow` 三组类型、`roomIdForTurn/flowIdForRoom` 多路 fallback，以及 `conductor.ts` 的 `Flow.replanning` 未用满字段。

---

## 9. 证据索引（复核用的基线事实）

```text
hub/src/room-modes.ts:329   RoomModeManager
hub/src/room-modes.ts:336-338 parallelFlows / pipelineFlows / debateFlows（内存 Map）
hub/src/room-modes.ts:1186  getFlow（conductor 优先，其余派生视图）
hub/src/room-modes.ts:145   mergeFileOverlappingTasks（文件重叠任务合并）
hub/src/room-modes.ts:2268  executeMode
hub/src/room-modes.ts:2342  handleMention
hub/src/room-modes.ts:2429  handleConductor
hub/src/room-modes.ts:2508  handleRoundRobin
hub/src/room-modes.ts:2550  handleParallel
hub/src/room-modes.ts:2672  handlePipeline
hub/src/room-modes.ts:2762  handleDebate
hub/src/room-modes.ts:2935  handleAuto（规则快路径 + decision-model + 主持人决策）
hub/src/conductor.ts:82     FlowPhase
hub/src/conductor.ts:174    HelpExchange
hub/src/conductor.ts:191    FlowTask
hub/src/conductor.ts:223    Flow（含 replanning / maxRounds / clarification / help）
hub/src/conductor.ts:1023   handbackFlowToUser
hub/src/conductor.ts:1145   getFlow（快照切出 waitingFor 等）
hub/src/conductor.ts:1833-1856 pendingClarification / answerClarification
hub/src/conductor.ts:1888-2040 help 请求/派发/回答/重问
hub/src/conductor.ts:2042   recordVerifications
hub/src/conductor.ts:2326   scheduleTasks（runnableTasks、失败传播、汇总/交付）
hub/src/conductor.ts:2587   maybeInjectPeerReview
hub/src/conductor.ts:2687   handleReview（complete / continue）
hub/src/conductor.ts:2795   summarize
hub/src/conductor.ts:2957/3037/3045 serializeFlow / export / import
hub/src/conductor.ts:2845   resumeFlows
hub/src/mission.ts:26       MissionStatus（draft/active/review/closed）
hub/src/mission.ts:149      missionPrompt（逐条验收标准 + 不越权外发）
hub/src/mission.ts:752      start
hub/src/mission.ts:933      syncFlow（flow-lost 等映射）
hub/src/mission.ts:1025     maybeAutoRetry
hub/src/mission.ts:1213     createAuto（默认即启动；显式 start:false 落 draft）
hub/src/mission.ts:1201/1247/1273 accept / rework / supplement
hub/src/mission-materializer.ts:25 extractMissionBlocks
hub/src/mission-materializer.ts:90 materializeEntry
hub/src/room.ts:214         BlackboardEntry（note/topic）
hub/src/room.ts:437         MISSION_DRAFT_GUIDE（关键词引导 + 防误触发文案约束）
hub/src/room.ts:1900-1995   buildPrompt（黑板全量 note 注入、产物摘要、#file）
hub/src/prompts.ts:29/37    missionDraftIntent / missionDraftFollowUp
hub/src/prompts.ts:87/161/216/276/339 规划/派工/求助/复核/汇总 prompt
hub/src/flow-card.ts:41     toCardSnapshot
hub/src/client-messages.ts:5 clientMessageFlowState
hub/src/index.ts:2520       MISSION_RPC（mission.create/list/start/accept/...）
```
