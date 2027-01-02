package com.agenthub.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale
import java.text.DateFormat
import java.text.SimpleDateFormat

import android.content.ClipData
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.runtime.produceState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.FormatQuote
import androidx.compose.material.icons.filled.QuestionAnswer
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import com.agenthub.ui.MarkdownText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import com.agenthub.ArtifactInfo
import com.agenthub.BlackboardEntry
import com.agenthub.EventInfo
import com.agenthub.Attachment
import com.agenthub.ChatItem
import com.agenthub.ChatListItem
import com.agenthub.ChatViewModel
import com.agenthub.DownloadRequest
import com.agenthub.HistoryExportRequest
import com.agenthub.FileTreeNode
import com.agenthub.FileTreeRoot
import com.agenthub.Screen
import com.agenthub.ContextUsage
import com.agenthub.CompactionLiveState
import com.agenthub.ElicitationField
import com.agenthub.FlowTask
import com.agenthub.TokenUsage
import com.agenthub.quotaCapable
import com.agenthub.sessionCapsFor
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

private fun formatNumber(n: Long): String = when {
    n >= 1_000_000 -> String.format("%.1fM", n / 1_000_000.0)
    n >= 1_000 -> String.format("%.1fk", n / 1_000.0)
    else -> n.toString()
}

private data class FileRefItem(val name: String, val path: String, val isDir: Boolean)

internal fun formatArtifactTime(at: Long): String {
    val instant = Instant.ofEpochMilli(at)
    val zone = ZoneId.systemDefault()
    val date = instant.atZone(zone).toLocalDate()
    val now = LocalDate.now(zone)
    val pattern = if (date == now) "HH:mm" else "M/d HH:mm"
    val formatter = SimpleDateFormat(pattern, Locale.getDefault())
    formatter.timeZone = java.util.TimeZone.getTimeZone(zone)
    return formatter.format(java.util.Date.from(instant))
}

private val AUTHOR_PALETTE = listOf(
    Color(0xFF8B5CF6), Color(0xFFF59E0B), Color(0xFF10B981), Color(0xFF3B82F6),
    Color(0xFFEC4899), Color(0xFF14B8A6), Color(0xFFF97316), Color(0xFF6366F1),
)

internal fun authorColor(author: String): Color {
    var h = 0
    for (c in author) h = h * 31 + c.code
    return AUTHOR_PALETTE[Math.floorMod(h, AUTHOR_PALETTE.size)]
}

@Composable
private fun DateSeparator(at: Long) {
    val S = LocalStrings.current
    val zone = ZoneId.systemDefault()
    val date = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    val now = LocalDate.now(zone)
    val label = when (date) {
        now -> S.dateToday
        now.minusDays(1) -> S.dateYesterday
        else -> DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.getDefault()).format(Date(at))
    }
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HorizontalDivider(
            Modifier.weight(1f),
            color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
        )
        Text(
            label,
            modifier = Modifier.padding(horizontal = 12.dp),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        HorizontalDivider(
            Modifier.weight(1f),
            color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
        )
    }
}

private fun sameDay(a: Long, b: Long): Boolean {
    if (a <= 0 || b <= 0) return false
    val zone = ZoneId.systemDefault()
    return Instant.ofEpochMilli(a).atZone(zone).toLocalDate() ==
        Instant.ofEpochMilli(b).atZone(zone).toLocalDate()
}

private fun sameChatAuthor(a: String, b: String): Boolean {
    if (a == b) return true
    // 兼容三种作者形态：裸名、`name (conn)` 旧格式、`name·type·origin` 新格式
    val sep = { it: String, other: String -> it.startsWith("$other (") || it.startsWith("$other·") }
    return sep(a, b) || sep(b, a)
}

/** 作者显示：新格式 `name·type·local|remote` 的 origin 尾段本地化；旧格式原样。仅 ≥3 段才按 origin 处理，成员名内嵌 · 不受影响 */
@Composable
private fun fmtAuthor(author: String): String {
    val S = LocalStrings.current
    val parts = author.split("·")
    val last = parts.last()
    val localized = when {
        parts.size >= 3 && last == "local" -> S.originLocal
        parts.size >= 3 && last == "remote" -> S.originRemote
        else -> return author
    }
    return parts.dropLast(1).joinToString("·") + "·" + localized
}

private fun ChatListItem.groupableAuthor(): Boolean = when (this) {
    is ChatListItem.FlowCard -> false
    is ChatListItem.ProcessGroup -> author.isNotBlank()
    is ChatListItem.Message -> author.isNotBlank()
    is ChatListItem.Other -> when (item) {
        is ChatItem.System, is ChatItem.Error -> false
        else -> author.isNotBlank()
    }
}

private fun TokenUsage.format(S: Strings): String = buildString {
    append("${S.tokenInput} ${formatNumber(inputTokens)} · ${S.tokenOutput} ${formatNumber(outputTokens)}")
    if (cachedReadTokens != null && cachedReadTokens > 0) append(" · ${S.tokenCached} ${formatNumber(cachedReadTokens)}")
    if (cachedWriteTokens != null && cachedWriteTokens > 0) append(" · ${S.tokenCachedWrite} ${formatNumber(cachedWriteTokens)}")
    if (thoughtTokens != null && thoughtTokens > 0) append(" · ${S.tokenThought} ${formatNumber(thoughtTokens)}")
    append(" · ${S.tokenTotal} ${formatNumber(totalTokens)}")
}

private fun ContextUsage.format(S: Strings): String = buildString {
    val max = if (size > 0) " / ${S.contextMax} ${formatNumber(size)}" else ""
    append("${S.context} ${formatNumber(used)}$max")
    if (costAmount != null && costCurrency != null) {
        append(" · ${costCurrency} ${String.format("%.4f", costAmount)}")
    }
}

private fun ContextUsage.formatCompact(S: Strings): String {
    val max = if (size > 0) " / ${formatNumber(size)}" else ""
    return "${S.context} ${formatNumber(used)}$max"
}

private data class ContextPressureRow(
    val sid: String,
    val name: String,
    val shortName: String,
    val usage: ContextUsage?,
    val ratio: Float?,
)

private fun contextPressureRatio(u: ContextUsage?): Float? =
    if (u == null || u.size <= 0) null else u.used.toFloat() / u.size.toFloat()

private fun contextPressureLevel(ratio: Float?): String = when {
    ratio == null -> "unknown"
    ratio >= 0.9f -> "critical"
    ratio >= 0.75f -> "warn"
    else -> "ok"
}

private fun contextPressureForMember(u: ContextUsage?, S: Strings): String {
    if (u == null) return S.contextPressureUnknown
    val raw = if (u.size > 0) "${formatNumber(u.used)}/${formatNumber(u.size)}" else formatNumber(u.used)
    val ratio = contextPressureRatio(u) ?: return raw
    return "$raw · ${(ratio * 100 + 0.5f).toInt()}%"
}

private fun compactionStateLabel(compaction: CompactionLiveState, S: Strings): String = when {
    compaction.status == "in_progress" -> S.compactionInProgress
    compaction.inferred -> S.compactionInferred
    else -> ""
}

private fun liveCompactionText(name: String, compaction: CompactionLiveState?, S: Strings): String {
    val label = compaction?.let { compactionStateLabel(it, S) }.orEmpty()
    return if (label.isEmpty()) "" else "$name · $label"
}

