// Единые правила «какие заявки относятся к проекту» и «что считается черновиком».
// Сводка и раздел «Заявки» считают по ним, поэтому числа в двух панелях совпадают.
import type { SelectionRequest } from '../types/hvac';
import { resolveCoreStatus, type ExtendedSelectionRequest } from '../components/sections/DesignerRequestFlow';

export function scopeRequestsByProject<T extends { projectId?: string }>(
  requests: T[],
  projectId: string | null | undefined,
): T[] {
  return projectId ? requests.filter((r) => r.projectId === projectId) : requests;
}

/** Черновик — по статусу ядра, как в разделе «Заявки», а не по сырому полю status. */
export function isDraftRequest(req: SelectionRequest): boolean {
  return resolveCoreStatus(req as ExtendedSelectionRequest) === 'draft';
}
