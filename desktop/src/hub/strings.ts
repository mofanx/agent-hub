export interface Strings {
  bypassEnabled: string;
  bypassDisabled: string;
  slashHelpTitle: string;
  slashHelpHelp: string;
  slashHelpStop: string;
  slashHelpBypass: string;
  slashHelpMode: string;
  slashHelpModel: string;
  slashHelpNew: string;
  newChatDoneFmt: string;
  unknownCommandHint: string;
  connectError: string;
  sendStatusPending: string;
  sendStatusSending: string;
  uploadProgress: string;
  uploadFailed: string;
  attachmentUpgrade: string;
  sendStatusSent: string;
  sendStatusUncertain: string;
  sendStatusFailed: string;
  sendStatusDismissed: string;
  sendUncertainHint: string;
  sendAttachmentUncertainHint: string;
  dismissUncertainConfirm: string;
  dismissOutgoing: string;
  checkOutgoing: string;
  recoveryInProgress: string;
  recoveryFailedRetry: string;
  attachmentOffline: string;
  draftStorageFailed: string;
  attachmentLimitsFmt: string;
  outboxFull: string;
  offlineUnsupported: string;
  outboxUnavailable: string;
  outboxStorageFailed: string;
  outboxCorrupt: string;
  outboxAttachmentNamesFmt: string;
  sendErrorContext: string;
  sendErrorExpired: string;
  outboxRecordsFmt: string;
  outboxUnknownProfile: string;
  outboxUnknownScope: string;
  outboxOtherConnection: string;
  outboxCopyFailed: string;
  outboxRemoveConfirm: string;
  attentionUnavailable: string;
  agentDisconnected: string;
  connReconnecting: string;
  recoveryFailed: string;
  outboxPendingFmt: string;
  attentionEntryFmt: string;
  notConnected: string;
  connected: string;
  manualReconnect: string;
  errorBoundaryTitle: string;
  errorBoundaryDescription: string;
  reloadApp: string;
  globalErrorNoticeFmt: string;
  trayShow: string;
  trayHide: string;
  trayQuit: string;
  permissionRequest: string;
  modelSwitched: string;
  modelUnknown: string;
  modelListError: string;
  modelSwitchError: string;
  copy: string;
  selectText: string;
  quoting: string;
  expandMessageBody: string;
  collapseMessageBody: string;
  copied: string;
  modelListTitle: string;
  modelCurrentLabel: string;
  modelNoResults: string;
  modelClearFilters: string;
  modelFilterHint: string;
  modelSessionConfig: string;
  modelRecentLabel: string;
  configApply: string;
  sessionOptionMode: string;
  sessionOptionThinking: string;
  sessionOptionSpeed: string;
  tokenInput: string;
  tokenOutput: string;
  tokenCached: string;
  tokenCachedWrite: string;
  tokenThought: string;
  tokenTotal: string;
  context: string;
  contextMax: string;
  contextPressureLabel: string;
  contextPressureUnknown: string;
  contextPressureHighestFmt: string;
  contextPressureHeuristic: string;
  contextPressureWarn: string;
  contextPressureCritical: string;
  compactionInProgress: string;
  compactionInferred: string;
  compactionBoundaryCompleted: string;
  compactionBoundaryFailed: string;
  compactionBoundaryCancelled: string;
  quotaDaily: string;
  quotaWeekly: string;
  modeCurrent: string;
  chatPlaceholder: string;
  roomPlaceholder: string;
  roomFlowPlaceholder: string;
  searchPlaceholder: string;
  close: string;
  permissionRequestLabel: string;
  elicitationRequestLabel: string;
  errorLabel: string;
  thoughtProcess: string;
  plan: string;
  processSteps: string;
  /** 房间时间线过程卡：@%s · N 步 */
  processCardFmt: string;
  processRunning: string;
  processLoading: string;
  processUnavailable: string;
  processEmpty: string;
  processToolCallUnsupported: string;
  taskWaitingDispatch: string;
  /** 派发卡：已派发 %s 个子任务 */
  dispatchCardFmt: string;
  viewProcess: string;
  toolStatusPending: string;
  toolStatusInProgress: string;
  toolStatusCompleted: string;
  toolStatusFailed: string;
  toolStatusCancelled: string;
  finalSummary: string;
  summaryCompleted: string;
  summaryAdopted: string;
  summaryVerified: string;
  verificationBy: string;
  verificationStatusLabel: string;
  verificationStatusUnverified: string;
  verificationStatusMemberPass: string;
  verificationStatusMemberNonpass: string;
  automaticCheckLabel: string;
  automaticCheckNotRun: string;
  automaticCheckExitedZero: string;
  automaticCheckExitedNonzero: string;
  automaticCheckBlocked: string;
  automaticCheckTimedOut: string;
  automaticCheckSnapshot: string;
  automaticCheckTruncated: string;
  memberReportedLabel: string;
  backendRunsLabel: string;
  backendRunCompleted: string;
  backendRunFailed: string;
  backendExitUnknown: string;
  backendClaimMatchLabel: string;
  backendVerificationCall: string;
  snapshotCurrentTrue: string;
  snapshotCurrentFalse: string;
  presetCheckRequested: string;
  checkUnapproved: string;
  checkCommandMismatch: string;
  backendStatusMissingCommand: string;
  backendStatusMissingExit: string;
  backendStatusNoRun: string;
  backendStatusUnknownExit: string;
  backendStatusMismatch: string;
  flowAwaitingInput: string;
  flowAcceptanceTitle: string;
  flowAcceptanceCaution: string;
  clarificationPending: string;
  clarificationReply: string;
  clarificationReplying: string;
  clarificationSupplementHint: string;
  composeSupplementHint: string;
  flowStartsNewHint: string;
  deliverableEvidence: string;
  evidenceSummaryLabel: string;
  evidenceCommandLabel: string;
  evidenceExitCodeLabel: string;
  verificationCommandLabel: string;
  verificationExitCodeSuffix: string;
  evidenceBaselineLabel: string;
  evidenceDiffLabel: string;
  evidenceStdoutLabel: string;
  evidenceStderrLabel: string;
  evidenceReproStepsLabel: string;
  dependsOnLabel: string;
  retryBadge: string;
  retryAction: string;
  helpBadgeUser: string;
  helpBadgeMember: string;
  waitingHelpHint: string;
  helpRequestUser: string;
  helpRequestMember: string;
  copyPathHint: string;
  copySummaryHint: string;
  approvalNotificationFmt: string;
  elicitationNotificationFmt: string;
  cmdContinue: string;
  cmdSummarize: string;
  cmdRunTests: string;
  resumeFailed: string;
  quoteHeaderFmt: string;
  imageMessage: string;
  roomModelHint: string;
  memberNotFoundFmt: string;
  modelSwitchedForFmt: string;
  deleteFailedFmt: string;
  clearFailedFmt: string;
  renameFailedFmt: string;
  statusOnline: string;
  statusOffline: string;
  statusBusy: string;
  statusPinned: string;
  statusArchived: string;
  groupByNone: string;
  groupByAgent: string;
  groupByCwd: string;
  groupByMode: string;
  modeMention: string;
  modeConductor: string;
  modeRoundRobin: string;
  modeParallel: string;
  modePipeline: string;
  modeDebate: string;
  modeAuto: string;
  searchChipFmt: string;
  groupByChipFmt: string;
  archivedChipFmt: string;
  totalCountFmt: string;
  systemAuthor: string;
  batchDeleteConfirmFmt: string;
  expandSidebar: string;
  scheduledTasks: string;
  settings: string;
  backHome: string;
  collapseSidebar: string;
  searchAllPlaceholder: string;
  selectAll: string;
  invertSelection: string;
  selectedCountFmt: string;
  deleteLabel: string;
  exitLabel: string;
  sessionsLabel: string;
  filterTitle: string;
  newSessionTitle: string;
  noSessions: string;
  roomsLabel: string;
  newRoomTitle: string;
  noRooms: string;
  exitBatch: string;
  batchManage: string;
  refreshTitle: string;
  themeTitleFmt: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;
  clickToConfigHub: string;
  noSavedHubs: string;
  noAgentSources: string;
  noRolesYet: string;
  manageHubsTitle: string;
  disconnectCurrent: string;
  busyTag: string;
  pinTitle: string;
  unpinTitle: string;
  renameTitle: string;
  cloneTitle: string;
  archiveTitle: string;
  unarchiveTitle: string;
  archivedGroupFmt: string;
  dateToday: string;
  dateYesterday: string;
  resumeTitle: string;
  editRoomTitle: string;
  copySuffixFmt: string;
  noResults: string;
  sessionsCountFmt: string;
  roomsCountFmt: string;
  historyCountFmt: string;
  groupBySection: string;
  statusSectionLabel: string;
  cwdSection: string;
  modeSection: string;
  sessionFilterPlaceholder: string;
  roomFilterPlaceholder: string;
  resetLabel: string;
  nameLabel: string;
  connectionLabel: string;
  pleaseSelect: string;
  localTag: string;
  roleLabel: string;
  optionalLabel: string;
  builtinTag: string;
  cancelLabel: string;
  createLabel: string;
  hubTagline: string;
  editHubConfig: string;
  addConnectHub: string;
  hubNamePlaceholder: string;
  hubAddressLabel: string;
  hubAddressPlaceholder: string;
  cancelEdit: string;
  connectingLabel: string;
  saveAndConnect: string;
  addAndConnect: string;
  savedHubs: string;
  remoteWss: string;
  lanLabel: string;
  editTitle: string;
  connectTitle: string;
  rmMentionLabel: string;
  rmMentionDesc: string;
  rmConductorLabel: string;
  rmConductorDesc: string;
  rmRoundrobinLabel: string;
  rmRoundrobinDesc: string;
  rmParallelLabel: string;
  rmParallelDesc: string;
  rmPipelineLabel: string;
  rmPipelineDesc: string;
  rmDebateLabel: string;
  rmDebateDesc: string;
  rmAutoLabel: string;
  rmAutoDesc: string;
  advancedSectionLabel: string;
  advancedModePlaceholder: string;
  resourceSectionLabel: string;
  resourceDefaultsHint: string;
  maxConcurrentLabel: string;
  maxAgentCallsLabel: string;
  maxFlowDurationLabel: string;
  maxRoundsLabel: string;
  relevanceFilterLabel: string;
  relevanceFilterGlobal: string;
  relevanceFilterOn: string;
  relevanceFilterOff: string;
  budgetUsageFmt: string;
  unlimitedLabel: string;
  budgetStoppedCallLimit: string;
  budgetStoppedDeadline: string;
  budgetNoticeCallLimit: string;
  budgetNoticeDeadline: string;
  slashNoticeNeedsMention: string;
  slashNoticeMemberBusy: string;
  goalNoticeNone: string;
  goalNoticeStatus: string;
  goalNoticeUpdated: string;
  goalNoticeStopped: string;
  conductorLabel: string;
  moderatorLabel: string;
  firstSpeakerLabel: string;
  summarizerLabel: string;
  judgeLabel: string;
  pipelineOrderLabel: string;
  proSideLabel: string;
  conSideLabel: string;
  roundsLabel: string;
  pickMembersLabel: string;
  defaultRoleLabel: string;
  saveLabel: string;
  greetingLate: string;
  greetingMorning: string;
  greetingAfternoon: string;
  greetingEvening: string;
  connectedToFmt: string;
  homePickHint: string;
  newSessionDesc: string;
  newRoomDesc: string;
  agentSources: string;
  agentSourcesDesc: string;
  refreshStatus: string;
  refreshStatusDesc: string;
  recentSessions: string;
  shortcutSearch: string;
  shortcutNewSession: string;
  shortcutChatSearch: string;
  shortcutBackHome: string;
  pickFileTitle: string;
  searchFilesPlaceholder: string;
  rootDirLabel: string;
  loadingDots: string;
  noMatchFiles: string;
  dirEmpty: string;
  hintSelect: string;
  hintConfirm: string;
  hintClose: string;
  hintBack: string;
  loadFailedFmt: string;
  readFailedFmt: string;
  confirmDeleteFileFmt: string;
  confirmDeleteNamedFmt: string;
  confirmClearLogs: string;
  renameToPrompt: string;
  projectFiles: string;
  goUpLabel: string;
  enterLabel: string;
  previewLabel: string;
  downloadLabel: string;
  quoteToInput: string;
  settingsTitle: string;
  generalTab: string;
  rolesTab: string;
  disconnectLabel: string;
  themeSection: string;
  themeDesc: string;
  langSection: string;
  langDesc: string;
  sendKeySection: string;
  sendKeyDesc: string;
  sendKeyEnter: string;
  sendKeyCtrlEnter: string;
  bypassSection: string;
  bypassDesc: string;
  onLabel: string;
  offLabel: string;
  aboutSection: string;
  aboutDescFmt: string;
  openRepo: string;
  addAgentSource: string;
  shareConnectTitle: string;
  shareConnectHint: string;
  lanCardTitle: string;
  gatewayCardTitle: string;
  gatewayNotReady: string;
  copyUriLabel: string;
  remoteBackendTitle: string;
  remoteBackendHint: string;
  genJoinCmd: string;
  joinCmdReady: string;
  connectInfoError: string;
  lanLocalOnly: string;
  lanLoopbackHint: string;
  memoriesTitle: string;
  memoryDeleteTitle: string;
  taskEventWake: string;
  pasteUriLabel: string;
  invalidConnectUri: string;
  connectFailHint: string;
  lastSeenFmt: string;
  typeLabel: string;
  localStartLabel: string;
  noLabel: string;
  yesLabel: string;
  startFailed: string;
  localLaunch: string;
  startFailedFmt: string;
  tokenLabel: string;
  gatewayTokenLabel: string;
  gatewayTokenPlaceholder: string;
  gwConfigSection: string;
  gwConfigDesc: string;
  gwServiceUrl: string;
  gwServiceToken: string;
  gwServiceTokenPlaceholder: string;
  gwConfigApply: string;
  gwConfigOk: string;
  gwConfigFail: string;
  gwConfigOkReused: string;
  gwConfigOkNew: string;
  gwModeLabel: string;
  gwModeReuse: string;
  gwModeNew: string;
  gwModeReuseDesc: string;
  gwModeNewDesc: string;
  tokenValueFmt: string;
  copyToken: string;
  qrCodeAlt: string;
  addRole: string;
  personaLabel: string;
  builtinBadge: string;
  defaultCwdFmt: string;
  schedDailyFmt: string;
  schedIntervalFmt: string;
  schedOnceFmt: string;
  scheduledTasksTitle: string;
  taskLogsTitle: string;
  backLabel: string;
  noTasksHint: string;
  enabledLabel: string;
  disabledLabel: string;
  targetRowFmt: string;
  scheduleRowFmt: string;
  messageRowFmt: string;
  nextRunFmt: string;
  lastRunFmt: string;
  errorRowFmt: string;
  createTask: string;
  editTask: string;
  clearLogsTitle: string;
  noLogs: string;
  taskNamePlaceholder: string;
  targetTypeLabel: string;
  sessionSingleLabel: string;
  targetLabel: string;
  messageContentLabel: string;
  messagePlaceholder: string;
  scheduleModeLabel: string;
  simpleModeLabel: string;
  cronModeLabel: string;
  repeatLabel: string;
  dailyOpt: string;
  intervalOpt: string;
  onceOpt: string;
  timeLabel: string;
  intervalMinLabel: string;
  runAtLabel: string;
  cronExprLabel: string;
  cronPlaceholder: string;
  cronSyntaxTitle: string;
  cronHelpTitle: string;
  cronFormatLine: string;
  cronFieldMin: string;
  cronFieldHour: string;
  cronFieldDay: string;
  cronFieldMonth: string;
  cronFieldWeek: string;
  cronSundayLabel: string;
  cronSupportPrefix: string;
  cronAny: string;
  cronStep: string;
  cronRange: string;
  cronList: string;
  cronExamplesTitle: string;
  cronExDaily9: string;
  cronExWeekday9: string;
  cronExEvery30m: string;
  cronExEvery2h: string;
  cronExDaily9And18: string;
  cronExSunday0: string;
  cronExMonthly1st: string;
  cronExFirstMonday: string;
  chatFallback: string;
  ifcPendingApproval: string;
  modeSelfLabel: string;
  modeDecidingLabel: string;
  prevMatchTitle: string;
  nextMatchTitle: string;
  closeEscTitle: string;
  searchChatTitle: string;
  filesPanelTitle: string;
  contextPanelTitle: string;
  exportTitle: string;
  exportJsonlHint: string;
  exportAttachmentNote: string;
  exportScopeSession: string;
  exportScopeRoom: string;
  exportIncludeLegend: string;
  exportIncludeThought: string;
  exportIncludeTool: string;
  exportIncludeProcess: string;
  exportIncludeSystem: string;
  exportProgressFmt: string;
  exportFailedFmt: string;
  exportStart: string;
  exportingLabel: string;
  exportCancelling: string;
  switchModelTitle: string;
  memberModelsLabel: string;
  modelFallback: string;
  loadMoreHistory: string;
  loadEarlierHistory: string;
  showMoreTasks: string;
  backToBottom: string;
  helpAskFmt: string;
  helpNeededFallback: string;
  helpBannerHint: string;
  answerLabel: string;
  replyHelpFmt: string;
  cancelReplyTitle: string;
  quoteLineFmt: string;
  cancelQuoteTitle: string;
  commandsGroupLabel: string;
  sendMergeTitleFmt: string;
  sendQueueTitleFmt: string;
  scopeOnce: string;
  scopeTask: string;
  scopeAlways: string;
  decisionRevoke: string;
  decisionAlwaysTool: string;
  decisionAlwaysSession: string;
  decisionAllowTask: string;
  presenceOnline: string;
  presenceGenerating: string;
  presenceOffline: string;
  personaCardOption: string;
  personaFieldPersona: string;
  personaFieldTone: string;
  personaFieldBoundaries: string;
  personaFieldExamples: string;
  aliasCountFmt: string;
  topicsOpenLabel: string;
  topicsResolvedFmt: string;
  topicOpenTag: string;
  topicResolvedTag: string;
  topicResolveLabel: string;
  attachRejectedFmt: string;
  originLocal: string;
  originRemote: string;
  followUpQueuedHint: string;
  stopGenerateTitle: string;
  sendTitleFmt: string;
  saveAsCommand: string;
  quickCommandsTitle: string;
  pickFileRefTitle: string;
  addImageTitle: string;
  flowCountFmt: string;
  blackboardCountFmt: string;
  artifactCountFmt: string;
  eventCountFmt: string;
  closePanelTitle: string;
  binaryFileLabel: string;
  meLabel: string;
  answeredFmt: string;
  multiValuePlaceholder: string;
  selectOptionParen: string;
  submittedLabel: string;
  declinedStatus: string;
  cancelledStatus: string;
  submittingLabel: string;
  submitLabel: string;
  declineLabel: string;
  noBoardEntries: string;
  confirmClearBoard: string;
  confirmDeleteBoard: string;
  blackboardLabel: string;
  clearLabel: string;
  boardSummaryTitle: string;
  quoteLabel: string;
  flowTitleConductor: string;
  flowTitleDefault: string;
  phasePlanning: string;
  phaseWorking: string;
  phaseReviewing: string;
  phaseSummarizing: string;
  phaseAwaitingRetry: string;
  phaseDone: string;
  supplementLabel: string;
  collapseToggleTitle: string;
  progressFmt: string;
  failedSuffixFmt: string;
  abortFlowTitle: string;
  confirmAbortFlow: string;
  abortLabel: string;
  phaseCancelled: string;
  elapsedSecFmt: string;
  elapsedMinFmt: string;
  elapsedHourFmt: string;
  flowElapsedFmt: string;
  flowInterruptedRetry: string;
  flowStripLocate: string;
  flowStripExpand: string;
  flowWaitingUser: string;
  flowWaitingTitle: string;
  flowWaitingQuestionLabel: string;
  flowWaitingWaitForFmt: string;
  flowWaitingRequesterFmt: string;
  flowWaitingTargetFmt: string;
  flowWaitingNextActionsLabel: string;
  flowWaitingKindUserClarification: string;
  flowWaitingKindHelpUser: string;
  flowWaitingKindPeerHelp: string;
  flowWaitingKindMemberBusy: string;
  flowWaitingKindUserRetry: string;
  flowWaitingKindBudget: string;
  flowWaitingKindConductorBusy: string;
  flowWaitingActionAnswer: string;
  flowWaitingActionWait: string;
  flowWaitingActionStop: string;
  flowWaitingActionRetry: string;
  flowWaitingActionReassign: string;
  flowMatrixTitle: string;
  flowMatrixSummaryFmt: string;
  flowMatrixSatisfied: string;
  flowMatrixFailed: string;
  flowMatrixUnverified: string;
  flowMatrixNoEvidence: string;
  flowMatrixExitFmt: string;
  retryAllFailed: string;
  flowCardPendingFmt: string;
  previewFailedFmt: string;
  downloadFailedFmt: string;
  confirmDeleteArtifactsFmt: string;
  confirmClearArtifacts: string;
  confirmDeleteArtifactFmt: string;
  manageLabel: string;
  deleteSelected: string;
  doneLabel: string;
  itemsCountFmt: string;
  noArtifacts: string;
  artifactsLabel: string;
  confirmDeleteEventsFmt: string;
  allLabel: string;
  confirmClearEventsFmt: string;
  confirmDeleteEventFmt: string;
  clearEventTypeTitle: string;
  clearAllEvents: string;
  clearOnlyFmt: string;
  bracketNameFmt: string;
  noEvents: string;
  eventsLabel: string;
  eventActionDelete: string;
  eventActionRename: string;
  eventActionCommand: string;
  eventActionTest: string;
  eventActionAdd: string;
  eventActionModify: string;
  eventActionDefault: string;
  copiedPathFmt: string;
  customOpt: string;
  quotaToday: string;
  quotaWeek: string;
  backendQuotaFmt: string;
  quotaResetFmt: string;
  missionSection: string;
  missionOwnerLabel: string;
  backToMission: string;
  missionNavUnavailable: string;
  missionNavAnchorMissing: string;
  missionNavMissingFlow: string;
  missionFlowSection: string;
  missionReworkFrom: string;
  missionNavNoFlow: string;
  missionNavRetry: string;
  missionSnapshotTag: string;
  missionShowAll: string;
  missionLocate: string;
  missionExecSummary: string;
  missionRoomPending: string;
  missionRoom: string;
  missionOwner: string;
  missionOwnerAuto: string;
  missionGoal: string;
  missionGoalTurnFmt: string;
  missionExecutionModes: Record<string, string>;
  missionNativeStatuses: Record<string, string> & { active: string; complete: string; cleared: string; unknown: string };
  missionNativeReasons: Record<string, string>;
  missionCriteria: string;
  missionScope: string;
  missionConstraints: string;
  missionStart: string;
  missionStop: string;
  missionStartConfirm: string;
  missionStopConfirm: string;
  missionEmpty: string;
  missionNoRoom: string;
  missionCreateRoom: string;
  missionRiskNotice: string;
  missionViewRoom: string;
  missionHistory: string;
  missionAwaitingHint: string;
  missionStatusDraft: string;
  missionStatusRunning: string;
  missionStatusAwaitingAcceptance: string;
  missionStatusFailed: string;
  missionStatusClosed: string;
  missionReason: string;
  missionReasonAwaitingInput: string;
  missionReasonAwaitingRetry: string;
  missionReasonDispatchFailed: string;
  missionReasonDispatchEmpty: string;
  missionReasonTurnError: string;
  missionReasonFlowTasksFailed: string;
  missionReasonUserStopped: string;
  missionReasonFlowLost: string;
  missionReasonFlowCancelled: string;
  missionReasonInterruptedRestart: string;
  missionReasonClosedForRework: string;
  missionDrivenTag: string;
  missionOpenTitle: string;
  missionAutoCard: string;
  missionAutoCreating: string;
  missionAutoStarted: string;
  missionAutoFailed: string;
  missionCriteriaShort: string;
  missionFilterAll: string;
  missionFilterActive: string;
  missionFilterAcceptance: string;
  missionFilterClosed: string;
  missionNew: string;
  missionDraftRoomActive: string;
  missionExpand: string;
  missionCollapse: string;
  missionAlreadyExists: string;
  missionCleanupTitle: string;
  missionClose: string;
  missionCloseAll: string;
  missionCloseAllConfirm: string;
  promoteToMission: string;
  promoteDraftPrompt: string;
  promoteBoundExisting: string;
  missionDelete: string;
  missionDeleteConfirm: string;
  missionDeleteActiveHint: string;
  missionDeleteBlocked: string;
  missionFieldOutput: string;
  missionFieldDiff: string;
  missionFieldBaseline: string;
  missionFieldReproSteps: string;
  missionFieldCommand: string;
  missionFieldExitCode: string;
  missionFieldStdout: string;
  missionFieldStderr: string;
  missionFieldArtifacts: string;
  missionFieldVerdict: string;
  missionFieldEvidence: string;
  missionFieldSummary: string;
  missionFieldStatus: string;
  missionAutoRetryCount: string;
  missionReworkReason: string;
  missionFrozenContract: string;
  missionScheduleDraftOnly: string;
  missionTimeLabel: string;
  missionDraftClose: string;
  missionDraftPending: string;
  missionDraftGuideFmt: string;
  missionAcceptedNote: string;
  taskTemplateLocked: string;
  taskTemplateRebuild: string;
  taskTemplateDraftOnly: string;
  missionReviewPass: string;
  missionReviewFail: string;
  missionReviewUnverified: string;
  missionRework: string;
  missionReworkNote: string;
  missionSupplement: string;
  missionSupplementHint: string;
  missionAnchorProgress: string;
  more: string;
  missionReworkChipWrong: string;
  missionReworkChipMissing: string;
  missionReworkChipOfftrack: string;
  missionEditContract: string;
  missionNotProvided: string;
  missionSelfReport: string;
  missionPeerReview: string;
  missionIsolatedCheck: string;
  missionExitZero: string;
  missionSnapshotStale: string;
  missionOutput: string;
  missionEvidenceDetail: string;
  missionCheckExitedZero: string;
  missionCheckExitedNonzero: string;
  missionCheckBlocked: string;
  missionCheckTimedOut: string;
  missionCheckNotRun: string;
  decisionSection: string;
  decisionFrom: string;
  decisionWaitingFmt: string;
  decisionLocate: string;
  decisionRedacted: string;
  connTag: string;
  missionAutoRetries: string;
  missionAutoRetriesHint: string;
  missionAutoStart: string;
  missionAutoStartConfirm: string;
  missionSchedule: string;
  missionScheduleSave: string;
  missionRetry: string;
}