@Composable
private fun ContextPressureDetailsDialog(
    rows: List<ContextPressureRow>,
    vm: ChatViewModel,
    onDismiss: () -> Unit,
) {
    val S = LocalStrings.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(S.contextPressureLabel) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                rows.forEach { row ->
                    val compaction = vm.sessionCompactions[row.sid]
                    val live = compaction?.let { compactionStateLabel(it, S) }.orEmpty()
                    Text(
                        "${row.name} · ${contextPressureForMember(row.usage, S)}" + if (live.isNotEmpty()) " · $live" else "",
                        style = MaterialTheme.typography.bodySmall,
                        color = when (contextPressureLevel(row.ratio)) {
                            "critical" -> MaterialTheme.colorScheme.error
                            "warn" -> MaterialTheme.colorScheme.tertiary
                            else -> MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.padding(vertical = 3.dp),
                    )
                }
                Text(
                    S.contextPressureHeuristic,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.outline,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(S.ok) } },
    )
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun AttentionManager(vm: ChatViewModel) {
    if (!vm.showAttentionManager) return
    val S = LocalStrings.current
    val targets = vm.attentionItems.filter { vm.attentionCurrent(it) }.asReversed()
    AlertDialog(
        onDismissRequest = { vm.showAttentionManager = false },
        title = { Text(S.attentionNeeded) },
        text = {
            LazyColumn(Modifier.heightIn(max = 440.dp)) {
                if (targets.isEmpty()) item { Text(S.attentionLabels.getValue("empty")) }
                items(targets, key = { it.key }) { target ->
                    Column(Modifier.padding(vertical = 8.dp)) {
                        val room = vm.rooms.find { it.roomId == target.extras["navRoomId"] }
                        val session = vm.sessions.find { it.sessionId == target.extras["navSessionId"] }
                        Text(room?.name ?: session?.name ?: S.attentionNeeded, fontWeight = FontWeight.SemiBold)
                        Text(S.attentionLabels[target.kind] ?: S.attentionNeeded, style = MaterialTheme.typography.labelSmall)
                        if (target.label.isNotBlank()) Text(target.label, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        TextButton(onClick = { vm.showAttentionManager = false; vm.openAttentionTarget(target.extras) }) {
                            Text(S.attentionLabels.getValue("open"))
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { vm.showAttentionManager = false }) { Text(S.cancel) } },
    )
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun DeliveryManager(vm: ChatViewModel) {
    if (!vm.showDeliveryManager) return
    val S = LocalStrings.current
    var parked by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    val rows = vm.deliveryRecords.filter {
        (parked || vm.currentDelivery(it)) && it.status != "sent" && it.status != "dismissed"
    }
    // 同文同 scope 多记录：标注不同 clientMessageId 便于区分
    val dupKeys = rows.groupBy { it.scopeKey to it.text }.filter { it.value.size > 1 }.keys
    AlertDialog(
        onDismissRequest = { vm.showDeliveryManager = false },
        title = { Text(S.deliveryLabels.getValue("title")) },
        text = {
            Column {
                vm.deliveryError?.let { Text(S.deliveryLabels[it] ?: S.deliveryLabels.getValue("context"), color = MaterialTheme.colorScheme.error) }
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    if (rows.isEmpty()) item { Text(S.deliveryLabels.getValue("empty")) }
                    items(rows, key = { it.clientMessageId }) { record ->
                        val current = vm.currentDelivery(record)
                        Column(Modifier.padding(vertical = 8.dp)) {
                            Text(listOf(record.profileLabel, record.scopeLabel).filter { it.isNotBlank() }.joinToString(" / "))
                            Text(record.text, maxLines = 4, overflow = TextOverflow.Ellipsis)
                            if (record.attachmentNames.isNotEmpty()) Text(record.attachmentNames.joinToString())
                            Text(
                                when {
                                    record.status == "sending" || (record.status == "pending" && !record.deferred) ->
                                        S.deliveryLabels.getValue("sending")
                                    else -> S.deliveryLabels.getValue("undelivered")
                                },
                                style = MaterialTheme.typography.labelSmall,
                            )
                            if ((record.scopeKey to record.text) in dupKeys) {
                                Text(
                                    S.deliveryLabels["dupTag"]?.format(record.clientMessageId.takeLast(6)).orEmpty(),
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            }
                            if (!current) Text(S.deliveryLabels.getValue("parked"))
                            record.error?.let { Text(S.deliveryLabels[it] ?: S.deliveryLabels.getValue("context")) }
                            if (current) FlowRow {
                                TextButton(enabled = record.status != "sending",
                                    onClick = { vm.retryDelivery(record.clientMessageId) }) {
                                    Text(S.deliveryLabels.getValue("retrySend"))
                                }
                                TextButton(enabled = record.status != "sending",
                                    onClick = { removing = record.clientMessageId }) {
                                    Text(S.deliveryLabels.getValue("abandon"))
                                }
                            }
                        }
                    }
                }
                TextButton(onClick = { parked = !parked }) {
                    Text(S.deliveryLabels.getValue("include"), fontWeight = if (parked) FontWeight.Bold else FontWeight.Normal)
                }
            }
        },
        confirmButton = { TextButton(onClick = { vm.showDeliveryManager = false }) { Text(S.cancel) } },
    )
    removing?.let { id ->
        AlertDialog(
            onDismissRequest = { removing = null },
            text = { Text(S.deliveryLabels.getValue("confirm")) },
            confirmButton = { TextButton(onClick = { vm.dismissDeliveries(setOf(id), parked); removing = null }) {
                Text(S.deliveryLabels.getValue("remove"))
            } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(S.cancel) } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ChatScreen(vm: ChatViewModel, onMenuClick: () -> Unit = {}) {
    val S = LocalStrings.current
    val sessionKey = vm.composerKey()
    var input by remember(sessionKey) { mutableStateOf(vm.draftFor(sessionKey)) }
    // 历史回溯游标（-1 = 未浏览）：浏览/召回期间旁路草稿持久化，避免覆盖用户原草稿
    var histIndex by remember(sessionKey) { mutableStateOf(-1) }
    var savedDraft by remember(sessionKey) { mutableStateOf("") }
    var skipDraftFor by remember(sessionKey) { mutableStateOf<String?>(null) }
    fun applyRecalled(text: String) {
        if (text != input) {
            skipDraftFor = text
            input = text
        }
    }
    fun stepHistory(older: Boolean) {
        val list = vm.recallHistory()
        if (older) {
            if (histIndex < 0) {
                if (list.isEmpty()) return
                savedDraft = input
                histIndex = 0
                applyRecalled(list[0])
            } else if (histIndex + 1 <= list.lastIndex) {
                histIndex += 1
                applyRecalled(list[histIndex])
            }
        } else if (histIndex >= 0) {
            val next = histIndex - 1
            if (next < 0) {
                histIndex = -1
                applyRecalled(savedDraft)
            } else if (next <= list.lastIndex) {
                histIndex = next
                applyRecalled(list[next])
            }
        }
    }
    // 建议菜单（@/#//）被点击空白处收起时记录当时的输入文本，输入变化后允许再次弹出
    var suggestDismissedInput by remember(sessionKey) { mutableStateOf<String?>(null) }
    fun submitInput(queued: Boolean) {
        val before = input
        val key = sessionKey
        val accepted: () -> Unit = {
            if (vm.composerKey() == key && input == before) {
                input = ""
                histIndex = -1
                savedDraft = ""
            }
        }
        if (queued) vm.enqueueMessage(key, before.trim(), accepted)
        else if (vm.currentRoom != null) vm.sendRoomMessage(before.trim(), onAccepted = accepted)
        else vm.sendPrompt(before.trim(), onAccepted = accepted)
    }
    val context = LocalContext.current
    val listState = remember(sessionKey) { LazyListState(0, 0) }
    val activeSessionId = vm.currentRoom?.activeSpeaker ?: vm.currentSession?.sessionId
    val contextUsage = activeSessionId?.let { vm.sessionUsage[it] }
    val isAtBottom by produceState(false, listState, vm.chatListItems.value.size) {
        snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }
            .collect { (index, offset) ->
                value = index == 0 && offset <= 20
            }
    }
    val scope = rememberCoroutineScope()
    val messages by remember { derivedStateOf { vm.chatListItems.value.asReversed() } }
    LaunchedEffect(sessionKey, vm.attentionRequestId, messages.size) {
        val request = vm.attentionRequestId ?: return@LaunchedEffect
        val index = messages.indexOfFirst { message ->
            when (val item = (message as? ChatListItem.Other)?.item) {
                is ChatItem.Decision -> item.requestId == request
                is ChatItem.Elicitation -> item.requestId == request
                is ChatItem.Permission -> item.requestId == request
                else -> false
            }
        }
        if (index >= 0) listState.scrollToItem(index) else vm.attentionNavError = "gone"
        vm.attentionRequestId = null
    }
    // attention 深链定位：与 openMission 同构——深历史自动翻页，穷尽诚实提示。
    // keys 含 historyLoading/historyHasMore：翻页完成（loading 翻转）即重启重试，
    // 消除「空尾页 messages.size 不变→effect 永不重试」的悬挂
    LaunchedEffect(sessionKey, vm.attentionMissionId, messages.size, vm.historyLoading, vm.historyHasMore) {
        val mid = vm.attentionMissionId ?: return@LaunchedEffect
        // 守卫：工单明确属于其他房时不在本房翻页（切房错 scope 防护，对称 desktop）；
        // mission 不在列表（未同步/已删）不拦截——交原逻辑翻页或穷尽提示
        vm.missions.find { it.id == mid }?.let { mission ->
            if (mission.roomId != vm.currentRoom?.roomId) return@LaunchedEffect
        }
        val index = messages.indexOfFirst { message ->
            ((message as? ChatListItem.Other)?.item as? ChatItem.Mission)?.missionId == mid
        }
        if (index >= 0) {
            listState.scrollToItem(index)
            vm.attentionMissionId = null
        } else if (!vm.historyLoading && messages.isNotEmpty()) {
            if (vm.historyHasMore) {
                vm.loadMoreHistory()
            } else {
                vm.attentionMissionId = null
                vm.missionNavMessage = "anchor-missing"
            }
        }
    }
    // 返回工单条/openMission：滚动定位房史锚卡（融合卡）。
    // 深历史兜底：锚卡未进当前页时自动翻页加载（messages 增长后本 effect 重试），
    // 历史穷尽仍无卡（工单删除/锚卡缺失）则诚实提示并清除 focusId——不再静默失败
    LaunchedEffect(sessionKey, vm.missionFocusId, messages.size, vm.historyLoading, vm.historyHasMore) {
        val mid = vm.missionFocusId ?: return@LaunchedEffect
        vm.missions.find { it.id == mid }?.let { mission ->
            if (mission.roomId != vm.currentRoom?.roomId) return@LaunchedEffect
        }
        val index = messages.indexOfFirst { message ->
            ((message as? ChatListItem.Other)?.item as? ChatItem.Mission)?.missionId == mid
        }
        if (index >= 0) {
            listState.scrollToItem(index)
            vm.missionFocusId = null
        } else if (!vm.historyLoading && messages.isNotEmpty()) {
            if (vm.historyHasMore) {
                vm.loadMoreHistory()
            } else {
                vm.missionFocusId = null
                vm.missionNavMessage = "anchor-missing"
            }
        }
    }
    val isAtTop by remember { derivedStateOf { messages.isNotEmpty() && listState.firstVisibleItemIndex >= messages.lastIndex - 2 } }

    var activeDownload by remember { mutableStateOf<DownloadRequest?>(null) }
    val saveLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        val request = activeDownload
        if (uri != null && request != null) {
            vm.saveDownloadToUri(uri, request)
        }
        activeDownload = null
    }
    var showExportOptions by remember { mutableStateOf(false) }
    var exportIncludeThought by rememberSaveable(sessionKey) { mutableStateOf(true) }
    var exportIncludeTool by rememberSaveable(sessionKey) { mutableStateOf(true) }
    var exportIncludeProcess by rememberSaveable(sessionKey) { mutableStateOf(true) }
    var exportIncludeSystem by rememberSaveable(sessionKey) { mutableStateOf(true) }
    var exportRedact by rememberSaveable(sessionKey) { mutableStateOf(false) }
    var pendingExportRequest by remember { mutableStateOf<HistoryExportRequest?>(null) }
    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/x-ndjson")) { uri ->
        val request = pendingExportRequest
        if (uri != null && request != null) vm.startHistoryExport(uri, request)
        pendingExportRequest = null
    }
    fun beginHistoryExport() {
        val room = vm.currentRoom
        val session = vm.currentSession
        val scope = if (room != null) "room" else "session"
        val targetId = room?.roomId ?: session?.sessionId ?: return
        val base = (room?.name ?: session?.name ?: targetId)
            .replace(Regex("[^\\p{L}\\p{N}._-]+"), "-")
            .trim('-')
            .take(40)
            .ifBlank { "history" }
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        val request = HistoryExportRequest(
            scope = scope,
            targetId = targetId,
            fileName = "$base-$stamp.jsonl",
            includeThought = exportIncludeThought,
            includeTool = exportIncludeTool,
            includeProcess = exportIncludeProcess,
            includeSystem = exportIncludeSystem,
            redact = exportRedact,
        )
        pendingExportRequest = request
        exportLauncher.launch(request.fileName)
    }
    LaunchedEffect(vm.pendingDownload) {
        val request = vm.pendingDownload ?: return@LaunchedEffect
        vm.pendingDownload = null
        activeDownload = request
        saveLauncher.launch(request.name)
    }

    LaunchedEffect(vm.fileRefToInsert) {
        val ref = vm.fileRefToInsert ?: return@LaunchedEffect
        input = if (input.isBlank()) "#$ref" else "$input #$ref"
        vm.fileRefToInsert = null
    }

    LaunchedEffect(isAtTop, vm.historyHasMore, vm.historyLoading) {
        if (isAtTop && vm.historyHasMore && !vm.historyLoading) {
            vm.loadMoreHistory()
        }
    }
    val matchPositions by remember {
        derivedStateOf {
            val q = vm.inChatSearchQuery
            if (q.isBlank()) emptyList()
            else messages.mapIndexedNotNull { i, item ->
                if (item.text.contains(q, ignoreCase = true)) i else null
            }
        }
    }
    val keywordChannel = remember { Channel<Float>(Channel.CONFLATED) }
    val onMatchKeywordY = remember(keywordChannel) {
        { y: Float -> keywordChannel.trySend(y); Unit }
    }
    var listBounds by remember { mutableStateOf<Rect?>(null) }
    val isRoom = vm.currentRoom != null
    var showPressureDetails by remember(sessionKey) { mutableStateOf(false) }
    val pressureRows = vm.currentRoom?.members?.map { (sid, name) ->
        val usage = vm.sessionUsage[sid]
        ContextPressureRow(
            sid = sid,
            name = vm.currentRoom?.memberDisplay?.get(sid) ?: name,
            shortName = name,
            usage = usage,
            ratio = contextPressureRatio(usage),
        )
    }.orEmpty()
    val highestPressure = pressureRows.filter { it.ratio != null }.maxByOrNull { it.ratio!! }
    val roomPressureLevel = contextPressureLevel(highestPressure?.ratio)
    val roomPressureText = highestPressure?.let {
        S.contextPressureHighestFmt.format(it.shortName, contextPressureForMember(it.usage, S))
    } ?: "${S.contextPressureLabel}: ${S.contextPressureUnknown}"
    val roomPressureWarning = when (roomPressureLevel) {
        "critical" -> S.contextPressureCritical
        "warn" -> S.contextPressureWarn
        else -> ""
    }
    val liveCompactionRows = if (isRoom) {
        pressureRows.map { it.name to vm.sessionCompactions[it.sid] }
    } else {
        activeSessionId?.let { listOf((vm.sessionName(it)) to vm.sessionCompactions[it]) }.orEmpty()
    }
    val liveCompaction = liveCompactionRows.firstOrNull { it.second?.status == "in_progress" }
        ?: liveCompactionRows.firstOrNull { it.second?.inferred == true }
    val compactionLiveText = liveCompaction?.let { liveCompactionText(it.first, it.second, S) }.orEmpty()
    val flowAbsorbing = isRoom &&
        vm.flow?.phase in setOf("planning", "awaiting-input", "working", "reviewing", "summarizing")
    val title = (if (vm.currentRoom?.sensitivity == "private") "🔒 " else "") +
        (vm.currentRoom?.name ?: vm.currentSession?.name ?: S.chat)
    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        uri?.let { vm.addAttachment(it) }
    }
    val attachErrorMsg = vm.attachError
    LaunchedEffect(attachErrorMsg) {
        if (attachErrorMsg != null) {
            Toast.makeText(context, attachErrorMsg, Toast.LENGTH_LONG).show()
            vm.clearAttachError()
        }
    }

    LaunchedEffect(matchPositions) {
        vm.chatSearchMatchCount = matchPositions.size
        if (vm.chatSearchMatchIndex == -1 && matchPositions.isNotEmpty()) {
            vm.chatSearchMatchIndex = 0
        }
    }

    LaunchedEffect(input, sessionKey) {
        if (skipDraftFor == input) {
            skipDraftFor = null
        } else {
            histIndex = -1
            vm.setDraft(sessionKey, input)
        }
    }

    LaunchedEffect(vm.generating, sessionKey) {
        if (!vm.generating) vm.flushQueue(sessionKey)
    }

    LaunchedEffect(vm.flow, vm.helpReplyTo) {
        val target = vm.helpReplyTo ?: return@LaunchedEffect
        val waiting = vm.flow
        val alive = waiting?.tasks?.any { it.waitingFor == "user" && it.waitingHelpId == target } == true ||
            (waiting?.phase == "awaiting-input" && waiting.clarificationId == target)
        if (!alive) vm.cancelHelpReply()
    }

    LaunchedEffect(vm.jumpToHistoryId, matchPositions) {
        val targetId = vm.jumpToHistoryId ?: return@LaunchedEffect
        val targetIndex = messages.indexOfFirst {
            it.originalId == -targetId || ((it as? ChatListItem.Other)?.item as? ChatItem.User)?.historyId == targetId
        }
        if (targetIndex >= 0) {
            val pos = matchPositions.indexOf(targetIndex).takeIf { it >= 0 } ?: 0
            vm.chatSearchMatchIndex = if (matchPositions.isNotEmpty()) pos else -1
            vm.jumpToHistoryId = null
        }
    }

    LaunchedEffect(vm.chatSearchMatchIndex, matchPositions) {
        val idx = vm.chatSearchMatchIndex
        if (idx in matchPositions.indices) {
            // drain stale measurements from previous matches / scrolls
            while (keywordChannel.tryReceive().isSuccess) { }
            listState.animateScrollToItem(matchPositions[idx], 0)
            val bounds = listBounds ?: return@LaunchedEffect
            val topTarget = bounds.top + 160f
            val bottomTarget = bounds.bottom - 160f
            val maxStep = bounds.height
            var step = 0
            var settled = false
            keywordChannel
                .receiveAsFlow()
                .filterNotNull()
                .collect { y ->
                    if (settled) return@collect
                    val delta = when {
                        y < topTarget -> topTarget - y
                        y > bottomTarget -> bottomTarget - y
                        else -> 0f
                    }
                    if (kotlin.math.abs(delta) < 2f || step >= 30) {
                        settled = true
                        return@collect
                    }
                    val stepDelta = delta.coerceIn(-maxStep, maxStep)
                    var consumed = 0f
                    listState.scroll { consumed = scrollBy(stepDelta) }
                    if (kotlin.math.abs(consumed) < kotlin.math.abs(stepDelta) * 0.5f) {
                        settled = true
                    }
                    step++
                }
        }
    }

    LaunchedEffect(vm.currentRoom?.roomId, vm.currentSession?.sessionId) {
        vm.refreshBusy()
    }

    var editingRoom by remember(sessionKey) { mutableStateOf(false) }
    var flashFlowId by remember(sessionKey) { mutableStateOf<String?>(null) }
    LaunchedEffect(flashFlowId) {
        if (flashFlowId != null) {
            delay(1200)
            flashFlowId = null
        }
    }
    val navTarget = vm.missionExecutionTarget
    val navCardItem = navTarget?.flowId?.let { fid ->
        messages.firstOrNull { (it as? ChatListItem.FlowCard)?.item?.flowId == fid } as? ChatListItem.FlowCard
    }
    val hasExactFlow = navCardItem != null
    val navMissionForView = navTarget?.let { t -> vm.missions.firstOrNull { it.id == t.missionId } }
    val navSnapView = navMissionForView?.flow?.let { vm.parseMissionFlow(it, navMissionForView.roomId) }
        ?.takeIf { it.flowId == navTarget?.flowId && (it.missionId == null || it.missionId == navTarget.missionId) }
    val navFlowView = when {
        navTarget?.flowId == null -> null
        vm.flow?.flowId == navTarget.flowId -> vm.flow
        else -> navCardItem?.item?.snapshot ?: navSnapView
    }
    val navTaskFound = navTarget?.taskId != null && navFlowView?.tasks?.any {
        it.id == navTarget.taskId && (navTarget.dispatchedAt == null || it.dispatchedAt == navTarget.dispatchedAt)
    } == true
    val navOffset = if (navTarget != null && navTarget.roomId == vm.currentRoom?.roomId) 1 else 0
    LaunchedEffect(navTarget?.nonce, hasExactFlow, navTaskFound) {
        val t = navTarget ?: return@LaunchedEffect
        if (t.roomId != vm.currentRoom?.roomId || !hasExactFlow) return@LaunchedEffect
        val idx = messages.indexOfFirst {
            (it as? ChatListItem.FlowCard)?.item?.flowId == t.flowId
        }
        if (idx >= 0) {
            listState.scrollToItem(idx + navOffset)
            flashFlowId = t.flowId
        }
    }

    BackHandler(enabled = !editingRoom) {
        if (vm.multiSelectMode) vm.exitMultiSelect()
        else vm.backToList()
    }

    ModelPickerDialog(vm)
    if (showPressureDetails && isRoom && pressureRows.isNotEmpty()) {
        ContextPressureDetailsDialog(pressureRows, vm) { showPressureDetails = false }
    }
    if (editingRoom) {
        vm.currentRoom?.let {
            RoomEditorDialog(it, vm, S) { editingRoom = false }
        }
    }

    if (showExportOptions) {
        AlertDialog(
            onDismissRequest = { showExportOptions = false },
            title = { Text(S.exportHistory) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(S.exportJsonlDesc, style = MaterialTheme.typography.bodySmall)
                    listOf(
                        Triple(S.exportIncludeThought, exportIncludeThought) { v: Boolean -> exportIncludeThought = v },
                        Triple(S.exportIncludeTool, exportIncludeTool) { v: Boolean -> exportIncludeTool = v },
                        Triple(S.exportIncludeProcess, exportIncludeProcess) { v: Boolean -> exportIncludeProcess = v },
                        Triple(S.exportIncludeSystem, exportIncludeSystem) { v: Boolean -> exportIncludeSystem = v },
                        Triple(S.exportRedact, exportRedact) { v: Boolean -> exportRedact = v },
                    ).forEach { (label, checked, set) ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth().clickable { set(!checked) },
                        ) {
                            Checkbox(checked = checked, onCheckedChange = set)
                            Text(label)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    showExportOptions = false
                    beginHistoryExport()
                }) { Text(S.exportStart) }
            },
            dismissButton = { TextButton(onClick = { showExportOptions = false }) { Text(S.cancel) } },
        )
    }

    vm.historyExport?.let { export ->
        AlertDialog(
            onDismissRequest = { if (export.status != "running") vm.dismissHistoryExport() },
            title = { Text(S.exportHistory) },
            text = {
                Column {
                    if (export.status == "running") {
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(8.dp))
                    }
                    when (export.status) {
                        "running" -> Text(S.exportProgressFmt.format(export.entries, export.pages))
                        "done" -> Text(S.exportDoneFmt.format(export.fileName, export.entries))
                        "cancelled" -> Text(S.exportCancelled)
                        else -> Text(S.exportFailedFmt.format(export.error ?: ""))
                    }
                }
            },
            confirmButton = {
                if (export.status == "running") {
                    TextButton(onClick = { vm.cancelHistoryExport() }) { Text(S.cancel) }
                } else {
                    TextButton(onClick = { vm.dismissHistoryExport() }) { Text(S.ok) }
                }
            },
        )
    }

    Scaffold(
        contentWindowInsets = WindowInsets.navigationBars.only(WindowInsetsSides.Bottom),
        topBar = {
            if (vm.multiSelectMode) {
                TopAppBar(
                    windowInsets = WindowInsets(0),
                    title = { Text(S.selectedCount.format(vm.selectedMessageIds.size)) },
                    navigationIcon = {
                        IconButton(onClick = { vm.exitMultiSelect() }) {
                            Icon(Icons.Filled.Close, contentDescription = S.cancel)
                        }
                    },
                    actions = {
                        IconButton(onClick = { vm.copySelectedMessages() }) {
                            Icon(Icons.Filled.ContentCopy, contentDescription = S.copy)
                        }
                        IconButton(onClick = { vm.quoteSelectedMessages() }) {
                            Icon(Icons.AutoMirrored.Filled.Reply, contentDescription = S.quoting)
                        }
                    },
                )
            } else {
            TopAppBar(
                windowInsets = WindowInsets(0),
                title = {
                    val conn = vm.connTag()
                    if (isRoom) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                title,
                                modifier = Modifier.weight(1f, fill = false),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(" (${vm.currentRoom?.members?.size ?: 0})")
                            conn?.let {
                                Text(
                                    " " + S.connTag.format(it),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                )
                            }
                        }
                    } else {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false))
                            conn?.let {
                                Text(
                                    " " + S.connTag.format(it),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                )
                            }
                            vm.currentSession?.sessionId?.let { sid ->
                                vm.sessionGoals[sid]?.let { g -> GoalChip(g, S) }
                            }
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onMenuClick) {
                        Icon(Icons.Filled.Menu, contentDescription = S.menu)
                    }
                },
                actions = {
                    if (vm.inChatSearchQuery.isNotBlank()) {
                        Text(
                            if (vm.chatSearchMatchCount > 0) "${vm.chatSearchMatchIndex + 1} / ${vm.chatSearchMatchCount}" else "0",
                            modifier = Modifier.padding(horizontal = 8.dp),
                            style = MaterialTheme.typography.labelMedium,
                        )
                        IconButton(onClick = { vm.nextChatSearchMatch() }) {
                            Icon(Icons.Filled.KeyboardArrowUp, contentDescription = S.previous)
                        }
                        IconButton(onClick = { vm.prevChatSearchMatch() }) {
                            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = S.next)
                        }
                        IconButton(onClick = {
                            vm.inChatSearchQuery = ""
                            vm.jumpToHistoryId = null
                            vm.chatSearchMatchIndex = -1
                            vm.chatSearchMatchCount = 0
                        }) {
                            Icon(Icons.Filled.Close, contentDescription = S.cancel)
                        }
                    }
                    if (isRoom || vm.currentSession != null) {
                        IconButton(onClick = { vm.screen = Screen.FileTree }) {
                            Text(S.fileLabel, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                    if (!isRoom && vm.currentSession != null) {
                        var sessionMenu by remember { mutableStateOf(false) }
                        Box {
                            IconButton(onClick = { sessionMenu = true }) {
                                Icon(Icons.Filled.MoreHoriz, contentDescription = S.more)
                            }
                            DropdownMenu(expanded = sessionMenu, onDismissRequest = { sessionMenu = false }) {
                                DropdownMenuItem(
                                    text = {
                                        Text(S.modelQuickSwitch + (vm.quickModelTargetName()?.let { " · @$it" } ?: ""))
                                    },
                                    onClick = { vm.quickSwitchModel(); sessionMenu = false },
                                )
                                DropdownMenuItem(
                                    text = { Text(S.modelPickerTitle) },
                                    onClick = { vm.loadModelList(); sessionMenu = false },
                                )
                                DropdownMenuItem(
                                    text = { Text(S.exportHistory) },
                                    onClick = { showExportOptions = true; sessionMenu = false },
                                )
                                if (vm.missionSupported) {
                                    DropdownMenuItem(
                                        text = { Text(S.promoteToMission) },
                                        onClick = { vm.promoteToMission(); sessionMenu = false },
                                    )
                                }
                            }
                        }
                    }
                    if (isRoom) {
                        // 顶栏 ⋯ 溢出菜单：房间设置 + 发送记录管理（原 MainActivity banner 入口下沉至此），
                        // 有待发送/失败/待定记录时图标挂徽标
                        var moreMenu by remember { mutableStateOf(false) }
                        val deliveryActionable = vm.deliveryRecords.count {
                            it.status == "pending" || it.status == "sending" ||
                            it.status == "failed" || it.status == "uncertain"
                        }
                        Box {
                            BadgedBox(badge = {
                                if (deliveryActionable > 0) Badge { Text("$deliveryActionable") }
                            }) {
                                IconButton(onClick = { moreMenu = true }) {
                                    Icon(Icons.Filled.MoreHoriz, contentDescription = S.editRoom)
                                }
                            }
                            DropdownMenu(expanded = moreMenu, onDismissRequest = { moreMenu = false }) {
                                DropdownMenuItem(
                                    text = {
                                        Text(S.modelQuickSwitch + (vm.quickModelTargetName()?.let { " · @$it" } ?: ""))
                                    },
                                    onClick = { vm.quickSwitchModel(); moreMenu = false },
                                )
                                DropdownMenuItem(
                                    text = { Text(S.modelPickerTitle) },
                                    onClick = { vm.loadModelList(); moreMenu = false },
                                )
                                DropdownMenuItem(
                                    text = { Text(S.exportHistory) },
                                    onClick = { showExportOptions = true; moreMenu = false },
                                )
                                DropdownMenuItem(
                                    text = { Text(S.editRoom) },
                                    onClick = { editingRoom = true; moreMenu = false },
                                )
                                DropdownMenuItem(
                                    text = {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Text(S.deliveryLabels.getValue("title"), Modifier.weight(1f))
                                            if (deliveryActionable > 0) {
                                                Text(
                                                    "$deliveryActionable",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.error,
                                                    modifier = Modifier.padding(start = 8.dp),
                                                )
                                            }
                                        }
                                    },
                                    onClick = { vm.showDeliveryManager = true; moreMenu = false },
                                )
                            }
                        }
                    } else {
                        IconButton(onClick = { vm.backToList() }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = S.back)
                        }
                    }
                },
            )
            }
        },
    ) { padding ->
        Box(
            Modifier
                .padding(padding)
                .fillMaxSize(),
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(
                        WindowInsets.ime.exclude(WindowInsets.navigationBars),
                    ),
            ) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                    val quota = vm.backendQuota
                    val hasQuotaMember = if (isRoom) {
                        vm.currentRoom?.members?.any {
                            quotaCapable(
                                sessionCapsFor(vm.sessions, it.first, vm.roomMemberConns[it.first] ?: vm.currentRoom?.memberConns?.get(it.first)),
                                vm.roomMemberTypes[it.first],
                            )
                        } == true
                    } else {
                        quotaCapable(vm.currentSession?.caps, vm.currentSession?.backendType ?: vm.currentSession?.agent)
                    }
                    val effQuota = (vm.memberQuotas.values.firstOrNull { it.available }) ?: quota
                    val quotaText = if (effQuota?.available == true && hasQuotaMember) {
                        listOfNotNull(
                            effQuota.daily?.let { S.quotaDaily.format(it.usedPercent) },
                            effQuota.weekly?.let { S.quotaWeekly.format(it.usedPercent) },
                        ).joinToString(" · ")
                    } else ""
                    if (isRoom) {
                        val room = vm.currentRoom!!
                        val modeLabel = when (room.mode) {
                            "mention" -> S.modeMention
                            "conductor" -> S.modeConductor
                            "roundrobin" -> S.modeRoundRobin
                            "parallel" -> S.modeParallel
                            "pipeline" -> S.modePipeline
                            "debate" -> S.modeDebate
                            "auto" -> S.modeAuto
                            else -> room.mode
                        }
                        val subModeLabel = room.subMode?.takeIf { it != room.mode }?.let { sub ->
                            when (sub) {
                                "mention" -> S.modeMention
                                "conductor" -> S.modeConductor
                                "roundrobin" -> S.modeRoundRobin
                                "parallel" -> S.modeParallel
                                "pipeline" -> S.modePipeline
                                "debate" -> S.modeDebate
                                "auto" -> S.modeAuto
                                "self" -> S.modeSelf
                                "deciding" -> S.modeDeciding
                                else -> sub
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                modifier = Modifier.weight(1f),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    modeLabel,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (subModeLabel != null) {
                                    Text(
                                        S.modeCurrent.format(subModeLabel),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                room.members.forEach { (sid, name) ->
                                    val st = vm.memberStatus[sid] ?: "offline"
                                    val dotColor = when (st) {
                                        "generating" -> MaterialTheme.colorScheme.primary
                                        "online" -> MaterialTheme.colorScheme.tertiary
                                        else -> MaterialTheme.colorScheme.outline
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(
                                            Modifier
                                                .size(6.dp)
                                                .clip(CircleShape)
                                                .background(dotColor),
                                        )
                                        Spacer(Modifier.width(3.dp))
                                        Text(
                                            (room.memberDisplay[sid] ?: name)
                                                .substringBefore('·')
                                                .let { if (it.length <= 6) it else it.take(5) + "…" },
                                            style = MaterialTheme.typography.labelSmall,
                                            color = if (st == "generating") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.widthIn(max = 64.dp),
                                        )
                                    }
                                }
                            }
                            if (quotaText.isNotEmpty()) {
                                Text(
                                    quotaText,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.outline,
                                    maxLines = 1,
                                )
                            }
                        }
                        Text(
                            roomPressureText + if (roomPressureWarning.isNotEmpty()) " · $roomPressureWarning" else "",
                            style = MaterialTheme.typography.labelSmall,
                            color = when (roomPressureLevel) {
                                "critical" -> MaterialTheme.colorScheme.error
                                "warn" -> MaterialTheme.colorScheme.tertiary
                                else -> MaterialTheme.colorScheme.outline
                            },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.clickable { showPressureDetails = true },
                        )
                        if (compactionLiveText.isNotEmpty()) {
                            Text(
                                compactionLiveText,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (liveCompaction?.second?.inferred == true) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (!isRoom) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                if (vm.modelCurrent.isNotBlank()) {
                                    val configSummary = vm.quickConfigSummary()
                                    Text(
                                        if (configSummary.isBlank()) vm.modelCurrent else "${vm.modelCurrent} · $configSummary",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.outline,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                contextUsage?.let {
                                    Text(
                                        it.formatCompact(S),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.outline,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (compactionLiveText.isNotEmpty()) {
                                    Text(
                                        compactionLiveText,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (liveCompaction?.second?.inferred == true) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.primary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            val sessQuota = vm.currentSession?.let { vm.memberQuotas[it.sessionId] } ?: quota
                            if (sessQuota?.available == true && quotaCapable(vm.currentSession?.caps, vm.currentSession?.backendType ?: vm.currentSession?.agent)) {
                                Column(horizontalAlignment = Alignment.End) {
                                    sessQuota.daily?.let {
                                        Text(
                                            S.quotaDaily.format(it.usedPercent),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.outline,
                                            maxLines = 1,
                                        )
                                    }
                                    sessQuota.weekly?.let {
                                        val costText = contextUsage?.costAmount?.let { cost ->
                                            "${contextUsage.costCurrency} ${String.format("%.4f", cost)} · "
                                        } ?: ""
                                        Text(
                                            "$costText${S.quotaWeekly.format(it.usedPercent)}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.outline,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                if (isRoom || vm.currentSession != null) {
                    var expandedTop by remember(sessionKey) { mutableStateOf<String?>(null) }
                    ChatTopCapsules(vm, expandedTop, showRoomExtras = isRoom) { expandedTop = it }
                    FlowProgressStrip(vm, listState, messages) { flashFlowId = it }
                    when (expandedTop) {
                        "blackboard" -> if (isRoom) BlackboardPanel(vm)
                        "artifact" -> ArtifactPanel(vm.currentArtifacts, vm)
                        "event" -> EventPanel(vm.currentEvents, vm)
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth().pointerInput(sessionKey) {
                    detectTapGestures(onTap = { suggestDismissedInput = input })
                }) {
                LazyColumn(
                    reverseLayout = true,
                    state = listState,
                    overscrollEffect = null,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 12.dp)
                        .onGloballyPositioned { coordinates ->
                            val top = coordinates.positionInWindow().y
                            listBounds = Rect(0f, top, 0f, top + coordinates.size.height)
                        },
                ) {
                    val navMissionBound = navTarget?.missionId?.takeIf { it.isNotEmpty() }
                        ?.let { id -> vm.missions.any { it.id == id } } == true
                    // navActive 判定 flow 导航区块；missionNavMessage（unavailable/anchor-missing）
                    // 独立开门——openMission 主路径不设 navTarget，原先提示写进了永不渲染的区块
                    val navActive = navTarget != null && navTarget.roomId == vm.currentRoom?.roomId && !navMissionBound
                    if (isRoom && (navActive || vm.missionNavMessage != null)) {
                        item(key = "mission-nav") {
                            if (navActive && navTarget != null) when {
                                navTarget.flowId == null -> Text(
                                    S.missionNavNoFlow,
                                    Modifier.padding(vertical = 2.dp),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                !hasExactFlow -> {
                                    if (navSnapView != null) {
                                        Column(Modifier.padding(vertical = 2.dp)) {
                                            Text(S.missionSnapshotTag, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                            FlowCardBlock(ChatItem.Flow(id = -1L, flowId = navSnapView.flowId, snapshot = navSnapView), vm)
                                            if (navTarget.taskId != null && !navTaskFound) {
                                                Text(
                                                    S.missionNavMissingFlow,
                                                    Modifier.padding(vertical = 2.dp),
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.error,
                                                )
                                            }
                                        }
                                    } else {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Text(
                                                S.missionNavMissingFlow,
                                                Modifier.weight(1f).padding(vertical = 2.dp),
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.error,
                                            )
                                            TextButton(onClick = { vm.retryMissionLocation() }) {
                                                Text(S.missionNavRetry, style = MaterialTheme.typography.labelSmall)
                                            }
                                        }
                                    }
                                }
                                navTarget.taskId != null && !navTaskFound -> Text(
                                    S.missionNavMissingFlow,
                                    Modifier.padding(vertical = 2.dp),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.error,
                                )
                                else -> {}
                            }
                            vm.missionNavMessage?.let { code ->
                                val text = when (code) {
                                    "unavailable" -> S.missionNavUnavailable
                                    "anchor-missing" -> S.missionNavAnchorMissing
                                    else -> null
                                }
                                text?.let {
                                    Text(
                                        it,
                                        Modifier.padding(vertical = 2.dp),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.error,
                                    )
                                }
                            }
                        }
                    }
                    itemsIndexed(
                        messages,
                        key = { _, item -> item.id },
                    ) { index, item ->
                        // reverseLayout：index+1 是时间上更早的一条
                        val prev = messages.getOrNull(index + 1)
                        val grouped = prev != null &&
                            prev.groupableAuthor() && item.groupableAuthor() &&
                            sameChatAuthor(prev.author, item.author) &&
                            prev.at > 0 && item.at > 0 &&
                            kotlin.math.abs(item.at - prev.at) < 120_000L &&
                            sameDay(prev.at, item.at)
                        val currentMatchIndex = matchPositions.getOrNull(vm.chatSearchMatchIndex)
                        val isQuoted = vm.quote?.let { (author, text) ->
                            author == item.author && item.text.startsWith(text)
                        } ?: false
                        if (item.at > 0 && (prev == null || !sameDay(prev.at, item.at))) {
                            DateSeparator(item.at)
                        }
                        ChatBubble(
                            item,
                            vm,
                            showAuthor = isRoom && item.isFirst && !grouped,
                            grouped = grouped,
                            highlight = vm.inChatSearchQuery,
                            isCurrentMatch = currentMatchIndex == index,
                            isQuoted = isQuoted,
                            onMatchKeywordY = if (currentMatchIndex == index) onMatchKeywordY else null,
                            flash = flashFlowId != null &&
                                (item as? ChatListItem.FlowCard)?.item?.flowId == flashFlowId,
                        )
                        if (item is ChatListItem.Message && item.isUser && item.sendStatus != null) {
                            Text(
                                S.deliveryLabels[item.sendStatus].orEmpty(),
                                Modifier.fillMaxWidth().clickable { vm.showDeliveryManager = true }.padding(horizontal = 16.dp, vertical = 2.dp),
                                color = if (item.sendStatus in setOf("failed", "uncertain", "undelivered")) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        if (item is ChatListItem.Message && item.attachmentNames.isNotEmpty() && item.attachments.isEmpty()) {
                            Text(item.attachmentNames.joinToString(), Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    if (vm.historyLoading) {
                        item {
                            Box(
                                modifier = Modifier.fillMaxWidth().padding(8.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    S.loadMoreHistory,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                    if (vm.historyHasMore && !vm.historyLoading) {
                        item(key = "load-earlier-history") {
                            Box(
                                modifier = Modifier.fillMaxWidth().padding(8.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                TextButton(onClick = { vm.loadMoreHistory() }) {
                                    Text(S.loadEarlierHistory, style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                }
                if (!isAtBottom && vm.chatItems.isNotEmpty()) {
                    FilledIconButton(
                        onClick = {
                            scope.launch { listState.scrollToLast() }
                        },
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(bottom = 12.dp)
                            .size(40.dp),
                        colors = IconButtonDefaults.filledIconButtonColors(
                            containerColor = MaterialTheme.colorScheme.surface,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                        ),
                    ) {
                        Icon(
                            imageVector = Icons.Filled.KeyboardArrowDown,
                            contentDescription = S.jumpToBottom,
                            modifier = Modifier.size(22.dp),
                        )
                    }
                }
            }
            vm.quote?.let { (author, text) ->
                Card(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f),
                    ),
                ) {
                    Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Filled.FormatQuote,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                            tint = MaterialTheme.colorScheme.primary,
                        )
                        Spacer(Modifier.size(8.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                "${S.quoting} @$author",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Text(
                                text.take(100),
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 2,
                            )
                        }
                        IconButton(onClick = { vm.quote = null }) {
                            Icon(
                                Icons.Filled.Close,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
            }
            val mentionQuery: String? = run {
                if (!isRoom) return@run null
                val at = input.lastIndexOf('@')
                if (at < 0) return@run null
                val q = input.substring(at + 1)
                if (q.contains(' ') || q.contains('\n')) null else q
            }
            val fileRefQuery: String? = run {
                if (vm.currentRoom == null && vm.currentSession == null) return@run null
                val hash = input.lastIndexOf('#')
                if (hash < 0) return@run null
                val q = input.substring(hash + 1)
                if (q.contains(' ') || q.contains('\n')) null else q
            }
            vm.attachmentProgress()?.let { percent ->
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Text(S.uploadProgress.format(percent), modifier = Modifier.weight(1f))
                    TextButton(onClick = vm::cancelUpload) { Text(S.cancel) }
                }
            }
            if (vm.pendingAttachments.isNotEmpty()) {
                AttachmentPreviews(
                    attachments = vm.pendingAttachments,
                    onRemove = { vm.removeAttachment(it) },
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                )
            }
            val helpTasks = if (isRoom) vm.flow?.tasks?.filter {
                it.waitingFor == "user" && !it.waitingHelpId.isNullOrBlank()
            }.orEmpty() else emptyList()
            val pendingClarification = if (isRoom &&
                vm.flow?.phase == "awaiting-input" &&
                !vm.flow?.clarificationId.isNullOrBlank() &&
                vm.flow?.clarificationQuestions?.isNotEmpty() == true
            ) vm.flow else null
            LazyColumn(Modifier.heightIn(max = 160.dp)) {
    item { Column {
helpTasks.forEach { helpTask ->
    val isReplyTarget = vm.helpReplyTo != null && helpTask.waitingHelpId == vm.helpReplyTo
    Surface(
        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.4f),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(
                Icons.Filled.QuestionAnswer,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
                tint = MaterialTheme.colorScheme.primary,
            )
            Spacer(Modifier.size(8.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    if (isReplyTarget) "${S.helpReplying} @${helpTask.name}" else "@${helpTask.name}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(
                    helpTask.waitingQuestion.orEmpty().take(100),
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                )
            }
            TextButton(
                onClick = {
                    if (isReplyTarget) vm.cancelHelpReply()
                    else helpTask.waitingHelpId?.let { vm.startHelpReply(it) }
                },
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(
                    if (isReplyTarget) S.exitHelpReply else S.helpReplyAction,
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
    }
}
pendingClarification?.let { clarFlow ->
    val clarId = clarFlow.clarificationId!!
    val isReplyTarget = vm.helpReplyTo == clarId
    Surface(
        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.4f),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(
                Icons.Filled.QuestionAnswer,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
                tint = MaterialTheme.colorScheme.primary,
            )
            Spacer(Modifier.size(8.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    if (isReplyTarget) S.clarificationReplying
                    else S.clarificationPending,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                clarFlow.clarificationQuestions.forEachIndexed { i, q ->
                    Text(
                        "${i + 1}. ${q.take(200)}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
            TextButton(
                onClick = {
                    if (isReplyTarget) vm.cancelHelpReply()
                    else vm.startHelpReply(clarId)
                },
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(
                    if (isReplyTarget) S.exitHelpReply else S.helpReplyAction,
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
    }
}
    } }
}
            val queuedCount = vm.queuedCount(sessionKey)
            if (queuedCount > 0) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { vm.clearQueue(sessionKey) }
                        .padding(horizontal = 16.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        S.queueCountFmt.format(queuedCount),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.weight(1f))
                    Text(
                        S.deliveryLabels.getValue("title"),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            // hub 回环提示：dev-token 运行的 hub 远程不可达，引导设正式 token
            if (vm.hubLocalOnly) {
                Text(
                    S.hubLocalOnlyHint,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.tertiary,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                )
            }
            // 连接状态/待发送提示：重连中与 outbox 积压可视化
            if (vm.agentStatus == "reconnecting") {
                Text(
                    S.connReconnecting,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.tertiary,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                )
            }
            val outboxPending = vm.deliveryRecords.count {
                vm.currentDelivery(it) && (it.status in setOf("uncertain", "failed") ||
                    (it.status == "pending" && it.deferred))
            }
            if (outboxPending > 0) {
                Text(
                    S.outboxPendingFmt.format(outboxPending),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .clickable { vm.showDeliveryManager = true }
                        .padding(horizontal = 16.dp, vertical = 2.dp),
                )
            }
            // 活跃编排中输入语义提示：普通消息补充进当前 flow，或在特定阶段结束并开新一轮；
            // 有显式求助答复目标时不展示（消息已定向）
            vm.flow?.takeIf { vm.currentRoom != null && vm.helpReplyTo == null }?.let { flow ->
                val mode = flow.mode.ifEmpty {
                    vm.currentRoom?.subMode?.takeIf(String::isNotEmpty) ?: vm.currentRoom?.mode.orEmpty()
                }
                flowMessageHint(flow.phase, mode, S)?.let { hint ->
                    Text(
                        hint,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                    )
                }
            }
            LaunchedEffect(vm.currentSession?.sessionId, vm.currentRoom?.roomId) { vm.prepareQuickModelState() }
            Row(
                Modifier
                    .padding(horizontal = 12.dp, vertical = 8.dp)
                    .fillMaxWidth()
                    .background(
                        MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                        RoundedCornerShape(24.dp),
                    )
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                var cmdMenu by remember { mutableStateOf(false) }
                Box {
                    IconButton(onClick = { cmdMenu = true }) {
                        Icon(
                            Icons.Filled.Bolt,
                            contentDescription = S.quickCommands,
                            tint = MaterialTheme.colorScheme.primary,
                        )
                    }
                    DropdownMenu(expanded = cmdMenu, onDismissRequest = { cmdMenu = false }) {
                        vm.defaultCommands.forEach { cmd ->
                            DropdownMenuItem(
                                text = { Text(cmd) },
                                onClick = { input = cmd; cmdMenu = false },
                            )
                        }
                        vm.customCommands.forEach { cmd ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(cmd, Modifier.weight(1f), maxLines = 1)
                                        IconButton(onClick = { vm.removeCommand(cmd) }) {
                                            Icon(
                                                Icons.Filled.Delete,
                                                contentDescription = null,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                    }
                                },
                                onClick = { input = cmd; cmdMenu = false },
                            )
                        }
                        DropdownMenuItem(
                            text = {
                                Text(
                                    "＋ ${S.saveCommand}",
                                    color = if (input.isBlank())
                                        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)
                                    else MaterialTheme.colorScheme.primary,
                                )
                            },
                            onClick = {
                                if (input.isNotBlank()) {
                                    vm.addCommand(input.trim())
                                    cmdMenu = false
                                }
                            },
                        )
                        HorizontalDivider()
                        Text(
                            S.pinnedInputsTitle,
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                        val pinned = vm.pinnedInputs()
                        if (pinned.isEmpty()) {
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        S.pinnedInputsEmpty,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                },
                                onClick = {},
                                enabled = false,
                            )
                        }
                        pinned.forEach { pin ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(pin, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                        IconButton(onClick = { vm.removePinnedInput(pin) }) {
                                            Icon(
                                                Icons.Filled.Delete,
                                                contentDescription = S.unpinInput,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                    }
                                },
                                onClick = {
                                    input = pin
                                    cmdMenu = false
                                },
                            )
                        }
                        if (input.isNotBlank()) {
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        "＋ ${S.pinCurrentInput}",
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                },
                                onClick = {
                                    vm.addPinnedInput(input)
                                    cmdMenu = false
                                },
                            )
                        }
                        val lastSent = vm.recallHistory().firstOrNull()
                        if (lastSent != null) {
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        "＋ ${S.pinLastSent}",
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                },
                                onClick = {
                                    vm.addPinnedInput(lastSent)
                                    cmdMenu = false
                                },
                            )
                        }
                    }
                }
                Box(Modifier.weight(1f)) {
                    LaunchedEffect(fileRefQuery) {
                        if (fileRefQuery == null) return@LaunchedEffect
                        // 等待在途的刷新完成——快速输入时若直接放弃会丢失目录导航；
                        // 效果随查询变化取消重启，不会无限等待
                        while (vm.fileTreeLoading) delay(80)
                        if (fileRefQuery.endsWith("/")) {
                            val dir = fileRefQuery.removeSuffix("/")
                            if (dir.isNotBlank() && vm.fileTreePath != dir) {
                                vm.refreshFileTree(dir)
                            }
                        } else if (!fileRefQuery.contains("/")) {
                            // 根级查询：始终回到 roots，避免停留在文件树此前浏览的深层目录
                            if (vm.fileTreePath != null || vm.fileTreeRoots.isEmpty()) {
                                vm.refreshFileTree(null)
                            }
                        } else if (vm.fileTreeRoots.isEmpty() && vm.fileTreePath == null) {
                            vm.refreshFileTree(null)
                        }
                    }
                    BasicTextField(
                        value = input,
                        onValueChange = { input = it },
                        modifier = Modifier
                            .fillMaxWidth()
                            .onPreviewKeyEvent { e ->
                                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                                when (e.key) {
                                    Key.DirectionUp -> if (input.isEmpty() || histIndex >= 0) {
                                        stepHistory(true)
                                        true
                                    } else false
                                    Key.DirectionDown -> if (histIndex >= 0) {
                                        stepHistory(false)
                                        true
                                    } else false
                                    else -> false
                                }
                            },
                        textStyle = MaterialTheme.typography.bodyLarge.copy(
                            color = MaterialTheme.colorScheme.onSurface,
                        ),
                        maxLines = 4,
                        minLines = 1,
                        decorationBox = { innerTextField ->
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 12.dp),
                                contentAlignment = Alignment.CenterStart,
                            ) {
                                if (input.isEmpty()) {
                                    Text(
                                        if (vm.helpReplyTo != null && vm.helpReplyTo == vm.flow?.clarificationId) S.clarificationReplying
                                        else if (vm.helpReplyTo != null) S.inputHelpReply
                                        else if (flowAbsorbing) S.inputFlowActive
                                        else if (isRoom) S.inputRoom else S.inputSingle,
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                innerTextField()
                            }
                        },
                    )
                    if (mentionQuery != null) {
                        val memberMatches = vm.currentRoom!!.members.filter {
                            it.second.startsWith(mentionQuery, ignoreCase = true)
                        }
                        // @all/@全员 保留字 + 房间自定义别名（hub 侧展开，发送原文不变）
                        val aliasMatches = (listOf("all", "全员") + vm.currentRoom!!.aliases).distinct()
                            .filter { it.startsWith(mentionQuery, ignoreCase = true) }
                        val artifactMatches = if (memberMatches.isNotEmpty()) emptyList() else vm.currentArtifacts.filter {
                            it.id.startsWith(mentionQuery, ignoreCase = true) ||
                                    (!it.alias.isNullOrBlank() && it.alias.startsWith(mentionQuery, ignoreCase = true)) ||
                                    (!it.path.isNullOrBlank() && it.path.contains(mentionQuery, ignoreCase = true)) ||
                                    it.summary.contains(mentionQuery, ignoreCase = true)
                        }
                        val matches = memberMatches.isNotEmpty()
                        DropdownMenu(
                            expanded = (memberMatches.isNotEmpty() || aliasMatches.isNotEmpty() || artifactMatches.isNotEmpty()) && suggestDismissedInput != input,
                            onDismissRequest = { suggestDismissedInput = input },
                            properties = PopupProperties(focusable = false),
                        ) {
                            aliasMatches.forEach { alias ->
                                DropdownMenuItem(
                                    text = { Text("@$alias · ${S.aliasGroupTag}") },
                                    onClick = {
                                        val at = input.lastIndexOf('@')
                                        input = input.substring(0, at) + "@$alias "
                                    },
                                )
                            }
                            if (matches) {
                                memberMatches.forEach { (sid, name) ->
                                    val display = vm.sessionName(sid)
                                    DropdownMenuItem(
                                        text = { Text("@$display") },
                                        onClick = {
                                            val at = input.lastIndexOf('@')
                                            input = input.substring(0, at) + "@$name "
                                        },
                                    )
                                }
                            } else {
                                artifactMatches.forEach { artifact ->
                                    val label = "${artifact.path?.let { "$it · " } ?: ""}${artifact.summary.take(60)} · @${vm.sessionName(artifact.author)}"
                                    DropdownMenuItem(
                                        text = { Text(label) },
                                        onClick = {
                                            val at = input.lastIndexOf('@')
                                            input = input.substring(0, at) + "@${artifact.alias ?: artifact.id} "
                                        },
                                    )
                                }
                            }
                        }
                    }
                    val slashQuery: String? = run {
                        if (!input.startsWith("/")) return@run null
                        if (input.contains(' ') || input.contains('\n')) return@run null
                        input.substring(1)
                    }
                    if (slashQuery != null) {
                        val allMatches = vm.slashCommands.filter {
                            it.name.startsWith(slashQuery, ignoreCase = true)
                        }
                        val skillNames = vm.skills.map { it.name }.toSet()
                        val localMatches = allMatches.filter { it.name !in skillNames }
                        val skillMatches = allMatches.filter { it.name in skillNames }
                        DropdownMenu(
                            expanded = allMatches.isNotEmpty() && suggestDismissedInput != input,
                            onDismissRequest = { suggestDismissedInput = input },
                            properties = PopupProperties(focusable = false),
                        ) {
                            Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                                if (localMatches.isNotEmpty()) {
                                    Text(
                                        S.eventCommand,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                    )
                                    localMatches.forEach { cmd ->
                                        DropdownMenuItem(
                                            text = {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Text(
                                                        "/${cmd.name}",
                                                        style = MaterialTheme.typography.bodyMedium,
                                                        fontWeight = FontWeight.Bold,
                                                    )
                                                    Spacer(Modifier.width(6.dp))
                                                    Text(
                                                        cmd.description,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                        modifier = Modifier.weight(1f),
                                                    )
                                                }
                                            },
                                            onClick = { input = "/${cmd.name} " },
                                        )
                                    }
                                }
                                if (skillMatches.isNotEmpty()) {
                                    HorizontalDivider(modifier = Modifier.padding(vertical = 2.dp))
                                    Text(
                                        "Skill",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                    )
                                    skillMatches.forEach { cmd ->
                                        DropdownMenuItem(
                                            text = {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Text(
                                                        "/${cmd.name}",
                                                        style = MaterialTheme.typography.bodyMedium,
                                                        fontWeight = FontWeight.Bold,
                                                    )
                                                    Spacer(Modifier.width(4.dp))
                                                    Text(
                                                        "skill",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = MaterialTheme.colorScheme.primary,
                                                        modifier = Modifier
                                                            .background(
                                                                MaterialTheme.colorScheme.primaryContainer,
                                                                RoundedCornerShape(3.dp)
                                                            )
                                                            .padding(horizontal = 3.dp, vertical = 1.dp),
                                                    )
                                                    Spacer(Modifier.width(6.dp))
                                                    Text(
                                                        cmd.description,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                        modifier = Modifier.weight(1f),
                                                    )
                                                }
                                            },
                                            onClick = { input = "/${cmd.name} " },
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (fileRefQuery != null) {
                        val filter = fileRefQuery.substringAfterLast("/")
                        val candidates = if (vm.fileTreePath != null) {
                            vm.fileTreeNodes.map { FileRefItem(it.name, it.path, it.kind == "dir") }
                        } else {
                            vm.fileTreeRoots.map { FileRefItem(it.name, it.path, true) }
                        }
                        val matches = candidates.filter {
                            it.name.contains(filter, ignoreCase = true) ||
                                it.path.contains(fileRefQuery, ignoreCase = true)
                        }.take(20)
                        DropdownMenu(
                            expanded = matches.isNotEmpty() && suggestDismissedInput != input,
                            onDismissRequest = { suggestDismissedInput = input },
                            properties = PopupProperties(focusable = false),
                        ) {
                            matches.forEach { item ->
                                val icon = if (item.isDir) "📁" else "🗎"
                                DropdownMenuItem(
                                    text = { Text("$icon ${item.name}") },
                                    onClick = {
                                        val hash = input.lastIndexOf('#')
                                        val base = if (hash >= 0) input.substring(0, hash) else input
                                        input = "$base#${item.path}" + if (item.isDir) "/" else " "
                                        if (item.isDir) vm.refreshFileTree(item.path)
                                    },
                                )
                            }
                        }
                    }
                }
                IconButton(enabled = !vm.preparingDelivery(), onClick = { pickImage.launch("*/*") }) {
                    Icon(
                        imageVector = Icons.Filled.Add,
                        contentDescription = S.uploadImage,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (vm.generating) {
                    if (input.isNotBlank() || vm.pendingAttachments.isNotEmpty()) {
                        Spacer(Modifier.size(4.dp))
                        FilledIconButton(
                            enabled = !vm.preparingDelivery(),
                            onClick = {
                                submitInput(!flowAbsorbing && vm.helpReplyTo == null)
                            },
                            modifier = Modifier.size(40.dp),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.Send, contentDescription = S.send)
                        }
                    }
                    Spacer(Modifier.size(4.dp))
                    FilledIconButton(
                        onClick = { vm.stopCurrent() },
                        modifier = Modifier.size(40.dp),
                        colors = IconButtonDefaults.filledIconButtonColors(
                            containerColor = MaterialTheme.colorScheme.error,
                            contentColor = MaterialTheme.colorScheme.onError,
                        ),
                    ) {
                        Icon(Icons.Filled.Stop, contentDescription = S.stop)
                    }
                } else if (input.isNotBlank() || vm.pendingAttachments.isNotEmpty()) {
                    Spacer(Modifier.size(4.dp))
                    FilledIconButton(
                        enabled = !vm.preparingDelivery(),
                        onClick = {
                            submitInput(false)
                        },
                        modifier = Modifier.size(40.dp),
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = S.send)
                    }
                }
            }
        }
    }

    vm.filePreview?.let { FilePreviewDialog(it) { vm.dismissFilePreview() } }
}
}

private suspend fun LazyListState.scrollToLast() {
    if (layoutInfo.totalItemsCount > 0) {
        scrollToItem(0, 0)
    }
}

@Composable
fun AttachmentImage(attachment: Attachment, modifier: Modifier = Modifier) {
    val bitmap by produceState<Bitmap?>(null, attachment.localPath ?: attachment.base64) {
        value = withContext(Dispatchers.IO) {
            try {
                val bytes = Base64.decode(attachment.readBase64(), Base64.NO_WRAP)
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (kotlin.math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1024) sample *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            } catch (_: Exception) {
                null
            }
        }
    }
    val bmp = bitmap
    if (bmp != null) {
        Image(
            bitmap = bmp.asImageBitmap(),
            contentDescription = attachment.name,
            modifier = modifier,
            contentScale = ContentScale.Crop,
        )
    } else {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            Icon(
                Icons.Filled.AttachFile,
                contentDescription = null,
                modifier = Modifier.size(24.dp),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private val attachTextExtUi = setOf(
    "txt","log","md","markdown","json","yaml","yml","toml","xml","ini","cfg","conf","properties",
    "csv","html","css","sh","bash","zsh","py","kt","kts","java","go","rs","c","cc","cpp","h","hpp",
    "ts","tsx","js","jsx","sql","vue","lua","rb","php","swift","dockerfile","gitignore","env",
)

private fun attachTextPreviewable(mime: String, name: String): Boolean =
    mime.startsWith("text/") || mime == "application/json" || mime == "application/xml" ||
        mime.endsWith("+json") || mime.endsWith("+xml") ||
        (mime.isEmpty() && name.substringAfterLast('.', "").lowercase() in attachTextExtUi)

private fun attachSizeLabel(a: Attachment): String {
    val bytes = if (a.base64.isNotEmpty()) a.base64.length * 3 / 4
        else a.localPath?.let { runCatching { java.io.File(it).length() }.getOrDefault(0L) }?.toInt() ?: 0
    return if (bytes >= 1024 * 1024) "%.1f MB".format(bytes / 1048576f)
        else "${(bytes / 1024).coerceAtLeast(1)} KB"
}

@Composable
fun AttachmentThumb(attachment: Attachment, modifier: Modifier = Modifier) {
    if (attachment.mimeType.startsWith("image/")) {
        AttachmentImage(attachment, modifier)
        return
    }
    var preview by remember { mutableStateOf<String?>(null) }
    val previewable = attachTextPreviewable(attachment.mimeType, attachment.name)
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .then(if (previewable) Modifier.clickable {
                preview = runCatching {
                    Base64.decode(attachment.readBase64(), Base64.NO_WRAP).toString(Charsets.UTF_8)
                }.getOrNull()?.take(4000) ?: ""
            } else Modifier)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(Icons.Filled.AttachFile, contentDescription = null, modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            attachment.name.ifBlank { attachment.mimeType.substringAfterLast('/') },
            style = MaterialTheme.typography.labelSmall,
            maxLines = 2,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 96.dp),
        )
        Text(attachSizeLabel(attachment), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (preview != null) {
        val S = LocalStrings.current
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text(attachment.name) },
            text = {
                SelectionContainer {
                    Text(preview.orEmpty(), modifier = Modifier.verticalScroll(rememberScrollState()))
                }
            },
            confirmButton = { TextButton(onClick = { preview = null }) { Text(S.ok) } },
        )
    }
}

@Composable
fun AttachmentPreviews(
    attachments: List<Attachment>,
    onRemove: (Attachment) -> Unit,
    modifier: Modifier = Modifier,
) {
    val S = LocalStrings.current
    LazyRow(modifier = modifier.fillMaxWidth().height(96.dp)) {
        items(attachments, key = { (it.localPath ?: it.base64).hashCode() }) { a ->
            Box(Modifier.padding(4.dp).size(88.dp)) {
                AttachmentThumb(
                    a,
                    Modifier.fillMaxSize().clip(RoundedCornerShape(12.dp)),
                )
                IconButton(
                    onClick = { onRemove(a) },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .size(20.dp)
                        .background(
                            MaterialTheme.colorScheme.surface.copy(alpha = 0.8f),
                            shape = RoundedCornerShape(50),
                        ),
                ) {
                    Icon(
                        Icons.Filled.Close,
                        contentDescription = S.removeAttachment,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun AuthorLabel(author: String) {
    val S = LocalStrings.current
    val display = fmtAuthor(author)
    if (author.isNotBlank() && author != S.authorMe && author != "我") {
        Text(
            buildAnnotatedString {
                // 成员色向主题 onSurfaceVariant 靠拢降饱和，深浅色模式自适应
                withStyle(SpanStyle(color = lerp(authorColor(author), MaterialTheme.colorScheme.onSurfaceVariant, 0.38f), fontWeight = FontWeight.SemiBold)) {
                    append(display)
                }
                withStyle(SpanStyle(color = MaterialTheme.colorScheme.outline)) {
                    append(" ·")
                }
            },
            style = MaterialTheme.typography.labelSmall,
        )
    }
}

@Composable
private fun MessageBubbleBox(
    copyText: String,
    fullText: String = copyText,
    quote: Pair<String, String>?,
    vm: ChatViewModel,
    itemId: String,
    canSelect: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val S = LocalStrings.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val selected = vm.selectedMessageIds.contains(itemId)

    Box(modifier = modifier) {
        if (vm.multiSelectMode) {
            Box(
                Modifier.combinedClickable(
                    onClick = { vm.toggleMessageSelection(itemId) },
                    onLongClick = { vm.toggleMessageSelection(itemId) },
                ),
            ) { content() }
            if (selected) {
                Box(
                    Modifier
                        .matchParentSize()
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.08f), RoundedCornerShape(12.dp)),
                )
                Icon(
                    Icons.Filled.CheckCircle,
                    contentDescription = null,
                    modifier = Modifier.align(Alignment.TopEnd).padding(4.dp).size(18.dp),
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        } else {
            SelectionContainer(
                modifier = Modifier.appendTextContextMenuComponents {
                    if (canSelect) {
                        item(key = "multi_select", label = S.multiSelect) {
                            vm.enterMultiSelect(itemId)
                            close()
                        }
                    }
                    item(key = "copy_full", label = S.copyFull) {
                        scope.launch {
                            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, fullText)))
                        }
                        Toast.makeText(context, S.copied, Toast.LENGTH_SHORT).show()
                        close()
                    }
                    quote?.let { (author, text) ->
                        item(key = "quote", label = S.quoting) {
                            vm.quote = author to text
                            close()
                        }
                    }
                },
            ) { content() }
        }
    }
}

@Composable
fun HighlightText(
    text: String,
    highlight: String,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    onMatchKeywordY: ((Float) -> Unit)? = null,
) {
    if (highlight.isBlank()) {
        Text(text, modifier = modifier, style = style, color = color, maxLines = maxLines, overflow = overflow)
    } else {
        val annotated = buildAnnotatedString {
            val q = highlight.lowercase()
            val t = text.lowercase()
            var start = 0
            val baseSpan = SpanStyle(color = color)
            val highlightSpan = SpanStyle(
                color = color,
                background = Color(0xFFFFEB3B).copy(alpha = 0.7f),
            )
            while (true) {
                val idx = t.indexOf(q, start)
                if (idx == -1) {
                    withStyle(baseSpan) { append(text.substring(start)) }
                    break
                }
                withStyle(baseSpan) { append(text.substring(start, idx)) }
                withStyle(highlightSpan) { append(text.substring(idx, idx + highlight.length)) }
                start = idx + highlight.length
            }
        }
        val q = highlight.lowercase()
        val idx = text.lowercase().indexOf(q)
        if (onMatchKeywordY == null) {
            Text(annotated, modifier = modifier, style = style, color = Color.Unspecified, maxLines = maxLines, overflow = overflow)
        } else {
            var textY by remember(onMatchKeywordY, text, highlight) { mutableStateOf<Float?>(null) }
            var lineTop by remember(onMatchKeywordY, text, highlight) { mutableStateOf<Float?>(null) }
            val measureModifier = Modifier.onGloballyPositioned { coordinates ->
                textY = coordinates.positionInWindow().y
            }
            Text(
                annotated,
                modifier = modifier.then(measureModifier),
                style = style,
                color = Color.Unspecified,
                maxLines = maxLines,
                overflow = overflow,
                onTextLayout = { result: TextLayoutResult ->
                    if (idx in 0..text.length - q.length) {
                        val line = result.getLineForOffset(idx)
                        lineTop = result.getLineTop(line)
                    }
                },
            )
            LaunchedEffect(textY, lineTop) {
                val y = textY
                val lt = lineTop
                if (y != null && lt != null) {
                    onMatchKeywordY(y + lt)
                }
            }
        }
    }
}

@Composable
fun ChatBubble(
    item: ChatListItem,
    vm: ChatViewModel,
    showAuthor: Boolean,
    grouped: Boolean = false,
    highlight: String = "",
    isCurrentMatch: Boolean = false,
    isQuoted: Boolean = false,
    onMatchKeywordY: ((Float) -> Unit)? = null,
    flash: Boolean = false,
) {
    ChatBubbleContent(item, vm, showAuthor, grouped, highlight, isCurrentMatch, isQuoted, onMatchKeywordY, flash)
}

@Composable
private fun ChatBubbleContent(
    item: ChatListItem,
    vm: ChatViewModel,
    showAuthor: Boolean,
    grouped: Boolean,
    highlight: String,
    isCurrentMatch: Boolean,
    isQuoted: Boolean,
    onMatchKeywordY: ((Float) -> Unit)?,
    flash: Boolean = false,
) {
    when (item) {
        is ChatListItem.Other -> RawChatBubble(
            item.item,
            vm,
            showAuthor = showAuthor,
            highlight = highlight,
            isCurrentMatch = isCurrentMatch,
            isQuoted = isQuoted,
            onMatchKeywordY = onMatchKeywordY,
            grouped = grouped,
        )
        is ChatListItem.Message -> MessageBlock(
            item,
            vm,
            showAuthor = showAuthor,
            grouped = grouped,
            highlight = highlight,
            isCurrentMatch = isCurrentMatch,
            isQuoted = isQuoted,
            onMatchKeywordY = onMatchKeywordY,
        )
        is ChatListItem.ProcessGroup -> ProcessGroupBlock(
            item,
            vm,
            showAuthor = showAuthor,
            grouped = grouped,
            highlight = highlight,
            isCurrentMatch = isCurrentMatch,
            onMatchKeywordY = onMatchKeywordY,
        )
        is ChatListItem.FlowCard -> FlowCardBlock(
            item.item,
            vm,
            isCurrentMatch = isCurrentMatch,
            flash = flash,
        )
    }
}

@Composable
private fun MessageBlock(
    item: ChatListItem.Message,
    vm: ChatViewModel,
    showAuthor: Boolean,
    grouped: Boolean = false,
    highlight: String = "",
    isCurrentMatch: Boolean = false,
    isQuoted: Boolean = false,
    onMatchKeywordY: ((Float) -> Unit)? = null,
) {
    val S = LocalStrings.current
    val keywordCallback = if (isCurrentMatch) onMatchKeywordY else null
    val bubbleModifier = if (isCurrentMatch) Modifier.border(
        width = 2.dp,
        color = MaterialTheme.colorScheme.tertiary,
        shape = RoundedCornerShape(12.dp),
    ) else if (isQuoted) Modifier.border(
        width = 2.dp,
        color = MaterialTheme.colorScheme.primary,
        shape = RoundedCornerShape(12.dp),
    ) else Modifier

    val (topStart, topEnd, bottomEnd, bottomStart) = when {
        item.isUser && item.isFirst && item.isLast -> listOf(18.dp, 18.dp, 4.dp, 18.dp)
        item.isUser && item.isFirst -> listOf(18.dp, 18.dp, 0.dp, 0.dp)
        item.isUser && item.isLast -> listOf(0.dp, 0.dp, 4.dp, 18.dp)
        item.isUser -> listOf(0.dp, 0.dp, 0.dp, 0.dp)
        item.isFirst && item.isLast -> listOf(18.dp, 18.dp, 18.dp, 4.dp)
        item.isFirst -> listOf(18.dp, 18.dp, 0.dp, 0.dp)
        item.isLast -> listOf(0.dp, 0.dp, 18.dp, 4.dp)
        else -> listOf(0.dp, 0.dp, 0.dp, 0.dp)
    }
    val shape = RoundedCornerShape(topStart, topEnd, bottomEnd, bottomStart)
    val blockTop = if (item.isFirst) (if (grouped) 1.dp else 4.dp) else 0.dp
    val blockBottom = if (item.isLast) 4.dp else 0.dp

    if (item.isUser) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer else MaterialTheme.colorScheme.primaryContainer
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onPrimaryContainer
            val quoteColor = textColor.copy(alpha = 0.7f)
            MessageBubbleBox(
                copyText = item.content,
                fullText = item.text,
                quote = item.author to item.text,
                vm = vm,
                itemId = item.id,
                canSelect = true,
                modifier = bubbleModifier.padding(top = blockTop, bottom = blockBottom),
            ) {
                Surface(
                    shape = shape,
                    color = bgColor,
                ) {
                    Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                        if (item.isFirst && item.quoteAuthor != null) {
                            Text(
                                "${S.quoting} @${item.quoteAuthor}: ${item.quoteText?.take(80).orEmpty()}",
                                style = MaterialTheme.typography.bodySmall,
                                color = quoteColor,
                                maxLines = 2,
                            )
                            Spacer(Modifier.height(4.dp))
                        }
                        if (item.content.isNotBlank()) {
                            MarkdownText(
                                text = item.content,
                                modifier = Modifier
                                    .heightIn(max = 600.dp)
                                    .verticalScroll(rememberScrollState()),
                                textColor = textColor,
                                fontSize = MaterialTheme.typography.bodyLarge.fontSize,
                                highlight = highlight,
                                onMatchKeywordY = keywordCallback,
                                streaming = vm.isStreamingTail(item.originalId),
                            )
                        }
                        if (item.isFirst && item.attachments.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            LazyRow(Modifier.height(120.dp)) {
                                items(item.attachments, key = { (it.localPath ?: it.base64).hashCode() }) { a ->
                                    AttachmentThumb(
                                        a,
                                        Modifier
                                            .padding(end = 8.dp)
                                            .size(120.dp)
                                            .clip(RoundedCornerShape(12.dp)),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    } else {
        Column(Modifier.padding(top = blockTop, bottom = blockBottom)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.85f) else MaterialTheme.colorScheme.surfaceVariant
            val textColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = item.content,
                fullText = item.text,
                quote = item.author to item.text,
                vm = vm,
                itemId = item.id,
                canSelect = true,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = shape,
                    color = bgColor,
                ) {
                    MarkdownText(
                        text = item.content,
                        modifier = Modifier
                            .heightIn(max = 600.dp)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        textColor = textColor,
                        fontSize = MaterialTheme.typography.bodyLarge.fontSize,
                        highlight = highlight,
                        onMatchKeywordY = keywordCallback,
                    )
                }
            }
            // 行级 content 门控：一条逻辑消息拆多行时仅含围栏的拆分行渲染卡，杜绝分块重复卡
            // 卡片纯展示合同+关联工单状态；物化由 hub 在条目定稿时执行（mission-materializer）
            // ignoreCase 与提取器 missionInfoRe 对齐——门控必须是提取语义的超集
            if (!item.isUser && item.content.contains("```mission", ignoreCase = true)) {
                MissionDraftCards(
                    item.text, vm,
                    item.originalId.takeIf { it < 0 }?.let { "history:${-it}" },
                )
            }
            if (item.isLast && item.usage != null) {
                Text(
                    item.usage.format(S),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.outline,
                    modifier = Modifier.padding(start = 14.dp, top = 2.dp, bottom = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun ProcessGroupBlock(
    item: ChatListItem.ProcessGroup,
    vm: ChatViewModel,
    showAuthor: Boolean,
    grouped: Boolean = false,
    highlight: String = "",
    isCurrentMatch: Boolean = false,
    onMatchKeywordY: ((Float) -> Unit)? = null,
) {
    val S = LocalStrings.current
    var expanded by remember { mutableStateOf(false) }
    val textColor = MaterialTheme.colorScheme.onSurfaceVariant
    val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.4f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
    val keywordCallback = if (isCurrentMatch) onMatchKeywordY else null
    Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (grouped) 1.dp else 4.dp)) {
        if (showAuthor) AuthorLabel(item.author)
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = bgColor),
        ) {
            Column(Modifier.padding(12.dp)) {
                TextButton(onClick = { expanded = !expanded }) {
                    Text(
                        (if (expanded) "▾ " else "▸ ") + "${S.processSteps.format(item.items.size)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = textColor,
                    )
                }
                if (expanded) {
                    Spacer(Modifier.height(4.dp))
                    item.items.reversed().forEach { child ->
                        RawChatBubble(
                            child,
                            vm,
                            showAuthor = false,
                            highlight = highlight,
                            isCurrentMatch = false,
                            isQuoted = false,
                            onMatchKeywordY = keywordCallback,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ProcessCardBlock(
    item: ChatItem.Process,
    vm: ChatViewModel,
    showAuthor: Boolean,
    grouped: Boolean = false,
    highlight: String = "",
    isCurrentMatch: Boolean = false,
    onMatchKeywordY: ((Float) -> Unit)? = null,
) {
    val S = LocalStrings.current
    var expanded by remember { mutableStateOf(false) }
    val key = vm.processKey(item)
    val children = vm.processItems[key]
    val loading = vm.processLoading[key] == true
    val unavailable = vm.processUnavailable[key] == true
    val failed = vm.processErrors[key]
    val running = item.turnEndAt <= 0L || item.status == "running"
    // caps 渲染契约：toolCall 显式 false → 诚实空态；null/缺失 → 维持原加载路径
    val toolCallUnsupported = sessionCapsFor(vm.sessions, item.sessionId, item.connectionId)?.toolCall == false
    val isDispatch = item.cardType == "dispatch" || item.dispatchTasks.isNotEmpty() || item.dispatchCount > 0
    val dispatchCount = item.dispatchTasks.size.takeIf { it > 0 } ?: item.dispatchCount
    val textColor = MaterialTheme.colorScheme.onSurfaceVariant
    val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.4f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
    val keywordCallback = if (isCurrentMatch) onMatchKeywordY else null
    if (item.cardType == "compaction") {
        val label = when (item.status) {
            "done" -> S.compactionBoundaryCompleted
            "failed" -> S.compactionBoundaryFailed
            else -> S.compactionBoundaryCancelled
        }
        val color = when (item.status) {
            "done" -> MaterialTheme.colorScheme.tertiary
            "failed" -> MaterialTheme.colorScheme.error
            else -> MaterialTheme.colorScheme.outline
        }
        Column(
            Modifier
                .fillMaxWidth()
                .padding(top = if (grouped) 1.dp else 4.dp, bottom = if (grouped) 1.dp else 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (showAuthor) AuthorLabel(item.author)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .weight(1f)
                        .height(1.dp)
                        .background(color.copy(alpha = 0.35f)),
                )
                Text(
                    label,
                    style = MaterialTheme.typography.labelSmall,
                    color = color,
                    modifier = Modifier.padding(horizontal = 8.dp),
                    maxLines = 1,
                )
                Box(
                    Modifier
                        .weight(1f)
                        .height(1.dp)
                        .background(color.copy(alpha = 0.35f)),
                )
            }
            item.compactionSource?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.outline,
                    maxLines = 1,
                )
            }
            item.processError?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.error,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        return
    }
    Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (grouped) 1.dp else 4.dp)) {
        if (showAuthor) AuthorLabel(item.author)
        Card(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = bgColor),
        ) {
            Column(Modifier.padding(12.dp)) {
                TextButton(onClick = {
                    expanded = !expanded
                    if (expanded && !isDispatch && !toolCallUnsupported) vm.loadProcessCard(item)
                }) {
                    Text(
                        (if (expanded) "▾ " else "▸ ") +
                            if (isDispatch) S.dispatchCollapsedFmt.format(dispatchCount)
                            else S.processCardFmt.format(item.author, item.steps.size),
                        style = MaterialTheme.typography.bodySmall,
                        color = textColor,
                    )
                }
                item.missionId?.let { mid ->
                    TextButton(onClick = { vm.openMission(mid) }) {
                        Text(S.missionView, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
                if (expanded && isDispatch) {
                    Spacer(Modifier.height(4.dp))
                    if (item.dispatchTasks.isEmpty()) {
                        Text(
                            S.processEmpty,
                            style = MaterialTheme.typography.bodySmall,
                            color = textColor,
                        )
                    } else {
                        item.dispatchTasks.forEach { t ->
                            // 空白折叠+非空守卫：task 描述含换行/多空行时按单行渲染，防"有的任务撑出超大空白"
                            val label = listOfNotNull(
                                t.id?.takeIf { it.isNotBlank() },
                                t.to?.takeIf { it.isNotBlank() }?.let { "@$it" },
                                t.task?.replace(Regex("\\s+"), " ")?.takeIf { it.isNotBlank() },
                            ).joinToString("  ")
                            if (label.isNotBlank()) {
                                HighlightText(
                                    text = label,
                                    highlight = highlight,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = textColor,
                                    onMatchKeywordY = keywordCallback,
                                    modifier = Modifier.padding(vertical = 1.dp),
                                )
                            }
                        }
                    }
                } else if (expanded) {
                    Spacer(Modifier.height(4.dp))
                    when {
                        toolCallUnsupported -> Text(
                            S.processToolCallUnsupported,
                            style = MaterialTheme.typography.bodySmall,
                            color = textColor,
                        )
                        !children.isNullOrEmpty() -> children.reversed().forEach { child ->
                            RawChatBubble(
                                child,
                                vm,
                                showAuthor = false,
                                highlight = highlight,
                                isCurrentMatch = false,
                                isQuoted = false,
                                onMatchKeywordY = keywordCallback,
                                // 过程钻取区在外层滚动容器内：子项关 innerScroll，否则 Thought 展开
                                // 的 LazyColumn(heightIn 360) 在无限高约束下撑满上限成中间空白
                                innerScroll = false,
                            )
                        }
                        unavailable -> {
                            if (item.steps.isNotEmpty()) {
                                ProcessStepList(item.steps, textColor, highlight, keywordCallback)
                            }
                            Text(
                                S.processUnavailable,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        children == null -> Text(
                            failed?.let { S.loadFailedFmt.format(it) }
                                ?: if (loading || !running) S.processLoading else S.processRunningHint,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (failed != null) MaterialTheme.colorScheme.error else textColor,
                        )
                        else -> {
                            if (item.steps.isNotEmpty()) {
                                ProcessStepList(item.steps, textColor, highlight, keywordCallback)
                            } else {
                                Text(
                                    if (running) S.processRunningHint else S.processEmpty,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = textColor,
                                )
                            }
                        }
                    }
                    if (failed != null && children != null) {
                        Text(
                            S.loadFailedFmt.format(failed),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ProcessStepList(
    steps: List<ChatItem.ProcessStep>,
    color: Color,
    highlight: String,
    onMatchKeywordY: ((Float) -> Unit)?,
) {
    LazyColumn(Modifier.heightIn(max = 280.dp)) {
    item { Column {
steps.forEach { s ->
    val label = when (s.kind) {
        "tool" -> "🔧 ${s.title ?: s.text.orEmpty()}"
        "plan" -> "📋 ${s.title ?: s.text.orEmpty()}"
        else -> s.text ?: s.title.orEmpty()
    }
    if (label.isNotBlank()) {
        HighlightText(
            text = label.trim(),
            highlight = highlight,
            style = MaterialTheme.typography.bodySmall,
            color = color,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            onMatchKeywordY = onMatchKeywordY,
            modifier = Modifier.padding(vertical = 1.dp),
        )
    }
}
    } }
}
}



/** 过程区紧凑步骤行（与 desktop ProcessSteps 同构）：图标 + 一行标题/状态，不走气泡 chrome */
@Composable
private fun ProcessStepLine(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String, modifier: Modifier = Modifier) {
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    Row(modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(12.dp), tint = color)
        Spacer(Modifier.width(6.dp))
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ProcessStepRow(item: ChatItem) {
    val S = LocalStrings.current
    when (item) {
        is ChatItem.Tool -> ProcessStepLine(
            Icons.Filled.Build,
            "${item.title} · ${toolStatusLabel(S, item.status)}",
        )
        is ChatItem.Plan -> ProcessStepLine(
            Icons.Filled.Menu,
            item.entries.joinToString("；") { planEntryLabel(S, it) },
        )
        is ChatItem.Thought -> {
            var expanded by remember(item.id) { mutableStateOf(false) }
            Column {
                ProcessStepLine(
                    Icons.Filled.Bolt,
                    item.text.replace("\n", " "),
                    Modifier.clickable { expanded = !expanded },
                )
                if (expanded) {
                    Text(
                        item.text,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 18.dp, top = 1.dp, bottom = 2.dp),
                    )
                }
            }
        }
        else -> {}
    }
}

@Composable
private fun TaskProcessSection(roomId: String, flowId: String, task: FlowTask, vm: ChatViewModel) {
    val S = LocalStrings.current
    // 缓存键含 flowId+dispatchedAt：同房间多 flow 复用 taskId、重试新批次时隔离不串数据
    val key = "task:$roomId:$flowId:${task.id}:${task.dispatchedAt}"
    val items = vm.processItems[key]
    val unavailable = vm.processUnavailable[key] == true
    val failed = vm.processErrors[key]
    LaunchedEffect(key, task.sessionId, task.status, task.finishedAt) {
        if (task.status == "running") {
            while (true) {
                vm.loadTaskProcess(roomId, task, flowId)
                delay(2000)
                if (vm.processUnavailable[key] == true) break
            }
        } else {
            vm.loadTaskProcess(roomId, task, flowId)
        }
    }
    val procScroll = rememberLazyListState()
    // 首次拿到条目滚底；之后仅视口本已贴底（canScrollForward==false）时跟随新条目，
    // 用户上翻不打断。canScrollForward 须在等帧前采样——等帧后新条目已布局，
    // maxValue 变大，贴底判定会永远为 false
    val initialScrolled = remember(key) { mutableStateOf(false) }
    LaunchedEffect(items) {
        if (items.isNullOrEmpty()) return@LaunchedEffect
        val follow = !initialScrolled.value || !procScroll.canScrollForward
        if (!follow) return@LaunchedEffect
        initialScrolled.value = true
        withFrameNanos { }
        procScroll.scrollToItem(procScroll.layoutInfo.totalItemsCount - 1)
    }
    // LazyColumn 收包内容高度（content<280 不撑满）；可滚容器恒吃满约束上限——
    // 外层 heightIn 给界 + 内层 weight(fill=false) 才能短内容收包，这是卡内中段空白的来源
    LazyColumn(
        state = procScroll,
        modifier = Modifier
            .padding(start = 20.dp, top = 2.dp)
            .heightIn(max = 280.dp),
    ) {
        when {
            !items.isNullOrEmpty() -> items(items) { child ->
                ProcessStepRow(child)
            }
            unavailable -> item {
                Text(
                    S.processUnavailable,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
            items == null -> item {
                Text(
                    failed?.let { S.loadFailedFmt.format(it) } ?: S.processLoading,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (failed != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            else -> item {
                Text(
                    if (task.status == "running") S.processRunningHint else S.processEmpty,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (failed != null && items != null) {
            item {
                Text(
                    S.loadFailedFmt.format(failed),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
        if (task.status == "running" && !items.isNullOrEmpty()) {
            item {
                Text(
                    S.processRunningHint,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.tertiary,
                )
            }
        }
    }
}

@Composable
private fun RawChatBubble(
    item: ChatItem,
    vm: ChatViewModel,
    showAuthor: Boolean,
    highlight: String = "",
    isCurrentMatch: Boolean = false,
    isQuoted: Boolean = false,
    onMatchKeywordY: ((Float) -> Unit)? = null,
    grouped: Boolean = false,
    compact: Boolean = false,
    /** 外层已有滚动容器（如过程钻取区）时置 false：子项不再自带限高内滚动，避免嵌套滚动裁切/空白 */
    innerScroll: Boolean = true,
) {
    val S = LocalStrings.current
    val keywordCallback = if (isCurrentMatch) onMatchKeywordY else null
    val bubbleModifier = if (isCurrentMatch) Modifier.border(
        width = 2.dp,
        color = MaterialTheme.colorScheme.tertiary,
        shape = RoundedCornerShape(12.dp),
    ) else if (isQuoted) Modifier.border(
        width = 2.dp,
        color = MaterialTheme.colorScheme.primary,
        shape = RoundedCornerShape(12.dp),
    ) else Modifier
    when (item) {
        is ChatItem.System -> {
            val sysText = when {
                item.text.startsWith("📝 已生成工单草稿") ->
                    Regex("目标「([\\s\\S]*?)」").find(item.text)?.groupValues?.getOrNull(1)
                        ?.trim()?.takeIf { it.isNotEmpty() }
                        ?.let { S.missionDraftGuideFmt.format(it) } ?: item.text
                item.text == "[room.budget:call-limit]" -> S.budgetNoticeCallLimit
                item.text == "[room.budget:deadline]" -> S.budgetNoticeDeadline
                item.text == "[room.slash:needs-mention]" -> S.slashNoticeNeedsMention
                item.text.startsWith("[room.slash:member-busy|") ->
                    S.slashNoticeMemberBusy.replace("%s", item.text.removePrefix("[room.slash:member-busy|").removeSuffix("]"))
                item.text == "[session.goal:none]" -> S.goalNoticeNone
                item.text == "[session.goal:stopped]" -> S.goalNoticeStopped
                item.text.startsWith("[session.goal:status|") ->
                    S.goalNoticeStatus + item.text.removePrefix("[session.goal:status|")
                item.text.startsWith("[session.goal:updated|") ->
                    S.goalNoticeUpdated + item.text.removePrefix("[session.goal:updated|")
                else -> item.text
            }
            Box(
                Modifier.fillMaxWidth().padding(vertical = if (compact) 1.dp else 6.dp),
                contentAlignment = Alignment.Center,
            ) {
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.65f) else MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f)
            val textColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = sysText,
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier,
            ) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = bgColor,
                ) {
                    HighlightText(
                        text = sysText,
                        highlight = highlight,
                        onMatchKeywordY = keywordCallback,
                        style = MaterialTheme.typography.labelSmall,
                        color = textColor,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 5.dp),
                    )
                }
            }
        }
        }

        is ChatItem.User -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer else MaterialTheme.colorScheme.primaryContainer
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onPrimaryContainer
            val quoteColor = textColor.copy(alpha = 0.7f)
            MessageBubbleBox(
                copyText = item.text,
                quote = item.author to item.text,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = true,
                modifier = bubbleModifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(18.dp, 18.dp, 4.dp, 18.dp),
                    color = bgColor,
                ) {
                    Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                        if (item.missionId != null) {
                            Text(S.missionDrivenTag, style = MaterialTheme.typography.labelSmall, color = textColor.copy(alpha = 0.6f))
                            Spacer(Modifier.height(2.dp))
                        }
                        if (item.quoteAuthor != null) {
                            Text(
                                "${S.quoting} @${item.quoteAuthor}: ${item.quoteText?.take(80).orEmpty()}",
                                style = MaterialTheme.typography.bodySmall,
                                color = quoteColor,
                                maxLines = 2,
                            )
                            Spacer(Modifier.height(4.dp))
                        }
                        if (item.text.isNotBlank()) {
                            LazyColumn(Modifier.heightIn(max = 400.dp)) {
    item {
        MarkdownText(
            text = item.text,
            textColor = textColor,
            fontSize = MaterialTheme.typography.bodyLarge.fontSize,
            highlight = highlight,
            onMatchKeywordY = keywordCallback,
        )
    }
}
                        }
                        if (item.attachments.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            LazyRow(Modifier.height(120.dp)) {
                                items(item.attachments, key = { (it.localPath ?: it.base64).hashCode() }) { a ->
                                    AttachmentThumb(
                                        a,
                                        Modifier
                                            .padding(end = 8.dp)
                                            .size(120.dp)
                                            .clip(RoundedCornerShape(12.dp)),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        is ChatItem.Assistant -> Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.85f) else MaterialTheme.colorScheme.surfaceVariant
            val textColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = item.text,
                quote = item.author to item.text,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = true,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp, 18.dp, 18.dp, 4.dp),
                    color = bgColor,
                ) {
                    val md: @Composable () -> Unit = {
                        MarkdownText(
                            text = item.text,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                            textColor = textColor,
                            fontSize = MaterialTheme.typography.bodyLarge.fontSize,
                            highlight = highlight,
                            onMatchKeywordY = keywordCallback,
                            streaming = vm.generating && vm.chatItems.lastOrNull() === item,
                        )
                    }
                    if (innerScroll) {
                        // LazyColumn 收包：短文本不撑满 400 上限（verticalScroll 恒占满留尾白）
                        LazyColumn(Modifier.heightIn(max = 400.dp)) { item { md() } }
                    } else {
                        md()
                    }
                }
            }
            if (item.usage != null) {
                Text(
                    item.usage.format(S),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.outline,
                    modifier = Modifier.padding(start = 14.dp, top = 2.dp, bottom = 4.dp),
                )
            }
        }

        is ChatItem.Thought -> {
            var expanded by remember(isCurrentMatch) { mutableStateOf(isCurrentMatch) }
            val textColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = item.text,
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = true,
                modifier = bubbleModifier.padding(top = if (grouped) 1.dp else 2.dp, bottom = if (compact) 1.dp else 2.dp),
            ) {
                Column {
                    TextButton(onClick = { expanded = !expanded }) {
                        Text(
                            (if (expanded) "▾ " else "▸ ") +
                                (if (showAuthor) S.thoughtOf.format(item.author) else S.thought),
                            fontStyle = FontStyle.Italic,
                            style = MaterialTheme.typography.bodySmall,
                            color = textColor,
                        )
                    }
                    if (expanded) {
                        val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.4f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f)
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = bgColor,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
                                val body: @Composable () -> Unit = {
                                    HighlightText(
                                        item.text,
                                        highlight,
                                        onMatchKeywordY = keywordCallback,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = textColor,
                                    )
                                }
                                if (innerScroll) {
                                    LazyColumn(Modifier.heightIn(max = 360.dp)) { item { body() } }
                                } else {
                                    body()
                                }
                            }
                        }
                    }
                }
            }
        }

        is ChatItem.Tool -> Column(Modifier.padding(top = if (grouped) 1.dp else 3.dp, bottom = if (compact) 1.dp else 3.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.6f) else MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.4f)
            val textColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = "[${item.title}] ${toolStatusLabel(S, item.status)}",
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = bgColor,
                ) {
                    Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            Icons.Filled.Build,
                            contentDescription = null,
                            modifier = Modifier.size(14.dp),
                            tint = textColor,
                        )
                        Spacer(Modifier.size(8.dp))
                        HighlightText(
                            item.title,
                            highlight,
                            onMatchKeywordY = keywordCallback,
                            style = MaterialTheme.typography.bodyMedium,
                            color = textColor,
                            modifier = Modifier.weight(1f),
                        )
                        HighlightText(
                            toolStatusLabel(S, item.status),
                            highlight,
                            onMatchKeywordY = keywordCallback,
                            style = MaterialTheme.typography.bodySmall,
                            color = textColor,
                        )
                    }
                }
            }
        }

        is ChatItem.Plan -> Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.6f) else MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.4f)
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface
            MessageBubbleBox(
                copyText = "${S.plan}\n${item.entries.joinToString("\n") { planEntryLabel(S, it) }}",
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Card(
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = bgColor),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        HighlightText(
                            S.plan,
                            highlight,
                            onMatchKeywordY = keywordCallback,
                            style = MaterialTheme.typography.titleSmall,
                            color = textColor,
                        )
                        Spacer(Modifier.height(4.dp))
                        item.entries.forEach {
                            HighlightText(
                                planEntryLabel(S, it),
                                highlight,
                                onMatchKeywordY = keywordCallback,
                                style = MaterialTheme.typography.bodySmall,
                                color = textColor,
                            )
                        }
                    }
                }
            }
        }

        is ChatItem.Error -> {
            val text = (if (item.author.isNotBlank()) "[${fmtAuthor(item.author)}] " else "") +
                "${S.errorTag}: ${item.text}"
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error
            MessageBubbleBox(
                copyText = text,
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier.padding(vertical = if (compact) 1.dp else 4.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.65f) else Color.Transparent,
                    modifier = Modifier.padding(horizontal = 4.dp),
                ) {
                    HighlightText(
                        text,
                        highlight,
                        onMatchKeywordY = keywordCallback,
                        style = MaterialTheme.typography.bodySmall,
                        color = textColor,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }
        }

        is ChatItem.Decision -> Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            DecisionCardBlock(item, vm, isCurrentMatch, highlight, onMatchKeywordY, bubbleModifier)
        }

        is ChatItem.Permission -> Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.5f) else MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.3f)
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface
            val answeredColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = item.title,
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Card(
                    Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = bgColor),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        HighlightText(
                            "${S.permissionRequest}: ${item.title}",
                            highlight,
                            onMatchKeywordY = keywordCallback,
                            style = MaterialTheme.typography.titleSmall,
                            color = textColor,
                        )
                        Spacer(Modifier.height(8.dp))
                        if (item.answered != null) {
                            HighlightText(
                                S.chose.format(item.answered),
                                highlight,
                                onMatchKeywordY = keywordCallback,
                                style = MaterialTheme.typography.bodySmall,
                                color = answeredColor,
                            )
                        } else {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                item.options.forEach { (id, name) ->
                                    OutlinedButton(
                                        onClick = { vm.answerPermission(item.requestId, id, name) },
                                        shape = RoundedCornerShape(12.dp),
                                    ) { Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                                }
                            }
                        }
                    }
                }
            }
        }

        is ChatItem.Elicitation -> Column(Modifier.padding(top = if (grouped) 1.dp else 4.dp, bottom = if (compact) 1.dp else 4.dp)) {
            if (showAuthor) AuthorLabel(item.author)
            val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.6f) else MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.4f)
            val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface
            val answeredColor = MaterialTheme.colorScheme.onSurfaceVariant
            MessageBubbleBox(
                copyText = item.message,
                quote = null,
                vm = vm,
                itemId = item.id.toString(),
                canSelect = false,
                modifier = bubbleModifier.fillMaxWidth(),
            ) {
                Card(
                    Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = bgColor),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Text(
                            S.elicitationTitle,
                            style = MaterialTheme.typography.titleSmall,
                            color = textColor,
                        )
                        if (item.message.isNotBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(item.message, style = MaterialTheme.typography.bodySmall, color = textColor)
                        }
                        Spacer(Modifier.height(8.dp))
                        if (item.answered != null) {
                            Text(
                                when (item.answered) {
                                    "accepted" -> S.outcomeAccepted
                                    "declined" -> S.outcomeDeclined
                                    else -> S.outcomeCancelled
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = answeredColor,
                            )
                        } else {
                            val values = remember(item.requestId) {
                                mutableStateMapOf<String, JsonElement>().apply {
                                    item.fields.forEach { f ->
                                        val d = f.defaultValue
                                        when {
                                            d != null -> put(f.name, d)
                                            f.type == "boolean" -> put(f.name, JsonPrimitive(false))
                                            f.type == "array" -> put(f.name, JsonArray(emptyList()))
                                            else -> put(f.name, JsonPrimitive(""))
                                        }
                                    }
                                }
                            }
                            fun fieldSatisfied(f: ElicitationField): Boolean {
                                val v = values[f.name] ?: return false
                                return when (f.type) {
                                    "boolean" -> true
                                    "array" -> (v as? JsonArray)?.isNotEmpty() == true
                                    "number" -> v.jsonPrimitive.content.toDoubleOrNull() != null
                                    "integer" -> v.jsonPrimitive.content.toLongOrNull() != null
                                    else -> v.jsonPrimitive.content.isNotBlank()
                                }
                            }
                            val canSubmit = item.fields.all { !it.required || fieldSatisfied(it) }
                            item.fields.forEach { f ->
                                Spacer(Modifier.height(8.dp))
                                if (f.type != "boolean") {
                                    Text(
                                        f.label + if (f.required) " *" else "",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = textColor,
                                    )
                                }
                                if (!f.description.isNullOrBlank()) {
                                    Text(
                                        f.description,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = answeredColor,
                                    )
                                }
                                when {
                                    f.type == "boolean" -> Row(verticalAlignment = Alignment.CenterVertically) {
                                        Checkbox(
                                            checked = values[f.name]?.jsonPrimitive?.booleanOrNull == true,
                                            onCheckedChange = { values[f.name] = JsonPrimitive(it) },
                                        )
                                        Text(f.label, style = MaterialTheme.typography.bodySmall, color = textColor)
                                    }
                                    f.type == "array" && f.options.isNotEmpty() -> Column {
                                        val selected = (values[f.name] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList()
                                        f.options.forEach { o ->
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Checkbox(
                                                    checked = selected.contains(o.value),
                                                    onCheckedChange = { checked ->
                                                        values[f.name] = JsonArray(
                                                            if (checked) (selected + o.value).map { JsonPrimitive(it) }
                                                            else selected.filter { it != o.value }.map { JsonPrimitive(it) }
                                                        )
                                                    },
                                                )
                                                Text(o.label, style = MaterialTheme.typography.bodySmall, color = textColor)
                                            }
                                        }
                                    }
                                    f.type == "array" -> OutlinedTextField(
                                        value = (values[f.name] as? JsonArray)?.joinToString(",") { it.jsonPrimitive.content } ?: "",
                                        onValueChange = { s ->
                                            values[f.name] = JsonArray(s.split(",").map { it.trim() }.filter { it.isNotEmpty() }.map { JsonPrimitive(it) })
                                        },
                                        placeholder = { Text(S.commaSeparatedHint) },
                                        modifier = Modifier.fillMaxWidth(),
                                        singleLine = true,
                                    )
                                    f.type == "number" || f.type == "integer" -> OutlinedTextField(
                                        value = values[f.name]?.jsonPrimitive?.content ?: "",
                                        onValueChange = { values[f.name] = JsonPrimitive(it) },
                                        modifier = Modifier.fillMaxWidth(),
                                        singleLine = true,
                                    )
                                    f.options.isNotEmpty() -> Column(
                                        verticalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        f.options.forEach { o ->
                                            FilterChip(
                                                selected = values[f.name]?.jsonPrimitive?.contentOrNull == o.value,
                                                onClick = { values[f.name] = JsonPrimitive(o.value) },
                                                label = { Text(o.label) },
                                            )
                                        }
                                    }
                                    else -> OutlinedTextField(
                                        value = values[f.name]?.jsonPrimitive?.content ?: "",
                                        onValueChange = { values[f.name] = JsonPrimitive(it) },
                                        modifier = Modifier.fillMaxWidth(),
                                        singleLine = true,
                                    )
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    enabled = canSubmit,
                                    onClick = {
                                        val content = mutableMapOf<String, JsonElement>()
                                        item.fields.forEach { f ->
                                            val v = values[f.name] ?: return@forEach
                                            if (f.type == "integer") {
                                                v.jsonPrimitive.content.toLongOrNull()?.let { content[f.name] = JsonPrimitive(it) }
                                            } else if (f.type == "number") {
                                                v.jsonPrimitive.content.toDoubleOrNull()?.let { content[f.name] = JsonPrimitive(it) }
                                            } else if (f.type == "string" && f.options.isEmpty() && v.jsonPrimitive.content.isBlank() && !f.required) {
                                            } else {
                                                content[f.name] = v
                                            }
                                        }
                                        vm.answerElicitation(item.requestId, "accept", content)
                                    },
                                ) { Text(S.actionSubmit) }
                                OutlinedButton(
                                    onClick = { vm.answerElicitation(item.requestId, "decline") },
                                ) { Text(S.actionDecline) }
                            }
                        }
                    }
                }
            }
        }

        is ChatItem.Process -> ProcessCardBlock(
            item,
            vm,
            showAuthor = showAuthor,
            grouped = grouped,
            highlight = highlight,
            isCurrentMatch = isCurrentMatch,
            onMatchKeywordY = keywordCallback,
        )

        is ChatItem.Flow -> FlowCardBlock(
            item,
            vm,
            isCurrentMatch = isCurrentMatch,
        )

        is ChatItem.Mission -> MissionAnchorCard(item, vm, LocalStrings.current)

    }
}


private fun formatElapsed(start: Long, end: Long, S: Strings): String {
    val s = maxOf(0L, (end - start) / 1000)
    if (s < 60) return S.elapsedSecFmt.format(s)
    val m = s / 60
    if (m < 60) return S.elapsedMinFmt.format(m, s % 60)
    return S.elapsedHourFmt.format(m / 60, m % 60)
}

fun visibleFlowTasks(tasks: List<FlowTask>, count: Int, targetTaskId: String? = null): List<FlowTask> {
    if (tasks.size <= count) return tasks
    val firstTwoFailed = tasks.filter { it.status == "failed" }.take(2).map { it.id }.toSet()
    return tasks.filterIndexed { i, t ->
        i < count || t.status == "running" || t.waitingFor == "user" || t.id == targetTaskId || t.id in firstTwoFailed
    }
}

/** 编排消息卡：锚定在房史流中；vm.flow.flowId 匹配时走实时数据，否则渲染内嵌快照 */
@Composable
private fun FlowCardBlock(
    item: ChatItem.Flow,
    vm: ChatViewModel,
    isCurrentMatch: Boolean = false,
    flash: Boolean = false,
) {
    // 工单×编排融合：flow 绑定存活工单且锚卡已在时间线 → 渲染层抑制（进度并入锚卡）；
    // 删工单/锚卡未加载（深历史）时自动恢复独立卡
    val boundMissionId = item.snapshot.missionId
        ?: vm.missions.firstOrNull { it.flowId != null && it.flowId == item.flowId }?.id
    if (boundMissionId != null && vm.missions.any { it.id == boundMissionId } &&
        vm.chatListItems.value.any { ((it as? ChatListItem.Other)?.item as? ChatItem.Mission)?.missionId == boundMissionId }
    ) return
    val S = LocalStrings.current
    val live = vm.flow
    val isLive = live != null && live.flowId.ifEmpty { "__live" } == item.flowId
    val flow = if (isLive) live else item.snapshot
    val terminal = flow.phase == "done" || flow.phase == "cancelled"
    // 折叠默认：进行中展开、终态折叠；用户手动选择后按 flowId 记忆（-1 未选/0 展开/1 折叠）
    var collapsedChoice by rememberSaveable(item.flowId) { mutableStateOf(-1) }
    var shownTasks by remember(flow.flowId.ifEmpty { item.flowId }) { mutableStateOf(20) }
    val navT = vm.missionExecutionTarget
    val navHit = ChatViewModel.missionFlowNavMatch(navT, vm.currentRoom?.roomId, flow.flowId.ifEmpty { item.flowId })
    val navTargetTaskId = if (navHit) navT?.taskId else null
    LaunchedEffect(if (navHit) navT?.nonce else 0L) { if (navHit) collapsedChoice = 0 }
    val collapsed = if (collapsedChoice >= 0) collapsedChoice == 1 else terminal
    // 进行中卡片每秒刷新耗时
    var nowTick by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(terminal, flow.finishedAt > 0) {
        while (!terminal && flow.finishedAt <= 0L) {
            delay(1000)
            nowTick = System.currentTimeMillis()
        }
    }
    val progress = flow.progress
    val title = if (flow.mode == "conductor") S.flowTitleConductor else S.flowTitleRoom
    val phaseLabel = when (flow.phase) {
        "planning" -> S.phasePlanning
        "awaiting-input" -> S.flowAwaitingInput
        "working" -> S.phaseWorking
        "reviewing" -> S.phaseReviewing
        "summarizing" -> S.phaseSummarizing
        "awaiting-retry" -> S.phaseAwaitingRetry
        "done" -> S.phaseDone
        "cancelled" -> S.phaseCancelled
        else -> ""
    }
    val flowFailed = !flow.failureMessage.isNullOrBlank()
    val phaseTagColor = when (flow.phase) {
        "done" -> if (flowFailed) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.primaryContainer
        "cancelled" -> MaterialTheme.colorScheme.errorContainer
        "awaiting-retry" -> MaterialTheme.colorScheme.tertiaryContainer
        else -> MaterialTheme.colorScheme.surface
    }
    val phaseTagTextColor = when (flow.phase) {
        "done" -> if (flowFailed) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onPrimaryContainer
        "cancelled" -> MaterialTheme.colorScheme.onErrorContainer
        "awaiting-retry" -> MaterialTheme.colorScheme.onSurfaceVariant
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val showRetry = isLive && flow.phase == "awaiting-retry"
    val canCancel = isLive &&
        flow.phase !in setOf("done", "summarizing", "reviewing", "cancelled")
    val waitView = flowWaitingView(flow, S)
    val waitingOnUser = waitView?.waitingUser ?: false
    val bgColor = when {
        flash -> MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)
        isCurrentMatch -> MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.4f)
        else -> MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
    }
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        colors = CardDefaults.cardColors(containerColor = bgColor),
    ) {
        Column(Modifier.padding(10.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { collapsedChoice = if (collapsed) 0 else 1 },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${if (collapsed) "▸" else "▾"} $title",
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (phaseLabel.isNotEmpty()) {
                    Spacer(Modifier.width(6.dp))
                    Surface(
                        color = phaseTagColor,
                        shape = RoundedCornerShape(4.dp),
                    ) {
                        Text(
                            phaseLabel,
                            style = MaterialTheme.typography.labelSmall,
                            color = phaseTagTextColor,
                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                        )
                    }
                }
                if (waitView != null) {
                    Spacer(Modifier.width(6.dp))
                    Surface(
                        color = if (waitingOnUser) MaterialTheme.colorScheme.errorContainer
                        else MaterialTheme.colorScheme.secondaryContainer,
                        shape = RoundedCornerShape(4.dp),
                    ) {
                        Text(
                            waitView.title,
                            style = MaterialTheme.typography.labelSmall,
                            color = if (waitingOnUser) MaterialTheme.colorScheme.onErrorContainer
                            else MaterialTheme.colorScheme.onSecondaryContainer,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                        )
                    }
                }
                val headMeta = buildString {
                    flow.budget?.let { b ->
                        append(
                            S.budgetUsageFmt.format(b.usedCalls.toString(), b.maxCalls?.toString() ?: S.unlimitedLabel, b.maxConcurrent?.toString() ?: S.unlimitedLabel) +
                                if (b.stopped) " · " + (if (b.reason == "deadline") S.budgetStoppedDeadline else S.budgetStoppedCallLimit) else "",
                        )
                    }
                    if (flow.tasks.isNotEmpty()) {
                        if (isNotEmpty()) append(" · ")
                        append(
                            S.flowProgressFmt.format(progress.done, progress.total, progress.running, progress.pending) +
                                if (progress.failed > 0) S.flowProgressFailed.format(progress.failed) else "",
                        )
                    }
                }
                Box(
                    modifier = Modifier.weight(1f),
                    contentAlignment = Alignment.CenterEnd,
                ) {
                    if (headMeta.isNotEmpty()) {
                        Text(
                            headMeta,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.End,
                        )
                    }
                }
            }
            flow.goal?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 10.dp),
                )
            }
            if (flow.startedAt > 0 || progress.total > 0) {
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (progress.total > 0) {
                        LinearProgressIndicator(
                            progress = {
                                if (progress.total > 0) progress.done.toFloat() / progress.total else 0f
                            },
                            modifier = Modifier
                                .weight(1f)
                                .height(4.dp)
                                .clip(RoundedCornerShape(2.dp)),
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    val endAt = if (flow.finishedAt > 0) flow.finishedAt
                        else if (terminal) 0L else nowTick
                    val elapsed = if (flow.startedAt > 0 && endAt > flow.startedAt)
                        formatElapsed(flow.startedAt, endAt, S) else ""
                    val meta = buildString {
                        if (flow.startedAt > 0) append(formatArtifactTime(flow.startedAt))
                        if (elapsed.isNotEmpty()) {
                            if (isNotEmpty()) append(" · ")
                            append(S.flowElapsedFmt.format(elapsed))
                        }
                    }
                    if (meta.isNotEmpty()) {
                        Text(
                            meta,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.outline,
                            maxLines = 1,
                            softWrap = false,
                        )
                    }
                }
            }
            flow.failureMessage?.takeIf { it.isNotBlank() }?.let { fm ->
                if (terminal) {
                    Spacer(Modifier.height(2.dp))
                    Text(
                        fm,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (collapsed) {
                // 折叠态：终态一行摘要；进行中列出 running/失败任务（与桌面端同构）
                val collapsedLines = mutableListOf<Pair<String, Boolean>>()
                if (flow.phase == "done") {
                    collapsedLines.add(
                        ("✓ ${progress.done}/${progress.total}" +
                            (if (flow.finishedAt > 0 && flow.startedAt > 0)
                                " · " + S.flowElapsedFmt.format(formatElapsed(flow.startedAt, flow.finishedAt, S))
                            else "") +
                            if (progress.failed > 0) S.flowProgressFailed.format(progress.failed) else "") to false,
                    )
                } else if (flow.phase == "cancelled") {
                    collapsedLines.add(S.phaseCancelled to false)
                } else {
                    flow.tasks.filter { it.status == "running" }.take(2).forEach { t ->
                        collapsedLines.add("@${t.name} ${t.task}" to false)
                    }
                    if (flow.phase == "awaiting-retry") {
                        collapsedLines.add(S.flowInterruptedRetry to true)
                    }
                    flow.tasks.firstOrNull { it.status == "failed" }?.let { t ->
                        collapsedLines.add("✗ @${t.name} ${t.task}" to true)
                    }
                    if (collapsedLines.isEmpty() && progress.pending > 0) {
                        collapsedLines.add(S.flowCardPendingFmt.format(progress.pending) to false)
                    }
                }
                collapsedLines.forEach { (line, danger) ->
                    Spacer(Modifier.height(2.dp))
                    Text(
                        line,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (!collapsed) {
                FlowWaitingNotice(flow, S)
                flow.goal?.takeIf { it.isNotBlank() }?.let { goal ->
                    Spacer(Modifier.height(4.dp))
                    Text(
                        goal,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (flow.acceptanceCriteria.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        S.flowAcceptanceTitle,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        S.flowAcceptanceCaution,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    flow.acceptanceCriteria.forEachIndexed { i, c ->
                        Text(
                            "${i + 1}. $c",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                }
                AcceptanceMatrixBlock(flow, S)
                if (flow.phase == "done") {
                    HorizontalDivider(modifier = Modifier.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.outlineVariant)
                    Column(Modifier.fillMaxWidth()) {
                            Text(
                                S.finalSummary,
                                style = MaterialTheme.typography.labelLarge,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.height(2.dp))
                            Text(
                                S.summaryCompleted.format(progress.done, progress.total),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (flow.supplements.isNotEmpty()) {
                                Text(
                                    S.summaryAdopted.format(flow.supplements.size),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            val verificationCount = flow.tasks.sumOf { it.verifications.size }
                            if (verificationCount > 0) {
                                Text(
                                    S.summaryVerified.format(verificationCount),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                }
                Spacer(Modifier.height(6.dp))
                val flowKey = flow.flowId.ifEmpty { item.flowId.ifEmpty { "__live" } }
                Column {
                    val visibleTasks = visibleFlowTasks(flow.tasks, shownTasks, navTargetTaskId)
                    visibleTasks.forEach { task ->
                        key(flowKey, task.id) {
                            FlowTaskRow(task, flowKey, showRetry, vm, flow.roomId) { vm.retryTask(task.id) }
                        }
                    }
                    if (visibleTasks.size < flow.tasks.size) {
                        TextButton(onClick = { shownTasks += 20 }) { Text(S.showMoreTasks) }
                    }
                }
                if (flow.supplements.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        S.supplementCount.format(flow.supplements.size),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    flow.supplements.takeLast(5).forEach { s ->
                        Text(
                            "· ${s.take(200)}",
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (flow.missionId != null) {
                    Spacer(Modifier.height(4.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(
                            onClick = { vm.openMission(flow.missionId!!) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        ) { Text(S.backToMission, style = MaterialTheme.typography.labelSmall) }
                    }
                }
                if (canCancel || showRetry) {
                    Spacer(Modifier.height(6.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        if (canCancel) {
                            OutlinedButton(
                                onClick = { vm.cancelFlow() },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            ) {
                                Text(S.interruptFlow, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                            }
                        }
                        if (showRetry) {
                            if (canCancel) Spacer(Modifier.width(8.dp))
                            OutlinedButton(
                                onClick = { vm.retryFailedTasks() },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            ) {
                                Text(S.retryAllFailed, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FlowTaskRow(task: FlowTask, flowId: String, showRetry: Boolean, vm: ChatViewModel, roomId: String, onRetry: () -> Unit) {
    var expanded by remember(task.id) { mutableStateOf(false) }
    /** null=自动（running 展开详情即看过程，其余默认收起）；显式切换后跟随用户选择 */
    var processOpen by remember(task.id, task.dispatchedAt) { mutableStateOf<Boolean?>(null) }
    val bringIntoViewRequester = remember { BringIntoViewRequester() }
    val navT = vm.missionExecutionTarget
    val navHit = ChatViewModel.missionTaskNavMatch(navT, vm.currentRoom?.roomId, flowId, task)
    LaunchedEffect(expanded) { if (expanded) vm.subscribeTask(task.id) }
    LaunchedEffect(if (navHit) navT?.nonce else 0L) {
        if (navHit) {
            expanded = true
            processOpen = navT?.dispatchedAt != null
            withFrameNanos { }
            withFrameNanos { }
            bringIntoViewRequester.bringIntoView()
        }
    }
    val procVisible = processOpen ?: (task.status == "running")
    val icon = when (task.status) {
        "done" -> "✓"
        "running" -> "▶"
        "failed" -> "✗"
        else -> "○"
    }
    val iconColor = when (task.status) {
        "done" -> MaterialTheme.colorScheme.primary
        "running" -> MaterialTheme.colorScheme.tertiary
        "failed" -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.outline
    }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val S = LocalStrings.current
    val showRetryBtn = showRetry && task.status == "failed"
    Column(Modifier.padding(vertical = 1.dp).bringIntoViewRequester(bringIntoViewRequester)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.clickable { expanded = !expanded },
        ) {
            Text(icon, color = iconColor, modifier = Modifier.width(20.dp))
            Text("@${task.name}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.width(6.dp))
            Text(
                task.task,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (task.retries > 0) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(4.dp),
                ) {
                    Text(S.retryBadge.format(task.retries), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp))
                }
                Spacer(Modifier.width(4.dp))
            }
            Text(if (expanded) "▾" else "▸", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline)
        }
        task.waitingFor?.let { target ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(start = 20.dp, top = 2.dp),
            ) {
                Text(
                    "${S.waitingReply.format(if (target == "user") S.you else "@$target")}${task.waitingQuestion.orEmpty().take(160)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (target == "user") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.tertiary,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (target == "user" && task.waitingHelpId != null) {
                    Spacer(Modifier.width(6.dp))
                    TextButton(
                        onClick = { vm.startHelpReply(task.waitingHelpId) },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    ) {
                        Text(S.helpReplyAction, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
        // pending 无过程可看、展开后详情内已有过程开关：折叠态才渲染快捷入口
        if (!expanded && task.status != "pending") {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .padding(start = 20.dp)
                    .clickable {
                        expanded = true
                        processOpen = true
                    },
            ) {
                Text(
                    "▸",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.outline,
                )
                Spacer(Modifier.width(4.dp))
                Text(
                    S.viewProcess,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
        if (expanded) {
            Column(Modifier.padding(start = 20.dp, top = 4.dp)) {
                // 分区按状态：failed 失败原因优先
                if (task.status == "failed") {
                    task.failureMessage?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        Spacer(Modifier.height(2.dp))
                    }
                }
                // LazyColumn 收包：短文本不撑满 240 上限（可滚容器恒占满约束——外层限高+weight(fill=false) 才真收包）
                LazyColumn(Modifier.heightIn(max = 240.dp)) {
    item {
        Text(
            task.task.trim(),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}
                if (task.status == "pending") {
                    if (task.dependsOn.isNotEmpty()) {
                        Text("${S.dependsOnLabel}${task.dependsOn.joinToString(", ")}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        Text(S.waitingDispatch, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                task.output?.trim()?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(2.dp))
                    LazyColumn(Modifier.heightIn(max = 240.dp)) {
    item {
        Text(it, style = MaterialTheme.typography.bodySmall)
    }
}
                }
                if (task.status == "done") {
                    val statusText = when (task.verificationStatus) {
                        "member_pass" -> S.verificationStatusMemberPass
                        "member_nonpass" -> S.verificationStatusMemberNonpass
                        "unverified" -> S.verificationStatusUnverified
                        else -> {
                            val vs = task.verifications.map { it.verdict.trim().lowercase() }
                            when {
                                vs.isEmpty() -> S.verificationStatusUnverified
                                vs.any { it != "pass" } -> S.verificationStatusMemberNonpass
                                else -> S.verificationStatusMemberPass
                            }
                        }
                    }
                    Text("${S.verificationStatusLabel}$statusText", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    val acHasExtra = task.automaticCheckSnapshot != null || task.automaticCheckTruncated || task.automaticCheckSnapshotCurrent == false
                    val acText = if (task.automaticCheckStatus == "not_run") null
                    else if (task.automaticCheckStatus == "exited_zero" && !acHasExtra) null else when (task.automaticCheckStatus) {
                        "exited_zero" -> S.automaticCheckExitedZero
                        "exited_nonzero" -> task.automaticCheckExitCode
                            ?.let { S.automaticCheckExitedNonzero.format(it) }
                            ?: S.automaticCheckBlocked
                        "blocked" -> S.automaticCheckBlocked +
                            ((when (task.automaticCheckReason) {
                                "check_unapproved" -> S.checkUnapproved
                                "command_mismatch" -> S.checkCommandMismatch
                                else -> task.automaticCheckReason
                            })?.let { "（$it）" } ?: "")
                        "timed_out" -> S.automaticCheckTimedOut
                        else -> S.automaticCheckNotRun
                    }
                    if (acText != null) {
                        Text(
                            "${S.automaticCheckLabel}$acText",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    val acExtra = if (task.automaticCheckStatus == "not_run") "" else listOfNotNull(
                        task.automaticCheckSnapshot?.take(12)?.let { S.automaticCheckSnapshot.format(it) },
                        if (task.automaticCheckSnapshotCurrent == true) S.snapshotCurrentTrue else null,
                        if (task.automaticCheckTruncated) S.automaticCheckTruncated else null,
                    ).joinToString(" · ")
                    if (acExtra.isNotEmpty()) {
                        Text(
                            acExtra,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (task.automaticCheckSnapshotCurrent == false) {
                        Text(
                            S.snapshotCurrentFalse,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
                if (task.dependsOn.isNotEmpty() && task.status != "pending") {
                    Text("${S.dependsOnLabel}${task.dependsOn.joinToString(", ")}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                task.verifications.forEachIndexed { _, v ->
                    var expanded by remember(task.id, v.by, v.verdict) { mutableStateOf(false) }
                    Spacer(Modifier.height(2.dp))
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clickable { expanded = !expanded }
                    ) {
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "${S.verificationBy.format(v.by)}${v.verdict}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Icon(
                                imageVector = if (expanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (v.evidence.isNotBlank()) {
                            Text(
                                v.evidence.take(400),
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = if (expanded) Int.MAX_VALUE else 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (expanded) {
                            v.backendToolCallId?.let {
                                Text(S.backendVerificationCall.format(it), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.secondary)
                            }
                            v.evidenceDetail?.let { d ->
                                if (d.summary.isNotBlank()) {
                                    Text("${S.evidenceSummaryLabel}${d.summary}", style = MaterialTheme.typography.bodySmall)
                                }
                                if (d.command.isNotBlank() || d.exitCode != null || d.stdout.isNotBlank() || d.stderr.isNotBlank()) {
                                    Text(S.memberReportedLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.secondary)
                                }
                                if (d.command.isNotBlank()) {
                                    Text("${S.evidenceCommandLabel}${d.command}", style = MaterialTheme.typography.bodySmall)
                                }
                                d.exitCode?.let {
                                    Text("${S.evidenceExitCodeLabel}$it", style = MaterialTheme.typography.bodySmall)
                                }
                                if (d.stdout.isNotBlank()) {
                                    Text(
                                        "${S.evidenceStdoutLabel}\n${d.stdout}",
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 10,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (d.stderr.isNotBlank()) {
                                    Text(
                                        "${S.evidenceStderrLabel}${d.stderr}",
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 5,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (d.baseline.isNotBlank()) {
                                    Text(
                                        "${S.evidenceBaselineLabel}${d.baseline.take(500)}",
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 5,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (d.diff.isNotBlank()) {
                                    Text(
                                        "${S.evidenceDiffLabel}${d.diff.take(1000)}",
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 8,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (d.reproSteps.isNotEmpty()) {
                                    Text(S.evidenceReproStepsLabel, style = MaterialTheme.typography.bodySmall)
                                    Column {
                                        d.reproSteps.forEachIndexed { i, s ->
                                            Text("${i + 1}. $s", style = MaterialTheme.typography.bodySmall)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                val backendStatusText = when (task.backendClaimStatus) {
                    "matched" -> S.backendClaimMatchLabel
                    "missing_member_command" -> S.backendStatusMissingCommand
                    "missing_member_exit_code" -> S.backendStatusMissingExit
                    "no_completed_backend_run" -> S.backendStatusNoRun
                    "backend_exit_unknown" -> S.backendStatusUnknownExit
                    "backend_mismatch" -> S.backendStatusMismatch
                    else -> null
                }
                if (task.backendRuns.isNotEmpty() || (task.verifyCommand != null && backendStatusText != null)) {
                    Spacer(Modifier.height(2.dp))
                    Text(S.backendRunsLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.secondary)
                    task.backendRuns.forEach { r ->
                        if (r.status == "completed" && r.exitCode == null) return@forEach
                        val statusText = when (r.status) {
                            "completed" -> S.backendRunCompleted
                            "failed" -> S.backendRunFailed
                            else -> r.status
                        }
                        Text(
                            listOf(r.toolCallId, statusText, r.exitCode?.let { "${S.evidenceExitCodeLabel}$it" }).filter { it != null }.joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    if (backendStatusText != null) {
                        Text(
                            backendStatusText,
                            style = MaterialTheme.typography.labelSmall,
                            color = when (task.backendClaimStatus) {
                                "matched" -> MaterialTheme.colorScheme.primary
                                "backend_mismatch" -> MaterialTheme.colorScheme.error
                                else -> MaterialTheme.colorScheme.onSurfaceVariant
                            },
                        )
                    } else if (task.backendClaimMatch) {
                        Text(S.backendClaimMatchLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
                if (task.baseline != null || task.diff != null || task.reproSteps.isNotEmpty() || task.verifyCommand != null || task.verifyCheckId != null) {
                    var deliverableExpanded by remember(task.id) { mutableStateOf(false) }
                    Spacer(Modifier.height(2.dp))
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clickable { deliverableExpanded = !deliverableExpanded }
                    ) {
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(S.deliverableEvidence, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.secondary)
                            Icon(
                                imageVector = if (deliverableExpanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (deliverableExpanded) {
                            task.baseline?.let { Text("${S.evidenceBaselineLabel}${it.take(500)}", style = MaterialTheme.typography.bodySmall, maxLines = 5, overflow = TextOverflow.Ellipsis) }
                            task.diff?.let { Text("${S.evidenceDiffLabel}${it.take(1000)}", style = MaterialTheme.typography.bodySmall, maxLines = 8, overflow = TextOverflow.Ellipsis) }
                            if (task.reproSteps.isNotEmpty()) {
                                Text(S.evidenceReproStepsLabel, style = MaterialTheme.typography.bodySmall)
                                Column {
                                    task.reproSteps.forEachIndexed { i, s ->
                                        Text("${i + 1}. $s", style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                            if (task.verifyCommand != null || task.verifyStdout != null || task.verifyStderr != null) {
                                Text(S.memberReportedLabel, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.secondary)
                            }
                            task.verifyCommand?.let { cmd ->
                                Text(
                                    "${S.verificationCommandLabel}$cmd${task.verifyExitCode?.let { S.verificationExitCodeSuffix.format(it) } ?: ""}",
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                            task.verifyStdout?.let { Text("${S.evidenceStdoutLabel}\n$it", style = MaterialTheme.typography.bodySmall, maxLines = 10, overflow = TextOverflow.Ellipsis) }
                            task.verifyStderr?.let { Text("${S.evidenceStderrLabel}${it.take(500)}", style = MaterialTheme.typography.bodySmall, maxLines = 5, overflow = TextOverflow.Ellipsis) }
                            task.verifyCheckId?.let { Text(S.presetCheckRequested.format(it), style = MaterialTheme.typography.bodySmall) }
                        }
                    }
                }
                // 过程区块：详情内二级区块（running 展开详情自动可见，其余默认收起）；
                // pending 无过程可看，不渲染入口（与 desktop 行为对齐）
                if (task.status != "pending") {
                    Spacer(Modifier.height(2.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.clickable { processOpen = !procVisible },
                    ) {
                        Text(if (procVisible) "▾" else "▸", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline)
                        Spacer(Modifier.width(4.dp))
                        Text(S.viewProcess, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                    if (procVisible) {
                        TaskProcessSection(roomId, flowId, task, vm)
                    }
                }
            }
        }
        if (showRetryBtn) {
            Spacer(Modifier.height(4.dp))
            OutlinedButton(
                onClick = onRetry,
                modifier = Modifier.padding(start = 20.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
            ) {
                Text("↻ ${S.retryAction}", style = MaterialTheme.typography.labelMedium)
            }
        }
        if (task.artifacts.isNotEmpty()) {
            FlowRow(
                modifier = Modifier.padding(start = 20.dp, top = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                task.artifacts.forEach { artifact ->
                    val copyText = artifact.path ?: artifact.summary
                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier.clickable {
                            scope.launch {
                                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, copyText)))
                            }
                            Toast.makeText(context, S.copied, Toast.LENGTH_SHORT).show()
                        },
                    ) {
                        Text(
                            "[${artifact.type}] ${artifact.path ?: ""} ${artifact.summary.take(60)}",
                            style = MaterialTheme.typography.labelSmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ArtifactPanel(artifacts: List<ArtifactInfo>, vm: ChatViewModel) {
    if (artifacts.isEmpty()) return
    val S = LocalStrings.current
    val context = LocalContext.current
    var collapsed by remember { mutableStateOf(false) }
    var showClearConfirm by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf<ArtifactInfo?>(null) }
    var managing by remember { mutableStateOf(false) }
    val selected = remember { mutableStateListOf<ArtifactInfo>() }
    var confirmRemoveSelected by remember { mutableStateOf(false) }
    var selectedArtifact by remember { mutableStateOf<ArtifactInfo?>(null) }
    val groups = mapOf("file" to artifacts)
    val kindLabel = { _: String -> S.fileLabel }
    val fileColor = MaterialTheme.colorScheme.primary
    val scroll = rememberScrollState()
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = 280.dp)
            .padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { collapsed = !collapsed },
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${if (collapsed) "▸" else "▾"} ${S.artifactsTitle}",
                    style = MaterialTheme.typography.labelLarge,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (managing) {
                        Text(
                            S.deleteSelectedCount.format(selected.size),
                            style = MaterialTheme.typography.bodySmall,
                            color = if (selected.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
                            modifier = Modifier
                                .clickable(enabled = selected.isNotEmpty()) { confirmRemoveSelected = true }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                        Text(
                            S.actionCancel,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clickable { managing = false; selected.clear() }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    } else {
                        Text(
                            S.actionClear,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clickable { showClearConfirm = true }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                        Text(
                            S.actionManage,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clickable { managing = true; selectedArtifact = null }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                    Text(
                        S.itemCount.format(artifacts.size),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 6.dp),
                    )
                }
            }
            if (!collapsed) {
                Spacer(Modifier.height(6.dp))
                selectedArtifact?.let { artifact ->
                    val activeContainer = MaterialTheme.colorScheme.primaryContainer
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(activeContainer, RoundedCornerShape(4.dp))
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            artifact.path ?: artifact.alias ?: artifact.id,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).padding(end = 6.dp),
                        )
                        Row {
                            IconButton(
                                onClick = {
                                    vm.quoteArtifact(artifact)
                                    Toast.makeText(context, S.quotedToast, Toast.LENGTH_SHORT).show()
                                },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.FormatQuote,
                                    contentDescription = S.actionQuote,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            IconButton(
                                onClick = { vm.loadArtifactPreview(artifact) },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.Visibility,
                                    contentDescription = S.actionPreview,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            IconButton(
                                onClick = { vm.downloadArtifactFile(artifact) },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Download,
                                    contentDescription = S.actionDownload,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            IconButton(
                                onClick = { confirmRemove = artifact; selectedArtifact = null },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Delete,
                                    contentDescription = S.actionDelete,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                }
                Column(
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(scroll),
                ) {
                    groups.forEach { (kind, list) ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(vertical = 2.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .background(fileColor, CircleShape)
                            )
                            Spacer(Modifier.width(6.dp))
                            Text(
                                "${kindLabel(kind)} (${list.size})",
                                style = MaterialTheme.typography.labelSmall,
                                color = fileColor,
                            )
                        }
                        list.forEach { artifact ->
                            val isActive = selectedArtifact?.id == artifact.id
                            val bg = if (isActive) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface
                            Surface(
                                color = bg,
                                shape = RoundedCornerShape(4.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 2.dp)
                                    .clickable {
                                        if (managing) {
                                            if (selected.contains(artifact)) selected.remove(artifact)
                                            else selected.add(artifact)
                                        } else {
                                            selectedArtifact = if (isActive) null else artifact
                                        }
                                    },
                            ) {
                                if (managing) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable {
                                                if (selected.contains(artifact)) selected.remove(artifact)
                                                else selected.add(artifact)
                                            }
                                            .padding(horizontal = 8.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Checkbox(
                                            checked = selected.contains(artifact),
                                            onCheckedChange = {
                                                if (selected.contains(artifact)) selected.remove(artifact)
                                                else selected.add(artifact)
                                            },
                                        )
                                        Box(
                                            modifier = Modifier
                                                .width(4.dp)
                                                .height(20.dp)
                                                .background(fileColor)
                                        )
                                        Text(
                                            "@${vm.sessionName(artifact.author)} ${formatArtifactTime(artifact.at)} ${artifact.path?.let { "$it · " } ?: ""}${artifact.summary}",
                                            style = MaterialTheme.typography.bodySmall,
                                            modifier = Modifier.weight(1f).padding(start = 6.dp),
                                        )
                                    }
                                } else {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 8.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .width(4.dp)
                                                .height(36.dp)
                                                .background(fileColor)
                                        )
                                        Column(
                                            modifier = Modifier
                                                .weight(1f)
                                                .padding(start = 6.dp)
                                                .fillMaxWidth(),
                                        ) {
                                            Text(
                                                "@${vm.sessionName(artifact.author)} · ${formatArtifactTime(artifact.at)}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Text(
                                                artifact.path ?: artifact.alias ?: artifact.id,
                                                style = MaterialTheme.typography.bodySmall.copy(
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = MaterialTheme.colorScheme.primary,
                                                ),
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    confirmRemove?.let { artifact ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text(S.deleteArtifactTitle) },
            text = { Text(S.deleteArtifactMsg.format(artifact.summary)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.removeArtifact(artifact)
                        confirmRemove = null
                    },
                ) { Text(S.actionDelete) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemove = null }) { Text(S.actionCancel) }
            },
        )
    }

    if (showClearConfirm) {
        AlertDialog(
            onDismissRequest = { showClearConfirm = false },
            title = { Text(S.clearArtifactsTitle) },
            text = { Text(S.clearArtifactsMsg) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.clearArtifacts()
                        showClearConfirm = false
                    },
                ) { Text(S.actionClear) }
            },
            dismissButton = {
                TextButton(onClick = { showClearConfirm = false }) { Text(S.actionCancel) }
            },
        )
    }

    if (confirmRemoveSelected) {
        AlertDialog(
            onDismissRequest = { confirmRemoveSelected = false },
            title = { Text(S.deleteSelectedArtifactsTitle) },
            text = { Text(S.deleteSelectedArtifactsMsg.format(selected.size)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.removeArtifacts(selected.toList())
                        selected.clear()
                        managing = false
                        confirmRemoveSelected = false
                    },
                ) { Text(S.actionDelete) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemoveSelected = false }) { Text(S.actionCancel) }
            },
        )
    }
}

@Composable
private fun EventPanel(events: List<EventInfo>, vm: ChatViewModel) {
    if (events.isEmpty()) return
    val S = LocalStrings.current
    val context = LocalContext.current
    var collapsed by remember { mutableStateOf(false) }
    var showClearConfirm by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf<EventInfo?>(null) }
    var confirmRemoveSelected by remember { mutableStateOf(false) }
    var managing by remember { mutableStateOf(false) }
    val selected = remember { mutableStateListOf<EventInfo>() }
    var selectedEvent by remember { mutableStateOf<EventInfo?>(null) }
    var clearAction by remember { mutableStateOf<String?>(null) }
    var showClearMenu by remember { mutableStateOf(false) }
    val scroll = rememberScrollState()
    val actionLabel = { action: String? ->
        when (action) {
            "add" -> S.eventAdd
            "modify" -> S.eventModify
            "delete" -> S.eventDelete
            "rename" -> S.eventRename
            "command" -> S.eventCommand
            "test" -> S.eventTest
            else -> S.eventOther
        }
    }
    val colorScheme = MaterialTheme.colorScheme
    val actionColors = mapOf(
        "add" to colorScheme.primary,
        "modify" to colorScheme.tertiary,
        "delete" to colorScheme.error,
        "rename" to colorScheme.tertiary,
        "command" to colorScheme.primary,
        "test" to colorScheme.secondary,
    )
    val actionColor = { action: String? -> actionColors[action] ?: Color.Gray }
    val actionOptions = remember(events) { events.map { it.action }.distinct().sorted() }
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = 280.dp)
            .padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { collapsed = !collapsed },
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${if (collapsed) "▸" else "▾"} ${S.eventsTitle}",
                    style = MaterialTheme.typography.labelLarge,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (managing) {
                        Text(
                            S.deleteSelectedCount.format(selected.size),
                            style = MaterialTheme.typography.bodySmall,
                            color = if (selected.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
                            modifier = Modifier
                                .clickable(enabled = selected.isNotEmpty()) { confirmRemoveSelected = true }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                        Text(
                            S.actionCancel,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clickable { managing = false; selected.clear(); selectedEvent = null }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    } else {
                        Box {
                            Text(
                                S.actionClear,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier
                                    .clickable { showClearMenu = true }
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                            DropdownMenu(
                                expanded = showClearMenu,
                                onDismissRequest = { showClearMenu = false },
                            ) {
                                DropdownMenuItem(
                                    text = { Text(S.clearAll) },
                                    onClick = {
                                        showClearMenu = false
                                        clearAction = null
                                        showClearConfirm = true
                                    },
                                )
                                actionOptions.forEach { action ->
                                    DropdownMenuItem(
                                        text = { Text(S.clearActionOnly.format(actionLabel(action))) },
                                        onClick = {
                                            showClearMenu = false
                                            clearAction = action
                                            showClearConfirm = true
                                        },
                                    )
                                }
                            }
                        }
                        Text(
                            S.actionManage,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clickable { managing = true; selectedEvent = null }
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                    Text(
                        S.itemCount.format(events.size),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 6.dp),
                    )
                }
            }
            if (!collapsed) {
                Spacer(Modifier.height(6.dp))
                selectedEvent?.let { event ->
                    val activeContainer = MaterialTheme.colorScheme.primaryContainer
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(activeContainer, RoundedCornerShape(4.dp))
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            event.path ?: event.summary,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f).padding(end = 6.dp),
                        )
                        Row {
                            IconButton(
                                onClick = {
                                    vm.quoteEvent(event)
                                    Toast.makeText(context, S.quotedToast, Toast.LENGTH_SHORT).show()
                                },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.FormatQuote,
                                    contentDescription = S.actionQuote,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            IconButton(
                                onClick = { confirmRemove = event; selectedEvent = null },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Delete,
                                    contentDescription = S.actionDelete,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                }
                Column(
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(scroll),
                ) {
                    events.forEach { event ->
                    val isActive = selectedEvent?.id == event.id
                    val bg = if (isActive) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface
                    Surface(
                        color = bg,
                        shape = RoundedCornerShape(4.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 2.dp)
                            .clickable {
                                if (managing) {
                                    if (selected.contains(event)) selected.remove(event)
                                    else selected.add(event)
                                } else {
                                    selectedEvent = if (isActive) null else event
                                }
                            },
                    ) {
                        if (managing) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = selected.contains(event),
                                    onCheckedChange = {
                                        if (selected.contains(event)) selected.remove(event)
                                        else selected.add(event)
                                    },
                                )
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .background(actionColor(event.action), CircleShape)
                                )
                                Text(
                                    "${actionLabel(event.action)} · @${vm.sessionName(event.author)} · ${formatArtifactTime(event.at)} · ${event.summary}",
                                    style = MaterialTheme.typography.bodySmall,
                                    modifier = Modifier.weight(1f).padding(start = 6.dp),
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        } else {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .background(actionColor(event.action), CircleShape)
                                )
                                Spacer(Modifier.width(6.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        "${actionLabel(event.action)} · @${vm.sessionName(event.author)} · ${formatArtifactTime(event.at)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = actionColor(event.action),
                                    )
                                    Text(
                                        buildString {
                                            if (event.oldPath != null) append("${event.oldPath} → ")
                                            if (event.path != null) append(event.path)
                                            if (!event.summary.isNullOrEmpty() && (event.path == null || !event.summary.contains(event.path))) {
                                                append(" · ${event.summary}")
                                            }
                                        },
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (event.action == "command" || event.action == "test") {
                                    IconButton(
                                        onClick = {
                                            vm.quoteEvent(event)
                                            Toast.makeText(context, S.quotedToast, Toast.LENGTH_SHORT).show()
                                        },
                                        modifier = Modifier.size(28.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Filled.FormatQuote,
                                            contentDescription = S.actionQuote,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    }

    confirmRemove?.let { event ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text(S.deleteEventTitle) },
            text = { Text(S.deleteEventMsg.format(event.summary)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.removeEvent(event)
                        confirmRemove = null
                        selectedEvent = null
                    },
                ) { Text(S.actionDelete) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemove = null }) { Text(S.actionCancel) }
            },
        )
    }

    if (showClearConfirm) {
        AlertDialog(
            onDismissRequest = { showClearConfirm = false },
            title = { Text(S.clearEventsTitle) },
            text = {
                Text(
                    if (clearAction == null) S.clearEventsMsg
                    else S.clearEventsActionMsg.format(actionLabel(clearAction))
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.clearEvents(clearAction)
                        showClearConfirm = false
                        clearAction = null
                    },
                ) { Text(S.actionClear) }
            },
            dismissButton = {
                TextButton(onClick = { showClearConfirm = false }) { Text(S.actionCancel) }
            },
        )
    }

    if (confirmRemoveSelected) {
        AlertDialog(
            onDismissRequest = { confirmRemoveSelected = false },
            title = { Text(S.deleteSelectedEventsTitle) },
            text = { Text(S.deleteSelectedEventsMsg.format(selected.size)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.removeEvents(selected.toList())
                        selected.clear()
                        managing = false
                        confirmRemoveSelected = false
                    },
                ) { Text(S.actionDelete) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemoveSelected = false }) { Text(S.actionCancel) }
            },
        )
    }
}

/** 常驻编排进度条：钉在胶囊区与消息列表之间；点按定位时间线中的编排卡，长按展开紧凑任务列表 */
@Composable
private fun FlowProgressStrip(
    vm: ChatViewModel,
    listState: LazyListState,
    messages: List<ChatListItem>,
    onFlash: (String) -> Unit,
) {
    val S = LocalStrings.current
    val flow = vm.flow ?: return
    if (flow.phase == "done" || flow.phase == "cancelled") return
    val scope = rememberCoroutineScope()
    var tasksExpanded by remember { mutableStateOf(false) }
    val progress = flow.progress
    val waitView = flowWaitingView(flow, S)
    val waitingOnUser = waitView?.waitingUser ?: false
    val runningTask = flow.tasks.firstOrNull { it.status == "running" }
    val cardFlowId = flow.flowId.ifEmpty { "__live" }
    val phaseLabel = when (flow.phase) {
        "planning" -> S.phasePlanning
        "awaiting-input" -> S.flowAwaitingInput
        "working" -> S.phaseWorking
        "reviewing" -> S.phaseReviewing
        "summarizing" -> S.phaseSummarizing
        "awaiting-retry" -> S.phaseAwaitingRetry
        else -> ""
    }
    val phaseTagColor = when (flow.phase) {
        "awaiting-retry" -> MaterialTheme.colorScheme.tertiaryContainer
        else -> MaterialTheme.colorScheme.surface
    }
    val phaseTagTextColor = when (flow.phase) {
        "awaiting-retry" -> MaterialTheme.colorScheme.onSurfaceVariant
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val containerColor = if (waitingOnUser) {
        MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.45f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
    }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp)
            .padding(bottom = 2.dp),
    ) {
        Surface(
            color = containerColor,
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onClick = {
                        if (tasksExpanded) {
                            tasksExpanded = false
                        } else {
                            val idx = messages.indexOfFirst {
                                it is ChatListItem.FlowCard && it.item.flowId == cardFlowId
                            }
                            if (idx >= 0) {
                                scope.launch { listState.animateScrollToItem(idx) }
                                onFlash(cardFlowId)
                            } else {
                                tasksExpanded = true
                            }
                        }
                    },
                    onLongClick = { tasksExpanded = !tasksExpanded },
                ),
        ) {
            Column {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 32.dp)
                        .padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (phaseLabel.isNotEmpty()) {
                        Surface(color = phaseTagColor, shape = RoundedCornerShape(4.dp)) {
                            Text(
                                phaseLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = phaseTagTextColor,
                                modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                            )
                        }
                        Spacer(Modifier.width(6.dp))
                    }
                    if (progress.total > 0) {
                        Text(
                            "${progress.done}/${progress.total}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (waitView != null) {
                        Spacer(Modifier.width(6.dp))
                        Surface(
                            color = if (waitingOnUser) MaterialTheme.colorScheme.errorContainer
                            else MaterialTheme.colorScheme.secondaryContainer,
                            shape = RoundedCornerShape(4.dp),
                        ) {
                            Text(
                                waitView.title,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (waitingOnUser) MaterialTheme.colorScheme.onErrorContainer
                                else MaterialTheme.colorScheme.onSecondaryContainer,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                            )
                        }
                    }
                    if (runningTask != null) {
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "@${runningTask.name} ${runningTask.task}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                if (progress.total > 0) {
                    LinearProgressIndicator(
                        progress = { progress.done.toFloat() / progress.total },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(2.5.dp),
                    )
                }
            }
        }
        if (tasksExpanded) {
            Surface(
                color = containerColor,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp)
                    .clickable { tasksExpanded = false },
            ) {
                Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                    Text(
                        S.flowTasksTitle,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    key(flow.flowId) {
                        LazyColumn(
                            Modifier
                                .heightIn(max = 280.dp)
                                .fillMaxWidth(),
                        ) {
                            items(flow.tasks, key = { t -> "${flow.flowId}:${t.id}" }) { t -> FlowStripTaskRow(t) }
                        }
                    }
                }
            }
        }
    }
}

/** 统一决策卡：permission/elicitation 满宽卡，粒度选择 + 撤销入口 */
@Composable
private fun DecisionCardBlock(
    item: ChatItem.Decision,
    vm: ChatViewModel,
    isCurrentMatch: Boolean,
    highlight: String,
    onMatchKeywordY: ((Float) -> Unit)?,
    bubbleModifier: Modifier,
) {
    val S = LocalStrings.current
    val bgColor = if (isCurrentMatch) MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.5f) else MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.3f)
    val textColor = if (isCurrentMatch) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface
    MessageBubbleBox(
        copyText = item.title,
        quote = null,
        vm = vm,
        itemId = item.id.toString(),
        canSelect = false,
        modifier = bubbleModifier.fillMaxWidth(),
    ) {
        Card(
            Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = bgColor),
        ) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp)) {
                HighlightText(
                    (if (item.decisionType == "elicitation") S.elicitationTitle else S.permissionRequest) + ": ${item.title}",
                    highlight,
                    onMatchKeywordY = onMatchKeywordY,
                    style = MaterialTheme.typography.titleSmall,
                    color = textColor,
                )
                if (!item.contextSummary.isNullOrBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        item.contextSummary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.height(8.dp))
                when (item.status) {
                    "pending" -> {
                        if (item.decisionType == "permission") {
                            // 后端特性适配：选项自带粒度语义（Allow once/Allow always 并列或中文「始终」）时
                            // 隐藏合成 scope 选择器，由选项自身决定生效范围（scope 传 null，hub 按选项推断）；
                            // 仅粒度中性选项集（devin 风格）显示 once/task/always 选择器。
                            // scopeLocked（hub 判定授权无法按工具区分，如 dsh 只发 toolCallId）同样隐藏——
                            // 此时 task/always 会泛化为整会话全类放行，与后端实际不符。
                            // hub 合成粒度选项（__hub_ 前缀）在场时选择器完全冗余：
                            // 原生选项点击恒为 once 语义，粒度升级一律走合成按钮
                            val alwaysRe = remember { Regex("always|始终|总是|一直", RegexOption.IGNORE_CASE) }
                            val hasSynthetic = item.options.any { (id, _) -> id.startsWith("__hub_") }
                            val scopeEncoded = item.scopeLocked || hasSynthetic ||
                                item.options.any { (_, name) -> alwaysRe.containsMatchIn(name) }
                            val synthLabel: (String, String) -> String = { id, name ->
                                when (id) {
                                    "__hub_always_tool__" -> S.decisionAlwaysTool
                                    "__hub_always_session__" -> S.decisionAlwaysSession
                                    "__hub_task__" -> S.decisionAllowTask
                                    else -> name
                                }
                            }
                            var scope by remember(item.id) { mutableStateOf("once") }
                            if (!scopeEncoded) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    listOf(
                                        "once" to S.decisionScopeOnce,
                                        "task" to S.decisionScopeTask,
                                        "always" to S.decisionScopeAlways,
                                    ).forEach { (key, label) ->
                                        FilterChip(
                                            selected = scope == key,
                                            onClick = { scope = key },
                                            label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                                        )
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                            }
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                item.options.forEach { (id, name) ->
                                    OutlinedButton(
                                        onClick = { vm.answerDecision(item, id, if (scopeEncoded) null else scope) },
                                        shape = RoundedCornerShape(12.dp),
                                    ) { Text(synthLabel(id, name), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                                }
                            }
                        } else {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                item.options.forEach { (id, name) ->
                                    OutlinedButton(
                                        onClick = { vm.answerDecision(item, id, "once") },
                                        shape = RoundedCornerShape(12.dp),
                                    ) { Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                                }
                            }
                        }
                        Spacer(Modifier.height(4.dp))
                        TextButton(
                            onClick = { vm.revokeDecision(item) },
                            contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp),
                        ) {
                            Text(
                                S.decisionRevoke,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                    "answered" -> {
                        val scopeLabel = when (item.scope) {
                            "task" -> S.decisionScopeTask
                            "always" -> S.decisionScopeAlways
                            else -> S.decisionScopeOnce
                        }
                        // hub 合成粒度选项的已答标签本地化（hub 侧 label 仅为英文兜底）
                        val answerText = when (item.answerOptionId) {
                            "__hub_always_tool__" -> S.decisionAlwaysTool
                            "__hub_always_session__" -> S.decisionAlwaysSession
                            "__hub_task__" -> S.decisionAllowTask
                            else -> item.answerLabel ?: ""
                        }
                        Text(
                            S.chose.format(answerText) +
                                (if (item.scope != "once") " · $scopeLabel" else "") +
                                (if (item.auto) " · ${S.decisionAuto}" else ""),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (item.scope != "once" && !item.auto) {
                            TextButton(
                                onClick = { vm.revokeDecision(item) },
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp),
                            ) {
                                Text(
                                    S.decisionRevokeGrant,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.error,
                                )
                            }
                        }
                    }
                    else -> Text(
                        if (item.status == "revoked") S.decisionRevoked else S.decisionExpired,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun FlowStripTaskRow(task: FlowTask) {
    val S = LocalStrings.current
    val icon = when (task.status) {
        "done" -> "✓"
        "running" -> "▶"
        "failed" -> "✗"
        else -> "○"
    }
    val iconColor = when (task.status) {
        "done" -> MaterialTheme.colorScheme.primary
        "running" -> MaterialTheme.colorScheme.tertiary
        "failed" -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.outline
    }
    Row(
        Modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(icon, color = iconColor, modifier = Modifier.width(16.dp), style = MaterialTheme.typography.labelSmall)
        Text("@${task.name}", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.width(6.dp))
        Text(
            task.task,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (task.waitingFor == "user") {
            Spacer(Modifier.width(6.dp))
            Text(
                S.helpWanted,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun ChatTopCapsules(vm: ChatViewModel, expanded: String?, showRoomExtras: Boolean = true, onExpand: (String?) -> Unit) {
    val S = LocalStrings.current
    val blackboardCount = if (showRoomExtras) vm.blackboard.size else 0
    val artifactCount = vm.currentArtifacts.size
    val eventCount = vm.currentEvents.size
    if (blackboardCount == 0 && artifactCount == 0 && eventCount == 0) return
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 12.dp)
            .padding(top = 8.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (blackboardCount > 0) {
            CapsuleWithBadge(
                label = S.capsuleBlackboard.format(blackboardCount),
                badgeCount = vm.newBlackboardCount,
                expanded = expanded == "blackboard",
                onClick = {
                    val next = if (expanded == "blackboard") null else "blackboard"
                    if (next == "blackboard") vm.clearNewCounts("blackboard")
                    onExpand(next)
                },
            )
        }
        if (artifactCount > 0) {
            CapsuleWithBadge(
                label = S.capsuleArtifact.format(artifactCount),
                badgeCount = vm.newArtifactCount,
                expanded = expanded == "artifact",
                onClick = {
                    val next = if (expanded == "artifact") null else "artifact"
                    if (next == "artifact") vm.clearNewCounts("artifact")
                    onExpand(next)
                },
            )
        }
        if (eventCount > 0) {
            CapsuleWithBadge(
                label = S.capsuleEvent.format(eventCount),
                badgeCount = vm.newEventCount,
                expanded = expanded == "event",
                onClick = {
                    val next = if (expanded == "event") null else "event"
                    if (next == "event") vm.clearNewCounts("event")
                    onExpand(next)
                },
            )
        }
    }
}

@Composable
private fun CapsuleWithBadge(label: String, badgeCount: Int, expanded: Boolean, onClick: () -> Unit) {
    BadgedBox(
        badge = {
            if (badgeCount > 0 && !expanded) {
                Badge { Text(if (badgeCount > 99) "99+" else "$badgeCount") }
            }
        },
    ) {
        AssistChip(
            onClick = onClick,
            label = { Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false) },
            leadingIcon = {
                Text(
                    if (expanded) "▾" else "▸",
                    style = MaterialTheme.typography.labelMedium,
                )
            },
        )
    }
}

@Composable
private fun BlackboardPanel(vm: ChatViewModel) {
    val S = LocalStrings.current
    val entries = vm.blackboard
    // 黑板条目或记忆条目任一非空即渲染——记忆区不绑死在黑板渲染条件上
    if (entries.isEmpty() && vm.roomMemories.isEmpty()) return
    var collapsed by remember { mutableStateOf(false) }
    var detailEntry by remember { mutableStateOf<BlackboardEntry?>(null) }
    var showClearConfirm by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
        ),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { collapsed = !collapsed },
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${if (collapsed) "▸" else "▾"} ${S.sharedBlackboard}",
                    style = MaterialTheme.typography.labelLarge,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        S.actionClear,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier
                            .clickable { showClearConfirm = true }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                    Text(
                        S.itemCount.format(entries.size),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 6.dp),
                    )
                }
            }
            // 未结话题：type==topic 且 open 置顶可点关闭，resolved 置灰折叠
            // open 在前，resolved 沉底置灰
            val topicEntries = entries.filter { it.type == "topic" }
                .sortedBy { it.status == "resolved" }
            if (!collapsed) {
                // 内容区限高滚动：黑板+记忆+话题条目多时底部不外溢（与既有 heightIn+verticalScroll 模式一致）
                Column(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                Spacer(Modifier.height(4.dp))
                // 蒸馏记忆条目：room.memory RPC 拉取，可查看与删除
                if (vm.roomMemories.isNotEmpty()) {
                    Text(
                        S.memorySection,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    vm.roomMemories.forEach { m ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 2.dp),
                        ) {
                            Text(
                                "[${m.kind}] ${m.text}",
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                S.actionDelete,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                                modifier = Modifier
                                    .clickable {
                                        vm.currentRoom?.roomId?.let { vm.deleteRoomMemory(it, m.id) }
                                    }
                                    .padding(horizontal = 6.dp),
                            )
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                }
                if (topicEntries.isNotEmpty()) {
                    topicEntries.forEach { t ->
                        val resolved = t.status == "resolved"
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 2.dp),
                        ) {
                            Text(
                                "${if (resolved) "✓" else "◌"} ${t.text}",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (resolved) MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
                                        else MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.weight(1f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (!resolved) {
                                Text(
                                    S.topicResolve,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier
                                        .clickable { vm.resolveTopic(t.id) }
                                        .padding(horizontal = 6.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(2.dp))
                }
                entries.reversed().filter { it.type != "topic" }.forEach { entry ->
                    Column(
                        Modifier
                            .padding(vertical = 3.dp)
                            .combinedClickable(
                                onClick = { detailEntry = entry },
                                onLongClick = { detailEntry = entry },
                            ),
                    ) {
                        Text(
                            "@${vm.sessionName(entry.from)} · ${formatArtifactTime(entry.at)}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            entry.text,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                }
            }
        }
    }

    detailEntry?.let { entry ->
        Dialog(
            onDismissRequest = { detailEntry = null },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            Card(
                modifier = Modifier
                    .fillMaxWidth(0.9f)
                    .widthIn(max = 520.dp),
                shape = RoundedCornerShape(12.dp),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "@${vm.sessionName(entry.from)} · ${formatArtifactTime(entry.at)}",
                            style = MaterialTheme.typography.titleSmall,
                        )
                        IconButton(onClick = { detailEntry = null }) {
                            Icon(Icons.Default.Close, contentDescription = S.actionClose)
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    SelectionContainer(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(max = 320.dp)
                            .verticalScroll(rememberScrollState()),
                    ) {
                        Text(
                            entry.detail.ifBlank { entry.text },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    ) {
                        TextButton(onClick = { detailEntry = null }) { Text(S.actionClose) }
                        OutlinedButton(
                            onClick = {
                                vm.quoteBlackboard(entry)
                                detailEntry = null
                                Toast.makeText(context, S.quotedToast, Toast.LENGTH_SHORT).show()
                            },
                        ) { Text(S.actionQuote) }
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, entry.detail.ifBlank { entry.text })))
                                }
                                Toast.makeText(context, S.copiedToast, Toast.LENGTH_SHORT).show()
                            },
                        ) { Text(S.actionCopy) }
                        TextButton(
                            onClick = {
                                vm.removeBlackboardEntry(entry)
                                detailEntry = null
                            },
                        ) { Text(S.actionDelete) }
                    }
                }
            }
        }
    }

    if (showClearConfirm) {
        AlertDialog(
            onDismissRequest = { showClearConfirm = false },
            title = { Text(S.clearBlackboardTitle) },
            text = { Text(S.clearBlackboardMsg.format(entries.size)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.clearBlackboard()
                        showClearConfirm = false
                    },
                ) { Text(S.actionClear) }
            },
            dismissButton = {
                TextButton(onClick = { showClearConfirm = false }) { Text(S.actionCancel) }
            },
        )
    }
}
