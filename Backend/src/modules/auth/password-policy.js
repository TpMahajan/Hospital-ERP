/**
 * Password policy (NIST SP 800-63B oriented: length over composition rules).
 * Returns a list of human-readable problems; empty list = acceptable.
 *
 * Phase 0 policy: minimum length (configurable, default 12), maximum 128 (bounds hashing cost),
 * must differ from the current password, must not contain the account email's local part.
 * A breached-password check is tracked in the backlog (BL-0.x) — it needs an external dataset.
 */
export const PASSWORD_MAX_LENGTH = 128;

export function checkPasswordPolicy(password, { email, currentPassword, minLength = 12 } = {}) {
  const problems = [];
  if (typeof password !== 'string') return ['Password is required'];
  if (password.length < minLength) problems.push(`Must be at least ${minLength} characters`);
  if (password.length > PASSWORD_MAX_LENGTH)
    problems.push(`Must be at most ${PASSWORD_MAX_LENGTH} characters`);
  if (!password.trim()) problems.push('Must not be only whitespace');
  if (email) {
    const local = email.split('@')[0].toLowerCase();
    if (local.length >= 4 && password.toLowerCase().includes(local)) {
      problems.push('Must not contain your email name');
    }
  }
  if (currentPassword !== undefined && password === currentPassword) {
    problems.push('Must differ from the current password');
  }
  return problems;
}
