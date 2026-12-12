export type PlatformOrTenantRole =
  | 'EduYield Super Administrator'
  | 'EduYield Operations Manager'
  | 'EduYield Revenue Desk Executive'
  | 'Quality Assurance Manager'
  | 'Institution Owner'
  | 'Principal'
  | 'Branch Manager'
  | 'Admission Counsellor'
  | 'Finance Manager'
  | 'Accountant'
  | 'Teacher'
  | 'Institution Staff'
  | 'Read-only Auditor'
  | 'Parent';

export type Permission =
  | 'tenant:view'
  | 'tenant:manage'
  | 'tenant:export'
  | 'staff:invite'
  | 'staff:revoke'
  | 'leads:view'
  | 'leads:write'
  | 'leads:approve'
  | 'leads:export'
  | 'fees:view'
  | 'fees:write'
  | 'fees:reconcile'
  | 'fees:concession_approve'
  | 'fees:refund_approve'
  | 'fees:export'
  | 'students:view'
  | 'students:write'
  | 'students:promote'
  | 'academics:view'
  | 'academics:write'
  | 'attendance:mark'
  | 'exams:marks_entry'
  | 'exams:publish'
  | 'operations:view'
  | 'operations:write'
  | 'accounting:view'
  | 'accounting:write'
  | 'accounting:lock'
  | 'payroll:view'
  | 'payroll:manage'
  | 'hold:enable'
  | 'hold:release'
  | 'tasks:work'
  | 'comms:send'
  | 'workflows:run'
  | 'support:manage'
  | 'platform:admin'
  | 'dsar:export'
  | 'dsar:delete'
  | 'audit:view'
  | 'parent:self_view'
  | 'parent:dispute_request';

export const PRIVILEGED_MFA_ROLES: ReadonlySet<PlatformOrTenantRole> = new Set([
  'EduYield Super Administrator',
  'EduYield Operations Manager',
  'Institution Owner',
  'Principal',
  'Finance Manager',
]);

const ROLE_PERMISSIONS: Record<PlatformOrTenantRole, ReadonlySet<Permission>> = {
  'EduYield Super Administrator': new Set([
    'tenant:view',
    'tenant:manage',
    'staff:invite',
    'staff:revoke',
    'students:view',
    'academics:view',
    'operations:view',
    'support:manage',
    'platform:admin',
    'audit:view',
  ]),
  'EduYield Operations Manager': new Set([
    'tenant:view',
    'leads:view',
    'leads:write',
    'leads:approve',
    'fees:view',
    'fees:write',
    'students:view',
    'academics:view',
    'operations:view',
    'hold:enable',
    'tasks:work',
    'workflows:run',
    'support:manage',
    'audit:view',
  ]),
  'EduYield Revenue Desk Executive': new Set([
    'tenant:view',
    'leads:view',
    'leads:write',
    'leads:approve',
    'fees:view',
    'students:view',
    'hold:enable',
    'tasks:work',
    'audit:view',
  ]),
  'Quality Assurance Manager': new Set([
    'tenant:view',
    'leads:view',
    'fees:view',
    'students:view',
    'academics:view',
    'operations:view',
    'tasks:work',
    'audit:view',
  ]),
  'Institution Owner': new Set([
    'tenant:view',
    'tenant:manage',
    'tenant:export',
    'staff:invite',
    'staff:revoke',
    'leads:view',
    'leads:write',
    'leads:approve',
    'leads:export',
    'fees:view',
    'fees:write',
    'fees:reconcile',
    'fees:concession_approve',
    'fees:refund_approve',
    'fees:export',
    'students:view',
    'students:write',
    'students:promote',
    'academics:view',
    'academics:write',
    'attendance:mark',
    'exams:marks_entry',
    'exams:publish',
    'operations:view',
    'operations:view',
    'operations:write',
    'accounting:view',
    'accounting:write',
    'accounting:lock',
    'payroll:view',
    'payroll:manage',
    'hold:enable',
    'hold:release',
    'tasks:work',
    'comms:send',
    'workflows:run',
    'support:manage',
    'dsar:export',
    'dsar:delete',
    'audit:view',
  ]),
  Principal: new Set([
    'tenant:view',
    'tenant:manage',
    'leads:view',
    'leads:write',
    'leads:approve',
    'leads:export',
    'fees:view',
    'fees:write',
    'fees:concession_approve',
    'fees:refund_approve',
    'fees:export',
    'students:view',
    'students:write',
    'students:promote',
    'academics:view',
    'academics:write',
    'attendance:mark',
    'exams:marks_entry',
    'exams:publish',
    'operations:view',
    'operations:view',
    'operations:write',
    'accounting:view',
    'accounting:write',
    'accounting:lock',
    'payroll:view',
    'payroll:manage',
    'hold:enable',
    'hold:release',
    'tasks:work',
    'support:manage',
    'dsar:export',
    'audit:view',
  ]),
  'Branch Manager': new Set([
    'tenant:view',
    'leads:view',
    'leads:write',
    'leads:approve',
    'leads:export',
    'fees:view',
    'fees:write',
    'fees:export',
    'students:view',
    'students:write',
    'students:promote',
    'academics:view',
    'academics:write',
    'attendance:mark',
    'exams:marks_entry',
    'exams:publish',
    'operations:view',
    'operations:write',
    'accounting:view',
    'hold:enable',
    'hold:release',
    'tasks:work',
    'audit:view',
  ]),
  'Admission Counsellor': new Set([
    'tenant:view',
    'leads:view',
    'leads:write',
    'students:view',
    'students:write',
    'academics:view',
    'tasks:work',
    'audit:view',
  ]),
  'Finance Manager': new Set([
    'tenant:view',
    'leads:view',
    'fees:view',
    'fees:write',
    'fees:reconcile',
    'fees:concession_approve',
    'fees:refund_approve',
    'fees:export',
    'students:view',
    'operations:view',
    'accounting:view',
    'accounting:write',
    'accounting:lock',
    'payroll:view',
    'payroll:manage',
    'hold:enable',
    'tasks:work',
    'support:manage',
    'audit:view',
  ]),
  Accountant: new Set([
    'tenant:view',
    'leads:view',
    'fees:view',
    'fees:write',
    'fees:reconcile',
    'fees:export',
    'students:view',
    'operations:view',
    'accounting:view',
    'accounting:write',
    'payroll:view',
    'payroll:manage',
    'hold:enable',
    'support:manage',
    'audit:view',
  ]),
  Teacher: new Set([
    'tenant:view',
    'students:view',
    'academics:view',
    'academics:write',
    'attendance:mark',
    'exams:marks_entry',
    'operations:view',
    'operations:write',
    'tasks:work',
  ]),
  'Institution Staff': new Set([
    'tenant:view',
    'leads:view',
    'leads:write',
    'leads:approve',
    'fees:view',
    'students:view',
    'academics:view',
    'operations:view',
    'operations:write',
  ]),
  'Read-only Auditor': new Set([
    'tenant:view',
    'leads:view',
    'fees:view',
    'fees:export',
    'students:view',
    'academics:view',
    'operations:view',
    'accounting:view',
    'payroll:view',
    'audit:view',
  ]),
  Parent: new Set([
    'parent:self_view',
    'parent:dispute_request',
  ]),
};

