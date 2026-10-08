import { AUDIT_CATEGORIES } from '@hospital-erp/shared';
import { gt, inList } from '../../core/db/query.js';
import { allOf } from '../master-data/index.js';
import { Organization, Facility, Department } from '../organizations/organization.model.js';
import { User } from '../users/user.model.js';
import { Role } from '../rbac/rbac.models.js';
import { Session } from '../auth/session.model.js';
import { AuditLog } from '../audit/audit.model.js';
import { scopeFilter } from '../rbac/scope-filter.js';

/**
 * Counts per value of `field` through `countDocuments` (not `aggregate`): aggregation pipelines do not cast
 * string ids, so a scope filter built from request-independent but string-typed ids would silently match nothing.
 */
const grouped = async (Model, filter, field = 'status', values = ['active', 'inactive']) => {
  const counts = await Promise.all(
    values.map((v) => Model.countDocuments(allOf(filter, { [field]: v }))),
  );
  return Object.fromEntries(values.map((v, i) => [String(v), counts[i]]));
};
const total = (g) => Object.values(g).reduce((a, b) => a + b, 0);

/**
 * Phase 1 admin overview: ONLY foundation facts (organization structure, users, roles, admin activity,
 * security events, configuration completeness). No operational/clinical metrics exist yet and none are faked.
 * Every section is included only if the caller holds the corresponding read permission, and every count is
 * computed through the caller's authorization scope.
 */
export function createAdminService({
  organizations,
  facilities,
  departments,
  users,
  roles,
  sessionsEnabled = true,
}) {
  async function summary(access) {
    const out = { generatedAt: new Date().toISOString() };

    if (access.hasPermission('organization.read')) {
      const filter = organizations.visibleFilter(access);
      const g = await grouped(Organization, filter);
      out.organizations = { total: total(g), active: g.active ?? 0 };
    }
    if (access.hasPermission('facility.read')) {
      const g = await grouped(Facility, facilities.visibleFilter(access));
      out.facilities = { total: total(g), active: g.active ?? 0 };
    }
    if (access.hasPermission('department.read')) {
      const g = await grouped(Department, departments.visibleFilter(access));
      out.departments = { total: total(g), active: g.active ?? 0 };
    }
    if (access.hasPermission('user.read')) {
      const g = await grouped(User, allOf({ deletedAt: null }, users.visibilityFilter(access)));
      out.users = { total: total(g), active: g.active ?? 0, inactive: g.inactive ?? 0 };
    }
    if (access.hasPermission('role.read')) {
      const g = await grouped(Role, roles.visibleFilter(access), 'isSystem', [true, false]);
      out.roles = { total: total(g), system: g.true ?? 0, custom: g.false ?? 0 };
    }
    if (sessionsEnabled && access.hasPermission('session.read')) {
      const userFilter = users.visibilityFilter(access, 'session.read');
      let filter = { revokedAt: null, expiresAt: gt(new Date()) };
      if (Object.keys(userFilter).length) {
        const visible = await User.find(allOf({ deletedAt: null }, userFilter), { _id: 1 })
          .limit(5000)
          .lean();
        filter = { ...filter, userId: inList(visible.map((u) => u._id)) };
      }
      out.sessions = { active: await Session.countDocuments(filter) };
    }

    if (access.hasPermission('audit.read')) {
      const scope = scopeFilter(access, 'audit.read');
      const since = new Date(Date.now() - 24 * 3600 * 1000);
      const recent = await AuditLog.find(allOf(scope, { category: 'administration' }))
        .sort({ createdAt: -1 })
        .limit(8)
        .lean();
      out.recentActivity = recent.map((e) => ({
        id: String(e._id),
        event: e.event,
        outcome: e.outcome,
        createdAt: e.createdAt,
        actorUserId: e.actor?.userId ? String(e.actor.userId) : null,
        target: e.target?.type ? { type: e.target.type, id: e.target.id } : null,
      }));
      const events = AUDIT_CATEGORIES.security.filter((n) =>
        [
          'AUTH_LOGIN_FAILED',
          'AUTH_ACCOUNT_LOCKED',
          'ACCESS_DENIED',
          'AUTH_TOKEN_REUSE_DETECTED',
        ].includes(n),
      );
      const counts = await Promise.all(
        events.map((event) =>
          AuditLog.countDocuments(allOf(scope, { createdAt: gt(since), event })),
        ),
      );
      out.securityEvents = {
        windowHours: 24,
        counts: Object.fromEntries(events.map((e, i) => [e, counts[i]])),
      };
    }

    // Configuration completeness — what an administrator still has to set up. Built from the sections above.
    const checklist = [];
    if (out.organizations)
      checklist.push({
        key: 'organization',
        label: 'Organization created',
        done: out.organizations.total > 0,
        href: '/admin/organization',
      });
    if (out.facilities)
      checklist.push({
        key: 'facility',
        label: 'At least one active facility',
        done: out.facilities.active > 0,
        href: '/admin/facilities',
      });
    if (out.departments)
      checklist.push({
        key: 'department',
        label: 'At least one active department',
        done: out.departments.active > 0,
        href: '/admin/departments',
      });
    if (out.users)
      checklist.push({
        key: 'users',
        label: 'Staff users created',
        done: out.users.active > 1,
        href: '/admin/users',
      });
    if (out.roles)
      checklist.push({
        key: 'roles',
        label: 'Custom roles reviewed (optional)',
        done: out.roles.custom > 0,
        optional: true,
        href: '/admin/roles',
      });
    out.configuration = {
      checklist,
      complete: checklist.filter((c) => !c.optional).every((c) => c.done),
    };
    return out;
  }
  return { summary };
}
