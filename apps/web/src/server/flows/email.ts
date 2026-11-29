import { z } from "zod";

import { createFlowHttp, type FlowHttp } from "./http";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  provider: "resend";
  send(message: EmailMessage): Promise<void>;
}

const EmailEnvSchema = z.object({
  RESEND_API_KEY: z.string().trim().min(1).optional(),
  DELEGATE_EMAIL_FROM: z.string().trim().min(3).max(320).optional(),
});

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function emailSenderFromEnv(
  env: Record<string, string | undefined>,
  http: FlowHttp = createFlowHttp(),
): EmailSender | null {
  const parsed = EmailEnvSchema.safeParse(env);
  if (!parsed.success) return null;
  const key = parsed.data.RESEND_API_KEY;
  const from = parsed.data.DELEGATE_EMAIL_FROM;
  if (key === undefined || from === undefined) return null;
  return {
    provider: "resend",
    async send(message) {
      const response = await http({
        method: "POST",
        url: RESEND_ENDPOINT,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
      });
      if (response.status >= 300)
        throw new Error(
          `The email provider refused the message (HTTP ${String(response.status)}).`,
        );
    },
  };
}
