// Клиентский слой API: каждая функция — запрос к серверу кабинета.
// Сама логика и права — на сервере (src/api/local.ts и auth.ts выполняются там).
import type * as Local from './local';
import { apiUrl, rpc } from './http';

export type * from './local';
export { ApiError } from './client';
export { can, isDesigner, isVezaStaff } from './permissions';
export { ROLE_TITLES } from './roles';

export interface RegisteredUserSearchItem {
  id: string;
  name: string;
  email: string;
  company: string;
  roleLabel: string;
  initials: string;
}

/** Поиск существующих зарегистрированных пользователей кабинета LKOUT. */
export async function searchRegisteredUsers(query: string): Promise<RegisteredUserSearchItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const res = await fetch(apiUrl(`/api/users/search?q=${encodeURIComponent(q)}`), {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as { ok?: boolean; users?: RegisteredUserSearchItem[] };
  return Array.isArray(data.users) ? data.users : [];
}

type Fn<K extends keyof typeof Local> = (typeof Local)[K];

export const fetchAuthOverview: Fn<'fetchAuthOverview'> = (...args) => rpc('fetchAuthOverview', args);
export const fetchCabinetBootstrap: Fn<'fetchCabinetBootstrap'> = (...args) => rpc('fetchCabinetBootstrap', args);
export const fetchPortalCounts: Fn<'fetchPortalCounts'> = (...args) => rpc('fetchPortalCounts', args);
export const createProject: Fn<'createProject'> = (...args) => rpc('createProject', args);
export const createProjectWithData: Fn<'createProjectWithData'> = (...args) => rpc('createProjectWithData', args);
export const updateProject: Fn<'updateProject'> = (...args) => rpc('updateProject', args);
export const saveProjectRooms: Fn<'saveProjectRooms'> = (...args) => rpc('saveProjectRooms', args);
export const saveProjectSystems: Fn<'saveProjectSystems'> = (...args) => rpc('saveProjectSystems', args);
export const archiveProject: Fn<'archiveProject'> = (...args) => rpc('archiveProject', args);
export const transferProjectOrganization: Fn<'transferProjectOrganization'> = (...args) => rpc('transferProjectOrganization', args);
export const deleteProject: Fn<'deleteProject'> = (...args) => rpc('deleteProject', args);
export const saveCalculation: Fn<'saveCalculation'> = (...args) => rpc('saveCalculation', args);
export const applyCalculationToSystem: Fn<'applyCalculationToSystem'> = (...args) => rpc('applyCalculationToSystem', args);
export const archiveCalculation: Fn<'archiveCalculation'> = (...args) => rpc('archiveCalculation', args);
export const detachCalculationFromChain: Fn<'detachCalculationFromChain'> = (...args) => rpc('detachCalculationFromChain', args);
export const createRequestDraft: Fn<'createRequestDraft'> = (...args) => rpc('createRequestDraft', args);
export const updateRequest: Fn<'updateRequest'> = (...args) => rpc('updateRequest', args);
export const deleteRequest: Fn<'deleteRequest'> = (...args) => rpc('deleteRequest', args);
export const sendMessage: Fn<'sendMessage'> = (...args) => rpc('sendMessage', args);
export const markThreadRead: Fn<'markThreadRead'> = (...args) => rpc('markThreadRead', args);
export const postChatMessage: Fn<'postChatMessage'> = (...args) => rpc('postChatMessage', args);
export const fetchChatMessages: Fn<'fetchChatMessages'> = (...args) => rpc('fetchChatMessages', args);
export const editChatMessage: Fn<'editChatMessage'> = (...args) => rpc('editChatMessage', args);
export const deleteChatMessage: Fn<'deleteChatMessage'> = (...args) => rpc('deleteChatMessage', args);
export const pinChatMessage: Fn<'pinChatMessage'> = (...args) => rpc('pinChatMessage', args);
export const markChatRead: Fn<'markChatRead'> = (...args) => rpc('markChatRead', args);
export const searchChat: Fn<'searchChat'> = (...args) => rpc('searchChat', args);
export const fetchChatFile: Fn<'fetchChatFile'> = (...args) => rpc('fetchChatFile', args);
export const createChatTopic: Fn<'createChatTopic'> = (...args) => rpc('createChatTopic', args);
export const fetchChatThreads: Fn<'fetchChatThreads'> = (...args) => rpc('fetchChatThreads', args);
export const markNotificationRead: Fn<'markNotificationRead'> = (...args) => rpc('markNotificationRead', args);
export const dismissNotification: Fn<'dismissNotification'> = (...args) => rpc('dismissNotification', args);
export const markAllNotificationsRead: Fn<'markAllNotificationsRead'> = (...args) => rpc('markAllNotificationsRead', args);
export const listVisibleEvents: Fn<'listVisibleEvents'> = (...args) => rpc('listVisibleEvents', args);
export const createRequirementFromCalc: Fn<'createRequirementFromCalc'> = (...args) => rpc('createRequirementFromCalc', args);
export const acceptSelectionVariant: Fn<'acceptSelectionVariant'> = (...args) => rpc('acceptSelectionVariant', args);
export const updatePositionAccessories: Fn<'updatePositionAccessories'> = (...args) => rpc('updatePositionAccessories', args);
export const reopenStaleRequirement: Fn<'reopenStaleRequirement'> = (...args) => rpc('reopenStaleRequirement', args);
export const splitPartialRequestSubmission: Fn<'splitPartialRequestSubmission'> = (...args) => rpc('splitPartialRequestSubmission', args);
export const addManualEquipmentPosition: Fn<'addManualEquipmentPosition'> = (...args) => rpc('addManualEquipmentPosition', args);
export const createKpRequestFromSpec: Fn<'createKpRequestFromSpec'> = (...args) => rpc('createKpRequestFromSpec', args);
export const listOrganizations: Fn<'listOrganizations'> = (...args) => rpc('listOrganizations', args);
export const listInvites: Fn<'listInvites'> = (...args) => rpc('listInvites', args);
export const createInvite: Fn<'createInvite'> = (...args) => rpc('createInvite', args);
export const revokeInvite: Fn<'revokeInvite'> = (...args) => rpc('revokeInvite', args);
export const reissueInvite: Fn<'reissueInvite'> = (...args) => rpc('reissueInvite', args);
export const validateInviteToken: Fn<'validateInviteToken'> = (...args) => rpc('validateInviteToken', args);
export const requestNewInviteLink: Fn<'requestNewInviteLink'> = (...args) => rpc('requestNewInviteLink', args);
export const sendInviteVerificationCode: Fn<'sendInviteVerificationCode'> = (...args) => rpc('sendInviteVerificationCode', args);
export const verifyInviteEmailCode: Fn<'verifyInviteEmailCode'> = (...args) => rpc('verifyInviteEmailCode', args);
export const completeInviteRegistration: Fn<'completeInviteRegistration'> = (...args) => rpc('completeInviteRegistration', args);
export const signInWithPassword: Fn<'signInWithPassword'> = (...args) => rpc('signInWithPassword', args);
export const signOut: Fn<'signOut'> = (...args) => rpc('signOut', args);
export const requestPasswordReset: Fn<'requestPasswordReset'> = (...args) => rpc('requestPasswordReset', args);
export const confirmPasswordReset: Fn<'confirmPasswordReset'> = (...args) => rpc('confirmPasswordReset', args);
export const changePassword: Fn<'changePassword'> = (...args) => rpc('changePassword', args);
export const updateMyProfile: Fn<'updateMyProfile'> = (...args) => rpc('updateMyProfile', args);
export const listMySessions: Fn<'listMySessions'> = (...args) => rpc('listMySessions', args);
export const revokeOtherSessions: Fn<'revokeOtherSessions'> = (...args) => rpc('revokeOtherSessions', args);
export const approveResult: Fn<'approveResult'> = (...args) => rpc('approveResult', args);
export const returnResult: Fn<'returnResult'> = (...args) => rpc('returnResult', args);
