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
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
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
import com.agenthub.FlowInfo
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

/** 工单卡 goal 联合：优先取 owner 会话实时快照（objective 前 40 字双向前缀匹配防串单，仅 active/running 投映）；
 *  后端未上报原生 goal 时用工单契约文本合成等价徽标，保证跨后端一致的可观测性 */
fun missionGoalSnap(m: Mission, sessionGoals: Map<String, JsonObject>): JsonObject? {
    val a = m.goal.trim().take(40)
    if (a.isEmpty() || m.status in listOf("closed", "review")) return null
    val sid = (m.execution?.get("sessionId") as? JsonPrimitive)?.contentOrNull ?: m.ownerSessionId
    val g = sessionGoals[sid]
    if (g != null) {
        val st = (g["status"] as? JsonPrimitive)?.contentOrNull
        if (st == "active" || st == "running") {
            val obj = (g["objective"] as? JsonPrimitive)?.contentOrNull?.trim() ?: return null
            val b = obj.take(40)
            return if (b.isNotEmpty() && (a.startsWith(b) || b.startsWith(a))) g else null
        }
    }
    return JsonObject(mapOf("status" to JsonPrimitive("active"), "objective" to JsonPrimitive(a)))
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

private fun flowWaitingKindLabel(kind: String, S: Strings): String? = when (kind) {
    "user-clarification" -> S.flowWaitingKindUserClarification
    "help-user" -> S.flowWaitingKindHelpUser
    "peer-help" -> S.flowWaitingKindPeerHelp
    "member-busy" -> S.flowWaitingKindMemberBusy
    "user-retry" -> S.flowWaitingKindUserRetry
    "budget" -> S.flowWaitingKindBudget
    "conductor-busy" -> S.flowWaitingKindConductorBusy
    else -> null
}

private fun flowWaitingActionLabel(action: String, S: Strings): String? = when (action) {
    "answer" -> S.flowWaitingActionAnswer
    "wait" -> S.flowWaitingActionWait
    "stop" -> S.flowWaitingActionStop
    "retry" -> S.flowWaitingActionRetry
    "reassign" -> S.flowWaitingActionReassign
    else -> null
}

data class FlowWaitingView(
    val title: String,
    val waitingUser: Boolean,
    val question: String? = null,
    val member: String? = null,
    val targetMember: String? = null,
    val actions: List<String> = emptyList(),
)

/** 结构化 waiting 优先；缺失或未知 kind 回退旧字符串 waitingFor / tasks.waitingFor */
fun flowWaitingView(flow: FlowInfo, S: Strings): FlowWaitingView? {
    val w = flow.waiting
    if (w != null && w.kind.isNotBlank()) {
        val title = flowWaitingKindLabel(w.kind, S) ?: run {
            val legacy = w.waitingFor
            when {
                legacy == "user" -> S.flowWaitingUser
                legacy.isNotBlank() -> S.flowWaitingWaitForFmt.format(legacy)
                else -> S.flowWaitingWaitForFmt.format(w.kind)
            }
        }
        return FlowWaitingView(
            title = title,
            waitingUser = w.waitingFor == "user" || w.kind in setOf("user-clarification", "help-user", "user-retry"),
            question = w.question?.takeIf { it.isNotBlank() },
            member = w.member?.takeIf { it.isNotBlank() },
            targetMember = w.targetMember?.takeIf { it.isNotBlank() },
            actions = w.nextActions.mapNotNull { flowWaitingActionLabel(it, S) },
        )
    }
    val legacy = flow.waitingFor?.takeIf { it.isNotBlank() }
        ?: (if (flow.tasks.any { it.waitingFor == "user" }) "user" else null)
        ?: return null
    return FlowWaitingView(
        title = if (legacy == "user") S.flowWaitingUser else S.flowWaitingWaitForFmt.format(legacy),
        waitingUser = legacy == "user",
    )
}

/** flow 卡片/工单锚卡共用的等待提示（正在等什么 + 原因 + 相关成员 + 下一步可选） */
@Composable
fun FlowWaitingNotice(flow: FlowInfo, S: Strings) {
    val w = flowWaitingView(flow, S) ?: return
    Surface(
        color = if (w.waitingUser) MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.45f)
        else MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.45f),
        shape = RoundedCornerShape(6.dp),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
            Text(
                "⏳ ${S.flowWaitingTitle} · ${w.title}",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
            )
            w.question?.let {
                Text(
                    "${S.flowWaitingQuestionLabel}: $it",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            val meta = buildList {
                w.member?.let { add(S.flowWaitingRequesterFmt.format(it)) }
                w.targetMember?.let { add(S.flowWaitingTargetFmt.format(it)) }
            }
            if (meta.isNotEmpty()) {
                Text(
                    meta.joinToString(" · "),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (w.actions.isNotEmpty()) {
                Text(
                    "${S.flowWaitingNextActionsLabel}: ${w.actions.joinToString(" · ")}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** 验收矩阵逐条对照：satisfied / failed(blocked) / unverified + 证据摘要 */
@Composable
fun AcceptanceMatrixBlock(flow: FlowInfo, S: Strings) {
    val m = flow.acceptanceMatrix ?: return
    if (m.items.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(S.flowMatrixTitle, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
        Text(
            S.flowMatrixSummaryFmt.format(m.total.takeIf { it > 0 } ?: m.items.size, m.satisfied, m.blocked, m.unverified),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        m.items.forEachIndexed { i, item ->
            val st = when (item.status) {
                "satisfied" -> "satisfied"
                "blocked", "failed" -> "failed"
                else -> "unverified"
            }
            val label = when (st) {
                "satisfied" -> S.flowMatrixSatisfied
                "failed" -> S.flowMatrixFailed
                else -> S.flowMatrixUnverified
            }
            val tone = when (st) {
                "satisfied" -> MaterialTheme.colorScheme.primary
                "failed" -> MaterialTheme.colorScheme.error
                else -> MaterialTheme.colorScheme.onSurfaceVariant
            }
            Column(Modifier.padding(vertical = 2.dp)) {
                Text(
                    "${i + 1}. [$label] ${item.criterion}",
                    style = MaterialTheme.typography.bodySmall,
                    color = tone,
                )
                if (item.evidence.isEmpty()) {
                    if (st != "satisfied") {
                        Text(
                            "   ${S.flowMatrixNoEvidence}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    item.evidence.forEach { e ->
                        val parts = buildList {
                            if (e.summary.isNotBlank()) add(e.summary)
                            e.exitCode?.let { add(S.flowMatrixExitFmt.format(it)) }
                            e.by?.takeIf { it.isNotBlank() }?.let { add(it) }
                            e.verdict?.takeIf { it.isNotBlank() }?.let { add(it) }
                            if (isEmpty() && e.kind.isNotBlank()) add(e.kind)
                        }
                        Text(
                            "   · ${parts.joinToString(" · ")}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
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
fun MissionCleanupSection(vm: ChatViewModel, S: Strings) {
    val groups = vm.missions.filter { it.status != "closed" }
        .groupBy { it.roomId }
        .mapValues { (_, list) -> list.sortedWith(compareBy({ it.createdAt }, { it.id })) }
    if (groups.isEmpty()) return
    var busyKey by remember { mutableStateOf<String?>(null) }
    var confirmClose by remember { mutableStateOf<Mission?>(null) }
    var confirmAll by remember { mutableStateOf<Pair<String, Int>?>(null) }
    var expanded by rememberSaveable { mutableStateOf(false) }
    if (!expanded) {
        Row(
            Modifier.fillMaxWidth().clickable { expanded = true }.padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "▸ ${S.missionCleanupTitle} (${groups.values.sumOf { it.size }})",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    if (!expanded) return
    Card(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
    ) {
        Column(Modifier.padding(12.dp)) {
            Text(
                "▾ ${S.missionCleanupTitle} (${groups.values.sumOf { it.size }})",
                style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.clickable { expanded = false },
            )
            groups.forEach { (roomId, missions) ->
                val roomName = vm.rooms.firstOrNull { it.roomId == roomId }?.name ?: roomId
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.Top) {
                    Column(Modifier.weight(1f)) {
                        Text(roomName, style = MaterialTheme.typography.bodyMedium)
                        missions.forEach { m ->
                            Text(
                                "${missionStatusLabel(S, m.status)} · ${m.goal}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Row {
                                TextButton(onClick = { vm.openMission(m.id) }, enabled = busyKey == null) { Text(S.missionOpenExisting) }
                                TextButton(onClick = { confirmClose = m }, enabled = busyKey == null) { Text(S.missionClose) }
                            }
                        }
                    }
                    TextButton(
                        onClick = { confirmAll = roomId to missions.size },
                        enabled = busyKey == null,
                    ) { Text(S.missionCloseAll) }
                }
            }
        }
    }
    confirmClose?.let { m ->
        AlertDialog(
            onDismissRequest = { confirmClose = null },
            title = { Text(S.missionClose) },
            text = { Text("${S.missionStopConfirm}\n\n${m.goal}") },
            confirmButton = {
                TextButton(onClick = {
                    confirmClose = null
                    busyKey = m.id
                    vm.stopMission(m.id) { busyKey = null }
                }) { Text(S.missionClose) }
            },
            dismissButton = { TextButton(onClick = { confirmClose = null }) { Text(S.cancel) } },
        )
    }
    confirmAll?.let { target ->
        val roomId = target.first
        val count = target.second
        AlertDialog(
            onDismissRequest = { confirmAll = null },
            title = { Text(S.missionCloseAll) },
            text = { Text(S.missionCloseAllConfirm.format(count)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmAll = null
                    busyKey = "all:$roomId"
                    vm.closeAllMissions(roomId) { busyKey = null }
                }) { Text(S.missionCloseAll) }
            },
            dismissButton = { TextButton(onClick = { confirmAll = null }) { Text(S.cancel) } },
        )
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


// ---- 聊天内工单草稿卡（```mission JSON 块 → 合同展示卡；物化由 hub 在条目定稿时执行） ----

/** 块编号→JSON 对：index 含 malformed 占位槽位（与 hub sourceId 确定性一致） */
data class MissionBlock(val index: Int, val raw: String, val json: kotlinx.serialization.json.JsonObject?)

private const val jsWhitespace = "[\\p{Z}\\t-\\r\\uFEFF]"
private val fenceCloseRe = Regex("^${jsWhitespace}{0,3}(`+)${jsWhitespace}*$")
private val fenceOpenRe = Regex("^${jsWhitespace}{0,3}(`{3,})(.*)$")
private val missionInfoRe = Regex("^mission\\s*$", RegexOption.IGNORE_CASE)

/** 行扫描提取顶层 ```mission 围栏块——与 hub/src/mission-materializer.ts 的
 *  extractMissionBlocks 逐字节同构（CommonMark 围栏宽度语义；嵌套不提取；malformed
 *  消耗编号槽位；EOF 隐式闭合）。双端等价由 hub mission-draft-parity 契约测试钉死。 */
fun extractMissionBlocks(text: String): List<MissionBlock> {
    val blocks = mutableListOf<MissionBlock>()
    var fenceLen = 0
    var inMission = false
    val buf = mutableListOf<String>()
    fun flush() {
        val raw = buf.joinToString("\n").trim()
        val json = runCatching {
            kotlinx.serialization.json.Json.parseToJsonElement(raw).jsonObject
        }.getOrNull()
        blocks.add(MissionBlock(blocks.size, raw, json))
    }
    for (rawLine in text.split("\n")) {
        val line = rawLine.removeSuffix("\r")
        if (fenceLen > 0) {
            val close = fenceCloseRe.find(line)
            if (close != null && close.groupValues[1].length >= fenceLen) {
                if (inMission) flush()
                fenceLen = 0
                inMission = false
            } else if (inMission) buf.add(line)
            continue
        }
        val open = fenceOpenRe.find(line) ?: continue
        fenceLen = open.groupValues[1].length
        if (missionInfoRe.matches(open.groupValues[2].trim())) {
            inMission = true
            buf.clear()
        }
    }
    if (inMission) flush()
    return blocks
}

fun parseMissionDrafts(text: String): List<Pair<Int, kotlinx.serialization.json.JsonObject>> =
    extractMissionBlocks(text).mapNotNull { b -> b.json?.let { b.index to it } }

@Composable
fun MissionDraftCards(text: String, vm: ChatViewModel, sourceId: String? = null) {
    val drafts = parseMissionDrafts(text)
    if (drafts.isEmpty()) return
    val S = LocalStrings.current
    Column {
        drafts.forEach { (i, draft) -> MissionDraftCard(draft, vm, S, key = i, sourceId = sourceId?.let { "$it:$i" }) }
    }
}

/** 合同展示卡（纯展示）：hub materializer 在条目定稿时创建即启动，occupied/malformed 落
 *  时间线 system 条目说明。卡片展示完整合同与关联工单状态——无客户端物化、无 fresh 窗、
 *  无 latest/actionable、无浏览抑制，自然不存在"历史草稿/stale"态。sourceId
 *  （history:<rowId>:<i>）与 hub 确定性键同构，命中即直链工单卡。 */
@Composable
private fun MissionDraftCard(draft: kotlinx.serialization.json.JsonObject, vm: ChatViewModel, S: Strings, key: Int, sourceId: String?) {
    val room = vm.currentRoom
    val session = vm.currentSession
    if (room == null && session == null) return
    // 畸形草稿兜底：字段值非 string primitive（对象/数组）时 jsonPrimitive 会抛——一律 runCatching 降级为空串
    val prim = { el: kotlinx.serialization.json.JsonElement? ->
        el?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }
    }
    val arrOrStr = { el: kotlinx.serialization.json.JsonElement? ->
        el?.let {
            runCatching { it.jsonArray.joinToString("\n") { v -> v.jsonPrimitive.content } }.getOrNull()
                ?: prim(it)
        } ?: ""
    }
    val lines = { v: String -> v.split("\n").map { it.trim() }.filter { it.isNotEmpty() } }
    val goal = prim(draft["goal"])?.trim().orEmpty()
    val criteria = lines(arrOrStr(draft["acceptanceCriteria"]))
    val scopeText = prim(draft["scope"])?.trim().orEmpty()
    val constraints = lines(arrOrStr(draft["constraints"]))
    val retries = (prim(draft["maxAutoRetries"])?.toIntOrNull() ?: 0).coerceIn(0, 3)
    val ownerRaw = prim(draft["owner"])?.trim().orEmpty()
    // 缺必填项不渲染（空模板/畸形草稿无视觉残留——hub 已落 system 条目如实说明，不重复展示）
    if (goal.isBlank() || criteria.isEmpty()) return
    var expanded by remember(key, sourceId) { mutableStateOf(false) }
    var confirmStop by remember(key, sourceId) { mutableStateOf<Mission?>(null) }
    // 已物化工单：按确定性 sourceId 反查（hub 写入时同源）
    val sourceMission = sourceId?.let { sid -> vm.missions.firstOrNull { it.sourceId == sid } }
    // 已持久化但未物化且房/会话占用中：如实指向占用工单（hub 亦落 system 条目说明）
    val occupied = if (sourceMission == null && sourceId != null) {
        room?.let { r -> vm.missions.firstOrNull { it.roomId == r.roomId && it.status == "active" } }
            ?: session?.let { s -> vm.missions.firstOrNull { it.boundSessionId == s.sessionId && it.status == "active" } }
    } else null
    val visibleMission = sourceMission ?: occupied
    val statusText = when {
        sourceMission != null -> if (sourceMission.status == "draft") S.missionDraftPending else S.missionAutoStarted
        sourceId == null -> S.missionAutoCreating
        occupied != null -> S.missionDraftRoomActive
        else -> S.missionAutoFailed
    }
    Card(
        Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f)),
    ) {
        Column(Modifier.padding(10.dp)) {
            Text(S.missionAutoCard, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(goal, style = MaterialTheme.typography.bodyMedium, maxLines = if (expanded) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis)
            if (expanded) {
                Spacer(Modifier.height(6.dp))
                Text("${S.missionCriteriaShort}：", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                criteria.forEach { Text("· $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                if (scopeText.isNotBlank()) Text("${S.missionScope}：$scopeText", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (constraints.isNotEmpty()) Text("${S.missionConstraints}：${constraints.joinToString("；")}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("${S.missionOwner}：${ownerRaw.ifBlank { S.missionOwnerAuto }}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("${S.missionAutoRetries}：$retries", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) S.missionCollapse else S.missionExpand)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    (visibleMission?.let { "${missionStatusLabel(S, it.status)} · " } ?: "") + statusText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (visibleMission != null) {
                Row {
                    TextButton(onClick = { vm.openMission(visibleMission.id) }) { Text(S.missionOpenTitle) }
                    if (visibleMission.status == "active") {
                        TextButton(onClick = { confirmStop = visibleMission }) { Text(S.missionStop) }
                    }
                }
            }
        }
    }
    confirmStop?.let { target ->
        AlertDialog(
            onDismissRequest = { confirmStop = null },
            title = { Text(S.missionStop) },
            text = { Text("${S.missionStopConfirm}\n\n${target.goal}") },
            confirmButton = {
                TextButton(onClick = {
                    confirmStop = null
                    vm.stopMission(target.id)
                }) { Text(S.missionStop) }
            },
            dismissButton = { TextButton(onClick = { confirmStop = null }) { Text(S.cancel) } },
        )
    }
}

// ---- 房史工单锚卡（kind:"mission" 条目）——工单×编排融合卡 ----

/** 融合卡=工单唯一时间线表面。分层：头=类型+状态徽标+reasonCode+返工 lineage；
 *  goal 2 行截断点击展开；验收标准默认折叠；执行进度节按 flowId join 房间实时
 *  flow（快照兜底），active 默认展开、含进度条+任务列表+重试/中断；footer 按
 *  status 语境化（draft=启动 / active=补充·停止 / review=返工），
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
                FlowWaitingNotice(flow, S)
                AcceptanceMatrixBlock(flow, S)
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
