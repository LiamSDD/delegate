import { redactPii, redactSecrets } from "@delegate/runtime";

const MAX_LOGGED_MESSAGE = 300;

export interface LoggableError {
  name: string;
  message: string;
}

export function loggableError(error: unknown): LoggableError {
  if (!(error instanceof Error)) return { name: "unknown", message: "" };
  const { text } = redactPii(redactSecrets(error.message));
  return {
    name: error.name,
    message: text.length > MAX_LOGGED_MESSAGE ? `${text.slice(0, MAX_LOGGED_MESSAGE)}…` : text,
  };
}
