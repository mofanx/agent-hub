package com.agenthub.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForwardIos
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.LocalContext
import android.widget.Toast
import androidx.core.content.pm.PackageInfoCompat
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.material3.TopAppBar
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.agenthub.ChatViewModel
import com.agenthub.Screen

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(vm: ChatViewModel, onMenuClick: () -> Unit = {}) {
    val S = LocalStrings.current

    LaunchedEffect(Unit) {
        vm.refreshAll()
        vm.refreshBypass()
    }

    BackHandler {
        vm.screen = Screen.Sessions
    }

    Scaffold(
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0),
                title = { Text(S.settings) },
                navigationIcon = {
                    IconButton(onClick = onMenuClick) {
                        Icon(Icons.Filled.Menu, contentDescription = S.menu)
                    }
                },
                actions = {
                    IconButton(onClick = { vm.screen = Screen.Sessions }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = S.back)
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState())) {
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(S.theme, style = MaterialTheme.typography.titleSmall)
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        listOf(
                            "system" to S.themeSystem,
                            "light" to S.themeLight,
                            "dark" to S.themeDark,
                        ).forEachIndexed { i, (mode, label) ->
                            SegmentedButton(
                                selected = vm.themeMode == mode,
                                onClick = { vm.updateThemeMode(mode) },
                                shape = SegmentedButtonDefaults.itemShape(index = i, count = 3),
                            ) { Text(label) }
                        }
                    }
                }
            }
            // Gateway 服务配置：填 (服务地址, Gateway Token) → 获取独立 (接入地址, Public Token) → 落档案后可切换
            GatewayConfigCard(vm, S)
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(S.language, style = MaterialTheme.typography.titleSmall)
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        listOf("zh" to "中文", "en" to "English").forEachIndexed { i, (l, label) ->
                            SegmentedButton(
                                selected = vm.lang == l,
                                onClick = { vm.updateLang(l) },
                                shape = SegmentedButtonDefaults.itemShape(index = i, count = 2),
                            ) { Text(label) }
                        }
                    }
                }
            }
            // bypass hub 端状态远程开关：语义同构桌面——null 未查询/查询失败退化无态按钮
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(S.bypassSection, style = MaterialTheme.typography.titleSmall)
                    Text(
                        S.bypassDesc,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                        modifier = Modifier.padding(top = 4.dp),
                    )
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        SegmentedButton(
                            selected = vm.bypassState == true,
                            onClick = { vm.toggleBypass("on") },
                            shape = SegmentedButtonDefaults.itemShape(index = 0, count = 2),
                        ) { Text(S.onLabel) }
                        SegmentedButton(
                            selected = vm.bypassState == false,
                            onClick = { vm.toggleBypass("off") },
                            shape = SegmentedButtonDefaults.itemShape(index = 1, count = 2),
                        ) { Text(S.offLabel) }
                    }
                }
            }
            // ntfy 离线推送订阅指引：显示 hub 下发的 topic（未配置回退 agenthub-<hubId>），可复制+跳 ntfy
            val ntfyTopic = vm.ntfyTopic
            if (ntfyTopic != null) {
                val context = LocalContext.current
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                Card(
                    Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    shape = RoundedCornerShape(20.dp),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                    ),
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Text(S.ntfySection, style = MaterialTheme.typography.titleSmall)
                        Spacer(Modifier.height(8.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                ntfyTopic,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.weight(1f),
                            )
                            IconButton(onClick = {
                                clipboard.setPrimaryClip(ClipData.newPlainText("ntfy topic", ntfyTopic))
                                Toast.makeText(context, S.copiedToast, Toast.LENGTH_SHORT).show()
                            }) {
                                Icon(Icons.Filled.ContentCopy, contentDescription = S.actionCopy, modifier = Modifier.size(18.dp))
                            }
                        }
                        Text(
                            S.ntfySubscribeHint,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        TextButton(onClick = {
                            runCatching {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse("${vm.ntfyUrl}/$ntfyTopic"))
                                )
                            }
                        }) { Text(S.ntfyOpenApp) }
                    }
                }
            }
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(S.agentSources, style = MaterialTheme.typography.titleSmall)
                    var showAdd by remember { mutableStateOf(false) }
                    var newName by remember { mutableStateOf("") }
                    var newAgent by remember { mutableStateOf("devin") }
                    var newAddress by remember { mutableStateOf("") }
                    var newCwd by remember { mutableStateOf("") }
                    var newLocal by remember { mutableStateOf(false) }
                    var tokenAuto by remember { mutableStateOf(true) }
                    var newToken by remember { mutableStateOf("") }
                    var agentMenu by remember { mutableStateOf(false) }
                    val knownTypes = listOf(
                        "devin" to "Devin", "claude" to "Claude",
                        "codex" to "Codex", "opencode" to "OpenCode",
                        "openclaw" to "OpenClaw", "deepseek" to "DeepSeek",
                        "codebuddy" to "CodeBuddy Code",
                        "goose" to "Goose",
                    )
                    val agentTypes = knownTypes + vm.hubAgentTypes
                        .filter { h -> knownTypes.none { it.first == h } }
                        .map { it to it }
                    OutlinedButton(
                        onClick = { showAdd = true },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    ) {
                        Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text(S.addConnection)
                    }
                    if (showAdd) {
                        AlertDialog(
                            onDismissRequest = { showAdd = false },
                            title = { Text(S.addConnection) },
                            text = {
                                Column {
                                    OutlinedTextField(
                                        value = newName,
                                        onValueChange = { newName = it },
                                        label = { Text(S.connectionNameLabel) },
                                        singleLine = true,
                                    )
                                    Spacer(Modifier.height(8.dp))
                                    Box {
                                        OutlinedButton(
                                            onClick = { agentMenu = true },
                                            modifier = Modifier.fillMaxWidth(),
                                        ) {
                                            Text(
                                                agentTypes.find { it.first == newAgent }?.second ?: newAgent,
                                                Modifier.weight(1f),
                                            )
                                            Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
                                        }
                                        DropdownMenu(expanded = agentMenu, onDismissRequest = { agentMenu = false }) {
                                            agentTypes.forEach { (key, label) ->
                                                DropdownMenuItem(
                                                    text = { Text(label) },
                                                    onClick = { newAgent = key; agentMenu = false },
                                                )
                                            }
                                        }
                                    }
                                    Spacer(Modifier.height(8.dp))
                                    OutlinedTextField(
                                        value = newAddress,
                                        onValueChange = { newAddress = it },
                                        label = { Text(S.connectionNoteLabel) },
                                        singleLine = true,
                                    )
                                    Spacer(Modifier.height(8.dp))
                                    OutlinedTextField(
                                        value = newCwd,
                                        onValueChange = { newCwd = it },
                                        label = { Text(S.defaultCwdLabel) },
                                        singleLine = true,
                                    )
                                    Spacer(Modifier.height(8.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Checkbox(
                                            checked = newLocal,
                                            onCheckedChange = { newLocal = it },
                                        )
                                        Text(S.localLaunch, style = MaterialTheme.typography.bodyMedium)
                                    }
                                    if (!newLocal) {
                                        Spacer(Modifier.height(8.dp))
                                        Text(S.tokenLabel, style = MaterialTheme.typography.labelLarge)
                                        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                                            listOf(true to S.tokenAuto, false to S.tokenManual).forEachIndexed { i, (auto, label) ->
                                                SegmentedButton(
                                                    selected = tokenAuto == auto,
                                                    onClick = { tokenAuto = auto },
                                                    shape = SegmentedButtonDefaults.itemShape(index = i, count = 2),
                                                ) { Text(label) }
                                            }
                                        }
                                        if (!tokenAuto) {
                                            Spacer(Modifier.height(8.dp))
                                            OutlinedTextField(
                                                value = newToken,
                                                onValueChange = { newToken = it },
                                                label = { Text(S.tokenLabel) },
                                                singleLine = true,
                                            )
                                        }
                                    }
                                }
                            },
                            confirmButton = {
                                TextButton(
                                    onClick = {
                                        showAdd = false
                                        vm.createConnection(newName.trim(), newAgent, newAddress.trim(), newCwd.trim(), if (tokenAuto) "" else newToken.trim(), newLocal)
                                    },
                                    enabled = newName.isNotBlank() && (newLocal || tokenAuto || newToken.isNotBlank()),
                                ) { Text(S.create) }
                            },
                            dismissButton = {
                                TextButton(onClick = { showAdd = false }) { Text(S.cancel) }
                            },
                        )
                    }
                    vm.connections.forEach { c ->
                        val context = androidx.compose.ui.platform.LocalContext.current
                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        Row(
                            Modifier.fillMaxWidth().padding(top = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(c.name, style = MaterialTheme.typography.bodyMedium)
                                    Spacer(Modifier.size(6.dp))
                                    if (c.local) {
                                        Text(
                                            S.localConnection,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.primary,
                                        )
                                    } else {
                                        Text(
                                            if (c.online) S.online else S.offline,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = if (c.online) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                                        )
                                    }
                                }
                                Text(
                                    buildString {
                                        append(c.agent)
                                        if (c.local) {
                                            append(" · ")
                                            append(S.localLaunch)
                                        } else {
                                            append(" · ")
                                            append(S.tokenLabel)
                                            append(": ")
                                            append(c.token)
                                        }
                                        if (c.address.isNotBlank()) {
                                            append(" · ")
                                            append(c.address)
                                        }
                                        if (c.cwd.isNotBlank()) {
                                            append(" · ")
                                            append(c.cwd)
                                        }
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            if (!c.local) {
                                IconButton(
                                    onClick = {
                                        clipboard.setPrimaryClip(ClipData.newPlainText("token", c.token))
                                        Toast.makeText(context, S.copied, Toast.LENGTH_SHORT).show()
                                    },
                                ) {
                                    Icon(Icons.Filled.ContentCopy, contentDescription = S.copy, modifier = Modifier.size(20.dp))
                                }
                            }
                            IconButton(onClick = { vm.deleteConnection(c.id) }) {
                                Icon(Icons.Filled.Delete, contentDescription = S.delete, tint = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }
            val context = androidx.compose.ui.platform.LocalContext.current
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text(S.keepAlive, style = MaterialTheme.typography.titleSmall)
                    Text(
                        S.keepAliveDesc,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                    androidx.compose.material3.OutlinedButton(
                        onClick = {
                            try {
                                context.startActivity(
                                    android.content.Intent(
                                        android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                        android.net.Uri.parse("package:${context.packageName}"),
                                    ),
                                )
                            } catch (_: Exception) {
                            }
                        },
                        modifier = Modifier.padding(top = 8.dp),
                    ) { Text(S.batteryOptimization) }
                    androidx.compose.material3.TextButton(
                        onClick = {
                            try {
                                context.startActivity(
                                    android.content.Intent(
                                        android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                        android.net.Uri.parse("package:${context.packageName}"),
                                    ),
                                )
                            } catch (_: Exception) {
                            }
                        },
                        modifier = Modifier.padding(top = 4.dp),
                    ) { Text(S.appDetails) }
                }
            }
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp).clickable {
                    vm.scheduleReturnScreen = Screen.Settings
                    vm.screen = Screen.Schedule
                },
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Row(
                    Modifier.padding(16.dp).fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.CalendarMonth, contentDescription = null, modifier = Modifier.size(24.dp))
                    Spacer(Modifier.size(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(S.scheduledTasks, style = MaterialTheme.typography.titleSmall)
                        Text(
                            S.scheduleDesc,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Icon(Icons.AutoMirrored.Filled.ArrowForwardIos, contentDescription = null,
                        modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    val repoUrl = "https://github.com/mofanx/agent-hub"
                    val packageInfo = remember { context.packageManager.getPackageInfo(context.packageName, 0) }
                    Text(S.about, style = MaterialTheme.typography.titleSmall)
                    Text(
                        "${S.version} ${packageInfo.versionName} (${PackageInfoCompat.getLongVersionCode(packageInfo)})",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    Spacer(Modifier.height(12.dp))
                    Text(S.repository, style = MaterialTheme.typography.labelLarge)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp)
                            .clickable {
                                try {
                                    context.startActivity(
                                        android.content.Intent(
                                            android.content.Intent.ACTION_VIEW,
                                            android.net.Uri.parse(repoUrl),
                                        ),
                                    )
                                } catch (_: Exception) {
                                }
                            },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            repoUrl,
                            modifier = Modifier.weight(1f),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowForwardIos,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    OutlinedButton(
                        onClick = {
                            try {
                                context.startActivity(
                                    android.content.Intent(
                                        android.content.Intent.ACTION_VIEW,
                                        android.net.Uri.parse("$repoUrl/releases"),
                                    ),
                                )
                            } catch (_: Exception) {
                            }
                        },
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    ) { Text(S.checkForUpdates) }
                }
            }
            Card(
                Modifier.fillMaxWidth().padding(vertical = 6.dp),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                ),
            ) {
                Column(Modifier.padding(16.dp)) {
                    var showExit by remember { mutableStateOf(false) }
                    TextButton(
                        onClick = { showExit = true },
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    ) {
                        Text(S.exit, color = MaterialTheme.colorScheme.error)
                    }
                    if (showExit) {
                        AlertDialog(
                            onDismissRequest = { showExit = false },
                            title = { Text(S.exitConfirmTitle) },
                            text = { Text(S.exitConfirmText) },
                            confirmButton = {
                                TextButton(
                                    onClick = {
                                        showExit = false
                                        vm.disconnect()
                                    },
                                ) {
                                    Text(S.exit, color = MaterialTheme.colorScheme.error)
                                }
                            },
                            dismissButton = {
                                TextButton(onClick = { showExit = false }) { Text(S.cancel) }
                            },
                        )
                    }
                }
            }
        }
    }
}


@Composable
private fun GatewayConfigCard(vm: ChatViewModel, S: Strings) {
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("reuse") }
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Card(
        Modifier.fillMaxWidth().padding(vertical = 6.dp),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
        ),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(S.gwConfigSection, style = MaterialTheme.typography.titleSmall)
            Text(S.gwConfigDesc, style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = url,
                onValueChange = { url = it },
                label = { Text(S.gwServiceUrl) },
                placeholder = { Text("wss://gw.example.com:8788") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = token,
                onValueChange = { token = it },
                label = { Text(S.gwServiceToken) },
                placeholder = { Text(S.gwServiceTokenPlaceholder) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            Text(S.gwModeLabel, style = MaterialTheme.typography.labelLarge)
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                listOf("reuse" to S.gwModeReuse, "new" to S.gwModeNew).forEachIndexed { i, (value, label) ->
                    SegmentedButton(
                        selected = mode == value,
                        onClick = { mode = value },
                        shape = SegmentedButtonDefaults.itemShape(index = i, count = 2),
                        enabled = !busy,
                    ) { Text(label) }
                }
            }
            Text(
                if (mode == "reuse") S.gwModeReuseDesc else S.gwModeNewDesc,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = {
                    if (url.isBlank() || token.isBlank() || busy) return@OutlinedButton
                    val selectedMode = mode
                    busy = true
                    status = null
                    scope.launch {
                        val r = vm.registerGateway(url.trim(), token.trim(), selectedMode)
                        busy = false
                        status = if (r != null) {
                            if (r.reused) S.gwConfigOkReused else S.gwConfigOkNew
                        } else S.gwConfigFail
                        if (r != null) token = ""
                    }
                },
                enabled = !busy && url.isNotBlank() && token.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(S.gwConfigApply) }
            status?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
    }
}
