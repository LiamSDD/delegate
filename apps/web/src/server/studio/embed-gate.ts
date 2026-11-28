export type EmbedWriter = "any" | "person";

export interface EmbedGateRefusal {
  status: 403;
  code: "forbidden_origin" | "not_authorised";
  message: string;
}

export const EMBED_GATE_COPY = {
  sameOrigin: "Embeds are changed only from Delegate's own pages.",
  person: "Only a person in Delegate's web app can approve an embed. API tokens cannot.",
} as const;

export function embedWriteRefusal(headers: Headers, writer: EmbedWriter): EmbedGateRefusal | null {
  const bearer = headers.get("authorization") !== null;
  if (bearer)
    return writer === "person"
      ? { status: 403, code: "not_authorised", message: EMBED_GATE_COPY.person }
      : null;
  if (headers.get("sec-fetch-site") !== "same-origin")
    return { status: 403, code: "forbidden_origin", message: EMBED_GATE_COPY.sameOrigin };
  return null;
}
