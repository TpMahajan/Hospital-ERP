/** Validators for organization-level regional settings (IANA timezone, BCP 47 locale, ISO 4217 currency). */
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

// Intl accepts aliases such as Asia/Kolkata that supportedValuesOf() lists under their canonical
// name (Asia/Calcutta), so validate by asking Intl rather than by membership.
export function isValidTimezone(v) {
  if (typeof v !== 'string' || v.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v))
    return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}
export const isValidCurrency = (v) => typeof v === 'string' && CURRENCIES.has(v);

export function isValidLocale(v) {
  if (typeof v !== 'string' || v.length > 35) return false;
  try {
    return Intl.getCanonicalLocales(v).length === 1;
  } catch {
    return false;
  }
}
