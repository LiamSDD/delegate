export function audienceAllows(
  tokenAudience: string | null,
  expected: string | undefined,
): boolean {
  return tokenAudience === null || tokenAudience === expected;
}