const zh: Strings = {
  bypassEnabled: "已开启审批自动通过",
  bypassDisabled: "已关闭审批自动通过",
  slashHelpTitle: "可用指令：",
  slashHelpHelp: "/help — 显示帮助",
  slashHelpStop: "/stop — 停止当前生成",
  slashHelpBypass: "/bypass [on|off] — 切换审批自动通过",
  slashHelpMode: "/mode <accept-edits|ask|plan|bypass|smart|autonomous> [@成员|backend] — 切换会话模式",
  slashHelpModel: "/model [模型] [@成员] — 切换模型",
  slashHelpNew: "/new — 新建对话/群聊并重置上下文（旧的自动归档）",
  newChatDoneFmt: "已切换到新会话 %s，原会话已归档",
  unknownCommandHint: "未知指令，输入 /help 查看可用指令",
  connectError: "连接失败",
  sendStatusPending: "待发送",
  sendStatusSending: "发送中",
  uploadProgress: "正在上传附件",
  uploadFailed: "附件上传失败，消息未发送",
  attachmentUpgrade: "当前 Hub 不支持分片上传，请升级 Hub 或改发小文件。",
  sendStatusSent: "Hub 已接收（不代表任务成功）",
  sendStatusUncertain: "结果待确认",
  sendStatusFailed: "发送失败",
  sendStatusDismissed: "已移除送达记录",
  sendUncertainHint: "不确定是否送达，点此重发",
  sendAttachmentUncertainHint: "附件送达不确定，先核对再重发",
  dismissUncertainConfirm: "移除本机送达记录不会撤销可能已执行的任务，确定移除？",
  dismissOutgoing: "移除",
  checkOutgoing: "检查状态",
  recoveryInProgress: "正在恢复连接状态…",
  recoveryFailedRetry: "恢复失败，重试恢复",
  attachmentOffline: "附件消息离线不可用，请连接后发送",
  draftStorageFailed: "草稿保存失败，发送前请复制备份",
  attachmentLimitsFmt: "最多 %count 个附件，单个 ≤%file MiB，合计 ≤%total MiB",
  outboxFull: "待发送队列已满，请先清理或缩短消息",
  offlineUnsupported: "当前 Hub 不支持离线自动送达",
  outboxUnavailable: "送达服务不可用",
  outboxStorageFailed: "送达记录保存失败",
  outboxCorrupt: "本地消息记录出错，自动发送已暂停",
  outboxAttachmentNamesFmt: "原附件：%s（仅核对送达，重启后需重新选择附件）",
  sendErrorContext: "执行上下文已变化，请确认后作为新消息发送",
  sendErrorExpired: "超出自动发送时限，请确认",
  outboxRecordsFmt: "送达记录（%d）",
  outboxUnknownProfile: "未知连接",
  outboxUnknownScope: "未知范围",
  outboxOtherConnection: "原连接记录，不会发送到当前 Hub",
  outboxCopyFailed: "复制失败",
  outboxRemoveConfirm: "本机移除不会撤销已执行的操作，确定移除？",
  attentionUnavailable: "目标暂不可用",
  agentDisconnected: "连接已断开",
  connReconnecting: "连接已断开，重连中",
  recoveryFailed: "状态恢复未完成，消息暂不自动发送，请重新连接后确认",
  outboxPendingFmt: "%d 条待发送",
  attentionEntryFmt: "待你处理 %d",
  notConnected: "未连接",
  connected: "已连接",
  manualReconnect: "手动重连",
  errorBoundaryTitle: "界面出现异常",
  errorBoundaryDescription: "界面渲染时发生未预期错误。你可以重试当前界面，或重新加载应用。",
  reloadApp: "重新加载",
  globalErrorNoticeFmt: "发生未处理错误：%s",
  trayShow: "显示窗口",
  trayHide: "隐藏窗口",
  trayQuit: "退出",
  permissionRequest: "工具调用",
  modelSwitched: "已切换到 %s（%s）",
  modelUnknown: "未知模型: %s",
  modelListError: "获取模型列表失败: %s",
  modelSwitchError: "模型切换未完成，请刷新当前模型后重试：%s",
  copy: "复制",
  selectText: "选取文字",
  quoting: "引用",
  expandMessageBody: "展开全文",
  collapseMessageBody: "收起",
  copied: "已复制",
  modelListTitle: "可选模型",
  modelCurrentLabel: "当前",
  modelNoResults: "没有匹配的模型",
  modelClearFilters: "清除筛选",
  modelFilterHint: "搜索模型名称、UID 或别名",
  modelSessionConfig: "用量与会话配置",
  modelRecentLabel: "最近使用",
  configApply: "应用",
  sessionOptionMode: "模式",
  sessionOptionThinking: "思考档位",
  sessionOptionSpeed: "速度",
  tokenInput: "输入",
  tokenOutput: "输出",
  tokenCached: "缓存",
  tokenCachedWrite: "写缓存",
  tokenThought: "思考",
  tokenTotal: "总计",
  context: "上下文",
  contextMax: "上限",
  contextPressureLabel: "上下文压力",
  contextPressureUnknown: "未知",
  contextPressureHighestFmt: "上下文压力最高 %s：%s",
  contextPressureHeuristic: "Hub 启发式，非后端阈值",
  contextPressureWarn: "接近上限（Hub 启发式）",
  contextPressureCritical: "压力很高（Hub 启发式）",
  compactionInProgress: "正在压缩上下文…",
  compactionInferred: "可能发生过上下文压缩（推断）",
  compactionBoundaryCompleted: "上下文压缩完成",
  compactionBoundaryFailed: "上下文压缩失败",
  compactionBoundaryCancelled: "上下文压缩已取消",
  quotaDaily: "日已用 %s%",
  quotaWeekly: "周已用 %s%",
  modeCurrent: "当前：%s",
  chatPlaceholder: "给 AI 下指令…",
  roomPlaceholder: "群聊消息，@名字 指定成员",
  roomFlowPlaceholder: "流程进行中：发送并入补充；答复求助请点上方「答复」，输入“取消”中止",
  searchPlaceholder: "搜索聊天内容…",
  close: "关闭",
  permissionRequestLabel: "审批请求",
  elicitationRequestLabel: "输入请求",
  errorLabel: "错误",
  thoughtProcess: "思考过程",
  plan: "计划",
  processSteps: "执行过程（%s 步）",
  processCardFmt: "@%s · 执行过程（%s 步）",
  processRunning: "进行中…",
  processLoading: "加载过程…",
  processUnavailable: "过程不可用（会话已失效或 Hub 不支持）",
  processEmpty: "暂无过程记录",
  processToolCallUnsupported: "此后端不支持工具过程上报",
  taskWaitingDispatch: "等待派发",
  dispatchCardFmt: "已派发 %s 个子任务",
  viewProcess: "查看过程",
  toolStatusPending: "排队中",
  toolStatusInProgress: "进行中",
  toolStatusCompleted: "已完成",
  toolStatusFailed: "失败",
  toolStatusCancelled: "已取消",
  finalSummary: "最终总结",
  summaryCompleted: "%s/%s 任务已完成",
  summaryAdopted: "已采纳 %s 条用户补充",
  summaryVerified: "已记录 %s 条独立验证",
  verificationBy: "成员验证 @%s：",
  verificationStatusLabel: "验证：",
  verificationStatusUnverified: "尚未验证",
  verificationStatusMemberPass: "成员判断通过",
  verificationStatusMemberNonpass: "成员未确认通过",
  automaticCheckLabel: "自动检查：",
  automaticCheckNotRun: "未运行",
  automaticCheckExitedZero: "隔离检查：退出码 0（不代表验收通过）",
  automaticCheckExitedNonzero: "隔离检查：退出码 %s",
  automaticCheckBlocked: "隔离检查受阻",
  automaticCheckTimedOut: "隔离检查超时",
  automaticCheckSnapshot: "源码快照 %s",
  automaticCheckTruncated: "输出已截断",
  memberReportedLabel: "成员自报",
  backendRunsLabel: "后端工具回传（未独立复核）",
  backendRunCompleted: "完成",
  backendRunFailed: "失败",
  backendExitUnknown: "退出码未知",
  backendClaimMatchLabel: "命令/退出码与成员报告匹配",
  backendVerificationCall: "后端调用：%s（仅命令/退出码/可用输出字段匹配）",
  snapshotCurrentTrue: "与当前工作区快照一致",
  snapshotCurrentFalse: "仅对应历史快照：当前工作区已变化或无法核对，不能证明当前版本通过",
  presetCheckRequested: "请求的预设检查 ID：%s",
  checkUnapproved: "未配置或未批准此检查 ID",
  checkCommandMismatch: "成员命令与预设检查不一致",
  backendStatusMissingCommand: "成员未提供验证命令",
  backendStatusMissingExit: "成员未提供退出码",
  backendStatusNoRun: "没有完成的后端工具记录",
  backendStatusUnknownExit: "后端未提供结构化退出码",
  backendStatusMismatch: "后端命令、退出码或输出与成员报告不一致",
  flowAwaitingInput: "待确认",
  flowAcceptanceTitle: "验收标准",
  flowAcceptanceCaution: "任务完成数不代表验收通过；请核对下方证据。",
  clarificationPending: "指挥家需要你确认以下问题后再派工（点「答复」可自由填写其他方案）：",
  clarificationReply: "答复",
  clarificationReplying: "答复指挥家的确认问题",
  clarificationSupplementHint: "直接发送并入补充",
  composeSupplementHint: "普通新消息将补充到当前流程",
  flowStartsNewHint: "此阶段普通新消息会结束当前流程并开启新一轮",
  deliverableEvidence: "交付证据",
  evidenceSummaryLabel: "结论：",
  evidenceCommandLabel: "命令：",
  evidenceExitCodeLabel: "退出码：",
  verificationCommandLabel: "验证命令：",
  verificationExitCodeSuffix: "（退出码：%s）",
  evidenceBaselineLabel: "修改前：",
  evidenceDiffLabel: "差异：",
  evidenceStdoutLabel: "标准输出：",
  evidenceStderrLabel: "错误输出：",
  evidenceReproStepsLabel: "复现步骤：",
  dependsOnLabel: "依赖：",
  retryBadge: "重试 %s",
  retryAction: "重试",
  helpBadgeUser: "向你求助",
  helpBadgeMember: "求助 @%s",
  waitingHelpHint: "等待求助回复",
  helpRequestUser: "🆘 求助你：",
  helpRequestMember: "🆘 求助 @%s：",
  copyPathHint: "点击复制路径：%s",
  copySummaryHint: "点击复制摘要",
  approvalNotificationFmt: "审批请求 · %s",
  elicitationNotificationFmt: "输入请求 · %s",
  cmdContinue: "继续",
  cmdSummarize: "总结目前的进展，列出下一步计划",
  cmdRunTests: "运行项目的测试并修复所有失败",
  resumeFailed: "恢复失败：agent 不支持或会话已失效",
  quoteHeaderFmt: "（引用 %s 的消息：\"%s\"）",
  imageMessage: "（图片）",
  roomModelHint: "群聊中切换模型请指定成员：/model @成员名 模型名",
  memberNotFoundFmt: "未找到成员 @%s",
  modelSwitchedForFmt: "@%s 模型已切换为 %s",
  deleteFailedFmt: "删除失败：%s",
  clearFailedFmt: "清空失败：%s",
  renameFailedFmt: "重命名失败：%s",
  statusOnline: "在线",
  statusOffline: "离线",
  statusBusy: "忙碌",
  statusPinned: "置顶",
  statusArchived: "归档",
  groupByNone: "不分组",
  groupByAgent: "按 Agent",
  groupByCwd: "按目录",
  groupByMode: "按模式",
  modeMention: "普通群",
  modeConductor: "指挥家",
  modeRoundRobin: "轮询",
  modeParallel: "并行",
  modePipeline: "流水线",
  modeDebate: "辩论",
  modeAuto: "自动",
  searchChipFmt: "搜索: %s",
  groupByChipFmt: "分组: %s",
  archivedChipFmt: "归档 (%s)",
  totalCountFmt: "共 %s 条",
  systemAuthor: "系统",
  batchDeleteConfirmFmt: "确认删除选中的 %s 个会话和 %s 个群？此操作不可撤销。",
  expandSidebar: "展开侧栏",
  scheduledTasks: "定时任务",
  settings: "设置",
  backHome: "返回首页",
  collapseSidebar: "收起侧栏",
  searchAllPlaceholder: "搜索会话、群聊、消息…",
  selectAll: "全选",
  invertSelection: "反选",
  selectedCountFmt: "已选 %s",
  deleteLabel: "删除",
  exitLabel: "退出",
  sessionsLabel: "会话",
  filterTitle: "筛选",
  newSessionTitle: "新建会话 (Ctrl+N)",
  noSessions: "暂无会话",
  roomsLabel: "群聊",
  newRoomTitle: "新建群聊",
  noRooms: "暂无群聊",
  exitBatch: "退出批量管理",
  batchManage: "批量管理",
  refreshTitle: "刷新",
  themeTitleFmt: "主题：%s（点击切换）",
  themeSystem: "跟随系统",
  themeLight: "浅色",
  themeDark: "深色",
  clickToConfigHub: "点击配置 Hub",
  noSavedHubs: "暂无保存的 Hub",
  noAgentSources: "暂无 Agent 来源，请先添加本地或远程连接。",
  noRolesYet: "暂无角色，可添加一个带默认工作目录和人设的角色。",
  manageHubsTitle: "添加 / 管理 Hub",
  disconnectCurrent: "断开当前连接",
  busyTag: "执行中",
  pinTitle: "置顶",
  unpinTitle: "取消置顶",
  renameTitle: "重命名",
  cloneTitle: "克隆",
  archiveTitle: "归档",
  unarchiveTitle: "取消归档",
  archivedGroupFmt: "已归档（%s）",
  dateToday: "今天",
  dateYesterday: "昨天",
  resumeTitle: "恢复",
  editRoomTitle: "编辑群聊",
  copySuffixFmt: "%s (副本)",
  noResults: "无结果",
  sessionsCountFmt: "会话 (%s)",
  roomsCountFmt: "群聊 (%s)",
  historyCountFmt: "历史消息 (%s)",
  groupBySection: "分组",
  statusSectionLabel: "状态",
  cwdSection: "工作目录",
  modeSection: "模式",
  sessionFilterPlaceholder: "按名称、目录或 Agent 过滤…",
  roomFilterPlaceholder: "按名称、成员或模式过滤…",
  resetLabel: "重置",
  nameLabel: "名称",
  connectionLabel: "连接",
  pleaseSelect: "请选择",
  localTag: "本机",
  roleLabel: "角色",
  optionalLabel: "可选",
  builtinTag: "(内置)",
  cancelLabel: "取消",
  createLabel: "创建",
  hubTagline: "连接一个 Hub，统一调度你的所有 Agent",
  editHubConfig: "编辑 Hub 配置",
  addConnectHub: "添加 / 连接 Hub",
  hubNamePlaceholder: "例如 本机 / 公网 VPS",
  hubAddressLabel: "地址",
  hubAddressPlaceholder: "例如 localhost:8787 或 wss://hub.example.com",
  cancelEdit: "取消编辑",
  connectingLabel: "连接中…",
  saveAndConnect: "保存并连接",
  addAndConnect: "添加并连接",
  savedHubs: "已保存的 Hub",
  remoteWss: "远程 (wss)",
  lanLabel: "局域网",
  editTitle: "编辑",
  connectTitle: "连接",
  rmMentionLabel: "普通群 (@mention / 广播)",
  rmMentionDesc: "默认仅应答者回复，@成员精确点名，@all 明确广播。",
  rmConductorLabel: "指挥家（拆解派工汇总）",
  rmConductorDesc: "指挥家自动拆解任务，派发给不同成员并行执行，最后汇总结果。适合复杂任务。",
  rmRoundrobinLabel: "轮询（轮流作答）",
  rmRoundrobinDesc: "每条新问题由下一名成员回答，并非同一问题全员依次发言。",
  rmParallelLabel: "并行（集思广益 + 汇总）",
  rmParallelDesc: "选定的可用成员只读分析后汇总；忙碌成员明确跳过，不在后台补跑。",
  rmPipelineLabel: "流水线（按成员顺序串行）",
  rmPipelineDesc: "成员按指定顺序串行处理，后一个成员基于前一个的结果继续。适合多步骤流程。",
  rmDebateLabel: "辩论（正反方 + 裁判）",
  rmDebateDesc: "正方与反方交替辩论若干轮，最后由裁判给出公正总结。适合观点碰撞。",
  rmAutoLabel: "自动（由主持人选择模式）",
  rmAutoDesc: "主持人根据任务自动选择协作方式，优先调用最少必要成员。",
  advancedSectionLabel: "高级模式",
  advancedModePlaceholder: "选择高级模式…",
  resourceSectionLabel: "资源限制",
  resourceDefaultsHint: "默认不设上限。仅填写时限制本房间，不影响其他房间；调用次数不包含后端内部工具和子代理。",
  maxConcurrentLabel: "最大并发数",
  maxAgentCallsLabel: "每流程最大调用数",
  maxFlowDurationLabel: "最长流程时长（分钟）",
  maxRoundsLabel: "最大派发轮次",
  relevanceFilterLabel: "相关性过滤",
  relevanceFilterGlobal: "跟随全局",
  relevanceFilterOn: "开",
  relevanceFilterOff: "关",
  budgetUsageFmt: "成员调用 %s/%s · 并发上限 %s",
  unlimitedLabel: "不限",
  budgetStoppedCallLimit: "已达调用上限，流程已暂停",
  budgetStoppedDeadline: "已达时长上限，流程已暂停",
  budgetNoticeCallLimit: "本轮已达调用上限，已停止追加工作。请检查现有结果后继续或重新发起任务。",
  budgetNoticeDeadline: "本轮已达时长上限，已停止追加工作。请检查现有结果后继续或重新发起任务。",
  slashNoticeNeedsMention: "房间内的斜杠命令需要 @ 指定成员",
  slashNoticeMemberBusy: "@%s 忙碌中，斜杠命令未送达，请到其会话或稍后重发",
  goalNoticeNone: "当前会话没有进行中的目标工单",
  goalNoticeStatus: "目标工单状态：",
  goalNoticeUpdated: "目标工单契约已更新：",
  goalNoticeStopped: "目标工单已停止",
  conductorLabel: "指挥家",
  moderatorLabel: "主持人",
  firstSpeakerLabel: "起始发言人",
  summarizerLabel: "汇总者",
  judgeLabel: "裁判",
  pipelineOrderLabel: "执行顺序",
  proSideLabel: "正方",
  conSideLabel: "反方",
  roundsLabel: "轮数",
  pickMembersLabel: "选择成员与角色",
  defaultRoleLabel: "默认（无角色卡）",
  saveLabel: "保存",
  greetingLate: "夜深了",
  greetingMorning: "早上好",
  greetingAfternoon: "下午好",
  greetingEvening: "晚上好",
  connectedToFmt: "已连接到 %s · %s",
  homePickHint: "选择一个会话开始工作，或创建新的协作",
  newSessionDesc: "与单个 Agent 开始一对一任务",
  newRoomDesc: "多个 Agent 协作：指挥家 / 辩论 / 流水线…",
  agentSources: "Agent 来源",
  agentSourcesDesc: "管理本地与远程 Agent 连接",
  refreshStatus: "刷新状态",
  refreshStatusDesc: "同步会话、群聊与 Agent 最新状态",
  recentSessions: "最近会话",
  shortcutSearch: "搜索",
  shortcutNewSession: "新建会话",
  shortcutChatSearch: "聊天内搜索",
  shortcutBackHome: "返回首页",
  pickFileTitle: "选择文件",
  searchFilesPlaceholder: "搜索文件...",
  rootDirLabel: "根目录",
  loadingDots: "加载中...",
  noMatchFiles: "未找到匹配的文件",
  dirEmpty: "此目录为空",
  hintSelect: "↑↓ 选择",
  hintConfirm: "Enter 确认",
  hintClose: "Esc 关闭",
  hintBack: "Backspace 返回",
  loadFailedFmt: "加载失败：%s",
  readFailedFmt: "读取失败：%s",
  confirmDeleteFileFmt: "确认删除文件？\n%s",
  confirmDeleteNamedFmt: "确认删除 %s？此操作不可撤销。",
  confirmClearLogs: "确认清空全部任务日志？",
  renameToPrompt: "重命名为",
  projectFiles: "项目文件",
  goUpLabel: "返回上级",
  enterLabel: "进入",
  previewLabel: "预览",
  downloadLabel: "下载",
  quoteToInput: "引用到输入框",
  settingsTitle: "设置",
  generalTab: "通用",
  rolesTab: "角色",
  disconnectLabel: "断开连接",
  themeSection: "主题",
  themeDesc: "界面外观，默认跟随系统",
  langSection: "语言",
  langDesc: "界面语言",
  sendKeySection: "发送快捷键",
  sendKeyDesc: "发送消息的快捷键",
  sendKeyEnter: "Enter 发送",
  sendKeyCtrlEnter: "Ctrl+Enter 发送",
  bypassSection: "权限绕过",
  bypassDesc: "开启后自动审批工具调用请求",
  onLabel: "开启",
  offLabel: "关闭",
  aboutSection: "关于",
  aboutDescFmt: "Agent Hub 桌面端 · 版本 %s",
  openRepo: "打开仓库",
  addAgentSource: "＋ 添加 Agent 来源",
  shareConnectTitle: "分享连接",
  shareConnectHint: "扫码或复制链接，即可让其他设备接入本 Hub",
  lanCardTitle: "局域网直连",
  gatewayCardTitle: "远程接入 (Gateway)",
  gatewayNotReady: "暂未上报 Gateway 接入点",
  copyUriLabel: "复制链接",
  remoteBackendTitle: "远程后端接入",
  remoteBackendHint: "生成接入命令，在远程机器上执行即可挂入本 Hub",
  genJoinCmd: "生成接入命令",
  joinCmdReady: "复制后在远程机器终端执行",
  connectInfoError: "获取连接信息失败",
  lanLocalOnly: "仅本机可见",
  lanLoopbackHint: "Hub 使用 dev-token，仅监听回环——手机/局域网设备无法直连。请为 Hub 设置正式 HUB_TOKEN 后重启。",
  memoriesTitle: "长期记忆（蒸馏）",
  memoryDeleteTitle: "删除此条记忆",
  taskEventWake: "事件唤醒",
  pasteUriLabel: "粘贴接入链接",
  invalidConnectUri: "无效的接入链接（应为 agenthub://connect?u=…&t=…）",
  connectFailHint: "连接失败？可在另一台设备的「分享连接」里复制 agenthub:// 链接或扫码后粘贴到上方。",
  lastSeenFmt: "最近在线 %s",
  typeLabel: "类型",
  localStartLabel: "本地启动",
  noLabel: "否",
  yesLabel: "是",
  startFailed: "启动失败",
  localLaunch: "本地直接启动",
  startFailedFmt: "启动失败: %s",
  tokenLabel: "令牌",
  gatewayTokenLabel: "Gateway Token（公网）",
  gatewayTokenPlaceholder: "PUBLIC_TOKEN（gateway 模式填写，留空为 LAN 直连）",
  gwConfigSection: "Gateway 服务配置",
  gwConfigDesc: "填写 Gateway 服务端地址与其 Gateway Token，获取独立的接入地址与 Public Token，保存为新连接档案并自动连接；之后也可在档案列表切换。",
  gwServiceUrl: "Gateway 服务地址",
  gwServiceToken: "Gateway Token",
  gwServiceTokenPlaceholder: "GATEWAY_TOKEN",
  gwConfigApply: "获取并保存连接",
  gwConfigOk: "已获取独立地址与 Public Token，已保存为新连接档案并正在连接",
  gwConfigFail: "配置失败，请检查服务地址与 Gateway Token",
  gwConfigOkReused: "已复用已有连接，档案已更新并正在连接",
  gwConfigOkNew: "已新建连接，档案已保存并正在连接",
  gwModeLabel: "连接方式",
  gwModeReuse: "复用已有连接",
  gwModeNew: "新建连接",
  gwModeReuseDesc: "优先复用该 Gateway 上仍可用的 hub 槽位与凭证；仅当凭证变化或旧槽位不可用时自动新建",
  gwModeNewDesc: "为该 Gateway 新建 hub 槽位与凭证，旧连接将失效并被替换",
  tokenValueFmt: "令牌：%s",
  copyToken: "复制 Token",
  qrCodeAlt: "接入二维码",
  addRole: "＋ 添加角色",
  personaLabel: "人设",
  builtinBadge: "内置",
  defaultCwdFmt: "默认目录: %s",
  schedDailyFmt: "每天 %s",
  schedIntervalFmt: "每 %s 分钟",
  schedOnceFmt: "一次性 %s",
  scheduledTasksTitle: "定时任务",
  taskLogsTitle: "执行日志",
  backLabel: "返回",
  noTasksHint: "暂无定时任务。点击下方按钮创建一个，例如“每天 9 点发送最新天气”。",
  enabledLabel: "启用",
  disabledLabel: "禁用",
  targetRowFmt: "目标：%s · %s",
  scheduleRowFmt: "调度：%s",
  messageRowFmt: "消息：%s",
  nextRunFmt: "下次执行：%s",
  lastRunFmt: "上次执行：%s",
  errorRowFmt: "错误：%s",
  createTask: "创建定时任务",
  editTask: "编辑定时任务",
  clearLogsTitle: "清空日志",
  noLogs: "暂无执行记录。",
  taskNamePlaceholder: "如：每日天气",
  targetTypeLabel: "目标类型",
  sessionSingleLabel: "会话（单聊）",
  targetLabel: "目标",
  messageContentLabel: "消息内容",
  messagePlaceholder: "如：给我发送最新天气",
  scheduleModeLabel: "调度模式",
  simpleModeLabel: "简易模式",
  cronModeLabel: "高级模式（Cron）",
  repeatLabel: "重复方式",
  dailyOpt: "每天",
  intervalOpt: "间隔",
  onceOpt: "一次性",
  timeLabel: "时间",
  intervalMinLabel: "间隔（分钟）",
  runAtLabel: "执行时间",
  cronExprLabel: "Cron 表达式",
  cronPlaceholder: "分 时 日 月 周，如 0 9 * * *",
  cronSyntaxTitle: "Cron 语法说明",
  cronHelpTitle: "Cron 表达式说明",
  cronFormatLine: "格式：",
  cronFieldMin: "分",
  cronFieldHour: "时",
  cronFieldDay: "日",
  cronFieldMonth: "月",
  cronFieldWeek: "周",
  cronSundayLabel: "周日",
  cronSupportPrefix: "支持",
  cronAny: "任意",
  cronStep: "步长",
  cronRange: "范围",
  cronList: "列表",
  cronExamplesTitle: "常用示例（点击使用）：",
  cronExDaily9: "每天 9:00",
  cronExWeekday9: "工作日 9:00",
  cronExEvery30m: "每 30 分钟",
  cronExEvery2h: "每 2 小时",
  cronExDaily9And18: "每天 9:00 和 18:00",
  cronExSunday0: "每周日 0:00",
  cronExMonthly1st: "每月 1 号 0:00",
  cronExFirstMonday: "每月第一个周一 9:00",
  chatFallback: "聊天",
  ifcPendingApproval: "待批准",
  modeSelfLabel: "自己",
  modeDecidingLabel: "决策中",
  prevMatchTitle: "上一个 (Shift+Enter)",
  nextMatchTitle: "下一个 (Enter)",
  closeEscTitle: "关闭 (Esc)",
  searchChatTitle: "搜索聊天内容 (Ctrl+F)",
  filesPanelTitle: "项目文件 (Ctrl+Shift+F)",
  contextPanelTitle: "任务 / 产物 / 事件面板",
  exportTitle: "导出历史",
  exportJsonlHint: "导出为 canonical JSONL 归档，保留 Hub 记录的完整时间线，可用于审阅或跨后端交接。",
  exportAttachmentNote: "图片与文件内容不会嵌入导出文件，仅保留占位符与元数据。",
  exportScopeSession: "会话",
  exportScopeRoom: "群聊",
  exportIncludeLegend: "包含的过程信息",
  exportIncludeThought: "思考过程",
  exportIncludeTool: "工具调用",
  exportIncludeProcess: "聚合过程卡",
  exportIncludeSystem: "系统消息",
  exportProgressFmt: "已导出 %d 条",
  exportFailedFmt: "导出失败：%s",
  exportStart: "开始导出",
  exportingLabel: "导出中…",
  exportCancelling: "正在取消…",
  switchModelTitle: "切换模型",
  memberModelsLabel: "成员模型",
  modelFallback: "模型",
  loadMoreHistory: "加载更多历史…",
  loadEarlierHistory: "加载更早消息",
  showMoreTasks: "显示更多子任务",
  backToBottom: "回到底部",
  helpAskFmt: "@%s 在任务 %s 向你求助：",
  helpNeededFallback: "需要你的回复",
  helpBannerHint: "直接发送并入补充",
  answerLabel: "答复",
  replyHelpFmt: "答复 @%s 的求助（任务 %s）：",
  cancelReplyTitle: "取消答复，消息将作为补充发送",
  quoteLineFmt: "引用 @%s: %s",
  cancelQuoteTitle: "取消引用",
  commandsGroupLabel: "命令",
  sendMergeTitleFmt: "发送 (%s) — 并入当前流程",
  sendQueueTitleFmt: "发送 (%s) — 排队，回合结束后自动发送",
  scopeOnce: "仅本次",
  scopeTask: "本次任务",
  scopeAlways: "始终",
  decisionRevoke: "撤销授权",
  decisionAlwaysTool: "始终允许此类操作",
  decisionAlwaysSession: "本会话始终允许",
  decisionAllowTask: "本任务内允许",
  presenceOnline: "在线",
  presenceGenerating: "生成中",
  presenceOffline: "离线",
  personaCardOption: "自定义人设卡…",
  personaFieldPersona: "人设（必填）",
  personaFieldTone: "风格（可选）",
  personaFieldBoundaries: "边界（可选）",
  personaFieldExamples: "示例（可选）",
  aliasCountFmt: "%s 名成员",
  topicsOpenLabel: "未结话题",
  topicsResolvedFmt: "已结话题 (%s)",
  topicOpenTag: "进行中",
  topicResolvedTag: "已结",
  topicResolveLabel: "标记完成",
  attachRejectedFmt: "未添加：%s。请检查文件是否为空、可读取或超出限制（最多 %count 个，单个 ≤%dMB）。",
  originLocal: "本地",
  originRemote: "远程",
  followUpQueuedHint: "已排队，回合结束后按序发送",
  stopGenerateTitle: "停止生成",
  sendTitleFmt: "发送 (%s)",
  saveAsCommand: "保存当前输入为指令",
  quickCommandsTitle: "快捷指令",
  pickFileRefTitle: "选择文件引用 (#)",
  addImageTitle: "添加文件",
  flowCountFmt: "任务编排 · %s 项",
  blackboardCountFmt: "共享黑板 · %s 条",
  artifactCountFmt: "产物 · %s 条",
  eventCountFmt: "事件 · %s 条",
  closePanelTitle: "关闭面板 (Esc)",
  binaryFileLabel: "二进制文件",
  meLabel: "我",
  answeredFmt: "已选择: %s",
  multiValuePlaceholder: "逗号分隔多个值",
  selectOptionParen: "（请选择）",
  submittedLabel: "已提交",
  declinedStatus: "已拒绝",
  cancelledStatus: "已取消",
  submittingLabel: "提交中…",
  submitLabel: "提交",
  declineLabel: "拒绝",
  noBoardEntries: "暂无黑板摘要",
  confirmClearBoard: "确认清空全部黑板摘要？",
  confirmDeleteBoard: "确认删除这条黑板摘要？",
  blackboardLabel: "黑板",
  clearLabel: "清空",
  boardSummaryTitle: "黑板摘要",
  quoteLabel: "引用",
  flowTitleConductor: "指挥编排",
  flowTitleDefault: "编排进度",
  phasePlanning: "规划中",
  phaseWorking: "执行中",
  phaseReviewing: "验收中",
  phaseSummarizing: "汇总中",
  phaseAwaitingRetry: "等待重试",
  phaseDone: "已完成",
  supplementLabel: "补充",
  collapseToggleTitle: "点击折叠/展开",
  progressFmt: "%s/%s 完成 · %s 进行中 · %s 待执行",
  failedSuffixFmt: " · %s 失败",
  abortFlowTitle: "中断当前编排",
  confirmAbortFlow: "确认中断当前编排？所有进行中的任务将被取消。",
  abortLabel: "中断",
  phaseCancelled: "已中断",
  elapsedSecFmt: "%s 秒",
  elapsedMinFmt: "%s 分 %s 秒",
  elapsedHourFmt: "%s 小时 %s 分",
  flowElapsedFmt: "用时 %s",
  flowInterruptedRetry: "已中断 · 可重试",
  flowStripLocate: "定位到编排卡",
  flowStripExpand: "展开任务列表",
  flowWaitingUser: "等待你",
  flowWaitingTitle: "正在等待",
  flowWaitingQuestionLabel: "等待原因",
  flowWaitingWaitForFmt: "等待 %s",
  flowWaitingRequesterFmt: "求助人：%s",
  flowWaitingTargetFmt: "等待对象：%s",
  flowWaitingNextActionsLabel: "下一步可选",
  flowWaitingKindUserClarification: "等待你澄清需求细节",
  flowWaitingKindHelpUser: "成员向你求助",
  flowWaitingKindPeerHelp: "等待成员互助回复",
  flowWaitingKindMemberBusy: "等待成员空闲",
  flowWaitingKindUserRetry: "等待你决定是否重试",
  flowWaitingKindBudget: "已触达预算上限，等待你处理",
  flowWaitingKindConductorBusy: "等待指挥家推进",
  flowWaitingActionAnswer: "回复澄清",
  flowWaitingActionWait: "等待推进",
  flowWaitingActionStop: "停止流程",
  flowWaitingActionRetry: "重试失败任务",
  flowWaitingActionReassign: "改派失败任务",
  flowMatrixTitle: "验收对照",
  flowMatrixSummaryFmt: "共 %s 条 · 满足 %s · 未通过 %s · 待验证 %s",
  flowMatrixSatisfied: "满足",
  flowMatrixFailed: "未通过",
  flowMatrixUnverified: "待验证",
  flowMatrixNoEvidence: "暂无可核对证据",
  flowMatrixExitFmt: "退出码 %s",
  retryAllFailed: "重试失败任务",
  flowCardPendingFmt: "%s 个任务待执行",
  previewFailedFmt: "预览失败：%s",
  downloadFailedFmt: "下载失败：%s",
  confirmDeleteArtifactsFmt: "确认删除选中的 %s 个产物？\n%s",
  confirmClearArtifacts: "确认清空全部产物？",
  confirmDeleteArtifactFmt: "确认删除产物 %s？",
  manageLabel: "管理",
  deleteSelected: "删除选中",
  doneLabel: "完成",
  itemsCountFmt: "%s 条",
  noArtifacts: "没有产物",
  artifactsLabel: "产物",
  confirmDeleteEventsFmt: "确认删除选中的 %s 条事件？",
  allLabel: "全部",
  confirmClearEventsFmt: "确认清空 %s 事件？",
  confirmDeleteEventFmt: "确认删除该事件？\n%s",
  clearEventTypeTitle: "选择要清空的事件类型",
  clearAllEvents: "清空全部",
  clearOnlyFmt: "仅清空「%s」",
  bracketNameFmt: "「%s」",
  noEvents: "没有事件",
  eventsLabel: "事件",
  eventActionDelete: "删除",
  eventActionRename: "重命名",
  eventActionCommand: "命令",
  eventActionTest: "测试",
  eventActionAdd: "新增",
  eventActionModify: "修改",
  eventActionDefault: "事件",
  copiedPathFmt: "已复制：%s",
  customOpt: "自定义",
  quotaToday: "今日已用",
  quotaWeek: "本周已用",
  backendQuotaFmt: "%s 用量",
  quotaResetFmt: "重置 %s",
  missionSection: "目标执行",
  missionOwnerLabel: "所属工单",
  backToMission: "返回工单",
  missionNavUnavailable: "工单所属房间不可用",
  missionNavAnchorMissing: "未找到工单锚卡（可能已删除）",
  missionFlowSection: "执行进度",
  missionReworkFrom: "↩ 自上一版工单返工",
  missionNavMissingFlow: "找不到该次执行的过程卡（批次可能已变化）",
  missionNavNoFlow: "此执行没有任务编排卡，可查看关联时间段消息",
  missionNavRetry: "重试定位",
  missionSnapshotTag: "导航快照",
  missionShowAll: "显示全部工单",
  missionLocate: "定位",
  missionExecSummary: "执行摘要",
  missionRoomPending: "本房间待审批",
  missionRoom: "房间",
  missionOwner: "负责人",
  missionOwnerAuto: "默认（指挥家/首成员）",
  missionGoal: "目标",
  missionGoalTurnFmt: "目标·第 %d 轮",
  missionExecutionModes: { prompt: "提示词执行", hub: "Hub 跨成员协作", unknown: "执行方式未记录" },
  missionNativeStatuses: { active: "目标进行中", complete: "目标完成", cleared: "目标已清除", unknown: "目标状态未知" },
  missionNativeReasons: { "native-goal-reconnect": "等待重连同步目标状态", "native-goal-replaced": "后端目标已被其他操作替换", "native-goal-cleared": "后端目标已清除，请确认执行结果", "native-goal-paused": "后端目标已暂停", "native-goal-blocked": "后端目标需要协助", "native-goal-limited": "后端目标已达到限额", "native-goal-error": "后端执行异常，需要处理", "native-goal-start-failed": "原生目标启动失败，未降级重跑" },
  missionCriteria: "验收标准（每行一条）",
  missionScope: "范围",
  missionConstraints: "约束",
  missionStart: "启动",
  missionStop: "停止",
  missionStartConfirm: "确认启动该目标工作单？请核对目标、验收标准与范围，启动后将按房间现有协作模式派发执行。",
  missionStopConfirm: "确认停止该目标？将请求取消进行中的任务，已发生的修改不会回滚。",
  missionEmpty: "该房间暂无目标工作单",
  missionNoRoom: "还没有可用的房间，先创建一个群聊再下发目标。",
  missionCreateRoom: "新建房间",
  missionRiskNotice: "任务边界仅为约定，不等于后端强制隔离；停止不回滚已发生的修改。",
  missionViewRoom: "查看过程",
  missionHistory: "历史",
  missionAwaitingHint: "执行已结束；可查看结果或返工",
  missionStatusDraft: "草稿",
  missionStatusRunning: "执行中",
  missionStatusAwaitingAcceptance: "待处理",
  missionStatusFailed: "失败",
  missionStatusClosed: "已结束",
  missionReason: "原因",
  missionReasonAwaitingInput: "等待你提供输入",
  missionReasonAwaitingRetry: "等待重试决策",
  missionReasonDispatchFailed: "任务派发失败",
  missionReasonDispatchEmpty: "派发未产生任务",
  missionReasonTurnError: "回合执行出错",
  missionReasonFlowTasksFailed: "编排存在失败任务",
  missionReasonUserStopped: "已被你停止",
  missionReasonFlowLost: "关联编排已丢失",
  missionReasonFlowCancelled: "编排已取消",
  missionReasonInterruptedRestart: "被服务重启中断",
  missionReasonClosedForRework: "已关闭并转返工",
  missionDrivenTag: "工单驱动",
  missionOpenTitle: "查看进度/证据",
  missionAutoCard: "目标工单（自动执行）",
  missionAutoCreating: "回复定稿后将自动创建并启动执行…",
  missionAutoStarted: "已创建并自动开始执行；可随时停止或补充",
  missionAutoFailed: "自动创建或启动失败；请查看时间线详情",
  missionCriteriaShort: "验收标准",
  missionFilterAll: "全部",
  missionFilterActive: "执行中",
  missionFilterAcceptance: "待处理",
  missionFilterClosed: "已结束",
  missionNew: "新建目标",
  missionDraftRoomActive: "当前已有进行中的工单；此草稿未重复创建，可查看或停止当前执行",
  missionExpand: "展开",
  missionCollapse: "收起",
  missionAlreadyExists: "已存在相同合同的工单；已定位到现有执行",
  missionCleanupTitle: "工单清理",
  missionClose: "关闭",
  missionCloseAll: "全部关闭",
  missionCloseAllConfirm: "确认关闭该房间全部 %d 个未结束工单？执行中的任务会尽力取消。",
  promoteToMission: "升级为目标",
  promoteDraftPrompt: "请回顾当前会话内容，将其中的目标整理为目标工单草稿。只输出一个 ```mission JSON 代码块，字段：goal（一句话目标）、acceptanceCriteria（可检验的验收标准数组，至少一条）、scope（范围说明）、constraints（约束数组）、maxAutoRetries（0-3）。工单创建后会自动开始执行，用户可随时停止或补充，不要要求用户点击确认。",
  promoteBoundExisting: "该会话已绑定进行中的目标工单",
  missionDelete: "删除",
  missionDeleteConfirm: "确认删除该目标工单？验收记录与轨迹将一并清除，不可恢复。",
  missionDeleteActiveHint: "该工单仍在执行中，删除将先停止在途任务。",
  missionDeleteBlocked: "当前状态不能直接删除，请先关闭或返工。",
  missionFieldOutput: "输出",
  missionFieldDiff: "变更 diff",
  missionFieldBaseline: "基线",
  missionFieldReproSteps: "复现步骤",
  missionFieldCommand: "验证命令",
  missionFieldExitCode: "退出码",
  missionFieldStdout: "stdout",
  missionFieldStderr: "stderr",
  missionFieldArtifacts: "产物",
  missionFieldVerdict: "判定",
  missionFieldEvidence: "证据",
  missionFieldSummary: "摘要",
  missionFieldStatus: "状态",
  missionAutoRetryCount: "已自动重试 %s/%s 次",
  missionReworkReason: "返工原因",
  missionFrozenContract: "冻结契约",
  missionScheduleDraftOnly: "默认只创建待确认草稿；勾选自动启动将立即派发。",
  missionTimeLabel: "每日时间 (HH:mm)",
  missionDraftClose: "关闭草稿",
  missionDraftPending: "工单草稿（未自动启动，可随时启动）",
  missionDraftGuideFmt: "已生成工单草稿（暂未启动）：目标「%s」——需要时可在工单卡启动或取消。",
  missionAcceptedNote: "验收说明",
  taskTemplateLocked: "定时目标的契约与目标已冻结",
  taskTemplateRebuild: "修改契约/目标需删除后重新创建定时任务",
  taskTemplateDraftOnly: "默认仅生成待确认草稿",
  missionReviewPass: "通过",
  missionReviewFail: "不通过",
  missionReviewUnverified: "未核对",
  missionRework: "返工",
  missionReworkNote: "返工原因（必填）",
  missionSupplement: "补充说明",
  missionSupplementHint: "补充已记录，当前在途执行不保证采纳；需要时停止后返工。",
  missionAnchorProgress: "%d 项验收标准",
  more: "更多",
  missionReworkChipWrong: "结果不对",
  missionReworkChipMissing: "缺验证",
  missionReworkChipOfftrack: "方向偏",
  missionEditContract: "编辑契约",
  missionNotProvided: "未提供",
  missionSelfReport: "成员自报",
  missionPeerReview: "成员复核",
  missionIsolatedCheck: "Hub 隔离检查",
  missionExitZero: "检查进程退出码 0（不代表该标准达标）",
  missionSnapshotStale: "快照已过期（工作区已被修改）",
  missionOutput: "输出摘要",
  missionEvidenceDetail: "证据详情",
  missionCheckExitedZero: "退出码 0",
  missionCheckExitedNonzero: "退出码非 0",
  missionCheckBlocked: "受限未执行",
  missionCheckTimedOut: "超时",
  missionCheckNotRun: "未运行",
  decisionSection: "待处理决策",
  decisionFrom: "来自",
  decisionWaitingFmt: "等待 %s 分钟",
  decisionLocate: "定位到会话",
  decisionRedacted: "敏感内容已隐藏",
  connTag: "@%s",
  missionAutoRetries: "失败自动重试",
  missionAutoRetriesHint: "额外的失败重试轮次（0-3），不包含编排引擎已有重试；默认关闭。",
  missionAutoStart: "自动启动",
  missionAutoStartConfirm: "自动启动将按授权范围直接派发目标，确认开启？",
  missionSchedule: "设为定时任务",
  missionScheduleSave: "创建定时任务",
  missionRetry: "重试失败任务",
};

