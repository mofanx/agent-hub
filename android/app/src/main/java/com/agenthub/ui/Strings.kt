package com.agenthub.ui

import androidx.compose.runtime.staticCompositionLocalOf

interface Strings {
    val appName: String
    val savedProfiles: String
    val lanTag: String
    val remoteTag: String
    val del: String
    val hubAddress: String
    val tokenLabel: String
    val gatewayTokenLabel: String
    val gwConfigSection: String
    val gwConfigDesc: String
    val gwServiceUrl: String
    val gwServiceToken: String
    val gwServiceTokenPlaceholder: String
    val gwConfigApply: String
    val gwConfigOk: String
    val gwConfigOkReused: String
    val gwConfigOkNew: String
    val gwConfigFail: String
    val gwModeLabel: String
    val gwModeReuse: String
    val gwModeNew: String
    val gwModeReuseDesc: String
    val gwModeNewDesc: String
    val connect: String
    val searchHistory: String
    val searchConversations: String
    val searchAll: String
    val matchedSessions: String
    val matchedRooms: String
    val historyMessages: String
    val sessions: String
    val newSession: String
    val rooms: String
    val createRoom: String
    val archived: String
    val resume: String
    val offline: String
    val busyTag: String
    val noResults: String
    val singleChat: String
    val roomTag: String
    val systemTag: String
    val chooseAction: String
    val batchDelete: String
    val batchDeleteTitle: String
    val batchDeleteConfirm: String
    val selectAll: String
    val invertSelection: String
    val selectedCount: String
    val archive: String
    val unarchive: String
    val delete: String
    val cancel: String
    val ok: String
    val deleteConfirmTitle: String
    val deleteConfirmText: String
    val create: String
    val agentLabel: String
    val addressLabel: String
    val connectionLabel: String
    val addConnection: String
    val manageConnections: String
    val agentSources: String
    val online: String
    val connectionNoteLabel: String
    val tokenAuto: String
    val tokenManual: String
    val connectionNameLabel: String
    val localConnection: String
    val localLaunch: String
    val noConnections: String
    val selectConnection: String
    val nameLabel: String
    val cwdLabel: String
    val roomName: String
    val modeLabel: String
    val modeMention: String
    val modeConductor: String
    val modeRoundRobin: String
    val modeParallel: String
    val modePipeline: String
    val modeDebate: String
    val modeAuto: String
    val modeSelf: String
    val modeDeciding: String
    val modeCurrent: String
    val conductorTag: String
    val summarizerTag: String
    val judgeTag: String
    val sideProTag: String
    val sideConTag: String
    val hostTag: String
    val speakerTag: String
    val back: String
    val previous: String
    val next: String
    val generating: String
    val stop: String
    val quoting: String
    val copy: String
    val copyFull: String
    val selectText: String
    val copied: String
    val inputRoom: String
    val inputSingle: String
    val inputFlowActive: String
    val inputHelpReply: String
    val helpReplying: String
    val helpReplyAction: String
    val exitHelpReply: String
    val flowAwaitingInput: String
    val flowAcceptanceTitle: String
    val flowAcceptanceCaution: String
    val flowWaitingUser: String
    val flowWaitingTitle: String
    val flowWaitingQuestionLabel: String
    val flowWaitingWaitForFmt: String
    val flowWaitingRequesterFmt: String
    val flowWaitingTargetFmt: String
    val flowWaitingNextActionsLabel: String
    val flowWaitingKindUserClarification: String
    val flowWaitingKindHelpUser: String
    val flowWaitingKindPeerHelp: String
    val flowWaitingKindMemberBusy: String
    val flowWaitingKindUserRetry: String
    val flowWaitingKindBudget: String
    val flowWaitingKindConductorBusy: String
    val flowWaitingActionAnswer: String
    val flowWaitingActionWait: String
    val flowWaitingActionStop: String
    val flowWaitingActionRetry: String
    val flowWaitingActionReassign: String
    val flowMatrixTitle: String
    val flowMatrixSummaryFmt: String
    val flowMatrixSatisfied: String
    val flowMatrixFailed: String
    val flowMatrixUnverified: String
    val flowMatrixNoEvidence: String
    val flowMatrixExitFmt: String
    val clarificationPending: String
    val clarificationReplying: String
    val send: String
    val queueCountFmt: String
    val queueClearHint: String
    val personaCardLabel: String
    val personaFieldPersona: String
    val personaFieldTone: String
    val personaFieldBoundaries: String
    val personaFieldExamples: String
    val aliasGroupTag: String
    val topicResolve: String
    val scanFromGallery: String
    val qrDecodeFailed: String
    val cameraUnavailable: String
    val originLocal: String
    val originRemote: String
    val attachTypeNotAllowed: String
    val attachTooLarge: String
    val attachTooMany: String
    val attachTotalTooLarge: String
    val attachFailed: String
    val uploadProgress: String
    val uploadFailed: String
    val attachmentUpgrade: String
    val decisionScopeOnce: String
    val decisionScopeTask: String
    val decisionScopeAlways: String
    val decisionAlwaysTool: String
    val decisionAlwaysSession: String
    val decisionAllowTask: String
    val decisionRevoke: String
    val decisionRevokeGrant: String
    val decisionRevoked: String
    val decisionExpired: String
    val decisionAuto: String
    val thought: String
    val thoughtOf: String
    val plan: String
    val processSteps: String
    val processCardFmt: String
    val processRunningHint: String
    val processUnavailable: String
    val processLoading: String
    val processEmpty: String
    val processToolCallUnsupported: String
    val viewProcess: String
    val waitingDispatch: String
    val sendAsSupplement: String
    val attentionNeeded: String
    val attentionLabels: Map<String, String>
    val attentionCountFmt: String
    val sensitivityPrivate: String
    val ifcPendingApproval: String
    val serviceActivityFmt: String
    val connReconnecting: String
    val outboxPendingFmt: String
    val hubLocalOnlyHint: String
    val memorySection: String
    val eventWakeTag: String
    val ntfySection: String
    val ntfySubscribeHint: String
    val ntfyOpenApp: String
    val deliveryLabels: Map<String, String>
    val deliveryAttachmentFmt: String
    val flowStartsNewHint: String
    val dispatchCollapsedFmt: String
    val finalSummary: String
    val summaryCompleted: String
    val summaryAdopted: String
    val summaryVerified: String
    val permissionRequest: String
    val chose: String
    val errorTag: String
    val nameExists: String
    val chat: String
    val settings: String
    val scheduledTasks: String
    val createTask: String
    val editTask: String
    val taskName: String
    val taskTarget: String
    val taskMessage: String
    val taskSchedule: String
    val scheduleSimple: String
    val scheduleCron: String
    val scheduleDaily: String
    val scheduleInterval: String
    val schedIntervalFmt: String
    val scheduleOnce: String
    val taskEnabled: String
    val noTasks: String
    val nextRun: String
    val lastRun: String
    val theme: String
    val themeSystem: String
    val themeLight: String
    val themeDark: String
    val language: String
    val roleLabel: String
    val noneRole: String
    val addRole: String
    val roleNameLabel: String
    val personaLabel: String
    val defaultCwdLabel: String
    val deleteRoleTitle: String
    val pin: String
    val unpin: String
    val filter: String
    val filterBy: String
    val groupBy: String
    val noGroup: String
    val byAgent: String
    val byCwd: String
    val byMode: String
    val statusOnline: String
    val statusOffline: String
    val statusBusy: String
    val statusPinned: String
    val statusArchived: String
    val quickCommands: String
    val saveCommand: String
    val pinnedInputsTitle: String
    val pinnedInputsEmpty: String
    val pinCurrentInput: String
    val pinLastSent: String
    val unpinInput: String
    val bypassEnabled: String
    val bypassDisabled: String
    val bypassSection: String
    val bypassDesc: String
    val onLabel: String
    val offLabel: String
    val keepAlive: String
    val keepAliveDesc: String
    val batteryOptimization: String
    val slashHelpTitle: String
    val slashHelpHelp: String
    val slashHelpStop: String
    val slashHelpBypass: String
    val slashHelpMode: String
    val slashHelpModel: String
    val slashHelpNew: String
    val newChatDoneFmt: String
    val modelListTitle: String
    val modelPickerTitle: String
    val modelCurrentPrefix: String
    val modelSwitched: String
    val modelUnknown: String
    val modelListError: String
    val modelSwitchError: String
    val costTierFree: String
    val costTierLow: String
    val costTierMed: String
    val costTierHigh: String
    val modelFilterHint: String
    val modelNoResults: String
    val modelClearFilters: String
    val modelCurrentLabel: String
    val modelQuickSwitch: String
    val modelQuickSwitchHint: String
    val modelQuickOpenPicker: String
    val modelReadbackMismatch: String
    val modelSessionConfig: String
    val sessionOptionMode: String
    val sessionOptionThinking: String
    val sessionOptionSpeed: String
    val configApply: String
    val unknownCommandHint: String
    val exit: String
    val exitConfirmTitle: String
    val exitConfirmText: String
    val about: String
    val version: String
    val repository: String
    val checkForUpdates: String
    val openInBrowser: String
    val copyLink: String
    val clone: String
    val clonedSession: String
    val rename: String
    val edit: String
    val editRoom: String
    val clonedRoom: String
    val deleteRoomConfirmTitle: String
    val deleteRoomConfirmText: String
    val tokenInput: String
    val tokenOutput: String
    val tokenCached: String
    val tokenCachedWrite: String
    val tokenThought: String
    val tokenTotal: String
    val context: String
    val contextMax: String
    val contextPressureLabel: String
    val contextPressureUnknown: String
    val contextPressureHighestFmt: String
    val contextPressureHeuristic: String
    val contextPressureWarn: String
    val contextPressureCritical: String
    val compactionInProgress: String
    val compactionInferred: String
    val compactionBoundaryCompleted: String
    val compactionBoundaryFailed: String
    val compactionBoundaryCancelled: String
    val quotaDaily: String
    val quotaWeekly: String
    val verificationBy: String
    val verificationStatusLabel: String
    val verificationStatusUnverified: String
    val verificationStatusMemberPass: String
    val verificationStatusMemberNonpass: String
    val automaticCheckLabel: String
    val automaticCheckNotRun: String
    val automaticCheckExitedZero: String
    val automaticCheckExitedNonzero: String
    val automaticCheckBlocked: String
    val automaticCheckTimedOut: String
    val automaticCheckSnapshot: String
    val automaticCheckTruncated: String
    val memberReportedLabel: String
    val backendRunsLabel: String
    val backendRunCompleted: String
    val backendRunFailed: String
    val backendExitUnknown: String
    val backendClaimMatchLabel: String
    val backendVerificationCall: String
    val snapshotCurrentTrue: String
    val snapshotCurrentFalse: String
    val presetCheckRequested: String
    val checkUnapproved: String
    val checkCommandMismatch: String
    val backendStatusMissingCommand: String
    val backendStatusMissingExit: String
    val backendStatusNoRun: String
    val backendStatusUnknownExit: String
    val backendStatusMismatch: String
    val deliverableEvidence: String
    val evidenceSummaryLabel: String
    val evidenceCommandLabel: String
    val evidenceExitCodeLabel: String
    val verificationCommandLabel: String
    val verificationExitCodeSuffix: String
    val evidenceBaselineLabel: String
    val evidenceDiffLabel: String
    val evidenceStdoutLabel: String
    val evidenceStderrLabel: String
    val evidenceReproStepsLabel: String
    val dependsOnLabel: String
    val retryBadge: String
    val retryAction: String
    val waitingReply: String
    val you: String
    val actionCancel: String
    val actionDelete: String
    val actionClear: String
    val actionManage: String
    val actionClose: String
    val actionCopy: String
    val actionQuote: String
    val actionDownload: String
    val actionPreview: String
    val actionSubmit: String
    val actionDecline: String
    val itemCount: String
    val authorMe: String
    val fileLabel: String
    val loadMoreHistory: String
    val loadEarlierHistory: String
    val showMoreTasks: String
    val jumpToBottom: String
    val dateToday: String
    val dateYesterday: String
    val uploadImage: String
    val removeAttachment: String
    val multiSelect: String
    val elicitationTitle: String
    val outcomeAccepted: String
    val outcomeDeclined: String
    val outcomeCancelled: String
    val commaSeparatedHint: String
    val flowTitleConductor: String
    val flowTitleRoom: String
    val phasePlanning: String
    val phaseWorking: String
    val phaseReviewing: String
    val phaseSummarizing: String
    val phaseAwaitingRetry: String
    val phaseDone: String
    val phaseCancelled: String
    val elapsedSecFmt: String
    val elapsedMinFmt: String
    val elapsedHourFmt: String
    val flowElapsedFmt: String
    val flowInterruptedRetry: String
    val retryAllFailed: String
    val flowCardPendingFmt: String
    val helpWanted: String
    val flowProgressFmt: String
    val flowProgressFailed: String
    val flowTasksTitle: String
    val interruptFlow: String
    val supplementCount: String
    val capsuleBlackboard: String
    val capsuleArtifact: String
    val capsuleEvent: String
    val artifactsTitle: String
    val eventsTitle: String
    val sharedBlackboard: String
    val deleteSelectedCount: String
    val clearAll: String
    val clearActionOnly: String
    val quotedToast: String
    val copiedToast: String
    val deleteArtifactTitle: String
    val deleteArtifactMsg: String
    val clearArtifactsTitle: String
    val clearArtifactsMsg: String
    val deleteSelectedArtifactsTitle: String
    val deleteSelectedArtifactsMsg: String
    val deleteEventTitle: String
    val deleteEventMsg: String
    val clearEventsTitle: String
    val clearEventsMsg: String
    val clearEventsActionMsg: String
    val deleteSelectedEventsTitle: String
    val deleteSelectedEventsMsg: String
    val clearBlackboardTitle: String
    val clearBlackboardMsg: String
    val eventAdd: String
    val eventModify: String
    val eventDelete: String
    val eventRename: String
    val eventCommand: String
    val eventTest: String
    val eventOther: String
    val statusNotConnected: String
    val statusConnected: String
    val statusReconnecting: String
    val statusDisconnected: String
    val resumeFailed: String
    val lostReply: String
    val retryFailedFmt: String
    val cancelFlowFailedFmt: String
    val connectUriInvalid: String
    val scanQrTitle: String
    val scanQrCode: String
    val invalidConnectUri: String
    val showSecret: String
    val hideSecret: String
    val cameraPermissionHint: String
    val copiedMessagesFmt: String
    val noDownloadableFile: String
    val fileNotReadable: String
    val fileNotFound: String
    val downloadFailed: String
    val openFailed: String
    val loadFailedFmt: String
    val savedToFmt: String
    val saveFailed: String
    val cannotOpenStream: String
    val continueFilePrompt: String
    val toolCallLabel: String
    val toolStatusPending: String
    val toolStatusInProgress: String
    val toolStatusCompleted: String
    val toolStatusFailed: String
    val toolStatusCancelled: String
    val roomModelHint: String
    val memberNotFoundFmt: String
    val modelSwitchedForFmt: String
    val cmdContinue: String
    val cmdSummarize: String
    val cmdRunTests: String
    val fusionDesc: String
    val quoteHeaderFmt: String
    val deleteHubTitle: String
    val deleteHubMsg: String
    val disconnectCurrent: String
    val disconnectLink: String
    val disconnectLinkHint: String
    val hubBadgePending: String
    val more: String
    val save: String
    val sessionLabel: String
    val roomLabel: String
    val targetFmt: String
    val scheduleFmt: String
    val messageFmt: String
    val errorFmt: String
    val disabledTag: String
    val logsTitle: String
    val runLogsTitle: String
    val noRunRecords: String
    val intervalMinutesLabel: String
    val pickTimeHint: String
    val pickDateTime: String
    val cronLabel: String
    val cronHelp: String
    val cronDailyHint: String
    val nextStep: String
    val cronHelpTitle: String
    val cronFormatLine: String
    val cronRanges: String
    val cronSyntax: String
    val cronExamples: String
    val useIt: String
    val cronPresets: List<Pair<String, String>>
    val renameSessionTitle: String
    val newNameLabel: String
    val connectingHub: String
    val notConnectedHub: String
    val noSavedHubs: String
    val pickOrAddHubHint: String
    val addOrPickHub: String
    val hideArchived: String
    val archiveCountFmt: String
    val roleFieldLabel: String
    val defaultRole: String
    val debateRoundsFmt: String
    val totalCountFmt: String
    val modeDescMention: String
    val modeDescConductor: String
    val modeDescRoundRobin: String
    val modeDescParallel: String
    val modeDescPipeline: String
    val modeDescDebate: String
    val modeDescAuto: String
    val advancedSectionLabel: String
    val advancedModePlaceholder: String
    val resourceSectionLabel: String
    val resourceDefaultsHint: String
    val maxConcurrentLabel: String
    val maxAgentCallsLabel: String
    val maxFlowDurationLabel: String
    val maxRoundsLabel: String
    val relevanceFilterLabel: String
    val relevanceFilterGlobal: String
    val relevanceFilterOn: String
    val relevanceFilterOff: String
    val budgetUsageFmt: String
    val unlimitedLabel: String
    val budgetStoppedCallLimit: String
    val budgetStoppedDeadline: String
    val budgetNoticeCallLimit: String
    val budgetNoticeDeadline: String
    val slashNoticeNeedsMention: String
    val slashNoticeMemberBusy: String
    val goalNoticeNone: String
    val goalNoticeStatus: String
    val goalNoticeUpdated: String
    val goalNoticeStopped: String
    val projectFiles: String
    val refresh: String
    val menu: String
    val toggle: String
    val upOneLevel: String
    val deleteFileTitle: String
    val deleteFileMsg: String
    val openLabel: String
    val enterLabel: String
    val quoteToInput: String
    val binaryNoPreview: String
    val cannotParseImage: String
    val connectFailed: String
    val connectionAuthFailed: String
    val connectionPolicyRejected: String
    val connectionInvalidAddress: String
    val networkMonitoringUnavailable: String
    val backgroundConnectionUnavailable: String
    val backgroundConnectionTimeout: String
    val backgroundRecovering: String
    val notifChannelReply: String
    val notifChannelReplyDesc: String
    val notifChannelApproval: String
    val notifChannelApprovalDesc: String
    val notifChannelService: String
    val notifChannelServiceDesc: String
    val serviceRunning: String
    val approvalNotificationFmt: String
    val backendUsageFmt: String
    val dailyUsed: String
    val weeklyUsed: String
    val quotaResetFmt: String
    val resetDatePattern: String
    val customBackend: String
    val addHub: String
    val editHub: String
    val nameExampleLabel: String
    val saveAndSwitch: String
    val saveAndConnect: String
    val addAndConnect: String
    val appDetails: String
    val scheduleDesc: String
    val statusSection: String
    val filterAllHint: String
    val resetLabel: String
    val missionSection: String
    val missionRoom: String
    val missionOwner: String
    val missionOwnerAuto: String
    val missionGoalTurnFmt: String
    val missionExecutionModes: Map<String, String>
    val missionNativeStatuses: Map<String, String>
    val missionNativeReasons: Map<String, String>
    val missionView: String
    val missionScope: String
    val missionStart: String
    val missionStop: String
    val missionStartConfirm: String
    val missionStopConfirm: String
    val missionEmpty: String
    val missionNoRoom: String
    val missionCreateRoom: String
    val missionRiskNotice: String
    val missionViewRoom: String
    val missionHistory: String
    val missionAwaitingHint: String
    val missionStatusDraft: String
    val missionStatusRunning: String
    val missionStatusAwaitingAcceptance: String
    val missionStatusFailed: String
    val missionStatusClosed: String
    val missionReason: String
    val missionReasonAwaitingInput: String
    val missionReasonAwaitingRetry: String
    val missionReasonDispatchFailed: String
    val missionReasonDispatchEmpty: String
    val missionReasonTurnError: String
    val missionReasonFlowTasksFailed: String
    val missionReasonUserStopped: String
    val missionReasonFlowLost: String
    val missionReasonFlowCancelled: String
    val missionReasonInterruptedRestart: String
    val missionReasonClosedForRework: String
    val missionDrivenTag: String
    val missionCriteriaShort: String
    val missionFilterAll: String
    val missionFilterActive: String
    val missionFilterAcceptance: String
    val missionFilterClosed: String
    val missionNew: String
    val missionDraftCard: String
    val promoteToMission: String
    val promoteDraftPrompt: String
    val promoteBoundExisting: String
    val missionOpenExisting: String
    val missionAlreadyExists: String
    val missionCleanupTitle: String
    val missionClose: String
    val missionCloseAll: String
    val missionCloseAllConfirm: String
    val exportHistory: String
    val exportJsonlDesc: String
    val exportIncludeThought: String
    val exportIncludeTool: String
    val exportIncludeProcess: String
    val exportIncludeSystem: String
    val exportRedact: String
    val exportStart: String
    val exportProgressFmt: String
    val exportDoneFmt: String
    val exportCancelled: String
    val exportFailedFmt: String
    val exportNoProgress: String
    val missionAutoCard: String
    val missionAutoCreating: String
    val missionAutoStarted: String
    val missionAutoFailed: String
    val missionDraftRoomActive: String
    val missionCollapse: String
    val missionConstraints: String
    val missionOpenTitle: String
    val missionExpand: String
    val missionDelete: String
    val missionDeleteConfirm: String
    val missionDeleteActiveHint: String
    val missionDeleteBlocked: String
    val missionRework: String
    val missionReworkNote: String
    val missionSupplement: String
    val missionSupplementHint: String
    val missionAnchorProgress: String
    val missionReworkChipWrong: String
    val missionReworkChipMissing: String
    val missionReworkChipOfftrack: String
    val missionEditContract: String
    val missionDraftPending: String
    val missionDraftGuideFmt: String
    val missionAutoRetries: String
    val missionAutoRetriesHint: String
    val missionRetry: String
    val missionAutoRetryCount: String
    val missionReworkReason: String
    val missionSchedule: String
    val missionScheduleSave: String
    val missionAutoStart: String
    val missionAutoStartConfirm: String
    val missionFrozenContract: String
    val missionFieldOutput: String
    val missionFieldDiff: String
    val missionFieldBaseline: String
    val missionFieldReproSteps: String
    val missionFieldCommand: String
    val missionFieldExitCode: String
    val missionFieldStdout: String
    val missionFieldStderr: String
    val missionFieldArtifacts: String
    val missionFieldVerdict: String
    val missionFieldEvidence: String
    val missionFieldSummary: String
    val missionFieldStatus: String
    val missionScheduleDraftOnly: String
    val missionTimeLabel: String
    val missionDraftClose: String
    val missionAcceptedNote: String
    val taskTemplateLocked: String
    val taskTemplateRebuild: String
    val taskTemplateDraftOnly: String
    val missionNotProvided: String
    val missionSelfReport: String
    val missionPeerReview: String
    val missionIsolatedCheck: String
    val missionExitZero: String
    val missionSnapshotStale: String
    val backToMission: String
    val missionNavUnavailable: String
    val missionNavAnchorMissing: String
    val missionNavMissingFlow: String
    val missionNavNoFlow: String
    val missionSnapshotTag: String
    val missionShowAll: String
    val missionLocate: String
    val missionExecSummary: String
    val missionReworkChild: String
    val missionNavRetry: String
    val missionRoomPending: String
    val missionOutput: String
    val decisionSection: String
    val decisionFrom: String
    val decisionWaitingFmt: String
    val decisionLocate: String
    val decisionRedacted: String
    val connTag: String
}

