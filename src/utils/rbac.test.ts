import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeTenantAction, hasRolePermission, type TenantMembership } from './rbac.ts';

function makeMembership(overrides: Partial<TenantMembership> = {}): TenantMembership {
  return {
    id: 'mem-1',
    instituteId: 'inst-a',
    userId: 'user-1',
    email: 'staff@inst-a.test',
    displayName: 'Staff User',
    role: 'Admission Counsellor',
    branchIds: [],
    status: 'active',
    createdAt: '2026-12-11T00:00:00Z',
    updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

test('RBAC rejects unauthenticated or unverified accounts with 401', () => {
  const mem = makeMembership();
  assert.equal(
    authorizeTenantAction({ actor: null, instituteId: 'inst-a', membership: mem, permission: 'leads:view' }).statusCode,
    401,
  );
  assert.equal(
    authorizeTenantAction({
      actor: { userId: 'user-1', email: 'a@b.c', emailVerified: false },
      instituteId: 'inst-a',
      membership: mem,
      permission: 'leads:view',
    }).statusCode,
    401,
  );
});

test('RBAC enforces strict tenant, status, and branch isolation', () => {
  const actor = { userId: 'user-1', email: 'staff@inst-a.test', emailVerified: true };
  const mem = makeMembership({ branchIds: ['branch-north'] });

  // Cross-tenant denied
  assert.equal(
    authorizeTenantAction({ actor, instituteId: 'inst-b', membership: mem, permission: 'leads:view' }).allowed,
    false,
  );

  // Branch match allowed, other branch denied
  assert.equal(
    authorizeTenantAction({
      actor,
      instituteId: 'inst-a',
      membership: mem,
      permission: 'leads:view',
      branchId: 'branch-north',
    }).allowed,
    true,
  );
  assert.equal(
    authorizeTenantAction({
      actor,
      instituteId: 'inst-a',
      membership: mem,
      permission: 'leads:view',
      branchId: 'branch-south',
    }).allowed,
    false,
  );

  // Revoked denied
  assert.equal(
    authorizeTenantAction({
      actor,
      instituteId: 'inst-a',
      membership: makeMembership({ status: 'revoked' }),
      permission: 'leads:view',
    }).allowed,
    false,
  );
});

test('RBAC separates counsellor, accountant, principal, and parent permissions cleanly', () => {
  assert.equal(hasRolePermission('Admission Counsellor', 'leads:write'), true);
  assert.equal(hasRolePermission('Admission Counsellor', 'fees:concession_approve'), false);
  assert.equal(hasRolePermission('Accountant', 'fees:reconcile'), true);
  assert.equal(hasRolePermission('Accountant', 'hold:release'), false);
  assert.equal(hasRolePermission('Principal', 'hold:release'), true);
  assert.equal(hasRolePermission('Read-only Auditor', 'fees:write'), false);

  const parentActor = { userId: 'p-1', email: 'parent@home.test', emailVerified: true };
  const parentMem = makeMembership({
    userId: 'p-1',
    role: 'Parent',
    linkedStudentIds: ['fee-child-1'],
  });
  assert.equal(
    authorizeTenantAction({
      actor: parentActor,
      instituteId: 'inst-a',
      membership: parentMem,
      permission: 'parent:self_view',
      studentId: 'fee-child-1',
    }).allowed,
    true,
  );
  assert.equal(
    authorizeTenantAction({
      actor: parentActor,
      instituteId: 'inst-a',
      membership: parentMem,
      permission: 'parent:self_view',
      studentId: 'fee-other-child',
    }).allowed,
    false,
  );
});

test('RBAC enforces MFA for privileged roles when required', () => {
  const mem = makeMembership({ role: 'Institution Owner' });
  const noMfa = { userId: 'user-1', email: 'owner@inst-a.test', emailVerified: true, mfaVerified: false };
  const withMfa = { ...noMfa, mfaVerified: true };

  assert.equal(
    authorizeTenantAction({
      actor: noMfa,
      instituteId: 'inst-a',
      membership: mem,
      permission: 'staff:invite',
      requireMfaForPrivileged: true,
    }).allowed,
    false,
  );
  assert.equal(
    authorizeTenantAction({
      actor: withMfa,
      instituteId: 'inst-a',
      membership: mem,
      permission: 'staff:invite',
      requireMfaForPrivileged: true,
    }).allowed,
    true,
  );
});