const en: Strings = {
  bypassEnabled: "Permission bypass enabled",
  bypassDisabled: "Permission bypass disabled",
  slashHelpTitle: "Available commands:",
  slashHelpHelp: "/help — show help",
  slashHelpStop: "/stop — stop current generation",
  slashHelpBypass: "/bypass [on|off] — toggle permission bypass",
  slashHelpMode: "/mode <accept-edits|ask|plan|bypass|smart|autonomous> [@member|backend] — set session mode",
  slashHelpModel: "/model [model] [@member] — switch model",
  slashHelpNew: "/new — start a fresh chat/room (the old one is archived)",
  newChatDoneFmt: "Switched to %s; the previous one was archived",
  unknownCommandHint: "Unknown command, type /help for available commands",
  connectError: "Connection failed",
  sendStatusPending: "Pending",
  sendStatusSending: "Sending",
  uploadProgress: "Uploading attachments",
  uploadFailed: "Upload failed. Message not sent.",
  attachmentUpgrade: "This Hub does not support chunked uploads. Upgrade the Hub or send smaller files.",
  sendStatusSent: "Received by Hub (not task success)",
  sendStatusUncertain: "Unconfirmed",
  sendStatusFailed: "Failed",
  sendStatusDismissed: "Delivery record removed",
  sendUncertainHint: "Delivery unconfirmed — tap to resend",
  sendAttachmentUncertainHint: "Attachment delivery unconfirmed — verify before resending",
  dismissUncertainConfirm: "Removing the local delivery record will not cancel a possibly executed task. Continue?",
  dismissOutgoing: "Dismiss",
  checkOutgoing: "Check status",
  recoveryInProgress: "Restoring connection state…",
  recoveryFailedRetry: "Recovery failed, retry",
  attachmentOffline: "Attachments cannot be sent offline; connect and retry",
  draftStorageFailed: "Draft saving failed; copy your text before sending",
  attachmentLimitsFmt: "Up to %count attachments, ≤%file MiB each, ≤%total MiB total",
  outboxFull: "Pending queue full — clean up or shorten the message",
  offlineUnsupported: "This Hub does not support offline auto-delivery",
  outboxUnavailable: "Delivery unavailable",
  outboxStorageFailed: "Failed to persist delivery record",
  outboxCorrupt: "Local delivery store error — auto-send paused",
  outboxAttachmentNamesFmt: "Attachments: %s (verify delivery only; re-select files after restart)",
  sendErrorContext: "Context changed; please confirm and send as a new message",
  sendErrorExpired: "Exceeded auto-send window; please confirm",
  outboxRecordsFmt: "Delivery records (%d)",
  outboxUnknownProfile: "Unknown connection",
  outboxUnknownScope: "Unknown scope",
  outboxOtherConnection: "Records from another connection; will not send to this Hub",
  outboxCopyFailed: "Copy failed",
  outboxRemoveConfirm: "Removing locally will not undo actions already executed. Continue?",
  attentionUnavailable: "Target currently unavailable",
  agentDisconnected: "Disconnected",
  connReconnecting: "Disconnected, reconnecting",
  recoveryFailed: "Recovery is incomplete. Automatic sending is paused; reconnect to confirm.",
  outboxPendingFmt: "%d pending",
  attentionEntryFmt: "%d need you",
  notConnected: "Not connected",
  trayShow: "Show window",
  trayHide: "Hide window",
  trayQuit: "Quit",
  connected: "Connected",
  manualReconnect: "Reconnect now",
  errorBoundaryTitle: "Something went wrong",
  errorBoundaryDescription: "The interface hit an unexpected rendering error. Retry the current view or reload the app.",
  reloadApp: "Reload",
  globalErrorNoticeFmt: "Unhandled error: %s",
  permissionRequest: "Tool call",
  modelSwitched: "Switched to %s (%s)",
  modelUnknown: "Unknown model: %s",
  modelListError: "Failed to load model list: %s",
  modelSwitchError: "Model switch incomplete. Refresh the current model and retry: %s",
  copy: "Copy",
  selectText: "Select text",
  quoting: "Quote",
  expandMessageBody: "Show full message",
  collapseMessageBody: "Collapse",
  copied: "Copied",
  modelListTitle: "Available models",
  modelCurrentLabel: "Current",
  modelNoResults: "No matching models",
  modelClearFilters: "Clear filters",
  modelFilterHint: "Search by name, UID or alias",
  modelSessionConfig: "Usage & session config",
  modelRecentLabel: "Recent",
  configApply: "Apply",
  sessionOptionMode: "Mode",
  sessionOptionThinking: "Thinking",
  sessionOptionSpeed: "Speed",
  tokenInput: "Input",
  tokenOutput: "Output",
  tokenCached: "Cache",
  tokenCachedWrite: "Cache write",
  tokenThought: "Thought",
  tokenTotal: "Total",
  context: "Context",
  contextMax: "max",
  contextPressureLabel: "Context pressure",
  contextPressureUnknown: "unknown",
  contextPressureHighestFmt: "Highest context pressure %s: %s",
  contextPressureHeuristic: "Hub heuristic, not a backend threshold",
  contextPressureWarn: "Near the limit (Hub heuristic)",
  contextPressureCritical: "Very high pressure (Hub heuristic)",
  compactionInProgress: "Compacting context…",
  compactionInferred: "Context compaction may have happened (inferred)",
  compactionBoundaryCompleted: "Context compaction completed",
  compactionBoundaryFailed: "Context compaction failed",
  compactionBoundaryCancelled: "Context compaction cancelled",
  quotaDaily: "Day %s% used",
  modeCurrent: "Now: %s",
  quotaWeekly: "Week %s% used",
  chatPlaceholder: "Send an instruction…",
  roomPlaceholder: "Message, @name to mention",
  roomFlowPlaceholder: "Flow running: send adds a note; click “Reply” above to answer, “cancel” to abort",
  searchPlaceholder: "Search chat…",
  close: "Close",
  permissionRequestLabel: "Permission request",
  elicitationRequestLabel: "Input request",
  errorLabel: "Error",
  thoughtProcess: "Thinking",
  plan: "Plan",
  processSteps: "Process (%s steps)",
  processCardFmt: "@%s · Process (%s steps)",
  processRunning: "Running…",
  processLoading: "Loading process…",
  processUnavailable: "Process unavailable (session gone or unsupported)",
  processEmpty: "No process records yet",
  processToolCallUnsupported: "This backend does not report tool process",
  taskWaitingDispatch: "Waiting for dispatch",
  dispatchCardFmt: "Dispatched %s subtasks",
  viewProcess: "View process",
  toolStatusPending: "Pending",
  toolStatusInProgress: "In progress",
  toolStatusCompleted: "Completed",
  toolStatusFailed: "Failed",
  toolStatusCancelled: "Cancelled",
  finalSummary: "Final summary",
  summaryCompleted: "%s/%s tasks completed",
  summaryAdopted: "Adopted %s user supplements",
  summaryVerified: "Recorded %s independent verifications",
  verificationBy: "Member review by @%s: ",
  verificationStatusLabel: "Verification: ",
  verificationStatusUnverified: "Not yet verified",
  verificationStatusMemberPass: "Passed by member review",
  verificationStatusMemberNonpass: "Member review did not confirm pass",
  automaticCheckLabel: "Automatic check: ",
  automaticCheckNotRun: "not run",
  automaticCheckExitedZero: "Isolated check: exit code 0 (not a pass)",
  automaticCheckExitedNonzero: "Isolated check: exit code %s",
  automaticCheckBlocked: "Isolated check blocked",
  automaticCheckTimedOut: "Isolated check timed out",
  automaticCheckSnapshot: "source snapshot %s",
  automaticCheckTruncated: "output truncated",
  memberReportedLabel: "Member-reported",
  backendRunsLabel: "Backend tool reports (not independently verified)",
  backendRunCompleted: "completed",
  backendRunFailed: "failed",
  backendExitUnknown: "exit code unknown",
  backendClaimMatchLabel: "Command/exit code matches member report",
  backendVerificationCall: "Backend call: %s (command/exit code/available output fields match only)",
  snapshotCurrentTrue: "Matches the current workspace snapshot",
  snapshotCurrentFalse: "Historical snapshot only: the workspace changed or cannot be checked; the current version is not verified",
  presetCheckRequested: "Requested preset check ID: %s",
  checkUnapproved: "Check ID is not configured or approved",
  checkCommandMismatch: "Member command differs from the preset check",
  backendStatusMissingCommand: "Member did not provide a verification command",
  backendStatusMissingExit: "Member did not provide an exit code",
  backendStatusNoRun: "No completed backend tool run",
  backendStatusUnknownExit: "Backend did not provide a structured exit code",
  backendStatusMismatch: "Backend command, exit code or output differs from the member report",
  flowAwaitingInput: "Awaiting input",
  flowAcceptanceTitle: "Acceptance criteria",
  flowAcceptanceCaution: "Completed tasks do not mean these criteria passed; review the evidence below.",
  clarificationPending: "The conductor needs your answers before dispatching (tap Answer to write any custom plan):",
  clarificationReply: "Answer",
  clarificationReplying: "Answering the conductor's questions",
  clarificationSupplementHint: "Send normally to add as a supplement",
  composeSupplementHint: "New messages add context to the current flow",
  flowStartsNewHint: "At this stage, a new message ends the current flow and starts a new one",
  deliverableEvidence: "Delivery evidence",
  evidenceSummaryLabel: "Summary: ",
  evidenceCommandLabel: "Command: ",
  evidenceExitCodeLabel: "Exit code: ",
  verificationCommandLabel: "Verification command: ",
  verificationExitCodeSuffix: " (exit code: %s)",
  evidenceBaselineLabel: "Baseline: ",
  evidenceDiffLabel: "Diff: ",
  evidenceStdoutLabel: "Stdout: ",
  evidenceStderrLabel: "Stderr: ",
  evidenceReproStepsLabel: "Reproduction steps: ",
  dependsOnLabel: "Depends on: ",
  retryBadge: "Retry %s",
  retryAction: "Retry",
  helpBadgeUser: "Asking you",
  helpBadgeMember: "Asking @%s",
  waitingHelpHint: "Waiting for help reply",
  helpRequestUser: "🆘 Asking you: ",
  helpRequestMember: "🆘 Asking @%s: ",
  copyPathHint: "Click to copy path: %s",
  copySummaryHint: "Click to copy summary",
  approvalNotificationFmt: "Approval request · %s",
  elicitationNotificationFmt: "Input request · %s",
  cmdContinue: "Continue",
  cmdSummarize: "Summarize progress and list next steps",
  cmdRunTests: "Run project tests and fix all failures",
  resumeFailed: "Resume failed: agent unsupported or session expired",
  quoteHeaderFmt: "(Quoting %s: \"%s\")",
  imageMessage: "(image)",
  roomModelHint: "In rooms, specify a member: /model @member model",
  memberNotFoundFmt: "Member @%s not found",
  modelSwitchedForFmt: "@%s model switched to %s",
  deleteFailedFmt: "Delete failed: %s",
  clearFailedFmt: "Clear failed: %s",
  renameFailedFmt: "Rename failed: %s",
  statusOnline: "Online",
  statusOffline: "Offline",
  statusBusy: "Busy",
  statusPinned: "Pinned",
  statusArchived: "Archived",
  groupByNone: "No grouping",
  groupByAgent: "By agent",
  groupByCwd: "By directory",
  groupByMode: "By mode",
  modeMention: "Mention",
  modeConductor: "Conductor",
  modeRoundRobin: "Round-robin",
  modeParallel: "Parallel",
  modePipeline: "Pipeline",
  modeDebate: "Debate",
  modeAuto: "Auto",
  searchChipFmt: "Search: %s",
  groupByChipFmt: "Group: %s",
  archivedChipFmt: "Archived (%s)",
  totalCountFmt: "%s total",
  systemAuthor: "System",
  batchDeleteConfirmFmt: "Delete %s selected sessions and %s rooms? This cannot be undone.",
  expandSidebar: "Expand sidebar",
  scheduledTasks: "Scheduled tasks",
  settings: "Settings",
  backHome: "Back to home",
  collapseSidebar: "Collapse sidebar",
  searchAllPlaceholder: "Search sessions, rooms, messages…",
  selectAll: "Select all",
  invertSelection: "Invert",
  selectedCountFmt: "%s selected",
  deleteLabel: "Delete",
  exitLabel: "Exit",
  sessionsLabel: "Sessions",
  filterTitle: "Filter",
  newSessionTitle: "New session (Ctrl+N)",
  noSessions: "No sessions",
  roomsLabel: "Rooms",
  newRoomTitle: "New room",
  noRooms: "No rooms",
  exitBatch: "Exit batch mode",
  batchManage: "Batch manage",
  refreshTitle: "Refresh",
  themeTitleFmt: "Theme: %s (click to switch)",
  themeSystem: "System",
  themeLight: "Light",
  themeDark: "Dark",
  clickToConfigHub: "Click to configure Hub",
  noSavedHubs: "No saved Hubs",
  noAgentSources: "No agent sources yet. Add a local or remote connection first.",
  noRolesYet: "No roles yet. Add one with a default directory and persona.",
  manageHubsTitle: "Add / Manage Hubs",
  disconnectCurrent: "Disconnect",
  busyTag: "Running",
  pinTitle: "Pin",
  unpinTitle: "Unpin",
  renameTitle: "Rename",
  cloneTitle: "Clone",
  archiveTitle: "Archive",
  unarchiveTitle: "Unarchive",
  archivedGroupFmt: "Archived (%s)",
  dateToday: "Today",
  dateYesterday: "Yesterday",
  resumeTitle: "Resume",
  editRoomTitle: "Edit room",
  copySuffixFmt: "%s (copy)",
  noResults: "No results",
  sessionsCountFmt: "Sessions (%s)",
  roomsCountFmt: "Rooms (%s)",
  historyCountFmt: "History (%s)",
  groupBySection: "Group",
  statusSectionLabel: "Status",
  cwdSection: "Directory",
  modeSection: "Mode",
  sessionFilterPlaceholder: "Filter by name, directory or agent…",
  roomFilterPlaceholder: "Filter by name, member or mode…",
  resetLabel: "Reset",
  nameLabel: "Name",
  connectionLabel: "Connection",
  pleaseSelect: "Select…",
  localTag: "local",
  roleLabel: "Role",
  optionalLabel: "Optional",
  builtinTag: "(builtin)",
  cancelLabel: "Cancel",
  createLabel: "Create",
  hubTagline: "Connect to a Hub and orchestrate all your agents",
  editHubConfig: "Edit Hub config",
  addConnectHub: "Add / Connect Hub",
  hubNamePlaceholder: "e.g. Local / Public VPS",
  hubAddressLabel: "Address",
  hubAddressPlaceholder: "e.g. localhost:8787 or wss://hub.example.com",
  cancelEdit: "Cancel edit",
  connectingLabel: "Connecting…",
  saveAndConnect: "Save & connect",
  addAndConnect: "Add & connect",
  savedHubs: "Saved Hubs",
  remoteWss: "Remote (wss)",
  lanLabel: "LAN",
  editTitle: "Edit",
  connectTitle: "Connect",
  rmMentionLabel: "Plain group (@mention / broadcast)",
  rmMentionDesc: "One default responder; @a member to target them, or @all to broadcast.",
  rmConductorLabel: "Conductor (plan, dispatch, summarize)",
  rmConductorDesc: "The conductor breaks the task down, dispatches subtasks to members in parallel, then summarizes. Good for complex tasks.",
  rmRoundrobinLabel: "Round robin (take turns)",
  rmRoundrobinDesc: "Each new question goes to the next member, not to every member in turn.",
  rmParallelLabel: "Parallel (brainstorm + summarize)",
  rmParallelDesc: "Selected available members analyze read-only, then summarize. Busy members are explicitly skipped, not run later.",
  rmPipelineLabel: "Pipeline (serial by member order)",
  rmPipelineDesc: "Members process in a fixed order, each building on the previous result. Good for multi-step flows.",
  rmDebateLabel: "Debate (sides + judge)",
  rmDebateDesc: "Pro and con sides alternate for several rounds, then a judge summarizes fairly. Good for weighing options.",
  rmAutoLabel: "Auto (moderator picks the mode)",
  rmAutoDesc: "The moderator picks the collaboration mode per task, preferring the fewest members needed.",
  advancedSectionLabel: "Advanced",
  advancedModePlaceholder: "Choose an advanced mode…",
  resourceSectionLabel: "Resource limits",
  resourceDefaultsHint: "No limits by default. Limits apply only to this room and do not affect others; call counts exclude backend-internal tools and subagents.",
  maxConcurrentLabel: "Max concurrency",
  maxAgentCallsLabel: "Max calls per flow",
  maxFlowDurationLabel: "Max flow duration (minutes)",
  maxRoundsLabel: "Max dispatch rounds",
  relevanceFilterLabel: "Relevance filter",
  relevanceFilterGlobal: "Follow global",
  relevanceFilterOn: "On",
  relevanceFilterOff: "Off",
  budgetUsageFmt: "Agent calls %s/%s · concurrency limit %s",
  unlimitedLabel: "Unlimited",
  budgetStoppedCallLimit: "Call limit reached; flow paused",
  budgetStoppedDeadline: "Time limit reached; flow paused",
  budgetNoticeCallLimit: "The call limit was reached; no more work will be dispatched. Review existing results before continuing or starting a new task.",
  budgetNoticeDeadline: "The time limit was reached; no more work will be dispatched. Review existing results before continuing or starting a new task.",
  slashNoticeNeedsMention: "Slash commands in a room need an @member to direct them",
  slashNoticeMemberBusy: "@%s is busy — the slash command was not delivered. Send it in their session or retry later",
  goalNoticeNone: "No active goal mission in this session",
  goalNoticeStatus: "Goal mission status: ",
  goalNoticeUpdated: "Goal mission contract updated: ",
  goalNoticeStopped: "Goal mission stopped",
  conductorLabel: "Conductor",
  moderatorLabel: "Moderator",
  firstSpeakerLabel: "First speaker",
  summarizerLabel: "Summarizer",
  judgeLabel: "Judge",
  pipelineOrderLabel: "Run order",
  proSideLabel: "Pro side",
  conSideLabel: "Con side",
  roundsLabel: "Rounds",
  pickMembersLabel: "Pick members & roles",
  defaultRoleLabel: "Default (no role card)",
  saveLabel: "Save",
  greetingLate: "Working late",
  greetingMorning: "Good morning",
  greetingAfternoon: "Good afternoon",
  greetingEvening: "Good evening",
  connectedToFmt: "Connected to %s · %s",
  homePickHint: "Pick a session to start working, or create a new collaboration",
  newSessionDesc: "Start a one-on-one task with a single agent",
  newRoomDesc: "Multi-agent collaboration: conductor / debate / pipeline…",
  agentSources: "Agent sources",
  agentSourcesDesc: "Manage local and remote agent connections",
  refreshStatus: "Refresh status",
  refreshStatusDesc: "Sync the latest sessions, rooms and agent states",
  recentSessions: "Recent sessions",
  shortcutSearch: "Search",
  shortcutNewSession: "New session",
  shortcutChatSearch: "Search in chat",
  shortcutBackHome: "Back home",
  pickFileTitle: "Pick a file",
  searchFilesPlaceholder: "Search files...",
  rootDirLabel: "Root",
  loadingDots: "Loading...",
  noMatchFiles: "No matching files",
  dirEmpty: "This directory is empty",
  hintSelect: "↑↓ Select",
  hintConfirm: "Enter Confirm",
  hintClose: "Esc Close",
  hintBack: "Backspace Back",
  loadFailedFmt: "Load failed: %s",
  readFailedFmt: "Read failed: %s",
  confirmDeleteFileFmt: "Delete this file?\n%s",
  confirmDeleteNamedFmt: "Delete %s? This cannot be undone.",
  confirmClearLogs: "Clear all task logs?",
  renameToPrompt: "Rename to",
  projectFiles: "Project files",
  goUpLabel: "Go up",
  enterLabel: "Open",
  previewLabel: "Preview",
  downloadLabel: "Download",
  quoteToInput: "Quote into input",
  settingsTitle: "Settings",
  generalTab: "General",
  rolesTab: "Roles",
  disconnectLabel: "Disconnect",
  themeSection: "Theme",
  themeDesc: "Appearance, follows system by default",
  langSection: "Language",
  langDesc: "Interface language",
  sendKeySection: "Send shortcut",
  sendKeyDesc: "Keyboard shortcut to send messages",
  sendKeyEnter: "Enter to send",
  sendKeyCtrlEnter: "Ctrl+Enter to send",
  bypassSection: "Permission bypass",
  bypassDesc: "Auto-approve tool call requests when enabled",
  onLabel: "On",
  offLabel: "Off",
  aboutSection: "About",
  aboutDescFmt: "Agent Hub Desktop · v%s",
  openRepo: "Open repository",
  addAgentSource: "＋ Add agent source",
  shareConnectTitle: "Share connection",
  shareConnectHint: "Scan the QR or copy the link to connect another device to this hub",
  lanCardTitle: "LAN direct",
  gatewayCardTitle: "Remote access (Gateway)",
  gatewayNotReady: "No gateway endpoint reported yet",
  copyUriLabel: "Copy link",
  remoteBackendTitle: "Remote backend",
  remoteBackendHint: "Generate a join command and run it on the remote machine to attach it to this hub",
  genJoinCmd: "Generate join command",
  joinCmdReady: "Copy and run in the remote machine's terminal",
  connectInfoError: "Failed to load connection info",
  lanLocalOnly: "Visible on this device only",
  lanLoopbackHint: "Hub runs on dev-token and listens on loopback only — phones/LAN devices cannot connect. Set a real HUB_TOKEN and restart.",
  memoriesTitle: "Long-term memory (distilled)",
  memoryDeleteTitle: "Delete this memory",
  taskEventWake: "event wake",
  pasteUriLabel: "Paste connect link",
  invalidConnectUri: "Invalid connect link (expect agenthub://connect?u=…&t=…)",
  connectFailHint: "Connection failed? Copy an agenthub:// link or scan the QR from \"Share connection\" on the other device and paste it above.",
  lastSeenFmt: "Last seen %s",
  typeLabel: "Type",
  localStartLabel: "Local launch",
  noLabel: "No",
  yesLabel: "Yes",
  startFailed: "Launch failed",
  localLaunch: "Launched locally",
  startFailedFmt: "Launch failed: %s",
  tokenLabel: "Token",
  gatewayTokenLabel: "Gateway Token (public)",
  gatewayTokenPlaceholder: "PUBLIC_TOKEN (gateway mode; leave empty for LAN)",
  gwServiceTokenPlaceholder: "GATEWAY_TOKEN",
  gwConfigSection: "Gateway service config",
  gwConfigDesc: "Fill in the gateway service address and its Gateway Token to get an independent access URL and Public Token; saved as a new profile and connected automatically, and switchable anytime.",
  gwServiceUrl: "Gateway service address",
  gwServiceToken: "Gateway Token",
  gwConfigApply: "Get & save connection",
  gwConfigOk: "Got an independent URL and Public Token, saved as a new profile and connecting",
  gwConfigFail: "Config failed — check the service address and Gateway Token",
  gwConfigOkReused: "Reused the existing connection; profile updated and connecting",
  gwConfigOkNew: "Created a new connection; profile saved and connecting",
  gwModeLabel: "Connection mode",
  gwModeReuse: "Reuse existing",
  gwModeNew: "Create new",
  gwModeReuseDesc: "Prefer reusing the active hub slot and credentials on this gateway; create a new one only if the token changed or the old slot is unavailable",
  gwModeNewDesc: "Create a new hub slot and credentials for this gateway; the old connection will be invalidated and replaced",
  tokenValueFmt: "Token: %s",
  copyToken: "Copy token",
  qrCodeAlt: "Connection QR code",
  addRole: "＋ Add role",
  personaLabel: "Persona",
  builtinBadge: "builtin",
  defaultCwdFmt: "Default dir: %s",
  schedDailyFmt: "Daily at %s",
  schedIntervalFmt: "Every %s min",
  schedOnceFmt: "Once at %s",
  scheduledTasksTitle: "Scheduled tasks",
  taskLogsTitle: "Run logs",
  backLabel: "Back",
  noTasksHint: "No scheduled tasks yet. Create one below, e.g. \"send me the latest weather at 9am every day\".",
  enabledLabel: "Enabled",
  disabledLabel: "Disabled",
  targetRowFmt: "Target: %s · %s",
  scheduleRowFmt: "Schedule: %s",
  messageRowFmt: "Message: %s",
  nextRunFmt: "Next run: %s",
  lastRunFmt: "Last run: %s",
  errorRowFmt: "Error: %s",
  createTask: "Create task",
  editTask: "Edit task",
  clearLogsTitle: "Clear logs",
  noLogs: "No run records yet.",
  taskNamePlaceholder: "e.g. Daily weather",
  targetTypeLabel: "Target type",
  sessionSingleLabel: "Session (1:1)",
  targetLabel: "Target",
  messageContentLabel: "Message",
  messagePlaceholder: "e.g. Send me the latest weather",
  scheduleModeLabel: "Schedule mode",
  simpleModeLabel: "Simple",
  cronModeLabel: "Advanced (Cron)",
  repeatLabel: "Repeat",
  dailyOpt: "Daily",
  intervalOpt: "Interval",
  onceOpt: "Once",
  timeLabel: "Time",
  intervalMinLabel: "Interval (minutes)",
  runAtLabel: "Run at",
  cronExprLabel: "Cron expression",
  cronPlaceholder: "min hour day month weekday, e.g. 0 9 * * *",
  cronSyntaxTitle: "Cron syntax",
  cronHelpTitle: "Cron expression help",
  cronFormatLine: "Format: ",
  cronFieldMin: "minute",
  cronFieldHour: "hour",
  cronFieldDay: "day",
  cronFieldMonth: "month",
  cronFieldWeek: "weekday",
  cronSundayLabel: "Sunday",
  cronSupportPrefix: "Supports",
  cronAny: "any",
  cronStep: "step",
  cronRange: "range",
  cronList: "list",
  cronExamplesTitle: "Common examples (click to use):",
  cronExDaily9: "Daily at 9:00",
  cronExWeekday9: "Weekdays at 9:00",
  cronExEvery30m: "Every 30 minutes",
  cronExEvery2h: "Every 2 hours",
  cronExDaily9And18: "Daily at 9:00 and 18:00",
  cronExSunday0: "Sundays at 0:00",
  cronExMonthly1st: "1st of each month at 0:00",
  cronExFirstMonday: "First Monday of month at 9:00",
  chatFallback: "Chat",
  ifcPendingApproval: "Pending approval",
  modeSelfLabel: "Solo",
  modeDecidingLabel: "Deciding",
  prevMatchTitle: "Previous (Shift+Enter)",
  nextMatchTitle: "Next (Enter)",
  closeEscTitle: "Close (Esc)",
  searchChatTitle: "Search in chat (Ctrl+F)",
  filesPanelTitle: "Project files (Ctrl+Shift+F)",
  contextPanelTitle: "Tasks / artifacts / events panel",
  exportTitle: "Export history",
  exportJsonlHint: "Export a canonical JSONL archive of the full timeline recorded by Hub, suitable for review or cross-backend handoff.",
  exportAttachmentNote: "Image and file contents are not embedded; only placeholders and metadata are included.",
  exportScopeSession: "Session",
  exportScopeRoom: "Room",
  exportIncludeLegend: "Process details to include",
  exportIncludeThought: "Thoughts",
  exportIncludeTool: "Tool calls",
  exportIncludeProcess: "Aggregated process cards",
  exportIncludeSystem: "System messages",
  exportProgressFmt: "%d entries exported",
  exportFailedFmt: "Export failed: %s",
  exportStart: "Start export",
  exportingLabel: "Exporting…",
  exportCancelling: "Cancelling…",
  switchModelTitle: "Switch model",
  memberModelsLabel: "Member models",
  modelFallback: "Model",
  loadMoreHistory: "Loading more history…",
  loadEarlierHistory: "Load earlier messages",
  showMoreTasks: "Show more subtasks",
  backToBottom: "Back to bottom",
  helpAskFmt: "@%s asked for your help in task %s:",
  helpNeededFallback: "Your reply is needed",
  helpBannerHint: "Send directly to merge as supplement",
  answerLabel: "Reply",
  replyHelpFmt: "Reply to @%s's help request (task %s):",
  cancelReplyTitle: "Cancel reply; the message will be sent as a supplement",
  quoteLineFmt: "Quote @%s: %s",
  cancelQuoteTitle: "Cancel quote",
  commandsGroupLabel: "Commands",
  sendMergeTitleFmt: "Send (%s) — merge into current flow",
  sendQueueTitleFmt: "Send (%s) — queued, sends after this turn",
  scopeOnce: "Once",
  scopeTask: "This task",
  scopeAlways: "Always",
  decisionRevoke: "Revoke",
  decisionAlwaysTool: "Always allow this kind",
  decisionAlwaysSession: "Always allow in this session",
  decisionAllowTask: "Allow for this task",
  presenceOnline: "Online",
  presenceGenerating: "Generating",
  presenceOffline: "Offline",
  personaCardOption: "Custom persona card…",
  personaFieldPersona: "Persona (required)",
  personaFieldTone: "Tone (optional)",
  personaFieldBoundaries: "Boundaries (optional)",
  personaFieldExamples: "Examples (optional)",
  aliasCountFmt: "%s members",
  topicsOpenLabel: "Open topics",
  topicsResolvedFmt: "Resolved (%s)",
  topicOpenTag: "open",
  topicResolvedTag: "resolved",
  topicResolveLabel: "Resolve",
  attachRejectedFmt: "Not added: %s. Check for empty or unreadable files and attachment limits (%count files, ≤%dMB each).",
  originLocal: "local",
  originRemote: "remote",
  followUpQueuedHint: "Queued — will send in order when idle",
  stopGenerateTitle: "Stop generating",
  sendTitleFmt: "Send (%s)",
  saveAsCommand: "Save current input as command",
  quickCommandsTitle: "Quick commands",
  pickFileRefTitle: "Pick file reference (#)",
  addImageTitle: "Attach file",
  flowCountFmt: "Orchestration · %s tasks",
  blackboardCountFmt: "Blackboard · %s",
  artifactCountFmt: "Artifacts · %s",
  eventCountFmt: "Events · %s",
  closePanelTitle: "Close panel (Esc)",
  binaryFileLabel: "Binary file",
  meLabel: "You",
  answeredFmt: "Selected: %s",
  multiValuePlaceholder: "Comma-separated values",
  selectOptionParen: "(Select)",
  submittedLabel: "Submitted",
  declinedStatus: "Declined",
  cancelledStatus: "Cancelled",
  submittingLabel: "Submitting…",
  submitLabel: "Submit",
  declineLabel: "Decline",
  noBoardEntries: "No blackboard entries",
  confirmClearBoard: "Clear all blackboard entries?",
  confirmDeleteBoard: "Delete this blackboard entry?",
  blackboardLabel: "Blackboard",
  clearLabel: "Clear",
  boardSummaryTitle: "Blackboard entries",
  quoteLabel: "Quote",
  flowTitleConductor: "Conductor flow",
  flowTitleDefault: "Orchestration",
  phasePlanning: "Planning",
  phaseWorking: "Working",
  phaseReviewing: "Reviewing",
  phaseSummarizing: "Summarizing",
  phaseAwaitingRetry: "Awaiting retry",
  phaseDone: "Done",
  supplementLabel: "Supplement",
  collapseToggleTitle: "Click to collapse/expand",
  progressFmt: "%s/%s done · %s running · %s pending",
  failedSuffixFmt: " · %s failed",
  abortFlowTitle: "Abort current flow",
  confirmAbortFlow: "Abort the current orchestration? All running tasks will be cancelled.",
  abortLabel: "Abort",
  phaseCancelled: "Interrupted",
  elapsedSecFmt: "%ss",
  elapsedMinFmt: "%sm %ss",
  elapsedHourFmt: "%sh %sm",
  flowElapsedFmt: "took %s",
  flowInterruptedRetry: "Interrupted · retry available",
  flowStripLocate: "Locate flow card",
  flowStripExpand: "Expand task list",
  flowWaitingUser: "Waiting for you",
  flowWaitingTitle: "Waiting",
  flowWaitingQuestionLabel: "Waiting on",
  flowWaitingWaitForFmt: "Waiting for %s",
  flowWaitingRequesterFmt: "From: %s",
  flowWaitingTargetFmt: "Waiting on: %s",
  flowWaitingNextActionsLabel: "Next steps",
  flowWaitingKindUserClarification: "Waiting for your clarification",
  flowWaitingKindHelpUser: "A member needs your help",
  flowWaitingKindPeerHelp: "Waiting for a peer reply",
  flowWaitingKindMemberBusy: "Waiting for a busy member",
  flowWaitingKindUserRetry: "Waiting for your retry decision",
  flowWaitingKindBudget: "Budget limit reached — waiting for you",
  flowWaitingKindConductorBusy: "Waiting for the conductor",
  flowWaitingActionAnswer: "Reply / clarify",
  flowWaitingActionWait: "Wait",
  flowWaitingActionStop: "Stop flow",
  flowWaitingActionRetry: "Retry failed tasks",
  flowWaitingActionReassign: "Reassign failed tasks",
  flowMatrixTitle: "Acceptance check",
  flowMatrixSummaryFmt: "%s total · %s satisfied · %s failed · %s unverified",
  flowMatrixSatisfied: "Satisfied",
  flowMatrixFailed: "Failed",
  flowMatrixUnverified: "Unverified",
  flowMatrixNoEvidence: "No evidence to check yet",
  flowMatrixExitFmt: "exit %s",
  retryAllFailed: "Retry failed tasks",
  flowCardPendingFmt: "%s pending",
  previewFailedFmt: "Preview failed: %s",
  downloadFailedFmt: "Download failed: %s",
  confirmDeleteArtifactsFmt: "Delete the %s selected artifacts?\n%s",
  confirmClearArtifacts: "Clear all artifacts?",
  confirmDeleteArtifactFmt: "Delete artifact %s?",
  manageLabel: "Manage",
  deleteSelected: "Delete selected",
  doneLabel: "Done",
  itemsCountFmt: "%s",
  noArtifacts: "No artifacts",
  artifactsLabel: "Artifacts",
  confirmDeleteEventsFmt: "Delete the %s selected events?",
  allLabel: "All",
  confirmClearEventsFmt: "Clear %s events?",
  confirmDeleteEventFmt: "Delete this event?\n%s",
  clearEventTypeTitle: "Choose which event type to clear",
  clearAllEvents: "Clear all",
  clearOnlyFmt: "Clear only \"%s\"",
  bracketNameFmt: "\"%s\"",
  noEvents: "No events",
  eventsLabel: "Events",
  eventActionDelete: "Delete",
  eventActionRename: "Rename",
  eventActionCommand: "Command",
  eventActionTest: "Test",
  eventActionAdd: "Add",
  eventActionModify: "Modify",
  eventActionDefault: "Event",
  copiedPathFmt: "Copied: %s",
  customOpt: "Custom",
  quotaToday: "Today",
  quotaWeek: "This week",
  backendQuotaFmt: "%s usage",
  quotaResetFmt: "Resets %s",
  missionSection: "Goal run",
  missionOwnerLabel: "Mission",
  backToMission: "Back to mission",
  missionNavUnavailable: "The mission's room is unavailable",
  missionNavAnchorMissing: "Mission anchor card not found (may be deleted)",
  missionFlowSection: "Progress",
  missionReworkFrom: "↩ Reworked from a previous mission",
  missionNavMissingFlow: "Can't find this run's flow card (the batch may have changed)",
  missionNavNoFlow: "This run has no orchestration card; see messages around that time",
  missionNavRetry: "Retry locate",
  missionSnapshotTag: "Navigation snapshot",
  missionShowAll: "Show all missions",
  missionLocate: "Locate",
  missionExecSummary: "Execution summary",
  missionRoomPending: "Pending approvals in this room",
  missionRoom: "Room",
  missionOwner: "Owner",
  missionOwnerAuto: "Default (conductor/first member)",
  missionGoal: "Goal",
  missionGoalTurnFmt: "Goal · turn %d",
  missionExecutionModes: { prompt: "Prompt execution", hub: "Hub multi-member coordination", unknown: "Execution mode not recorded" },
  missionNativeStatuses: { active: "Goal in progress", complete: "Goal complete", cleared: "Goal cleared", unknown: "Goal status unknown" },
  missionNativeReasons: { "native-goal-reconnect": "Awaiting goal state after reconnect", "native-goal-replaced": "The backend goal was replaced outside this mission", "native-goal-cleared": "Backend goal cleared; confirm the execution outcome", "native-goal-paused": "Backend goal paused", "native-goal-blocked": "Backend goal needs assistance", "native-goal-limited": "Backend goal reached its budget limit", "native-goal-error": "Backend execution needs attention", "native-goal-start-failed": "Native goal start failed; no prompt fallback was launched" },
  missionCriteria: "Acceptance criteria (one per line)",
  missionScope: "Scope",
  missionConstraints: "Constraints",
  missionStart: "Start",
  missionStop: "Stop",
  missionStartConfirm: "Start this mission? Review the goal, acceptance criteria and scope — it will be dispatched using the room's existing collaboration mode.",
  missionStopConfirm: "Stop this mission? In-flight tasks will be asked to cancel; changes already made will not be rolled back.",
  missionEmpty: "No missions in this room yet",
  missionNoRoom: "No room available yet. Create a room before issuing a mission.",
  missionCreateRoom: "Create room",
  missionRiskNotice: "Task boundaries are a contract, not backend-enforced isolation; stopping does not roll back changes already made.",
  missionViewRoom: "View progress",
  missionHistory: "History",
  missionAwaitingHint: "Execution finished; review the result or rework it",
  missionStatusDraft: "Draft",
  missionStatusRunning: "Running",
  missionStatusAwaitingAcceptance: "Needs attention",
  missionStatusFailed: "Failed",
  missionStatusClosed: "Closed",
  missionReason: "Reason",
  missionReasonAwaitingInput: "Waiting for your input",
  missionReasonAwaitingRetry: "Awaiting retry decision",
  missionReasonDispatchFailed: "Dispatch failed",
  missionReasonDispatchEmpty: "Dispatch produced no work",
  missionReasonTurnError: "Turn execution error",
  missionReasonFlowTasksFailed: "Flow finished with failed tasks",
  missionReasonUserStopped: "Stopped by you",
  missionReasonFlowLost: "Bound flow lost",
  missionReasonFlowCancelled: "Flow cancelled",
  missionReasonInterruptedRestart: "Interrupted by hub restart",
  missionReasonClosedForRework: "Closed for rework",
  missionDrivenTag: "Mission-driven",
  missionOpenTitle: "View progress/evidence",
  missionAutoCard: "Goal mission (auto-run)",
  missionAutoCreating: "Will be created and started automatically once the reply is finalized…",
  missionAutoStarted: "Created and started automatically; you can stop or supplement it anytime",
  missionAutoFailed: "Automatic creation or start failed; see the timeline for details",
  missionCriteriaShort: "Acceptance criteria",
  missionFilterAll: "All",
  missionFilterActive: "Active",
  missionFilterAcceptance: "Needs attention",
  missionFilterClosed: "Closed",
  missionNew: "New mission",
  missionDraftRoomActive: "A mission is already running; this draft was not duplicated. View or stop the current run.",
  missionExpand: "Expand",
  missionCollapse: "Collapse",
  missionAlreadyExists: "A mission with the same contract already exists; the existing run is linked.",
  missionCleanupTitle: "Mission cleanup",
  missionClose: "Close",
  missionCloseAll: "Close all",
  missionCloseAllConfirm: "Close all %d unfinished missions in this room? In-flight work will be cancelled best-effort.",
  promoteToMission: "Promote to goal",
  promoteDraftPrompt: "Review our conversation and distill the goal into a mission draft. Output exactly one ```mission JSON block with fields: goal (one line), acceptanceCriteria (verifiable array, at least one), scope, constraints (array), maxAutoRetries (0-3). Created missions start automatically; the user can stop or supplement them anytime, so do not ask for click confirmation.",
  promoteBoundExisting: "This session already has an active mission",
  missionDelete: "Delete",
  missionDeleteConfirm: "Delete this mission? Acceptance records and history will be removed and cannot be recovered.",
  missionDeleteActiveHint: "This mission is still running — deleting will stop in-flight work first.",
  missionDeleteBlocked: "This mission cannot be deleted in its current state. Close or rework it first.",
  missionFieldOutput: "Output",
  missionFieldDiff: "Diff",
  missionFieldBaseline: "Baseline",
  missionFieldReproSteps: "Repro steps",
  missionFieldCommand: "Verify command",
  missionFieldExitCode: "Exit code",
  missionFieldStdout: "stdout",
  missionFieldStderr: "stderr",
  missionFieldArtifacts: "Artifacts",
  missionFieldVerdict: "Verdict",
  missionFieldEvidence: "Evidence",
  missionFieldSummary: "Summary",
  missionFieldStatus: "Status",
  missionAutoRetryCount: "Auto-retried %s/%s times",
  missionReworkReason: "Rework reason",
  missionFrozenContract: "Frozen contract",
  missionScheduleDraftOnly: "Creates a pending draft by default; enabling auto start dispatches immediately.",
  missionTimeLabel: "Daily time (HH:mm)",
  missionDraftClose: "Close draft",
  missionDraftPending: "Draft mission (not started automatically — start anytime)",
  missionDraftGuideFmt: "Draft mission created (not started): \"%s\" — start or cancel it on the mission card whenever you need.",
  missionAcceptedNote: "Acceptance note",
  taskTemplateLocked: "Mission template contract and target are frozen",
  taskTemplateRebuild: "To change contract/target, delete and recreate the scheduled task",
  taskTemplateDraftOnly: "Creates a pending draft by default",
  missionReviewPass: "Pass",
  missionReviewFail: "Fail",
  missionReviewUnverified: "Unverified",
  missionRework: "Rework",
  missionReworkNote: "Rework reason (required)",
  missionSupplement: "Add supplement",
  missionSupplementHint: "Supplement recorded; in-flight execution is not guaranteed to adopt it — stop and rework if needed.",
  missionAnchorProgress: "%d criteria",
  more: "More",
  missionReworkChipWrong: "Wrong result",
  missionReworkChipMissing: "Missing evidence",
  missionReworkChipOfftrack: "Off track",
  missionEditContract: "Edit contract",
  missionNotProvided: "Not provided",
  missionSelfReport: "Self-reported",
  missionPeerReview: "Peer-reviewed",
  missionIsolatedCheck: "Hub isolated check",
  missionExitZero: "Check process exited 0 (does not prove this criterion is met)",
  missionSnapshotStale: "Snapshot stale (workspace changed since)",
  missionOutput: "Output summary",
  missionEvidenceDetail: "Evidence details",
  missionCheckExitedZero: "exit 0",
  missionCheckExitedNonzero: "non-zero exit",
  missionCheckBlocked: "Blocked",
  missionCheckTimedOut: "Timed out",
  missionCheckNotRun: "Not run",
  decisionSection: "Pending decisions",
  decisionFrom: "From",
  decisionWaitingFmt: "Waiting %s min",
  decisionLocate: "Locate session",
  decisionRedacted: "Sensitive content redacted",
  connTag: "@%s",
  missionAutoRetries: "Auto retry on failure",
  missionAutoRetriesHint: "Extra failure retry rounds (0-3), on top of the orchestrator's own retries. Off by default.",
  missionAutoStart: "Auto start",
  missionAutoStartConfirm: "Auto start dispatches the mission with the authorized scope immediately. Enable?",
  missionSchedule: "Schedule task",
  missionScheduleSave: "Create schedule",
  missionRetry: "Retry failed tasks",
};

