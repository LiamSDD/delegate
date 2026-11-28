export function isListedRedirectUri(
  listed: readonly string[],
  candidate: string | undefined,
): boolean {
  return candidate !== undefined && listed.includes(candidate);
}