export interface TenantMembership {
  id: string;
  instituteId: string;
  userId: string;
  email: string;
  displayName: string;
  role: PlatformOrTenantRole;
  branchIds: string[]; // empty array = all branches in institute
  linkedStudentIds?: string[]; // required for Parent role isolation
  status: 'active' | 'invited' | 'suspended' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface AccessContext {
  userId: string;
  email: string;
  emailVerified: boolean;
  mfaVerified?: boolean;
}

export function hasRolePermission(role: PlatformOrTenantRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function listPermissionsForRole(role: PlatformOrTenantRole): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}

export interface AuthorizationResult {
  allowed: boolean;
  statusCode: 200 | 401 | 403;
  reason?: string;
  membership?: TenantMembership;
}

/**
 * Enforces strict server-side multi-tenant & branch-scoped RBAC.
 * Never trusts client-supplied role claims or cross-tenant identifiers.
 */
export function authorizeTenantAction(params: {
  actor: AccessContext | null;
  instituteId: string;
  membership: TenantMembership | undefined;
  permission: Permission;
  branchId?: string;
  studentId?: string;
  requireMfaForPrivileged?: boolean;
}): AuthorizationResult {
  const { actor, instituteId, membership, permission, branchId, studentId, requireMfaForPrivileged = false } = params;

  if (!actor || !actor.userId || !actor.emailVerified) {
    return { allowed: false, statusCode: 401, reason: 'Verified authentication required.' };
  }

  if (!membership || membership.instituteId !== instituteId || membership.userId !== actor.userId) {
    return { allowed: false, statusCode: 403, reason: 'Tenant membership required.' };
  }

  if (membership.status !== 'active') {
    return { allowed: false, statusCode: 403, reason: `Membership is ${membership.status}.` };
  }

  if (requireMfaForPrivileged && PRIVILEGED_MFA_ROLES.has(membership.role) && !actor.mfaVerified) {
    return { allowed: false, statusCode: 403, reason: 'Multi-factor authentication required for privileged role.' };
  }

  if (!hasRolePermission(membership.role, permission)) {
    return { allowed: false, statusCode: 403, reason: `Role '${membership.role}' lacks permission '${permission}'.` };
  }

  if (branchId && membership.branchIds.length > 0 && !membership.branchIds.includes(branchId)) {
    return { allowed: false, statusCode: 403, reason: 'Branch scope does not cover this resource.' };
  }

  if (membership.role === 'Parent') {
    const allowedStudents = membership.linkedStudentIds ?? [];
    if (!studentId || !allowedStudents.includes(studentId)) {
      return { allowed: false, statusCode: 403, reason: 'Parent access restricted to authorized linked students.' };
    }
  }

  return { allowed: true, statusCode: 200, membership };
}