object ZhStrings : Strings {
    override val appName = "Agent Hub"
    override val savedProfiles = "已存配置"
    override val lanTag = "局域网"
    override val remoteTag = "远程 (wss)"
    override val del = "删"
    override val hubAddress = "例如 localhost:8787 或 wss://hub.example.com"
    override val tokenLabel = "Hub Token"
    override val gatewayTokenLabel = "Gateway Token（公网）"
    override val gwConfigSection = "Gateway 服务配置"
    override val gwConfigDesc = "填写 Gateway 服务端地址与其 Gateway Token，获取独立的接入地址与 Public Token，存为当前 Hub 的新连接档案后即可切换。"
    override val gwServiceUrl = "Gateway 服务地址"
    override val gwServiceToken = "Gateway Token"
    override val gwServiceTokenPlaceholder = "GATEWAY_TOKEN"
    override val gwConfigApply = "获取并保存连接"
    override val gwConfigOk = "已获取独立地址与 Public Token，并保存为新连接档案"
    override val gwConfigOkReused = "已复用已有连接，档案已更新"
    override val gwConfigOkNew = "已新建连接，档案已保存"
    override val gwConfigFail = "配置失败，请检查服务地址与 Gateway Token"
    override val gwModeLabel = "连接方式"
    override val gwModeReuse = "复用已有连接"
    override val gwModeNew = "新建连接"
    override val gwModeReuseDesc = "优先复用该 Gateway 上仍可用的 hub 槽位与凭证；仅当凭证变化或旧槽位不可用时自动新建"
    override val gwModeNewDesc = "为该 Gateway 新建 hub 槽位与凭证，旧连接将失效并被替换"
    override val connect = "连接"
    override val searchHistory = "搜索历史…"
    override val searchConversations = "搜索结果"
    override val searchAll = "搜索会话、群聊或历史消息…"
    override val matchedSessions = "会话"
    override val matchedRooms = "群聊"
    override val historyMessages = "历史消息"
    override val sessions = "会话"
    override val newSession = "新建会话"
    override val rooms = "群聊"
    override val createRoom = "建群"
    override val archived = "已归档"
    override val resume = "恢复"
    override val offline = "离线"
    override val busyTag = "执行中"
    override val noResults = "无结果"
    override val singleChat = "单聊"
    override val roomTag = "群"
    override val systemTag = "系统"
    override val chooseAction = "选择操作"
    override val batchDelete = "批量删除"
    override val batchDeleteTitle = "批量删除会话/群聊"
    override val batchDeleteConfirm = "确认删除选中的 %d 项？此操作不可撤销。"
    override val selectAll = "全选"
    override val invertSelection = "反选"
    override val selectedCount = "已选 %d 项"
    override val archive = "归档"
    override val unarchive = "取消归档"
    override val delete = "删除"
    override val cancel = "取消"
    override val ok = "确定"
    override val deleteConfirmTitle = "删除会话「%s」？"
    override val deleteConfirmText = "将从 Hub 移除该会话及其历史记录，所在的群会相应移除该成员。不可撤销。"
    override val create = "创建"
    override val agentLabel = "Agent："
    override val addressLabel = "地址（留空为本机，或 SSH 如 user@host）"
    override val connectionLabel = "连接"
    override val addConnection = "添加连接"
    override val manageConnections = "管理连接"
    override val agentSources = "Agent 来源"
    override val online = "在线"
    override val connectionNoteLabel = "备注（可选，如地址/用途）"
    override val tokenAuto = "自动生成"
    override val tokenManual = "手动填写"
    override val connectionNameLabel = "连接名称（如 公司服务器、家里电脑）"
    override val localConnection = "本机"
    override val localLaunch = "本地直接启动 (Hub 自动启 agent)"
    override val noConnections = "暂无连接，请先在设置中添加"
    override val selectConnection = "选择连接"
    override val nameLabel = "名字（如 后端、前端）"
    override val cwdLabel = "工作目录（PC 绝对路径）"
    override val roomName = "群名称"
    override val modeLabel = "模式："
    override val modeMention = "普通群"
    override val modeConductor = "指挥家"
    override val modeRoundRobin = "轮询"
    override val modeParallel = "并行"
    override val modePipeline = "流水线"
    override val modeDebate = "辩论"
    override val modeAuto = "自动"
    override val modeSelf = "自己"
    override val modeDeciding = "决策中"
    override val modeCurrent = "当前：%s"
    override val conductorTag = "指挥家"
    override val summarizerTag = "汇总者"
    override val judgeTag = "裁判"
    override val sideProTag = "正方"
    override val sideConTag = "反方"
    override val hostTag = "主持人"
    override val speakerTag = "起始发言人"
    override val back = "返回"
    override val previous = "上一个"
    override val next = "下一个"
    override val generating = "执行中…"
    override val stop = "停止"
    override val quoting = "引用"
    override val copy = "复制"
    override val copyFull = "复制全文"
    override val selectText = "选取文字"
    override val copied = "已复制"
    override val inputRoom = "群聊消息，@名字 指定成员"
    override val inputSingle = "给 AI 下指令…"
    override val inputFlowActive = "补充信息或答复求助（不打断编排，发送「取消」中断）"
    override val inputHelpReply = "答复该求助…（追问/其他内容请退出答复模式）"
    override val helpReplying = "答复"
    override val helpReplyAction = "答复"
    override val exitHelpReply = "退出答复"
    override val flowAwaitingInput = "待确认"
    override val flowAcceptanceTitle = "验收标准"
    override val flowAcceptanceCaution = "任务完成数不代表验收通过；请核对下方证据。"
    override val flowWaitingUser = "等待你"
    override val flowWaitingTitle = "正在等待"
    override val flowWaitingQuestionLabel = "等待原因"
    override val flowWaitingWaitForFmt = "等待 %s"
    override val flowWaitingRequesterFmt = "求助人：%s"
    override val flowWaitingTargetFmt = "等待对象：%s"
    override val flowWaitingNextActionsLabel = "下一步可选"
    override val flowWaitingKindUserClarification = "等待你澄清需求细节"
    override val flowWaitingKindHelpUser = "成员向你求助"
    override val flowWaitingKindPeerHelp = "等待成员互助回复"
    override val flowWaitingKindMemberBusy = "等待成员空闲"
    override val flowWaitingKindUserRetry = "等待你决定是否重试"
    override val flowWaitingKindBudget = "已触达预算上限，等待你处理"
    override val flowWaitingKindConductorBusy = "等待指挥家推进"
    override val flowWaitingActionAnswer = "回复澄清"
    override val flowWaitingActionWait = "等待推进"
    override val flowWaitingActionStop = "停止流程"
    override val flowWaitingActionRetry = "重试失败任务"
    override val flowWaitingActionReassign = "改派失败任务"
    override val flowMatrixTitle = "验收对照"
    override val flowMatrixSummaryFmt = "共 %s 条 · 满足 %s · 未通过 %s · 待验证 %s"
    override val flowMatrixSatisfied = "满足"
    override val flowMatrixFailed = "未通过"
    override val flowMatrixUnverified = "待验证"
    override val flowMatrixNoEvidence = "暂无可核对证据"
    override val flowMatrixExitFmt = "退出码 %s"
    override val clarificationPending = "指挥家需要你确认以下问题后再派工，点「答复」可自由填写其他方案"
    override val clarificationReplying = "答复指挥家的确认问题"
    override val send = "发送"
    override val queueCountFmt = "排队 %d 条"
    override val queueClearHint = "点按清空"
    override val personaCardLabel = "人设卡"
    override val personaFieldPersona = "人设（persona）"
    override val personaFieldTone = "语气风格"
    override val personaFieldBoundaries = "边界/不做的事"
    override val personaFieldExamples = "示例"
    override val aliasGroupTag = "别名组"
    override val topicResolve = "标记已结"
    override val scanFromGallery = "从相册选择"
    override val qrDecodeFailed = "未识别到二维码，请重试"
    override val cameraUnavailable = "无法启动相机，请检查相机权限或稍后重试；也可手动粘贴接入链接"
    override val originLocal = "本地"
    override val originRemote = "远程"
    override val attachTypeNotAllowed = "不支持的附件类型"
    override val attachTooLarge = "附件过大（上限 %d MiB）"
    override val attachTooMany = "附件过多（最多 %d 个）"
    override val attachTotalTooLarge = "附件合计不能超过 100 MiB"
    override val attachFailed = "附件添加失败"
    override val uploadProgress = "正在上传附件 %d%%"
    override val uploadFailed = "附件上传失败，消息未发送，请重试"
    override val attachmentUpgrade = "当前 Hub 不支持分片上传，请升级 Hub 或改发小文件。"
    override val decisionScopeOnce = "仅一次"
    override val decisionScopeTask = "本任务"
    override val decisionScopeAlways = "始终"
    override val decisionAlwaysTool = "始终允许此类操作"
    override val decisionAlwaysSession = "本会话始终允许"
    override val decisionAllowTask = "本任务内允许"
    override val decisionRevoke = "撤销"
    override val decisionRevokeGrant = "撤销授权"
    override val decisionRevoked = "已撤销"
    override val decisionExpired = "已超时"
    override val decisionAuto = "自动放行"
    override val thought = "思考过程"
    override val thoughtOf = "%s 的思考"
    override val plan = "计划"
    override val processSteps = "执行过程（%d 步）"
    override val processCardFmt = "@%s · %d 步"
    override val processRunningHint = "进行中，完成后可查看完整过程"
    override val processUnavailable = "过程已不可用"
    override val processLoading = "加载过程…"
    override val processEmpty = "暂无过程记录"
    override val processToolCallUnsupported = "此后端不支持工具过程上报"
    override val viewProcess = "查看过程"
    override val waitingDispatch = "等待派发"
    override val sendAsSupplement = "普通新消息将补充到当前流程"
    override val attentionNeeded = "有待你处理的事项"
    override val attentionCountFmt = "%d 项待你处理"
    override val sensitivityPrivate = "🔒 私密"
    override val ifcPendingApproval = "待批准"
    override val serviceActivityFmt = "进行中 %d 个流程 · 待处理 %d 项"
    override val attentionLabels = mapOf(
        "app" to "Agent Hub", "flow" to "任务求助或澄清", "decision" to "审批或信息请求",
        "body" to "请打开应用查看并处理；通知不显示任务正文", "reply" to "任务有新的完成结果，请打开应用查看",
        "open" to "查看事项", "wrong_connection" to "这条提醒来自另一个连接，请切换到对应连接查看",
        "gone" to "这条提醒已过时或失效，请查看最新状态", "sync" to "正在恢复待办提醒，期间后台通知可能延迟或遗漏",
        "permission" to "系统通知已关闭，请在系统设置中启用；应用内待办仍可查看",
        "unsupported" to "当前 Hub 不支持可恢复的待办提醒，请先更新 Hub", "empty" to "当前没有待处理事项",
    )
    override val connReconnecting = "重连中…"
    override val outboxPendingFmt = "%d 条未送达"
    override val hubLocalOnlyHint = "Hub 仅监听本机回环（dev-token），远程接入需在 Hub 设置正式 token"
    override val memorySection = "记忆"
    override val eventWakeTag = "事件唤醒"
    override val ntfySection = "离线推送（ntfy）"
    override val ntfySubscribeHint = "在 ntfy app 订阅该 topic，离线时即可收到待办与任务完成提醒，点通知直接定位"
    override val ntfyOpenApp = "打开订阅页"
    override val deliveryAttachmentFmt = "\n附件：%s\n%s"
    override val deliveryLabels = mapOf(
        "title" to "消息送达状态", "pending" to "待发送",
        "sending" to "发送中", "sent" to "已送达", "uncertain" to "未送达，点重试",
        "failed" to "未送达，点重试", "dismissed" to "已移除，不再发送", "preparing" to "正在准备发送",
        "undelivered" to "未送达，点重试", "retrySend" to "重试", "abandon" to "放弃",
        "dupTag" to "重复记录 #%s",
        "sync" to "断线恢复中，消息不会自动补发", "storage" to "本地保存失败，请保留草稿并检查存储空间",
        "corrupt" to "本地消息记录出错，自动发送已暂停",
        "context" to "原流程、工单或答复对象已变化，请重新确认",
        "unsupported" to "此连接不支持可靠排队，请联网发送或升级 Hub",
        "attachments" to "附件不能离线或忙时重放，请核对文件后重新附加",
        "expired" to "消息已过期或设备时间异常，请重新确认", "full" to "待发送队列已满，请先清理或缩短消息",
        "remove" to "放弃", "include" to "显示其他连接的记录",
        "confirm" to "放弃不会撤销已经执行的操作。结果不确定时，请先核查任务状态，再决定是否重新发送。",
        "empty" to "没有待处理的发送记录", "parked" to "其他连接，已隔离",
    )
    override val flowStartsNewHint = "此阶段普通新消息会结束当前流程并开启新一轮"
    override val dispatchCollapsedFmt = "已派发 %d 个子任务"
    override val finalSummary = "最终总结"
    override val summaryCompleted = "%d/%d 任务已完成"
    override val summaryAdopted = "已采纳 %d 条用户补充"
    override val summaryVerified = "已记录 %d 条独立验证"
    override val permissionRequest = "审批请求"
    override val chose = "已选择：%s"
    override val errorTag = "错误"
    override val nameExists = "名称已存在"
    override val chat = "聊天"
    override val settings = "设置"
    override val scheduledTasks = "定时任务"
    override val createTask = "创建定时任务"
    override val editTask = "编辑定时任务"
    override val taskName = "名称"
    override val taskTarget = "目标"
    override val taskMessage = "消息内容"
    override val taskSchedule = "调度"
    override val scheduleSimple = "简易"
    override val scheduleCron = "高级"
    override val scheduleDaily = "每天"
    override val scheduleInterval = "间隔"
    override val schedIntervalFmt = "每 %s 分钟"
    override val scheduleOnce = "一次性"
    override val taskEnabled = "启用"
    override val noTasks = "暂无定时任务"
    override val nextRun = "下次执行"
    override val lastRun = "上次执行"
    override val theme = "主题"
    override val themeSystem = "跟随系统"
    override val themeLight = "浅色"
    override val themeDark = "深色"
    override val language = "语言"
    override val roleLabel = "角色"
    override val noneRole = "无"
    override val addRole = "＋自定义"
    override val roleNameLabel = "角色名"
    override val personaLabel = "角色设定（将作为首条消息注入）"
    override val defaultCwdLabel = "默认工作目录（可选）"
    override val deleteRoleTitle = "删除角色「%s」？"
    override val pin = "置顶"
    override val unpin = "取消置顶"
    override val filter = "筛选"
    override val filterBy = "筛选条件"
    override val groupBy = "分组"
    override val noGroup = "无分组"
    override val byAgent = "按 Agent"
    override val byCwd = "按工作目录"
    override val byMode = "按模式"
    override val statusOnline = "在线"
    override val statusOffline = "离线"
    override val statusBusy = "忙碌"
    override val statusPinned = "置顶"
    override val statusArchived = "归档"
    override val quickCommands = "快捷指令"
    override val saveCommand = "保存当前输入为指令"
    override val pinnedInputsTitle = "常用输入"
    override val pinnedInputsEmpty = "暂无常用输入，可在下方收藏当前输入或上一条发送"
    override val pinCurrentInput = "收藏当前输入"
    override val pinLastSent = "收藏上一条发送"
    override val unpinInput = "取消收藏"
    override val bypassEnabled = "已开启工具审批自动通过"
    override val bypassDisabled = "已关闭工具审批自动通过"
    override val bypassSection = "权限绕过"
    override val bypassDesc = "开启后自动审批工具调用请求"
    override val onLabel = "开启"
    override val offLabel = "关闭"
    override val keepAlive = "后台保活"
    override val keepAliveDesc = "连接后由前台服务保持与 Hub 的长连接，息屏/切后台也能收到回复与审批通知。若通知仍不及时，请关闭电池优化并在系统设置中允许本应用自启动（小米/华为/OPPO 等需单独开启）。"
    override val batteryOptimization = "关闭电池优化"
    override val slashHelpTitle = "可用命令："
    override val slashHelpHelp = "/help — 显示命令说明"
    override val slashHelpStop = "/stop — 停止当前生成（在群里可 @成员 指定）"
    override val slashHelpBypass = "/bypass [on|off|toggle] — 切换权限自动审批"
    override val slashHelpMode = "/mode <accept-edits|ask|plan|bypass|smart|autonomous> [@成员|backend] — 切换会话模式"
    override val slashHelpModel = "/model [name] [@成员] — 列出或切换模型"
    override val slashHelpNew = "/new — 新建对话/群聊并重置上下文（旧的自动归档）"
    override val newChatDoneFmt = "已切换到新会话 %s，原会话已归档"
    override val modelListTitle = "可选模型："
    override val modelPickerTitle = "选择模型"
    override val modelCurrentPrefix = "当前：%s"
    override val modelSwitched = "已切换到 %s（%s）"
    override val modelUnknown = "未知模型：%s"
    override val modelListError = "获取模型列表失败：%s"
    override val modelSwitchError = "模型切换未完成，请刷新当前模型后重试：%s"
    override val costTierFree = "免费"
    override val costTierLow = "低成本"
    override val costTierMed = "中等成本"
    override val costTierHigh = "高成本"
    override val modelFilterHint = "搜索模型名称、UID 或别名"
    override val modelNoResults = "没有匹配的模型"
    override val modelClearFilters = "清除筛选"
    override val modelCurrentLabel = "当前"
    override val modelQuickSwitch = "快速切换模型"
    override val modelQuickSwitchHint = "点按在最近模型间切换，长按查看全部"
    override val modelQuickOpenPicker = "全部模型"
    override val modelReadbackMismatch = "模型回读不一致：期望 %s，实际 %s"
    override val modelSessionConfig = "用量与会话配置"
    override val sessionOptionMode = "模式"
    override val sessionOptionThinking = "思考档位"
    override val sessionOptionSpeed = "速度"
    override val configApply = "应用"
    override val unknownCommandHint = "未知命令，输入 /help 查看说明"
    override val exit = "退出"
    override val exitConfirmTitle = "退出当前连接？"
    override val exitConfirmText = "断开后将返回连接页面，可以重新选择或添加 Hub。"
    override val about = "关于"
    override val version = "版本"
    override val repository = "仓库地址"
    override val checkForUpdates = "检查更新"
    override val openInBrowser = "打开"
    override val copyLink = "复制"
    override val clone = "克隆"
    override val clonedSession = "已克隆会话「%s」"
    override val rename = "重命名"
    override val edit = "编辑"
    override val editRoom = "编辑群聊"
    override val clonedRoom = "已克隆群聊「%s」"
    override val deleteRoomConfirmTitle = "删除群聊「%s」？"
    override val deleteRoomConfirmText = "将从 Hub 移除该群聊及其聊天记录。不可撤销。"
    override val tokenInput = "输入"
    override val tokenOutput = "输出"
    override val tokenCached = "缓存"
    override val tokenCachedWrite = "写缓存"
    override val tokenThought = "思考"
    override val tokenTotal = "总计"
    override val context = "上下文"
    override val contextMax = "上限"
    override val contextPressureLabel = "上下文压力"
    override val contextPressureUnknown = "未知"
    override val contextPressureHighestFmt = "压力 %s：%s"
    override val contextPressureHeuristic = "Hub 启发式，非后端阈值"
    override val contextPressureWarn = "接近上限"
    override val contextPressureCritical = "压力过高"
    override val compactionInProgress = "正在压缩上下文…"
    override val compactionInferred = "可能发生过上下文压缩（推断）"
    override val compactionBoundaryCompleted = "上下文压缩完成"
    override val compactionBoundaryFailed = "上下文压缩失败"
    override val compactionBoundaryCancelled = "上下文压缩已取消"
    override val quotaDaily = "日已用 %d%%"
    override val quotaWeekly = "周已用 %d%%"
    override val verificationBy = "成员验证 @%s："
    override val verificationStatusLabel = "验证："
    override val verificationStatusUnverified = "尚未验证"
    override val verificationStatusMemberPass = "成员判断通过"
    override val verificationStatusMemberNonpass = "成员未确认通过"
    override val automaticCheckLabel = "自动检查："
    override val automaticCheckNotRun = "未运行"
    override val automaticCheckExitedZero = "隔离检查：退出码 0（不代表验收通过）"
    override val automaticCheckExitedNonzero = "隔离检查：退出码 %d"
    override val automaticCheckBlocked = "隔离检查受阻"
    override val automaticCheckTimedOut = "隔离检查超时"
    override val automaticCheckSnapshot = "源码快照 %s"
    override val automaticCheckTruncated = "输出已截断"
    override val memberReportedLabel = "成员自报"
    override val backendRunsLabel = "后端工具回传（未独立复核）"
    override val backendRunCompleted = "完成"
    override val backendRunFailed = "失败"
    override val backendExitUnknown = "退出码未知"
    override val backendClaimMatchLabel = "命令/退出码与成员报告匹配"
    override val backendVerificationCall = "后端调用：%s（仅命令/退出码/可用输出字段匹配）"
    override val snapshotCurrentTrue = "与当前工作区快照一致"
    override val snapshotCurrentFalse = "仅对应历史快照：当前工作区已变化或无法核对，不能证明当前版本通过"
    override val presetCheckRequested = "请求的预设检查 ID：%s"
    override val checkUnapproved = "未配置或未批准此检查 ID"
    override val checkCommandMismatch = "成员命令与预设检查不一致"
    override val backendStatusMissingCommand = "成员未提供验证命令"
    override val backendStatusMissingExit = "成员未提供退出码"
    override val backendStatusNoRun = "没有完成的后端工具记录"
    override val backendStatusUnknownExit = "后端未提供结构化退出码"
    override val backendStatusMismatch = "后端命令、退出码或输出与成员报告不一致"
    override val deliverableEvidence = "交付证据"
    override val evidenceSummaryLabel = "结论："
    override val evidenceCommandLabel = "命令："
    override val evidenceExitCodeLabel = "退出码："
    override val verificationCommandLabel = "验证命令："
    override val verificationExitCodeSuffix = "（退出码：%d）"
    override val evidenceBaselineLabel = "修改前："
    override val evidenceDiffLabel = "差异："
    override val evidenceStdoutLabel = "标准输出："
    override val evidenceStderrLabel = "错误输出："
    override val evidenceReproStepsLabel = "复现步骤："
    override val dependsOnLabel = "依赖："
    override val retryBadge = "重试 %d"
    override val retryAction = "重试"
    override val waitingReply = "⏳ 等待 %s 回复："
    override val you = "你"
    override val actionCancel = "取消"
    override val actionDelete = "删除"
    override val actionClear = "清空"
    override val actionManage = "管理"
    override val actionClose = "关闭"
    override val actionCopy = "复制"
    override val actionQuote = "引用"
    override val actionDownload = "下载"
    override val actionPreview = "预览"
    override val actionSubmit = "提交"
    override val actionDecline = "拒绝"
    override val itemCount = "%d 条"
    override val authorMe = "我"
    override val fileLabel = "文件"
    override val loadMoreHistory = "加载更多历史…"
    override val loadEarlierHistory = "加载更早消息"
    override val showMoreTasks = "显示更多子任务"
    override val jumpToBottom = "跳转到最下方"
    override val dateToday = "今天"
    override val dateYesterday = "昨天"
    override val uploadImage = "上传文件"
    override val removeAttachment = "移除"
    override val multiSelect = "多选"
    override val elicitationTitle = "输入请求"
    override val outcomeAccepted = "已提交"
    override val outcomeDeclined = "已拒绝"
    override val outcomeCancelled = "已取消"
    override val commaSeparatedHint = "逗号分隔多个值"
    override val flowTitleConductor = "指挥编排"
    override val flowTitleRoom = "编排进度"
    override val phasePlanning = "规划中"
    override val phaseWorking = "执行中"
    override val phaseReviewing = "验收中"
    override val phaseSummarizing = "汇总中"
    override val phaseAwaitingRetry = "等待重试"
    override val phaseDone = "已完成"
    override val phaseCancelled = "已中断"
    override val elapsedSecFmt = "%s 秒"
    override val elapsedMinFmt = "%s 分 %s 秒"
    override val elapsedHourFmt = "%s 小时 %s 分"
    override val flowElapsedFmt = "用时 %s"
    override val flowInterruptedRetry = "已中断 · 可重试"
    override val retryAllFailed = "重试失败任务"
    override val flowCardPendingFmt = "%s 个任务待执行"
    override val helpWanted = "向你求助"
    override val flowProgressFmt = "%d/%d 完成 · %d 进行中 · %d 待执行"
    override val flowProgressFailed = " · %d 失败"
    override val flowTasksTitle = "任务列表"
    override val interruptFlow = "中断"
    override val supplementCount = "用户补充 %d 条"
    override val capsuleBlackboard = "黑板 %d"
    override val capsuleArtifact = "产物 %d"
    override val capsuleEvent = "事件 %d"
    override val artifactsTitle = "产物"
    override val eventsTitle = "事件"
    override val sharedBlackboard = "共享黑板"
    override val deleteSelectedCount = "删除 %d"
    override val clearAll = "清空全部"
    override val clearActionOnly = "仅清空「%s」"
    override val quotedToast = "已引用到输入框"
    override val copiedToast = "已复制"
    override val deleteArtifactTitle = "删除产物"
    override val deleteArtifactMsg = "确定删除该产物？\n%s"
    override val clearArtifactsTitle = "清空产物"
    override val clearArtifactsMsg = "确定清空全部产物？"
    override val deleteSelectedArtifactsTitle = "删除选中产物"
    override val deleteSelectedArtifactsMsg = "确定删除 %d 条产物？"
    override val deleteEventTitle = "删除事件"
    override val deleteEventMsg = "确定删除该事件？\n%s"
    override val clearEventsTitle = "清空事件"
    override val clearEventsMsg = "确定清空全部事件？"
    override val clearEventsActionMsg = "确定清空全部「%s」事件？"
    override val deleteSelectedEventsTitle = "删除选中事件"
    override val deleteSelectedEventsMsg = "确定删除 %d 条事件？"
    override val clearBlackboardTitle = "清空黑板"
    override val clearBlackboardMsg = "确定清空全部 %d 条黑板摘要？"
    override val eventAdd = "新增"
    override val eventModify = "修改"
    override val eventDelete = "删除"
    override val eventRename = "重命名"
    override val eventCommand = "命令"
    override val eventTest = "测试"
    override val eventOther = "事件"
    override val statusNotConnected = "未连接"
    override val statusConnected = "已连接"
    override val statusReconnecting = "连接已断开，正在重连…"
    override val statusDisconnected = "连接已断开"
    override val resumeFailed = "恢复失败：agent 不支持或会话已失效"
    override val lostReply = "上一条回复在 Hub 重启中丢失"
    override val retryFailedFmt = "重试失败: %s"
    override val cancelFlowFailedFmt = "取消编排失败: %s"
    override val connectUriInvalid = "无效的接入链接"
    override val scanQrTitle = "扫码接入"
    override val scanQrCode = "扫码"
    override val invalidConnectUri = "无效的连接链接（应为 agenthub://connect?…）"
    override val showSecret = "显示"
    override val hideSecret = "隐藏"
    override val cameraPermissionHint = "需要相机权限才能扫码；也可以手动粘贴接入链接"
    override val copiedMessagesFmt = "已复制 %d 条消息"
    override val noDownloadableFile = "该产物没有可下载文件"
    override val fileNotReadable = "文件不存在或无法读取"
    override val fileNotFound = "文件不存在"
    override val downloadFailed = "下载失败"
    override val openFailed = "打开失败"
    override val loadFailedFmt = "加载失败: %s"
    override val savedToFmt = "已保存到：%s"
    override val saveFailed = "保存失败"
    override val cannotOpenStream = "无法打开输出流"
    override val continueFilePrompt = "继续处理这个文件：%s"
    override val toolCallLabel = "工具调用"
    override val toolStatusPending = "排队中"
    override val toolStatusInProgress = "进行中"
    override val toolStatusCompleted = "已完成"
    override val toolStatusFailed = "失败"
    override val toolStatusCancelled = "已取消"
    override val roomModelHint = "群聊中切换模型请指定成员：/model @成员名 模型名"
    override val memberNotFoundFmt = "未找到成员 @%s"
    override val modelSwitchedForFmt = "@%s 模型已切换为 %s"
    override val cmdContinue = "继续"
    override val cmdSummarize = "总结目前的进展，列出下一步计划"
    override val cmdRunTests = "运行项目的测试并修复所有失败"
    override val fusionDesc = "/fusion - 选择 Fusion 模型"
    override val quoteHeaderFmt = "（引用 %s 的消息：\"%s\"）"
    override val deleteHubTitle = "删除 Hub"
    override val deleteHubMsg = "确定删除「%s」？"
    override val disconnectCurrent = "断开当前"
    override val disconnectLink = "暂时断开"
    override val disconnectLinkHint = "后台同步时自动重连"
    override val hubBadgePending = "%d 项待处理"
    override val more = "更多"
    override val save = "保存"
    override val sessionLabel = "会话"
    override val roomLabel = "群聊"
    override val targetFmt = "目标：%s · %s"
    override val scheduleFmt = "调度：%s"
    override val messageFmt = "消息：%s"
    override val errorFmt = "错误：%s"
    override val disabledTag = "禁用"
    override val logsTitle = "日志"
    override val runLogsTitle = "执行日志"
    override val noRunRecords = "暂无执行记录"
    override val intervalMinutesLabel = "间隔（分钟）"
    override val pickTimeHint = "请选择时间"
    override val pickDateTime = "选择日期时间"
    override val cronLabel = "Cron（分 时 日 月 周）"
    override val cronHelp = "Cron 说明"
    override val cronDailyHint = "如 0 9 * * * 表示每天 9:00"
    override val nextStep = "下一步"
    override val cronHelpTitle = "Cron 表达式说明"
    override val cronFormatLine = "格式：分 时 日 月 周"
    override val cronRanges = "· 分：0-59\n· 时：0-23\n· 日：1-31\n· 月：1-12\n· 周：0-6（0=周日）"
    override val cronSyntax = "支持 *（任意）、*/N（步长）、1-5（范围）、1,3,5（列表）"
    override val cronExamples = "常用示例（点击使用）："
    override val useIt = "使用"
    override val cronPresets = listOf(
        "0 9 * * *" to "每天 9:00",
        "0 9 * * 1-5" to "工作日 9:00",
        "*/30 * * * *" to "每 30 分钟",
        "0 */2 * * *" to "每 2 小时",
        "0 9,18 * * *" to "每天 9:00 和 18:00",
        "0 0 * * 0" to "每周日 0:00",
        "0 0 1 * *" to "每月 1 号 0:00",
    )
    override val renameSessionTitle = "重命名会话"
    override val newNameLabel = "新名称"
    override val connectingHub = "正在连接 Hub…"
    override val notConnectedHub = "当前未连接到 Hub"
    override val noSavedHubs = "还没有保存的 Hub，点击下方按钮添加"
    override val pickOrAddHubHint = "点击下方按钮选择或添加 Hub"
    override val addOrPickHub = "添加 / 选择 Hub"
    override val hideArchived = "隐藏归档"
    override val archiveCountFmt = "归档 (%d)"
    override val roleFieldLabel = "角色："
    override val defaultRole = "默认（无角色卡）"
    override val debateRoundsFmt = "%s 轮数："
    override val totalCountFmt = "共 %d 条"
    override val modeDescMention = "默认仅应答者回复，@成员精确点名，@all 明确广播。"
    override val modeDescConductor = "指挥家自动拆解任务，派发给不同成员并行执行，最后汇总结果。适合复杂任务。"
    override val modeDescRoundRobin = "每条新问题由下一名成员回答，并非同一问题全员依次发言。"
    override val modeDescParallel = "选定的可用成员只读分析后汇总；忙碌成员明确跳过，不在后台补跑。"
    override val modeDescPipeline = "成员按指定顺序串行处理，后一个成员基于前一个的结果继续。适合多步骤流程。"
    override val modeDescDebate = "正方与反方交替辩论若干轮，最后由裁判给出公正总结。适合观点碰撞。"
    override val modeDescAuto = "主持人根据任务自动选择协作方式，优先调用最少必要成员。"
    override val advancedSectionLabel = "高级模式"
    override val advancedModePlaceholder = "选择高级模式…"
    override val resourceSectionLabel = "资源限制"
    override val resourceDefaultsHint = "默认不设上限。仅填写时限制本房间，不影响其他房间；调用次数不包含后端内部工具和子代理。"
    override val maxConcurrentLabel = "最大并发数"
    override val maxAgentCallsLabel = "每流程最大调用数"
    override val maxFlowDurationLabel = "最长流程时长（分钟）"
    override val maxRoundsLabel = "最大派发轮次"
    override val relevanceFilterLabel = "相关性过滤"
    override val relevanceFilterGlobal = "跟随全局"
    override val relevanceFilterOn = "开"
    override val relevanceFilterOff = "关"
    override val budgetUsageFmt = "成员调用 %s/%s · 并发上限 %s"
    override val unlimitedLabel = "不限"
    override val budgetStoppedCallLimit = "已达调用上限，流程已暂停"
    override val budgetStoppedDeadline = "已达时长上限，流程已暂停"
    override val budgetNoticeCallLimit = "本轮已达调用上限，已停止追加工作。请检查现有结果后继续或重新发起任务。"
    override val budgetNoticeDeadline = "本轮已达时长上限，已停止追加工作。请检查现有结果后继续或重新发起任务。"
    override val slashNoticeNeedsMention = "房间内的斜杠命令需要 @ 指定成员"
    override val slashNoticeMemberBusy = "@%s 忙碌中，斜杠命令未送达，请到其会话或稍后重发"
    override val goalNoticeNone = "当前会话没有进行中的目标工单"
    override val goalNoticeStatus = "目标工单状态："
    override val goalNoticeUpdated = "目标工单契约已更新："
    override val goalNoticeStopped = "目标工单已停止"
    override val projectFiles = "项目文件"
    override val refresh = "刷新"
    override val menu = "菜单"
    override val toggle = "启用/停用"
    override val upOneLevel = "↑ 返回上级"
    override val deleteFileTitle = "删除文件"
    override val deleteFileMsg = "确认删除 %s？"
    override val openLabel = "打开"
    override val enterLabel = "进入"
    override val quoteToInput = "引用到输入框"
    override val binaryNoPreview = "二进制文件，无法直接预览"
    override val cannotParseImage = "无法解析图片"
    override val connectFailed = "连接失败，请检查服务器或手动重连"
    override val connectionAuthFailed = "凭据无效，请在设置中检查后重连"
    override val connectionPolicyRejected = "连接被策略拒绝，请检查配置"
    override val connectionInvalidAddress = "服务器地址无效，请在设置中修正"
    override val networkMonitoringUnavailable = "网络变化监听不可用，锁屏期间提醒可能延迟"
    override val backgroundConnectionUnavailable = "后台连接已停止，锁屏期间可能收不到提醒"
    override val backgroundConnectionTimeout = "后台连接已被系统省电机制停止，锁屏期间可能收不到提醒"
    override val backgroundRecovering = "正在恢复后台连接与待办提醒…"
    override val notifChannelReply = "Agent 回复"
    override val notifChannelReplyDesc = "Agent 任务完成或回复消息时提醒"
    override val notifChannelApproval = "待你处理"
    override val notifChannelApprovalDesc = "任务求助、澄清和审批请求"
    override val notifChannelService = "后台连接"
    override val notifChannelServiceDesc = "保持与 Hub 的后台连接（常驻，可隐藏）"
    override val serviceRunning = "后台连接保持中"
    override val approvalNotificationFmt = "审批请求 · %s"
    override val backendUsageFmt = "%s 用量"
    override val dailyUsed = "今日已用"
    override val weeklyUsed = "本周已用"
    override val quotaResetFmt = "重置 %s"
    override val resetDatePattern = "M月d日 HH:mm"
    override val customBackend = "自定义"
    override val addHub = "添加 Hub"
    override val editHub = "编辑 Hub"
    override val nameExampleLabel = "名称（如 本机 / 公网 VPS）"
    override val saveAndSwitch = "保存并切换"
    override val saveAndConnect = "保存并连接"
    override val addAndConnect = "添加并连接"
    override val appDetails = "应用详情设置"
    override val scheduleDesc = "定时向会话或群聊发送消息"
    override val statusSection = "状态"
    override val filterAllHint = "未选择时显示全部"
    override val resetLabel = "重置"
    override val missionSection = "目标工作单"
    override val missionRoom = "房间"
    override val missionOwner = "负责人"
    override val missionOwnerAuto = "默认（指挥家/首成员）"
    override val missionGoalTurnFmt = "目标·第 %d 轮"
    override val missionExecutionModes = mapOf("prompt" to "提示词执行", "hub" to "Hub 跨成员协作", "unknown" to "执行方式未记录")
    override val missionNativeStatuses = mapOf("active" to "目标进行中", "complete" to "目标完成", "cleared" to "目标已清除", "unknown" to "目标状态未知")
    override val missionNativeReasons = mapOf("native-goal-reconnect" to "等待重连同步目标状态", "native-goal-replaced" to "后端目标已被其他操作替换", "native-goal-cleared" to "后端目标已清除，请确认执行结果", "native-goal-paused" to "后端目标已暂停", "native-goal-blocked" to "后端目标需要协助", "native-goal-limited" to "后端目标已达到限额", "native-goal-error" to "后端执行异常，需要处理", "native-goal-start-failed" to "原生目标启动失败，未降级重跑")
    override val missionView = "查看工单"
    override val missionScope = "范围"
    override val missionStart = "启动"
    override val missionStop = "停止"
    override val missionStartConfirm = "确认启动该目标工作单？请核对目标、验收标准与范围，启动后将按房间现有协作模式派发执行。"
    override val missionStopConfirm = "确认停止该目标？将请求取消进行中的任务，已发生的修改不会回滚。"
    override val missionEmpty = "该房间暂无目标工作单"
    override val missionNoRoom = "还没有可用的房间，先创建一个群聊再下发目标。"
    override val missionCreateRoom = "新建房间"
    override val missionRiskNotice = "任务边界仅为约定，不等于后端强制隔离；停止不回滚已发生的修改。"
    override val missionViewRoom = "查看过程"
    override val missionHistory = "历史"
    override val missionAwaitingHint = "执行已结束，等待你人工验收"
    override val missionStatusDraft = "草稿"
    override val missionStatusRunning = "执行中"
    override val missionStatusAwaitingAcceptance = "待验收"
    override val missionStatusFailed = "失败"
    override val missionStatusClosed = "已结束"
    override val missionReason = "原因"
    override val missionReasonAwaitingInput = "等待你提供输入"
    override val missionReasonAwaitingRetry = "等待重试决策"
    override val missionReasonDispatchFailed = "任务派发失败"
    override val missionReasonDispatchEmpty = "派发未产生任务"
    override val missionReasonTurnError = "回合执行出错"
    override val missionReasonFlowTasksFailed = "编排存在失败任务"
    override val missionReasonUserStopped = "已被你停止"
    override val missionReasonFlowLost = "关联编排已丢失"
    override val missionReasonFlowCancelled = "编排已取消"
    override val missionReasonInterruptedRestart = "被服务重启中断"
    override val missionReasonClosedForRework = "已关闭并转返工"
    override val missionDrivenTag = "工单驱动"
    override val missionCriteriaShort = "验收标准"
    override val missionFilterAll = "全部"
    override val missionFilterActive = "执行中"
    override val missionFilterAcceptance = "待验收"
    override val missionFilterClosed = "已结束"
    override val missionNew = "新建目标"
    override val missionDraftCard = "工单草稿（可编辑）"
    override val promoteToMission = "升级为目标"
    override val promoteDraftPrompt = "请回顾当前会话内容，将其中的目标整理为目标工单草稿。只输出一个 ```mission JSON 代码块，字段：goal（一句话目标）、acceptanceCriteria（可检验的验收标准数组，至少一条）、scope（范围说明）、constraints（约束数组）、maxAutoRetries（0-3）。"
    override val promoteBoundExisting = "该会话已绑定进行中的目标工单"
    override val missionOpenExisting = "查看现有工单"
    override val missionAlreadyExists = "已存在相同合同的工单；已定位到现有执行"
    override val missionCleanupTitle = "未结束工单"
    override val missionClose = "关闭"
    override val missionCloseAll = "全部关闭"
    override val missionCloseAllConfirm = "确认关闭该房间全部 %d 个未结束工单？执行中的任务会尽力取消。"
    override val exportHistory = "导出记录"
    override val exportJsonlDesc = "导出为 JSONL；过程信息默认全部包含，可按需关闭"
    override val exportIncludeThought = "思考过程"
    override val exportIncludeTool = "工具调用"
    override val exportIncludeProcess = "执行过程"
    override val exportIncludeSystem = "系统消息"
    override val exportRedact = "脱敏密钥与令牌"
    override val exportStart = "开始导出"
    override val exportProgressFmt = "已导出 %d 条 · %d 页"
    override val exportDoneFmt = "导出完成：%s（%d 条）"
    override val exportCancelled = "导出已取消，文件可能不完整"
    override val exportFailedFmt = "导出失败：%s"
    override val exportNoProgress = "导出分页没有进展"
    override val missionAutoCard = "目标工单（自动执行）"
    override val missionAutoCreating = "回复定稿后将自动创建并启动执行…"
    override val missionAutoStarted = "已创建并自动开始执行；可随时停止或补充"
    override val missionAutoFailed = "自动创建或启动失败；请查看时间线详情"
    override val missionDraftRoomActive = "当前已有进行中的工单；此草稿未重复创建，可查看或停止当前执行"
    override val missionCollapse = "收起"
    override val missionConstraints = "约束"
    override val missionOpenTitle = "查看进度/证据"
    override val missionExpand = "展开"
    override val missionDelete = "删除"
    override val missionDeleteConfirm = "确认删除该目标工单？验收记录与轨迹将一并清除，不可恢复。"
    override val missionDeleteActiveHint = "该工单仍在执行中，删除将先停止在途任务。"
    override val missionDeleteBlocked = "当前状态不能直接删除，请先停止或完成验收。"
    override val missionRework = "返工"
    override val missionReworkNote = "返工原因（必填）"
    override val missionSupplement = "补充说明"
    override val missionAnchorProgress = "%d 项验收标准"
    override val missionReworkChipWrong = "结果不对"
    override val missionReworkChipMissing = "缺验证"
    override val missionReworkChipOfftrack = "方向偏"
    override val missionSupplementHint = "补充已记录，当前在途执行不保证采纳；需要时停止后返工。"
    override val missionEditContract = "编辑契约"
    override val missionDraftPending = "工单草稿（未自动启动，可随时启动）"
    override val missionDraftGuideFmt = "已生成工单草稿（暂未启动）：目标「%s」——需要时可在工单卡启动或取消。"
    override val missionAutoRetries = "失败自动重试"
    override val missionAutoRetriesHint = "额外的失败重试轮次（0-3），不包含编排引擎已有重试；默认关闭。"
    override val missionRetry = "重试失败任务"
    override val missionAutoRetryCount = "已自动重试 %s/%s 次"
    override val missionReworkReason = "返工原因"
    override val missionSchedule = "设为定时任务"
    override val missionScheduleSave = "创建定时任务"
    override val missionAutoStart = "自动启动"
    override val missionAutoStartConfirm = "自动启动将按授权范围直接派发目标，确认开启？"
    override val missionFrozenContract = "冻结契约"
    override val missionFieldOutput = "输出"
    override val missionFieldDiff = "变更 diff"
    override val missionFieldBaseline = "基线"
    override val missionFieldReproSteps = "复现步骤"
    override val missionFieldCommand = "验证命令"
    override val missionFieldExitCode = "退出码"
    override val missionFieldStdout = "stdout"
    override val missionFieldStderr = "stderr"
    override val missionFieldArtifacts = "产物"
    override val missionFieldVerdict = "判定"
    override val missionFieldEvidence = "证据"
    override val missionFieldSummary = "摘要"
    override val missionFieldStatus = "状态"
    override val missionScheduleDraftOnly = "默认只创建待确认草稿；勾选自动启动将立即派发。"
    override val missionTimeLabel = "每日时间 (HH:mm)"
    override val missionDraftClose = "关闭草稿"
    override val missionAcceptedNote = "验收说明"
    override val taskTemplateLocked = "定时目标的契约与目标已冻结"
    override val taskTemplateRebuild = "修改契约/目标需删除后重新创建定时任务"
    override val taskTemplateDraftOnly = "默认仅生成待确认草稿"
    override val missionNotProvided = "未提供"
    override val missionSelfReport = "成员自报"
    override val missionPeerReview = "成员复核"
    override val missionIsolatedCheck = "Hub 隔离检查"
    override val missionExitZero = "检查进程退出码 0（不代表该标准达标）"
    override val missionSnapshotStale = "快照已过期（工作区已被修改）"
    override val backToMission = "返回工单"
    override val missionNavUnavailable = "工单所属房间不可用"
    override val missionNavAnchorMissing = "未找到工单锚卡（可能已删除）"
    override val missionNavMissingFlow = "找不到该次执行的过程卡（批次可能已变化）"
    override val missionNavNoFlow = "此执行没有任务编排卡，可查看关联时间段消息"
    override val missionSnapshotTag = "导航快照"
    override val missionShowAll = "显示全部工单"
    override val missionLocate = "定位"
    override val missionExecSummary = "执行摘要"
    override val missionReworkChild = "返工自上一轮"
    override val missionNavRetry = "重试定位"
    override val missionRoomPending = "本房间待审批"
    override val missionOutput = "输出摘要"
    override val decisionSection = "待处理决策"
    override val decisionFrom = "来自"
    override val decisionWaitingFmt = "等待 %s 分钟"
    override val decisionLocate = "定位到会话"
    override val decisionRedacted = "敏感内容已隐藏"
    override val connTag = "@%s"
}

