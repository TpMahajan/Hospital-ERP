import { useMemo, useState } from 'react';
import { PERMISSIONS, isDelegationRestricted } from '@hospital-erp/shared';
import { Button, CheckboxField, TextField } from '../../design-system/components/index.js';
import { useAuth } from '../auth/auth-context.js';

/** Catalog grouped by domain. The single source is @hospital-erp/shared — the same list the API validates against. */
const GROUPS = Object.entries(
  PERMISSIONS.filter((p) => p.status !== 'deprecated').reduce((acc, p) => {
    (acc[p.domain] ??= []).push(p);
    return acc;
  }, {}),
).sort(([a], [b]) => a.localeCompare(b));

/**
 * Pick permissions for a custom role. Administrative and export permissions are disabled unless the
 * signed-in administrator holds them (the API enforces the same delegation rule; this just avoids offering
 * choices that would be refused).
 */
export function PermissionPicker({ value, onChange, error }) {
  const { permissions: mine } = useAuth();
  const [filter, setFilter] = useState('');
  const selected = useMemo(() => new Set(value), [value]);
  const held = useMemo(() => new Set(mine), [mine]);
  const grantable = (code) => !isDelegationRestricted(code) || held.has(code) || selected.has(code);

  const toggle = (code) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange([...next].sort());
  };
  const setDomain = (perms, on) => {
    const next = new Set(selected);
    for (const p of perms) {
      if (!grantable(p.code)) continue;
      if (on) next.add(p.code);
      else next.delete(p.code);
    }
    onChange([...next].sort());
  };

  const needle = filter.trim().toLowerCase();
  const groups = GROUPS.map(([domain, perms]) => [
    domain,
    needle
      ? perms.filter((p) => p.code.includes(needle) || p.description.toLowerCase().includes(needle))
      : perms,
  ]).filter(([, perms]) => perms.length > 0);

  return (
    <div className="stack">
      <TextField
        label="Filter permissions"
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        hint={`${selected.size} selected`}
      />
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      {groups.length === 0 && <p className="field__hint">No permission matches “{filter}”.</p>}
      {groups.map(([domain, perms]) => (
        <section key={domain} className="perm-group" aria-label={`${domain} permissions`}>
          <div className="perm-group__head">
            <strong>{domain}</strong>
            <span>
              <Button size="sm" variant="ghost" onClick={() => setDomain(perms, true)}>
                Select all
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDomain(perms, false)}>
                Clear
              </Button>
            </span>
          </div>
          <ul className="perm-list">
            {perms.map((p) => (
              <li key={p.code}>
                <CheckboxField
                  label={<span className="mono">{p.code}</span>}
                  hint={
                    !grantable(p.code)
                      ? 'you do not hold this administrative permission'
                      : p.status === 'planned'
                        ? 'reserved'
                        : undefined
                  }
                  checked={selected.has(p.code)}
                  disabled={!grantable(p.code)}
                  onChange={() => toggle(p.code)}
                  title={p.description}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Read-only grouped view of a role's permissions. */
export function PermissionSummary({ permissions }) {
  const byDomain = permissions.reduce((acc, code) => {
    (acc[code.split('.')[0]] ??= []).push(code);
    return acc;
  }, {});
  const domains = Object.keys(byDomain).sort();
  if (domains.length === 0) return <p className="field__hint">No permissions.</p>;
  return (
    <div className="stack">
      {domains.map((d) => (
        <div key={d}>
          <strong>{d}</strong>
          <ul
            className="chips"
            style={{ listStyle: 'none', margin: 'var(--space-1) 0 0', padding: 0 }}
          >
            {byDomain[d].map((code) => (
              <li key={code} className="chip">
                {code}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
