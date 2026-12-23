// Функции, которые сервер кабинета разрешает вызывать из браузера.
// Только операции проектировщика: работа сотрудников ВЕЗА (проверка
// подборов, политика проверки) — во внутренней системе, а демо-переключение
// пользователя и служебные функции мока сюда не входят.
export const RPC_NAMES = [
  'fetchAuthOverview', 'fetchCabinetBootstrap', 'fetchPortalCounts',
  'createProject', 'createProjectWithData', 'updateProject', 'saveProjectRooms',
  'saveProjectSystems', 'archiveProject', 'transferProjectOrganization', 'deleteProject',
  'saveCalculation', 'applyCalculationToSystem', 'archiveCalculation',
  'detachCalculationFromChain', 'createRequestDraft', 'updateRequest', 'deleteRequest',
  'sendMessage', 'markThreadRead', 'postChatMessage', 'fetchChatMessages',
  'editChatMessage', 'deleteChatMessage', 'pinChatMessage', 'markChatRead', 'searchChat',
  'fetchChatFile', 'fetchChatThreads', 'createChatTopic', 'markNotificationRead', 'dismissNotification',
  'markAllNotificationsRead', 'listVisibleEvents', 'createRequirementFromCalc',
  'acceptSelectionVariant', 'updatePositionAccessories', 'reopenStaleRequirement',
  'splitPartialRequestSubmission',
  'addManualEquipmentPosition', 'createKpRequestFromSpec',
  'listOrganizations', 'listInvites', 'createInvite', 'revokeInvite', 'reissueInvite',
  'validateInviteToken', 'requestNewInviteLink', 'sendInviteVerificationCode',
  'verifyInviteEmailCode', 'completeInviteRegistration', 'signInWithPassword', 'signOut',
  'requestPasswordReset', 'confirmPasswordReset', 'changePassword', 'updateMyProfile',
  'listMySessions', 'revokeOtherSessions',
  'approveResult', 'returnResult',
] as const;

export type RpcName = (typeof RPC_NAMES)[number];