object EnStrings : Strings {
    override val appName = "Agent Hub"
    override val savedProfiles = "Saved profiles"
    override val lanTag = "LAN"
    override val remoteTag = "Remote (wss)"
    override val del = "Del"
    override val hubAddress = "e.g. localhost:8787 or wss://hub.example.com"
    override val tokenLabel = "Hub Token"
    override val gatewayTokenLabel = "Gateway Token (public)"
    override val gwConfigSection = "Gateway service config"
    override val gwConfigDesc = "Fill in the gateway service address and its Gateway Token to get an independent access URL and Public Token; saved as a new profile for this Hub, then switch anytime."
    override val gwServiceUrl = "Gateway service address"
    override val gwServiceToken = "Gateway Token"
    override val gwServiceTokenPlaceholder = "GATEWAY_TOKEN"
    override val gwConfigApply = "Get & save connection"
    override val gwConfigOk = "Got an independent URL and Public Token, saved as a new profile"
    override val gwConfigOkReused = "Reused the existing connection; profile updated"
    override val gwConfigOkNew = "Created a new connection; profile saved"
    override val gwConfigFail = "Config failed — check the service address and Gateway Token"
    override val gwModeLabel = "Connection mode"
    override val gwModeReuse = "Reuse existing"
    override val gwModeNew = "Create new"
    override val gwModeReuseDesc = "Prefer reusing the active hub slot and credentials on this gateway; create a new one only if the token changed or the old slot is unavailable"
    override val gwModeNewDesc = "Create a new hub slot and credentials for this gateway; the old connection will be invalidated and replaced"
    override val connect = "Connect"
    override val searchHistory = "Search history…"
    override val searchConversations = "Search results"
    override val searchAll = "Search sessions, rooms or history…"
    override val matchedSessions = "Sessions"
    override val matchedRooms = "Rooms"
    override val historyMessages = "History"
    override val sessions = "Sessions"
    override val newSession = "New session"
    override val rooms = "Rooms"
    override val createRoom = "New room"
    override val archived = "Archived"
    override val resume = "Resume"
    override val offline = "offline"
    override val busyTag = "running"
    override val noResults = "No results"
    override val singleChat = "DM"
    override val roomTag = "Room"
    override val systemTag = "System"
    override val chooseAction = "Choose action"
    override val batchDelete = "Batch delete"
    override val batchDeleteTitle = "Batch delete sessions/rooms"
    override val batchDeleteConfirm = "Delete selected %d items? This cannot be undone."
    override val selectAll = "Select all"
    override val invertSelection = "Invert"
    override val selectedCount = "%d selected"
    override val archive = "Archive"
    override val unarchive = "Unarchive"
    override val delete = "Delete"
    override val cancel = "Cancel"
    override val ok = "OK"
    override val deleteConfirmTitle = "Delete session \"%s\"?"
    override val deleteConfirmText = "Removes the session and its history from the Hub, and removes it from rooms. This cannot be undone."
    override val create = "Create"
    override val agentLabel = "Agent:"
    override val addressLabel = "Address (blank for local, or SSH user@host)"
    override val connectionLabel = "Connection"
    override val addConnection = "Add Connection"
    override val manageConnections = "Manage Connections"
    override val agentSources = "Agent Sources"
    override val online = "online"
    override val connectionNoteLabel = "Note (optional, e.g. address/purpose)"
    override val tokenAuto = "Auto-generate"
    override val tokenManual = "Manual"
    override val connectionNameLabel = "Connection name (e.g. company server, home PC)"
    override val localConnection = "Local"
    override val localLaunch = "Launch locally (Hub auto-starts agent)"
    override val noConnections = "No connections, please add one in Settings"
    override val selectConnection = "Select Connection"
    override val nameLabel = "Name (e.g. backend, frontend)"
    override val cwdLabel = "Working directory (absolute path on PC)"
    override val roomName = "Room name"
    override val modeLabel = "Mode:"
    override val modeMention = "Normal"
    override val modeConductor = "Conductor"
    override val modeRoundRobin = "Round-robin"
    override val modeParallel = "Parallel"
    override val modePipeline = "Pipeline"
    override val modeDebate = "Debate"
    override val modeAuto = "Auto"
    override val modeSelf = "Self"
    override val modeDeciding = "Deciding"
    override val modeCurrent = "Now: %s"
    override val conductorTag = "Conductor"
    override val summarizerTag = "Summarizer"
    override val judgeTag = "Judge"
    override val sideProTag = "Pro"
    override val sideConTag = "Con"
    override val hostTag = "Host"
    override val speakerTag = "First Speaker"
    override val back = "Back"
    override val previous = "Previous"
    override val next = "Next"
    override val generating = "Running…"
    override val stop = "Stop"
    override val quoting = "Quote"
    override val copy = "Copy"
    override val copyFull = "Copy full text"
    override val selectText = "Select text"
    override val copied = "Copied"
    override val inputRoom = "Message, @name to mention"
    override val inputSingle = "Send an instruction…"
    override val inputFlowActive = "Add info or reply (won't interrupt; send \"cancel\" to stop)"
    override val inputHelpReply = "Reply to this help request…"
    override val helpReplying = "Replying to"
    override val helpReplyAction = "Reply"
    override val exitHelpReply = "Exit reply"
    override val flowAwaitingInput = "Awaiting input"
    override val flowAcceptanceTitle = "Acceptance criteria"
    override val flowAcceptanceCaution = "Completed tasks do not mean these criteria passed; review the evidence below."
    override val flowWaitingUser = "Waiting for you"
    override val flowWaitingTitle = "Waiting"
    override val flowWaitingQuestionLabel = "Waiting on"
    override val flowWaitingWaitForFmt = "Waiting for %s"
    override val flowWaitingRequesterFmt = "From: %s"
    override val flowWaitingTargetFmt = "Waiting on: %s"
    override val flowWaitingNextActionsLabel = "Next steps"
    override val flowWaitingKindUserClarification = "Waiting for your clarification"
    override val flowWaitingKindHelpUser = "A member needs your help"
    override val flowWaitingKindPeerHelp = "Waiting for a peer reply"
    override val flowWaitingKindMemberBusy = "Waiting for a busy member"
    override val flowWaitingKindUserRetry = "Waiting for your retry decision"
    override val flowWaitingKindBudget = "Budget limit reached — waiting for you"
    override val flowWaitingKindConductorBusy = "Waiting for the conductor"
    override val flowWaitingActionAnswer = "Reply / clarify"
    override val flowWaitingActionWait = "Wait"
    override val flowWaitingActionStop = "Stop flow"
    override val flowWaitingActionRetry = "Retry failed tasks"
    override val flowWaitingActionReassign = "Reassign failed tasks"
    override val flowMatrixTitle = "Acceptance check"
    override val flowMatrixSummaryFmt = "%s total · %s satisfied · %s failed · %s unverified"
    override val flowMatrixSatisfied = "Satisfied"
    override val flowMatrixFailed = "Failed"
    override val flowMatrixUnverified = "Unverified"
    override val flowMatrixNoEvidence = "No evidence to check yet"
    override val flowMatrixExitFmt = "exit %s"
    override val clarificationPending = "The conductor needs your answers before dispatching — tap Answer to write any custom plan"
    override val clarificationReplying = "Answering the conductor's questions"
    override val send = "Send"
    override val queueCountFmt = "%d queued"
    override val queueClearHint = "tap to clear"
    override val personaCardLabel = "Persona card"
    override val personaFieldPersona = "Persona"
    override val personaFieldTone = "Tone"
    override val personaFieldBoundaries = "Boundaries"
    override val personaFieldExamples = "Examples"
    override val aliasGroupTag = "alias group"
    override val topicResolve = "Mark done"
    override val scanFromGallery = "Choose from gallery"
    override val qrDecodeFailed = "No QR code detected, please retry"
    override val cameraUnavailable = "Unable to start camera. Check camera permission or retry, or paste the connect link manually"
    override val originLocal = "local"
    override val originRemote = "remote"
    override val attachTypeNotAllowed = "Unsupported attachment type"
    override val attachTooLarge = "Attachment too large (max %d MiB)"
    override val attachTooMany = "Too many attachments (max %d)"
    override val attachTotalTooLarge = "Attachments exceed the 100 MiB total limit"
    override val attachFailed = "Failed to add attachment"
    override val uploadProgress = "Uploading attachments %d%%"
    override val uploadFailed = "Upload failed. Message not sent. Please retry."
    override val attachmentUpgrade = "This Hub does not support chunked uploads. Upgrade the Hub or send smaller files."
    override val decisionScopeOnce = "Once"
    override val decisionScopeTask = "This task"
    override val decisionScopeAlways = "Always"
    override val decisionAlwaysTool = "Always allow this kind"
    override val decisionAlwaysSession = "Always allow in this session"
    override val decisionAllowTask = "Allow for this task"
    override val decisionRevoke = "Revoke"
    override val decisionRevokeGrant = "Revoke grant"
    override val decisionRevoked = "Revoked"
    override val decisionExpired = "Expired"
    override val decisionAuto = "Auto-approved"
    override val thought = "Thinking"
    override val thoughtOf = "%s's thinking"
    override val plan = "Plan"
    override val processSteps = "Process (%d steps)"
    override val processCardFmt = "@%s · %d steps"
    override val processRunningHint = "Running — full process available after completion"
    override val processUnavailable = "Process unavailable"
    override val processLoading = "Loading process…"
    override val processEmpty = "No process items"
    override val processToolCallUnsupported = "This backend does not report tool process"
    override val viewProcess = "View process"
    override val waitingDispatch = "Waiting for dispatch"
    override val sendAsSupplement = "New messages add context to the current flow"
    override val attentionNeeded = "Needs your attention"
    override val attentionCountFmt = "%d need your attention"
    override val sensitivityPrivate = "🔒 Private"
    override val ifcPendingApproval = "Pending approval"
    override val serviceActivityFmt = "%d active flows · %d need attention"
    override val attentionLabels = mapOf(
        "app" to "Agent Hub", "flow" to "Task help or clarification", "decision" to "Approval or information request",
        "body" to "Open the app to review and respond. Task content is hidden in notifications", "reply" to "A task has new completion results. Open the app to review",
        "open" to "View item", "wrong_connection" to "This alert belongs to another connection — switch to it",
        "gone" to "This alert is outdated — check its latest state", "sync" to "Restoring pending alerts; background notifications may be delayed",
        "permission" to "System notifications are disabled. Enable them in system settings; in-app items remain available",
        "unsupported" to "This Hub does not support recoverable reminders. Update the Hub first", "empty" to "No items need your attention",
    )
    override val connReconnecting = "Reconnecting…"
    override val outboxPendingFmt = "%d undelivered"
    override val hubLocalOnlyHint = "Hub only listens on loopback (dev-token) — set a real token on the Hub for remote access"
    override val memorySection = "Memory"
    override val eventWakeTag = "Event wake"
    override val ntfySection = "Offline push (ntfy)"
    override val ntfySubscribeHint = "Subscribe to this topic in the ntfy app to get attention/done alerts while offline — tap to jump straight in"
    override val ntfyOpenApp = "Open subscribe page"
    override val deliveryAttachmentFmt = "\nAttachment: %s\n%s"
    override val deliveryLabels = mapOf(
        "title" to "Delivery status", "pending" to "Pending",
        "sending" to "Sending", "sent" to "Delivered", "uncertain" to "Undelivered — tap to retry",
        "failed" to "Undelivered — tap to retry", "dismissed" to "Removed; will not send", "preparing" to "Preparing message",
        "undelivered" to "Undelivered — tap to retry", "retrySend" to "Retry", "abandon" to "Discard",
        "dupTag" to "Duplicate #%s",
        "sync" to "Still recovering — messages won't auto-replay", "storage" to "Local save failed. Keep your draft and check storage",
        "corrupt" to "Local delivery store error — auto-send paused",
        "context" to "The original flow, Mission, or reply target changed. Review before sending",
        "unsupported" to "Reliable queuing is unavailable. Send online or upgrade the Hub",
        "attachments" to "Attachments cannot replay offline or while busy. Verify and attach the files again",
        "expired" to "Message expired or device clock changed. Review before sending", "full" to "Pending queue full — clean up or shorten the message",
        "remove" to "Discard", "include" to "Show other connections",
        "confirm" to "Discarding does not undo executed actions. For unknown outcomes, check task state before sending again.",
        "empty" to "No delivery records to resolve", "parked" to "Other connection; isolated",
    )
    override val flowStartsNewHint = "At this stage, a new message ends the current flow and starts a new one"
    override val dispatchCollapsedFmt = "Dispatched %d subtasks"
    override val finalSummary = "Final summary"
    override val summaryCompleted = "%d/%d tasks completed"
    override val summaryAdopted = "Adopted %d user supplements"
    override val summaryVerified = "Recorded %d independent verifications"
    override val permissionRequest = "Approval request"
    override val chose = "Selected: %s"
    override val errorTag = "Error"
    override val nameExists = "Name already exists"
    override val chat = "Chat"
    override val settings = "Settings"
    override val scheduledTasks = "Scheduled Tasks"
    override val createTask = "Create Task"
    override val editTask = "Edit Task"
    override val taskName = "Name"
    override val taskTarget = "Target"
    override val taskMessage = "Message"
    override val taskSchedule = "Schedule"
    override val scheduleSimple = "Simple"
    override val scheduleCron = "Cron"
    override val scheduleDaily = "Daily"
    override val scheduleInterval = "Interval"
    override val schedIntervalFmt = "every %s min"
    override val scheduleOnce = "Once"
    override val taskEnabled = "Enabled"
    override val noTasks = "No scheduled tasks"
    override val nextRun = "Next run"
    override val lastRun = "Last run"
    override val theme = "Theme"
    override val themeSystem = "System"
    override val themeLight = "Light"
    override val themeDark = "Dark"
    override val language = "Language"
    override val roleLabel = "Role"
    override val noneRole = "None"
    override val addRole = "+ Custom"
    override val roleNameLabel = "Role name"
    override val personaLabel = "Persona prompt (sent as the first message)"
    override val defaultCwdLabel = "Default working directory (optional)"
    override val deleteRoleTitle = "Delete role \"%s\"?"
    override val pin = "Pin"
    override val unpin = "Unpin"
    override val filter = "Filter"
    override val filterBy = "Filter by"
    override val groupBy = "Group by"
    override val noGroup = "None"
    override val byAgent = "By Agent"
    override val byCwd = "By Working Dir"
    override val byMode = "By Mode"
    override val statusOnline = "Online"
    override val statusOffline = "Offline"
    override val statusBusy = "Busy"
    override val statusPinned = "Pinned"
    override val statusArchived = "Archived"
    override val quickCommands = "Quick commands"
    override val saveCommand = "Save current input as command"
    override val pinnedInputsTitle = "Pinned inputs"
    override val pinnedInputsEmpty = "No pinned inputs yet — pin current input or last sent below"
    override val pinCurrentInput = "Pin current input"
    override val pinLastSent = "Pin last sent"
    override val unpinInput = "Remove pinned"
    override val bypassEnabled = "Tool approval auto-allow enabled"
    override val bypassDisabled = "Tool approval auto-allow disabled"
    override val bypassSection = "Permission bypass"
    override val bypassDesc = "Auto-approve tool call requests when enabled"
    override val onLabel = "On"
    override val offLabel = "Off"
    override val keepAlive = "Background keep-alive"
    override val keepAliveDesc = "A foreground service keeps the connection to the Hub alive so you get reply and approval notifications even with the screen off. If notifications are still delayed, disable battery optimization and allow auto-start in system settings (required on Xiaomi/Huawei/OPPO etc.)."
    override val batteryOptimization = "Disable battery optimization"
    override val slashHelpTitle = "Available commands:"
    override val slashHelpHelp = "/help — show command help"
    override val slashHelpStop = "/stop — stop current generation (use @name in a room)"
    override val slashHelpBypass = "/bypass [on|off|toggle] — toggle permission auto-approve"
    override val slashHelpMode = "/mode <accept-edits|ask|plan|bypass|smart|autonomous> [@member|backend] — set session mode"
    override val slashHelpModel = "/model [name] [@member] — list or switch model"
    override val slashHelpNew = "/new — start a fresh chat/room (the old one is archived)"
    override val newChatDoneFmt = "Switched to %s; the previous one was archived"
    override val modelListTitle = "Available models:"
    override val modelPickerTitle = "Select model"
    override val modelCurrentPrefix = "Current: %s"
    override val modelSwitched = "Switched to %s (%s)"
    override val modelUnknown = "Unknown model: %s"
    override val modelListError = "Failed to load models: %s"
    override val modelSwitchError = "Model switch incomplete. Refresh the current model and retry: %s"
    override val costTierFree = "Free"
    override val costTierLow = "Low cost"
    override val costTierMed = "Medium cost"
    override val costTierHigh = "High cost"
    override val modelFilterHint = "Search by name, UID or alias"
    override val modelNoResults = "No matching models"
    override val modelClearFilters = "Clear filters"
    override val modelCurrentLabel = "Current"
    override val modelQuickSwitch = "Quick switch model"
    override val modelQuickSwitchHint = "Tap to cycle recent models; long-press for all models"
    override val modelQuickOpenPicker = "All models"
    override val modelReadbackMismatch = "Model readback mismatch: expected %s, got %s"
    override val modelSessionConfig = "Usage & session config"
    override val sessionOptionMode = "Mode"
    override val sessionOptionThinking = "Thinking"
    override val sessionOptionSpeed = "Speed"
    override val configApply = "Apply"
    override val unknownCommandHint = "Unknown command, type /help for usage"
    override val exit = "Exit"
    override val exitConfirmTitle = "Exit current connection?"
    override val exitConfirmText = "You will return to the connection screen to choose or add another Hub."
    override val about = "About"
    override val version = "Version"
    override val repository = "Repository"
    override val checkForUpdates = "Check for updates"
    override val openInBrowser = "Open"
    override val copyLink = "Copy"
    override val clone = "Clone"
    override val clonedSession = "Cloned session \"%s\""
    override val rename = "Rename"
    override val edit = "Edit"
    override val editRoom = "Edit room"
    override val clonedRoom = "Cloned room \"%s\""
    override val deleteRoomConfirmTitle = "Delete room \"%s\"?"
    override val deleteRoomConfirmText = "Removes the room and its chat history from the Hub. This cannot be undone."
    override val tokenInput = "Input"
    override val tokenOutput = "Output"
    override val tokenCached = "Cache"
    override val tokenCachedWrite = "Cache write"
    override val tokenThought = "Thought"
    override val tokenTotal = "Total"
    override val context = "Context"
    override val contextMax = "max"
    override val contextPressureLabel = "Context pressure"
    override val contextPressureUnknown = "unknown"
    override val contextPressureHighestFmt = "Pressure %s: %s"
    override val contextPressureHeuristic = "Hub heuristic, not a backend threshold"
    override val contextPressureWarn = "Near limit"
    override val contextPressureCritical = "Very high"
    override val compactionInProgress = "Compacting context…"
    override val compactionInferred = "Context compaction may have happened (inferred)"
    override val compactionBoundaryCompleted = "Context compaction completed"
    override val compactionBoundaryFailed = "Context compaction failed"
    override val compactionBoundaryCancelled = "Context compaction cancelled"
    override val quotaDaily = "Day %d%% used"
    override val quotaWeekly = "Week %d%% used"
    override val verificationBy = "Member review by @%s: "
    override val verificationStatusLabel = "Verification: "
    override val verificationStatusUnverified = "Not yet verified"
    override val verificationStatusMemberPass = "Passed by member review"
    override val verificationStatusMemberNonpass = "Member review did not confirm pass"
    override val automaticCheckLabel = "Automatic check: "
    override val automaticCheckNotRun = "not run"
    override val automaticCheckExitedZero = "Isolated check: exit code 0 (not a pass)"
    override val automaticCheckExitedNonzero = "Isolated check: exit code %d"
    override val automaticCheckBlocked = "Isolated check blocked"
    override val automaticCheckTimedOut = "Isolated check timed out"
    override val automaticCheckSnapshot = "source snapshot %s"
    override val automaticCheckTruncated = "output truncated"
    override val memberReportedLabel = "Member-reported"
    override val backendRunsLabel = "Backend tool reports (not independently verified)"
    override val backendRunCompleted = "completed"
    override val backendRunFailed = "failed"
    override val backendExitUnknown = "exit code unknown"
    override val backendClaimMatchLabel = "Command/exit code matches member report"
    override val backendVerificationCall = "Backend call: %s (command/exit code/available output fields match only)"
    override val snapshotCurrentTrue = "Matches the current workspace snapshot"
    override val snapshotCurrentFalse = "Historical snapshot only: the workspace changed or cannot be checked; the current version is not verified"
    override val presetCheckRequested = "Requested preset check ID: %s"
    override val checkUnapproved = "Check ID is not configured or approved"
    override val checkCommandMismatch = "Member command differs from the preset check"
    override val backendStatusMissingCommand = "Member did not provide a verification command"
    override val backendStatusMissingExit = "Member did not provide an exit code"
    override val backendStatusNoRun = "No completed backend tool run"
    override val backendStatusUnknownExit = "Backend did not provide a structured exit code"
    override val backendStatusMismatch = "Backend command, exit code or output differs from the member report"
    override val deliverableEvidence = "Delivery evidence"
    override val evidenceSummaryLabel = "Summary: "
    override val evidenceCommandLabel = "Command: "
    override val evidenceExitCodeLabel = "Exit code: "
    override val verificationCommandLabel = "Verification command: "
    override val verificationExitCodeSuffix = " (exit code: %d)"
    override val evidenceBaselineLabel = "Baseline: "
    override val evidenceDiffLabel = "Diff: "
    override val evidenceStdoutLabel = "Stdout: "
    override val evidenceStderrLabel = "Stderr: "
    override val evidenceReproStepsLabel = "Reproduction steps: "
    override val dependsOnLabel = "Depends on: "
    override val retryBadge = "Retry %d"
    override val retryAction = "Retry"
    override val waitingReply = "⏳ Waiting for %s to reply: "
    override val you = "you"
    override val actionCancel = "Cancel"
    override val actionDelete = "Delete"
    override val actionClear = "Clear"
    override val actionManage = "Manage"
    override val actionClose = "Close"
    override val actionCopy = "Copy"
    override val actionQuote = "Quote"
    override val actionDownload = "Download"
    override val actionPreview = "Preview"
    override val actionSubmit = "Submit"
    override val actionDecline = "Decline"
    override val itemCount = "%d"
    override val authorMe = "me"
    override val fileLabel = "File"
    override val loadMoreHistory = "Load more history…"
    override val loadEarlierHistory = "Load earlier messages"
    override val showMoreTasks = "Show more subtasks"
    override val jumpToBottom = "Jump to bottom"
    override val dateToday = "Today"
    override val dateYesterday = "Yesterday"
    override val uploadImage = "Attach file"
    override val removeAttachment = "Remove"
    override val multiSelect = "Select"
    override val elicitationTitle = "Input required"
    override val outcomeAccepted = "Submitted"
    override val outcomeDeclined = "Declined"
    override val outcomeCancelled = "Cancelled"
    override val commaSeparatedHint = "Separate multiple values with commas"
    override val flowTitleConductor = "Orchestration"
    override val flowTitleRoom = "Flow progress"
    override val phasePlanning = "Planning"
    override val phaseWorking = "Working"
    override val phaseReviewing = "Reviewing"
    override val phaseSummarizing = "Summarizing"
    override val phaseAwaitingRetry = "Awaiting retry"
    override val phaseDone = "Done"
    override val phaseCancelled = "Interrupted"
    override val elapsedSecFmt = "%ss"
    override val elapsedMinFmt = "%sm %ss"
    override val elapsedHourFmt = "%sh %sm"
    override val flowElapsedFmt = "took %s"
    override val flowInterruptedRetry = "Interrupted · retry available"
    override val retryAllFailed = "Retry failed tasks"
    override val flowCardPendingFmt = "%s pending"
    override val helpWanted = "Needs you"
    override val flowProgressFmt = "%d/%d done · %d running · %d pending"
    override val flowProgressFailed = " · %d failed"
    override val flowTasksTitle = "Tasks"
    override val interruptFlow = "Abort"
    override val supplementCount = "%d user supplements"
    override val capsuleBlackboard = "Board %d"
    override val capsuleArtifact = "Artifacts %d"
    override val capsuleEvent = "Events %d"
    override val artifactsTitle = "Artifacts"
    override val eventsTitle = "Events"
    override val sharedBlackboard = "Blackboard"
    override val deleteSelectedCount = "Delete %d"
    override val clearAll = "Clear all"
    override val clearActionOnly = "Clear \"%s\" only"
    override val quotedToast = "Quoted to input"
    override val copiedToast = "Copied"
    override val deleteArtifactTitle = "Delete artifact"
    override val deleteArtifactMsg = "Delete this artifact?\n%s"
    override val clearArtifactsTitle = "Clear artifacts"
    override val clearArtifactsMsg = "Clear all artifacts?"
    override val deleteSelectedArtifactsTitle = "Delete selected artifacts"
    override val deleteSelectedArtifactsMsg = "Delete %d artifacts?"
    override val deleteEventTitle = "Delete event"
    override val deleteEventMsg = "Delete this event?\n%s"
    override val clearEventsTitle = "Clear events"
    override val clearEventsMsg = "Clear all events?"
    override val clearEventsActionMsg = "Clear all \"%s\" events?"
    override val deleteSelectedEventsTitle = "Delete selected events"
    override val deleteSelectedEventsMsg = "Delete %d events?"
    override val clearBlackboardTitle = "Clear blackboard"
    override val clearBlackboardMsg = "Clear all %d blackboard entries?"
    override val eventAdd = "add"
    override val eventModify = "modify"
    override val eventDelete = "delete"
    override val eventRename = "rename"
    override val eventCommand = "command"
    override val eventTest = "test"
    override val eventOther = "event"
    override val statusNotConnected = "Not connected"
    override val statusConnected = "Connected"
    override val statusReconnecting = "Disconnected, reconnecting…"
    override val statusDisconnected = "Disconnected"
    override val resumeFailed = "Resume failed: agent unsupported or session expired"
    override val lostReply = "Previous reply lost during Hub restart"
    override val retryFailedFmt = "Retry failed: %s"
    override val cancelFlowFailedFmt = "Cancel flow failed: %s"
    override val connectUriInvalid = "Invalid connect link"
    override val scanQrTitle = "Scan to connect"
    override val scanQrCode = "Scan QR"
    override val invalidConnectUri = "Invalid connect URI (expected agenthub://connect?…)"
    override val showSecret = "Show"
    override val hideSecret = "Hide"
    override val cameraPermissionHint = "Camera permission is required to scan; you can also paste the connect link manually"
    override val copiedMessagesFmt = "Copied %d messages"
    override val noDownloadableFile = "No downloadable file for this artifact"
    override val fileNotReadable = "File missing or unreadable"
    override val fileNotFound = "File not found"
    override val downloadFailed = "Download failed"
    override val openFailed = "Open failed"
    override val loadFailedFmt = "Load failed: %s"
    override val savedToFmt = "Saved to: %s"
    override val saveFailed = "Save failed"
    override val cannotOpenStream = "Cannot open output stream"
    override val continueFilePrompt = "Continue working on this file: %s"
    override val toolCallLabel = "Tool call"
    override val toolStatusPending = "Pending"
    override val toolStatusInProgress = "In progress"
    override val toolStatusCompleted = "Completed"
    override val toolStatusFailed = "Failed"
    override val toolStatusCancelled = "Cancelled"
    override val roomModelHint = "In rooms, specify a member: /model @member model"
    override val memberNotFoundFmt = "Member @%s not found"
    override val modelSwitchedForFmt = "@%s model switched to %s"
    override val cmdContinue = "Continue"
    override val cmdSummarize = "Summarize progress and list next steps"
    override val cmdRunTests = "Run project tests and fix all failures"
    override val fusionDesc = "/fusion - pick a Fusion model"
    override val quoteHeaderFmt = "(Quoting %s: \"%s\")"
    override val deleteHubTitle = "Delete Hub"
    override val deleteHubMsg = "Delete \"%s\"?"
    override val disconnectCurrent = "Disconnect"
    override val disconnectLink = "Pause link"
    override val disconnectLinkHint = "Auto-reconnects on next sync"
    override val hubBadgePending = "%d pending"
    override val more = "More"
    override val save = "Save"
    override val sessionLabel = "Session"
    override val roomLabel = "Room"
    override val targetFmt = "Target: %s · %s"
    override val scheduleFmt = "Schedule: %s"
    override val messageFmt = "Message: %s"
    override val errorFmt = "Error: %s"
    override val disabledTag = "Disabled"
    override val logsTitle = "Logs"
    override val runLogsTitle = "Run logs"
    override val noRunRecords = "No run records"
    override val intervalMinutesLabel = "Interval (minutes)"
    override val pickTimeHint = "Pick a time"
    override val pickDateTime = "Pick date & time"
    override val cronLabel = "Cron (min hour day month dow)"
    override val cronHelp = "Cron help"
    override val cronDailyHint = "e.g. 0 9 * * * runs daily at 9:00"
    override val nextStep = "Next"
    override val cronHelpTitle = "Cron expression"
    override val cronFormatLine = "Format: minute hour day month weekday"
    override val cronRanges = "· minute: 0-59\n· hour: 0-23\n· day: 1-31\n· month: 1-12\n· weekday: 0-6 (0=Sun)"
    override val cronSyntax = "Supports * (any), */N (step), 1-5 (range), 1,3,5 (list)"
    override val cronExamples = "Common examples (tap to use):"
    override val useIt = "Use"
    override val cronPresets = listOf(
        "0 9 * * *" to "Daily 9:00",
        "0 9 * * 1-5" to "Weekdays 9:00",
        "*/30 * * * *" to "Every 30 minutes",
        "0 */2 * * *" to "Every 2 hours",
        "0 9,18 * * *" to "Daily 9:00 and 18:00",
        "0 0 * * 0" to "Sundays 0:00",
        "0 0 1 * *" to "1st of month 0:00",
    )
    override val renameSessionTitle = "Rename session"
    override val newNameLabel = "New name"
    override val connectingHub = "Connecting to Hub…"
    override val notConnectedHub = "Not connected to a Hub"
    override val noSavedHubs = "No saved Hubs yet — tap the button below to add one"
    override val pickOrAddHubHint = "Tap the button below to pick or add a Hub"
    override val addOrPickHub = "Add / Pick Hub"
    override val hideArchived = "Hide archived"
    override val archiveCountFmt = "Archive (%d)"
    override val roleFieldLabel = "Role:"
    override val defaultRole = "Default (no role card)"
    override val debateRoundsFmt = "%s rounds:"
    override val totalCountFmt = "%d total"
    override val modeDescMention = "One default responder; @a member to target them, or @all to broadcast."
    override val modeDescConductor = "A conductor breaks the task down, dispatches subtasks to members in parallel, then summarizes. Good for complex tasks."
    override val modeDescRoundRobin = "Each new question goes to the next member, not to every member in turn."
    override val modeDescParallel = "Selected available members analyze read-only, then summarize. Busy members are explicitly skipped, not run later."
    override val modeDescPipeline = "Members process in a fixed order, each building on the previous result. Good for multi-step flows."
    override val modeDescDebate = "Pro and con sides debate for several rounds, then a judge summarizes. Good for weighing options."
    override val modeDescAuto = "The moderator picks the collaboration mode per task, preferring the fewest members needed."
    override val advancedSectionLabel = "Advanced"
    override val advancedModePlaceholder = "Choose an advanced mode…"
    override val resourceSectionLabel = "Resource limits"
    override val resourceDefaultsHint = "No limits by default. Limits apply only to this room and do not affect others; call counts exclude backend-internal tools and subagents."
    override val maxConcurrentLabel = "Max concurrency"
    override val maxAgentCallsLabel = "Max calls per flow"
    override val maxFlowDurationLabel = "Max flow duration (minutes)"
    override val maxRoundsLabel = "Max dispatch rounds"
    override val relevanceFilterLabel = "Relevance filter"
    override val relevanceFilterGlobal = "Follow global"
    override val relevanceFilterOn = "On"
    override val relevanceFilterOff = "Off"
    override val budgetUsageFmt = "Agent calls %s/%s · concurrency limit %s"
    override val unlimitedLabel = "Unlimited"
    override val budgetStoppedCallLimit = "Call limit reached; flow paused"
    override val budgetStoppedDeadline = "Time limit reached; flow paused"
    override val budgetNoticeCallLimit = "The call limit was reached; no more work will be dispatched. Review existing results before continuing or starting a new task."
    override val budgetNoticeDeadline = "The time limit was reached; no more work will be dispatched. Review existing results before continuing or starting a new task."
    override val slashNoticeNeedsMention = "Slash commands in a room need an @member to direct them"
    override val slashNoticeMemberBusy = "@%s is busy — the slash command was not delivered. Send it in their session or retry later"
    override val goalNoticeNone = "No active goal mission in this session"
    override val goalNoticeStatus = "Goal mission status: "
    override val goalNoticeUpdated = "Goal mission contract updated: "
    override val goalNoticeStopped = "Goal mission stopped"
    override val projectFiles = "Project files"
    override val refresh = "Refresh"
    override val menu = "Menu"
    override val toggle = "Toggle"
    override val upOneLevel = "↑ Up one level"
    override val deleteFileTitle = "Delete file"
    override val deleteFileMsg = "Delete %s?"
    override val openLabel = "Open"
    override val enterLabel = "Enter"
    override val quoteToInput = "Quote into input"
    override val binaryNoPreview = "Binary file, cannot preview"
    override val cannotParseImage = "Cannot parse image"
    override val connectFailed = "Connection failed — check the server or reconnect manually"
    override val connectionAuthFailed = "Invalid credentials — check in Settings and reconnect"
    override val connectionPolicyRejected = "Rejected by policy — check configuration"
    override val connectionInvalidAddress = "Invalid server address — fix it in Settings"
    override val networkMonitoringUnavailable = "Network monitoring unavailable; alerts may be delayed while locked"
    override val backgroundConnectionUnavailable = "Background connection stopped; alerts may be missed while locked"
    override val backgroundConnectionTimeout = "Background connection stopped by the system; alerts may be missed while locked"
    override val backgroundRecovering = "Restoring background connection & alerts…"
    override val notifChannelReply = "Agent reply"
    override val notifChannelReplyDesc = "Notify when the agent finishes a task or replies"
    override val notifChannelApproval = "Needs attention"
    override val notifChannelApprovalDesc = "Task help, clarification, and approval requests"
    override val notifChannelService = "Background connection"
    override val notifChannelServiceDesc = "Keeps a background connection to the Hub (ongoing, hideable)"
    override val serviceRunning = "Background connection active"
    override val approvalNotificationFmt = "Approval request · %s"
    override val backendUsageFmt = "%s usage"
    override val dailyUsed = "Used today"
    override val weeklyUsed = "Used this week"
    override val quotaResetFmt = "Resets %s"
    override val resetDatePattern = "MMM d HH:mm"
    override val customBackend = "Custom"
    override val addHub = "Add Hub"
    override val editHub = "Edit Hub"
    override val nameExampleLabel = "Name (e.g. Laptop / VPS)"
    override val saveAndSwitch = "Save & switch"
    override val saveAndConnect = "Save & connect"
    override val addAndConnect = "Add & connect"
    override val appDetails = "App details"
    override val scheduleDesc = "Send scheduled messages to a session or room"
    override val statusSection = "Status"
    override val filterAllHint = "All shown when nothing selected"
    override val resetLabel = "Reset"
    override val missionSection = "Task missions"
    override val missionRoom = "Room"
    override val missionOwner = "Owner"
    override val missionOwnerAuto = "Default (conductor/first member)"
    override val missionGoalTurnFmt = "Goal · turn %d"
    override val missionExecutionModes = mapOf("prompt" to "Prompt execution", "hub" to "Hub multi-member coordination", "unknown" to "Execution mode not recorded")
    override val missionNativeStatuses = mapOf("active" to "Goal in progress", "complete" to "Goal complete", "cleared" to "Goal cleared", "unknown" to "Goal status unknown")
    override val missionNativeReasons = mapOf("native-goal-reconnect" to "Awaiting goal state after reconnect", "native-goal-replaced" to "The backend goal was replaced outside this mission", "native-goal-cleared" to "Backend goal cleared; confirm the execution outcome", "native-goal-paused" to "Backend goal paused", "native-goal-blocked" to "Backend goal needs assistance", "native-goal-limited" to "Backend goal reached its budget limit", "native-goal-error" to "Backend execution needs attention", "native-goal-start-failed" to "Native goal start failed; no prompt fallback was launched")
    override val missionView = "View mission"
    override val missionScope = "Scope"
    override val missionStart = "Start"
    override val missionStop = "Stop"
    override val missionStartConfirm = "Start this mission? Review the goal, acceptance criteria and scope — it will be dispatched using the room's existing collaboration mode."
    override val missionStopConfirm = "Stop this mission? In-flight tasks will be asked to cancel; changes already made will not be rolled back."
    override val missionEmpty = "No missions in this room yet"
    override val missionNoRoom = "No room available yet. Create a room before issuing a mission."
    override val missionCreateRoom = "Create room"
    override val missionRiskNotice = "Task boundaries are a contract, not backend-enforced isolation; stopping does not roll back changes already made."
    override val missionViewRoom = "View progress"
    override val missionHistory = "History"
    override val missionAwaitingHint = "Execution finished, awaiting your manual acceptance"
    override val missionStatusDraft = "Draft"
    override val missionStatusRunning = "Running"
    override val missionStatusAwaitingAcceptance = "Awaiting acceptance"
    override val missionStatusFailed = "Failed"
    override val missionStatusClosed = "Closed"
    override val missionReason = "Reason"
    override val missionReasonAwaitingInput = "Waiting for your input"
    override val missionReasonAwaitingRetry = "Awaiting retry decision"
    override val missionReasonDispatchFailed = "Dispatch failed"
    override val missionReasonDispatchEmpty = "Dispatch produced no work"
    override val missionReasonTurnError = "Turn execution error"
    override val missionReasonFlowTasksFailed = "Flow finished with failed tasks"
    override val missionReasonUserStopped = "Stopped by you"
    override val missionReasonFlowLost = "Bound flow lost"
    override val missionReasonFlowCancelled = "Flow cancelled"
    override val missionReasonInterruptedRestart = "Interrupted by hub restart"
    override val missionReasonClosedForRework = "Closed for rework"
    override val missionDrivenTag = "Mission-driven"
    override val missionCriteriaShort = "Acceptance criteria"
    override val missionFilterAll = "All"
    override val missionFilterActive = "Active"
    override val missionFilterAcceptance = "To accept"
    override val missionFilterClosed = "Closed"
    override val missionNew = "New mission"
    override val missionDraftCard = "Mission draft (editable)"
    override val promoteToMission = "Promote to goal"
    override val promoteDraftPrompt = "Review our conversation and distill the goal into a mission draft. Output exactly one ```mission JSON block with fields: goal (one line), acceptanceCriteria (verifiable array, at least one), scope, constraints (array), maxAutoRetries (0-3)."
    override val promoteBoundExisting = "This session already has an active mission"
    override val missionOpenExisting = "Open existing mission"
    override val missionAlreadyExists = "A mission with the same contract already exists; the existing run is linked."
    override val missionCleanupTitle = "Unfinished missions"
    override val missionClose = "Close"
    override val missionCloseAll = "Close all"
    override val missionCloseAllConfirm = "Close all %d unfinished missions in this room? In-flight work will be cancelled best-effort."
    override val exportHistory = "Export history"
    override val exportJsonlDesc = "Export as JSONL; process details are included by default and can be turned off"
    override val exportIncludeThought = "Thoughts"
    override val exportIncludeTool = "Tool calls"
    override val exportIncludeProcess = "Process events"
    override val exportIncludeSystem = "System messages"
    override val exportRedact = "Redact keys and tokens"
    override val exportStart = "Start export"
    override val exportProgressFmt = "%d entries · %d pages"
    override val exportDoneFmt = "Export complete: %s (%d entries)"
    override val exportCancelled = "Export cancelled; the file may be incomplete"
    override val exportFailedFmt = "Export failed: %s"
    override val exportNoProgress = "Export pagination made no progress"
    override val missionAutoCard = "Goal mission (auto-run)"
    override val missionAutoCreating = "Will be created and started automatically once the reply is finalized…"
    override val missionAutoStarted = "Created and started automatically; you can stop or supplement it anytime"
    override val missionAutoFailed = "Automatic creation or start failed; see the timeline for details"
    override val missionDraftRoomActive = "A mission is already running; this draft was not duplicated. View or stop the current run."
    override val missionCollapse = "Collapse"
    override val missionConstraints = "Constraints"
    override val missionOpenTitle = "View progress/evidence"
    override val missionExpand = "Expand"
    override val missionDelete = "Delete"
    override val missionDeleteConfirm = "Delete this mission? Acceptance records and history will be removed and cannot be recovered."
    override val missionDeleteActiveHint = "This mission is still running — deleting will stop in-flight work first."
    override val missionDeleteBlocked = "This mission cannot be deleted in its current state. Stop it or finish acceptance first."
    override val missionRework = "Rework"
    override val missionReworkNote = "Rework reason (required)"
    override val missionSupplement = "Add supplement"
    override val missionAnchorProgress = "%d criteria"
    override val missionReworkChipWrong = "Wrong result"
    override val missionReworkChipMissing = "Missing evidence"
    override val missionReworkChipOfftrack = "Off track"
    override val missionSupplementHint = "Supplement recorded; in-flight execution is not guaranteed to adopt it — stop and rework if needed."
    override val missionEditContract = "Edit contract"
    override val missionDraftPending = "Draft mission (not started automatically — start anytime)"
    override val missionDraftGuideFmt = "Draft mission created (not started): \"%s\" — start or cancel it on the mission card whenever you need."
    override val missionAutoRetries = "Auto retry on failure"
    override val missionAutoRetriesHint = "Extra failure retry rounds (0-3), on top of the orchestrator's own retries. Off by default."
    override val missionRetry = "Retry failed tasks"
    override val missionAutoRetryCount = "Auto-retried %s/%s times"
    override val missionReworkReason = "Rework reason"
    override val missionSchedule = "Schedule task"
    override val missionScheduleSave = "Create schedule"
    override val missionAutoStart = "Auto start"
    override val missionAutoStartConfirm = "Auto start dispatches the mission with the authorized scope immediately. Enable?"
    override val missionFrozenContract = "Frozen contract"
    override val missionFieldOutput = "Output"
    override val missionFieldDiff = "Diff"
    override val missionFieldBaseline = "Baseline"
    override val missionFieldReproSteps = "Repro steps"
    override val missionFieldCommand = "Verify command"
    override val missionFieldExitCode = "Exit code"
    override val missionFieldStdout = "stdout"
    override val missionFieldStderr = "stderr"
    override val missionFieldArtifacts = "Artifacts"
    override val missionFieldVerdict = "Verdict"
    override val missionFieldEvidence = "Evidence"
    override val missionFieldSummary = "Summary"
    override val missionFieldStatus = "Status"
    override val missionScheduleDraftOnly = "Creates a pending draft by default; enabling auto start dispatches immediately."
    override val missionTimeLabel = "Daily time (HH:mm)"
    override val missionDraftClose = "Close draft"
    override val missionAcceptedNote = "Acceptance note"
    override val taskTemplateLocked = "Mission template contract and target are frozen"
    override val taskTemplateRebuild = "To change contract/target, delete and recreate the scheduled task"
    override val taskTemplateDraftOnly = "Creates a pending draft by default"
    override val missionNotProvided = "Not provided"
    override val missionSelfReport = "Self-reported"
    override val missionPeerReview = "Peer-reviewed"
    override val missionIsolatedCheck = "Hub isolated check"
    override val missionExitZero = "Check process exited 0 (does not prove the criterion is met)"
    override val missionSnapshotStale = "Snapshot stale (workspace changed since)"
    override val backToMission = "Back to mission"
    override val missionNavUnavailable = "The mission's room is unavailable"
    override val missionNavAnchorMissing = "Mission anchor card not found (may be deleted)"
    override val missionNavMissingFlow = "Can't find this run's flow card (the batch may have changed)"
    override val missionNavNoFlow = "This run has no orchestration card; see messages around that time"
    override val missionSnapshotTag = "Navigation snapshot"
    override val missionShowAll = "Show all missions"
    override val missionLocate = "Locate"
    override val missionExecSummary = "Execution summary"
    override val missionReworkChild = "Rework of previous round"
    override val missionNavRetry = "Retry locate"
    override val missionRoomPending = "Pending approvals in this room"
    override val missionOutput = "Output summary"
    override val decisionSection = "Pending decisions"
    override val decisionFrom = "From"
    override val decisionWaitingFmt = "Waiting %s min"
    override val decisionLocate = "Locate session"
    override val decisionRedacted = "Sensitive content redacted"
    override val connTag = "@%s"
}

