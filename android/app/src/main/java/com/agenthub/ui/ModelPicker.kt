package com.agenthub.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.agenthub.ChatViewModel
import com.agenthub.ModelInfo
import com.agenthub.QuotaWindow
import com.agenthub.SessionConfigOption
import com.agenthub.quotaCapable
import com.agenthub.sessionCapsFor
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ModelQuickBar(vm: ChatViewModel) {
    val S = LocalStrings.current
    val room = vm.currentRoom
    val targetSid = if (room != null) {
        vm.selectedMemberSession ?: vm.roomMemberModels.keys.firstOrNull() ?: room.members.firstOrNull()?.first
    } else {
        vm.currentSession?.sessionId
    }
    if (targetSid == null) return
    LaunchedEffect(targetSid, room?.roomId, vm.currentSession?.sessionId) {
        vm.prepareQuickModelState()
    }
    val uid = vm.quickModelUid()
    val targetName = vm.quickModelTargetName()
    val configSummary = vm.quickConfigSummary()
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp),
        shape = RoundedCornerShape(24.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(18.dp))
                    .combinedClickable(
                        enabled = !vm.quickModelSwitching,
                        onClick = { vm.quickSwitchModel() },
                        onLongClick = { vm.loadModelList() },
                    )
                    .padding(horizontal = 4.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    Icons.Filled.Bolt,
                    contentDescription = S.modelQuickSwitchHint,
                    modifier = Modifier.size(14.dp),
                    tint = MaterialTheme.colorScheme.primary,
                )
                Spacer(Modifier.width(6.dp))
                Column {
                    Text(
                        buildString {
                            if (!targetName.isNullOrBlank()) append("@$targetName · ")
                            append(uid.ifBlank { "…" })
                            if (vm.quickModelSwitching) append(" …")
                        },
                        style = MaterialTheme.typography.labelMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (configSummary.isNotBlank()) {
                        Text(
                            configSummary,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            TextButton(
                onClick = { vm.loadModelList() },
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(S.modelQuickOpenPicker, style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelPickerDialog(vm: ChatViewModel, onDismiss: () -> Unit = { vm.showModelPicker = false }) {
    val S = LocalStrings.current
    if (!vm.showModelPicker) return

    val isRoom = vm.currentRoom != null
    val memberModels = vm.roomMemberModels
    val selectedMember = vm.selectedMemberSession

    val all = vm.modelList
    val selectedBackends = remember { mutableStateListOf<String>() }
    val selectedTiers = remember { mutableStateListOf<String>() }
    val selectedVendors = remember { mutableStateListOf<String>() }

    val filter = vm.modelFilter
    var filtersExpanded by remember { mutableStateOf(false) }
    var configExpanded by remember { mutableStateOf(false) }
    // 切换成员时清空筛选（模型列表已换为成员后端）
    LaunchedEffect(selectedMember) {
        selectedTiers.clear()
        selectedVendors.clear()
    }
    val filtered by remember(all, filter, selectedBackends, selectedTiers, selectedVendors, isRoom) {
        derivedStateOf {
            all.filter { m ->
                val textOk = filter.isBlank() ||
                    m.uid.contains(filter, ignoreCase = true) ||
                    m.label.contains(filter, ignoreCase = true) ||
                    m.family.contains(filter, ignoreCase = true) ||
                    m.vendor.contains(filter, ignoreCase = true) ||
                    m.aliases.any { it.contains(filter, ignoreCase = true) }
                // 群聊模式模型列表已按成员后端加载，无需再按 backend 过滤
                val backendOk = isRoom || selectedBackends.isEmpty() || selectedBackends.contains(m.backend)
                val tierOk = selectedTiers.isEmpty() || selectedTiers.contains(m.costTier)
                val vendorOk = selectedVendors.isEmpty() || selectedVendors.contains(m.vendor)
                textOk && backendOk && tierOk && vendorOk
            }
        }
    }

    val grouped by remember(filtered, isRoom) {
        derivedStateOf {
            if (isRoom) {
                // 群聊模式：不分组，直接列表
                listOf("" to filtered)
            } else {
                val order = listOf("devin", "claude", "codex", "opencode", "openclaw", "deepseek", "custom")
                filtered.groupBy { it.backend }
                    .toList()
                    .sortedBy { (backend, _) -> order.indexOf(backend).takeIf { it >= 0 } ?: Int.MAX_VALUE }
            }
        }
    }

    val costOrder = listOf("Free", "Low cost", "Med cost", "High cost")
    val availableBackends = remember(all) { all.map { it.backend }.toSet().sorted() }
    val availableTiers = remember(all) { all.map { it.costTier }.toSet().sortedBy { costOrder.indexOf(it) } }
    val availableVendors = remember(all) { all.map { it.vendor }.toSet().sorted() }

    val pickerBackend = if (isRoom) memberModels[selectedMember]?.second else vm.currentSession?.agent
    // 组合 current（swe-2-1-high / -lightning）的行匹配维度：当前 thought_level/speed 档位
    val currentLevel = vm.sessionConfigOptions.firstOrNull { it.id == "thought_level" }
        ?.currentValue?.takeIf { it.isNotBlank() }
    val currentSpeed = vm.sessionConfigOptions.firstOrNull { it.id == "speed" }
        ?.currentValue?.takeIf { it.isNotBlank() }
    val quota = vm.backendQuota
    // caps 渲染契约：quota 优先读 caps.quota，caps/字段缺失回退旧 type=="devin" 判定
    val pickerCaps = if (isRoom) sessionCapsFor(vm.sessions, selectedMember ?: "", vm.roomMemberConns[selectedMember] ?: vm.currentRoom?.memberConns?.get(selectedMember)) else vm.currentSession?.caps
    val pickerType = if (isRoom) vm.roomMemberTypes[selectedMember] ?: pickerBackend else vm.currentSession?.backendType ?: pickerBackend
    val showQuota = quotaCapable(pickerCaps, pickerType) && quota?.available == true
    val configTargetSid = if (isRoom) selectedMember else vm.currentSession?.sessionId
    val hasConfig = configTargetSid != null && vm.sessionConfigOptions.isNotEmpty()
    val activeFilters = (if (isRoom) 0 else selectedBackends.size) +
        selectedTiers.size + selectedVendors.size

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.94f).padding(horizontal = 16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        S.modelPickerTitle,
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).padding(start = 4.dp),
                    )
                    IconButton(onClick = {
                        vm.refreshModelList()
                        vm.refreshBackendQuota(force = true)
                    }) {
                        Icon(Icons.Filled.Refresh, contentDescription = S.refresh)
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Filled.Close, contentDescription = S.back)
                    }
                }

                // 群聊模式：成员标签栏
                if (isRoom) {
                    LazyRow(
                        modifier = Modifier.fillMaxWidth(),
                        contentPadding = PaddingValues(horizontal = 2.dp),
                    ) {
                        items(memberModels.entries.toList(), key = { it.key }) { entry ->
                            FilterChip(
                                selected = selectedMember == entry.key,
                                onClick = { vm.selectMemberForModel(entry.key) },
                                label = { Text("@${entry.value.first}") },
                                modifier = Modifier.padding(end = 8.dp),
                            )
                        }
                    }
                }

                Spacer(Modifier.height(8.dp))

                OutlinedTextField(
                    value = vm.modelFilter,
                    onValueChange = { vm.modelFilter = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text(S.modelFilterHint) },
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    singleLine = true,
                    shape = RoundedCornerShape(24.dp),
                )

                // 筛选分区（默认折叠，激活数量显示在标题上）
                SectionHeader(
                    title = if (activeFilters > 0) "${S.filter} ($activeFilters)" else S.filter,
                    expanded = filtersExpanded,
                    onToggle = { filtersExpanded = !filtersExpanded },
                ) {
                    if (activeFilters > 0 || filter.isNotBlank()) {
                        TextButton(
                            onClick = {
                                vm.modelFilter = ""
                                selectedBackends.clear()
                                selectedTiers.clear()
                                selectedVendors.clear()
                            },
                        ) { Text(S.modelClearFilters) }
                    }
                }
                AnimatedVisibility(filtersExpanded) {
                    Column {
                        // 单聊模式：后端筛选（群聊已按成员后端加载，无需再筛）
                        if (!isRoom) {
                            LazyRow(
                                modifier = Modifier.fillMaxWidth(),
                                contentPadding = PaddingValues(horizontal = 2.dp),
                            ) {
                                items(availableBackends, key = { "backend:$it" }) { backend ->
                                    FilterChip(
                                        selected = selectedBackends.contains(backend),
                                        onClick = {
                                            if (selectedBackends.contains(backend)) selectedBackends.remove(backend)
                                            else selectedBackends.add(backend)
                                        },
                                        label = { Text(backendDisplayName(S, backend)) },
                                        modifier = Modifier.padding(end = 8.dp),
                                    )
                                }
                            }
                        }
                        LazyRow(
                            modifier = Modifier.fillMaxWidth(),
                            contentPadding = PaddingValues(horizontal = 2.dp),
                        ) {
                            items(availableTiers, key = { "tier:$it" }) { tier ->
                                FilterChip(
                                    selected = selectedTiers.contains(tier),
                                    onClick = {
                                        if (selectedTiers.contains(tier)) selectedTiers.remove(tier)
                                        else selectedTiers.add(tier)
                                    },
                                    label = { Text(tierName(S, tier)) },
                                    modifier = Modifier.padding(end = 8.dp),
                                )
                            }
                        }
                        LazyRow(
                            modifier = Modifier.fillMaxWidth(),
                            contentPadding = PaddingValues(horizontal = 2.dp),
                        ) {
                            items(availableVendors, key = { "vendor:$it" }) { vendor ->
                                FilterChip(
                                    selected = selectedVendors.contains(vendor),
                                    onClick = {
                                        if (selectedVendors.contains(vendor)) selectedVendors.remove(vendor)
                                        else selectedVendors.add(vendor)
                                    },
                                    label = { Text(vendor) },
                                    modifier = Modifier.padding(end = 8.dp),
                                )
                            }
                        }
                    }
                }


                LazyColumn(
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    contentPadding = PaddingValues(bottom = 16.dp),
                ) {
                    // 用量与会话配置分区（默认折叠，随列表滚动）：群聊作用于选中成员，单聊作用于当前会话
                    if (showQuota || hasConfig) {
                        item(key = "config-section") {
                            Column {
                                SectionHeader(
                                    title = S.modelSessionConfig,
                                    expanded = configExpanded,
                                    onToggle = { configExpanded = !configExpanded },
                                )
                                AnimatedVisibility(configExpanded) {
                                    Column {
                                        if (showQuota) {
                                            Card(
                                                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                                                shape = RoundedCornerShape(16.dp),
                                                colors = CardDefaults.cardColors(
                                                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                                                ),
                                            ) {
                                                Column(Modifier.fillMaxWidth().padding(12.dp)) {
                                                    Text(
                                                        "${S.devinUsage}${quota.planName?.let { " · $it" } ?: ""}",
                                                        style = MaterialTheme.typography.labelLarge,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                    Spacer(Modifier.height(6.dp))
                                                    listOfNotNull(
                                                        quota.daily?.let { S.dailyUsed to it },
                                                        quota.weekly?.let { S.weeklyUsed to it },
                                                    ).forEach { (label, w) ->
                                                        QuotaRow(S, label, w)
                                                        Spacer(Modifier.height(4.dp))
                                                    }
                                                }
                                            }
                                        }
                                        if (hasConfig) {
                                            Card(
                                                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                                                shape = RoundedCornerShape(16.dp),
                                                colors = CardDefaults.cardColors(
                                                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                                                ),
                                            ) {
                                                Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp)) {
                                                    vm.sessionConfigOptions.forEachIndexed { idx, opt ->
                                                        ConfigOptionBlock(S, vm, configTargetSid, opt)
                                                        if (idx < vm.sessionConfigOptions.lastIndex) {
                                                            HorizontalDivider(
                                                                modifier = Modifier.padding(vertical = 2.dp),
                                                                color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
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
                    grouped.forEach { (backend, models) ->
                        if (!isRoom) {
                            item(key = "header:$backend") {
                                Text(
                                    backendDisplayName(S, backend),
                                    style = MaterialTheme.typography.titleSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(vertical = 8.dp),
                                )
                            }
                        }
                        items(models, key = { it.uid }) { m ->
                            ModelItem(S, m, vm.modelCurrent, currentLevel, currentSpeed) {
                                vm.switchModel(m)
                            }
                        }
                    }
                    if (grouped.isEmpty() || filtered.isEmpty()) {
                        item {
                            Text(
                                S.modelNoResults,
                                modifier = Modifier.padding(16.dp),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun ConfigOptionBlock(
    S: Strings,
    vm: ChatViewModel,
    targetSid: String,
    opt: SessionConfigOption,
) {
    val label = when (opt.id) {
        "mode" -> S.sessionOptionMode
        "thought_level" -> S.sessionOptionThinking
        "speed" -> S.sessionOptionSpeed
        else -> opt.name
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        when {
            opt.type == "boolean" -> {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable {
                            vm.setSessionConfigOption(targetSid, opt.id, opt.currentValue != "true")
                        },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        label,
                        style = MaterialTheme.typography.titleSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Switch(
                        checked = opt.currentValue == "true",
                        onCheckedChange = { checked ->
                            vm.setSessionConfigOption(targetSid, opt.id, checked)
                        },
                    )
                }
            }
            opt.options.isNotEmpty() -> {
                Text(
                    label,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(6.dp))
                if (opt.options.size <= 3) {
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                        opt.options.forEachIndexed { i, o ->
                            SegmentedButton(
                                selected = opt.currentValue == o.value,
                                onClick = { vm.setSessionConfigOption(targetSid, opt.id, o.value) },
                                shape = SegmentedButtonDefaults.itemShape(index = i, count = opt.options.size),
                            ) {
                                Text(o.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                } else {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        opt.options.forEach { o ->
                            FilterChip(
                                selected = opt.currentValue == o.value,
                                onClick = { vm.setSessionConfigOption(targetSid, opt.id, o.value) },
                                label = { Text(o.name) },
                            )
                        }
                    }
                }
            }
            else -> {
                var input by remember(opt.id, opt.currentValue) { mutableStateOf(opt.currentValue) }
                val numeric = opt.type == "number" || opt.type == "integer"
                val integer = opt.type == "integer"
                val valid = !numeric || if (integer) input.matches(Regex("-?\\d+")) else input.toDoubleOrNull() != null
                Text(
                    label,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = input,
                        onValueChange = { input = it },
                        singleLine = true,
                        isError = !valid,
                        textStyle = MaterialTheme.typography.bodyMedium,
                        keyboardOptions = KeyboardOptions(
                            keyboardType = if (numeric) KeyboardType.Number else KeyboardType.Text,
                        ),
                        modifier = Modifier.weight(1f).padding(vertical = 2.dp),
                    )
                    TextButton(
                        enabled = valid && input != opt.currentValue,
                        onClick = {
                            val typed = if (!numeric) input else if (integer) input.toLongOrNull() else input.toDoubleOrNull()
                            if (typed != null) vm.setSessionConfigOption(targetSid, opt.id, typed)
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    ) { Text(S.configApply) }
                }
            }
        }
    }
}

@Composable
private fun SectionHeader(
    title: String,
    expanded: Boolean,
    onToggle: () -> Unit,
    trailing: @Composable () -> Unit = {},
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onToggle)
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (expanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
            contentDescription = null,
            modifier = Modifier.size(20.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            title,
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).padding(start = 4.dp),
        )
        trailing()
    }
}

@Composable
private fun QuotaRow(S: Strings, label: String, w: QuotaWindow) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.width(56.dp),
            )
            LinearProgressIndicator(
                progress = { w.usedPercent.coerceIn(0, 100) / 100f },
                modifier = Modifier.weight(1f).height(5.dp),
            )
            Text(
                "${w.usedPercent}%",
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.padding(start = 8.dp).width(36.dp),
            )
        }
        if (w.resetAtUnix != null) {
            val reset = SimpleDateFormat(S.resetDatePattern, Locale.getDefault()).format(Date(w.resetAtUnix * 1000))
            Text(
                S.quotaResetFmt.format(reset),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.outline,
                modifier = Modifier.padding(start = 56.dp + 8.dp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

// 与 hub composeModelUid 同语义：尾部 level 词替换为当前档位，speed=ultrafast 时按家族追加后缀
// （swe→-lightning、claude→-fast），用于把组合 current（如 swe-2-1-high）映射回列表行
private val MODEL_LEVEL_WORDS = listOf("low", "medium", "high", "xhigh", "max")

private fun composeModelUidForMatch(uid: String, level: String, speed: String?): String {
    val q = uid.lowercase()
    var composed = "$uid-$level"
    for (l in MODEL_LEVEL_WORDS) {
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

@Composable
private fun ModelItem(S: Strings, m: ModelInfo, current: String, level: String?, speed: String?, onClick: () -> Unit) {
    val isCurrent = m.uid == current ||
        (level != null && composeModelUidForMatch(m.uid, level, speed) == current)
    Card(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = if (isCurrent) {
                MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f)
            } else {
                MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
            },
        ),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 72.dp)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    m.label.ifBlank { m.uid },
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    m.uid,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        tierName(S, m.costTier),
                        style = MaterialTheme.typography.labelSmall,
                        color = costColor(m.costTier),
                    )
                    Spacer(Modifier.width(6.dp))
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.65f),
                    ) {
                        Text(
                            backendDisplayName(S, m.backend),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            maxLines = 1,
                            modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                        )
                    }
                    val extras = listOfNotNull(
                        m.costSummary?.takeIf { it.isNotBlank() },
                        m.aliases.takeIf { it.isNotEmpty() }?.joinToString(", ") { "@$it" },
                    ).joinToString(" · ")
                    if (extras.isNotEmpty()) {
                        Text(
                            " · $extras",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                    }
                }
            }
            if (isCurrent) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(start = 8.dp),
                ) {
                    Icon(
                        Icons.Filled.Check,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp),
                        tint = MaterialTheme.colorScheme.primary,
                    )
                    Text(
                        S.modelCurrentLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(start = 2.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun tierName(S: Strings, tier: String): String = when (tier) {
    "Free" -> S.costTierFree
    "Low cost" -> S.costTierLow
    "Med cost" -> S.costTierMed
    "High cost" -> S.costTierHigh
    else -> tier
}

private fun backendDisplayName(S: Strings, backend: String): String = when (backend) {
    "devin" -> "Devin"
    "claude" -> "Claude Code"
    "codex" -> "Codex"
    "opencode" -> "OpenCode"
    "openclaw" -> "OpenClaw"
    "deepseek" -> "DeepSeek"
    "custom" -> S.customBackend
    else -> backend
}

@Composable
private fun costColor(tier: String): Color = when (tier) {
    "Free" -> Color(0xFF2E7D32)
    "Low cost" -> Color(0xFF1565C0)
    "Med cost" -> Color(0xFFF57C00)
    "High cost" -> Color(0xFFC62828)
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}