export function stringsFor(lang: string): Strings {
  return lang === "zh" ? zh : en;
}

export function missionStatusLabel(S: Strings, status: string): string {
  switch (status) {
    case "draft": return S.missionStatusDraft;
    case "active": return S.missionStatusRunning;
    case "review": return S.missionStatusAwaitingAcceptance;
    case "closed": return S.missionStatusClosed;
    default: return status;
  }
}

export function missionReasonLabel(S: Strings, code: string): string {
  switch (code) {
    case "awaiting-input": return S.missionReasonAwaitingInput;
    case "awaiting-retry": return S.missionReasonAwaitingRetry;
    case "dispatch-failed": return S.missionReasonDispatchFailed;
    case "dispatch-empty": return S.missionReasonDispatchEmpty;
    case "turn-error": return S.missionReasonTurnError;
    case "flow-tasks-failed": return S.missionReasonFlowTasksFailed;
    case "user-stopped": return S.missionReasonUserStopped;
    case "flow-lost": return S.missionReasonFlowLost;
    case "flow-cancelled": return S.missionReasonFlowCancelled;
    case "interrupted-restart": return S.missionReasonInterruptedRestart;
    case "closed-for-rework": return S.missionReasonClosedForRework;
    case "failed": return S.missionStatusFailed;
    default: return S.missionNativeReasons[code] ?? code;
  }
}