val LocalStrings = staticCompositionLocalOf<Strings> { ZhStrings }

fun stringsFor(lang: String): Strings = if (lang == "en") EnStrings else ZhStrings

fun toolStatusLabel(S: Strings, status: String): String = when (status) {
    "pending" -> S.toolStatusPending
    "in_progress" -> S.toolStatusInProgress
    "completed" -> S.toolStatusCompleted
    "failed" -> S.toolStatusFailed
    "cancelled" -> S.toolStatusCancelled
    else -> status
}

fun missionStatusLabel(S: Strings, status: String): String = when (status) {
    "draft" -> S.missionStatusDraft
    "active" -> S.missionStatusRunning
    "review" -> S.missionStatusAwaitingAcceptance
    "closed" -> S.missionStatusClosed
    else -> status
}

fun missionReasonLabel(S: Strings, code: String): String = when (code) {
    "awaiting-input" -> S.missionReasonAwaitingInput
    "awaiting-retry" -> S.missionReasonAwaitingRetry
    "dispatch-failed" -> S.missionReasonDispatchFailed
    "dispatch-empty" -> S.missionReasonDispatchEmpty
    "turn-error" -> S.missionReasonTurnError
    "flow-tasks-failed" -> S.missionReasonFlowTasksFailed
    "user-stopped" -> S.missionReasonUserStopped
    "flow-lost" -> S.missionReasonFlowLost
    "flow-cancelled" -> S.missionReasonFlowCancelled
    "interrupted-restart" -> S.missionReasonInterruptedRestart
    "closed-for-rework" -> S.missionReasonClosedForRework
    "failed" -> S.missionStatusFailed
    else -> S.missionNativeReasons[code] ?: code
}

private val PLAN_STATUS_RE = Regex("^\\[(pending|in_progress|completed|failed|cancelled)\\]\\s*")

fun planEntryLabel(S: Strings, entry: String): String =
    PLAN_STATUS_RE.replace(entry) { "[${toolStatusLabel(S, it.groupValues[1])}] " }

fun flowMessageHint(phase: String, mode: String, S: Strings): String? {
    if (phase == "awaiting-retry") return S.flowStartsNewHint
    if ((mode == "parallel" || mode == "debate") && phase == "summarizing") return S.flowStartsNewHint
    val phases = when (mode) {
        "conductor" -> listOf("planning", "awaiting-input", "working", "reviewing", "summarizing")
        "pipeline" -> listOf("working", "summarizing")
        "parallel", "debate" -> listOf("working")
        else -> emptyList()
    }
    return if (phase in phases) S.sendAsSupplement else null
}
