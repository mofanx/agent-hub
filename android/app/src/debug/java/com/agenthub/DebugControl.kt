package com.agenthub

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.FileProvider
import java.io.File
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * 无 UI 测试面（仅 debug 构建注册）：ADB 显式广播驱动 ChatViewModel 公共 API，
 * 查询结果经 logcat tag AHCTL 返回——真机验证不抢屏、不干扰前台使用。
 *
 * 用法：
 *   adb shell am broadcast -n com.agenthub/.DebugControl -a com.agenthub.DEBUG_CONTROL --es op status
 *   adb logcat -d -s AHCTL
 *
 * op：status|rooms|missions|flow|send|open_room|subscribe_task|refresh_missions
 * extras：send→text；open_room/subscribe_task→roomId/taskId
 */
class DebugControl : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val vm = ChatViewModel.debugInstance
        if (vm == null) { Log.w(TAG, """{"error":"no_vm"}"""); return }
        when (val op = intent.getStringExtra("op") ?: "status") {
            "status" -> log(buildJsonObject {
                put("connection", vm.connectionState.name)
                put("generating", vm.generating)
                put("roomId", vm.currentRoom?.roomId ?: "")
                put("roomName", vm.currentRoom?.name ?: "")
                put("rooms", vm.rooms.size)
                put("missions", vm.missions.size)
                put("flowPhase", vm.flow?.phase ?: "")
                put("flowTasks", vm.flow?.tasks?.size ?: 0)
                put("deliveryError", vm.deliveryError ?: "")
                put("deliveryRecords", vm.deliveryRecords.size)
                put("deliveryReady", vm.deliveryReady)
                put("hubConnected", vm.connectionState.name)
            })
            "rooms" -> log(buildJsonObject {
                putJsonArray("rooms") {
                    vm.rooms.forEach { r ->
                        add(buildJsonObject { put("roomId", r.roomId); put("name", r.name); put("mode", r.mode) })
                    }
                }
            })
            "sessions" -> log(buildJsonObject {
                putJsonArray("sessions") {
                    vm.sessions.forEach { s ->
                        add(buildJsonObject { put("sessionId", s.sessionId); put("name", s.name); put("offline", s.offline) })
                    }
                }
            })
            "timeline" -> log(buildJsonObject {
                val items = vm.chatItems.toList()
                put("scope", vm.currentRoom?.let { "room:${it.roomId}" } ?: vm.currentSession?.let { "session:${it.sessionId}" } ?: "")
                put("count", items.size)
                putJsonArray("items") {
                    items.drop(intent.getIntExtra("offset", 0).coerceAtLeast(0)).take(30).forEach { item ->
                        add(buildJsonObject {
                            put("id", item.id)
                            put("at", item.at)
                            put("kind", item.javaClass.simpleName)
                            put("historyId", (item as? ChatItem.User)?.historyId ?: item.id.takeIf { it < 0 }?.let { -it } ?: 0)
                        })
                    }
                }
            })
            "missions" -> log(buildJsonObject {
                putJsonArray("missions") {
                    vm.missions.forEach { m ->
                        add(buildJsonObject {
                            put("id", m.id); put("goal", m.goal.take(80)); put("status", m.status)
                            put("criteria", m.acceptanceCriteria.size)
                        })
                    }
                }
            })
            "flow" -> log(buildJsonObject {
                val f = vm.flow
                put("flowId", f?.flowId ?: ""); put("phase", f?.phase ?: "")
                putJsonArray("tasks") {
                    f?.tasks?.forEach { t ->
                        add(buildJsonObject {
                            put("id", t.id); put("name", t.name); put("status", t.status)
                            put("task", t.task.take(60)); put("outputLen", t.output?.length ?: 0)
                        })
                    }
                }
            })
            "send" -> {
                val text = intent.getStringExtra("text") ?: ""
                if (text.isBlank()) { Log.w(TAG, """{"error":"blank_text"}"""); return }
                vm.sendRoomMessage(text)
                log(buildJsonObject { put("sent", text.take(80)) })
            }
            "open_room" -> {
                val rid = intent.getStringExtra("roomId") ?: ""
                val room = vm.rooms.find { it.roomId == rid || it.name == rid }
                if (room == null) { Log.w(TAG, """{"error":"room_not_found","roomId":"$rid"}"""); return }
                vm.openRoom(room, readOnly = intent.getBooleanExtra("readOnly", false))
                log(buildJsonObject { put("opened", room.roomId) })
            }
            "open_session" -> {
                val sid = intent.getStringExtra("sessionId") ?: ""
                val session = vm.sessions.find { it.sessionId == sid || it.name == sid }
                if (session == null) { Log.w(TAG, """{"error":"session_not_found"}"""); return }
                vm.openChat(session, readOnly = true)
                log(buildJsonObject { put("opened", session.sessionId) })
            }
            "open_session_rw" -> {
                val sid = intent.getStringExtra("sessionId") ?: ""
                val session = vm.sessions.find { it.sessionId == sid || it.name == sid }
                if (session == null) { Log.w(TAG, """{"error":"session_not_found"}"""); return }
                vm.openChat(session, readOnly = false)
                log(buildJsonObject { put("opened", session.sessionId) })
            }
            "open_room_rw" -> {
                val rid = intent.getStringExtra("roomId") ?: ""
                val room = vm.rooms.find { it.roomId == rid || it.name == rid }
                if (room == null) { Log.w(TAG, """{"error":"room_not_found","roomId":"$rid"}"""); return }
                val ro = intent.getBooleanExtra("readOnly", false)
                vm.openRoom(room, readOnly = ro)
                log(buildJsonObject { put("opened", room.roomId); put("readOnly", ro) })
            }
            "open_mission" -> {
                val mid = intent.getStringExtra("missionId") ?: ""
                vm.openMission(mid)
                log(buildJsonObject { put("openMission", mid) })
            }
            "navstate" -> log(buildJsonObject {
                put("missionFocusId", vm.missionFocusId ?: "")
                put("attentionMissionId", vm.attentionMissionId ?: "")
                put("missionNavMessage", vm.missionNavMessage ?: "")
                put("historyLoading", vm.historyLoading)
                put("historyHasMore", vm.historyHasMore)
                put("chatSize", vm.chatListItems.value.size)
                put("roomId", vm.currentRoom?.roomId ?: "")
            })
            "switch_profile" -> {
                val addr = intent.getStringExtra("address") ?: ""
                val p = vm.profiles.find { it.address == addr || it.address.contains(addr) }
                if (p == null) { Log.w(TAG, """{"error":"profile_not_found","address":"$addr"}"""); return }
                vm.switchProfile(p)
                log(buildJsonObject { put("switched", p.address) })
            }
            "send_session" -> {
                val text = intent.getStringExtra("text") ?: ""
                if (text.isBlank()) { Log.w(TAG, """{"error":"blank_text"}"""); return }
                if (vm.currentSession == null) { Log.w(TAG, """{"error":"no_session"}"""); return }
                vm.sendPrompt(text)
                log(buildJsonObject { put("sent", text.take(80)) })
            }
            "profiles" -> log(buildJsonObject {
                put("current", vm.currentProfile?.address ?: "")
                putJsonArray("profiles") {
                    vm.profiles.forEach { p -> add(buildJsonObject { put("name", p.name); put("address", p.address) }) }
                }
            })
            "model_state" -> log(buildJsonObject {
                put("sessionId", vm.currentSession?.sessionId ?: "")
                put("modelCurrent", vm.modelCurrent)
                put("quickUid", vm.quickModelUid())
                put("quickConfig", vm.quickConfigSummary())
                put("quickSwitching", vm.quickModelSwitching)
                put("modelCount", vm.modelList.size)
                put("pickerOpen", vm.showModelPicker)
                putJsonArray("configOptions") {
                    vm.sessionConfigOptions.forEach { opt ->
                        add(buildJsonObject {
                            put("id", opt.id)
                            put("type", opt.type)
                            put("currentValue", opt.currentValue)
                            put("values", opt.options.joinToString(",") { it.value })
                        })
                    }
                }
                putJsonArray("recentModels") {
                    vm.recentModels.forEach { add(JsonPrimitive(it)) }
                }
            })
            "quick_model" -> {
                vm.quickSwitchModel()
                log(buildJsonObject { put("quickModel", "requested") })
            }
            "open_model_picker" -> {
                vm.loadModelList()
                log(buildJsonObject { put("modelPicker", "requested") })
            }
            "select_model" -> {
                val uid = intent.getStringExtra("uid") ?: ""
                val model = vm.modelList.find { it.uid == uid || it.aliases.contains(uid) || it.slug == uid }
                if (model == null) { Log.w(TAG, """{"error":"model_not_loaded","uid":"$uid"}"""); return }
                vm.switchModel(model)
                log(buildJsonObject { put("selectModel", uid) })
            }
            "set_config" -> {
                val sid = vm.currentSession?.sessionId
                val configId = intent.getStringExtra("configId") ?: ""
                val value = intent.getStringExtra("value") ?: ""
                if (sid == null || configId.isBlank() || value.isBlank()) { Log.w(TAG, """{"error":"set_config_bad_params"}"""); return }
                val opt = vm.sessionConfigOptions.find { it.id == configId }
                val typedValue: Any = when (opt?.type) {
                    "boolean" -> value.equals("true", ignoreCase = true)
                    "integer" -> value.toLongOrNull() ?: value
                    "number" -> value.toDoubleOrNull() ?: value
                    else -> value
                }
                vm.setSessionConfigOption(sid, configId, typedValue)
                log(buildJsonObject { put("setConfig", configId); put("value", value); put("type", opt?.type ?: "") })
            }
            "timeline_all" -> {
                val items = vm.chatItems.toList()
                Log.i(TAG, buildJsonObject {
                    put("scope", vm.currentRoom?.let { "room:${it.roomId}" } ?: vm.currentSession?.let { "session:${it.sessionId}" } ?: "")
                    put("total", items.size)
                }.toString())
                items.chunked(30).forEachIndexed { ci, chunk ->
                    Log.i(TAG, buildJsonObject {
                        putJsonArray("items") {
                            chunk.forEach { item ->
                                add(buildJsonObject {
                                    put("id", item.id); put("at", item.at)
                                    put("kind", item.javaClass.simpleName)
                                    put("historyId", when (item) {
                                        is ChatItem.User -> item.historyId ?: 0L
                                        is ChatItem.Assistant -> item.birthHistoryId
                                        is ChatItem.Thought -> item.birthHistoryId
                                        else -> 0L
                                    })
                                    put("text", item.text.take(24))
                                })
                            }
                        }
                    }.toString().let { "chunk=$ci " + it })
                }
            }
            "find" -> {
                vm.inChatSearchQuery = intent.getStringExtra("text") ?: ""
                vm.chatSearchMatchIndex = 0
                log(buildJsonObject { put("searching", true) })
            }
            "subscribe_task" -> {
                val tid = intent.getStringExtra("taskId") ?: ""
                vm.subscribeTask(tid)
                log(buildJsonObject { put("subscribed", tid) })
            }
            "export_debug" -> {
                val sid = intent.getStringExtra("sessionId") ?: vm.currentSession?.sessionId ?: ""
                if (sid.isBlank()) { Log.w(TAG, """{"error":"no_session"}"""); return }
                val file = File(context.cacheDir, "debug-history-export.jsonl")
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                vm.startHistoryExport(uri, HistoryExportRequest("session", sid, file.name))
                log(buildJsonObject { put("exportDebug", "started"); put("sessionId", sid) })
            }
            "export_status" -> log(buildJsonObject {
                val e = vm.historyExport
                put("status", e?.status ?: "")
                put("entries", e?.entries ?: 0)
                put("pages", e?.pages ?: 0)
                put("fileName", e?.fileName ?: "")
                put("error", e?.error ?: "")
            })
            "export_cancel" -> {
                vm.cancelHistoryExport()
                log(buildJsonObject { put("exportCancel", "requested") })
            }
            "refresh_missions" -> { vm.refreshMissions(); log(buildJsonObject { put("refresh", "missions") }) }
            "refresh_rooms" -> { vm.refreshAll(); log(buildJsonObject { put("refresh", "rooms") }) }
            "create_mission" -> {
                // 模拟草稿卡确认：goal/criteria(分号分隔)/scope 由 extras 传，owner=auto
                val rid = intent.getStringExtra("roomId") ?: vm.currentRoom?.roomId ?: ""
                val goal = intent.getStringExtra("goal") ?: ""
                val criteria = (intent.getStringExtra("criteria") ?: "").split(";").map { it.trim() }.filter { it.isNotEmpty() }
                val scope = intent.getStringExtra("scope") ?: ""
                val room = vm.rooms.find { it.roomId == rid || it.name == rid }
                if (goal.isBlank() || criteria.isEmpty() || room == null) {
                    Log.w(TAG, """{"error":"create_mission_bad_params","roomId":"$rid","goal":"${goal.take(40)}","criteria":${criteria.size}}"""); return
                }
                // 客户端不再有物化/创建 RPC 封装（草稿物化已移交 hub）——直连 mission.create 调试入口
                vm.viewModelScope.launch {
                    runCatching {
                        vm.hubCall("mission.create", buildJsonObject {
                            put("start", true)
                            put("roomId", room.roomId)
                            put("goal", goal)
                            put("acceptanceCriteria", kotlinx.serialization.json.JsonArray(criteria.map { JsonPrimitive(it) }))
                            put("scope", scope)
                        })
                    }.onSuccess { result ->
                        vm.refreshMissions()
                        log(buildJsonObject {
                            put("created", result["mission"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull ?: "?")
                            put("goal", goal.take(60))
                        })
                    }.onFailure { log(buildJsonObject { put("error", "create_failed") }) }
                }
            }
            else -> Log.w(TAG, """{"error":"unknown_op","op":"$op"}""")
        }
    }

    private fun log(obj: JsonObject) = Log.i(TAG, obj.toString())

    companion object {
        const val TAG = "AHCTL"
        const val ACTION = "com.agenthub.DEBUG_CONTROL"
    }
}
