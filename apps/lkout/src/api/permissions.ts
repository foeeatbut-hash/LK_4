import type { AuditEvent, UserProfile, UserRole } from '../types/domain';

export type PermissionAction =
  | 'project:read'
  | 'project:create'
  | 'project:edit'
  | 'project:archive'
  | 'project:delete'
  | 'request:read'
  | 'request:write'
  | 'calc:write'
  | 'internal_note:read'
  | 'internal_note:write'
  | 'prices:read'
  | 'veza_folder:read'
  | 'crm_1c:read'
  | 'verification:review'
  | 'metrics:read'
  | 'event:read'
  | 'invite:read'
  | 'invite:create_colleague'
  | 'invite:create_partner'
  | 'org:manage';

export interface ProjectAccessTarget {
  id?: string;
  orgId?: string;
  ownerUserId?: string;
  invitedUserIds?: string[];
}

export interface EventAccessTarget {
  actorId: string;
  visibility: AuditEvent['visibility'];
  project?: ProjectAccessTarget;
}

const VEZA_STAFF_ROLES: ReadonlySet<UserRole> = new Set([
  'veza_engineer',
  'veza_manager',
  'veza_head',
  'admin',
]);

export function isVezaStaff(user: Pick<UserProfile, 'role'> | null | undefined): boolean {
  if (!user) return false;
  return VEZA_STAFF_ROLES.has(user.role);
}

export function isDesigner(user: Pick<UserProfile, 'role'> | null | undefined): boolean {
  if (!user) return false;
  return (
    user.role === 'designer_owner' ||
    user.role === 'designer_member' ||
    user.role === 'designer_viewer'
  );
}

function hasProjectMembership(user: UserProfile, project?: ProjectAccessTarget): boolean {
  if (!project) return false;
  if (isVezaStaff(user)) return true;
  if (project.orgId && project.orgId === user.orgId) return true;
  if (project.ownerUserId && project.ownerUserId === user.id) return true;
  if (project.invitedUserIds?.includes(user.id)) return true;
  return false;
}

/**
 * Central RBAC & data-visibility check (`can(user, action, object)`).
 * Enforced inside `src/api/*` so screens never rely solely on UI hiding.
 */
export function can(
  user: UserProfile | null | undefined,
  action: PermissionAction,
  object?: ProjectAccessTarget | EventAccessTarget,
): boolean {
  if (!user) return false;

  switch (action) {
    case 'project:read':
    case 'request:read': {
      if (isVezaStaff(user)) return true;
      return hasProjectMembership(user, object as ProjectAccessTarget | undefined);
    }

    case 'project:create': {
      return user.role !== 'designer_viewer';
    }

    case 'project:edit':
    case 'request:write':
    case 'calc:write': {
      if (user.role === 'designer_viewer') return false;
      if (isVezaStaff(user)) return true;
      return hasProjectMembership(user, object as ProjectAccessTarget | undefined);
    }

    case 'project:archive':
    case 'project:delete': {
      if (user.role === 'admin') return true;
      const proj = object as ProjectAccessTarget | undefined;
      if (!proj) return false;
      if (user.role === 'designer_owner') {
        return proj.ownerUserId === user.id || proj.orgId === user.orgId;
      }
      return false;
    }

    case 'internal_note:read':
    case 'internal_note:write':
    case 'prices:read':
    case 'veza_folder:read':
    case 'crm_1c:read': {
      return isVezaStaff(user);
    }

    case 'verification:review': {
      return (
        user.role === 'veza_engineer' ||
        user.role === 'veza_head' ||
        user.role === 'admin'
      );
    }

    case 'metrics:read': {
      return (
        user.role === 'veza_manager' ||
        user.role === 'veza_head' ||
        user.role === 'admin'
      );
    }

    case 'event:read': {
      const ev = object as EventAccessTarget | undefined;
      if (!ev) return false;
      if (ev.visibility === 'author_only') {
        return ev.actorId === user.id || user.role === 'admin';
      }
      if (ev.visibility === 'veza_only') {
        return isVezaStaff(user);
      }
      // visibility === 'all'
      if (ev.project) {
        return hasProjectMembership(user, ev.project);
      }
      return true;
    }

    case 'invite:read':
    case 'invite:create_colleague': {
      return (
        user.role === 'designer_owner' ||
        user.role === 'veza_manager' ||
        user.role === 'veza_head' ||
        user.role === 'admin'
      );
    }

    case 'invite:create_partner':
    case 'org:manage': {
      return (
        user.role === 'veza_manager' ||
        user.role === 'veza_head' ||
        user.role === 'admin'
      );
    }

    default:
      return false;
  }
}
