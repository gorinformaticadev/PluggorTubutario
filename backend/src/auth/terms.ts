export const CURRENT_TERMS_VERSION = '1.0';
export const CURRENT_TERMS_EFFECTIVE_DATE = '2026-12-22';

export function hasAcceptedCurrentTerms(user: { termsAcceptedVersion?: string | null }): boolean {
  return user.termsAcceptedVersion === CURRENT_TERMS_VERSION;
}
