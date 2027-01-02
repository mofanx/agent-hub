package com.agenthub

import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Base64InputStream
import android.util.Base64OutputStream
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.io.OutputStreamWriter
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.State
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import com.agenthub.ui.Strings
import com.agenthub.ui.stringsFor
import com.agenthub.ui.splitMessageBlocks

data class Attachment(
    val mimeType: String,
    val base64: String,
    val name: String = "",
    /** base64 源文件（cacheDir）；非空时大附件不驻内存，发送/渲染按需读盘 */
    val localPath: String? = null,
    val decodedSize: Long? = null,
) {
    fun readBase64(): String =
        if (base64.isNotEmpty()) base64
        else localPath?.let { runCatching { java.io.File(it).readText() }.getOrNull() } ?: ""

    /** 估算解码后字节数：内存态按 base64 长度，落盘态按 .b64 文件长度（同为 base64 文本） */
    val byteSize: Long
        get() = decodedSize ?: (if (base64.isNotEmpty()) base64.length.toLong()
            else localPath?.let { runCatching { java.io.File(it).length() }.getOrNull() } ?: 0L) * 3L / 4
}

data class ModelInfo(
    val uid: String,
    val label: String,
    val family: String,
    val vendor: String,
    val slug: String,
    val aliases: List<String>,
    val costTier: String,
    val costSummary: String?,
    val isCurrent: Boolean = false,
    val backend: String = "devin",
)

data class SessionConfigOptionValue(
    val value: String,
    val name: String,
    val description: String? = null,
)

data class SessionConfigOption(
    val id: String,
    val name: String,
    val currentValue: String,
    val options: List<SessionConfigOptionValue>,
    val type: String = "select",
)

data class QuotaWindow(
    val remainingPercent: Int,
    val usedPercent: Int,
    val resetAtUnix: Long? = null,
)

data class BackendQuota(
    val available: Boolean,
    val planName: String? = null,
    val daily: QuotaWindow? = null,
    val weekly: QuotaWindow? = null,
)

data class ElicitationOption(val value: String, val label: String)

data class ElicitationField(
    val name: String,
    val label: String,
    val type: String,
    val required: Boolean,
    val description: String? = null,
    val options: List<ElicitationOption> = emptyList(),
    val defaultValue: JsonElement? = null,
)

sealed class ChatItem {
    abstract val id: Long
    abstract val author: String
    abstract val text: String
    abstract val at: Long

    data class User(
        override val id: Long,
        override val text: String,
        val attachments: List<Attachment> = emptyList(),
        override val author: String = "我",
        val quoteAuthor: String? = null,
        val quoteText: String? = null,
        override val at: Long = java.lang.System.currentTimeMillis(),
        val clientMessageId: String? = null,
        val historyId: Long? = null,
        val historyAt: Long? = null,
        val sendStatus: String? = null,
        val sendError: String? = null,
        val attachmentNames: List<String> = emptyList(),
        /** 工单派发产生的条目：气泡上展示归因标记 */
        val missionId: String? = null,
    ) : ChatItem()
    data class System(
        override val id: Long,
        override val text: String,
        override val author: String = "",
        override val at: Long = java.lang.System.currentTimeMillis(),
        /** 渲染 marker 与落库文本不同形时的去重键（如 slash notice 的 [room.slash:x] vs 落库原文） */
        val dedupText: String? = null,
    ) : ChatItem()
    data class Assistant(override val id: Long, override val text: String, override val author: String, val usage: TokenUsage? = null, override val at: Long = java.lang.System.currentTimeMillis(), val replyText: String? = null, val birthHistoryId: Long = 0L) : ChatItem()
    data class Thought(override val id: Long, override val text: String, override val author: String, override val at: Long = java.lang.System.currentTimeMillis(), val birthHistoryId: Long = 0L, val liveSessionId: String? = null) : ChatItem()
    data class Tool(
        override val id: Long,
        val toolCallId: String,
        val title: String,
        val status: String,
        override val author: String,
        override val at: Long = java.lang.System.currentTimeMillis(),
        val birthHistoryId: Long = 0L,
        val liveSessionId: String? = null,
    ) : ChatItem() {
        override val text: String get() = "[$title] $status"
    }
    data class Plan(
        override val id: Long,
        val entries: List<String>,
        override val author: String,
        override val at: Long = java.lang.System.currentTimeMillis(),
        val birthHistoryId: Long = 0L,
        val liveSessionId: String? = null,
    ) : ChatItem() {
        override val text: String get() = entries.joinToString("\n")
    }
    data class Error(
        override val id: Long,
        override val text: String,
        override val author: String = "",
        override val at: Long = java.lang.System.currentTimeMillis(),
    ) : ChatItem()
    data class Permission(
        override val id: Long,
        val requestId: String,
        val title: String,
        val options: List<Pair<String, String>>,
        val answered: String? = null,
        override val author: String,
        override val at: Long = java.lang.System.currentTimeMillis(),
    ) : ChatItem() {
        override val text: String get() = title
    }
    data class Elicitation(
        override val id: Long,
        val requestId: String,
        val message: String,
        val fields: List<ElicitationField>,
        val answered: String? = null,
        override val author: String,
        override val at: Long = java.lang.System.currentTimeMillis(),
    ) : ChatItem() {
        override val text: String get() = message
    }
    /** 统一决策卡：kind:"decision" 房史条目（permission/elicitation 合并形态） */
    data class Decision(
        override val id: Long,
        val decisionId: String,
        val requestId: String,
        val decisionType: String,
        val title: String,
        val options: List<Pair<String, String>>,
        val status: String,
        val scope: String,
        val answerLabel: String? = null,
        /** 已答选项 id（稳定 key）：hub 合成粒度选项（__hub_ 前缀）据此本地化渲染 */
        val answerOptionId: String? = null,
        val auto: Boolean = false,
        /** hub 判定授权无法按工具区分（toolCall 无判别字段，如 dsh 只发 toolCallId）→ 隐藏合成粒度选择器 */
        val scopeLocked: Boolean = false,
        val contextSummary: String? = null,
        override val author: String,
        override val at: Long = 0L,
    ) : ChatItem() {
        override val text: String get() = title
    }
    data class ProcessStep(val kind: String, val title: String? = null, val text: String? = null)
    data class DispatchTask(val id: String? = null, val to: String? = null, val task: String? = null)
    data class Process(
        override val id: Long,
        val processId: String,
        val sessionId: String,
        val taskId: String?,
        val status: String,
        val steps: List<ProcessStep>,
        val turnStartAt: Long,
        val turnEndAt: Long,
        val historyEndAt: Long = 0L,
        val cardType: String = "",
        val dispatchCount: Int = 0,
        val dispatchTasks: List<DispatchTask> = emptyList(),
        val flowId: String = "",
        val missionId: String? = null,
        override val author: String,
        override val at: Long = java.lang.System.currentTimeMillis(),
        val connectionId: String? = null,
        val compactionId: String? = null,
        val compactionSource: String? = null,
        val processError: String? = null,
    ) : ChatItem() {
        override val text: String get() = steps.joinToString("\n") { it.title ?: it.text.orEmpty() }
    }
    /** 编排卡：kind:"flow" 房史条目，snapshot 为可独立渲染的终态/快照数据 */
    data class Flow(
        override val id: Long,
        val flowId: String,
        val snapshot: FlowInfo,
        override val author: String = "",
        override val at: Long = 0L,
    ) : ChatItem() {
        override val text: String get() =
            snapshot.goal ?: snapshot.tasks.joinToString("\n") { "@${it.name} ${it.task}" }
    }
    /** 锚卡验收标准：hub kind:"mission" 锚条目快照单条 */
    data class MissionCriterion(val index: Int, val text: String)
    /** 目标工单锚卡：kind:"mission" 房史条目；活态按 missionId join vm.missions，内嵌快照仅兜底 */
    data class Mission(
        override val id: Long,
        val missionId: String,
        val goal: String,
        val status: String,
        val criteria: List<MissionCriterion>,
        val reasonCode: String? = null,
        override val author: String = "",
        override val at: Long = 0L,
    ) : ChatItem() {
        override val text: String get() = goal
    }
}

/** 聊天列表里的可显示项：单个消息会按 Markdown 块展开为多个 ChatListItem.Message。 */
sealed class ChatListItem {
    abstract val id: String
    abstract val originalId: Long
    abstract val author: String
    abstract val text: String
    abstract val at: Long
    abstract val isFirst: Boolean

    data class Message(
        override val id: String,
        override val originalId: Long,
        override val author: String,
        override val text: String,
        val content: String,
        override val at: Long,
        val isUser: Boolean,
        override val isFirst: Boolean,
        val isLast: Boolean,
        val quoteAuthor: String? = null,
        val quoteText: String? = null,
        val attachments: List<Attachment> = emptyList(),
        val usage: TokenUsage? = null,
        val clientMessageId: String? = null,
        val sendStatus: String? = null,
        val sendError: String? = null,
        val attachmentNames: List<String> = emptyList(),
    ) : ChatListItem()

    data class Other(val item: ChatItem) : ChatListItem() {
        override val id: String get() = item.id.toString()
        override val originalId: Long get() = item.id
        override val author: String get() = item.author
        override val text: String get() = item.text
        override val at: Long get() = item.at
        override val isFirst: Boolean get() = true
    }

    data class ProcessGroup(
        override val id: String,
        override val originalId: Long,
        override val author: String,
        override val text: String,
        override val at: Long,
        val items: List<ChatItem>,
        override val isFirst: Boolean = true,
    ) : ChatListItem()

    /** 编排消息卡：key 用 flow:<flowId>，保证 LazyColumn 中稳定复用 */
    data class FlowCard(val item: ChatItem.Flow) : ChatListItem() {
        override val id: String get() = "flow:${item.flowId.ifEmpty { item.id.toString() }}"
        override val originalId: Long get() = item.id
        override val author: String get() = item.author
        override val text: String get() = item.text
        override val at: Long get() = item.at
        override val isFirst: Boolean get() = true
    }
}

data class ConnectionInfo(
    val id: String,
    val name: String,
    val agent: String,
    val token: String = "",
    val address: String = "",
    val cwd: String = "",
    val online: Boolean = false,
    val local: Boolean = false,
)

data class SessionInfo(
    val sessionId: String,
    val cwd: String,
    val name: String,
    val busy: Boolean,
    val agent: String = "devin",
    val address: String = "",
    val connectionId: String? = null,
    val roleId: String? = null,
    val offline: Boolean = false,
    val archived: Boolean = false,
    val stoppable: Boolean = false,
    val backendType: String? = null,
    val caps: SessionCaps? = null,
)

/** 能力契约（渲染契约）：null=未知字段宽容回退旧判定，false=诚实空态，true=支持 */
data class SessionCaps(
    val image: Boolean? = null,
    val embeddedContext: Boolean? = null,
    val resume: Boolean? = null,
    val configOptions: Boolean? = null,
    val toolCall: Boolean? = null,
    val fork: Boolean? = null,
    val close: Boolean? = null,
    val steer: Boolean? = null,
    val midTurn: Boolean? = null,
    val nativeGoal: Boolean? = null,
    val quota: Boolean? = null,
    val auth: String? = null,
)

/** quota 能力判定：caps.quota 优先，caps/字段缺失时宽容回退旧 backendType=="devin" 判定 */
internal fun quotaCapable(caps: SessionCaps?, typeFallback: String?): Boolean =
    caps?.quota ?: (typeFallback == "devin")

/** 同 sessionId 跨连接碰撞时按 connectionId 精确归属；connId 未知或对端未带 connId 时回退首个 sessionId 匹配（旧行为） */
internal fun sessionFor(sessions: List<SessionInfo>, sessionId: String, connectionId: String?): SessionInfo? =
    sessions.firstOrNull {
        it.sessionId == sessionId && (connectionId == null || it.connectionId == null || it.connectionId == connectionId)
    }

internal fun sessionCapsFor(sessions: List<SessionInfo>, sessionId: String, connectionId: String?): SessionCaps? =
    sessionFor(sessions, sessionId, connectionId)?.caps

fun parseSessionCaps(el: JsonElement?): SessionCaps? {
    val o = el as? JsonObject ?: return null
    fun bool(key: String) = o[key]?.jsonPrimitive?.booleanOrNull
    return SessionCaps(
        image = bool("image"),
        embeddedContext = bool("embeddedContext"),
        resume = bool("resume"),
        configOptions = bool("configOptions"),
        toolCall = bool("toolCall"),
        fork = bool("fork"),
        close = bool("close"),
        steer = bool("steer"),
        midTurn = bool("midTurn"),
        nativeGoal = bool("nativeGoal"),
        quota = bool("quota"),
        auth = o["auth"]?.jsonPrimitive?.contentOrNull,
    )
}

data class SearchHit(
    val scope: String,
    val scopeId: String,
    val author: String,
    val text: String,
    val historyId: Long = 0,
    val at: Long = 0,
)

data class SearchGroup(
    val scope: String,
    val scopeId: String,
    val count: Int,
    val previews: List<SearchHit>,
)

data class RoomInfo(
    val roomId: String,
    val name: String,
    val mode: String,
    val conductorId: String?,
    val members: List<Pair<String, String>>,
    /** sessionId → hub 拼接展示名（name·agent·origin）；旧 hub 缺省回退 members 原名 */
    val memberDisplay: Map<String, String> = emptyMap(),
    /** sessionId → 归属连接 id：同 sessionId 跨连接碰撞时 caps/归属查找的双键维度 */
    val memberConns: Map<String, String> = emptyMap(),
    val archived: Boolean = false,
    val subMode: String? = null,
    val activeSpeaker: String? = null,
    val reason: String? = null,
    val memberRoles: Map<String, String>? = null,
    val aliases: List<String> = emptyList(),
    val parallelSummarizerId: String? = null,
    val pipelineOrder: List<String>? = null,
    val debateSides: Pair<String, String>? = null,
    val debateJudge: String? = null,
    val debateRounds: Int? = null,
    val maxRounds: Long? = null,
    val relevanceFilter: Boolean? = null,
    val maxConcurrent: Long? = null,
    val maxAgentCalls: Long? = null,
    val maxFlowDurationMs: Long? = null,
    val sensitivity: String = "shared",
    /** 内部房（如工单绑定房）：room.list 下发但默认不出现在群聊列表/搜索 */
    val internal: Boolean = false,
)

data class FlowArtifact(
    val type: String,
    val path: String? = null,
    val summary: String = "",
)

data class MissionSupplement(
    val id: String,
    val at: Long,
    val text: String,
)

data class Mission(
    val id: String,
    val roomId: String,
    val goal: String,
    val acceptanceCriteria: List<String>,
    val scope: String,
    val constraints: List<String>,
    val ownerSessionId: String,
    val status: String,
    val createdAt: Long,
    val updatedAt: Long,
    val startedAt: Long? = null,
    val finishedAt: Long? = null,
    val flowId: String? = null,
    val flow: JsonObject? = null,
    val output: String? = null,
    val error: String? = null,
    val reasonCode: String? = null,
    val acceptanceNote: String? = null,
    val supplements: List<MissionSupplement> = emptyList(),
    val parentMissionId: String? = null,
    val boundSessionId: String? = null,
    val sourceId: String? = null,
    val execution: JsonObject? = null,
    val reworkReason: String? = null,
    val maxAutoRetries: Int = 0,
    val autoRetryCount: Int = 0,
    val revision: Int = 0,
    // 旧 Hub 不下发 revision 字段时为 false：此时 revision=0 是缺省值而非真实版本，
    // upsert 守卫不得据此吞掉更新
    val hasRevision: Boolean = false,
    val alreadyExists: Boolean = false,
)

data class PendingDecision(
    val decisionId: String,
    val requestId: String,
    val type: String,
    val title: String,
    val options: List<Pair<String, String>>,
    val contextSummary: String,
    val requestedBy: String,
    val sessionId: String,
    val roomId: String?,
    val at: Long,
)

data class FlowVerification(
    val by: String,
    val verdict: String,
    val evidence: String,
    val evidenceDetail: VerificationEvidenceDetail? = null,
    val backendToolCallId: String? = null,
)

data class BackendToolRun(
    val toolCallId: String,
    val status: String,
    val exitCode: Int? = null,
    val at: Long = 0,
)

data class VerificationEvidenceDetail(
    val summary: String = "",
    val baseline: String = "",
    val diff: String = "",
    val reproSteps: List<String> = emptyList(),
    val command: String = "",
    val exitCode: Int? = null,
    val stdout: String = "",
    val stderr: String = "",
    val artifactRefs: List<String> = emptyList(),
)

data class ScheduledTask(
    val id: String,
    val name: String,
    val targetType: String, // "session" | "room"
    val targetId: String,
    val targetName: String,
    val message: String,
    val scheduleMode: String, // "simple" | "cron"
    val simpleKind: String? = null, // "daily" | "interval" | "once"
    val time: String? = null,
    val intervalMinutes: Int? = null,
    val at: Long? = null,
    val cronExpr: String? = null,
    val enabled: Boolean = true,
    val lastRunAt: Long? = null,
    val nextRunAt: Long? = null,
    val createdAt: Long = 0,
    val missionTemplate: JsonObject? = null,
    val missionAutoStart: Boolean = false,
    val eventKind: String? = null,
)

data class TaskLog(
    val id: String,
    val taskId: String,
    val taskName: String,
    val targetType: String,
    val targetId: String,
    val targetName: String,
    val message: String,
    val at: Long,
    val success: Boolean,
    val error: String?,
)

data class FlowTask(
    val id: String,
    val sessionId: String,
    val name: String,
    val status: String,
    val task: String,
    val dependsOn: List<String> = emptyList(),
    val artifacts: List<FlowArtifact> = emptyList(),
    val failureMessage: String? = null,
    val output: String? = null,
    val retries: Int = 0,
    val waitingFor: String? = null,
    val waitingQuestion: String? = null,
    val waitingHelpId: String? = null,
    val verifications: List<FlowVerification> = emptyList(),
    val verificationStatus: String? = null,
    val automaticCheckStatus: String = "not_run",
    val automaticCheckExitCode: Int? = null,
    val automaticCheckSnapshot: String? = null,
    val automaticCheckReason: String? = null,
    val automaticCheckTruncated: Boolean = false,
    val automaticCheckSnapshotCurrent: Boolean? = null,
    val backendRuns: List<BackendToolRun> = emptyList(),
    val backendClaimMatch: Boolean = false,
    val backendClaimStatus: String? = null,
    val baseline: String? = null,
    val diff: String? = null,
    val reproSteps: List<String> = emptyList(),
    val verifyCommand: String? = null,
    val verifyExitCode: Int? = null,
    val verifyStdout: String? = null,
    val verifyStderr: String? = null,
    val verifyCheckId: String? = null,
    val dispatchedAt: Long = 0,
    val finishedAt: Long = 0,
)

data class FlowProgress(
    val done: Int = 0,
    val running: Int = 0,
    val pending: Int = 0,
    val failed: Int = 0,
    val total: Int = 0,
)

data class FlowBudget(
    val usedCalls: Long = 0,
    val maxCalls: Long? = null,
    val maxConcurrent: Long? = null,
    val deadlineAt: Long? = null,
    val stopped: Boolean = false,
    val reason: String? = null,
)

/** 结构化等待原因（flow 级，向后兼容旧字符串 waitingFor）；未知 kind 由 UI 回退 */
data class FlowWaiting(
    val kind: String,
    val phase: String = "",
    val since: Long = 0,
    val waitingFor: String = "",
    val member: String? = null,
    val targetMember: String? = null,
    val taskId: String? = null,
    val question: String? = null,
    val nextActions: List<String> = emptyList(),
)

data class AcceptanceEvidence(
    val taskId: String = "",
    val kind: String = "",
    val summary: String = "",
    val by: String? = null,
    val exitCode: Int? = null,
    val verdict: String? = null,
)

data class AcceptanceMatrixItem(
    val index: Int = 0,
    val criterion: String = "",
    /** satisfied | blocked（失败/阻塞）| unverified；未知值按 unverified 渲染 */
    val status: String = "unverified",
    val evidence: List<AcceptanceEvidence> = emptyList(),
)

data class AcceptanceMatrix(
    val total: Int = 0,
    val satisfied: Int = 0,
    val unverified: Int = 0,
    val blocked: Int = 0,
    val items: List<AcceptanceMatrixItem> = emptyList(),
)

data class FlowInfo(
    val roomId: String,
    val phase: String,
    val progress: FlowProgress,
    val tasks: List<FlowTask>,
    val flowId: String = "",
    val startedAt: Long = 0,
    val finishedAt: Long = 0,
    val mode: String = "",
    val goal: String? = null,
    val acceptanceCriteria: List<String> = emptyList(),
    val iteration: Int = 0,
    val maxIterations: Int = 0,
    val supplements: List<String> = emptyList(),
    val clarificationId: String? = null,
    val clarificationQuestions: List<String> = emptyList(),
    val missionId: String? = null,
    val failureMessage: String? = null,
    val budget: FlowBudget? = null,
    val waitingFor: String? = null,
    val waiting: FlowWaiting? = null,
    val acceptanceMatrix: AcceptanceMatrix? = null,
)


data class ArtifactInfo(
    val id: String,
    val alias: String? = null,
    val author: String,
    val at: Long = 0,
    val summary: String = "",
    val path: String? = null,
    val taskId: String? = null,
)

data class EventInfo(
    val id: String,
    val author: String,
    val at: Long = 0,
    val action: String,
    val summary: String = "",
    val path: String? = null,
    val oldPath: String? = null,
    val taskId: String? = null,
)

data class FileTreeRoot(
    val name: String,
    val path: String,
    val kind: String,
    val sessionId: String? = null,
)

data class FileTreeNode(
    val name: String,
    val path: String,
    val kind: String,
    val at: Long = 0,
    val size: Long? = null,
)

data class FilePreview(
    val name: String,
    val path: String,
    val text: String? = null,
    val data: ByteArray? = null,
    val mime: String = "*/*",
    val isDir: Boolean = false,
)

data class DownloadRequest(
    val name: String,
    val text: String?,
    val data: String?,
    val mime: String,
)

data class HistoryExportRequest(
    val scope: String,
    val targetId: String,
    val fileName: String,
    val includeThought: Boolean = true,
    val includeTool: Boolean = true,
    val includeProcess: Boolean = true,
    val includeSystem: Boolean = true,
    val redact: Boolean = false,
)

data class HistoryExportProgress(
    val fileName: String,
    val entries: Int = 0,
    val pages: Int = 0,
    val status: String = "running",
    val error: String? = null,
)

data class BlackboardEntry(
    val id: String,
    val from: String,
    val text: String,
    val detail: String,
    val at: Long,
    val type: String = "note",
    val status: String = "open",
)

enum class SessionGroupBy { None, Agent, Cwd }

enum class RoomGroupBy { None, Mode }

enum class SessionStatus { Online, Offline, Busy, Pinned, Archived }

data class SessionListFilter(
    val query: String = "",
    val agents: Set<String> = emptySet(),
    val cwds: Set<String> = emptySet(),
    val statuses: Set<SessionStatus> = emptySet(),
    val groupBy: SessionGroupBy = SessionGroupBy.None,
)

data class RoomListFilter(
    val query: String = "",
    val modes: Set<String> = emptySet(),
    val groupBy: RoomGroupBy = RoomGroupBy.None,
    val showArchived: Boolean = false,
)

data class TokenUsage(
    val totalTokens: Long = 0,
    val inputTokens: Long = 0,
    val outputTokens: Long = 0,
    val thoughtTokens: Long? = null,
    val cachedReadTokens: Long? = null,
    val cachedWriteTokens: Long? = null,
)

data class ContextUsage(
    val used: Long = 0,
    val size: Long = 0,
    val costAmount: Double? = null,
    val costCurrency: String? = null,
)

data class CompactionLiveState(
    val compactionId: String,
    val status: String,
    val source: String,
    val inferred: Boolean = false,
    val error: String? = null,
    val at: Long,
    val expiresAt: Long? = null,
)

data class SessionListGroup(val title: String, val sessions: List<SessionInfo>)

data class RoomListGroup(val title: String, val rooms: List<RoomInfo>)

data class RoleInfo(
    val id: String,
    val name: String,
    val persona: String,
    val cwd: String?,
    val agent: String?,
    val address: String?,
    val connectionId: String?,
    val builtin: Boolean,
)

data class SkillInfo(
    val name: String,
    val description: String,
    val location: String,
    val scope: String,
)

enum class Screen { Connect, Sessions, Chat, Room, FileTree, Settings, Schedule }

data class ConnProfile(
    val name: String,
    val address: String,
    val token: String,
    val publicToken: String = "",
    val hubIdentity: String = "",
)

data class GatewayRegisterResult(
    val publicUrl: String,
    val publicToken: String,
    val reused: Boolean,
    val hubIdentity: String = "",
)

fun normalizeGatewayRoot(raw: String): String {
    val s = raw.trim()
    if (s.isEmpty()) return ""
    val m = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://([^/?#]+)(/.*)?$").matchEntire(s)
        ?: return s.trimEnd('/')
    val scheme = m.groupValues[1].lowercase()
    val authority = m.groupValues[2]
    var host = authority
    var port = ""
    val colon = authority.lastIndexOf(':')
    if (colon > -1) {
        val tail = authority.substring(colon + 1)
        if (tail.isNotEmpty() && tail.all { it.isDigit() }) {
            host = authority.substring(0, colon)
            port = tail
        }
    }
    host = host.lowercase()
    val portNum = port.toIntOrNull() ?: 0
    if ((scheme == "ws" && portNum == 80) || (scheme == "wss" && portNum == 443)) port = ""
    val path = m.groupValues[3].trimEnd('/').replace(Regex("/hub/[^/]+$"), "")
    return "$scheme://$host${if (port.isNotEmpty()) ":$port" else ""}$path"
}

fun migrateAddress(address: String, port: String): String {
    if (port.isBlank() || address.contains(":")) return address
    return "$address:$port"
}

suspend fun buildWsUrl(address: String, token: String, publicToken: String = ""): String {
    if (address.startsWith("ws://") || address.startsWith("wss://")) {
        if (address.contains("/hub/")) return address
        // gateway 模式：只填了 wss 根地址 + token，由 /resolve 反查 hubId 自动补 /hub/<hubId>
        if (publicToken.isNotBlank()) {
            GatewayResolver.resolve(address, publicToken)?.let { return it }
            return address
        }
        val sep = if (address.contains("?")) "&" else "?"
        return "$address${sep}token=${Uri.encode(token)}"
    }
    val host = if (address.contains(":")) address else "$address:8787"
    return "ws://$host/?token=${Uri.encode(token)}"
}

/**
 * 解析 agenthub://connect?u=<地址>&t=<token>&mode=<lan|gateway> 接入链接。
 * mode=gateway 时 t 为网关 publicToken；缺省按地址是否含 /hub/ 推断。
 */
fun parseConnectUri(raw: String): ConnProfile? {
    val uri = try {
        Uri.parse(raw.trim())
    } catch (_: Exception) {
        return null
    } ?: return null
    if (uri.scheme != "agenthub" || uri.host != "connect") return null
    var u = uri.getQueryParameter("u")?.trim().orEmpty()
    val t = uri.getQueryParameter("t")?.trim().orEmpty()
    if (u.isEmpty() || t.isEmpty()) return null
    if (!u.startsWith("ws://") && !u.startsWith("wss://")) u = "ws://$u"
    val gateway = uri.getQueryParameter("mode").let { m ->
        if (m == "gateway" || m == "lan") m == "gateway" else u.contains("/hub/")
    }
    val name = if (u.contains("/hub/")) {
        u.substringAfterLast("/").substringBefore("?")
    } else {
        Uri.parse(u).host ?: u
    }
    return if (gateway) ConnProfile(name, u, "", t) else ConnProfile(name, u, t, "")
}

class ChatViewModel(app: Application) : AndroidViewModel(app) {
    private var hub = HubClient(viewModelScope) { stringsFor(lang) }
    private val prefs = app.getSharedPreferences("agent-hub", Context.MODE_PRIVATE)
    private var profileEpoch = 0
    private var connectResolveJob: Job? = null
    private var connectionWanted = false
    private var networkMonitor: NetworkReconnectMonitor? = null
    private var recoveryJob: Job? = null
    private lateinit var delivery: DeliveryOutbox
    private lateinit var deliveryRecovery: DeliveryRecovery
    internal val deliveryRecords = mutableStateListOf<DeliveryRecord>()
    var deliveryReady by mutableStateOf(false)
        private set
    var deliveryError by mutableStateOf<String?>(null)
        private set
    private var deliveryOrigin by mutableStateOf("")
    private var deliveryHubId by mutableStateOf<String?>(null)
    private var deliveryProtocol by mutableIntStateOf(0)
    private var deliveryMaxAgeMs = 24 * 3600_000L
    private var warmupSeq = 0
    private val preparingScopes = mutableStateListOf<String>()
    private var chunkedAttachments = false
    private val uploadProgress = mutableStateMapOf<String, Int>()
    private val uploadJobs = mutableMapOf<String, Job>()
    fun attachmentProgress() = uploadProgress[composerKey()]
    fun cancelUpload() { uploadJobs[composerKey()]?.cancel() }
    private val deliveryFiles = mutableMapOf<String, List<Attachment>>()
    private val recoveryResetBase = mutableMapOf<String, Set<ChatItem>>()
    /** 锚定浏览态信号：attention/工单深链/搜索命中进入历史位置时非空，回到最新清零 */
    var anchorScopeKey: String? by mutableStateOf(null)
        private set
    private val historyMoreCache = mutableMapOf<String, Boolean>()
    private val historyPageCursors = mutableMapOf<String, Pair<Long, Long>>()
    private var historyViewSeq = 0L
    internal val attentionItems = mutableStateListOf<AttentionTarget>()
    var showAttentionManager by mutableStateOf(false)
    var attentionRequestId by mutableStateOf<String?>(null)
    /** 工单锚卡定位：attention 深链 navMissionId → 开房后滚动到对应 ChatItem.Mission */
    var attentionMissionId by mutableStateOf<String?>(null)
    var attentionNavError by mutableStateOf<String?>(null)
    private var pendingAttention: Map<String, String>? = null
    var connectionState by mutableStateOf(HubConnectionState.Disconnected)
        private set
    private var networkMonitoringAvailable by mutableStateOf(true)
    private var backgroundStopReason by mutableStateOf<String?>(null)
    private var backgroundRunning by mutableStateOf(HubService.running)
    private var attentionRecoveryState by mutableStateOf<String?>(null)
    private var notificationsEnabled by mutableStateOf(true)
    private val backgroundPrefsListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "background_stop_reason" || key == "attention_status") viewModelScope.launch { refreshBackgroundStatus() }
    }
    /** 统一 RPC 入口：换绑后旧 epoch 完成的应答直接作废，防跨 hub 串台 */
    suspend fun hubCall(method: String, params: JsonObject = JsonObject(emptyMap()), timeoutMs: Long = 30_000): JsonObject {
        val epoch = profileEpoch
        val result = hub.call(method, params, timeoutMs)
        if (epoch != profileEpoch) throw HubRpcException(JsonPrimitive("stale profile"))
        return result
    }

    /** 水合期幂等只读 RPC：4s 分层超时（业务调用仍走 30s 默认），劣化链路不再 30s×重试干等 */
    private suspend fun hydrateCall(method: String, params: JsonObject = JsonObject(emptyMap())): JsonObject =
        hubCall(method, params, 4_000)

    val profiles = mutableStateListOf<ConnProfile>()

    // 置顶时间戳：后置顶的排最前（pinnedAt 倒序）；旧 pinned set 迁移为 ts=0
    val pinnedAt = mutableStateMapOf<String, Long>().apply {
        prefs.getString("pinnedAt", "{}")!!.let { raw ->
            runCatching {
                org.json.JSONObject(raw).let { j -> j.keys().forEach { put(it, j.getLong(it)) } }
            }
        }
        for (id in prefs.getStringSet("pinned", emptySet())!!) {
            if (!containsKey(id)) put(id, 0L)
        }
    }
    val pinnedIds get() = pinnedAt.keys

    fun togglePin(sessionId: String) {
        if (pinnedAt.containsKey(sessionId)) pinnedAt.remove(sessionId)
        else pinnedAt[sessionId] = System.currentTimeMillis()
        savePinnedMap("pinnedAt", pinnedAt)
    }

    val pinnedRoomAt = mutableStateMapOf<String, Long>().apply {
        prefs.getString("pinnedRoomsAt", "{}")!!.let { raw ->
            runCatching {
                org.json.JSONObject(raw).let { j -> j.keys().forEach { put(it, j.getLong(it)) } }
            }
        }
    }

    fun toggleRoomPin(roomId: String) {
        if (pinnedRoomAt.containsKey(roomId)) pinnedRoomAt.remove(roomId)
        else pinnedRoomAt[roomId] = System.currentTimeMillis()
        savePinnedMap("pinnedRoomsAt", pinnedRoomAt)
    }

    private fun savePinnedMap(key: String, map: Map<String, Long>) {
        val j = org.json.JSONObject()
        for ((k, v) in map) j.put(k, v)
        prefs.edit().putString(key, j.toString()).apply()
    }

    val recentCwds = mutableStateListOf<String>().apply {
        addAll(prefs.getString("cwds", "")!!.split("\n").filter { it.isNotBlank() })
    }

    fun noteCwd(cwd: String) {
        if (cwd.isBlank()) return
        recentCwds.remove(cwd)
        recentCwds.add(0, cwd)
        while (recentCwds.size > 10) recentCwds.removeAt(recentCwds.lastIndex)
        prefs.edit().putString("cwds", recentCwds.joinToString("\n")).apply()
    }

    fun removeCwd(cwd: String) {
        recentCwds.remove(cwd)
        prefs.edit().putString("cwds", recentCwds.joinToString("\n")).apply()
    }

    val customCommands = mutableStateListOf<String>().apply {
        addAll(prefs.getString("commands", "")!!.split("\u0001").filter { it.isNotBlank() })
    }

    fun addCommand(text: String) {
        if (text.isBlank() || customCommands.contains(text)) return
        customCommands.add(text)
        prefs.edit().putString("commands", customCommands.joinToString("\u0001")).apply()
    }

    fun removeCommand(text: String) {
        customCommands.remove(text)
        prefs.edit().putString("commands", customCommands.joinToString("\u0001")).apply()
    }

    // 轻量历史回溯 + 常用输入（零后端改动）：候选来自当前 scope 已加载的 ChatItem.User，按 composerKey 隔离持久化常用项
    private val pinnedInputsState = mutableStateMapOf<String, List<String>>().apply {
        runCatching {
            val raw = prefs.getString(PINNED_INPUTS_PREFS_KEY, null) ?: ""
            if (raw.isNotBlank()) {
                val obj = Json.parseToJsonElement(raw) as? JsonObject ?: return@runCatching
                for ((k, v) in obj) {
                    val list = (v as? JsonArray)?.mapNotNull { el ->
                        (el as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf { s -> s.isNotEmpty() }
                    }.orEmpty().distinct().take(PINNED_INPUT_LIMIT)
                    if (list.isNotEmpty()) put(k, list)
                }
            }
        }
    }

    private fun persistPinnedInputs() {
        val obj = buildJsonObject {
            for ((k, v) in pinnedInputsState) {
                if (v.isEmpty()) continue
                put(k, buildJsonArray { v.forEach { add(JsonPrimitive(it)) } })
            }
        }
        prefs.edit().putString(PINNED_INPUTS_PREFS_KEY, obj.toString()).apply()
    }

    /** 当前 scope 的常用输入（按 composerKey 隔离，最新收藏在前） */
    fun pinnedInputs(): List<String> = pinnedInputsState[composerKey()].orEmpty()

    fun addPinnedInput(text: String) {
        val t = text.trim().take(PINNED_INPUT_CHAR_LIMIT)
        if (t.isEmpty()) return
        val key = composerKey()
        val cur = pinnedInputsState[key].orEmpty()
        val next = (listOf(t) + cur.filter { it != t }).take(PINNED_INPUT_LIMIT)
        pinnedInputsState[key] = next
        persistPinnedInputs()
    }

    fun removePinnedInput(text: String) {
        val key = composerKey()
        val cur = pinnedInputsState[key].orEmpty()
        if (!cur.contains(text)) return
        val next = cur - text
        if (next.isEmpty()) pinnedInputsState.remove(key) else pinnedInputsState[key] = next
        persistPinnedInputs()
    }

    /**
     * 历史召回候选（最新在前，≤50 条）：当前 scope 已加载的 ChatItem.User，仅取真实用户发送——
     * 排除工单派发（missionId）、定时任务/非“我”作者、未成功发送状态，剥离引用前缀，排除 '/' 开头的指令文本。
     */
    fun recallHistory(): List<String> {
        val key = scopeKey() ?: return emptyList()
        val seen = HashSet<String>()
        val out = ArrayList<String>()
        for (item in historyReadItems(key).asReversed()) {
            val u = item as? ChatItem.User ?: continue
            if (u.author != "我" || u.missionId != null) continue
            if (u.sendStatus != null && u.sendStatus != "sent") continue
            val text = u.text.replace(QUOTE_PREFIX_RE, "").trim()
            if (text.isEmpty() || text.startsWith("/")) continue
            if (!seen.add(text)) continue
            out.add(text)
            if (out.size >= HISTORY_RECALL_LIMIT) break
        }
        return out
    }

    val defaultCommands
        get() = stringsFor(lang).let { listOf(it.cmdContinue, it.cmdSummarize, it.cmdRunTests) }

    companion object {
        @Volatile
        var appForeground = false

        /** debug 构建的无 UI 控制面入口（DebugControlReceiver 经此调 VM API）；release 无 receiver 不会被引用 */
        @Volatile
        var debugInstance: ChatViewModel? = null
        const val LOST_REPLY_PLACEHOLDER = "[Hub 重启导致上条回复未完整保存]"
        const val HISTORY_RECALL_LIMIT = 50
        const val PINNED_INPUT_LIMIT = 30
        const val PINNED_INPUT_CHAR_LIMIT = 2000
        private const val PINNED_INPUTS_PREFS_KEY = "pinned_inputs_v1"
        private val QUOTE_PREFIX_RE = Regex("^（引用[^）]*）\\s*")

        fun missionTaskNavMatch(
            target: MissionExecutionTarget?,
            currentRoomId: String?,
            flowId: String,
            task: FlowTask,
        ): Boolean {
            val t = target ?: return false
            if (t.roomId != currentRoomId) return false
            if (t.flowId == null || t.flowId != flowId) return false
            if (t.taskId == null || t.taskId != task.id) return false
            return t.dispatchedAt == null || t.dispatchedAt == task.dispatchedAt
        }

        fun missionFlowNavMatch(target: MissionExecutionTarget?, currentRoomId: String?, flowId: String): Boolean {
            val t = target ?: return false
            return t.roomId == currentRoomId && t.flowId != null && t.flowId == flowId
        }
    }

    var screen by mutableStateOf(Screen.Sessions)
    val listTab = mutableIntStateOf(0)
    var sessionListFilter by mutableStateOf(SessionListFilter())
    var roomListFilter by mutableStateOf(RoomListFilter())
    var connecting by mutableStateOf(false)
    var connectError by mutableStateOf<String?>(null)
    /** deep link / 粘贴导入的待确认连接 profile：非空时弹出预填对话框 */
    var pendingImport by mutableStateOf<ConnProfile?>(null)

    /** agenthub://connect 链接导入：解析成功置 pendingImport，失败 toast 并返回 false */
    fun importConnectUri(raw: String): Boolean {
        val profile = parseConnectUri(raw)
        if (profile == null) {
            Toast.makeText(getApplication(), stringsFor(lang).connectUriInvalid, Toast.LENGTH_SHORT).show()
            return false
        }
        pendingImport = profile
        return true
    }
    var agentStatus by mutableStateOf("offline")
    /** hub.connectInfo.localOnly：dev-token 回环运行的 hub 仅本机可连，提示用户换正式 token */
    var hubLocalOnly by mutableStateOf(false)
    /** ntfy 离线推送：hub agent.info 下发的 topic/url；未配置时回退 agenthub-<hubId> 约定名展示 */
    var ntfyTopic by mutableStateOf<String?>(null)
    var ntfyUrl by mutableStateOf("https://ntfy.sh")
    var currentProfile by mutableStateOf<ConnProfile?>(null)

    /** 当前连接展示名（空名回退地址主机段，>20 字符截断），无 profile 时 null */
    fun connLabel(): String? {
        val p = currentProfile ?: return null
        val label = p.name.ifBlank {
            p.address.removePrefix("wss://").removePrefix("ws://")
                .removePrefix("https://").removePrefix("http://")
                .substringBefore('/').substringBefore(':')
        }
        return if (label.length <= 20) label else label.take(19) + "…"
    }

    /** 多连接标识：>1 个保存 profile 时返回展示连接名，否则 null */
    fun connTag(): String? = if (profiles.size <= 1) null else connLabel()

    val sessions = mutableStateListOf<SessionInfo>()
    val rooms = mutableStateListOf<RoomInfo>()
    val roles = mutableStateListOf<RoleInfo>()
    val skills = mutableStateListOf<SkillInfo>()
    val connections = mutableStateListOf<ConnectionInfo>()
    val hubAgentTypes = mutableStateListOf<String>()
    val scheduledTasks = mutableStateListOf<ScheduledTask>()

    /** 蒸馏记忆条目（hub memory 表经 room.memory RPC 读取） */
    data class MemoryEntry(val id: Long, val kind: String, val text: String, val source: String, val at: Long)
    val roomMemories = mutableStateListOf<MemoryEntry>()

    /** scope 分层订阅：ViewModel 订 detail（当前房），切房重订并消费回包快照 */
    private var subscribedRoomId: String? = null

    /** 已声明的工单 taskId 集：仅展开态工单按需订阅，其余工单 tagged 事件被 hub 过滤 */
    private val subscribedTaskIds = mutableSetOf<String>()
    private var taskIdSubRoomId: String? = null


    fun subscribeTask(taskId: String) {
        val rid = currentRoom?.roomId ?: return
        if (taskId.isBlank()) return
        if (taskIdSubRoomId != rid) { subscribedTaskIds.clear(); taskIdSubRoomId = rid }
        if (!subscribedTaskIds.add(taskId)) return
        resubscribe()
    }

    private fun resubscribe() {
        val rid = subscribedRoomId ?: return
        viewModelScope.launch {
            try {
                hubCall("client.subscribe", buildJsonObject {
                    put("tier", "detail")
                    put("roomId", rid)
                    if (subscribedTaskIds.isNotEmpty()) put("taskIds", JsonArray(subscribedTaskIds.map { JsonPrimitive(it) }))
                })
            } catch (_: Exception) { }
        }
    }

    private fun subscribeScope() {
        val rid = currentRoom?.roomId
        val sid = currentSession?.sessionId
        val generation = missionConnectionGeneration
        if (taskIdSubRoomId != rid) { subscribedTaskIds.clear(); taskIdSubRoomId = rid }
        subscribedRoomId = rid
        viewModelScope.launch {
            try {
                val result = hubCall("client.subscribe", buildJsonObject {
                    put("tier", "detail")
                    rid?.let { put("roomId", it) }
                    sid?.let { put("sessionId", it) }
                    if (subscribedTaskIds.isNotEmpty()) put("taskIds", JsonArray(subscribedTaskIds.map { JsonPrimitive(it) }))
                })
                if (generation != missionConnectionGeneration || rid != currentRoom?.roomId) return@launch
                (result["snapshot"] as? JsonObject)?.let { snap ->
                    rid?.let { applyRecoveryRoom("room:$it", snap) }
                }
            } catch (_: Exception) {
                if (generation == missionConnectionGeneration && subscribedRoomId == rid) subscribedRoomId = null
            }
        }
    }

    fun loadRoomMemory(roomId: String) {
        viewModelScope.launch {
            try {
                val result = hubCall("room.memory", buildJsonObject { put("roomId", roomId); put("ifcAuthorized", true) })
                val list = result["memories"]?.jsonArray ?: return@launch
                roomMemories.clear()
                for (m in list) {
                    val o = m.jsonObject
                    roomMemories.add(MemoryEntry(
                        id = o["id"]!!.jsonPrimitive.content.toLong(),
                        kind = o["kind"]?.jsonPrimitive?.contentOrNull ?: "fact",
                        text = o["text"]?.jsonPrimitive?.contentOrNull ?: "",
                        source = o["source"]?.jsonPrimitive?.contentOrNull ?: "",
                        at = o["at"]?.jsonPrimitive?.longOrNull ?: 0L,
                    ))
                }
            } catch (_: Exception) { }
        }
    }

    fun deleteRoomMemory(roomId: String, id: Long) {
        viewModelScope.launch {
            try {
                hubCall("room.memory.delete", buildJsonObject {
                    put("roomId", roomId)
                    put("id", id)
                    put("ifcAuthorized", true)
                })
                roomMemories.removeAll { it.id == id }
            } catch (_: Exception) { }
        }
    }
    val taskLogs = mutableStateListOf<TaskLog>()
    val missions = mutableStateListOf<Mission>()
    /** 观测式 goal 快照（sessionId→JsonObject）：session.goal 广播喂入，纯展示不驱动状态机 */
    val sessionGoals = mutableStateMapOf<String, JsonObject>()
    /** hub 是否支持 mission.* API；探测失败（unknown method）保持 false 隐藏入口 */
    var missionSupported by mutableStateOf(false)
    var missionChecked by mutableStateOf(false)
    var missionLoading by mutableStateOf(false)
    var missionError by mutableStateOf<String?>(null)
    private var missionConnectionGeneration = 0
    private var missionListSeq = 0
    private var missionEventRev = 0
    private var decisionListSeq = 0
    private var decisionEventRev = 0
    val pendingDecisions = mutableStateListOf<PendingDecision>()
    var decisionLoading by mutableStateOf(false)
    var missionFocusId by mutableStateOf<String?>(null)
    var missionExecutionTarget by mutableStateOf<MissionExecutionTarget?>(null)
    var missionNavMessage by mutableStateOf<String?>(null)
    private var roomOpenSeq = 0
    var scheduleReturnScreen by mutableStateOf(Screen.Sessions)
    var currentSession by mutableStateOf<SessionInfo?>(null)
    var currentRoom by mutableStateOf<RoomInfo?>(null)
    var flow by mutableStateOf<FlowInfo?>(null)
    val currentArtifacts = mutableStateListOf<ArtifactInfo>()
    val currentEvents = mutableStateListOf<EventInfo>()
    val blackboard = mutableStateListOf<BlackboardEntry>()
    /** 各类新增内容计数（展开对应面板时清零） */
    var newArtifactCount by mutableStateOf(0)
    var newEventCount by mutableStateOf(0)
    var newBlackboardCount by mutableStateOf(0)
    private class ScopeSeen {
        var artifacts: Set<String>? = null
        var events: Set<String>? = null
        var board: Set<String>? = null
        var counts: Triple<Int, Int, Int> = Triple(0, 0, 0)
    }
    private val scopeSeen = mutableMapOf<String, ScopeSeen>()
    private val chatCache = mutableMapOf<String, List<ChatItem>>()
    private val chatCacheKeys = ArrayDeque<String>()
    private val flowCache = mutableMapOf<String, FlowInfo?>()

    private class ScopePanels(
        val artifacts: List<ArtifactInfo>,
        val events: List<EventInfo>,
        val board: List<BlackboardEntry>,
    )

    private val panelsCache = mutableMapOf<String, ScopePanels>()
    private var artifactRefreshGeneration = 0L
    private var usageRefreshGeneration = 0L
    private var roomUsageRefreshGeneration = 0L
    var fileTreeRoots by mutableStateOf<List<FileTreeRoot>>(emptyList())
    var fileTreePath by mutableStateOf<String?>(null)
    var fileTreeRootPath by mutableStateOf<String?>(null)
    var fileTreeRootName by mutableStateOf<String?>(null)
    val fileTreeNodes = mutableStateListOf<FileTreeNode>()
    var fileTreeLoading by mutableStateOf(false)
    var filePreview by mutableStateOf<FilePreview?>(null)
    val chatItems = mutableStateListOf<ChatItem>()
    val chatListItems: State<List<ChatListItem>> = derivedStateOf { expandChatItems(chatItems) }
    private val chatListCache = mutableMapOf<ChatItem, List<ChatListItem>>()
    val busyIds = mutableStateListOf<String>()
    private var busySeq = 0L
    private val busyRevision = mutableMapOf<String, Long>()
    /** member.status 事件维护的成员在线状态（sessionId → online/generating/offline） */
    val memberStatus = mutableStateMapOf<String, String>()
    val sessionUsage = mutableStateMapOf<String, ContextUsage>()
    /** live 压缩状态：只保留状态和元数据，绝不保留 ephemeral summary 正文 */
    val sessionCompactions = mutableStateMapOf<String, CompactionLiveState>()
    val pendingAttachments = mutableStateListOf<Attachment>()
    private val drafts = mutableMapOf<String, String>()
    private val attachmentDrafts = mutableMapOf<String, List<Attachment>>()
    private val quoteDrafts = mutableMapOf<String, Pair<String, String>>()
    private val replyDrafts = mutableMapOf<String, String>()
    var quote by mutableStateOf<Pair<String, String>?>(null)
    var helpReplyTo by mutableStateOf<String?>(null)
        private set

    fun startHelpReply(helpId: String) {
        helpReplyTo = helpId
    }

    fun cancelHelpReply() {
        helpReplyTo = null
    }

    var multiSelectMode by mutableStateOf(false)
    val selectedMessageIds = mutableStateListOf<String>()
    var fileRefToInsert by mutableStateOf<String?>(null)
    var pendingDownload by mutableStateOf<DownloadRequest?>(null)
    var historyExport by mutableStateOf<HistoryExportProgress?>(null)
        private set
    private var historyExportJob: Job? = null
    private var historyExportSeq = 0

    var showModelPicker by mutableStateOf(false)
    val modelList = mutableStateListOf<ModelInfo>()
    var modelFilter by mutableStateOf("")
    var modelCurrent by mutableStateOf("")
    var backendQuota by mutableStateOf<BackendQuota?>(null)
    /** member.quota 事件+payload quota 字段：远端成员配额（sessionId/connectionId → quota） */
    val memberQuotas = mutableStateMapOf<String, BackendQuota>()
    /** 群聊模式：成员模型信息 sessionId -> (name, backend, model) */
    val roomMemberModels = mutableStateMapOf<String, Triple<String, String, String>>()
    val roomMemberTypes = mutableStateMapOf<String, String>() // sessionId → backendType（配额判定用，与 backend id 区分）
    val roomMemberConns = mutableStateMapOf<String, String>() // sessionId → connectionId（caps 双键查找用）
    /** 群聊模式：当前选中的成员 sessionId */
    var selectedMemberSession by mutableStateOf<String?>(null)
    /** 当前选中会话的非模型 ACP 配置项（mode/thought_level 等） */
    val sessionConfigOptions = mutableStateListOf<SessionConfigOption>()
    var quickModelSwitching by mutableStateOf(false)
        private set
    /** 最近使用模型：backend\tuid，新的在前；用于输入区一键轮换 */
    val recentModels = mutableStateListOf<String>().apply {
        addAll(prefs.getString("recent_models", "")!!.split("\n").filter { it.contains('\t') })
    }

    private fun persistRecentModels() {
        prefs.edit().putString("recent_models", recentModels.joinToString("\n")).apply()
    }

    private fun noteRecentModel(backend: String, uid: String) {
        if (backend.isBlank() || uid.isBlank()) return
        val entry = "$backend\t$uid"
        recentModels.remove(entry)
        recentModels.add(0, entry)
        while (recentModels.size > 12) recentModels.removeAt(recentModels.lastIndex)
        persistRecentModels()
    }

    private fun recentUidsFor(backend: String): List<String> = recentModels.mapNotNull { entry ->
        val idx = entry.indexOf('\t')
        if (idx <= 0) null
        else if (entry.substring(0, idx) == backend) entry.substring(idx + 1) else null
    }

    private fun noteCanonicalRecentModel(backend: String, uid: String) {
        val row = resolveRecentModel(uid, modelList)
        noteRecentModel(backend, row?.uid ?: uid)
    }

    private fun persistProfiles() {
        prefs.edit().putStringSet(
            "profiles_v2",
            profiles.map { "${it.name}\u0001${it.address}\u0001${it.token}\u0001${it.publicToken}\u0001${it.hubIdentity}" }.toSet(),
        ).apply()
    }

    fun deleteProfile(p: ConnProfile) {
        if (currentProfile?.address == p.address) {
            disconnect()
        } else {
            disconnectLink(p.address)
        }
        profiles.remove(p)
        persistProfiles()
    }

    fun switchProfile(p: ConnProfile) = swapTo(p)

    /** Gateway 服务配置：用 (服务地址, Gateway Token, mode=reuse|new) 向 Hub 注册，返回 gateway 侧独立分配的 (接入地址, Public Token, reused, hubIdentity) 并落档案 */
    suspend fun registerGateway(url: String, gatewayToken: String, mode: String = "reuse"): GatewayRegisterResult? {
        val registerMode = if (mode == "new") "new" else "reuse"
        return try {
            val r = hubCall("gateway.register", buildJsonObject {
                put("url", url)
                put("gatewayToken", gatewayToken)
                put("mode", registerMode)
            })
            val publicUrl = r["publicUrl"]?.jsonPrimitive?.contentOrNull ?: return null
            val publicToken = r["publicToken"]?.jsonPrimitive?.contentOrNull ?: return null
            val reused = r["reused"]?.jsonPrimitive?.booleanOrNull == true
            val hubIdentity = r["hubIdentity"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            upsertProfile(null, "", publicUrl, "", publicToken, connectNow = false, hubIdentity = hubIdentity)
            GatewayRegisterResult(publicUrl, publicToken, reused, hubIdentity)
        } catch (_: Exception) {
            null
        }
    }

    fun upsertProfile(
        old: ConnProfile?,
        name: String,
        address: String,
        token: String,
        publicToken: String = "",
        connectNow: Boolean = false,
        hubIdentity: String = "",
    ) {
        val existing = profiles.find { it.address == address }
        val resolvedIdentity = hubIdentity.trim().ifEmpty {
            old?.hubIdentity?.trim().orEmpty().ifEmpty { existing?.hubIdentity?.trim().orEmpty() }
        }
        val newProfile = ConnProfile(
            name.ifBlank {
                address.removePrefix("wss://").removePrefix("ws://")
                    .substringBefore("/").substringBefore(":").substringBefore("?")
            },
            address, token, publicToken, resolvedIdentity,
        )
        if (old != null) {
            profiles.remove(old)
            if (old.address != address) {
                dropSlot(old.address)
                HubService.dropLink(old.address)
            } else if (old.token != token || old.publicToken != publicToken) {
                dropSlot(address)
                HubService.dropLink(address)
            }
        }
        profiles.removeAll { it.address == address }
        var replacedCurrent = false
        if (resolvedIdentity.isNotEmpty()) {
            val root = normalizeGatewayRoot(address)
            val replaced = profiles.filter { p ->
                p.publicToken.isNotBlank() &&
                    p.hubIdentity.isNotBlank() &&
                    p.hubIdentity == resolvedIdentity &&
                    normalizeGatewayRoot(p.address) == root
            }
            if (replaced.isNotEmpty()) {
                replacedCurrent = currentProfile?.address?.let { cur -> replaced.any { it.address == cur } } == true
                profiles.removeAll(replaced.toSet())
                replaced.forEach { p ->
                    dropSlot(p.address)
                    HubService.dropLink(p.address)
                }
            }
        }
        profiles.add(newProfile)
        if (connectNow || replacedCurrent) {
            if (replacedCurrent) {
                // 当前活跃连接指向被替换的旧档案：先断开旧 live hub，避免仅改 currentProfile 造成错位/旧连接泄漏
                hub.disconnect()
            }
            currentProfile = newProfile
        } else if (currentProfile == old && old?.address == address) {
            currentProfile = newProfile
        }
        persistProfiles()
        if (connectNow || replacedCurrent) {
            connect(address, token, publicToken, newProfile.name)
        }
    }

    private fun saveProfile(address: String, token: String, publicToken: String = "", name: String? = null) {
        val derived = address.removePrefix("wss://").removePrefix("ws://")
            .substringBefore("/").substringBefore(":").substringBefore("?")
        val profileName = name?.takeIf { it.isNotBlank() } ?: derived
        val existingIdentity = profiles.find { it.address == address }?.hubIdentity.orEmpty()
        profiles.removeAll { it.address == address }
        val profile = ConnProfile(profileName, address, token, publicToken, existingIdentity)
        profiles.add(profile)
        currentProfile = profile
        persistProfiles()
        prefs.edit().putString("last_v2", "$address\u0001$token\u0001$publicToken").apply()
        if (screen == Screen.Connect) screen = Screen.Sessions
    }

    fun startHubService() {
        val app = getApplication<Application>()
        if (!connectionWanted || savedHubConnection(app) == null) return
        try {
            app.startForegroundService(Intent(app, HubService::class.java))
        } catch (_: Exception) {
            prefs.edit().putString("background_stop_reason", "start_restricted").apply()
        }
        refreshBackgroundStatus()
    }

    fun refreshBackgroundStatus() {
        backgroundStopReason = prefs.getString("background_stop_reason", null)
        backgroundRunning = HubService.running
        attentionRecoveryState = prefs.getString("attention_status", null)
        notificationsEnabled = Notifier.notificationsAvailable(getApplication(), Notifier.CHANNEL_PERMISSION)
    }

    /** (文案, 硬错)——硬错=需要用户改配置/手动介入(auth/policy/invalid_config/start_restricted/未恢复的 service_stopped)，
     * 软态=可自愈或仅提醒(timeout/recovering/network_monitor/permission 等)，横幅据此分色与点击行为 */
    fun backgroundConnectionBanner(): Pair<String, Boolean>? {
        val S = stringsFor(lang)
        when (connectionState) {
            HubConnectionState.AuthFailed -> return S.connectionAuthFailed to true
            HubConnectionState.PolicyRejected -> return S.connectionPolicyRejected to true
            HubConnectionState.InvalidConfig -> return S.connectionInvalidAddress to true
            else -> Unit
        }
        return when (backgroundStopReason) {
            "auth" -> S.connectionAuthFailed to true
            "policy" -> S.connectionPolicyRejected to true
            "invalid_config" -> S.connectionInvalidAddress to true
            "timeout" -> S.backgroundConnectionTimeout to false
            "network_monitor" -> S.networkMonitoringUnavailable to false
            "start_restricted" -> S.backgroundConnectionUnavailable to true
            // 恢复生命周期单横幅：服务已拉起（恢复在途）走统一恢复文案，
            // 与后续待办同步同条软横幅——不再红『已停止』→紫『恢复提醒』两段跳变
            "service_stopped" -> if (backgroundRunning) S.backgroundRecovering to false
                else S.backgroundConnectionUnavailable to true
            else -> when {
                !networkMonitoringAvailable -> S.networkMonitoringUnavailable to false
                connectionWanted && savedHubConnection(getApplication()) != null && !backgroundRunning ->
                    S.backgroundConnectionUnavailable to false
                connectionWanted && !notificationsEnabled -> S.attentionLabels.getValue("permission") to false
                connectionWanted && attentionRecoveryState == "unsupported" -> S.attentionLabels.getValue("unsupported") to false
                connectionWanted && attentionRecoveryState != null -> S.backgroundRecovering to false
                else -> null
            }
        }
    }

    fun backgroundConnectionWarning(): String? = backgroundConnectionBanner()?.first

    override fun onCleared() {
        if (debugInstance === this) debugInstance = null
        if (::delivery.isInitialized) delivery.pause()
        profileEpoch++
        missionConnectionGeneration++
        connectionWanted = false
        recoveryJob?.cancel()
        eventJob?.cancel()
        networkMonitor?.close()
        prefs.unregisterOnSharedPreferenceChangeListener(backgroundPrefsListener)
        dropAllSlots()
        hub.disconnect()
        super.onCleared()
    }

    var themeMode by mutableStateOf(prefs.getString("theme", "system") ?: "system")
    var lang by mutableStateOf(prefs.getString("lang", "zh") ?: "zh")

    fun updateThemeMode(mode: String) {
        themeMode = mode
        prefs.edit().putString("theme", mode).apply()
    }

    fun updateLang(l: String) {
        lang = l
        prefs.edit().putString("lang", l).apply()
    }

    val generating: Boolean
        get() {
            val room = currentRoom
            if (room != null) {
                if (room.members.any { busyIds.contains(it.first) }) return true
                val f = flow
                if (f != null && f.roomId == room.roomId && f.phase !in setOf("done", "cancelled")) return true
                return false
            }
            val s = currentSession ?: return false
            return busyIds.contains(s.sessionId)
        }

    private var itemSeq = 0L
    private var eventJob: Job? = null

    fun sessionName(sessionId: String): String {
        if (sessionId.isBlank()) return sessionId
        currentRoom?.memberDisplay?.get(sessionId)?.let { return it }
        currentRoom?.members?.find { it.first == sessionId }?.second?.let { return it }
        sessions.find { it.sessionId == sessionId }?.let { session ->
            val origin = connections.find { it.id == session.connectionId }?.name ?: session.address
            return if (origin.isBlank()) session.name else "${session.name} ($origin)"
        }
        currentRoom?.members?.find { it.second == sessionId }?.second?.let { return it }
        return sessionId
    }

    private fun parseReportedQuota(v: JsonElement?): BackendQuota? {
        val o = (v as? JsonObject) ?: return null
        fun win(key: String): QuotaWindow? {
            val w = o[key]?.jsonObject ?: return null
            val used = w["usedPercent"]?.jsonPrimitive?.intOrNull ?: return null
            val remaining = w["remainingPercent"]?.jsonPrimitive?.intOrNull ?: (100 - used)
            return QuotaWindow(remaining, used, w["resetAtUnix"]?.jsonPrimitive?.longOrNull
                ?: w["resetAt"]?.jsonPrimitive?.longOrNull?.let { it / 1000 })
        }
        return BackendQuota(
            available = o["available"]?.jsonPrimitive?.booleanOrNull == true,
            planName = o["planName"]?.jsonPrimitive?.contentOrNull,
            daily = win("daily"), weekly = win("weekly"),
        )
    }

    private fun parseContextUsage(u: JsonObject) = ContextUsage(
        used = u["used"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
        size = u["size"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
        costAmount = (u["cost"] as? JsonObject)?.get("amount")?.jsonPrimitive?.content?.toDoubleOrNull(),
        costCurrency = (u["cost"] as? JsonObject)?.get("currency")?.jsonPrimitive?.content,
    )

    private fun refreshSessionUsage(sessionId: String) {
        val generation = ++usageRefreshGeneration
        viewModelScope.launch {
            try {
                val result = hubCall("session.contextUsage", buildJsonObject { put("sessionId", sessionId) })
                if (generation != usageRefreshGeneration) return@launch
                val stillCurrent = currentSession?.sessionId == sessionId || currentRoom?.activeSpeaker == sessionId
                if (!stillCurrent) return@launch
                val u = result["usage"] as? JsonObject
                if (u != null) sessionUsage[sessionId] = parseContextUsage(u)
                else sessionUsage.remove(sessionId)
            } catch (e: Exception) {
                // ignore
            }
        }
    }

    private fun refreshRoomSessionUsage(room: RoomInfo) {
        val generation = ++roomUsageRefreshGeneration
        viewModelScope.launch {
            try {
                val rows = coroutineScope {
                    room.members.map { (sid, _) ->
                        async {
                            try {
                                val result = hubCall("session.contextUsage", buildJsonObject { put("sessionId", sid) })
                                Triple(sid, result["usage"] as? JsonObject, false)
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                Triple(sid, null, true)
                            }
                        }
                    }.awaitAll()
                }
                if (generation != roomUsageRefreshGeneration || currentRoom?.roomId != room.roomId) return@launch
                val memberIds = room.members.map { it.first }.toSet()
                rows.forEach { (sid, usage, error) ->
                    if (error || sid !in memberIds) return@forEach
                    if (usage != null) sessionUsage[sid] = parseContextUsage(usage)
                    else sessionUsage.remove(sid)
                }
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun parseTokenUsage(u: JsonObject?): TokenUsage? {
        if (u == null) return null
        return TokenUsage(
            totalTokens = u["totalTokens"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
            inputTokens = u["inputTokens"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
            outputTokens = u["outputTokens"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
            thoughtTokens = u["thoughtTokens"]?.jsonPrimitive?.content?.toLongOrNull(),
            cachedReadTokens = u["cachedReadTokens"]?.jsonPrimitive?.content?.toLongOrNull(),
            cachedWriteTokens = u["cachedWriteTokens"]?.jsonPrimitive?.content?.toLongOrNull(),
        )
    }

    fun sessionOrigin(s: SessionInfo): String {
        if (s.connectionId != null) {
            connections.find { it.id == s.connectionId }?.let {
                return if (it.local) stringsFor(lang).localConnection else it.name
            }
        }
        return s.address
    }

    fun displayName(s: SessionInfo): String {
        val origin = sessionOrigin(s)
        return if (origin.isNotBlank()) "${s.name} (${origin})" else s.name
    }

    fun sessionStatuses(s: SessionInfo): List<SessionStatus> = buildList {
        if (s.archived) add(SessionStatus.Archived)
        when {
            s.offline -> add(SessionStatus.Offline)
            s.busy || busyIds.contains(s.sessionId) -> add(SessionStatus.Busy)
            !s.archived -> add(SessionStatus.Online)
        }
        if (pinnedAt.containsKey(s.sessionId)) add(SessionStatus.Pinned)
    }

    fun filteredSessionGroups(): List<SessionListGroup> {
        val filter = sessionListFilter
        val q = filter.query.trim().lowercase()
        val filtered = sessions.filter { s ->
            if (filter.agents.isNotEmpty() && s.agent !in filter.agents) return@filter false
            if (filter.cwds.isNotEmpty() && s.cwd !in filter.cwds) return@filter false
            val st = sessionStatuses(s)
            if (filter.statuses.isNotEmpty() && !filter.statuses.any { it in st }) return@filter false
            if (q.isNotEmpty()) {
                val hay = "${s.name} ${s.cwd} ${s.agent} ${sessionOrigin(s)}".lowercase()
                if (!hay.contains(q)) return@filter false
            }
            true
        }.sortedWith(
            compareByDescending<SessionInfo> { !it.archived }
                .thenByDescending { pinnedAt[it.sessionId] != null }
                .thenByDescending { pinnedAt[it.sessionId] ?: 0L }
                .thenBy { it.name.lowercase() }
        )
        return when (filter.groupBy) {
            SessionGroupBy.None -> listOf(SessionListGroup("", filtered))
            SessionGroupBy.Agent -> filtered.groupBy { it.agent }.toSortedMap().map { (k, v) -> SessionListGroup(k, v) }
            SessionGroupBy.Cwd -> filtered.groupBy { it.cwd }.toSortedMap().map { (k, v) -> SessionListGroup(k, v) }
        }
    }

    fun filteredRoomGroups(): List<RoomListGroup> {
        val filter = roomListFilter
        val q = filter.query.trim().lowercase()
        val archivedCount = rooms.count { it.archived }
        val filtered = rooms.filter { r ->
            if (r.internal) return@filter false
            if (r.archived && !filter.showArchived) return@filter false
            if (filter.modes.isNotEmpty() && r.mode !in filter.modes) return@filter false
            if (q.isNotEmpty()) {
                val members = r.members.joinToString(" ") { it.second }.lowercase()
                val modeLabel = r.mode.lowercase()
                val hay = "${r.name} $modeLabel $members".lowercase()
                if (!hay.contains(q)) return@filter false
            }
            true
        }.sortedWith(
            compareByDescending<RoomInfo> { pinnedRoomAt[it.roomId] != null }
                .thenByDescending { pinnedRoomAt[it.roomId] ?: 0L }
                .thenBy { it.name.lowercase() }
        )
        return when (filter.groupBy) {
            RoomGroupBy.None -> listOf(RoomListGroup("", filtered))
            RoomGroupBy.Mode -> filtered.groupBy { it.mode }.map { (k, v) -> RoomListGroup(k, v) }
                .sortedBy { it.title }
        }
    }

    fun refreshBusy() {
        viewModelScope.launch {
            if (!hub.isConnected) return@launch
            try { syncBusyIds() } catch (_: Exception) {}
        }
    }

    fun refreshCurrentModel() {
        viewModelScope.launch {
            if (!hub.isConnected) return@launch
            try {
                val room = currentRoom
                if (room != null) {
                    // 群聊：加载所有成员模型
                    val result = hubCall("room.memberModels", buildJsonObject { put("roomId", room.roomId) })
                    val members = result["members"]?.jsonArray ?: emptyList()
                    roomMemberModels.clear()
                    for (m in members) {
                        val obj = m.jsonObject
                        val sid = obj["sessionId"]?.jsonPrimitive?.content ?: continue
                        val name = obj["name"]?.jsonPrimitive?.content ?: sid
                        val backend = obj["backend"]?.jsonPrimitive?.content ?: "devin"
                        val backendType = obj["backendType"]?.jsonPrimitive?.content ?: backend
                        val model = obj["model"]?.jsonPrimitive?.content ?: ""
                        roomMemberModels[sid] = Triple(name, backend, model)
                        roomMemberTypes[sid] = backendType
                        obj["connectionId"]?.jsonPrimitive?.contentOrNull?.let { roomMemberConns[sid] = it }
                    }
                    roomMemberConns.keys.removeAll { it !in roomMemberModels.keys }
                    roomMemberTypes.keys.removeAll { it !in roomMemberModels.keys }
                    // 显示第一个成员的模型作为概览
                    modelCurrent = roomMemberModels.values.firstOrNull()?.third ?: ""
                    if (roomMemberTypes.entries.any { (sid, type) ->
                        quotaCapable(sessionCapsFor(sessions, sid, roomMemberConns[sid]), type)
                    }) refreshBackendQuota()
                } else {
                    val session = currentSession ?: return@launch
                    val backend = session.agent
                    if (quotaCapable(session.caps, session.backendType ?: backend)) refreshBackendQuota()
                    val result = hubCall("model.current", buildJsonObject {
                        put("backend", backend)
                        put("sessionId", session.sessionId)
                    })
                    modelCurrent = result["uid"]?.jsonPrimitive?.content ?: ""
                }
            } catch (_: Exception) {}
        }
    }

    fun refreshBackendQuota(force: Boolean = false) {
        viewModelScope.launch {
            if (!hub.isConnected) return@launch
            try {
                val r = hubCall("model.usage", buildJsonObject {
                    put("backend", "devin")
                    if (force) put("refresh", true)
                })
                fun window(key: String): QuotaWindow? {
                    val w = r[key]?.jsonObject ?: return null
                    val remaining = w["remainingPercent"]?.jsonPrimitive?.intOrNull ?: return null
                    return QuotaWindow(
                        remainingPercent = remaining,
                        usedPercent = w["usedPercent"]?.jsonPrimitive?.intOrNull ?: (100 - remaining),
                        resetAtUnix = w["resetAtUnix"]?.jsonPrimitive?.longOrNull,
                    )
                }
                backendQuota = BackendQuota(
                    available = r["available"]?.jsonPrimitive?.booleanOrNull == true,
                    planName = r["planName"]?.jsonPrimitive?.contentOrNull,
                    daily = window("daily"),
                    weekly = window("weekly"),
                )
            } catch (_: Exception) {}
        }
    }

    /** hub 端 bypass 当前状态（null=未查询/查询失败），设置页据此渲染开关态——
     *  bypass 是 hub 全局状态（permission-bypass.json 持久化），客户端仅作远程开关，语义同构桌面 */
    var bypassState: Boolean? by mutableStateOf(null)
        private set

    fun refreshBypass() {
        viewModelScope.launch {
            try {
                val result = hubCall("permission.bypass.get", buildJsonObject {})
                bypassState = result["bypass"]?.jsonPrimitive?.content?.toBoolean() ?: false
            } catch (_: Exception) {
                // 旧版 hub 无此方法时保持 null，开关退化为无状态按钮
                bypassState = null
            }
        }
    }

    fun toggleBypass(arg: String? = null) {
        viewModelScope.launch {
            try {
                val enabled = when (arg?.lowercase()) {
                    "on", "true", "1" -> true
                    "off", "false", "0" -> false
                    else -> null
                }
                val result = hubCall("permission.bypass", buildJsonObject {
                    if (enabled != null) put("enabled", enabled)
                })
                val bypass = result["bypass"]?.jsonPrimitive?.content?.toBoolean() ?: false
                bypassState = bypass
                val S = stringsFor(lang)
                chatItems.add(ChatItem.System(++itemSeq, if (bypass) S.bypassEnabled else S.bypassDisabled))
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "bypass failed"))
            }
        }
    }

    private suspend fun requestModelSwitch(params: JsonObject): JsonObject {
        val result = hubCall("model.set", params)
        val errors = result["syncErrors"]?.jsonArray.orEmpty()
        if (result["set"]?.jsonPrimitive?.booleanOrNull != true || errors.isNotEmpty()) {
            error(errors.joinToString("; ") { it.jsonObject["error"]?.jsonPrimitive?.content.orEmpty() })
        }
        return result
    }

    private fun noteModelSlashRecents(room: RoomInfo?, result: JsonObject) {
        if ((result["action"] as? JsonPrimitive)?.contentOrNull != "set") return
        if (room == null) {
            val uid = (result["model"] as? JsonPrimitive)?.contentOrNull
            if (!uid.isNullOrBlank()) noteRecentModel(currentSession?.agent ?: "devin", uid)
            return
        }
        val models = result["models"] as? JsonObject ?: return
        val applied = result["applied"]?.jsonArray.orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        for (sid in applied) {
            val uid = (models[sid] as? JsonPrimitive)?.contentOrNull ?: continue
            val backend = roomMemberModels[sid]?.second ?: sessions.find { it.sessionId == sid }?.agent ?: "devin"
            noteRecentModel(backend, uid)
        }
    }

    fun loadModelList(initialFilter: String = "") {
        viewModelScope.launch {
            val room = currentRoom
            if (room != null) {
                // 群聊模式：加载成员模型，默认选第一个成员
                loadRoomMemberModels(room.roomId, initialFilter)
            } else {
                // 单聊模式
                try {
                    val backend = currentSession?.agent ?: "devin"
                    if (quotaCapable(currentSession?.caps, currentSession?.backendType ?: backend)) refreshBackendQuota()
                    val sid = currentSession?.sessionId
                    val result = hubCall("model.list", buildJsonObject {
                        put("backend", backend)
                        if (!sid.isNullOrBlank()) put("sessionId", sid)
                    })
                    val current = result["current"]?.jsonPrimitive?.content ?: ""
                    modelCurrent = current
                    modelList.clear()
                    val list = result["models"]?.jsonArray ?: emptyList()
                    modelList.addAll(list.map { it.jsonObject.toModelInfo(current) })
                    modelFilter = initialFilter
                    selectedMemberSession = null
                    showModelPicker = true
                    if (!sid.isNullOrBlank()) loadSessionConfigOptions(sid) else sessionConfigOptions.clear()
                } catch (e: Exception) {
                    val S = stringsFor(lang)
                    chatItems.add(ChatItem.Error(++itemSeq, S.modelListError.format(e.message ?: "")))
                }
            }
        }
    }

    private suspend fun fetchSessionConfigOptions(sessionId: String) {
        try {
            val result = hubCall("session.configOptions", buildJsonObject {
                put("sessionId", sessionId)
            })
            sessionConfigOptions.clear()
            sessionConfigOptions.addAll(parseSessionConfigOptions(result["configOptions"]?.jsonArray))
        } catch (_: Exception) {
            sessionConfigOptions.clear()
        }
    }

    fun loadSessionConfigOptions(sessionId: String) {
        viewModelScope.launch { fetchSessionConfigOptions(sessionId) }
    }

    fun setSessionConfigOption(sessionId: String, configId: String, value: Any) {
        viewModelScope.launch {
            try {
                val result = hubCall("session.setConfigOption", buildJsonObject {
                    put("sessionId", sessionId)
                    put("configId", configId)
                    when (value) {
                        is Boolean -> put("value", value)
                        is Number -> put("value", value)
                        else -> put("value", value.toString())
                    }
                })
                sessionConfigOptions.clear()
                sessionConfigOptions.addAll(parseSessionConfigOptions(result["configOptions"]?.jsonArray))
                // thought_level/speed 变化会改变组合模型 uid（swe-2-1-medium→-high/-lightning）：刷新显示与选中态
                if (configId == "thought_level" || configId == "speed") {
                    try {
                        val cur = hubCall("model.current", buildJsonObject { put("sessionId", sessionId) })
                        val uid = cur["uid"]?.jsonPrimitive?.content
                        if (!uid.isNullOrBlank()) {
                            modelCurrent = uid
                            roomMemberModels[sessionId]?.let {
                                roomMemberModels[sessionId] = Triple(it.first, it.second, uid)
                            }
                            modelList.forEachIndexed { i, item -> modelList[i] = item.copy(isCurrent = false) }
                        }
                    } catch (_: Exception) {}
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "set config failed"))
            }
        }
    }

    private suspend fun loadRoomMemberModels(roomId: String, initialFilter: String = "") {
        try {
            val result = hubCall("room.memberModels", buildJsonObject { put("roomId", roomId) })
            val members = result["members"]?.jsonArray ?: emptyList()
            roomMemberModels.clear()
            for (m in members) {
                val obj = m.jsonObject
                val sid = obj["sessionId"]?.jsonPrimitive?.content ?: continue
                val name = obj["name"]?.jsonPrimitive?.content ?: sid
                val backend = obj["backend"]?.jsonPrimitive?.content ?: "devin"
                val backendType = obj["backendType"]?.jsonPrimitive?.content ?: backend
                val model = obj["model"]?.jsonPrimitive?.content ?: ""
                roomMemberModels[sid] = Triple(name, backend, model)
                roomMemberTypes[sid] = backendType
                obj["connectionId"]?.jsonPrimitive?.contentOrNull?.let { roomMemberConns[sid] = it }
            }
            roomMemberConns.keys.removeAll { it !in roomMemberModels.keys }
            roomMemberTypes.keys.removeAll { it !in roomMemberModels.keys }
            // 默认选第一个成员
            val firstSid = roomMemberModels.keys.firstOrNull()
            selectedMemberSession = firstSid
            if (firstSid != null) loadModelListForMember(firstSid)
            modelFilter = initialFilter
            showModelPicker = true
        } catch (e: Exception) {
            val S = stringsFor(lang)
            chatItems.add(ChatItem.Error(++itemSeq, S.modelListError.format(e.message ?: "")))
        }
    }

    fun selectMemberForModel(sessionId: String?) {
        selectedMemberSession = sessionId
        modelFilter = ""
        if (sessionId != null) viewModelScope.launch { loadModelListForMember(sessionId) }
    }

    private suspend fun loadModelListForMember(sessionId: String) {
        val info = roomMemberModels[sessionId] ?: return
        val backend = info.second
        if (quotaCapable(sessionCapsFor(sessions, sessionId, roomMemberConns[sessionId]), roomMemberTypes[sessionId] ?: backend)) refreshBackendQuota()
        try {
            val result = hubCall("model.list", buildJsonObject {
                put("backend", backend)
                put("sessionId", sessionId)
            })
            val current = result["current"]?.jsonPrimitive?.content ?: ""
            modelCurrent = current
            modelList.clear()
            val list = result["models"]?.jsonArray ?: emptyList()
            modelList.addAll(list.map { it.jsonObject.toModelInfo(current) })
            loadSessionConfigOptions(sessionId)
        } catch (e: Exception) {
            val S = stringsFor(lang)
            chatItems.add(ChatItem.Error(++itemSeq, S.modelListError.format(e.message ?: "")))
        }
    }

    fun switchModel(model: ModelInfo) {
        viewModelScope.launch { performModelSwitch(model) }
    }

    private suspend fun readbackModelUid(sessionId: String?, expectedUid: String, S: Strings): String {
        if (sessionId.isNullOrBlank()) return expectedUid
        val cur = hubCall("model.current", buildJsonObject { put("sessionId", sessionId) })
        val actual = cur["uid"]?.jsonPrimitive?.content ?: ""
        val cfg = hubCall("session.configOptions", buildJsonObject { put("sessionId", sessionId) })
        val rawOptions = cfg["configOptions"]?.jsonArray.orEmpty()
        val modelOption = rawOptions.mapNotNull { it as? JsonObject }.firstOrNull {
            it["id"]?.jsonPrimitive?.contentOrNull == "model" || it["category"]?.jsonPrimitive?.contentOrNull == "model"
        }
        val actualBase = modelOption?.get("currentValue")?.jsonPrimitive?.contentOrNull
        val options = parseSessionConfigOptions(cfg["configOptions"]?.jsonArray)
        val level = options.firstOrNull { it.id == "thought_level" }?.currentValue
        val speed = options.firstOrNull { it.id == "speed" }?.currentValue
        if (!actualBase.isNullOrBlank() && actualBase != expectedUid) {
            error(S.modelReadbackMismatch.format(expectedUid, actualBase))
        }
        if (actualBase.isNullOrBlank() && actual.isNotBlank() && actual != expectedUid && !quickModelMatches(expectedUid, actual, level, speed)) {
            error(S.modelReadbackMismatch.format(expectedUid, actual))
        }
        return if (actual.isBlank()) expectedUid else actual
    }

    private suspend fun performModelSwitch(model: ModelInfo) {
        val S = stringsFor(lang)
        try {
            val room = currentRoom
            val target = quickModelTarget()
            val selectedMember = if (room != null) selectedMemberSession ?: target?.first else null
            val backend = if (room != null && selectedMember != null) {
                roomMemberModels[selectedMember]?.second ?: sessions.find { it.sessionId == selectedMember }?.agent ?: model.backend
            } else {
                currentSession?.agent ?: model.backend
            }
            val previousUid = if (room != null && selectedMember != null) roomMemberModels[selectedMember]?.third else modelCurrent
            val level = sessionConfigOptions.firstOrNull { it.id == "thought_level" }?.currentValue
            val speed = sessionConfigOptions.firstOrNull { it.id == "speed" }?.currentValue
            previousUid?.takeIf { it.isNotBlank() }?.let { current ->
                modelList.firstOrNull { quickModelMatches(it.uid, current, level, speed) }?.let {
                    noteRecentModel(backend, it.uid)
                }
            }
            if (room != null && selectedMember != null) {
                // 群聊模式：切指定成员的模型
                val result = requestModelSwitch(buildJsonObject {
                    put("model", model.uid)
                    put("sessionId", selectedMember)
                })
                val m = result["model"]?.jsonObject
                val responseUid = m?.get("uid")?.jsonPrimitive?.content ?: model.uid
                val uid = readbackModelUid(selectedMember, responseUid, S)
                val memberName = roomMemberModels[selectedMember]?.first ?: selectedMember
                roomMemberModels[selectedMember] = Triple(memberName, roomMemberModels[selectedMember]?.second ?: backend, uid)
                modelCurrent = uid
                modelList.forEachIndexed { i, item -> modelList[i] = item.copy(isCurrent = item.uid == uid) }
                noteCanonicalRecentModel(backend, uid)
                chatItems.add(ChatItem.System(++itemSeq, stringsFor(lang).modelSwitchedForFmt.format(memberName, model.label.ifBlank { model.uid })))
                loadSessionConfigOptions(selectedMember)
            } else {
                // 单聊模式
                val sid = currentSession?.sessionId
                val result = requestModelSwitch(buildJsonObject {
                    put("model", model.uid)
                    if (!sid.isNullOrBlank()) put("sessionId", sid)
                })
                val m = result["model"]?.jsonObject
                if (m != null) {
                    val responseUid = m["uid"]?.jsonPrimitive?.content ?: model.uid
                    val uid = readbackModelUid(sid, responseUid, S)
                    val label = m["label"]?.jsonPrimitive?.content ?: ""
                    val cost = formatModelCost(S, m)
                    noteCanonicalRecentModel(backend, uid)
                    chatItems.add(ChatItem.System(++itemSeq, S.modelSwitched.format(uid, "$label $cost").trim()))
                    refreshCurrentModel()
                    if (sid != null) loadSessionConfigOptions(sid)
                }
            }
            showModelPicker = false
            modelFilter = ""
        } catch (e: Exception) {
            chatItems.add(ChatItem.Error(++itemSeq, S.modelSwitchError.format(e.message ?: "")))
        }
    }

    fun refreshModelList() {
        viewModelScope.launch {
            try {
                val sid = if (currentRoom != null) selectedMemberSession else currentSession?.sessionId
                val backend = sid?.let { roomMemberModels[it]?.second } ?: currentSession?.agent ?: "devin"
                val result = hubCall("model.refresh", buildJsonObject {
                    put("backend", backend)
                    if (!sid.isNullOrBlank()) put("sessionId", sid)
                })
                val current = result["current"]?.jsonPrimitive?.content ?: ""
                modelCurrent = current
                modelList.clear()
                val list = result["models"]?.jsonArray ?: emptyList()
                modelList.addAll(list.map { it.jsonObject.toModelInfo(current) })
            } catch (e: Exception) {
                val S = stringsFor(lang)
                chatItems.add(ChatItem.Error(++itemSeq, S.modelListError.format(e.message ?: "")))
            }
        }
    }

    private fun quickModelTarget(): Pair<String, String>? {
        val room = currentRoom
        if (room != null) {
            val sid = selectedMemberSession
                ?: roomMemberModels.keys.firstOrNull()
                ?: room.members.firstOrNull()?.first
                ?: return null
            val backend = roomMemberModels[sid]?.second
                ?: sessions.find { it.sessionId == sid }?.agent
                ?: "devin"
            return sid to backend
        }
        val session = currentSession ?: return null
        return session.sessionId to session.agent
    }

    fun quickModelTargetName(): String? {
        val room = currentRoom ?: return null
        val sid = quickModelTarget()?.first ?: return null
        return roomMemberModels[sid]?.first
            ?: room.members.firstOrNull { it.first == sid }?.second
            ?: sid
    }

    fun quickModelUid(): String {
        val room = currentRoom
        val target = quickModelTarget() ?: return modelCurrent
        return if (room != null) roomMemberModels[target.first]?.third ?: modelCurrent else modelCurrent
    }

    fun quickConfigSummary(): String = sessionConfigOptions
        .filter { it.id == "thought_level" || it.id == "speed" }
        .mapNotNull { opt ->
            val value = opt.currentValue.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            opt.options.firstOrNull { it.value == value }?.name ?: value
        }
        .joinToString(" · ")

    fun prepareQuickModelState() {
        viewModelScope.launch {
            if (!hub.isConnected) return@launch
            val target = quickModelTarget() ?: return@launch
            fetchSessionConfigOptions(target.first)
        }
    }

    private fun composeQuickModelUid(uid: String, level: String, speed: String?): String {
        val q = uid.lowercase()
        var composed = "$uid-$level"
        for (l in listOf("low", "medium", "high", "xhigh", "max")) {
            val suffix = "-$l"
            if (q.endsWith(suffix)) {
                composed = "${uid.dropLast(suffix.length)}-$level"
                break
            }
        }
        if (speed == "ultrafast") {
            val sfx = when {
                q.startsWith("swe-") -> "lightning"
                q.startsWith("claude-") -> "fast"
                else -> null
            }
            if (sfx != null) composed = "$composed-$sfx"
        }
        return composed
    }

    private fun resolveRecentModel(uid: String, rows: List<ModelInfo>): ModelInfo? {
        rows.firstOrNull { it.uid == uid }?.let { return it }
        val levels = listOf("low", "medium", "high", "xhigh", "max")
        return rows.firstOrNull { row ->
            levels.any { level ->
                composeQuickModelUid(row.uid, level, null) == uid ||
                    composeQuickModelUid(row.uid, level, "ultrafast") == uid
            }
        }
    }

    private fun quickModelMatches(rowUid: String, currentUid: String, level: String?, speed: String?): Boolean {
        if (rowUid == currentUid) return true
        if (level.isNullOrBlank()) return false
        return composeQuickModelUid(rowUid, level, speed) == currentUid
    }

    private suspend fun fetchModelChoices(backend: String, sessionId: String?) {
        val result = hubCall("model.list", buildJsonObject {
            put("backend", backend)
            if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
        })
        val current = result["current"]?.jsonPrimitive?.content ?: ""
        val list = result["models"]?.jsonArray ?: emptyList()
        modelList.clear()
        modelList.addAll(list.map { it.jsonObject.toModelInfo(current) })
        if (currentRoom != null && !sessionId.isNullOrBlank()) {
            roomMemberModels[sessionId]?.let {
                roomMemberModels[sessionId] = Triple(it.first, it.second, current)
            }
        } else {
            modelCurrent = current
        }
    }

    fun quickSwitchModel() {
        if (quickModelSwitching) return
        viewModelScope.launch {
            val target = quickModelTarget()
            if (target == null) {
                loadModelList()
                return@launch
            }
            quickModelSwitching = true
            try {
                val (targetSid, backend) = target
                fetchSessionConfigOptions(targetSid)
                fetchModelChoices(backend, targetSid)
                val rows = modelList.filter { it.backend == backend }
                val recents = recentUidsFor(backend)
                    .mapNotNull { uid -> resolveRecentModel(uid, rows) }
                    .distinctBy { it.uid }
                if (recents.size < 2) {
                    loadModelList()
                    return@launch
                }
                val currentUid = quickModelUid()
                val level = sessionConfigOptions.firstOrNull { it.id == "thought_level" }?.currentValue
                val speed = sessionConfigOptions.firstOrNull { it.id == "speed" }?.currentValue
                val currentIndex = recents.indexOfFirst { quickModelMatches(it.uid, currentUid, level, speed) }
                val next = if (currentIndex >= 0) {
                    recents[(currentIndex + 1) % recents.size]
                } else {
                    recents.firstOrNull { !quickModelMatches(it.uid, currentUid, level, speed) } ?: recents.first()
                }
                if (quickModelMatches(next.uid, currentUid, level, speed)) {
                    loadModelList()
                    return@launch
                }
                if (currentRoom != null) selectedMemberSession = targetSid
                performModelSwitch(next)
            } catch (e: Exception) {
                val S = stringsFor(lang)
                chatItems.add(ChatItem.Error(++itemSeq, S.modelSwitchError.format(e.message ?: "")))
            } finally {
                quickModelSwitching = false
            }
        }
    }

    private fun formatModelCost(S: Strings, model: JsonObject): String {
        val tier = model["costTier"]?.jsonPrimitive?.content ?: ""
        val summary = model["costSummary"]?.jsonPrimitive?.content
        val tierName = when (tier) {
            "Free" -> S.costTierFree
            "Low cost" -> S.costTierLow
            "Med cost" -> S.costTierMed
            "High cost" -> S.costTierHigh
            else -> tier
        }
        return if (summary.isNullOrBlank()) "($tierName)" else "($tierName · $summary)"
    }

    data class SlashCommand(val name: String, val description: String)

    val slashCommands: List<SlashCommand>
        get() {
            val S = stringsFor(lang)
            val local = listOf(
                SlashCommand("help", S.slashHelpHelp),
                SlashCommand("stop", S.slashHelpStop),
                SlashCommand("bypass", S.slashHelpBypass),
                SlashCommand("mode", S.slashHelpMode),
                SlashCommand("model", S.slashHelpModel),
                SlashCommand("new", S.slashHelpNew),
                SlashCommand("fusion", S.fusionDesc),
            )
            val skillCmds = skills.map { SlashCommand(it.name, it.description) }
            return local + skillCmds
        }

    private fun showSlashHelp() {
        val S = stringsFor(lang)
        chatItems.add(
            ChatItem.System(++itemSeq, 
                buildString {
                    appendLine(S.slashHelpTitle)
                    slashCommands.forEach { appendLine(it.description) }
                }.trim()
            )
        )
    }

    /** /new：单聊重置为继承配置的新会话、群聊克隆为全新上下文的房间；旧的归档保留可回溯 */
    private fun newChat() {
        val S = stringsFor(lang)
        val room = currentRoom
        val session = currentSession
        fun nextName(base: String, taken: Set<String>): String {
            val stem = base.replace(Regex("""\s*\(\d+\)\s*$"""), "")
            var n = 2
            var name = "$stem ($n)"
            while (name in taken) { n++; name = "$stem ($n)" }
            return name
        }
        when {
            room != null -> viewModelScope.launch {
                try {
                    // 先停在途编排与成员回合，避免旧房间归档后仍写入幽灵回合
                    if (flow != null) {
                        try {
                            hubCall("room.flow.cancel", buildJsonObject { put("roomId", room.roomId) })
                        } catch (_: Exception) {}
                    }
                    for ((sid, _) in room.members) {
                        if (busyIds.contains(sid)) {
                            try {
                                hubCall("session.cancel", buildJsonObject { put("sessionId", sid) })
                            } catch (_: Exception) {}
                        }
                    }
                    val result = hubCall("room.clone", buildJsonObject {
                        put("roomId", room.roomId)
                        put("newName", nextName(room.name, rooms.map { it.name }.toSet()))
                        put("fresh", true)
                    })
                    val newRoom = parseRoom(result["room"]!!.jsonObject)
                    rooms.add(newRoom)
                    // 预播种到新房间缓存：openRoom 协程内会清 chatItems，直插会被抹掉；
                    // 经 chatCache 载入的条目（正 id）在 dedupeTail 中存活，空历史时也必现
                    chatCache["room:${newRoom.roomId}"] =
                        listOf(ChatItem.System(++itemSeq, S.newChatDoneFmt.format(newRoom.name)))
                    openRoom(newRoom)
                    try {
                        hubCall("room.archive", buildJsonObject {
                            put("roomId", room.roomId)
                            put("archived", true)
                        })
                    } catch (_: Exception) {}
                    refreshAll()
                } catch (e: Exception) {
                    chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "failed"))
                }
            }
            session != null -> viewModelScope.launch {
                try {
                    // 先停在途回合，避免旧会话归档后仍写入幽灵回合
                    if (session.busy || busyIds.contains(session.sessionId)) {
                        try {
                            hubCall("session.cancel", buildJsonObject {
                                put("sessionId", session.sessionId)
                            })
                        } catch (_: Exception) {}
                    }
                    // session.clone fresh:true：新建空上下文会话并继承模型/config/persona，名字由服务端派生
                    val result = hubCall("session.clone", buildJsonObject {
                        put("sessionId", session.sessionId)
                        put("fresh", true)
                    })
                    val newSession = SessionInfo(
                        result["sessionId"]!!.jsonPrimitive.content,
                        session.cwd,
                        result["name"]?.jsonPrimitive?.content ?: session.name,
                        false,
                        result["agent"]?.jsonPrimitive?.content ?: session.agent,
                        result["address"]?.jsonPrimitive?.content ?: "",
                        result["connectionId"]?.jsonPrimitive?.content ?: session.connectionId,
                        result["roleId"]?.jsonPrimitive?.content ?: session.roleId,
                        stoppable = false,
                        caps = parseSessionCaps(result["caps"]),
                    )
                    sessions.add(newSession)
                    chatCache["session:${newSession.sessionId}"] =
                        listOf(ChatItem.System(++itemSeq, S.newChatDoneFmt.format(newSession.name)))
                    openChat(newSession)
                    try {
                        hubCall("session.archive", buildJsonObject {
                            put("sessionId", session.sessionId)
                            put("archived", true)
                        })
                    } catch (_: Exception) {}
                    refreshAll()
                } catch (e: Exception) {
                    chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "failed"))
                }
            }
        }
    }

    private fun handleSlashCommand(text: String): Boolean {
        if (!text.startsWith("/")) return false
        val parts = text.substring(1).trim().split("""\s+""".toRegex()).filter { it.isNotBlank() }
        val command = parts.firstOrNull() ?: return false
        val arg = parts.drop(1).joinToString(" ").ifBlank { null }
        when (command) {
            "help" -> showSlashHelp()
            "bypass" -> toggleBypass(arg)
            "stop" -> stopCurrent()
            "fusion" -> loadModelList("fusion")
            "new" -> newChat()
            "model", "models" -> if (arg.isNullOrBlank()) loadModelList() else return false
            else -> return false // 不匹配本地命令，透传给 agent（可能是 agent skill）
        }
        return true
    }

    fun connect(address: String, token: String, publicToken: String = "", name: String? = null) {
        PerfTrace.mark("swap.start", "addr=$address")
        val profile = Triple(address, token, publicToken)
        // 换绑：旧 profile 压槽保活（socket 不断），目标有槽则整槽回放
        val prevKey = currentProfile?.address
        if (prevKey != null && prevKey != address && connectionWanted) parkToSlot(prevKey)
        var restored = slots.remove(address)
        Log.i("agenthub", "connect to=$address prev=$prevKey slotReplay=${restored != null}")
        if (restored != null && prevKey == address) {
            restored.badgeJob?.cancel()
            restored.badgeSyncJob?.cancel()
            restored.client.disconnect()
            restored = null
        }
        // 无槽位时接管 service 后台链路 socket：已连则免握手直接激活（connect 内幂等分支）
        val adopted = if (restored == null && prevKey != address) HubService.takeLink(address) else null
        if (adopted != null) PerfTrace.mark("ws.adopt", "addr=$address connected=${adopted.isConnected}")
        // terminal 槽位：socket 作废（auth 失败等终态不会自愈）但快照保留——先回放 UI 再冷连追平
        val slotSocketDead = restored != null && (restored.client.state.terminal || restored.socketDied)
        val client = when {
            restored != null && !restored.client.state.terminal -> restored.client
            adopted != null -> adopted
            else -> HubClient(viewModelScope) { stringsFor(lang) }
        }
        if (restored != null && restored.client.state.terminal) restored.client.disconnect()
        hub = client
        // 连续重连失败（家里 gateway 关机等）→ 自动切到下一个 gateway 档案，避免失联
        if (publicToken.isNotBlank()) {
            client.onExhausted = {
                val gw = profiles.filter { it.publicToken.isNotBlank() }
                if (gw.size >= 2) {
                    val idx = gw.indexOfFirst { it.address == address }
                    val next = gw[(idx + 1) % gw.size]
                    if (next.address != address) {
                        GatewayResolver.clear(address, publicToken)
                        connect(next.address, next.token, next.publicToken, next.name)
                    }
                }
            }
        }
        resetConnection(clearSaved = savedHubConnection(getApplication()) != profile, disconnectHub = restored == null && adopted == null)
        deliveryOrigin = deliveryOriginFor(address, token, publicToken)
        delivery.select(deliveryOrigin)
        val epoch = profileEpoch
        connectionWanted = true
        currentProfile = ConnProfile(
            name ?: address.removePrefix("wss://").removePrefix("ws://")
                .substringBefore("/").substringBefore(":").substringBefore("?"),
            address, token, publicToken,
            profiles.find { it.address == address }?.hubIdentity.orEmpty(),
        )
        connecting = true
        connectError = null
        var openedOnce = restored != null
        wireActiveCallbacks(client, epoch)
        // 热链快车道：槽位 socket 连续无断（休眠期无事件缺口）——发件箱可即时绑定恢复，
        // 追平与水合全量降为后台；socketDied/新 socket 走常轨 gated 恢复
        var linkDegraded = false
        val fastPath = restored != null && !slotSocketDead && client.isConnected
        if (restored != null) {
            // 槽位回放：字段灌回 + 徽章下线 + detail 重订阅 + 恢复追平休眠窗口
            restored.badgeJob?.cancel()
            restored.badgeSyncJob?.cancel()
            restoreSlot(restored)
            if (::deliveryRecovery.isInitialized) deliveryRecovery.restoreAll(restored.recoveryWatermarks)
            PerfTrace.mark("swap.ready", "addr=$address slot=true")
            hubBadges.remove(address)
            connectionState = client.state
            if (fastPath) {
                // 热链即时绑定发件箱身份并抬门：发送正确性由 drain 时 server 端 validation 保证，
                // 不依赖缓存新鲜度；探针判劣会重新落闸走 gated 恢复
                adoptDeliveryInfo(buildJsonObject {
                    put("hubId", restored.deliveryHubId?.let { JsonPrimitive(it) } ?: JsonNull)
                    put("maxReplayAgeMs", restored.deliveryMaxAgeMs)
                    put("deliveryProtocol", restored.deliveryProtocol)
                    if (restored.chunkedAttachments) put("attachments", buildJsonObject { put("version", 1) })
                })
                deliveryReady = true
                PerfTrace.mark("send.ready", "addr=$address hot=true")
                delivery.resume()
            }
        }
        hubBadges.remove(address)
        connectResolveJob?.cancel()
        connectResolveJob = viewModelScope.launch {
            val url = buildWsUrl(address, token, publicToken)
            if (epoch != profileEpoch || !connectionWanted || hub !== client) return@launch
            client.connect(url, publicToken,
                onOpen = {
                    PerfTrace.mark("ws.open", "addr=$address")
                    if (epoch == profileEpoch && connectionWanted) {
                        connectionState = client.state
                        val generation = ++missionConnectionGeneration
                        collectActiveEvents(client, epoch, generation)
                        connecting = false
                        connectError = null
                        saveProfile(address, token, publicToken, name)
                        startHubService()
                        agentStatus = "connected"
                        viewModelScope.launch {
                            hubLocalOnly = runCatching {
                                hubCall("hub.connectInfo")["localOnly"]?.jsonPrimitive?.booleanOrNull == true
                            }.getOrDefault(false)
                        }
                        if (!openedOnce) screen = Screen.Sessions
                        openedOnce = true
                        subscribeScope()
                        startDeliveryRecovery(epoch, generation, fastPath = fastPath && !linkDegraded,
                            onLinkDegraded = { linkDegraded = true })
                    }
                },
                onFailure = { msg ->
                    if (epoch == profileEpoch) {
                        connecting = false
                        connectError = msg
                        if (hub.state.terminal) {
                            connectionWanted = false
                            agentStatus = "offline"
                            val reason = when (hub.state) {
                                HubConnectionState.AuthFailed -> "auth"
                                HubConnectionState.PolicyRejected -> "policy"
                                else -> "invalid_config"
                            }
                            prefs.edit().apply {
                                if (savedHubConnection(getApplication()) == profile) remove("last").remove("last_v2")
                                putString("background_stop_reason", reason)
                            }.apply()
                            getApplication<Application>().stopService(Intent(getApplication(), HubService::class.java))
                            refreshBackgroundStatus()
                        } else agentStatus = "reconnecting"
                    }
                })
        }
    }

    private fun currentConnection(epoch: Int, generation: Int) =
        epoch == profileEpoch && generation == missionConnectionGeneration && connectionWanted && hub.isConnected

    private fun adoptDeliveryInfo(info: JsonObject) {
        val id = (info["hubId"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull?.takeIf { it.isNotBlank() && it.length <= 256 }
        val maxAge = (info["maxReplayAgeMs"] as? JsonPrimitive)?.longOrNull ?: 24 * 3600_000L
        val protocol = if ((info["deliveryProtocol"] as? JsonPrimitive)?.intOrNull == 1 && id != null && maxAge > 0) 1 else 0
        if (deliveryHubId != null && deliveryHubId != id) {
            saveComposition()
            exitHistoryAnchor()
            currentRoom = null
            currentSession = null
            chatItems.clear()
            chatCache.clear()
            historyMoreCache.clear()
            historyPageCursors.clear()
            chatCacheKeys.clear()
            flowCache.clear()
            latestServerAt = 0
            latestServerAtAt = 0
            maxHistIdSeen = 0
            panelsCache.clear()
            scopeSeen.clear()
            deliveryRecovery.clear()
            recoveryResetBase.clear()
            flow = null
            quote = null
            helpReplyTo = null
            pendingAttachments.clear()
            currentArtifacts.clear()
            currentEvents.clear()
            blackboard.clear()
            missions.clear()
            pendingDecisions.clear()
            missionChecked = false
            missionSupported = false
            missionExecutionTarget = null
            screen = Screen.Sessions
        }
        deliveryHubId = id
        deliveryProtocol = protocol
        chunkedAttachments = (info["attachments"] as? JsonObject)?.get("version")?.jsonPrimitive?.intOrNull == 1
        deliveryMaxAgeMs = minOf(maxAge, 24 * 3600_000L)
        delivery.bind(id, protocol, deliveryMaxAgeMs)
        delivery.records.filter { currentDelivery(it) }.forEach { recordDelivery(it) }
    }

    /**
     * 恢复管线分两档：
     * - fastPath（热槽 socket 连续无断）：发送门已随回放抬起，1.5s 活性探针判劣即 forceReconnect 降级重走 gated；
     *   全量水合与 scope 追平纯后台化，不挡输入。
     * - 常轨：syncRefreshAll + scope 追平串行 gated，但水合 RPC 走 4s/5s 分层超时而非 30s 干等。
     */
    private fun startDeliveryRecovery(
        epoch: Int = profileEpoch,
        generation: Int = missionConnectionGeneration,
        fastPath: Boolean = false,
        onLinkDegraded: (() -> Unit)? = null,
    ) {
        val seq = ++warmupSeq
        if (!fastPath) deliveryReady = false
        recoveryJob?.cancel()
        recoveryJob = viewModelScope.launch {
            if (fastPath) {
                // 活性探针：黑洞 socket（半开 NAT/中继劣化）1.5s 内无应答即弃链重拨，不再 30s 干等
                launch {
                    val alive = runCatching {
                        hubCall("agent.info", timeoutMs = 1_500)
                        true
                    }.getOrDefault(false)
                    if (!alive && currentConnection(epoch, generation)) {
                        PerfTrace.mark("probe.fail", "addr=${currentProfile?.address}")
                        deliveryReady = false
                        onLinkDegraded?.invoke()
                        hub.forceReconnect()
                    } else if (alive) {
                        PerfTrace.mark("probe.ok", "addr=${currentProfile?.address}")
                    }
                }
                launch {
                    val ok = runCatching { syncRefreshAll(generation, epoch, ::adoptDeliveryInfo) }.getOrDefault(false)
                    if (!ok && currentConnection(epoch, generation)) {
                        delay(400)
                        runCatching { syncRefreshAll(generation, epoch, ::adoptDeliveryInfo, force = true) }
                    }
                }
                val key = scopeKey()
                if (key != null) launch { runCatching { recoverScope(key) } }
                openPendingAttention()
                historyLoading = false
                return@launch
            }
            // 预算耗尽不再恒 false 卡死：前 3 次快退避（250/500/750ms），之后 30s 退避持续重试——
            // gateway 抖动/中继重注册的长尾恢复无需用户重连即可自愈；连接换代即自然退出
            var attempt = 0
            while (currentConnection(epoch, generation) && seq == warmupSeq) {
                try {
                    if (!syncRefreshAll(generation, epoch, ::adoptDeliveryInfo)) error("recovery_snapshot_unavailable")
                    if (!currentConnection(epoch, generation) || seq != warmupSeq) return@launch
                    if (attempt == 0) PerfTrace.mark("swap.ready", "addr=${currentProfile?.address} slot=false sessions=${sessions.size} rooms=${rooms.size}")
                    val key = scopeKey()
                    if (key != null) {
                        val exists = if (key.startsWith("room:")) rooms.any { "room:${it.roomId}" == key }
                            else sessions.any { "session:${it.sessionId}" == key }
                        if (exists) recoverScope(key)
                        else {
                            saveComposition()
                            currentRoom = null
                            currentSession = null
                            anchorScopeKey = null
                            chatItems.clear()
                            pendingAttachments.clear()
                            quote = null
                            helpReplyTo = null
                            screen = Screen.Sessions
                        }
                    }
                    if (!currentConnection(epoch, generation) || seq != warmupSeq) return@launch
                    deliveryReady = true
                    PerfTrace.mark("send.ready", "addr=${currentProfile?.address} hot=false attempts=$attempt")
                    // 第三闸：recovery 直拷 delivery.error 同样按本连接在途记录过滤瞬态错误
                    deliveryError = if (delivery.error != null && delivery.error in setOf(
                            "context", "sync", "expired", "attachments", "unsupported") &&
                        delivery.records.none {
                            currentDelivery(it) && it.status in setOf("pending", "sending", "uncertain", "failed")
                        }) null else delivery.error
                    delivery.resume()
                    openPendingAttention()
                    historyLoading = false
                    return@launch
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    if (!currentConnection(epoch, generation) || seq != warmupSeq) return@launch
                    deliveryError = "sync"
                    delay(if (attempt < 2) 250L * (attempt + 1) else 30_000L)
                }
                attempt++
            }
        }
    }

    // ———— 多 hub 槽位换绑 ————
    /** 休眠 profile 徽章：attention/waitingFor/在线态摘要，不预渲染时间线 */
    data class HubBadge(var waitingFor: Int = 0, var pendingDecisions: Int = 0, var connected: Boolean = false)
    val hubBadges = mutableStateMapOf<String, HubBadge>()

    /** service 后台链路徽章（HubService.hubBadges 汇入）：覆盖未驻槽 profile */
    private val serviceBadges = mutableStateMapOf<String, LinkBadge>()

    /** 徽章合并访问器：slot 实连徽章优先（live connected），缺省回退 service 链路；
     *  活跃 profile 与"无信息"（无目标且离线）不出徽章——语义诚实。 */
    fun badgeFor(address: String): HubBadge? {
        hubBadges[address]?.let { return it }
        if (address == currentProfile?.address) return null
        val link = serviceBadges[address] ?: return null
        val waitingFor = link.targets.count { it.kind == "flow" }
        val pendingDecisions = link.targets.count { it.kind == "decision" }
        if (waitingFor == 0 && pendingDecisions == 0 && !link.connected) return null
        return HubBadge(waitingFor, pendingDecisions, link.connected)
    }

    /** 行点击入口：槽位换绑切换（socket 保活+快照回放，取代旧断连重连） */
    fun swapTo(p: ConnProfile) {
        if (currentProfile == p && (hub.isConnected || connectionState == HubConnectionState.Connecting)) return
        connect(p.address, p.token, p.publicToken, p.name)
    }

    /** 显式断开非活跃 profile 的保活链路（槽位+service 后台链路；活跃走 disconnect()） */
    fun disconnectLink(address: String) {
        if (address == currentProfile?.address) return
        dropSlot(address)
        HubService.dropLink(address)
    }

    /** 非活跃 profile 的状态快照 + 保活 client（降级 tier:"global"）。
     *  快照清单以 resetConnection 清空项为底稿，另收 hub 派生但未清项。 */
    private inner class HubSlot(val key: String, var client: HubClient) {
        var badgeJob: Job? = null
        var badgeSyncJob: Job? = null
        var badgeGen = 0
        val badgeWaiting = mutableSetOf<String>()
        val badgeDecisions = mutableSetOf<String>()
        var sessions = listOf<SessionInfo>()
        var rooms = listOf<RoomInfo>()
        var roles = listOf<RoleInfo>()
        var skills = listOf<SkillInfo>()
        var connections = listOf<ConnectionInfo>()
        var hubAgentTypes = listOf<String>()
        var scheduledTasks = listOf<ScheduledTask>()
        var taskLogs = listOf<TaskLog>()
        var roomMemories = listOf<MemoryEntry>()
        var chatItems = listOf<ChatItem>()
        var busyIds = listOf<String>()
        var currentSession: SessionInfo? = null
        var currentRoom: RoomInfo? = null
        var screen = Screen.Sessions
        var flow: FlowInfo? = null
        var quote: Pair<String, String>? = null
        var helpReplyTo: String? = null
        var fileRefToInsert: String? = null
        var currentArtifacts = listOf<ArtifactInfo>()
        var currentEvents = listOf<EventInfo>()
        var blackboard = listOf<BlackboardEntry>()
        var newArtifactCount = 0
        var newEventCount = 0
        var newBlackboardCount = 0
        var pendingAttachments = listOf<Attachment>()
        var missions = listOf<Mission>()
        var pendingDecisions = listOf<PendingDecision>()
        var missionSupported = false
        var missionChecked = false
        var missionLoading = false
        var missionError: String? = null
        var missionFocusId: String? = null
        var missionExecutionTarget: MissionExecutionTarget? = null
        var missionNavMessage: String? = null
        var decisionLoading = false
        var chatCache = mapOf<String, List<ChatItem>>()
        var chatCacheKeys = listOf<String>()
        var historyMoreCache = mapOf<String, Boolean>()
        var historyPageCursors = mapOf<String, Pair<Long, Long>>()
        var scopeSeen = mapOf<String, ScopeSeen>()
        var flowCache = mapOf<String, FlowInfo?>()
        var panelsCache = mapOf<String, ScopePanels>()
        var memberStatus = mapOf<String, String>()
        var sessionUsage = mapOf<String, ContextUsage>()
        var memberQuotas = mapOf<String, BackendQuota>()
        var roomMemberModels = mapOf<String, Triple<String, String, String>>()
        var roomMemberTypes = mapOf<String, String>()
        var roomMemberConns = mapOf<String, String>()
        var modelList = listOf<ModelInfo>()
        var modelCurrent = ""
        var backendQuota: BackendQuota? = null
        var sessionConfigOptions = listOf<SessionConfigOption>()
        var selectedMemberSession: String? = null
        var drafts = mapOf<String, String>()
        var attachmentDrafts = mapOf<String, List<Attachment>>()
        var quoteDrafts = mapOf<String, Pair<String, String>>()
        var replyDrafts = mapOf<String, String>()
        var processItems = mapOf<String, List<ChatItem>>()
        var processLoading = mapOf<String, Boolean>()
        var processUnavailable = mapOf<String, Boolean>()
        var processErrors = mapOf<String, String>()
        var processFetchSeq = mapOf<String, Long>()
        var processFetchFingerprints = mapOf<String, String>()
        var fileTreeRoots = listOf<FileTreeRoot>()
        var fileTreePath: String? = null
        var fileTreeRootPath: String? = null
        var fileTreeRootName: String? = null
        var fileTreeNodes = listOf<FileTreeNode>()
        var filePreview: FilePreview? = null
        var searchGroups = listOf<SearchGroup>()
        var searchResults = listOf<SearchHit>()
        var selectedSearchGroup: SearchGroup? = null
        var subscribedTaskIds = setOf<String>()
        var taskIdSubRoomId: String? = null
        var deliveryReady = false
        var socketDied = false
        var recoveryWatermarks = mapOf<String, DeliveryRecovery.Watermark>()
        var deliveryError: String? = null
        var deliveryOrigin = ""
        var deliveryHubId: String? = null
        var deliveryProtocol = 0
        var chunkedAttachments = false
        var deliveryMaxAgeMs = 24 * 3600_000L
        var deliveryFiles = mapOf<String, List<Attachment>>()
        var recoveryResetBase = mapOf<String, Set<ChatItem>>()
        var anchorScopeKey: String? = null
        var latestServerAt = 0L
        var latestServerAtAt = 0L
        var maxHistIdSeen = 0L
        var streamingTail: Pair<String, Long>? = null
        var pendingPromoteDraftSid: String? = null
        var pendingPromoteDraftFromSeq = -1L
        var pendingPromoteDraftFromHistoryId = 0L
        var ntfyTopic: String? = null
        var ntfyUrl = "https://ntfy.sh"
        var agentStatus = "offline"
        var hubLocalOnly = false
    }

    private val slots = mutableMapOf<String, HubSlot>()

    /** 活跃 client + 全部休眠 client：网络变化扇出目标（休眠链也需重连信号） */
    private fun allClients(): List<HubClient> = listOf(hub) + slots.values.map { it.client }

    /** 当前活跃态压槽：快照字段 + client 降级徽章模式（socket 保活，global 层订阅） */
    private fun parkToSlot(key: String) {
        saveComposition()
        flushStreamChunks()
        val parked = hub
        Log.i("agenthub", "parkToSlot $key items=${chatItems.size} connected=${parked.isConnected}")
        val slot = slots.getOrPut(key) { HubSlot(key, parked) }
        slot.client = parked
        slot.sessions = sessions.toList()
        slot.rooms = rooms.toList()
        slot.roles = roles.toList()
        slot.skills = skills.toList()
        slot.connections = connections.toList()
        slot.hubAgentTypes = hubAgentTypes.toList()
        slot.scheduledTasks = scheduledTasks.toList()
        slot.taskLogs = taskLogs.toList()
        slot.roomMemories = roomMemories.toList()
        slot.chatItems = chatItems.toList()
        slot.busyIds = busyIds.toList()
        slot.currentSession = currentSession
        slot.currentRoom = currentRoom
        slot.screen = screen
        slot.flow = flow
        slot.quote = quote
        slot.helpReplyTo = helpReplyTo
        slot.fileRefToInsert = fileRefToInsert
        slot.currentArtifacts = currentArtifacts.toList()
        slot.currentEvents = currentEvents.toList()
        slot.blackboard = blackboard.toList()
        slot.newArtifactCount = newArtifactCount
        slot.newEventCount = newEventCount
        slot.newBlackboardCount = newBlackboardCount
        slot.pendingAttachments = pendingAttachments.toList()
        slot.missions = missions.toList()
        slot.pendingDecisions = pendingDecisions.toList()
        slot.missionSupported = missionSupported
        slot.missionChecked = missionChecked
        slot.missionLoading = missionLoading
        slot.missionError = missionError
        slot.missionFocusId = missionFocusId
        slot.missionExecutionTarget = missionExecutionTarget
        slot.missionNavMessage = missionNavMessage
        slot.decisionLoading = decisionLoading
        slot.chatCache = chatCache.toMap()
        slot.chatCacheKeys = chatCacheKeys.toList()
        slot.historyMoreCache = historyMoreCache.toMap()
        slot.historyPageCursors = historyPageCursors.toMap()
        slot.scopeSeen = scopeSeen.toMap()
        slot.flowCache = flowCache.toMap()
        slot.panelsCache = panelsCache.toMap()
        slot.memberStatus = memberStatus.toMap()
        slot.sessionUsage = sessionUsage.toMap()
        slot.memberQuotas = memberQuotas.toMap()
        slot.roomMemberModels = roomMemberModels.toMap()
        slot.roomMemberTypes = roomMemberTypes.toMap()
        slot.roomMemberConns = roomMemberConns.toMap()
        slot.modelList = modelList.toList()
        slot.modelCurrent = modelCurrent
        slot.backendQuota = backendQuota
        slot.sessionConfigOptions = sessionConfigOptions.toList()
        slot.selectedMemberSession = selectedMemberSession
        slot.drafts = drafts.toMap()
        slot.attachmentDrafts = attachmentDrafts.toMap()
        slot.quoteDrafts = quoteDrafts.toMap()
        slot.replyDrafts = replyDrafts.toMap()
        slot.processItems = processItems.toMap()
        slot.processLoading = processLoading.toMap()
        slot.processUnavailable = processUnavailable.toMap()
        slot.processErrors = processErrors.toMap()
        slot.processFetchSeq = processFetchSeq.toMap()
        slot.processFetchFingerprints = processFetchFingerprints.toMap()
        slot.fileTreeRoots = fileTreeRoots
        slot.fileTreePath = fileTreePath
        slot.fileTreeRootPath = fileTreeRootPath
        slot.fileTreeRootName = fileTreeRootName
        slot.fileTreeNodes = fileTreeNodes.toList()
        slot.filePreview = filePreview
        slot.searchGroups = searchGroups.toList()
        slot.searchResults = searchResults.toList()
        slot.selectedSearchGroup = selectedSearchGroup
        slot.subscribedTaskIds = subscribedTaskIds.toSet()
        slot.taskIdSubRoomId = taskIdSubRoomId
        slot.deliveryReady = deliveryReady
        slot.deliveryError = deliveryError
        slot.deliveryOrigin = deliveryOrigin
        slot.deliveryHubId = deliveryHubId
        slot.deliveryProtocol = deliveryProtocol
        slot.chunkedAttachments = chunkedAttachments
        slot.deliveryMaxAgeMs = deliveryMaxAgeMs
        slot.deliveryFiles = deliveryFiles.toMap()
        slot.recoveryWatermarks = if (::deliveryRecovery.isInitialized) deliveryRecovery.snapshotAll() else emptyMap()
        slot.recoveryResetBase = recoveryResetBase.toMap()
        slot.anchorScopeKey = anchorScopeKey
        slot.latestServerAt = latestServerAt
        slot.latestServerAtAt = latestServerAtAt
        slot.maxHistIdSeen = maxHistIdSeen
        slot.streamingTail = streamingTail
        slot.pendingPromoteDraftSid = pendingPromoteDraftSid
        slot.pendingPromoteDraftFromSeq = pendingPromoteDraftFromSeq
        slot.pendingPromoteDraftFromHistoryId = pendingPromoteDraftFromHistoryId
        slot.ntfyTopic = ntfyTopic
        slot.ntfyUrl = ntfyUrl
        slot.agentStatus = agentStatus
        slot.hubLocalOnly = hubLocalOnly
        // 活跃侧写者全部停掉，防旧 hub 协程污染新槽
        eventJob?.cancel(); eventJob = null
        recoveryJob?.cancel()
        tailRecoverJob?.cancel()
        searchJob?.cancel()
        streamFlushJob?.cancel()
        processFetchJobs.values.forEach { it.cancel() }
        processFetchJobs.clear()
        // 降级：socket 保活，改订 global 层，事件只进徽章
        slot.socketDied = !parked.isConnected
        val badge = HubBadge(connected = parked.isConnected)
        badge.waitingFor = slot.badgeWaiting.size
        badge.pendingDecisions = slot.badgeDecisions.size
        hubBadges[key] = badge
        parked.onStateChanged = { s ->
            if (slots[key]?.client === parked) {
                badge.connected = s == HubConnectionState.Connected
                if (s == HubConnectionState.Connected) {
                    slot.badgeGen++
                    val gen = slot.badgeGen
                    slot.badgeSyncJob = viewModelScope.launch {
                        runCatching { parked.call("client.subscribe", buildJsonObject { put("tier", "global") }) }
                        syncSlotBadge(key, slot, parked, badge, gen)
                    }
                }
            }
        }
        parked.onClosed = {
            badge.connected = false
            slot.socketDied = true
        }
        slot.badgeJob = viewModelScope.launch {
            parked.events.collect { obj ->
                if (slots[key]?.client !== parked) return@collect
                runCatching { slotBadgeEvent(key, slot, obj, badge) }
            }
        }
        slot.badgeGen++
        val gen = slot.badgeGen
        slot.badgeSyncJob = viewModelScope.launch {
            runCatching { parked.call("client.subscribe", buildJsonObject { put("tier", "global") }) }
            syncSlotBadge(key, slot, parked, badge, gen)
        }
    }

    /** 徽章数据回填：decision.list 待决 + room.list→room.flow waitingFor */
    private suspend fun syncSlotBadge(key: String, slot: HubSlot, client: HubClient, badge: HubBadge, gen: Int) {
        fun valid() = slots[key] === slot && slot.badgeGen == gen && client.isConnected
        try {
            val decisions = client.call("decision.list")["decisions"] as? JsonArray
            if (!valid()) return
            decisions?.forEach { v ->
                val o = v.jsonObject
                val did = o["decisionId"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                if (o["status"]?.jsonPrimitive?.contentOrNull == "pending") slot.badgeDecisions.add(did)
                else slot.badgeDecisions.remove(did)
            }
            val roomsArr = client.call("room.list")["rooms"] as? JsonArray
            if (!valid()) return
            roomsArr?.forEach { v ->
                val rid = v.jsonObject["roomId"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                val flowResp = runCatching {
                    client.call("room.flow", buildJsonObject { put("roomId", rid) })
                }.getOrNull() ?: return@forEach
                if (!valid()) return
                val waiting = (flowResp["flow"] as? JsonObject)
                    ?.get("waitingFor")?.takeIf { it !is JsonNull } != null
                if (waiting) slot.badgeWaiting.add(rid) else slot.badgeWaiting.remove(rid)
            }
            if (!valid()) return
            badge.waitingFor = slot.badgeWaiting.size
            badge.pendingDecisions = slot.badgeDecisions.size
            badge.connected = client.isConnected
        } catch (_: Exception) { }
    }

    /** 休眠 client 的 global 事件 → 徽章（绝不触活跃态） */
    private fun slotBadgeEvent(key: String, slot: HubSlot, obj: JsonObject, badge: HubBadge) {
        val m = obj["method"]?.jsonPrimitive?.contentOrNull
        if (m == "room.flowUpdate" || m == "decision.update")
            Log.i("agenthub", "slotBadgeEvent $key $m waiting=${badge.waitingFor} decisions=${badge.pendingDecisions}")
        when (obj["method"]?.jsonPrimitive?.contentOrNull) {
            "room.flowUpdate" -> {
                val p = obj["params"]?.jsonObject ?: return
                val rid = p["roomId"]?.jsonPrimitive?.contentOrNull ?: return
                val waiting = (p["flow"] as? JsonObject)
                    ?.get("waitingFor")?.takeIf { it !is JsonNull } != null
                if (waiting) slot.badgeWaiting.add(rid) else slot.badgeWaiting.remove(rid)
                badge.waitingFor = slot.badgeWaiting.size
            }
            "decision.update" -> {
                val entry = obj["params"]?.jsonObject?.get("entry")?.jsonObject ?: return
                val meta = runCatching {
                    Json.parseToJsonElement(entry["text"]!!.jsonPrimitive.content).jsonObject
                }.getOrNull() ?: return
                val did = meta["decisionId"]?.jsonPrimitive?.contentOrNull ?: return
                if (meta["status"]?.jsonPrimitive?.contentOrNull == "pending") slot.badgeDecisions.add(did)
                else slot.badgeDecisions.remove(did)
                badge.pendingDecisions = slot.badgeDecisions.size
            }
        }
    }

    /** 槽位整槽回放：字段灌回（免重载），恢复机件由调用方重挂 */
    private fun restoreSlot(slot: HubSlot) {
        Log.i("agenthub", "restoreSlot ${slot.key} items=${slot.chatItems.size} rooms=${slot.rooms.size} connected=${slot.client.isConnected}")
        sessions.addAll(slot.sessions)
        rooms.addAll(slot.rooms)
        roles.addAll(slot.roles)
        skills.addAll(slot.skills)
        connections.addAll(slot.connections)
        hubAgentTypes.addAll(slot.hubAgentTypes)
        scheduledTasks.addAll(slot.scheduledTasks)
        taskLogs.addAll(slot.taskLogs)
        roomMemories.addAll(slot.roomMemories)
        chatItems.addAll(slot.chatItems)
        busyIds.addAll(slot.busyIds)
        currentSession = slot.currentSession
        currentRoom = slot.currentRoom
        screen = slot.screen
        flow = slot.flow
        quote = slot.quote
        helpReplyTo = slot.helpReplyTo
        fileRefToInsert = slot.fileRefToInsert
        currentArtifacts.addAll(slot.currentArtifacts)
        currentEvents.addAll(slot.currentEvents)
        blackboard.addAll(slot.blackboard)
        newArtifactCount = slot.newArtifactCount
        newEventCount = slot.newEventCount
        newBlackboardCount = slot.newBlackboardCount
        pendingAttachments.addAll(slot.pendingAttachments)
        missions.addAll(slot.missions)
        pendingDecisions.addAll(slot.pendingDecisions)
        missionSupported = slot.missionSupported
        missionChecked = slot.missionChecked
        missionLoading = slot.missionLoading
        missionError = slot.missionError
        missionFocusId = slot.missionFocusId
        missionExecutionTarget = slot.missionExecutionTarget
        missionNavMessage = slot.missionNavMessage
        decisionLoading = slot.decisionLoading
        chatCache.putAll(slot.chatCache)
        chatCacheKeys.addAll(slot.chatCacheKeys)
        historyMoreCache.putAll(slot.historyMoreCache)
        historyPageCursors.putAll(slot.historyPageCursors)
        scopeSeen.putAll(slot.scopeSeen)
        flowCache.putAll(slot.flowCache)
        panelsCache.putAll(slot.panelsCache)
        memberStatus.putAll(slot.memberStatus)
        sessionUsage.putAll(slot.sessionUsage)
        memberQuotas.putAll(slot.memberQuotas)
        roomMemberModels.putAll(slot.roomMemberModels)
        roomMemberTypes.putAll(slot.roomMemberTypes)
        roomMemberConns.putAll(slot.roomMemberConns)
        modelList.addAll(slot.modelList)
        modelCurrent = slot.modelCurrent
        backendQuota = slot.backendQuota
        sessionConfigOptions.addAll(slot.sessionConfigOptions)
        selectedMemberSession = slot.selectedMemberSession
        drafts.putAll(slot.drafts)
        attachmentDrafts.putAll(slot.attachmentDrafts)
        quoteDrafts.putAll(slot.quoteDrafts)
        replyDrafts.putAll(slot.replyDrafts)
        processItems.putAll(slot.processItems)
        processLoading.putAll(slot.processLoading)
        processUnavailable.putAll(slot.processUnavailable)
        processErrors.putAll(slot.processErrors)
        processFetchSeq.putAll(slot.processFetchSeq)
        processFetchFingerprints.putAll(slot.processFetchFingerprints)
        fileTreeRoots = slot.fileTreeRoots
        fileTreePath = slot.fileTreePath
        fileTreeRootPath = slot.fileTreeRootPath
        fileTreeRootName = slot.fileTreeRootName
        fileTreeNodes.addAll(slot.fileTreeNodes)
        filePreview = slot.filePreview
        searchGroups.addAll(slot.searchGroups)
        searchResults.addAll(slot.searchResults)
        selectedSearchGroup = slot.selectedSearchGroup
        subscribedTaskIds.addAll(slot.subscribedTaskIds)
        taskIdSubRoomId = slot.taskIdSubRoomId
        deliveryReady = slot.deliveryReady
        deliveryError = slot.deliveryError
        deliveryHubId = slot.deliveryHubId
        deliveryProtocol = slot.deliveryProtocol
        chunkedAttachments = slot.chunkedAttachments
        deliveryMaxAgeMs = slot.deliveryMaxAgeMs
        deliveryFiles.putAll(slot.deliveryFiles)
        recoveryResetBase.putAll(slot.recoveryResetBase)
        anchorScopeKey = slot.anchorScopeKey
        latestServerAt = slot.latestServerAt
        latestServerAtAt = slot.latestServerAtAt
        maxHistIdSeen = slot.maxHistIdSeen
        streamingTail = slot.streamingTail
        pendingPromoteDraftSid = slot.pendingPromoteDraftSid
        pendingPromoteDraftFromSeq = slot.pendingPromoteDraftFromSeq
        pendingPromoteDraftFromHistoryId = slot.pendingPromoteDraftFromHistoryId
        ntfyTopic = slot.ntfyTopic
        ntfyUrl = slot.ntfyUrl
        agentStatus = slot.agentStatus
        hubLocalOnly = slot.hubLocalOnly
    }

    /** 活跃 client 状态/断开回调（connect 前即挂，Connecting 态可见） */
    private fun wireActiveCallbacks(client: HubClient, epoch: Int) {
        client.onStateChanged = { state -> if (epoch == profileEpoch) connectionState = state }
        client.onClosed = {
            if (epoch == profileEpoch) {
                flushStreamChunks()
                deliveryReady = false
                delivery.pause()
                missionConnectionGeneration++
                historyLoading = false
                recoveryJob?.cancel()
                eventJob?.cancel()
                eventJob = null
                connecting = false
                sessionCompactions.clear()
                agentStatus = if (connectionWanted) "reconnecting" else "offline"
            }
        }
    }

    /** 活跃 client 事件收集（onOpen / 槽位回放时挂） */
    private fun collectActiveEvents(client: HubClient, epoch: Int, generation: Int) {
        eventJob?.cancel()
        eventJob = viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            client.events.collect {
                if (!currentConnection(epoch, generation)) return@collect
                try {
                    handleEvent(it)
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    Log.w("agenthub", "handleEvent dropped", e)
                }
            }
        }
    }

    /** 断开并回收某 profile 的槽位（profile 删除/显式断开时才调用） */
    private fun dropSlot(key: String) {
        slots.remove(key)?.let {
            it.badgeJob?.cancel()
            it.badgeSyncJob?.cancel()
            it.client.disconnect()
        }
        hubBadges.remove(key)
    }

    private fun dropAllSlots() {
        slots.keys.toList().forEach { dropSlot(it) }
    }

    fun disconnect() {
        dropAllSlots()
        resetConnection(clearSaved = true)
    }

    private fun resetConnection(clearSaved: Boolean, disconnectHub: Boolean = true) {
        saveComposition()
        if (::delivery.isInitialized) delivery.select(null)
        if (::deliveryRecovery.isInitialized) deliveryRecovery.clear()
        deliveryReady = false
        deliveryOrigin = ""
        deliveryHubId = null
        deliveryProtocol = 0
        chunkedAttachments = false
        subscribedRoomId = null
        subscribedTaskIds.clear()
        taskIdSubRoomId = null
        anchorScopeKey = null
        recoveryResetBase.clear()
        inflightRecoveries.clear()
        lastFullSyncAt = 0L
        syncInflight = null
        profileEpoch++
        missionConnectionGeneration++
        connectionWanted = false
        recoveryJob?.cancel()
        connectResolveJob?.cancel()
        connectResolveJob = null
        eventJob?.cancel()
        eventJob = null
        if (disconnectHub) hub.disconnect()
        if (clearSaved) {
            prefs.edit().remove("last").remove("last_v2").remove("background_stop_reason").apply()
            val app = getApplication<Application>()
            app.stopService(Intent(app, HubService::class.java))
        }
        connectionState = HubConnectionState.Disconnected
        refreshBackgroundStatus()
        sessions.clear()
        rooms.clear()
        roles.clear()
        skills.clear()
        connections.clear()
        chatItems.clear()
        busyIds.clear()
        busyRevision.clear()
        currentSession = null
        currentRoom = null
        helpReplyTo = null
        currentArtifacts.clear()
        currentEvents.clear()
        blackboard.clear()
        flow = null
        quote = null
        pendingAttachments.clear()
        fileRefToInsert = null
        chatCache.clear()
        historyMoreCache.clear()
        historyPageCursors.clear()
        chatCacheKeys.clear()
        scopeSeen.clear()
        flowCache.clear()
        panelsCache.clear()
        connecting = false
        connectError = null
        agentStatus = "offline"
        hubLocalOnly = false
        currentProfile = null
        missions.clear()
        missionSupported = false
        missionChecked = false
        missionLoading = false
        missionError = null
        missionFocusId = null
        missionExecutionTarget = null
        missionNavMessage = null
        roomOpenSeq++
        missionListSeq++
        decisionListSeq++
        pendingDecisions.clear()
        decisionLoading = false
        screen = Screen.Sessions
    }

    fun refreshAll() {
        viewModelScope.launch {
            if (syncRefreshAll()) {
                if (deliveryReady) delivery.resume()
            }
        }
    }

    /** IFC：门控错误（private 读/未授权写）映射为用户可读"待批准"提示 */
    private fun ifcHint(msg: String): String =
        if (msg.contains("is private") || msg.contains("ifcAuthorized"))
            "${stringsFor(lang).ifcPendingApproval}: $msg" else msg

    internal fun attentionCurrent(target: AttentionTarget) =
        target.extras["navOrigin"] == deliveryOrigin && target.extras["navHubId"] == deliveryHubId

    fun openAttentionTarget(extras: Map<String, String>) {
        // ntfy 深链只带 navRoomId/navMissionId：补齐当前连接身份（仍不匹配才 wrong_connection）
        val enriched = extras.toMutableMap()
        if (enriched["navOrigin"].isNullOrBlank()) enriched["navOrigin"] = deliveryOrigin
        if (enriched["navHubId"].isNullOrBlank()) deliveryHubId?.let { enriched["navHubId"] = it }
        if (enriched["navOrigin"].isNullOrBlank() || enriched["navHubId"].isNullOrBlank()) {
            attentionNavError = "wrong_connection"
            return
        }
        pendingAttention = enriched
        openPendingAttention()
    }

    fun dismissAttentionNavigation() {
        pendingAttention = null
        attentionNavError = null
    }

    private fun openPendingAttention() {
        val target = pendingAttention ?: return
        if (!deliveryReady) return
        if (target["navOrigin"] != deliveryOrigin || target["navHubId"] != deliveryHubId) {
            attentionNavError = "wrong_connection"
            return
        }
        pendingAttention = null
        attentionNavError = null
        attentionRequestId = null
        // 处理后本地销记：导航成功即从徽标移除该待办（仍真实待办的会在下次 reconcile 补回）
        val navKeys = listOf("navRoomId", "navFlowId", "navTaskId", "navHelpId", "navDecisionId", "navRequestId", "navBatchKey", "navMissionId")
        attentionItems.removeAll { t -> navKeys.all { k -> (target[k] ?: "") == (t.extras[k] ?: "") } }
        val roomId = target["navRoomId"]
        val anchor = target["navAt"]?.toLongOrNull()?.takeIf { it > 0 }
        val request = target["navRequestId"]
        if (roomId != null) {
            val room = rooms.find { it.roomId == roomId }
            if (room == null) { attentionNavError = "gone"; return }
            val navMission = target["navMissionId"]
            openRoom(room, anchorAt = if (target["navDecisionId"] != null || navMission != null) anchor else null, readOnly = true) {
                // 工单锚卡定位：锚条目缺失（旧工单/深历史未加载）时静默开房容错
                attentionMissionId = navMission
                missionExecutionTarget = if (target["navFlowId"] == null) null else MissionExecutionTarget(
                    missionId = "", roomId = roomId, flowId = target["navFlowId"], taskId = target["navTaskId"],
                    dispatchedAt = target["navDispatchedAt"]?.toLongOrNull()?.takeIf { it > 0 }, nonce = System.nanoTime(),
                )
                attentionRequestId = request
                target["navHelpId"]?.let { help ->
                    if (flow?.flowId != target["navFlowId"] || (flow?.clarificationId != help &&
                            flow?.tasks?.none { it.waitingHelpId == help && it.waitingFor == "user" } != false)) {
                        attentionNavError = "gone"
                    }
                }
                val batch = target["navBatchKey"]?.toLongOrNull()
                val taskBatch = target["navDispatchedAt"]?.toLongOrNull()?.takeIf { it > 0 }
                if (target["navFlowId"] != null && (flow?.flowId != target["navFlowId"] ||
                    (batch != null && (flow?.tasks?.maxOfOrNull { it.dispatchedAt } ?: 0) != batch) ||
                    (taskBatch != null && flow?.tasks?.find { it.id == target["navTaskId"] }?.dispatchedAt != taskBatch))) {
                    attentionNavError = "gone"
                }
            }
        } else {
            val session = sessions.find { it.sessionId == target["navSessionId"] }
            if (session == null) { attentionNavError = "gone"; return }
            openChat(session, anchorAt = anchor, readOnly = true) { attentionRequestId = request }
        }
    }

    /** 列表增量合并：按 key 对齐 incoming 顺序——未变项保持原实例零写回（不触发重组），
     *  变更项原位替换，乱序项移动，消失项删除。避免 clear+addAll 整表重灌的闪烁与滚动跳动。 */
    private fun <T, K> diffMergeList(list: MutableList<T>, incoming: List<T>, key: (T) -> K) {
        if (list == incoming) return
        val incomingKeys = incoming.mapTo(HashSet()) { key(it) }
        list.removeAll { key(it) !in incomingKeys }
        var i = 0
        while (i < incoming.size) {
            val want = incoming[i]
            if (i < list.size && key(list[i]) == key(want)) {
                if (list[i] != want) list[i] = want
                i++
                continue
            }
            val found = list.indexOfFirst { key(it) == key(want) }
            if (found > i) {
                val moved = list.removeAt(found)
                list.add(i, if (moved == want) moved else want)
            } else {
                list.add(i, want)
            }
            i++
        }
        while (list.size > incoming.size) list.removeAt(list.size - 1)
    }

    /** in-flight 单飞 + 新鲜度窗口：切 hub+进房典型路径不再并发重复 2-3 遍全量刷新 */
    private var syncInflight: Deferred<Boolean>? = null
    private var syncInflightKey = -1 to -1
    private var lastFullSyncAt = 0L

    private suspend fun syncRefreshAll(
        generation: Int = missionConnectionGeneration,
        epoch: Int = profileEpoch,
        onInfo: (JsonObject) -> Unit = {},
        force: Boolean = false,
    ): Boolean {
        val inflight = syncInflight
        if (inflight != null && inflight.isActive && syncInflightKey == (generation to epoch)) return inflight.await()
        if (!force && lastFullSyncAt > 0 && System.currentTimeMillis() - lastFullSyncAt < 10_000) return true
        val job = viewModelScope.async { runSyncRefreshAll(generation, epoch, onInfo) }
        syncInflight = job
        syncInflightKey = generation to epoch
        try {
            val result = job.await()
            if (result) lastFullSyncAt = System.currentTimeMillis()
            return result
        } finally {
            if (syncInflight === job) syncInflight = null
        }
    }

    private suspend fun runSyncRefreshAll(
        generation: Int = missionConnectionGeneration,
        epoch: Int = profileEpoch,
        onInfo: (JsonObject) -> Unit = {},
    ): Boolean = coroutineScope {
        fun valid() = currentConnection(epoch, generation)
        if (!valid()) return@coroutineScope false
        val infoReq = async { runCatching { hydrateCall("agent.info") } }
        val connReq = async { runCatching { hydrateCall("connection.list") } }
        try {
            val info = infoReq.await().getOrThrow()
            if (!valid()) return@coroutineScope false
            onInfo(info)
            val ntfy = info["ntfy"] as? JsonObject
            ntfyTopic = ntfy?.get("topic")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: info["hubId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { "agenthub-$it" }
            ntfyUrl = ntfy?.get("url")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "https://ntfy.sh"
            val agents = info["agents"] as? JsonArray ?: JsonArray(emptyList())
            hubAgentTypes.clear()
            agents.forEach { hubAgentTypes.add(it.jsonPrimitive.content) }
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            return@coroutineScope false
        }
        try {
            val cResult = connReq.await().getOrThrow()
            if (!valid()) return@coroutineScope false
            val cList = cResult["connections"]?.jsonArray ?: JsonArray(emptyList())
                PerfTrace.mark("sync.info", "conns=${cList.size}")
            diffMergeList(connections, cList.map { c ->
                    val o = c.jsonObject
                    ConnectionInfo(
                        o["id"]!!.jsonPrimitive.content,
                        o["name"]!!.jsonPrimitive.content,
                        o["agent"]!!.jsonPrimitive.content,
                        o["token"]?.jsonPrimitive?.content ?: "",
                        o["address"]?.jsonPrimitive?.content ?: "",
                        o["cwd"]?.jsonPrimitive?.content ?: "",
                        o["online"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                        o["local"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                    )
                }) { it.id }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        if (!valid()) return@coroutineScope false
        var sessionsReady = false
        var roomsReady = false
        var tasksReady = false
        var missionsReady = false
        var decisionsReady = false
        val jobs = listOf(
        async {
            try {
                val busyRequest = ++busySeq
                val result = hydrateCall("session.list")
                if (!valid()) return@async
                val list = result["sessions"]?.jsonArray ?: return@async
                val parsed = ArrayList<SessionInfo>(list.size)
                for (s in list) {
                    val o = s.jsonObject
                    parsed.add(
                        SessionInfo(
                            o["sessionId"]!!.jsonPrimitive.content,
                            o["cwd"]!!.jsonPrimitive.content,
                            o["name"]!!.jsonPrimitive.content,
                            o["busy"]!!.jsonPrimitive.content.toBoolean(),
                            o["agent"]?.jsonPrimitive?.content ?: "devin",
                            o["address"]?.jsonPrimitive?.content ?: "",
                            o["connectionId"]?.jsonPrimitive?.content,
                            o["roleId"]?.jsonPrimitive?.content,
                            o["offline"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                            o["archived"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                            o["stoppable"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                            backendType = o["backendType"]?.jsonPrimitive?.content,
                            caps = parseSessionCaps(o["caps"]),
                        )
                    )
                    parseReportedQuota(o["quota"])?.let { memberQuotas[o["sessionId"]!!.jsonPrimitive.content] = it }
                }
                // memberQuotas 键空间混用 sessionId/connectionId（member.quota 事件双键写入）：
                // 按两者全集 retain（含暂无 session 的存活连接），剔除孤儿键不误删连接级键
                val quotaLiveIds = HashSet<String>()
                parsed.forEach { quotaLiveIds.add(it.sessionId); it.connectionId?.let(quotaLiveIds::add) }
                connections.forEach { quotaLiveIds.add(it.id) }
                memberQuotas.keys.removeAll { it !in quotaLiveIds }
                diffMergeList(sessions, parsed) { it.sessionId }
                syncBusyIdsFromList(sessions, busyRequest)
                sessionsReady = true
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        },
        async {
            try {
                val result = hydrateCall("role.list")
                if (!valid()) return@async
                val list = result["roles"]?.jsonArray ?: return@async
                diffMergeList(roles, list.map { r ->
                    val o = r.jsonObject
                    RoleInfo(
                        o["id"]!!.jsonPrimitive.content,
                        o["name"]!!.jsonPrimitive.content,
                        o["persona"]!!.jsonPrimitive.content,
                        o["cwd"]?.jsonPrimitive?.content,
                        o["agent"]?.jsonPrimitive?.content,
                        o["address"]?.jsonPrimitive?.content,
                        o["connectionId"]?.jsonPrimitive?.content,
                        o["builtin"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                    )
                }) { it.id }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        },
        async {
            try {
                val connId = connections.firstOrNull()?.id
                val result = if (connId != null) hydrateCall("skill.list", buildJsonObject { put("connectionId", connId) }) else hydrateCall("skill.list")
                if (!valid()) return@async
                val list = result["skills"]?.jsonArray ?: return@async
                diffMergeList(skills, list.map { s ->
                    val o = s.jsonObject
                    SkillInfo(
                        o["name"]?.jsonPrimitive?.content ?: "",
                        o["description"]?.jsonPrimitive?.content ?: "",
                        o["location"]?.jsonPrimitive?.content ?: "",
                        o["scope"]?.jsonPrimitive?.content ?: "user",
                    )
                }) { it.name }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        },
        async {
            try {
                val result = hydrateCall("room.list")
                if (!valid()) return@async
                val list = result["rooms"]?.jsonArray ?: return@async
                diffMergeList(rooms, list.map { parseRoom(it.jsonObject) }) { it.roomId }
                currentRoom?.let { cur -> rooms.find { it.roomId == cur.roomId }?.let { currentRoom = it } }
                roomsReady = true
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        },
        async {
            try {
                val result = hydrateCall("task.list")
                if (!valid()) return@async
                val list = result["tasks"]?.jsonArray ?: return@async
                diffMergeList(scheduledTasks, list.map { parseTask(it.jsonObject) }) { it.id }
                tasksReady = true
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            }
        },
        async {
            missionsReady = valid() && syncRefreshMissions()
        },
        async {
            decisionsReady = valid() && syncRefreshDecisions()
        },
        )
        jobs.awaitAll()
        PerfTrace.mark("sync.lists", "sessions=$sessionsReady rooms=$roomsReady")
        val done = valid() && sessionsReady && roomsReady && tasksReady && missionsReady && decisionsReady
        if (done) PerfTrace.mark("sync.decisions", "ok=$decisionsReady")
        done
    }

    private suspend fun syncRefreshMissions(retry: Boolean = true): Boolean {
        if (missionChecked && !missionSupported) return true
        val gen = missionConnectionGeneration
        val seq = ++missionListSeq
        val rev = missionEventRev
        missionLoading = true
        try {
            val result = hydrateCall("mission.list")
            if (gen != missionConnectionGeneration || seq != missionListSeq) return false
            if (rev != missionEventRev) {
                return retry && syncRefreshMissions(false)
            }
            val list = result["missions"] as? JsonArray ?: return false
            val fresh = list.map { parseMission(it.jsonObject) }
            val byId = fresh.associateBy { it.id }.toMutableMap()
            for (old in missions) {
                val f = byId[old.id]
                if (f != null && old.revision > f.revision) byId[old.id] = old
            }
            missions.clear()
            missions.addAll(byId.values)
            missionSupported = true
            missionChecked = true
            missionError = null
            return true
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            if (gen != missionConnectionGeneration || seq != missionListSeq || rev != missionEventRev) return false
            if (e.message?.contains("unknown method") == true || e.message?.contains("-32601") == true) {
                missions.clear()
                missionSupported = false
                missionChecked = true
                missionError = null
                return true
            } else {
                missionError = e.message ?: e.toString()
                return false
            }
        } finally {
            if (gen == missionConnectionGeneration && seq == missionListSeq) missionLoading = false
        }
    }

    fun refreshDecisions(retry: Boolean = true) {
        viewModelScope.launch { syncRefreshDecisions(retry) }
    }

    private suspend fun syncRefreshDecisions(retry: Boolean = true): Boolean {
        val gen = missionConnectionGeneration
        val seq = ++decisionListSeq
        val rev = decisionEventRev
        decisionLoading = true
        try {
            val result = hydrateCall("decision.list")
            if (gen != missionConnectionGeneration || seq != decisionListSeq) return false
            if (rev != decisionEventRev) return retry && syncRefreshDecisions(false)
            val list = result["decisions"] as? JsonArray ?: return false
            pendingDecisions.clear()
            for (d in list) pendingDecisions.add(parseDecision(d.jsonObject))
            return true
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            if (gen == missionConnectionGeneration && seq == decisionListSeq && rev == decisionEventRev) {
                if (e.message?.contains("unknown method") == true || e.message?.contains("-32601") == true) {
                    pendingDecisions.clear()
                    return true
                } else {
                    missionError = e.message ?: e.toString()
                }
            }
            return false
        } finally {
            if (gen == missionConnectionGeneration && seq == decisionListSeq) decisionLoading = false
        }
    }

    private fun parseDecision(o: JsonObject): PendingDecision {
        val ctx = o["context"] as? JsonObject
        val summary = if (ctx?.get("redacted")?.jsonPrimitive?.content == "true") "redacted"
        else listOf("command", "path", "url", "kind", "name")
            .mapNotNull { ctx?.get(it)?.jsonPrimitive?.contentOrNull }
            .filter { it.isNotEmpty() }
            .joinToString(" · ") { it.take(80) }
        return PendingDecision(
            decisionId = (o["decisionId"] as? JsonPrimitive)?.contentOrNull ?: "",
            requestId = (o["requestId"] as? JsonPrimitive)?.contentOrNull ?: "",
            type = o["type"]?.jsonPrimitive?.content ?: "permission",
            title = o["title"]?.jsonPrimitive?.content ?: "",
            options = (o["options"] as? JsonArray)?.mapNotNull {
                val p = it as? JsonObject ?: return@mapNotNull null
                val oid = (p["id"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
                oid to ((p["label"] as? JsonPrimitive)?.contentOrNull ?: oid)
            } ?: emptyList(),
            contextSummary = summary,
            requestedBy = o["requestedBy"]?.jsonPrimitive?.content ?: "",
            sessionId = o["sessionId"]?.jsonPrimitive?.content ?: "",
            roomId = o["roomId"]?.jsonPrimitive?.contentOrNull,
            at = o["at"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
        )
    }

    fun respondToDecision(d: PendingDecision, optionId: String, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                hubCall("permission.respond", buildJsonObject {
                    put("requestId", d.requestId)
                    put("optionId", optionId)
                    // 不硬编码 scope：粒度中性选项 hub infer 为 once（与原行为一致），
                    // always 类选项正确登记授权
                })
                if (gen == missionConnectionGeneration) onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    /** 锚卡 live==null 兜底：单查 mission.get，404/失败返回 null 由卡面按已结束渲染 */
    fun fetchMission(id: String, onDone: (Mission?) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.get", buildJsonObject { put("id", id) })
                if (gen != missionConnectionGeneration) return@launch
                val m = parseMission(result["mission"]!!.jsonObject)
                upsertMission(m)
                onDone(m)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) onDone(null)
            }
        }
    }


    fun reworkMission(id: String, note: String, onDone: (Mission?) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.rework", buildJsonObject {
                    put("id", id)
                    put("note", note)
                })
                if (gen != missionConnectionGeneration) return@launch
                val m = parseMission(result["mission"]!!.jsonObject)
                upsertMission(m)
                missionError = null
                onDone(m)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(null)
                }
            }
        }
    }

    fun updateMissionContract(id: String, goal: String, acceptanceCriteria: List<String>, scope: String, constraints: List<String>, ownerSessionId: String?, maxAutoRetries: Int = 0, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.updateContract", buildJsonObject {
                    put("id", id)
                    put("goal", goal)
                    put("acceptanceCriteria", JsonArray(acceptanceCriteria.map { JsonPrimitive(it) }))
                    put("scope", scope)
                    put("constraints", JsonArray(constraints.map { JsonPrimitive(it) }))
                    put("maxAutoRetries", maxAutoRetries)
                    ownerSessionId?.let { put("ownerSessionId", it) }
                })
                if (gen != missionConnectionGeneration) return@launch
                upsertMission(parseMission(result["mission"]!!.jsonObject))
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun supplementMission(id: String, text: String, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.supplement", buildJsonObject {
                    put("id", id)
                    put("text", text)
                })
                if (gen != missionConnectionGeneration) return@launch
                upsertMission(parseMission(result["mission"]!!.jsonObject))
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun retryMission(id: String, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.retry", buildJsonObject { put("id", id) })
                if (gen != missionConnectionGeneration) return@launch
                upsertMission(parseMission(result["mission"]!!.jsonObject))
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun createMissionSchedule(
        name: String,
        roomId: String,
        roomName: String,
        message: String,
        time: String,
        missionId: String,
        missionAutoStart: Boolean,
        onDone: (Boolean) -> Unit = {},
    ) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                hubCall("task.create", buildJsonObject {
                    put("name", name)
                    put("targetType", "room")
                    put("targetId", roomId)
                    put("targetName", roomName)
                    put("message", message)
                    put("schedule", buildJsonObject {
                        put("mode", "simple")
                        put("kind", "daily")
                        put("time", time)
                    })
                    put("enabled", true)
                    put("missionId", missionId)
                    put("missionAutoStart", missionAutoStart)
                })
                if (gen == missionConnectionGeneration) {
                    loadScheduledTasks()
                    onDone(true)
                }
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    private fun upsertMission(m: Mission) {
        val local = missions.find { it.id == m.id }
        // 仅当双方 revision 均来自真实字段时才做新旧守卫；incoming 无 revision
        // （旧 Hub）时直接接受更新，local 无 revision 时其 0 是缺省值不可信
        if (local != null && m.hasRevision && local.hasRevision && local.revision >= m.revision) return
        missions.removeAll { it.id == m.id }
        missions.add(m)
    }

    fun refreshMissions() {
        viewModelScope.launch { syncRefreshMissions() }
    }

    /** 会话升级工单入口：已绑活跃工单→提示去重；否则向会话发起起草 prompt，
     *  成员输出 ```mission 块 → hub 定稿时物化并启动（mission-materializer，sourceId 幂等兜底） */
    fun promoteToMission() {
        val s = currentSession ?: return
        if (missions.any { it.boundSessionId == s.sessionId &&
                it.status == "active" }) {
            Toast.makeText(getApplication(), stringsFor(lang).promoteBoundExisting, Toast.LENGTH_SHORT).show()
            return
        }
        pendingPromoteDraftSid = s.sessionId
        pendingPromoteDraftFromSeq = itemSeq
        pendingPromoteDraftFromHistoryId = chatItems.mapNotNull { historyIdOf(it) }.maxOrNull() ?: 0
        sendPrompt(stringsFor(lang).promoteDraftPrompt)
    }

    /** 起草回合结算：无 ```mission 块产出（或回合失败）时注入空模板草稿块留痕，
     *  空模板因缺必填字段不物化也不渲染——不谎称已起草 */
    private fun settlePromoteDraft(sid: String, produced: Boolean) {
        if (pendingPromoteDraftSid != sid) return
        pendingPromoteDraftSid = null
        pendingPromoteDraftFromSeq = -1
        pendingPromoteDraftFromHistoryId = 0
        if (produced || !inScope(sid)) return
        chatItems.add(ChatItem.Assistant(++itemSeq,
            "```mission\n{\"goal\":\"\",\"acceptanceCriteria\":[]}\n```", sessionName(sid), birthHistoryId = maxHistIdSeen))
    }

    fun startMission(id: String, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.start", buildJsonObject { put("id", id) })
                if (gen != missionConnectionGeneration) return@launch
                upsertMission(parseMission(result["mission"]!!.jsonObject))
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun deleteMission(id: String, force: Boolean = false, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                hubCall("mission.delete", buildJsonObject { put("id", id); put("force", force) })
                if (gen != missionConnectionGeneration) return@launch
                missions.removeAll { it.id == id }
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun stopMission(id: String, onDone: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.stop", buildJsonObject { put("id", id) })
                if (gen != missionConnectionGeneration) return@launch
                upsertMission(parseMission(result["mission"]!!.jsonObject))
                missionError = null
                onDone(true)
            } catch (e: Exception) {
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(false)
                }
            }
        }
    }

    fun closeAllMissions(roomId: String, onDone: (List<String>?) -> Unit = {}) {
        viewModelScope.launch {
            val gen = missionConnectionGeneration
            try {
                val result = hubCall("mission.closeAll", buildJsonObject { put("roomId", roomId) })
                if (gen != missionConnectionGeneration) return@launch
                val closed = (result["closed"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
                val closedIds = closed.toSet()
                for (i in missions.indices) {
                    val m = missions[i]
                    if (m.id in closedIds) missions[i] = m.copy(status = "closed")
                }
                missionError = null
                syncRefreshMissions()
                onDone(closed)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                if (gen == missionConnectionGeneration) {
                    missionError = e.message ?: e.toString()
                    onDone(null)
                }
            }
        }
    }

    private fun parseMission(o: JsonObject): Mission {
        val str = { key: String -> (o[key] as? JsonPrimitive)?.contentOrNull }
        val strList = { key: String ->
            (o[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
        }
        val revision = (o["revision"] as? JsonPrimitive)?.intOrNull
        return Mission(
            id = str("id") ?: "",
            roomId = str("roomId") ?: "",
            goal = str("goal") ?: "",
            acceptanceCriteria = strList("acceptanceCriteria"),
            scope = str("scope") ?: "",
            constraints = strList("constraints"),
            ownerSessionId = str("ownerSessionId") ?: "",
            sourceId = str("sourceId"),
            execution = o["execution"] as? JsonObject,
            status = str("status") ?: "draft",
            createdAt = str("createdAt")?.toLongOrNull() ?: 0,
            updatedAt = str("updatedAt")?.toLongOrNull() ?: 0,
            startedAt = str("startedAt")?.toLongOrNull(),
            finishedAt = str("finishedAt")?.toLongOrNull(),
            flowId = str("flowId"),
            flow = o["flow"] as? JsonObject,
            output = str("output"),
            error = str("error"),
            reasonCode = str("reasonCode"),
            acceptanceNote = ((o["acceptance"] as? JsonObject)?.get("note") as? JsonPrimitive)?.contentOrNull,
            supplements = (o["supplements"] as? JsonArray)?.mapNotNull {
                val sp = it as? JsonObject ?: return@mapNotNull null
                MissionSupplement(
                    id = (sp["id"] as? JsonPrimitive)?.contentOrNull ?: "",
                    at = (sp["at"] as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: 0,
                    text = (sp["text"] as? JsonPrimitive)?.contentOrNull ?: "",
                )
            } ?: emptyList(),
            parentMissionId = str("parentMissionId"),
            boundSessionId = str("boundSessionId"),
            reworkReason = str("reworkReason"),
            maxAutoRetries = (o["maxAutoRetries"] as? JsonPrimitive)?.intOrNull ?: 0,
            autoRetryCount = (o["autoRetryCount"] as? JsonPrimitive)?.intOrNull ?: 0,
            revision = revision ?: 0,
            hasRevision = revision != null,
            alreadyExists = (o["alreadyExists"] as? JsonPrimitive)?.booleanOrNull == true,
        )
    }

    private fun parseTask(o: JsonObject): ScheduledTask {
        val sched = o["schedule"]!!.jsonObject
        return ScheduledTask(
            id = o["id"]!!.jsonPrimitive.content,
            name = o["name"]!!.jsonPrimitive.content,
            targetType = o["targetType"]?.jsonPrimitive?.content ?: "session",
            targetId = o["targetId"]!!.jsonPrimitive.content,
            targetName = o["targetName"]?.jsonPrimitive?.content ?: "",
            message = o["message"]!!.jsonPrimitive.content,
            scheduleMode = sched["mode"]?.jsonPrimitive?.content ?: "simple",
            simpleKind = sched["kind"]?.jsonPrimitive?.content,
            time = sched["time"]?.jsonPrimitive?.content,
            intervalMinutes = sched["intervalMinutes"]?.jsonPrimitive?.content?.toIntOrNull(),
            at = sched["at"]?.jsonPrimitive?.content?.toLongOrNull(),
            cronExpr = sched["expr"]?.jsonPrimitive?.content,
            enabled = o["enabled"]?.jsonPrimitive?.content?.toBoolean() ?: true,
            lastRunAt = o["lastRunAt"]?.jsonPrimitive?.content?.toLongOrNull(),
            nextRunAt = o["nextRunAt"]?.jsonPrimitive?.content?.toLongOrNull(),
            createdAt = o["createdAt"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
            missionTemplate = o["missionTemplate"] as? JsonObject,
            missionAutoStart = o["missionAutoStart"]?.jsonPrimitive?.contentOrNull == "true",
            eventKind = o["eventTrigger"]?.jsonObject?.get("events")?.jsonArray
                ?.mapNotNull { it.jsonPrimitive.contentOrNull }
                ?.takeIf { it.isNotEmpty() }
                ?.joinToString("/"),
        )
    }

    fun loadScheduledTasks() {
        viewModelScope.launch {
            try {
                val result = hubCall("task.list")
                val list = result["tasks"]?.jsonArray ?: return@launch
                val parsed = list.map { parseTask(it.jsonObject) }
                scheduledTasks.clear()
                scheduledTasks.addAll(parsed)
            } catch (_: Exception) {
            }
        }
    }

    fun createScheduledTask(
        name: String,
        targetType: String,
        targetId: String,
        targetName: String,
        message: String,
        scheduleMode: String,
        simpleKind: String?,
        time: String?,
        intervalMinutes: Int?,
        at: Long?,
        cronExpr: String?,
        enabled: Boolean,
        onDone: () -> Unit = {},
    ) {
        viewModelScope.launch {
            try {
                val sched = buildJsonObject {
                    put("mode", scheduleMode)
                    if (scheduleMode == "simple") {
                        simpleKind?.let { put("kind", it) }
                        time?.let { put("time", it) }
                        intervalMinutes?.let { put("intervalMinutes", it) }
                        at?.let { put("at", it) }
                    } else {
                        cronExpr?.let { put("expr", it) }
                    }
                }
                val result = hubCall("task.create", buildJsonObject {
                    put("name", name)
                    put("targetType", targetType)
                    put("targetId", targetId)
                    put("targetName", targetName)
                    put("message", message)
                    put("schedule", sched)
                    put("enabled", enabled)
                })
                val task = parseTask(result["task"]!!.jsonObject)
                scheduledTasks.add(task)
                onDone()
            } catch (_: Exception) {
            }
        }
    }

    fun updateScheduledTask(
        id: String,
        name: String,
        targetType: String,
        targetId: String,
        targetName: String,
        message: String,
        scheduleMode: String,
        simpleKind: String?,
        time: String?,
        intervalMinutes: Int?,
        at: Long?,
        cronExpr: String?,
        enabled: Boolean,
        onDone: () -> Unit = {},
    ) {
        viewModelScope.launch {
            try {
                val sched = buildJsonObject {
                    put("mode", scheduleMode)
                    if (scheduleMode == "simple") {
                        simpleKind?.let { put("kind", it) }
                        time?.let { put("time", it) }
                        intervalMinutes?.let { put("intervalMinutes", it) }
                        at?.let { put("at", it) }
                    } else {
                        cronExpr?.let { put("expr", it) }
                    }
                }
                val result = hubCall("task.update", buildJsonObject {
                    put("id", id)
                    put("name", name)
                    put("targetType", targetType)
                    put("targetId", targetId)
                    put("targetName", targetName)
                    put("message", message)
                    put("schedule", sched)
                    put("enabled", enabled)
                })
                val task = parseTask(result["task"]!!.jsonObject)
                val idx = scheduledTasks.indexOfFirst { it.id == id }
                if (idx >= 0) scheduledTasks[idx] = task
                onDone()
            } catch (_: Exception) {
            }
        }
    }

    fun deleteScheduledTask(id: String) {
        viewModelScope.launch {
            try {
                hubCall("task.delete", buildJsonObject { put("id", id) })
                scheduledTasks.removeAll { it.id == id }
            } catch (_: Exception) {
            }
        }
    }

    fun toggleScheduledTask(id: String) {
        viewModelScope.launch {
            try {
                val result = hubCall("task.toggle", buildJsonObject { put("id", id) })
                val task = parseTask(result["task"]!!.jsonObject)
                val idx = scheduledTasks.indexOfFirst { it.id == id }
                if (idx >= 0) scheduledTasks[idx] = task
            } catch (_: Exception) {
            }
        }
    }

    private fun parseLog(o: JsonObject): TaskLog {
        return TaskLog(
            id = o["id"]!!.jsonPrimitive.content,
            taskId = o["taskId"]!!.jsonPrimitive.content,
            taskName = o["taskName"]?.jsonPrimitive?.content ?: "",
            targetType = o["targetType"]?.jsonPrimitive?.content ?: "session",
            targetId = o["targetId"]?.jsonPrimitive?.content ?: "",
            targetName = o["targetName"]?.jsonPrimitive?.content ?: "",
            message = o["message"]?.jsonPrimitive?.content ?: "",
            at = o["at"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0,
            success = o["success"]?.jsonPrimitive?.content?.toBoolean() ?: false,
            error = o["error"]?.jsonPrimitive?.content,
        )
    }

    fun loadTaskLogs() {
        viewModelScope.launch {
            try {
                val result = hubCall("task.logs", buildJsonObject { put("limit", 200) })
                val list = result["logs"]?.jsonArray ?: return@launch
                taskLogs.clear()
                for (l in list) taskLogs.add(parseLog(l.jsonObject))
            } catch (_: Exception) {
            }
        }
    }

    fun clearTaskLogs() {
        viewModelScope.launch {
            try {
                hubCall("task.clearLogs")
                taskLogs.clear()
            } catch (_: Exception) {
            }
        }
    }

    fun createSession(
        cwd: String,
        name: String,
        connectionId: String,
        roleId: String? = null,
    ) {
        viewModelScope.launch {
            try {
                val result = hubCall("session.create", buildJsonObject {
                    put("cwd", cwd)
                    put("name", name)
                    put("connectionId", connectionId)
                    roleId?.let { put("roleId", it) }
                })
                val o = result
                val session = SessionInfo(
                    o["sessionId"]!!.jsonPrimitive.content,
                    cwd,
                    o["name"]?.jsonPrimitive?.content ?: name,
                    false,
                    o["agent"]?.jsonPrimitive?.content ?: "devin",
                    o["address"]?.jsonPrimitive?.content ?: "",
                    o["connectionId"]?.jsonPrimitive?.content,
                    o["roleId"]?.jsonPrimitive?.content,
                    stoppable = false,
                    caps = parseSessionCaps(o["caps"]),
                )
                noteCwd(cwd)
                sessions.add(session)
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun cloneSession(session: SessionInfo, onCloned: ((SessionInfo) -> Unit)? = null) {
        viewModelScope.launch {
            try {
                val result = hubCall("session.clone", buildJsonObject {
                    put("sessionId", session.sessionId)
                })
                val o = result
                val newSession = SessionInfo(
                    o["sessionId"]!!.jsonPrimitive.content,
                    o["cwd"]?.jsonPrimitive?.content ?: session.cwd,
                    o["name"]?.jsonPrimitive?.content ?: "",
                    false,
                    o["agent"]?.jsonPrimitive?.content ?: session.agent,
                    o["address"]?.jsonPrimitive?.content ?: "",
                    o["connectionId"]?.jsonPrimitive?.content ?: session.connectionId,
                    o["roleId"]?.jsonPrimitive?.content ?: session.roleId,
                    stoppable = false,
                    caps = parseSessionCaps(o["caps"]),
                )
                sessions.add(newSession)
                onCloned?.invoke(newSession)
                val S = stringsFor(lang)
                chatItems.add(ChatItem.System(++itemSeq, S.clonedSession.format(newSession.name)))
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun createRole(
        name: String,
        persona: String,
        cwd: String,
        connectionId: String? = null,
    ) {
        viewModelScope.launch {
            try {
                hubCall("role.create", buildJsonObject {
                    put("name", name)
                    put("persona", persona)
                    if (cwd.isNotBlank()) put("cwd", cwd)
                    if (connectionId != null) put("connectionId", connectionId)
                })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun createConnection(name: String, agent: String, address: String, cwd: String, token: String = "", local: Boolean = false) {
        viewModelScope.launch {
            try {
                hubCall("connection.create", buildJsonObject {
                    put("name", name)
                    put("agent", agent)
                    if (address.isNotBlank()) put("address", address)
                    if (cwd.isNotBlank()) put("cwd", cwd)
                    if (token.isNotBlank()) put("token", token)
                    if (local) put("local", true)
                })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun deleteConnection(id: String) {
        viewModelScope.launch {
            try {
                hubCall("connection.delete", buildJsonObject { put("id", id) })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun deleteRole(id: String) {
        viewModelScope.launch {
            try {
                hubCall("role.delete", buildJsonObject { put("id", id) })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    private val ROOM_CONFIG_KEYS = setOf(
        "conductorId", "parallelSummarizerId", "pipelineOrder", "debateSides",
        "debateJudge", "debateRounds", "maxRounds", "relevanceFilter",
        "maxConcurrent", "maxAgentCalls", "maxFlowDurationMs",
    )

    data class RoomModeConfig(
        val conductorId: String? = null,
        val parallelSummarizerId: String? = null,
        val pipelineOrder: List<String>? = null,
        val debateSides: Pair<String, String>? = null,
        val debateJudge: String? = null,
        val debateRounds: Int? = null,
        val memberRoles: Map<String, String>? = null,
        val maxRounds: Long? = null,
        val relevanceFilter: Boolean? = null,
        val maxConcurrent: Long? = null,
        val maxAgentCalls: Long? = null,
        val maxFlowDurationMs: Long? = null,
        val clearKeys: Set<String> = emptySet(),
    )

    fun createRoom(name: String, memberIds: List<String>, mode: String, config: RoomModeConfig) {
        viewModelScope.launch {
            try {
                val result = hubCall("room.create", buildJsonObject {
                    put("name", name)
                    put("sessionIds", buildJsonArray { memberIds.forEach { add(it) } })
                    put("mode", mode)
                    config.conductorId?.let { put("conductorId", it) }
                    config.parallelSummarizerId?.let { put("parallelSummarizerId", it) }
                    config.pipelineOrder?.let { put("pipelineOrder", buildJsonArray { it.forEach { id -> add(id) } }) }
                    config.debateSides?.let { put("debateSides", buildJsonArray { add(it.first); add(it.second) }) }
                    config.debateJudge?.let { put("debateJudge", it) }
                    config.debateRounds?.let { put("debateRounds", it) }
                    config.maxRounds?.let { put("maxRounds", it) }
                    config.relevanceFilter?.let { put("relevanceFilter", it) }
                    config.maxConcurrent?.let { put("maxConcurrent", it) }
                    config.maxAgentCalls?.let { put("maxAgentCalls", it) }
                    config.maxFlowDurationMs?.let { put("maxFlowDurationMs", it) }
                    for (k in config.clearKeys) {
                        if (k in ROOM_CONFIG_KEYS) put(k, JsonNull)
                    }
                    config.memberRoles?.let { roles ->
                        put("memberRoles", buildJsonObject {
                            roles.forEach { (sid, persona) ->
                                if (persona.isNotBlank()) put(sid, personaJsonValue(persona))
                            }
                        })
                    }
                })
                val o = result["room"]!!.jsonObject
                val room = parseRoom(o)
                rooms.add(room)
                openRoom(room)
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun renameRoom(room: RoomInfo, name: String) {
        viewModelScope.launch {
            connectError = null
            val trimmed = name.trim()
            if (trimmed.isBlank()) return@launch
            try {
                hubCall("room.rename", buildJsonObject {
                    put("roomId", room.roomId)
                    put("name", trimmed)
                })
                val idx = rooms.indexOfFirst { it.roomId == room.roomId }
                if (idx >= 0) rooms[idx] = rooms[idx].copy(name = trimmed)
                if (currentRoom?.roomId == room.roomId) {
                    currentRoom = currentRoom?.copy(name = trimmed)
                }
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun updateRoom(room: RoomInfo, name: String, memberIds: List<String>, mode: String, config: RoomModeConfig) {
        viewModelScope.launch {
            connectError = null
            val trimmed = name.trim()
            if (trimmed.isBlank()) return@launch
            try {
                val result = hubCall("room.update", buildJsonObject {
                    put("roomId", room.roomId)
                    put("name", trimmed)
                    put("sessionIds", buildJsonArray { memberIds.forEach { add(it) } })
                    put("mode", mode)
                    config.conductorId?.let { put("conductorId", it) }
                    config.parallelSummarizerId?.let { put("parallelSummarizerId", it) }
                    config.pipelineOrder?.let { put("pipelineOrder", buildJsonArray { it.forEach { id -> add(id) } }) }
                    config.debateSides?.let { put("debateSides", buildJsonArray { add(it.first); add(it.second) }) }
                    config.debateJudge?.let { put("debateJudge", it) }
                    config.debateRounds?.let { put("debateRounds", it) }
                    config.maxRounds?.let { put("maxRounds", it) }
                    config.relevanceFilter?.let { put("relevanceFilter", it) }
                    config.maxConcurrent?.let { put("maxConcurrent", it) }
                    config.maxAgentCalls?.let { put("maxAgentCalls", it) }
                    config.maxFlowDurationMs?.let { put("maxFlowDurationMs", it) }
                    for (k in config.clearKeys) {
                        if (k in ROOM_CONFIG_KEYS) put(k, JsonNull)
                    }
                    config.memberRoles?.let { roles ->
                        put("memberRoles", buildJsonObject {
                            roles.forEach { (sid, persona) ->
                                if (persona.isNotBlank()) put(sid, personaJsonValue(persona))
                            }
                        })
                    }
                })
                val o = result["room"]!!.jsonObject
                val updated = parseRoom(o)
                val idx = rooms.indexOfFirst { it.roomId == room.roomId }
                if (idx >= 0) rooms[idx] = updated
                if (currentRoom?.roomId == room.roomId) currentRoom = updated
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun cloneRoom(room: RoomInfo, newName: String, onCloned: ((RoomInfo) -> Unit)? = null) {
        viewModelScope.launch {
            try {
                val result = hubCall("room.clone", buildJsonObject {
                    put("roomId", room.roomId)
                    put("newName", newName)
                })
                val o = result["room"]!!.jsonObject
                val newRoom = parseRoom(o)
                rooms.add(newRoom)
                refreshAll()
                onCloned?.invoke(newRoom)
                val S = stringsFor(lang)
                chatItems.add(ChatItem.System(++itemSeq, S.clonedRoom.format(newRoom.name)))
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    private fun dropScopeCache(scope: String, id: String) {
        val key = "$scope:$id"
        chatCache.remove(key)
        chatCacheKeys.remove(key)
        scopeSeen.remove(key)
        panelsCache.remove(key)
        recoveryResetBase.remove(key)
        historyMoreCache.remove(key)
        historyPageCursors.remove(key)
        historyPageCursors.remove("anchor:$key")
        if (scope == "room") {
            flowCache.remove(id)
            HubService.dropRoomAttention(id)
        }
    }

    fun deleteRoom(room: RoomInfo) {
        viewModelScope.launch {
            try {
                hubCall("room.delete", buildJsonObject {
                    put("roomId", room.roomId)
                })
                dropScopeCache("room", room.roomId)
                if (currentRoom?.roomId == room.roomId) backToList()
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun archiveRoom(room: RoomInfo, archived: Boolean) {
        viewModelScope.launch {
            try {
                hubCall("room.archive", buildJsonObject {
                    put("roomId", room.roomId)
                    put("archived", archived)
                })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    private fun parseRoom(o: JsonObject): RoomInfo {
        val memberDisplay = mutableMapOf<String, String>()
        val memberConns = mutableMapOf<String, String>()
        val members = o["members"]!!.jsonArray.map {
            val m = it.jsonObject
            val sid = m["sessionId"]!!.jsonPrimitive.content
            parseReportedQuota(m["quota"])?.let { memberQuotas[sid] = it }
            (m["displayName"] as? JsonPrimitive)?.contentOrNull?.let { d -> memberDisplay[sid] = d }
            (m["connectionId"] as? JsonPrimitive)?.contentOrNull?.let { c -> memberConns[sid] = c }
            sid to m["name"]!!.jsonPrimitive.content
        }
        val debateSidesArr = o["debateSides"]?.jsonArray
        val debateSides = if (debateSidesArr != null && debateSidesArr.size >= 2) {
            debateSidesArr[0].jsonPrimitive.content to debateSidesArr[1].jsonPrimitive.content
        } else null
        return RoomInfo(
            roomId = o["roomId"]!!.jsonPrimitive.content,
            name = o["name"]!!.jsonPrimitive.content,
            mode = o["mode"]?.jsonPrimitive?.content ?: "mention",
            conductorId = o["conductorId"]?.jsonPrimitive?.content,
            members = members,
            memberDisplay = memberDisplay,
            memberConns = memberConns,
            archived = o["archived"]?.jsonPrimitive?.content?.toBoolean() ?: false,
            subMode = o["subMode"]?.jsonPrimitive?.contentOrNull,
            activeSpeaker = o["activeSpeaker"]?.jsonPrimitive?.contentOrNull,
            reason = o["reason"]?.jsonPrimitive?.content,
            aliases = o["aliases"]?.jsonObject?.keys?.toList() ?: emptyList(),
            memberRoles = o["memberRoles"]?.jsonObject?.let { obj ->
                obj.entries.mapNotNull { (k, v) ->
                    // 值可为字符串或 PersonaCard 对象——对象序列化回 JSON 字符串供编辑对话框双格式解析
                    val persona = if (v is JsonObject) v.toString() else v.jsonPrimitive.contentOrNull ?: ""
                    if (persona.isNotBlank()) k to persona else null
                }.toMap()
            },
            parallelSummarizerId = o["parallelSummarizerId"]?.jsonPrimitive?.content,
            pipelineOrder = o["pipelineOrder"]?.jsonArray?.map { it.jsonPrimitive.content },
            debateSides = debateSides,
            debateJudge = o["debateJudge"]?.jsonPrimitive?.content,
            debateRounds = o["debateRounds"]?.jsonPrimitive?.intOrNull,
            maxRounds = o["maxRounds"]?.jsonPrimitive?.longOrNull,
            relevanceFilter = o["relevanceFilter"]?.jsonPrimitive?.booleanOrNull,
            maxConcurrent = o["maxConcurrent"]?.jsonPrimitive?.longOrNull,
            maxAgentCalls = o["maxAgentCalls"]?.jsonPrimitive?.longOrNull,
            maxFlowDurationMs = o["maxFlowDurationMs"]?.jsonPrimitive?.contentOrNull?.toLongOrNull(),
            sensitivity = o["sensitivity"]?.jsonPrimitive?.contentOrNull ?: "shared",
            internal = o["internal"]?.jsonPrimitive?.booleanOrNull ?: false,
        )
    }

    fun openChat(session: SessionInfo, anchorAt: Long? = null, readOnly: Boolean = false, onOpened: (() -> Unit)? = null) {
        PerfTrace.mark("open.start", "scope=session:${session.sessionId} offline=${session.offline}")
        roomOpenSeq++
        missionExecutionTarget = null
        missionNavMessage = null
        if (session.offline && !readOnly) {
            val seq = roomOpenSeq
            viewModelScope.launch {
                try {
                    val updated = resumeOne(session)
                    if (updated == null) connectError = stringsFor(lang).resumeFailed
                    else if (updated.sessionId == session.sessionId && currentSession?.sessionId == session.sessionId) currentSession = updated
                    else if (updated.sessionId != session.sessionId && seq == roomOpenSeq &&
                        currentSession?.sessionId == session.sessionId) openChat(updated)
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    connectError = e.message
                }
            }
        }
        val isSameSession = currentSession?.sessionId == session.sessionId
        saveCurrentScope()
        exitHistoryAnchor()
        listTab.value = 0
        currentSession = session
        currentRoom = null
        subscribeScope()
        helpReplyTo = null
        if (!isSameSession) {
            currentArtifacts.clear()
            currentEvents.clear()
            blackboard.clear()
            quote = null
            flow = null
            chatItems.clear()
            resetFileTree()
            scopeKey()?.let { key -> chatCache[key]?.let { chatItems.addAll(it) } }
        }
        PerfTrace.mark("open.paint", "scope=session:${session.sessionId} n=${chatItems.size}")
        restoreScopeCounts()
        fileRefToInsert = null
        historyHasMore = false
        historyLoading = false
        if (anchorAt == null) {
            inChatSearchQuery = ""
            jumpToHistoryId = null
        }
        chatSearchMatchIndex = -1
        chatSearchMatchCount = 0
        screen = Screen.Chat
        val history = loadHistory("session.history", "sessionId", session.sessionId, anchorAt)
        if (onOpened != null) {
            val seq = roomOpenSeq
            val generation = missionConnectionGeneration
            viewModelScope.launch {
                history.join()
                if (seq == roomOpenSeq && generation == missionConnectionGeneration && currentSession?.sessionId == session.sessionId) onOpened()
            }
        }
        viewModelScope.launch { refreshSessionArtifacts(session.sessionId) }
        refreshCurrentModel()
        loadSessionConfigOptions(session.sessionId)
        refreshMemberStatus()
        refreshSessionUsage(session.sessionId)
    }

    fun openRoom(room: RoomInfo, anchorAt: Long? = null, readOnly: Boolean = false, onOpened: (() -> Unit)? = null) {
        PerfTrace.mark("open.start", "scope=room:${room.roomId}")
        val seq = ++roomOpenSeq
        if (!readOnly) missionExecutionTarget = null
        missionNavMessage = null
        viewModelScope.launch {
            connectError = null
            try {
                val updatedRoom = rooms.find { it.roomId == room.roomId } ?: room
                val isSameRoom = currentRoom?.roomId == updatedRoom.roomId
                saveCurrentScope()
                exitHistoryAnchor()
                listTab.value = 1
                currentRoom = updatedRoom
                currentSession = null
                if (!isSameRoom) {
                    currentArtifacts.clear()
                    currentEvents.clear()
                    blackboard.clear()
                    quote = null
                    helpReplyTo = null
                    flow = flowCache[updatedRoom.roomId]
                    chatItems.clear()
                    resetFileTree()
                    scopeKey()?.let { key -> chatCache[key]?.let { chatItems.addAll(it) } }
                }
                restoreScopeCounts()
                fileRefToInsert = null
                historyHasMore = false
                historyLoading = false
                if (anchorAt == null) {
                    inChatSearchQuery = ""
                    jumpToHistoryId = null
                }
                chatSearchMatchIndex = -1
                chatSearchMatchCount = 0
                screen = Screen.Room
                subscribeScope()
                PerfTrace.mark("open.paint", "scope=room:${updatedRoom.roomId} n=${chatItems.size}")
                val history = loadHistory("room.history", "roomId", updatedRoom.roomId, anchorAt)
                refreshOpenedRoom(room.roomId, seq, readOnly)
                refreshArtifacts(updatedRoom.roomId)
                refreshCurrentModel()
                refreshMemberStatus()
                updatedRoom.activeSpeaker?.let { refreshSessionUsage(it) }
                refreshRoomSessionUsage(updatedRoom)
                history.join()
                if (seq == roomOpenSeq) onOpened?.invoke()
                loadRoomMemory(room.roomId)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                connectError = e.message
            }
        }
    }

    private fun refreshOpenedRoom(roomId: String, seq: Int, readOnly: Boolean) {
        viewModelScope.launch {
            try {
                // single-flight+10s 新鲜度窗口：激活 recovery 刚同步过时此处直接跳过
                syncRefreshAll()
                if (seq != roomOpenSeq) return@launch
                if (seq != roomOpenSeq || currentRoom?.roomId != roomId) return@launch
                rooms.find { it.roomId == roomId }?.let { currentRoom = it }
                // offline 成员后台预热：session/load 秒级开销不再阻塞开房与输入管线，
                // 成员恢复完成后补一轮强制刷新对齐状态；sessionId 去重已在 hub 侧防重
                if (!readOnly) {
                    val members = rooms.find { it.roomId == roomId }?.members.orEmpty()
                    val toResume = members.mapNotNull { (sid, _) -> sessions.find { it.sessionId == sid && it.offline } }
                    if (toResume.isNotEmpty()) {
                        viewModelScope.launch {
                            toResume.map { s -> async { runCatching { resumeOne(s) } } }.awaitAll()
                            if (seq == roomOpenSeq) syncRefreshAll(force = true)
                        }
                    }
                }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                connectError = e.message
            }
        }
    }

    /**
     * 编排卡兜底：flow 存在但时间线里还没有对应卡片时
     * （旧 Hub 无 flowId、房史条目尚未广播/加载），尾部补一张 live 合成卡。
     * "__live" 占位卡在拿到真实 flowId 后就地升级为正式卡，随后由房史条目接管。
     */
    private fun ensureFlowCard(f: FlowInfo?) {
        if (f == null) return
        val key = scopeKey() ?: return
        val items = scopeItems(key).toMutableList()
        val flowId = f.flowId.ifEmpty { "__live" }
        fun insert(item: ChatItem.Flow) {
            // 时序屏障只认 server 域落库条目（historyIdOf!=null）与**尾部连续**在途段——
            // 本地占位（未回显用户气泡/Permission/Elicitation）at 是 client 时钟，
            // 作屏障会把卡插到刚发送的用户消息之前；中段陈旧 live 项不构成屏障，
            // 否则流式残留会把卡顶到半腰（与落库序不符）
            var index = items.indexOfFirst { it.at > 0 && it.at > item.at && historyIdOf(it) != null }
            if (index < 0) {
                index = items.size
                while (index > 0 && items[index - 1].let {
                        historyIdOf(it) == null &&
                            (it is ChatItem.Assistant || it is ChatItem.Thought || it is ChatItem.Tool || it is ChatItem.Plan)
                    }) index--
            }
            items.add(index, item)
        }
        val existing = items.indexOfLast { it is ChatItem.Flow && it.flowId == flowId }
        if (existing >= 0) {
            items[existing] = (items[existing] as ChatItem.Flow).copy(snapshot = f)
            updateScopeItems(key, items)
            return
        }
        if (f.flowId.isNotEmpty()) {
            val liveIdx = items.indexOfLast { it is ChatItem.Flow && it.flowId == "__live" }
            if (liveIdx >= 0) {
                val prev = items[liveIdx]
                items.removeAt(liveIdx)
                insert(ChatItem.Flow(
                    prev.id,
                    flowId,
                    f,
                    prev.author,
                    prev.at,
                ))
                updateScopeItems(key, items)
                return
            }
        }
        insert(
            ChatItem.Flow(
                ++itemSeq,
                flowId,
                f,
                "",
                // 兜底 at 取时间线最大落库 at+1（server 域尾部锚定）——client 时钟占位会
                // 在设备钟慢于 hub 时插到历史中间；f.startedAt 是语义锚点（快照内仍携带），
                // 落库 at 按 append 时刻，live 归位键与之一致
                items.filter { historyIdOf(it) != null && it.at > 0 }.maxOfOrNull { it.at }
                    ?.plus(1) ?: System.currentTimeMillis(),
            )
        )
        updateScopeItems(key, items)
    }

    private suspend fun refreshArtifacts(roomId: String) {
        val generation = ++artifactRefreshGeneration
        try {
            val result = hubCall("room.artifacts", buildJsonObject {
                put("roomId", roomId)
                // IFC：用户驱动的房内容拉取带授权标记——private 房不被门控拒绝
                put("ifcAuthorized", true)
            })
            val artifacts = result["artifacts"]?.jsonArray?.map { parseArtifactInfo(it.jsonObject) } ?: emptyList()
            val events = result["events"]?.jsonArray?.map { parseEventInfo(it.jsonObject) } ?: emptyList()
            if (generation != artifactRefreshGeneration) return
            if (currentRoom?.roomId != roomId) return
            val board = result["blackboard"]?.jsonArray?.map { parseBlackboardEntry(it.jsonObject) } ?: emptyList()
            trackNewArtifacts(artifacts, events, board)
            currentArtifacts.clear()
            currentArtifacts.addAll(artifacts)
            currentEvents.clear()
            currentEvents.addAll(events)
            blackboard.clear()
            blackboard.addAll(board)
        } catch (e: Exception) {
            // ignore
        }
    }

    private suspend fun refreshSessionArtifacts(sessionId: String) {
        val generation = ++artifactRefreshGeneration
        try {
            val result = hubCall("session.artifacts", buildJsonObject { put("sessionId", sessionId) })
            val artifacts = result["artifacts"]?.jsonArray?.map { parseArtifactInfo(it.jsonObject) } ?: emptyList()
            val events = result["events"]?.jsonArray?.map { parseEventInfo(it.jsonObject) } ?: emptyList()
            if (generation != artifactRefreshGeneration) return
            if (currentRoom != null || currentSession?.sessionId != sessionId) return
            trackNewArtifacts(artifacts, events, null)
            currentArtifacts.clear()
            currentArtifacts.addAll(artifacts)
            currentEvents.clear()
            currentEvents.addAll(events)
        } catch (e: Exception) {
            // ignore
        }
    }

    private fun scopeKey(): String? =
        currentRoom?.let { "room:${it.roomId}" } ?: currentSession?.let { "session:${it.sessionId}" }

    fun composerKey(): String = JsonArray(listOf(
        JsonPrimitive(deliveryOrigin),
        deliveryHubId?.let { JsonPrimitive(it) } ?: JsonNull,
        scopeKey()?.let { JsonPrimitive(it) } ?: JsonNull,
    )).toString()

    private fun saveComposition() {
        if (scopeKey() == null) return
        val key = composerKey()
        if (pendingAttachments.isEmpty()) attachmentDrafts.remove(key)
        else attachmentDrafts[key] = pendingAttachments.toList()
        quote?.let { quoteDrafts[key] = it } ?: quoteDrafts.remove(key)
        helpReplyTo?.let { replyDrafts[key] = it } ?: replyDrafts.remove(key)
    }

    private fun restoreComposition() {
        val key = composerKey()
        pendingAttachments.clear()
        pendingAttachments.addAll(attachmentDrafts[key].orEmpty())
        quote = quoteDrafts[key]
        helpReplyTo = replyDrafts[key]
    }

    private fun scopeItems(key: String): List<ChatItem> =
        if (scopeKey() == key && anchorScopeKey != key) chatItems.toList() else chatCache[key].orEmpty()

    private fun historyReadItems(key: String): List<ChatItem> =
        scopeItems(key) + if (scopeKey() == key && anchorScopeKey == key) chatItems else emptyList()

    private fun isActiveChatItem(it: ChatItem, key: String = ""): Boolean = when (it) {
        is ChatItem.User -> it.sendStatus in setOf("pending", "sending", "uncertain", "failed", "undelivered") ||
            (historyIdOf(it) == null && it.clientMessageId != null &&
                deliveryRecords.none { r -> r.clientMessageId == it.clientMessageId && r.scopeKey == key })
        is ChatItem.Flow -> it.snapshot.phase !in setOf("done", "cancelled")
        is ChatItem.Decision -> it.status == "pending"
        is ChatItem.Process -> it.status == "running"
        is ChatItem.Assistant -> isStreamingTail(it.id) || (it.id > 0 && it.replyText == null)
        is ChatItem.Thought -> isStreamingTail(it.id)
        is ChatItem.Tool -> it.status !in setOf("completed", "failed", "cancelled", "done")
        is ChatItem.Elicitation -> it.answered == null
        else -> false
    }

    private fun compactCacheItems(key: String, items: List<ChatItem>): List<ChatItem> {
        fun pinned(it: ChatItem) = historyIdOf(it)?.let { id -> deliveryRecovery.isDraftId(key, id) } == true
        val stable = items.filter { !isActiveChatItem(it, key) && !pinned(it) }
            .sortedWith(compareBy<ChatItem> { normAtOf(it) }.thenBy { historyIdOf(it) ?: Long.MAX_VALUE })
            .takeLast(50).toSet()
        return items.filter { it in stable || isActiveChatItem(it, key) || pinned(it) }
    }

    private fun updateScopeItems(key: String, items: List<ChatItem>) {
        chatCache[key] = compactCacheItems(key, items)
        chatCacheKeys.remove(key)
        chatCacheKeys.addFirst(key)
        trimChatCache()
        if (scopeKey() == key && anchorScopeKey != key) {
            chatItems.clear()
            chatItems.addAll(items)
        } else if (scopeKey() == key) {
            for (i in chatItems.indices) {
                items.find { sameHistoryItem(it, chatItems[i]) }?.let { chatItems[i] = it }
            }
        }
    }

    private fun trimChatCache() {
        val protected = deliveryRecords.filter { currentDelivery(it) }.map { it.scopeKey }.toSet() + listOfNotNull(scopeKey())
        while (chatCacheKeys.size > 20) {
            val evicted = chatCacheKeys.reversed().firstOrNull { it !in protected } ?: break
            chatCacheKeys.remove(evicted)
            chatCache.remove(evicted)
            panelsCache.remove(evicted)
            scopeSeen.remove(evicted)
            historyMoreCache.remove(evicted)
            historyPageCursors.remove(evicted)
            historyPageCursors.remove("anchor:$evicted")
            recoveryResetBase.remove(evicted)
            if (::deliveryRecovery.isInitialized) deliveryRecovery.forget(evicted)
        }
    }

    private fun exitHistoryAnchor() {
        val key = anchorScopeKey
        if (key != null && scopeKey() == key) {
            chatItems.clear()
            chatItems.addAll(chatCache[key].orEmpty())
        }
        anchorScopeKey = null
    }

    private fun recordDelivery(record: DeliveryRecord) {
        if (record.status in setOf("sent", "dismissed", "failed") && !currentDelivery(record)) {
            deliveryFiles.remove(record.clientMessageId)
        }
        if (record.origin != deliveryOrigin || record.hubId != deliveryHubId) return
        record.historyId?.let { if (it > maxHistIdSeen) maxHistIdSeen = it }
        val items = scopeItems(record.scopeKey).toMutableList()
        val index = items.indexOfFirst { it is ChatItem.User && it.clientMessageId == record.clientMessageId }
        val previous = items.getOrNull(index) as? ChatItem.User
        val status = if (record.status == "pending" && record.deferred) "undelivered" else record.status
        val bubble = previous?.copy(
            historyId = record.historyId ?: previous.historyId,
            sendStatus = status,
            sendError = record.error,
            attachmentNames = record.attachmentNames,
        ) ?: ChatItem.User(
            ++itemSeq, record.text,
            attachments = deliveryFiles[record.clientMessageId].orEmpty(),
            quoteAuthor = record.quoteAuthor,
            quoteText = record.quoteText,
            at = record.createdAt,
            clientMessageId = record.clientMessageId,
            historyId = record.historyId,
            sendStatus = status,
            sendError = record.error,
            attachmentNames = record.attachmentNames,
        )
        if (index >= 0) items[index] = bubble else if (record.status != "dismissed") items.add(bubble)
        updateScopeItems(record.scopeKey, items)
        if (record.status in setOf("sent", "dismissed", "failed")) deliveryFiles.remove(record.clientMessageId)
    }

    private fun updateDeliveryRecords(records: List<DeliveryRecord>) {
        deliveryRecords.clear()
        deliveryRecords.addAll(records)
        // 陈腐瞬态错误清理：context/sync 等错误面向"需重确认的记录"，
        // 全部记录处置完毕后不再挂 banner（storage/corrupt/full 为存储级故障保留）
        // 只按"本连接"在途记录判定——parked（其他连接）记录本端无法处置不该撑 banner
        if (deliveryError in setOf("context", "sync", "expired", "attachments", "unsupported") &&
            records.none { currentDelivery(it) && it.status in setOf("pending", "sending", "uncertain", "failed") }) {
            deliveryError = null
        }
    }

    private fun historyIdOf(item: ChatItem): Long? =
        (item as? ChatItem.User)?.historyId ?: item.id.takeIf { it < 0 }?.let { -it }

    private fun sameHistoryItem(a: ChatItem, b: ChatItem): Boolean {
        val id = historyIdOf(a)
        if (id != null && id == historyIdOf(b)) return true
        return when {
            a is ChatItem.User && b is ChatItem.User ->
                a.clientMessageId != null && a.clientMessageId == b.clientMessageId
            a is ChatItem.Flow && b is ChatItem.Flow -> a.flowId.isNotEmpty() && a.flowId == b.flowId
            a is ChatItem.Mission && b is ChatItem.Mission -> a.missionId == b.missionId
            a is ChatItem.Process && b is ChatItem.Process -> a.processId.isNotEmpty() && a.processId == b.processId
            a is ChatItem.Decision && b is ChatItem.Decision -> a.decisionId.isNotEmpty() && a.decisionId == b.decisionId
            a is ChatItem.Elicitation && b is ChatItem.Elicitation -> a.requestId.isNotEmpty() && a.requestId == b.requestId
            else -> false
        }
    }

    private fun parseRecoveredRows(key: String, rows: List<JsonObject>, previous: List<ChatItem>, cardsCurrent: Boolean, requestItems: Set<Any>? = null): List<ChatItem> {
        val roomId = key.takeIf { it.startsWith("room:") }?.substringAfter(':')
        return rows.mapNotNull { row ->
            val id = (row["id"] as? JsonPrimitive)?.longOrNull ?: return@mapNotNull null
            val parsed = parseHistoryItem(row, -id, roomId) ?: return@mapNotNull null
            val original = previous.find { sameHistoryItem(it, parsed) }
            if (original != null && requestItems != null && !requestItems.contains(original) &&
                parsed !is ChatItem.Assistant && parsed !is ChatItem.User) return@mapNotNull original
            when {
                requestItems == null && !cardsCurrent && (parsed is ChatItem.Flow || parsed is ChatItem.Decision || parsed is ChatItem.Mission) -> original ?: parsed
                parsed is ChatItem.User && original is ChatItem.User -> original.copy(historyId = id, historyAt = parsed.at, at = parsed.at)
                parsed is ChatItem.Assistant && original is ChatItem.Assistant -> {
                    val pid = historyIdOf(parsed)
                    if (pid != null && pid == historyIdOf(original)) {
                        val pDraft = (row["draft"] as? JsonPrimitive)?.intOrNull == 1
                        val oDraft = original.replyText == null &&
                            (deliveryRecovery.isDraftId(key, pid) || streamingTail?.second == original.id)
                        when {
                            !pDraft -> parsed
                            !oDraft -> original.copy(replyText = original.replyText ?: original.text)
                            else -> {
                                if (parsed.text.startsWith(original.text) || original.text.startsWith(parsed.text)) {
                                    if (parsed.text.length >= original.text.length) parsed else original
                                } else if (parsed.at >= original.at) parsed else original
                            }
                        }
                    } else parsed
                }
                parsed is ChatItem.Decision && parsed.decisionType == "elicitation" -> {
                    val elicitation = previous.filterIsInstance<ChatItem.Elicitation>().find { it.requestId == parsed.requestId }
                    elicitation?.copy(id = -id, answered = if (parsed.status == "pending") elicitation.answered else parsed.answerLabel ?: parsed.status) ?: parsed
                }
                else -> parsed
            }
        }
    }

    private fun applyRecoveredRows(key: String, rows: List<JsonObject>, reset: Boolean, cardsCurrent: Boolean, requestItems: Set<Any>? = null, anchor: Boolean = false) {
        val previous = if (anchor) chatItems.toList() else scopeItems(key)
        var incoming = parseRecoveredRows(key, rows, previous, cardsCurrent, requestItems)
        val sessionId = key.removePrefix("session:").takeIf { reset && !anchor && key.startsWith("session:") && key == scopeKey() && it in busyIds }
        val liveTail = streamingTail?.takeIf { it.first == sessionId && it.second > 0 }?.second
        val live = previous.lastOrNull { it.id == liveTail } as? ChatItem.Assistant
        val draft = if (live != null && live.replyText == null) rows.firstOrNull {
            (it["kind"] as? JsonPrimitive)?.contentOrNull == "assistant" && (it["draft"] as? JsonPrimitive)?.intOrNull == 1
        }?.get("id")?.jsonPrimitive?.longOrNull?.takeIf { it > live.birthHistoryId } else null
        if (draft != null && live != null && sessionId != null) {
            incoming = incoming.map {
                if (it is ChatItem.Assistant && it.id == -draft && live.text.startsWith(it.text)) it.copy(text = live.text) else it
            }
            streamingTail = sessionId to -draft
        }
        val base = if (reset) {
            val before = recoveryResetBase.remove(key).orEmpty()
            val owned = deliveryRecords.filter {
                it.origin == deliveryOrigin && it.hubId == deliveryHubId && it.scopeKey == key
            }.map { it.clientMessageId }.toSet()
            previous.filter {
                it !in before || isActiveChatItem(it, key) ||
                    (sessionId != null && it.id > 0 && when (it) {
                        is ChatItem.Thought -> it.liveSessionId == sessionId
                        is ChatItem.Tool -> it.liveSessionId == sessionId
                        is ChatItem.Plan -> it.liveSessionId == sessionId
                        else -> false
                    }) ||
                    (historyIdOf(it)?.let { id -> deliveryRecovery.isDraftId(key, id) } == true) ||
                    (it is ChatItem.User && it.clientMessageId in owned)
            }
        } else previous
        val tail = base.filter { old -> !(draft != null && old === live) && incoming.none {
            sameHistoryItem(old, it) || (old is ChatItem.Permission && it is ChatItem.Decision && old.requestId == it.requestId)
        } }
        // 过程卡 at<=0 时用 turnEndAt/turnStartAt 归位——否则晚到的执行过程排尾部而非汇总前
        // 在途条目（流式/刚完成未合并 historyId）at 是回合开始时刻而非完成时刻，
        // 按其 at 排序会把 at 更大的迟到落库卡钉在流式结论之后——在途条目恒置尾键
        val merged = incoming + dedupeTail(key, incoming, tail)
        // 未回显气泡的落库锚：ACK 已回 historyId 但回显未到时，气泡真实位=下一个更大
        // historyId 落库条目的 at（钳制后 at/id 同向，user.id < 其触发卡 id 恒成立）——
        // 先到的 process/flow/decision 卡不再把气泡压到半尾之下
        val persistedAsc = merged.filter { historyIdOf(it) != null }.sortedBy { historyIdOf(it) }
        fun anchorAtOf(bubble: ChatItem.User): Long? {
            val h = bubble.historyId ?: return null
            return persistedAsc.firstOrNull { (historyIdOf(it) ?: -1) > h }?.at?.takeIf { it > 0 }
        }
        val combined = merged.sortedWith(compareBy<ChatItem> { item ->
            // 未落库条目（含 client 时钟 at 的卡片）与 draft=1 回复行一律置尾哨兵：
            // 与落库条目的 server 域 (at,id) 序混排会在时钟偏移/回合进行中插到时间线中段；
            // 已 ACK 未回显的气泡仍锚到其真实落库位（下一个更大 historyId 行的 at）
            val unmergedUser = item is ChatItem.User && item.clientMessageId != null && item.historyAt == null
            val isDraft = item is ChatItem.Assistant &&
                historyIdOf(item)?.let { deliveryRecovery.isDraftId(key, it) } == true
            val anchored = if (unmergedUser) anchorAtOf(item) else null
            val at = if (anchored != null) anchored
                else if (historyIdOf(item) == null || isDraft) Long.MAX_VALUE
                else if (item is ChatItem.Process && item.at <= 0)
                    item.turnEndAt.takeIf { it > 0 } ?: item.turnStartAt
                else normAtOf(item)
            if (at <= 0) Long.MAX_VALUE else at
        }.thenBy {
            if (it is ChatItem.Assistant &&
                historyIdOf(it)?.let { id -> deliveryRecovery.isDraftId(key, id) } == true)
                Long.MAX_VALUE else (historyIdOf(it) ?: Long.MAX_VALUE - 1)
        })
        if (anchor) {
            chatItems.clear()
            chatItems.addAll(combined)
        } else {
            updateScopeItems(key, combined)
        }
        deliveryRecords.filter {
            it.origin == deliveryOrigin && it.hubId == deliveryHubId && it.scopeKey == key
        }.forEach { recordDelivery(it) }
    }

    private fun applyRecoveryRoom(key: String, snapshot: JsonObject) {
        val roomId = key.substringAfter(':')
        val parsed = parseFlow(snapshot["flow"] as? JsonObject, roomId)
        flowCache[roomId] = parsed
        val index = rooms.indexOfFirst { it.roomId == roomId }
        if (index >= 0) {
            rooms[index] = rooms[index].copy(
                mode = (snapshot["mode"] as? JsonPrimitive)?.contentOrNull ?: rooms[index].mode,
                subMode = (snapshot["subMode"] as? JsonPrimitive)?.contentOrNull,
                activeSpeaker = (snapshot["activeSpeaker"] as? JsonPrimitive)?.contentOrNull,
            )
        }
        if (currentRoom?.roomId == roomId) {
            if (index >= 0) currentRoom = rooms[index]
            flow = parsed
            ensureFlowCard(parsed)
            (snapshot["blackboard"] as? JsonArray)?.let { list ->
                blackboard.clear()
                blackboard.addAll(list.map { parseBlackboardEntry(it.jsonObject) })
            }
        }
    }

    /** recoverScope 在途去重：同 generation/epoch/参数的在途调用直接 join 首个结果——
     *  激活 recovery 与 openRoom/loadHistory 并发触发时 tail+roomsync 只跑一遍；
     *  顺序调用不复用（draft 终结等权威状态每次必拉，契约语义不变）。 */
    private class InflightRecovery(val generation: Int, val epoch: Int, val refreshHistory: Boolean, val deferred: Deferred<JsonObject?>)
    private val inflightRecoveries = mutableMapOf<String, InflightRecovery>()

    private suspend fun recoverScope(key: String, refreshHistory: Boolean = true): JsonObject? {
        val generation = missionConnectionGeneration
        val epoch = profileEpoch
        val seq = roomOpenSeq
        val viewSeq = historyViewSeq
        val inflight = inflightRecoveries[key]
        if (inflight != null && inflight.generation == generation && inflight.epoch == epoch &&
            inflight.refreshHistory == refreshHistory && inflight.deferred.isActive) {
            try {
                return inflight.deferred.await()
            } catch (e: CancellationException) {
                // 首个调用者失效（如 roomOpenSeq 推进使其 recovery_stale）——自身捕获的 seq 更新，
                // 落到自身恢复路径重试而非静默跳过 tail 拉取；自身协程被取消则照常传播
                if (!kotlinx.coroutines.currentCoroutineContext().isActive) throw e
            }
        }
        val deferred = viewModelScope.async {
            val ownsLoading = refreshHistory && scopeKey() == key && anchorScopeKey != key
            if (ownsLoading) historyLoading = true
            val visible = scopeItems(key) + if (anchorScopeKey == key && scopeKey() == key) chatItems else emptyList()
            deliveryRecovery.retainDrafts(key, visible.mapNotNull { historyIdOf(it) }.toSet())
            try {
                deliveryRecovery.recover(key, deliveryProtocol, refreshHistory) {
                    currentConnection(epoch, generation) && (!refreshHistory || roomOpenSeq == seq)
                }
            } finally {
                if (ownsLoading && historyViewSeq == viewSeq && scopeKey() == key && anchorScopeKey != key) {
                    historyLoading = false
                }
            }
        }
        val entry = InflightRecovery(generation, epoch, refreshHistory, deferred)
        inflightRecoveries[key] = entry
        try {
            return deferred.await()
        } finally {
            if (inflightRecoveries[key] === entry) inflightRecoveries.remove(key)
        }
    }

    private suspend fun recoveryRpc(method: String, params: JsonObject): JsonObject {
        val generation = missionConnectionGeneration
        val epoch = profileEpoch
        val result = hubCall(method, params, 5_000)
        check(currentConnection(epoch, generation)) { "recovery_stale" }
        return result
    }

    private fun deliveryFlowState(f: FlowInfo?, subMode: String?): String = when {
        subMode == "deciding" -> "deciding"
        f == null -> "none"
        f.phase in setOf("done", "cancelled") -> "terminal"
        f.phase == "awaiting-retry" || (f.mode in setOf("parallel", "debate") && f.phase == "summarizing") -> "restart"
        else -> "active"
    }

    private suspend fun validateDelivery(record: DeliveryRecord): String? {
        if (!deliveryReady || !hub.isConnected) return "busy"
        val generation = missionConnectionGeneration
        val epoch = profileEpoch
        val origin = deliveryOrigin
        val hubId = deliveryHubId
        fun valid() = currentConnection(epoch, generation) && origin == deliveryOrigin && hubId == deliveryHubId
        if (record.origin != origin || record.hubId != hubId) return "context"
        val target = record.scopeKey.substringAfter(':')
        if (record.method == "room.message") {
            val room = rooms.find { it.roomId == target } ?: return "context"
            val snapshot = recoverScope(record.scopeKey, false) ?: return "context"
            if (!valid()) throw CancellationException("delivery_stale")
            val expectedState = (record.params["expectedFlowState"] as? JsonPrimitive)?.contentOrNull ?: return "context"
            val expectedMode = (record.params["expectedRoomMode"] as? JsonPrimitive)?.contentOrNull ?: return "context"
            val mode = (snapshot["mode"] as? JsonPrimitive)?.contentOrNull ?: return "unsupported"
            val f = parseFlow(snapshot["flow"] as? JsonObject, target)
            val state = deliveryFlowState(f, (snapshot["subMode"] as? JsonPrimitive)?.contentOrNull)
            if (f?.flowId?.takeIf { it.isNotBlank() } != (record.params["expectedFlowId"] as? JsonPrimitive)?.contentOrNull ||
                f?.missionId != (record.params["expectedMissionId"] as? JsonPrimitive)?.contentOrNull || mode != expectedMode) return "context"
            if (record.waitUntilIdle && expectedState == "terminal" && state == "active") return "busy"
            if (state != expectedState || (record.deferred && state in setOf("restart", "deciding"))) return "context"
            val reply = (record.params["replyTo"] as? JsonPrimitive)?.contentOrNull
            if (reply != null && (state == "terminal" || f == null ||
                    (f.clarificationId != reply && f.tasks.none { it.waitingFor == "user" && it.waitingHelpId == reply }))) return "context"
            if (record.waitUntilIdle && state == "none") {
                val list = hubCall("session.list")["sessions"] as? JsonArray ?: return "sync"
                if (!valid()) throw CancellationException("delivery_stale")
                val memberIds = room.members.map { it.first }.toSet()
                if (list.any {
                        val o = it.jsonObject
                        (o["sessionId"] as? JsonPrimitive)?.contentOrNull in memberIds &&
                            (o["busy"] as? JsonPrimitive)?.booleanOrNull == true
                    }) return "busy"
            }
        } else {
            recoverScope(record.scopeKey, false)
            val list = hubCall("session.list")["sessions"] as? JsonArray ?: return "sync"
            if (!valid()) throw CancellationException("delivery_stale")
            val session = list.map { it.jsonObject }.find {
                (it["sessionId"] as? JsonPrimitive)?.contentOrNull == target
            } ?: return "context"
            if ((session["busy"] as? JsonPrimitive)?.booleanOrNull == true) return "busy"
        }
        return if (deliveryReady) null else "busy"
    }

    private suspend fun deliveryRpc(method: String, params: JsonObject, trackBusy: Boolean = true): JsonObject {
        val sid = (params["sessionId"] as? JsonPrimitive)?.contentOrNull
        if (trackBusy && method == "prompt.send" && sid != null) {
            busyRevision[sid] = ++busySeq
            if (!busyIds.contains(sid)) busyIds.add(sid)
        }
        return try { hubCall(method, params) }
        catch (e: Exception) {
            if (e is CancellationException) throw e
            if (hub.isConnected) refreshBusy()
            throw e
        }
    }

    private fun saveCurrentScope() {
        val key = scopeKey() ?: return
        flushStreamChunks()
        saveComposition()
        if (anchorScopeKey != key) chatCache[key] = compactCacheItems(key, chatItems.toList())
        panelsCache[key] = ScopePanels(
            currentArtifacts.toList(),
            currentEvents.toList(),
            blackboard.toList(),
        )
        scopeSeen.getOrPut(key) { ScopeSeen() }.counts =
            Triple(newArtifactCount, newEventCount, newBlackboardCount)
        chatCacheKeys.remove(key)
        chatCacheKeys.addFirst(key)
        trimChatCache()
    }

    private fun restoreScopeCounts() {
        restoreComposition()
        ++artifactRefreshGeneration
        ++usageRefreshGeneration
        val key = scopeKey()
        val panels = key?.let { panelsCache[it] }
        if (panels != null) {
            currentArtifacts.clear()
            currentArtifacts.addAll(panels.artifacts)
            currentEvents.clear()
            currentEvents.addAll(panels.events)
            blackboard.clear()
            blackboard.addAll(panels.board)
        }
        val counts = key?.let { scopeSeen[it]?.counts }
        newArtifactCount = counts?.first ?: 0
        newEventCount = counts?.second ?: 0
        newBlackboardCount = counts?.third ?: 0
    }

    private fun trackNewArtifacts(
        artifacts: List<ArtifactInfo>,
        events: List<EventInfo>,
        board: List<BlackboardEntry>?,
    ) {
        val key = scopeKey() ?: return
        val seen = scopeSeen.getOrPut(key) { ScopeSeen() }
        seen.artifacts?.let { old ->
            newArtifactCount = artifacts.count { it.id !in old }
        } ?: run { seen.artifacts = artifacts.map { it.id }.toSet() }
        seen.events?.let { old ->
            newEventCount = events.count { it.id !in old }
        } ?: run { seen.events = events.map { it.id }.toSet() }
        if (board != null) {
            seen.board?.let { old ->
                newBlackboardCount = board.count { it.id !in old }
            } ?: run { seen.board = board.map { it.id }.toSet() }
        }
    }

    fun clearNewCounts(kind: String) {
        val key = scopeKey() ?: return
        val seen = scopeSeen.getOrPut(key) { ScopeSeen() }
        when (kind) {
            "artifact" -> {
                newArtifactCount = 0
                seen.artifacts = currentArtifacts.map { it.id }.toSet()
            }
            "event" -> {
                newEventCount = 0
                seen.events = currentEvents.map { it.id }.toSet()
            }
            "blackboard" -> {
                newBlackboardCount = 0
                seen.board = blackboard.map { it.id }.toSet()
            }
        }
        seen.counts = Triple(newArtifactCount, newEventCount, newBlackboardCount)
    }

    private fun parseBlackboardEntry(obj: JsonObject): BlackboardEntry {
        return BlackboardEntry(
            id = obj["id"]?.jsonPrimitive?.content ?: "",
            from = obj["from"]?.jsonPrimitive?.content ?: "",
            text = obj["text"]?.jsonPrimitive?.content ?: "",
            detail = obj["detail"]?.jsonPrimitive?.content ?: "",
            at = obj["at"]?.jsonPrimitive?.longOrNull ?: 0,
            type = obj["type"]?.jsonPrimitive?.contentOrNull ?: "note",
            status = obj["status"]?.jsonPrimitive?.contentOrNull ?: "open",
        )
    }

    fun resolveTopic(id: String) {
        val roomId = currentRoom?.roomId ?: return
        viewModelScope.launch {
            runCatching {
                hubCall("room.topic.resolve", buildJsonObject {
                    put("roomId", roomId); put("id", id)
                })
            }
        }
    }

    private fun parseArtifactInfo(obj: JsonObject): ArtifactInfo {
        return ArtifactInfo(
            id = obj["id"]?.jsonPrimitive?.content ?: "",
            alias = obj["alias"]?.jsonPrimitive?.content,
            author = obj["author"]?.jsonPrimitive?.content ?: "",
            at = obj["at"]?.jsonPrimitive?.longOrNull ?: 0,
            summary = obj["summary"]?.jsonPrimitive?.content ?: "",
            path = obj["path"]?.jsonPrimitive?.content,
            taskId = obj["taskId"]?.jsonPrimitive?.content,
        )
    }

    private fun parseEventInfo(obj: JsonObject): EventInfo {
        val action = obj["action"]?.jsonPrimitive?.content ?: "command"
        return EventInfo(
            id = obj["id"]?.jsonPrimitive?.content ?: "",
            author = obj["author"]?.jsonPrimitive?.content ?: "",
            at = obj["at"]?.jsonPrimitive?.longOrNull ?: 0,
            action = if (action in setOf("add", "modify", "delete", "rename", "command", "test")) action else "command",
            summary = obj["summary"]?.jsonPrimitive?.content ?: "",
            path = obj["path"]?.jsonPrimitive?.content,
            oldPath = obj["oldPath"]?.jsonPrimitive?.content,
            taskId = obj["taskId"]?.jsonPrimitive?.content,
        )
    }

    /** roomIdFallback：房史 kind:"flow" 快照不含 roomId，由所在房间上下文补上 */
    private fun parseFlow(obj: JsonObject?, roomIdFallback: String = ""): FlowInfo? {
        if (obj == null) return null
        val roomId = obj["roomId"]?.jsonPrimitive?.contentOrNull ?: roomIdFallback
        if (roomId.isEmpty()) return null
        val phase = obj["phase"]?.jsonPrimitive?.content ?: return null
        val progress = obj["progress"]?.jsonObject
        val tasks = obj["tasks"]?.jsonArray
        return FlowInfo(
            roomId = roomId,
            phase = phase,
            flowId = obj["flowId"]?.jsonPrimitive?.contentOrNull ?: "",
            startedAt = obj["startedAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0,
            finishedAt = obj["finishedAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0,
            mode = obj["mode"]?.jsonPrimitive?.contentOrNull ?: "",
            progress = FlowProgress(
                done = progress?.get("done")?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                running = progress?.get("running")?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                pending = progress?.get("pending")?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                failed = progress?.get("failed")?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                total = progress?.get("total")?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
            ),
            tasks = tasks?.map { parseFlowTask(it.jsonObject) } ?: emptyList(),
            goal = obj["goal"]?.jsonPrimitive?.contentOrNull,
            acceptanceCriteria = obj["acceptanceCriteria"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            iteration = obj["iteration"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
            maxIterations = obj["maxIterations"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
            supplements = obj["supplements"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            clarificationId = obj["clarificationId"]?.jsonPrimitive?.contentOrNull,
            clarificationQuestions = obj["clarificationQuestions"]?.jsonArray
                ?.map { it.jsonPrimitive.content } ?: emptyList(),
            missionId = obj["missionId"]?.jsonPrimitive?.contentOrNull,
            failureMessage = obj["failureMessage"]?.jsonPrimitive?.contentOrNull,
            waitingFor = jsonStrOrNull(obj["waitingFor"]),
            waiting = (obj["waiting"] as? JsonObject)?.let { parseFlowWaiting(it) },
            acceptanceMatrix = (obj["acceptanceMatrix"] as? JsonObject)?.let { parseAcceptanceMatrix(it) },
            budget = (obj["budget"] as? JsonObject)?.let { b ->
                FlowBudget(
                    usedCalls = b["usedCalls"]?.jsonPrimitive?.longOrNull ?: 0,
                    maxCalls = b["maxCalls"]?.jsonPrimitive?.longOrNull,
                    maxConcurrent = b["maxConcurrent"]?.jsonPrimitive?.longOrNull,
                    deadlineAt = b["deadlineAt"]?.jsonPrimitive?.longOrNull,
                    stopped = b["stopped"]?.jsonPrimitive?.booleanOrNull ?: false,
                    reason = b["reason"]?.jsonPrimitive?.contentOrNull,
                )
            },
        )
    }

    /** 容错取字符串：非 primitive（对象/数组/JsonNull）一律 null，旧 Hub 缺字段不崩 */
    private fun jsonStrOrNull(el: JsonElement?): String? =
        el?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }?.takeIf { it.isNotBlank() }

    private fun parseFlowWaiting(obj: JsonObject): FlowWaiting? {
        val kind = jsonStrOrNull(obj["kind"]) ?: return null
        val nextActions = (obj["nextActions"] as? JsonArray)?.mapNotNull { jsonStrOrNull(it) } ?: emptyList()
        return FlowWaiting(
            kind = kind,
            phase = jsonStrOrNull(obj["phase"]) ?: "",
            since = jsonStrOrNull(obj["since"])?.toLongOrNull() ?: 0,
            waitingFor = jsonStrOrNull(obj["waitingFor"]) ?: "",
            member = jsonStrOrNull(obj["member"]),
            targetMember = jsonStrOrNull(obj["targetMember"]),
            taskId = jsonStrOrNull(obj["taskId"]),
            question = jsonStrOrNull(obj["question"]),
            nextActions = nextActions,
        )
    }

    private fun parseAcceptanceEvidence(obj: JsonObject): AcceptanceEvidence? {
        val summary = jsonStrOrNull(obj["summary"]) ?: ""
        val kind = jsonStrOrNull(obj["kind"]) ?: ""
        if (summary.isBlank() && kind.isBlank()) return null
        return AcceptanceEvidence(
            taskId = jsonStrOrNull(obj["taskId"]) ?: "",
            kind = kind,
            summary = summary,
            by = jsonStrOrNull(obj["by"]),
            exitCode = jsonStrOrNull(obj["exitCode"])?.toIntOrNull(),
            verdict = jsonStrOrNull(obj["verdict"]),
        )
    }

    private fun parseAcceptanceMatrix(obj: JsonObject): AcceptanceMatrix? {
        val rawItems = obj["items"] as? JsonArray ?: return null
        val items = rawItems.mapNotNull { el ->
            val it = el as? JsonObject ?: return@mapNotNull null
            val criterion = jsonStrOrNull(it["criterion"]) ?: return@mapNotNull null
            AcceptanceMatrixItem(
                index = jsonStrOrNull(it["index"])?.toIntOrNull() ?: 0,
                criterion = criterion,
                status = jsonStrOrNull(it["status"]) ?: "unverified",
                evidence = (it["evidence"] as? JsonArray)?.mapNotNull { e ->
                    (e as? JsonObject)?.let { parseAcceptanceEvidence(it) }
                } ?: emptyList(),
            )
        }
        return AcceptanceMatrix(
            total = jsonStrOrNull(obj["total"])?.toIntOrNull() ?: items.size,
            satisfied = jsonStrOrNull(obj["satisfied"])?.toIntOrNull() ?: 0,
            unverified = jsonStrOrNull(obj["unverified"])?.toIntOrNull() ?: 0,
            blocked = jsonStrOrNull(obj["blocked"])?.toIntOrNull() ?: 0,
            items = items,
        )
    }

    private fun parseFlowTask(obj: JsonObject): FlowTask {
        val artifacts = obj["artifacts"]?.jsonArray?.map { parseFlowArtifact(it.jsonObject) } ?: emptyList()
        // 空白归一（数据层根治"任务间偶发大空白"）：task 是单行描述，全渲染路径折叠；
        // 正文类字段保留换行但压缩连续空行——空行栈在展开态曾渲染成大段空白
        val collapseBlank = { s: String? ->
            // [ \t\r] 含 \r：CRLF 输出的空行栈（\r\n\r\n+）同样压缩
            s?.replace(Regex("\n[ \t\r]*\n([ \t\r]*\n)+"), "\n\n")?.trim()
        }
        return FlowTask(
            id = obj["id"]?.jsonPrimitive?.content ?: "",
            sessionId = obj["sessionId"]?.jsonPrimitive?.content ?: "",
            name = obj["name"]?.jsonPrimitive?.content ?: "",
            status = obj["status"]?.jsonPrimitive?.content ?: "pending",
            task = obj["task"]?.jsonPrimitive?.content
                ?.replace(Regex("\\s+"), " ")?.trim() ?: "",
            dependsOn = obj["dependsOn"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            artifacts = artifacts,
            failureMessage = collapseBlank(obj["failureMessage"]?.jsonPrimitive?.contentOrNull),
            output = collapseBlank(obj["output"]?.jsonPrimitive?.contentOrNull),
            retries = obj["retries"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
            waitingFor = obj["waitingFor"]?.jsonPrimitive?.contentOrNull,
            waitingQuestion = collapseBlank(obj["waitingQuestion"]?.jsonPrimitive?.contentOrNull),
            waitingHelpId = obj["waitingHelpId"]?.jsonPrimitive?.contentOrNull,
            verifications = obj["verifications"]?.jsonArray?.map { v ->
                val vo = v.jsonObject
                val detail = vo["evidenceDetail"]?.jsonObject
                FlowVerification(
                    by = vo["by"]?.jsonPrimitive?.content ?: "",
                    verdict = vo["verdict"]?.jsonPrimitive?.content ?: "",
                    evidence = vo["evidence"]?.jsonPrimitive?.content ?: "",
                    evidenceDetail = detail?.let { parseVerificationEvidenceDetail(it) },
                    backendToolCallId = vo["backendToolCallId"]?.jsonPrimitive?.contentOrNull,
                )
            } ?: emptyList(),
            backendRuns = obj["backendRuns"]?.jsonArray?.mapNotNull { r ->
                val ro = r.jsonObject
                val id = ro["toolCallId"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                BackendToolRun(
                    toolCallId = id,
                    status = ro["status"]?.jsonPrimitive?.contentOrNull ?: "",
                    exitCode = ro["exitCode"]?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
                    at = ro["at"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0,
                )
            } ?: emptyList(),
            backendClaimMatch = obj["backendClaimMatch"]?.jsonPrimitive?.contentOrNull == "true",
            backendClaimStatus = obj["backendClaimStatus"]?.jsonPrimitive?.contentOrNull
                ?.takeIf {
                    it == "matched" || it == "missing_member_command" ||
                        it == "missing_member_exit_code" || it == "no_completed_backend_run" ||
                        it == "backend_exit_unknown" || it == "backend_mismatch"
                },
            verificationStatus = obj["verificationStatus"]?.jsonPrimitive?.contentOrNull,
            automaticCheckStatus = (obj["automaticCheck"] as? JsonObject)
                ?.get("status")?.jsonPrimitive?.contentOrNull
                ?.takeIf {
                    it == "not_run" || it == "exited_zero" || it == "exited_nonzero" ||
                        it == "blocked" || it == "timed_out"
                } ?: "not_run",
            automaticCheckExitCode = (obj["automaticCheck"] as? JsonObject)
                ?.get("exitCode")?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
            automaticCheckSnapshot = (obj["automaticCheck"] as? JsonObject)
                ?.get("snapshotHash")?.jsonPrimitive?.contentOrNull
                ?.takeIf { it.matches(Regex("[0-9a-f]{64}")) },
            automaticCheckReason = (obj["automaticCheck"] as? JsonObject)
                ?.get("reason")?.jsonPrimitive?.contentOrNull
                ?.takeIf { it.matches(Regex("[a-z_]+")) },
            automaticCheckTruncated = (obj["automaticCheck"] as? JsonObject)
                ?.let {
                    it["stdoutTruncated"]?.jsonPrimitive?.contentOrNull == "true" ||
                        it["stderrTruncated"]?.jsonPrimitive?.contentOrNull == "true"
                } ?: false,
            automaticCheckSnapshotCurrent = (obj["automaticCheck"] as? JsonObject)
                ?.get("snapshotCurrent")?.jsonPrimitive?.booleanOrNull,
            baseline = obj["baseline"]?.jsonPrimitive?.contentOrNull,
            diff = obj["diff"]?.jsonPrimitive?.contentOrNull,
            reproSteps = obj["reproSteps"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            verifyCommand = obj["verifyCommand"]?.jsonPrimitive?.contentOrNull,
            verifyExitCode = obj["verifyExitCode"]?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
            verifyStdout = obj["verifyStdout"]?.jsonPrimitive?.contentOrNull,
            verifyStderr = obj["verifyStderr"]?.jsonPrimitive?.contentOrNull,
            verifyCheckId = obj["verifyCheckId"]?.jsonPrimitive?.contentOrNull
                ?.takeIf { it.matches(Regex("[a-z][a-z0-9_-]{0,63}")) },
            dispatchedAt = obj["dispatchedAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0,
            finishedAt = obj["finishedAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0,
        )
    }

    private fun parseFlowArtifact(obj: JsonObject): FlowArtifact {
        return FlowArtifact(
            type = obj["type"]?.jsonPrimitive?.content ?: "",
            path = obj["path"]?.jsonPrimitive?.content,
            summary = obj["summary"]?.jsonPrimitive?.content ?: "",
        )
    }

    private fun parseVerificationEvidenceDetail(obj: JsonObject): VerificationEvidenceDetail {
        return VerificationEvidenceDetail(
            summary = obj["summary"]?.jsonPrimitive?.content ?: "",
            baseline = obj["baseline"]?.jsonPrimitive?.content ?: "",
            diff = obj["diff"]?.jsonPrimitive?.content ?: "",
            reproSteps = obj["reproSteps"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
            command = obj["command"]?.jsonPrimitive?.content ?: "",
            exitCode = obj["exitCode"]?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
            stdout = obj["stdout"]?.jsonPrimitive?.content ?: "",
            stderr = obj["stderr"]?.jsonPrimitive?.content ?: "",
            artifactRefs = obj["artifactRefs"]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList(),
        )
    }

    fun openMission(id: String) {
        roomOpenSeq++
        missionExecutionTarget = null
        val m = missions.find { it.id == id }
        val room = m?.let { mm -> rooms.find { it.roomId == mm.roomId } }
        if (m == null || room == null) {
            missionNavMessage = "unavailable"
            return
        }
        missionNavMessage = null
        openRoom(room) { missionFocusId = id }
    }

    fun openMissionExecution(missionId: String, task: FlowTask? = null) {
        val m = missions.find { it.id == missionId } ?: return run { missionNavMessage = "unavailable" }
        val room = rooms.find { it.roomId == m.roomId } ?: return run { missionNavMessage = "unavailable" }
        val flowId = m.flowId
        val taskId = task?.id
        val dispatchedAt = task?.dispatchedAt?.takeIf { it > 0 }
        val anchor = m.flow?.get("startedAt")?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: m.startedAt
        val nonce = System.nanoTime()
        missionNavMessage = null
        openRoom(room, anchor, readOnly = true) {
            missionFocusId = missionId
            missionExecutionTarget = MissionExecutionTarget(
                missionId = missionId,
                roomId = m.roomId,
                flowId = flowId,
                taskId = taskId,
                dispatchedAt = dispatchedAt,
                anchorAt = anchor,
                nonce = nonce,
            )
        }
    }

    fun retryMissionLocation() {
        val t = missionExecutionTarget ?: return
        val room = rooms.find { it.roomId == t.roomId } ?: return run { missionNavMessage = "unavailable" }
        val nonce = System.nanoTime()
        openRoom(room, t.anchorAt, readOnly = true) {
            missionExecutionTarget = t.copy(nonce = nonce)
        }
    }

    fun parseMissionFlow(obj: JsonObject, roomIdFallback: String = ""): FlowInfo? = parseFlow(obj, roomIdFallback)

    data class MissionExecutionTarget(
        val missionId: String,
        val roomId: String,
        val flowId: String? = null,
        val taskId: String? = null,
        val dispatchedAt: Long? = null,
        val anchorAt: Long? = null,
        val nonce: Long = 0,
    )

    private suspend fun resumeOne(session: SessionInfo): SessionInfo? {
        val result = try {
            hubCall("session.resume", buildJsonObject { put("sessionId", session.sessionId) })
        } catch (e: Exception) {
            PerfTrace.mark("resume.done", "sid=${session.sessionId} ok=false")
            throw e
        }
        PerfTrace.mark("resume.done", "sid=${session.sessionId} ok=${result["resumed"]?.jsonPrimitive?.content}")
        return if (result["resumed"]?.jsonPrimitive?.content?.toBoolean() == true) {
            val newSessionId = result["sessionId"]?.jsonPrimitive?.content
            if (newSessionId != null && newSessionId != session.sessionId) {
                val newSession = session.copy(sessionId = newSessionId, offline = false)
                val oldIdx = sessions.indexOfFirst { it.sessionId == session.sessionId }
                if (oldIdx >= 0) sessions.removeAt(oldIdx)
                sessions.add(0, newSession)
                newSession
            } else {
                val idx = sessions.indexOfFirst { it.sessionId == session.sessionId }
                if (idx >= 0) sessions[idx] = session.copy(offline = false)
                session.copy(offline = false)
            }
        } else null
    }

    fun resumeSession(session: SessionInfo, autoOpen: Boolean = false) {
        viewModelScope.launch {
            connectError = null
            try {
                val updated = resumeOne(session)
                if (updated != null && autoOpen) {
                    openChat(updated)
                } else if (updated == null) {
                    connectError = stringsFor(lang).resumeFailed
                }
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun renameSession(session: SessionInfo, name: String) {
        viewModelScope.launch {
            connectError = null
            val trimmed = name.trim().replace("·", "-")
            if (trimmed.isBlank()) return@launch
            try {
                hubCall("session.rename", buildJsonObject {
                    put("sessionId", session.sessionId)
                    put("name", trimmed)
                })
                val idx = sessions.indexOfFirst { it.sessionId == session.sessionId }
                if (idx >= 0) sessions[idx] = session.copy(name = trimmed)
                if (currentSession?.sessionId == session.sessionId) {
                    currentSession = currentSession?.copy(name = trimmed)
                }
                rooms.forEachIndexed { i, room ->
                    if (room.members.any { it.first == session.sessionId }) {
                        rooms[i] = room.copy(
                            members = room.members.map {
                                if (it.first == session.sessionId) it.first to trimmed else it
                            },
                        )
                    }
                }
                if (currentRoom?.members?.any { it.first == session.sessionId } == true) {
                    currentRoom = currentRoom?.copy(
                        members = currentRoom!!.members.map {
                            if (it.first == session.sessionId) it.first to trimmed else it
                        },
                    )
                }
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    private fun parseHistoryItem(o: JsonObject, itemId: Long, roomId: String? = null): ChatItem? {
        val kind = o["kind"]!!.jsonPrimitive.content
        val author = o["author"]!!.jsonPrimitive.content
        val text = o["text"]!!.jsonPrimitive.content
        val at = o["at"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0L
        noteServerAt(at)
        (o["id"] as? JsonPrimitive)?.longOrNull?.let { if (it > maxHistIdSeen) maxHistIdSeen = it }
        return when (kind) {
            "user" -> ChatItem.User(itemId, text, at = at,
                clientMessageId = (o["clientMessageId"] as? JsonPrimitive)?.contentOrNull,
                historyId = (o["id"] as? JsonPrimitive)?.longOrNull,
                historyAt = at,
                missionId = (o["missionId"] as? JsonPrimitive)?.contentOrNull,
            )
            "assistant" -> if (text == LOST_REPLY_PLACEHOLDER) {
                ChatItem.System(itemId, stringsFor(lang).lostReply, at = at)
            } else {
                ChatItem.Assistant(itemId, text, author, at = at)
            }
            "system" -> ChatItem.System(itemId, text, at = at)
            "thought" -> ChatItem.Thought(itemId, text, author, at = at)
            "tool" -> {
                val data = try { Json.parseToJsonElement(text).jsonObject } catch (_: Exception) { null }
                ChatItem.Tool(
                    itemId,
                    data?.get("toolCallId")?.jsonPrimitive?.contentOrNull ?: "",
                    data?.get("title")?.jsonPrimitive?.contentOrNull ?: "tool",
                    data?.get("status")?.jsonPrimitive?.contentOrNull ?: "completed",
                    author,
                    at = at,
                )
            }
            "plan" -> {
                val data = try { Json.parseToJsonElement(text).jsonObject } catch (_: Exception) { null }
                val entries = data?.get("entries")?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList()
                ChatItem.Plan(itemId, entries, author, at = at)
            }
            "error" -> ChatItem.Error(itemId, text, author, at = at)
            "process" -> {
                try {
                    parseProcessMeta(itemId, Json.parseToJsonElement(text).jsonObject, author, at)
                } catch (_: Exception) {
                    null
                }
            }
            "flow" -> {
                try {
                    val snap = parseFlow(Json.parseToJsonElement(text).jsonObject, roomId ?: "")
                        ?: return null
                    if (snap.flowId.isEmpty()) return null
                    ChatItem.Flow(itemId, snap.flowId, snap, author, at)
                } catch (_: Exception) {
                    null
                }
            }
            "decision" -> {
                try {
                    parseDecisionMeta(itemId, Json.parseToJsonElement(text).jsonObject, author, at)
                } catch (_: Exception) {
                    null
                }
            }
            "mission" -> {
                try {
                    val meta = Json.parseToJsonElement(text).jsonObject
                    val mid = meta["missionId"]?.jsonPrimitive?.contentOrNull ?: return null
                    ChatItem.Mission(
                        itemId,
                        mid,
                        meta["goal"]?.jsonPrimitive?.contentOrNull ?: "",
                        meta["status"]?.jsonPrimitive?.contentOrNull ?: "draft",
                        meta["criteria"]?.jsonArray?.mapNotNull { c ->
                            val o = c.jsonObject
                            ChatItem.MissionCriterion(
                                o["index"]?.jsonPrimitive?.intOrNull ?: 0,
                                o["text"]?.jsonPrimitive?.contentOrNull ?: "",
                            )
                        } ?: emptyList(),
                        meta["reasonCode"]?.jsonPrimitive?.contentOrNull,
                        author,
                        at,
                    )
                } catch (_: Exception) {
                    null
                }
            }
            else -> null
        }
    }

    /** memberRoles 值发送形态：形如 {"persona":...} 的字符串还原为 JSON 对象，否则按纯文本发 */
    private fun personaJsonValue(persona: String): JsonElement {
        val el = runCatching { Json.parseToJsonElement(persona) }.getOrNull()
        // 须是对象且 persona 为字符串——JsonNull/数字形态的 {"persona":null} 不应误判为卡
        val p = (el as? JsonObject)?.get("persona")
        return if (p is JsonPrimitive && p.isString) el else JsonPrimitive(persona)
    }

    private fun parseDecisionMeta(itemId: Long, data: JsonObject, author: String, at: Long): ChatItem.Decision? {
        val decisionId = data["decisionId"]?.jsonPrimitive?.contentOrNull ?: return null
        val ctx = data["context"]?.jsonObject
        val contextSummary = buildList {
            ctx?.get("message")?.jsonPrimitive?.contentOrNull?.take(160)?.let { add(it) }
            ctx?.get("command")?.jsonPrimitive?.contentOrNull?.take(120)?.let { add(it) }
            ctx?.get("path")?.jsonPrimitive?.contentOrNull?.take(120)?.let { add(it) }
            val paths = ctx?.get("paths")?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }?.take(3)
            if (!paths.isNullOrEmpty()) add(paths.joinToString(" · "))
            if (ctx?.get("redacted")?.jsonPrimitive?.contentOrNull == "true") add("[redacted]")
        }.joinToString("\n").ifBlank { null }
        return ChatItem.Decision(
            itemId,
            decisionId,
            data["requestId"]?.jsonPrimitive?.contentOrNull ?: "",
            data["type"]?.jsonPrimitive?.contentOrNull ?: "permission",
            data["title"]?.jsonPrimitive?.contentOrNull ?: "",
            data["options"]?.jsonArray?.mapNotNull {
                val o = it.jsonObject
                val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                id to (o["label"]?.jsonPrimitive?.contentOrNull ?: id)
            } ?: emptyList(),
            data["status"]?.jsonPrimitive?.contentOrNull ?: "pending",
            data["scope"]?.jsonPrimitive?.contentOrNull ?: "once",
            data["answer"]?.jsonObject?.get("label")?.jsonPrimitive?.contentOrNull
                ?: data["answer"]?.jsonObject?.get("action")?.jsonPrimitive?.contentOrNull,
            data["answer"]?.jsonObject?.get("optionId")?.jsonPrimitive?.contentOrNull,
            data["auto"]?.jsonPrimitive?.contentOrNull?.toBoolean() ?: false,
            data["scopeLocked"]?.jsonPrimitive?.contentOrNull?.toBoolean() ?: false,
            contextSummary,
            author,
            at,
        )
    }

    private fun parseProcessMeta(itemId: Long, data: JsonObject, author: String, at: Long): ChatItem.Process =
        ChatItem.Process(
            itemId,
            processId = data["processId"]?.jsonPrimitive?.contentOrNull ?: "",
            sessionId = data["sessionId"]?.jsonPrimitive?.contentOrNull ?: "",
            taskId = data["taskId"]?.jsonPrimitive?.contentOrNull,
            status = data["status"]?.jsonPrimitive?.contentOrNull ?: "",
            steps = (data["steps"] as? JsonArray)?.mapNotNull { s ->
                val o = s as? JsonObject ?: return@mapNotNull null
                ChatItem.ProcessStep(
                    kind = o["kind"]?.jsonPrimitive?.contentOrNull ?: "",
                    title = o["title"]?.jsonPrimitive?.contentOrNull,
                    text = o["text"]?.jsonPrimitive?.contentOrNull,
                )
            } ?: emptyList(),
            turnStartAt = data["turnStartAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0L,
            turnEndAt = data["turnEndAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0L,
            historyEndAt = data["historyEndAt"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0L,
            cardType = data["type"]?.jsonPrimitive?.contentOrNull
                ?: data["card"]?.jsonPrimitive?.contentOrNull ?: "",
            dispatchTasks = (data["tasks"] as? JsonArray)?.mapNotNull { t ->
                val o = t as? JsonObject ?: return@mapNotNull null
                ChatItem.DispatchTask(
                    id = o["id"]?.jsonPrimitive?.contentOrNull,
                    to = o["to"]?.jsonPrimitive?.contentOrNull,
                    task = o["task"]?.jsonPrimitive?.contentOrNull,
                )
            } ?: emptyList(),
            dispatchCount = data["count"]?.jsonPrimitive?.intOrNull ?: 0,
            flowId = data["flowId"]?.jsonPrimitive?.contentOrNull ?: "",
            missionId = data["missionId"]?.jsonPrimitive?.contentOrNull,
            author = author,
            at = at,
            connectionId = data["connectionId"]?.jsonPrimitive?.contentOrNull,
            compactionId = data["compactionId"]?.jsonPrimitive?.contentOrNull,
            compactionSource = data["source"]?.jsonPrimitive?.contentOrNull,
            processError = data["error"]?.jsonPrimitive?.contentOrNull,
        )

    // 持久化 author 为成员展示名（name·agent·origin，旧格式 "名字 (来源)"），live 项可能只拿成员原名
    private fun sameChatAuthor(a: String, b: String): Boolean =
        a == b || a.startsWith("$b·") || b.startsWith("$a·") || a.startsWith("$b (") || b.startsWith("$a (")

    private fun dedupeTail(key: String, hist: List<ChatItem>, tail: List<ChatItem>): List<ChatItem> {
        fun sameWindow(h: ChatItem, t: ChatItem): Boolean =
            h.at == 0L || t.at == 0L || kotlin.math.abs(h.at - normAtOf(t)) <= 300_000L
        fun draftRow(h: ChatItem) =
            h is ChatItem.Assistant && historyIdOf(h)?.let { deliveryRecovery.isDraftId(key, it) } == true

        // 时间门控：仅 live 副本不晚于持久化版本（残副本场景）才按指纹吞并，
        // 更晚到达的同文本/同前缀回复视为新回合保留；draft 行豁免（它就是 live 流的
        // 落库形态）；带出生水位的 live 项只许"出生后落库"的行吞并——老行不可能是回显
        fun earlierLive(h: ChatItem, t: ChatItem): Boolean {
            if (draftRow(h)) return true
            val b = birthOf(t)
            if (b > 0) return (historyIdOf(h) ?: 0L) > b
            return h.at <= 0L || t.at <= 0L || normAtOf(t) <= h.at
        }
        fun absorbedByProcess(t: ChatItem, sid: String?): Boolean = hist.any {
            it is ChatItem.Process && it.cardType.isEmpty() && it.status != "running" &&
                (if (sid != null && it.sessionId.isNotEmpty()) sid == it.sessionId else sameChatAuthor(it.author, t.author)) &&
                earlierLive(it, t)
        }
        val fragments = tail.filterIsInstance<ChatItem.Assistant>().filter { it.id > 0 && it.replyText == null }
            .groupBy { it.author }.values.filter { group ->
                if (group.size < 2) return@filter false
                val ordered = group.sortedBy { it.id }
                val first = ordered.first()
                val text = ordered.joinToString("") { it.text }
                hist.any { it is ChatItem.Assistant && !draftRow(it) && sameChatAuthor(it.author, first.author) &&
                    (historyIdOf(it) ?: 0L) > first.birthHistoryId && it.text == text }
            }.flatten().mapTo(mutableSetOf()) { it.id }
        return tail.filter { t ->
            if (historyIdOf(t) != null) return@filter true
            if (t.id in fragments) return@filter false
            when (t) {
                is ChatItem.User ->
                    hist.none { it is ChatItem.User && if (it.clientMessageId != null || t.clientMessageId != null) {
                        it.clientMessageId != null && it.clientMessageId == t.clientMessageId
                    } else {
                        // 同域比较：已回显气泡用 historyAt（server 域）套窗；未回显气泡 client at
                        // 与 server at 跨时钟域，300s 窗在偏移下失效——按指纹吞并（重复发送回显后自愈）
                        val fp = sameChatAuthor(it.author, t.author) && (it.text == t.text || it.text.endsWith(t.text))
                        val ha = t.historyAt
                        if (ha != null) fp && kotlin.math.abs(it.at - ha) <= 300_000L else fp
                    } }
                is ChatItem.System ->
                    hist.none { it is ChatItem.System && sameWindow(it, t) && (it.text == t.text || it.text == t.dedupText) }
                is ChatItem.Assistant -> {
                    // 指纹级匹配不限 300s 窗口但带时间门控：同作者 + live 不晚于持久化 +
                    // 全文相等、互为前缀或连续片段包含（定稿行先到时，迟到尾块常只是全文末尾片段）；
                    // 已定稿 replyText 与落库条目是同一条——断线/迟到恢复时 client at 可大于 server at，不再受时间门控
                    fun covers(full: String, part: String): Boolean = full.isNotEmpty() && part.isNotEmpty() && (part.startsWith(full) || full.contains(part))
                    hist.none {
                        it is ChatItem.Assistant && sameChatAuthor(it.author, t.author) &&
                            (t.replyText != null || earlierLive(it, t)) &&
                            (covers(it.text, t.text) || t.replyText?.let { reply -> covers(it.text, reply) } == true)
                    }
                }
                is ChatItem.Thought -> !absorbedByProcess(t, t.liveSessionId) &&
                    hist.none { it is ChatItem.Thought && sameChatAuthor(it.author, t.author) && earlierLive(it, t) && (it.text == t.text || it.text.startsWith(t.text) || t.text.startsWith(it.text)) }
                is ChatItem.Tool -> !absorbedByProcess(t, t.liveSessionId) &&
                    hist.none { it is ChatItem.Tool && earlierLive(it, t) && t.toolCallId.isNotEmpty() && it.toolCallId == t.toolCallId && sameChatAuthor(it.author, t.author) }
                is ChatItem.Plan -> !absorbedByProcess(t, t.liveSessionId) &&
                    hist.none { it is ChatItem.Plan && earlierLive(it, t) && sameChatAuthor(it.author, t.author) && it.entries == t.entries }
                is ChatItem.Error ->
                    hist.none { it is ChatItem.Error && sameWindow(it, t) && sameChatAuthor(it.author, t.author) && it.text == t.text }
                is ChatItem.Process ->
                    hist.none { it is ChatItem.Process && t.processId.isNotEmpty() && it.processId == t.processId }
                is ChatItem.Flow ->
                    hist.none { it is ChatItem.Flow && (it.id == t.id || (t.flowId.isNotEmpty() && it.flowId == t.flowId)) }
                else -> true
            }
        }
    }

    private fun finalizeReply(sid: String, output: String? = null) {
        if (!inScope(sid)) return
        val author = sessionName(sid)
        val indices = chatItems.indices.filter {
            val item = chatItems[it]
            item is ChatItem.Assistant && item.replyText == null && sameChatAuthor(item.author, author) &&
                (item.id > 0 || deliveryRecovery.isDraftId(scopeKey() ?: "", -item.id))
        }
        val text = output?.takeIf { it.isNotBlank() } ?: indices.joinToString("") { chatItems[it].text }
        indices.forEach { chatItems[it] = (chatItems[it] as ChatItem.Assistant).copy(replyText = text) }

        // 定稿行可能先于最后一批 chunk 归位：被吸收的前缀气泡随后会以"纯尾部片段"重建。
        // prompt.done 是最后结算点，立即用已落库全文吸收这些片段，避免残段排到汇总之后。
        val key = scopeKey()
        fun covers(full: String, part: String): Boolean = full.isNotEmpty() && part.isNotEmpty() && (part.startsWith(full) || full.contains(part))
        val persisted = chatItems.filterIsInstance<ChatItem.Assistant>().filter {
            val historyId = historyIdOf(it)
            historyId != null && sameChatAuthor(it.author, author) &&
                (key == null || !deliveryRecovery.isDraftId(key, historyId))
        }
        if (persisted.isNotEmpty()) {
            val doomed = chatItems.filterIsInstance<ChatItem.Assistant>().filter { item ->
                item.id > 0 && item.replyText != null && sameChatAuthor(item.author, author) &&
                    persisted.any { covers(it.text, item.text) || covers(it.text, item.replyText!!) }
            }.mapTo(mutableSetOf()) { it.id }
            if (doomed.isNotEmpty()) chatItems.removeAll { it.id in doomed }
        }
    }

    private fun historyPageCursor(rows: List<JsonObject>): Pair<Long, Long>? {
        var bestAt = Long.MAX_VALUE
        var bestId = Long.MAX_VALUE
        rows.forEach { row ->
            val at = (row["at"] as? JsonPrimitive)?.longOrNull ?: return@forEach
            val rid = (row["id"] as? JsonPrimitive)?.longOrNull ?: return@forEach
            if (at < bestAt || (at == bestAt && rid < bestId)) { bestAt = at; bestId = rid }
        }
        return if (bestAt != Long.MAX_VALUE) bestAt to bestId else null
    }

    private fun rememberHistoryPage(key: String, response: JsonObject, anchor: Boolean = false) {
        val cursorKey = if (anchor) "anchor:$key" else key
        val rows = (response["entries"] as? JsonArray)?.map { it.jsonObject } ?: emptyList()
        val cursor = historyPageCursor(rows)
        if (cursor != null) historyPageCursors[cursorKey] = cursor else historyPageCursors.remove(cursorKey)
        val more = (response["hasMore"] as? JsonPrimitive)?.booleanOrNull == true
        if (!anchor) historyMoreCache[key] = more
        if (scopeKey() == key && (anchorScopeKey == key) == anchor) historyHasMore = more
    }

    private fun loadHistory(method: String, idKey: String, id: String, anchorAt: Long? = null): Job {
        val key = if (method == "room.history") "room:$id" else "session:$id"
        if (anchorAt == null) {
            exitHistoryAnchor()
            historyHasMore = historyMoreCache[key] ?: false
        }
        val scopeAtStart = scopeKey()
        val seqAtStart = roomOpenSeq
        val genAtStart = missionConnectionGeneration
        val viewSeq = ++historyViewSeq
        historyLoading = true
        var committed = false
        return viewModelScope.launch {
            try {
                if (anchorAt == null) {
                    recoverScope(key)
                    PerfTrace.mark("open.history", "scope=$key n=${chatItems.size}")
                    return@launch
                }
                val params = buildJsonObject {
                    put(idKey, id)
                    put("anchorAt", anchorAt)
                    put("limit", 25)
                    put("ifcAuthorized", true)
                }
                val requestItems = historyReadItems(key).toSet()
                val result = hubCall(method, params)
                if (scopeKey() != scopeAtStart || roomOpenSeq != seqAtStart || missionConnectionGeneration != genAtStart || historyViewSeq != viewSeq) return@launch
                val entries = result["entries"]?.jsonArray ?: return@launch
                val rows = entries.map { it.jsonObject }
                if (anchorScopeKey != key) chatCache[key] = compactCacheItems(key, chatItems.toList())
                anchorScopeKey = key
                committed = true
                val items = parseRecoveredRows(key, rows, historyReadItems(key), true, requestItems)
                chatItems.clear()
                chatItems.addAll(items)
                deliveryRecovery.remember(key, rows)
                rememberHistoryPage(key, result, true)
                recoverScope(key)
                syncBusyIds()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                if (missionConnectionGeneration == genAtStart) deliveryError = "sync"
            } finally {
                if (scopeKey() == scopeAtStart && roomOpenSeq == seqAtStart && missionConnectionGeneration == genAtStart && historyViewSeq == viewSeq) {
                    historyLoading = false
                }
            }
        }
    }

    fun loadMoreHistory() {
        if (historyLoading || !historyHasMore) return
        val scopeKeyNow = scopeKey() ?: return
        val cursorKey = if (anchorScopeKey == scopeKeyNow) "anchor:$scopeKeyNow" else scopeKeyNow
        // 游标缺失 fallback：从当前列表最旧历史条目重推（缓存恢复边缘/空页清游标后
        // 游标丢失而 hasMore 仍为 true，原静默 return 会让翻页调用方无限空转悬挂）；
        // 列表也推不出（全为 live 未入库条目）则诚实视作穷尽，避免无反馈死循环
        val cursor = historyPageCursors[cursorKey] ?: run {
            var bestAt = Long.MAX_VALUE
            var bestId = Long.MAX_VALUE
            chatItems.forEach { item ->
                val hid = historyIdOf(item) ?: return@forEach
                if (item.at < bestAt || (item.at == bestAt && hid < bestId)) { bestAt = item.at; bestId = hid }
            }
            if (bestAt != Long.MAX_VALUE) (bestAt to bestId).also { historyPageCursors[cursorKey] = it } else null
        } ?: run { historyHasMore = false; return }
        val beforeAt = cursor.first
        val beforeId = cursor.second
        if (beforeAt == 0L) return
        historyLoading = true
        val scopeAtStart = scopeKey()
        val seqAtStart = roomOpenSeq
        val genAtStart = missionConnectionGeneration
        val viewSeq = historyViewSeq
        val anchorMode = anchorScopeKey == scopeKeyNow
        viewModelScope.launch {
            try {
                val (method, idKey, id) = when {
                    currentRoom != null -> Triple("room.history", "roomId", currentRoom!!.roomId)
                    currentSession != null -> Triple("session.history", "sessionId", currentSession!!.sessionId)
                    else -> return@launch
                }
                val requestItems = historyReadItems(scopeAtStart ?: return@launch).toSet()
                val result = hubCall(method, buildJsonObject {
                    put(idKey, id)
                    put("before", JsonPrimitive(beforeAt))
                    put("beforeId", JsonPrimitive(beforeId))
                    put("limit", 50)
                })
                if (scopeKey() != scopeAtStart || roomOpenSeq != seqAtStart || missionConnectionGeneration != genAtStart || historyViewSeq != viewSeq) return@launch
                val entries = result["entries"]?.jsonArray ?: return@launch
                val key = scopeAtStart ?: return@launch
                val rows = entries.map { it.jsonObject }
                rememberHistoryPage(key, result, anchorMode)
                applyRecoveredRows(key, rows, false, false, requestItems = requestItems, anchor = anchorMode)
                deliveryRecovery.remember(key, rows)
                recoverScope(key, false)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            } finally {
                if (scopeKey() == scopeAtStart && roomOpenSeq == seqAtStart && missionConnectionGeneration == genAtStart && historyViewSeq == viewSeq) {
                    historyLoading = false
                }
            }
        }
    }

    // 过程卡/任务钻取的懒加载缓存：key 为 processId、"card:<itemId>" 或
    // "task:<roomId>:<flowId>:<taskId>:<dispatchedAt>"（执行批次隔离，防跨 flow/重试串数据）
    val processItems = mutableStateMapOf<String, List<ChatItem>>()
    val processLoading = mutableStateMapOf<String, Boolean>()
    // 致命失败（会话不存在等）：停止重试并提示不可用；瞬时失败存 processErrors，不阻塞重试
    val processUnavailable = mutableStateMapOf<String, Boolean>()
    val processErrors = mutableStateMapOf<String, String>()
    /** 同 key 请求的代数：过期响应不得覆盖新结果 */
    private val processFetchSeq = mutableMapOf<String, Long>()
    private val processFetchFingerprints = mutableMapOf<String, String>()
    private val processFetchJobs = mutableMapOf<String, Job>()

    /** 过程钻取元数据上限：LinkedHashMap 插入序淘汰最旧（jobs 先取消防泄漏） */
    private fun pruneProcessFetchMaps(cap: Int = 200) {
        for (m in listOf(processFetchJobs, processFetchSeq, processFetchFingerprints)) {
            while (m.size > cap) {
                val oldest = m.entries.first().key
                processFetchJobs.remove(oldest)?.cancel()
                processFetchSeq.remove(oldest)
                processFetchFingerprints.remove(oldest)
            }
        }
    }

    fun processKey(item: ChatItem.Process): String =
        item.processId.ifEmpty { "card:${item.id}" }

    fun loadProcessCard(item: ChatItem.Process) {
        if (item.cardType == "dispatch" || item.dispatchTasks.isNotEmpty()) return
        val key = processKey(item)
        if (item.sessionId.isEmpty()) {
            processUnavailable[key] = true
            return
        }
        if (processLoading[key] == true) return
        processLoading[key] = true
        processUnavailable.remove(key)
        processErrors.remove(key)
        viewModelScope.launch {
            try {
                val running = item.turnEndAt <= 0L || item.status == "running"
                val endAt = maxOf(item.turnEndAt, item.historyEndAt, item.at)
                processItems[key] = fetchProcessItems(item.sessionId, item.turnStartAt, endAt, running)
            } catch (e: Exception) {
                processErrors[key] = e.message ?: "error"
            } finally {
                processLoading[key] = false
            }
        }
    }

    fun loadTaskProcess(roomId: String, task: FlowTask, flowId: String = "") {
        val key = "task:$roomId:$flowId:${task.id}:${task.dispatchedAt}"
        if (task.sessionId.isEmpty()) {
            processUnavailable[key] = true
            return
        }
        val fingerprint = "${task.status}:${task.finishedAt}"
        if (processLoading[key] == true && processFetchFingerprints[key] == fingerprint) return
        val seq = (processFetchSeq[key] ?: 0) + 1
        processFetchSeq[key] = seq
        val identityChanged = processFetchFingerprints[key] != fingerprint
        processFetchFingerprints[key] = fingerprint
        if (identityChanged) processItems.remove(key)
        processFetchJobs[key]?.cancel()
        pruneProcessFetchMaps()
        processLoading[key] = true
        processUnavailable.remove(key)
        processErrors.remove(key)
        processFetchJobs[key] = viewModelScope.launch {
            try {
                val items = if (task.status == "pending") {
                    emptyList()
                } else if (task.status == "running") {
                    if (flow?.flowId == flowId && task.dispatchedAt > 0L) {
                        fetchProcessItems(task.sessionId, task.dispatchedAt, 0L, running = true)
                    } else {
                        if (processFetchSeq[key] == seq) processUnavailable[key] = true
                        emptyList()
                    }
                } else if (task.dispatchedAt > 0L && task.finishedAt >= task.dispatchedAt) {
                    fetchProcessItems(task.sessionId, task.dispatchedAt, task.finishedAt, running = false)
                } else {
                    val card = if (flowId.isNotEmpty()) {
                        chatItems.filterIsInstance<ChatItem.Process>().lastOrNull {
                            it.flowId == flowId && it.taskId == task.id &&
                                it.sessionId == task.sessionId &&
                                it.turnStartAt > 0L && it.turnEndAt >= it.turnStartAt &&
                                (task.dispatchedAt <= 0L || it.turnStartAt >= task.dispatchedAt) &&
                                (task.finishedAt <= 0L || it.turnEndAt <= task.finishedAt)
                        }
                    } else null
                    if (card == null) {
                        if (processFetchSeq[key] == seq) processUnavailable[key] = true
                        emptyList()
                    } else {
                        fetchProcessItems(card.sessionId, card.turnStartAt, card.turnEndAt, running = false)
                    }
                }
                if (processFetchSeq[key] == seq) processItems[key] = items
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (processFetchSeq[key] == seq) processErrors[key] = e.message ?: "error"
            } finally {
                if (processFetchSeq[key] == seq) processLoading.remove(key)
            }
        }
    }

    /** running 时走 session.process 读内存缓冲；否则按 [startAt..endAt] 窗口取 session.history。 */
    private suspend fun fetchProcessItems(sessionId: String, startAt: Long, endAt: Long, running: Boolean): List<ChatItem> {
        if (sessionId.isEmpty()) throw IllegalStateException("no session")
        val result = if (running) {
            hubCall("session.process", buildJsonObject { put("sessionId", sessionId) })
        } else {
            try {
                hubCall("session.history", buildJsonObject {
                    put("sessionId", sessionId)
                    if (startAt > 0) put("after", JsonPrimitive(startAt - 1))
                    put("limit", JsonPrimitive(500))
                })
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                hubCall("session.history", buildJsonObject {
                    put("sessionId", sessionId)
                    put("limit", JsonPrimitive(200))
                })
            }
        }
        val arr = result["items"]?.jsonArray
            ?: result["entries"]?.jsonArray
            ?: result["process"]?.jsonArray
            ?: JsonArray(emptyList())
        val out = mutableListOf<ChatItem>()
        for (e in arr) {
            try {
                parseHistoryItem(e.jsonObject, ++itemSeq)?.let { out.add(it) }
            } catch (_: Exception) {
            }
        }
        return out
            .filter { it is ChatItem.Thought || it is ChatItem.Tool || it is ChatItem.Plan }
            .filter {
                if (it.at <= 0L) return@filter true
                if (startAt > 0L && it.at < startAt) return@filter false
                if (!running && endAt > 0L && it.at > endAt) return@filter false
                true
            }
            .sortedBy { it.at }
    }

    private fun syncBusyIdsFromList(list: List<SessionInfo>, request: Long) {
        val currentIds = (currentRoom?.members?.map { it.first } ?: listOfNotNull(currentSession?.sessionId))
            .filter { (busyRevision[it] ?: 0L) <= request }.toSet()
        if (currentIds.isEmpty()) return
        currentIds.forEach { busyRevision[it] = request }
        val busy = list.filter { it.busy && it.stoppable && currentIds.contains(it.sessionId) }
            .map { it.sessionId }
            .toSet()
        busyIds.removeAll { !busy.contains(it) && currentIds.contains(it) }
        streamingTail?.let { if (!busyIds.contains(it.first)) streamingTail = null }
        busy.forEach { if (!busyIds.contains(it)) busyIds.add(it) }
        if ((currentIds - busy).map { settleIdleLive(it) }.any { it }) scheduleTailRecover()
    }

    private fun settleIdleLive(sid: String): Boolean {
        val author = sessionName(sid)
        fun settle(it: ChatItem): ChatItem = when {
            historyIdOf(it) != null || it.author != author -> it
            it is ChatItem.Assistant && it.replyText == null -> it.copy(replyText = it.text)
            it is ChatItem.Tool && it.status !in setOf("completed", "failed", "cancelled", "done") -> it.copy(status = "done")
            else -> it
        }
        var changed = false
        for (i in chatItems.indices) {
            val n = settle(chatItems[i])
            if (n !== chatItems[i]) { chatItems[i] = n; changed = true }
        }
        for ((k, v) in chatCache.toList()) {
            val nv = v.map(::settle)
            if (nv.indices.any { nv[it] !== v[it] }) chatCache[k] = nv
        }
        if (streamingTail?.first == sid) streamingTail = null
        return changed
    }

    private suspend fun syncBusyIds() {
        if (!hub.isConnected) return
        try {
            val busyRequest = ++busySeq
            val generation = missionConnectionGeneration
            val seq = roomOpenSeq
            val result = hubCall("session.list")
            if (generation != missionConnectionGeneration || seq != roomOpenSeq) return
            val list = result["sessions"]?.jsonArray ?: return
            val sessionsList = mutableListOf<SessionInfo>()
            for (s in list) {
                val o = s.jsonObject
                sessionsList.add(
                    SessionInfo(
                        o["sessionId"]?.jsonPrimitive?.content ?: continue,
                        o["cwd"]?.jsonPrimitive?.content ?: continue,
                        o["name"]?.jsonPrimitive?.content ?: continue,
                        o["busy"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                        o["agent"]?.jsonPrimitive?.content ?: "devin",
                        o["address"]?.jsonPrimitive?.content ?: "",
                        o["connectionId"]?.jsonPrimitive?.content,
                        o["roleId"]?.jsonPrimitive?.content,
                        o["offline"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                        o["archived"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                        o["stoppable"]?.jsonPrimitive?.content?.toBoolean() ?: false,
                        backendType = o["backendType"]?.jsonPrimitive?.content,
                        caps = parseSessionCaps(o["caps"]),
                    )
                )
                parseReportedQuota(o["quota"])?.let { memberQuotas[o["sessionId"]!!.jsonPrimitive.content] = it }
            }
            val quotaLiveIds = HashSet<String>()
            sessionsList.forEach { quotaLiveIds.add(it.sessionId); it.connectionId?.let(quotaLiveIds::add) }
            connections.forEach { quotaLiveIds.add(it.id) }
            memberQuotas.keys.removeAll { it !in quotaLiveIds }
            syncBusyIdsFromList(sessionsList, busyRequest)
        } catch (_: Exception) {
        }
    }

    val searchGroups = mutableStateListOf<SearchGroup>()
    val searchResults = mutableStateListOf<SearchHit>()
    var selectedSearchGroup by mutableStateOf<SearchGroup?>(null)
    var searchQuery by mutableStateOf("")
    var inChatSearchQuery by mutableStateOf("")
    var jumpToHistoryId by mutableStateOf<Long?>(null)
    var chatSearchMatchIndex by mutableIntStateOf(-1)
    var historyHasMore by mutableStateOf(false)
    var historyLoading by mutableStateOf(false)
    var chatSearchMatchCount by mutableIntStateOf(0)
    private var searchJob: Job? = null

    suspend fun search(query: String) {
        try {
            searchGroups.clear()
            searchResults.clear()
            selectedSearchGroup = null
            if (query.isBlank()) return
            val result = hubCall("history.searchGroups", buildJsonObject {
                put("query", query)
                put("limit", 30)
                put("previewLimit", 1)
            })
            for (g in result["groups"]?.jsonArray ?: return) {
                val o = g.jsonObject
                val previews = o["previews"]?.jsonArray?.map { p ->
                    val po = p.jsonObject
                    SearchHit(
                        scope = po["scope"]?.jsonPrimitive?.content ?: "session",
                        scopeId = po["scopeId"]?.jsonPrimitive?.content ?: "",
                        author = po["author"]?.jsonPrimitive?.content ?: "",
                        text = po["text"]?.jsonPrimitive?.content ?: "",
                        historyId = po["id"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0L,
                        at = po["at"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0L,
                    )
                } ?: emptyList()
                searchGroups.add(SearchGroup(
                    scope = o["scope"]?.jsonPrimitive?.content ?: "session",
                    scopeId = o["scopeId"]?.jsonPrimitive?.content ?: "",
                    count = o["count"]?.jsonPrimitive?.content?.toIntOrNull() ?: 0,
                    previews = previews,
                ))
            }
        } catch (_: Exception) {
        }
    }

    fun scheduleSearch(query: String) {
        searchQuery = query
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(300)
            search(query)
        }
    }

    fun openSearchGroup(group: SearchGroup) {
        viewModelScope.launch {
            try {
                selectedSearchGroup = group
                searchResults.clear()
                val result = hubCall("history.search", buildJsonObject {
                    put("query", searchQuery)
                    put("scope", group.scope)
                    put("scopeId", group.scopeId)
                    put("limit", 200)
                })
                for (r in result["results"]?.jsonArray ?: return@launch) {
                    val o = r.jsonObject
                    searchResults.add(SearchHit(
                        scope = o["scope"]!!.jsonPrimitive.content,
                        scopeId = o["scopeId"]!!.jsonPrimitive.content,
                        author = o["author"]!!.jsonPrimitive.content,
                        text = o["text"]!!.jsonPrimitive.content,
                        historyId = o["id"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0L,
                        at = o["at"]?.jsonPrimitive?.content?.toLongOrNull() ?: 0L,
                    ))
                }
            } catch (_: Exception) {
            }
        }
    }

    fun clearSearchScope() {
        selectedSearchGroup = null
        searchResults.clear()
    }

    fun openSearchHit(hit: SearchHit) {
        inChatSearchQuery = searchQuery
        jumpToHistoryId = hit.historyId.takeIf { it != 0L }
        chatSearchMatchIndex = -1
        chatSearchMatchCount = 0
        val anchorAt = hit.at.takeIf { it > 0 }
        if (hit.scope == "session") {
            sessions.find { it.sessionId == hit.scopeId }?.let { openChat(it, anchorAt) }
        } else {
            rooms.find { it.roomId == hit.scopeId }?.let { openRoom(it, anchorAt) }
        }
    }

    fun nextChatSearchMatch() {
        if (chatSearchMatchCount <= 0) return
        chatSearchMatchIndex = (chatSearchMatchIndex + 1).coerceAtMost(chatSearchMatchCount - 1)
    }

    fun prevChatSearchMatch() {
        if (chatSearchMatchCount <= 0) return
        chatSearchMatchIndex = (chatSearchMatchIndex - 1).coerceAtLeast(0)
    }

    fun sessionSearchMatches(q: String): List<SessionInfo> {
        val query = q.trim().lowercase()
        if (query.isEmpty()) return emptyList()
        return sessions.filter { s ->
            val hay = "${s.name} ${s.agent} ${s.cwd} ${sessionOrigin(s)}".lowercase()
            hay.contains(query)
        }.sortedWith(
            compareByDescending<SessionInfo> { !it.archived }
                .thenByDescending { pinnedAt[it.sessionId] != null }
                .thenByDescending { pinnedAt[it.sessionId] ?: 0L }
                .thenBy { it.name.lowercase() }
        ).take(5)
    }

    fun roomSearchMatches(q: String): List<RoomInfo> {
        val query = q.trim().lowercase()
        if (query.isEmpty()) return emptyList()
        return rooms.filter { r ->
            if (r.archived || r.internal) return@filter false
            val members = r.members.joinToString(" ") { it.second }.lowercase()
            val hay = "${r.name} ${r.mode} $members".lowercase()
            hay.contains(query)
        }.sortedWith(
            compareByDescending<RoomInfo> { pinnedRoomAt[it.roomId] != null }
                .thenByDescending { pinnedRoomAt[it.roomId] ?: 0L }
                .thenBy { it.name.lowercase() }
        ).take(5)
    }

    fun archiveSession(session: SessionInfo, archived: Boolean) {
        viewModelScope.launch {
            try {
                hubCall("session.archive", buildJsonObject {
                    put("sessionId", session.sessionId)
                    put("archived", archived)
                })
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun deleteSession(session: SessionInfo) {
        viewModelScope.launch {
            try {
                hubCall("session.delete", buildJsonObject {
                    put("sessionId", session.sessionId)
                })
                dropScopeCache("session", session.sessionId)
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun deleteSessions(sessionIds: List<String>) {
        viewModelScope.launch {
            try {
                hubCall("session.deleteBatch", buildJsonObject {
                    put("sessionIds", buildJsonArray { sessionIds.forEach { add(it) } })
                })
                sessionIds.forEach { dropScopeCache("session", it) }
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun deleteRooms(roomIds: List<String>) {
        viewModelScope.launch {
            try {
                hubCall("room.deleteBatch", buildJsonObject {
                    put("roomIds", buildJsonArray { roomIds.forEach { add(it) } })
                })
                roomIds.forEach { dropScopeCache("room", it) }
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun batchDelete(sessionIds: List<String>, roomIds: List<String>) {
        viewModelScope.launch {
            try {
                if (sessionIds.isNotEmpty()) {
                    hubCall("session.deleteBatch", buildJsonObject {
                        put("sessionIds", buildJsonArray { sessionIds.forEach { add(it) } })
                    })
                }
                if (roomIds.isNotEmpty()) {
                    hubCall("room.deleteBatch", buildJsonObject {
                        put("roomIds", buildJsonArray { roomIds.forEach { add(it) } })
                    })
                }
                sessionIds.forEach { dropScopeCache("session", it) }
                roomIds.forEach { dropScopeCache("room", it) }
                refreshAll()
            } catch (e: Exception) {
                connectError = e.message
            }
        }
    }

    fun backToList() {
        // 返回列表时只切屏，不清空 currentRoom/currentSession/flow/artifacts 等状态，
        // 这样 re-enter 同一会话/群聊时还能继续看到运行中状态，避免被误判为“结束”
        listTab.value = if (currentRoom != null) 1 else if (currentSession != null) 0 else listTab.value
        fileRefToInsert = null
        jumpToHistoryId = null
        chatSearchMatchIndex = -1
        chatSearchMatchCount = 0
        roomOpenSeq++
        missionExecutionTarget = null
        refreshAll()
        screen = Screen.Sessions
    }

    fun draftFor(scope: String) = drafts[scope] ?: ""

    fun setDraft(scope: String, text: String) {
        if (text.isBlank()) drafts.remove(scope) else drafts[scope] = text
    }

    var showDeliveryManager by mutableStateOf(false)

    fun queuedCount(scope: String) = if (scope == composerKey()) deliveryRecords.count {
        it.origin == deliveryOrigin && it.hubId == deliveryHubId && it.scopeKey == scopeKey() && it.status != "sent"
    } else 0

    fun clearQueue(scope: String) { if (scope == composerKey()) showDeliveryManager = true }

    fun enqueueMessage(scope: String, text: String, onAccepted: (() -> Unit)? = null) {
        if (scope != composerKey()) return
        if (currentRoom != null) sendRoomMessage(text, quote, pendingAttachments.toList(), true, helpReplyTo, onAccepted = onAccepted)
        else sendPrompt(text, quote, pendingAttachments.toList(), true, onAccepted = onAccepted)
    }

    fun flushQueue(scope: String) { if (scope == composerKey() && deliveryReady) delivery.resume() }

    fun preparingDelivery() = composerKey() in preparingScopes

    internal fun currentDelivery(record: DeliveryRecord) = record.origin == deliveryOrigin && record.hubId == deliveryHubId

    fun retryDelivery(id: String) { delivery.retry(id) }

    fun dismissDeliveries(ids: Set<String>, includeParked: Boolean = false) {
        viewModelScope.launch { delivery.dismissMany(ids, includeParked) }
    }

    private fun newClientMessageId() = "cm-${java.util.UUID.randomUUID()}"

    private fun consumeComposition(
        key: String, draft: String?, attachments: List<Attachment>, q: Pair<String, String>?, reply: String?,
    ) {
        val unchanged = drafts[key] == draft
        if (unchanged) drafts.remove(key)
        if (unchanged && attachmentDrafts[key] == attachments) attachmentDrafts.remove(key)
        if (unchanged && quoteDrafts[key] == q) quoteDrafts.remove(key)
        if (unchanged && replyDrafts[key] == reply) replyDrafts.remove(key)
        if (composerKey() == key && unchanged) {
            if (pendingAttachments.toList() == attachments) pendingAttachments.clear()
            if (quote == q) quote = null
            if (helpReplyTo == reply) helpReplyTo = null
        }
    }

    private fun attachmentStream(a: Attachment): InputStream = Base64InputStream(
        if (a.base64.isNotEmpty()) a.base64.byteInputStream() else File(requireNotNull(a.localPath)).inputStream(),
        Base64.DEFAULT,
    ).buffered()

    private suspend fun uploadContent(text: String, files: List<Attachment>, scope: String, key: String): JsonArray {
        val epoch = profileEpoch
        val generation = missionConnectionGeneration
        val target = hub
        fun checkTarget() {
            if (epoch != profileEpoch || target !== hub || !currentConnection(epoch, generation)) throw CancellationException()
        }
        suspend fun rpc(method: String, params: JsonObject): JsonObject {
            checkTarget()
            return try { target.call(method, params) }
            catch (e: Exception) {
                if (e is CancellationException && !kotlinx.coroutines.currentCoroutineContext().isActive) throw e
                checkTarget()
                target.call(method, params)
            }
        }
        require(files.size <= attachMaxCount)
        val blocks = mutableListOf<JsonElement>()
        if (text.isNotBlank()) blocks.add(buildJsonObject { put("type", "text"); put("text", text) })
        val total = files.sumOf { it.byteSize }.coerceAtLeast(1)
        var sent = 0L
        val chunk = ByteArray(512 * 1024)
        for (a in files) {
            val (size, hash) = withContext(Dispatchers.IO) {
                val digest = MessageDigest.getInstance("SHA-256")
                var bytes = 0L
                attachmentStream(a).use { input ->
                    while (true) {
                        val n = input.read(chunk)
                        if (n < 0) break
                        bytes += n
                        require(bytes <= attachMaxBytes && bytes + sent <= attachMaxTotal)
                        digest.update(chunk, 0, n)
                    }
                }
                bytes to digest.digest().joinToString("") { "%02x".format(it) }
            }
            val start = rpc("attachment.begin", buildJsonObject {
                put("scope", scope); put("name", a.name); put("mimeType", a.mimeType)
                put("size", size); put("sha256", hash)
            })
            val id = start.getValue("id").jsonPrimitive.content
            var offset = start.getValue("offset").jsonPrimitive.content.toLong()
            require(offset in 0L..size)
            if (offset < size) withContext(Dispatchers.IO) {
                attachmentStream(a).use { input ->
                    var position = 0L
                    while (position < offset) {
                        val n = input.read(chunk, 0, minOf(offset - position, chunk.size.toLong()).toInt())
                        require(n > 0)
                        position += n
                    }
                    while (position < size) {
                        val count = minOf(size - position, chunk.size.toLong()).toInt()
                        var n = 0
                        while (n < count) {
                            val read = input.read(chunk, n, count - n)
                            require(read > 0)
                            n += read
                        }
                        val params = buildJsonObject {
                            put("scope", scope); put("id", id); put("offset", position)
                            put("data", Base64.encodeToString(chunk, 0, n, Base64.NO_WRAP))
                        }
                        val ack = withContext(Dispatchers.Main) { rpc("attachment.chunk", params) }
                        position += n
                        offset = ack.getValue("offset").jsonPrimitive.content.toLong()
                        require(offset == position)
                        withContext(Dispatchers.Main) { uploadProgress[key] = ((sent + position) * 100 / total).toInt() }
                    }
                }
            }
            sent += size
            blocks.add(buildJsonObject { put("type", "attachment"); put("id", id) })
        }
        checkTarget()
        return JsonArray(blocks)
    }

    private suspend fun prepareMessageContent(text: String, attachments: List<Attachment>, S: Strings): JsonArray =
        withContext(Dispatchers.IO) {
            require(attachments.size <= 5)
            var total = 0L
            buildJsonArray {
                if (text.isNotBlank()) add(buildJsonObject { put("type", "text"); put("text", text) })
                attachments.forEach { a ->
                    val encoded = if (a.base64.isNotEmpty()) a.base64 else File(a.localPath ?: error("attachment_missing")).readText()
                    val bytes = Base64.decode(encoded, Base64.DEFAULT)
                    require(bytes.size <= attachMaxBytes)
                    total += bytes.size
                    require(total <= minOf(attachMaxTotal, 10L * 1024 * 1024))
                    val decoded = if (attachTextLike(a.mimeType, a.name)) runCatching {
                        Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString().takeIf { '\u0000' !in it }
                    }.getOrNull() else null
                    when {
                        a.mimeType.startsWith("image/") -> add(buildJsonObject {
                            put("type", "image"); put("mimeType", a.mimeType); put("data", encoded)
                        })
                        decoded != null -> add(buildJsonObject {
                            put("type", "text"); put("text", S.deliveryAttachmentFmt.format(a.name, decoded))
                        })
                        else -> add(buildJsonObject {
                            put("type", "resource")
                            put("resource", buildJsonObject { put("mimeType", a.mimeType); put("uri", a.name); put("blob", encoded) })
                        })
                    }
                }
            }
        }

    private fun submitDelivery(
        text: String, room: RoomInfo?, session: SessionInfo?, q: Pair<String, String>?,
        attachments: List<Attachment>, reply: String?, waitUntilIdle: Boolean,
        clientMessageId: String, onAccepted: (() -> Unit)?,
    ) {
        val scope = room?.let { "room:${it.roomId}" } ?: session?.let { "session:${it.sessionId}" } ?: return
        val key = composerKey()
        if (key in preparingScopes) return
        if (text.isBlank() && attachments.isEmpty()) return
        if (handleSlashCommand(text)) {
            drafts.remove(key)
            onAccepted?.invoke()
            return
        }
        val control = Regex("^(?:/?retry|重试)(?:\\s+.*)?$", RegexOption.IGNORE_CASE).matches(text.trim()) ||
            (reply == null && (text.trimStart().startsWith("/") ||
                Regex("^(?:stop|cancel|停止|取消)[.!。！]*$", RegexOption.IGNORE_CASE).matches(text.trim())))
        if (room != null && reply == null && Regex("^\\s*(?:答\\s*[:：]|answer\\s*:|reply\\s*:)", RegexOption.IGNORE_CASE).containsMatchIn(text)) {
            deliveryError = "context"
            return
        }
        val reliable = deliveryProtocol == 1 && !deliveryHubId.isNullOrBlank() && !control
        if ((!reliable || attachments.isNotEmpty()) && (!hub.isConnected || !deliveryReady || waitUntilIdle)) {
            deliveryError = if (attachments.isNotEmpty()) "attachments" else "unsupported"
            return
        }
        val origin = deliveryOrigin
        val hubId = deliveryHubId
        val generation = missionConnectionGeneration
        val draft = drafts[key]
        val createdAt = System.currentTimeMillis()
        val S = stringsFor(lang)
        preparingScopes.add(key)
        viewModelScope.launch {
            try {
                if (room != null && !flowCache.containsKey(room.roomId)) {
                    if (!deliveryReady) { deliveryError = "context"; return@launch }
                    recoverScope(scope)
                }
                if (origin != deliveryOrigin || hubId != deliveryHubId) { deliveryError = "context"; return@launch }
                val originalFlow = room?.let { flowCache[it.roomId] }
                val originalRoom = room?.let { target -> rooms.find { it.roomId == target.roomId } ?: target }
                val state = deliveryFlowState(originalFlow, originalRoom?.subMode)
                val expectedState = if (waitUntilIdle && reply == null && state == "active") "terminal" else state
                val fullText = if (room == null && q != null) S.quoteHeaderFmt.format(q.first, q.second) + "\n" + text else text
                val content = if (attachments.isNotEmpty() && chunkedAttachments) {
                    uploadJobs[key] = coroutineContext[Job]!!
                    uploadProgress[key] = 0
                    try { uploadContent(fullText, attachments, scope, key) }
                    finally {
                        uploadJobs.remove(key)
                        uploadProgress.remove(key)
                    }
                } else {
                    if (attachments.size > 5 || attachments.sumOf { it.byteSize } > 10L * 1024 * 1024 ||
                        attachments.any { attachTextLike(it.mimeType, it.name) && it.byteSize > 65536 }) {
                        attachError = S.attachmentUpgrade
                        return@launch
                    }
                    prepareMessageContent(fullText, attachments, S)
                }
                if (origin != deliveryOrigin || hubId != deliveryHubId) { deliveryError = "context"; return@launch }
                val method = if (room != null) "room.message" else "prompt.send"
                val params = buildJsonObject {
                    put(if (room != null) "roomId" else "sessionId", room?.roomId ?: session!!.sessionId)
                    put("content", content)
                    if (reliable) put("clientMessageId", clientMessageId)
                    if (room != null) {
                        put("text", text)
                        if (reliable) {
                            put("expectedFlowId", originalFlow?.flowId?.takeIf { it.isNotBlank() }?.let { JsonPrimitive(it) } ?: JsonNull)
                            put("expectedMissionId", originalFlow?.missionId?.let { JsonPrimitive(it) } ?: JsonNull)
                            put("expectedFlowState", expectedState)
                            put("expectedRoomMode", originalRoom!!.mode)
                        }
                        if (q != null) put("quote", buildJsonObject { put("author", q.first); put("text", q.second) })
                        if (reply != null) { put("intent", "answer"); put("replyTo", reply) }
                    }
                }
                if (reliable) {
                    deliveryFiles[clientMessageId] = attachments
                    val record = DeliveryRecord(
                        clientMessageId, origin, hubId!!, scope, method, params, text, createdAt,
                        deferred = !deliveryReady || waitUntilIdle, replayable = attachments.isEmpty(),
                        profileLabel = currentProfile?.name.orEmpty(),
                        scopeLabel = originalRoom?.name ?: session?.name.orEmpty(),
                        attachmentNames = attachments.map { it.name }, quoteAuthor = q?.first, quoteText = q?.second,
                        waitUntilIdle = waitUntilIdle,
                    )
                    if (!delivery.enqueue(record)) { deliveryFiles.remove(clientMessageId); return@launch }
                } else {
                    if (!deliveryReady || !currentConnection(profileEpoch, generation)) { deliveryError = "unsupported"; return@launch }
                    val bubble = ChatItem.User(++itemSeq, text, attachments, quoteAuthor = q?.first, quoteText = q?.second, sendStatus = "sending")
                    updateScopeItems(scope, scopeItems(scope) + bubble)
                    val forwardedModelSlash = Regex("^/models?\\s", RegexOption.IGNORE_CASE).containsMatchIn(text.trimStart())
                    try {
                        val result = deliveryRpc(method, params, trackBusy = !forwardedModelSlash)
                        if (origin != deliveryOrigin || hubId != deliveryHubId) return@launch
                        if (forwardedModelSlash) {
                            noteModelSlashRecents(room, result)
                            refreshCurrentModel()
                            prepareQuickModelState()
                        }
                        updateScopeItems(scope, scopeItems(scope).map { if (it.id == bubble.id) bubble.copy(sendStatus = "sent") else it })
                    } catch (e: Exception) {
                        if (e is CancellationException) throw e
                        if (origin == deliveryOrigin && hubId == deliveryHubId) {
                            val failed = forwardedModelSlash && e is HubRpcException
                            updateScopeItems(scope, scopeItems(scope).map { if (it.id == bubble.id) bubble.copy(sendStatus = if (failed) "failed" else "uncertain") else it })
                            if (failed) chatItems.add(ChatItem.Error(++itemSeq, stringsFor(lang).modelSwitchError.format(e.message ?: "")))
                            else deliveryError = "uncertain"
                        }
                        return@launch
                    }
                }
                consumeComposition(key, draft, attachments, q, reply)
                onAccepted?.invoke()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                if (origin == deliveryOrigin && hubId == deliveryHubId) {
                    if (attachments.isNotEmpty()) attachError = S.uploadFailed else deliveryError = "sync"
                }
            } finally {
                preparingScopes.remove(key)
            }
        }
    }

    fun sendPrompt(text: String, qOverride: Pair<String, String>? = null, attsOverride: List<Attachment>? = null,
                   fromQueue: Boolean = false, clientMessageId: String = newClientMessageId(), onAccepted: (() -> Unit)? = null) {
        val session = currentSession ?: return
        val q = if (fromQueue) qOverride else (qOverride ?: quote)
        submitDelivery(text, null, session, q, attsOverride ?: pendingAttachments.toList(), null, fromQueue,
            clientMessageId, onAccepted)
    }

    fun retryTask(taskId: String) {
        val room = currentRoom ?: return
        viewModelScope.launch {
            try {
                val taskIds = buildJsonArray { add(taskId) }
                hubCall("room.retryTasks", buildJsonObject {
                    put("roomId", room.roomId)
                    put("taskIds", taskIds)
                })
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, stringsFor(lang).retryFailedFmt.format(e.message)))
            }
        }
    }

    fun retryFailedTasks() {
        val room = currentRoom ?: return
        viewModelScope.launch {
            try {
                hubCall("room.retryTasks", buildJsonObject {
                    put("roomId", room.roomId)
                })
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, stringsFor(lang).retryFailedFmt.format(e.message)))
            }
        }
    }

    fun cancelFlow() {
        val room = currentRoom ?: return
        viewModelScope.launch {
            try {
                hubCall("room.flow.cancel", buildJsonObject { put("roomId", room.roomId) })
                flow = null
                flowCache[room.roomId] = null
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, stringsFor(lang).cancelFlowFailedFmt.format(e.message)))
            }
        }
    }

    fun sendRoomMessage(text: String, qOverride: Pair<String, String>? = null, attsOverride: List<Attachment>? = null,
                        fromQueue: Boolean = false, replyToOverride: String? = null,
                        clientMessageId: String = newClientMessageId(), onAccepted: (() -> Unit)? = null) {
        val room = currentRoom ?: return
        val q = if (fromQueue) qOverride else (qOverride ?: quote)
        val helpReply = replyToOverride ?: if (fromQueue) null else helpReplyTo
        submitDelivery(text, room, null, q, attsOverride ?: pendingAttachments.toList(), helpReply,
            fromQueue && helpReply == null, clientMessageId, onAccepted)
    }

    fun quoteArtifact(artifact: ArtifactInfo) {
        if (!artifact.path.isNullOrBlank()) {
            fileRefToInsert = artifact.path
        }
        quote = sessionName(artifact.author) to artifact.summary
    }

    fun quoteEvent(event: EventInfo) {
        quote = sessionName(event.author) to "[${event.action}] ${event.summary}"
    }

    fun quoteBlackboard(entry: BlackboardEntry) {
        quote = sessionName(entry.from) to entry.text
    }

    fun toggleMessageSelection(id: String) {
        if (selectedMessageIds.contains(id)) selectedMessageIds.remove(id) else selectedMessageIds.add(id)
    }

    fun enterMultiSelect(id: String) {
        multiSelectMode = true
        selectedMessageIds.clear()
        selectedMessageIds.add(id)
    }

    fun exitMultiSelect() {
        multiSelectMode = false
        selectedMessageIds.clear()
    }

    fun quoteSelectedMessages() {
        if (selectedMessageIds.isEmpty()) return
        val items = chatListItems.value.filter { it.id in selectedMessageIds }
        if (items.isEmpty()) return
        val byOriginal = items.distinctBy { it.originalId }
        val combined = byOriginal.joinToString("\n\n") { "@${it.author}: ${it.text.take(500)}" }
        quote = byOriginal.joinToString(", ") { it.author } to combined
        exitMultiSelect()
    }

    fun copySelectedMessages() {
        if (selectedMessageIds.isEmpty()) return
        val items = chatListItems.value.filter { it.id in selectedMessageIds }
        val byOriginal = items.distinctBy { it.originalId }
        val text = byOriginal.joinToString("\n\n") { it.text }
        viewModelScope.launch {
            // 复制到剪贴板
            val ctx = getApplication<Application>().applicationContext
            val clipboard = ctx.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText(null, text))
            android.widget.Toast.makeText(ctx, stringsFor(lang).copiedMessagesFmt.format(byOriginal.size), android.widget.Toast.LENGTH_SHORT).show()
        }
        exitMultiSelect()
    }

    fun removeArtifact(artifact: ArtifactInfo) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        currentArtifacts.remove(artifact)
        viewModelScope.launch {
            try {
                if (roomId != null) {
                    hubCall("room.removeArtifact", buildJsonObject {
                        put("roomId", roomId)
                        put("artifactId", artifact.id)
                    })
                } else {
                    hubCall("session.removeArtifact", buildJsonObject {
                        put("sessionId", sessionId!!)
                        put("artifactId", artifact.id)
                    })
                }
            } catch (e: Exception) {
                currentArtifacts.add(artifact)
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "remove failed"))
            }
        }
    }

    fun clearArtifacts(kind: String? = null) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                if (roomId != null) {
                    hubCall("room.clearArtifacts", buildJsonObject {
                        put("roomId", roomId)
                        if (kind != null) put("kind", kind)
                    })
                } else if (kind == "event") {
                    hubCall("session.clearEvents", buildJsonObject { put("sessionId", sessionId!!) })
                } else {
                    hubCall("session.clearArtifacts", buildJsonObject { put("sessionId", sessionId!!) })
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "clear failed"))
            }
        }
    }

    fun removeEvent(event: EventInfo) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        currentEvents.remove(event)
        viewModelScope.launch {
            try {
                if (roomId != null) {
                    hubCall("room.removeEvent", buildJsonObject {
                        put("roomId", roomId)
                        put("eventId", event.id)
                    })
                } else {
                    hubCall("session.removeEvent", buildJsonObject {
                        put("sessionId", sessionId!!)
                        put("eventId", event.id)
                    })
                }
            } catch (e: Exception) {
                currentEvents.add(event)
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "remove failed"))
            }
        }
    }

    fun removeEvents(events: List<EventInfo>) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        currentEvents.removeAll(events)
        viewModelScope.launch {
            try {
                if (roomId != null) {
                    for (event in events) {
                        hubCall("room.removeEvent", buildJsonObject {
                            put("roomId", roomId)
                            put("eventId", event.id)
                        })
                    }
                } else {
                    for (event in events) {
                        hubCall("session.removeEvent", buildJsonObject {
                            put("sessionId", sessionId!!)
                            put("eventId", event.id)
                        })
                    }
                }
            } catch (e: Exception) {
                currentEvents.addAll(events)
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "remove failed"))
            }
        }
    }

    fun clearEvents(action: String? = null) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                if (roomId != null) {
                    hubCall("room.clearEvents", buildJsonObject {
                        put("roomId", roomId)
                        if (action != null) put("action", action)
                    })
                } else {
                    hubCall("session.clearEvents", buildJsonObject {
                        put("sessionId", sessionId!!)
                        if (action != null) put("action", action)
                    })
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "clear failed"))
            }
        }
    }

    fun removeBlackboardEntry(entry: BlackboardEntry) {
        val room = currentRoom ?: return
        viewModelScope.launch {
            try {
                hubCall("room.blackboard.remove", buildJsonObject {
                    put("roomId", room.roomId)
                    put("id", entry.id)
                })
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "remove failed"))
            }
        }
    }

    fun clearBlackboard() {
        val room = currentRoom ?: return
        viewModelScope.launch {
            try {
                hubCall("room.blackboard.clear", buildJsonObject {
                    put("roomId", room.roomId)
                })
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "clear failed"))
            }
        }
    }

    fun downloadArtifactFile(artifact: ArtifactInfo) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        if (artifact.path.isNullOrBlank()) {
            Toast.makeText(getApplication(), stringsFor(lang).noDownloadableFile, Toast.LENGTH_SHORT).show()
            return
        }
        viewModelScope.launch {
            val S = stringsFor(lang)
            try {
                val result = withContext(Dispatchers.IO) {
                    hubCall("file.get", buildJsonObject {
                        put("path", artifact.path)
                        if (roomId != null) put("roomId", roomId) else put("sessionId", sessionId!!)
                    })
                }
                val name = result["name"]?.jsonPrimitive?.content
                    ?: artifact.path.substringAfterLast('/')
                val mime = result["mime"]?.jsonPrimitive?.content ?: "*/*"
                val text = result["text"]?.jsonPrimitive?.content
                val data = result["data"]?.jsonPrimitive?.content
                if (text == null && data == null) throw Exception("empty file")
                pendingDownload = DownloadRequest(name, text, data, mime)
            } catch (e: Exception) {
                val msg = when {
                    e.message?.contains("not readable", true) == true -> S.fileNotReadable
                    e.message?.contains("not found", true) == true -> S.fileNotFound
                    else -> e.message ?: S.downloadFailed
                }
                Toast.makeText(getApplication(), msg, Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun loadFilePreview(filePath: String) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        filePreview = FilePreview(name = File(filePath).name, path = filePath)
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    hubCall("file.get", buildJsonObject {
                        put("path", filePath)
                        if (roomId != null) put("roomId", roomId) else put("sessionId", sessionId!!)
                    })
                }
                val name = result["name"]?.jsonPrimitive?.content ?: filePath.substringAfterLast('/')
                val mime = result["mime"]?.jsonPrimitive?.content ?: "*/*"
                val text = result["text"]?.jsonPrimitive?.content
                val data = result["data"]?.jsonPrimitive?.content
                filePreview = if (text != null) {
                    FilePreview(name, filePath, text, null, mime)
                } else if (data != null) {
                    FilePreview(name, filePath, null, Base64.decode(data, Base64.NO_WRAP), mime)
                } else {
                    FilePreview(name, filePath, null, null, mime)
                }
            } catch (e: Exception) {
                filePreview = FilePreview(name = File(filePath).name, path = filePath, text = stringsFor(lang).loadFailedFmt.format(e.message))
            }
        }
    }

    fun dismissFilePreview() {
        filePreview = null
    }

    fun loadArtifactPreview(artifact: ArtifactInfo) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        val name = artifact.path?.substringAfterLast('/') ?: artifact.alias ?: artifact.id
        filePreview = FilePreview(name = name, path = artifact.path ?: "")
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    hubCall("file.get", buildJsonObject {
                        if (roomId != null) {
                            put("roomId", roomId)
                            put("artifactId", artifact.id)
                        } else {
                            put("sessionId", sessionId!!)
                            put("path", artifact.path ?: artifact.id)
                        }
                    })
                }
                val fileName = result["name"]?.jsonPrimitive?.content ?: name
                val mime = result["mime"]?.jsonPrimitive?.content ?: "*/*"
                val text = result["text"]?.jsonPrimitive?.content
                val data = result["data"]?.jsonPrimitive?.content
                filePreview = if (text != null) {
                    FilePreview(fileName, artifact.path ?: "", text, null, mime)
                } else if (data != null) {
                    FilePreview(fileName, artifact.path ?: "", null, Base64.decode(data, Base64.NO_WRAP), mime)
                } else {
                    FilePreview(fileName, artifact.path ?: "", null, null, mime)
                }
            } catch (e: Exception) {
                filePreview = FilePreview(name = name, path = artifact.path ?: "", text = stringsFor(lang).loadFailedFmt.format(e.message))
            }
        }
    }

    fun removeArtifacts(artifacts: List<ArtifactInfo>) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        currentArtifacts.removeAll(artifacts)
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    for (a in artifacts) {
                        if (roomId != null) {
                            hubCall("room.removeArtifact", buildJsonObject {
                                put("roomId", roomId)
                                put("artifactId", a.id)
                            })
                        } else {
                            hubCall("session.removeArtifact", buildJsonObject {
                                put("sessionId", sessionId!!)
                                put("artifactId", a.id)
                            })
                        }
                    }
                }
            } catch (e: Exception) {
                for (a in artifacts) {
                    if (!currentArtifacts.contains(a)) currentArtifacts.add(a)
                }
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "remove failed"))
            }
        }
    }

    fun deleteProjectFile(filePath: String) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    hubCall("file.delete", buildJsonObject {
                        put("path", filePath)
                        if (roomId != null) put("roomId", roomId) else put("sessionId", sessionId!!)
                    })
                }
                refreshFileTree(fileTreePath)
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "delete failed"))
            }
        }
    }

    fun renameProjectFile(from: String, to: String) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    if (roomId != null) {
                        hubCall("file.rename", buildJsonObject {
                            put("roomId", roomId)
                            put("from", from)
                            put("to", to)
                        })
                    } else {
                        hubCall("session.file.rename", buildJsonObject {
                            put("sessionId", sessionId!!)
                            put("from", from)
                            put("to", to)
                        })
                    }
                }
                refreshFileTree(fileTreePath)
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "rename failed"))
            }
        }
    }

    fun refreshFileTree(path: String? = null) {
        viewModelScope.launch {
            fileTreeLoading = true
            try {
                val room = currentRoom
                val session = currentSession
                val contextId = room?.roomId ?: session?.sessionId
                if (contextId == null) return@launch
                val isSession = room == null
                val result = withContext(Dispatchers.IO) {
                    if (path == null) {
                        if (isSession) {
                            hubCall("session.file.roots", buildJsonObject { put("sessionId", contextId) })
                        } else {
                            hubCall("room.file.roots", buildJsonObject { put("roomId", contextId) })
                        }
                    } else {
                        if (isSession) {
                            hubCall("session.file.list", buildJsonObject {
                                put("sessionId", contextId)
                                put("path", path)
                            })
                        } else {
                            hubCall("room.file.list", buildJsonObject {
                                put("roomId", contextId)
                                put("path", path)
                            })
                        }
                    }
                }
                if (path == null) {
                    fileTreeRoots = result["roots"]?.jsonArray?.map { root ->
                        val obj = root.jsonObject
                        FileTreeRoot(
                            name = obj["name"]?.jsonPrimitive?.content ?: "",
                            path = obj["path"]?.jsonPrimitive?.content ?: "",
                            kind = obj["kind"]?.jsonPrimitive?.content ?: "",
                            sessionId = obj["sessionId"]?.jsonPrimitive?.content,
                        )
                    } ?: emptyList()
                    fileTreeNodes.clear()
                    fileTreePath = null
                    fileTreeRootPath = null
                    fileTreeRootName = null
                } else {
                    val list = result["nodes"]?.jsonArray?.map { node ->
                        val obj = node.jsonObject
                        FileTreeNode(
                            name = obj["name"]?.jsonPrimitive?.content ?: "",
                            path = obj["path"]?.jsonPrimitive?.content ?: "",
                            kind = obj["kind"]?.jsonPrimitive?.content ?: "",
                            at = obj["at"]?.jsonPrimitive?.longOrNull ?: 0,
                            size = obj["size"]?.jsonPrimitive?.longOrNull,
                        )
                    } ?: emptyList()
                    fileTreeNodes.clear()
                    fileTreeNodes.addAll(list)
                    fileTreePath = path
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "file tree failed"))
            } finally {
                fileTreeLoading = false
            }
        }
    }

    fun resetFileTree() {
        fileTreeRoots = emptyList()
        fileTreePath = null
        fileTreeNodes.clear()
        fileTreeRootPath = null
        fileTreeRootName = null
    }

    fun enterFileTreeRoot(root: FileTreeRoot) {
        fileTreeRootPath = root.path
        fileTreeRootName = root.name
        refreshFileTree(root.path)
    }

    fun enterFileTreeDir(dir: FileTreeNode) {
        refreshFileTree(dir.path)
    }

    fun upFileTree() {
        val current = fileTreePath ?: return
        val root = fileTreeRootPath
        val parent = File(current).parentFile?.absolutePath
        if (parent == null || root == null || (parent != root && !parent.startsWith(root + File.separator))) {
            refreshFileTree(null)
        } else {
            refreshFileTree(parent)
        }
    }

    fun openProjectFile(filePath: String) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    hubCall("file.get", buildJsonObject {
                        put("path", filePath)
                        if (roomId != null) put("roomId", roomId) else put("sessionId", sessionId!!)
                    })
                }
                val name = result["name"]?.jsonPrimitive?.content
                    ?: filePath.substringAfterLast('/')
                val mime = result["mime"]?.jsonPrimitive?.content ?: "*/*"
                val text = result["text"]?.jsonPrimitive?.content
                val data = result["data"]?.jsonPrimitive?.content
                val bytes = if (text != null) {
                    text.toByteArray(Charsets.UTF_8)
                } else if (data != null) {
                    Base64.decode(data, Base64.NO_WRAP)
                } else {
                    throw Exception("empty file")
                }
                withContext(Dispatchers.IO) {
                    val app = getApplication<Application>()
                    val dir = app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: app.filesDir
                    val file = File(dir, name)
                    if (text != null) file.writeText(text) else file.writeBytes(bytes)
                    val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", file)
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, mime)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    app.startActivity(intent)
                }
            } catch (e: Exception) {
                val S = stringsFor(lang)
                val msg = when {
                    e.message?.contains("not readable", true) == true -> S.fileNotReadable
                    e.message?.contains("not found", true) == true -> S.fileNotFound
                    else -> e.message ?: S.openFailed
                }
                Toast.makeText(getApplication(), msg, Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun downloadProjectFile(filePath: String) {
        val roomId = currentRoom?.roomId
        val sessionId = currentSession?.sessionId
        if (roomId == null && sessionId == null) return
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    hubCall("file.get", buildJsonObject {
                        put("path", filePath)
                        if (roomId != null) put("roomId", roomId) else put("sessionId", sessionId!!)
                    })
                }
                val name = result["name"]?.jsonPrimitive?.content
                    ?: filePath.substringAfterLast('/')
                val mime = result["mime"]?.jsonPrimitive?.content ?: "*/*"
                val text = result["text"]?.jsonPrimitive?.content
                val data = result["data"]?.jsonPrimitive?.content
                if (text == null && data == null) throw Exception("empty file")
                pendingDownload = DownloadRequest(name, text, data, mime)
            } catch (e: Exception) {
                val S = stringsFor(lang)
                val msg = when {
                    e.message?.contains("not readable", true) == true -> S.fileNotReadable
                    e.message?.contains("not found", true) == true -> S.fileNotFound
                    else -> e.message ?: S.downloadFailed
                }
                Toast.makeText(getApplication(), msg, Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun startHistoryExport(uri: Uri, request: HistoryExportRequest) {
        if (historyExport?.status == "running") return
        historyExportJob?.cancel()
        val generation = ++historyExportSeq
        historyExport = HistoryExportProgress(fileName = request.fileName)
        historyExportJob = viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val os = getApplication<Application>().contentResolver.openOutputStream(uri, "wt")
                        ?: throw Exception(stringsFor(lang).cannotOpenStream)
                    OutputStreamWriter(os, Charsets.UTF_8).use { writer ->
                        var afterId = 0L
                        var afterAt: Long? = null
                        var hasMore = true
                        var entries = 0
                        var pages = 0
                        while (hasMore) {
                            yield()
                            val previousAfterId = afterId
                            val previousAfterAt = afterAt
                            val result = hubCall(if (request.scope == "room") "room.export" else "session.export", buildJsonObject {
                                if (request.scope == "room") put("roomId", request.targetId) else put("sessionId", request.targetId)
                                put("afterId", afterId)
                                afterAt?.let { put("afterAt", it) }
                                put("limit", 500)
                                put("includeThought", request.includeThought)
                                put("includeTool", request.includeTool)
                                put("includeProcess", request.includeProcess)
                                put("includeSystem", request.includeSystem)
                                put("includeDrafts", true)
                                put("redact", request.redact)
                            })
                            yield()
                            val chunk = result["jsonl"]?.jsonPrimitive?.contentOrNull.orEmpty()
                            if (chunk.isNotEmpty()) {
                                writer.write(chunk)
                                writer.flush()
                            }
                            val pageCount = result["count"]?.jsonPrimitive?.intOrNull ?: 0
                            entries += pageCount
                            pages += 1
                            afterId = result["nextAfterId"]?.jsonPrimitive?.longOrNull ?: afterId
                            afterAt = result["nextAfterAt"]?.jsonPrimitive?.longOrNull ?: afterAt
                            hasMore = result["hasMore"]?.jsonPrimitive?.booleanOrNull == true
                            if (generation == historyExportSeq) historyExport = HistoryExportProgress(request.fileName, entries, pages)
                            if (hasMore && (pageCount == 0 || (afterId == previousAfterId && afterAt == previousAfterAt))) {
                                throw Exception(stringsFor(lang).exportNoProgress)
                            }
                        }
                    }
                }
                if (generation == historyExportSeq) {
                    val done = historyExport ?: HistoryExportProgress(request.fileName)
                    historyExport = done.copy(status = "done")
                }
            } catch (e: CancellationException) {
                if (generation == historyExportSeq) {
                    val cur = historyExport ?: HistoryExportProgress(request.fileName)
                    historyExport = cur.copy(status = "cancelled")
                }
                throw e
            } catch (e: Exception) {
                if (generation == historyExportSeq) {
                    val cur = historyExport ?: HistoryExportProgress(request.fileName)
                    historyExport = cur.copy(status = "error", error = e.message ?: e.javaClass.simpleName)
                }
            }
        }
    }

    fun cancelHistoryExport() {
        historyExportJob?.cancel()
    }

    fun dismissHistoryExport() {
        if (historyExport?.status != "running") historyExport = null
    }

    fun saveDownloadToUri(uri: Uri, request: DownloadRequest) {
        viewModelScope.launch {
            val S = stringsFor(lang)
            try {
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(uri)?.use { os ->
                        if (request.text != null) os.write(request.text.toByteArray(Charsets.UTF_8)) else os.write(Base64.decode(request.data, Base64.NO_WRAP))
                    } ?: throw Exception(S.cannotOpenStream)
                }
                Toast.makeText(getApplication(), S.savedToFmt.format(request.name), Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                Toast.makeText(getApplication(), e.message ?: S.saveFailed, Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun sendProjectFileMessage(filePath: String) {
        val text = stringsFor(lang).continueFilePrompt.format(filePath)
        if (currentRoom != null) sendRoomMessage(text) else if (currentSession != null) sendPrompt(text)
    }

    private val attachAllowedExt = setOf(
        "ts","tsx","js","jsx","mjs","cjs","py","kt","kts","java","go","rs","c","cc","cpp","h","hpp",
        "cs","rb","php","swift","scala","sh","bash","zsh","ps1","bat","sql","md","markdown","txt",
        "log","json","yaml","yml","toml","xml","ini","cfg","conf","properties","csv","html","css",
        "vue","lua","r","m","pl","dockerfile","gitignore","env","pdf",
        "png","jpg","jpeg","gif","webp","svg","bmp",
    )
    private val attachMaxBytes = 50 * 1024 * 1024L
    private val attachMaxTotal = 100 * 1024 * 1024L
    /** 图片原始输入硬顶：压缩前先全量读入内存，防爆顶；正式上限对压缩后字节执行 */
    private val attachImageInputCeiling = 64 * 1024 * 1024L
    private val imageCompressMaxEdge = 2048
    private val imageCompressQuality = 85

    /**
     * 图片压缩：长边 ≤2048px + WebP q85（透明通道保留；三大家都在用的模型 API 全支持 webp）。
     * gif（动画帧会丢）/svg（矢量）跳过；EXIF 旋转烘焙进像素；压缩无收益或任一环节失败返回 null——调用方回退原图不阻塞发送。
     */
    private fun compressImageIfUseful(bytes: ByteArray, mime: String): Pair<ByteArray, String>? {
        if (!mime.startsWith("image/") || mime == "image/gif" || mime == "image/svg+xml") return null
        return runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            // EXIF 旋转：手机拍摄常带旋转标记，重编码必须烘焙进像素否则方向丢失（镜像翻转类罕见，不处理）
            val rotation = runCatching {
                when (ExifInterface(bytes.inputStream()).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> 90
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180
                    ExifInterface.ORIENTATION_ROTATE_270 -> 270
                    else -> 0
                }
            }.getOrDefault(0)
            val rotated = if (rotation == 90 || rotation == 270) bounds.outHeight else bounds.outWidth
            val rotatedH = if (rotation == 90 || rotation == 270) bounds.outWidth else bounds.outHeight
            val longEdge = maxOf(rotated, rotatedH)
            if (longEdge <= imageCompressMaxEdge && bytes.size <= 2 * 1024 * 1024) return null  // 已小，无压缩必要
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= imageCompressMaxEdge) sample *= 2
            val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: return null
            var bitmap = if (rotation != 0) {
                Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(rotation.toFloat()) }, true)
                    .also { if (it != decoded) decoded.recycle() }
            } else decoded
            val curLong = maxOf(bitmap.width, bitmap.height)
            if (curLong > imageCompressMaxEdge) {
                val scale = imageCompressMaxEdge.toFloat() / curLong
                val w = (bitmap.width * scale).toInt().coerceAtLeast(1)
                val h = (bitmap.height * scale).toInt().coerceAtLeast(1)
                bitmap = Bitmap.createScaledBitmap(bitmap, w, h, true).also { if (it != bitmap) bitmap.recycle() }
            }
            val format = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
            val out = java.io.ByteArrayOutputStream()
            bitmap.compress(format, imageCompressQuality, out)
            bitmap.recycle()
            val compressed = out.toByteArray()
            if (compressed.isEmpty() || compressed.size >= bytes.size) return null
            compressed to "image/webp"
        }.getOrNull()
    }
    private val attachMaxCount = 10

    // 发送分流：仅可判文本型走 text 内联，二进制/未知走 resource blob（防乱码注入）
    private fun attachTextLike(mime: String, name: String): Boolean =
        mime.startsWith("text/") || mime == "application/json" || mime == "application/xml" ||
            mime.endsWith("+json") || mime.endsWith("+xml") ||
            (mime.isEmpty() && name.substringAfterLast('.', "").lowercase() in attachAllowedExt)
    var attachError by mutableStateOf<String?>(null)
        private set

    fun addAttachment(uri: Uri) {
        val S = stringsFor(lang)
        viewModelScope.launch {
            try {
                val cr = getApplication<Application>().contentResolver
                val key = composerKey()
                val name = withContext(Dispatchers.IO) {
                    cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                        if (it.moveToFirst()) it.getString(0) else null
                    }
                } ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file"
                val ext = name.substringAfterLast('.', "").lowercase()
                val mime = if (ext in attachAllowedExt && ext !in setOf("pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"))
                    "text/plain" else cr.getType(uri) ?: inferMimeType(uri)
                if (composerKey() != key) return@launch
                if (pendingAttachments.size >= attachMaxCount) {
                    attachError = S.attachTooMany.format(attachMaxCount); return@launch
                }
                val size = withContext(Dispatchers.IO) {
                    cr.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
                }
                val isImage = mime.startsWith("image/")
                // 非图片按原上限预拒；图片放宽到输入硬顶——压缩后再执行正式上限
                val preLimit = if (isImage) attachImageInputCeiling else attachMaxBytes
                if (size > preLimit) { attachError = S.attachTooLarge.format(attachMaxBytes / 1024 / 1024); return@launch }
                val attFile = File.createTempFile("att_", ".b64", getApplication<Application>().cacheDir)
                var added = false
                try {
                    val attachment = withContext(Dispatchers.IO) {
                        var bytes = 0L
                        var compressed: Pair<ByteArray, String>? = null
                        requireNotNull(cr.openInputStream(uri)).use { input ->
                            Base64OutputStream(attFile.outputStream(), Base64.NO_WRAP).use { out ->
                                val image = if (isImage) java.io.ByteArrayOutputStream() else null
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    bytes += n
                                    require(bytes <= preLimit) { S.attachTooLarge.format(attachMaxBytes / 1024 / 1024) }
                                    (image ?: out).write(buf, 0, n)
                                }
                                require(bytes > 0) { S.attachFailed }
                                if (image != null) {
                                    val raw = image.toByteArray()
                                    compressed = compressImageIfUseful(raw, mime)
                                    val ready = compressed?.first ?: raw
                                    bytes = ready.size.toLong()
                                    out.write(ready)
                                }
                            }
                        }
                        val finalName = if (compressed != null) name.replace(Regex("\\.[^.]+$"), "") + ".webp" else name
                        Attachment(compressed?.second ?: mime, "", finalName, attFile.absolutePath, bytes)
                    }
                    if (key != composerKey()) return@launch
                    if (pendingAttachments.size >= attachMaxCount) { attachError = S.attachTooMany.format(attachMaxCount); return@launch }
                    if (attachment.byteSize > attachMaxBytes) { attachError = S.attachTooLarge.format(attachMaxBytes / 1024 / 1024); return@launch }
                    if (pendingAttachments.sumOf { it.byteSize } + attachment.byteSize > attachMaxTotal) { attachError = S.attachTotalTooLarge; return@launch }
                    pendingAttachments.add(attachment)
                    added = true
                } finally {
                    if (!added) attFile.delete()
                }
                attachError = null
            } catch (e: Exception) {
                attachError = e.message ?: S.attachFailed
            }
        }
    }

    fun clearAttachError() { attachError = null }

    fun removeAttachment(attachment: Attachment) {
        if (preparingDelivery()) return
        attachment.localPath?.let { runCatching { java.io.File(it).delete() } }
        pendingAttachments.remove(attachment)
    }

    private fun inferMimeType(uri: Uri): String {
        val ext = uri.path?.substringAfterLast('.', "")?.lowercase()
        return when (ext) {
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "gif" -> "image/gif"
            "webp" -> "image/webp"
            "svg" -> "image/svg+xml"
            "pdf" -> "application/pdf"
            else -> "application/octet-stream"
        }
    }

    fun stopCurrent() {
        val room = currentRoom
        val targets = room?.members?.map { it.first }?.filter { busyIds.contains(it) }
            ?: listOfNotNull(currentSession?.sessionId?.takeIf { busyIds.contains(it) })
        targets.forEach { sid ->
            viewModelScope.launch {
                try {
                    hubCall("session.cancel", buildJsonObject { put("sessionId", sid) })
                } catch (_: Exception) {
                }
            }
        }
        // 编排进行中（含回合间隙零 busy 成员的瞬间）按房粒度取消 flow，
        // 成员 cancel 只杀在途回合，conductor 仍可能续派
        if (room != null && flow?.let {
            it.roomId == room.roomId && it.phase !in setOf("done", "cancelled")
        } == true) {
            viewModelScope.launch {
                try {
                    hubCall("room.flow.cancel", buildJsonObject { put("roomId", room.roomId) })
                } catch (_: Exception) {
                }
            }
        }
    }

    fun answerPermission(requestId: String, optionId: String, optionName: String, scope: String? = null) {
        viewModelScope.launch {
            try {
                hubCall("permission.respond", buildJsonObject {
                    put("requestId", requestId)
                    put("optionId", optionId)
                    if (scope != null) put("scope", scope)
                })
                val idx = chatItems.indexOfLast { it is ChatItem.Permission && it.requestId == requestId }
                if (idx >= 0) {
                    val p = chatItems[idx] as ChatItem.Permission
                    chatItems[idx] = p.copy(answered = optionName)
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "permission respond failed"))
            }
        }
    }

    /** 决策卡应答：permission → permission.respond（带粒度）；elicitation → action 直发 */
    fun answerDecision(item: ChatItem.Decision, optionId: String, scope: String?) {
        if (item.decisionType == "elicitation") {
            answerElicitation(item.requestId, optionId)
            return
        }
        viewModelScope.launch {
            try {
                hubCall("permission.respond", buildJsonObject {
                    put("requestId", item.requestId)
                    put("optionId", optionId)
                    // scope 为 null（后端选项自带粒度语义）时不下发，hub 按所选选项推断，
                    // 避免默认 once 覆盖 always 类选项的授权登记
                    if (scope != null) put("scope", scope)
                })
                val idx = chatItems.indexOfLast { it is ChatItem.Decision && it.decisionId == item.decisionId }
                if (idx >= 0) {
                    val d = chatItems[idx] as ChatItem.Decision
                    val label = d.options.find { it.first == optionId }?.second ?: optionId
                    // 乐观显示粒度与 hub inferOptionScope 口径一致：scope 缺省时按 optionId+标签推断
                    // （always 类→always，"this session"/*_session 类→task，其余→once）
                    val inferText = "$optionId $label"
                    val displayScope = scope
                        ?: if (Regex("always|始终|总是|一直", RegexOption.IGNORE_CASE).containsMatchIn(inferText)) "always"
                        else if (Regex("this session|_session|本会话|本次会话|本任务", RegexOption.IGNORE_CASE).containsMatchIn(inferText)) "task"
                        else "once"
                    chatItems[idx] = d.copy(status = "answered", answerLabel = label, answerOptionId = optionId, scope = displayScope)
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "permission respond failed"))
            }
        }
    }

    /** 决策卡撤销：pending 终止底层请求；task/always 已授权则回收授权 */
    fun revokeDecision(item: ChatItem.Decision) {
        viewModelScope.launch {
            try {
                hubCall("decision.revoke", buildJsonObject { put("decisionId", item.decisionId) })
                val idx = chatItems.indexOfLast { it is ChatItem.Decision && it.decisionId == item.decisionId }
                if (idx >= 0) {
                    val d = chatItems[idx] as ChatItem.Decision
                    chatItems[idx] = d.copy(status = "revoked")
                }
            } catch (e: Exception) {
                chatItems.add(ChatItem.Error(++itemSeq, e.message ?: "decision revoke failed"))
            }
        }
    }

    /** member.status 种子：进房/进会话时拉一次全量，后续靠事件增量 */
    fun refreshMemberStatus() {
        viewModelScope.launch {
            if (!hub.isConnected) return@launch
            try {
                val room = currentRoom
                val params = if (room != null) {
                    buildJsonObject { put("roomId", room.roomId) }
                } else {
                    val sid = currentSession?.sessionId ?: return@launch
                    buildJsonObject { put("sessionId", sid) }
                }
                val result = hubCall("member.status", params)
                result["members"]?.jsonArray?.forEach {
                    val o = it.jsonObject
                    val sid = o["sessionId"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                    val st = o["status"]?.jsonPrimitive?.contentOrNull ?: return@forEach
                    memberStatus[sid] = st
                }
                result["status"]?.jsonPrimitive?.contentOrNull?.let { st ->
                    result["sessionId"]?.jsonPrimitive?.contentOrNull?.let { sid ->
                        memberStatus[sid] = st
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun answerElicitation(requestId: String, action: String, content: Map<String, JsonElement> = emptyMap()) {
        val idx = chatItems.indexOfLast { it is ChatItem.Elicitation && it.requestId == requestId }
        if (idx >= 0) {
            val item = chatItems[idx] as ChatItem.Elicitation
            val answered = when (action) {
                "accept" -> "accepted"
                "decline" -> "declined"
                else -> "cancelled"
            }
            chatItems[idx] = item.copy(answered = answered)
        }
        viewModelScope.launch {
            try {
                hubCall("elicitation.respond", buildJsonObject {
                    put("requestId", requestId)
                    put("action", action)
                    put("content", JsonObject(content))
                })
            } catch (_: Exception) {
            }
        }
    }


    private fun inScope(sessionId: String): Boolean {
        val room = currentRoom
        if (room != null) return room.members.any { it.first == sessionId }
        return currentSession?.sessionId == sessionId
    }

    private fun shouldShowInRoom(sessionId: String): Boolean {
        val room = currentRoom ?: return true
        return true
    }

    private fun withLiveItems(update: () -> Unit) {
        val key = anchorScopeKey?.takeIf { it == scopeKey() }
        if (key == null) { update(); return }
        val window = chatItems.toList()
        val hasMore = historyHasMore
        anchorScopeKey = null
        chatItems.clear()
        chatItems.addAll(chatCache[key].orEmpty())
        try {
            update()
        } finally {
            if (scopeKey() == key) {
                val latest = chatItems.toList()
                chatCache[key] = compactCacheItems(key, latest)
                chatItems.clear()
                chatItems.addAll(window.map { item -> latest.find {
                    sameHistoryItem(it, item) || (it is ChatItem.Decision && item is ChatItem.Permission && it.requestId == item.requestId)
                } ?: item })
                anchorScopeKey = key
                historyHasMore = hasMore
            }
        }
    }

    private fun handleEvent(obj: JsonObject) {
        withLiveItems { handleEventNow(obj) }
    }

    private fun handleEventNow(obj: JsonObject) {
        if (obj["method"]?.jsonPrimitive?.content != "session.update") flushStreamChunks()
        val params = obj["params"] as? JsonObject
        val roomId = (params?.get("roomId") as? JsonPrimitive)?.contentOrNull
        val scopedId = (params?.get("id") as? JsonPrimitive)?.contentOrNull
        val scopedKind = (params?.get("scope") as? JsonPrimitive)?.contentOrNull
        val key = roomId?.let { "room:$it" } ?: scopedId?.takeIf { scopedKind in setOf("room", "session") }?.let { "$scopedKind:$it" }
        if (key != null) {
            deliveryRecovery.changed(key)
            if (scopeKey() == key || chatCache.containsKey(key) || deliveryRecords.any { currentDelivery(it) && it.scopeKey == key }) {
                (params?.get("entry") as? JsonObject)?.let {
                    deliveryRecovery.remember(key, listOf(it))
                    applyRecoveredRows(key, listOf(it), false, true)
                }
            }
        }
        when (obj["method"]?.jsonPrimitive?.content) {
            "agent.status" -> {
                val p = obj["params"]!!.jsonObject
                agentStatus = p["status"]!!.jsonPrimitive.content +
                    (p["detail"]?.jsonPrimitive?.content?.let { " ($it)" } ?: "")
                refreshAll()
            }
            "session.generating" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                val stoppable = p["stoppable"]?.jsonPrimitive?.content?.toBoolean() ?: false
                if (!inScope(sid)) return
                busyRevision[sid] = ++busySeq
                if (stoppable) {
                    if (!busyIds.contains(sid)) busyIds.add(sid)
                } else {
                    settleIdleLive(sid)
                    busyIds.remove(sid)
                    clearStreamingTailIfIdle(sid)
                    refreshAll()
                }
            }
            "session.update" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                if (!inScope(sid)) return
                if (shouldShowInRoom(sid)) applyUpdate(sid, p["update"]!!.jsonObject)
            }
            "session.usage" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                val u = p["usage"] as? JsonObject ?: return
                sessionUsage[sid] = parseContextUsage(u)
            }
            "session.compaction" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]?.jsonPrimitive?.contentOrNull ?: return
                val status = p["status"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val terminal = p["terminal"]?.jsonPrimitive?.booleanOrNull == true
                val inferred = p["inferred"]?.jsonPrimitive?.booleanOrNull == true
                if (status == "in_progress" && !terminal) {
                    sessionCompactions[sid] = CompactionLiveState(
                        compactionId = p["compactionId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        status = status,
                        source = p["source"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        error = p["error"]?.jsonPrimitive?.contentOrNull,
                        at = System.currentTimeMillis(),
                    )
                } else if (inferred) {
                    val live = CompactionLiveState(
                        compactionId = p["compactionId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        status = status,
                        source = p["source"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        inferred = true,
                        error = p["error"]?.jsonPrimitive?.contentOrNull,
                        at = System.currentTimeMillis(),
                        expiresAt = System.currentTimeMillis() + 60_000,
                    )
                    sessionCompactions[sid] = live
                    viewModelScope.launch {
                        delay(60_000)
                        if (sessionCompactions[sid] == live) sessionCompactions.remove(sid)
                    }
                } else if (terminal || status in setOf("completed", "failed", "cancelled")) {
                    sessionCompactions.remove(sid)
                }
            }
            "prompt.done" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                if (inScope(sid)) busyRevision[sid] = ++busySeq
                finalizeReply(sid, p["output"]?.jsonPrimitive?.contentOrNull)
                settleIdleLive(sid)
                busyIds.remove(sid)
                clearStreamingTailIfIdle(sid)
                val usage = parseTokenUsage(p["usage"] as? JsonObject)
                if (usage != null) {
                    val author = sessionName(sid)
                    val idx = chatItems.indexOfLast { it is ChatItem.Assistant && it.author == author }
                    if (idx >= 0) {
                        chatItems[idx] = (chatItems[idx] as ChatItem.Assistant).copy(usage = usage)
                    }
                }
                val turnConn = roomMemberConns[sid] ?: currentRoom?.memberConns?.get(sid)
                    ?: currentSession?.takeIf { it.sessionId == sid }?.connectionId
                if (sessionFor(sessions, sid, turnConn)?.let { quotaCapable(it.caps, it.backendType ?: it.agent) } == true) {
                    refreshBackendQuota()
                }
                // 本回合任一条 assistant 含 mission 块即算产出——双界桩界定（live 序号 +
                // 恢复 historyId 水位），免疫历史 promote 卡残留；断线恢复的负 id 落库项
                // 经 historyIdOf>界桩识别为同回合产出，author 兼容持久化 "(来源)" 后缀
                val promoteAuthor = sessionName(sid)
                settlePromoteDraft(sid, chatItems.any {
                    it is ChatItem.Assistant &&
                        (it.id > pendingPromoteDraftFromSeq ||
                            (historyIdOf(it) ?: 0) > pendingPromoteDraftFromHistoryId) &&
                        (it.author == promoteAuthor || it.author.startsWith("$promoteAuthor (")) &&
                        it.text.contains("```mission")
                })
                refreshAll()
                scheduleTailRecover()
            }
            "prompt.error" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                if (inScope(sid)) busyRevision[sid] = ++busySeq
                finalizeReply(sid)
                settleIdleLive(sid)
                busyIds.remove(sid)
                clearStreamingTailIfIdle(sid)
                settlePromoteDraft(sid, false)
                if ((inScope(sid) || sid.isEmpty()) && shouldShowInRoom(sid)) {
                    val msg = p["message"]!!.jsonPrimitive.content
                    // 落库行已渲染时同文跳过，防与历史条目双显
                    if (chatItems.none { it is ChatItem.Error && it.text == msg }) {
                        chatItems.add(ChatItem.Error(++itemSeq, msg, sessionName(sid)))
                    }
                }
                scheduleTailRecover()
            }
            "room.notice" -> {
                val p = obj["params"]!!.jsonObject
                if (p["roomId"]!!.jsonPrimitive.content == currentRoom?.roomId) {
                    val meta = p["meta"] as? JsonObject
                    val reasonCode = meta?.get("reasonCode")?.jsonPrimitive?.contentOrNull
                    val metaType = meta?.get("type")?.jsonPrimitive?.contentOrNull
                    val text = if (metaType == "budget" &&
                        (reasonCode == "call-limit" || reasonCode == "deadline")) {
                        "[room.budget:$reasonCode]"
                    } else if (metaType == "slash") {
                        val member = meta!!["member"]?.jsonPrimitive?.contentOrNull
                        if (member != null) "[room.slash:$reasonCode|$member]" else "[room.slash:$reasonCode]"
                    } else {
                        p["message"]!!.jsonPrimitive.content
                    }
                    val dedupText = p["message"]!!.jsonPrimitive.content
                    // 落库行已渲染（tailRecover 先行合并/重连同步）：同文或落库形条目存在则跳过直插
                    if (chatItems.none { it is ChatItem.System && (it.text == text || it.text == dedupText) }) {
                        chatItems.add(ChatItem.System(++itemSeq, text, dedupText = dedupText))
                    }
                }
            }
            "room.modeSelected" -> {
                val p = obj["params"]!!.jsonObject
                val roomId = p["roomId"]!!.jsonPrimitive.content
                val r = currentRoom
                if (r != null && r.roomId == roomId) {
                    currentRoom = r.copy(
                        subMode = p["mode"]?.jsonPrimitive?.contentOrNull,
                        activeSpeaker = p["activeSpeaker"]?.jsonPrimitive?.contentOrNull,
                        reason = p["reason"]?.jsonPrimitive?.contentOrNull,
                    )
                    val idx = rooms.indexOfFirst { it.roomId == roomId }
                    if (idx >= 0) rooms[idx] = currentRoom!!
                    currentRoom?.activeSpeaker?.let { refreshSessionUsage(it) }
                }
            }
            "room.flowUpdate" -> {
                val p = obj["params"]!!.jsonObject
                val roomId = p["roomId"]!!.jsonPrimitive.content
                flowCache[roomId] = parseFlow(p["flow"] as? JsonObject, roomId)
                if (deliveryReady) delivery.resume()
                if (currentRoom?.roomId == roomId) {
                    flow = flowCache[roomId]
                    ensureFlowCard(flow)
                    viewModelScope.launch { refreshArtifacts(roomId) }
                }
            }
            "room.blackboardUpdate" -> {
                val p = obj["params"]!!.jsonObject
                val roomId = p["roomId"]!!.jsonPrimitive.content
                if (currentRoom?.roomId == roomId) {
                    val list = p["blackboard"]?.jsonArray?.map { parseBlackboardEntry(it.jsonObject) } ?: emptyList()
                    scopeKey()?.let { key ->
                        val seen = scopeSeen.getOrPut(key) { ScopeSeen() }
                        seen.board?.let { old ->
                            newBlackboardCount = list.count { it.id !in old }
                        } ?: run { seen.board = list.map { it.id }.toSet() }
                    }
                    blackboard.clear()
                    blackboard.addAll(list)
                }
            }
            "room.artifact" -> {
                val p = obj["params"]!!.jsonObject
                val roomId = p["roomId"]!!.jsonPrimitive.content
                if (currentRoom?.roomId == roomId) {
                    viewModelScope.launch { refreshArtifacts(roomId) }
                }
            }
            "session.artifact" -> {
                val p = obj["params"]!!.jsonObject
                val sessionId = p["sessionId"]!!.jsonPrimitive.content
                if (currentSession?.sessionId == sessionId && currentRoom == null) {
                    viewModelScope.launch { refreshSessionArtifacts(sessionId) }
                }
            }
            "decision.update" -> {
                decisionEventRev++
                val p = obj["params"]!!.jsonObject
                val entry = p["entry"] as? JsonObject ?: return
                try {
                    val meta = Json.parseToJsonElement(entry["text"]?.jsonPrimitive?.content ?: "").jsonObject
                    val did = meta["decisionId"]?.jsonPrimitive?.content
                    val st = meta["status"]?.jsonPrimitive?.content
                    if (did != null) {
                        if (st == "pending") {
                            pendingDecisions.removeAll { it.decisionId == did }
                            pendingDecisions.add(parseDecision(meta))
                        } else {
                            pendingDecisions.removeAll { it.decisionId == did }
                        }
                    }
                } catch (_: Exception) {
                }
            }
            "member.status" -> {
                val p = obj["params"]!!.jsonObject
                val scope = p["scope"]?.jsonPrimitive?.contentOrNull
                val member = p["member"]?.jsonPrimitive?.contentOrNull ?: return
                val status = p["status"]?.jsonPrimitive?.contentOrNull ?: return
                val relevant = when (scope) {
                    "room" -> p["id"]?.jsonPrimitive?.contentOrNull == currentRoom?.roomId
                    else -> true
                }
                if (relevant) {
                    memberStatus[member] = status
                    // hidden 成员回合（flow worker/编排内部）的 session.generating 被 hub 抑制广播，
                    // member.status 是唯一必达忙态信号——据此驱动 busyIds 让停止按钮可用
                    if (inScope(member)) {
                        busyRevision[member] = ++busySeq
                        if (status == "generating") {
                            if (!busyIds.contains(member)) busyIds.add(member)
                        } else {
                            busyIds.remove(member)
                            clearStreamingTailIfIdle(member)
                        }
                    }
                }
            }
            "member.quota" -> {
                val p = obj["params"]!!.jsonObject
                val q = parseReportedQuota(p["quota"]) ?: return
                (p["sessionIds"]?.jsonArray ?: p["connectionIds"]?.jsonArray)
                    ?.forEach { memberQuotas[it.jsonPrimitive.content] = q }
                p["sessionId"]?.jsonPrimitive?.contentOrNull?.let { memberQuotas[it] = q }
                p["connectionId"]?.jsonPrimitive?.contentOrNull?.let { memberQuotas[it] = q }
            }
            "permission.request" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                if (!inScope(sid)) return
                busyRevision[sid] = ++busySeq
                if (!busyIds.contains(sid)) busyIds.add(sid)
                val reqId = p["requestId"]!!.jsonPrimitive.content
                // 决策卡已覆盖此请求时不再重复渲染旧条目
                if (chatItems.any { it is ChatItem.Decision && it.requestId == reqId }) return
                val tool = p["toolCall"]!!.jsonObject
                val title = tool["title"]?.jsonPrimitive?.content ?: stringsFor(lang).toolCallLabel
                val options = p["options"]!!.jsonArray.map {
                    val o = it.jsonObject
                    o["optionId"]!!.jsonPrimitive.content to o["name"]!!.jsonPrimitive.content
                }
                chatItems.add(
                    ChatItem.Permission(++itemSeq,
                        reqId,
                        title,
                        options,
                        author = sessionName(sid),
                    )
                )
            }
            "elicitation.request" -> {
                val p = obj["params"]!!.jsonObject
                val sid = p["sessionId"]!!.jsonPrimitive.content
                if (!inScope(sid)) return
                busyRevision[sid] = ++busySeq
                if (!busyIds.contains(sid)) busyIds.add(sid)
                val fields = p["fields"]?.jsonArray?.map { f ->
                    val fo = f.jsonObject
                    ElicitationField(
                        name = fo["name"]?.jsonPrimitive?.content ?: "",
                        label = fo["label"]?.jsonPrimitive?.content ?: "",
                        type = fo["type"]?.jsonPrimitive?.content ?: "string",
                        required = fo["required"]?.jsonPrimitive?.booleanOrNull ?: false,
                        description = fo["description"]?.jsonPrimitive?.contentOrNull,
                        options = fo["options"]?.jsonArray?.map { o ->
                            val oo = o.jsonObject
                            ElicitationOption(
                                oo["value"]?.jsonPrimitive?.content ?: "",
                                oo["label"]?.jsonPrimitive?.content ?: "",
                            )
                        } ?: emptyList(),
                        defaultValue = fo["defaultValue"],
                    )
                } ?: emptyList()
                chatItems.add(
                    ChatItem.Elicitation(++itemSeq,
                        p["requestId"]!!.jsonPrimitive.content,
                        p["message"]?.jsonPrimitive?.content ?: "",
                        fields,
                        author = sessionName(sid),
                    )
                )
            }
            "task.update" -> {
                val p = obj["params"]!!.jsonObject
                val list = p["tasks"]?.jsonArray ?: return
                // 先全部解析成功再整体替换：单条畸形 entry 不得造成部分填充
                val parsed = list.map { parseTask(it.jsonObject) }
                scheduledTasks.clear()
                scheduledTasks.addAll(parsed)
            }
            "mission.update" -> {
                try {
                    val p = obj["params"]!!.jsonObject
                    val raw = p["mission"] as? JsonObject ?: return
                    missionEventRev++
                    upsertMission(parseMission(raw))
                    // 锚条目经房史 append/updateEntry 同步——global 事件先到时轻拉尾部补显形
                    scheduleTailRecover()
                } catch (_: Exception) {
                }
            }
            "session.goal" -> {
                try {
                    val p = obj["params"]?.jsonObject ?: return
                    val sid = (p["sessionId"] as? JsonPrimitive)?.contentOrNull ?: return
                    val g = p["goal"] as? JsonObject
                    if (g != null) sessionGoals[sid] = g else sessionGoals.remove(sid)
                } catch (_: Exception) {
                }
            }
        }
    }

    /** 流式合帧的有序 run：连续同 (sessionId,kind) 合并，保留 message/thought 交错与跨会话到达序 */
    /** 流式气泡键控：sessionId:kind → itemId。合并不再依赖尾部位置——思考/工具/过程卡
     *  插入流式气泡之后不再永久断链碎泡；并行多成员同房流式各自归并互不抢占 */
    private val streamBubbleIds = mutableMapOf<String, Long>()

    private data class StreamRun(val scopeKey: String, val epoch: Int, val generation: Int, val sessionId: String, val kind: String, val text: StringBuilder)

    private val streamRuns = mutableListOf<StreamRun>()
    private var streamFlushJob: kotlinx.coroutines.Job? = null
    private fun clearStreamingTailIfIdle(sid: String) {
        if (streamingTail?.first == sid && !busyIds.contains(sid)) streamingTail = null
    }

    /** 仍在接收流式 chunk 的尾部 item（sessionId to itemId）；busyIds 离组即自愈，无需显式清理 */
    private var streamingTail: Pair<String, Long>? = null
    private var tailRecoverJob: kotlinx.coroutines.Job? = null
    private var latestServerAt = 0L
    private var latestServerAtAt = 0L
    private var maxHistIdSeen = 0L
    private fun noteServerAt(at: Long) {
        if (at > latestServerAt) { latestServerAt = at; latestServerAtAt = System.currentTimeMillis() }
    }
    private fun serverOffset() = latestServerAt - latestServerAtAt
    private fun isClientStamped(it: ChatItem) = when (it) {
        is ChatItem.Flow, is ChatItem.Process -> false
        is ChatItem.User -> it.historyAt == null
        else -> historyIdOf(it) == null
    }
    private fun normAtOf(it: ChatItem) =
        if (it.at > 0 && isClientStamped(it)) it.at + serverOffset() else it.at
    private fun birthOf(it: ChatItem) = when (it) {
        is ChatItem.Assistant -> it.birthHistoryId
        is ChatItem.Thought -> it.birthHistoryId
        is ChatItem.Tool -> it.birthHistoryId
        is ChatItem.Plan -> it.birthHistoryId
        else -> 0L
    }
    private fun scheduleTailRecover() {
        val key = scopeKey() ?: return
        tailRecoverJob?.cancel()
        tailRecoverJob = viewModelScope.launch {
            kotlinx.coroutines.delay(400)
            runCatching { recoverScope(key) }
        }
    }
    /** 会话升级工单起草挂起：prompt.done/error 时若无 mission 块产出，注入空模板草稿卡兜底 */
    private var pendingPromoteDraftSid: String? = null
    private var pendingPromoteDraftFromSeq: Long = -1
    private var pendingPromoteDraftFromHistoryId: Long = 0

    /** UI 层判定：该 ChatItem id 是否为仍在流式增长的尾部 item（与 UI streaming 标记同语义） */
    fun isStreamingTail(id: Long): Boolean =
        streamingTail?.second == id && busyIds.contains(streamingTail?.first)

    private fun queueChunk(sessionId: String, kind: String, text: String) {
        val key = scopeKey() ?: return
        val last = streamRuns.lastOrNull()
        if (last != null && last.scopeKey == key && last.epoch == profileEpoch && last.generation == missionConnectionGeneration &&
            last.sessionId == sessionId && last.kind == kind) {
            last.text.append(text)
        } else {
            streamRuns.add(StreamRun(key, profileEpoch, missionConnectionGeneration, sessionId, kind, StringBuilder(text)))
        }
        if (streamFlushJob?.isActive != true) {
            streamFlushJob = viewModelScope.launch {
                kotlinx.coroutines.delay(80)
                flushStreamChunks()
            }
        }
    }

    private fun flushStreamChunks() {
        if (streamRuns.isEmpty()) return
        withLiveItems { flushStreamChunksNow() }
    }

    private fun flushStreamChunksNow() {
        val runs = streamRuns.toList()
        streamRuns.clear()
        for (run in runs) {
            // 80ms 窗口内可能已切换会话/房间：scope 校验与事件入口一致，防止缓冲写进新 scope 的 chatItems；
            // busy 离组（done/error/取消）后到达的迟到 chunk 丢弃——否则在已定稿尾部再造幽灵条
            if (run.scopeKey != scopeKey() || run.epoch != profileEpoch || run.generation != missionConnectionGeneration ||
                !inScope(run.sessionId) || !shouldShowInRoom(run.sessionId) || !busyIds.contains(run.sessionId)) continue
            val author = sessionName(run.sessionId)
            val text = run.text.toString()
            if (text.isEmpty()) continue
            val bubbleKey = "${run.sessionId}:${run.kind}"
            val keyedId = streamBubbleIds[bubbleKey]
            val keyedIdx = keyedId?.let { bid -> chatItems.indexOfFirst { it.id == bid } } ?: -1
            if (run.kind == "t") {
                val target = (keyedIdx.takeIf { it >= 0 }?.let { chatItems[it] } as? ChatItem.Thought)
                    ?.takeIf { it.liveSessionId == run.sessionId }
                if (target != null) {
                    chatItems[keyedIdx] = target.copy(text = target.text + text)
                    streamingTail = run.sessionId to target.id
                } else {
                    val id = ++itemSeq
                    chatItems.add(ChatItem.Thought(id, text, author, birthHistoryId = maxHistIdSeen, liveSessionId = run.sessionId))
                    streamBubbleIds[bubbleKey] = id
                    streamingTail = run.sessionId to id
                }
            } else {
                val keyed = (keyedIdx.takeIf { it >= 0 }?.let { chatItems[it] } as? ChatItem.Assistant)
                    ?.takeIf { it.replyText == null && sameChatAuthor(it.author, author) }
                if (keyed != null) {
                    chatItems[keyedIdx] = keyed.copy(text = keyed.text + text)
                    streamingTail = run.sessionId to keyed.id
                    continue
                }
                // 键控气泡已被吸收/定稿：落库 draft 行在尾部时接管续写（断线恢复路径），否则开新泡
                val last = chatItems.lastOrNull()
                val draftTail = last is ChatItem.Assistant && last.id < 0 && last.replyText == null &&
                    deliveryRecovery.isDraftId(scopeKey() ?: "", -last.id)
                if (last is ChatItem.Assistant && sameChatAuthor(last.author, author) && last.replyText == null &&
                    (streamingTail?.second == last.id || draftTail)) {
                    chatItems[chatItems.lastIndex] = last.copy(text = last.text + text)
                    streamBubbleIds[bubbleKey] = last.id
                    streamingTail = run.sessionId to last.id
                } else {
                    val id = ++itemSeq
                    chatItems.add(ChatItem.Assistant(id, text, author, birthHistoryId = maxHistIdSeen))
                    streamBubbleIds[bubbleKey] = id
                    streamingTail = run.sessionId to id
                }
            }
        }
    }

    private fun applyUpdate(sessionId: String, u: JsonObject) {
        val author = sessionName(sessionId)
        when (u["sessionUpdate"]?.jsonPrimitive?.content) {
            "agent_message_chunk" -> {
                val text = u["content"]?.jsonObject?.get("text")?.jsonPrimitive?.content ?: return
                queueChunk(sessionId, "m", text)
            }
            "agent_thought_chunk" -> {
                val text = u["content"]?.jsonObject?.get("text")?.jsonPrimitive?.content ?: return
                queueChunk(sessionId, "t", text)
            }
            "tool_call" -> {
                flushStreamChunks()
                chatItems.add(
                    ChatItem.Tool(++itemSeq, 
                        u["toolCallId"]!!.jsonPrimitive.content,
                        u["title"]?.jsonPrimitive?.content ?: "tool",
                        u["status"]?.jsonPrimitive?.content ?: "pending",
                        author,
                        birthHistoryId = maxHistIdSeen,
                        liveSessionId = sessionId,
                    )
                )
            }
            "tool_call_update" -> {
                flushStreamChunks()
                val id = u["toolCallId"]!!.jsonPrimitive.content
                val idx = chatItems.indexOfLast { it is ChatItem.Tool && it.toolCallId == id && it.liveSessionId == sessionId }
                if (idx >= 0) {
                    val t = chatItems[idx] as ChatItem.Tool
                    chatItems[idx] = t.copy(
                        title = u["title"]?.jsonPrimitive?.content ?: t.title,
                        status = u["status"]?.jsonPrimitive?.content ?: t.status,
                    )
                }
            }
            "plan" -> {
                flushStreamChunks()
                val entries = u["entries"]?.jsonArray?.map {
                    val e = it.jsonObject
                    val status = e["status"]?.jsonPrimitive?.content ?: ""
                    val content = e["content"]?.jsonPrimitive?.content ?: ""
                    "[$status] $content"
                } ?: return
                chatItems.add(ChatItem.Plan(++itemSeq, entries, author, birthHistoryId = maxHistIdSeen, liveSessionId = sessionId))
            }
        }
    }

    private fun expandChatItems(items: List<ChatItem>): List<ChatListItem> {
        val currentKeys = items.toSet()
        chatListCache.keys.retainAll(currentKeys)
        val result = mutableListOf<ChatListItem>()
        var i = 0
        while (i < items.size) {
            val item = items[i]
            if (item is ChatItem.Thought || item is ChatItem.Tool || item is ChatItem.Plan) {
                val group = mutableListOf<ChatItem>(item)
                val author = item.author
                i++
                while (i < items.size) {
                    val next = items[i]
                    if (next.author == author && (next is ChatItem.Thought || next is ChatItem.Tool || next is ChatItem.Plan)) {
                        group.add(next)
                        i++
                    } else break
                }
                result.add(
                    ChatListItem.ProcessGroup(
                        id = "p_${group.first().id}",
                        originalId = group.first().id,
                        author = author,
                        text = group.joinToString("\n") { it.text },
                        at = group.last().at,
                        items = group,
                    ),
                )
            } else {
                result.addAll(
                    when (item) {
                        is ChatItem.User -> splitItemBlocks(item, isUser = true)
                        is ChatItem.Assistant ->
                            // 流式中的尾部 item：跳过 splitMessageBlocks 块解析，整段作为单块直出；
                            // busyIds 离组（done/中断）后下次展开即恢复完整解析
                            if (i == items.lastIndex && isStreamingTail(item.id)) {
                                listOf(
                                    ChatListItem.Message(
                                        id = item.id.toString(),
                                        originalId = item.id,
                                        author = item.author,
                                        text = item.text,
                                        content = item.text,
                                        at = item.at,
                                        isUser = false,
                                        isFirst = true,
                                        isLast = true,
                                        usage = item.usage,
                                    ),
                                )
                            } else {
                                chatListCache.getOrPut(item) { splitItemBlocks(item, isUser = false) }
                            }
                        is ChatItem.Flow -> listOf(ChatListItem.FlowCard(item))
                        else -> listOf(ChatListItem.Other(item))
                    },
                )
                i++
            }
        }
        // LazyColumn key 去重兜底：merge 漏网使同 id 条目并存时保留先出现者——
        // 重复 key 会让 LazyColumn 静默错渲染（槽位存在但零高度空白，旧条目间歇中招）
        val seen = HashSet<String>()
        result.retainAll { seen.add(it.id) }
        return result
    }

    private fun splitItemBlocks(item: ChatItem, isUser: Boolean): List<ChatListItem> {
        val blocks = splitMessageBlocks(item.text)
        if (blocks.isEmpty()) return listOf(ChatListItem.Other(item))
        val userItem = if (isUser) item as ChatItem.User else null
        val assistantItem = if (!isUser) item as ChatItem.Assistant else null
        return blocks.mapIndexed { index, block ->
            val isFirst = block.isFirst
            val isLast = block.isLast
            val id = if (index == 0) item.id.toString() else "${item.id}_${index}"
            val attachments = if (isFirst) userItem?.attachments ?: emptyList() else emptyList()
            val quoteAuthor = if (isFirst) userItem?.quoteAuthor else null
            val quoteText = if (isFirst) userItem?.quoteText else null
            val usage = if (isLast) assistantItem?.usage else null
            ChatListItem.Message(
                id = id,
                originalId = item.id,
                author = item.author,
                text = item.text,
                content = block.text,
                at = item.at,
                isUser = isUser,
                isFirst = isFirst,
                isLast = isLast,
                quoteAuthor = quoteAuthor,
                quoteText = quoteText,
                attachments = attachments,
                usage = usage,
                clientMessageId = userItem?.clientMessageId,
                sendStatus = if (isLast) userItem?.sendStatus else null,
                sendError = if (isLast) userItem?.sendError else null,
                attachmentNames = if (isFirst) userItem?.attachmentNames ?: emptyList() else emptyList(),
            )
        }
    }

    // 过滤模型本身，完整保留 ACP select/boolean 及自定义文本/数值型会话配置项
    private fun parseSessionConfigOptions(raw: JsonArray?): List<SessionConfigOption> {
        if (raw == null) return emptyList()
        fun parseValue(vo: JsonObject): SessionConfigOptionValue? {
            val value = vo["value"]?.jsonPrimitive?.content ?: return null
            return SessionConfigOptionValue(
                value = value,
                name = vo["name"]?.jsonPrimitive?.content ?: value,
                description = vo["description"]?.jsonPrimitive?.content,
            )
        }
        return raw.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val id = o["id"]?.jsonPrimitive?.contentOrNull
                ?: o["configId"]?.jsonPrimitive?.contentOrNull
                ?: return@mapNotNull null
            if (id == "model" || o["category"]?.jsonPrimitive?.contentOrNull == "model") return@mapNotNull null
            val options = o["options"]?.jsonArray?.flatMap { v ->
                val vo = v as? JsonObject ?: return@flatMap emptyList()
                val direct = parseValue(vo)
                if (direct != null) listOf(direct)
                else vo["options"]?.jsonArray?.mapNotNull { nested ->
                    (nested as? JsonObject)?.let(::parseValue)
                } ?: emptyList()
            } ?: emptyList()
            val rawCurrent = o["currentValue"]?.jsonPrimitive
            val currentValue = rawCurrent?.content ?: ""
            val type = o["type"]?.jsonPrimitive?.contentOrNull ?: when {
                options.isNotEmpty() -> "select"
                rawCurrent?.contentOrNull == "true" || rawCurrent?.contentOrNull == "false" -> "boolean"
                else -> "string"
            }
            if (type == "select" && options.isEmpty()) return@mapNotNull null
            SessionConfigOption(
                id = id,
                name = o["name"]?.jsonPrimitive?.content ?: id,
                currentValue = currentValue,
                options = options,
                type = type,
            )
        }
    }

    private fun JsonObject.toModelInfo(current: String): ModelInfo {
        val uid = this["uid"]?.jsonPrimitive?.content ?: ""
        val family = this["family"]?.jsonPrimitive?.content ?: ""
        val familyUid = this["familyUid"]?.jsonPrimitive?.content ?: ""
        return ModelInfo(
            uid = uid,
            label = this["label"]?.jsonPrimitive?.content ?: "",
            family = family,
            vendor = familyUid.ifBlank { family.split(Regex("[-.\\s]")).firstOrNull { it.isNotBlank() } ?: family },
            slug = this["slug"]?.jsonPrimitive?.content ?: "",
            aliases = this["aliases"]?.jsonArray?.map { it.jsonPrimitive.content }?.filter { it.isNotBlank() } ?: emptyList(),
            costTier = this["costTier"]?.jsonPrimitive?.content ?: "",
            costSummary = this["costSummary"]?.jsonPrimitive?.content,
            isCurrent = uid == current,
            backend = this["backend"]?.jsonPrimitive?.content ?: "devin",
        )
    }

    init {
        debugInstance = this
        deliveryRecovery = DeliveryRecovery(
            rpc = ::recoveryRpc,
            applyRows = { key, rows, reset, cardsCurrent, requestItems -> applyRecoveredRows(key, rows, reset, cardsCurrent, requestItems) },
            applyRoom = ::applyRecoveryRoom,
            knownCards = { key -> historyReadItems(key)
                .filter { it is ChatItem.Flow || it is ChatItem.Decision || it is ChatItem.Elicitation }
                .mapNotNull { historyIdOf(it) }.distinct() },
            beforeReset = { key -> recoveryResetBase[key] = scopeItems(key).toSet() },
            afterReset = { key -> recoveryResetBase.remove(key) },
            onTail = { key, response -> rememberHistoryPage(key, response) },
            mutableEntries = { key ->
                scopeItems(key).filter { it is ChatItem.Process && it.status == "running" }
                    .mapNotNull { historyIdOf(it) }
            },
            captureItems = { key -> historyReadItems(key).toSet() },
        )
        delivery = DeliveryOutbox(
            scope = viewModelScope,
            read = { prefs.getString("delivery_outbox_v1", null) },
            write = { value -> withContext(Dispatchers.IO) { prefs.edit().putString("delivery_outbox_v1", value).commit() } },
            rpc = ::deliveryRpc,
            validate = ::validateDelivery,
            onRecord = ::recordDelivery,
            onChange = ::updateDeliveryRecords,
            // 瞬态错误（context 等）仅当本连接有在途记录时才上报——
            // parked（其他连接）记录触发的失败不再复活 banner；存储级错误始终上报
            onError = { err ->
                deliveryError = if (err != null && err in setOf(
                        "context", "sync", "expired", "attachments", "unsupported") &&
                    delivery.records.none {
                        currentDelivery(it) && it.status in setOf("pending", "sending", "uncertain", "failed")
                    }) null else ifcHint(err.orEmpty())
            },
        )
        updateDeliveryRecords(delivery.records)
        viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            HubService.attentionState.collect { targets ->
                attentionItems.clear()
                attentionItems.addAll(targets)
            }
        }
        viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            HubService.hubBadges.collect { map ->
                serviceBadges.clear()
                serviceBadges.putAll(map)
            }
        }
        prefs.registerOnSharedPreferenceChangeListener(backgroundPrefsListener)
        viewModelScope.launch(start = CoroutineStart.UNDISPATCHED) {
            HubService.runningState.collect { refreshBackgroundStatus() }
        }
        networkMonitoringAvailable = try {
            NetworkReconnectMonitor(getApplication(), viewModelScope) { id ->
                allClients().forEach { it.onNetworkChanged(id) }
            }.also { networkMonitor = it }.register()
        } catch (_: Exception) { false }
        allClients().forEach { it.onNetworkChanged(networkMonitor?.currentNetworkId) }
        refreshBackgroundStatus()
        val v2Profiles = prefs.getStringSet("profiles_v2", emptySet())!!
        if (v2Profiles.isNotEmpty()) {
            v2Profiles.forEach { line ->
                val parts = line.split("\u0001")
                if (parts.size >= 5) {
                    profiles.add(ConnProfile(parts[0], parts[1], parts[2], parts[3], parts[4]))
                } else if (parts.size == 4) {
                    profiles.add(ConnProfile(parts[0], parts[1], parts[2], parts[3]))
                } else if (parts.size == 3) {
                    profiles.add(ConnProfile(parts[0], parts[1], parts[2]))
                }
            }
        } else {
            prefs.getStringSet("profiles", emptySet())!!.forEach { line ->
                val parts = line.split("\u0001")
                when (parts.size) {
                    3 -> profiles.add(ConnProfile(parts[0], parts[1], parts[2]))
                    4 -> {
                        val (name, address, port, token) = parts
                        val migrated = migrateAddress(address, port)
                        profiles.add(ConnProfile(name, migrated, token))
                    }
                }
            }
        }
        savedHubConnection(getApplication())?.let { (address, token, publicToken) ->
            val savedProfile = profiles.find { it.address == address }
            val name = savedProfile?.name
                ?: address.removePrefix("wss://").removePrefix("ws://")
                    .substringBefore("/").substringBefore(":").substringBefore("?")
            currentProfile = ConnProfile(name, address, token, publicToken, savedProfile?.hubIdentity.orEmpty())
            connect(address, token, publicToken, name)
        }
    }
}
