export interface ProviderAuthRequest {
  method: string;
  url: string;
  body: string;
}

export interface ProviderAuth {
  headers(request: ProviderAuthRequest): Promise<Record<string, string>>;
}

export class ProviderAuthError extends Error {
  override readonly name = "ProviderAuthError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function sentSecrets(values: readonly string[]): string[] {
  return values.flatMap((value) => {
    if (value === "") return [];
    const bearer = /^Bearer\s+(.+)$/i.exec(value)?.[1];
    return bearer === undefined ? [value] : [value, bearer];
  });
}

export function bearerAuth(token: string): ProviderAuth {
  return { headers: () => Promise.resolve({ authorization: `Bearer ${token}` }) };
}

export function headerAuth(name: string, value: string): ProviderAuth {
  return { headers: () => Promise.resolve({ [name.toLowerCase()]: value }) };
}
