package com.agenthub.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import java.text.DateFormat
import java.util.Date
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.agenthub.ChatViewModel
import com.agenthub.ChatItem
import com.agenthub.Mission
import com.agenthub.RoomInfo
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** 观测式 goal 徽标文案：null(无快照)→不渲染，JsonNull→已清除，active→目标·第 N 轮，其余→词表/未知 */
fun goalBadgeLabel(goal: JsonElement?, S: Strings): String? = when (goal) {
    null -> null
    is JsonNull -> S.missionNativeStatuses.getValue("cleared")
    is JsonObject -> {
        val st = (goal["status"] as? JsonPrimitive)?.contentOrNull ?: "unknown"
        val turns = (goal["turns"] as? JsonPrimitive)?.intOrNull ?: 0
        val base = if (st == "active") String.format(S.missionGoalTurnFmt, turns + 1)
            else S.missionNativeStatuses[st] ?: S.missionNativeStatuses.getValue("unknown")
        val obj = (goal["objective"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        if (obj != null) "$base · $obj" else base
    }
    else -> null
}

/** 工单卡 goal 联合：渲染期取 owner 会话实时快照，objective 前 40 字双向前缀匹配防串单，仅 active/running 投映 */
fun missionGoalSnap(m: Mission, sessionGoals: Map<String, JsonObject>): JsonObject? {
    val sid = (m.execution?.get("sessionId") as? JsonPrimitive)?.contentOrNull ?: m.ownerSessionId
    val g = sessionGoals[sid] ?: return null
    val st = (g["status"] as? JsonPrimitive)?.contentOrNull
    if (st != "active" && st != "running") return null
    val obj = (g["objective"] as? JsonPrimitive)?.contentOrNull?.trim() ?: return null
    val a = m.goal.trim().take(40)
    val b = obj.take(40)
    return if (a.isNotEmpty() && b.isNotEmpty() && (a.startsWith(b) || b.startsWith(a))) g else null
}

@Composable
fun GoalChip(goal: JsonElement?, S: Strings) {
    goalBadgeLabel(goal, S)?.let {
        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

private fun ownerName(room: RoomInfo?, sessionId: String): String =
    room?.members?.firstOrNull { it.first == sessionId }?.second ?: sessionId

@Composable
private fun missionColor(status: String): androidx.compose.ui.graphics.Color = when (status) {
    "active" -> MaterialTheme.colorScheme.primary
    "review" -> MaterialTheme.colorScheme.tertiary
    "closed" -> MaterialTheme.colorScheme.secondary
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}

@Composable
private fun DecisionBlock(vm: ChatViewModel, S: Strings) {
    if (vm.pendingDecisions.isEmpty()) return
    var busyId by remember { mutableStateOf<String?>(null) }
    Text("${S.decisionSection} (${vm.pendingDecisions.size})", style = MaterialTheme.typography.titleSmall)
    vm.pendingDecisions.forEach { d ->
        androidx.compose.runtime.key(d.decisionId) {
        Card(
            Modifier.fillMaxWidth().padding(vertical = 4.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)),
        ) {
            Column(Modifier.padding(10.dp)) {
                Text(d.title, style = MaterialTheme.typography.titleSmall)
                Text(
                    "${S.decisionFrom} ${d.requestedBy}${d.roomId?.let { " · $it" } ?: " · ${d.sessionId.take(8)}"} · " +
                        S.decisionWaitingFmt.format(((System.currentTimeMillis() - d.at) / 60000).coerceAtLeast(0)),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (d.contextSummary.isNotEmpty()) {
                    Text(
                        if (d.contextSummary == "redacted") S.decisionRedacted else d.contextSummary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (d.type == "permission") {
                    androidx.compose.foundation.layout.FlowRow {
                        d.options.forEach { (oid, label) ->
                            TextButton(
                                onClick = {
                                    if (busyId == null) {
                                        busyId = d.requestId + oid
                                        vm.respondToDecision(d, oid) { busyId = null }
                                    }
                                },
                                enabled = busyId == null,
                            ) {
                                // hub 合成粒度选项按稳定 id 本地化（label 仅为英文兜底）
                                Text(
                                    when (oid) {
                                        "__hub_always_tool__" -> S.decisionAlwaysTool
                                        "__hub_always_session__" -> S.decisionAlwaysSession
                                        "__hub_task__" -> S.decisionAllowTask
                                        else -> label
                                    }
                                )
                            }
                        }
                    }
                } else {
                    TextButton(onClick = {
                        d.roomId?.let { rid -> vm.rooms.find { it.roomId == rid } }?.let { vm.openRoom(it) }
                            ?: vm.sessions.find { it.sessionId == d.sessionId }?.let { vm.openChat(it) }
                    }) { Text(S.decisionLocate) }
                }
            }
        }
        }
    }
}

@Composable
fun PendingDecisionSection(vm: ChatViewModel, S: Strings) {
    if (vm.pendingDecisions.isEmpty()) return
    Card(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
    ) { Column(Modifier.padding(12.dp)) { DecisionBlock(vm, S) } }
}


// ---- 聊天内工单草稿卡（```mission JSON 块 → 可编辑确认卡） ----

private val missionDraftRe = Regex("```mission\\s*([\\s\\S]*?)```")

fun parseMissionDrafts(text: String): List<kotlinx.serialization.json.JsonObject> =
    missionDraftRe.findAll(text).mapNotNull {
        runCatching {
            kotlinx.serialization.json.Json.parseToJsonElement(it.groupValues[1].trim()).jsonObject
        }.getOrNull()
    }.toList()

@Composable
fun MissionDraftCards(text: String, vm: ChatViewModel, sourceId: String? = null) {
    val drafts = parseMissionDrafts(text)
    if (drafts.isEmpty()) return
    val S = LocalStrings.current
    Column {
        drafts.forEachIndexed { i, draft -> MissionDraftCard(draft, vm, S, key = i, sourceId = sourceId?.let { "$it:$i" }) }
    }
}

@Composable
private fun MissionDraftCard(draft: kotlinx.serialization.json.JsonObject, vm: ChatViewModel, S: Strings, key: Int, sourceId: String?) {
    val room = vm.currentRoom
    val session = vm.currentSession
    if (room == null && session == null) return
    var dismissed by rememberSaveable(key) { mutableStateOf(false) }
    var created by rememberSaveable(key) { mutableStateOf(false) }
    if (dismissed) return
    // 畸形草稿兜底：字段值非 string primitive（对象/数组）时 jsonPrimitive 会抛——一律 runCatching 降级为空串
    val prim = { el: kotlinx.serialization.json.JsonElement? ->
        el?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }
    }
    var goal by rememberSaveable(key) { mutableStateOf(prim(draft["goal"]) ?: "") }
    val arrOrStr = { el: kotlinx.serialization.json.JsonElement? ->
        el?.let {
            runCatching { it.jsonArray.joinToString("\n") { v -> v.jsonPrimitive.content } }.getOrNull()
                ?: prim(it)
        } ?: ""
    }
    var criteria by rememberSaveable(key) { mutableStateOf(arrOrStr(draft["acceptanceCriteria"])) }
    var scopeText by rememberSaveable(key) { mutableStateOf(prim(draft["scope"]) ?: "") }
    var constraints by rememberSaveable(key) { mutableStateOf(arrOrStr(draft["constraints"])) }
    val retries = (prim(draft["maxAutoRetries"])?.toIntOrNull() ?: 0).coerceIn(0, 3)
    val ownerRaw = prim(draft["owner"])?.trim().orEmpty()
    // 会话场景（room==null）：owner 恒为当前会话；房场景按成员名匹配
    val ownerId = room?.members?.find { it.first == ownerRaw || it.second == ownerRaw }?.first
        ?: session?.sessionId
    var busy by remember(key) { mutableStateOf(false) }
    val lines = { v: String -> v.split("\n").map { it.trim() }.filter { it.isNotEmpty() } }
    // 房→mission.create(roomId)，会话→mission.promote(sessionId 建房+绑定，hub 幂等去重)
    val create = { start: Boolean, onDone: (Mission?) -> Unit ->
        if (room != null) {
            vm.createMission(room.roomId, goal.trim(), lines(criteria), scopeText.trim(), lines(constraints), ownerId, retries, sourceId, start, onDone)
        } else if (session != null) {
            vm.promoteMission(session.sessionId, goal.trim(), lines(criteria), scopeText.trim(), lines(constraints), ownerId, retries, sourceId, start, onDone)
        }
    }
    // auto:true 草稿仅会话内自动执行；retries>0 / 已绑活跃工单 / 草稿缺必填 / 房场景 → 降级普通确认卡
    val autoRequested = runCatching { draft["auto"]?.jsonPrimitive?.booleanOrNull }.getOrNull() ?: false
    val boundActive = session?.let { s ->
        vm.missions.any { it.boundSessionId == s.sessionId && it.status != "closed" }
    } ?: false
    val autoRun = autoRequested && room == null && session != null && retries == 0 &&
        !boundActive && goal.isNotBlank() && lines(criteria).isNotEmpty()
    var autoState by rememberSaveable(key) { mutableStateOf("idle") }
    var autoMissionId by rememberSaveable(key) { mutableStateOf<String?>(null) }
    var confirmAutoStop by rememberSaveable(key) { mutableStateOf(false) }
    val startApproved = {
            autoState = "creating"
            create(true) { m ->
                if (m != null) {
                    autoMissionId = m.id
                    autoState = "done"
                    // 幂等命中已运行工单时 mission.start 会抛 not-startable——仅 draft 态才启动
                    if (m.status == "draft") vm.startMission(m.id)
                } else autoState = "idle" // 创建失败降级为普通卡，用户可手动编辑重试
            }
    }
    if (autoState == "creating" || autoState == "done") {
        Card(
            Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f)),
        ) {
            Column(Modifier.padding(10.dp)) {
                Text(goal, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(6.dp))
                if (autoState == "creating") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.width(16.dp).height(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(S.missionAutoCreating, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                } else {
                    Text("✓ ${S.missionAutoStarted}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
                    Row {
                        autoMissionId?.let { mid ->
                            TextButton(onClick = { vm.openMission(mid) }) { Text(S.missionView) }
                            TextButton(onClick = { confirmAutoStop = true }) { Text(S.missionStop) }
                        }
                    }
                }
            }
        }
        if (confirmAutoStop) {
            AlertDialog(
                onDismissRequest = { confirmAutoStop = false },
                title = { Text(S.missionStop) },
                text = { Text("${S.missionStopConfirm}\n\n$goal") },
                confirmButton = {
                    TextButton(onClick = {
                        confirmAutoStop = false
                        autoMissionId?.let { vm.stopMission(it) }
                    }) { Text(S.missionStop) }
                },
                dismissButton = { TextButton(onClick = { confirmAutoStop = false }) { Text(S.cancel) } },
            )
        }
        return
    }
    Card(
        Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f)),
    ) {
        Column(Modifier.padding(10.dp)) {
            if (created) {
                Text("✓ ${S.missionCreatedOk}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
                return@Column
            }
            Text(S.missionDraftCard, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val existingRoomMission = room?.let { r ->
                vm.missions.filter { it.roomId == r.roomId && it.status != "closed" && it.status != "failed" }
                    .minByOrNull { it.createdAt }
            }
            if (existingRoomMission != null) {
                Text(S.missionExistingActive, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(onClick = { vm.openMission(existingRoomMission.id) }) { Text(S.missionOpenExisting) }
                return@Column
            }
            OutlinedTextField(value = goal, onValueChange = { goal = it }, label = { Text(S.missionGoal) }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(value = criteria, onValueChange = { criteria = it }, label = { Text(S.missionCriteria) }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = scopeText, onValueChange = { scopeText = it }, label = { Text(S.missionScope) }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(value = constraints, onValueChange = { constraints = it }, label = { Text(S.missionConstraints) }, modifier = Modifier.fillMaxWidth())
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { dismissed = true }, enabled = !busy) { Text(S.missionDismissDraft) }
                Spacer(Modifier.weight(1f))
                TextButton(
                    enabled = !busy && goal.isNotBlank() && lines(criteria).isNotEmpty(),
                    onClick = {
                        if (autoRun) { startApproved(); return@TextButton }
                        busy = true
                        create(true) { m ->
                            busy = false
                            if (m != null) {
                                created = true
                                if (m.status == "draft") vm.startMission(m.id)
                            }
                        }
                    },
                ) { Text(S.missionCreateAndStart) }
            }
        }
    }
}

// ---- 房史工单锚卡（kind:"mission" 条目）——工单×编排融合卡 ----

/** 融合卡=工单唯一时间线表面。分层：头=类型+状态徽标+reasonCode+返工 lineage；
 *  goal 2 行截断点击展开；验收标准默认折叠；执行进度节按 flowId join 房间实时
 *  flow（快照兜底），active 默认展开、含进度条+任务列表+重试/中断；footer 按
 *  status 语境化（draft=启动 / active=补充·停止 / review=验收主按钮+返工），
 *  低频操作收 ⋯；closed 整卡塌缩单行，点击展开只读详情。 */
@Composable
fun MissionAnchorCard(item: ChatItem.Mission, vm: ChatViewModel, S: Strings) {
    val live = vm.missions.firstOrNull { it.id == item.missionId }
    var fetched by remember(item.missionId) { mutableStateOf<Boolean?>(null) }
    androidx.compose.runtime.LaunchedEffect(item.missionId, live == null) {
        if (live == null && fetched == null) vm.fetchMission(item.missionId) { fetched = it != null }
    }
    // 懒查 404/失败 → 快照按已结束渲染，动作禁用
    val status = live?.status ?: (if (fetched == false) "closed" else item.status)
    val goal = live?.goal?.takeIf { it.isNotBlank() } ?: item.goal
    val criteria = if (live != null) {
        live.acceptanceCriteria.mapIndexed { i, text -> ChatItem.MissionCriterion(i, text) }
    } else item.criteria
    var expanded by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var detailOpen by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var flowOpenChoice by rememberSaveable(item.missionId) { mutableStateOf<Boolean?>(null) }
    var shownTasks by remember(item.missionId) { mutableStateOf(20) }
    var showNote by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var note by rememberSaveable(item.missionId) { mutableStateOf("") }
    var showRework by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var reworkNote by rememberSaveable(item.missionId) { mutableStateOf("") }
    var showSupp by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var suppText by rememberSaveable(item.missionId) { mutableStateOf("") }
    var menu by remember { mutableStateOf(false) }
    var confirmStop by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmStart by remember { mutableStateOf(false) }
    var schedOpen by remember { mutableStateOf(false) }
    var schedTime by rememberSaveable(item.missionId) { mutableStateOf("09:00") }
    var schedAuto by rememberSaveable(item.missionId) { mutableStateOf(false) }
    var schedAutoConfirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var cardError by remember(item.missionId) { mutableStateOf<String?>(null) }
    val canAct = live != null
    // 执行进度节：flowId 匹配时 join 房间实时 flow（重试/中断可达），快照兜底只读；
    // prompt 模式无 flow → 本节自然不出现
    val liveFlow = live?.flowId?.let { fid -> vm.flow?.takeIf { it.flowId == fid } }
    val execFlow = liveFlow ?: live?.flow?.let { vm.parseMissionFlow(it, live.roomId) }

    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))) {
        if (status == "closed" && !detailOpen) {
            Row(
                Modifier.fillMaxWidth().clickable { detailOpen = true }.padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "✓ ${S.missionSection} · ${missionStatusLabel(S, status)} · $goal",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        } else {
        Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(S.missionSection, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(6.dp))
                Text(missionStatusLabel(S, status), style = MaterialTheme.typography.labelSmall, color = missionColor(status))
                live?.reasonCode?.let {
                    Text("· ${missionReasonLabel(S, it)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.tertiary)
                }
                live?.parentMissionId?.let {
                    Text(" · ${S.missionReworkChild}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Text(
                goal,
                style = MaterialTheme.typography.bodySmall,
                maxLines = if (expanded) Int.MAX_VALUE else 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable { expanded = !expanded },
            )
            live?.let { GoalChip(missionGoalSnap(it, vm.sessionGoals), S) }
            if (criteria.isNotEmpty()) {
                Text(
                    S.missionAnchorProgress.format(criteria.size),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 4.dp),
                )
                if (expanded) {
                    criteria.forEach { c ->
                        Text(
                            "${c.index + 1}. ${c.text}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            if (execFlow != null) {
                val flow = execFlow
                val flowShown = flowOpenChoice ?: (status == "active")
                val phaseLabel = when (flow.phase) {
                    "planning" -> S.phasePlanning
                    "awaiting-input" -> S.flowAwaitingInput
                    "working" -> S.phaseWorking
                    "reviewing" -> S.phaseReviewing
                    "summarizing" -> S.phaseSummarizing
                    "awaiting-retry" -> S.phaseAwaitingRetry
                    "done" -> S.phaseDone
                    "cancelled" -> S.phaseCancelled
                    else -> flow.phase
                }
                val p = flow.progress
                Row(
                    Modifier.fillMaxWidth().clickable { flowOpenChoice = !flowShown }.padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "${if (flowShown) "▾" else "▸"} ${S.flowTitleRoom} · $phaseLabel" +
                            if (p.total > 0) {
                                " · " + S.flowProgressFmt.format(p.done, p.total, p.running, p.pending) +
                                    if (p.failed > 0) S.flowProgressFailed.format(p.failed) else ""
                            } else "",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (p.total > 0) {
                    LinearProgressIndicator(
                        progress = { p.done.toFloat() / p.total },
                        modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                    )
                }
                flow.failureMessage?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
                if (flowShown) {
                    val flowKey = flow.flowId.ifEmpty { item.missionId }
                    val navT = vm.missionExecutionTarget
                    val navTaskId = if (ChatViewModel.missionFlowNavMatch(navT, vm.currentRoom?.roomId, flow.flowId)) navT?.taskId else null
                    val canCancel = liveFlow != null && flow.phase !in setOf("done", "summarizing", "reviewing", "cancelled")
                    val showRetry = liveFlow != null && flow.phase == "awaiting-retry"
                    Column {
                        val visibleTasks = visibleFlowTasks(flow.tasks, shownTasks, navTaskId)
                        visibleTasks.forEach { task ->
                            androidx.compose.runtime.key(flowKey, task.id) {
                                FlowTaskRow(task, flowKey, showRetry, vm, flow.roomId) { vm.retryTask(task.id) }
                            }
                        }
                        if (visibleTasks.size < flow.tasks.size) {
                            TextButton(onClick = { shownTasks += 20 }) { Text(S.showMoreTasks) }
                        }
                    }
                    if (canCancel || showRetry) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            if (canCancel) {
                                OutlinedButton(
                                    onClick = { vm.cancelFlow() },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) { Text(S.interruptFlow, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error) }
                            }
                            if (showRetry) {
                                if (canCancel) Spacer(Modifier.width(8.dp))
                                OutlinedButton(
                                    onClick = { vm.retryFailedTasks() },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) { Text(S.retryAllFailed, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
                            }
                        }
                    }
                }
            }
            live?.let { m ->
                if (m.supplements.isNotEmpty()) {
                    Text(S.supplementCount.format(m.supplements.size), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    m.supplements.takeLast(3).forEach { s ->
                        Text("· ${s.text.take(200)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
                m.reworkReason?.let { Text("${S.missionReworkReason}: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                m.acceptanceNote?.let { Text("${S.missionAcceptedNote}: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                m.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            }
            androidx.compose.foundation.layout.FlowRow {
                when (status) {
                    "review" -> {
                        Button(
                            enabled = canAct && !busy,
                            onClick = {
                                busy = true
                                vm.acceptMission(item.missionId, note.trim()) { ok ->
                                    busy = false
                                    cardError = if (ok) null else vm.missionError
                                }
                            },
                        ) { Text(S.missionAccept) }
                        TextButton(onClick = { showRework = !showRework }, enabled = canAct) { Text(S.missionRework) }
                    }
                    "draft" -> {
                        Button(enabled = canAct && !busy, onClick = { confirmStart = true }) { Text(S.missionStart) }
                    }
                    "active" -> {
                        TextButton(onClick = { showSupp = !showSupp; suppText = "" }, enabled = canAct) { Text(S.missionSupplement) }
                        if (live?.reasonCode == "awaiting-retry") {
                            TextButton(
                                onClick = { busy = true; vm.retryMission(item.missionId) { busy = false } },
                                enabled = canAct && !busy,
                            ) { Text(S.missionRetry) }
                        }
                        TextButton(onClick = { confirmStop = true }, enabled = canAct && !busy) {
                            Text(S.missionStop, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
                Box {
                    TextButton(onClick = { menu = true }) { Text(S.more) }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        if (status == "draft") {
                            DropdownMenuItem(text = { Text(S.missionSchedule) }, onClick = {
                                menu = false; schedOpen = true; schedAuto = false; schedAutoConfirm = false
                            }, enabled = canAct)
                        }
                        if (status == "review") {
                            DropdownMenuItem(text = { Text(S.missionStop, color = MaterialTheme.colorScheme.error) }, onClick = {
                                menu = false; confirmStop = true
                            }, enabled = canAct)
                        }
                        if (status == "closed") {
                            DropdownMenuItem(text = { Text(S.missionRework) }, onClick = {
                                menu = false; showRework = true
                            }, enabled = canAct)
                        }
                        DropdownMenuItem(text = { Text(S.missionDelete, color = MaterialTheme.colorScheme.error) }, onClick = {
                            menu = false; confirmDelete = true
                        }, enabled = canAct)
                    }
                }
            }
            if (status == "review") {
                if (!showNote) {
                    Text(
                        S.missionNoteOptional,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.clickable { showNote = true }.padding(vertical = 2.dp),
                    )
                } else {
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it },
                        label = { Text(S.missionNoteOptional) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            if (status == "active" && showSupp) {
                OutlinedTextField(value = suppText, onValueChange = { suppText = it }, modifier = Modifier.fillMaxWidth())
                Text(S.missionSupplementHint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(
                    onClick = {
                        busy = true
                        vm.supplementMission(item.missionId, suppText) { ok ->
                            busy = false
                            if (ok) { showSupp = false; suppText = "" }
                        }
                    },
                    enabled = suppText.isNotBlank() && canAct && !busy,
                ) { Text(S.missionSupplement) }
            }
            cardError?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
            if (showRework && status in listOf("review", "closed")) {
                androidx.compose.foundation.layout.FlowRow {
                    for (chip in listOf(S.missionReworkChipWrong, S.missionReworkChipMissing, S.missionReworkChipOfftrack)) {
                        TextButton(onClick = { reworkNote = chip }) { Text(chip) }
                    }
                }
                OutlinedTextField(
                    value = reworkNote,
                    onValueChange = { reworkNote = it },
                    label = { Text(S.missionReworkNote) },
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton(
                    enabled = reworkNote.isNotBlank() && canAct && !busy,
                    onClick = {
                        busy = true
                        vm.reworkMission(item.missionId, reworkNote.trim()) { ok ->
                            busy = false
                            if (ok != null) { showRework = false; reworkNote = "" }
                        }
                    },
                ) { Text(S.missionRework) }
            }
        }
        }
    }
    if (confirmStart) {
        AlertDialog(
            onDismissRequest = { confirmStart = false },
            title = { Text(S.missionStart) },
            text = { Text("${S.missionStartConfirm}\n\n$goal\n${S.missionRiskNotice}") },
            confirmButton = {
                TextButton(onClick = {
                    busy = true; vm.startMission(item.missionId) { busy = false }; confirmStart = false
                }) { Text(S.missionStart) }
            },
            dismissButton = { TextButton(onClick = { confirmStart = false }) { Text(S.cancel) } },
        )
    }
    if (confirmStop) {
        AlertDialog(
            onDismissRequest = { confirmStop = false },
            title = { Text(S.missionStop) },
            text = { Text(S.missionStopConfirm) },
            confirmButton = {
                TextButton(onClick = {
                    busy = true; vm.stopMission(item.missionId) { busy = false }; confirmStop = false
                }) { Text(S.missionStop, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmStop = false }) { Text(S.cancel) } },
        )
    }
    if (confirmDelete) {
        val active = status == "active"
        val blocked = status == "review"
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(S.missionDelete) },
            text = { Text(if (blocked) S.missionDeleteBlocked else "${S.missionDeleteConfirm}${if (active) "\n${S.missionDeleteActiveHint}" else ""}") },
            confirmButton = {
                if (!blocked) {
                    TextButton(onClick = {
                        busy = true; vm.deleteMission(item.missionId, force = active) { busy = false }; confirmDelete = false
                    }) { Text(S.missionDelete, color = MaterialTheme.colorScheme.error) }
                }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text(S.cancel) } },
        )
    }
    if (schedOpen && live != null) {
        val m = live
        val rm = vm.rooms.firstOrNull { it.roomId == m.roomId }
        AlertDialog(
            onDismissRequest = { schedOpen = false; schedAutoConfirm = false },
            title = { Text(S.missionSchedule) },
            text = {
                Column {
                    Text("${S.missionFrozenContract}: ${m.goal}", style = MaterialTheme.typography.bodySmall)
                    m.acceptanceCriteria.forEach { Text("· $it", style = MaterialTheme.typography.bodySmall) }
                    if (m.scope.isNotBlank()) Text("${S.missionScope}: ${m.scope}", style = MaterialTheme.typography.bodySmall)
                    if (m.constraints.isNotEmpty()) Text(m.constraints.joinToString("；"), style = MaterialTheme.typography.bodySmall)
                    Text(S.missionScheduleDraftOnly, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(value = schedTime, onValueChange = { schedTime = it }, label = { Text(S.missionTimeLabel) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.Checkbox(checked = schedAuto, onCheckedChange = { schedAuto = it; schedAutoConfirm = false })
                        Text(S.missionAutoStart, style = MaterialTheme.typography.bodySmall)
                    }
                    if (schedAuto) Text(S.missionAutoStartConfirm, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (schedAuto && !schedAutoConfirm) { schedAutoConfirm = true; return@TextButton }
                    busy = true
                    vm.createMissionSchedule(m.goal.take(40), m.roomId, rm?.name ?: m.roomId, "${S.missionSchedule}: ${m.goal.take(80)}", schedTime, m.id, schedAuto) { ok -> busy = false; if (ok) schedOpen = false }
                }, enabled = !busy) { Text(S.missionScheduleSave) }
            },
            dismissButton = { TextButton(onClick = { schedOpen = false; schedAutoConfirm = false }) { Text(S.cancel) } },
        )
    }
}
