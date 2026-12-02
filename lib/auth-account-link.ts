export class AuthFlowError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** Prefer an exact provider subject; email fallback must be unique and unlinked. */
export function resolveGoogleAccount<T extends { id: string }>(
  subjectMatch: T | null,
  verifiedEmailMatches: readonly T[],
  hasOtherGoogleIdentity: boolean,
): T | null {
  if (subjectMatch) return subjectMatch;
  if (verifiedEmailMatches.length > 1) throw new AuthFlowError("account_ambiguous");
  const candidate = verifiedEmailMatches[0] ?? null;
  if (candidate && hasOtherGoogleIdentity) throw new AuthFlowError("account_ambiguous");
  return candidate;
}