/** 工单卡 goal 联合：渲染期取 owner 会话实时快照，objective 前 40 字双向前缀匹配防串单，仅 active/running 投映 */
export function missionGoalFor(
  mission: { goal: string; ownerSessionId: string; status?: string; execution?: { sessionId?: string } },
  goals: Record<string, { status?: string; objective?: string; turns?: number } | undefined>,
): { status?: string; objective?: string; turns?: number } | undefined {
  const g = goals[mission.execution?.sessionId || mission.ownerSessionId];
  const a = mission.goal.trim().slice(0, 40);
  if (g && (g.status === "active" || g.status === "running")) {
    const b = (g.objective ?? "").trim().slice(0, 40);
    return a && b && (a.startsWith(b) || b.startsWith(a)) ? g : undefined;
  }
  // 后端未上报原生 goal 快照时，用工单契约文本合成等价徽标，保证跨后端一致的可观测性
  if (!a || (mission.status && ["closed", "review"].includes(mission.status))) return undefined;
  return { status: "active", objective: a };
}

/** 观测式 goal 徽标文案：undefined→不渲染，null→已清除，active→目标·第 N 轮，其余→词表/未知；objective 作旁注 */
export function missionGoalLabel(goal: { status?: string; turns?: number; objective?: string } | null | undefined, S: Strings): string | null {
  if (goal === undefined) return null;
  if (goal === null) return S.missionNativeStatuses.cleared;
  const st = goal.status ?? "unknown";
  const base = st === "active"
    ? S.missionGoalTurnFmt.replace("%d", String((goal.turns ?? 0) + 1))
    : S.missionNativeStatuses[st] ?? S.missionNativeStatuses.unknown;
  const obj = goal.objective?.trim();
  return obj ? `${base} · ${obj}` : base;
}

export function missionTaskStatusLabel(S: Strings, status: string): string {
  switch (status) {
    case "pending": return S.toolStatusPending;
    case "running": return S.missionStatusRunning;
    case "done": return S.toolStatusCompleted;
    case "failed": return S.missionStatusFailed;
    default: return status;
  }
}

export function missionVerdictLabel(S: Strings, verdict: string): string {
  switch (verdict) {
    case "pass": return S.missionReviewPass;
    case "fail": return S.missionReviewFail;
    case "unverified": return S.missionReviewUnverified;
    default: return verdict;
  }
}

export function missionCheckStatusLabel(S: Strings, status: string): string {
  switch (status) {
    case "exited_zero": return S.missionCheckExitedZero;
    case "exited_nonzero": return S.missionCheckExitedNonzero;
    case "blocked": return S.missionCheckBlocked;
    case "timed_out": return S.missionCheckTimedOut;
    case "not_run": return S.missionCheckNotRun;
    default: return status;
  }
}


export function toolStatusLabel(S: Strings, status: string): string {
  switch (status) {
    case "pending": return S.toolStatusPending;
    case "in_progress": return S.toolStatusInProgress;
    case "completed": return S.toolStatusCompleted;
    case "failed": return S.toolStatusFailed;
    case "cancelled": return S.toolStatusCancelled;
    default: return status;
  }
}

const PLAN_STATUS_RE = /^\[(pending|in_progress|completed|failed|cancelled)\]\s*/;

export function planEntryLabel(S: Strings, entry: string): string {
  return entry.replace(PLAN_STATUS_RE, (_m, s: string) => `[${toolStatusLabel(S, s)}] `);
}

export function flowMessageHint(phase: string, mode: string, S: Strings): string | null {
  if (phase === "awaiting-retry") return S.flowStartsNewHint;
  if ((mode === "parallel" || mode === "debate") && phase === "summarizing") return S.flowStartsNewHint;
  const phases =
    mode === "conductor"
      ? ["planning", "awaiting-input", "working", "reviewing", "summarizing"]
      : mode === "pipeline"
        ? ["working", "summarizing"]
        : mode === "parallel" || mode === "debate"
          ? ["working"]
          : [];
  return phases.includes(phase) ? S.composeSupplementHint : null;
}

export function joinDisplayList(lang: string, values: string[]): string {
  return values.join(lang === "zh" ? "、" : ", ");
}
